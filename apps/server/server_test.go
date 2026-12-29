package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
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

func start(t *testing.T, change func(*Config)) testServer {
	t.Helper()
	store, err := openStore(filepath.Join(t.TempDir(), "test.db"))
	must(t, err)
	cfg := Config{PublicURL: "http://localhost:8080", DevLogin: true, WebDir: t.TempDir()}
	if change != nil {
		change(&cfg)
	}
	s := &Server{cfg: cfg, store: store, hub: newHub(store)}
	srv := httptest.NewServer(s.routes())
	t.Cleanup(func() { srv.Close(); store.db.Close() })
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

func (p person) signIn(email string) string {
	p.t.Helper()
	if code := p.do("POST", "/auth/dev", map[string]string{"email": email}, nil); code != 204 {
		p.t.Fatalf("sign in: %d", code)
	}
	var s struct{ Boards []Board }
	p.do("GET", "/api/session", nil, &s)
	return s.Boards[0].ID
}

type live struct {
	t  *testing.T
	ws *websocket.Conn
}

func (p person) open(board string) live {
	p.t.Helper()
	ws, _, err := websocket.Dial(p.t.Context(), p.url+"/api/boards/"+board+"/live", &websocket.DialOptions{HTTPClient: p.http})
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
	T, Message, Role string
	Doc              Doc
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
	saved, err := e.store.loadDoc(board)
	must(t, err)
	if saved.Root.Text.Text != "mine" {
		t.Fatal("undo wasn't saved")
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
