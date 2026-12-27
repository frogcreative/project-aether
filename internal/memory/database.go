// Package memory is the long-term SQLite store.
package memory

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

type Store struct{ db *sql.DB }

const schema = `
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS players(name TEXT PRIMARY KEY, xuid TEXT NOT NULL DEFAULT '',
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, messages INTEGER NOT NULL DEFAULT 0,
  chars INTEGER NOT NULL DEFAULT 0);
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
`

func Open(path string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		_ = db.Close()
		return nil, err
	}
	// Goals left running by a previous process did not finish.
	if _, err := db.Exec(`UPDATE goals SET status='interrupted' WHERE status='active'`); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) SetKV(ctx context.Context, k, v string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v`, k, v)
	return err
}

func (s *Store) KV(ctx context.Context, k string) (string, error) {
	var v string
	err := s.db.QueryRowContext(ctx, `SELECT v FROM kv WHERE k=?`, k).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}
