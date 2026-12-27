package world

import "testing"

func TestPortalClasses(t *testing.T) {
	if Classify("minecraft:portal") != Passable {
		t.Fatal("nether portal must be passable")
	}
	if Classify("minecraft:end_portal") != Solid {
		t.Fatal("end portal must stay blocked")
	}
}
