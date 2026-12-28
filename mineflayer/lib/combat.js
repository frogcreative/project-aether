'use strict';

// Fighting like a practiced player: full-charge swings, critical hits, strafing, shield, bow.
const RANGED = new Set(['skeleton', 'stray', 'bogged', 'pillager', 'blaze', 'ghast', 'witch']);
const BOW_TARGETS = new Set([...RANGED, 'creeper', 'phantom']);
const TIERS = ['netherite', 'diamond', 'iron', 'stone', 'golden', 'wooden'];
const ARMOR = { head: 'helmet', torso: 'chestplate', legs: 'leggings', feet: 'boots' };
const ARMOR_TIERS = ['netherite', 'diamond', 'iron', 'chainmail', 'golden', 'leather'];
const ARMOR_SLOT = { head: 5, torso: 6, legs: 7, feet: 8, 'off-hand': 45 };

function weaponFor(items) {
  for (const kind of ['sword', 'axe']) {
    for (const tier of TIERS) {
      const found = items.find((i) => i.name === `${tier}_${kind}`);
      if (found) return found;
    }
  }
  return null;
}

// Milliseconds until a swing is fully charged again.
function cooldown(name = '') {
  if (name.endsWith('_sword')) return 650;
  if (name.endsWith('_axe')) return 1100;
  return 300;
}

// The next armour piece or shield worth putting on, or null.
function upgrade(bot) {
  const items = bot.inventory.items();
  const worn = (place) => bot.inventory.slots?.[ARMOR_SLOT[place]];
  const value = (item) => {
    const i = ARMOR_TIERS.indexOf(item?.name.split('_')[0]);
    return i < 0 ? 0 : ARMOR_TIERS.length - i;
  };
  for (const [place, piece] of Object.entries(ARMOR)) {
    const best = items.filter((i) => i.name.endsWith(`_${piece}`)).sort((a, b) => value(b) - value(a))[0];
    if (best && value(best) > value(worn(place))) return { item: best, place };
  }
  const shield = items.find((i) => i.name === 'shield');
  return shield && !worn('off-hand') ? { item: shield, place: 'off-hand' } : null;
}

// Mobs behind walls are not noticed, just as a player cannot see them.
function canSee(bot, entity) {
  const from = bot.entity.position;
  const to = entity.position;
  const steps = Math.ceil(from.distanceTo(to) * 2);
  for (let n = 1; n < steps; n += 1) {
    const t = n / steps;
    const p = from.offset((to.x - from.x) * t, 1.5 + (to.y - from.y) * t, (to.z - from.z) * t);
    if (bot.blockAt(p)?.boundingBox === 'block') return false;
  }
  return true;
}

// Whether one step in this direction keeps solid, safe ground underfoot.
function safeStep(bot, dx, dz) {
  const p = bot.entity.position.offset(dx, 0, dz).floored();
  const floor = bot.blockAt(p.offset(0, -1, 0));
  const feet = bot.blockAt(p);
  return floor?.boundingBox === 'block' && floor.name !== 'magma_block'
    && feet?.boundingBox === 'empty' && !['lava', 'fire'].includes(feet.name);
}

async function fight({ bot, goals, check, sleep, equip }, entity, { ms = 30000, minHealth = 0, leash = 0 } = {}) {
  const deadline = Date.now() + ms;
  const items = () => bot.inventory.items();
  const hasShield = () => bot.inventory.slots?.[45]?.name === 'shield';
  let chasing = false;
  let blocking = false;
  let nextSwing = 0;
  let side = Math.random() < 0.5 ? 'left' : 'right';

  const block = (on) => {
    if (on === blocking || (on && !hasShield())) return;
    blocking = on;
    if (on) bot.activateItem(true); else bot.deactivateItem();
  };
  const chase = (on) => {
    if (on === chasing) return;
    chasing = on;
    bot.pathfinder.setGoal(on ? new goals.GoalFollow(entity, 2) : null, on);
  };
  const press = async (control, duration) => {
    bot.setControlState(control, true);
    await sleep(duration);
    bot.setControlState(control, false);
  };

  try {
    while (bot.entities[entity.id] && Date.now() < deadline) {
      check();
      if (minHealth && bot.health < minHealth) throw new Error('mundur dari pertarungan');
      const me = bot.entity.position;
      const distance = me.distanceTo(entity.position);
      const bow = items().find((i) => i.name === 'bow');
      // A mob that has left is not worth chasing away from the job at hand.
      if (leash && distance > leash) return;
      const creeper = entity.name === 'creeper';

      if (distance > 6 && distance < 28 && bow && BOW_TARGETS.has(entity.name) && items().some((i) => i.name.endsWith('arrow'))) {
        chase(false);
        block(false);
        await equip(bow);
        bot.activateItem();
        await sleep(1100);
        // Arrows fly about 3 blocks a tick and fall, so aim a little high.
        const ticks = bot.entity.position.distanceTo(entity.position) / 3;
        await bot.lookAt(entity.position.offset(0, 1.2 + 0.025 * ticks * ticks, 0), true);
        check();
        bot.deactivateItem();
        await sleep(200);
      } else if (creeper && Date.now() < nextSwing && distance < 6) {
        // Between swings, stay out of the fuse; the shield stops a blast that cannot be avoided.
        chase(false);
        await bot.lookAt(entity.position.offset(0, 1, 0), true);
        block(distance < 3.5);
        const x = (me.x - entity.position.x) / (distance || 1);
        const z = (me.z - entity.position.z) / (distance || 1);
        if (safeStep(bot, x, z)) await press('back', 150);
        else await sleep(100);
      } else if (distance > 3.1) {
        block(RANGED.has(entity.name) && distance < 16);
        chase(true);
        await sleep(150);
      } else {
        chase(false);
        const weapon = weaponFor(items());
        await equip(weapon);
        await bot.lookAt(entity.position.offset(0, 1, 0), true);
        check();
        const away = { x: (me.x - entity.position.x) / (distance || 1), z: (me.z - entity.position.z) / (distance || 1) };
        if (Date.now() >= nextSwing) {
          block(false);
          if (creeper) bot.setControlState('sprint', true); // sprint hits knock further
          // A falling hit is a critical hit.
          if (!creeper && weapon && bot.entity.onGround && !bot.entity.isInWater) await press('jump', 350);
          if (!bot.entities[entity.id]) break;
          bot.attack(entity);
          if (creeper) bot.setControlState('sprint', false);
          nextSwing = Date.now() + cooldown(weapon?.name);
          if (creeper && safeStep(bot, away.x * 2, away.z * 2)) await press('back', 700);
          side = Math.random() < 0.3 ? (side === 'left' ? 'right' : 'left') : side;
        } else {
          block(true);
          const facing = { x: -away.x, z: -away.z };
          const sideways = side === 'left' ? [facing.z, -facing.x] : [-facing.z, facing.x];
          if (distance < 2 && safeStep(bot, away.x, away.z)) await press('back', 200);
          else if (safeStep(bot, ...sideways)) await press(side, 200);
          else {
            side = side === 'left' ? 'right' : 'left';
            await sleep(150);
          }
        }
      }
    }
    if (bot.entities[entity.id]) throw new Error('target tidak kunjung kalah');
  } finally {
    block(false);
    if (chasing) bot.pathfinder.setGoal(null);
    bot.clearControlStates();
  }
}

module.exports = { fight, weaponFor, cooldown, upgrade, canSee, safeStep, RANGED };
