package main

import (
	"strings"
	"testing"
)

func TestTemplates(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")

	a := ana.open(board)
	left := a.next("state").Doc.Root.ID
	a.send(Op{T: "split", ID: left, Dir: "v", Color: "blue"})
	a.send(Op{T: "write", ID: left, Field: "title", Text: "To do", Color: "red", Marks: []Mark{{To: 2, Bold: true}}})
	a.send(Op{T: "write", ID: left, Field: "text", Text: "a secret", Color: "red"})
	a.send(Op{T: "style", ID: left, Style: &Style{Align: "center"}})
	a.send(Op{T: "stick", ID: "abcdefgh1", Kind: "star"})
	for range 5 {
		a.next("state")
	}

	save := func(p person, name string, out any) int {
		return p.do("POST", "/api/templates", map[string]string{"name": name, "from": board}, out)
	}
	var made Template
	if code := save(ana, "Mine", &made); code != 200 {
		t.Fatalf("save: %d", code)
	}
	if code := save(ana, " ", nil); code != 400 {
		t.Fatalf("no name: %d", code)
	}
	if code := save(bo, "Theirs", nil); code != 404 {
		t.Fatalf("saved from a board they can't open: %d", code)
	}
	if code := e.person(t).do("GET", "/api/templates", nil, nil); code != 401 {
		t.Fatalf("signed out: %d", code)
	}

	list := func(p person) (out []Template) {
		p.do("GET", "/api/templates", nil, &out)
		return out
	}
	got := list(ana)
	if len(got) != 1 || got[0].Name != "Mine" {
		t.Fatalf("got %+v", got)
	}
	c := got[0].Board
	if c.Dir != "v" || c.Color != "blue" || c.A.Title.Text != "To do" || len(c.A.Title.Marks) != 1 || c.A.Style.Align != "center" {
		t.Fatalf("the layout got lost: %+v", c.A)
	}
	if c.A.Text != nil || c.A.Title.By != nil || c.A.ID == left {
		t.Fatalf("kept more than the layout: %+v", c.A)
	}

	// Nobody else can see or change it.
	path := "/api/templates/" + made.ID
	if len(list(bo)) != 0 || bo.do("PATCH", path, map[string]string{"name": "x"}, nil) != 404 || bo.do("DELETE", path, nil, nil) != 404 {
		t.Fatal("someone else can reach the template")
	}
	if code := ana.do("PATCH", path, map[string]string{"name": "Renamed"}, nil); code != 204 || list(ana)[0].Name != "Renamed" {
		t.Fatalf("rename: %d", code)
	}
	if code := ana.do("DELETE", path, nil, nil); code != 204 || len(list(ana)) != 0 {
		t.Fatalf("delete: %d", code)
	}

	save(ana, "Again", nil)
	must(t, e.store.deleteUser("ana@example.com"))
	var left2 int
	must(t, e.store.db.QueryRow(`SELECT count(*) FROM templates`).Scan(&left2))
	if left2 != 0 {
		t.Fatal("a deleted person's templates are still there")
	}
}

func TestTemplateLimit(t *testing.T) {
	e := start(t, nil)
	e.person(t).signIn("ana@example.com")
	var u User
	must(t, e.store.db.QueryRow(`SELECT id, email, name FROM users`).Scan(&u.ID, &u.Email, &u.Name))
	for range maxTemplates {
		_, err := e.store.createTemplate(&u, "x", &Node{})
		must(t, err)
	}
	if _, err := e.store.createTemplate(&u, "x", &Node{}); err != errTooManyTemplates {
		t.Fatalf("got %v", err)
	}
}

func TestStartFromTemplate(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")
	ana.do("PUT", "/api/boards/"+board+"/members", map[string]string{"email": "bo@example.com", "role": "editor"}, nil)
	a, b := ana.open(board), bo.open(board)
	cell := a.next("state").Doc.Root.ID
	b.next("state")
	layout := &Node{Dir: "v", Pos: 1000, Color: "black",
		A: &Node{Title: &Ink{Text: "For", Color: "green"}, Text: &Ink{Text: "not a layout", Color: "green"}}, B: &Node{}}

	a.send(Op{T: "template", Board: layout})
	m := a.next("state")
	if m.Doc.Root.Dir != "v" || m.Doc.Root.A.Title.Text != "For" || m.Doc.Root.A.Text != nil {
		t.Fatalf("got %+v", m.Doc.Root)
	}
	b.next("state")
	a.send(Op{T: "undo"})
	if m := a.next("state"); m.Doc.Root.ID != cell {
		t.Fatal("not undone")
	}
	b.next("state")

	// Writing never goes without asking.
	a.send(Op{T: "write", ID: cell, Field: "text", Text: "keep", Color: "black"})
	a.next("state")
	b.next("state")
	b.send(Op{T: "template", Board: layout})
	if m := b.next("refused"); m.Message != string(errOccupied) {
		t.Fatalf("got %q", m.Message)
	}
	a.send(Op{T: "focus", ID: cell})
	a.next("people")
	b.send(Op{T: "template", Board: layout, Replace: true})
	if m := b.next("refused"); !strings.Contains(m.Message, "ana") {
		t.Fatalf("replaced a board someone is writing on: %q", m.Message)
	}
	a.send(Op{T: "focus"})
	a.send(Op{T: "template", Replace: true})
	a.next("refused") // no template
	a.send(Op{T: "template", Board: layout, Replace: true})
	if m := a.next("state"); m.Doc.Root.Dir != "v" {
		t.Fatal("not replaced")
	}

	// The owner can read back what was replaced.
	var log struct{ Entries []Entry }
	ana.do("GET", "/api/boards/"+board+"/activity", nil, &log)
	if len(log.Entries) == 0 || log.Entries[0].Kind != "template" || log.Entries[0].Before != "keep" {
		t.Fatalf("log: %+v", log.Entries)
	}
}
