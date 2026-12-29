package main

import (
	"slices"
	"testing"
)

func TestSign(t *testing.T) {
	for _, try := range []struct {
		name string
		old  *Ink
		text string
		want []string
	}{
		{"new", nil, "hi", []string{"me"}},
		{"added to", &Ink{Text: "hi", By: []string{"bo"}}, "hi you", []string{"bo", "me"}},
		{"again", &Ink{Text: "hi", By: []string{"me", "bo"}}, "hi you", []string{"me", "bo"}},
		{"replaced", &Ink{Text: "hi", By: []string{"bo"}}, "you", []string{"me"}},
		{"only the colour", &Ink{Text: "hi", By: []string{"bo"}}, "hi", []string{"bo"}},
		{"from before authors were kept", &Ink{Text: "hi"}, "hi you", []string{noRecord, "me"}},
		{"colour, from before", &Ink{Text: "hi"}, "hi", nil},
	} {
		next := &Ink{Text: try.text}
		next.sign(try.old, "me")
		if !slices.Equal(next.By, try.want) {
			t.Errorf("%s: got %q, want %q", try.name, next.By, try.want)
		}
	}
}

func TestAuthors(t *testing.T) {
	e := start(t, nil)
	ana, bo, cy := e.person(t), e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")
	cy.signIn("cy@example.com")
	path := "/api/boards/" + board
	ana.do("PATCH", path, map[string]string{"linkRole": "editor"}, nil)

	a, b := ana.open(board), bo.open(board)
	left := a.next("state").Doc.Root.ID
	b.next("state")
	a.send(Op{T: "split", ID: left, Dir: "v", Color: "red"})
	a.next("state")
	line := b.next("state").Doc.Root
	a.send(Op{T: "write", ID: left, Field: "text", Text: "one", Color: "red"})
	a.next("state")
	b.next("state")
	b.send(Op{T: "write", ID: line.B.ID, Field: "text", Text: "two", Color: "red"})
	b.next("state")
	b.send(Op{T: "eraseLine", ID: line.ID}) // joins what both wrote
	by := b.next("state").Doc.Root.Text.By
	if len(by) != 2 {
		t.Fatalf("got authors %q", by)
	}

	read := func(p person) map[string]string {
		t.Helper()
		names := map[string]string{}
		if code := p.do("GET", path+"/authors", nil, &names); code != 200 {
			t.Fatalf("authors: %d", code)
		}
		return names
	}
	if names := read(cy); len(names) != 2 || names[by[0]] != "ana" || names[by[1]] != "bo" {
		t.Fatalf("got %v", names)
	}
	must(t, e.store.deleteUser("bo@example.com"))
	if names := read(ana); len(names) != 1 {
		t.Fatalf("a deleted person is still named: %v", names)
	}
	ana.do("PATCH", path, map[string]string{"linkRole": "none"}, nil)
	if code := cy.do("GET", path+"/authors", nil, nil); code != 404 {
		t.Fatalf("a stranger got %d", code)
	}
}
