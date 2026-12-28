'use strict';

const { safeChat, clip, findPlayer, horizontal, plainText } = require('./util');
const { RULES, parseResponse, aimAtSpeaker, validate } = require('./planner');
const { choose, plan } = require('./utility');
const { createSkills, Cancelled, HOSTILE, FLEE_ONLY, FOODS } = require('./skills');
const { nextMilestone } = require('./progression');
const { weaponFor, cooldown, upgrade, canSee } = require('./combat');
const { houseStatus, inside, surplus, wanted } = require('./home');
const { quickCommand, parseMine } = require('../commands');

// Neutral mobs that are fought only after they hit first.
const PROVOKABLE = new Set(['enderman', 'piglin', 'zombified_piglin', 'polar_bear']);
const WORN = [5, 6, 7, 8, 45];
const JUNK = /^(granite|diorite|andesite|tuff|poisonous_potato|cobbled_deepslate)$/;

const IDLE_PRIORITY = 5; // strolling, which anything may replace
const PLAYER_PRIORITY = 65;
const WALK_PRIORITY = 89; // operator orders, below fleeing and fighting
const DANGER_PRIORITY = 100;
const TASK_LIMIT = 300000;

class Brain {
  constructor({ bot, goals, Vec3, memory, persona, llm, log, allow, planEveryMs = 180000, humanChat = false }) {
    Object.assign(this, { bot, Vec3, memory, persona, llm, log, allow, planEveryMs, humanChat });
    this.deathQueue = [];
    this.seenDrops = new Set();
    this.chatTimers = new Set();
    this.provoked = null;
    this.noFightUntil = 0;
    this.lastSwing = 0;
    this.current = null;
    this.paused = false;
    this.started = false;
    this.blocked = new Map();
    this.greeted = new Set();
    this.lastReply = new Map();
    this.avoid = memory.deaths(0, 20);
    this.pending = 0;
    this.timers = [];
    this.skills = createSkills({ bot, goals, Vec3, memory, allow, avoid: this.avoid, log, seenDrops: this.seenDrops, dimension: () => this.dimension() });
  }

