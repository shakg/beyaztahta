package main

import (
	"slices"
	"testing"
)

func TestMarks(t *testing.T) {
	d := newDoc()
	first := d.Root.ID
	must(t, d.split(first, "v", "black"))
	second := d.Root.B.ID
	bold := Mark{From: 0, To: 2, Bold: true}
	struck := Mark{From: 1, To: 4, Struck: true}
	must(t, d.write(first, "text", "😀 a", "black", bold)) // an emoji is two units
	must(t, d.write(second, "text", "gone", "black", struck))
	for name, bad := range map[string][]Mark{
		"past the end": {{From: 0, To: 5, Bold: true}},
		"empty":        {{From: 1, To: 1, Bold: true}},
		"no look":      {{From: 0, To: 1}},
		"overlapping":  {{From: 0, To: 2, Bold: true}, {From: 1, To: 3, Struck: true}},
		"negative":     {{From: -1, To: 2, Bold: true}},
	} {
		if d.write(first, "text", "😀 a", "black", bad...) == nil {
			t.Errorf("%s: accepted", name)
		}
		if _, err := importDoc(&Node{Text: &Ink{Text: "😀 a", Color: "black", Marks: bad}}, nil); err != errBadFile {
			t.Errorf("%s: imported", name)
		}
	}
	must(t, d.eraseLine(d.Root.ID))
	want := []Mark{bold, {From: 6, To: 9, Struck: true}}
	if got := d.Root.Text; got.Text != "😀 a\ngone" || !slices.Equal(got.Marks, want) {
		t.Fatalf("joined: %+v", got)
	}
	copied, err := importDoc(d.Root, nil)
	must(t, err)
	if !slices.Equal(copied.Root.Text.Marks, want) {
		t.Fatal("import lost the marks")
	}
}
