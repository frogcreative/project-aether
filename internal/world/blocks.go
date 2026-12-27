package world

import (
	"math"
	"sort"
	"strings"
)

const EyeHeight = 1.62

// Pos is a block position.
type Pos struct{ X, Y, Z int }

func (p Pos) Add(x, y, z int) Pos { return Pos{p.X + x, p.Y + y, p.Z + z} }

func (p Pos) Center() Vec3 {
	return Vec3{X: float32(p.X) + 0.5, Y: float32(p.Y) + 0.5, Z: float32(p.Z) + 0.5}
}

func floor(v float32) int { return int(math.Floor(float64(v))) }

// BlockAt returns the block containing a point.
func BlockAt(v Vec3) Pos { return Pos{floor(v.X), floor(v.Y), floor(v.Z)} }

// FeetPos returns the block the feet are in, for a player eye position.
func FeetPos(eye Vec3) Pos { return Pos{floor(eye.X), floor(eye.Y - EyeHeight + 0.05), floor(eye.Z)} }

type Class int

const (
	Unknown Class = iota // chunk not loaded or no palette
	Passable
	Solid
	Liquid
	Hazard
)

var passableNames = map[string]bool{
	"air": true, "short_grass": true, "tall_grass": true, "fern": true, "large_fern": true,
	"deadbush": true, "dead_bush": true, "snow_layer": true, "torch": true, "vine": true,
	"dandelion": true, "poppy": true, "blue_orchid": true, "allium": true, "azure_bluet": true,
	"red_tulip": true, "orange_tulip": true, "white_tulip": true, "pink_tulip": true,
	"oxeye_daisy": true, "cornflower": true, "lily_of_the_valley": true, "sunflower": true,
	"lilac": true, "rose_bush": true, "peony": true, "brown_mushroom": true, "red_mushroom": true,
	"wheat": true, "carrots": true, "potatoes": true, "beetroot": true, "reeds": true,
	"seagrass": true, "leaf_litter": true, "bush": true, "firefly_bush": true, "wildflowers": true,
	"short_dry_grass": true, "tall_dry_grass": true, "pink_petals": true, "torchflower": true,
	"open_eyeblossom": true, "closed_eyeblossom": true, "rail": true, "golden_rail": true,
	"detector_rail": true, "activator_rail": true, "redstone_wire": true, "trip_wire": true,
	"lever": true, "pumpkin_stem": true, "melon_stem": true,
	"portal": true, // nether portal, no collision; end portals stay blocked because they teleport at once
}

var hazardNames = map[string]bool{
	"lava": true, "flowing_lava": true, "fire": true, "soul_fire": true, "cactus": true, "magma": true,
	"sweet_berry_bush": true, "powder_snow": true, "campfire": true, "soul_campfire": true,
}

// Classify maps a block name to how the bot may treat it.
func Classify(name string) Class {
	n := strings.TrimPrefix(name, "minecraft:")
	switch {
	case hazardNames[n]:
		return Hazard
	case n == "water" || n == "flowing_water":
		return Liquid
	case passableNames[n], strings.HasSuffix(n, "_sapling"), strings.HasSuffix(n, "_sign"),
		strings.HasSuffix(n, "_button"), strings.HasSuffix(n, "_carpet"), strings.HasSuffix(n, "_flower"),
		strings.HasSuffix(n, "pressure_plate"), strings.HasSuffix(n, "_torch"),
		strings.HasPrefix(n, "light_block"):
		return Passable
	}
	return Solid
}

// SubChunk is a 16x16x16 section. A nil Index means every block is Palette[0].
type SubChunk struct {
	Palette []uint32
	Index   *[4096]uint16
}

func offset(x, y, z int) int { return (x&15)<<8 | (z&15)<<4 | (y & 15) }

func (s *SubChunk) get(x, y, z int) uint32 {
	if s.Index == nil {
		return s.Palette[0]
	}
	return s.Palette[s.Index[offset(x, y, z)]]
}

