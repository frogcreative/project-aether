package world

import "strings"

const maxEntities = 512

type Entity struct {
	RuntimeID uint64
	UniqueID  int64
	Type      string
	Name      string // set for players and dropped items
	Position  Vec3
}

func (e Entity) IsPlayer() bool { return e.Type == "minecraft:player" }

var hostile = map[string]bool{
	"zombie": true, "husk": true, "drowned": true, "zombie_villager_v2": true, "skeleton": true,
	"stray": true, "bogged": true, "creeper": true, "spider": true, "cave_spider": true,
	"witch": true, "slime": true, "phantom": true, "pillager": true, "vindicator": true,
	"ravager": true, "warden": true, "blaze": true, "ghast": true, "magma_cube": true,
	"silverfish": true, "endermite": true, "wither_skeleton": true, "evocation_illager": true,
	"vex": true, "guardian": true, "hoglin": true, "zoglin": true, "piglin_brute": true, "breeze": true,
}

func (e Entity) IsHostile() bool { return hostile[strings.TrimPrefix(e.Type, "minecraft:")] }

func (s *State) UpsertEntity(e Entity) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.d.entities[e.RuntimeID]; !ok && len(s.d.entities) >= maxEntities && !e.IsPlayer() {
		return
	}
	s.d.entities[e.RuntimeID] = e
	s.d.unique[e.UniqueID] = e.RuntimeID
}

func (s *State) RemoveRuntime(runtimeID uint64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e, ok := s.d.entities[runtimeID]; ok {
		delete(s.d.unique, e.UniqueID)
		delete(s.d.entities, runtimeID)
	}
}

func (s *State) MoveEntity(runtimeID uint64, pos Vec3) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e, ok := s.d.entities[runtimeID]; ok {
		e.Position = pos
		s.d.entities[runtimeID] = e
	}
}

// PatchEntity updates only the axes a delta packet carries.
func (s *State) PatchEntity(runtimeID uint64, x, y, z float32, hasX, hasY, hasZ bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.d.entities[runtimeID]
	if !ok {
		return
	}
	if hasX {
		e.Position.X = x
	}
	if hasY {
		e.Position.Y = y
	}
	if hasZ {
		e.Position.Z = z
	}
	s.d.entities[runtimeID] = e
}

func (s *State) RemoveEntity(uniqueID int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id, ok := s.d.unique[uniqueID]; ok {
		delete(s.d.entities, id)
		delete(s.d.unique, uniqueID)
	}
}
