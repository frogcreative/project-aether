'use strict';

const { safeChat, clip, findPlayer, horizontal, plainText } = require('./util');
const { quickCommand } = require('../commands');
const { RULES, parseResponse, aimAtSpeaker, validate } = require('./planner');
const { choose, plan } = require('./utility');
const { createSkills, Cancelled, bestTool, isLog, HOSTILE, FLEE_ONLY, FOODS } = require('./skills');

const IDLE_PRIORITY = 5; // strolling, which anything may replace
const PLAYER_PRIORITY = 65;
const WALK_PRIORITY = 89; // operator orders, below fleeing and fighting
const DANGER_PRIORITY = 100;
const TASK_LIMIT = 300000;

class Brain {
  constructor({ bot, goals, Vec3, memory, persona, llm, log, allow, planEveryMs = 180000 }) {
    Object.assign(this, { bot, memory, persona, llm, log, allow, planEveryMs });
    this.current = null;
    this.paused = false;
    this.started = false;
    this.blocked = new Map();
    this.greeted = new Set();
    this.lastReply = new Map();
    this.avoid = memory.deaths(0, 20);
    this.pending = 0;
    this.heldUntil = 0; // no autonomous movement while the server holds the bot
    this.pulls = [];
    this.timers = [];
    this.skills = createSkills({ bot, goals, Vec3, memory, allow, avoid: this.avoid, log, dimension: () => this.dimension() });
  }

  start(delay = 10000) {
    this.stop();
    const now = Date.now();
    Object.assign(this, {
      started: true, readyAt: now + delay, strollUntil: now + delay + 25000, lastPlan: now,
      restUntil: 0, dangerUntil: 0, listenUntil: 0, lastAsk: 0, death: null, cause: '', causeAt: 0,
    });
    this.timers = [setInterval(() => this.safely(() => this.decide()), 1000),
      setInterval(() => this.safely(() => this.aura()), 600)];
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.abort('interrupted', 'sesi berakhir');
    this.started = false;
  }

  safely(work) {
    try { work(); } catch (err) { this.log.error(err.message); }
  }

  dimension() {
    const name = String(this.bot.game?.dimension ?? 'overworld');
    return name.includes('nether') ? 1 : name.includes('end') ? 2 : 0;
  }

  night() {
    const time = this.bot.time?.timeOfDay ?? 0;
    return this.dimension() === 0 && time >= 13000 && time <= 23000;
  }

  alive() { return Boolean(this.bot.entity) && this.bot.health > 0; }

  ready() {
    const now = Date.now();
    return this.started && !this.paused && now >= this.readyAt && now >= this.heldUntil && this.alive();
  }

  hold(reason, ms) {
    if (Date.now() >= this.heldUntil) this.log.info(`Gerak otomatis dijeda: ${reason}.`);
    this.heldUntil = Date.now() + ms;
    this.abort('cancelled', reason);
  }

  release() { this.heldUntil = 0; }

  // The server moved the bot. Several times in a row means it is not allowed to walk.
  pulledBack() {
    const now = Date.now();
    this.pulls = [...this.pulls.filter((t) => now - t < 15000), now];
    if (this.current && this.pulls.length >= 3) this.hold('server terus menarik bot balik', 60000);
  }

  status() {
    return { goal: this.current?.intent.goal ?? '-', activity: this.current?.activity ?? 'diam', paused: this.paused };
  }

  setPaused(paused) {
    this.paused = paused;
    if (paused) this.abort('cancelled', 'dihentikan operator');
  }

  begin(intent) {
    if (this.current) {
      if (intent.priority < this.current.intent.priority) return false;
      this.abort('cancelled', `diganti ${intent.goal}`);
    }
    const task = {
      intent,
      id: this.memory.startGoal(intent.goal, intent.reason ?? '', intent.priority),
      controller: new AbortController(),
      activity: intent.actions[0].type,
    };
    this.current = task;
    if (intent.priority > IDLE_PRIORITY) this.log.info(`Tujuan baru: ${intent.goal} (${intent.reason})`);
    this.execute(task);
    return true;
  }

