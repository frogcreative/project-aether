package memory

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/frogcreative/project-aether/internal/world"
)

type Location struct {
	Name      string
	Dimension int32
	Position  world.Vec3
	Note      string
}

func (s *Store) SaveLocation(ctx context.Context, l Location) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO locations(name,dim,x,y,z,note,at) VALUES(?,?,?,?,?,?,?)
		ON CONFLICT(name) DO UPDATE SET dim=excluded.dim,x=excluded.x,y=excluded.y,z=excluded.z,note=excluded.note,at=excluded.at`,
		l.Name, l.Dimension, l.Position.X, l.Position.Y, l.Position.Z, l.Note, time.Now().Unix())
	return err
}

func (s *Store) Location(ctx context.Context, name string) (Location, bool, error) {
	l := Location{Name: name}
	err := s.db.QueryRowContext(ctx, `SELECT dim,x,y,z,note FROM locations WHERE name=?`, name).
		Scan(&l.Dimension, &l.Position.X, &l.Position.Y, &l.Position.Z, &l.Note)
	if errors.Is(err, sql.ErrNoRows) {
		return l, false, nil
	}
	return l, err == nil, err
}

func (s *Store) Locations(ctx context.Context, limit int) ([]Location, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT name,dim,x,y,z,note FROM locations ORDER BY at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Location
	for rows.Next() {
		var l Location
		if err := rows.Scan(&l.Name, &l.Dimension, &l.Position.X, &l.Position.Y, &l.Position.Z, &l.Note); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}
