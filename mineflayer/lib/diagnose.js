'use strict';

// Collects the facts that explain why the bot is not moving.
const { horizontal } = require('./util');

const at = (v) => (v ? `${v.x.toFixed(3)} ${v.y.toFixed(3)} ${v.z.toFixed(3)}` : '?');
const WALKING = ['walk_to', 'follow_player', 'explore', 'go_to_location', 'gather', 'recover'];

class Doctor {
  constructor(bot) {
    this.bot = bot;
    this.last = null; // where the bot's own physics put it on the latest tick
    this.pulls = [];
    this.previous = null;
    this.reportedAt = 0;
  }

  tick() { this.last = this.bot.entity.position.clone(); }

  pulled() {
    this.pulls = [...this.pulls.slice(-4), { from: this.last, to: this.bot.entity.position.clone() }];
    return `bot di ${at(this.last)}, ditarik ke ${at(this.bot.entity.position)}`;
  }

  report() {
    const { bot } = this;
    const me = bot.entity;
    const feet = me.position.floored();
    const keys = Object.entries(bot.controlState ?? {}).filter(([, on]) => on).map(([name]) => name);
    const lines = ['===== DIAGNOSA GERAK =====',
      `Versi       : ${bot.version ?? '?'}  mode=${bot.game?.gameMode ?? '?'}`,
      `Posisi      : ${at(me.position)}  kecepatan ${at(me.velocity)}`,
      `Fisika      : onGround=${me.onGround} air=${Boolean(me.isInWater)} lava=${Boolean(me.isInLava)} `
        + `nabrak=${Boolean(me.isCollidedHorizontally)} setengahLebar=${bot.physics?.playerHalfWidth ?? '?'}`,
      `Pathfinder  : bergerak=${bot.pathfinder.isMoving()} tujuan=${bot.pathfinder.goal?.constructor.name ?? '-'} tombol=${keys.join(',') || '-'}`,
      `Menu/naik   : menu=${bot.currentWindow ? 'terbuka' : '-'} kendaraan=${bot.vehicle?.name ?? '-'}`,
      'Blok (bawah, kaki, kepala, atas; # = padat)'];
    for (const [label, x, z] of [['sini', 0, 0], ['+x', 1, 0], ['-x', -1, 0], ['+z', 0, 1], ['-z', 0, -1]]) {
      const names = [-1, 0, 1, 2].map((y) => {
        const block = bot.blockAt(feet.offset(x, y, z));
        return block ? `${block.name}${block.boundingBox === 'block' ? '#' : ''}` : 'belum-dimuat';
      });
      lines.push(`  ${label.padEnd(4)}: ${names.join(', ')}`);
    }
    const near = Object.values(bot.entities).filter((e) => e !== me && e.position && horizontal(e.position, me.position) < 2.5);
    lines.push(`Entitas dekat: ${near.map((e) => e.name).join(', ') || '-'}`);
    lines.push('Tarikan server terakhir:');
    lines.push(...(this.pulls.length ? this.pulls.map((p) => `  ${at(p.from)} -> ${at(p.to)}`) : ['  -']));
    lines.push('==========================');
    return lines.join('\n');
  }

  // Called every ten seconds. Returns a report when a walking task has gone nowhere.
  watch(activity) {
    if (!this.bot.entity) return null;
    const previous = this.previous;
    this.previous = this.bot.entity.position.clone();
    const stuck = previous && WALKING.includes(activity) && this.bot.pathfinder.isMoving()
      && !this.bot.pathfinder.isMining?.()
      && horizontal(previous, this.previous) < 1;
    if (!stuck || Date.now() - this.reportedAt < 60000) return null;
    this.reportedAt = Date.now();
    return this.report();
  }
}

module.exports = { Doctor };
