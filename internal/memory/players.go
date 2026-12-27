package memory

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

type Player struct {
	Name     string
	Messages int
	AvgChars int
}

type Line struct{ Role, Content string }

// Player returns a stored profile; ok is false for a stranger.
func (s *Store) Player(ctx context.Context, name string) (Player, bool, error) {
	p := Player{Name: name}
	var chars int
	err := s.db.QueryRowContext(ctx, `SELECT messages, chars FROM players WHERE name=?`, name).Scan(&p.Messages, &chars)
	if errors.Is(err, sql.ErrNoRows) {
		return p, false, nil
	}
	if err != nil {
		return p, false, err
	}
	if p.Messages > 0 {
		p.AvgChars = chars / p.Messages
	}
	return p, true, nil
}

// SeePlayer records a sighting (chars == 0) or a chat message.
func (s *Store) SeePlayer(ctx context.Context, name, xuid string, chars int) error {
	now := time.Now().Unix()
	messages := 0
	if chars > 0 {
		messages = 1
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO players(name,xuid,first_seen,last_seen,messages,chars)
		VALUES(?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET last_seen=excluded.last_seen,
		xuid=CASE WHEN excluded.xuid='' THEN players.xuid ELSE excluded.xuid END,
		messages=players.messages+excluded.messages, chars=players.chars+excluded.chars`,
		name, xuid, now, now, messages, chars)
	return err
}

func (s *Store) AddLine(ctx context.Context, player, role, content string) error {
	if _, err := s.db.ExecContext(ctx, `INSERT INTO conversations(player,role,content,at) VALUES(?,?,?,?)`,
		player, role, content, time.Now().Unix()); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM conversations WHERE id <= (SELECT MAX(id) FROM conversations) - 5000`)
	return err
}

// Conversation returns the newest lines in chronological order.
func (s *Store) Conversation(ctx context.Context, player string, limit int) ([]Line, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT role, content FROM conversations WHERE player=? ORDER BY id DESC LIMIT ?`, player, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Line
	for rows.Next() {
		var l Line
		if err := rows.Scan(&l.Role, &l.Content); err != nil {
			return nil, err
		}
		out = append([]Line{l}, out...)
	}
	return out, rows.Err()
}
