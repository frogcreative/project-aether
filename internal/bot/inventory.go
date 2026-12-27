package bot

import (
	"fmt"
	"strings"
	"time"

	"github.com/sandertv/gophertunnel/minecraft/protocol"
	"github.com/sandertv/gophertunnel/minecraft/protocol/packet"

	"github.com/frogcreative/project-aether/internal/crafting"
)

const (
	requestTimeout    = 5 * time.Second
	createdOutputSlot = 50
	maxStack          = 64
)

type request struct {
	apply map[int]protocol.ItemInstance // slots as they will be when accepted
	sent  time.Time
}

type rawRecipe struct {
	cells  []protocol.ItemDescriptorCount // row major for shaped recipes
	width  int
	output protocol.ItemStack
}

func (c *client) setSlotLocked(slot int, it protocol.ItemInstance) {
	if slot < 0 || slot >= len(c.inv) {
		return
	}
	c.inv[slot] = it
	c.world.SetSlot(uint32(slot), it.Stack.NetworkID, int(it.Stack.Count))
}

func (c *client) slotsLocked() []crafting.Slot {
	var out []crafting.Slot
	for i, it := range c.inv {
		if it.Stack.NetworkID != 0 && it.Stack.Count > 0 {
			out = append(out, crafting.Slot{Index: i, Name: c.names[it.Stack.NetworkID], Count: int(it.Stack.Count)})
		}
	}
	return out
}

func (c *client) Slots() []crafting.Slot {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.slotsLocked()
}

// waitingLocked reports whether a request is still unanswered.
func (c *client) waitingLocked(id int32) bool {
	r, ok := c.pending[id]
	if ok && time.Since(r.sent) > requestTimeout {
		delete(c.pending, id)
		return false
	}
	return ok
}

func (c *client) nextIDLocked() int32 {
	c.reqID -= 2 // client request IDs are negative and odd
	return c.reqID
}

func (c *client) sendLocked(id int32, actions []protocol.StackRequestAction, apply map[int]protocol.ItemInstance) error {
	c.pending[id] = &request{apply: apply, sent: time.Now()}
	return c.conn.WritePacket(&packet.ItemStackRequest{
		Requests: []protocol.ItemStackRequest{{RequestID: id, Actions: actions}},
	})
}

func (c *client) slotInfoLocked(slot int) protocol.StackRequestSlotInfo {
	return protocol.StackRequestSlotInfo{
		Container:      protocol.FullContainerName{ContainerID: protocol.ContainerCombinedHotBarAndInventory},
		Slot:           byte(slot),
		StackNetworkID: c.inv[slot].StackNetworkID,
	}
}

