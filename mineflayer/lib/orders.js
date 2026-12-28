'use strict';

// Turns one or more parsed requests into a single list of labelled actions. Each step hands what it
// produced to the next one, so "cari besi, lebur, taruh" smelts and stores what was just mined.
const { ORES } = require('./baritone');
const { COOKED } = require('./work');

const EVERYTHING = 2304; // a full inventory, meaning "all of it"
const NAMES = { cobblestone: 'batu', _log: 'kayu', raw_iron: 'besi mentah', iron_ingot: 'besi', raw_gold: 'emas mentah',
  gold_ingot: 'emas', raw_copper: 'tembaga mentah', copper_ingot: 'tembaga', diamond: 'diamond', coal: 'batubara' };
const label = (items) => (!items || items[0] === '*' ? 'barang'
  : NAMES[items[0]] ?? items[0].replace(/^_/, '').replaceAll('_', ' '));

function planOrders(orders, { name, hasHome }) {
  const actions = [];
  let held = null; // what the previous step left in the inventory
  let amount = null;
  let wentHome = false;
  const add = (action, text) => actions.push({ ...action, label: text });
  const goHome = () => {
    if (hasHome && !wentHome) add({ type: 'go_home' }, 'pulang');
    wentHome = true;
  };
  const smelt = (input, count) => {
    add({ type: 'smelt', target: input, count }, `lebur ${input ? label([input]) : 'bahan'}`);
    held = input ? [COOKED[input]] : Object.values(COOKED);
  };
  const deposit = (items) => {
    goHome();
    add({ type: 'deposit', items }, `simpan ${label(items)}`);
  };
  const give = (items, count) => add({ type: 'give', target: name, items, count }, `antar ${label(items)}`);

  for (const [index, order] of orders.entries()) {
    if (order.pickUp) add({ type: 'collect' }, 'ambil barang di tanah');
    if (order.type === 'mine' || order.type === 'wood') {
      wentHome = false;
      amount = order.count;
      if (order.type === 'mine') {
        add({ type: 'tool', target: order.target }, 'siapkan pickaxe');
        add({ type: 'mine', target: order.target, count: amount }, `cari ${amount} ${order.target}`);
        held = [ORES[order.target].drop];
      } else {
        add({ type: 'gather', target: 'log', count: amount }, `tebang ${amount} kayu`);
        held = ['_log'];
      }
      if (order.smelt) smelt(held.find((i) => COOKED[i]) ?? null, amount);
      if (order.stash) deposit(held);
      if (order.give) give(held, amount);
    } else if (order.type === 'smelt') {
      const input = (order.items ?? held)?.find((i) => COOKED[i]) ?? null;
      smelt(input, order.explicit ?? amount ?? 64);
    } else if (order.type === 'take') {
      if (!order.items) return { ask: 'Ambil apa? Contoh: "ambil besi dari barrel" atau "ambil semua dari peti".' };
      goHome();
      const one = /_(pickaxe|sword|axe)$/.test(order.items[0]);
      amount = order.explicit ?? (one ? 1 : EVERYTHING);
      add({ type: 'take', items: order.items, count: amount }, `ambil ${label(order.items)}`);
      held = order.items;
      if (amount === EVERYTHING) amount = null;
      if (order.give) give(held, amount ?? EVERYTHING);
    } else if (order.type === 'stash') {
      deposit(order.items ?? held);
    } else if (order.type === 'give') {
      const items = order.items ?? held;
      if (!items) return { ask: 'Kasih apa? Contoh: "kasih batu ke aku".' };
      give(items, order.explicit ?? amount ?? EVERYTHING);
    } else if (order.type === 'home') {
      if (!hasHome) return { ask: 'Aku belum tahu rumahnya. Bawa aku ke sana lalu bilang "ini rumah kita".' };
      wentHome = false;
      goHome();
    } else if (order.type === 'collect') {
      if (!order.pickUp) add({ type: 'collect' }, 'ambil barang di tanah');
    } else if (order.type === 'follow') {
      if (index !== orders.length - 1) return { ask: '"Ikut aku" taruh paling akhir ya.' };
      add({ type: 'follow_player', target: name }, 'ikut kamu');
    } else {
      return { ask: 'Bagian itu belum bisa digabung.' };
    }
  }
  return { actions, reply: `Oke, ${actions.map((a) => a.label).filter((t) => t !== 'siapkan pickaxe').join(', lalu ')}.` };
}

module.exports = { planOrders };
