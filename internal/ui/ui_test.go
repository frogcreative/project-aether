package ui

import "testing"

func TestChoosesSafeButton(t *testing.T) {
	join := Policy{Joining: true}
	f, err := Parse([]byte(`{"type":"form","title":"§6Server Rules","content":"Jangan jual akun.","buttons":[{"text":"§cTidak Setuju"},{"text":"§aSaya Setuju"},{"text":"Buy VIP"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	c, ok := Decide(f, join)
	if !ok || c.Button != 1 {
		t.Fatal(c, ok)
	}
	if r, err := Response(f, c); err != nil || string(r) != "1" {
		t.Fatal(string(r), err)
	}
	if _, ok := Decide(f, Policy{}); ok {
		t.Fatal("must not auto answer after joining")
	}
	tp := Form{Kind: Modal, Title: "Teleport request", Buttons: []string{"Accept", "Deny"}}
	if _, ok := Decide(tp, join); ok {
		t.Fatal("teleport requests need the operator")
	}
	buy := Form{Kind: Modal, Title: "Confirm", Content: "Buy this for 500?", Buttons: []string{"Yes", "No"}}
	if _, ok := Decide(buy, join); ok {
		t.Fatal("purchases need the operator")
	}
	two := Form{Kind: Simple, Title: "Pilih", Buttons: []string{"Skyblock", "Survival"}}
	if c, ok := Decide(two, join); !ok || c.Button != 1 {
		t.Fatal(c, ok)
	}
	if c, ok := Decide(two, Policy{Rules: []Rule{{Title: "pilih", Button: "skyblock"}}}); !ok || c.Button != 0 {
		t.Fatal("rule must win", c, ok)
	}
}

func TestLoginForm(t *testing.T) {
	f, err := Parse([]byte(`{"type":"custom_form","title":"Login","content":[{"type":"label","text":"Masukkan"},{"type":"input","text":"Password"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := Decide(f, Policy{Joining: true}); ok {
		t.Fatal("no password configured")
	}
	c, ok := Decide(f, Policy{Joining: true, Password: "x"})
	r, err := Response(f, c)
	if !ok || err != nil || string(r) != `["x"]` {
		t.Fatal(ok, err, string(r))
	}
}
