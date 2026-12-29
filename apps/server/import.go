package main

import (
	"math"
	"strings"
	"unicode/utf8"
)

const errBadFile = opError("This file isn’t a valid board, so nothing was imported.")

// importDoc makes a board from the root and items of an exported one. They come
// from a file, so they are checked in full and rebuilt.
func importDoc(in *Node, items []*Item) (*Doc, error) {
	root, err := imported(in, Rect{0, 0, boardW, boardH})
	if err != nil {
		return nil, err
	}
	d := newDoc()
	d.Root = root
	d.Items, err = importedItems(items)
	if err != nil {
		return nil, err
	}
	return d, nil
}

// imported copies the parts of a node that a board can hold, under new ids.
// Every line must leave room on both sides, which also limits how deep it goes.
func imported(in *Node, r Rect) (*Node, error) {
	if in == nil {
		return nil, errBadFile
	}
	n := &Node{ID: randomID(6)}
	if in.leaf() {
		if in.A != nil || in.B != nil {
			return nil, errBadFile
		}
		var err error
		if n.Title, err = importedInk(in.Title, maxTitle); err != nil {
			return nil, err
		}
		if n.Title != nil {
			n.Title.Text = strings.ReplaceAll(n.Title.Text, "\n", " ")
		}
		if !in.Style.valid() {
			return nil, errBadFile
		}
		n.Style = in.Style.copy()
		n.Text, err = importedInk(in.Text, maxText)
		return n, err
	}

	n.Dir, n.Pos, n.Color = in.Dir, math.Round(in.Pos), in.Color
	lo, hi := r.X+minCellW, r.X+r.W-minCellW
	if n.Dir == "h" {
		lo, hi = r.Y+minCellH, r.Y+r.H-minCellH
	}
	if (n.Dir != "v" && n.Dir != "h") || !validColor(n.Color) || !(n.Pos >= lo && n.Pos <= hi) {
		return nil, errBadFile
	}
	ra, rb := n.areas(r)
	var err error
	if n.A, err = imported(in.A, ra); err != nil {
		return nil, err
	}
	n.B, err = imported(in.B, rb)
	return n, err
}

func importedInk(in *Ink, limit int) (*Ink, error) {
	if in == nil || strings.TrimSpace(in.Text) == "" {
		return nil, nil
	}
	if !validColor(in.Color) || !utf8.ValidString(in.Text) || utf8.RuneCountInString(in.Text) > limit || !validMarks(in.Text, in.Marks) {
		return nil, errBadFile
	}
	return &Ink{Text: in.Text, Color: in.Color, Marks: in.Marks}, nil
}
