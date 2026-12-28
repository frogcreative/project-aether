'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { Vec3, goals, fakeBot } = require('./fake');
const { Memory } = require('../lib/memory');
const { Personality } = require('../lib/personality');
const { Brain } = require('../lib/brain');
const { Auth } = require('../lib/auth');
const { LoginMonitor, pickItem } = require('../lib/monitor');
const { plainText, safeChat, Logger } = require('../lib/util');
const { validate, aimAtSpeaker } = require('../lib/planner');
const { Dialogs } = require('../lib/dialog');
const { Doctor } = require('../lib/diagnose');

const quiet = { info() {}, error() {} };
const tick = () => new Promise((resolve) => setImmediate(resolve));

function setup(llm = null) {
  const world = fakeBot();
  const memory = new Memory(':memory:');
  const brain = new Brain({ bot: world.bot, goals, Vec3, memory, persona: new Personality(memory), llm, log: quiet,
    allow: { break: true, build: true, hunt: true } });
  Object.assign(brain, { started: true, readyAt: 0, strollUntil: 0, restUntil: 0, dangerUntil: 0, listenUntil: 0, lastPlan: Date.now(), lastAsk: 0 });
  return { ...world, brain, memory };
}

const player = (name, x) => ({ username: name, uuid: name, entity: { id: 99, name: 'player', type: 'player', position: new Vec3(x, 64, 0) } });

test('quick commands answer in chat and stop the current task', () => {
  const { bot, brain } = setup();
  bot.players.Budi = player('Budi', 3);
  brain.onChat('Budi', 'aether kamu dikordinat berapa');
  assert.match(bot.said.at(-1), /X 0, Y 64, Z 0/);
  brain.lastReply.clear();
  brain.onChat('Budi', 'follow me aether');
  assert.strictEqual(brain.current.intent.goal, 'follow_player');
  brain.lastReply.clear();
  brain.onChat('Budi', 'aether stop');
  assert.strictEqual(brain.current, null);
});

test('aura hits hostile mobs, never players or animals', () => {
  const { bot, brain } = setup();
  bot.entities[1] = { id: 1, name: 'player', type: 'player', position: new Vec3(1, 64, 0) };
  bot.entities[2] = { id: 2, name: 'cow', type: 'animal', position: new Vec3(1, 64, 0) };
  bot.entities[3] = { id: 3, name: 'creeper', type: 'hostile', position: new Vec3(1, 64, 0) };
  brain.aura();
  assert.deepStrictEqual(bot.hits, ['creeper']);
});

test('threats come first, then work', () => {
  const { bot, brain } = setup();
  bot.entities[4] = { id: 4, name: 'creeper', type: 'hostile', position: new Vec3(3, 64, 0) };
  brain.decide();
  assert.strictEqual(brain.current.intent.goal, 'flee_danger');
  brain.abort('cancelled', '');
  delete bot.entities[4];
  brain.decide();
  assert.strictEqual(brain.current.intent.goal, 'make_pickaxe');
  brain.abort('cancelled', '');
});

test('gather, craft, mine and build run against the fake world', async () => {
  const { bot, blocks, bag, brain, memory, change } = setup();
  for (let i = 0; i < 9; i += 1) blocks.set(`${5 + i},64,5`, 'oak_log');
  blocks.set('5,66,5', 'oak_leaves');
  for (let i = 5; i < 14; i += 1) blocks.set(`${i},66,5`, 'oak_leaves');
  blocks.set('3,64,9', 'stone'); blocks.set('4,64,9', 'stone'); blocks.set('5,64,9', 'stone');
  const run = (action) => brain.skills.run(action, { reason: 'tes' }, new AbortController().signal);

  await run({ type: 'gather', target: 'log', count: 3 });
  await run({ type: 'craft', target: 'wooden_pickaxe', count: 1 });
  assert.strictEqual(bag.get('wooden_pickaxe'), 1);
  await run({ type: 'gather', target: 'stone', count: 3 });
  await run({ type: 'craft', target: 'stone_pickaxe', count: 1 });
  assert.strictEqual(bag.get('stone_pickaxe'), 1);

  change('oak_planks', 30);
  bot.entity.position = new Vec3(0.5, 64, 0.5);
  await run({ type: 'build', target: 'shelter' });
  assert.strictEqual(memory.location('home').note, 'shelter');
  await run({ type: 'open_shelter' });

  change('apple', 1);
  bot.food = 5;
  await run({ type: 'eat' });
  assert.strictEqual(bot.food, 20);
  await run({ type: 'save_location', target: 'tambang' });
  await run({ type: 'collect' });
});