  async execute(task) {
    const timer = setTimeout(() => { if (this.current === task) this.fail(new Error('waktu habis')); }, TASK_LIMIT);
    try {
      for (const action of task.intent.actions) {
        task.activity = action.type;
        await this.skills.run(action, task.intent, task.controller.signal);
        this.record(action);
      }
      if (this.current !== task) return;
      if (task.intent.goal === 'walk') this.log.info(`Sampai di ${this.where()}.`);
      this.abort('completed', '');
    } catch (err) {
      if (err instanceof Cancelled || this.current !== task) return;
      this.fail(err);
    } finally {
      clearTimeout(timer);
    }
  }

  abort(status, note) {
    const task = this.current;
    if (!task) return;
    this.current = null;
    task.controller.abort();
    this.memory.finishGoal(task.id, status, note);
    this.bot.pathfinder?.setGoal(null);
    this.bot.stopDigging?.();
    this.bot.clearControlStates?.();
  }

  fail(err) {
    const { intent } = this.current;
    this.log.error(`tujuan ${intent.goal} gagal: ${err.message}`);
    if (/jalur/.test(err.message) && this.bot.entity) {
      const p = this.bot.entity.position.floored();
      const name = (y) => this.bot.blockAt(p.offset(0, y, 0))?.name ?? '?';
      this.log.error(`diagnosa jalur: bot di ${this.where()}, bawah=${name(-1)} kaki=${name(0)} kepala=${name(1)}`);
    }
    this.blocked.set(intent.goal, Date.now() + 120000);
    if (intent.goal === 'defend' || intent.goal === 'flee_danger') this.dangerUntil = Date.now() + 15000;
    if (intent.from) this.say(intent.from, `Maaf, aku gak bisa lanjut: ${err.message}`);
    this.abort('failed', err.message);
  }

  // Records only finished activities, so the bot never claims work it did not do.
  record(action) {
    const p = this.bot.entity?.position;
    const details = {
      gather: `mengumpulkan ${action.target}`, craft: `membuat ${action.target}`, build: `selesai membangun ${action.target}`,
      hunt: 'berburu hewan', eat: 'makan', explore: p && `menjelajah sampai (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`,
    };
    if (!p || !details[action.type]) return;
    if (action.type === 'explore') this.persona.onDiscovery();
    this.memory.addExperience('activity', details[action.type], p);
  }

  where() {
    const p = this.bot.entity.position.floored();
    return `X ${p.x}, Y ${p.y}, Z ${p.z}`;
  }

  say(player, message) {
    const text = safeChat(message);
    if (!text) return;
    this.bot.chat(text);
    this.memory.addLine(player, 'assistant', text);
  }

  visiblePlayers() {
    return Object.values(this.bot.players).filter((p) => p.username !== this.bot.username && p.entity);
  }

  onChat(name, message, whisper = false) {
    if (!name || name === this.bot.username) return;
    this.memory.seePlayer(name, [...message].length);
    this.memory.addLine(name, 'user', clip(message, 400));
    this.persona.onChat();

    const lower = message.toLowerCase();
    const mentioned = whisper || lower.includes('aether') || lower.includes(this.bot.username.toLowerCase());
    if ((!mentioned && this.visiblePlayers().length !== 1) || this.paused || !this.alive()) return;
    if (Date.now() - (this.lastReply.get(name) ?? 0) < 1000) return;
    this.lastReply.set(name, Date.now());

    // Stop strolling for a moment and face whoever spoke.
    this.listenUntil = Date.now() + 4000;
    if (this.current && this.current.intent.priority <= IDLE_PRIORITY) this.abort('cancelled', 'dipanggil');
    const speaker = findPlayer(this.bot, name)?.entity;
    if (speaker && !this.current) this.bot.lookAt(speaker.position.offset(0, 1.6, 0))?.catch?.(() => {});

    if (this.obey(name, quickCommand(message, this.bot.username))) return;
    if (!this.llm) {
      if (mentioned) this.say(name, 'Iya? Aku belum bisa ngobrol bebas, AI-ku belum aktif.');
      return;
    }
    this.queue(name, `Pemain ${name} berkata: ${clip(message, 400)}`);
  }

