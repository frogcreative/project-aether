package ai

import (
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/frogcreative/project-aether/internal/skills"
	"github.com/frogcreative/project-aether/internal/world"
)

// Common orders are answered without the LLM, so they are instant and work when it is down.
type quick int

const (
	quickNone quick = iota
	quickPosition
	quickStop
	quickFollow
)

var (
	stopWords     = regexp.MustCompile(`^\W*(?:(?:tolong|coba) )?(?:stop|berhenti|diam|diem)\b|\b(?:stop|berhenti) (?:follow|ikut|ngikut|dulu)|\b(?:diam|diem|tunggu) (?:di ?sini|di ?situ|dulu)\b|\bunfollow\b|\b(?:jangan|gak usah|ga usah|nggak usah|tidak usah) (?:ikut|ngikut|follow|ke ?sini)`)
	keepGoing     = regexp.MustCompile(`\bjangan (?:stop|berhenti|diam|diem)\b`)
	positionWords = regexp.MustCompile(`(?:k|c)oo?rdinat|\bcoords?\b|\bposisi(?:mu| kamu| lu| lo)\b|^\W*posisi\W*$|where are you|\b(?:kamu|lu|lo) di ?mana\b|\bdi ?mana (?:kamu|lu|lo)\b|^\W*di ?mana\W*$`)
	// Numbers or somebody else's place mean the message needs the LLM.
	otherPlace  = regexp.MustCompile(`[0-9]|rumah|home|mati|(?:k|c)oo?rdinat ?(?:ku|saya|aku|gw|gue)\b`)
	followWords = regexp.MustCompile(`\b(?:follow|ikut|ikuti|ikutin) (?:me|aku|saya|gw|gue)\b|\b(?:follow|ikut|ikuti|ikutin)(?: (?:dong|ya|yuk))?\W*$|\b(?:kesini|ke sini|kemari|come here)\b|^\W*sini\W*$|\bsini dong\b`)
)

// quickCommand reads a lower case message with the bot's name removed.
func quickCommand(text string) quick {
	switch {
	case stopWords.MatchString(text) && !keepGoing.MatchString(text):
		return quickStop
	case positionWords.MatchString(text) && !otherPlace.MatchString(text):
		return quickPosition
	case followWords.MatchString(text):
		return quickFollow
	}
	return quickNone
}

func (b *Brain) say(player, msg string) {
	msg = SafeChat(msg)
	if err := b.act.SendChat(msg); err != nil {
		b.check(err)
		return
	}
	b.lastSaid = msg
	b.check(b.Memory.AddLine(b.ctx, player, "assistant", msg))
}

func (b *Brain) where(snap world.Snapshot) string {
	p := world.FeetPos(snap.Position)
	return fmt.Sprintf("X %d, Y %d, Z %d", p.X, p.Y, p.Z)
}

// obey carries out a quick command and reports whether the message was one.
func (b *Brain) obey(player string, cmd quick) bool {
	snap := b.World.Snapshot()
	switch cmd {
	case quickPosition:
		b.say(player, "Aku di koordinat "+b.where(snap)+".")
	case quickStop:
		b.abort("cancelled", "diminta "+player)
		b.walker.Stop()
		b.restUntil = time.Now().Add(time.Minute)
		b.say(player, "Oke, aku diam dulu.")
	case quickFollow:
		if b.respawner.Dead() {
			b.say(player, "Bentar, aku lagi respawn.")
			return true
		}
		b.restUntil = time.Time{}
		delete(b.blocked, "follow_player")
		started := b.begin(Intent{Goal: "follow_player", Reason: "diminta " + player, Priority: playerPriority,
			Actions: []Action{{Type: "follow_player", Target: player}}, from: player})
		_, visible := skills.FindPlayer(snap.Entities, player)
		switch {
		case !started:
			b.say(player, "Bentar, aku lagi menghadapi bahaya.")
		case visible:
			b.say(player, "Oke, aku ikut kamu.")
		default:
			b.say(player, "Aku belum lihat kamu. Aku di "+b.where(snap)+", mendekat ya.")
		}
	default:
		return false
	}
	return true
}

var selfTargets = map[string]bool{
	"": true, "player": true, "pemain": true, "user": true, "speaker": true,
	"me": true, "aku": true, "saya": true, "gw": true, "gue": true,
}

// aimAtSpeaker replaces placeholder targets such as "player" with the speaker's name.
func aimAtSpeaker(in *Intent, speaker string) {
	for i, a := range in.Actions {
		if (a.Type == "follow_player" || a.Type == "look_at") && selfTargets[strings.ToLower(strings.TrimSpace(a.Target))] {
			in.Actions[i].Target = speaker
		}
	}
}
