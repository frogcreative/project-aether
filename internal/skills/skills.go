// Package skills holds multi-tick behaviours. Step is called once per game tick.
package skills

import (
	"errors"
	"fmt"
	"math"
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
			path, _ := navigation.Find(e.World, e.feet(), goal, h, 4000)
			if len(path) == 0 {
				*m = mover{}
				return false, errors.New("tidak ada jalur")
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
			return false, errors.New("jalur terhalang")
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

// Follow keeps near a player for two minutes.
type Follow struct {
	Player string
	ticks  int
	mv     mover
}

func (f *Follow) Step(e *Env) (bool, error) {
	if f.ticks++; f.ticks > 2400 {
		return true, nil
	}
	for _, en := range e.Snap.Entities {
		if !en.IsPlayer() || !strings.EqualFold(en.Name, f.Player) {
			continue
		}
		if e.In.Position.HorizontalDistance(en.Position) <= 3 {
			e.Nav.Stop()
			f.mv = mover{}
			e.In.LookAt(en.Position)
			return false, nil
		}
		if f.ticks%20 == 0 {
			f.mv.planned = false // the player has moved
		}
		_, err := f.mv.to(e, near(en.Position, 2.5), en.Position)
		return false, err
	}
	return false, fmt.Errorf("pemain %s tidak terlihat", f.Player)
}
