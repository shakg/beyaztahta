package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestSplitWriteAndEraseLine(t *testing.T) {
	d := newDoc()
	first := d.Root.ID
	must(t, d.write(first, "text", "left", "black"))
	must(t, d.split(first, "v", "blue"))
	if d.Root.Pos != 1000 || d.Root.A.ID != first || d.Root.A.Text.Text != "left" {
		t.Fatalf("writing should stay in the first half: %+v", d.Root)
	}
	right := d.Root.B.ID
	must(t, d.write(right, "text", "middle", "red"))
	must(t, d.split(right, "v", "blue"))
	must(t, d.write(d.Root.B.B.ID, "text", "right", "red"))
	inner := d.Root.B.Pos

	// Erasing the outer line joins its neighbours and leaves the inner line alone.
	must(t, d.eraseLine(d.Root.ID))
	if d.Root.Pos != inner || d.Root.A.Text.Text != "left\nmiddle" || d.Root.B.Text.Text != "right" {
		t.Fatalf("bad join: %+v", d.Root)
	}
}

func TestEraseLineRefusesToDropWriting(t *testing.T) {
	d := newDoc()
	must(t, d.split(d.Root.ID, "v", "black"))
	must(t, d.split(d.Root.B.ID, "h", "black"))
	must(t, d.write(d.Root.A.ID, "text", "keep me", "black"))
	before, _ := json.Marshal(d)
	if err := d.eraseLine(d.Root.ID); err != errCantJoin {
		t.Fatalf("got %v", err)
	}
	if after, _ := json.Marshal(d); !bytes.Equal(before, after) {
		t.Fatal("a refused erase changed the board")
	}
	must(t, d.eraseCell(d.Root.A.ID))
	must(t, d.eraseLine(d.Root.ID))
	if d.Root.Dir != "h" {
		t.Fatal("the crossing line should take the whole width")
	}
}

func TestDeleteCell(t *testing.T) {
	d := newDoc()
	first := d.Root.ID
	if d.deleteCell(first) != errLastCell {
		t.Fatal("deleted the whole board")
	}
	must(t, d.write(first, "text", "goes", "black"))
	must(t, d.split(first, "v", "black"))
	right := d.Root.B.ID
	must(t, d.split(right, "h", "black"))
	must(t, d.write(right, "text", "stays", "black"))

	must(t, d.deleteCell(first))
	if _, r := d.find(right); r.X != 0 || r.W != boardW || d.Root.Dir != "h" {
		t.Fatalf("the neighbour should take the space, got %+v", r)
	}
	if raw, _ := json.Marshal(d); bytes.Contains(raw, []byte("goes")) || !bytes.Contains(raw, []byte("stays")) {
		t.Fatalf("wrong writing left: %s", raw)
	}
}

func TestPlace(t *testing.T) {
	order := func(d *Doc) string {
		s := ""
		d.Root.cells(func(n *Node) { s += n.Text.Text })
		return s
	}
	// Three columns: a | b | c
	d := newDoc()
	a := d.Root.ID
	must(t, d.split(a, "v", "red"))
	b := d.Root.B.ID
	must(t, d.split(b, "v", "red"))
	c := d.Root.B.B.ID
	for id, text := range map[string]string{a: "a", b: "b", c: "c"} {
		must(t, d.write(id, "text", text, "black"))
	}

	must(t, d.place(a, c, "swap"))
	if order(d) != "cba" {
		t.Fatalf("swap: %s", order(d))
	}
	if _, r := d.find(a); r.X != 1500 {
		t.Fatalf("swap moved the lines: %+v", r)
	}
	must(t, d.place(c, a, "bottom"))
	if order(d) != "bac" {
		t.Fatalf("bottom: %s", order(d))
	}
	if _, r := d.find(c); r.Y != 500 || r.H != 500 || r.X != 1500 {
		t.Fatalf("bottom: %+v", r)
	}
	must(t, d.place(b, c, "left"))
	if order(d) != "abc" {
		t.Fatalf("left: %s", order(d))
	}

	// No room: nothing may change.
	must(t, d.split(a, "h", "red"))
	before, _ := json.Marshal(d)
	_, r := d.find(a)
	if r.H >= 2*minCellH {
		t.Fatalf("the test needs a smaller cell than %v", r.H)
	}
	for _, try := range [][3]string{{b, a, "top"}, {b, b, "left"}, {b, a, "middle"}, {b, "gone", "left"}} {
		if d.place(try[0], try[1], try[2]) == nil {
			t.Fatalf("accepted %v", try)
		}
	}
	if after, _ := json.Marshal(d); !bytes.Equal(before, after) {
		t.Fatal("a refused move changed the board")
	}
}

