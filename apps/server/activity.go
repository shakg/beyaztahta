package main

import (
	"log"
	"net/http"
	"slices"
	"strings"
	"time"
)

// The activity log tells a board's owner who wrote and erased what. It keeps
// erased writing, so it is short-lived: pages/privacy.html promises these days.
const (
	activityDays = 30
	activityPage = 100
	typingPause  = 5 * time.Minute // writing on after this long is a new entry
)

// Entry is one thing a person did to the writing, stickers or post-its on a
// board. Changes to the lines alone and moving things aren't logged.
type Entry struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	At     int64  `json:"at"`   // Unix milliseconds
	Kind   string `json:"kind"` // write, stick, peel, eraseCell, deleteCell, wipe, template or undo
	Before string `json:"before"`
	After  string `json:"after"`

	userID string
	slot   string // write: the cell and field, while they are typing
}

func newEntry(c *Client, kind, before, after string) *Entry {
	return &Entry{ID: randomID(12), Name: c.user.Name, At: time.Now().UnixMilli(), Kind: kind, Before: before, After: after, userID: c.user.ID}
}

func (i *Ink) text() string {
	if i == nil {
		return ""
	}
	return i.Text
}

// written returns all the writing in n, with an empty line between cells.
func (n *Node) written() string {
	var cells []string
	n.cells(func(c *Node) {
		var parts []string
		for _, ink := range []*Ink{c.Title, c.Text} {
			if ink != nil {
				parts = append(parts, ink.Text)
			}
		}
		if parts != nil {
			cells = append(cells, strings.Join(parts, "\n"))
		}
	})
	return strings.Join(cells, "\n\n")
}

// affected returns the writing that op is about to change.
func (d *Doc) affected(op Op) string {
	switch op.T {
	case "write":
		return d.ink(op.ID, op.Field).text()
	case "eraseCell", "deleteCell":
		if n, _ := d.find(op.ID); n != nil {
			return n.written()
		}
	case "peel":
		if i := d.item(op.ID); i != nil {
			return i.written()
		}
	case "wipe", "template":
		var all []string
		if text := d.Root.written(); text != "" {
			all = append(all, text)
		}
		for _, i := range d.Items {
			all = append(all, i.written())
		}
		return strings.Join(all, "\n\n")
	}
	return ""
}

// typed adds a change to what c is typing. That stays in memory until they are
// done, so that typing costs no extra trips to the database.
func (h *Hub) typed(r *Room, c *Client, op Op, before, after string) {
	if before == after {
		return
	}
	slot := op.ID + "/" + op.Field
	if e := c.typing; e != nil && e.slot == slot && e.After == before && time.Since(time.UnixMilli(e.At)) < typingPause {
		e.After, e.At = after, time.Now().UnixMilli()
		return
	}
	h.stopTyping(r, c)
	c.typing = newEntry(c, "write", before, after)
	c.typing.slot = slot
}

// stopTyping logs what c typed. Call it with the room locked.
func (h *Hub) stopTyping(r *Room, c *Client) {
	e := c.typing
	c.typing = nil
	if e != nil && e.Before != e.After {
		r.log = append(r.log, e)
		h.changed(r)
	}
}

// unsaved returns the entries that may not be in the database yet.
func (h *Hub) unsaved(boardID string) []Entry {
	h.mu.Lock()
	r := h.rooms[boardID]
	h.mu.Unlock()
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []Entry
	for _, e := range r.log {
		out = append(out, *e)
	}
	for c := range r.clients {
		if e := c.typing; e != nil && e.Before != e.After {
			out = append(out, *e)
		}
	}
	return out
}

// getActivity lists the latest entries first. next, if set, asks for older ones.
func (s *Server) getActivity(w http.ResponseWriter, r *http.Request, b *Board) {
	before := r.URL.Query().Get("before")
	// Memory first: an entry saved in between shows up twice instead of never.
	var fresh []Entry
	if before == "" {
		fresh = s.hub.unsaved(b.ID)
	}
	list, err := s.store.activity(b.ID, before)
	if err != nil {
		serverError(w, err)
		return
	}
	next := ""
	if len(list) == activityPage {
		next = list[len(list)-1].ID
	}
	for _, e := range fresh {
		if !slices.ContainsFunc(list, func(o Entry) bool { return o.ID == e.ID }) {
			list = append(list, e)
		}
	}
	slices.SortStableFunc(list, func(a, b Entry) int { return int(b.At - a.At) })
	writeJSON(w, map[string]any{"entries": list, "next": next})
}

func activityCutoff() int64 { return time.Now().AddDate(0, 0, -activityDays).UnixMilli() }

// activity returns a page of entries, the latest ones or those before an entry.
func (s *Store) activity(boardID, before string) ([]Entry, error) {
	rows, err := s.db.Query(`SELECT a.id, u.name, a.at, a.kind, a.before, a.after
		FROM activity a JOIN users u ON u.id = a.user_id
		WHERE a.board_id = $1 AND a.at > $2
			AND ($3 = '' OR (a.at, a.id) < (SELECT at, id FROM activity WHERE id = $3 AND board_id = $1))
		ORDER BY a.at DESC, a.id DESC LIMIT $4`, boardID, activityCutoff(), before, activityPage)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Entry{}
	for rows.Next() {
		var e Entry
		if err := rows.Scan(&e.ID, &e.Name, &e.At, &e.Kind, &e.Before, &e.After); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

// save stores the board and what was done to it. Entries whose board or person
// was deleted in the meantime are dropped.
func (s *Store) save(boardID string, raw []byte, entries []*Entry) error {
	if len(entries) == 0 {
		return s.saveDoc(boardID, raw)
	}
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE boards SET doc = $1 WHERE id = $2`, string(raw), boardID); err != nil {
		return err
	}
	clean := func(s string) string { return strings.ReplaceAll(s, "\x00", "") } // PostgreSQL can't store it
	for _, e := range entries {
		if _, err := tx.Exec(`INSERT INTO activity (id, board_id, user_id, at, kind, before, after)
			SELECT $1, b.id, u.id, $4, $5, $6, $7 FROM boards b, users u WHERE b.id = $2 AND u.id = $3
			ON CONFLICT (id) DO NOTHING`, e.ID, boardID, e.userID, e.At, e.Kind, clean(e.Before), clean(e.After)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) forgetOldActivity() error {
	_, err := s.db.Exec(`DELETE FROM activity WHERE at <= $1`, activityCutoff())
	return err
}

// forgetHourly also covers boards that nobody opens any more.
func (s *Store) forgetHourly() {
	for ; ; time.Sleep(time.Hour) {
		if err := s.forgetOldActivity(); err != nil {
			log.Printf("delete old activity: %v", err)
		}
	}
}
