'use strict';

// Longer jobs: mining, smelting, fetching dropped items, fleeing and sleeping.
const { horizontal } = require('./util');

const ORES = {
  stone: { blocks: ['stone'], drop: 'cobblestone', depth: null, tool: /_pickaxe$/ },
  coal: { blocks: ['coal_ore', 'deepslate_coal_ore'], drop: 'coal', depth: 48, tool: /_pickaxe$/ },
  iron: { blocks: ['iron_ore', 'deepslate_iron_ore'], drop: 'raw_iron', depth: 16, tool: /^(stone|iron|diamond|netherite)_pickaxe$/ },
  diamond: { blocks: ['diamond_ore', 'deepslate_diamond_ore'], drop: 'diamond', depth: -56, tool: /^(iron|diamond|netherite)_pickaxe$/ },
};
const COOKED = { raw_iron: 'iron_ingot', beef: 'cooked_beef', porkchop: 'cooked_porkchop', mutton: 'cooked_mutton',
  chicken: 'cooked_chicken', rabbit: 'cooked_rabbit' };
// How many items one piece of fuel smelts.
const FUELS = [[/^(coal|charcoal)$/, 8], [/_planks$/, 1.5], [/_(log|stem)$/, 1.5]];
const NEIGHBOURS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

function createWork(ctx) {
  const { bot, goals, Vec3, memory, dimension, avoid, check, sleep, travel, tryTravel, dig, equip,
    items, count, placeStation, blockIds, travelDig } = ctx;
  const nameAt = (p) => bot.blockAt(p)?.name ?? '';
  const liquid = (p) => ['water', 'lava'].includes(nameAt(p));
  const near = (p, offsets, match) => offsets.some(([x, y, z]) => match(p.offset(x, y, z)));
  const exposed = (p) => near(p, NEIGHBOURS, (q) => /^(cave_)?air$/.test(nameAt(q)));
  const has = (name) => count((n) => n === name);

  async function mine(kind, amount) {
    const ore = ORES[kind];
    if (!ore) throw new Error(`belum bisa menambang ${kind}`);
    const base = has(ore.drop);
    const skip = new Set();
    // The way in is remembered, so an interrupted trip can still climb out later.
    const start = bot.entity.position.floored();
    if (start.y >= 50) memory.saveLocation('mine_entrance', dimension(), start, 'mulut tambang');
    const saved = memory.location('mine_entrance');
    const entrance = saved && saved.dim === dimension() && horizontal(saved, start) < 96
      ? new Vec3(Math.floor(saved.x), Math.floor(saved.y), Math.floor(saved.z)) : start;
    const climb = async () => {
      if (entrance.y - bot.entity.position.y > 4) await travelDig(new goals.GoalNear(entrance.x, entrance.y, entrance.z, 2), 90000);
    };
    const deadline = Date.now() + 480000;
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    let dir = Math.floor(Math.random() * 4);
    let turns = 0;
    let steps = 0;
    try {
      while (has(ore.drop) - base < amount) {
        check();
        if (Date.now() > deadline) throw new Error(`terlalu lama menambang ${kind}`);
        if (bot.health < 10) throw new Error('darah menipis, berhenti menambang');
        if (!items().some((i) => ore.tool.test(i.name))) throw new Error(`pickaxe belum cukup untuk ${kind}`);

        // Only ores that show a face are taken, as a player would see them.
        const seen = bot.findBlocks({ matching: blockIds((n) => ore.blocks.includes(n)), maxDistance: 8, count: 32 })
          .find((p) => !skip.has(p.toString()) && exposed(p) && !near(p, NEIGHBOURS, liquid));
        if (seen) {
          skip.add(seen.toString());
          if (await tryTravel(new goals.GoalNear(seen.x, seen.y, seen.z, 3), 15000)) {
            try {
              await dig(seen);
              await tryTravel(new goals.GoalNear(seen.x, seen.y, seen.z, 1), 4000);
              await sleep(400);
            } catch (err) { check(); }
          }
          continue;
        }

        const feet = bot.entity.position.floored();
        const down = ore.depth === null || feet.y > ore.depth ? -1 : 0;
        const next = feet.offset(dirs[dir][0], down, dirs[dir][1]);
        const open = down ? [next.offset(0, 2, 0), next.offset(0, 1, 0), next] : [next.offset(0, 1, 0), next];
        const danger = open.some((p) => liquid(p) || near(p, NEIGHBOURS, liquid) || avoid.some((d) => horizontal(d, p) < 4))
          || bot.blockAt(next.offset(0, -1, 0))?.boundingBox !== 'block';
        let moved = false;
        if (!danger) {
          try {
            for (const p of open) {
              // Gravel and sand can fall back in, so check again.
              for (let n = 0; n < 4 && bot.blockAt(p)?.boundingBox === 'block'; n += 1) await dig(p);
            }
            moved = await tryTravel(new goals.GoalBlock(next.x, next.y, next.z), 8000);
          } catch (err) { check(); }
        }
        if (!moved) {
          dir = (dir + 1) % 4;
          if ((turns += 1) > 12) throw new Error('jalur tambang tidak aman');
          await sleep(300);
          continue;
        }
        turns = 0;
        steps += 1;
        const torch = items().find((i) => i.name === 'torch');
        if (torch && steps % 8 === 0) {
          try {
            await equip(torch);
            await bot.placeBlock(bot.blockAt(next.offset(0, -1, 0)), new Vec3(0, 1, 0));
          } catch (err) { check(); }
        }
      }
    } catch (err) {
      check();
      await climb().catch(() => {});
      throw err;
    }
    await climb();
  }

  async function smelt(input, amount) {
    const output = COOKED[input];
    if (!output) throw new Error(`belum bisa melebur ${input}`);
    const raw = items().find((i) => i.name === input);
    if (!raw) throw new Error(`tidak punya ${input}`);
    const total = Math.min(amount, has(input));
    let fuel = null;
    let need = 0;
    for (const [match, per] of FUELS) {
      const found = items().find((i) => match.test(i.name) && i.count >= Math.ceil(total / per));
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
    for (const turn of [0, 0.8, -0.8, 1.6, -1.6]) {
      const here = bot.entity.position;
      const tx = Math.floor(here.x + Math.cos(base + turn) * 16);
      const tz = Math.floor(here.z + Math.sin(base + turn) * 16);
      if (await tryTravel(new goals.GoalNearXZ(tx, tz, 2), 8000)) return;
    }
    throw new Error('tidak ada jalur kabur');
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

  return { mine, smelt, recover, flee, sleepInBed };
}

module.exports = { createWork, ORES, COOKED };
