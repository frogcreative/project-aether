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

// Lower case words padded with spaces, for whole word matching.
const words = (text) => ` ${String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
const has = (text, list) => list.some((w) => words(text).includes(` ${w} `));
const score = (label) => (has(label, DANGER) ? 0 : POSITIVE.find(([, list]) => has(label, list))?.[0] ?? 0);

// The single best harmless item, or null when unsure.
function pickItem(title, items) {
  if (has(title, DANGER)) return null;
  const ranked = items.map((item) => ({ item, value: score(item.label) })).sort((a, b) => b.value - a.value);
  if (!ranked.length || !ranked[0].value || ranked[1]?.value === ranked[0].value) return null;
  return ranked[0].item;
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
  constructor({ bot, log, memory, auth, autoUi = true, acceptPack = true }) {
    Object.assign(this, { bot, log, memory, auth, autoUi, acceptPack });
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
    bot._client.on('show_dialog', (packet) => {
      this.note('dialog', clip(JSON.stringify(packet), 500));
      this.asks.add('Server menampilkan dialog. Bot belum bisa mengekliknya.');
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
    if (kind !== 'dialog' && HINT.test(clean)) this.asks.add(clip(clean, 200));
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
    const title = plainText(window.title);
    const items = window.containerItems().map((item) => ({
      slot: item.slot,
      label: plainText(item.customName) || item.displayName,
      name: item.name,
    }));
    this.window = { id: window.id, title, items };
    console.log(`[MONITOR] Server membuka menu "${title}":`);
    for (const i of items) console.log(`[MONITOR]   slot ${i.slot}: ${i.label} (${i.name})`);
    console.log('[MONITOR] Pilih dengan /click <slot>, atau /close.');

    const remembered = JSON.parse(this.memory.getKV('ui_choices') || '{}')[title];
    const choice = items.find((i) => i.label === remembered)
      ?? (this.autoUi && this.fresh() ? pickItem(title, items) : null);
    if (!choice) {
      if (this.fresh()) this.asks.add(`Pilih item di menu "${title}" (/gui lalu /click).`);
      return;
    }
    setTimeout(() => {
      if (this.window?.id !== window.id) return;
      this.log.info(`Menu "${title}": mengeklik ${choice.label}.`);
      this.bot.clickWindow(choice.slot, 0, 0).catch((err) => this.log.error(err.message));
    }, 800);
  }

  show() {
    if (!this.window) return 'Tidak ada menu terbuka.';
    return [`Menu "${this.window.title}"`, ...this.window.items.map((i) => `  ${i.slot}: ${i.label} (${i.name})`)].join('\n');
  }

  // A manual click is remembered and repeated the next time the same menu opens.
  async click(slot) {
    if (!this.window) throw new Error('tidak ada menu terbuka');
    const item = this.window.items.find((i) => i.slot === slot);
    if (item) {
      const choices = JSON.parse(this.memory.getKV('ui_choices') || '{}');
      choices[this.window.title] = item.label;
      this.memory.setKV('ui_choices', JSON.stringify(choices));
    }
    await this.bot.clickWindow(slot, 0, 0);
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

module.exports = { LoginMonitor, pickItem, HINT };
