package world

import "fmt"

// SetItemNames registers the item palette sent by the server.
func (s *State) SetItemNames(names map[int32]string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.d.itemNames = names
}

// SetSlot updates one slot of the main inventory. A zero ID or count empties it.
func (s *State) SetSlot(slot uint32, networkID int32, count int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if networkID == 0 || count <= 0 {
		delete(s.d.inventory, slot)
		return
	}
	name := s.d.itemNames[networkID]
	if name == "" {
		name = fmt.Sprintf("item#%d", networkID)
	}
	s.d.inventory[slot] = Item{Name: name, Count: count}
}
