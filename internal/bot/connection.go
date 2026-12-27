package bot

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/sandertv/gophertunnel/minecraft"
	"github.com/sandertv/gophertunnel/minecraft/protocol/packet"
	"golang.org/x/oauth2"

	"github.com/frogcreative/project-aether/internal/ai"
	"github.com/frogcreative/project-aether/internal/logx"
	"github.com/frogcreative/project-aether/internal/world"
)

const maxReconnects = 10

// Manager owns the connection lifecycle, including reconnects.
type Manager struct {
	Server    string
	TokenPath string
	States    []world.BlockState // empty disables block perception
	UI        UIConfig
	Brain     *ai.Brain
	World     *world.State
	Log       *logx.Logger

	mu     sync.Mutex
	state  string
	cancel context.CancelFunc
	done   chan struct{}
	client *client
	source oauth2.TokenSource // used only by the loop goroutine
}

func (m *Manager) State() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.state == "" {
		return "Disconnected"
	}
	return m.state
}

func (m *Manager) setState(s string, c *client) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.state, m.client = s, c
}

// Chat sends an operator message.
func (m *Manager) Chat(msg string) error {
	m.mu.Lock()
	c := m.client
	m.mu.Unlock()
	if c == nil {
		return errors.New("belum terhubung")
	}
	return c.SendChat(ai.SafeChat(msg))
}

func (m *Manager) connected() (*client, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.client == nil {
		return nil, errors.New("belum terhubung")
	}
	return m.client, nil
}

// ShowUI describes the pending form or menu.
func (m *Manager) ShowUI() string {
	c, err := m.connected()
	if err != nil {
		return err.Error()
	}
	if d := c.current(); d != nil {
		return describe(d.form)
	}
	return "Tidak ada UI yang menunggu."
}

func (m *Manager) ClickUI(n int) error {
	c, err := m.connected()
	if err != nil {
		return err
	}
	return c.click(n)
}

func (m *Manager) SubmitUI(values string) error {
	c, err := m.connected()
	if err != nil {
		return err
	}
	return c.submit(values)
}

func (m *Manager) CloseUI() error {
	c, err := m.connected()
	if err != nil {
		return err
	}
	c.dismiss(c.current())
	return nil
}

func (m *Manager) Connect(parent context.Context) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.cancel != nil {
		return errors.New("sudah terhubung atau sedang menyambung")
	}
	ctx, cancel := context.WithCancel(parent)
	m.cancel, m.done = cancel, make(chan struct{})
	go m.loop(ctx, cancel, m.done)
	return nil
}

func (m *Manager) Disconnect() {
	m.mu.Lock()
	cancel, done := m.cancel, m.done
	m.mu.Unlock()
	if cancel != nil {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			// The Microsoft device-code poll cannot be cancelled.
			m.Log.Error("login masih menunggu; disconnect selesai di belakang layar")
		}
	}
}

func (m *Manager) loop(ctx context.Context, cancel context.CancelFunc, done chan struct{}) {
	defer func() {
		cancel()
		m.mu.Lock()
		m.cancel, m.client, m.state = nil, nil, "Disconnected"
		m.mu.Unlock()
		close(done)
		m.Log.Info("Disconnected.")
	}()
	delay := 5 * time.Second
	for failures := 0; failures < maxReconnects; failures++ {
		started := time.Now()
		err := m.session(ctx)
		if ctx.Err() != nil {
			return
		}
		m.Log.Error("koneksi: %v", err)
		if time.Since(started) > time.Minute {
			failures, delay = 0, 5*time.Second
		}
		m.setState("Reconnecting", nil)
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		delay = min(delay*2, time.Minute)
	}
	m.Log.Error("berhenti setelah %d percobaan gagal", maxReconnects)
}

func (m *Manager) session(ctx context.Context) error {
	m.setState("Connecting", nil)
	if m.source == nil {
		src, err := login(m.TokenPath)
		if err != nil {
			return err
		}
		m.source = src
	}
	dialCtx, cancelDial := context.WithTimeout(ctx, 2*time.Minute)
	defer cancelDial()
	conn, err := minecraft.Dialer{TokenSource: m.source}.DialContext(dialCtx, "raknet", m.Server)
	if err != nil {
		return fmt.Errorf("dial: %w", err)
	}
	defer conn.Close()
	if err := conn.DoSpawnContext(dialCtx); err != nil {
		return fmt.Errorf("spawn: %w", err)
	}

	gd := conn.GameData()
	m.World.Reset()
	m.World.Init(gd.EntityRuntimeID, vec(gd.PlayerPosition), gd.Yaw, gd.Dimension, gd.PlayerGameMode, gd.Time, gd.WorldName)
	names := make(map[int32]string, len(gd.Items))
	for _, it := range gd.Items {
		names[int32(it.RuntimeID)] = it.Name
	}
	m.World.SetItemNames(names)
	if len(m.States) > 0 {
		custom := make([]world.CustomBlock, 0, len(gd.CustomBlocks))
		for _, b := range gd.CustomBlocks {
			custom = append(custom, world.CustomBlock{Name: b.Name, States: world.StateCount(b.Properties)})
		}
		states := m.States
		if !gd.UseBlockNetworkIDHashes {
			states = world.WithCustom(states, custom)
		}
		m.World.SetPalette(world.NewPalette(states, gd.UseBlockNetworkIDHashes))
		m.Log.Info("Palet blok: %d state (%d tambahan server), hashed=%t, custom block=%d",
			len(states), len(states)-len(m.States), gd.UseBlockNetworkIDHashes, len(custom))
	}

	c := newClient(conn, m.World, m.Log, names)
	c.ui = m.UI
	if err := conn.WritePacket(&packet.RequestChunkRadius{ChunkRadius: requestRadius, MaxChunkRadius: requestRadius}); err != nil {
		return fmt.Errorf("minta chunk: %w", err)
	}
	m.setState("Connected", c)
	m.Log.Info("Connected to Minecraft server.")
	m.Log.Info("World perception initialized.")

	sctx, cancel := context.WithCancel(ctx)
	defer cancel()
	// Closing the connection unblocks ReadPacket.
	stop := context.AfterFunc(sctx, func() { _ = conn.Close() })
	defer stop()

	events := make(chan ai.Event, 128)
	errs := make(chan error, 2)
	go func() {
		for {
			pk, err := conn.ReadPacket()
			if err == nil {
				err = c.handle(pk, events)
			}
			if err != nil {
				errs <- err
				return
			}
		}
	}()
	go func() { errs <- m.Brain.Run(sctx, events, c) }()

	err = <-errs
	cancel()
	_ = conn.Close()
	<-errs
	return err
}
