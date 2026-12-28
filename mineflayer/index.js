'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { quickCommand, parseChat, parseWhisper, parseWalk, parseMine } = require('./commands');
const { Logger, findPlayer } = require('./lib/util');
const { Memory } = require('./lib/memory');
const { Personality } = require('./lib/personality');
const { Groq } = require('./lib/llm');
const { Brain } = require('./lib/brain');
const { Auth } = require('./lib/auth');
const { LoginMonitor } = require('./lib/monitor');
const { Dialogs } = require('./lib/dialog');
const { Doctor } = require('./lib/diagnose');
const { version } = require('./package.json');

const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const flag = (name) => !/^(false|0|no)$/i.test(env[name] ?? '');
const config = {
  host: env.MC_HOST || '127.0.0.1',
  port: Number(env.MC_PORT || 25565),
  username: env.MC_USERNAME || 'Aether',
  version: env.MC_VERSION || false,
  password: env.AUTH_PASSWORD || '',
  planEveryMs: Number(env.PLAN_INTERVAL_SECONDS || 180) * 1000,
  allow: { break: flag('ALLOW_BREAKING'), build: flag('ALLOW_BUILDING'), hunt: flag('ALLOW_HUNTING') },
  autoUi: flag('AUTO_UI'),
  joinCommands: (env.JOIN_COMMANDS || '').split(',').map((c) => c.trim()).filter(Boolean),
  menuClick: (env.MENU_CLICK || '').split(',').map((r) => r.trim()).filter(Boolean),
  acceptPack: flag('ACCEPT_RESOURCE_PACK'),
  database: env.DATABASE_PATH || path.join(__dirname, 'data', 'aether.db'),
};

const log = new Logger();
const memory = new Memory(config.database);
const persona = new Personality(memory);
const llm = env.GROQ_API_KEY && env.GROQ_MODEL
  ? new Groq({ apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL, maxTokens: Number(env.GROQ_MAX_TOKENS || 250) })
  : null;

let session = null; // { bot, brain, auth, monitor }
let wanted = true;
let retryTimer = null;
let retryDelay = 10000;
let paused = false;

// System lines go to login and the monitor; player lines go to the brain.
function onLine({ bot, brain, auth, monitor }, line, position, sender) {
  if (position === 'game_info') return;
  console.log(`[CHAT] ${line}`);
  if (sender && sender === bot.player?.uuid) return;
  const others = Object.keys(bot.players).filter((n) => n !== bot.username);

  const whisper = parseWhisper(line);
  if (whisper && others.includes(whisper.name)) return brain.onChat(whisper.name, whisper.message, true);
  const parsed = parseChat(line, others);
  if (parsed) return brain.onChat(parsed.name, parsed.message);
  const byId = sender && others.find((n) => bot.players[n].uuid === sender);
  if (byId) return brain.onChat(byId, line);

  auth.onLine(line);
  monitor.note('server', line);
  // Some chat plugins print the bare text. Only quick commands are trusted then.
  if (others.length === 1 && !line.startsWith('[') && !/joined|left|bergabung|keluar/i.test(line)
    && /aether/i.test(line) && quickCommand(line, bot.username)) brain.onChat(others[0], line);
}

