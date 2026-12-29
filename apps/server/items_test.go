package main

import (
	"math"
	"strings"
	"testing"
	"time"
)

const (
	testNote = "note0001"
	testStar = "star0001"
)

func TestItems(t *testing.T) {
	d := newDoc()
	must(t, d.stick(testNote, "note", "pink", 5000, -20))
	if i := d.item(testNote); i.X != boardW-noteSize || i.Y != 0 {
		t.Fatalf("off the board: %+v", i)
	}
	must(t, d.stick(testStar, "star", "", 100, 100))
	must(t, d.write(testNote, "text", "call Bo", "red"))
	must(t, d.shift(testNote, 300, 200))
	if last := d.Items[1]; last.ID != testNote || last.X != 300 || last.Text.Text != "call Bo" {
		t.Fatalf("a moved item should lie on top: %+v", last)
	}
	if err := d.write(testNote, "text", strings.Repeat("x", maxNote+1), "red"); err != errNoteFull {
		t.Fatalf("got %v", err)
	}
	for name, err := range map[string]error{
		"taken id":           d.stick(testNote, "star", "", 0, 0),
		"id of a cell":       d.stick(d.Root.ID, "star", "", 0, 0),
		"bad id":             d.stick("<b>", "star", "", 0, 0),
		"unknown sticker":    d.stick("other001", "x", "", 0, 0),
		"unknown paper":      d.stick("other001", "note", "url(evil)", 0, 0),
		"sticker with paper": d.stick("other001", "star", "pink", 0, 0),
		"no position":        d.stick("other001", "star", "", math.NaN(), 0),
		"write on a sticker": d.write(testStar, "text", "x", "red"),
		"title on a note":    d.write(testNote, "title", "x", "red"),
		"gone":               d.peel("other001"),
	} {
		if err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	must(t, d.peel(testStar))
	if len(d.Items) != 1 {
		t.Fatalf("%d items left", len(d.Items))
	}
	for d.stick(strings.ToLower(strings.NewReplacer("-", "a", "_", "b").Replace(randomID(9))), "star", "", 0, 0) == nil {
	}
	if len(d.Items) != maxItems {
		t.Fatalf("room for %d items", len(d.Items))
	}
	d.wipe()
	if len(d.Items) != 0 {
		t.Fatal("wiping left items")
	}
}

func TestItemsLive(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")
	ana.do("PUT", "/api/boards/"+board+"/members", map[string]string{"email": "bo@example.com", "role": "editor"}, nil)
	a, b := ana.open(board), bo.open(board)
	a.next("state")
	b.next("state")

	a.send(Op{T: "stick", ID: testNote, Kind: "note", Paper: "yellow", X: 10, Y: 10})
	a.send(Op{T: "focus", ID: testNote})
	a.send(Op{T: "write", ID: testNote, Field: "text", Text: "mine", Color: "black"})
	b.next("state")
	if m := b.next("state"); m.Doc.Items[0].Text.Text != "mine" {
		t.Fatal("not live")
	}
	for _, op := range []string{"focus", "write", "shift", "peel", "wipe"} {
		b.send(Op{T: op, ID: testNote, Field: "text", Text: "no", Color: "red"})
		if m := b.next("refused"); !strings.Contains(m.Message, "ana") {
			t.Fatalf("%s: %q", op, m.Message)
		}
	}
	a.send(Op{T: "focus"})
	a.send(Op{T: "peel", ID: testNote})
	a.next("undoable")
	a.send(Op{T: "undo"})
	if m := a.next("state"); len(m.Doc.Items) != 1 || m.Doc.Items[0].Text.Text != "mine" {
		t.Fatal("undo lost the post-it")
	}
}

func TestImportItems(t *testing.T) {
	in := []*Item{
		{ID: "same", Kind: "note", Paper: "blue", X: 50, Y: 60, Text: &Ink{Text: "hello", Color: "green"}},
		{ID: "same", Kind: "heart", X: 9999, Y: 0},
	}
	d, err := importDoc(&Node{}, in)
	must(t, err)
	n, h := d.Items[0], d.Items[1]
	if n.Text.Text != "hello" || n.X != 50 || h.X != boardW-stickerSize || n.ID == "same" || n.ID == h.ID {
		t.Fatalf("bad import: %+v %+v", n, h)
	}
	for name, bad := range map[string]*Item{
		"nothing":      nil,
		"kind":         {Kind: "evil"},
		"paper":        {Kind: "note", Paper: "url(evil)"},
		"long text":    {Kind: "note", Paper: "blue", Text: &Ink{Text: strings.Repeat("x", maxNote+1), Color: "black"}},
		"sticker text": {Kind: "star", Text: &Ink{Text: "x", Color: "black"}},
	} {
		if _, err := importDoc(&Node{}, []*Item{bad}); err != errBadFile {
			t.Errorf("%s: got %v", name, err)
		}
	}
	if _, err := importDoc(&Node{}, make([]*Item, maxItems+1)); err != errBadFile {
		t.Errorf("too many: got %v", err)
	}
}

func TestItemActivity(t *testing.T) {
	e := start(t, nil)
	ana := e.person(t)
	board := ana.signIn("ana@example.com")
	a := ana.open(board)
	a.next("state")
	do := func(op Op) {
		time.Sleep(3 * time.Millisecond) // the log goes by milliseconds
		a.send(op)
		if op.T != "focus" {
			a.next("state")
		}
	}
	do(Op{T: "stick", ID: testNote, Kind: "note", Paper: "yellow"})
	do(Op{T: "stick", ID: testStar, Kind: "star"})
	do(Op{T: "shift", ID: testStar, X: 500, Y: 500})
	do(Op{T: "focus", ID: testNote})
	do(Op{T: "write", ID: testNote, Field: "text", Text: "ca", Color: "black"})
	do(Op{T: "write", ID: testNote, Field: "text", Text: "call", Color: "black"})
	do(Op{T: "focus"})
	do(Op{T: "peel", ID: testNote})
	do(Op{T: "undo"})
	do(Op{T: "wipe"})
	const note = "Yellow post-it\ncall"
	wantActivity(t, ana.activity(board).Entries,
		Entry{Name: "ana", Kind: "wipe", Before: note + "\n\nStar sticker"},
		Entry{Name: "ana", Kind: "undo", After: note},
		Entry{Name: "ana", Kind: "peel", Before: note},
		Entry{Name: "ana", Kind: "write", After: "call"},
		Entry{Name: "ana", Kind: "stick", After: "Star sticker"},
		Entry{Name: "ana", Kind: "stick", After: "Yellow post-it"},
	)
}

func TestNoteAuthors(t *testing.T) {
	e := start(t, nil)
	ana := e.person(t)
	board := ana.signIn("ana@example.com")
	a := ana.open(board)
	a.next("state")
	a.send(Op{T: "stick", ID: testNote, Kind: "note", Paper: "yellow"})
	a.next("state")
	a.send(Op{T: "write", ID: testNote, Field: "text", Text: "call", Color: "black"})
	by := a.next("state").Doc.Items[0].Text.By
	var names map[string]string
	ana.do("GET", "/api/boards/"+board+"/authors", nil, &names)
	if len(by) != 1 || names[by[0]] != "ana" {
		t.Fatalf("by %v, names %v", by, names)
	}
}

func TestResizeItem(t *testing.T) {
	d := newDoc()
	must(t, d.stick(testNote, "note", "pink", 1700, 700))
	must(t, d.resize(testNote, 400, 1700, 700))
	if i := d.item(testNote); i.Size != 400 || i.X != 1600 || i.Y != 600 {
		t.Fatalf("it should stay on the board: %+v", i)
	}
	must(t, d.shift(testNote, 5000, 0))
	if i := d.item(testNote); i.X != 1600 {
		t.Fatalf("moving forgot the size: %+v", i)
	}
	for size, want := range map[float64]float64{-5: minNote, 0: minNote, 1e9: maxSize} {
		must(t, d.resize(testNote, size, 0, 0))
		if got := d.item(testNote).Size; got != want {
			t.Errorf("size %v became %v", size, got)
		}
	}
	if d.resize(testNote, math.NaN(), 0, 0) == nil || d.resize(testNote, 200, math.NaN(), 0) == nil || d.resize("other001", 200, 0, 0) != errGone {
		t.Fatal("accepted bad input")
	}
	if d.item(testNote).Size == 200 {
		t.Fatal("a refused resize changed the size")
	}

	copied, err := importDoc(&Node{}, []*Item{{Kind: "star", Size: 9999, X: 1900}, {Kind: "star"}})
	must(t, err)
	if big, usual := copied.Items[0], copied.Items[1]; big.Size != maxSize || big.X != boardW-maxSize || usual.Size != 0 {
		t.Fatalf("bad import: %+v %+v", big, usual)
	}
}
