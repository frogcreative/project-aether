package ai

import "testing"

func TestQuickCommand(t *testing.T) {
	for text, want := range map[string]quick{
		"kamu dikordinat berapa": quickPosition,
		"koordinat?":             quickPosition,
		"kamu dimana":            quickPosition,
		"follow me":              quickFollow,
		"ikutin gw dong":         quickFollow,
		", sini!":                quickFollow,
		"stop":                   quickStop,
		"diam di sini":           quickStop,
		"jangan ikut":            quickStop,
		"kenapa kamu diam aja":   quickNone,
		"jangan diam aja":        quickNone,
		"pergi ke koordinat 1 2": quickNone,
		"di sini ada apa":        quickNone,
	} {
		if got := quickCommand(text); got != want {
			t.Errorf("%q: got %d, want %d", text, got, want)
		}
	}
}

func TestPlaceholderTargetBecomesSpeaker(t *testing.T) {
	in := &Intent{Actions: []Action{{Type: "follow_player", Target: "player"}, {Type: "follow_player", Target: "Budi"}}}
	aimAtSpeaker(in, "Steve")
	if in.Actions[0].Target != "Steve" || in.Actions[1].Target != "Budi" {
		t.Fatal(in.Actions)
	}
}
