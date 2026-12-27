package skills

import (
	"testing"

	"github.com/frogcreative/project-aether/internal/world"
)

func TestBlueprintIsAlwaysSupported(t *testing.T) {
	for _, kind := range []string{House, Shelter} {
		placed := map[world.Pos]bool{}
		a := world.Pos{Y: 10}
		for _, p := range Blueprint(kind, a) {
			ok := p.Y == a.Y // the ground
			for _, d := range [][3]int{{1, 0, 0}, {-1, 0, 0}, {0, 0, 1}, {0, 0, -1}, {0, -1, 0}} {
				ok = ok || placed[p.Add(d[0], d[1], d[2])]
			}
			if !ok {
				t.Fatal(kind, p)
			}
			placed[p] = true
		}
	}
}

func TestToolsShortenBreaking(t *testing.T) {
	if BreakTicks("minecraft:stone", "minecraft:wooden_pickaxe") >= BreakTicks("minecraft:stone", "") {
		t.Fatal("pickaxe must be faster")
	}
}
