package main

import (
	"encoding/json"
	"errors"
	"math"
	"slices"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// The board is 2000 x 1000 units: one unit is one millimetre of a real
// 200 x 100 cm whiteboard. Every client lays text out in these units and then
// scales the result, so the board looks the same on every screen.
// apps/web/src/board.ts mirrors these limits.
const (
	boardW   = 2000.0
	boardH   = 1000.0
	minCellW = 220.0
	minCellH = 140.0

	maxTitle   = 60
	maxText    = 1500
	maxSmudges = 8
)

// opError is a refusal whose text is shown to the person as is.
type opError string

func (e opError) Error() string { return string(e) }

const (
	errGone     = opError("Someone just erased that.")
	errNoRoom   = opError("There is no room for another line here.")
	errTooLong  = opError("This space is full. Erase something first.")
	errLastCell = opError("This is the whole board. Wipe it instead.")
	errCantJoin = opError("Erase the lines or text next to it first.")
)

var errBadOp = errors.New("malformed operation")

type Ink struct {
	Text  string   `json:"text"`
	Color string   `json:"color"`
	Marks []Mark   `json:"marks,omitempty"`
	By    []string `json:"by,omitempty"` // who wrote it, see authors.go
}

// Mark makes part of a text bold, italic or struck through. From and To count
// UTF-16 units, as browsers do.
type Mark struct {
	From   int  `json:"from"`
	To     int  `json:"to"`
	Bold   bool `json:"b,omitempty"`
	Italic bool `json:"i,omitempty"`
	Struck bool `json:"s,omitempty"`
}

func units(text string) int {
	n := 0
	for _, r := range text {
		n += utf16.RuneLen(r)
	}
	return n
}

// validMarks reports whether marks are in order, apart and inside the text.
func validMarks(text string, marks []Mark) bool {
	at := 0
	for _, m := range marks {
		if m.From < at || m.To <= m.From || !(m.Bold || m.Italic || m.Struck) {
			return false
		}
		at = m.To
	}
	return at == 0 || at <= units(text)
}

// Style is how the writing in a cell looks. What is empty has the default: large
// letters that start at the top left.
type Style struct {
	TitleSize int    `json:"titleSize,omitempty"`
	TextSize  int    `json:"textSize,omitempty"`
	Align     string `json:"align,omitempty"`  // "center" or "right"
	VAlign    string `json:"valign,omitempty"` // "middle" or "bottom"
}

const (
	minFont = 12
	maxFont = 200
)

// UnmarshalJSON also reads the sizes of older boards, which had names.
func (s *Style) UnmarshalJSON(raw []byte) error {
	type plain Style
	in := struct {
		*plain
		Title string `json:"title"`
		Text  string `json:"text"`
	}{plain: (*plain)(s)}
	if err := json.Unmarshal(raw, &in); err != nil {
		return err
	}
	named := func(size *int, name string, s, m, xl int) {
		switch name {
		case "":
		case "s":
			*size = s
		case "m":
			*size = m
		case "xl":
			*size = xl
		default:
			*size = -1 // not valid
		}
	}
	named(&s.TitleSize, in.Title, 34, 48, 100)
	named(&s.TextSize, in.Text, 25, 40, 80)
	return nil
}

func (s *Style) valid() bool {
	in := func(v string, all ...string) bool { return v == "" || slices.Contains(all, v) }
	size := func(n int) bool { return n == 0 || n >= minFont && n <= maxFont }
	return s == nil || size(s.TitleSize) && size(s.TextSize) &&
		in(s.Align, "center", "right") && in(s.VAlign, "middle", "bottom")
}

// copy returns nil for the default style, so that it isn't stored.
func (s *Style) copy() *Style {
	if s == nil || *s == (Style{}) {
		return nil
	}
	c := *s
	return &c
}

// Node is a cell (Dir == "") or a line that splits its area in two.
// Pos is absolute, so erasing or moving one line never shifts the others.
type Node struct {
	ID string `json:"id"`

	Title *Ink   `json:"title,omitempty"`
	Text  *Ink   `json:"text,omitempty"`
	Style *Style `json:"style,omitempty"`

	Dir   string  `json:"dir,omitempty"` // "v": top to bottom, "h": left to right
	Pos   float64 `json:"pos,omitempty"`
	Color string  `json:"color,omitempty"`
	A     *Node   `json:"a,omitempty"`
	B     *Node   `json:"b,omitempty"`
}

type Rect struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// Smudge marks where ink was erased. It never holds the erased text.
type Smudge struct {
	Rect
	Color string `json:"color"`
}

type Doc struct {
	Root    *Node    `json:"root"`
	Smudges []Smudge `json:"smudges"`
	Items   []*Item  `json:"items,omitempty"` // the last one lies on top
}

func newDoc() *Doc {
	return &Doc{Root: &Node{ID: randomID(6)}, Smudges: []Smudge{}}
}

func (n *Node) leaf() bool  { return n.Dir == "" }
func (n *Node) empty() bool { return n.leaf() && n.Title == nil && n.Text == nil }

func (n *Node) cells(fn func(*Node)) {
	if n.leaf() {
		fn(n)
		return
	}
	n.A.cells(fn)
	n.B.cells(fn)
}

func (n *Node) areas(r Rect) (Rect, Rect) {
	a, b := r, r
	if n.Dir == "v" {
		a.W = n.Pos - r.X
		b.X, b.W = n.Pos, r.X+r.W-n.Pos
	} else {
		a.H = n.Pos - r.Y
		b.Y, b.H = n.Pos, r.Y+r.H-n.Pos
	}
	return a, b
}

func (d *Doc) find(id string) (*Node, Rect) {
	return find(d.Root, Rect{0, 0, boardW, boardH}, id)
}

func find(n *Node, r Rect, id string) (*Node, Rect) {
	if n.ID == id {
		return n, r
	}
	if n.leaf() {
		return nil, r
	}
	ra, rb := n.areas(r)
	if m, mr := find(n.A, ra, id); m != nil {
		return m, mr
	}
	return find(n.B, rb, id)
}

func (d *Doc) cell(id string) (*Node, Rect, error) {
	n, r := d.find(id)
	if n == nil || !n.leaf() {
		return nil, r, errGone
	}
	return n, r, nil
}

func (d *Doc) line(id string) (*Node, Rect, error) {
	n, r := d.find(id)
	if n == nil || n.leaf() {
		return nil, r, errGone
	}
	return n, r, nil
}

// ink returns the writing on a post-it or in one field of a cell, or nil.
func (d *Doc) ink(id, field string) *Ink {
	if i := d.item(id); i != nil {
		return i.Text
	}
	n, _ := d.find(id)
	switch {
	case n == nil:
		return nil
	case field == "title":
		return n.Title
	}
	return n.Text
}

func validColor(c string) bool {
	switch c {
	case "black", "blue", "red", "green":
		return true
	}
	return false
}

func (d *Doc) split(id, dir, color string) error {
	if (dir != "v" && dir != "h") || !validColor(color) {
		return errBadOp
	}
	n, r, err := d.cell(id)
	if err != nil {
		return err
	}
	pos := math.Round(r.X + r.W/2)
	if dir == "h" {
		pos = math.Round(r.Y + r.H/2)
	}
	if (dir == "v" && r.W < 2*minCellW) || (dir == "h" && r.H < 2*minCellH) {
		return errNoRoom
	}
	old := *n // keeps its id, so whoever refers to the cell still finds it
	*n = Node{ID: randomID(6), Dir: dir, Pos: pos, Color: color, A: &old, B: &Node{ID: randomID(6), Style: n.Style.copy()}}
	return nil
}

func (d *Doc) write(id, field, text, color string, marks ...Mark) error {
	if !validColor(color) || !utf8.ValidString(text) || !validMarks(text, marks) {
		return errBadOp
	}
	if i := d.item(id); i != nil {
		return i.write(field, text, color, marks)
	}
	n, _, err := d.cell(id)
	if err != nil {
		return err
	}
	slot, limit := &n.Text, maxText
	switch field {
	case "text":
	case "title":
		slot, limit = &n.Title, maxTitle
		text = strings.ReplaceAll(text, "\n", " ")
	default:
		return errBadOp
	}
	if utf8.RuneCountInString(text) > limit {
		return errTooLong
	}
	if strings.TrimSpace(text) == "" {
		*slot = nil
		return nil
	}
	*slot = &Ink{Text: text, Color: color, Marks: marks}
	return nil
}

// restyle changes how the writing in a cell looks, or in every cell if id is empty.
func (d *Doc) restyle(id string, s *Style) error {
	if !s.valid() {
		return errBadOp
	}
	if id == "" {
		d.Root.cells(func(n *Node) { n.Style = s.copy() })
		return nil
	}
	n, _, err := d.cell(id)
	if err != nil {
		return err
	}
	n.Style = s.copy()
	return nil
}

func (d *Doc) move(id string, pos float64) error {
	n, r, err := d.line(id)
	if err != nil {
		return err
	}
	if math.IsNaN(pos) || math.IsInf(pos, 0) {
		return errBadOp
	}
	lo, hi, gap := r.X, r.X+r.W, minCellW
	if n.Dir == "h" {
		lo, hi, gap = r.Y, r.Y+r.H, minCellH
	}
	lo = math.Max(lo, extreme(n.A, n.Dir, lo, math.Max)) + gap
	hi = math.Min(hi, extreme(n.B, n.Dir, hi, math.Min)) - gap
	n.Pos = math.Round(math.Min(math.Max(pos, lo), hi))
	return nil
}

// extreme returns the outermost position among the lines in n that run in dir.
func extreme(n *Node, dir string, acc float64, pick func(a, b float64) float64) float64 {
	if n.leaf() {
		return acc
	}
	if n.Dir == dir {
		acc = pick(acc, n.Pos)
	}
	return extreme(n.B, dir, extreme(n.A, dir, acc, pick), pick)
}

func (d *Doc) eraseLine(id string) error {
	n, r, err := d.line(id)
	if err != nil {
		return err
	}
	dir, pos, color := n.Dir, n.Pos, n.Color
	merged, err := join(n.A, n.B, dir)
	if err != nil {
		return err
	}
	*n = *merged
	s := Rect{pos - 12, r.Y, 24, r.H}
	if dir == "h" {
		s = Rect{r.X, pos - 12, r.W, 24}
	}
	d.smudge(s, color)
	return nil
}

// join merges the two sides of an erased line. It changes nothing on failure.
func join(a, b *Node, dir string) (*Node, error) {
	switch {
	case a.empty():
		return b, nil
	case b.empty():
		return a, nil
	case a.leaf() && b.leaf():
		m := &Node{ID: a.ID, Title: a.Title, Style: a.Style}
		parts, color, by := []string{}, "", []string{}
		var marks []Mark
		at := 0
		add := func(i *Ink) {
			if i == nil {
				return
			}
			for _, m := range i.Marks {
				m.From, m.To = m.From+at, m.To+at
				marks = append(marks, m)
			}
			at += units(i.Text) + 1 // the new line between two parts
			parts = append(parts, i.Text)
			by = addAuthors(by, i.authors()...)
			if color == "" {
				color = i.Color
			}
		}
		add(a.Text)
		if m.Title == nil {
			m.Title = b.Title
		} else {
			add(b.Title)
		}
		add(b.Text)
		if text := strings.Join(parts, "\n"); text != "" {
			if utf8.RuneCountInString(text) > maxText {
				return nil, errTooLong
			}
			m.Text = &Ink{Text: text, Color: color, Marks: marks, By: by}
		}
		return m, nil
	case a.Dir == dir:
		m, err := join(a.B, b, dir)
		if err != nil {
			return nil, err
		}
		a.B = m
		return a, nil
	case b.Dir == dir:
		m, err := join(a, b.A, dir)
		if err != nil {
			return nil, err
		}
		b.A = m
		return b, nil
	}
	return nil, errCantJoin
}

func (d *Doc) eraseCell(id string) error {
	n, r, err := d.cell(id)
	if err != nil {
		return err
	}
	d.smudgeCell(n, r)
	n.Title, n.Text = nil, nil
	return nil
}

// deleteCell removes a cell, its writing and the line beside it. Whatever is on
// the other side of that line takes over the space.
func (d *Doc) deleteCell(id string) error {
	n, r, err := d.cell(id)
	if err != nil {
		return err
	}
	p := parent(d.Root, id)
	if p == nil {
		return errLastCell
	}
	d.smudgeCell(n, r)
	if p.A == n {
		*p = *p.B
	} else {
		*p = *p.A
	}
	return nil
}

// place moves a cell to one side of another, which gives up half its area, or
// swaps the two. It changes nothing on failure.
func (d *Doc) place(id, to, side string) error {
	n, _, err := d.cell(id)
	if err != nil {
		return err
	}
	target, _, err := d.cell(to)
	if err != nil {
		return err
	}
	if id == to {
		return errBadOp
	}
	if side == "swap" {
		*n, *target = *target, *n
		return nil
	}

	line := Node{ID: randomID(6), Dir: "v"}
	switch side {
	case "left", "right":
	case "top", "bottom":
		line.Dir = "h"
	default:
		return errBadOp
	}
	next := &Doc{Root: d.Root.clone()}
	p := parent(next.Root, id)
	line.Color = p.Color
	moved, rest := p.A, p.B
	if moved.ID != id {
		moved, rest = rest, moved
	}
	*p = *rest

	target, r := next.find(to)
	size, least, start := r.W, minCellW, r.X
	if line.Dir == "h" {
		size, least, start = r.H, minCellH, r.Y
	}
	if size < 2*least {
		return errNoRoom
	}
	line.Pos = math.Round(start + size/2)
	stay := *target
	line.A, line.B = &stay, moved
	if side == "left" || side == "top" {
		line.A, line.B = moved, &stay
	}
	*target = line
	d.Root = next.Root
	return nil
}

func (n *Node) clone() *Node {
	c := *n
	if !n.leaf() {
		c.A, c.B = n.A.clone(), n.B.clone()
	}
	return &c
}

func parent(n *Node, id string) *Node {
	if n.leaf() {
		return nil
	}
	if n.A.ID == id || n.B.ID == id {
		return n
	}
	if p := parent(n.A, id); p != nil {
		return p
	}
	return parent(n.B, id)
}

func (d *Doc) wipe() {
	d.eachCell(d.Root, Rect{0, 0, boardW, boardH})
	d.Root = &Node{ID: randomID(6)}
	d.Items = nil
}

func (d *Doc) eachCell(n *Node, r Rect) {
	if n.leaf() {
		d.smudgeCell(n, r)
		return
	}
	ra, rb := n.areas(r)
	d.eachCell(n.A, ra)
	d.eachCell(n.B, rb)
}

func (d *Doc) smudgeCell(n *Node, r Rect) {
	if n.empty() {
		return
	}
	ink, lines := n.Title, 1.0
	if n.Text != nil {
		ink = n.Text
		lines += math.Ceil(float64(utf8.RuneCountInString(ink.Text))*22/r.W) + float64(strings.Count(ink.Text, "\n"))
	}
	s := Rect{r.X + 20, r.Y + 20, r.W * 0.75, math.Min(r.H-40, lines*70)}
	if n.Style != nil {
		share := map[string]float64{"center": 0.5, "right": 1, "middle": 0.5, "bottom": 1}
		s.X += (r.W - 40 - s.W) * share[n.Style.Align]
		s.Y += (r.H - 40 - s.H) * share[n.Style.VAlign]
	}
	d.smudge(s, ink.Color)
}

func (d *Doc) smudge(r Rect, color string) {
	d.Smudges = append(d.Smudges, Smudge{r, color})
	if extra := len(d.Smudges) - maxSmudges; extra > 0 {
		d.Smudges = d.Smudges[extra:]
	}
}
