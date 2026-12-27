package memory

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/frogcreative/project-aether/internal/world"
)

func TestPersistsAcrossRestart(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "a.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SeePlayer(ctx, "Sean", "1", 10); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveLocation(ctx, Location{Name: "home", Position: world.Vec3{X: 4}}); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	p, ok, err := s.Player(ctx, "Sean")
	if err != nil || !ok || p.AvgChars != 10 {
		t.Fatalf("player=%+v ok=%v err=%v", p, ok, err)
	}
	l, ok, err := s.Location(ctx, "home")
	if err != nil || !ok || l.Position.X != 4 {
		t.Fatalf("location=%+v ok=%v err=%v", l, ok, err)
	}
}
