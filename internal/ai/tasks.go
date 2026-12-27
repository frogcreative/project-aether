package ai

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/memory"
	"github.com/frogcreative/project-aether/internal/navigation"
	"github.com/frogcreative/project-aether/internal/skills"
	"github.com/frogcreative/project-aether/internal/world"
)

const taskLimit = 5 * time.Minute

func (b *Brain) begin(in Intent) bool {
	if b.current != nil {
		if in.Priority < b.current.intent.Priority {
			return false
		}
		b.abort("cancelled", "diganti "+in.Goal)
	}
	id, err := b.Memory.StartGoal(b.ctx, in.Goal, in.Reason, in.Priority)
	b.check(err)
	b.current = &task{id: id, intent: in}
	b.Log.Info("Tujuan baru: %s (%s)", in.Goal, in.Reason)
	return true
}

func (b *Brain) abort(status, note string) {
	if b.current == nil {
		return
	}
	// The session context may already be cancelled, so use a fresh one.
	b.check(b.Memory.FinishGoal(context.Background(), b.current.id, status, note))
	b.current = nil
	b.walker.Stop()
	b.check(b.act.CloseContainer())
}

func (b *Brain) fail(err error) {
	goal := b.current.intent.Goal
	b.Log.Error("tujuan %s gagal: %v", goal, err)
	if errors.Is(err, skills.ErrNoPath) || errors.Is(err, skills.ErrBlocked) {
		b.Log.Error("diagnosa jalur: server menarik bot %d kali; %s", b.current.corrected,
			skills.Surroundings(b.World, b.World.Position()))
	}
	b.blocked[goal] = time.Now().Add(2 * time.Minute)
	if goal == "defend" || goal == "flee_danger" {
		b.dangerUntil = time.Now().Add(15 * time.Second)
	}
	if from := b.current.intent.from; from != "" {
		b.say(from, "Maaf, aku gak bisa lanjut: "+err.Error())
	}
	b.abort("failed", err.Error())
}

// run advances the current task by one tick.
func (b *Brain) run(snap world.Snapshot, in *navigation.Input) {
	t := b.current
	action := t.intent.Actions[t.step]
	if t.skill == nil {
		s, err := b.skillFor(action, t.intent.Reason, snap)
		if err != nil {
			b.fail(err)
			return
		}
		t.skill, t.started = s, time.Now()
	}
	done, err := t.skill.Step(&skills.Env{
		World: b.World, Snap: snap, Body: b.act, Nav: &b.walker, In: in, Avoid: b.avoid,
	})
	switch {
	case err != nil:
		b.fail(err)
	case done:
		b.record(action, in.Position)
		b.walker.Stop()
		t.step++
		t.skill = nil
		if t.step >= len(t.intent.Actions) {
			t.step--
			if t.intent.Goal == "walk" {
				p := world.FeetPos(in.Position)
				b.Log.Info("Sampai di X %d, Y %d, Z %d.", p.X, p.Y, p.Z)
			}
			b.abort("completed", "")
		}
	case time.Since(t.started) > taskLimit:
		b.fail(errors.New("waktu habis"))
	}
}

// record writes only finished activities, so the bot never claims work it did not do.
func (b *Brain) record(a Action, pos world.Vec3) {
	detail := ""
	switch a.Type {
	case "gather":
		detail = "mengumpulkan " + a.Target
	case "craft":
		detail = "membuat " + a.Target
	case "build":
		detail = "selesai membangun " + a.Target
	case "hunt":
		detail = "berburu hewan"
	case "eat":
		detail = "makan"
	case "explore":
		detail = fmt.Sprintf("menjelajah sampai (%.0f, %.0f)", pos.X, pos.Z)
		b.check(b.Persona.OnDiscovery(b.ctx))
	}
	if detail != "" {
		b.check(b.Memory.AddExperience(b.ctx, "activity", detail, pos))
	}
}

