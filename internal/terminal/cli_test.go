package terminal

import "testing"

func TestParseWalk(t *testing.T) {
	for _, arg := range []string{"100 64 -20", "100 -20", "100, 64, -20"} {
		p, ok := parseWalk(arg)
		if !ok || p.X != 100.5 || p.Z != -19.5 {
			t.Errorf("%q: %v %t", arg, p, ok)
		}
	}
	for _, arg := range []string{"", "100", "a b c", "1 2 3 4"} {
		if _, ok := parseWalk(arg); ok {
			t.Errorf("%q must be rejected", arg)
		}
	}
}
