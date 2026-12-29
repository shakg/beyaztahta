package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"
)

// A template is the layout of a board to start others from: its lines, titles,
// text sizes and alignment. Everyone has their own, which nobody else sees. The
// ready-made ones are in apps/web/src/templates.ts.

const maxTemplates = 50 // that one person can have

const (
	errTooManyTemplates = opError("You have 50 templates, which is the most you can have. Delete one first.")
	errOccupied         = opError("Someone has just put something on this board, so nothing was replaced. Try again.")
)

type Template struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Board *Node  `json:"board"`
}

// layout copies the lines, titles and styles under new ids. Nil means the board is malformed.
func layout(root *Node) *Node {
	n, err := imported(root, Rect{0, 0, boardW, boardH})
	if err != nil {
		return nil
	}
	n.cells(func(c *Node) { c.Text = nil })
	return n
}

// occupied says whether there is anything on the board besides lines.
func (d *Doc) occupied() bool {
	found := len(d.Items) > 0
	d.Root.cells(func(n *Node) { found = found || !n.empty() })
	return found
}

// start replaces the whole board with a template. Unless the person agreed to
// replace what is on it, it has to be empty.
func (d *Doc) start(root *Node, replace bool) error {
	next := layout(root)
	if next == nil {
		return errBadOp
	}
	if !replace && d.occupied() {
		return errOccupied
	}
	d.wipe()
	d.Root = next
	return nil
}

func (s *Store) templates(u *User) ([]Template, error) {
	rows, err := s.db.Query(`SELECT id, name, board FROM templates WHERE owner_id = $1 ORDER BY lower(name), id`, u.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Template{}
	for rows.Next() {
		var t Template
		var raw []byte
		if err := rows.Scan(&t.ID, &t.Name, &raw); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(raw, &t.Board); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Store) createTemplate(u *User, name string, board *Node) (*Template, error) {
	raw, err := json.Marshal(board)
	if err != nil {
		return nil, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := lockOwner(tx, u.ID); err != nil {
		return nil, err
	}
	var n int
	if err := tx.QueryRow(`SELECT count(*) FROM templates WHERE owner_id = $1`, u.ID).Scan(&n); err != nil {
		return nil, err
	}
	if n >= maxTemplates {
		return nil, errTooManyTemplates
	}
	t := &Template{ID: randomID(12), Name: name, Board: board}
	if _, err := tx.Exec(`INSERT INTO templates (id, owner_id, name, board, created_at) VALUES ($1, $2, $3, $4, $5)`,
		t.ID, u.ID, name, string(raw), time.Now().UnixMilli()); err != nil {
		return nil, err
	}
	return t, tx.Commit()
}

// changeTemplate runs a query on one template. It returns errNotFound if u doesn't have it.
func (s *Store) changeTemplate(query string, args ...any) error {
	res, err := s.db.Exec(query, args...)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil || n > 0 {
		return err
	}
	return errNotFound
}

func (s *Store) renameTemplate(u *User, id, name string) error {
	return s.changeTemplate(`UPDATE templates SET name = $1 WHERE id = $2 AND owner_id = $3`, name, id, u.ID)
}

func (s *Store) deleteTemplate(u *User, id string) error {
	return s.changeTemplate(`DELETE FROM templates WHERE id = $1 AND owner_id = $2`, id, u.ID)
}

func (s *Server) withUser(next func(http.ResponseWriter, *http.Request, *User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := s.user(r)
		switch {
		case errors.Is(err, errNotFound):
			writeError(w, http.StatusUnauthorized, "Sign in first.")
		case err != nil:
			serverError(w, err)
		default:
			next(w, r, u)
		}
	}
}

func (s *Server) getTemplates(w http.ResponseWriter, r *http.Request, u *User) {
	list, err := s.store.templates(u)
	if err != nil {
		serverError(w, err)
		return
	}
	writeJSON(w, list)
}

// postTemplate saves the layout of a board that the person can open.
func (s *Server) postTemplate(w http.ResponseWriter, r *http.Request, u *User) {
	var in struct{ Name, From string }
	if !readJSON(w, r, &in) {
		return
	}
	name, ok := boardName(w, in.Name)
	if !ok {
		return
	}
	b, err := s.store.board(in.From, u)
	if errors.Is(err, errNotFound) {
		writeError(w, http.StatusNotFound, "You don’t have access to this board.")
		return
	}
	var doc *Doc
	if err == nil {
		doc, err = s.hub.currentDoc(b.ID)
	}
	if err != nil {
		serverError(w, err)
		return
	}
	board := layout(doc.Root)
	if board == nil {
		serverError(w, errors.New("template: board "+b.ID+" is malformed"))
		return
	}
	t, err := s.store.createTemplate(u, name, board)
	if refused(w, err) {
		return
	}
	writeJSON(w, t)
}

func (s *Server) patchTemplate(w http.ResponseWriter, r *http.Request, u *User) {
	var in struct{ Name string }
	if !readJSON(w, r, &in) {
		return
	}
	if name, ok := boardName(w, in.Name); ok {
		templateChanged(w, s.store.renameTemplate(u, r.PathValue("id"), name))
	}
}

func (s *Server) deleteTemplate(w http.ResponseWriter, r *http.Request, u *User) {
	templateChanged(w, s.store.deleteTemplate(u, r.PathValue("id")))
}

func templateChanged(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errNotFound):
		writeError(w, http.StatusNotFound, "This template is gone.")
	case err != nil:
		serverError(w, err)
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}
