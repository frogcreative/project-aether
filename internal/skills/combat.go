package skills

import (
	"errors"
	"strings"

	"github.com/frogcreative/project-aether/internal/world"
)

var prey = map[string]bool{"cow": true, "pig": true, "sheep": true, "chicken": true, "rabbit": true, "mooshroom": true}

func IsPrey(e world.Entity) bool { return prey[strings.TrimPrefix(e.Type, "minecraft:")] }

type striker struct {
	cool  int
	ticks int
	mv    mover
}

// strike approaches an entity and hits it.
func (s *striker) strike(e *Env, t world.Entity) error {
	s.ticks++
	if e.In.Position.HorizontalDistance(t.Position) > 2.8 {
		if s.ticks%20 == 0 {
			s.mv.planned = false
		}
		_, err := s.mv.to(e, near(t.Position, 2.2), t.Position)
		return err
	}
	e.Nav.Stop()
	s.mv = mover{}
	weapon := BestTool(e.Body.Slots(), "_sword")
	if weapon == "" {
		weapon = BestTool(e.Body.Slots(), "_axe")
	}
	if ready, err := e.Body.Equip(weapon); !ready || err != nil {
		return err
	}
	aim := t.Position
	aim.Y += 0.6
	e.In.LookAt(aim)
	if s.cool > 0 {
		s.cool--
		return nil
	}
	s.cool = 12
	return e.Body.Attack(t.RuntimeID)
}

func find(s world.Snapshot, id uint64) (world.Entity, bool) {
	for _, en := range s.Entities {
		if en.RuntimeID == id {
			return en, true
		}
	}
	return world.Entity{}, false
}

// Hunt kills passive animals for food and picks up the drops.
type Hunt struct {
	Count int

	target uint64
	kills  int
	total  int
	st     striker
	loot   *Collect
}

func (h *Hunt) Step(e *Env) (bool, error) {
	if h.total++; h.total > 2400 {
		return false, errors.New("berburu terlalu lama")
	}
	if h.loot != nil {
		done, err := h.loot.Step(e)
		if done {
			h.loot = nil
			return h.kills >= h.Count, nil
		}
		return false, err
	}
	if h.target != 0 {
		if t, ok := find(e.Snap, h.target); ok {
			return false, h.st.strike(e, t)
		}
		h.kills++
		h.target, h.loot = 0, &Collect{}
		return false, nil
	}
	for _, en := range e.Snap.Entities {
		if IsPrey(en) && e.In.Position.HorizontalDistance(en.Position) <= 24 {
			h.target, h.st = en.RuntimeID, striker{}
			return false, nil
		}
	}
	if h.kills > 0 {
		return true, nil
	}
	return false, errors.New("tidak ada hewan buruan di sekitar")
}

// Fight attacks one hostile until it is gone, and gives up when badly hurt.
type Fight struct {
	ID uint64
	st striker
}

func (f *Fight) Step(e *Env) (bool, error) {
	t, ok := find(e.Snap, f.ID)
	if !ok {
		return true, nil
	}
	if e.Snap.Health < 8 || f.st.ticks > 600 {
		return false, errors.New("mundur dari pertarungan")
	}
	return false, f.st.strike(e, t)
}
