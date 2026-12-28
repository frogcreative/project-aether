'use strict';

const STOP = /^\W*(?:(?:tolong|coba) )?(?:stop|berhenti|diam|diem)\b|\b(?:stop|berhenti) (?:follow|ikut|ngikut|dulu)|\b(?:diam|diem|tunggu) (?:di ?sini|di ?situ|dulu)\b|\bunfollow\b|\b(?:jangan|gak usah|ga usah|nggak usah|tidak usah) (?:ikut|ngikut|follow|ke ?sini)/;
const KEEP_GOING = /\bjangan (?:stop|berhenti|diam|diem)\b/;
const POSITION = /(?:k|c)oo?rdinat|\bcoords?\b|\bposisi(?:mu| kamu| lu| lo)\b|^\W*posisi\W*$|where are you|\b(?:kamu|lu|lo) di ?mana\b|\bdi ?mana (?:kamu|lu|lo)\b|^\W*di ?mana\W*$/;
// Numbers or somebody else's place mean it is not a question about the bot.
const OTHER_PLACE = /[0-9]|rumah|home|mati|(?:k|c)oo?rdinat ?(?:ku|saya|aku|gw|gue)\b/;
const FOLLOW = /\b(?:follow|ikut|ikuti|ikutin) (?:me|aku|saya|gw|gue)\b|\b(?:follow|ikut|ikuti|ikutin)(?: (?:dong|ya|yuk))?\W*$|\b(?:kesini|ke sini|kemari|come here)\b|^\W*sini\W*$|\bsini dong\b/;

const ACTIVITY = /\b(?:ngapain|lagi apa|tujuan(?:mu| kamu| lu| lo)|what are you doing)\b/;

const ORE_WORDS = { stone: 'stone', batu: 'stone', coal: 'coal', batubara: 'coal', copper: 'copper', tembaga: 'copper',
  iron: 'iron', besi: 'iron', lapis: 'lapis', gold: 'gold', emas: 'gold', redstone: 'redstone', diamond: 'diamond',
  berlian: 'diamond' };
const MINE = new RegExp(`\\b(?:mine|tambang|nambang|cari(?:in|kan)?) +(${Object.keys(ORE_WORDS).join('|')})\\b(?: +(\\d+))?`);

// parseMine reads "mine iron 10" or "cariin diamond".
function parseMine(message) {
  const text = message.toLowerCase();
  const match = text.match(MINE);
  if (!match || /\b(?:jangan|stop|berhenti)\b/.test(text)) return null;
  return { target: ORE_WORDS[match[1]], count: Math.min(64, Math.max(1, Number(match[2] ?? 8))) };
}

// quickCommand reads a chat message with or without the bot's name in it.
function quickCommand(message, botName) {
  const text = message.toLowerCase()
    .replaceAll('aether', '')
    .replaceAll(botName.toLowerCase(), '')
    .trim();
  if (STOP.test(text) && !KEEP_GOING.test(text)) return 'stop';
  if (POSITION.test(text) && !OTHER_PLACE.test(text)) return 'position';
  if (FOLLOW.test(text)) return 'follow';
  if (ACTIVITY.test(text)) return 'activity';
  return null;
}

// parseChat finds which online player wrote a line, whatever rank tags surround the name.
function parseChat(line, names) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = line.match(new RegExp(`^(?:\\[[^\\]]*\\]\\s*|<)*${escaped}(?:\\s*\\[[^\\]]*\\])?\\s*(?:>|:|»)\\s*(.*)$`));
    if (match) return { name, message: match[1] };
  }
  return null;
}

// parseWhisper reads the private message formats of vanilla and common plugins.
function parseWhisper(line) {
  const match = line.match(/^(\S+) (?:whispers to you|membisikimu|berbisik kepadamu): (.*)$/i)
    ?? line.match(/^\[(\S+) -> (?:me|saya|you|aku)\] (.*)$/i);
  return match ? { name: match[1], message: match[2] } : null;
}

// parseWalk accepts "x z" or "x y z". Height is left to the path finder.
function parseWalk(args) {
  const numbers = args.map((a) => Number(a.replace(/,$/, '')));
  if (numbers.length < 2 || numbers.length > 3 || !numbers.every(Number.isFinite)) return null;
  return { x: Math.floor(numbers[0]), z: Math.floor(numbers.at(-1)) };
}

module.exports = { parseMine, quickCommand, parseChat, parseWhisper, parseWalk };
