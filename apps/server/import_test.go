package main

import (
	"math"
	"strings"
	"testing"
	"time"
)

func TestImport(t *testing.T) {
	e := start(t, nil)
	ana := e.person(t)
	first := ana.signIn("ana@example.com")
	root := &Node{ID: "same", Dir: "v", Pos: 700, Color: "blue",
		A: &Node{ID: "same", Title: &Ink{Text: "Plan\nB", Color: "green"}},
		// A full board is far bigger than any other request.
		B: &Node{ID: "same", Dir: "h", Pos: 500, Color: "red",
			A: &Node{Text: &Ink{Text: strings.Repeat("😀", maxText), Color: "black"}},
			B: &Node{Text: &Ink{Text: strings.Repeat("😀", maxText), Color: "black"}}}}
	post := func(root *Node, out any) int {
		return ana.do("POST", "/api/boards", map[string]any{"name": "copy", "board": root}, out)
	}
	var made Board
	if code := post(root, &made); code >= 300 || made.ID == first || made.Name != "copy" {
		t.Fatalf("import: %d %+v", code, made)
	}
	d, err := e.store.loadDoc(made.ID)
	must(t, err)
	got := d.Root
	if got.Pos != 700 || got.A.Title.Text != "Plan B" || got.B.B.Text.Text != root.B.B.Text.Text {
		t.Fatalf("bad import: %+v", got)
	}
	if got.ID == "same" || got.A.ID == got.B.ID || got.A.ID == got.ID {
		t.Fatal("ids from the file were kept")
	}
	if code := post(&Node{Dir: "v", Pos: 5, Color: "blue", A: &Node{}, B: &Node{}}, nil); code != 400 {
		t.Fatalf("a bad board got %d", code)
	}
	var s struct{ Boards []Board }
	if ana.do("GET", "/api/session", nil, &s); len(s.Boards) != 2 {
		t.Fatalf("%d boards", len(s.Boards))
	}
}

func TestImportRefusesBadBoards(t *testing.T) {
	line := func(dir string, pos float64, a, b *Node) *Node {
		return &Node{Dir: dir, Pos: pos, Color: "black", A: a, B: b}
	}
	deep := &Node{}
	for range 5000 {
		deep = line("v", 1000, &Node{}, deep)
	}
	bad := map[string]*Node{
		"nothing":         nil,
		"missing side":    line("v", 1000, &Node{}, nil),
		"direction":       line("x", 1000, &Node{}, &Node{}),
		"off the board":   line("h", 1500, &Node{}, &Node{}),
		"no position":     line("v", math.NaN(), &Node{}, &Node{}),
		"squeezed inside": line("v", 1000, &Node{}, line("v", 1100, &Node{}, &Node{})),
		"too deep":        deep,
		"cell with sides": {A: &Node{}, B: &Node{}},
		"line colour":     {Dir: "v", Pos: 1000, Color: "url(evil)", A: &Node{}, B: &Node{}},
		"ink colour":      {Text: &Ink{Text: "x", Color: "url(evil)"}},
		"long text":       {Text: &Ink{Text: strings.Repeat("x", maxText+1), Color: "black"}},
		"long title":      {Title: &Ink{Text: strings.Repeat("x", maxTitle+1), Color: "black"}},
	}
	for name, root := range bad {
		if _, err := importDoc(root, nil); err != errBadFile {
			t.Errorf("%s: got %v", name, err)
		}
	}
}

func TestQuietBoardStaysConnected(t *testing.T) {
	old := writeTimeout
	writeTimeout = 200 * time.Millisecond
	t.Cleanup(func() { writeTimeout = old }) // runs after the server has stopped
	e := start(t, nil)
	ana := e.person(t)
	a := ana.open(ana.signIn("ana@example.com"))
	cell := a.next("state").Doc.Root.ID
	for range 3 {
		time.Sleep(2 * writeTimeout)
		a.send(Op{T: "write", ID: cell, Field: "text", Text: "hi", Color: "black"})
		a.next("state")
	}
}