  obey(name, command) {
    if (command === 'position') {
      this.say(name, `Aku di koordinat ${this.where()}.`);
    } else if (command === 'stop') {
      this.abort('cancelled', `diminta ${name}`);
      this.restUntil = Date.now() + 60000;
      this.say(name, 'Oke, aku diam dulu.');
    } else if (command === 'follow') {
      this.restUntil = 0;
      this.blocked.delete('follow_player');
      const visible = Boolean(findPlayer(this.bot, name)?.entity);
      const started = this.begin({ goal: 'follow_player', reason: `diminta ${name}`, priority: PLAYER_PRIORITY,
        from: name, actions: [{ type: 'follow_player', target: name }] });
      if (!started) this.say(name, 'Bentar, aku lagi sibuk menghadapi bahaya.');
      else this.say(name, visible ? 'Oke, aku ikut kamu.' : `Aku belum lihat kamu. Aku di ${this.where()}, mendekat ya.`);
    } else {
      return false;
    }
    return true;
  }

  walkOrder(x, z) {
    this.restUntil = 0;
    return this.begin({ goal: 'walk', reason: 'perintah /walk', priority: WALK_PRIORITY,
      actions: [{ type: 'walk_to', x, z }] });
  }

  queue(player, prompt) {
    if (!this.llm || this.pending >= 4) return;
    const history = player ? this.memory.conversation(player, 6) : [];
    const known = this.memory.locations(6).map((l) => `${l.name}(${l.x.toFixed(0)},${l.z.toFixed(0)})`);
    const inventory = this.bot.inventory.items().map((i) => `${i.name}x${i.count}`);
    const state = `Status: posisi ${this.where()} health=${this.bot.health} hunger=${this.bot.food} malam=${this.night()} `
      + `inventory=${inventory.join(',')}\nLokasi diingat: ${known.join('; ')}\nRiwayat nyata:\n${this.memory.experiences(6).join('\n')}`;
    const avg = player ? this.memory.player(player)?.avgChars ?? 0 : 0;
    const messages = [{ role: 'system', content: `${RULES}\n${this.persona.describe(avg)}\n${clip(state, 3000)}` },
      // The newest stored line is the message being answered; the prompt replaces it.
      ...history.slice(0, -1), { role: 'user', content: prompt }];
    this.pending += 1;
    this.llm.generate(messages)
      .then((text) => this.safely(() => this.handleResult(player, text)))
      .catch((err) => {
        this.log.error(err.message);
        if (player && this.alive()) this.say(player, 'Maaf, AI-ku lagi error. Coba tanya lagi ya.');
      })
      .finally(() => { this.pending -= 1; });
  }

  handleResult(player, text) {
    if (!this.started || !this.alive()) return;
    let response;
    try {
      response = parseResponse(text);
    } catch (err) {
      this.log.error(err.message);
      if (player) this.say(player, 'Maaf, AI-ku lagi error. Coba tanya lagi ya.');
      return;
    }
    if (player && response.reply) this.say(player, response.reply);
    const { intent } = response;
    if (!intent || this.paused) return;
    if (player) aimAtSpeaker(intent, player);
    try {
      validate(intent, this.bot.entity.position);
    } catch (err) {
      this.log.error(`rencana AI ditolak: ${err.message}`);
      return;
    }
    if (player) {
      intent.priority = PLAYER_PRIORITY;
      intent.from = player;
      this.restUntil = 0;
    }
    this.blocked.delete(intent.goal);
    this.begin(intent);
  }

