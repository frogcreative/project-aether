package bot

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/go-gl/mathgl/mgl32"
	"github.com/sandertv/gophertunnel/minecraft/protocol"
	"github.com/sandertv/gophertunnel/minecraft/protocol/packet"

	"github.com/frogcreative/project-aether/internal/ai"
	"github.com/frogcreative/project-aether/internal/ui"
	"github.com/frogcreative/project-aether/internal/world"
)

var (
	colourCodes = regexp.MustCompile(`§.`)
	rawChat     = regexp.MustCompile(`^(?:\[[^\]]*\]\s*)*<([^>]{1,32})>\s*(.+)$`)
	whisperChat = regexp.MustCompile(`^([.*]?\w{1,20}) whispers to you: (.+)$`)
	namedChat   = regexp.MustCompile(`^(?:\[[^\]]*\]\s*)*([.*]?\w{1,20})\s*[:»]\s+(.+)$`)
)

func vec(v mgl32.Vec3) world.Vec3 { return world.Vec3{X: v[0], Y: v[1], Z: v[2]} }

func pos(p protocol.BlockPos) world.Pos { return world.Pos{X: int(p[0]), Y: int(p[1]), Z: int(p[2])} }

// parseChat finds the sender. The "Name: text" form is trusted only for a visible player,
// so that server notices are not mistaken for chat.
func (c *client) parseChat(line string) (string, string, bool) {
	if m := rawChat.FindStringSubmatch(line); m != nil {
		return strings.TrimSpace(m[1]), m[2], true
	}
	if m := namedChat.FindStringSubmatch(line); m != nil {
		for _, e := range c.world.Snapshot().Entities {
			if e.IsPlayer() && strings.EqualFold(e.Name, m[1]) {
				return m[1], m[2], true
			}
		}
	}
	return "", "", false
}

