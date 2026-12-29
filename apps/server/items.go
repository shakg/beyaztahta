package main

import (
	"math"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// Things stuck on the board: post-its and stickers. They lie on top of the
// writing and stay where they were put when the lines under them change.
// apps/web/src/items.ts mirrors these limits.
const (
	kindNote    = "note"
	noteSize    = 200.0
	stickerSize = 120.0 // both are what they start at

	minNote    = 120.0
	minSticker = 60.0
	maxSize    = 600.0

	maxItems = 100
	maxNote  = 200
)

const (
	errItemsFull = opError("The board is full of stickers and post-its. Remove one first.")
	errNoteFull  = opError("This post-it is full.")
)

var (
	stickers = []string{"star", "heart", "smile", "thumb", "tick", "cross", "question", "warning", "bulb", "fire", "flag", "clock"}
	papers   = []string{"yellow", "pink", "blue", "green"}

	itemID = regexp.MustCompile(`^[a-z0-9]{8,24}$`)
)

// Item is a post-it or a sticker. X and Y are its top left corner.
type Item struct {
	ID    string  `json:"id"`
	Kind  string  `json:"kind"` // "note", or the name of a sticker
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	Size  float64 `json:"size,omitempty"`  // width and height, 0 for the usual size
	Paper string  `json:"paper,omitempty"` // notes only
	Text  *Ink    `json:"text,omitempty"`  // notes only
}

func (i *Item) size() float64 {
	switch {
	case i.Size != 0:
		return i.Size
	case i.Kind == kindNote:
		return noteSize
	}
	return stickerSize
}

// scale changes the size, as far as that goes.
func (i *Item) scale(size float64) error {
	if math.IsNaN(size) || math.IsInf(size, 0) {
		return errBadOp
	}
	least := minSticker
	if i.Kind == kindNote {
		least = minNote
	}
	i.Size = math.Round(math.Min(math.Max(size, least), maxSize))
	return nil
}

func (i *Item) put(x, y float64) error {
	if math.IsNaN(x) || math.IsInf(x, 0) || math.IsNaN(y) || math.IsInf(y, 0) {
		return errBadOp
	}
	size := i.size()
	i.X = math.Round(math.Min(math.Max(x, 0), boardW-size))
	i.Y = math.Round(math.Min(math.Max(y, 0), boardH-size))
	return nil
}

func validItem(kind, paper string) bool {
	if kind == kindNote {
		return slices.Contains(papers, paper)
	}
	return paper == "" && slices.Contains(stickers, kind)
}

func (d *Doc) item(id string) *Item {
	for _, i := range d.Items {
		if i.ID == id {
			return i
		}
	}
	return nil
}

// stick puts a new item on the board. Its id comes from the browser, which can
// then show it and write on it without waiting.
func (d *Doc) stick(id, kind, paper string, x, y float64) error {
	if !itemID.MatchString(id) || !validItem(kind, paper) || d.item(id) != nil {
		return errBadOp
	}
	if n, _ := d.find(id); n != nil {
		return errBadOp
	}
	if len(d.Items) >= maxItems {
		return errItemsFull
	}
	i := &Item{ID: id, Kind: kind, Paper: paper}
	if err := i.put(x, y); err != nil {
		return err
	}
	d.Items = append(d.Items, i)
	return nil
}

// shift moves an item, and lays it on top of the others.
func (d *Doc) shift(id string, x, y float64) error {
	i := d.item(id)
	if i == nil {
		return errGone
	}
	if err := i.put(x, y); err != nil {
		return err
	}
	d.Items = append(slices.DeleteFunc(d.Items, func(o *Item) bool { return o == i }), i)
	return nil
}

// resize also places the item, which may have to make way for the edge of the board.
func (d *Doc) resize(id string, size, x, y float64) error {
	i := d.item(id)
	if i == nil {
		return errGone
	}
	next := *i
	if err := next.scale(size); err != nil {
		return err
	}
	if err := next.put(x, y); err != nil {
		return err
	}
	*i = next
	return nil
}

func (d *Doc) peel(id string) error {
	i := d.item(id)
	if i == nil {
		return errGone
	}
	d.Items = slices.DeleteFunc(d.Items, func(o *Item) bool { return o == i })
	return nil
}

func (i *Item) write(field, text, color string, marks []Mark) error {
	if i.Kind != kindNote || field != "text" {
		return errBadOp
	}
	if utf8.RuneCountInString(text) > maxNote {
		return errNoteFull
	}
	i.Text = nil
	if strings.TrimSpace(text) != "" {
		i.Text = &Ink{Text: text, Color: color, Marks: marks}
	}
	return nil
}

// name is what the activity log calls it, such as "Star sticker".
func (i *Item) name() string {
	what, sort := i.Kind, " sticker"
	if i.Kind == kindNote {
		what, sort = i.Paper, " post-it"
	}
	return strings.ToUpper(what[:1]) + what[1:] + sort
}

// written returns the name, and what is written on it.
func (i *Item) written() string {
	if i.Text == nil {
		return i.name()
	}
	return i.name() + "\n" + i.Text.Text
}

// writable says whether there is something with this id to write on.
func (d *Doc) writable(id string) error {
	if i := d.item(id); i != nil && i.Kind == kindNote {
		return nil
	}
	_, _, err := d.cell(id)
	return err
}

// importedItems copies items from a file, under new ids.
func importedItems(in []*Item) ([]*Item, error) {
	if len(in) > maxItems {
		return nil, errBadFile
	}
	var out []*Item
	for _, i := range in {
		if i == nil || !validItem(i.Kind, i.Paper) || (i.Kind != kindNote && i.Text != nil) {
			return nil, errBadFile
		}
		text, err := importedInk(i.Text, maxNote)
		if err != nil {
			return nil, err
		}
		c := &Item{ID: randomID(6), Kind: i.Kind, Paper: i.Paper, Text: text}
		if i.Size != 0 && c.scale(i.Size) != nil {
			return nil, errBadFile
		}
		if c.put(i.X, i.Y) != nil {
			return nil, errBadFile
		}
		out = append(out, c)
	}
	return out, nil
}