func TestLimits(t *testing.T) {
	d := newDoc()
	id := d.Root.ID
	n := 0
	for d.split(id, "v", "black") == nil {
		n++
	}
	if n != 3 { // 2000, 1000, 500, 250
		t.Fatalf("split %d times", n)
	}
	outer := d.Root.ID
	must(t, d.move(outer, 5)) // stops short of the line at 500
	if d.Root.Pos != 720 {
		t.Fatalf("line moved to %v", d.Root.Pos)
	}
	if d.write(id, "text", strings.Repeat("x", maxText+1), "black") != errTooLong {
		t.Fatal("accepted too much text")
	}
	if d.write(id, "text", "x", "url(evil)") == nil || d.split(id, "x", "black") == nil {
		t.Fatal("accepted bad input")
	}
}

// --- Over HTTP ---

type testServer struct {
	*Server
	url string
}

// testDatabase gives each test its own empty schema.
func testDatabase(t *testing.T) string {
	t.Helper()
	base := env("TEST_DATABASE_URL", "postgres://whiteb:whiteb@localhost:5432/whiteb")
	db, err := sql.Open("pgx", base)
	must(t, err)
	if err := db.Ping(); err != nil {
		t.Fatalf("the tests need PostgreSQL, see AGENTS.md: %v", err)
	}
	name := "test_" + strings.ToLower(rand.Text())
	_, err = db.Exec("CREATE SCHEMA " + name)
	must(t, err)
	t.Cleanup(func() {
		db.Exec("DROP SCHEMA " + name + " CASCADE")
		db.Close()
	})
	u, err := url.Parse(base)
	must(t, err)
	q := u.Query()
	q.Set("search_path", name)
	u.RawQuery = q.Encode()
	return u.String()
}

func start(t *testing.T, change func(*Config)) testServer {
	t.Helper()
	store, err := openStore(testDatabase(t), "")
	must(t, err)
	cfg := Config{PublicURL: "http://localhost:8080", DevLogin: true, WebDir: t.TempDir()}
	if change != nil {
		change(&cfg)
	}
	s := &Server{cfg: cfg, store: store, hub: newHub(store)}
	srv := httptest.NewServer(s.routes())
	t.Cleanup(func() { srv.Close(); s.hub.close(); store.db.Close() })
	return testServer{s, srv.URL}
}

type person struct {
	t    *testing.T
	http *http.Client
	url  string
}

func (e testServer) person(t *testing.T) person {
	jar, _ := cookiejar.New(nil)
	return person{t, &http.Client{Jar: jar}, e.url}
}

func (p person) do(method, path string, body any, out any) int {
	p.t.Helper()
	raw, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, p.url+path, bytes.NewReader(raw))
	res, err := p.http.Do(req)
	must(p.t, err)
	defer res.Body.Close()
	if out != nil {
		must(p.t, json.NewDecoder(res.Body).Decode(out))
	}
	return res.StatusCode
}

type sessionInfo struct {
	Boards []Board
	Last   string
}

func (p person) session() (s sessionInfo) {
	p.t.Helper()
	p.do("GET", "/api/session", nil, &s)
	return s
}

func (p person) signIn(email string) string {
	p.t.Helper()
	if code := p.do("POST", "/auth/dev", map[string]string{"email": email}, nil); code != 204 {
		p.t.Fatalf("sign in: %d", code)
	}
	return p.session().Boards[0].ID
}

type live struct {
	t  *testing.T
	ws *websocket.Conn
}