func (b *Brain) skillFor(a Action, reason string, snap world.Snapshot) (skills.Skill, error) {
	needs := func(ok bool, what string) error {
		if !ok {
			return errors.New(what + " tidak diizinkan di config")
		}
		if !b.World.HasBlocks() {
			return errors.New("persepsi blok belum aktif (cek data/block_palette.nbt)")
		}
		return nil
	}
	switch a.Type {
	case "walk_to":
		return &skills.Walk{Target: world.Vec3{X: *a.X, Y: snap.Position.Y, Z: *a.Z}}, nil
	case "explore":
		return &skills.Wander{Ticks: 1200}, nil
	case "follow_player":
		return &skills.Follow{Player: a.Target}, nil
	case "go_to_location":
		l, ok, err := b.Memory.Location(b.ctx, a.Target)
		if err != nil {
			return nil, err
		}
		if !ok || l.Dimension != snap.Dimension {
			return nil, errors.New("lokasi tidak dikenal di dimensi ini")
		}
		// Saved places are exact: a shelter has only one free block.
		return &skills.Walk{Target: l.Position, Range: 0.7}, nil
	case "save_location":
		return skills.Func(func(e *skills.Env) (bool, error) {
			return true, b.Memory.SaveLocation(b.ctx, memory.Location{
				Name: clip(a.Target, 40), Dimension: e.Snap.Dimension, Position: e.In.Position, Note: reason,
			})
		}), nil
	case "look_at":
		return skills.Func(func(e *skills.Env) (bool, error) {
			if en, ok := skills.FindPlayer(e.Snap.Entities, a.Target); ok {
				e.In.LookAt(en.Position)
			}
			return true, nil
		}), nil
	case "wait":
		ticks := 0
		return skills.Func(func(*skills.Env) (bool, error) { ticks++; return ticks > 100, nil }), nil
	case "gather":
		return &skills.Gather{Kind: a.Target, Count: a.Count}, needs(b.Allow.Break, "menambang")
	case "collect":
		return &skills.Collect{}, nil
	case "hunt":
		return &skills.Hunt{Count: a.Count}, needs(b.Allow.Hunt, "berburu")
	case "eat":
		return &skills.Eat{}, nil
	case "craft":
		return &skills.Craft{Target: a.Target, Count: a.Count}, needs(true, "crafting")
	case "build":
		return b.buildSkill(a.Target, snap), needs(b.Allow.Build && b.Allow.Break, "membangun")
	case "open_shelter":
		home, _, err := b.Memory.Location(b.ctx, "home")
		if err != nil {
			return nil, err
		}
		a := world.FeetPos(home.Position)
		return &skills.Dig{Blocks: []world.Pos{a.Add(0, 1, 1), a.Add(0, 0, 1)}}, needs(b.Allow.Break, "menambang")
	case "attack":
		return &skills.Fight{ID: a.entity}, nil
	}
	return nil, fmt.Errorf("%w: %s", ErrUnsupported, a.Type)
}

// buildSkill gathers and crafts what is missing, then builds and remembers the place.
func (b *Brain) buildSkill(kind string, snap world.Snapshot) skills.Skill {
	need := len(skills.Blueprint(kind, world.Pos{}))
	var anchor *world.Pos
	if home, ok, err := b.Memory.Location(b.ctx, "home"); err != nil {
		b.check(err)
	} else if ok && home.Note == kind && home.Dimension == snap.Dimension && snap.Position.HorizontalDistance(home.Position) < 3 {
		p := world.FeetPos(home.Position)
		anchor = &p // repair the existing one
		need = 2
	}
	gather := func(e *skills.Env) skills.Skill {
		missing := need - skills.MaterialTotal(e.Snap.Inventory)
		logs := (missing+3)/4 - skills.Count(e.Snap.Inventory, crafting.IsLog)
		if missing <= 0 || logs <= 0 {
			return nil
		}
		return &skills.Gather{Kind: "log", Count: logs}
	}
	// One craft step per wood type, since a recipe takes a single kind of log.
	planks := func(e *skills.Env) skills.Skill {
		missing := need - skills.MaterialTotal(e.Snap.Inventory)
		most := 0
		for name, n := range e.Snap.Inventory {
			if crafting.IsLog(name) {
				most = max(most, n)
			}
		}
		if missing <= 0 || most == 0 {
			return nil
		}
		return &skills.Craft{Target: "planks", Count: min(missing, most*4)}
	}
	build := func(*skills.Env) skills.Skill {
		return &skills.Build{Kind: kind, Anchor: anchor, OnDone: func(a world.Pos) {
			eye := a.Center()
			eye.Y = float32(a.Y) + world.EyeHeight
			b.check(b.Memory.SaveLocation(b.ctx, memory.Location{Name: "home", Dimension: snap.Dimension, Position: eye, Note: kind}))
		}}
	}
	return &skills.Chain{Steps: []func(*skills.Env) skills.Skill{gather, planks, planks, planks, build}}
}