  decide() {
    if (!this.ready()) return;
    this.lastPosition = this.bot.entity.position.clone();
    this.lastInventory = this.inventoryCounts();
    if (!this.defend()) this.routine();
  }

  // Fights a nearby threat while healthy, otherwise flees.
  defend() {
    const now = Date.now();
    if (this.bot.game?.gameMode === 'creative' || now < this.dangerUntil
      || this.current?.intent.priority >= DANGER_PRIORITY) return false;
    const me = this.bot.entity.position;
    const limit = 5 + this.persona.traits.caution * 5;
    const threat = this.bot.nearestEntity((e) => HOSTILE.has(e.name) && horizontal(me, e.position) <= limit
      && Math.abs(e.position.y - me.y) <= 4);
    if (!threat) return false;
    if (this.bot.health > 10 && !FLEE_ONLY.has(threat.name)) {
      return this.begin({ goal: 'defend', reason: `diserang ${threat.name}`, priority: DANGER_PRIORITY,
        actions: [{ type: 'attack', entity: threat }] });
    }
    const scale = 16 / Math.max(horizontal(me, threat.position), 0.5);
    return this.begin({ goal: 'flee_danger', reason: `ada ${threat.name}`, priority: DANGER_PRIORITY,
      actions: [{ type: 'walk_to', x: me.x + (me.x - threat.position.x) * scale, z: me.z + (me.z - threat.position.z) * scale }] });
  }

  inventoryCounts() {
    const counts = {};
    for (const item of this.bot.inventory.items()) counts[item.name] = (counts[item.name] ?? 0) + item.count;
    return counts;
  }

  situation() {
    const now = Date.now();
    const me = this.bot.entity.position;
    const saved = this.memory.location('home');
    const home = saved && saved.dim === this.dimension() ? saved : null;
    const items = this.bot.inventory.items();
    const housed = home && (home.note === 'house' || home.note === 'shelter');
    const s = {
      night: this.night(),
      canBreak: this.allow.break,
      canBuild: this.allow.build && this.allow.break,
      canHunt: this.allow.hunt,
      hasHome: Boolean(housed),
      hasHouse: home?.note === 'house',
      hasCamp: Boolean(home),
      atHome: Boolean(home) && horizontal(me, home) < 1.5,
      hunger: this.bot.food ?? 20,
      hasFood: items.some((i) => FOODS.includes(i.name)),
      canAskFood: now - this.lastAsk > 300000,
      drops: Object.values(this.bot.entities).some((e) => e.name === 'item' && horizontal(me, e.position) <= 8),
      hasPickaxe: Boolean(bestTool(items, 'pickaxe')),
      hasStone: items.some((i) => /^(stone|iron|diamond|netherite)_pickaxe$/.test(i.name)),
      hasSword: Boolean(bestTool(items, 'sword')),
      logs: items.reduce((n, i) => n + (isLog(i.name) ? i.count : 0), 0),
      planDue: Boolean(this.llm) && this.planEveryMs > 0 && now - this.lastPlan > this.planEveryMs,
      exploreDue: !this.night() || !housed,
      shelterClosed: false,
      shelterOpen: false,
      blocked: new Set([...this.blocked].filter(([, until]) => now < until).map(([goal]) => goal)),
    };
    if (s.atHome && home.note === 'shelter') {
      const door = this.bot.blockAt(me.floored().offset(0, 1, 1));
      s.shelterClosed = door?.boundingBox === 'block';
      s.shelterOpen = door?.boundingBox === 'empty';
    }
    s.near = this.visiblePlayers().find((p) => !this.greeted.has(p.username) && horizontal(me, p.entity.position) < 8);
    s.ungreetedNear = Boolean(s.near);
    return s;
  }