function connect() {
  clearTimeout(retryTimer);
  log.info(`Menghubungkan ke ${config.host}:${config.port} sebagai ${config.username}...`);
  const bot = mineflayer.createBot({
    host: config.host, port: config.port, username: config.username, version: config.version, auth: 'offline',
  });
  bot.loadPlugin(pathfinder);
  const brain = new Brain({ bot, goals, Vec3, memory, persona, llm, log, allow: config.allow, planEveryMs: config.planEveryMs,
    humanChat: flag('HUMAN_CHAT') });
  brain.paused = paused;
  const auth = new Auth(bot, config.password, log);
  const monitor = new LoginMonitor({ bot, log, memory, auth, autoUi: config.autoUi, acceptPack: config.acceptPack,
    rules: config.menuClick });
  // Dialogs can arrive before the bot has joined the world.
  const dialogs = new Dialogs({ client: bot._client, password: config.password, log,
    onNote: (kind, text) => monitor.note(kind, text), onAsk: (text) => monitor.asks.add(text) });
  bot._client.on('show_dialog', (packet) => brain.safely(() => dialogs.onShow(packet)));
  const doctor = new Doctor(bot);
  bot.on('physicsTick', () => doctor.tick());
  const watcher = setInterval(() => brain.safely(() => {
    const report = doctor.watch(brain.current?.activity);
    if (!report) return;
    console.log(`[AETHER] Bot tidak maju.\n${report}`);
    brain.unstick();
  }), 10000);
  const current = { bot, brain, auth, monitor, dialogs, doctor };
  session = current;
  const startedAt = Date.now();
  let joined = false;
  const joinTimers = [];
  let pulled = 0;

  monitor.attach();
  bot.on('spawn', () => {
    const movements = new Movements(bot);
    // Never dig or place while walking, so buildings stay intact.
    movements.canDig = false;
    movements.allow1by1towers = false;
    movements.allowParkour = false;
    movements.scafoldingBlocks = [];
    movements.maxDropDown = 3;
    movements.liquidCost = 6; // walk around water when there is a way
    bot.pathfinder.setMovements(movements);
    // The server's player box is a float 0.6 wide. At exactly 0.3 a bot touching a wall overlaps it
    // by a hair and every later move is rejected (prismarine-physics issue 169).
    bot.physics.playerHalfWidth = Math.fround(0.6) / 2 + 1e-6;
    if (joined) return brain.safely(() => brain.onRespawn());
    joined = true;
    log.info(`Masuk (Minecraft ${bot.version}). Posisi: ${brain.where()}`);
    auth.onJoin(dialogs.handled);
    monitor.onSpawn();
    brain.start();
    if (config.joinCommands.length) {
      config.joinCommands.forEach((text, n) => joinTimers.push(setTimeout(() => {
        log.info(`Perintah join: ${text}`);
        bot.chat(text);
      }, 5000 + n * 3000)));
    }
  });
  bot.on('messagestr', (line, position, _json, sender) => brain.safely(() => onLine(current, line, position, sender)));
  bot.on('death', () => brain.safely(() => brain.onDeath()));
  bot.on('entityHurt', (entity) => brain.safely(() => brain.onHurt(entity)));
  bot._client.on('death_combat_event', (packet) => brain.safely(() => brain.onDeathMessage(packet.message)));
  // The server moved the bot: a teleport, or a rejected step.
  bot.on('forcedMove', () => brain.safely(() => {
    const detail = doctor.pulled();
    if (Date.now() - pulled < 30000) return;
    pulled = Date.now();
    log.info(`Server memindahkan bot: ${detail}`);
  }));
  bot.on('kicked', (reason) => monitor.onKick(reason));
  bot.on('error', (err) => log.error(err.message));
  bot.on('end', (reason) => {
    brain.safely(() => brain.stop());
    auth.stop();
    dialogs.stop();
    clearInterval(watcher);
    joinTimers.forEach(clearTimeout);
    monitor.stop();
    if (session !== current) return;
    session = null;
    if (!wanted) return log.info('Terputus.');
    retryDelay = Date.now() - startedAt < 60000 ? Math.min(retryDelay * 2, 120000) : 10000;
    log.info(`Terputus (${reason}). Coba lagi ${retryDelay / 1000} detik.`);
    retryTimer = setTimeout(connect, retryDelay);
  });
}

function disconnect() {
  wanted = false;
  clearTimeout(retryTimer);
  session?.bot.quit();
}

const help = `/help /status /connect /disconnect /chat <pesan> /goals /memory /inventory /errors
/walk <x> <y> <z> | /walk <x> <z>   /mine <ore> [jumlah]   /follow <nama>   /pos   /diag
/stop (jeda AI)   /resume   /monitor   /gui   /click <slot> [kanan]   /use <1-9>   /close   /dialog <nomor>   /exit`;

function list(title, rows) {
  console.log(`${title} (${rows.length})`);
  for (const row of rows) console.log(` - ${row}`);
}

function status() {
  const bot = session?.bot;
  const state = session?.brain.status() ?? { goal: '-', activity: 'diam' };
  console.log(`Koneksi   : ${bot?.entity ? 'Connected' : wanted ? 'Menghubungkan' : 'Disconnected'}`);
  if (bot?.entity) {
    console.log(`Posisi    : ${session.brain.where()}\nHealth    : ${bot.health}  Hunger: ${bot.food}`);
  }
  console.log(`Tujuan    : ${state.goal}\nAktivitas : ${state.activity}\nAI dijeda : ${paused}`);
  console.log(llm ? `Groq      : ${llm.usage.requests} request, ${llm.usage.failures} gagal, token ${llm.usage.promptTokens} masuk / ${llm.usage.completionTokens} keluar`
    : 'Groq      : nonaktif (isi GROQ_API_KEY dan GROQ_MODEL)');
}

