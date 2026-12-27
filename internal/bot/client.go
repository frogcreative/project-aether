// Package bot connects the brain to a Bedrock server.
package bot

import (
	"errors"
	"math"
	"sync"
	"time"

	"github.com/go-gl/mathgl/mgl32"
	"github.com/sandertv/gophertunnel/minecraft"
	"github.com/sandertv/gophertunnel/minecraft/protocol"
	"github.com/sandertv/gophertunnel/minecraft/protocol/packet"

	"github.com/frogcreative/project-aether/internal/crafting"
	"github.com/frogcreative/project-aether/internal/logx"
	"github.com/frogcreative/project-aether/internal/navigation"
	"github.com/frogcreative/project-aether/internal/world"
)

// client implements ai.Actuator. Conn writes are goroutine safe; mu guards the rest,
// which is shared by the packet reader and the brain.
type client struct {
	conn  *minecraft.Conn
	world *world.State
	log   *logx.Logger

	mu       sync.Mutex
	inv      [36]protocol.ItemInstance
	names    map[int32]string // item network ID to name
	held     int              // selected hotbar slot, -1 when not yet sent
	reqID    int32
	pending  map[int32]*request
	recipes  []crafting.Recipe
	raw      map[uint32]rawRecipe
	window   window
	craft    *craftJob
	moveReq  int32
	moveOpen bool      // the inventory was opened to move an item
	openSent time.Time // last "open inventory" request
	teleport bool

	ui         UIConfig
	joined     time.Time
	dialog     *openUI // form or menu waiting for an answer
	seen       map[string]int
	menuWindow byte // 0 when no server menu is open
	menuItems  map[int]protocol.ItemInstance
	menuQueued bool
	menuTitle  string

	chunks     int // reader goroutine only
	chunkWarn  bool
}

type window struct {
	open     bool
	id, kind byte
}

func newClient(conn *minecraft.Conn, w *world.State, log *logx.Logger, names map[int32]string) *client {
	return &client{
		conn: conn, world: w, log: log, names: names, held: -1, reqID: 1,
		pending: map[int32]*request{}, raw: map[uint32]rawRecipe{},
		joined: time.Now(), seen: map[string]int{},
	}
}

func (c *client) Name() string { return c.conn.IdentityData().DisplayName }

func (c *client) SendChat(msg string) error {
	id := c.conn.IdentityData()
	return c.conn.WritePacket(&packet.Text{
		TextType:   packet.TextTypeChat,
		SourceName: id.DisplayName,
		XUID:       id.XUID,
		Message:    msg,
	})
}

var breakActions = map[int]int32{
	navigation.BreakStart:    protocol.PlayerActionStartBreak,
	navigation.BreakContinue: protocol.PlayerActionContinueDestroyBlock,
	navigation.BreakFinish:   protocol.PlayerActionPredictDestroyBlock,
	navigation.BreakAbort:    protocol.PlayerActionAbortBreak,
}

func blockPos(p world.Pos) protocol.BlockPos {
	return protocol.BlockPos{int32(p.X), int32(p.Y), int32(p.Z)}
}

func (c *client) SendInput(in navigation.Input) error {
	flags := protocol.NewInputFlags(packet.InputFlagCount)
	var move mgl32.Vec2
	if in.Moving {
		move = mgl32.Vec2{0, 1}
		flags.Set(packet.InputFlagUp)
	}
	delta := mgl32.Vec3{in.Delta.X, in.Delta.Y, in.Delta.Z}
	if in.OnGround && !in.Jump {
		// Geyser reports "on ground" to Java only with this flag and a falling delta.
		flags.Set(packet.InputFlagVerticalCollision)
		delta[1] = -0.0784
	}
	if in.Jump {
		flags.Set(packet.InputFlagStartJumping)
		flags.Set(packet.InputFlagJumping)
	}
	c.mu.Lock()
	if c.teleport {
		flags.Set(packet.InputFlagHandledTeleport)
		c.teleport = false
	}
	c.mu.Unlock()

	rad := float64(in.Yaw) * math.Pi / 180
	pk := &packet.PlayerAuthInput{
		Pitch:              in.Pitch,
		Yaw:                in.Yaw,
		HeadYaw:            in.Yaw,
		InteractPitch:      in.Pitch,
		InteractYaw:        in.Yaw,
		Position:           mgl32.Vec3{in.Position.X, in.Position.Y, in.Position.Z},
		Delta:              delta,
		MoveVector:         move,
		AnalogueMoveVector: move,
		RawMoveVector:      move,
		CameraOrientation:  mgl32.Vec3{float32(-math.Sin(rad)), 0, float32(math.Cos(rad))},
		InputMode:          packet.InputModeMouse,
		PlayMode:           packet.PlayModeNormal,
		InteractionModel:   packet.InteractionModelCrosshair,
		Tick:               in.Tick,
	}
	if len(in.BlockActions) > 0 {
		actions := make([]protocol.PlayerBlockAction, len(in.BlockActions))
		for i, a := range in.BlockActions {
			actions[i] = protocol.PlayerBlockAction{Action: breakActions[a.Action], BlockPos: blockPos(a.Pos), Face: int32(a.Face)}
		}
		flags.Set(packet.InputFlagPerformBlockActions)
		pk.BlockActions = protocol.Option(actions)
	}
	pk.InputData = flags
	return c.conn.WritePacket(pk)
}

