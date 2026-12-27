package ai

import (
	"testing"

	"github.com/frogcreative/project-aether/internal/world"
)

func TestAuraTargetsOnlyHostileMobsInReach(t *testing.T) {
	eye := world.Vec3{Y: 64 + world.EyeHeight}
	mob := func(id uint64, kind string, x float32) world.Entity {
		return world.Entity{RuntimeID: id, Type: "minecraft:" + kind, Position: world.Vec3{X: x, Y: 64}}
	}
	list := []world.Entity{
		mob(1, "player", 1), mob(2, "cow", 1), mob(3, "creeper", 1),
		mob(4, "zombie", 8), mob(5, "spider", 2),
	}
	if got, ok := auraTarget(list, eye); !ok || got.RuntimeID != 5 {
		t.Fatal(got, ok)
	}
	if got, ok := auraTarget(list[:4], eye); ok {
		t.Fatal("must not attack", got)
	}
}
