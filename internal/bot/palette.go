package bot

import (
	"bytes"
	"compress/gzip"
	"fmt"
	"os"

	"github.com/sandertv/gophertunnel/minecraft/nbt"

	"github.com/frogcreative/project-aether/internal/world"
)

// LoadBlockStates reads a block palette: Geyser's block_palette.*.nbt (gzipped big endian
// with a "blocks" list) or canonical_block_states.nbt (consecutive network NBT compounds).
func LoadBlockStates(path string) ([]world.BlockState, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(data) > 2 && data[0] == 0x1f && data[1] == 0x8b {
		return geyserPalette(data)
	}
	r := bytes.NewReader(data)
	var out []world.BlockState
	for r.Len() > 0 {
		var m map[string]any
		// A new decoder per entry keeps within the per-decoder byte limit.
		if err := nbt.NewDecoderWithEncoding(r, nbt.NetworkLittleEndian).Decode(&m); err != nil {
			return nil, fmt.Errorf("block state ke-%d: %w", len(out), err)
		}
		state, ok := blockState(m)
		if !ok {
			return nil, fmt.Errorf("block state ke-%d tanpa nama", len(out))
		}
		out = append(out, state)
	}
	return out, nil
}

func blockState(m map[string]any) (world.BlockState, bool) {
	name, ok := m["name"].(string)
	props, _ := m["states"].(map[string]any)
	return world.BlockState{Name: name, Props: props}, ok
}

func geyserPalette(data []byte) ([]world.BlockState, error) {
	gz, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	defer gz.Close()
	var root map[string]any
	if err := nbt.NewDecoderWithEncoding(gz, nbt.BigEndian).Decode(&root); err != nil {
		return nil, fmt.Errorf("palet Geyser: %w", err)
	}
	list, ok := root["blocks"].([]any)
	if !ok {
		return nil, fmt.Errorf("palet Geyser: daftar blocks tidak ada")
	}
	out := make([]world.BlockState, 0, len(list))
	for i, v := range list {
		m, _ := v.(map[string]any)
		state, ok := blockState(m)
		if !ok {
			return nil, fmt.Errorf("palet Geyser: blok ke-%d tanpa nama", i)
		}
		out = append(out, state)
	}
	return out, nil
}