func (p person) open(board string) live {
	p.t.Helper()
	ws, _, err := websocket.Dial(p.t.Context(), p.url+"/api/boards/"+board+"/live?opened", &websocket.DialOptions{HTTPClient: p.http})
	must(p.t, err)
	p.t.Cleanup(func() { ws.CloseNow() })
	return live{p.t, ws}
}

func (l live) send(op Op) {
	l.t.Helper()
	raw, _ := json.Marshal(op)
	must(l.t, l.ws.Write(l.t.Context(), websocket.MessageText, raw))
}

type message struct {
	T, Message, Role, ID, Field string
	Doc                         Doc
	Ink                         *Ink
}

func (l live) next(kind string) message {
	l.t.Helper()
	ctx, cancel := context.WithTimeout(l.t.Context(), 5*time.Second)
	defer cancel()
	for {
		_, raw, err := l.ws.Read(ctx)
		if err != nil {
			l.t.Fatalf("waiting for %q: %v", kind, err)
		}
		var m message
		must(l.t, json.Unmarshal(raw, &m))
		if m.T == kind {
			return m
		}
	}
}

func (l live) closedWith() websocket.StatusCode {
	ctx, cancel := context.WithTimeout(l.t.Context(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := l.ws.Read(ctx); err != nil {
			return websocket.CloseStatus(err)
		}
	}
}

func TestSharing(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")
	path := "/api/boards/" + board

	if code := bo.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("a stranger got %d", code)
	}
	if got := bo.open(board).closedWith(); got != closeNoAccess {
		t.Fatalf("a stranger's socket closed with %v", got)
	}

	if code := ana.do("PUT", path+"/members", map[string]string{"email": "Bo@Example.com", "role": "viewer"}, nil); code != 200 {
		t.Fatalf("invite: %d", code)
	}
	if code := bo.do("PATCH", path, map[string]string{"linkRole": "editor"}, nil); code != 403 {
		t.Fatalf("a viewer changed sharing: %d", code)
	}
	var seen Board
	bo.do("GET", path, nil, &seen)
	if seen.Members != nil || seen.LinkRole != "" {
		t.Fatal("a viewer can see who else has access")
	}

	b := bo.open(board)
	cell := b.next("state").Doc.Root.ID
	b.send(Op{T: "write", ID: cell, Field: "text", Text: "hi", Color: "black"})
	b.next("refused")

	ana.do("PUT", path+"/members", map[string]string{"email": "bo@example.com", "role": "editor"}, nil)
	if m := b.next("hello"); m.Role != "editor" {
		t.Fatalf("role is %q", m.Role)
	}
	b.send(Op{T: "write", ID: cell, Field: "text", Text: "hi", Color: "black"})
	if m := b.next("state"); m.Doc.Root.Text.Text != "hi" {
		t.Fatal("writing got lost")
	}

	ana.do("DELETE", path+"/members/bo@example.com", nil, nil)
	if got := b.closedWith(); got != closeNoAccess {
		t.Fatalf("removed member's socket closed with %v", got)
	}

	ana.do("PATCH", path, map[string]string{"linkRole": "viewer"}, nil)
	if code := bo.do("GET", path, nil, nil); code != 200 {
		t.Fatalf("link access: %d", code)
	}
}

func TestLiveWritingAndUndo(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")
	ana.do("PUT", "/api/boards/"+board+"/members", map[string]string{"email": "bo@example.com", "role": "editor"}, nil)

	a, b := ana.open(board), bo.open(board)
	cell := a.next("state").Doc.Root.ID
	b.next("state")

	a.send(Op{T: "focus", ID: cell})
	a.send(Op{T: "write", ID: cell, Field: "text", Text: "mine", Color: "red"})
	if m := b.next("state"); m.Doc.Root.Text.Text != "mine" {
		t.Fatal("not live")
	}
	for _, op := range []string{"focus", "write", "eraseCell", "wipe"} {
		b.send(Op{T: op, ID: cell, Field: "text", Text: "no", Color: "red"})
		if m := b.next("refused"); !strings.Contains(m.Message, "ana") {
			t.Fatalf("%s: %q", op, m.Message)
		}
	}
	a.send(Op{T: "focus"})
	a.next("state")
	a.send(Op{T: "wipe"})
	if m := a.next("state"); !m.Doc.Root.empty() {
		t.Fatal("not wiped")
	}
	b.next("state")
	b.send(Op{T: "undo"})
	b.next("refused") // only the one who erased can undo it
	a.send(Op{T: "undo"})
	if m := a.next("state"); m.Doc.Root.Text.Text != "mine" {
		t.Fatal("undo lost the writing")
	}
	e.hub.close() // stopping the server waits for the last changes to be saved
	saved, err := e.store.loadDoc(board)
	must(t, err)
	if saved.Root.Text.Text != "mine" {
		t.Fatal("undo wasn't saved")
	}
}

