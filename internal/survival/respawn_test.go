package survival

import (
	"testing"
	"time"
)

func TestRespawnSendsOnce(t *testing.T) {
	var r Respawner
	now := time.Now()
	if r.Die(now) != SendReady || r.Die(now) != None {
		t.Fatal("ready must be sent once")
	}
	if r.ServerReady(now) != SendAction || r.ServerReady(now) != None {
		t.Fatal("action must be sent once")
	}
	if r.Tick(now.Add(time.Minute)) != WarnNoAnswer || r.Tick(now.Add(2*time.Minute)) != None {
		t.Fatal("warn once, never resend")
	}
	if !r.Health(20) || r.Dead() {
		t.Fatal("should be alive")
	}
}
