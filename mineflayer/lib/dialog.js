'use strict';

// Server dialogs (1.21.6+), such as AuthMe's register and login window shown before joining.
const { plainText, clip } = require('./util');

// Turns tagged NBT ({type, value}) into plain objects.
function simplify(tag) {
  if (!tag || typeof tag.type !== 'string' || !('value' in tag)) return tag;
  if (tag.type === 'compound') return Object.fromEntries(Object.entries(tag.value).map(([k, v]) => [k, simplify(v)]));
  if (tag.type === 'list') return tag.value.value.map((v) => simplify({ type: tag.value.type, value: v }));
  return tag.value;
}

// The button's own data with its NBT types, which must be sent back unchanged.
function rawAdditions(tag) {
  const root = tag?.value ?? {};
  const list = root.actions?.value?.value ?? [root.yes, root.no, root.action].filter(Boolean).map((a) => a.value);
  return list.map((button) => button.action?.value?.additions?.value ?? button.action?.value?.payload?.value ?? {});
}

function parseDialog(packet) {
  const tag = packet.dialog?.data ?? packet.dialog;
  const dialog = simplify(tag) ?? {};
  const raw = rawAdditions(tag);
  const actions = dialog.actions ?? [dialog.yes, dialog.no, dialog.action].filter(Boolean);
  return {
    title: plainText(dialog.title),
    body: [dialog.body ?? []].flat().map((b) => plainText(b.contents ?? b)).filter(Boolean),
    inputs: (dialog.inputs ?? []).map((i) => ({
      key: i.key,
      type: String(i.type).replace('minecraft:', ''),
      label: plainText(i.label),
      initial: i.initial,
      options: (i.options ?? []).map((o) => o.id ?? o),
      start: i.start,
    })),
    buttons: actions.map((a, n) => ({
      label: plainText(a.label),
      type: String(a.action?.type ?? '').replace('minecraft:', ''),
      id: a.action?.id ?? '',
      additions: raw[n] ?? {},
    })),
  };
}

const isAuthSubmit = (button) => /(authme|nlogin|login|register)[^ ]*(submit|confirm)$/i.test(button.id);

// Values for every input. Text boxes get the password, except an email box.
function inputValues(dialog, password) {
  return Object.fromEntries(dialog.inputs.map((i) => {
    if (i.type === 'text') return [i.key, /mail/i.test(`${i.key} ${i.label}`) ? '' : password];
    if (i.type === 'boolean') return [i.key, true];
    if (i.type === 'single_option') return [i.key, i.options[0] ?? ''];
    return [i.key, Number(i.initial ?? i.start ?? 0)];
  }));
}

function varint(n) {
  const bytes = [];
  do {
    bytes.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0));
    n >>>= 7;
  } while (n);
  return Buffer.from(bytes);
}

const short = (text) => {
  const data = Buffer.from(text, 'utf8');
  const size = Buffer.alloc(2);
  size.writeUInt16BE(data.length);
  return Buffer.concat([size, data]);
};

const TAGS = { byte: 1, short: 2, int: 3, long: 4, float: 5, double: 6, byteArray: 7, string: 8, list: 9,
  compound: 10, intArray: 11, longArray: 12 };

function sized(bytes, write) {
  const out = Buffer.alloc(bytes);
  write(out);
  return out;
}

function payload(type, value) {
  switch (type) {
    case 'byte': return sized(1, (b) => b.writeInt8(value));
    case 'short': return sized(2, (b) => b.writeInt16BE(value));
    case 'int': return sized(4, (b) => b.writeInt32BE(value));
    // Longs arrive as [high, low].
    case 'long': return Buffer.concat([payload('int', value[0]), payload('int', value[1])]);
    case 'float': return sized(4, (b) => b.writeFloatBE(value));
    case 'double': return sized(8, (b) => b.writeDoubleBE(value));
    case 'string': return short(value);
    case 'byteArray': case 'intArray': case 'longArray': {
      const item = { byteArray: 'byte', intArray: 'int', longArray: 'long' }[type];
      return Buffer.concat([payload('int', value.length), ...value.map((v) => payload(item, v))]);
    }
    case 'list': return Buffer.concat([Buffer.from([TAGS[value.type] ?? 0]), payload('int', value.value.length),
      ...value.value.map((v) => payload(value.type, v))]);
    case 'compound': return Buffer.concat([...Object.entries(value).flatMap(([key, tag]) =>
      [Buffer.from([TAGS[tag.type]]), short(key), payload(tag.type, tag.value)]), Buffer.from([0])]);
    default: throw new Error(`tipe NBT tidak dikenal: ${type}`);
  }
}

