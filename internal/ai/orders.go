package ai

import (
	"time"

	"github.com/frogcreative/project-aether/internal/world"
)

// Above routine goals and player requests, below fleeing and fighting.
const operatorPriority = 89

// OrderWalk queues a destination from the terminal; the brain goroutine picks it up.
func (b *Brain) OrderWalk(dest world.Vec3) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.walkTo = &dest
}

func (b *Brain) takeWalk() *world.Vec3 {
	b.mu.Lock()
	defer b.mu.Unlock()
	dest := b.walkTo
	b.walkTo = nil
	return dest
}

func (b *Brain) walkOrdered(dest world.Vec3) {
	b.restUntil = time.Time{}
	x, z := dest.X, dest.Z
	started := b.begin(Intent{Goal: "walk", Reason: "perintah /walk", Priority: operatorPriority,
		Actions: []Action{{Type: "walk_to", X: &x, Z: &z}}})
	if !started {
		b.Log.Error("/walk ditolak: bot sedang menghadapi bahaya")
	}
}
