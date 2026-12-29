// Command server runs beyaztahta: sign-in, sharing, live boards and the web app.
package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/coder/websocket"
)

type Config struct {
	Addr, PublicURL, WebDir       string
	DatabaseURL                   string
	OldPath                       string // SQLite file of older versions, imported once
	GoogleID, GoogleSecret        string
	GoogleAuthURL, GoogleTokenURL string
	DevLogin                      bool
	Operator, Contact             string // shown on the public pages
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func loadConfig() (Config, error) {
	c := Config{
		Addr:           env("ADDR", ":8080"),
		PublicURL:      strings.TrimRight(env("PUBLIC_URL", "http://localhost:8080"), "/"),
		DatabaseURL:    env("DATABASE_URL", "postgres://whiteb:whiteb@localhost:5432/whiteb"),
		OldPath:        env("DB_PATH", "whiteb.db"),
		WebDir:         env("WEB_DIR", "../web/dist"),
		GoogleID:       os.Getenv("GOOGLE_CLIENT_ID"),
		GoogleSecret:   os.Getenv("GOOGLE_CLIENT_SECRET"),
		GoogleAuthURL:  "https://accounts.google.com/o/oauth2/v2/auth",
		GoogleTokenURL: "https://oauth2.googleapis.com/token",
		DevLogin:       os.Getenv("DEV_LOGIN") == "true",
		Operator:       strings.TrimSpace(os.Getenv("OPERATOR_NAME")),
		Contact:        strings.TrimSpace(os.Getenv("CONTACT_EMAIL")),
	}
	u, err := url.Parse(c.PublicURL)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return c, fmt.Errorf("PUBLIC_URL must look like https://board.example.com, got %q", c.PublicURL)
	}
	if (c.GoogleID == "") != (c.GoogleSecret == "") {
		return c, errors.New("set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither")
	}
	if (c.Operator == "") != (c.Contact == "") {
		return c, errors.New("set both OPERATOR_NAME and CONTACT_EMAIL, or neither")
	}
	if c.DevLogin {
		if ip := net.ParseIP(u.Hostname()); u.Hostname() != "localhost" && (ip == nil || !ip.IsLoopback()) {
			return c, errors.New("DEV_LOGIN lets anyone sign in as anyone, so it only works when PUBLIC_URL is on localhost")
		}
	}
	return c, nil
}

type Server struct {
	cfg   Config
	store *Store
	hub   *Hub
}

func (s *Server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /auth/google", s.googleStart)
	mux.HandleFunc("GET /auth/google/callback", s.googleCallback)
	mux.HandleFunc("POST /auth/dev", s.devLogin)
	mux.HandleFunc("POST /auth/logout", s.logout)

	mux.HandleFunc("GET /api/session", s.session)
	mux.HandleFunc("POST /api/boards", s.postBoard)
	mux.HandleFunc("GET /api/boards/{id}", s.withBoard(false, s.getBoard))
	mux.HandleFunc("PATCH /api/boards/{id}", s.withBoard(true, s.patchBoard))
	mux.HandleFunc("DELETE /api/boards/{id}", s.withBoard(true, s.deleteBoard))
	mux.HandleFunc("PUT /api/boards/{id}/members", s.withBoard(true, s.putMember))
	mux.HandleFunc("DELETE /api/boards/{id}/members/{email}", s.withBoard(true, s.deleteMember))
	mux.HandleFunc("GET /api/boards/{id}/authors", s.withBoard(false, s.getAuthors))
	mux.HandleFunc("GET /api/boards/{id}/activity", s.withBoard(true, s.getActivity))
	mux.HandleFunc("GET /api/boards/{id}/live", s.live)
	mux.HandleFunc("GET /api/templates", s.withUser(s.getTemplates))
	mux.HandleFunc("POST /api/templates", s.withUser(s.postTemplate))
	mux.HandleFunc("PATCH /api/templates/{id}", s.withUser(s.patchTemplate))
	mux.HandleFunc("DELETE /api/templates/{id}", s.withUser(s.deleteTemplate))
	mux.HandleFunc("/api/", http.NotFound)
	if s.cfg.Operator != "" {
		for _, name := range []string{"about", "privacy", "terms"} {
			mux.HandleFunc("GET /"+name, s.page(name))
		}
	}
	mux.HandleFunc("/", s.static)

	csrf := http.NewCrossOriginProtection()
	if err := csrf.AddTrustedOrigin(s.cfg.PublicURL); err != nil {
		log.Printf("trusted origin: %v", err)
	}
	return securityHeaders(csrf.Handler(mux))
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) session(w http.ResponseWriter, r *http.Request) {
	u, err := s.user(r)
	if err == nil || errors.Is(err, errNotFound) {
		var out map[string]any
		if out, err = s.sessionInfo(u, err == nil); err == nil {
			writeJSON(w, out)
			return
		}
	}
	serverError(w, err)
}