// Equip puts the named item in hand. It returns false while a move is in flight.
func (c *client) Equip(name string) (bool, error) {
	if name == "" {
		return true, nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.waitingLocked(c.moveReq) {
		return false, nil
	}
	slot := -1
	for _, s := range c.slotsLocked() {
		if s.Name == name {
			slot = s.Index
			break
		}
	}
	if slot < 0 {
		return false, fmt.Errorf("tidak punya %s", name)
	}
	if slot >= 9 {
		if !c.window.open {
			c.moveOpen = true
			return false, c.openInventoryLocked()
		}
		dest := 8
		for i := 0; i < 9; i++ {
			if c.inv[i].Stack.Count == 0 {
				dest = i
				break
			}
		}
		src, dst := c.slotInfoLocked(slot), c.slotInfoLocked(dest)
		var action protocol.StackRequestAction
		if c.inv[dest].Stack.Count == 0 {
			a := &protocol.PlaceStackRequestAction{}
			a.Count, a.Source, a.Destination = byte(c.inv[slot].Stack.Count), src, dst
			action = a
		} else {
			action = &protocol.SwapStackRequestAction{Source: src, Destination: dst}
		}
		c.moveReq = c.nextIDLocked()
		return false, c.sendLocked(c.moveReq, []protocol.StackRequestAction{action},
			map[int]protocol.ItemInstance{dest: c.inv[slot], slot: c.inv[dest]})
	}
	if c.moveOpen && c.window.open {
		w := c.window
		c.window, c.moveOpen, c.openSent = window{}, false, time.Time{}
		if err := c.conn.WritePacket(&packet.ContainerClose{WindowID: w.id, ContainerType: w.kind}); err != nil {
			return false, err
		}
	}
	if c.held == slot {
		return true, nil
	}
	c.held = slot
	return true, c.conn.WritePacket(&packet.MobEquipment{
		EntityRuntimeID: c.world.RuntimeID(),
		NewItem:         c.inv[slot],
		InventorySlot:   byte(slot),
		HotBarSlot:      byte(slot),
		WindowID:        0,
	})
}

func (c *client) Recipes() []crafting.Recipe {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.recipes
}

func stackable(name string) bool {
	for _, s := range []string{"_pickaxe", "_axe", "_sword", "_shovel", "_hoe", "_helmet", "_chestplate", "_leggings", "_boots"} {
		if strings.HasSuffix(name, s) {
			return false
		}
	}
	return true
}

func (c *client) onStackResponse(p *packet.ItemStackResponse) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, r := range p.Responses {
		req, ok := c.pending[r.RequestID]
		if !ok {
			continue
		}
		delete(c.pending, r.RequestID)
		job := c.craft
		if r.Status != protocol.ItemStackResponseStatusOK {
			err := fmt.Errorf("server menolak perubahan inventory (status %d)", r.Status)
			c.log.Error("%v", err)
			if job != nil && job.req == r.RequestID {
				job.err = err
			}
			continue
		}
		for slot, it := range req.apply {
			c.setSlotLocked(slot, it)
		}
		for _, info := range r.ContainerInfo {
			switch info.Container.ContainerID {
			case protocol.ContainerCombinedHotBarAndInventory, protocol.ContainerHotBar, protocol.ContainerInventory:
				for _, s := range info.SlotInfo {
					if int(s.Slot) >= len(c.inv) {
						continue
					}
					it := c.inv[s.Slot]
					it.StackNetworkID, it.Stack.Count = s.StackNetworkID, uint16(s.Count)
					if s.Count == 0 {
						it = protocol.ItemInstance{}
					}
					c.setSlotLocked(int(s.Slot), it)
				}
			case protocol.ContainerCraftingInput:
				if job == nil {
					continue
				}
				for _, s := range info.SlotInfo {
					if cell, ok := job.grid[s.Slot]; ok {
						cell.StackNetworkID = s.StackNetworkID
						job.grid[s.Slot] = cell
					}
				}
			}
		}
	}
}

func ingredient(in protocol.ItemDescriptorCount) (crafting.Ingredient, bool) {
	ing := crafting.Ingredient{Count: int(in.Count)}
	switch d := in.Descriptor.(type) {
	case *protocol.DefaultItemDescriptor:
		ing.Name = d.Name
	case *protocol.ItemTagItemDescriptor:
		ing.Tag = d.Tag
	default:
		return ing, false
	}
	return ing, ing.Count > 0
}

func ingredients(input []protocol.ItemDescriptorCount) ([]crafting.Ingredient, int, bool) {
	var out []crafting.Ingredient
	total := 0
	for _, in := range input {
		if _, empty := in.Descriptor.(*protocol.InvalidItemDescriptor); empty {
			continue // empty grid cell
		}
		ing, ok := ingredient(in)
		if !ok {
			return nil, 0, false
		}
		total += ing.Count
		merged := false
		for i := range out {
			if out[i].Name == ing.Name && out[i].Tag == ing.Tag {
				out[i].Count += ing.Count
				merged = true
				break
			}
		}
		if !merged {
			out = append(out, ing)
		}
	}
	return out, total, total > 0
}

// addRecipeLocked keeps the grid layout; width 0 means shapeless.
func (c *client) addRecipeLocked(id uint32, block string, input []protocol.ItemDescriptorCount, output []protocol.ItemStack, width, height int) {
	if block != "crafting_table" || len(output) != 1 {
		return
	}
	name := c.names[output[0].NetworkID]
	in, total, ok := ingredients(input)
	if name == "" || !ok {
		return
	}
	c.recipes = append(c.recipes, crafting.Recipe{
		ID: id, Inputs: in, Output: name, Count: int(output[0].Count), Large: width > 2 || height > 2 || total > 4,
	})
	c.raw[id] = rawRecipe{cells: input, width: width, output: output[0]}
}

func (c *client) onCraftingData(p *packet.CraftingData) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if p.ClearRecipes {
		c.recipes, c.raw = nil, map[uint32]rawRecipe{}
	}
	for _, r := range p.ShapedRecipes {
		c.addRecipeLocked(r.RecipeNetworkID, r.Block, r.Input, r.Output, int(r.Width), int(r.Height))
	}
	for _, r := range p.ShapelessRecipes {
		c.addRecipeLocked(r.RecipeNetworkID, r.Block, r.Input, r.Output, 0, 0)
	}
}
