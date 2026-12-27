'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS players(name TEXT PRIMARY KEY, first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL, messages INTEGER NOT NULL DEFAULT 0, chars INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS conversations(id INTEGER PRIMARY KEY, player TEXT NOT NULL,
  role TEXT NOT NULL, content TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS conv_player ON conversations(player, id);
CREATE TABLE IF NOT EXISTS experiences(id INTEGER PRIMARY KEY, kind TEXT NOT NULL,
  detail TEXT NOT NULL, x REAL, y REAL, z REAL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS deaths(id INTEGER PRIMARY KEY, dim INTEGER, x REAL, y REAL, z REAL,
  cause TEXT, before TEXT, lost TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS locations(name TEXT PRIMARY KEY, dim INTEGER, x REAL, y REAL, z REAL,
  note TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS goals(id INTEGER PRIMARY KEY, name TEXT NOT NULL, reason TEXT,
  priority INTEGER, status TEXT NOT NULL, note TEXT, at INTEGER NOT NULL);
`;

const now = () => Math.floor(Date.now() / 1000);

class Memory {
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA);
    // Goals left running by a previous process did not finish.
    this.db.exec("UPDATE goals SET status='interrupted' WHERE status='active'");
  }

  run(sql, ...args) { return this.db.prepare(sql).run(...args); }

  get(sql, ...args) { return this.db.prepare(sql).get(...args); }

  all(sql, ...args) { return this.db.prepare(sql).all(...args); }

  close() { this.db.close(); }

  getKV(key) { return this.get('SELECT v FROM kv WHERE k=?', key)?.v ?? ''; }

  setKV(key, value) {
    this.run('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', key, value);
  }

  // chars is 0 for a sighting, otherwise the length of a chat message.
  seePlayer(name, chars = 0) {
    this.run(`INSERT INTO players(name,first_seen,last_seen,messages,chars) VALUES(?,?,?,?,?)
      ON CONFLICT(name) DO UPDATE SET last_seen=excluded.last_seen,
      messages=players.messages+excluded.messages, chars=players.chars+excluded.chars`,
    name, now(), now(), chars > 0 ? 1 : 0, chars);
  }

  player(name) {
    const row = this.get('SELECT messages, chars FROM players WHERE name=?', name);
    return row && { avgChars: row.messages ? Math.floor(row.chars / row.messages) : 0 };
  }

  addLine(player, role, content) {
    this.run('INSERT INTO conversations(player,role,content,at) VALUES(?,?,?,?)', player, role, content, now());
    this.run('DELETE FROM conversations WHERE id <= (SELECT MAX(id) FROM conversations) - 5000');
  }

  conversation(player, limit) {
    return this.all('SELECT role, content FROM conversations WHERE player=? ORDER BY id DESC LIMIT ?', player, limit)
      .reverse().map((r) => ({ role: r.role, content: r.content }));
  }

  addExperience(kind, detail, p) {
    this.run('INSERT INTO experiences(kind,detail,x,y,z,at) VALUES(?,?,?,?,?,?)', kind, detail, p.x, p.y, p.z, now());
  }

  experiences(limit) {
    return this.all('SELECT kind, detail, at FROM experiences ORDER BY id DESC LIMIT ?', limit)
      .map((r) => `${new Date(r.at * 1000).toLocaleString('id-ID')} [${r.kind}] ${r.detail}`);
  }

  addDeath(d) {
    this.run('INSERT INTO deaths(dim,x,y,z,cause,before,lost,at) VALUES(?,?,?,?,?,?,?,?)',
      d.dim, d.position.x, d.position.y, d.position.z, d.cause, d.before, d.lost, now());
  }

  deaths(dim, limit) {
    return this.all('SELECT x,y,z FROM deaths WHERE dim=? ORDER BY id DESC LIMIT ?', dim, limit)
      .map((r) => ({ x: r.x, y: r.y, z: r.z }));
  }

  startGoal(name, reason, priority) {
    return this.run("INSERT INTO goals(name,reason,priority,status,note,at) VALUES(?,?,?,'active','',?)",
      name, reason, priority, now()).lastInsertRowid;
  }

  finishGoal(id, status, note) { this.run('UPDATE goals SET status=?, note=? WHERE id=?', status, note, id); }

  goals(limit) {
    return this.all('SELECT name, priority, status, note FROM goals ORDER BY id DESC LIMIT ?', limit)
      .map((r) => `${r.name} (prioritas ${r.priority}): ${r.status} ${r.note}`);
  }

  saveLocation(name, dim, p, note) {
    this.run(`INSERT INTO locations(name,dim,x,y,z,note,at) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(name) DO UPDATE SET dim=excluded.dim,x=excluded.x,y=excluded.y,z=excluded.z,
      note=excluded.note,at=excluded.at`, name, dim, p.x, p.y, p.z, note, now());
  }

  location(name) { return this.get('SELECT name,dim,x,y,z,note FROM locations WHERE name=?', name); }

  locations(limit) { return this.all('SELECT name,dim,x,y,z,note FROM locations ORDER BY at DESC LIMIT ?', limit); }
}

module.exports = { Memory };