func (s *Server) sessionInfo(u *User, signedIn bool) (map[string]any, error) {
	out := map[string]any{"user": nil, "google": s.cfg.GoogleID != "", "dev": s.cfg.DevLogin, "pages": s.cfg.Operator != ""}
	if signedIn {
		boards, last, err := s.store.boards(u)
		if err != nil {
			return nil, err
		}
		out["user"], out["boards"], out["last"] = u, boards, last
	}
	return out, nil
}

type boardHandler func(http.ResponseWriter, *http.Request, *Board)

func (s *Server) withBoard(ownerOnly bool, next boardHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := s.user(r)
		if errors.Is(err, errNotFound) {
			writeError(w, http.StatusUnauthorized, "Sign in first.")
			return
		}
		var b *Board
		if err == nil {
			b, err = s.store.board(r.PathValue("id"), u)
		}
		switch {
		case errors.Is(err, errNotFound):
			writeError(w, http.StatusNotFound, "You don’t have access to this board.")
		case err != nil:
			serverError(w, err)
		case ownerOnly && b.Role != roleOwner:
			writeError(w, http.StatusForbidden, "Only the board’s owner can do this.")
		default:
			next(w, r, b)
		}
	}
}

func (s *Server) getBoard(w http.ResponseWriter, r *http.Request, b *Board) {
	if b.Role != roleOwner {
		b.LinkRole = "" // who else has access is the owner's business
		writeJSON(w, b)
		return
	}
	members, err := s.store.members(b.ID)
	if err != nil {
		serverError(w, err)
		return
	}
	b.Members = members
	writeJSON(w, b)
}

func boardName(w http.ResponseWriter, raw string) (string, bool) {
	name := cleanName(raw)
	if n := utf8.RuneCountInString(name); n == 0 || n > 60 {
		writeError(w, http.StatusBadRequest, "Use a name of 1 to 60 characters.")
		return "", false
	}
	return name, true
}

// cleanName also drops control characters: PostgreSQL can't store a zero byte.
func cleanName(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s))
}