  start(delay = 10000) {
    this.stop();
    const now = Date.now();
    Object.assign(this, {
      started: true, readyAt: now + delay, lastPlan: now, lookAt: 0, equipping: false,
      restUntil: 0, dangerUntil: 0, listenUntil: 0, lastAsk: 0, death: null, cause: '', causeAt: 0,
    });
    this.timers = [setInterval(() => this.safely(() => this.decide()), 1000),
      setInterval(() => this.safely(() => this.aura()), 600)];
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
    this.chatTimers.forEach(clearTimeout);
    this.chatTimers.clear();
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

  ready() { return this.started && !this.paused && Date.now() >= this.readyAt && this.alive(); }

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
    const timer = setTimeout(() => { if (this.current === task) this.fail(new Error('waktu habis')); }, task.intent.limit ?? TASK_LIMIT);
    try {
      for (const action of task.intent.actions) {
        task.activity = action.type;
        await this.skills.run(action, task.intent, task.controller.signal);
        this.record(action);
      }
      if (this.current !== task) return;
      if (task.intent.goal === 'recover_items') this.finishRecovery(task.intent);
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
    // A lost fight still leaves running away open, and a blocked escape is retried soon.
    if (intent.goal === 'defend') this.noFightUntil = Date.now() + 10000;
    if (intent.goal === 'flee_danger') this.dangerUntil = Date.now() + 3000;
    if (intent.goal === 'defend' || intent.goal === 'flee_danger') this.blocked.delete(intent.goal);
    if (intent.goal === 'recover_items') {
      const death = intent.actions[0].death;
      death.tries = (death.tries ?? 0) + 1;
      death.after = Date.now() + 10000;
      this.blocked.delete(intent.goal);
      if (death.tries >= 3) this.finishRecovery(intent);
    }
    if (intent.from) this.say(intent.from, `Maaf, aku gak bisa lanjut: ${err.message}`);
    this.abort('failed', err.message);
  }

  // Records only finished activities, so the bot never claims work it did not do.
  record(action) {
    const p = this.bot.entity?.position;
    const details = {
      gather: `mengumpulkan ${action.target}`, craft: `membuat ${action.target}`, build: `selesai membangun ${action.target}`,
      door: 'memasang pintu rumah', bed: 'memasang kasur', chest: 'memasang peti', light: 'menerangi rumah',
      store: 'menyimpan barang di peti', hunt: 'berburu hewan', mine: `menambang ${action.target}`, smelt: `melebur ${action.target}`, recover: 'kembali ke tempat mati', eat: 'makan', explore: p && `menjelajah sampai (${p.x.toFixed(0)}, ${p.z.toFixed(0)})`,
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
    this.memory.addLine(player, 'assistant', text);
    this.speak(text);
  }

  // Waits about as long as typing would take.
  speak(text) {
    if (!this.humanChat) return this.bot.chat(text);
    const timer = setTimeout(() => {
      this.chatTimers.delete(timer);
      this.safely(() => this.bot.chat(text));
    }, Math.min(3500, 500 + text.length * 40 + Math.random() * 500));
    this.chatTimers.add(timer);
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

    const order = parseMine(message);
    if (order) return this.mineOrder(order.target, order.count, name);
    if (this.obey(name, quickCommand(message, this.bot.username))) return;
    if (!this.llm) {
      if (mentioned) this.say(name, 'Iya? Aku belum bisa ngobrol bebas, AI-ku belum aktif.');
      return;
    }
    this.queue(name, `Pemain ${name} berkata: ${clip(message, 400)}`);
  }

  obey(name, command) {
    if (command === 'activity') {
      const next = this.alive() ? this.milestone()?.label : null;
      const now = this.current?.intent.reason;
      this.say(name, now ? `Lagi ${now}.${next && next !== now ? ` Habis itu ${next}.` : ''}`
        : next ? `Lagi santai, rencananya ${next}.` : 'Lagi santai.');
    } else if (command === 'position') {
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

  // Baritone style "#mine <ore>", asked for in chat or typed in the terminal.
  mineOrder(target, count, from) {
    this.restUntil = 0;
    this.blocked.delete('mine_order');
    const started = this.allow.break && this.begin({ goal: 'mine_order', reason: `menambang ${count} ${target}`,
      priority: from ? PLAYER_PRIORITY : WALK_PRIORITY, from, limit: 900000, actions: [{ type: 'mine', target, count }] });
    if (from) this.say(from, started ? `Oke, aku cari ${target} ${count}.` : 'Belum bisa nambang sekarang.');
    return started;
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
    const state = `Rencana berikutnya: ${this.milestone()?.label ?? 'bebas'}. Sedang: ${this.current?.intent.reason ?? 'santai'}\nStatus: posisi ${this.where()} health=${this.bot.health} hunger=${this.bot.food} malam=${this.night()} `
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
    // The roadmap outranks plans the AI makes on its own.
    else intent.priority = Math.min(intent.priority, 40);
    this.blocked.delete(intent.goal);
    this.begin(intent);
  }

  decide() {
    this.track();
    if (!this.ready()) return;
    this.survive();
    if (!this.defend()) this.routine();
  }

  // Remembers where the bot is and what it carries, for the case it dies.
  track() {
    if (!this.alive()) return;
    this.lastPosition = this.bot.entity.position.clone();
    this.lastInventory = this.inventoryCounts();
  }

  // Small reflexes that do not need a task of their own.
  survive() {
    const me = this.bot.entity;
    const drowning = me.isInLava || (me.isInWater && (this.bot.oxygenLevel ?? 20) <= 12);
    if (drowning) this.bot.setControlState('jump', true);
    else if (this.floating) this.bot.setControlState('jump', false);
    this.floating = drowning;

    const idle = !this.current || this.current.intent.priority <= IDLE_PRIORITY;
    const wear = idle && !this.equipping && upgrade(this.bot);
    if (wear) {
      this.equipping = true;
      this.bot.equip(wear.item, wear.place).catch((err) => this.log.error(err.message)).finally(() => { this.equipping = false; });
    }
    const slots = this.bot.inventory.items();
    if (idle && slots.length >= 34) {
      const junk = slots.find((i) => JUNK.test(i.name));
      if (junk) this.bot.tossStack(junk).catch((err) => this.log.error(err.message));
    }
    // Glance around like a person waiting.
    if (!this.current && Date.now() > this.lookAt) {
      this.lookAt = Date.now() + 2000 + Math.random() * 4000;
      const player = this.visiblePlayers().find((p) => horizontal(me.position, p.entity.position) < 10);
      const target = player ? player.entity.position.offset(0, 1.6, 0)
        : me.position.offset(Math.random() * 10 - 5, 1 + Math.random(), Math.random() * 10 - 5);
      this.bot.lookAt(target)?.catch?.(() => {});
    }
  }

  onHurt(entity) {
    if (!this.ready() || entity !== this.bot.entity) return;
    const attacker = this.bot.nearestEntity((e) => e.type !== 'player' && (HOSTILE.has(e.name) || PROVOKABLE.has(e.name))
      && e.position.distanceTo(this.bot.entity.position) <= 5);
    if (attacker) this.provoked = { id: attacker.id, until: Date.now() + 15000 };
    this.safely(() => this.defend());
  }

  threats(limit) {
    const me = this.bot.entity.position;
    return Object.values(this.bot.entities).filter((e) => {
      if (e.type === 'player' || !e.position) return false;
      const provoked = this.provoked?.id === e.id && Date.now() < this.provoked.until;
      if (!provoked && !HOSTILE.has(e.name)) return false;
      return horizontal(me, e.position) <= limit && Math.abs(e.position.y - me.y) <= 4 && (provoked || canSee(this.bot, e));
    }).sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me));
  }

  // Fights when the odds are good, otherwise runs.
  defend() {
    const now = Date.now();
    // A creeper walking up during another fight matters more than that fight.
    if (this.current?.intent.goal === 'defend' && this.current.intent.actions[0].entity.name !== 'creeper'
      && this.threats(4).some((e) => e.name === 'creeper')) this.abort('cancelled', 'ada creeper');
    if (this.bot.game?.gameMode === 'creative' || now < this.dangerUntil
      || this.current?.intent.priority >= DANGER_PRIORITY) return false;
    const items = this.bot.inventory.items();
    const weapon = weaponFor(items);
    let limit = 5 + this.persona.traits.caution * 5;
    // Unarmed and going back for dropped items: run past whatever is not right here.
    if (this.current?.intent.goal === 'recover_items' && !weapon) limit = 3;
    const threats = this.threats(limit);
    if (!threats.length) return false;

    const creeper = threats.find((e) => e.name === 'creeper');
    const target = creeper ?? threats[0];
    const lowHealth = 6 + Math.round(this.persona.traits.caution * 6);
    const skilled = weapon && !/^(wooden|golden)_/.test(weapon.name) && this.bot.health >= 16;
    const outnumbered = threats.length >= (weapon ? 4 : 2);
    const run = this.bot.health <= lowHealth || outnumbered || now < this.noFightUntil
      || threats.some((e) => e.name === 'warden') || (creeper && !skilled);
    if (!run) {
      return this.begin({ goal: 'defend', reason: `lawan ${target.name}`, priority: DANGER_PRIORITY,
        actions: [{ type: 'attack', entity: target, minHealth: Math.min(lowHealth, this.bot.health) }] });
    }
    return this.begin({ goal: 'flee_danger', reason: `kabur dari ${target.name}`, priority: DANGER_PRIORITY,
      actions: [{ type: 'flee', threats }] });
  }

  inventoryCounts() {
    const counts = {};
    for (const item of this.carried()) counts[item.name] = (counts[item.name] ?? 0) + item.count;
    return counts;
  }

  // Inventory plus what is being worn.
  carried() {
    return [...this.bot.inventory.items(), ...WORN.map((n) => this.bot.inventory.slots?.[n]).filter(Boolean)];
  }

  milestone(blocked = new Set()) {
    const home = this.memory.location('home');
    const house = home?.note === 'house' && home.dim === this.dimension()
      ? houseStatus(this.bot, this.Vec3, this.memory, home) : undefined;
    return nextMilestone({ items: this.carried(), foods: FOODS, blocked, canBreak: this.allow.break,
      canBuild: this.allow.build && this.allow.break, canHunt: this.allow.hunt, hasHouse: home?.note === 'house', house });
  }

  // The newest death whose items can still be fetched.
  pendingDeath() {
    const now = Date.now();
    this.deathQueue = this.deathQueue.filter((d) => now < d.until);
    const death = this.deathQueue.findLast((d) => d.dim === this.dimension() && now >= d.after);
    if (!death) return null;
    const have = this.inventoryCounts();
    if (Object.entries(death.inventory).every(([name, n]) => (have[name] ?? 0) >= n)) {
      this.deathQueue = this.deathQueue.filter((d) => d !== death);
      return null;
    }
    return death;
  }

  finishRecovery(intent) {
    const death = intent.actions[0].death;
    this.deathQueue = this.deathQueue.filter((d) => d !== death);
  }

  situation() {
    const now = Date.now();
    const me = this.bot.entity.position;
    const saved = this.memory.location('home');
    const home = saved && saved.dim === this.dimension() ? saved : null;
    const items = this.bot.inventory.items();
    const housed = home && (home.note === 'house' || home.note === 'shelter');
    const blocked = new Set([...this.blocked].filter(([, until]) => now < until).map(([goal]) => goal));
    const death = this.pendingDeath();
    const s = {
      night: this.night(),
      canBuild: this.allow.build && this.allow.break,
      canHunt: this.allow.hunt,
      hasHome: Boolean(housed),
      hasCamp: Boolean(home),
      atHome: Boolean(home) && (home.note === 'house' ? inside(me, home) : horizontal(me, home) < 1.5),
      underground: this.dimension() === 0 && me.y < 50,
      health: this.bot.health,
      hunger: this.bot.food ?? 20,
      hasFood: items.some((i) => FOODS.includes(i.name)),
      canAskFood: now - this.lastAsk > 300000,
      // Not worth opening the door at night for.
      drops: !(this.night() && inside(me, home)) && items.length < 34 && Object.values(this.bot.entities)
        .some((e) => e.name === 'item' && !this.seenDrops.has(e.id) && horizontal(me, e.position) <= 8),
      recover: Boolean(death),
      death,
      milestone: this.milestone(blocked),
      planDue: Boolean(this.llm) && this.planEveryMs > 0 && now - this.lastPlan > this.planEveryMs,
      exploreDue: !this.night() || !housed,
      shelterClosed: false,
      shelterOpen: false,
      bedNear: false,
      restock: false,
      store: false,
      blocked,
    };
    if (s.atHome && home.note === 'shelter') {
      const door = this.bot.blockAt(me.floored().offset(0, 1, 1));
      s.shelterClosed = door?.boundingBox === 'block';
      s.shelterOpen = door?.boundingBox === 'empty';
    }
    const chest = home?.note === 'house'
      && this.bot.blockAt(new this.Vec3(Math.floor(home.x) + 1, Math.floor(home.y), Math.floor(home.z) - 1))?.name === 'chest';
    if (chest) {
      const distance = horizontal(me, home);
      const stored = JSON.parse(this.memory.getKV('chest') || '{}');
      s.restock = distance < 96 && wanted(this.carried(), stored, FOODS).length > 0;
      const extra = surplus(items, FOODS).length;
      s.store = extra > 0 && ((items.length >= 30 && distance < 128) || (extra >= 4 && distance < 24));
    }
    if (s.atHome && s.night) {
      const beds = this.bot.registry.blocksArray.filter((b) => b.name.endsWith('_bed')).map((b) => b.id);
      s.bedNear = beds.length > 0 && Boolean(this.bot.findBlock({ matching: beds, maxDistance: 6 }));
    }
    return s;
  }

  greet() {
    const me = this.bot.entity.position;
    const near = this.visiblePlayers().find((p) => !this.greeted.has(p.username) && horizontal(me, p.entity.position) < 8);
    if (!near || Math.random() > 0.3 + this.persona.traits.sociability) return;
    const name = near.username;
    this.greeted.add(name);
    const known = this.memory.player(name);
    this.speak(safeChat(known ? `Halo lagi, ${name}!` : `Halo ${name}! Aku Aether.`));
    this.memory.seePlayer(name);
  }

  routine() {
    const now = Date.now();
    if (!this.current || this.current.intent.priority <= IDLE_PRIORITY) this.greet();
    const s = this.situation();
    let [choice, priority] = choose(s, this.persona.traits);
    if (choice === 'explore') priority = IDLE_PRIORITY;

    if (choice === 'ask_food') {
      this.lastAsk = now;
      this.speak('Aku lapar dan belum punya makanan. Boleh dibantu?');
      return;
    }
    if (choice === 'idle' || (now < this.restUntil && priority < 60) || (now < this.listenUntil && priority <= IDLE_PRIORITY)
      || (this.current && priority <= this.current.intent.priority + 10)) return;
    if (choice === 'plan') {
      this.lastPlan = now;
      this.queue('', 'Tentukan satu tujuan pendek berikutnya sesuai kondisimu. reply dikosongkan.');
      return;
    }
    const [actions, reason] = plan(choice, s);
    const limit = choice === s.milestone?.id ? 900000 : TASK_LIMIT;
    this.begin({ goal: choice, reason, priority, limit, actions: actions.map((a) => ({ ...a })) });
  }

  // Hits hostile mobs in reach without interrupting the current task. Players are never picked.
  aura() {
    this.track();
    if (!this.ready() || this.bot.game?.gameMode === 'creative') return;
    const goal = this.current?.intent.goal;
    if (goal === 'defend' || ['eat', 'smelt', 'craft', 'sleep'].includes(this.current?.activity)) return;
    const me = this.bot.entity.position;
    const target = this.bot.nearestEntity((e) => e.type !== 'player' && HOSTILE.has(e.name) && !FLEE_ONLY.has(e.name)
      && horizontal(me, e.position) <= 3 && Math.abs(e.position.y - me.y) <= 2.5);
    if (!target || Date.now() - this.lastSwing < cooldown(this.bot.heldItem?.name)) return;
    // Swapping to a sword during work would spoil the tool in hand.
    if (!goal || ['flee_danger', 'walk', 'follow_player', 'explore', 'recover_items'].includes(goal)) {
      const weapon = weaponFor(this.bot.inventory.items());
      if (weapon && this.bot.heldItem?.name !== weapon.name) this.bot.equip(weapon, 'hand').catch((err) => this.log.error(err.message));
      if (!this.bot.pathfinder.isMoving()) this.bot.lookAt(target.position.offset(0, 0.6, 0))?.catch?.(() => {});
    }
    this.lastSwing = Date.now();
    this.bot.attack(target);
  }

  // Called when the watcher sees a walk going nowhere.
  unstick() {
    if (!this.current || this.current.intent.priority >= DANGER_PRIORITY) return;
    this.fail(new Error('tersangkut, ganti rencana'));
    this.bot.setControlState('jump', true);
    this.bot.setControlState('back', true);
    setTimeout(() => this.safely(() => this.bot.clearControlStates()), 700);
  }

  onDeathMessage(message) {
    this.cause = clip(plainText(message), 200);
    this.causeAt = Date.now();
    if (this.death) this.death.cause = this.cause;
  }

  onDeath() {
    this.log.info('Mati, menunggu respawn...');
    this.abort('failed', 'mati');
    this.provoked = null;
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
    // Dropped items last about five minutes. Give up on a spot that keeps killing the bot.
    const repeats = this.deathQueue.filter((old) => horizontal(old.position, d.position) < 6).length;
    if (repeats >= 2) this.deathQueue = this.deathQueue.filter((old) => horizontal(old.position, d.position) >= 6);
    else if (Object.keys(d.inventory).length) {
      this.deathQueue.push(Object.assign(d, { after: Date.now() + 3000, until: Date.now() + 360000, tries: 0 }));
    }
    this.blocked.delete('recover_items');
    this.memory.addExperience('death', `mati, penyebab: ${d.cause}`, d.position);
    this.memory.addExperience('respawn', 'hidup kembali', this.bot.entity.position);
    this.persona.onDeath();
    this.avoid.push(d.position);
    this.log.info('Hidup lagi.');
  }
}

module.exports = { Brain };
