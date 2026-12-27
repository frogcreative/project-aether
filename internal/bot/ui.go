package bot

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/sandertv/gophertunnel/minecraft/protocol"
	"github.com/sandertv/gophertunnel/minecraft/protocol/packet"

	"github.com/frogcreative/project-aether/internal/ui"
)

const (
	joinWindow  = 2 * time.Minute
	answerDelay = 800 * time.Millisecond // also lets menu items arrive
	uiTimeout   = 2 * time.Minute
	maxRepeats  = 3 // the same UI reappearing means the answer was wrong
)

// UIConfig controls how server forms and menus are answered.
type UIConfig struct {
	Auto     bool
	Rules    []ui.Rule
	Password string
	Recall   func(key string) string        // button chosen earlier by the operator
	Remember func(key, button string) error // stores an operator choice
}

type openUI struct {
	form   ui.Form
	formID uint32
	menu   bool
	window byte
	slots  []int // menu slot of each button
}

func uiKey(f ui.Form) string {
	if f.Title != "" {
		return "ui:" + strings.ToLower(f.Title)
	}
	return "ui:" + strings.ToLower(strings.Join(f.Buttons, "|"))
}

// UIPending reports that a form or menu is waiting, so the bot stands still.
func (c *client) UIPending() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.dialog != nil || c.menuWindow != 0
}

func (c *client) onForm(p *packet.ModalFormRequest) error {
	f, err := ui.Parse(p.FormData)
	if err != nil {
		c.log.Error("form tidak bisa dibaca, ditutup: %v", err)
		return c.cancelForm(p.FormID)
	}
	c.present(&openUI{form: f, formID: p.FormID})
	return nil
}

// present makes d the pending UI and answers it after a short delay if safe.
func (c *client) present(d *openUI) {
	c.mu.Lock()
	old := c.dialog
	c.dialog = d
	key := uiKey(d.form)
	c.seen[key]++
	repeats := c.seen[key]
	c.mu.Unlock()
	if old != nil && !old.menu {
		_ = c.cancelForm(old.formID)
	}

	policy := ui.Policy{Rules: c.ui.Rules, Joining: time.Since(c.joined) < joinWindow, Password: c.ui.Password}
	if c.ui.Recall != nil {
		if button := c.ui.Recall(key); button != "" {
			policy.Rules = append([]ui.Rule{{Button: button}}, policy.Rules...)
		}
	}
	choice, ok := ui.Decide(d.form, policy)
	time.AfterFunc(uiTimeout, func() { c.dismiss(d) })
	if ok && c.ui.Auto && repeats <= maxRepeats {
		time.AfterFunc(answerDelay, func() {
			if err := c.answer(d, choice); err != nil {
				c.log.Error("menjawab UI: %v", err)
			}
		})
		return
	}
	c.log.Info("UI menunggu keputusanmu:\n%s", describe(d.form))
}

func describe(f ui.Form) string {
	b := &strings.Builder{}
	fmt.Fprintf(b, "  Judul: %s\n", f.Title)
	if f.Content != "" {
		fmt.Fprintf(b, "  Isi  : %.300s\n", strings.TrimSpace(f.Content))
	}
	for i, l := range f.Buttons {
		fmt.Fprintf(b, "  [%d] %s\n", i+1, l)
	}
	for _, e := range f.Elements {
		if e.Type != "label" {
			fmt.Fprintf(b, "  (%s) %s %v\n", e.Type, ui.Plain(e.Text), e.Options)
		}
	}
	if f.Kind == ui.Custom {
		b.WriteString("  Jawab: /submit [nilai JSON], atau /close")
	} else {
		b.WriteString("  Jawab: /click <nomor>, atau /close")
	}
	return b.String()
}

// take removes d if it is still the pending UI.
func (c *client) take(d *openUI) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if d == nil || c.dialog != d {
		return false
	}
	c.dialog = nil
	return true
}

func (c *client) answer(d *openUI, choice ui.Choice) error {
	if d.form.Kind != ui.Custom && (choice.Button < 0 || choice.Button >= len(d.form.Buttons)) {
		return errors.New("nomor tombol tidak ada")
	}
	if !c.take(d) {
		return nil
	}
	if d.form.Kind == ui.Custom {
		c.log.Info("Mengirim form %q", d.form.Title)
	} else {
		c.log.Info("Menekan %q pada %q", d.form.Buttons[choice.Button], d.form.Title)
	}
	if d.menu {
		return c.clickMenu(d, choice.Button)
	}
	data, err := ui.Response(d.form, choice)
	if err != nil {
		return err
	}
	return c.conn.WritePacket(&packet.ModalFormResponse{FormID: d.formID, ResponseData: protocol.Option(data)})
}

func (c *client) cancelForm(id uint32) error {
	return c.conn.WritePacket(&packet.ModalFormResponse{
		FormID:       id,
		CancelReason: protocol.Option(uint8(packet.ModalFormCancelReasonUserClosed)),
	})
}

