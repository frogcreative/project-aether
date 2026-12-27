'use strict';

const clip = (text, max) => {
  const chars = [...String(text)];
  return chars.length > max ? chars.slice(0, max).join('') : String(text);
};

// Chat from the model never starts with "/", so it cannot run a command.
const safeChat = (text) => clip(String(text).replace(/\s+/g, ' ').trim().replace(/^[/\s]+/, ''), 200);

// Flattens chat components: plain strings, JSON, or NBT wrapped as {type, value}.
function plainText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    if (/^\s*[[{"]/.test(value)) {
      try { return plainText(JSON.parse(value)); } catch { /* ordinary text that starts with a bracket */ }
    }
    return value.replace(/§./g, '');
  }
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value)) return value.map(plainText).join('');
  if (typeof value.type === 'string' && 'value' in value) return plainText(value.value);
  let out = plainText(value.text ?? value[''] ?? value.translate ?? '');
  const args = value.with?.value?.value ?? value.with;
  if (Array.isArray(args)) out += ` ${args.map(plainText).join(' ')}`;
  if (value.extra) out += plainText(value.extra);
  return out;
}

// Ignores the Floodgate prefix and space replacement in names.
const plainName = (name) => String(name).trim().replace(/^[.*]+/, '').toLowerCase().replaceAll('_', ' ');

function findPlayer(bot, name) {
  const want = plainName(name);
  return Object.values(bot.players)
    .find((p) => p.username !== bot.username && plainName(p.username) === want);
}

const horizontal = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

class Logger {
  constructor() { this.errors = []; }

  info(text) { console.log(`[AETHER] ${text}`); }

  error(text) {
    console.log(`[AETHER][ERROR] ${text}`);
    this.errors.push(`${new Date().toLocaleTimeString('id-ID')} ${text}`);
    if (this.errors.length > 30) this.errors.shift();
  }
}

module.exports = { clip, safeChat, plainText, plainName, findPlayer, horizontal, Logger };
