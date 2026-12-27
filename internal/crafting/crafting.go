// Package crafting plans crafting steps from the recipes the server sends.
package crafting

import "strings"

type Ingredient struct {
	Name  string // exact item, or empty
	Tag   string // item tag, or empty
	Count int
}

type Recipe struct {
	ID     uint32
	Inputs []Ingredient
	Output string
	Count  int
	Large  bool // needs a crafting table (3x3)
}

// Matches reports whether an item satisfies an ingredient.
func Matches(in Ingredient, item string) bool {
	if in.Name != "" {
		return in.Name == item
	}
	n := strings.TrimPrefix(item, "minecraft:")
	tag := strings.TrimPrefix(in.Tag, "minecraft:")
	for _, suffix := range []string{"_logs", "_stems"} {
		// wood specific tags such as "oak_logs"
		if wood, ok := strings.CutSuffix(tag, suffix); ok {
			n = strings.TrimPrefix(n, "stripped_")
			return n == wood+"_log" || n == wood+"_wood" || n == wood+"_stem" || n == wood+"_hyphae"
		}
	}
	switch tag {
	case "planks":
		return strings.HasSuffix(n, "_planks")
	case "logs", "logs_that_burn":
		return IsLog(item)
	case "stone_crafting_materials", "stone_tool_materials":
		return n == "cobblestone" || n == "cobbled_deepslate" || n == "blackstone"
	case "coals":
		return n == "coal" || n == "charcoal"
	}
	return false
}

func IsLog(item string) bool {
	n := strings.TrimPrefix(item, "minecraft:")
	return strings.HasSuffix(n, "_log") || strings.HasSuffix(n, "_stem") && n != "mushroom_stem" && !strings.Contains(n, "melon") && !strings.Contains(n, "pumpkin")
}

type Slot struct {
	Index int
	Name  string
	Count int
}

// Allocate chooses which slots pay for one craft. The result maps slot index to amount.
func Allocate(r Recipe, slots []Slot) (map[int]int, bool) {
	used := map[int]int{}
	for _, in := range r.Inputs {
		need := in.Count
		for _, s := range slots {
			free := s.Count - used[s.Index]
			if need == 0 || free <= 0 || !Matches(in, s.Name) {
				continue
			}
			take := min(free, need)
			used[s.Index] += take
			need -= take
		}
		if need > 0 {
			return nil, false
		}
	}
	return used, true
}

type planner struct {
	recipes []Recipe
	budget  int
}

// Plan returns the recipes to run, in order, to craft at least want new items.
func Plan(match func(string) bool, want int, inv map[string]int, recipes []Recipe) ([]Recipe, bool) {
	sim := map[string]int{}
	for k, v := range inv {
		sim[k] = v
	}
	p := &planner{recipes: recipes, budget: 3000}
	_, steps, ok := p.produce(match, want, sim, 4)
	return steps, ok
}

// produce crafts want items; it returns the new inventory and leaves sim untouched.
func (p *planner) produce(match func(string) bool, want int, sim map[string]int, depth int) (map[string]int, []Recipe, bool) {
	for _, r := range p.recipes {
		if !match(r.Output) || r.Count <= 0 {
			continue
		}
		inv := map[string]int{}
		for k, v := range sim {
			inv[k] = v
		}
		var steps []Recipe
		made, ok := 0, true
		for made < want && ok && len(steps) < 64 {
			for _, in := range r.Inputs {
				need := consume(inv, in, in.Count)
				if need == 0 {
					continue
				}
				p.budget--
				if depth == 0 || p.budget <= 0 {
					ok = false
					break
				}
				next, sub, found := p.produce(func(n string) bool { return Matches(in, n) }, need, inv, depth-1)
				if !found || consume(next, in, need) != 0 {
					ok = false
					break
				}
				inv = next
				steps = append(steps, sub...)
			}
			if ok {
				inv[r.Output] += r.Count
				made += r.Count
				steps = append(steps, r)
			}
		}
		if ok && made >= want {
			return inv, steps, true
		}
	}
	return nil, nil, false
}

// consume removes matching items and returns how many are still missing.
func consume(inv map[string]int, in Ingredient, need int) int {
	for name, have := range inv {
		if need == 0 {
			break
		}
		if have > 0 && Matches(in, name) {
			take := min(have, need)
			inv[name] -= take
			need -= take
		}
	}
	return need
}
