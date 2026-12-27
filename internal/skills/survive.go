package skills

import (
	"errors"
	"strings"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/world"
)

// Best food first.
var foods = []string{"cooked_beef", "cooked_porkchop", "cooked_mutton", "cooked_chicken", "cooked_rabbit",
	"bread", "apple", "carrot", "beef", "porkchop", "mutton", "rabbit", "melon_slice", "sweet_berries", "potato", "chicken"}

// FoodIn returns the best edible item carried, or "".
func FoodIn(inv map[string]int) string {
	for _, f := range foods {
		if inv["minecraft:"+f] > 0 {
			return "minecraft:" + f
		}
	}
	return ""
}

type Eat struct {
	ticks int
	food  string
	had   int
}

func (a *Eat) Step(e *Env) (bool, error) {
	if a.ticks == 0 {
		if a.food = FoodIn(e.Snap.Inventory); a.food == "" {
			return false, errors.New("tidak ada makanan")
		}
		if ready, err := e.Body.Equip(a.food); !ready || err != nil {
			return false, err
		}
		a.ticks, a.had = 1, e.Snap.Inventory[a.food]
		return false, e.Body.Use()
	}
	switch a.ticks++; a.ticks {
	case 38: // eating takes 32 ticks
		// Java servers finish on their own; some Bedrock servers need a second use.
		if e.Snap.Inventory[a.food] < a.had {
			return true, nil
		}
		return false, e.Body.Use()
	case 48:
		return true, nil
	}
	return false, nil
}

// ItemMatch accepts "stick", "planks", "wooden_pickaxe" or a full identifier.
func ItemMatch(target string) func(string) bool {
	if strings.Contains(target, ":") {
		return func(s string) bool { return s == target }
	}
	return func(s string) bool {
		return s == "minecraft:"+target || target == "planks" && strings.HasSuffix(s, "_planks")
	}
}

const table = "minecraft:crafting_table"

// Java servers only send a recipe once it is unlocked by holding its ingredients,
// so these intermediates are crafted first when a full plan is not possible yet.
var prerequisites = map[string][]struct {
	item string
	want int
}{
	"crafting_table": {{"planks", 4}},
	"stick":          {{"planks", 2}},
	"wooden_pickaxe": {{"planks", 9}, {"stick", 2}},
	"wooden_sword":   {{"planks", 8}, {"stick", 1}},
	"stone_pickaxe":  {{"planks", 6}, {"stick", 2}},
}

const maxUnlockRounds = 6

// nextSteps plans the target, or else the next prerequisite that can be made now.
func (c *Craft) nextSteps(e *Env, target string, count int) (steps []crafting.Recipe, interim, ok bool) {
	inv, recipes := e.Snap.Inventory, e.Body.Recipes()
	if steps, ok = crafting.Plan(ItemMatch(target), count, inv, recipes); ok {
		return steps, false, true
	}
	for _, p := range prerequisites[target] {
		missing := p.want - Count(inv, ItemMatch(p.item))
		if missing <= 0 {
			continue
		}
		if steps, ok = crafting.Plan(ItemMatch(p.item), missing, inv, recipes); ok {
			return steps, true, true
		}
	}
	return nil, false, false
}

// Craft makes Count of Target, building and placing a crafting table when required.
type Craft struct {
	Target string
	Count  int

	steps    []crafting.Recipe
	planned  bool
	forTable bool
	interim  bool
	rounds   int
	delay    int
	i        int
	waiting  bool
	wait     int
	pos      *world.Pos
	mv       mover
}

func tableSpot(e *Env) (world.Pos, bool) {
	feet := e.feet()
	for r := 1; r <= 2; r++ {
		for _, d := range [4][2]int{{r, 0}, {-r, 0}, {0, r}, {0, -r}} {
			p := feet.Add(d[0], 0, d[1])
			if e.World.Class(p) == world.Passable && e.World.Class(p.Add(0, -1, 0)) == world.Solid {
				return p, true
			}
		}
	}
	return world.Pos{}, false
}

func (c *Craft) Step(e *Env) (bool, error) {
	if c.delay > 0 { // give the server time to unlock recipes
		c.delay--
		return false, nil
	}
	if !c.planned {
		steps, interim, ok := c.nextSteps(e, c.Target, c.Count)
		if !ok {
			return c.retry("bahan kurang atau resep belum terbuka: " + c.Target)
		}
		large := false
		for _, s := range steps {
			large = large || s.Large
		}
		c.pos, c.forTable = nil, false
		if large {
			found := e.World.FindBlocks(e.feet(), 16, ItemMatch(table), 1)
			switch {
			case len(found) == 1:
				c.pos = &found[0]
			case e.Snap.Inventory[table] > 0:
				return c.placeTable(e)
			default:
				steps, interim, ok = c.nextSteps(e, "crafting_table", 1)
				if !ok {
					return c.retry("bahan kurang untuk crafting table")
				}
				c.forTable = true
			}
		}
		c.steps, c.interim, c.planned, c.i, c.wait = steps, interim, true, 0, 0
	}
	if c.waiting {
		done, err := e.Body.CraftStatus()
		if done && err == nil {
			c.waiting = false
			c.i++
		}
		return false, err
	}
	if c.i < len(c.steps) {
		if !e.Body.ContainerOpen() {
			return false, c.open(e)
		}
		c.wait = 0
		c.waiting = true
		return false, e.Body.Craft(c.steps[c.i])
	}
	if err := e.Body.CloseContainer(); err != nil {
		return false, err
	}
	if c.forTable || c.interim {
		if c.interim {
			c.rounds, c.delay = c.rounds+1, 40
			if c.rounds > maxUnlockRounds {
				return false, errors.New("resep tidak kunjung terbuka: " + c.Target)
			}
		}
		c.planned = false
		return false, nil
	}
	return true, nil
}

func (c *Craft) retry(reason string) (bool, error) {
	if c.rounds++; c.rounds > maxUnlockRounds {
		return false, errors.New(reason)
	}
	c.delay = 40
	return false, nil
}

// open walks to the crafting table, or opens the inventory for 2x2 recipes.
func (c *Craft) open(e *Env) error {
	if c.pos != nil && !inReach(*c.pos, e.feet()) {
		_, err := c.mv.to(e, func(p world.Pos) bool { return inReach(*c.pos, p) }, c.pos.Center())
		return err
	}
	if c.wait++; c.wait > 100 {
		return errors.New("jendela crafting tidak mau terbuka")
	}
	if c.pos == nil {
		return e.Body.OpenInventory()
	}
	e.In.LookAt(c.pos.Center())
	if c.wait%20 == 5 {
		return e.Body.Interact(*c.pos)
	}
	return nil
}

func (c *Craft) placeTable(e *Env) (bool, error) {
	spot, ok := tableSpot(e)
	if !ok {
		return false, errors.New("tidak ada tempat untuk crafting table")
	}
	if ready, err := e.Body.Equip(table); !ready || err != nil {
		return false, err
	}
	e.In.LookAt(spot.Center())
	if c.wait%20 == 5 {
		if err := e.Body.Place(spot.Add(0, -1, 0), 1); err != nil {
			return false, err
		}
	}
	if c.wait++; c.wait > 80 {
		return false, errors.New("gagal menaruh crafting table")
	}
	return false, nil
}
