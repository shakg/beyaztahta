package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"maps"
	"slices"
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
	Marks []Mark  `json:"marks"` // write
	Pos   float64 `json:"pos"`
	To    string  `json:"to"`   // place: the cell to move next to
	Side  string  `json:"side"` // place: left, right, top, bottom or swap
	Kind  string  `json:"kind"` // stick: what to put on the board
	Paper string  `json:"paper"`
	Size  float64 `json:"size"` // resize
	X     float64 `json:"x"`    // stick, shift and resize: the top left corner
	Y     float64 `json:"y"`
	Style *Style  `json:"style"` // style: the new look. No id means every cell.

	Board   *Node `json:"board"`   // template: the lines and titles to start from
	Replace bool  `json:"replace"` // template: whether what is on the board can go
}

type Person struct {
	Conn    string `json:"conn"`
	Name    string `json:"name"`
	Writing string `json:"writing"` // id of the cell or post-it they are writing on
}

type Client struct {
	id      string
	user    *User
	patches bool // understands ink messages, which older versions of the web app don't
	role    string
	writing string
	typing  *Entry // what they are typing, for the activity log
	send    chan []byte
	ws      *websocket.Conn
}

// Room is an open board. Its lock covers all but refs, so boards never wait for
// each other.
type Room struct {
	id   string
	refs int // connections and savers using the room, under the hub's lock

	mu      sync.Mutex
	doc     *Doc // nil until the first person is in
	version int
	clients map[*Client]bool
	closed  bool

	dirty  bool     // there are changes to save
	saving bool     // a saver is running
	log    []*Entry // activity that isn't saved yet

	// The board just before the last erase or move. Only the client that did it can
	// bring it back, and only while nothing else has changed.
	undo        []byte
	undoVersion int
	undoBy      *Client
	undoText    string // the writing it brings back
}

const savePause = 200 * time.Millisecond // between two saves of the same board

// Hub holds every open board. Whoever needs both locks takes the room's first.
type Hub struct {
	store *Store

	mu     sync.Mutex
	rooms  map[string]*Room
	closed bool

	closing chan struct{}
	savers  sync.WaitGroup
}

func newHub(s *Store) *Hub {
	return &Hub{store: s, rooms: map[string]*Room{}, closing: make(chan struct{})}
}

var errClosing = errors.New("the server is stopping")

// enter returns the board's room, which stays until everyone has released it.
func (h *Hub) enter(boardID string) (*Room, error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return nil, errClosing
	}
	r := h.rooms[boardID]
	if r == nil {
		r = &Room{id: boardID, clients: map[*Client]bool{}}
		h.rooms[boardID] = r
	}
	r.refs++
	return r, nil
}

func (h *Hub) release(r *Room) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if r.refs--; r.refs == 0 {
		delete(h.rooms, r.id)
	}
}

// close sends everyone away and waits until every board is saved.
func (h *Hub) close() {
	h.mu.Lock()
	first := !h.closed
	h.closed = true
	rooms := slices.Collect(maps.Values(h.rooms))
	h.mu.Unlock()
	if first {
		close(h.closing)
	}
	for _, r := range rooms {
		r.mu.Lock()
		r.closed = true
		for c := range r.clients {
			h.stopTyping(r, c)
			go c.ws.Close(websocket.StatusGoingAway, "restarting")
		}
		r.mu.Unlock()
	}
	h.savers.Wait()
}

// current returns the board as JSON, with changes that aren't saved yet.
func (h *Hub) current(boardID string) ([]byte, error) {
	h.mu.Lock()
	r := h.rooms[boardID]
	h.mu.Unlock()
	if r != nil {
		r.mu.Lock()
		defer r.mu.Unlock()
		if r.doc != nil {
			return json.Marshal(r.doc)
		}
	}
	doc, err := h.store.loadDoc(boardID)
	if err != nil {
		return nil, err
	}
	return json.Marshal(doc)
}

