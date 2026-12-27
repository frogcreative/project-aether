package world

import (
	"cmp"
	"hash/fnv"
	"reflect"
	"slices"
)

// CustomBlock is a server defined block and the number of states it adds.
type CustomBlock struct {
	Name   string
	States int
}

// StateCount multiplies the choices of every property in a custom block definition.
func StateCount(definition map[string]any) int {
	n := 1
	list := reflect.ValueOf(definition["properties"])
	if list.Kind() != reflect.Slice {
		return n
	}
	for i := range list.Len() {
		property, ok := list.Index(i).Interface().(map[string]any)
		if !ok {
			continue
		}
		enum := reflect.ValueOf(property["enum"])
		if (enum.Kind() == reflect.Slice || enum.Kind() == reflect.Array) && enum.Len() > 0 {
			n = min(n*enum.Len(), 65536)
		}
	}
	return n
}

func nameHash(name string) uint64 {
	h := fnv.New64()
	_, _ = h.Write([]byte(name))
	return h.Sum64()
}

// WithCustom inserts custom blocks where the client does. Sequential IDs follow the
// FNV-1 64 hash of the block name, so every extra block shifts the ones after it.
func WithCustom(states []BlockState, custom []CustomBlock) []BlockState {
	known := make(map[string]bool, len(states))
	for _, s := range states {
		known[s.Name] = true
	}
	out := slices.Clone(states)
	for _, c := range custom {
		if known[c.Name] {
			continue
		}
		known[c.Name] = true
		for range max(1, c.States) {
			out = append(out, BlockState{Name: c.Name})
		}
	}
	if len(out) == len(states) {
		return out
	}
	hashes := make(map[string]uint64, len(known))
	for name := range known {
		hashes[name] = nameHash(name)
	}
	slices.SortStableFunc(out, func(a, b BlockState) int { return cmp.Compare(hashes[a.Name], hashes[b.Name]) })
	return out
}
