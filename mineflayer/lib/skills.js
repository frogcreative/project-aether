'use strict';

const { findPlayer, horizontal } = require('./util');
const { fight } = require('./combat');
const { createWork, COOKED, FUELS } = require('./work');
const { createBaritone, ORES } = require('./baritone');
const { createHome } = require('./home');

const PREY = new Set(['cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom']);
const HOSTILE = new Set(['zombie', 'husk', 'drowned', 'zombie_villager', 'skeleton', 'stray', 'bogged', 'creeper',
  'spider', 'cave_spider', 'witch', 'slime', 'phantom', 'pillager', 'vindicator', 'ravager', 'warden', 'blaze',
  'ghast', 'magma_cube', 'silverfish', 'endermite', 'wither_skeleton', 'evoker', 'vex', 'guardian', 'hoglin',
  'zoglin', 'piglin_brute', 'breeze', 'creaking']);
// Worse to stand and hit than to run from.
const FLEE_ONLY = new Set(['creeper', 'warden']);
const FOODS = ['baked_potato', 'cooked_cod', 'cooked_salmon', 'cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'cooked_rabbit', 'bread',
  'apple', 'carrot', 'beef', 'porkchop', 'mutton', 'rabbit', 'melon_slice', 'sweet_berries', 'potato', 'chicken', 'golden_apple'];
const TIERS = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden'];

const isLog = (n) => /_(log|stem)$/.test(n) && !/^(mushroom|pumpkin|melon)_/.test(n) && !/^attached_/.test(n);
const isPlanks = (n) => n.endsWith('_planks');
const isMaterial = (n) => isPlanks(n) || ['cobblestone', 'dirt', 'cobbled_deepslate', 'stone'].includes(n);
const named = (...names) => (n) => names.includes(n);
const RESOURCES = {
  log: { block: isLog, drop: isLog },
  stone: { block: named('stone'), drop: named('cobblestone') },
  dirt: { block: named('dirt', 'grass_block'), drop: named('dirt') },
  sand: { block: named('sand'), drop: named('sand') },
  coal: { block: named('coal_ore', 'deepslate_coal_ore'), drop: named('coal') },
};

// Only terrain: the path finder never breaks anything that could be part of a build.
const NATURAL = /^(dirt|grass_block|coarse_dirt|podzol|stone|deepslate|tuff|granite|diorite|andesite|gravel|sand|sandstone|netherrack|clay|snow|snow_block|short_grass|tall_grass|fern|calcite|dripstone_block|smooth_basalt|mud|moss_block)$|_leaves$|_ore$/;

class Cancelled extends Error {}

function bestTool(items, suffix) {
  for (const tier of TIERS) {
    const found = items.find((i) => i.name === `${tier}_${suffix}`);
    if (found) return found;
  }
  return null;
}

const toolFor = (block) => {
  if (isLog(block) || isPlanks(block) || block === 'crafting_table') return 'axe';
  if (/stone|_ore$|deepslate|granite|diorite|andesite|tuff|netherrack|furnace/.test(block)) return 'pickaxe';
  if (['dirt', 'grass_block', 'sand', 'gravel'].includes(block)) return 'shovel';
  return null;
};

// Block positions around the floor centre, in building order (walls, then roof from the outside in).
function blueprint(kind) {
  const r = kind === 'house' ? 2 : 1;
  const walls = [];
  const roof = [];
  for (let y = 0; y < 2; y += 1) {
    for (let x = -r; x <= r; x += 1) {
      for (let z = -r; z <= r; z += 1) {
        const door = kind === 'house' && x === 0 && z === r;
        if (Math.max(Math.abs(x), Math.abs(z)) === r && !door) walls.push([x, y, z]);
      }
    }
  }
  for (let x = -r; x <= r; x += 1) for (let z = -r; z <= r; z += 1) roof.push([x, 2, z]);
  const ring = ([x, , z]) => Math.max(Math.abs(x), Math.abs(z));
  roof.sort((a, b) => ring(b) - ring(a));
  return [...walls, ...roof];
}

