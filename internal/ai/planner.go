package ai

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strings"

	"github.com/frogcreative/project-aether/internal/skills"
	"github.com/frogcreative/project-aether/internal/world"
)

type Action struct {
	Type   string   `json:"type"`
	Target string   `json:"target,omitempty"`
	X      *float32 `json:"x,omitempty"`
	Y      *float32 `json:"y,omitempty"`
	Z      *float32 `json:"z,omitempty"`
	Count  int      `json:"count,omitempty"`

	entity uint64 // set by the brain for attacks, never by the model
}

type Intent struct {
	Goal     string   `json:"goal"`
	Reason   string   `json:"reason"`
	Priority int      `json:"priority"`
	Actions  []Action `json:"actions"`

	from string // the player who asked, never set by the model
}

type Response struct {
	Reply  string  `json:"reply"`
	Intent *Intent `json:"intent"`
}

const (
	maxActions  = 5
	maxDistance = 256
	maxReply    = 200
)

// Only these actions have a real implementation.
var supported = map[string]bool{
	"walk_to": true, "follow_player": true, "explore": true, "go_to_location": true,
	"save_location": true, "look_at": true, "wait": true, "gather": true, "collect": true,
	"hunt": true, "eat": true, "craft": true, "build": true,
}

var itemName = regexp.MustCompile(`^[a-z0-9_:]{1,48}$`)

var ErrUnsupported = errors.New("kemampuan belum tersedia")

// ParseResponse extracts the JSON object from model output.
func ParseResponse(raw string) (Response, error) {
	var r Response
	start, end := strings.Index(raw, "{"), strings.LastIndex(raw, "}")
	if start < 0 || end < start {
		return r, errors.New("respons LLM bukan JSON")
	}
	if err := json.Unmarshal([]byte(raw[start:end+1]), &r); err != nil {
		return r, fmt.Errorf("respons LLM tidak valid: %w", err)
	}
	return r, nil
}

// Validate rejects anything the executor must not run. origin is the bot position.
func Validate(in *Intent, origin world.Vec3) error {
	in.Goal = clip(strings.TrimSpace(in.Goal), 64)
	in.Reason = clip(in.Reason, 200)
	if in.Goal == "" || len(in.Actions) == 0 || len(in.Actions) > maxActions {
		return errors.New("intent kosong atau terlalu banyak aksi")
	}
	in.Priority = max(0, min(90, in.Priority)) // 90+ is reserved for survival
	for i, a := range in.Actions {
		in.Actions[i].Count = max(1, min(32, a.Count))
		if !supported[a.Type] {
			return fmt.Errorf("%w: %s", ErrUnsupported, clip(a.Type, 40))
		}
		switch a.Type {
		case "gather":
			if !skills.ValidResource(a.Target) {
				return fmt.Errorf("%w: mengumpulkan %s", ErrUnsupported, clip(a.Target, 40))
			}
		case "craft":
			if !itemName.MatchString(a.Target) {
				return errors.New("nama item tidak valid")
			}
		case "build":
			if a.Target != skills.House && a.Target != skills.Shelter {
				return errors.New("build hanya house atau shelter")
			}
		case "walk_to":
			if a.X == nil || a.Z == nil {
				return errors.New("walk_to butuh x dan z")
			}
			p := world.Vec3{X: *a.X, Z: *a.Z}
			d := float64(origin.HorizontalDistance(p))
			if math.IsNaN(d) || d > maxDistance {
				return errors.New("tujuan terlalu jauh atau tidak valid")
			}
		case "follow_player", "look_at", "go_to_location", "save_location":
			if strings.TrimSpace(a.Target) == "" {
				return fmt.Errorf("%s butuh target", a.Type)
			}
		}
	}
	return nil
}

func clip(s string, n int) string {
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}

// SafeChat removes line breaks and leading slashes, so chat can never run a command.
func SafeChat(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	s = strings.TrimLeft(s, "/ ")
	return clip(s, maxReply)
}
