package crafting

import "testing"

func TestPlanChainsFromLogs(t *testing.T) {
	recipes := []Recipe{
		{ID: 1, Inputs: []Ingredient{{Name: "minecraft:oak_log", Count: 1}}, Output: "minecraft:oak_planks", Count: 4},
		{ID: 2, Inputs: []Ingredient{{Tag: "minecraft:planks", Count: 2}}, Output: "minecraft:stick", Count: 4},
		{ID: 3, Inputs: []Ingredient{{Tag: "minecraft:planks", Count: 3}, {Name: "minecraft:stick", Count: 2}},
			Output: "minecraft:wooden_pickaxe", Count: 1, Large: true},
	}
	steps, ok := Plan(func(n string) bool { return n == "minecraft:wooden_pickaxe" }, 1,
		map[string]int{"minecraft:oak_log": 3}, recipes)
	if !ok || steps[len(steps)-1].ID != 3 {
		t.Fatal(ok, steps)
	}
	if _, ok := Plan(func(n string) bool { return n == "minecraft:wooden_pickaxe" }, 1, nil, recipes); ok {
		t.Fatal("must fail without materials")
	}
	used, ok := Allocate(recipes[1], []Slot{{Index: 4, Name: "minecraft:oak_planks", Count: 5}})
	if !ok || used[4] != 2 {
		t.Fatal(used)
	}
}
