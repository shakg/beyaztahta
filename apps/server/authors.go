package main

import (
	"net/http"
	"slices"
	"unicode/utf8"
)

// Ink remembers who wrote it as user ids. The names come from here when someone
// asks, so they go with a deleted account.

// noRecord stands for whoever wrote before authors were kept.
const noRecord = ""

func (i *Ink) authors() []string {
	if len(i.By) == 0 {
		return []string{noRecord}
	}
	return i.By
}

func addAuthors(by []string, more ...string) []string {
	by = slices.Clone(by)
	for _, id := range more {
		if !slices.Contains(by, id) {
			by = append(by, id)
		}
	}
	return by
}

// sign works out who wrote next, which user just put in place of old.
func (next *Ink) sign(old *Ink, user string) {
	switch {
	case next == nil:
	case old == nil || replaced(old.Text, next.Text):
		next.By = []string{user}
	case old.Text == next.Text: // another colour
		next.By = old.By
	default:
		next.By = addAuthors(old.authors(), user)
	}
}

// replaced reports whether nothing of old is left at either end of next.
func replaced(old, next string) bool {
	a, _ := utf8.DecodeRuneInString(old)
	b, _ := utf8.DecodeRuneInString(next)
	c, _ := utf8.DecodeLastRuneInString(old)
	d, _ := utf8.DecodeLastRuneInString(next)
	return a != b && c != d
}

// getAuthors names everyone who wrote something that is on the board now.
func (s *Server) getAuthors(w http.ResponseWriter, _ *http.Request, b *Board) {
	doc, err := s.hub.currentDoc(b.ID)
	if err != nil {
		serverError(w, err)
		return
	}
	var ids []string
	doc.Root.cells(func(n *Node) {
		for _, ink := range []*Ink{n.Title, n.Text} {
			if ink != nil {
				ids = addAuthors(ids, ink.By...)
			}
		}
	})
	for _, i := range doc.Items {
		if i.Text != nil {
			ids = addAuthors(ids, i.Text.By...)
		}
	}
	names, err := s.store.names(ids)
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, names)
}

func (s *Store) names(ids []string) (map[string]string, error) {
	rows, err := s.db.Query(`SELECT id, name FROM users WHERE id = ANY($1)`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, name string
		if err := rows.Scan(&id, &name); err != nil {
			return nil, err
		}
		out[id] = name
	}
	return out, rows.Err()
}
