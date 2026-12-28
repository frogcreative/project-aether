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

const WANTS = /\b(?:kasih|kasi|berikan|serahkan|bawain|bawakan)\b/;
const TO_ME = /\b(?:aku|gw|gue|saya)\b/;
const STASH = /\b(?:taruh|taro|naruh|simpan|simpen|masukin|masukkan)\b.*\b(?:barrel|peti|chest)\b/;
const TAKE = /\b(?:ambil|ambilin|ambilkan|keluarin|keluarkan|tarik)\b.*\b(?:barrel|peti|chest)\b/;
const SMELT = /\b(?:lebur|leburin|leburkan|bakar|bakarin|masak|masakin|smelt)\b/;
const TOOLS = { pickaxe: 'pickaxe', beliung: 'pickaxe', pedang: 'sword', sword: 'sword', kapak: 'axe', axe: 'axe' };
const MATERIALS = { kayu: 'wooden', batu: 'stone', besi: 'iron', iron: 'iron', emas: 'golden', diamond: 'diamond' };
const ITEM_WORDS = [[/\bsemua(?:nya)?\b/, ['*']], [/\b(?:batubara|batu bara|coal|arang)\b/, ['coal', 'charcoal']],
  [/\b(?:batu|stone|cobble\w*)\b/, ['cobblestone', 'stone']], [/\bkayu\b/, ['_log', '_planks']],
  [/\b(?:besi|iron)\b/, ['raw_iron', 'iron_ingot']], [/\b(?:emas|gold)\b/, ['raw_gold', 'gold_ingot']],
  [/\b(?:tembaga|copper)\b/, ['raw_copper', 'copper_ingot']], [/\b(?:diamond|berlian)\b/, ['diamond']],
  [/\bredstone\b/, ['redstone']], [/\blapis\b/, ['lapis_lazuli']], [/\b(?:obor|torch)\b/, ['torch']],
  [/\bwol\b/, ['_wool']], [/\broti\b/, ['bread']], [/\bapel\b/, ['apple']],
  [/\bdaging\b/, ['cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'beef', 'porkchop', 'mutton', 'chicken']],
  [/\bmakanan\b/, ['bread', 'apple', 'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'carrot', 'baked_potato']]];

// A tool name with or without its material, otherwise a plain material.
function itemsIn(text) {
  const tool = Object.keys(TOOLS).find((word) => new RegExp(`\\b${word}\\b`).test(text));
  if (tool) {
    const material = Object.keys(MATERIALS).find((word) => new RegExp(`\\b${word}\\b`).test(text));
    return [material ? `${MATERIALS[material]}_${TOOLS[tool]}` : `_${TOOLS[tool]}`];
  }
  return ITEM_WORDS.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

// parseOrder reads the everyday requests that need no AI. Null leaves the message to the other readers.
function parseOrder(message) {
  const text = message.toLowerCase().replaceAll('aether', ' ').trim();
  if (/\b(?:jangan|gak usah|ga usah|nggak usah|tidak usah)\b/.test(text)) return null;
  const give = WANTS.test(text) && TO_ME.test(text);
  const stash = STASH.test(text);
  const items = itemsIn(text);
  const explicit = text.match(/\b\d+\b/) ? Math.min(2304, Math.max(1, Number(text.match(/\b\d+\b/)[0]))) : null;
  const count = Math.min(64, explicit ?? 8);
  const smelt = SMELT.test(text);
  const pickUp = /\b(?:ambil|pungut)\b.*\b(?:pickaxe|pedang|sword|barang|item|drop)/.test(text) && !TAKE.test(text);
  if (TAKE.test(text) && !stash) return { type: 'take', items, explicit, give };
  if (/\b(?:tebang|cari(?:in|kan)?|ambil(?:in|kan)?) +(?:kayu|pohon)\b/.test(text)) return { type: 'wood', count, give, stash, pickUp };
  const mine = parseMine(text);
  if (mine) return { type: 'mine', ...mine, give, stash, pickUp, smelt };
  if (/\bini rumah (?:kita|kamu|lu|lo|mu)\b|\bset ?home\b/.test(text)) return { type: 'set_home' };
  if (smelt) return { type: 'smelt', items, explicit };
  if (stash) return { type: 'stash', items };
  if (/\bpulang\b|\b(?:balik|kembali)(?: ke)? (?:rumah|home)\b|\bgo home\b/.test(text)) return { type: 'home' };
  if (give) return items || /\b(?:ke|buat) (?:aku|gw|gue|saya)\b/.test(text) ? { type: 'give', items, explicit } : null;
  if (pickUp) return { type: 'collect' };
  return null;
}

const SPLIT = /\s*(?:[,;]|\b(?:terus|trus|lalu|habis itu|abis itu|setelah itu|sesudah itu|kemudian|dan|then)\b)\s*/;
const FILLER = /^(?:(?:halo|hai|hei|hey|tolong|coba|dong|ya|yah|oke|ok|bisa|makasih|thanks|please|\d+)\s*|[\W_])*$/;

// parseChain reads "cari besi 32, lebur, taruh di barrel". Null means it is not a chain of requests.
function parseChain(message) {
  const parts = message.toLowerCase().replaceAll('aether', ' ').split(SPLIT)
    .map((p) => p.trim()).filter((p) => !FILLER.test(p));
  if (parts.length < 2) return null;
  const orders = [];
  let unknown = null;
  for (const part of parts) {
    let order = parseOrder(part) ?? (/\b(?:ikut|follow)|\bsini\b/.test(part) && quickCommand(part, 'aether') === 'follow'
      ? { type: 'follow' } : null);
    // "cari kayu dan batu": a bare item borrows the verb before it.
    const before = orders.at(-1)?.type;
    if (!order && (before === 'mine' || before === 'wood') && /^(?:batu|besi|diamond|emas|batubara|kayu|coal|iron)(?: +\d+)?$/.test(part)) {
      order = parseOrder(`cari ${part}`);
    }
    if (order) orders.push(order);
    else unknown ??= part;
  }
  if (!orders.length) return null;
  return unknown ? { unknown } : { orders };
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

module.exports = { parseChain, parseOrder, parseMine, quickCommand, parseChat, parseWhisper, parseWalk };
