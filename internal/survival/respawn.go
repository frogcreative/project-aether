// Package survival contains the death and respawn state machine.
package survival

import "time"

type Command int

const (
	None         Command = iota
	SendReady            // Respawn packet, state ClientReadyToSpawn
	SendAction           // PlayerAction respawn
	WarnNoAnswer         // the server has not confirmed; do not resend
)

type phase int

const (
	alive phase = iota
	requested
	actioned
)

const (
	readyTimeout   = 5 * time.Second
	confirmTimeout = 20 * time.Second
)

// Respawner sends each respawn packet at most once per death.
type Respawner struct {
	phase  phase
	since  time.Time
	warned bool
}

func (r *Respawner) Dead() bool { return r.phase != alive }

func (r *Respawner) Die(now time.Time) Command {
	if r.phase != alive {
		return None
	}
	r.phase, r.since, r.warned = requested, now, false
	return SendReady
}

func (r *Respawner) ServerReady(now time.Time) Command {
	if r.phase != requested {
		return None
	}
	r.phase, r.since = actioned, now
	return SendAction
}

func (r *Respawner) Tick(now time.Time) Command {
	switch {
	case r.phase == requested && now.Sub(r.since) >= readyTimeout:
		// Some server software never sends ReadyToSpawn.
		return r.ServerReady(now)
	case r.phase == actioned && !r.warned && now.Sub(r.since) >= confirmTimeout:
		r.warned = true
		return WarnNoAnswer
	}
	return None
}

// Health reports true when positive health confirms the respawn.
func (r *Respawner) Health(h float32) bool {
	if r.phase == alive || h <= 0 {
		return false
	}
	r.phase = alive
	return true
}
