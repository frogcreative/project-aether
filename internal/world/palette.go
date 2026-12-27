package world

import (
	"encoding/binary"
	"hash/fnv"
	"sort"
)

// BlockState is one entry of canonical_block_states.nbt.
type BlockState struct {
	Name  string
	Props map[string]any
}

// Palette maps network block IDs to names.
type Palette struct {
	names map[uint32]string
	air   uint32
}

// NewPalette indexes states by list position, or by state hash when the server uses hashed IDs.
func NewPalette(states []BlockState, hashed bool) *Palette {
	p := &Palette{names: make(map[uint32]string, len(states))}
	for i, s := range states {
		id := uint32(i)
		if hashed {
			id = stateHash(s)
		}
		p.names[id] = s.Name
		if s.Name == "minecraft:air" {
			p.air = id
		}
	}
	return p
}

func appendString(b []byte, s string) []byte {
	return append(binary.LittleEndian.AppendUint16(b, uint16(len(s))), s...)
}

// stateHash is FNV-1a 32 over the little endian NBT of {name, states}, keys sorted.
func stateHash(s BlockState) uint32 {
	if s.Name == "minecraft:unknown" {
		return 0xfffffffe
	}
	b := []byte{0x0a, 0, 0, 0x08}
	b = appendString(appendString(b, "name"), s.Name)
	b = appendString(append(b, 0x0a), "states")
	keys := make([]string, 0, len(s.Props))
	for k := range s.Props {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		switch v := s.Props[k].(type) {
		case uint8:
			b = append(appendString(append(b, 0x01), k), v)
		case bool:
			var x byte
			if v {
				x = 1
			}
			b = append(appendString(append(b, 0x01), k), x)
		case int32:
			b = binary.LittleEndian.AppendUint32(appendString(append(b, 0x03), k), uint32(v))
		case string:
			b = appendString(appendString(append(b, 0x08), k), v)
		}
	}
	b = append(b, 0, 0)
	h := fnv.New32a()
	_, _ = h.Write(b)
	return h.Sum32()
}

// Has reports whether the palette contains a block name.
func (p *Palette) Has(name string) bool {
	for _, n := range p.names {
		if n == name {
			return true
		}
	}
	return false
}
