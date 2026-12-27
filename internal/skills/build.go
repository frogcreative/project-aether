package skills

import (
	"errors"
	"sort"
	"strings"

	"github.com/frogcreative/project-aether/internal/world"
)

const (
	House   = "house"   // 5x5 with a doorway
	Shelter = "shelter" // closed 3x3 around the bot
)

func isMaterial(name string) bool {
	return strings.HasSuffix(name, "_planks") || name == "minecraft:cobblestone" || name == "minecraft:dirt" ||
		name == "minecraft:cobbled_deepslate" || name == "minecraft:stone"
}

// MaterialTotal counts every carried building block.
func MaterialTotal(inv map[string]int) int { return Count(inv, isMaterial) }

// Material returns the most plentiful building block carried.
func Material(inv map[string]int) (string, int) {
	best, count := "", 0
	for name, n := range inv {
		if isMaterial(name) && (n > count || n == count && name < best) {
			best, count = name, n
		}
	}
	return best, count
}

func radius(kind string) int {
	if kind == House {
		return 2
	}
	return 1
}

// Blueprint lists block positions around the floor centre, in building order.
func Blueprint(kind string, a world.Pos) []world.Pos {
	r := radius(kind)
	var walls, roof []world.Pos
	ring := func(x, z int) int { return max(x, -x, z, -z) }
	for y := 0; y < 2; y++ {
		for x := -r; x <= r; x++ {
			for z := -r; z <= r; z++ {
				if ring(x, z) == r && !(kind == House && x == 0 && z == r) {
					walls = append(walls, a.Add(x, y, z))
				}
			}
		}
	}
	for x := -r; x <= r; x++ {
		for z := -r; z <= r; z++ {
			roof = append(roof, a.Add(x, 2, z))
		}
	}
	sort.SliceStable(roof, func(i, j int) bool {
		return ring(roof[i].X-a.X, roof[i].Z-a.Z) > ring(roof[j].X-a.X, roof[j].Z-a.Z)
	})
	return append(walls, roof...)
}

func goodSite(w *world.State, a world.Pos, r int) bool {
	for x := -r; x <= r; x++ {
		for z := -r; z <= r; z++ {
			if w.Class(a.Add(x, -1, z)) != world.Solid {
				return false
			}
			for y := 0; y <= 2; y++ {
				if w.Class(a.Add(x, y, z)) != world.Passable {
					return false
				}
			}
		}
	}
	return true
}

// support finds a solid neighbour of p and the face of it that touches p.
func support(w *world.State, p world.Pos) (world.Pos, int, bool) {
	for _, d := range [6][4]int{{0, -1, 0, 1}, {0, 0, -1, 3}, {0, 0, 1, 2}, {-1, 0, 0, 5}, {1, 0, 0, 4}, {0, 1, 0, 0}} {
		n := p.Add(d[0], d[1], d[2])
		if w.Class(n) == world.Solid {
			return n, d[3], true
		}
	}
	return world.Pos{}, 0, false
}

// Build places a structure. Anchor may be preset to repair an existing one.
type Build struct {
	Kind   string
	Anchor *world.Pos
	OnDone func(anchor world.Pos)

	todo    []world.Pos
	ready   bool
	wait    int
	tries   int
	skipped int
	mv      mover
}

func (b *Build) Step(e *Env) (bool, error) {
	if b.Anchor == nil {
		feet := e.feet()
		var spots []world.Pos
		for x := -8; x <= 8; x++ {
			for z := -8; z <= 8; z++ {
				for y := -2; y <= 2; y++ {
					spots = append(spots, feet.Add(x, y, z))
				}
			}
		}
		d := func(p world.Pos) int { return (p.X-feet.X)*(p.X-feet.X) + (p.Z-feet.Z)*(p.Z-feet.Z) }
		sort.SliceStable(spots, func(i, j int) bool { return d(spots[i]) < d(spots[j]) })
		for _, s := range spots {
			if goodSite(e.World, s, radius(b.Kind)) {
				b.Anchor = &s
				break
			}
		}
		if b.Anchor == nil {
			return false, errors.New("tidak ada lahan datar untuk membangun")
		}
	}
	if !b.ready {
		arrived, err := b.mv.to(e, func(p world.Pos) bool { return p == *b.Anchor }, b.Anchor.Center())
		if arrived {
			b.ready, b.todo = true, Blueprint(b.Kind, *b.Anchor)
		}
		return false, err
	}
	for len(b.todo) > 0 && e.World.Class(b.todo[0]) == world.Solid {
		b.todo, b.wait, b.tries = b.todo[1:], 0, 0
	}
	if len(b.todo) == 0 {
		if b.OnDone != nil {
			b.OnDone(*b.Anchor)
		}
		return true, nil
	}
	p := b.todo[0]
	against, face, ok := support(e.World, p)
	if !ok {
		if b.skipped++; b.skipped > 200 {
			return false, errors.New("blok tidak punya tumpuan")
		}
		b.todo = append(b.todo[1:], p)
		return false, nil
	}
	material, _ := Material(e.Snap.Inventory)
	if material == "" {
		return false, errors.New("bahan bangunan habis")
	}
	if ready, err := e.Body.Equip(material); !ready || err != nil {
		return false, err
	}
	e.In.LookAt(p.Center())
	b.wait++
	if b.wait == 3 { // let the server see the new rotation first
		return false, e.Body.Place(against, face)
	}
	if b.wait > 18 {
		b.wait = 0
		if b.tries++; b.tries > 3 {
			return false, errors.New("server menolak penempatan blok")
		}
	}
	return false, nil
}
