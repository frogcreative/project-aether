package ai

import (
	"math"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/navigation"
	"github.com/frogcreative/project-aether/internal/skills"
	"github.com/frogcreative/project-aether/internal/world"
)

const (
	auraReach    = 3.0 // blocks, what a normal player can hit
	auraHeight   = 2.5
	auraCooldown = 12 // ticks between hits, about one sword recharge
)

// Goals during which switching to a sword cannot spoil the work in hand.
var freeHands = map[string]bool{"defend": true, "flee_danger": true, "walk": true, "follow_player": true, "explore": true}

// fleeOnly lists mobs that are worse to stand and hit than to run from.
func fleeOnly(kind string) bool { return kind == "minecraft:creeper" || kind == "minecraft:warden" }

// auraTarget picks the nearest hostile mob within reach. Players are never picked.
func auraTarget(entities []world.Entity, eye world.Vec3) (world.Entity, bool) {
	var best world.Entity
	found, nearest := false, float32(auraReach)
	for _, e := range entities {
		if e.IsPlayer() || !e.IsHostile() || fleeOnly(e.Type) {
			continue
		}
		if math.Abs(float64(e.Position.Y-(eye.Y-world.EyeHeight))) > auraHeight {
			continue
		}
		if d := eye.HorizontalDistance(e.Position); d <= nearest {
			best, nearest, found = e, d, true
		}
	}
	return best, found
}

// aura hits hostile mobs in reach without interrupting the current task.
func (b *Brain) aura(snap world.Snapshot, in *navigation.Input) {
	if b.auraWait > 0 {
		b.auraWait--
		return
	}
	target, ok := auraTarget(snap.Entities, in.Position)
	// A defend task does its own hitting.
	if !ok || snap.GameMode == 1 || b.current != nil && b.current.intent.Goal == "defend" {
		return
	}
	if b.current == nil || freeHands[b.current.intent.Goal] {
		// Hotbar only: fetching from the backpack would open the inventory mid fight.
		var hotbar []crafting.Slot
		for _, slot := range b.act.Slots() {
			if slot.Index < 9 {
				hotbar = append(hotbar, slot)
			}
		}
		weapon := skills.BestTool(hotbar, "_sword")
		if weapon == "" {
			weapon = skills.BestTool(hotbar, "_axe")
		}
		if weapon != "" {
			if ready, err := b.act.Equip(weapon); !ready || err != nil {
				b.check(err)
				return
			}
		}
		if !in.Moving {
			aim := target.Position
			aim.Y += 0.6
			in.LookAt(aim)
		}
	}
	b.auraWait = auraCooldown
	b.check(b.act.Attack(target.RuntimeID))
}
