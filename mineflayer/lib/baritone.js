'use strict';

// Ore mining in the manner of Baritone's #mine: scan every loaded chunk for the ore, let the path
// finder choose the cheapest one to reach (digging through terrain), take it, repeat. With nothing
// known, tunnel at the ore's best height and scan again.
const { horizontal } = require('./util');

const WOOD_UP = /_pickaxe$/;
const STONE_UP = /^(stone|iron|diamond|netherite)_pickaxe$/;
const IRON_UP = /^(iron|diamond|netherite)_pickaxe$/;
const ore = (name, drop, depth, tool) => ({ blocks: [`${name}_ore`, `deepslate_${name}_ore`], drop, depth, tool });
const ORES = {
  stone: { blocks: ['stone'], drop: 'cobblestone', depth: null, tool: WOOD_UP },
  coal: ore('coal', 'coal', 48, WOOD_UP),
  copper: ore('copper', 'raw_copper', 48, STONE_UP),
  iron: ore('iron', 'raw_iron', 16, STONE_UP),
  lapis: ore('lapis', 'lapis_lazuli', 0, STONE_UP),
  gold: ore('gold', 'raw_gold', -16, IRON_UP),
  redstone: ore('redstone', 'redstone', -56, IRON_UP),
  diamond: ore('diamond', 'diamond', -56, IRON_UP),
};
const NEIGHBOURS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

function createBaritone(ctx) {
  const { bot, goals, Vec3, memory, dimension, avoid, check, sleep, tryTravel, travelDig, withDigging, dig, equip,
    items, count, blockIds } = ctx;
  const nameAt = (p) => bot.blockAt(p)?.name ?? '';
  const near = (p, match) => NEIGHBOURS.some(([x, y, z]) => match(p.offset(x, y, z)));
  const lava = (p) => nameAt(p) === 'lava';
  const liquid = (p) => ['water', 'lava'].includes(nameAt(p));

  // Ores touching lava, beside a death spot or under the bot's own house are left alone.
  function known(spec, skip) {
    const home = memory.location('home');
    return bot.findBlocks({ matching: blockIds((n) => spec.blocks.includes(n)), maxDistance: 64, count: 128 })
      .filter((p) => !skip.has(p.toString()) && !near(p, lava) && !avoid.some((d) => horizontal(d, p) < 4)
        && !(home && home.dim === dimension() && horizontal(home, p) < 4 && p.y >= home.y - 4))
      .slice(0, 32);
  }

  function reachable(p) {
    const eye = bot.entity.position.offset(0, 1.62, 0);
    const distance = eye.distanceTo(p.offset(0.5, 0.5, 0.5));
    return distance <= 2.3 || (distance <= 4.5 && (bot.canSeeBlock?.(bot.blockAt(p)) ?? true));
  }

  async function pickUp(around) {
    await sleep(350);
    const drop = bot.nearestEntity((e) => e.name === 'item' && e.position.distanceTo(around) <= 4);
    if (drop) await tryTravel(new goals.GoalNear(drop.position.x, drop.position.y, drop.position.z, 0), 5000);
  }

  // One step of a staircase down, or of a level tunnel once at depth.
  async function branch(spec, state) {
    const feet = bot.entity.position.floored();
    const down = spec.depth === null || feet.y > spec.depth ? -1 : 0;
    const next = feet.offset(DIRECTIONS[state.dir][0], down, DIRECTIONS[state.dir][1]);
    const open = down ? [next.offset(0, 2, 0), next.offset(0, 1, 0), next] : [next.offset(0, 1, 0), next];
    const danger = open.some((p) => liquid(p) || near(p, liquid) || avoid.some((d) => horizontal(d, p) < 4))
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
      state.dir = (state.dir + 1) % 4;
      if ((state.turns += 1) > 12) throw new Error('jalur tambang tidak aman');
      await sleep(300);
      return;
    }
    state.turns = 0;
    state.steps += 1;
    const torch = items().find((i) => i.name === 'torch');
    if (torch && state.steps % 8 === 0) {
      try {
        await equip(torch);
        await bot.placeBlock(bot.blockAt(next.offset(0, -1, 0)), new Vec3(0, 1, 0));
      } catch (err) { check(); }
    }
  }

  // The target total is kept on the action, so a trip interrupted for food or a fight carries on.
  async function mine(kind, amount, action = {}) {
    const spec = ORES[kind];
    if (!spec) throw new Error(`belum bisa menambang ${kind}`);
    const has = () => count((n) => n === spec.drop);
    action.until ??= has() + amount;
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
    const deadline = Date.now() + 600000;
    const state = { dir: Math.floor(Math.random() * 4), turns: 0, steps: 0 };
    let misses = 0;

    try {
      while (has() < action.until) {
        check();
        if (Date.now() > deadline) throw new Error(`terlalu lama menambang ${kind}`);
        if (bot.health < 10) throw new Error('darah menipis, berhenti menambang');
        if (!items().some((i) => spec.tool.test(i.name))) throw new Error(`pickaxe belum cukup untuk ${kind}`);

        const found = known(spec, skip);
        if (!found.length || misses > 8) {
          await branch(spec, state);
          misses = 0;
          continue;
        }
        let target = found.find(reachable);
        if (!target) {
          const any = new goals.GoalCompositeAny(found.map((p) => new goals.GoalGetToBlock(p.x, p.y, p.z)));
          const arrived = await withDigging(() => tryTravel(any, 45000));
          target = found.find(reachable);
          if (!target) {
            // Give up on the closest one so the next search looks elsewhere.
            skip.add(found[0].toString());
            if (!arrived) misses += 1;
            await sleep(100);
            continue;
          }
        }
        try {
          await dig(target);
          await pickUp(target);
          misses = 0;
        } catch (err) {
          check();
          misses += 1;
        }
        skip.add(target.toString());
      }
    } catch (err) {
      check();
      await climb().catch(() => {});
      throw err;
    }
    await climb();
  }

  return { mine };
}

module.exports = { createBaritone, ORES };
