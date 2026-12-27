package navigation

import (
	"math"

	"github.com/frogcreative/project-aether/internal/world"
)

const (
	speed      = 0.2158 // blocks per tick, walking
	checkTicks = 20
	maxStuck   = 3
)

type Status int

const (
	Idle Status = iota
	Moving
	Arrived
	Stuck
)

// Block breaking actions carried by player input.
const (
	BreakStart = iota
	BreakContinue
	BreakFinish
	BreakAbort
)

type BlockAction struct {
	Action int
	Pos    world.Pos
	Face   int
}

// Input is one tick of player input. Position is the eye position.
type Input struct {
	Position     world.Vec3
	Delta        world.Vec3
	Yaw          float32
	Pitch        float32
	Moving       bool
	Jump         bool
	OnGround     bool
	Tick         uint64
	BlockActions []BlockAction
}

// LookAt turns the input towards a point.
func (in *Input) LookAt(t world.Vec3) {
	dx, dy, dz := float64(t.X-in.Position.X), float64(t.Y-in.Position.Y), float64(t.Z-in.Position.Z)
	if math.Hypot(dx, dz) > 0.01 {
		in.Yaw = Yaw(in.Position, t)
	}
	in.Pitch = float32(-math.Atan2(dy, math.Hypot(dx, dz)) * 180 / math.Pi)
}

// Yaw returns the Bedrock yaw (0 faces +Z) looking from one point to another.
func Yaw(from, to world.Vec3) float32 {
	return float32(math.Atan2(float64(to.Z-from.Z), float64(to.X-from.X))*180/math.Pi - 90)
}

// Gravity lowers an idle player onto the ground. Some servers leave falling to the client.
func Gravity(g Grid, in *Input) {
	feet := world.FeetPos(in.Position)
	above := in.Position.Y - world.EyeHeight - float32(feet.Y)
	switch {
	case g.Class(feet.Add(0, -1, 0)) == world.Passable:
		in.Position.Y -= 0.4
		in.Delta.Y = -0.4
	case above > 0.02 && g.Class(feet) == world.Passable:
		d := min(float32(0.4), above)
		in.Position.Y -= d
		in.Delta.Y = -d
	}
}

// Grounded reports whether the player is standing. Unknown terrain counts as standing.
func Grounded(g Grid, in *Input) bool {
	if in.Delta.Y > 0 || in.Delta.Y < -0.1 {
		return false
	}
	feet := world.FeetPos(in.Position)
	switch g.Class(feet) {
	case world.Unknown, world.Solid: // solid here means a slab or similar
		return true
	}
	below := g.Class(feet.Add(0, -1, 0))
	return below == world.Unknown || below == world.Solid && in.Position.Y-world.EyeHeight-float32(feet.Y) < 0.05
}

type Walker struct {
	path  []world.Vec3 // eye positions
	i     int
	ticks int
	stuck int
	last  world.Vec3
}

// SetPath walks through the block positions.
func (w *Walker) SetPath(path []world.Pos) {
	points := make([]world.Vec3, len(path))
	for i, p := range path {
		points[i] = world.Vec3{X: float32(p.X) + 0.5, Y: float32(p.Y) + world.EyeHeight, Z: float32(p.Z) + 0.5}
	}
	w.SetPoints(points)
}

// SetPoints walks through raw eye positions, used when blocks are unknown.
func (w *Walker) SetPoints(points []world.Vec3) { *w = Walker{path: points} }

func (w *Walker) Stop()        { w.path = nil }
func (w *Walker) Active() bool { return w.i < len(w.path) }

// Step advances one tick and writes the movement into in.
func (w *Walker) Step(in *Input) Status {
	if !w.Active() {
		return Idle
	}
	pos := in.Position
	t := w.path[w.i]
	dist := pos.HorizontalDistance(t)
	dy := t.Y - pos.Y
	if dist < 0.2 && math.Abs(float64(dy)) < 0.2 {
		w.i++
		if !w.Active() {
			w.path = nil
			return Arrived
		}
		return Moving
	}
	if w.ticks == 0 {
		w.last = pos
	}
	w.ticks++
	if w.ticks > checkTicks {
		if pos.HorizontalDistance(w.last) < 0.5 && math.Abs(float64(pos.Y-w.last.Y)) < 0.5 {
			w.stuck++
		} else {
			w.stuck = 0
		}
		w.ticks = 0
		if w.stuck >= maxStuck {
			w.path = nil
			return Stuck
		}
	}
	move := min(float32(speed), dist)
	if dy > 0.1 {
		move = 0 // rise fully before moving over the edge, or the server sees a collision
	}
	if dist > 0.05 {
		in.Yaw = Yaw(pos, t)
		in.Pitch = 0
		in.Delta.X, in.Delta.Z = (t.X-pos.X)/dist*move, (t.Z-pos.Z)/dist*move
	}
	switch {
	case dy > 0.05:
		in.Delta.Y = min(dy, 0.3)
		in.Jump = dy > 0.5
	case dy < -0.05 && dist < 0.6:
		in.Delta.Y = max(dy, -0.4)
	}
	in.Position = world.Vec3{X: pos.X + in.Delta.X, Y: pos.Y + in.Delta.Y, Z: pos.Z + in.Delta.Z}
	in.Moving = true
	return Moving
}
