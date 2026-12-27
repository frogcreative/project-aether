// Package personality keeps the adaptive traits of the bot.
package personality

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"

	"github.com/frogcreative/project-aether/internal/memory"
)

const key = "personality"

// Traits are in the range 0..1.
type Traits struct {
	Curiosity   float64 `json:"curiosity"`
	Sociability float64 `json:"sociability"`
	Caution     float64 `json:"caution"`
}

type Profile struct {
	mu    sync.Mutex
	t     Traits
	store *memory.Store
}

func Load(ctx context.Context, store *memory.Store) (*Profile, error) {
	p := &Profile{t: Traits{Curiosity: 0.6, Sociability: 0.5, Caution: 0.5}, store: store}
	raw, err := store.KV(ctx, key)
	if err != nil {
		return nil, err
	}
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &p.t); err != nil {
			return nil, fmt.Errorf("personality rusak: %w", err)
		}
	}
	return p, nil
}

func (p *Profile) Traits() Traits {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.t
}

func (p *Profile) adjust(ctx context.Context, d Traits) error {
	clamp := func(v float64) float64 { return min(1, max(0, v)) }
	p.mu.Lock()
	p.t = Traits{clamp(p.t.Curiosity + d.Curiosity), clamp(p.t.Sociability + d.Sociability), clamp(p.t.Caution + d.Caution)}
	raw, err := json.Marshal(p.t)
	p.mu.Unlock()
	if err != nil {
		return err
	}
	return p.store.SetKV(ctx, key, string(raw))
}