async function command(line) {
  const [name, ...args] = line.trim().split(/\s+/);
  const offline = () => !session?.bot.entity && (log.info('Belum masuk ke server.'), true);
  switch (name) {
    case '': return;
    case '/help': return console.log(help);
    case '/exit':
      disconnect();
      session?.brain.stop();
      memory.close();
      return process.exit(0);
    case '/status': return status();
    case '/connect':
      if (session) return log.info('Sudah terhubung.');
      wanted = true;
      retryDelay = 10000;
      return connect();
    case '/disconnect': return disconnect();
    case '/goals': return list('Tujuan terbaru', memory.goals(15));
    case '/memory':
      list('Pengalaman', memory.experiences(15));
      return list('Lokasi', memory.locations(15).map((l) => `${l.name} dim=${l.dim} (${l.x.toFixed(0)}, ${l.y.toFixed(0)}, ${l.z.toFixed(0)}) ${l.note}`));
    case '/errors': return list('Riwayat error', log.errors);
    case '/stop':
      paused = true;
      session?.brain.setPaused(true);
      return console.log('AI dijeda. /resume untuk lanjut.');
    case '/resume':
      paused = false;
      session?.brain.setPaused(false);
      return console.log('AI dilanjutkan.');
    case '/monitor': return session ? session.monitor.summary() : log.info('Belum terhubung.');
    case '/gui': return console.log(session?.monitor.show() ?? 'Belum terhubung.');
    case '/click':
      if (!session || !Number.isInteger(Number(args[0]))) return console.log('pakai: /click <slot>');
      return session.monitor.click(Number(args[0]), args[1] === 'kanan');
    case '/close': return session?.monitor.close();
    // Works before joining too, since some dialogs block the join.
    case '/dialog': return session ? session.dialogs.press(Number(args[0])) : log.info('Belum terhubung.');
    default:
  }
  if (offline()) return;
  const { bot, brain } = session;
  switch (name) {
    case '/walk': {
      const target = parseWalk(args);
      if (!target) return console.log('pakai: /walk <x> <y> <z> atau /walk <x> <z>');
      if (paused) return console.log('AI sedang dijeda; /resume dulu.');
      if (!brain.walkOrder(target.x, target.z)) return log.info('Ditolak: bot sedang menghadapi bahaya.');
      return console.log(`Oke, jalan ke X ${target.x}, Z ${target.z}.`);
    }
    case '/follow':
      if (!args[0] || !findPlayer(bot, args[0])) return console.log('pakai: /follow <nama pemain yang online>');
      if (paused) return console.log('AI sedang dijeda; /resume dulu.');
      return brain.obey(findPlayer(bot, args[0]).username, 'follow');
    case '/mine': {
      const order = parseMine(`mine ${args.join(' ')}`);
      if (!order) return console.log('pakai: /mine <stone|coal|copper|iron|lapis|gold|redstone|diamond> [jumlah]');
      if (paused) return console.log('AI sedang dijeda; /resume dulu.');
      if (!brain.mineOrder(order.target, order.count)) return log.info('Ditolak: bot sedang sibuk atau menambang dimatikan.');
      return console.log(`Oke, cari ${order.target} x${order.count}.`);
    }
    case '/pos': return log.info(brain.where());
    case '/diag': return console.log(session.doctor.report());
    case '/use': {
      const number = Number(args[0]);
      if (!Number.isInteger(number) || number < 1 || number > 9) return console.log('pakai: /use <1-9>');
      bot.setQuickBarSlot(number - 1);
      return setTimeout(() => bot.activateItem(), 300);
    }
    // Sent as typed, so the operator can run server commands.
    case '/chat': return bot.chat(args.join(' '));
    case '/inventory': return list('Inventory', bot.inventory.items()
      .map((i) => `${i.name} x${i.count}${i.slot >= 36 && i.slot <= 44 ? ` (hotbar ${i.slot - 35})` : ''}`));
    default: return console.log('perintah tidak dikenal; /help');
  }
}

process.on('unhandledRejection', (err) => log.error(err?.message ?? String(err)));
console.log(`Project Aether ${version} (Mineflayer). Ketik /help.`);
if (!llm) log.info('AI (Groq) nonaktif: isi GROQ_API_KEY dan GROQ_MODEL di .env.');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  command(line).catch((err) => log.error(err.message));
});
if (flag('AUTO_CONNECT')) connect();
else wanted = false;
