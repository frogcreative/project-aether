package world

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func TestDecodeSubChunkAndLookup(t *testing.T) {
	// version 9, one layer, y=4, 1 bit per block, palette {air=0, stone=1}
	data := []byte{9, 1, 4, 1<<1 | 1}
	words := make([]uint32, 128)
	i := offset(1, 2, 3)
	words[i/32] |= 1 << (i % 32)
	for _, w := range words {
		data = binary.LittleEndian.AppendUint32(data, w)
	}
	data = binary.AppendVarint(data, 2)
	data = binary.AppendVarint(data, 0)
	data = binary.AppendVarint(data, 1)

	y, sub, err := DecodeSubChunk(bytes.NewReader(data))
	if err != nil || y == nil || *y != 4 {
		t.Fatal(y, err)
	}
	s := New()
	s.SetPalette(NewPalette([]BlockState{{Name: "minecraft:air"}, {Name: "minecraft:stone"}}, false))
	s.SetSubChunk(0, *y, 0, sub)
	p := Pos{1, 66, 3}
	if s.Class(p) != Solid || s.Class(p.Add(1, 0, 0)) != Passable || s.Class(Pos{99, 0, 0}) != Unknown {
		t.Fatal("classification")
	}
	found := s.FindBlocks(Pos{0, 66, 0}, 8, func(n string) bool { return n == "minecraft:stone" }, 5)
	if len(found) != 1 || found[0] != p {
		t.Fatal(found)
	}
}