func TestTypingSendsOnlyTheInk(t *testing.T) {
	e := start(t, nil)
	ana := e.person(t)
	board := ana.signIn("ana@example.com")
	old := ana.open(board)
	ws, _, err := websocket.Dial(t.Context(), e.url+"/api/boards/"+board+"/live?patches", &websocket.DialOptions{HTTPClient: ana.http})
	must(t, err)
	a := live{t, ws}
	cell := a.next("state").Doc.Root.ID
	old.next("state")

	a.send(Op{T: "write", ID: cell, Field: "text", Text: "hi", Color: "red"})
	if m := a.next("ink"); m.ID != cell || m.Field != "text" || m.Ink == nil || m.Ink.Text != "hi" || m.Ink.Color != "red" || len(m.Ink.By) != 1 {
		t.Fatalf("got %+v", m)
	}
	if m := old.next("state"); m.Doc.Root.Text.Text != "hi" {
		t.Fatal("an older web app needs the whole board")
	}
	a.send(Op{T: "write", ID: cell, Field: "text", Text: " ", Color: "red"})
	if m := a.next("ink"); m.Ink != nil {
		t.Fatalf("blank writing should be gone, got %+v", m.Ink)
	}
	// Reopening right away must not show what was there before.
	a.send(Op{T: "write", ID: cell, Field: "text", Text: "last", Color: "red"})
	a.next("ink")
	a.ws.CloseNow()
	old.ws.CloseNow()
	if m := ana.open(board).next("state"); m.Doc.Root.Text.Text != "last" {
		t.Fatal("lost the last change")
	}
}

func TestGoogleSignIn(t *testing.T) {
	claims := map[string]any{
		"iss": "https://accounts.google.com", "aud": "client", "exp": time.Now().Add(time.Hour).Unix(),
		"email": "Ana@Example.com", "email_verified": true, "name": "Ana",
	}
	google := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.FormValue("code") != "good" || r.FormValue("code_verifier") == "" || r.FormValue("client_secret") != "secret" {
			http.Error(w, "bad request", 400)
			return
		}
		raw, _ := json.Marshal(claims)
		fmt.Fprintf(w, `{"id_token":"x.%s.x"}`, base64.RawURLEncoding.EncodeToString(raw))
	}))
	defer google.Close()
	e := start(t, func(c *Config) {
		c.GoogleID, c.GoogleSecret, c.GoogleTokenURL, c.DevLogin = "client", "secret", google.URL, false
		c.GoogleAuthURL = "https://accounts.google.com/o/oauth2/v2/auth"
	})

	try := func(code string, forge bool, next string) (person, string) {
		p := e.person(t)
		p.http.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		res, err := p.http.Get(e.url + "/auth/google?next=" + url.QueryEscape(next))
		must(t, err)
		io.Copy(io.Discard, res.Body)
		res.Body.Close()
		to, _ := url.Parse(res.Header.Get("Location"))
		state := to.Query().Get("state")
		if forge {
			state = "forged"
		}
		res, err = p.http.Get(e.url + "/auth/google/callback?code=" + code + "&state=" + state)
		must(t, err)
		res.Body.Close()
		return p, res.Header.Get("Location")
	}

	p, to := try("good", false, "/b/abc")
	if to != "/b/abc" {
		t.Fatalf("landed on %q", to)
	}
	var s struct{ User *User }
	p.do("GET", "/api/session", nil, &s)
	if s.User == nil || s.User.Email != "ana@example.com" {
		t.Fatalf("signed in as %+v", s.User)
	}
	if _, to := try("good", false, "//evil.example"); to != "/" {
		t.Fatalf("open redirect to %q", to)
	}
	const failed = "/?signin=failed"
	if _, to := try("good", true, "/"); to != failed {
		t.Fatal("accepted a forged state")
	}
	if _, to := try("bad", false, "/"); to != failed {
		t.Fatal("accepted a bad code")
	}
	for key, bad := range map[string]any{"email_verified": false, "aud": "other", "exp": 1, "iss": "https://evil.example"} {
		good := claims[key]
		claims[key] = bad
		if _, to := try("good", false, "/"); to != failed {
			t.Fatalf("accepted a token with %s = %v", key, bad)
		}
		claims[key] = good
	}
	if code := p.do("POST", "/auth/dev", map[string]string{"email": "x@example.com"}, nil); code != 404 {
		t.Fatalf("test sign-in is open: %d", code)
	}
}