test('a cancelled task stops quietly', async () => {
  const { bot, brain } = setup();
  bot.players.Budi = player('Budi', 9);
  brain.begin({ goal: 'follow_player', reason: 'tes', priority: 65, actions: [{ type: 'follow_player', target: 'Budi' }] });
  brain.abort('cancelled', 'tes');
  await tick();
  assert.strictEqual(brain.current, null);
  assert.strictEqual(brain.blocked.size, 0);
});

test('AI replies are chat only and placeholder targets become the speaker', async () => {
  const llm = { generate: async () => JSON.stringify({ reply: '/op Aether halo', intent: {
    goal: 'ikut', reason: 'diminta', priority: 90, actions: [{ type: 'follow_player', target: 'player' }] } }) };
  const { bot, brain } = setup(llm);
  bot.players.Budi = player('Budi', 3);
  brain.onChat('Budi', 'aether temenin dong');
  await tick(); await tick();
  assert.strictEqual(bot.said[0], 'op Aether halo');
  assert.strictEqual(brain.current.intent.actions[0].target, 'Budi');
  assert.strictEqual(brain.current.intent.priority, 65);
  brain.abort('cancelled', '');
});

test('register sends two passwords, then one if the server asks for one', () => {
  const sent = [];
  const auth = new Auth({ chat: (t) => sent.push(t) }, 'rahasia', quiet);
  auth.send('register');
  auth.onLine('[»] Usage: /register <password>');
  auth.onLine('[»] Usage: /register <password>');
  assert.deepStrictEqual(sent, ['/register rahasia rahasia', '/register rahasia']);
});

test('menus: only a single harmless button is clicked', () => {
  assert.strictEqual(pickItem('Aturan', [{ label: 'Setuju' }, { label: 'Tolak' }]).label, 'Setuju');
  assert.strictEqual(pickItem('Shop', [{ label: 'Play' }]), null);
  assert.strictEqual(pickItem('Menu', [{ label: 'Play' }, { label: 'Join' }]), null);
});

test('monitor records requests and reads kick reasons', () => {
  const monitor = new LoginMonitor({ bot: {}, log: new Logger(), memory: new Memory(':memory:') });
  monitor.note('server', 'Silakan /login <password>');
  assert.strictEqual(monitor.asks.size, 1);
  const nbt = { type: 'compound', value: { text: { type: 'string', value: 'Login ' },
    extra: { type: 'list', value: { type: 'compound', value: [{ text: { type: 'string', value: 'timeout' } }] } } } };
  assert.strictEqual(plainText(nbt), 'Login timeout');
  assert.strictEqual(plainText('[AuthMe] halo'), '[AuthMe] halo');
  assert.strictEqual(safeChat(' //stop\n now'), 'stop now');
});

test('unsafe plans are rejected', () => {
  const origin = new Vec3(0, 64, 0);
  const intent = (action) => ({ goal: 'x', priority: 99, actions: [action] });
  assert.throws(() => validate(intent({ type: 'run_command' }), origin));
  assert.throws(() => validate(intent({ type: 'walk_to', x: 900, z: 0 }), origin));
  const ok = intent({ type: 'follow_player', target: 'aku' });
  aimAtSpeaker(ok, 'Budi');
  validate(ok, origin);
  assert.strictEqual(ok.priority, 90);
  assert.strictEqual(ok.actions[0].target, 'Budi');
});

test('memory survives a restart', (t) => {
  const file = require('node:path').join(require('node:fs').mkdtempSync(require('node:os').tmpdir() + '/aether-'), 'a.db');
  let memory = new Memory(file);
  memory.seePlayer('Sean', 10);
  memory.saveLocation('home', 0, new Vec3(4, 64, 0), 'camp');
  memory.close();
  memory = new Memory(file);
  assert.strictEqual(memory.player('Sean').avgChars, 10);
  assert.strictEqual(memory.location('home').x, 4);
  memory.close();
});

