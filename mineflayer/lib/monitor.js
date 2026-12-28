'use strict';

const { plainText, clip } = require('./util');

// Words that suggest the server wants something from the player.
const HINT = /\/(register|reg|login|l|verify|captcha|pin|2fa)\b|\bketik\b|\bklik\b|\bclick\b|\btype\b|captcha|verif|setuju|accept|agree|\bpilih\b|choose|select|password|kata sandi|discord\.gg/i;

const DANGER = ['buy', 'beli', 'purchase', 'pay', 'bayar', 'delete', 'hapus', 'reset', 'wipe', 'transfer', 'sell', 'jual',
  'shop', 'toko', 'store', 'donate', 'donasi', 'donation', 'rank', 'vip', 'decline', 'deny', 'reject', 'tolak', 'disagree',
  'tidak', 'no', 'not', 'don t', 'leave', 'keluar', 'quit', 'exit', 'disconnect', 'trade', 'duel', 'pvp', 'teleport',
  'tpa', 'invite', 'party', 'guild', 'clan', 'undangan', 'bet', 'gacha', 'crate'];
const POSITIVE = [
  [100, ['agree', 'accept', 'setuju', 'terima', 'understand', 'mengerti', 'paham']],
  [80, ['continue', 'lanjut', 'lanjutkan', 'next', 'selanjutnya', 'proceed']],
  [70, ['survival']],
  [65, ['play', 'main', 'join', 'masuk', 'start', 'mulai', 'enter']],
];

// Many servers write menus in small capitals, which would not match ordinary letters.
const SMALL_CAPS = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ';
const ordinary = (text) => [...String(text).normalize('NFKC')]
  .map((c) => (SMALL_CAPS.includes(c) ? String.fromCharCode(97 + SMALL_CAPS.indexOf(c)) : c)).join('');