func TestCompressedFiles(t *testing.T) {
	dir := t.TempDir()
	must(t, os.Mkdir(filepath.Join(dir, "assets"), 0o755))
	for name, body := range map[string]string{"app.js": "plain", "app.js.br": "brotli", "app.js.gz": "gzip", "font.woff2": "font"} {
		must(t, os.WriteFile(filepath.Join(dir, "assets", name), []byte(body), 0o644))
	}
	e := start(t, func(c *Config) { c.WebDir = dir })
	for _, try := range []struct{ file, accept, encoding, body string }{
		{"app.js", "gzip, deflate, br", "br", "brotli"},
		{"app.js", "gzip", "gzip", "gzip"},
		{"app.js", "identity", "", "plain"},
		{"font.woff2", "gzip, br", "", "font"},
	} {
		req, _ := http.NewRequest("GET", e.url+"/assets/"+try.file, nil)
		req.Header.Set("Accept-Encoding", try.accept)
		res, err := http.DefaultClient.Do(req)
		must(t, err)
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if string(body) != try.body || res.Header.Get("Content-Encoding") != try.encoding {
			t.Errorf("%s for %q: got %q as %q", try.file, try.accept, body, res.Header.Get("Content-Encoding"))
		}
		if try.file == "app.js" && !strings.Contains(res.Header.Get("Content-Type"), "javascript") {
			t.Errorf("wrong type %q", res.Header.Get("Content-Type"))
		}
	}
}

func TestPageCarriesTheBoard(t *testing.T) {
	dir := t.TempDir()
	must(t, os.WriteFile(filepath.Join(dir, "index.html"), []byte("<body>"+appRoot+"</body>"), 0o644))
	e := start(t, func(c *Config) { c.WebDir = dir })
	type page struct {
		Session struct{ User *User }
		Board   *struct {
			ID, Role string
			Doc      Doc
		}
	}
	read := func(p person, path string) (raw string, out page) {
		res, err := p.http.Get(e.url + path)
		must(t, err)
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		_, rest, _ := strings.Cut(string(body), `id="start">`)
		data, _, _ := strings.Cut(rest, "</script>")
		must(t, json.Unmarshal([]byte(data), &out))
		return string(body), out
	}

	ana, bo := e.person(t), e.person(t)
	if _, p := read(ana, "/"); p.Session.User != nil || p.Board != nil {
		t.Fatalf("signed out, but got %+v", p)
	}
	board := ana.signIn("ana@example.com")
	bo.signIn("bo@example.com")
	a := ana.open(board)
	a.send(Op{T: "write", ID: a.next("state").Doc.Root.ID, Field: "text", Text: "</script><b>secret", Color: "red"})
	a.next("state")
	for _, path := range []string{"/", "/b/" + board} {
		raw, p := read(ana, path)
		if p.Board == nil || p.Board.ID != board || p.Board.Role != roleOwner || p.Board.Doc.Root.Text.Text != "</script><b>secret" {
			t.Fatalf("%s: got %+v", path, p.Board)
		}
		if strings.Contains(raw, "<b>") {
			t.Fatal("writing on the board got into the page as HTML")
		}
	}
	if raw, p := read(bo, "/b/"+board); p.Board != nil || strings.Contains(raw, "secret") {
		t.Fatal("the page showed a board to someone without access")
	}
}

