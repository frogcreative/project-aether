'use strict';

// Longer jobs: smelting, fetching dropped items, fleeing and sleeping.
const { horizontal } = require('./util');

const COOKED = { raw_iron: 'iron_ingot', raw_gold: 'gold_ingot', raw_copper: 'copper_ingot', beef: 'cooked_beef', porkchop: 'cooked_porkchop', mutton: 'cooked_mutton',
  chicken: 'cooked_chicken', rabbit: 'cooked_rabbit' };
// How many items one piece of fuel smelts.
const FUELS = [[/^(coal|charcoal)$/, 8], [/_planks$/, 1.5], [/_(log|stem)$/, 1.5]];

function createWork(ctx) {
  const { bot, goals, memory, dimension, check, sleep, travel, tryTravel, items, count, placeStation, blockIds, travelDig } = ctx;
  const has = (name) => count((n) => n === name);

  async function smelt(input, amount, action = {}) {
    const output = COOKED[input];
    if (!output) throw new Error(`belum bisa melebur ${input}`);
    const raw = items().find((i) => i.name === input);
    if (!raw) throw new Error(`tidak punya ${input}`);
    const total = Math.min(amount, has(input));
    let fuel = null;
    let need = 0;
    for (const [match, per] of FUELS) {
      // One kind of fuel, counted over all its stacks.
      const found = items().find((i) => match.test(i.name) && has(i.name) >= Math.ceil(total / per));
      if (found) { fuel = found; need = Math.ceil(total / per); break; }
    }
    if (!fuel) throw new Error('bahan bakar kurang');
    const station = await placeStation('furnace');
    const furnace = await bot.openFurnace(station);
    try {
      check();
      // Clear out whatever an interrupted run left behind.
      if (furnace.outputItem()) await furnace.takeOutput();
      await furnace.putFuel(fuel.type, null, need);
      await furnace.putInput(raw.type, null, total);
      action.started = true;
      const deadline = Date.now() + total * 11000 + 15000;
      let taken = 0;
      while (taken < total) {
        check();
        if (Date.now() > deadline) throw new Error('furnace tidak selesai');
        await sleep(1000);
        const ready = furnace.outputItem();
        if (ready) {
          await furnace.takeOutput();
          taken += ready.count;
        }
      }
    } finally {
      for (const [peek, take] of [['outputItem', 'takeOutput'], ['inputItem', 'takeInput']]) {
        if (furnace[peek]?.()) await furnace[take]().catch(() => {});
      }
      furnace.close();
    }
  }

  // Goes back to where the bot died and picks everything up.
  async function recover(death) {
    if (/lava|void|outOfWorld|out of the world/i.test(death.cause ?? '')) return;
    const spot = death.position;
    await travelDig(new goals.GoalNear(Math.floor(spot.x), Math.floor(spot.y), Math.floor(spot.z), 2), 120000);
    const tried = new Set();
    for (let n = 0; n < 40; n += 1) {
      check();
      await sleep(300);
      const drop = bot.nearestEntity((e) => e.name === 'item' && !tried.has(e.id) && e.position.distanceTo(spot) <= 10);
      if (!drop) break;
      tried.add(drop.id);
      const p = drop.position;
      if (!await tryTravel(new goals.GoalNear(p.x, p.y, p.z, 0), 8000)) await tryTravel(new goals.GoalNear(p.x, p.y, p.z, 1), 5000);
    }
  }

  // Runs away from all nearby threats at once, trying other angles when a way is blocked.
  async function flee(threats) {
    const me = bot.entity.position;
    let x = 0;
    let z = 0;
    for (const t of threats) {
      const d = Math.max(horizontal(me, t.position), 0.5);
      x += (me.x - t.position.x) / (d * d);
      z += (me.z - t.position.z) / (d * d);
    }
    const base = Math.atan2(z, x);
    // Dry ground first: swimming is slow and drowned live there.
    for (const wet of [false, true]) {
      for (const turn of [0, 0.8, -0.8, 1.6, -1.6]) {
        const here = bot.entity.position;
        const tx = Math.floor(here.x + Math.cos(base + turn) * 10);
        const tz = Math.floor(here.z + Math.sin(base + turn) * 10);
        const water = bot.blockAt(here.offset(tx - here.x, -1, tz - here.z))?.name === 'water';
        if (water === wet && await tryTravel(new goals.GoalNearXZ(tx, tz, 2), 6000)) return;
      }
    }
    throw new Error('tidak ada jalur kabur');
  }

  // Swims to the nearest ground with room to stand.
  async function land() {
    const ground = bot.findBlocks({ matching: blockIds((n) => /^(grass_block|dirt|sand|gravel|stone)$/.test(n)), maxDistance: 64, count: 256 })
      .find((p) => bot.blockAt(p.offset(0, 1, 0))?.name === 'air' && bot.blockAt(p.offset(0, 2, 0))?.name === 'air');
    if (!ground) throw new Error('tidak melihat daratan');
    await travel(new goals.GoalBlock(ground.x, ground.y + 1, ground.z), 60000);
  }

  async function sleepInBed() {
    const bed = bot.findBlock({ matching: blockIds((n) => n.endsWith('_bed')), maxDistance: 6 });
    if (!bed) throw new Error('tidak ada kasur di rumah');
    await travel(new goals.GoalNear(bed.position.x, bed.position.y, bed.position.z, 2), 15000);
    await bot.sleep(bed);
    memory.saveLocation('bed', dimension(), bed.position, 'kasur');
    try {
      while (bot.isSleeping) await sleep(1000);
    } finally {
      if (bot.isSleeping) await bot.wake().catch(() => {});
    }
  }

  return { smelt, recover, flee, land, sleepInBed };
}

module.exports = { createWork, COOKED, FUELS };