// currentDoc is current as a copy that nobody else changes.
func (h *Hub) currentDoc(boardID string) (*Doc, error) {
	raw, err := h.current(boardID)
	if err != nil {
		return nil, err
	}
	d := &Doc{}
	return d, json.Unmarshal(raw, d)
}

// changed has the room saved in the background. Changes made while a save is
// running go together in the next one. Call it with the room locked.
func (h *Hub) changed(r *Room) {
	r.dirty = true
	if r.saving {
		return
	}
	r.saving = true
	h.savers.Add(1)
	h.mu.Lock()
	r.refs++ // or someone could open the board before it is saved, and get the old one
	h.mu.Unlock()
	go h.saver(r)
}

func (h *Hub) saver(r *Room) {
	defer h.savers.Done()
	defer h.release(r)
	failed := 0
	for {
		r.mu.Lock()
		if !r.dirty {
			r.saving = false
			r.mu.Unlock()
			return
		}
		r.dirty = false
		raw, _ := json.Marshal(r.doc)
		entries := slices.Clone(r.log)
		r.mu.Unlock()

		pause := savePause
		if err := h.store.save(r.id, raw, entries); err != nil {
			log.Printf("save board: %v", err)
			pause = time.Second
			r.mu.Lock()
			r.dirty = true
			if failed++; failed == 1 {
				r.broadcast(map[string]any{"t": "refused", "op": "save", "id": "", "message": "The board can’t be saved right now. Trying again."})
			}
			r.mu.Unlock()
		} else {
			failed = 0
			r.mu.Lock()
			r.log = r.log[len(entries):] // kept until now for whoever reads the log
			r.mu.Unlock()
		}
		select {
		case <-time.After(pause):
		case <-h.closing:
			if failed >= 3 {
				return
			}
		}
	}
}

// serve runs one connection. opened is false when the browser is only
// reconnecting to a board it already had open.
func (h *Hub) serve(ctx context.Context, ws *websocket.Conn, boardID string, u *User, opened, patches bool) {
	ws.SetReadLimit(96 << 10) // a full space where every letter is marked
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	c := &Client{id: randomID(6), user: u, patches: patches, send: make(chan []byte, 64), ws: ws}
	r, err := h.enter(boardID)
	if err == nil {
		defer h.release(r)
		err = h.join(r, c)
	}
	if errors.Is(err, errNotFound) {
		ws.Close(closeNoAccess, "no access")
		return
	} else if err != nil {
		log.Printf("open board: %v", err)
		ws.Close(websocket.StatusTryAgainLater, "try again")
		return
	}
	defer h.leave(r, c)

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

	if opened {
		if err := h.store.visit(boardID, u); err != nil {
			log.Printf("remember visit: %v", err)
		}
	}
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
		h.handle(r, c, op)
	}
}

func (h *Hub) join(r *Room, c *Client) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	// Read the role under the lock, so that recheck can't miss this client.
	b, err := h.store.board(r.id, c.user)
	if err != nil {
		return err
	}
	if r.closed {
		return errClosing
	}
	c.role = b.Role
	if r.doc == nil {
		if r.doc, err = h.store.loadDoc(r.id); err != nil {
			r.doc = nil
			return err
		}
	}
	r.clients[c] = true
	c.push(map[string]any{"t": "hello", "conn": c.id, "role": c.role, "name": b.Name})
	c.push(r.state())
	r.broadcast(r.people())
	return nil
}

func (h *Hub) leave(r *Room, c *Client) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.closed { // close has done it, and may have finished waiting for savers
		h.stopTyping(r, c)
	}
	delete(r.clients, c)
	r.broadcast(r.people())
}

// recheck applies a change in sharing to the people already on the board.
func (h *Hub) recheck(boardID string) {
	h.mu.Lock()
	r := h.rooms[boardID]
	h.mu.Unlock()
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for c := range r.clients {
		b, err := h.store.board(r.id, c.user)
		if err != nil {
			c.role = roleNone
			c.writing = ""
			go c.ws.Close(closeNoAccess, "no access")
			continue
		}
		c.role = b.Role
		if c.role == roleViewer {
			c.writing = ""
			h.stopTyping(r, c)
		}
		c.push(map[string]any{"t": "hello", "conn": c.id, "role": c.role, "name": b.Name})
	}
	r.broadcast(r.people())
}

