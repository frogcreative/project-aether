package skills

import (
	"fmt"
	"strings"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/world"
)

type resource struct{ block, drop func(string) bool }

func is(names ...string) func(string) bool {
	return func(s string) bool {
		for _, n := range names {
			if s == "minecraft:"+n {
				return true
			}
		}
		return false
	}
}

var resources = map[string]resource{
	"log":   {crafting.IsLog, crafting.IsLog},
	"stone": {is("stone"), is("cobblestone")},
	"dirt":  {is("dirt", "grass_block"), is("dirt")},
	"sand":  {is("sand"), is("sand")},
	"coal":  {is("coal_ore", "deepslate_coal_ore"), is("coal")},
}

func ValidResource(kind string) bool { _, ok := resources[kind]; return ok }

// Count sums carried items that match.
func Count(inv map[string]int, match func(string) bool) int {
	n := 0
	for name, c := range inv {
		if match(name) {
			n += c
		}
	}
	return n
}

// natural reports whether a log belongs to a tree, so player buildings are left alone.
func natural(w *world.State, p world.Pos) bool {
	for y := 0; y <= 6; y++ {
		for x := -2; x <= 2; x++ {
			for z := -2; z <= 2; z++ {
				if strings.HasSuffix(w.Name(p.Add(x, y, z)), "leaves") {
					return true
				}
			}
		}
	}
	return false
}

func safeToDig(w *world.State, p world.Pos) bool {
	for _, d := range [5][3]int{{1, 0, 0}, {-1, 0, 0}, {0, 0, 1}, {0, 0, -1}, {0, 1, 0}} {
		c := w.Class(p.Add(d[0], d[1], d[2]))
		if c == world.Liquid || c == world.Hazard {
			return false
		}
	}
	return true
}

// Three minutes of looking around before a gather gives up.
const searchLimit = 3600

// Gather mines a natural resource until Count more items are carried.
type Gather struct {
	Kind  string
	Count int

	started bool
	base    int
	mined   int
	found   []world.Pos
	skip    map[world.Pos]bool
	cur     *mine
	pickup  *world.Pos
	wait    int
	mv      mover

	search   Wander
	searched int
	rescan   int
}

func (g *Gather) candidates(e *Env) []world.Pos {
	feet := e.feet()
	var out []world.Pos
	for _, p := range e.World.FindBlocks(feet, 24, resources[g.Kind].block, 300) {
		if g.skip[p] || p.X == feet.X && p.Z == feet.Z && p.Y < feet.Y || !safeToDig(e.World, p) ||
			g.Kind == "log" && !natural(e.World, p) {
			continue
		}
		dangerous := false
		for _, d := range e.Avoid {
			dangerous = dangerous || d.HorizontalDistance(p.Center()) < 8
		}
		if !dangerous {
			out = append(out, p)
		}
		if len(out) == 24 {
			break
		}
	}
	return out
}

func (g *Gather) Step(e *Env) (bool, error) {
	res := resources[g.Kind]
	have := Count(e.Snap.Inventory, res.drop)
	if !g.started {
		if g.Kind == "stone" && BestTool(e.Body.Slots(), "_pickaxe") == "" {
			return false, fmt.Errorf("butuh pickaxe untuk batu")
		}
		g.started, g.base, g.skip = true, have, map[world.Pos]bool{}
	}
	switch {
	case g.cur != nil:
		done, err := g.cur.Step(e)
		if err != nil {
			g.skip[g.cur.pos], g.cur = true, nil
		} else if done {
			p := g.cur.pos
			g.mined++
			g.pickup, g.cur, g.wait, g.mv = &p, nil, 0, mover{}
		}
		return false, nil
	case g.pickup != nil:
		g.wait++
		if arrived, err := g.mv.to(e, near(g.pickup.Center(), 1), g.pickup.Center()); (arrived || err != nil) && g.wait > 20 || g.wait > 80 {
			g.pickup, g.mv = nil, mover{}
			e.Nav.Stop()
		}
		return false, nil
	}
	if have-g.base >= g.Count || g.mined >= g.Count*3 {
		return true, nil
	}
	if g.found == nil {
		if g.rescan > 0 {
			g.rescan--
		} else {
			g.found, g.rescan = g.candidates(e), 40
		}
		if g.found == nil {
			if g.searched++; g.searched > searchLimit {
				if g.mined > 0 {
					return true, nil
				}
				return false, fmt.Errorf("sudah keliling tapi belum ketemu %s", g.Kind)
			}
			return g.search.Step(e)
		}
		g.rescan, g.search, g.mv = 0, Wander{}, mover{}
		e.Nav.Stop()
	}
	goal := func(p world.Pos) bool {
		for _, c := range g.found {
			if inReach(c, p) {
				return true
			}
		}
		return false
	}
	arrived, err := g.mv.to(e, goal, g.found[0].Center())
	if err != nil {
		g.skip[g.found[0]], g.found = true, nil
		return false, nil
	}
	if arrived {
		for _, c := range g.found {
			if inReach(c, e.feet()) {
				g.cur = &mine{pos: c}
				break
			}
		}
		g.found = nil
	}
	return false, nil
}

// Collect walks over dropped items nearby.
type Collect struct {
	skip  map[uint64]bool
	id    uint64
	ticks int
	mv    mover
}

// Drops returns dropped items within range, nearest first.
func Drops(s world.Snapshot, r float32) []world.Entity {
	var out []world.Entity
	for _, en := range s.Entities {
		if en.Type == "minecraft:item" && s.Position.HorizontalDistance(en.Position) <= r {
			out = append(out, en)
		}
	}
	return out
}

func (c *Collect) Step(e *Env) (bool, error) {
	if c.skip == nil {
		c.skip = map[uint64]bool{}
	}
	for _, it := range Drops(e.Snap, 12) {
		if c.skip[it.RuntimeID] {
			continue
		}
		if c.id != it.RuntimeID {
			c.id, c.ticks, c.mv = it.RuntimeID, 0, mover{}
		}
		c.ticks++
		if _, err := c.mv.to(e, near(it.Position, 0.9), it.Position); err != nil || c.ticks > 100 {
			c.skip[it.RuntimeID] = true
		}
		return false, nil
	}
	return true, nil
}