func (s *Server) postBoard(w http.ResponseWriter, r *http.Request) {
	u, err := s.user(r)
	if errors.Is(err, errNotFound) {
		writeError(w, http.StatusUnauthorized, "Sign in first.")
		return
	}
	if err != nil {
		serverError(w, err)
		return
	}
	var in struct {
		Name  string
		Board *Node // an exported board to start from
		Items []*Item
	}
	if !readJSONUpTo(256<<10, w, r, &in) {
		return
	}
	name, ok := boardName(w, in.Name)
	if !ok {
		return
	}
	doc := newDoc()
	if in.Board != nil {
		if doc, err = importDoc(in.Board, in.Items); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	b, err := s.store.createBoard(u, name, doc)
	if refused(w, err) {
		return
	}
	writeJSON(w, b)
}

func (s *Server) deleteBoard(w http.ResponseWriter, r *http.Request, b *Board) {
	u, err := s.user(r)
	if err == nil {
		err = s.store.deleteBoard(b.ID, u)
	}
	if refused(w, err) {
		return
	}
	s.hub.recheck(b.ID) // sends away the people who have it open
	w.WriteHeader(http.StatusNoContent)
}

// refused answers the request if err is set, and reports whether it did.
func refused(w http.ResponseWriter, err error) bool {
	var shown opError
	if errors.As(err, &shown) {
		writeError(w, http.StatusConflict, string(shown))
	} else if err != nil {
		serverError(w, err)
	}
	return err != nil
}

func (s *Server) patchBoard(w http.ResponseWriter, r *http.Request, b *Board) {
	var in struct{ Name, LinkRole *string }
	if !readJSON(w, r, &in) {
		return
	}
	if in.Name != nil {
		var ok bool
		if b.Name, ok = boardName(w, *in.Name); !ok {
			return
		}
	}
	if in.LinkRole != nil {
		if b.LinkRole = *in.LinkRole; b.LinkRole != roleNone && b.LinkRole != roleViewer && b.LinkRole != roleEditor {
			writeError(w, http.StatusBadRequest, "Unknown access level.")
			return
		}
	}
	s.shared(w, r, b, s.store.updateBoard(b.ID, b.Name, b.LinkRole))
}

func (s *Server) putMember(w http.ResponseWriter, r *http.Request, b *Board) {
	var in struct{ Email, Role string }
	if !readJSON(w, r, &in) {
		return
	}
	email, ok := cleanEmail(in.Email)
	if !ok {
		writeError(w, http.StatusBadRequest, "Enter a full email address.")
		return
	}
	if in.Role != roleViewer && in.Role != roleEditor {
		writeError(w, http.StatusBadRequest, "Unknown access level.")
		return
	}
	if u, err := s.user(r); err == nil && u.Email == email {
		writeError(w, http.StatusBadRequest, "This is your own board already.")
		return
	}
	s.shared(w, r, b, s.store.setMember(b.ID, email, in.Role))
}

func (s *Server) deleteMember(w http.ResponseWriter, r *http.Request, b *Board) {
	s.shared(w, r, b, s.store.removeMember(b.ID, strings.ToLower(r.PathValue("email"))))
}

// shared finishes a sharing change: people on the board feel it at once.
func (s *Server) shared(w http.ResponseWriter, r *http.Request, b *Board, err error) {
	if err != nil {
		serverError(w, err)
		return
	}
	s.hub.recheck(b.ID)
	s.getBoard(w, r, b)
}

func (s *Server) live(w http.ResponseWriter, r *http.Request) {
	u, err := s.user(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "Sign in first.")
		return
	}
	public, _ := url.Parse(s.cfg.PublicURL)
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: []string{public.Host}})
	if err != nil {
		return
	}
	s.hub.serve(r.Context(), ws, r.PathValue("id"), u, r.URL.Query().Has("opened"), r.URL.Query().Has("patches"))
}

// static serves the built web app, and index.html for the app's own paths.
func (s *Server) static(w http.ResponseWriter, r *http.Request) {
	path := filepath.Join(s.cfg.WebDir, filepath.FromSlash(filepath.Clean("/"+r.URL.Path)))
	if info, err := os.Stat(path); err == nil && !info.IsDir() {
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		serveCompressed(w, r, path)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/assets/") {
		http.NotFound(w, r)
		return
	}
	s.app(w, r)
}

const appRoot = `<div id="root"></div>`

