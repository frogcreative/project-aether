package navigation

import (
	"testing"

	"github.com/frogcreative/project-aether/internal/world"
)

// flat ground at y<0 with a wall at x=2 that has a gap at z=3.
type grid struct{}

func (grid) Class(p world.Pos) world.Class {
	if p.Y < 0 || (p.X == 2 && p.Z != 3 && p.Y < 3) {
		return world.Solid
	}
	return world.Passable
}

func TestPathGoesThroughGapAndWalks(t *testing.T) {
	goal := world.Pos{X: 4}
	path, ok := Find(grid{}, world.Pos{}, func(p world.Pos) bool { return p == goal },
		func(p world.Pos) float64 { return float64(abs(p.X-4) + abs(p.Z)) }, 2000)
	if !ok {
		t.Fatal("no path")
	}
	var w Walker
	w.SetPath(path)
	in := Input{Position: world.Vec3{X: 0.5, Y: world.EyeHeight, Z: 0.5}}
	status := Moving
	for i := 0; i < 500 && status == Moving; i++ {
		status = w.Step(&in)
	}
	if status != Arrived || world.FeetPos(in.Position) != goal {
		t.Fatal(status, in.Position)
	}
}

func abs(v int) int { return max(v, -v) }