func (h *Hub) handle(r *Room, c *Client, op Op) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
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
			if err := r.doc.writable(op.ID); err != nil {
				c.refuse(op, err)
				return
			}
		}
		if c.writing != op.ID {
			h.stopTyping(r, c)
		}
		c.writing = op.ID
		r.broadcast(r.people())
		return
	}

	var before []byte
	switch op.T {
	case "eraseLine", "eraseCell", "deleteCell", "wipe", "template", "place", "peel":
		before, _ = json.Marshal(r.doc)
	case "style":
		if op.ID == "" {
			before, _ = json.Marshal(r.doc)
		}
	}
	text := r.doc.affected(op)
	if op.T == "undo" {
		text = r.undoText
	}
	if err := r.apply(c, op); err != nil {
		c.refuse(op, err)
		return
	}
	switch {
	case op.T == "write":
		h.typed(r, c, op, text, r.doc.affected(op))
	case op.T == "stick":
		r.log = append(r.log, newEntry(c, op.T, "", r.doc.item(op.ID).name()))
	case text == "":
	case op.T == "undo":
		r.log = append(r.log, newEntry(c, op.T, "", text))
	default:
		r.log = append(r.log, newEntry(c, op.T, text, ""))
	}
	h.changed(r)
	r.version++
	r.undo, r.undoVersion, r.undoBy, r.undoText = before, r.version, c, text
	if op.T == "write" {
		r.broadcastInk(op)
	} else {
		r.broadcast(r.state())
	}
	if r.undo != nil {
		c.push(map[string]any{"t": "undoable", "op": op.T})
	}
}

// broadcastInk sends only the writing that changed. That is what typing sends
// several times a second.
func (r *Room) broadcastInk(op Op) {
	ink := r.doc.ink(op.ID, op.Field)
	patch, _ := json.Marshal(map[string]any{"t": "ink", "id": op.ID, "field": op.Field, "ink": ink})
	var state []byte
	for c := range r.clients {
		if c.patches {
			c.pushRaw(patch)
			continue
		}
		if state == nil {
			state, _ = json.Marshal(r.state())
		}
		c.pushRaw(state)
	}
}

func (r *Room) apply(c *Client, op Op) error {
	switch op.T {
	case "split", "write", "eraseCell", "deleteCell", "shift", "resize", "peel":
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
	case "style":
		name := r.writer(op.ID, c)
		if op.ID == "" {
			name = r.writerIn(r.doc.Root, c)
		}
		if name != "" {
			return opError(name + " is still writing.")
		}
	case "wipe", "template", "undo":
		if name := r.writerIn(r.doc.Root, c); name != "" {
			return opError(name + " is still writing.")
		}
		for _, i := range r.doc.Items {
			if name := r.writer(i.ID, c); name != "" {
				return opError(name + " is still writing.")
			}
		}
	}

	switch op.T {
	case "split":
		return r.doc.split(op.ID, op.Dir, op.Color)
	case "write":
		old := r.doc.ink(op.ID, op.Field)
		if err := r.doc.write(op.ID, op.Field, op.Text, op.Color, op.Marks...); err != nil {
			return err
		}
		r.doc.ink(op.ID, op.Field).sign(old, c.user.ID)
		return nil
	case "style":
		return r.doc.restyle(op.ID, op.Style)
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
	case "stick":
		return r.doc.stick(op.ID, op.Kind, op.Paper, op.X, op.Y)
	case "shift":
		return r.doc.shift(op.ID, op.X, op.Y)
	case "resize":
		return r.doc.resize(op.ID, op.Size, op.X, op.Y)
	case "peel":
		return r.doc.peel(op.ID)
	case "wipe":
		r.doc.wipe()
		return nil
	case "template":
		return r.doc.start(op.Board, op.Replace)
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

// writer names the other person who is writing in the cell or on the post-it, if any.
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
