package main

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"time"
)

func TestImport(t *testing.T) {
	e := start(t, nil)
	ana := e.person(t)
	board := ana.signIn("ana@example.com")
	a := ana.open(board)
	cell := a.next("state").Doc.Root.ID
	a.send(Op{T: "write", ID: cell, Field: "text", Text: "before", Color: "red"})
	a.next("state")

	root := &Node{ID: "same", Dir: "v", Pos: 700, Color: "blue",
		A: &Node{ID: "same", Title: &Ink{"Plan\nB", "green"}},
		// A full board is far bigger than any other message.
		B: &Node{ID: "same", Text: &Ink{strings.Repeat("ş", maxText), "black"}}}
	a.send(Op{T: "import", Root: root})
	got := a.next("state").Doc.Root
	if got.Pos != 700 || got.A.Title.Text != "Plan B" || got.B.Text.Text != root.B.Text.Text {
		t.Fatalf("bad import: %+v", got)
	}
	if got.ID == "same" || got.A.ID == got.B.ID || got.A.ID == got.ID {
		t.Fatal("ids from the file were kept")
	}

	a.send(Op{T: "import", Root: &Node{Dir: "v", Pos: 5, Color: "blue", A: &Node{}, B: &Node{}}})
	a.next("refused")
	a.send(Op{T: "undo"})
	if m := a.next("state"); m.Doc.Root.Text == nil || m.Doc.Root.Text.Text != "before" {
		t.Fatal("undo didn't bring the old board back")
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
		"ink colour":      {Text: &Ink{"x", "url(evil)"}},
		"long text":       {Text: &Ink{strings.Repeat("x", maxText+1), "black"}},
		"long title":      {Title: &Ink{strings.Repeat("x", maxTitle+1), "black"}},
	}
	for name, root := range bad {
		d := newDoc()
		must(t, d.write(d.Root.ID, "text", "keep", "black"))
		before, _ := json.Marshal(d)
		if err := d.replaceWith(root); err != errBadFile {
			t.Errorf("%s: got %v", name, err)
		}
		if after, _ := json.Marshal(d); string(after) != string(before) {
			t.Errorf("%s: a refused import changed the board", name)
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
