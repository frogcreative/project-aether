package world

import "testing"

func TestCustomBlocksShiftSequentialIDs(t *testing.T) {
	base := WithCustom(nil, []CustomBlock{{Name: "minecraft:air", States: 1}})
	got := WithCustom(base, []CustomBlock{{Name: "test:skull", States: 3}, {Name: "minecraft:air", States: 1}})
	if len(got) != 4 {
		t.Fatal(got)
	}
	for i := 1; i < len(got); i++ {
		if nameHash(got[i-1].Name) > nameHash(got[i].Name) {
			t.Fatal("not sorted", got)
		}
	}
	definition := map[string]any{"properties": []any{
		map[string]any{"enum": []any{1, 2}}, map[string]any{"enum": []any{1, 2, 3}},
	}}
	if n := StateCount(definition); n != 6 {
		t.Fatal(n)
	}
}