// dismiss closes d without choosing anything.
func (c *client) dismiss(d *openUI) {
	if !c.take(d) {
		return
	}
	var err error
	if d.menu {
		err = c.closeMenu()
	} else {
		err = c.cancelForm(d.formID)
	}
	if err != nil {
		c.log.Error("menutup UI: %v", err)
	}
}

func (c *client) current() *openUI {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.dialog
}

// click is the operator's choice (1 based); it is remembered for next time.
func (c *client) click(n int) error {
	d := c.current()
	if d == nil || d.form.Kind == ui.Custom {
		return errors.New("tidak ada tombol yang menunggu")
	}
	if n < 1 || n > len(d.form.Buttons) {
		return errors.New("nomor tombol tidak ada")
	}
	if c.ui.Remember != nil {
		if err := c.ui.Remember(uiKey(d.form), d.form.Buttons[n-1]); err != nil {
			c.log.Error("menyimpan pilihan: %v", err)
		}
	}
	return c.answer(d, ui.Choice{Button: n - 1})
}

// submit sends operator supplied values for a custom form; they are not stored.
func (c *client) submit(raw string) error {
	d := c.current()
	if d == nil || d.form.Kind != ui.Custom {
		return errors.New("tidak ada form isian yang menunggu")
	}
	var values []any
	if err := json.Unmarshal([]byte(raw), &values); err != nil {
		return fmt.Errorf(`nilai harus array JSON, contoh ["teks",true,0]: %w`, err)
	}
	return c.answer(d, ui.Choice{Values: values})
}

// --- chest style menus sent by server plugins ---

func (c *client) onMenuOpen(window byte) {
	c.mu.Lock()
	c.menuWindow, c.menuItems, c.menuQueued = window, map[int]protocol.ItemInstance{}, false
	c.mu.Unlock()
}

func (c *client) onMenuItem(window uint32, slot int, it protocol.ItemInstance) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.menuWindow == 0 || window != uint32(c.menuWindow) {
		return
	}
	c.menuItems[slot] = it
	if !c.menuQueued {
		c.menuQueued = true
		id := c.menuWindow
		time.AfterFunc(answerDelay, func() { c.presentMenu(id) })
	}
}

func (c *client) presentMenu(window byte) {
	c.mu.Lock()
	if c.menuWindow != window {
		c.mu.Unlock()
		return
	}
	d := &openUI{menu: true, window: window, form: ui.Form{Kind: ui.Menu, Title: c.menuTitle}}
	for slot := 0; slot < 54; slot++ {
		it := c.menuItems[slot]
		if it.Stack.Count == 0 || it.Stack.NetworkID == 0 {
			continue
		}
		name := c.names[it.Stack.NetworkID]
		if strings.Contains(name, "glass_pane") {
			continue // decoration
		}
		if display, ok := it.Stack.NBTData["display"].(map[string]any); ok {
			if custom, ok := display["Name"].(string); ok {
				name = custom
			}
		}
		if label := ui.Plain(name); label != "" {
			d.form.Buttons = append(d.form.Buttons, label)
			d.slots = append(d.slots, slot)
		}
	}
	c.mu.Unlock()
	if len(d.form.Buttons) > 0 {
		c.present(d)
	}
}

// clickMenu left clicks a slot, then closes the menu if the server keeps it open.
func (c *client) clickMenu(d *openUI, button int) error {
	slot := d.slots[button]
	c.mu.Lock()
	it := c.menuItems[slot]
	id := c.nextIDLocked()
	a := &protocol.TakeStackRequestAction{}
	a.Count = byte(it.Stack.Count)
	a.Source = protocol.StackRequestSlotInfo{
		Container: protocol.FullContainerName{ContainerID: protocol.ContainerLevelEntity},
		Slot:      byte(slot), StackNetworkID: it.StackNetworkID,
	}
	a.Destination = protocol.StackRequestSlotInfo{
		Container: protocol.FullContainerName{ContainerID: protocol.ContainerCursor},
	}
	err := c.sendLocked(id, []protocol.StackRequestAction{a}, nil)
	c.mu.Unlock()
	time.AfterFunc(3*time.Second, func() {
		c.mu.Lock()
		same := c.menuWindow == d.window && c.dialog == nil
		c.mu.Unlock()
		if same {
			if err := c.closeMenu(); err != nil {
				c.log.Error("menutup menu: %v", err)
			}
		}
	})
	return err
}

func (c *client) closeMenu() error {
	c.mu.Lock()
	c.menuWindow = 0
	c.mu.Unlock()
	return c.CloseContainer()
}

// menuClosed clears menu state after the server or the bot closes the window.
func (c *client) menuClosed(window byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.menuWindow == window {
		c.menuWindow = 0
		if c.dialog != nil && c.dialog.menu {
			c.dialog = nil
		}
	}
}