const tagged = (value) => {
  if (typeof value === 'string') return { type: 'string', value };
  if (typeof value === 'boolean') return { type: 'byte', value: value ? 1 : 0 };
  if (typeof value === 'number') return { type: 'float', value };
  return value; // already {type, value}
};

// Unnamed network NBT compound.
function compound(values) {
  const tags = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, tagged(v)]));
  return Buffer.concat([Buffer.from([10]), payload('compound', tags)]);
}

// The game reads id, byte length, then NBT. minecraft-data omits the length, so the packet is built here.
function clickPacket(client, id, values) {
  let head;
  try {
    // With no payload the library writes packet id, identifier and one "absent" byte.
    head = client.serializer.createPacketBuffer({ name: 'custom_click_action', params: { id, nbt: undefined } });
    head = head.subarray(0, head.length - 1);
  } catch {
    const packetId = client.state === 'configuration' ? 0x08 : 0x44; // protocol 26.1
    const name = Buffer.from(id, 'utf8');
    head = Buffer.concat([varint(packetId), varint(name.length), name]);
  }
  const nbt = compound(values);
  return Buffer.concat([head, varint(nbt.length), nbt]);
}

class Dialogs {
  constructor({ client, password, log, onNote, onAsk, onBlock = () => {}, delay = 1000 }) {
    Object.assign(this, { client, password, log, onNote, onAsk, onBlock, delay });
    this.seen = '';
    this.current = null;
    this.tries = new Map();
    this.handled = false; // true once login went through a dialog
    this.timers = [];
  }

  onShow(packet) {
    const dialog = parseDialog(packet);
    this.current = dialog;
    const button = dialog.buttons.find(isAuthSubmit);
    // Anything but a password form waits for a person, so the bot must not wander off.
    if (!button) this.onBlock(dialog.title);

    // Servers resend a dialog to update its countdown; print it again only when the code changes.
    const code = dialog.body.join(' ').match(/(?<![\d])\d{4,8}(?![\d])/)?.[0] ?? '';
    const signature = `${dialog.title}|${code}`;
    if (!button && signature === this.seen) return;
    this.seen = signature;
    this.onNote('dialog', `${dialog.title} | ${dialog.body.join(' ')}`);
    this.onNote('dialog isian', dialog.inputs.map((i) => `${i.key} (${i.label})`).join(', ') || '-');
    this.onNote('dialog tombol', dialog.buttons.map((b, n) => `${n + 1}. ${b.label}`).join(', ') || '-');
    if (code) this.log.info(`KODE di dialog "${dialog.title}": ${code}`);

    if (!button || !this.password) {
      this.onAsk(button ? 'Isi AUTH_PASSWORD di .env.' : `Dialog "${dialog.title}": pilih dengan /dialog <nomor>.`);
      return;
    }
    const tries = (this.tries.get(button.id) ?? 0) + 1;
    this.tries.set(button.id, tries);
    if (tries > 2) {
      this.onAsk(`Server menolak password di dialog: ${clip(dialog.body.join(' '), 200) || 'cek AUTH_PASSWORD'}`);
      return;
    }
    this.handled = true;
    this.timers.push(setTimeout(() => this.press(dialog.buttons.indexOf(button) + 1), this.delay));
  }

  press(number) {
    const button = this.current?.buttons[number - 1];
    if (!button) return this.log.error('tombol dialog tidak ada');
    if (!['dynamic/custom', 'custom'].includes(button.type)) {
      return this.log.error(`tombol dialog jenis "${button.type || 'tutup'}" belum didukung`);
    }
    const values = { ...button.additions, ...inputValues(this.current, this.password) };
    this.client.writeRaw(clickPacket(this.client, button.id, values));
    return this.log.info(`Dialog "${this.current.title}": menekan ${button.label}.`);
  }

  stop() { this.timers.forEach(clearTimeout); }
}

module.exports = { Dialogs, parseDialog, inputValues, clickPacket, isAuthSubmit };