// app serves index.html with what the app would otherwise have to ask for: who
// is signed in, and the board they are opening.
func (s *Server) app(w http.ResponseWriter, r *http.Request) {
	page, err := os.ReadFile(filepath.Join(s.cfg.WebDir, "index.html"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if start, err := s.start(r); err != nil {
		log.Printf("error: %v", err) // the app asks again and shows the problem
	} else {
		// Marshal escapes <, so the data can't end the script element.
		data := append([]byte(appRoot+`<script type="application/json" id="start">`), start...)
		page = bytes.Replace(page, []byte(appRoot), append(data, "</script>"...), 1)
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Vary", "Accept-Encoding")
	if !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		w.Write(page)
		return
	}
	w.Header().Set("Content-Encoding", "gzip")
	z := gzip.NewWriter(w)
	defer z.Close()
	z.Write(page)
}

func (s *Server) start(r *http.Request) ([]byte, error) {
	u, err := s.user(r)
	signedIn := err == nil
	if err != nil && !errors.Is(err, errNotFound) {
		return nil, err
	}
	session, err := s.sessionInfo(u, signedIn)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"session": session}
	if signedIn {
		id, ok := strings.CutPrefix(r.URL.Path, "/b/")
		if !ok {
			id = session["last"].(string)
		}
		b, err := s.store.board(id, u)
		if err == nil {
			var doc json.RawMessage
			if doc, err = s.hub.current(id); err == nil {
				out["board"] = map[string]any{"id": id, "name": b.Name, "role": b.Role, "doc": doc}
			}
		}
		if err != nil && !errors.Is(err, errNotFound) {
			return nil, err
		}
	}
	return json.Marshal(out)
}

// serveCompressed prefers the .br or .gz copy that the web build puts next to a file.
func serveCompressed(w http.ResponseWriter, r *http.Request, path string) {
	accepted := r.Header.Get("Accept-Encoding")
	for _, c := range []struct{ encoding, ext string }{{"br", ".br"}, {"gzip", ".gz"}} {
		if _, err := os.Stat(path + c.ext); err != nil {
			continue
		}
		w.Header().Set("Vary", "Accept-Encoding")
		if !strings.Contains(accepted, c.encoding) || r.Header.Get("Range") != "" {
			continue
		}
		w.Header().Set("Content-Type", mime.TypeByExtension(filepath.Ext(path)))
		w.Header().Set("Content-Encoding", c.encoding)
		path += c.ext
		break
	}
	http.ServeFile(w, r, path)
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	return readJSONUpTo(16<<10, w, r, v)
}

func readJSONUpTo(limit int64, w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit)).Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "Malformed request.")
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": message})
}

func serverError(w http.ResponseWriter, err error) {
	log.Printf("error: %v", err)
	writeError(w, http.StatusInternalServerError, "The server had a problem. Try again.")
}

func main() {
	cfg, err := loadConfig()
	if err != nil {
		log.Fatal(err)
	}
	store, err := openStore(cfg.DatabaseURL, cfg.OldPath)
	if err != nil {
		log.Fatalf("open database: %v", err)
	}
	defer store.db.Close()
	if len(os.Args) == 3 && os.Args[1] == "delete-user" {
		email := strings.ToLower(os.Args[2])
		if err := store.deleteUser(email); err != nil {
			log.Fatalf("delete %s: %v", email, err)
		}
		if err := deleteFromSQLite(cfg.OldPath, email); err != nil {
			log.Fatalf("deleted %s, but not from the old copy %s: %v", email, cfg.OldPath, err)
		}
		log.Printf("deleted %s, their boards, their templates and their place on other boards", email)
		return
	}
	if len(os.Args) == 2 && os.Args[1] == "delete-sqlite" {
		if err := store.deleteSQLite(cfg.OldPath); err != nil {
			log.Fatalf("delete %s: %v", cfg.OldPath, err)
		}
		log.Printf("deleted %s", cfg.OldPath)
		return
	}
	if cfg.GoogleID == "" && !cfg.DevLogin {
		log.Print("nobody can sign in yet: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or DEV_LOGIN=true")
	}

	go store.forgetHourly()
	s := &Server{cfg: cfg, store: store, hub: newHub(store)}
	srv := &http.Server{Addr: cfg.Addr, Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		<-ctx.Done()
		down, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(down)
		s.hub.close()
	}()
	log.Printf("beyaztahta is on %s", cfg.PublicURL)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	<-stopped
}
