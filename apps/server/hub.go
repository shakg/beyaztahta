package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"sort"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const (
	closeNoAccess = websocket.StatusCode(4403)
	pingEvery     = 25 * time.Second
)

var writeTimeout = 10 * time.Second // a variable for the tests

// Op is one action a person takes on the board.
type Op struct {
	T     string  `json:"t"`
	ID    string  `json:"id"`
	Dir   string  `json:"dir"`
	Field string  `json:"field"`
	Text  string  `json:"text"`
	Color string  `json:"color"`
	Pos   float64 `json:"pos"`
	To    string  `json:"to"`   // place: the cell to move next to
	Side  string  `json:"side"` // place: left, right, top, bottom or swap
	Root  *Node   `json:"root"` // import: the board that replaces this one
}

type Person struct {
	Conn    string `json:"conn"`
	Name    string `json:"name"`
	Writing string `json:"writing"` // id of the cell they are writing in
}

type Client struct {
	id      string
	user    *User
	role    string
	writing string
	send    chan []byte
	ws      *websocket.Conn
}

type Room struct {
	doc     *Doc
	version int
	clients map[*Client]bool

	// The board just before the last erase or move. Only the client that did it can
	// bring it back, and only while nothing else has changed.
	undo        []byte
	undoVersion int
	undoBy      *Client
}

// Hub holds every open board. One lock covers all of them: operations are tiny,
// and a board has a handful of writers.
type Hub struct {
	mu    sync.Mutex
	store *Store
	rooms map[string]*Room
}

func newHub(s *Store) *Hub { return &Hub{store: s, rooms: map[string]*Room{}} }

// serve runs one connection. opened is false when the browser is only
// reconnecting to a board it already had open.
func (h *Hub) serve(ctx context.Context, ws *websocket.Conn, boardID string, u *User, opened bool) {
	ws.SetReadLimit(256 << 10) // an imported board comes as one message
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	c := &Client{id: randomID(6), user: u, send: make(chan []byte, 64), ws: ws}
	if err := h.join(boardID, c); errors.Is(err, errNotFound) {
		ws.Close(closeNoAccess, "no access")
		return
	} else if err != nil {
		log.Printf("open board: %v", err)
		ws.Close(websocket.StatusTryAgainLater, "try again")
		return
	}
	defer h.leave(boardID, c)
	if opened {
		if err := h.store.visit(boardID, u); err != nil {
			log.Printf("remember visit: %v", err)
		}
	}

	go func() {
		defer cancel()
		ping := time.NewTicker(pingEvery)
		defer ping.Stop()
		for {
			var msg []byte
			select {
			case <-ctx.Done():
				return
			case msg = <-c.send:
			case <-ping.C:
			}
			// Start the clock only now, or a quiet board would use it up waiting.
			wctx, done := context.WithTimeout(ctx, writeTimeout)
			var err error
			if msg != nil {
				err = ws.Write(wctx, websocket.MessageText, msg)
			} else {
				err = ws.Ping(wctx)
			}
			done()
			if err != nil {
				return
			}
		}
	}()

	for {
		_, raw, err := ws.Read(ctx)
		if err != nil {
			ws.CloseNow()
			return
		}
		var op Op
		if json.Unmarshal(raw, &op) != nil {
			ws.Close(websocket.StatusPolicyViolation, "malformed message")
			return
		}
		h.handle(boardID, c, op)
	}
}

func (h *Hub) join(boardID string, c *Client) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	// Read the role under the lock, so that recheck can't miss this client.
	b, err := h.store.board(boardID, c.user)
	if err != nil {
		return err
	}
	c.role = b.Role
	r := h.rooms[boardID]
	if r == nil {
		doc, err := h.store.loadDoc(boardID)
		if err != nil {
			return err
		}
		r = &Room{doc: doc, clients: map[*Client]bool{}}
		h.rooms[boardID] = r
	}
	r.clients[c] = true
	c.push(map[string]any{"t": "hello", "conn": c.id, "role": c.role, "name": b.Name})
	c.push(r.state())
	r.broadcast(r.people())
	return nil
}

func (h *Hub) leave(boardID string, c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[boardID]
	if r == nil {
		return
	}
	delete(r.clients, c)
	if len(r.clients) == 0 {
		delete(h.rooms, boardID)
		return
	}
	r.broadcast(r.people())
}

// recheck applies a change in sharing to the people already on the board.
func (h *Hub) recheck(boardID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[boardID]
	if r == nil {
		return
	}
	for c := range r.clients {
		b, err := h.store.board(boardID, c.user)
		if err != nil {
			c.role = roleNone
			c.writing = ""
			go c.ws.Close(closeNoAccess, "no access")
			continue
		}
		c.role = b.Role
		if c.role == roleViewer {
			c.writing = ""
		}
		c.push(map[string]any{"t": "hello", "conn": c.id, "role": c.role, "name": b.Name})
	}
	r.broadcast(r.people())
}