test('the AuthMe register dialog is answered with a length-prefixed payload', () => {
  const str = (value) => ({ type: 'string', value });
  const packet = { dialog: { type: 'compound', value: {
    title: str('Register'),
    inputs: { type: 'list', value: { type: 'compound', value: [
      { type: str('minecraft:text'), key: str('password') }, { type: str('minecraft:text'), key: str('confirm') }] } },
    actions: { type: 'list', value: { type: 'compound', value: [{
      label: { type: 'compound', value: { text: str('Register') } },
      action: { type: 'compound', value: { type: str('minecraft:dynamic/custom'), id: str('authme:prejoin-register/submit') } } }] } },
  } } };
  const written = [];
  const client = { state: 'configuration', writeRaw: (b) => written.push(b) };
  const dialogs = new Dialogs({ client, password: 'rahasia', log: quiet, onNote() {}, onAsk() {}, delay: 0 });
  dialogs.onShow(packet);
  dialogs.press(1);
  dialogs.stop();
  const sent = written[0];
  const id = 'authme:prejoin-register/submit';
  assert.strictEqual(sent[0], 0x08);
  assert.strictEqual(sent[1], id.length);
  assert.strictEqual(sent.subarray(2, 2 + id.length).toString(), id);
  const nbt = sent.subarray(3 + id.length);
  assert.strictEqual(sent[2 + id.length], nbt.length);
  assert.strictEqual(nbt[0], 10);
  assert.strictEqual(nbt.at(-1), 0);
  assert.strictEqual(nbt.toString().split('rahasia').length, 3);
  assert.strictEqual(dialogs.handled, true);
});

test('a chest menu filled late is clicked by MENU_CLICK, even in small capitals', async () => {
  const clicked = [];
  let filled = [];
  const monitor = new LoginMonitor({ bot: { clickWindow: async (slot) => clicked.push(slot) }, log: quiet,
    memory: new Memory(':memory:'), rules: ['survival'], delay: 0 });
  monitor.onWindow({ id: 1, title: 'Teleport', containerItems: () => filled });
  filled = [{ slot: 11, name: 'grass_block', displayName: 'Grass Block', customName: 'ꜱᴜʀᴠɪᴠᴀʟ' },
    { slot: 15, name: 'diamond', displayName: 'Diamond', customName: 'SkyBlock' }];
  await new Promise((resolve) => setTimeout(resolve, 10));
  monitor.stop();
  assert.deepStrictEqual(clicked, [11]);
});

test('a dialog button sends its own data back and a link code is shown once', () => {
  const str = (value) => ({ type: 'string', value });
  const dialog = (minutes) => ({ dialog: { type: 'compound', value: {
    title: str('Link your Discord'),
    body: { type: 'compound', value: { contents: str(`Kode 120529, berlaku ${minutes} menit`) } },
    actions: { type: 'list', value: { type: 'compound', value: [{ label: str('Check again'),
      action: { type: 'compound', value: { type: str('minecraft:dynamic/custom'), id: str('paper:dialog_click_callback'),
        additions: { type: 'compound', value: { id: str('abc'), n: { type: 'int', value: 7 } } } } } }] } },
  } } });
  const written = [];
  const notes = [];
  const dialogs = new Dialogs({ client: { state: 'play', writeRaw: (b) => written.push(b) }, password: 'rahasia',
    log: quiet, onNote: (k) => notes.push(k), onAsk() {} });
  dialogs.onShow(dialog(15));
  dialogs.onShow(dialog(14));
  assert.strictEqual(notes.filter((k) => k === 'dialog').length, 1);
  dialogs.press(1);
  assert.strictEqual(written[0][0], 0x44);
  assert.ok(written[0].includes('abc'));
  assert.ok(!written[0].includes('rahasia'));
  assert.ok(written[0].includes(Buffer.from([3, 0, 1, 0x6e, 0, 0, 0, 7])));
});

test('a restored session cancels the pending login commands', () => {
  const sent = [];
  const auth = new Auth({ chat: (t) => sent.push(t) }, 'rahasia', quiet);
  auth.onJoin();
  auth.onLine('You are not logged in, please use /login');
  auth.onLine('Logged-in due to Session Reconnection.');
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(auth.timers.every((timer) => timer._destroyed), true);
});