  routine() {
    const now = Date.now();
    const s = this.situation();
    let [choice, priority] = choose(s, this.persona.traits);
    // Walk around for a while after joining before starting work.
    if (now < this.strollUntil && ['make_pickaxe', 'build_house', 'make_sword', 'stone_tools'].includes(choice)) choice = 'explore';
    if (choice === 'explore') priority = IDLE_PRIORITY;

    if (choice === 'ask_food') {
      this.lastAsk = now;
      this.bot.chat('Aku lapar dan belum punya makanan. Boleh dibantu?');
      return;
    }
    if (choice === 'greet') {
      const name = s.near.username;
      this.greeted.add(name);
      const known = this.memory.player(name);
      this.bot.chat(safeChat(known ? `Halo lagi, ${name}!` : `Halo ${name}! Aku Aether.`));
      this.memory.seePlayer(name);
      return;
    }
    if (choice === 'idle' || (now < this.restUntil && priority < 60) || (now < this.listenUntil && priority <= IDLE_PRIORITY)
      || (this.current && priority <= this.current.intent.priority + 10)) return;
    if (choice === 'plan') {
      this.lastPlan = now;
      this.queue('', 'Tentukan satu tujuan pendek berikutnya sesuai kondisimu. reply dikosongkan.');
      return;
    }
    const [actions, reason] = plan(choice, s.logs);
    this.begin({ goal: choice, reason, priority, actions: actions.map((a) => ({ ...a })) });
  }

  // Hits hostile mobs in reach without interrupting the current task. Players are never picked.
  aura() {
    if (!this.ready() || this.bot.game?.gameMode === 'creative') return;
    const goal = this.current?.intent.goal;
    if (goal === 'defend' || this.current?.activity === 'eat') return;
    const me = this.bot.entity.position;
    const target = this.bot.nearestEntity((e) => e.type !== 'player' && HOSTILE.has(e.name) && !FLEE_ONLY.has(e.name)
      && horizontal(me, e.position) <= 3 && Math.abs(e.position.y - me.y) <= 2.5);
    if (!target) return;
    // Swapping to a sword during work would spoil the tool in hand.
    if (!goal || ['flee_danger', 'walk', 'follow_player', 'explore'].includes(goal)) {
      const hotbar = this.bot.inventory.items().filter((i) => i.slot >= 36);
      const weapon = bestTool(hotbar, 'sword') ?? bestTool(hotbar, 'axe');
      if (weapon && this.bot.heldItem?.name !== weapon.name) this.bot.equip(weapon, 'hand').catch((err) => this.log.error(err.message));
      if (!this.bot.pathfinder.isMoving()) this.bot.lookAt(target.position.offset(0, 0.6, 0))?.catch?.(() => {});
    }
    this.bot.attack(target);
  }

  onDeathMessage(message) {
    this.cause = clip(plainText(message), 200);
    this.causeAt = Date.now();
    if (this.death) this.death.cause = this.cause;
  }

  onDeath() {
    this.log.info('Mati, menunggu respawn...');
    this.abort('failed', 'mati');
    if (!this.lastPosition) return;
    this.death = {
      dim: this.dimension(),
      position: this.lastPosition,
      cause: Date.now() - this.causeAt < 5000 ? this.cause : 'tidak diketahui',
      before: `hunger=${this.bot.food} malam=${this.night()}`,
      inventory: this.lastInventory ?? {},
    };
  }

  onRespawn() {
    const d = this.death;
    if (!d) return;
    this.death = null;
    const now = this.inventoryCounts();
    d.lost = Object.entries(d.inventory)
      .filter(([name, n]) => n > (now[name] ?? 0))
      .map(([name, n]) => `${name} x${n - (now[name] ?? 0)}`).sort().join(', ');
    this.memory.addDeath(d);
    this.memory.addExperience('death', `mati, penyebab: ${d.cause}`, d.position);
    this.memory.addExperience('respawn', 'hidup kembali', this.bot.entity.position);
    this.persona.onDeath();
    this.avoid.push(d.position);
    this.log.info('Hidup lagi.');
  }
}

module.exports = { Brain };
