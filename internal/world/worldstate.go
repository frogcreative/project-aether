// Package world holds what the bot has actually learned from server packets.
package world

import (
	"math"
	"sort"
	"sync"
)

type Vec3 struct{ X, Y, Z float32 }

// HorizontalDistance ignores height.
func (v Vec3) HorizontalDistance(o Vec3) float32 {
	return float32(math.Hypot(float64(v.X-o.X), float64(v.Z-o.Z)))
}

type Item struct {
	Name  string
	Count int
}

// State is safe for concurrent use.
type State struct {
	mu sync.RWMutex
	d  data
}

type data struct {
	RuntimeID   uint64
	Position    Vec3
	PosRev      uint64 // counts positions set by the server
	Yaw, Pitch  float32
	Health      float32
	HealthKnown bool
	Hunger      float32
	HungerKnown bool
	Time        int64
	Dimension   int32
	GameMode    int32
	WorldName   string

	entities  map[uint64]Entity
	unique    map[int64]uint64
	inventory map[uint32]Item
	effects   map[int32]int32
	itemNames map[int32]string
	palette   *Palette
	chunks    map[column]map[int]*SubChunk
}

// Snapshot is an immutable copy used by the brain and the CLI.
type Snapshot struct {
	RuntimeID   uint64
	Position    Vec3
	PosRev      uint64
	Yaw, Pitch  float32
	Health      float32
	HealthKnown bool
	Hunger      float32
	HungerKnown bool
	Time        int64
	Dimension   int32
	GameMode    int32
	WorldName   string
	Entities    []Entity // nearest first
	Inventory   map[string]int
	Effects     map[int32]int32 // effect ID to amplifier
}

// Night reports whether hostile mobs can spawn on the surface of the overworld.
func (s Snapshot) Night() bool {
	t := s.Time % 24000
	return s.Dimension == 0 && t >= 13000 && t <= 23000
}

func New() *State {
	s := &State{}
	s.Reset()
	return s
}

// Reset clears everything, for a new session.
func (s *State) Reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d = data{
		entities:  map[uint64]Entity{},
		unique:    map[int64]uint64{},
		inventory: map[uint32]Item{},
		effects:   map[int32]int32{},
		itemNames: map[int32]string{},
		chunks:    map[column]map[int]*SubChunk{},
	}
}

func (s *State) Init(runtimeID uint64, pos Vec3, yaw float32, dim, mode int32, t int64, name string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.RuntimeID, s.d.Position, s.d.Yaw = runtimeID, pos, yaw
	s.d.Dimension, s.d.GameMode, s.d.Time, s.d.WorldName = dim, mode, t, name
}

func (s *State) RuntimeID() uint64 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.d.RuntimeID
}

// Commit stores the bot's own predicted pose, based on the snapshot with revision rev.
func (s *State) Commit(pos Vec3, yaw, pitch float32, rev uint64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.d.PosRev != rev {
		return false // the server moved us since the snapshot; do not overwrite it
	}
	s.d.Position, s.d.Yaw, s.d.Pitch = pos, yaw, pitch
	return true
}

func (s *State) SetPosition(pos Vec3) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.Position = pos
	s.d.PosRev++
}

func (s *State) SetHealth(h float32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.Health, s.d.HealthKnown = h, true
}

func (s *State) SetHunger(h float32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.Hunger, s.d.HungerKnown = h, true
}

func (s *State) SetTime(t int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.Time = t
}

func (s *State) SetDimension(dim int32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.Dimension = dim
	s.d.entities = map[uint64]Entity{}
	s.d.unique = map[int64]uint64{}
	s.d.chunks = map[column]map[int]*SubChunk{}
}

func (s *State) SetEffect(id, amplifier int32, active bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if active {
		s.d.effects[id] = amplifier
	} else {
		delete(s.d.effects, id)
	}
}

func (s *State) Snapshot() Snapshot {
	s.mu.RLock()
	defer s.mu.RUnlock()
	d := &s.d
	out := Snapshot{
		RuntimeID: d.RuntimeID, Position: d.Position, PosRev: d.PosRev, Yaw: d.Yaw, Pitch: d.Pitch,
		Health: d.Health, HealthKnown: d.HealthKnown, Hunger: d.Hunger, HungerKnown: d.HungerKnown,
		Time: d.Time, Dimension: d.Dimension, GameMode: d.GameMode, WorldName: d.WorldName,
		Inventory: map[string]int{}, Effects: map[int32]int32{},
	}
	for _, e := range d.entities {
		out.Entities = append(out.Entities, e)
	}
	sort.Slice(out.Entities, func(i, j int) bool {
		return d.Position.HorizontalDistance(out.Entities[i].Position) < d.Position.HorizontalDistance(out.Entities[j].Position)
	})
	for _, it := range d.inventory {
		out.Inventory[it.Name] += it.Count
	}
	for k, v := range d.effects {
		out.Effects[k] = v
	}
	return out
}
