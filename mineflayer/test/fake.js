'use strict';

// A tiny stand-in for Mineflayer, enough to run the brain and skills without a server.
const { EventEmitter } = require('node:events');

class Vec3 {
  constructor(x, y, z) { Object.assign(this, { x, y, z }); }
  offset(x, y, z) { return new Vec3(this.x + x, this.y + y, this.z + z); }
  floored() { return new Vec3(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)); }
  clone() { return new Vec3(this.x, this.y, this.z); }
  distanceTo(o) { return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z); }
  toString() { return `(${this.x}, ${this.y}, ${this.z})`; }
}

const goal = (kind) => class { constructor(...args) { this.kind = kind; this.args = args; } };
const goals = Object.fromEntries(['GoalNear', 'GoalNearXZ', 'GoalBlock', 'GoalFollow', 'GoalGetToBlock', 'GoalCompositeAny'].map((k) => [k, goal(k)]));

const NAMES = ['air', 'grass_block', 'stone', 'cobblestone', 'oak_log', 'oak_leaves', 'oak_planks', 'stick',
  'crafting_table', 'wooden_pickaxe', 'stone_pickaxe', 'wooden_sword', 'dirt', 'apple', 'furnace', 'iron_ore', 'raw_iron',
  'iron_ingot', 'stone_sword', 'lava', 'oak_door', 'chest', 'torch', 'white_wool', 'white_bed', 'coal_ore', 'coal', 'barrel'];
const RECIPES = {
  oak_planks: { use: { oak_log: 1 }, make: 4 },
  stick: { use: { oak_planks: 2 }, make: 4 },
  crafting_table: { use: { oak_planks: 4 }, make: 1 },
  wooden_pickaxe: { use: { oak_planks: 3, stick: 2 }, make: 1, table: true },
  wooden_sword: { use: { oak_planks: 2, stick: 1 }, make: 1, table: true },
  stone_pickaxe: { use: { cobblestone: 3, stick: 2 }, make: 1, table: true },
  stone_sword: { use: { cobblestone: 2, stick: 1 }, make: 1, table: true },
  furnace: { use: { cobblestone: 8 }, make: 1, table: true },
  oak_door: { use: { oak_planks: 6 }, make: 3, table: true },
  chest: { use: { oak_planks: 8 }, make: 1, table: true },
};

function fakeBot() {
  const bot = new EventEmitter();
  const blocks = new Map();
  const bag = new Map();
  const opened = new Set();
  const key = (p) => `${p.x},${p.y},${p.z}`;
  const nameAt = (p) => blocks.get(key(p)) ?? (p.y < 64 ? 'grass_block' : 'air');
  const block = (p) => ({ name: nameAt(p), position: p, getProperties: () => ({ open: opened.has(key(p)) }), boundingBox: ['air', 'oak_leaves_x'].includes(nameAt(p)) ? 'empty' : 'block' });
  const change = (name, n) => bag.set(name, (bag.get(name) ?? 0) + n);
  const items = () => [...bag].filter(([, n]) => n > 0).map(([name, count], i) => ({ name, type: name, count, slot: 36 + i }));

  Object.assign(bot, {
    username: 'Aether', health: 20, food: 20, entities: {}, players: {}, said: [], hits: [],
    game: { dimension: 'overworld', gameMode: 'survival' }, time: { timeOfDay: 1000 },
    entity: { position: new Vec3(0, 64, 0) },
    inventory: { items },
    registry: {
      blocksArray: NAMES.map((name, id) => ({ name, id })),
      itemsByName: Object.fromEntries(NAMES.map((name, id) => [name, { id, name }])),
    },
    pathfinder: {
      moving: false,
      setGoal() {},
      isMoving() { return this.moving; },
      async goto(g) {
        const [x, y, z] = g.args;
        if (g.kind === 'GoalNearXZ') bot.entity.position = new Vec3(x + 0.5, 64, y + 0.5);
        else if (g.kind === 'GoalBlock') bot.entity.position = new Vec3(x + 0.5, y, z + 0.5);
        else if (g.kind === 'GoalCompositeAny') {
          const [bx, by, bz] = g.args[0][0].args;
          bot.entity.position = new Vec3(bx - 0.5, by, bz + 0.5);
        }
      },
    },
    blockAt: (p) => block(p.floored()),
    findBlocks: ({ matching }) => [...blocks].filter(([, name]) => matching.includes(NAMES.indexOf(name)))
      .map(([k]) => new Vec3(...k.split(',').map(Number))),
    findBlock: ({ matching }) => {
      const [first] = bot.findBlocks({ matching });
      return first ? block(first) : null;
    },
    canDigBlock: (b) => b.name !== 'air',
    async dig(b) {
      const drop = { stone: 'cobblestone', coal_ore: 'coal' }[b.name] ?? b.name;
      blocks.delete(key(b.position));
      if (b.position.y < 64) blocks.set(key(b.position), 'air');
      change(drop, 1);
    },
    async equip(item) { bot.heldItem = item; },
    async consume() { change(bot.heldItem.name, -1); bot.food = 20; },
    async lookAt(p) { bot.looking = p; },
    async activateBlock(b) {
      bot.activated = [...(bot.activated ?? []), b.name];
      if (!opened.delete(key(b.position))) opened.add(key(b.position));
    },
    async placeBlock(against, face) {
      const p = against.position.offset(face.x, face.y, face.z);
      blocks.set(key(p), bot.heldItem.name);
      change(bot.heldItem.name, -1);
    },
    recipesFor(id, _meta, _count, table) {
      const name = NAMES[id];
      const r = RECIPES[name];
      const enough = r && Object.entries(r.use).every(([n, c]) => (bag.get(n) ?? 0) >= c);
      return enough && (!r.table || table) ? [name] : [];
    },
    async craft(name) {
      for (const [n, c] of Object.entries(RECIPES[name].use)) change(n, -c);
      change(name, RECIPES[name].make);
    },
    chat: (text) => bot.said.push(text),
    attack: (e) => { bot.hits.push(e.name); delete bot.entities[e.id]; },
    nearestEntity(match) {
      return Object.values(bot.entities).filter(match)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0] ?? null;
    },
    clearControlStates() {},
    setControlState(control, on) {
      if (control === 'forward' && on) bot.entity.position = new Vec3(bot.looking.x, bot.entity.position.y, bot.looking.z);
    },
    activateItem() {},
    deactivateItem() {},
    async tossStack() {},
    async openFurnace() {
      let input = null;
      return {
        async putFuel() {},
        async putInput(type, _meta, n) { input = { name: type, count: n }; change(type, -n); },
        outputItem: () => input && { count: input.count },
        async takeOutput() { change('iron_ingot', input.count); input = null; },
        close() {},
      };
    },
    stopDigging() {},
  });
  return { bot, blocks, bag, change, key };
}

module.exports = { Vec3, goals, fakeBot };
