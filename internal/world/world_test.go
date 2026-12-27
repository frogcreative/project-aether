package world

import "testing"

func TestInventoryAndEntities(t *testing.T) {
	s := New()
	s.SetItemNames(map[int32]string{5: "minecraft:apple"})
	s.SetSlot(0, 5, 3)
	s.SetSlot(1, 5, 2)
	s.UpsertEntity(Entity{RuntimeID: 2, UniqueID: -9, Type: "minecraft:zombie"})
	snap := s.Snapshot()
	if snap.Inventory["minecraft:apple"] != 5 || !snap.Entities[0].IsHostile() {
		t.Fatalf("snapshot=%+v", snap)
	}
	s.RemoveEntity(-9)
	s.SetSlot(0, 0, 0)
	snap = s.Snapshot()
	if len(snap.Entities) != 0 || snap.Inventory["minecraft:apple"] != 2 {
		t.Fatalf("snapshot=%+v", snap)
	}
}