func TestPublicPages(t *testing.T) {
	e := start(t, func(c *Config) { c.Operator, c.Contact = "Ana <b>", "hi@example.com" })
	for _, path := range []string{"/about", "/privacy", "/terms"} {
		res, err := http.Get(e.url + path)
		must(t, err)
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		for _, want := range []string{"Ana &lt;b&gt;", "mailto:hi@example.com", `href="/privacy"`, "</html>"} {
			if !strings.Contains(string(body), want) {
				t.Errorf("%s (%d) lacks %q", path, res.StatusCode, want)
			}
		}
	}
}

func TestDeleteUser(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	board := ana.signIn("ana@example.com")
	bosBoard := bo.signIn("bo@example.com")
	ana.do("PUT", "/api/boards/"+board+"/members", map[string]string{"email": "bo@example.com", "role": "editor"}, nil)
	must(t, e.store.deleteUser("bo@example.com"))
	if code := bo.do("GET", "/api/boards/"+board, nil, nil); code != 401 {
		t.Fatalf("still signed in: %d", code)
	}
	if _, err := e.store.loadDoc(bosBoard); err != errNotFound {
		t.Fatal("their board is still there")
	}
	if m, _ := e.store.members(board); len(m) != 0 {
		t.Fatal("still a member")
	}
	if e.store.deleteUser("nobody@example.com") != errNotFound {
		t.Fatal("no error for an unknown person")
	}
}