func (c *client) SendRespawnReady() error {
	return c.conn.WritePacket(&packet.Respawn{
		State:           packet.RespawnStateClientReadyToSpawn,
		EntityRuntimeID: c.world.RuntimeID(),
	})
}

func (c *client) SendRespawnAction() error {
	c.mu.Lock()
	c.held = -1
	c.mu.Unlock()
	return c.action(protocol.PlayerActionRespawn)
}

func (c *client) action(kind int32) error {
	return c.conn.WritePacket(&packet.PlayerAction{EntityRuntimeID: c.world.RuntimeID(), ActionType: kind})
}

// heldLocked returns the selected slot and item.
func (c *client) heldLocked() (int32, protocol.ItemInstance) {
	if c.held < 0 {
		return 0, c.inv[0]
	}
	return int32(c.held), c.inv[c.held]
}

var faceOffsets = [6]mgl32.Vec3{{0.5, 0, 0.5}, {0.5, 1, 0.5}, {0.5, 0.5, 0}, {0.5, 0.5, 1}, {0, 0.5, 0.5}, {1, 0.5, 0.5}}

func (c *client) useItem(kind uint32, pos protocol.BlockPos, face int32, clicked mgl32.Vec3, rid uint32) error {
	eye := c.world.Position()
	c.mu.Lock()
	slot, held := c.heldLocked()
	c.mu.Unlock()
	return c.conn.WritePacket(&packet.InventoryTransaction{
		TransactionData: &protocol.UseItemTransactionData{
			ActionType:       kind,
			TriggerType:      protocol.TriggerTypePlayerInput,
			BlockPosition:    pos,
			BlockFace:        face,
			HotBarSlot:       slot,
			HeldItem:         held,
			Position:         mgl32.Vec3{eye.X, eye.Y, eye.Z},
			ClickedPosition:  clicked,
			BlockRuntimeID:   rid,
			ClientPrediction: protocol.ClientPredictionSuccess,
		},
	})
}

func (c *client) Place(against world.Pos, face int) error {
	rid, ok := c.world.RuntimeIDAt(against)
	if !ok || face < 0 || face > 5 {
		return errors.New("blok tumpuan tidak diketahui")
	}
	return c.useItem(protocol.UseItemActionClickBlock, blockPos(against), int32(face), faceOffsets[face], rid)
}

func (c *client) Interact(pos world.Pos) error { return c.Place(pos, 1) }

func (c *client) Use() error {
	return c.useItem(protocol.UseItemActionClickAir, protocol.BlockPos{}, -1, mgl32.Vec3{}, 0)
}

func (c *client) Attack(runtimeID uint64) error {
	eye := c.world.Position()
	c.mu.Lock()
	slot, held := c.heldLocked()
	c.mu.Unlock()
	return c.conn.WritePacket(&packet.InventoryTransaction{
		TransactionData: &protocol.UseItemOnEntityTransactionData{
			TargetEntityRuntimeID: runtimeID,
			ActionType:            protocol.UseItemOnEntityActionAttack,
			HotBarSlot:            slot,
			HeldItem:              held,
			Position:              mgl32.Vec3{eye.X, eye.Y, eye.Z},
		},
	})
}

func (c *client) ContainerOpen() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.window.open
}

// OpenInventory asks for the player inventory, as a real client does before using it.
func (c *client) OpenInventory() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.openInventoryLocked()
}

func (c *client) openInventoryLocked() error {
	if c.window.open || time.Since(c.openSent) < time.Second {
		return nil
	}
	c.openSent = time.Now()
	return c.conn.WritePacket(&packet.Interact{
		ActionType:              packet.InteractActionOpenInventory,
		TargetEntityRuntimeID:   c.world.RuntimeID(),
	})
}

func (c *client) CloseContainer() error {
	c.mu.Lock()
	w := c.window
	c.window, c.moveOpen = window{}, false
	if w.open {
		c.openSent = time.Time{}
	}
	c.mu.Unlock()
	if !w.open {
		return nil
	}
	return c.conn.WritePacket(&packet.ContainerClose{WindowID: w.id, ContainerType: w.kind})
}
