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

function parseDialog(packet) {
  const dialog = simplify(packet.dialog?.data ?? packet.dialog) ?? {};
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
    buttons: actions.map((a) => ({
      label: plainText(a.label),
      type: String(a.action?.type ?? '').replace('minecraft:', ''),
      id: a.action?.id ?? '',
      additions: a.action?.additions ?? a.action?.payload ?? {},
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

// Unnamed network NBT compound: strings, booleans (bytes) and numbers (floats).
function compound(values) {
  const parts = [Buffer.from([10])];
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string') parts.push(Buffer.from([8]), short(key), short(value));
    else if (typeof value === 'boolean') parts.push(Buffer.from([1]), short(key), Buffer.from([value ? 1 : 0]));
    else if (typeof value === 'number') {
      const float = Buffer.alloc(4);
      float.writeFloatBE(value);
      parts.push(Buffer.from([5]), short(key), float);
    }
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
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
  constructor({ client, password, log, onNote, onAsk, delay = 1000 }) {
    Object.assign(this, { client, password, log, onNote, onAsk, delay });
    this.current = null;
    this.tries = new Map();
    this.handled = false; // true once login went through a dialog
    this.timers = [];
  }

  onShow(packet) {
    const dialog = parseDialog(packet);
    this.current = dialog;
    this.onNote('dialog', `${dialog.title} | ${dialog.body.join(' ')}`);
    this.onNote('dialog isian', dialog.inputs.map((i) => `${i.key} (${i.label})`).join(', ') || '-');
    this.onNote('dialog tombol', dialog.buttons.map((b, n) => `${n + 1}. ${b.label} [${b.id}]`).join(', ') || '-');

    const button = dialog.buttons.find(isAuthSubmit);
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
