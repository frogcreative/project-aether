// Package terminal is the interactive command line.
package terminal

import (
	"bufio"
	"context"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"

	"github.com/frogcreative/project-aether/internal/ai"
	"github.com/frogcreative/project-aether/internal/bot"
	"github.com/frogcreative/project-aether/internal/llm"
	"github.com/frogcreative/project-aether/internal/logx"
	"github.com/frogcreative/project-aether/internal/memory"
	"github.com/frogcreative/project-aether/internal/world"
)

type CLI struct {
	Manager *bot.Manager
	Brain   *ai.Brain
	World   *world.State
	Memory  *memory.Store
	Groq    *llm.Groq // may be nil
	Log     *logx.Logger
}

// parseWalk reads "x z" or "x y z" and returns the centre of that block column.
func parseWalk(arg string) (world.Vec3, bool) {
	fields := strings.Fields(strings.ReplaceAll(arg, ",", " "))
	if len(fields) != 2 && len(fields) != 3 {
		return world.Vec3{}, false
	}
	n := make([]float64, len(fields))
	for i, f := range fields {
		v, err := strconv.ParseFloat(f, 64)
		if err != nil || math.IsNaN(v) || math.Abs(v) > 30_000_000 {
			return world.Vec3{}, false
		}
		n[i] = math.Floor(v) + 0.5
	}
	return world.Vec3{X: float32(n[0]), Z: float32(n[len(n)-1])}, true
}

func (c *CLI) walk(arg string) {
	dest, ok := parseWalk(arg)
	st := c.Brain.Status()
	switch {
	case !ok:
		fmt.Println("pakai: /walk <x> <y> <z> atau /walk <x> <z>")
	case c.Manager.State() != "Connected":
		fmt.Println("belum terhubung; /connect dulu")
	case st.Paused:
		fmt.Println("AI sedang dijeda; /resume dulu")
	case st.Dead:
		fmt.Println("bot sedang mati, tunggu respawn")
	default:
		c.Brain.OrderWalk(dest)
		fmt.Printf("Oke, jalan ke X %.0f, Z %.0f.\n", math.Floor(float64(dest.X)), math.Floor(float64(dest.Z)))
	}
}

const help = `/help /status /connect /disconnect /chat <pesan> /goals /memory
/walk <x> <y> <z> (jalan ke koordinat)
/inventory /errors /stop (jeda AI) /resume /exit
/ui /click <nomor> /submit [json] /close (form dan menu server)`

// Run returns true when the operator asked to exit, false when stdin closed.
func (c *CLI) Run(ctx context.Context) bool {
	lines := make(chan string)
	go func() {
		defer close(lines)
		sc := bufio.NewScanner(os.Stdin)
		for sc.Scan() {
			select {
			case lines <- sc.Text():
			case <-ctx.Done():
				return
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return true
		case line, ok := <-lines:
			if !ok {
				return false
			}
			if c.command(ctx, strings.TrimSpace(line)) {
				return true
			}
		}
	}
}

func list(title string, items []string, err error) {
	if err != nil {
		fmt.Println("error:", err)
		return
	}
	fmt.Printf("%s (%d)\n", title, len(items))
	for _, it := range items {
		fmt.Println(" -", it)
	}
}

func (c *CLI) command(ctx context.Context, line string) bool {
	cmd, arg, _ := strings.Cut(line, " ")
	switch cmd {
	case "":
	case "/help":
		fmt.Println(help)
	case "/status":
		c.status()
	case "/connect":
		if err := c.Manager.Connect(ctx); err != nil {
			fmt.Println(err)
		}
	case "/disconnect":
		c.Manager.Disconnect()
	case "/chat":
		if strings.TrimSpace(arg) == "" {
			fmt.Println("pakai: /chat <pesan>")
		} else if err := c.Manager.Chat(arg); err != nil {
			fmt.Println(err)
		}
	case "/walk":
		c.walk(arg)
	case "/goals":
		items, err := c.Memory.Goals(ctx, 15)
		list("Tujuan terbaru", items, err)
	case "/memory":
		items, err := c.Memory.Experiences(ctx, 15)
		list("Pengalaman", items, err)
		places, err := c.Memory.Locations(ctx, 15)
		var out []string
		for _, l := range places {
			out = append(out, fmt.Sprintf("%s dim=%d (%.0f, %.0f, %.0f) %s", l.Name, l.Dimension, l.Position.X, l.Position.Y, l.Position.Z, l.Note))
		}
		list("Lokasi", out, err)
	case "/inventory":
		var out []string
		for name, n := range c.World.Snapshot().Inventory {
			out = append(out, fmt.Sprintf("%s x%d", name, n))
		}
		list("Inventory", out, nil)
	case "/errors":
		list("Riwayat error", c.Log.Errors(), nil)
	case "/ui":
		fmt.Println(c.Manager.ShowUI())
	case "/click":
		n, err := strconv.Atoi(strings.TrimSpace(arg))
		if err != nil {
			fmt.Println("pakai: /click <nomor>")
		} else if err := c.Manager.ClickUI(n); err != nil {
			fmt.Println(err)
		}
	case "/submit":
		if err := c.Manager.SubmitUI(arg); err != nil {
			fmt.Println(err)
		}
	case "/close":
		if err := c.Manager.CloseUI(); err != nil {
			fmt.Println(err)
		}
	case "/stop":
		c.Brain.SetPaused(true)
		fmt.Println("AI dijeda.")
	case "/resume":
		c.Brain.SetPaused(false)
		fmt.Println("AI dilanjutkan.")
	case "/exit":
		return true
	default:
		fmt.Println("perintah tidak dikenal; /help")
	}
	return false
}

func (c *CLI) status() {
	s, st := c.World.Snapshot(), c.Brain.Status()
	fmt.Printf("Koneksi   : %s\nDunia     : %s\nPosisi    : %.1f %.1f %.1f\nHealth    : %.0f  Hunger: %.0f\n",
		c.Manager.State(), s.WorldName, s.Position.X, s.Position.Y, s.Position.Z, s.Health, s.Hunger)
	fmt.Printf("Tujuan    : %s\nAktivitas : %s\nAI dijeda : %t\nEntitas   : %d\n", st.Goal, st.Activity, st.Paused, len(s.Entities))
	fmt.Printf("Blok      : %t\n", c.World.HasBlocks())
	if c.Groq == nil {
		fmt.Println("Groq      : nonaktif")
		return
	}
	u := c.Groq.Usage()
	fmt.Printf("Groq      : %d request, %d gagal, token %d masuk / %d keluar\n",
		u.Requests, u.Failures, u.PromptTokens, u.CompletionTokens)
}
