package ai

import (
	"testing"

	"github.com/frogcreative/project-aether/internal/personality"
)

func TestPriorities(t *testing.T) {
	tr := personality.Traits{Caution: 0.5}
	if got, _ := Choose(Situation{Night: true, CanBuild: true, Blocks: true}, tr); got != OptBuildShelter {
		t.Fatal(got)
	}
	if got, _ := Choose(Situation{Hunger: 5, HungerKnown: true, HasFood: true, Night: true}, tr); got != OptEat {
		t.Fatal(got)
	}
	blocked := Situation{Blocks: true, Blocked: map[string]bool{OptPickaxe: true}}
	if got, _ := Choose(blocked, tr); got == OptPickaxe {
		t.Fatal("blocked goal chosen")
	}
}