func (h *Hub) handle(boardID string, c *Client, op Op) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[boardID]
	if r == nil {
		return
	}
	if c.role != roleOwner && c.role != roleEditor {
		c.refuse(op, opError("You can only view this board."))
		return
	}

	if op.T == "focus" {
		if op.ID != "" {
			if name := r.writer(op.ID, c); name != "" {
				c.refuse(op, opError(name+" is writing here."))
				return
			}
			if _, _, err := r.doc.cell(op.ID); err != nil {
				c.refuse(op, err)
				return
			}
		}
		c.writing = op.ID
		r.broadcast(r.people())
		return
	}

	before, _ := json.Marshal(r.doc)
	if err := r.apply(c, op); err != nil {
		c.refuse(op, err)
		return
	}
	after, _ := json.Marshal(r.doc)
	if err := h.store.saveDoc(boardID, after); err != nil {
		log.Printf("save board: %v", err)
		r.doc = &Doc{}
		json.Unmarshal(before, r.doc)
		c.refuse(op, opError("The board could not be saved. Try again."))
		return
	}
	r.version++
	r.undo = nil
	switch op.T {
	case "eraseLine", "eraseCell", "deleteCell", "wipe", "place", "import":
		r.undo, r.undoVersion, r.undoBy = before, r.version, c
	}
	r.broadcast(r.state())
	if r.undo != nil {
		c.push(map[string]any{"t": "undoable", "op": op.T})
	}
}

func (r *Room) apply(c *Client, op Op) error {
	switch op.T {
	case "split", "write", "eraseCell", "deleteCell":
		if name := r.writer(op.ID, c); name != "" {
			return opError(name + " is writing here.")
		}
	case "place":
		for _, id := range []string{op.ID, op.To} {
			if name := r.writer(id, c); name != "" {
				return opError(name + " is writing here.")
			}
		}
	case "move", "eraseLine":
		n, _ := r.doc.find(op.ID)
		if n == nil {
			return errGone
		}
		if name := r.writerIn(n, c); name != "" {
			return opError(name + " is writing next to this line.")
		}
	case "wipe", "undo", "import":
		if name := r.writerIn(r.doc.Root, c); name != "" {
			return opError(name + " is still writing.")
		}
	}

	switch op.T {
	case "split":
		return r.doc.split(op.ID, op.Dir, op.Color)
	case "write":
		return r.doc.write(op.ID, op.Field, op.Text, op.Color)
	case "move":
		return r.doc.move(op.ID, op.Pos)
	case "eraseLine":
		return r.doc.eraseLine(op.ID)
	case "eraseCell":
		return r.doc.eraseCell(op.ID)
	case "deleteCell":
		return r.doc.deleteCell(op.ID)
	case "place":
		return r.doc.place(op.ID, op.To, op.Side)
	case "wipe":
		r.doc.wipe()
		return nil
	case "import":
		return r.doc.replaceWith(op.Root)
	case "undo":
		if r.undo == nil || r.undoBy != c || r.undoVersion != r.version {
			return opError("The board has changed since, so this can’t be undone.")
		}
		d := &Doc{}
		if err := json.Unmarshal(r.undo, d); err != nil {
			return err
		}
		r.doc = d
		return nil
	}
	return errBadOp
}

// writer names the other person who is writing in the cell, if any.
func (r *Room) writer(cell string, me *Client) string {
	for c := range r.clients {
		if c != me && cell != "" && c.writing == cell {
			return c.user.Name
		}
	}
	return ""
}

func (r *Room) writerIn(n *Node, me *Client) string {
	name := ""
	n.cells(func(l *Node) {
		if w := r.writer(l.ID, me); w != "" {
			name = w
		}
	})
	return name
}

func (r *Room) state() map[string]any {
	return map[string]any{"t": "state", "v": r.version, "doc": r.doc}
}

func (r *Room) people() map[string]any {
	list := []Person{}
	for c := range r.clients {
		if c.role != roleNone {
			list = append(list, Person{c.id, c.user.Name, c.writing})
		}
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Conn < list[j].Conn })
	return map[string]any{"t": "people", "people": list}
}

func (r *Room) broadcast(msg any) {
	raw, _ := json.Marshal(msg)
	for c := range r.clients {
		c.pushRaw(raw)
	}
}

func (c *Client) push(msg any) {
	raw, _ := json.Marshal(msg)
	c.pushRaw(raw)
}

func (c *Client) pushRaw(raw []byte) {
	if c.role == roleNone {
		return
	}
	select {
	case c.send <- raw:
	default: // too slow to keep up: drop it, and it reconnects to a fresh state
		go c.ws.CloseNow()
	}
}

func (c *Client) refuse(op Op, err error) {
	var shown opError
	if !errors.As(err, &shown) {
		shown = "That didn’t work. Reload the page and try again."
	}
	c.push(map[string]any{"t": "refused", "op": op.T, "id": op.ID, "message": string(shown)})
}