func TestSeveralBoards(t *testing.T) {
	e := start(t, nil)
	ana, bo := e.person(t), e.person(t)
	first := ana.signIn("ana@example.com")
	bosOwn := bo.signIn("bo@example.com")
	if s := ana.session(); len(s.Boards) != 1 || s.Last != first {
		t.Fatalf("a new person should start on one empty board: %+v", s)
	}
	if code := ana.do("DELETE", "/api/boards/"+first, nil, nil); code != 409 {
		t.Fatalf("deleted the only board: %d", code)
	}

	var second Board
	if code := ana.do("POST", "/api/boards", map[string]string{"name": " Retro\x00 "}, &second); code != 200 || second.Name != "Retro" {
		t.Fatalf("create: %d %+v", code, second)
	}
	if code := ana.do("POST", "/api/boards", map[string]string{"name": " "}, nil); code != 400 {
		t.Fatalf("made a board without a name: %d", code)
	}
	if code := e.person(t).do("POST", "/api/boards", map[string]string{"name": "x"}, nil); code != 401 {
		t.Fatalf("a stranger made a board: %d", code)
	}
	path := "/api/boards/" + second.ID

	// A new board is private.
	if code := bo.do("GET", path, nil, nil); code != 404 {
		t.Fatalf("a stranger got %d", code)
	}

	// Signing in again returns to the board that was open last.
	ana.open(first).next("state")
	time.Sleep(5 * time.Millisecond)
	ana.open(second.ID).next("state")
	again := e.person(t)
	again.signIn("ana@example.com")
	if s := again.session(); len(s.Boards) != 2 || s.Last != second.ID {
		t.Fatalf("should reopen the last board: %+v", s)
	}

	// A board opened through a link stays in the list for as long as the link works.
	ana.do("PATCH", path, map[string]string{"linkRole": "viewer"}, nil)
	if s := bo.session(); len(s.Boards) != 1 {
		t.Fatalf("listed a board they never opened: %+v", s)
	}
	b := bo.open(second.ID)
	b.next("state")
	if s := bo.session(); len(s.Boards) != 2 || s.Boards[0].ID != bosOwn || s.Boards[1].Role != roleViewer || s.Last != second.ID {
		t.Fatalf("the shared board is missing: %+v", s)
	}
	if code := bo.do("DELETE", path, nil, nil); code != 403 {
		t.Fatalf("a viewer deleted the board: %d", code)
	}

	if code := ana.do("DELETE", path, nil, nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if got := b.closedWith(); got != closeNoAccess {
		t.Fatalf("a deleted board's socket closed with %v", got)
	}
	if s := bo.session(); len(s.Boards) != 1 || s.Last != bosOwn {
		t.Fatalf("the deleted board is still listed: %+v", s)
	}
}

func TestBoardLimits(t *testing.T) {
	e := start(t, nil)
	e.person(t).signIn("ana@example.com")
	var u User
	must(t, e.store.db.QueryRow(`SELECT id, email, name FROM users`).Scan(&u.ID, &u.Email, &u.Name))
	for i := 1; i < maxBoards; i++ {
		_, err := e.store.createBoard(&u, "more", newDoc())
		must(t, err)
	}
	if _, err := e.store.createBoard(&u, "more", newDoc()); err != errTooManyBoards {
		t.Fatalf("got %v", err)
	}

	// Deleting everything at once still leaves one.
	list, _, err := e.store.boards(&u)
	must(t, err)
	var wg sync.WaitGroup
	for _, b := range list {
		wg.Go(func() { e.store.deleteBoard(b.ID, &u) })
	}
	wg.Wait()
	if list, _, _ = e.store.boards(&u); len(list) != 1 {
		t.Fatalf("%d boards left", len(list))
	}
}

// The schema and writes of the last SQLite version.
const oldSQLite = `
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE boards (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, link_role TEXT NOT NULL DEFAULT 'none', doc TEXT NOT NULL);
CREATE TABLE members (board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE, email TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (board_id, email));
INSERT INTO users VALUES ('u1', 'ana@example.com', 'Ana Ş'), ('u2', 'bo@example.com', 'Bo');
INSERT INTO members VALUES ('b1', 'bo@example.com', 'editor');`

func TestImportFromSQLite(t *testing.T) {
	path := filepath.Join(t.TempDir(), "whiteb.db")
	old, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)")
	must(t, err)
	_, err = old.Exec(oldSQLite)
	must(t, err)
	doc := newDoc()
	must(t, doc.write(doc.Root.ID, "text", "still “here”", "red"))
	raw, _ := json.Marshal(doc)
	// Sign-in stored a blob, later saves stored text.
	_, err = old.Exec(`INSERT INTO boards VALUES ('b1', 'u1', 'Ana’s board', 'viewer', ?), ('b2', 'u2', 'Bo’s board', 'none', ?)`, raw, string(raw))
	must(t, err)
	_, err = old.Exec(`INSERT INTO sessions VALUES (?, 'u1', ?)`, hashToken("token"), time.Now().Add(time.Hour).Unix())
	must(t, err)
	must(t, old.Close())

	db := testDatabase(t)
	store, err := openStore(db, path)
	must(t, err)
	u, err := store.userByToken("token")
	must(t, err)
	if u.Name != "Ana Ş" {
		t.Fatalf("signed in as %+v", u)
	}
	for _, id := range []string{"b1", "b2"} {
		d, err := store.loadDoc(id)
		must(t, err)
		if d.Root.Text.Text != "still “here”" {
			t.Fatalf("%s lost its writing: %+v", id, d.Root)
		}
	}
	b, err := store.board("b1", &User{ID: "u2", Email: "bo@example.com"})
	must(t, err)
	if b.Role != roleEditor || b.LinkRole != roleViewer || b.Name != "Ana’s board" {
		t.Fatalf("sharing changed: %+v", b)
	}

	// Later starts must not bring old data back.
	must(t, store.deleteUser("bo@example.com"))
	must(t, store.updateBoard("b1", "Renamed", roleNone))
	store.db.Close()
	store, err = openStore(db, path)
	must(t, err)
	defer store.db.Close()
	if b, err := store.board("b1", u); err != nil || b.Name != "Renamed" {
		t.Fatalf("imported twice: %+v %v", b, err)
	}
	if _, err := store.loadDoc("b2"); err != errNotFound {
		t.Fatal("a deleted board came back")
	}

	must(t, deleteFromSQLite(path, "bo@example.com"))
	old, err = openSQLite(path)
	must(t, err)
	var left int
	must(t, old.QueryRow(`SELECT (SELECT count(*) FROM users) + (SELECT count(*) FROM boards) + (SELECT count(*) FROM members)`).Scan(&left))
	old.Close()
	if left != 2 {
		t.Fatalf("%d rows left in the old file, want Ana and one board", left)
	}
	must(t, store.deleteSQLite(path))
	if _, err := os.Stat(path); err == nil {
		t.Fatal("the old file is still there")
	}
}