// decide is evaluated once per second.
func (b *Brain) decide(now time.Time, snap world.Snapshot) {
	root := Selector(
		func() bool { return b.defend(snap) },
		func() bool { b.routine(now, snap); return true },
	)
	root()
}

// defend fights a nearby threat while healthy, otherwise flees.
func (b *Brain) defend(snap world.Snapshot) bool {
	if snap.GameMode == 1 || time.Now().Before(b.dangerUntil) || b.current != nil && b.current.intent.Priority >= 100 {
		return false
	}
	limit := float32(5 + b.Persona.Traits().Caution*5)
	for _, e := range snap.Entities {
		d := snap.Position.HorizontalDistance(e.Position)
		if !e.IsHostile() || d > limit || math.Abs(float64(e.Position.Y-snap.Position.Y)) > 4 {
			continue
		}
		if snap.Health > 10 && !fleeOnly(e.Type) {
			return b.begin(Intent{Goal: "defend", Reason: "diserang " + e.Type, Priority: 100,
				Actions: []Action{{Type: "attack", entity: e.RuntimeID}}})
		}
		scale := float32(16) / max(d, 0.5)
		x := snap.Position.X + (snap.Position.X-e.Position.X)*scale
		z := snap.Position.Z + (snap.Position.Z-e.Position.Z)*scale
		return b.begin(Intent{Goal: "flee_danger", Reason: "ada " + e.Type, Priority: 100,
			Actions: []Action{{Type: "walk_to", X: &x, Z: &z}}})
	}
	return false
}

func (b *Brain) situation(now time.Time, snap world.Snapshot) (Situation, world.Entity) {
	home, ok, err := b.Memory.Location(b.ctx, "home")
	b.check(err)
	ok = ok && home.Dimension == snap.Dimension
	blocks := b.World.HasBlocks()
	slots := b.act.Slots()
	has := func(name string) bool {
		for _, s := range slots {
			if s.Name == "minecraft:"+name {
				return true
			}
		}
		return false
	}
	s := Situation{
		Night:       snap.Night(),
		Blocks:      blocks && b.Allow.Break,
		CanBuild:    blocks && b.Allow.Build && b.Allow.Break,
		CanHunt:     blocks && b.Allow.Hunt,
		HasHome:     ok && (home.Note == skills.House || home.Note == skills.Shelter),
		HasHouse:    ok && home.Note == skills.House,
		HasCamp:     ok,
		AtHome:      ok && snap.Position.HorizontalDistance(home.Position) < 1.5,
		Hunger:      snap.Hunger,
		HungerKnown: snap.HungerKnown,
		HasFood:     skills.FoodIn(snap.Inventory) != "",
		CanAskFood:  now.Sub(b.lastAsk) > 5*time.Minute,
		Drops:       len(skills.Drops(snap, 8)) > 0,
		HasPickaxe:  skills.BestTool(slots, "_pickaxe") != "",
		HasStone:    has("stone_pickaxe") || has("iron_pickaxe") || has("diamond_pickaxe") || has("netherite_pickaxe"),
		HasSword:    skills.BestTool(slots, "_sword") != "",
		PlanDue:     b.LLM != nil && b.PlanEvery > 0 && now.Sub(b.lastPlan) > b.PlanEvery,
		ExploreDue:  !snap.Night() || !(ok && (home.Note == skills.House || home.Note == skills.Shelter)),
		Blocked:     map[string]bool{},
	}
	if s.AtHome && home.Note == skills.Shelter && blocks {
		door := world.FeetPos(home.Position).Add(0, 1, 1)
		s.ShelterClosed = b.World.Class(door) == world.Solid
		s.ShelterOpen = b.World.Class(door) == world.Passable
	}
	for goal, until := range b.blocked {
		s.Blocked[goal] = now.Before(until)
	}
	var near world.Entity
	for _, e := range snap.Entities {
		if e.IsPlayer() && e.Name != "" && !b.greeted[e.Name] && snap.Position.HorizontalDistance(e.Position) < 8 {
			near, s.UngreetedNear = e, true
			break
		}
	}
	return s, near
}

