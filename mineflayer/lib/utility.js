'use strict';

// Returns the routine goal with the highest utility score. s.milestone is the next roadmap step.
function choose(s, traits) {
  let best = 'idle';
  let score = 1;
  const consider = (ok, name, value) => {
    if (ok && value > score && !s.blocked.has(name)) { best = name; score = value; }
  };
  const hungry = s.hunger <= 14 || (s.health < 14 && s.hunger < 20);
  const day = !s.night;
  consider(day && s.shelterClosed, 'open_shelter', 90);
  consider(hungry && s.hasFood, 'eat', 85);
  consider(s.night && s.shelterOpen && s.canBuild, 'reseal_shelter', 80);
  consider(s.recover, 'recover_items', 78);
  consider(s.night && s.atHome && s.bedNear, 'sleep', 76);
  consider(s.night && s.hasHome && !s.atHome && !s.underground, 'go_home', 75);
  consider(s.night && !s.hasHome && s.canBuild && !s.underground, 'build_shelter', 72);
  consider(s.hunger <= 14 && !s.hasFood && s.canHunt, 'hunt', 68);
  consider(s.hunger <= 7 && !s.hasFood && s.canAskFood, 'ask_food', 62);
  consider(s.restock && day, 'restock', 60);
  consider(s.store, 'store', 52);
  consider(s.drops, 'collect_drops', 50);
  // At night, stay put unless the bot is already below ground.
  if (s.milestone) consider(day || s.underground || !s.hasHome, s.milestone.id, 46);
  consider(s.inWater, 'leave_water', 48);
  consider(!s.hasCamp && !s.canBuild, 'mark_camp', 35);
  consider(s.exploreDue, 'explore', 10 + Math.floor(traits.curiosity * 25));
  return [best, score];
}

// Turns a routine choice into actions and a reason.
function plan(choice, s) {
  if (choice === s.milestone?.id) return [s.milestone.actions, s.milestone.label];
  const plans = {
    eat: [[{ type: 'eat' }], 'lapar'],
    recover_items: [[{ type: 'recover', death: s.death }], 'ambil barang yang jatuh waktu mati'],
    sleep: [[{ type: 'sleep' }], 'tidur sampai pagi'],
    hunt: [[{ type: 'hunt', count: 2 }, { type: 'eat' }], 'makanan habis'],
    go_home: [[{ type: 'go_home' }], 'malam tiba'],
    restock: [[{ type: 'restock' }], 'ambil perlengkapan dari peti'],
    store: [[{ type: 'store' }], 'simpan barang di peti'],
    leave_water: [[{ type: 'land' }], 'naik ke daratan'],
    reseal_shelter: [[{ type: 'build', target: 'shelter' }], 'butuh tempat aman untuk malam'],
    build_shelter: [[{ type: 'build', target: 'shelter' }], 'butuh tempat aman untuk malam'],
    open_shelter: [[{ type: 'open_shelter' }], 'sudah pagi'],
    collect_drops: [[{ type: 'collect' }], 'ada barang tergeletak'],
    mark_camp: [[{ type: 'save_location', target: 'home' }], 'camp'],
  };
  return plans[choice] ?? [[{ type: 'explore' }], 'ingin tahu daerah sekitar'];
}

module.exports = { choose, plan };
