package memory

import (
	"context"
	"fmt"
	"time"

	"github.com/frogcreative/project-aether/internal/world"
)

type Death struct {
	Dimension           int32
	Position            world.Vec3
	Cause, Before, Lost string
}

func (s *Store) AddExperience(ctx context.Context, kind, detail string, p world.Vec3) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO experiences(kind,detail,x,y,z,at) VALUES(?,?,?,?,?,?)`,
		kind, detail, p.X, p.Y, p.Z, time.Now().Unix())
	return err
}

// Experiences returns the newest entries, newest first.
func (s *Store) Experiences(ctx context.Context, limit int) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT kind, detail, at FROM experiences ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var kind, detail string
		var at int64
		if err := rows.Scan(&kind, &detail, &at); err != nil {
			return nil, err
		}
		out = append(out, fmt.Sprintf("%s [%s] %s", time.Unix(at, 0).Format("02-01 15:04"), kind, detail))
	}
	return out, rows.Err()
}

func (s *Store) AddDeath(ctx context.Context, d Death) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO deaths(dim,x,y,z,cause,before,lost,at) VALUES(?,?,?,?,?,?,?,?)`,
		d.Dimension, d.Position.X, d.Position.Y, d.Position.Z, d.Cause, d.Before, d.Lost, time.Now().Unix())
	return err
}

func (s *Store) Deaths(ctx context.Context, dim int32, limit int) ([]Death, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT x,y,z,cause,before,lost FROM deaths WHERE dim=? ORDER BY id DESC LIMIT ?`, dim, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Death
	for rows.Next() {
		d := Death{Dimension: dim}
		if err := rows.Scan(&d.Position.X, &d.Position.Y, &d.Position.Z, &d.Cause, &d.Before, &d.Lost); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) StartGoal(ctx context.Context, name, reason string, priority int) (int64, error) {
	res, err := s.db.ExecContext(ctx, `INSERT INTO goals(name,reason,priority,status,note,at) VALUES(?,?,?,'active','',?)`,
		name, reason, priority, time.Now().Unix())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) FinishGoal(ctx context.Context, id int64, status, note string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE goals SET status=?, note=? WHERE id=?`, status, note, id)
	return err
}

func (s *Store) Goals(ctx context.Context, limit int) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT name, priority, status, note FROM goals ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var name, status, note string
		var priority int
		if err := rows.Scan(&name, &priority, &status, &note); err != nil {
			return nil, err
		}
		out = append(out, fmt.Sprintf("%s (prioritas %d): %s %s", name, priority, status, note))
	}
	return out, rows.Err()
}
