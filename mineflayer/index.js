'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { quickCommand, parseChat, parseWalk } = require('./commands');
const { version } = require('./package.json');

const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const config = {
  host: process.env.MC_HOST || '127.0.0.1',
  port: Number(process.env.MC_PORT || 25565),
  username: process.env.MC_USERNAME || 'Aether',
  version: process.env.MC_VERSION || false,
  password: process.env.AUTH_PASSWORD || '',
};

const log = (text) => console.log(`[AETHER] ${text}`);
let bot;
let lastAuth = 0;

const say = (text) => bot.chat(text.slice(0, 250));

function where() {
  const p = bot.entity.position.floored();
  return `X ${p.x}, Y ${p.y}, Z ${p.z}`;
}

function stop() {
  bot.pathfinder.setGoal(null);
  bot.clearControlStates();
}

function follow(name) {
  const target = bot.players[name]?.entity;
  if (!target) {
    say(`Aku belum lihat kamu. Aku di ${where()}, mendekat ya.`);
    return;
  }
  bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true);
  say('Oke, aku ikut kamu.');
}

function walk(x, z) {
  log(`Jalan ke X ${x}, Z ${z}`);
  bot.pathfinder.setGoal(new goals.GoalNearXZ(x, z, 1));
}

// Register then login on every join. AuthMe refuses the one that does not apply.
function loginOnJoin(current) {
  if (!config.password) return log('AUTH_PASSWORD kosong, login dilewati.');
  const send = (command, label) => {
    lastAuth = Date.now();
    current.chat(command);
    log(`Mengirim ${label}.`);
  };
  const timers = [
    setTimeout(() => send(`/register ${config.password}`, '/register'), 1500),
    setTimeout(() => send(`/login ${config.password}`, '/login'), 3500),
  ];
  current.once('end', () => timers.forEach(clearTimeout));
}

// AuthMe asks through system messages; player chat is never treated as a prompt.
function authenticate(line) {
  if (!config.password || Date.now() - lastAuth < 5000) return;
  if (line.includes('/register')) bot.chat(`/register ${config.password}`);
  else if (line.includes('/login')) bot.chat(`/login ${config.password}`);
  else return;
  lastAuth = Date.now();
  log('Mengirim login AuthMe.');
}

function mentionsBot(text) {
  const lower = text.toLowerCase();
  return lower.includes('aether') || lower.includes(bot.username.toLowerCase());
}

// Some chat plugins print only the text, so fall back to the sender id sent with it.
function speakerOf(line, sender, others) {
  const parsed = parseChat(line, others);
  if (parsed) return parsed;
  const name = sender && others.find((n) => bot.players[n].uuid === sender);
  if (name) return { name, message: line };
  // With no id either, only a lone player can be the one who called.
  if (others.length === 1 && mentionsBot(line) && !line.startsWith('[')) return { name: others[0], message: line };
  return null;
}

function onLine(line, position, _json, sender) {
  console.log(`[CHAT] ${line}`);
  if (sender && sender === bot.player?.uuid) return;
  const others = Object.keys(bot.players).filter((n) => n !== bot.username);
  const chat = speakerOf(line, sender, others);
  if (!chat) {
    if (position !== 'chat') authenticate(line);
    if (mentionsBot(line)) log(`Pengirim tidak diketahui (jenis: ${position}, pemain lain: ${others.join(', ') || 'tidak ada'}).`);
    return;
  }
  if (!mentionsBot(chat.message) && others.length !== 1) return;

  switch (quickCommand(chat.message, bot.username)) {
    case 'position':
      say(`Aku di koordinat ${where()}.`);
      break;
    case 'follow':
      follow(chat.name);
      break;
    case 'stop':
      stop();
      say('Oke, aku diam.');
      break;
  }
}

function connect() {
  log(`Menghubungkan ke ${config.host}:${config.port} sebagai ${config.username}...`);
  bot = mineflayer.createBot({
    host: config.host,
    port: config.port,
    username: config.username,
    version: config.version,
    auth: 'offline',
  });
  bot.loadPlugin(pathfinder);
  const current = bot;
  // "once", because spawn also fires after a respawn.
  current.once('spawn', () => loginOnJoin(current));

  bot.on('spawn', () => {
    const movements = new Movements(bot);
    // Never dig or place while walking, so buildings stay intact.
    movements.canDig = false;
    movements.allow1by1towers = false;
    movements.scafoldingBlocks = [];
    bot.pathfinder.setMovements(movements);
    log(`Masuk (Minecraft ${bot.version}). Posisi: ${where()}`);
  });
  bot.on('messagestr', onLine);
  bot.on('goal_reached', () => log(`Sampai di ${where()}`));
  bot.on('path_update', (r) => { if (r.status === 'noPath') log('Tidak ada jalur.'); });
  // The server moved the bot: a teleport, or a rejected step.
  bot.on('forcedMove', () => log(`Server memindahkan bot ke ${where()}`));
  bot.on('death', () => { log('Mati, respawn...'); stop(); });
  bot.on('kicked', (reason) => log(`Di-kick: ${JSON.stringify(reason)}`));
  bot.on('error', (err) => log(`Error: ${err.message}`));
  bot.on('end', (reason) => {
    log(`Terputus (${reason}). Coba lagi 10 detik.`);
    setTimeout(connect, 10_000);
  });
}

const help = '/walk <x> <y> <z> | /walk <x> <z> | /follow <nama> | /stop | /pos | /chat <pesan> | /exit';

function onInput(line) {
  const [command, ...args] = line.trim().split(/\s+/);
  if (command === '/exit') process.exit(0);
  if (command === '/help') return console.log(help);
  if (!bot?.entity) return log('Belum masuk ke server.');
  switch (command) {
    case '/walk': {
      const target = parseWalk(args);
      return target ? walk(target.x, target.z) : console.log('pakai: /walk <x> <y> <z> atau /walk <x> <z>');
    }
    case '/follow':
      return follow(args[0]);
    case '/stop':
      return stop();
    case '/pos':
      return log(where());
    case '/chat':
      return say(args.join(' '));
    default:
      if (command) console.log(help);
  }
}

console.log(`Project Aether ${version} (Mineflayer). Ketik /help.`);
readline.createInterface({ input: process.stdin }).on('line', onInput);
connect();
