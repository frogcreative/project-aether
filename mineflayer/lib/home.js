'use strict';

// Life around the 5x5 house: its door, bed, chest and torches, and what is kept in the chest.
const { rank } = require('./progression');
const { findPlayer } = require('./util');

// Offsets from the middle of the floor. The doorway is in the +z wall.
const LAYOUT = {
  door: [0, 0, 2], inside: [0, 0, 1], outside: [0, 0, 3],
  bed: [-1, 0, 0], bedFrom: [-1, 0, 1], chest: [1, 0, -1], chestFrom: [1, 0, 0],
};
const TORCHES = [[3, 0, 3], [-3, 0, 3], [3, 0, -3], [-3, 0, -3], [1, 0, 1]];

const anchorOf = (Vec3, home) => new Vec3(Math.floor(home.x), Math.floor(home.y), Math.floor(home.z));
const spot = (anchor, name) => anchor.offset(...LAYOUT[name]);

function inside(position, home) {
  return Boolean(home) && home.note === 'house' && Math.abs(position.x - home.x) <= 1.5
    && Math.abs(position.z - home.z) <= 1.5 && Math.abs(position.y - home.y) < 1.5;
}

// What the house still lacks. Unloaded blocks count as present, so nothing is built twice.
function houseStatus(bot, Vec3, memory, home) {
  const anchor = anchorOf(Vec3, home);
  const is = (name, suffix) => {
    const block = bot.blockAt(spot(anchor, name));
    return !block || block.name === suffix || block.name.endsWith(`_${suffix}`);
  };
  const lit = memory.location('lit');
  return { door: is('door', 'door'), bed: is('bed', 'bed'), chest: is('chest', 'chest'),
    lit: Boolean(lit) && lit.x === home.x && lit.z === home.z };
}

// How much of each thing stays on the bot; the rest goes into the chest.
const KEEP = [
  [/_pickaxe$/, 2], [/_sword$/, 1], [/_axe$/, 1], [/_shovel$/, 1], [/_(helmet|chestplate|leggings|boots)$/, 1],
  [/^(shield|bow|crafting_table|furnace)$/, 1], [/arrow$/, 128], [/_planks$/, 32], [/_(log|stem)$/, 16],
  [/^cobblestone$/, 64], [/^stick$/, 16], [/^(coal|charcoal)$/, 16], [/^torch$/, 64], [/^raw_iron$/, 32],
  [/^iron_ingot$/, 24], [/^diamond$/, 8], [/_wool$/, 6], [/^dirt$/, 16],
];

function surplus(items, foods) {
  const held = new Map();
  const out = [];
  // Better tools are counted first, so the worse ones are the surplus.
  const sorted = [...items].sort((a, b) => quality(b.name) - quality(a.name));
  for (const item of sorted) {
    const food = foods.includes(item.name);
    const rule = food ? ['food', 24] : KEEP.find(([pattern]) => pattern.test(item.name));
    const key = rule ? String(rule[0]) : item.name;
    const room = Math.max(0, (rule?.[1] ?? 0) - (held.get(key) ?? 0));
    const kept = Math.min(room, item.count);
    held.set(key, (held.get(key) ?? 0) + kept);
    if (item.count > kept) out.push({ item, count: item.count - kept });
  }
  return out;
}

function quality(name) {
  const [tier, ...rest] = name.split('_');
  return rank([{ name }], rest.join('_')) || (tier === 'leather' ? 1 : 0);
}

// What to fetch from the chest, given what is carried and what the chest held last time.
function wanted(carried, stored, foods) {
  const out = [];
  const have = (test) => carried.reduce((n, i) => n + (test(i.name) ? i.count : 0), 0);
  const best = (kind) => Object.keys(stored).filter((n) => n.endsWith(`_${kind}`))
    .sort((a, b) => quality(b) - quality(a))[0];
  for (const kind of ['pickaxe', 'sword', 'helmet', 'chestplate', 'leggings', 'boots']) {
    if (!have((n) => n.endsWith(`_${kind}`)) && best(kind)) out.push({ name: best(kind), count: 1 });
  }
  if (!have((n) => n === 'shield') && stored.shield) out.push({ name: 'shield', count: 1 });
  if (have((n) => foods.includes(n)) < 4) {
    const food = foods.find((n) => stored[n]);
    if (food) out.push({ name: food, count: Math.min(16, stored[food]) });
  }
  return out;
}

