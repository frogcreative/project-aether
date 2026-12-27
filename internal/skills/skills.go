// Package skills holds multi-tick behaviours. Step is called once per game tick.
package skills

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/navigation"
	"github.com/frogcreative/project-aether/internal/world"
)

// Body is what the connection can do with the server.
type Body interface {
	Equip(name string) (ready bool, err error)
	Slots() []crafting.Slot
	Place(against world.Pos, face int) error
	Use() error
	Attack(runtimeID uint64) error
	Interact(pos world.Pos) error
	OpenInventory() error
	ContainerOpen() bool
	CloseContainer() error
	Recipes() []crafting.Recipe
	Craft(r crafting.Recipe) error
	CraftStatus() (done bool, err error)
}

type Env struct {
	World *world.State
	Snap  world.Snapshot
	Body  Body
	Nav   *navigation.Walker
	In    *navigation.Input
	Avoid []world.Vec3 // places where the bot died
}

func (e *Env) feet() world.Pos { return world.FeetPos(e.In.Position) }

type Skill interface {
	Step(e *Env) (done bool, err error)
}

type Func func(e *Env) (bool, error)

func (f Func) Step(e *Env) (bool, error) { return f(e) }

// Chain runs skills in order; each is created only when its turn comes.
type Chain struct {
	Steps []func(*Env) Skill
	cur   Skill
	i     int
}

func (c *Chain) Step(e *Env) (bool, error) {
	if c.cur == nil {
		if c.i >= len(c.Steps) {
			return true, nil
		}
		if c.cur = c.Steps[c.i](e); c.cur == nil {
			c.i++
			return false, nil
		}
	}
	done, err := c.cur.Step(e)
	if done && err == nil {
		c.cur = nil
		c.i++
		e.Nav.Stop()
		return c.i >= len(c.Steps), nil
	}
	return false, err
}

var (
	ErrNoPath  = errors.New("tidak ada jalur")
	ErrBlocked = errors.New("jalur terhalang")
)

// Surroundings lists the blocks around a player, for diagnosing path failures.
func Surroundings(w *world.State, eye world.Vec3) string {
	f := world.FeetPos(eye)
	var b strings.Builder
	fmt.Fprintf(&b, "kaki di %d %d %d (urutan: bawah,kaki,kepala,atas)", f.X, f.Y, f.Z)
	for _, d := range []struct {
		label string
		x, z  int
	}{{"sini", 0, 0}, {"+x", 1, 0}, {"-x", -1, 0}, {"+z", 0, 1}, {"-z", 0, -1}} {
		names := make([]string, 0, 4)
		for y := -1; y <= 2; y++ {
			p := f.Add(d.x, y, d.z)
			n := strings.TrimPrefix(w.Name(p), "minecraft:")
			if n == "" {
				n = "?"
			}
			if id, ok := w.RuntimeIDAt(p); ok {
				n = fmt.Sprintf("%s#%d", n, id)
			}
			names = append(names, n)
		}
		fmt.Fprintf(&b, "\n  %s: %s", d.label, strings.Join(names, ","))
	}
	return b.String()
}

// mover walks until a goal block is reached, replanning when needed.
type mover struct {
	planned bool
	fails   int
	best    float32
}

func (m *mover) to(e *Env, goal func(world.Pos) bool, target world.Vec3) (bool, error) {
	blocks := e.World.HasBlocks()
	dist := e.In.Position.HorizontalDistance(target)
	if blocks && goal(e.feet()) || !blocks && dist < 1.5 {
		e.Nav.Stop()
		*m = mover{}
		return true, nil
	}
	if !m.planned {
		if blocks {
			h := func(p world.Pos) float64 {
				c := p.Center()
				return math.Abs(float64(c.X-target.X)) + math.Abs(float64(c.Z-target.Z)) + math.Abs(float64(c.Y-target.Y))/2
			}
			start := e.feet()
			// On a dirt path, slab or farmland the feet are inside the floor block.
			if e.World.Class(start) == world.Solid {
				start = start.Add(0, 1, 0)
			}
			path, _ := navigation.Find(e.World, start, goal, h, 4000)
			if len(path) == 0 {
				*m = mover{}
				return false, ErrNoPath
			}
			e.Nav.SetPath(path)
		} else {
			e.Nav.SetPoints([]world.Vec3{{X: target.X, Y: e.In.Position.Y, Z: target.Z}})
		}
		m.planned = true
	}
	switch e.Nav.Step(e.In) {
	case navigation.Arrived, navigation.Idle, navigation.Stuck:
		m.planned = false
		if m.best == 0 || dist < m.best-1 {
			m.best, m.fails = dist, 0
		} else if m.fails++; m.fails > 4 {
			*m = mover{}
			return false, ErrBlocked
		}
	}
	return false, nil
}

