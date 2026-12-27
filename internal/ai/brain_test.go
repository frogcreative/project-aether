package ai

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/logx"
	"github.com/frogcreative/project-aether/internal/memory"
	"github.com/frogcreative/project-aether/internal/navigation"
	"github.com/frogcreative/project-aether/internal/personality"
	"github.com/frogcreative/project-aether/internal/world"
)

type fake struct{ ready, action, inputs int }

func (f *fake) Equip(string) (bool, error)  { return true, nil }
func (f *fake) Slots() []crafting.Slot      { return nil }
func (f *fake) Place(world.Pos, int) error  { return nil }
func (f *fake) Use() error                  { return nil }
func (f *fake) Attack(uint64) error         { return nil }
func (f *fake) Interact(world.Pos) error    { return nil }
func (f *fake) ContainerOpen() bool         { return false }
func (f *fake) OpenInventory() error        { return nil }
func (f *fake) UIPending() bool             { return false }
func (f *fake) CloseContainer() error       { return nil }
func (f *fake) Recipes() []crafting.Recipe  { return nil }
func (f *fake) Craft(crafting.Recipe) error { return nil }
func (f *fake) CraftStatus() (bool, error)  { return true, nil }

func (f *fake) Name() string                     { return "Aether" }
func (f *fake) SendChat(string) error            { return nil }
func (f *fake) SendInput(navigation.Input) error { f.inputs++; return nil }
func (f *fake) SendRespawnReady() error          { f.ready++; return nil }
func (f *fake) SendRespawnAction() error         { f.action++; return nil }

func TestDeathAndRespawnFlow(t *testing.T) {
	ctx := context.Background()
	store, err := memory.Open(filepath.Join(t.TempDir(), "a.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	persona, err := personality.Load(ctx, store)
	if err != nil {
		t.Fatal(err)
	}
	w := world.New()
	b := &Brain{World: w, Memory: store, Persona: persona, Log: &logx.Logger{}}
	f := &fake{}
	b.start(ctx, f)

	step := func() {
		if err := b.tick(time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	w.SetHealth(0)
	step()
	step()
	b.handleEvent(Event{Kind: EventRespawnReady})
	b.handleEvent(Event{Kind: EventRespawnReady})
	if f.ready != 1 || f.action != 1 || f.inputs != 0 {
		t.Fatalf("%+v", f)
	}
	w.SetHealth(20)
	step()
	step()
	if f.inputs != 1 {
		t.Fatalf("brain did not resume: %+v", f)
	}
	deaths, err := store.Deaths(ctx, 0, 5)
	if err != nil || len(deaths) != 1 {
		t.Fatalf("deaths=%v err=%v", deaths, err)
	}
}

func TestIntentValidationAndChatSafety(t *testing.T) {
	r, err := ParseResponse(`x {"reply":"/op me","intent":{"goal":"wood","actions":[{"type":"find_resource"}]}} y`)
	if err != nil {
		t.Fatal(err)
	}
	if err := Validate(r.Intent, world.Vec3{}); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("err=%v", err)
	}
	if got := SafeChat(r.Reply); got != "op me" {
		t.Fatalf("got=%q", got)
	}
}