// Lower case words padded with spaces, for whole word matching.
const words = (text) => ` ${ordinary(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
const has = (text, list) => list.some((w) => words(text).includes(` ${w} `));
const score = (label) => (has(label, DANGER) ? 0 : POSITIVE.find(([, list]) => has(label, list))?.[0] ?? 0);

// The single best harmless item, or null when unsure.
function pickItem(title, items) {
  if (has(title, DANGER)) return null;
  const ranked = items.map((item) => ({ item, value: score(item.label) })).sort((a, b) => b.value - a.value);
  if (!ranked.length || !ranked[0].value || ranked[1]?.value === ranked[0].value) return null;
  return ranked[0].item;
}

// MENU_CLICK rules: a slot number or words from the item name, tried in order.
function ruleItem(rules, items) {
  for (const rule of rules) {
    const found = items.find((i) => (/^\d+$/.test(rule) ? i.slot === Number(rule) : words(i.label).includes(words(rule))));
    if (found) return found;
  }
  return null;
}

function itemLabel(item) {
  const component = item.components?.find((c) => c.type === 'item_name')?.data;
  return plainText(item.customName).trim() || plainText(component).trim() || item.displayName;
}

const ADVICE = [
  [/captcha|verif|bot/i, 'Server meminta verifikasi anti-bot. Kecualikan bot di plugin captcha/anti-bot.'],
  [/already|sudah (login|online|masuk)|same (name|username)/i, 'Nama bot sedang dipakai. Pakai MC_USERNAME lain atau tutup sesi lama.'],
  [/password|kata sandi|wrong/i, 'Cek AUTH_PASSWORD di .env.'],
  [/time(d)? ?out|too long|terlalu lama|login|register/i, 'Login/register tidak selesai tepat waktu. Lihat permintaan server di atas.'],
  [/whitelist/i, 'Tambahkan nama bot ke whitelist.'],
  [/fly|speed|cheat|hack|movement/i, 'Anti-cheat menendang bot. Beri pengecualian untuk bot.'],
  [/throttl|too fast|wait before|terlalu cepat/i, 'Reconnect terlalu cepat. Tunggu sebentar.'],
  [/vpn|proxy|hosting/i, 'Server memblokir IP VPS (anti-VPN). Kecualikan IP bot.'],
  [/outdated|version|versi/i, 'Cek MC_VERSION dan ViaVersion/ViaBackwards.'],
];

class LoginMonitor {
  constructor({ bot, log, memory, auth, autoUi = true, acceptPack = true, rules = [], delay = 1500 }) {
    Object.assign(this, { bot, log, memory, auth, autoUi, acceptPack, rules, delay });
    this.clicks = new Map(); // automatic clicks per menu title, so a reopening menu cannot loop
    this.joinedAt = Date.now();
    this.spawned = false;
    this.notes = [];
    this.asks = new Set();
    this.window = null;
    this.timers = [];
  }

  attach() {
    const bot = this.bot;
    bot.on('title', (text, type) => this.note(type || 'title', plainText(text)));
    bot.on('actionBar', (message) => this.note('actionbar', plainText(message.toString())));
    bot.on('bossBarCreated', (bar) => this.note('bossbar', plainText(bar.title.toString())));
    bot.on('windowOpen', (window) => this.onWindow(window));
    bot.on('windowClose', () => { this.window = null; });
    bot.on('resourcePack', () => {
      this.note('resource pack', this.acceptPack ? 'diminta server, diterima' : 'diminta server');
      if (this.acceptPack) bot.acceptResourcePack();
    });
  }

  fresh() { return Date.now() - this.joinedAt < 120000; }

  note(kind, text) {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean || !this.fresh()) return;
    const line = `${kind}: ${clip(clean, 500)}`;
    if (this.notes.includes(line)) return;
    this.notes.push(line);
    if (this.notes.length > 40) this.notes.shift();
    console.log(`[MONITOR] ${line}`);
    if (!kind.startsWith('dialog') && HINT.test(clean)) this.asks.add(clip(clean, 200));
  }

  onSpawn() {
    this.spawned = true;
    this.timers = [
      setTimeout(() => {
        if (this.bot.inventory.items().some((i) => i.name === 'filled_map')) {
          this.asks.add('Bot diberi peta: kemungkinan captcha gambar, yang tidak bisa dibaca bot.');
        }
      }, 5000),
      setTimeout(() => this.summary(), 30000),
    ];
  }

  onWindow(window) {
    if (this.bot.aetherBusy) return;
    // Crafting tables and furnaces are the bot's own work, not server menus.
    if (/crafting|furnace|smoker/.test(String(window.type ?? ''))) return;
    this.window = { id: window.id, title: plainText(window.title), source: window };
    // Many menu plugins fill the chest after opening it, so read it a little later.
    this.timers.push(setTimeout(() => this.handleMenu(window.id), this.delay));
  }

  items() {
    return (this.window?.source.containerItems() ?? [])
      .map((item) => ({ slot: item.slot, label: itemLabel(item), name: item.name }));
  }

  handleMenu(id) {
    if (this.window?.id !== id) return;
    const { title } = this.window;
    const items = this.items();
    console.log(this.show());
    console.log('[MONITOR] Pilih dengan /click <slot>, atau /close.');

    const saved = JSON.parse(this.memory.getKV('ui_choices') || '{}')[title];
    const choice = (saved && (items.find((i) => i.label === saved.label) ?? items.find((i) => i.slot === saved.slot)))
      ?? (this.fresh() ? ruleItem(this.rules, items) ?? (this.autoUi ? pickItem(title, items) : null) : null);
    const done = this.clicks.get(title) ?? 0;
    if (!choice || done >= 3) {
      if (this.fresh()) this.asks.add(`Pilih item di menu "${title}" (/gui lalu /click).`);
      return;
    }
    this.clicks.set(title, done + 1);
    this.log.info(`Menu "${title}": mengeklik ${choice.label} (slot ${choice.slot}).`);
    this.bot.clickWindow(choice.slot, 0, 0).catch((err) => this.log.error(`klik menu gagal: ${err.message}`));
  }

  show() {
    if (!this.window) return 'Tidak ada menu terbuka.';
    const items = this.items();
    return [`[MONITOR] Menu "${this.window.title}"`,
      ...(items.length ? items.map((i) => `[MONITOR]   slot ${i.slot}: ${i.label} (${i.name})`) : ['[MONITOR]   (kosong)'])].join('\n');
  }

  // A manual click is remembered and repeated the next time the same menu opens.
  async click(slot, right = false) {
    if (!this.window) throw new Error('tidak ada menu terbuka');
    const item = this.items().find((i) => i.slot === slot);
    if (item) {
      const choices = JSON.parse(this.memory.getKV('ui_choices') || '{}');
      choices[this.window.title] = { label: item.label, slot };
      this.memory.setKV('ui_choices', JSON.stringify(choices));
    }
    await this.bot.clickWindow(slot, right ? 1 : 0, 0);
  }

  close() {
    if (this.bot.currentWindow) this.bot.closeWindow(this.bot.currentWindow);
    this.window = null;
  }

  summary() {
    const lines = ['===== MONITOR LOGIN ====='];
    lines.push(`Status       : ${this.spawned ? 'sudah masuk dunia' : 'belum masuk dunia'}`);
    lines.push(`Sudah dikirim: ${this.auth?.sent.join(', ') || '-'}`);
    lines.push('Diminta server:');
    lines.push(...(this.asks.size ? [...this.asks].map((a) => `  - ${a}`) : ['  (tidak ada permintaan yang terbaca)']));
    lines.push('Pesan terakhir:');
    lines.push(...this.notes.slice(-8).map((n) => `  ${n}`));
    lines.push('=========================');
    console.log(lines.join('\n'));
  }

  onKick(reason) {
    const text = plainText(reason) || JSON.stringify(reason);
    this.log.error(`di-kick: ${text}`);
    this.summary();
    const advice = ADVICE.find(([pattern]) => pattern.test(text))?.[1];
    if (advice) console.log(`[MONITOR] Saran: ${advice}`);
  }

  stop() { this.timers.forEach(clearTimeout); }
}

module.exports = { LoginMonitor, pickItem, ruleItem, HINT };
