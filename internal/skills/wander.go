package skills

import (
	"math"
	"math/rand/v2"

	"github.com/frogcreative/project-aether/internal/world"
)

// Ticks to wait after a blocked route, so the path finder does not run every tick.
const retryPause = 10

// Wander strolls in a drifting direction. A blocked route changes direction instead of failing.
type Wander struct {
	Ticks int // how long to stroll; zero means until the caller stops

	age, pause, left int
	heading          float64
	started          bool
	target           *world.Vec3
	mv               mover
}

func (w *Wander) Step(e *Env) (bool, error) {
	if w.age++; w.Ticks > 0 && w.age > w.Ticks {
		e.Nav.Stop()
		return true, nil
	}
	if w.pause > 0 {
		w.pause--
		return false, nil
	}
	if !w.started {
		w.heading, w.started = rand.Float64()*2*math.Pi, true
	}
	if w.target == nil {
		t, ok := w.pick(e)
		if !ok {
			w.turn()
			return false, nil
		}
		w.target, w.left, w.mv = &t, 200, mover{}
	}
	w.left--
	arrived, err := w.mv.to(e, near(*w.target, 1.5), *w.target)
	switch {
	case err != nil:
		w.turn()
	case arrived:
		w.target = nil
		w.heading += (rand.Float64() - 0.5) * math.Pi / 2
	case w.left <= 0:
		w.turn()
	}
	return false, nil
}

func (w *Wander) turn() {
	w.heading += math.Pi/2 + rand.Float64()*math.Pi
	w.target, w.pause, w.mv = nil, retryPause, mover{}
}

// pick chooses a point ahead, away from places where the bot has died.
func (w *Wander) pick(e *Env) (world.Vec3, bool) {
	dist := 8 + rand.Float64()*12
	p := e.In.Position
	p.X += float32(math.Cos(w.heading) * dist)
	p.Z += float32(math.Sin(w.heading) * dist)
	for _, d := range e.Avoid {
		if p.HorizontalDistance(d) < 12 {
			return world.Vec3{}, false
		}
	}
	return p, true
}