const INDOORS = new Set(['go_home', 'sleep', 'eat', 'store', 'restock', 'door', 'bed', 'chest', 'light',
  'wait', 'look_at', 'save_location', 'attack', 'leave_home', 'deposit', 'take']);

const NEEDS = {
  wooden_pickaxe: { planks: 3, stick: 2 }, wooden_sword: { planks: 2, stick: 1 },
  stone_pickaxe: { cobblestone: 3, stick: 2 }, stone_sword: { cobblestone: 2, stick: 1 }, stone_axe: { cobblestone: 3, stick: 2 },
  furnace: { cobblestone: 8 }, torch: { coal: 1, stick: 1 }, shield: { planks: 6, iron_ingot: 1 },
  iron_pickaxe: { iron_ingot: 3, stick: 2 }, iron_sword: { iron_ingot: 2, stick: 1 },
  iron_helmet: { iron_ingot: 5 }, iron_chestplate: { iron_ingot: 8 }, iron_leggings: { iron_ingot: 7 }, iron_boots: { iron_ingot: 4 },
  diamond_pickaxe: { diamond: 3, stick: 2 }, diamond_sword: { diamond: 2, stick: 1 },
};

function createSkills({ bot, goals, Vec3, memory, dimension, allow, avoid, log, seenDrops = new Set() }) {
  const items = () => bot.inventory.items();
  const count = (match) => items().reduce((n, i) => n + (match(i.name) ? i.count : 0), 0);
  const nameAt = (p) => bot.blockAt(p)?.name ?? '';
  const isSolid = (p) => bot.blockAt(p)?.boundingBox === 'block';
  const isOpen = (p) => {
    const block = bot.blockAt(p);
    return Boolean(block) && block.boundingBox === 'empty' && !['water', 'lava', 'fire'].includes(block.name);
  };
  const feet = () => bot.entity.position.floored();
  const blockIds = (match) => bot.registry.blocksArray.filter((b) => match(b.name)).map((b) => b.id);

  // One run of one action. Every await is followed by a check, so a cancelled run stops quietly.
  function session(signal) {
    const check = () => { if (signal.aborted) throw new Cancelled(); };
    const sleep = (ms) => new Promise((resolve, reject) => {
      const done = () => { signal.removeEventListener('abort', stop); resolve(); };
      const timer = setTimeout(done, ms);
      const stop = () => { clearTimeout(timer); reject(new Cancelled()); };
      signal.addEventListener('abort', stop, { once: true });
    }).then(check);

    async function travel(goal, ms = 60000) {
      check();
      let late = false;
      const timer = setTimeout(() => { late = true; bot.pathfinder.setGoal(null); }, ms);
      try {
        await bot.pathfinder.goto(goal);
      } catch (err) {
        check();
        throw new Error(late ? 'jalur terhalang (terlalu lama)' : `tidak ada jalur (${err.message})`);
      } finally {
        clearTimeout(timer);
      }
      check();
    }

    // Like travel, but a failure is not the end of the job.
    const tryTravel = (goal, ms) => travel(goal, ms).then(() => true, (err) => {
      check();
      if (err instanceof Cancelled) throw err;
      return false;
    });

    // Lets the path finder dig natural terrain and pillar up, then puts the careful settings back.
    async function withDigging(run) {
      const movements = bot.pathfinder.movements;
      if (!allow.break || !movements) return run();
      const before = { canDig: movements.canDig, keep: movements.blocksCantBreak, towers: movements.allow1by1towers,
        scaffold: movements.scafoldingBlocks, think: bot.pathfinder.thinkTimeout };
      movements.canDig = true;
      movements.allow1by1towers = true;
      movements.blocksCantBreak = new Set([...(before.keep ?? []),
        ...bot.registry.blocksArray.filter((b) => !NATURAL.test(b.name)).map((b) => b.id)]);
      movements.scafoldingBlocks = (['dirt', 'cobblestone', 'cobbled_deepslate']
        .map((n) => bot.registry.itemsByName[n]?.id).filter((id) => id !== undefined));
      bot.pathfinder.thinkTimeout = 12000;
      bot.pathfinder.setMovements(movements);
      try {
        return await run();
      } finally {
        Object.assign(movements, { canDig: before.canDig, blocksCantBreak: before.keep, allow1by1towers: before.towers,
          scafoldingBlocks: before.scaffold });
        bot.pathfinder.thinkTimeout = before.think;
        bot.pathfinder.setMovements(movements);
      }
    }

    async function travelDig(goal, ms) {
      if (await tryTravel(goal, ms)) return;
      await withDigging(() => travel(goal, ms));
    }

    let heading = Math.random() * Math.PI * 2;
    async function wanderStep() {
      const distance = 8 + Math.random() * 12;
      const p = bot.entity.position;
      const x = Math.floor(p.x + Math.cos(heading) * distance);
      const z = Math.floor(p.z + Math.sin(heading) * distance);
      const deadly = avoid.some((d) => horizontal(d, { x, z }) < 12);
      const arrived = !deadly && await tryTravel(new goals.GoalNearXZ(x, z, 1), 12000);
      heading += arrived ? (Math.random() - 0.5) * Math.PI / 2 : Math.PI / 2 + Math.random() * Math.PI;
      await sleep(arrived ? 200 : 600);
    }

    async function equip(item) {
      if (!item) return;
      await bot.equip(item, 'hand');
      check();
    }

    async function dig(position) {
      const block = bot.blockAt(position);
      if (!block || !bot.canDigBlock(block)) throw new Error('blok tidak terjangkau');
      const tool = toolFor(block.name);
      if (tool) await equip(bestTool(items(), tool));
      await bot.dig(block);
      check();
    }

    function candidates(resource, skip) {
      const here = feet();
      const found = bot.findBlocks({ matching: blockIds(resource.block), maxDistance: 24, count: 96 });
      const natural = (p) => {
        for (let y = 0; y <= 6; y += 1) {
          for (let x = -2; x <= 2; x += 1) {
            for (let z = -2; z <= 2; z += 1) if (nameAt(p.offset(x, y, z)).endsWith('leaves')) return true;
          }
        }
        return false;
      };
      const wet = (p) => [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]
        .some(([x, y, z]) => ['water', 'lava'].includes(nameAt(p.offset(x, y, z))));
      return found.find((p) => !skip.has(p.toString())
        && !(p.x === here.x && p.z === here.z && p.y < here.y)
        && !wet(p) && !avoid.some((d) => horizontal(d, p) < 8)
        // Logs without leaves nearby are part of somebody's building.
        && (resource.block !== isLog || natural(p)));
    }

    async function gather(kind, amount, action = {}) {
      const resource = RESOURCES[kind];
      if (!resource) throw new Error(`belum bisa mengumpulkan ${kind}`);
      if (kind === 'stone' && !bestTool(items(), 'pickaxe')) throw new Error('butuh pickaxe untuk batu');
      // Kept on the action, so an interrupted trip does not start counting again.
      action.until ??= count(resource.drop) + amount;
      const skip = new Set();
      const deadline = Date.now() + 180000;
      let mined = 0;
      while (count(resource.drop) < action.until && mined < amount * 3) {
        check();
        const p = candidates(resource, skip);
        if (!p) {
          // No bare stone around: dig down to it instead of wandering.
          if (kind === 'stone') return miner().mine('stone', action.until - count(resource.drop));
          if (Date.now() > deadline) {
            if (mined) return;
            throw new Error(`sudah keliling tapi belum ketemu ${kind}`);
          }
          await wanderStep();
          continue;
        }
        try {
          await travel(new goals.GoalNear(p.x, p.y, p.z, 3), 20000);
          await dig(p);
          mined += 1;
          await tryTravel(new goals.GoalNear(p.x, p.y, p.z, 1), 4000);
          await sleep(500);
        } catch (err) {
          check();
          skip.add(p.toString());
        }
      }
    }

    async function collect() {
      const drops = Object.values(bot.entities)
        .filter((e) => e.name === 'item' && !seenDrops.has(e.id) && horizontal(e.position, bot.entity.position) <= 12);
      for (const drop of drops.slice(0, 10)) {
        const p = drop.position;
        seenDrops.add(drop.id);
        await tryTravel(new goals.GoalNear(p.x, p.y, p.z, 1), 5000);
      }
    }

    const attack = (entity, ms, minHealth = 0, leash = 0) => fight({ bot, goals, check, sleep, equip }, entity, { ms, minHealth, leash });

    async function hunt(amount) {
      const deadline = Date.now() + 120000;
      let kills = 0;
      while (kills < amount) {
        check();
        if (Date.now() > deadline) throw new Error('berburu terlalu lama');
        const prey = bot.nearestEntity((e) => PREY.has(e.name) && horizontal(e.position, bot.entity.position) <= 24);
        if (!prey) {
          if (kills) return;
          await wanderStep();
          continue;
        }
        await attack(prey, 30000);
        kills += 1;
        await sleep(800);
        await collect();
      }
    }

    async function eat() {
      // Save the golden apple for emergencies.
      const order = bot.health < 8 ? ['golden_apple', ...FOODS] : FOODS;
      const food = order.map((name) => items().find((i) => i.name === name)).find(Boolean);
      if (!food) throw new Error('tidak ada makanan');
      await equip(food);
      await bot.consume();
      check();
    }

    async function craftOne(name, table = null) {
      const id = bot.registry.itemsByName[name]?.id;
      const recipe = id === undefined ? null : bot.recipesFor(id, null, 1, table)[0];
      if (!recipe) throw new Error(`bahan kurang atau resep butuh crafting table: ${name}`);
      await bot.craft(recipe, 1, table ?? undefined);
      await sleep(300);
    }

    function tableSpot() {
      const here = feet();
      for (let r = 1; r <= 2; r += 1) {
        for (const [x, z] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
          const p = here.offset(x, 0, z);
          if (isOpen(p) && isSolid(p.offset(0, -1, 0))) return p;
        }
      }
      return null;
    }

    async function place(against, face) {
      await bot.placeBlock(bot.blockAt(against), face);
      check();
    }

    const ensureTable = () => placeStation('crafting_table');

    // At least n planks of one wood type, since most recipes will not mix them.
    async function planksOf(n) {
      const plank = (log) => log.replace(/^stripped_/, '').replace(/_(log|stem)$/, '_planks');
      for (let round = 0; round < 24; round += 1) {
        check();
        const totals = {};
        for (const i of items()) if (isPlanks(i.name)) totals[i.name] = (totals[i.name] ?? 0) + i.count;
        const [best, have = 0] = Object.entries(totals).sort((a, b) => b[1] - a[1])[0] ?? [];
        if (have >= n) return best;
        const logs = items().filter((i) => isLog(i.name));
        const log = logs.find((i) => plank(i.name) === best) ?? logs[0];
        if (!log) throw new Error(`bahan kurang: butuh ${n} planks sejenis`);
        await craftOne(plank(log.name));
      }
      throw new Error('gagal membuat planks');
    }

    // Makes sure at least "want" of an item is carried, crafting the ingredients first.
    async function ensure(name, want) {
      const family = ['door', 'bed', 'chest'].includes(name);
      const have = () => count(name === 'planks' ? isPlanks
        : family ? (n) => n === name || n.endsWith(`_${name}`) : named(name));
      for (let rounds = 0; have() < want; rounds += 1) {
        check();
        if (rounds > 32) throw new Error(`gagal membuat ${name}`);
        if (name === 'planks') {
          const wood = items().find((i) => isLog(i.name));
          if (!wood) throw new Error('bahan kurang: butuh log');
          await craftOne(wood.name.replace(/^stripped_/, '').replace(/_(log|stem)$/, '_planks'));
        } else if (name === 'stick' || name === 'crafting_table') {
          if (name === 'stick') await ensure('planks', 2);
          else await planksOf(4);
          await craftOne(name);
        } else if (family) {
          const table = await ensureTable();
          const fleece = items().find((i) => i.name.endsWith('_wool') && count(named(i.name)) >= 3);
          if (name === 'bed' && !fleece) throw new Error('bahan kurang: butuh 3 wol sewarna');
          const wood = await planksOf({ door: 6, chest: 8, bed: 3 }[name]);
          await craftOne(name === 'chest' ? 'chest'
            : name === 'bed' ? fleece.name.replace(/_wool$/, '_bed') : wood.replace(/_planks$/, '_door'), table);
        } else if (NEEDS[name]) {
          const table = name === 'torch' ? null : await ensureTable();
          const needs = Object.entries(NEEDS[name]);
          // Raw materials first, so a missing one fails before wood is spent.
          for (const [part, n] of needs) {
            if (part !== 'planks' && part !== 'stick' && count(named(part)) < n) throw new Error(`bahan kurang: butuh ${n} ${part}`);
          }
          for (const [part, n] of [...needs].sort(([a]) => (a === 'stick' ? -1 : 1))) {
            if (part === 'stick') await ensure(part, n);
            else if (part === 'planks') await planksOf(n);
          }
          await craftOne(name, table);
        } else {
          const id = bot.registry.itemsByName[name]?.id;
          const small = id !== undefined && bot.recipesFor(id, null, 1, null).length > 0;
          await craftOne(name, small ? null : await ensureTable());
        }
      }
    }

    // A crafting table or furnace: reuse one nearby, otherwise craft and place it.
    async function placeStation(name) {
      const found = bot.findBlock({ matching: blockIds(named(name)), maxDistance: 16 });
      if (found) {
        await travel(new goals.GoalNear(found.position.x, found.position.y, found.position.z, 2), 20000);
        return found;
      }
      await ensure(name, 1);
      const spot = tableSpot();
      if (!spot) throw new Error(`tidak ada tempat untuk ${name}`);
      await equip(items().find((i) => i.name === name));
      await place(spot.offset(0, -1, 0), new Vec3(0, 1, 0));
      return bot.blockAt(spot);
    }

    async function craft(target, amount) {
      const name = target.replace(/^minecraft:/, '');
      const have = count(name === 'planks' ? isPlanks : named(name));
      await ensure(name, have + amount);
    }

    async function build(kind) {
      const home = memory.location('home');
      let anchor = null;
      let need = blueprint(kind).length;
      if (home && home.note === kind && home.dim === dimension() && horizontal(home, bot.entity.position) < 3) {
        anchor = new Vec3(Math.floor(home.x), Math.floor(home.y), Math.floor(home.z)); // repair it
        need = 2;
      }
      const material = () => count(isMaterial);
      const logs = Math.ceil((need - material()) / 4) - count(isLog);
      if (logs > 0) await gather('log', logs);
      while (material() < need && count(isLog) > 0) await ensure('planks', count(isPlanks) + 4);

      if (!anchor) {
        const r = kind === 'house' ? 2 : 1;
        const here = feet();
        const spots = [];
        for (let x = -8; x <= 8; x += 1) {
          for (let z = -8; z <= 8; z += 1) for (let y = -2; y <= 2; y += 1) spots.push(here.offset(x, y, z));
        }
        spots.sort((a, b) => horizontal(a, here) - horizontal(b, here));
        anchor = spots.find((s) => {
          for (let x = -r; x <= r; x += 1) {
            for (let z = -r; z <= r; z += 1) {
              if (!isSolid(s.offset(x, -1, z))) return false;
              for (let y = 0; y <= 2; y += 1) if (!isOpen(s.offset(x, y, z))) return false;
            }
          }
          return true;
        });
        if (!anchor) throw new Error('tidak ada lahan datar untuk membangun');
      }
      await travel(new goals.GoalBlock(anchor.x, anchor.y, anchor.z), 30000);

      const todo = blueprint(kind).map(([x, y, z]) => anchor.offset(x, y, z));
      const sides = [[0, -1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0], [0, 1, 0]];
      let skipped = 0;
      let failed = 0;
      while (todo.length) {
        check();
        const p = todo.shift();
        if (isSolid(p)) continue;
        const side = sides.find(([x, y, z]) => isSolid(p.offset(x, y, z)));
        if (!side) {
          if ((skipped += 1) > 200) throw new Error('blok tidak punya tumpuan');
          todo.push(p);
          continue;
        }
        const block = items().filter((i) => isMaterial(i.name)).sort((a, b) => b.count - a.count)[0];
        if (!block) throw new Error('bahan bangunan habis');
        await equip(block);
        try {
          await place(p.offset(...side), new Vec3(-side[0] || 0, -side[1] || 0, -side[2] || 0));
        } catch (err) {
          check();
          if ((failed += 1) > 5) throw new Error('server menolak penempatan blok');
          todo.push(p);
        }
      }
      memory.saveLocation('home', dimension(), anchor.offset(0.5, 0, 0.5), kind);
    }

    async function openShelter() {
      const home = memory.location('home');
      if (!home) throw new Error('belum punya shelter');
      const floor = new Vec3(Math.floor(home.x), Math.floor(home.y), Math.floor(home.z));
      for (const p of [floor.offset(0, 1, 1), floor.offset(0, 0, 1)]) if (isSolid(p)) await dig(p);
    }

    async function follow(name) {
      const deadline = Date.now() + 120000;
      let chasing = null;
      let seen = null;
      let lostAt = 0;
      while (Date.now() < deadline) {
        check();
        const target = findPlayer(bot, name)?.entity;
        if (target) {
          lostAt = 0;
          seen = target.position.clone();
          if (chasing !== target) {
            chasing = target;
            bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true);
          }
        } else {
          lostAt ||= Date.now();
          if (Date.now() - lostAt > 15000) throw new Error(`pemain ${name} tidak terlihat`);
          if (chasing) {
            chasing = null;
            bot.pathfinder.setGoal(seen ? new goals.GoalNear(seen.x, seen.y, seen.z, 2) : null);
          }
        }
        await sleep(500);
      }
      bot.pathfinder.setGoal(null);
    }

    function work() {
      return createWork({ bot, goals, Vec3, memory, dimension, avoid, check, sleep, travel, tryTravel, travelDig, dig, equip,
        items, count, placeStation, blockIds });
    }

    // Makes the pickaxe an ore needs, as far as wood and stone can.
    async function tool(kind) {
      const spec = ORES[kind];
      const ready = () => items().some((i) => spec.tool.test(i.name));
      if (ready()) return;
      if (!spec.tool.test('stone_pickaxe')) throw new Error(`butuh pickaxe besi untuk ${kind}`);
      permit(allow.break, 'menambang');
      if (!items().some((i) => i.name.endsWith('_pickaxe'))) {
        await gather('log', 3);
        await craft('wooden_pickaxe', 1);
      }
      if (!ready()) {
        await miner().mine('stone', 3);
        await gather('log', 1);
        await craft('stone_pickaxe', 1);
      }
    }

    // Collects a furnace and fuel when they are missing, then smelts.
    async function smeltAll(a) {
      a.target ??= items().find((i) => COOKED[i.name])?.name;
      if (!a.target) throw new Error('tidak ada bahan yang bisa dilebur');
      if (!count(named(a.target))) {
        if (a.started) return;
        throw new Error(`tidak punya ${a.target}`);
      }
      const total = Math.min(a.count, count(named(a.target)));
      const station = () => bot.findBlock({ matching: blockIds(named('furnace')), maxDistance: 16 }) || count(named('furnace'));
      if (!station() && count(named('cobblestone')) < 8) {
        await tool('stone');
        await miner().mine('stone', 8 - count(named('cobblestone')));
      }
      const totals = {};
      for (const i of items()) totals[i.name] = (totals[i.name] ?? 0) + i.count;
      const fueled = Object.entries(totals).some(([name, n]) => FUELS.some(([match, per]) => match.test(name) && n >= Math.ceil(total / per)));
      if (!fueled) {
        permit(allow.break, 'menebang');
        await gather('log', Math.ceil(total / 1.5) + 2);
      }
      await work().smelt(a.target, total, a);
    }

    function miner() {
      return createBaritone({ bot, goals, Vec3, memory, dimension, avoid, check, sleep, tryTravel, travelDig, withDigging,
        dig, equip, items, count, blockIds });
    }

    function house() {
      return createHome({ bot, goals, Vec3, memory, dimension, check, sleep, travel, equip, items, ensure, foods: FOODS,
        wanderStep, attack, collect, blockIds });
    }

    return {
      leave_home: () => house().leaveHome(),
      go_home: () => house().goHome(),
      door: () => { permit(allow.build, 'membangun'); return house().furnish('door', 'door'); },
      bed: () => { permit(allow.build, 'membangun'); return house().furnish('bed', 'bed'); },
      chest: () => { permit(allow.build, 'membangun'); return house().furnish('chest', 'chest'); },
      light: () => { permit(allow.build, 'membangun'); return house().light(); },
      wool: () => { permit(allow.hunt, 'berburu'); return house().wool(); },
      store: () => house().store(),
      restock: () => house().restock(),
      deposit: (a) => house().deposit(a.items),
      give: (a) => house().give(a.target, a.items, a.count),
      land: () => work().land(),
      mine: (a) => { permit(allow.break, 'menambang'); return miner().mine(a.target, a.count, a); },
      smelt: (a) => smeltAll(a),
      tool: (a) => tool(a.target),
      take: (a) => house().take(a.items, a.count, a),
      recover: (a) => work().recover(a.death),
      flee: (a) => work().flee(a.threats),
      sleep: () => work().sleepInBed(),
      walk_to: (a) => travel(new goals.GoalNearXZ(Math.floor(a.x), Math.floor(a.z), 1), 300000),
      explore: async () => {
        const end = Date.now() + 60000;
        while (Date.now() < end) await wanderStep();
      },
      follow_player: (a) => follow(a.target),
      go_to_location: async (a) => {
        if (a.target === 'home') return house().goHome();
        const l = memory.location(a.target);
        if (!l || l.dim !== dimension()) throw new Error('lokasi tidak dikenal di dimensi ini');
        await travel(new goals.GoalBlock(Math.floor(l.x), Math.floor(l.y), Math.floor(l.z)), 180000);
      },
      save_location: (a, intent) => memory.saveLocation(a.target.slice(0, 40), dimension(), bot.entity.position, intent.reason),
      look_at: async (a) => {
        const target = findPlayer(bot, a.target)?.entity;
        if (target) await bot.lookAt(target.position.offset(0, 1.6, 0));
      },
      wait: () => sleep(5000),
      gather: (a) => { permit(allow.break, 'menambang'); return gather(a.target, a.count, a); },
      collect,
      hunt: (a) => { permit(allow.hunt, 'berburu'); return hunt(a.count); },
      eat,
      craft: (a) => craft(a.target, a.count),
      build: (a) => { permit(allow.build && allow.break, 'membangun'); return build(a.target); },
      open_shelter: () => { permit(allow.break, 'menambang'); return openShelter(); },
      attack: (a) => (bot.entities[a.entity.id] ? attack(a.entity, 30000, a.minHealth ?? 6, a.leash) : null),
    };
  }

  function permit(ok, what) {
    if (!ok) throw new Error(`${what} tidak diizinkan di .env`);
  }

  return {
    async run(action, intent, signal) {
      const actions = session(signal);
      // Everything done outdoors starts by going out through the door and closing it.
      if (!INDOORS.has(action.type) && !(action.type === 'go_to_location' && action.target === 'home')) await actions.leave_home();
      if (!actions[action.type]) throw new Error(`kemampuan belum tersedia: ${action.type}`);
      log.info(`Aksi: ${action.type}${action.target ? ` ${action.target}` : ''}`);
      await actions[action.type](action, intent);
      if (signal.aborted) throw new Cancelled();
    },
  };
}

module.exports = { createSkills, Cancelled, bestTool, isLog, blueprint, HOSTILE, FLEE_ONLY, FOODS };