function createHome(ctx) {
  const { bot, goals, Vec3, memory, dimension, check, sleep, travel, equip, items, ensure, foods, wanderStep,
    attack, collect, blockIds } = ctx;
  const house = () => {
    const home = memory.location('home');
    return home && home.note === 'house' && home.dim === dimension() ? home : null;
  };
  const centre = (p) => p.offset(0.5, 0, 0.5);
  const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const hasDoor = (anchor) => bot.blockAt(spot(anchor, 'door'))?.name.endsWith('_door');

  // Plain walking, for the two steps through a doorway that the path finder cannot plan.
  async function step(cell) {
    const to = centre(cell);
    const end = Date.now() + 4000;
    try {
      while (flat(bot.entity.position, to) > 0.3) {
        check();
        if (Date.now() > end) throw new Error('jalur terhalang di pintu');
        await bot.lookAt(to.offset(0, 1.6, 0), true);
        bot.setControlState('forward', true);
        await sleep(50);
      }
    } finally {
      bot.setControlState('forward', false);
    }
  }

  async function setDoor(position, open) {
    const block = bot.blockAt(position);
    if (!block?.name.endsWith('_door') || Boolean(block.getProperties?.().open) === open) return;
    await bot.activateBlock(block);
    await sleep(250);
  }

  async function passDoor(anchor, inward) {
    const door = spot(anchor, 'door');
    const from = spot(anchor, inward ? 'outside' : 'inside');
    const to = spot(anchor, inward ? 'inside' : 'outside');
    await travel(new goals.GoalBlock(from.x, from.y, from.z), 120000);
    await step(from);
    await setDoor(door, true);
    await step(door);
    await step(to);
    await setDoor(door, false);
  }

  async function goHome() {
    const home = memory.location('home');
    if (!home || home.dim !== dimension()) throw new Error('belum punya rumah di dimensi ini');
    const anchor = anchorOf(Vec3, home);
    if (inside(bot.entity.position, home)) return;
    if (home.note === 'house' && hasDoor(anchor)) await passDoor(anchor, true);
    else if (home.note === 'shelter') await travel(new goals.GoalBlock(anchor.x, anchor.y, anchor.z), 180000);
    else await travel(new goals.GoalNear(anchor.x, anchor.y, anchor.z, 2), 180000);
  }

  async function leaveHome() {
    const home = house();
    if (home && inside(bot.entity.position, home) && hasDoor(anchorOf(Vec3, home))) await passDoor(anchorOf(Vec3, home), false);
  }

  // Places one furnishing while standing on the cell that gives it the right facing.
  async function furnish(part, suffix) {
    const home = house();
    if (!home) throw new Error('belum punya rumah');
    const match = (n) => n === suffix || n.endsWith(`_${suffix}`);
    await ensure(suffix, 1);
    await goHome();
    const anchor = anchorOf(Vec3, home);
    const at = spot(anchor, part);
    const from = spot(anchor, part === 'door' ? 'inside' : `${part}From`);
    await travel(new goals.GoalBlock(from.x, from.y, from.z), 30000);
    await step(from);
    await equip(items().find((i) => match(i.name)));
    try {
      await bot.placeBlock(bot.blockAt(at.offset(0, -1, 0)), new Vec3(0, 1, 0));
    } catch (err) {
      check();
      // Doors and beds fill two blocks, and the confirmation is sometimes missed.
      if (!match(bot.blockAt(at)?.name ?? '')) throw err;
    }
  }

  async function light() {
    const home = house();
    if (!home) throw new Error('belum punya rumah');
    await leaveHome();
    const anchor = anchorOf(Vec3, home);
    let placed = 0;
    for (const [x, y, z] of TORCHES) {
      check();
      const torch = items().find((i) => i.name === 'torch');
      const p = anchor.offset(x, y, z);
      if (!torch || bot.blockAt(p)?.name !== 'air' || bot.blockAt(p.offset(0, -1, 0))?.boundingBox !== 'block') continue;
      try {
        if (Math.max(Math.abs(x), Math.abs(z)) === 1) await goHome();
        else await leaveHome();
        await travel(new goals.GoalNear(p.x, p.y, p.z, 2), 20000);
        await equip(torch);
        await bot.placeBlock(bot.blockAt(p.offset(0, -1, 0)), new Vec3(0, 1, 0));
        placed += 1;
      } catch (err) { check(); }
    }
    if (!placed) throw new Error('obor tidak bisa dipasang');
    memory.saveLocation('lit', dimension(), home, 'rumah diterangi');
  }

  // Sheep are hunted until three blocks of one colour are carried.
  async function wool() {
    const enough = () => {
      const totals = {};
      for (const i of items()) if (i.name.endsWith('_wool')) totals[i.name] = (totals[i.name] ?? 0) + i.count;
      return Object.values(totals).some((n) => n >= 3);
    };
    const deadline = Date.now() + 180000;
    while (!enough()) {
      check();
      if (Date.now() > deadline) throw new Error('belum cukup wol, domba tidak ketemu');
      const sheep = bot.nearestEntity((e) => e.name === 'sheep' && flat(e.position, bot.entity.position) <= 32);
      if (!sheep) {
        await wanderStep();
        continue;
      }
      await attack(sheep, 30000);
      await sleep(600);
      await collect();
    }
  }

  // Opens the home chest, does the work, then remembers what is inside.
  async function withChest(work) {
    const home = house();
    if (!home) throw new Error('belum punya rumah');
    await goHome();
    const block = bot.blockAt(spot(anchorOf(Vec3, home), 'chest'));
    if (!block?.name.endsWith('chest')) throw new Error('peti tidak ada');
    // Tells the menu monitor this window is the bot's own chest.
    bot.aetherBusy = true;
    try {
      const chest = await bot.openContainer(block);
      try {
        check();
        await work(chest);
      } finally {
        const contents = {};
        for (const i of chest.containerItems()) contents[i.name] = (contents[i.name] ?? 0) + i.count;
        memory.setKV('chest', JSON.stringify(contents));
        chest.close();
      }
    } finally {
      bot.aetherBusy = false;
    }
  }

  const store = () => withChest(async (chest) => {
    for (const { item, count } of surplus(items(), foods)) {
      check();
      await chest.deposit(item.type, null, count);
    }
  });

  const restock = () => withChest(async (chest) => {
    const stored = {};
    for (const i of chest.containerItems()) stored[i.name] = (stored[i.name] ?? 0) + i.count;
    for (const want of wanted(items(), stored, foods)) {
      check();
      const found = chest.containerItems().find((i) => i.name === want.name);
      if (found) await chest.withdraw(found.type, null, want.count);
    }
  });

  const matching = (wantedNames) => (name) => wantedNames.some((w) => w === '*'
    || (w.startsWith('_') ? name.endsWith(w) : name === w));

  // Takes items out of the chests and barrels nearby until enough are carried.
  async function take(names, amount, action = {}) {
    const spots = bot.findBlocks({ matching: blockIds((n) => /^(chest|trapped_chest|barrel)$/.test(n)), maxDistance: 16, count: 8 });
    if (!spots.length) throw new Error('tidak ada peti atau barrel di dekat sini');
    action.left ??= amount;
    for (const spot_ of spots) {
      if (action.left <= 0) break;
      check();
      await travel(new goals.GoalNear(spot_.x, spot_.y, spot_.z, 2), 30000);
      bot.aetherBusy = true;
      try {
        const container = await bot.openContainer(bot.blockAt(spot_));
        try {
          for (const item of [...container.containerItems()].filter((i) => matching(names)(i.name))) {
            if (action.left <= 0) break;
            check();
            const n = Math.min(action.left, item.count);
            await container.withdraw(item.type, null, n);
            action.left -= n;
          }
        } finally {
          container.close();
        }
      } finally {
        bot.aetherBusy = false;
      }
    }
    if (action.left === amount) throw new Error('barang itu tidak ada di peti atau barrel');
  }

  // Puts things in whichever chest or barrel is nearest. Null means everything spare.
  async function deposit(names) {
    const block = bot.findBlock({ matching: blockIds((n) => /^(chest|trapped_chest|barrel)$/.test(n)), maxDistance: 16 });
    if (!block) throw new Error('tidak ada peti atau barrel di dekat sini');
    await travel(new goals.GoalNear(block.position.x, block.position.y, block.position.z, 2), 30000);
    const list = names ? items().filter((i) => matching(names)(i.name)).map((item) => ({ item, count: item.count }))
      : surplus(items(), foods);
    if (!list.length) throw new Error('tidak ada barang yang bisa disimpan');
    bot.aetherBusy = true;
    try {
      const container = await bot.openContainer(block);
      try {
        for (const { item, count } of list) {
          check();
          await container.deposit(item.type, null, count);
        }
      } finally {
        container.close();
      }
    } finally {
      bot.aetherBusy = false;
    }
  }

  // Walks up to the player and throws them what they asked for.
  async function give(target, names, amount) {
    const player = findPlayer(bot, target)?.entity;
    if (!player) throw new Error('aku tidak lihat kamu');
    const p = player.position;
    await travel(new goals.GoalNear(p.x, p.y, p.z, 2), 60000);
    let left = amount;
    for (const item of items().filter((i) => matching(names)(i.name))) {
      if (left <= 0) break;
      check();
      await bot.lookAt(player.position.offset(0, 1, 0), true);
      const n = Math.min(left, item.count);
      await bot.toss(item.type, null, n);
      left -= n;
    }
    if (left === amount) throw new Error('barangnya tidak ada di tasku');
  }

  return { take, deposit, give, goHome, leaveHome, furnish, light, wool, store, restock };
}

module.exports = { createHome, houseStatus, inside, surplus, wanted, anchorOf, spot };
