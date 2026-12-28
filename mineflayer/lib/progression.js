'use strict';

// The bot's long-term roadmap, the way a survival player progresses. Every step is derived from
// what the bot owns right now, so after losing gear it simply walks the earlier steps again.
const RANK = { wooden: 1, golden: 1, stone: 2, iron: 3, diamond: 4, netherite: 5 };
const RAW_FOOD = ['beef', 'porkchop', 'mutton', 'chicken', 'rabbit'];

const isLog = (n) => /_(log|stem)$/.test(n) && !/^(mushroom|pumpkin|melon|attached)_/.test(n);

// Highest tier owned of a tool kind such as "pickaxe" or "sword".
const rank = (items, kind) => Math.max(0, ...items.map((i) => {
  const [tier, ...rest] = i.name.split('_');
  return rest.join('_') === kind ? RANK[tier] ?? 0 : 0;
}));

function nextMilestone({ items, canBreak, canBuild, canHunt, hasHouse, house = { door: true, bed: true, chest: true, lit: true },
  foods, blocked = new Set(), focus = null }) {
  const count = (match) => items.reduce((n, i) => n + ((typeof match === 'function' ? match(i.name) : i.name === match) ? i.count : 0), 0);
  const craft = (target, n = 1) => ({ type: 'craft', target, count: n });
  const wood = (planks) => {
    const have = count((n) => n.endsWith('_planks')) + 4 * count(isLog);
    return have < planks ? [{ type: 'gather', target: 'log', count: Math.ceil((planks - have) / 4) }] : [];
  };
  const mine = (target, item, want) => (count(item) < want ? [{ type: 'mine', target, count: want - count(item) }] : []);
  const cobble = (n) => mine('stone', 'cobblestone', n);
  const iron = (n) => {
    const missing = n - count('iron_ingot');
    if (missing <= 0) return [];
    return [...mine('iron', 'raw_iron', missing), ...cobble(8), ...wood(8 + Math.ceil(missing / 1.5)),
      { type: 'smelt', target: 'raw_iron', count: missing }];
  };
  const pick = rank(items, 'pickaxe');
  const sword = rank(items, 'sword');
  const raw = RAW_FOOD.find((name) => count(name) >= 3);
  const food = count((n) => foods.includes(n));

  const ironPiece = (name, cost) => ({ id: `make_${name}`, label: `bikin ${name.replaceAll('_', ' ')}`,
    need: canBreak && pick >= 2 && !count(name), actions: () => [...iron(cost), ...wood(12), craft(name)] });

  const steps = [
    { id: 'make_pickaxe', label: 'bikin pickaxe kayu', need: canBreak && pick < 1,
      actions: () => [...wood(12), craft('wooden_pickaxe')] },
    { id: 'stone_tools', label: 'upgrade ke pickaxe batu', need: canBreak && pick === 1,
      actions: () => [...cobble(3), ...wood(8), craft('stone_pickaxe')] },
    { id: 'make_sword', label: 'bikin pedang batu', need: canBreak && pick >= 1 && sword < 2,
      actions: () => [...cobble(2), ...wood(8), craft('stone_sword')] },
    { id: 'make_axe', label: 'bikin kapak batu', need: canBreak && pick >= 2 && rank(items, 'axe') < 2,
      actions: () => [...cobble(3), ...wood(8), craft('stone_axe')] },
    { id: 'food_stock', label: 'nyetok makanan', need: canHunt && food < 4, actions: () => [{ type: 'hunt', count: 3 }] },
    { id: 'cook_food', label: 'masak daging', need: canBreak && pick >= 1 && Boolean(raw),
      actions: () => [...cobble(8), ...wood(10), { type: 'smelt', target: raw, count: Math.min(8, count(raw)) }] },
    { id: 'build_house', label: 'bangun rumah', need: canBuild && !hasHouse, actions: () => [{ type: 'build', target: 'house' }] },
    { id: 'house_door', label: 'pasang pintu rumah', need: canBuild && hasHouse && !house.door,
      actions: () => [...wood(14), { type: 'door' }] },
    { id: 'house_chest', label: 'pasang peti di rumah', need: canBuild && hasHouse && !house.chest,
      actions: () => [...wood(16), { type: 'chest' }] },
    { id: 'make_bed', label: 'bikin kasur', need: canBuild && canHunt && hasHouse && !house.bed,
      actions: () => [{ type: 'wool' }, ...wood(12), { type: 'bed' }] },
    { id: 'make_torches', label: 'bikin obor', need: canBreak && pick >= 1 && count('torch') < 8,
      actions: () => [...mine('coal', 'coal', 4), ...wood(8), craft('torch', Math.max(1, 16 - count('torch')))] },
    { id: 'light_home', label: 'terangi rumah', need: canBuild && hasHouse && !house.lit && count('torch') >= 5,
      actions: () => [{ type: 'light' }] },
    { id: 'make_iron_pickaxe', label: 'bikin pickaxe besi', need: canBreak && pick === 2,
      actions: () => [...iron(3), ...wood(8), craft('iron_pickaxe')] },
    { id: 'make_iron_sword', label: 'bikin pedang besi', need: canBreak && pick >= 2 && sword < 3,
      actions: () => [...iron(2), ...wood(8), craft('iron_sword')] },
    ironPiece('shield', 1),
    ...[['chestplate', 8], ['leggings', 7], ['helmet', 5], ['boots', 4]].map(([piece, cost]) => {
      const step = ironPiece(`iron_${piece}`, cost);
      step.need &&= !count((n) => n === `diamond_${piece}` || n === `netherite_${piece}`);
      return step;
    }),
    { id: 'make_diamond_pickaxe', label: 'cari diamond buat pickaxe', need: canBreak && pick === 3,
      actions: () => [...mine('diamond', 'diamond', 3), ...wood(8), craft('diamond_pickaxe')] },
    { id: 'make_diamond_sword', label: 'cari diamond buat pedang', need: canBreak && pick >= 3 && sword < 4,
      actions: () => [...mine('diamond', 'diamond', 2), ...wood(8), craft('diamond_sword')] },
  ];

  // Finish what was started before looking at earlier steps again.
  const open = steps.filter((s) => s.need && !blocked.has(s.id));
  const step = open.find((s) => s.id === focus) ?? open[0];
  return step ? { id: step.id, label: step.label, actions: step.actions() } : null;
}

module.exports = { nextMilestone, rank, RAW_FOOD };