func dist3(a, b world.Vec3) float32 {
	dx, dy, dz := float64(a.X-b.X), float64(a.Y-b.Y), float64(a.Z-b.Z)
	return float32(math.Sqrt(dx*dx + dy*dy + dz*dz))
}

// inReach is a goal: standing there, the block is within arm's length.
func inReach(b world.Pos, p world.Pos) bool {
	if p.X == b.X && p.Z == b.Z && p.Y == b.Y+1 {
		return false // never dig out the floor under the feet
	}
	eye := p.Center()
	eye.Y = float32(p.Y) + world.EyeHeight
	return dist3(eye, b.Center()) <= 4.2
}

func near(target world.Vec3, r float32) func(world.Pos) bool {
	return func(p world.Pos) bool { return p.Center().HorizontalDistance(target) <= r }
}

// Walk goes to a point, ignoring height. Range zero means 1.5 blocks.
type Walk struct {
	Target world.Vec3
	Range  float32
	mv     mover
}

func (w *Walk) Step(e *Env) (bool, error) {
	r := w.Range
	if r == 0 {
		r = 1.5
	}
	return w.mv.to(e, near(w.Target, r), w.Target)
}

// PlainName ignores the Floodgate prefix and space replacement on Java server names.
func PlainName(s string) string {
	s = strings.TrimLeft(strings.TrimSpace(s), ".*")
	return strings.ReplaceAll(strings.ToLower(s), "_", " ")
}

// FindPlayer matches a chat name against visible players, allowing a rank shown beside the name.
func FindPlayer(list []world.Entity, name string) (world.Entity, bool) {
	want := PlainName(name)
	var loose []world.Entity
	for _, en := range list {
		if !en.IsPlayer() || en.Name == "" {
			continue
		}
		have := PlainName(en.Name)
		if have == want {
			return en, true
		}
		if slices.Contains(strings.Fields(have), want) {
			loose = append(loose, en)
		}
	}
	if len(loose) == 1 {
		return loose[0], true
	}
	return world.Entity{}, false
}

func playerNames(list []world.Entity) string {
	var names []string
	for _, en := range list {
		if en.IsPlayer() && en.Name != "" {
			names = append(names, en.Name)
		}
	}
	if len(names) == 0 {
		return "tidak ada"
	}
	return strings.Join(names, ", ")
}

const (
	followTicks = 2400 // two minutes
	lostLimit   = 300  // fifteen seconds without seeing the player
)

// Follow keeps near a player, heading to the last seen spot when they drop out of view.
type Follow struct {
	Player string

	ticks, lost, fails, pause int
	seen                      *world.Vec3
	mv                        mover
}

func (f *Follow) Step(e *Env) (bool, error) {
	if f.ticks++; f.ticks > followTicks {
		return true, nil
	}
	var target world.Vec3
	if en, ok := FindPlayer(e.Snap.Entities, f.Player); ok {
		target, f.lost = en.Position, 0
		last := target
		f.seen = &last
		if e.In.Position.HorizontalDistance(target) <= 3 {
			e.Nav.Stop()
			f.mv, f.fails = mover{}, 0
			e.In.LookAt(target)
			return false, nil
		}
	} else {
		if f.lost++; f.lost > lostLimit {
			return false, fmt.Errorf("pemain %s tidak terlihat (yang terlihat: %s)", f.Player, playerNames(e.Snap.Entities))
		}
		if f.seen == nil || e.In.Position.HorizontalDistance(*f.seen) <= 2 {
			e.Nav.Stop()
			return false, nil
		}
		target = *f.seen
	}
	if f.pause > 0 {
		f.pause--
		return false, nil
	}
	if f.ticks%20 == 0 {
		f.mv = mover{} // the player has moved
	}
	planning := !f.mv.planned
	if _, err := f.mv.to(e, near(target, 2.5), target); err != nil {
		f.mv, f.pause = mover{}, 20
		if f.fails++; f.fails > 10 {
			return false, err
		}
	} else if planning {
		f.fails = 0
	}
	return false, nil
}
