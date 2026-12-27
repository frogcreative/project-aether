package ai

import "github.com/frogcreative/project-aether/internal/personality"

type Situation struct {
	Night, Blocks, CanBuild, CanHunt          bool
	HasHome, HasHouse, HasCamp, AtHome        bool
	ShelterClosed, ShelterOpen                bool
	Hunger                                    float32
	HungerKnown, HasFood, CanAskFood, Drops   bool
	HasPickaxe, HasStone, HasSword            bool
	UngreetedNear, PlanDue, ExploreDue        bool
	Blocked                                   map[string]bool
}

const (
	OptIdle         = "idle"
	OptOpenShelter  = "open_shelter"
	OptEat          = "eat"
	OptReseal       = "reseal_shelter"
	OptGoHome       = "go_home"
	OptBuildShelter = "build_shelter"
	OptHunt         = "hunt"
	OptAskFood      = "ask_food"
	OptPickaxe      = "make_pickaxe"
	OptCollect      = "collect_drops"
	OptHouse        = "build_house"
	OptSword        = "make_sword"
	OptStoneTools   = "stone_tools"
	OptPlan         = "plan"
	OptGreet        = "greet"
	OptMarkCamp     = "mark_camp"
	OptExplore      = "explore"
)

// Choose returns the routine goal with the highest utility score.
func Choose(s Situation, t personality.Traits) (string, int) {
	best, score := OptIdle, 1
	consider := func(ok bool, name string, v int) {
		if ok && v > score && !s.Blocked[name] {
			best, score = name, v
		}
	}
	hungry := s.HungerKnown && s.Hunger <= 14
	day := !s.Night
	consider(day && s.ShelterClosed, OptOpenShelter, 90)
	consider(hungry && s.HasFood, OptEat, 85)
	consider(s.Night && s.ShelterOpen && s.CanBuild, OptReseal, 80)
	consider(s.Night && s.HasHome && !s.AtHome, OptGoHome, 75)
	consider(s.Night && !s.HasHome && s.CanBuild, OptBuildShelter, 72)
	consider(hungry && !s.HasFood && s.CanHunt, OptHunt, 68)
	consider(hungry && s.Hunger <= 7 && !s.HasFood && s.CanAskFood, OptAskFood, 62)
	consider(day && s.Blocks && !s.HasPickaxe, OptPickaxe, 58)
	consider(s.Drops, OptCollect, 50)
	consider(day && s.CanBuild && !s.HasHouse, OptHouse, 46)
	consider(day && s.Blocks && !s.HasSword, OptSword, 44)
	consider(day && s.Blocks && s.HasPickaxe && !s.HasStone, OptStoneTools, 42)
	consider(s.PlanDue, OptPlan, 40)
	consider(s.UngreetedNear, OptGreet, 30+int(t.Sociability*30))
	consider(!s.HasCamp && !s.CanBuild, OptMarkCamp, 35)
	consider(s.ExploreDue && day, OptExplore, 10+int(t.Curiosity*25))
	return best, score
}
