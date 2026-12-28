package bot

import (
	"errors"
	"time"

	"github.com/sandertv/gophertunnel/minecraft/protocol"

	"github.com/frogcreative/project-aether/internal/crafting"
)

// Crafting follows what a player does: fill the grid, then take the result.
// This works on Geyser, which replays the actions as clicks on the Java server.

// The Java server needs a moment to compute the result after the grid is filled.
const resultDelay = 300 * time.Millisecond

type craftJob struct {
	recipe  crafting.Recipe
	raw     rawRecipe
	grid    map[byte]protocol.ItemInstance // UI slot to contents
	req     int32
	taking  bool
	readyAt time.Time
	err     error
}

func gridSlot(container byte, slot byte, stackID int32) protocol.StackRequestSlotInfo {
	return protocol.StackRequestSlotInfo{
		Container: protocol.FullContainerName{ContainerID: container}, Slot: slot, StackNetworkID: stackID,
	}
}

// Craft starts one craft. The inventory or a crafting table must be open.
func (c *client) Craft(r crafting.Recipe) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	raw, ok := c.raw[r.ID]
	if !ok {
		return errors.New("resep tidak dikenal")
	}
	if !c.window.open {
		return errors.New("inventory belum terbuka")
	}
	side, base := 2, 28 // UI slots of the 2x2 grid
	if c.window.kind == protocol.ContainerTypeWorkbench {
		side, base = 3, 32
	}
	id := c.nextIDLocked()
	job := &craftJob{recipe: r, raw: raw, grid: map[byte]protocol.ItemInstance{}, req: id}
	after := c.inv
	var actions []protocol.StackRequestAction
	apply := map[int]protocol.ItemInstance{}
	placed := 0
	for i, cell := range raw.cells {
		ing, ok := ingredient(cell)
		if !ok {
			continue
		}
		row, col := placed/side, placed%side
		if raw.width > 0 {
			row, col = i/raw.width, i%raw.width
		}
		placed++
		if row >= side || col >= side {
			return errors.New("resep butuh crafting table")
		}
		slot := -1
		for j, it := range after {
			if it.Stack.Count > 0 && int(it.Stack.Count) >= ing.Count && crafting.Matches(ing, c.names[it.Stack.NetworkID]) {
				slot = j
				break
			}
		}
		if slot < 0 {
			return errors.New("bahan tidak cukup untuk " + r.Output)
		}
		ui := byte(base + row*side + col)
		a := &protocol.PlaceStackRequestAction{}
		a.Count = byte(ing.Count)
		a.Source = c.slotInfoLocked(slot)
		a.Destination = gridSlot(protocol.ContainerCraftingInput, ui, 0)
		actions = append(actions, a)

		content := after[slot]
		content.Stack.Count = uint16(ing.Count)
		content.StackNetworkID = id // replaced by the server's ID in its response
		job.grid[ui] = content
		after[slot].Stack.Count -= uint16(ing.Count)
		if after[slot].Stack.Count == 0 {
			after[slot] = protocol.ItemInstance{}
		}
		apply[slot] = after[slot]
	}
	c.craft = job
	return c.sendLocked(id, actions, apply)
}

// takeLocked crafts from the filled grid and moves the result into the inventory.
func (c *client) takeLocked(job *craftJob) error {
	out := job.raw.output
	dest := -1
	if stackable(job.recipe.Output) {
		for i, it := range c.inv {
			if it.Stack.NetworkID == out.NetworkID && it.Stack.MetadataValue == out.MetadataValue &&
				it.Stack.Count > 0 && int(it.Stack.Count)+int(out.Count) <= maxStack {
				dest = i
				break
			}
		}
	}
	for i := 0; dest < 0 && i < len(c.inv); i++ {
		if c.inv[i].Stack.Count == 0 {
			dest = i
		}
	}
	if dest < 0 {
		return errors.New("inventory penuh")
	}
	id := c.nextIDLocked()
	actions := []protocol.StackRequestAction{
		&protocol.CraftRecipeStackRequestAction{RecipeNetworkID: job.recipe.ID, NumberOfCrafts: 1},
		&protocol.CraftResultsDeprecatedStackRequestAction{
			ResultItems: []protocol.StackRequestItem{{
				Identifier: job.recipe.Output, MetadataValue: out.MetadataValue,
				BlockRuntimeID: out.BlockRuntimeID, Count: out.Count, NBTData: out.NBTData,
			}},
			TimesCrafted: 1,
		},
	}
	for ui, content := range job.grid {
		a := &protocol.ConsumeStackRequestAction{}
		a.Count = byte(content.Stack.Count)
		a.Source = gridSlot(protocol.ContainerCraftingInput, ui, content.StackNetworkID)
		actions = append(actions, a)
	}
	place := &protocol.PlaceStackRequestAction{}
	place.Count = byte(out.Count)
	place.Source = gridSlot(protocol.ContainerCreatedOutput, createdOutputSlot, id)
	place.Destination = c.slotInfoLocked(dest)
	actions = append(actions, place)

	result := protocol.ItemInstance{StackNetworkID: c.inv[dest].StackNetworkID, Stack: out}
	result.Stack.Count += c.inv[dest].Stack.Count
	job.req, job.taking = id, true
	return c.sendLocked(id, actions, map[int]protocol.ItemInstance{dest: result})
}

// CraftStatus advances the current craft and reports when it has finished.
func (c *client) CraftStatus() (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	job := c.craft
	if job == nil {
		return true, nil
	}
	if r, ok := c.pending[job.req]; ok && job.err == nil {
		if time.Since(r.sent) <= requestTimeout {
			return false, nil
		}
		delete(c.pending, job.req)
		job.err = errors.New("server tidak menjawab permintaan crafting")
	}
	switch {
	case job.err != nil:
		c.craft = nil
		return true, job.err
	case job.taking:
		c.craft = nil
		return true, nil
	case job.readyAt.IsZero():
		job.readyAt = time.Now().Add(resultDelay)
		return false, nil
	case time.Now().Before(job.readyAt):
		return false, nil
	}
	if err := c.takeLocked(job); err != nil {
		c.craft = nil
		return true, err
	}
	return false, nil
}

