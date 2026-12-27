'use strict';

// Returns the routine goal with the highest utility score.
function choose(s, traits) {
  let best = 'idle';
  let score = 1;
  const consider = (ok, name, value) => {
    if (ok && value > score && !s.blocked.has(name)) { best = name; score = value; }
  };
  const hungry = s.hunger <= 14;
  const day = !s.night;
  consider(day && s.shelterClosed, 'open_shelter', 90);
  consider(hungry && s.hasFood, 'eat', 85);
  consider(s.night && s.shelterOpen && s.canBuild, 'reseal_shelter', 80);
  consider(s.night && s.hasHome && !s.atHome, 'go_home', 75);
  consider(s.night && !s.hasHome && s.canBuild, 'build_shelter', 72);
  consider(hungry && !s.hasFood && s.canHunt, 'hunt', 68);
  consider(s.hunger <= 7 && !s.hasFood && s.canAskFood, 'ask_food', 62);
  consider(day && s.canBreak && !s.hasPickaxe, 'make_pickaxe', 58);
  consider(s.drops, 'collect_drops', 50);
  consider(day && s.canBuild && !s.hasHouse, 'build_house', 46);
  consider(day && s.canBreak && !s.hasSword, 'make_sword', 44);
  consider(day && s.canBreak && s.hasPickaxe && !s.hasStone, 'stone_tools', 42);
  consider(s.planDue, 'plan', 40);
  consider(s.ungreetedNear, 'greet', 30 + Math.floor(traits.sociability * 30));
  consider(!s.hasCamp && !s.canBuild, 'mark_camp', 35);
  consider(s.exploreDue, 'explore', 10 + Math.floor(traits.curiosity * 25));
  return [best, score];
}

// Turns a routine choice into actions and a reason.
function plan(choice, logs) {
  const wood = (want, ...rest) => (logs < want ? [{ type: 'gather', target: 'log', count: want - logs }, ...rest] : rest);
  const craft = (target) => ({ type: 'craft', target, count: 1 });
  const plans = {
    eat: [[{ type: 'eat' }], 'lapar'],
    hunt: [[{ type: 'hunt', count: 2 }, { type: 'eat' }], 'makanan habis'],
    go_home: [[{ type: 'go_to_location', target: 'home' }], 'malam tiba'],
    reseal_shelter: [[{ type: 'build', target: 'shelter' }], 'butuh tempat aman untuk malam'],
    build_shelter: [[{ type: 'build', target: 'shelter' }], 'butuh tempat aman untuk malam'],
    open_shelter: [[{ type: 'open_shelter' }], 'sudah pagi'],
    collect_drops: [[{ type: 'collect' }], 'ada barang tergeletak'],
    build_house: [[{ type: 'build', target: 'house' }], 'belum punya rumah'],
    make_pickaxe: [wood(3, craft('wooden_pickaxe')), 'butuh pickaxe'],
    make_sword: [wood(2, craft('wooden_sword')), 'butuh senjata'],
    stone_tools: [wood(1, { type: 'gather', target: 'stone', count: 3 }, craft('stone_pickaxe')), 'upgrade alat'],
    mark_camp: [[{ type: 'save_location', target: 'home' }], 'camp'],
  };
  return plans[choice] ?? [[{ type: 'explore' }], 'ingin tahu daerah sekitar'];
}

module.exports = { choose, plan };