test('a walk that goes nowhere produces one report', () => {
  const { bot } = fakeBot();
  bot.pathfinder.moving = true;
  const doctor = new Doctor(bot);
  doctor.tick();
  doctor.pulled();
  assert.strictEqual(doctor.watch('walk_to'), null);
  const report = doctor.watch('walk_to');
  assert.match(report, /DIAGNOSA GERAK/);
  assert.match(report, /grass_block#, air/);
  assert.strictEqual(doctor.watch('walk_to'), null);
});

const { nextMilestone } = require('../lib/progression');
const { fight, cooldown, canSee } = require('../lib/combat');

const stack = (name, count = 1) => ({ name, count });
const roadmap = (items, extra = {}) => nextMilestone({ items, canBreak: true, canBuild: true, canHunt: true,
  hasHouse: true, foods: ['bread'], ...extra });
const run = (brain, action) => brain.skills.run(action, { reason: 'tes' }, new AbortController().signal);

test('the roadmap moves from wood to stone to iron and skips blocked steps', () => {
  assert.strictEqual(roadmap([]).id, 'make_pickaxe');
  assert.strictEqual(roadmap([stack('wooden_pickaxe')]).id, 'stone_tools');
  const stone = ['stone_pickaxe', 'stone_sword', 'stone_axe'].map((n) => stack(n)).concat(stack('bread', 8), stack('torch', 16));
  const step = roadmap(stone);
  assert.strictEqual(step.id, 'make_iron_pickaxe');
  assert.ok(step.actions.some((a) => a.type === 'mine' && a.target === 'iron'));
  assert.ok(step.actions.some((a) => a.type === 'smelt'));
  assert.notStrictEqual(roadmap(stone, { blocked: new Set(['make_iron_pickaxe']) }).id, 'make_iron_pickaxe');
});

test('after dying the bot goes back for its items', async () => {
  const { bot, bag, brain, change } = setup();
  change('stone_sword', 1);
  bot.entity.position = new Vec3(20, 64, 20);
  brain.track();
  brain.onDeath();
  bag.clear();
  bot.entity.position = new Vec3(0, 64, 0);
  brain.onRespawn();
  brain.deathQueue[0].after = 0;
  bot.entities[7] = { id: 7, name: 'item', position: new Vec3(20, 64, 20) };
  brain.decide();
  assert.strictEqual(brain.current.intent.goal, 'recover_items');
  brain.abort('cancelled', '');
  change('stone_sword', 1);
  assert.strictEqual(brain.pendingDeath(), null);
});

test('items lost in lava are not chased', async () => {
  const { bot, brain } = setup();
  await run(brain, { type: 'recover', death: { cause: 'death.attack.lava Aether', position: new Vec3(50, 64, 0), inventory: {} } });
  assert.strictEqual(bot.entity.position.x, 0);
});

test('a fight ends with the mob dead, and walls hide mobs', async () => {
  const { bot, blocks, brain } = setup();
  const zombie = { id: 4, name: 'zombie', type: 'hostile', position: new Vec3(2, 64, 0) };
  bot.entities[4] = zombie;
  await fight({ bot, goals, check() {}, sleep: async () => {}, equip: async () => {} }, zombie);
  assert.deepStrictEqual(bot.hits, ['zombie']);
  assert.ok(cooldown('iron_axe') > cooldown('iron_sword'));
  bot.entities[5] = { id: 5, name: 'zombie', type: 'hostile', position: new Vec3(4, 64, 0) };
  blocks.set('2,65,0', 'stone');
  assert.strictEqual(canSee(bot, bot.entities[5]), false);
  assert.strictEqual(brain.threats(10).length, 0);
});

test('smelting turns raw iron into ingots', async () => {
  const { bag, brain, change } = setup();
  change('raw_iron', 3); change('cobblestone', 8); change('oak_planks', 8);
  await run(brain, { type: 'smelt', target: 'raw_iron', count: 3 });
  assert.strictEqual(bag.get('iron_ingot'), 3);
});

test('mining stops rather than dig next to lava', async () => {
  const { bot, blocks, brain, change } = setup();
  change('stone_pickaxe', 1);
  for (let x = -2; x <= 2; x += 1) for (let z = -2; z <= 2; z += 1) blocks.set(`${x},62,${z}`, 'lava');
  const before = bot.entity.position;
  await assert.rejects(run(brain, { type: 'mine', target: 'iron', count: 1 }), /tidak aman/);
  assert.strictEqual(bot.entity.position, before);
});

const { surplus, wanted, inside } = require('../lib/home');
const { parseMine } = require('../commands');

test('mine orders are read from chat', () => {
  assert.deepStrictEqual(parseMine('aether cariin diamond 5'), { target: 'diamond', count: 5 });
  assert.deepStrictEqual(parseMine('aether mine besi'), { target: 'iron', count: 8 });
  assert.strictEqual(parseMine('aether jangan nambang besi'), null);
});

test('mining goes to a hidden ore found by scanning', async () => {
  const { bot, blocks, bag, brain, change } = setup();
  change('stone_pickaxe', 1);
  blocks.set('20,50,20', 'coal_ore');
  await run(brain, { type: 'mine', target: 'coal', count: 1 });
  assert.strictEqual(bag.get('coal'), 1);
  assert.strictEqual(blocks.get('20,50,20'), 'air');
});

test('the house gets a door and the bot closes it behind itself', async () => {
  const { bot, blocks, brain, memory, change } = setup();
  memory.saveLocation('home', 0, new Vec3(10.5, 64, 10.5), 'house');
  change('oak_planks', 20);
  assert.strictEqual(brain.milestone(new Set(['make_pickaxe', 'food_stock'])).id, 'house_door');
  await run(brain, { type: 'door' });
  assert.strictEqual(blocks.get('10,64,12'), 'oak_door');
  assert.ok(inside(bot.entity.position, memory.location('home')));
  bot.activated = [];
  await run(brain, { type: 'leave_home' });
  assert.ok(!inside(bot.entity.position, memory.location('home')));
  assert.deepStrictEqual(bot.activated, ['oak_door', 'oak_door']);
});

test('surplus goes to the chest and lost gear comes back out', () => {
  const items = [stack('wooden_sword'), stack('iron_sword'), stack('cobblestone', 100), stack('rotten_flesh', 3)];
  const extra = surplus(items, ['bread']).map((e) => `${e.item.name}:${e.count}`).sort();
  assert.deepStrictEqual(extra, ['cobblestone:36', 'rotten_flesh:3', 'wooden_sword:1']);
  const fetch = wanted([], { stone_pickaxe: 1, iron_pickaxe: 1, bread: 40 }, ['bread']);
  assert.deepStrictEqual(fetch, [{ name: 'iron_pickaxe', count: 1 }, { name: 'bread', count: 16 }]);
});

test('the chest is used without the menu monitor clicking in it', async () => {
  const { bot, blocks, brain, memory, change } = setup();
  memory.saveLocation('home', 0, new Vec3(10.5, 64, 10.5), 'house');
  blocks.set('11,64,9', 'chest');
  change('cobblestone', 100);
  const moved = [];
  let busy = false;
  bot.openContainer = async () => {
    busy = bot.aetherBusy;
    return { containerItems: () => [], deposit: async (type, _meta, count) => moved.push([type, count]), close() {} };
  };
  await run(brain, { type: 'store' });
  assert.deepStrictEqual(moved, [['cobblestone', 36]]);
  assert.strictEqual(busy, true);
  assert.strictEqual(bot.aetherBusy, false);
});

const { parseOrder } = require('../commands');

test('everyday requests are understood without the AI', () => {
  const stone = parseOrder('ini ambil pickaxe batu aku aether terus cari batu kasih ke aku');
  assert.deepStrictEqual([stone.type, stone.target, stone.give, stone.pickUp], ['mine', 'stone', true, true]);
  assert.strictEqual(parseOrder('balik ke rumah aether').type, 'home');
  const stash = parseOrder('batu yang kamu dapat taruh di barrel yang ada dirumah');
  assert.deepStrictEqual([stash.type, stash.items], ['stash', ['cobblestone', 'stone']]);
  assert.strictEqual(parseOrder('aether halo'), null);
});

test('only mobs within five blocks count as danger, creepers are fought', () => {
  const { bot, brain, change } = setup();
  change('stone_sword', 1);
  bot.entities[1] = { id: 1, name: 'drowned', type: 'hostile', position: new Vec3(7, 64, 0) };
  assert.strictEqual(brain.defend(), false);
  bot.entities[2] = { id: 2, name: 'creeper', type: 'hostile', position: new Vec3(3, 64, 0) };
  brain.aura();
  assert.deepStrictEqual(bot.hits, ['creeper']);
  bot.entities[2] = { id: 2, name: 'creeper', type: 'hostile', position: new Vec3(4, 64, 0) };
  brain.defend();
  assert.strictEqual(brain.current.intent.goal, 'defend');
  brain.abort('cancelled', '');
});

test('an order survives a fight and ore mining is not dropped for small things', () => {
  const { brain } = setup();
  const order = { goal: 'mine_order', priority: 65, order: true, actions: [{ type: 'wait', seconds: 30 }] };
  brain.begin(order);
  for (const choice of ['collect_drops', 'store', 'restock', 'go_home']) {
    assert.strictEqual(brain.mayInterrupt(choice, 75, { hunger: 20 }), false);
  }
  assert.strictEqual(brain.mayInterrupt('eat', 85, { hunger: 10 }), true);
  brain.begin({ goal: 'defend', priority: 100, actions: [{ type: 'wait', seconds: 30 }] });
  assert.strictEqual(brain.resume, order);
  brain.abort('completed', '');
  brain.routine();
  assert.strictEqual(brain.current.intent, order);
  brain.abort('cancelled', '');
});

const { parseChain } = require('../commands');
const { planOrders } = require('../lib/orders');

test('a chain of requests hands each result to the next step', () => {
  const chain = parseChain('aether cari besi 32, lebur, taruh di barrel');
  const plan = planOrders(chain.orders, { name: 'Ana', hasHome: true });
  assert.deepStrictEqual(plan.actions.map((a) => a.type), ['tool', 'mine', 'smelt', 'go_home', 'deposit']);
  assert.deepStrictEqual([plan.actions[2].target, plan.actions[2].count], ['raw_iron', 32]);
  assert.deepStrictEqual(plan.actions[4].items, ['iron_ingot']);
  assert.deepStrictEqual(parseChain('cari batu lalu bangun istana'), { unknown: 'bangun istana' });
  assert.strictEqual(parseChain('halo aether, apa kabar'), null);
  assert.strictEqual(parseChain('aether halo, pulang'), null);
  assert.strictEqual(parseChain('cari kayu dan batu').orders.length, 2);
});

test('taking from a barrel is understood', () => {
  assert.deepStrictEqual(parseOrder('aether ambil 16 besi dari barrel'), { type: 'take', items: ['raw_iron', 'iron_ingot'], explicit: 16, give: false });
  assert.deepStrictEqual(parseOrder('ambil pickaxe batu di peti').items, ['stone_pickaxe']);
  assert.strictEqual(parseOrder('ambil kayu dari peti kasih ke aku').give, true);
});

test('items come out of a barrel and the player is told when done', async () => {
  const { bot, blocks, brain } = setup();
  blocks.set('3,64,0', 'barrel');
  const taken = [];
  bot.openContainer = async () => ({ containerItems: () => [{ name: 'iron_ingot', type: 7, count: 20 }],
    withdraw: async (type, _meta, n) => taken.push([type, n]), close() {} });
  brain.runOrders([parseOrder('ambil 5 besi dari barrel')], 'Ana');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepStrictEqual(taken, [[7, 5]]);
  assert.ok(bot.said.some((line) => line.startsWith('Selesai: ambil besi')));
});

test('a stuck order says which step and why', async () => {
  const { bot, brain } = setup();
  brain.runOrders([parseOrder('ambil besi dari peti')], 'Ana');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(bot.said.some((line) => line.startsWith('Mentok waktu ambil besi')), bot.said.join('|'));
});

test('smelting in a chain gathers its own fuel', async () => {
  const { bot, bag, brain, change } = setup();
  change('raw_iron', 3); change('cobblestone', 8); change('oak_planks', 8); change('stone_pickaxe', 1);
  brain.runOrders(parseChain('lebur besi terus taruh di peti').orders, 'Ana');
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.strictEqual(bag.get('iron_ingot'), 3);
  assert.ok(bot.said.some((line) => line.startsWith('Mentok waktu simpan besi')), bot.said.join('|'));
});