func (c *client) handle(pk packet.Packet, events chan<- ai.Event) error {
	self := c.world.RuntimeID()
	emit := func(ev ai.Event) {
		select {
		case events <- ev:
		default:
			c.log.Error("antrean event penuh, event dilewati")
		}
	}
	switch p := pk.(type) {
	case *packet.Text:
		ev := ai.Event{Kind: ai.EventChat, XUID: p.XUID, Message: colourCodes.ReplaceAllString(p.Message, "")}
		switch p.TextType {
		case packet.TextTypeChat, packet.TextTypeWhisper:
			ev.Source = colourCodes.ReplaceAllString(p.SourceName, "")
			ev.Whisper = p.TextType == packet.TextTypeWhisper
		case packet.TextTypeRaw, packet.TextTypeSystem:
		default:
			return nil
		}
		// Java servers (through Geyser) often put the sender inside the message.
		if m := whisperChat.FindStringSubmatch(ev.Message); ev.Source == "" && m != nil {
			ev.Source, ev.Message, ev.Whisper = m[1], m[2], true
		}
		if ev.Source == "" {
			source, message, ok := c.parseChat(ev.Message)
			if !ok {
				return nil
			}
			ev.Source, ev.Message = source, message
		}
		emit(ev)
	case *packet.UpdateAttributes:
		if p.EntityRuntimeID != self {
			return nil
		}
		for _, a := range p.Attributes {
			switch a.Name {
			case "minecraft:health":
				c.world.SetHealth(a.Value)
			case "minecraft:player.hunger":
				c.world.SetHunger(a.Value)
			}
		}
	case *packet.SetHealth:
		c.world.SetHealth(float32(p.Health))
	case *packet.Respawn:
		if p.State == packet.RespawnStateReadyToSpawn {
			c.world.SetPosition(vec(p.Position))
			emit(ai.Event{Kind: ai.EventRespawnReady})
		}
	case *packet.DeathInfo:
		emit(ai.Event{Kind: ai.EventDeathInfo, Message: strings.TrimSpace(p.Cause + " " + strings.Join(p.Messages, " "))})
	case *packet.MovePlayer:
		if p.EntityRuntimeID == self {
			c.world.SetPosition(vec(p.Position))
			if p.Mode == packet.MoveModeTeleport {
				c.mu.Lock()
				c.teleport = true
				c.mu.Unlock()
			}
		} else {
			c.world.MoveEntity(p.EntityRuntimeID, vec(p.Position))
		}
	case *packet.CorrectPlayerMovePrediction:
		c.world.SetPosition(vec(p.Position))
	case *packet.MoveActorAbsolute:
		c.world.MoveEntity(p.EntityRuntimeID, vec(p.Position))
	case *packet.AddPlayer:
		c.world.UpsertEntity(world.Entity{
			RuntimeID: p.EntityRuntimeID, UniqueID: p.AbilityData.EntityUniqueID,
			Type: "minecraft:player", Name: colourCodes.ReplaceAllString(p.Username, ""), Position: vec(p.Position),
		})
	case *packet.AddActor:
		c.world.UpsertEntity(world.Entity{
			RuntimeID: p.EntityRuntimeID, UniqueID: p.EntityUniqueID, Type: p.EntityType, Position: vec(p.Position),
		})
	case *packet.RemoveActor:
		c.world.RemoveEntity(p.EntityUniqueID)
	case *packet.SetTime:
		c.world.SetTime(int64(p.Time))
	case *packet.MobEffect:
		if p.EntityRuntimeID == self {
			c.world.SetEffect(p.EffectType, p.Amplifier, p.Operation != packet.MobEffectRemove)
		}
	case *packet.InventoryContent:
		for i, it := range p.Content {
			c.onMenuItem(p.WindowID, i, it)
		}
		if p.WindowID == protocol.WindowIDInventory {
			c.mu.Lock()
			for i, it := range p.Content {
				c.setSlotLocked(i, it)
			}
			c.mu.Unlock()
		}
	case *packet.InventorySlot:
		c.onMenuItem(p.WindowID, int(p.Slot), p.NewItem)
		if p.WindowID == protocol.WindowIDInventory {
			c.mu.Lock()
			c.setSlotLocked(int(p.Slot), p.NewItem)
			c.mu.Unlock()
		}
	case *packet.ItemStackResponse:
		c.onStackResponse(p)
	case *packet.CraftingData:
		c.onCraftingData(p)
	case *packet.ContainerOpen:
		c.mu.Lock()
		c.window = window{open: true, id: p.WindowID, kind: p.ContainerType}
		c.mu.Unlock()
		// The bot never opens chests itself, so a plain container is a server menu.
		if p.ContainerType == protocol.ContainerTypeContainer && p.WindowID != 0 {
			c.onMenuOpen(p.WindowID)
		}
	case *packet.ContainerClose:
		c.menuClosed(p.WindowID)
		c.mu.Lock()
		if p.ServerSide || p.WindowID == c.window.id {
			c.window = window{}
		}
		c.mu.Unlock()
		if p.ServerSide {
			return c.conn.WritePacket(&packet.ContainerClose{WindowID: p.WindowID, ContainerType: p.ContainerType})
		}
	case *packet.LevelChunk:
		return c.onLevelChunk(p)
	case *packet.SubChunk:
		c.onSubChunk(p)
	case *packet.UpdateBlock:
		if p.Layer == 0 {
			c.world.SetBlock(pos(p.Position), p.NewBlockRuntimeID)
		}
	case *packet.UpdateSubChunkBlocks:
		for _, e := range p.Blocks {
			c.world.SetBlock(pos(e.BlockPos), e.BlockRuntimeID)
		}
	case *packet.AddItemActor:
		c.mu.Lock()
		name := c.names[p.Item.Stack.NetworkID]
		c.mu.Unlock()
		c.world.UpsertEntity(world.Entity{
			RuntimeID: p.EntityRuntimeID, UniqueID: p.EntityUniqueID, Type: "minecraft:item", Name: name, Position: vec(p.Position),
		})
	case *packet.TakeItemActor:
		c.world.RemoveRuntime(p.ItemEntityRuntimeID)
	case *packet.MoveActorDelta:
		x, hasX := p.PositionX.Value()
		y, hasY := p.PositionY.Value()
		z, hasZ := p.PositionZ.Value()
		c.world.PatchEntity(p.EntityRuntimeID, x, y, z, hasX, hasY, hasZ)
	case *packet.ChangeDimension:
		c.world.SetDimension(p.Dimension)
		c.world.SetPosition(vec(p.Position))
		return c.action(protocol.PlayerActionDimensionChangeDone)
	case *packet.NetworkStackLatency:
		if p.NeedsResponse {
			// Real clients scale the stamp up when echoing it, and Geyser expects that.
			return c.conn.WritePacket(&packet.NetworkStackLatency{Timestamp: p.Timestamp * 1_000_000})
		}
	case *packet.ModalFormRequest:
		return c.onForm(p)
	case *packet.ClientBoundCloseForm:
		c.mu.Lock()
		if c.dialog != nil && !c.dialog.menu {
			c.dialog = nil
		}
		c.mu.Unlock()
	case *packet.BlockActorData:
		// Geyser names a virtual chest through its block entity.
		if title, ok := p.NBTData["CustomName"].(string); ok {
			c.mu.Lock()
			c.menuTitle = ui.Plain(title)
			c.mu.Unlock()
		}
	case *packet.Disconnect:
		return fmt.Errorf("diputus server: %s", p.Message)
	}
	return nil
}
