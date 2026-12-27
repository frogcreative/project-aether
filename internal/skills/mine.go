package skills

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/navigation"
	"github.com/frogcreative/project-aether/internal/world"
)

var tiers = []struct {
	name  string
	speed float64
}{{"netherite", 9}, {"diamond", 8}, {"iron", 6}, {"stone", 4}, {"golden", 12}, {"wooden", 2}}

// BestTool returns the best carried item of a kind such as "_axe", or "".
func BestTool(slots []crafting.Slot, suffix string) string {
	if suffix == "" {
		return ""
	}
	for _, t := range tiers {
		want := "minecraft:" + t.name + suffix
		for _, s := range slots {
			if s.Name == want {
				return want
			}
		}
	}
	return ""
}

// hardness returns the hardness, preferred tool and whether the tool is needed for a drop.
func hardness(block string) (float64, string, bool) {
	n := strings.TrimPrefix(block, "minecraft:")
	switch {
	case crafting.IsLog(block), strings.HasSuffix(n, "_planks"):
		return 2, "_axe", false
	case n == "crafting_table":
		return 2.5, "_axe", false
	case n == "stone":
		return 1.5, "_pickaxe", true
	case n == "cobblestone":
		return 2, "_pickaxe", true
	case strings.HasSuffix(n, "_ore"), strings.Contains(n, "deepslate"):
		return 3, "_pickaxe", true
	case n == "grass_block", n == "gravel":
		return 0.6, "_shovel", false
	case n == "dirt", n == "sand":
		return 0.5, "_shovel", false
	case strings.HasSuffix(n, "leaves"):
		return 0.2, "", false
	}
	return 1.5, "", false
}

// BreakTicks estimates how long breaking takes, with a small safety margin.
func BreakTicks(block, tool string) int {
	h, suffix, needs := hardness(block)
	speed, correct := 1.0, suffix != "" && strings.HasSuffix(tool, suffix)
	if correct {
		for _, t := range tiers {
			if tool == "minecraft:"+t.name+suffix {
				speed = t.speed
			}
		}
	}
	penalty := 1.5
	if needs && !correct {
		penalty = 5
	}
	return int(math.Ceil(h*penalty/speed*20)) + 3
}

func faceToward(eye world.Vec3, b world.Pos) int {
	c := b.Center()
	dx, dy, dz := eye.X-c.X, eye.Y-c.Y, eye.Z-c.Z
	ax, ay, az := math.Abs(float64(dx)), math.Abs(float64(dy)), math.Abs(float64(dz))
	switch {
	case ay >= ax && ay >= az:
		if dy > 0 {
			return 1
		}
		return 0
	case ax >= az:
		if dx > 0 {
			return 5
		}
		return 4
	}
	if dz > 0 {
		return 3
	}
	return 2
}

// mine breaks one block that is already within reach.
type mine struct {
	pos   world.Pos
	ticks int
	need  int
}

func (m *mine) Step(e *Env) (bool, error) {
	switch e.World.Class(m.pos) {
	case world.Passable, world.Liquid:
		return true, nil
	case world.Unknown:
		return false, errors.New("blok tidak diketahui")
	}
	if m.ticks == 0 {
		name := e.World.Name(m.pos)
		_, suffix, _ := hardness(name)
		tool := BestTool(e.Body.Slots(), suffix)
		if ready, err := e.Body.Equip(tool); !ready || err != nil {
			return false, err
		}
		m.need = BreakTicks(name, tool)
	}
	e.In.LookAt(m.pos.Center())
	action := navigation.BreakContinue
	switch {
	case m.ticks == 0:
		action = navigation.BreakStart
	case m.ticks == m.need:
		action = navigation.BreakFinish
	case m.ticks > m.need+40:
		return false, fmt.Errorf("server menolak menghancurkan %s", e.World.Name(m.pos))
	}
	if m.ticks <= m.need {
		e.In.BlockActions = append(e.In.BlockActions,
			navigation.BlockAction{Action: action, Pos: m.pos, Face: faceToward(e.In.Position, m.pos)})
	}
	m.ticks++
	return false, nil
}

// Dig breaks a fixed list of blocks, for example to leave a shelter.
type Dig struct {
	Blocks []world.Pos
	cur    *mine
}

func (d *Dig) Step(e *Env) (bool, error) {
	if d.cur == nil {
		if len(d.Blocks) == 0 {
			return true, nil
		}
		d.cur = &mine{pos: d.Blocks[0]}
		d.Blocks = d.Blocks[1:]
	}
	done, err := d.cur.Step(e)
	if done {
		d.cur = nil
	}
	return false, err
}