func TestDevLoginOnlyOnLocalhost(t *testing.T) {
	t.Setenv("DEV_LOGIN", "true")
	t.Setenv("PUBLIC_URL", "https://board.example.com")
	if _, err := loadConfig(); err == nil {
		t.Fatal("test sign-in allowed on a public address")
	}
	t.Setenv("PUBLIC_URL", "http://localhost:8080")
	if _, err := loadConfig(); err != nil {
		t.Fatal(err)
	}
}

func TestStyle(t *testing.T) {
	d := newDoc()
	first := d.Root.ID
	big := &Style{TitleSize: 100, TextSize: 25, Align: "center", VAlign: "bottom"}
	must(t, d.restyle(first, big))
	must(t, d.write(first, "text", "hi", "black"))
	must(t, d.split(first, "v", "blue"))
	a, b := d.Root.A, d.Root.B
	if *a.Style != *big || *b.Style != *big || a.Style == b.Style {
		t.Fatal("both halves should have the look, each its own copy")
	}
	must(t, d.restyle(b.ID, &Style{}))
	if b.Style != nil || *a.Style != *big {
		t.Fatal("changed the wrong space")
	}
	must(t, d.eraseLine(d.Root.ID))
	if *d.Root.Style != *big {
		t.Fatal("lost the look with the line")
	}
	for _, bad := range []*Style{{TitleSize: 11}, {TextSize: 201}, {TextSize: -1}, {Align: "middle"}, {VAlign: "center"}} {
		if d.restyle(first, bad) == nil {
			t.Fatalf("accepted %+v", bad)
		}
		if _, err := importDoc(&Node{Style: bad}, nil); err == nil {
			t.Fatalf("imported %+v", bad)
		}
	}
	got, err := importDoc(&Node{Style: big}, nil)
	must(t, err)
	if *got.Root.Style != *big {
		t.Fatal("import lost the look")
	}
}

func TestOldStyleNames(t *testing.T) {
	var n Node
	must(t, json.Unmarshal([]byte(`{"style":{"title":"m","text":"xl","align":"right"}}`), &n))
	if *n.Style != (Style{TitleSize: 48, TextSize: 80, Align: "right"}) {
		t.Fatalf("got %+v", n.Style)
	}
	raw, _ := json.Marshal(n.Style)
	if string(raw) != `{"titleSize":48,"textSize":80,"align":"right"}` {
		t.Fatalf("got %s", raw)
	}
	must(t, json.Unmarshal([]byte(`{"text":"huge"}`), n.Style))
	if n.Style.valid() {
		t.Fatal("accepted an unknown size")
	}
}

func TestStyleEverySpaceAndUndo(t *testing.T) {
	e := start(t, nil)
	ana := e.person(t)
	a := ana.open(ana.signIn("ana@example.com"))
	cell := a.next("state").Doc.Root.ID
	a.send(Op{T: "split", ID: cell, Dir: "v", Color: "red"})
	a.next("state")
	a.send(Op{T: "style", ID: cell, Style: &Style{Align: "right"}})
	if m := a.next("state"); m.Doc.Root.A.Style.Align != "right" || m.Doc.Root.B.Style != nil {
		t.Fatal("should change one space")
	}
	a.send(Op{T: "style", Style: &Style{TextSize: 25}})
	if m := a.next("state"); m.Doc.Root.A.Style.TextSize != 25 || m.Doc.Root.B.Style.TextSize != 25 {
		t.Fatal("should change every space")
	}
	a.send(Op{T: "undo"})
	if m := a.next("state"); m.Doc.Root.A.Style.Align != "right" || m.Doc.Root.B.Style != nil {
		t.Fatal("undo should bring the old looks back")
	}
}
