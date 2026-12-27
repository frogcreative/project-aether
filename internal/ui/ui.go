// Package ui understands server forms and menus and decides which button is safe.
// It only answers when confident; otherwise the operator decides.
package ui

import (
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

type Kind int

const (
	Simple Kind = iota // list of buttons
	Modal              // two buttons
	Custom             // inputs, toggles, dropdowns
	Menu               // chest style inventory menu
)

type Element struct {
	Type    string   `json:"type"`
	Text    string   `json:"text"`
	Options []string `json:"options"`
	Steps   []string `json:"steps"`
	Default any      `json:"default"`
	Min     float64  `json:"min"`
}

// static elements carry no value in the response (Bedrock 1.21.70 and later).
func (e Element) static() bool {
	return e.Type == "label" || e.Type == "header" || e.Type == "divider"
}

type Form struct {
	Kind     Kind
	Title    string
	Content  string
	Buttons  []string
	Elements []Element
}

// Rule is a choice made by the operator: in a UI whose title contains Title,
// press the button containing Button.
type Rule struct {
	Title  string `json:"title"`
	Button string `json:"button"`
}

type Policy struct {
	Rules    []Rule
	Joining  bool   // automatic choices are only made shortly after joining
	Password string // server login password, never the Microsoft one
}

// Choice is Button for button UIs, or Values for custom forms.
type Choice struct {
	Button int
	Values []any
}

var formatting = regexp.MustCompile(`§.`)

// Plain removes colour codes.
func Plain(s string) string { return strings.TrimSpace(formatting.ReplaceAllString(s, "")) }

// words lowercases s into space separated words, padded for whole word matching.
func words(s string) string {
	f := strings.FieldsFunc(strings.ToLower(Plain(s)), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	return " " + strings.Join(f, " ") + " "
}

func has(s string, list []string) bool {
	w := words(s)
	for _, k := range list {
		if strings.Contains(w, " "+k+" ") {
			return true
		}
	}
	return false
}

var (
	costly = []string{"buy", "beli", "purchase", "pay", "bayar", "delete", "hapus", "reset", "wipe", "transfer", "sell", "jual"}
	danger = append([]string{"shop", "toko", "store", "donate", "donasi", "donation", "rank", "vip", "decline", "deny",
		"reject", "tolak", "disagree", "tidak", "no", "not", "don t", "leave", "keluar", "quit", "exit", "disconnect",
		"trade", "duel", "pvp", "teleport", "tpa", "invite", "party", "guild", "clan", "undangan", "bet", "gacha", "crate"}, costly...)

	positive = []struct {
		score int
		words []string
	}{
		{100, []string{"agree", "accept", "setuju", "terima", "understand", "mengerti", "paham"}},
		{80, []string{"continue", "lanjut", "lanjutkan", "next", "selanjutnya", "proceed"}},
		{70, []string{"survival"}},
		{65, []string{"play", "main", "join", "masuk", "start", "mulai", "enter"}},
		{confirmScore, []string{"ok", "okay", "oke", "confirm", "konfirmasi", "yes", "ya", "iya"}},
		{40, []string{"close", "tutup", "done", "selesai", "skip", "lewati"}},
	}
	passwordWords = []string{"password", "sandi", "kata sandi"}
	loginWords    = []string{"login", "log in", "register", "daftar", "masuk", "auth"}
)

const confirmScore = 60

func score(label string) int {
	if has(label, danger) {
		return 0
	}
	for _, p := range positive {
		if has(label, p.words) {
			return p.score
		}
	}
	return 0
}

// best returns the single highest scoring label.
func best(labels []string) (index, top int, unique bool) {
	index = -1
	for i, l := range labels {
		switch s := score(l); {
		case s > top:
			index, top, unique = i, s, true
		case s == top && s > 0:
			unique = false
		}
	}
	return index, top, unique
}

func ruled(rules []Rule, title string, labels []string) (int, bool) {
	for _, r := range rules {
		want := strings.TrimSpace(words(r.Button))
		if want == "" || !strings.Contains(words(title), strings.TrimSpace(words(r.Title))) {
			continue
		}
		for i, l := range labels {
			if strings.Contains(words(l), " "+want+" ") {
				return i, true
			}
		}
	}
	return 0, false
}

func pick(f Form, labels []string, p Policy) (int, bool) {
	if i, ok := ruled(p.Rules, f.Title, labels); ok {
		return i, true
	}
	if !p.Joining || has(f.Title, danger) {
		return 0, false
	}
	i, top, unique := best(labels)
	if unique && (top != confirmScore || !has(f.Content, costly)) {
		return i, true
	}
	// A lone harmless button, such as a welcome screen. Not for menus, where it is an item.
	if f.Kind != Menu && len(labels) == 1 && !has(labels[0], danger) && !has(f.Content, costly) {
		return 0, true
	}
	return 0, false
}

// Decide returns a choice, and false when the bot should not answer by itself.
func Decide(f Form, p Policy) (Choice, bool) {
	if f.Kind != Custom {
		i, ok := pick(f, f.Buttons, p)
		return Choice{Button: i}, ok
	}
	if has(f.Title, danger) {
		return Choice{}, false
	}
	login := has(f.Title, loginWords) || has(f.Content, loginWords)
	values, decided := []any{}, false
	for _, e := range f.Elements {
		if e.static() {
			continue
		}
		switch e.Type {
		case "toggle":
			on, _ := e.Default.(bool)
			if p.Joining && score(e.Text) == 100 {
				on = true
			}
			values = append(values, on)
		case "dropdown":
			// Java dialogs with inputs offer their buttons as a dropdown.
			i, ok := 0, len(e.Options) == 1
			if !ok {
				i, ok = pick(f, e.Options, p)
			}
			if !ok {
				return Choice{}, false
			}
			decided = true
			values = append(values, i)
		case "input":
			if !p.Joining || !login || p.Password == "" || !has(e.Text, passwordWords) {
				return Choice{}, false
			}
			decided = true
			values = append(values, p.Password)
		case "slider":
			if e.Default != nil {
				values = append(values, e.Default)
			} else {
				values = append(values, e.Min)
			}
		case "step_slider":
			n, _ := e.Default.(float64)
			values = append(values, int(n))
		default:
			return Choice{}, false
		}
	}
	return Choice{Values: values}, decided || p.Joining
}

// Response encodes a choice the way the Bedrock client does.
func Response(f Form, c Choice) ([]byte, error) {
	switch f.Kind {
	case Simple:
		return []byte(strconv.Itoa(c.Button)), nil
	case Modal:
		return []byte(strconv.FormatBool(c.Button == 0)), nil
	case Custom:
		return json.Marshal(c.Values)
	}
	return nil, errors.New("menu tidak memakai respons form")
}

// Parse reads the JSON of a ModalFormRequest.
func Parse(data []byte) (Form, error) {
	var raw struct {
		Type     string          `json:"type"`
		Title    string          `json:"title"`
		Content  json.RawMessage `json:"content"`
		Button1  string          `json:"button1"`
		Button2  string          `json:"button2"`
		Buttons  []Element       `json:"buttons"`
		Elements []Element       `json:"elements"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return Form{}, err
	}
	f := Form{Title: Plain(raw.Title)}
	switch raw.Type {
	case "form":
		f.Kind = Simple
		for _, b := range raw.Buttons {
			f.Buttons = append(f.Buttons, Plain(b.Text))
		}
		for _, e := range raw.Elements {
			if e.Type == "button" {
				f.Buttons = append(f.Buttons, Plain(e.Text))
			}
		}
	case "modal":
		f.Kind, f.Buttons = Modal, []string{Plain(raw.Button1), Plain(raw.Button2)}
	case "custom_form":
		f.Kind = Custom
		if err := json.Unmarshal(raw.Content, &f.Elements); err != nil {
			return f, err
		}
		for _, e := range f.Elements {
			if e.static() {
				f.Content += Plain(e.Text) + "\n"
			}
		}
		return f, nil
	default:
		return f, errors.New("jenis form tidak dikenal: " + raw.Type)
	}
	var content string
	if json.Unmarshal(raw.Content, &content) == nil {
		f.Content = Plain(content)
	}
	if len(f.Buttons) == 0 {
		return f, errors.New("form tanpa tombol")
	}
	return f, nil
}