func (s *SubChunk) set(x, y, z int, rid uint32) {
	i := -1
	for j, v := range s.Palette {
		if v == rid {
			i = j
			break
		}
	}
	if i < 0 {
		i = len(s.Palette)
		s.Palette = append(s.Palette, rid)
	}
	if s.Index == nil {
		if i == 0 {
			return
		}
		s.Index = new([4096]uint16)
	}
	s.Index[offset(x, y, z)] = uint16(i)
}

type column struct{ x, z int }

func (s *State) SetPalette(p *Palette) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.palette = p
}

// HasBlocks reports whether block perception is usable.
func (s *State) HasBlocks() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.d.palette != nil && len(s.d.chunks) > 0
}

// AirSubChunk returns a section filled with air for the current palette.
func (s *State) AirSubChunk() *SubChunk {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var air uint32
	if s.d.palette != nil {
		air = s.d.palette.air
	}
	return &SubChunk{Palette: []uint32{air}}
}

// Position returns the bot's eye position.
func (s *State) Position() Vec3 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.d.Position
}

// SetSubChunk stores a section; cy is the section index (block y >> 4).
func (s *State) SetSubChunk(cx, cy, cz int, sub *SubChunk) {
	s.mu.Lock()
	defer s.mu.Unlock()
	k := column{cx, cz}
	if s.d.chunks[k] == nil {
		s.d.chunks[k] = map[int]*SubChunk{}
	}
	s.d.chunks[k][cy] = sub
}

// Prune forgets columns further than radius chunks from the bot, to bound memory.
func (s *State) Prune(radius int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cx, cz := floor(s.d.Position.X)>>4, floor(s.d.Position.Z)>>4
	for k := range s.d.chunks {
		if max(k.x-cx, cx-k.x) > radius || max(k.z-cz, cz-k.z) > radius {
			delete(s.d.chunks, k)
		}
	}
}

func (s *State) sub(p Pos) *SubChunk { return s.d.chunks[column{p.X >> 4, p.Z >> 4}][p.Y>>4] }

func (s *State) SetBlock(p Pos, rid uint32) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if sub := s.sub(p); sub != nil {
		sub.set(p.X, p.Y, p.Z, rid)
	}
}

func (s *State) RuntimeIDAt(p Pos) (uint32, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if sub := s.sub(p); sub != nil {
		return sub.get(p.X, p.Y, p.Z), true
	}
	return 0, false
}

// Name returns the block name, or "" if unknown.
func (s *State) Name(p Pos) string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	sub := s.sub(p)
	if sub == nil || s.d.palette == nil {
		return ""
	}
	return s.d.palette.names[sub.get(p.X, p.Y, p.Z)]
}

func (s *State) Class(p Pos) Class {
	name := s.Name(p)
	if name == "" {
		return Unknown
	}
	return Classify(name)
}

// FindBlocks returns up to limit matching blocks around center, nearest first.
func (s *State) FindBlocks(center Pos, radius int, match func(string) bool, limit int) []Pos {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.d.palette == nil {
		return nil
	}
	var out []Pos
	for k, subs := range s.d.chunks {
		if k.x < (center.X-radius)>>4 || k.x > (center.X+radius)>>4 ||
			k.z < (center.Z-radius)>>4 || k.z > (center.Z+radius)>>4 {
			continue
		}
		for cy, sub := range subs {
			if cy < (center.Y-radius)>>4 || cy > (center.Y+radius)>>4 {
				continue
			}
			wanted := false
			for _, rid := range sub.Palette {
				wanted = wanted || match(s.d.palette.names[rid])
			}
			if !wanted {
				continue
			}
			for i := 0; i < 4096; i++ {
				x, y, z := k.x<<4|i>>8, cy<<4|i&15, k.z<<4|(i>>4)&15
				p := Pos{x, y, z}
				if max(x-center.X, center.X-x) <= radius && max(y-center.Y, center.Y-y) <= radius &&
					max(z-center.Z, center.Z-z) <= radius && match(s.d.palette.names[sub.get(x, y, z)]) {
					out = append(out, p)
				}
			}
		}
	}
	dist := func(p Pos) int {
		dx, dy, dz := p.X-center.X, p.Y-center.Y, p.Z-center.Z
		return dx*dx + dy*dy + dz*dz
	}
	sort.Slice(out, func(i, j int) bool { return dist(out[i]) < dist(out[j]) })
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}