func (b *Brain) routine(now time.Time, snap world.Snapshot) {
	s, near := b.situation(now, snap)
	choice, priority := Choose(s, b.Persona.Traits())
	switch choice {
	case OptPickaxe, OptHouse, OptSword, OptStoneTools:
		if now.Before(b.strollUntil) {
			choice = OptExplore
		}
	}
	if choice == OptExplore {
		priority = idlePriority
	}

	switch choice { // chat does not interrupt the current task
	case OptAskFood:
		b.lastAsk = now
		b.check(b.act.SendChat("Aku lapar dan belum punya makanan. Boleh dibantu?"))
		return
	case OptGreet:
		b.greeted[near.Name] = true
		_, known, err := b.Memory.Player(b.ctx, near.Name)
		b.check(err)
		display := strings.TrimLeft(near.Name, ".*")
		msg := "Halo " + display + "! Aku Aether."
		if known {
			msg = "Halo lagi, " + display + "!"
		}
		b.check(b.act.SendChat(msg))
		b.check(b.Memory.SeePlayer(b.ctx, near.Name, "", 0))
		return
	}
	resting := now.Before(b.restUntil) && priority < restFloor
	if choice == OptIdle || resting || b.current != nil && priority <= b.current.intent.Priority+10 {
		return
	}
	if choice == OptPlan {
		b.lastPlan = now
		b.queue("", "Tentukan satu tujuan pendek berikutnya sesuai kondisimu. reply dikosongkan.")
		return
	}
	actions, reason := plan(choice, snap)
	b.begin(Intent{Goal: choice, Reason: reason, Priority: priority, Actions: actions})
}

// plan turns a routine choice into actions.
func plan(choice string, snap world.Snapshot) ([]Action, string) {
	logs := skills.Count(snap.Inventory, crafting.IsLog)
	wood := func(want int, rest ...Action) []Action {
		if logs < want {
			return append([]Action{{Type: "gather", Target: "log", Count: want - logs}}, rest...)
		}
		return rest
	}
	craft := func(item string) Action { return Action{Type: "craft", Target: item, Count: 1} }
	switch choice {
	case OptEat:
		return []Action{{Type: "eat"}}, "lapar"
	case OptHunt:
		return []Action{{Type: "hunt", Count: 2}, {Type: "eat"}}, "makanan habis"
	case OptGoHome:
		return []Action{{Type: "go_to_location", Target: "home"}}, "malam tiba"
	case OptReseal, OptBuildShelter:
		return []Action{{Type: "build", Target: skills.Shelter}}, "butuh tempat aman untuk malam"
	case OptOpenShelter:
		return []Action{{Type: "open_shelter"}}, "sudah pagi"
	case OptCollect:
		return []Action{{Type: "collect"}}, "ada barang tergeletak"
	case OptHouse:
		return []Action{{Type: "build", Target: skills.House}}, "belum punya rumah"
	case OptPickaxe:
		return wood(3, craft("wooden_pickaxe")), "butuh pickaxe"
	case OptSword:
		return wood(2, craft("wooden_sword")), "butuh senjata"
	case OptStoneTools:
		return wood(1, Action{Type: "gather", Target: "stone", Count: 3}, craft("stone_pickaxe")), "upgrade alat"
	case OptMarkCamp:
		return []Action{{Type: "save_location", Target: "home"}}, "camp"
	}
	return []Action{{Type: "explore"}}, "ingin tahu daerah sekitar"
}
