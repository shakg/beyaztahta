package main

import (
	"testing"
	"time"
)

type activityList struct {
	Entries []Entry
	Next    string
}

func (p person) activity(board string) activityList {
	p.t.Helper()
	var out activityList
	if code := p.do("GET", "/api/boards/"+board+"/activity", nil, &out); code != 200 {
		p.t.Fatalf("activity: %d", code)
	}
	return out
}

func wantActivity(t *testing.T, got []Entry, want ...Entry) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("got %d entries, want %d: %+v", len(got), len(want), got)
	}
	for i, w := range want {
		g := got[i]
		if g.Name != w.Name || g.Kind != w.Kind || g.Before != w.Before || g.After != w.After {
			t.Fatalf("entry %d: got %+v, want %+v", i, g, w)
		}
	}
}

func TestActivity(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")
	path := "/api/boards/" + board
	ana.do("PUT", path+"/members", map[string]string{"email": "bo@example.com", "role": "editor"}, nil)
	if code := bo.do("GET", path+"/activity", nil, nil); code != 403 {
		t.Fatalf("an editor read the log: %d", code)
	}

	b := bo.open(board)
	cell := b.next("state").Doc.Root.ID
	do := func(op Op) {
		t.Helper()
		op.ID, op.Color = cell, "red"
		b.send(op)
		b.next("state")
	}
	// Typing is one entry, there to read while it goes on. The zero byte is one
	// that PostgreSQL refuses.
	b.send(Op{T: "focus", ID: cell})
	for _, text := range []string{"p", "pl", "plan\x00"} {
		do(Op{T: "write", Field: "text", Text: text})
	}
	wantActivity(t, ana.activity(board).Entries, Entry{Name: "bo", Kind: "write", After: "plan\x00"})
	b.send(Op{T: "focus"})

	pause := func() { time.Sleep(3 * time.Millisecond) } // entries are in order of their time
	pause()
	do(Op{T: "split", Dir: "v"}) // lines aren't logged
	do(Op{T: "eraseCell"})
	pause()
	do(Op{T: "undo"})
	pause()
	do(Op{T: "deleteCell"})
	b.ws.CloseNow()

	want := []Entry{
		{Name: "bo", Kind: "deleteCell", Before: "plan"},
		{Name: "bo", Kind: "undo", After: "plan"},
		{Name: "bo", Kind: "eraseCell", Before: "plan"},
		{Name: "bo", Kind: "write", After: "plan"},
	}
	// Whatever is only in memory is saved before the server stops.
	a := ana.open(board)
	root := a.next("state").Doc.Root.ID
	a.send(Op{T: "write", ID: root, Field: "title", Text: "last", Color: "red"})
	a.next("state")
	e.hub.close()
	want = append([]Entry{{Name: "ana", Kind: "write", After: "last"}}, want...)
	list, err := e.store.activity(board, "")
	must(t, err)
	wantActivity(t, list, want...)
	list, err = e.store.activity(board, list[1].ID)
	must(t, err)
	wantActivity(t, list, want[2:]...)

	// Old entries go, and so do those of someone who is deleted.
	_, err = e.store.db.Exec(`UPDATE activity SET at = $1 WHERE kind = 'undo'`, activityCutoff())
	must(t, err)
	must(t, e.store.forgetOldActivity())
	var left int
	must(t, e.store.db.QueryRow(`SELECT count(*) FROM activity`).Scan(&left))
	if left != 4 {
		t.Fatalf("%d entries left, want 4", left)
	}
	must(t, e.store.deleteUser("bo@example.com"))
	list, err = e.store.activity(board, "")
	must(t, err)
	wantActivity(t, list, want[0])
}

func TestActivityPages(t *testing.T) {
	e := start(t, nil)
	ana := e.person(t)
	board := ana.signIn("ana@example.com")
	_, err := e.store.db.Exec(`INSERT INTO activity SELECT 'e' || n, $1, (SELECT id FROM users), $2, 'write', '', 'x'
		FROM generate_series(1, 150) n`, board, time.Now().UnixMilli()) // all at the same moment
	must(t, err)
	first := ana.activity(board)
	var rest activityList
	ana.do("GET", "/api/boards/"+board+"/activity?before="+first.Next, nil, &rest)
	seen := map[string]bool{}
	for _, e := range append(first.Entries, rest.Entries...) {
		seen[e.ID] = true
	}
	if len(first.Entries) != activityPage || len(seen) != 150 || rest.Next != "" {
		t.Fatalf("got %d, then %d, %d different", len(first.Entries), len(rest.Entries), len(seen))
	}
}
