package world

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
)

// DecodeSubChunk reads one network encoded sub chunk. y is nil when the data carries no index.
// Only the first storage layer is kept; the second holds water logging.
// sub is nil when the section has no layers, meaning all air.
func DecodeSubChunk(r *bytes.Reader) (y *int, sub *SubChunk, err error) {
	version, err := r.ReadByte()
	if err != nil {
		return nil, nil, err
	}
	layers := byte(1)
	switch version {
	case 1:
	case 8, 9:
		if layers, err = r.ReadByte(); err != nil {
			return nil, nil, err
		}
		if version == 9 {
			b, err := r.ReadByte()
			if err != nil {
				return nil, nil, err
			}
			v := int(int8(b))
			y = &v
		}
	default:
		return nil, nil, fmt.Errorf("versi sub chunk %d tidak dikenal", version)
	}
	for l := 0; l < int(layers); l++ {
		storage, err := decodeStorage(r)
		if err != nil {
			return nil, nil, err
		}
		if l == 0 {
			sub = storage
		}
	}
	return y, sub, nil
}

func decodeStorage(r *bytes.Reader) (*SubChunk, error) {
	header, err := r.ReadByte()
	if err != nil {
		return nil, err
	}
	bits := int(header >> 1)
	if header&1 == 0 {
		return nil, errors.New("palet disk tidak didukung")
	}
	switch bits {
	case 0, 1, 2, 3, 4, 5, 6, 8, 16:
	default:
		return nil, fmt.Errorf("bits per blok tidak valid: %d", bits)
	}
	var words []uint32
	perWord := 0
	if bits > 0 {
		perWord = 32 / bits
		words = make([]uint32, (4096+perWord-1)/perWord)
		if err := binary.Read(r, binary.LittleEndian, words); err != nil {
			return nil, err
		}
	}
	count := int64(1)
	if bits > 0 {
		if count, err = binary.ReadVarint(r); err != nil {
			return nil, err
		}
	}
	if count <= 0 || count > 4096 {
		return nil, fmt.Errorf("ukuran palet tidak valid: %d", count)
	}
	sub := &SubChunk{Palette: make([]uint32, count)}
	for i := range sub.Palette {
		v, err := binary.ReadVarint(r)
		if err != nil {
			return nil, err
		}
		sub.Palette[i] = uint32(int32(v))
	}
	if bits > 0 {
		sub.Index = new([4096]uint16)
		mask := uint32(1)<<bits - 1
		for i := range sub.Index {
			v := words[i/perWord] >> ((i % perWord) * bits) & mask
			if int(v) >= len(sub.Palette) {
				return nil, errors.New("indeks palet di luar batas")
			}
			sub.Index[i] = uint16(v)
		}
	}
	return sub, nil
}
