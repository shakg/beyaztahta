package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	sessionCookie = "whiteb_session"
	oauthCookie   = "whiteb_oauth"
)

var boardPath = regexp.MustCompile(`^/b/[A-Za-z0-9_-]+$`)

func (s *Server) cookie(name, value, path string, maxAge int) *http.Cookie {
	return &http.Cookie{
		Name: name, Value: value, Path: path, MaxAge: maxAge,
		HttpOnly: true, Secure: strings.HasPrefix(s.cfg.PublicURL, "https://"), SameSite: http.SameSiteLaxMode,
	}
}

func (s *Server) user(r *http.Request) (*User, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return nil, errNotFound
	}
	return s.store.userByToken(c.Value)
}

func (s *Server) startSession(w http.ResponseWriter, email, name string) error {
	email = strings.ToLower(strings.TrimSpace(email))
	name = strings.TrimSpace(name)
	if name == "" {
		name, _, _ = strings.Cut(email, "@")
	}
	if utf8.RuneCountInString(name) > 60 {
		name = string([]rune(name)[:60])
	}
	token, err := s.store.signIn(email, name)
	if err != nil {
		return err
	}
	http.SetCookie(w, s.cookie(sessionCookie, token, "/", int(sessionLife.Seconds())))
	return nil
}

func (s *Server) redirectURI() string { return s.cfg.PublicURL + "/auth/google/callback" }

func (s *Server) googleStart(w http.ResponseWriter, r *http.Request) {
	if s.cfg.GoogleID == "" {
		http.Error(w, "Google sign-in is not configured", http.StatusNotFound)
		return
	}
	next := r.URL.Query().Get("next")
	if !boardPath.MatchString(next) {
		next = "/"
	}
	state, verifier := randomID(24), randomID(48)
	http.SetCookie(w, s.cookie(oauthCookie, state+"."+verifier+"."+next, "/auth/google", 600))
	challenge := sha256.Sum256([]byte(verifier))
	q := url.Values{
		"client_id":             {s.cfg.GoogleID},
		"redirect_uri":          {s.redirectURI()},
		"response_type":         {"code"},
		"scope":                 {"openid email profile"},
		"state":                 {state},
		"code_challenge":        {base64.RawURLEncoding.EncodeToString(challenge[:])},
		"code_challenge_method": {"S256"},
		"prompt":                {"select_account"},
	}
	http.Redirect(w, r, s.cfg.GoogleAuthURL+"?"+q.Encode(), http.StatusFound)
}

func (s *Server) googleCallback(w http.ResponseWriter, r *http.Request) {
	fail := func(why string) {
		log.Printf("google sign-in: %s", why)
		http.Redirect(w, r, "/?signin=failed", http.StatusFound)
	}
	c, err := r.Cookie(oauthCookie)
	http.SetCookie(w, s.cookie(oauthCookie, "", "/auth/google", -1))
	if err != nil {
		fail("no state cookie")
		return
	}
	parts := strings.SplitN(c.Value, ".", 3)
	if len(parts) != 3 || subtle.ConstantTimeCompare([]byte(parts[0]), []byte(r.URL.Query().Get("state"))) != 1 {
		fail("state mismatch")
		return
	}
	code := r.URL.Query().Get("code")
	if code == "" {
		fail("no code: " + r.URL.Query().Get("error"))
		return
	}
	email, name, err := s.googleExchange(r, code, parts[1])
	if err != nil {
		fail(err.Error())
		return
	}
	if err := s.startSession(w, email, name); err != nil {
		fail(err.Error())
		return
	}
	next := parts[2]
	if !boardPath.MatchString(next) {
		next = "/"
	}
	http.Redirect(w, r, next, http.StatusFound)
}

func (s *Server) googleExchange(r *http.Request, code, verifier string) (email, name string, err error) {
	form := url.Values{
		"client_id":     {s.cfg.GoogleID},
		"client_secret": {s.cfg.GoogleSecret},
		"code":          {code},
		"code_verifier": {verifier},
		"grant_type":    {"authorization_code"},
		"redirect_uri":  {s.redirectURI()},
	}
	req, err := http.NewRequestWithContext(r.Context(), "POST", s.cfg.GoogleTokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return "", "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return "", "", err
	}
	if res.StatusCode != http.StatusOK {
		return "", "", fmt.Errorf("token endpoint answered %d: %s", res.StatusCode, body)
	}
	var tok struct {
		IDToken string `json:"id_token"`
	}
	if err := json.Unmarshal(body, &tok); err != nil {
		return "", "", err
	}
	return s.readIDToken(tok.IDToken)
}

// readIDToken doesn't check the signature: the token came straight from Google
// over TLS, which OpenID Connect Core 3.1.3.7 accepts in its place.
func (s *Server) readIDToken(raw string) (email, name string, err error) {
	parts := strings.Split(raw, ".")
	if len(parts) != 3 {
		return "", "", fmt.Errorf("malformed id token")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", "", err
	}
	var claims struct {
		Iss      string `json:"iss"`
		Aud      string `json:"aud"`
		Exp      int64  `json:"exp"`
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
		Name     string `json:"name"`
	}
	if err := json.Unmarshal(payload, &claims); err != nil {
		return "", "", err
	}
	switch {
	case claims.Iss != "https://accounts.google.com" && claims.Iss != "accounts.google.com":
		return "", "", fmt.Errorf("unexpected issuer %q", claims.Iss)
	case claims.Aud != s.cfg.GoogleID:
		return "", "", fmt.Errorf("token is for another app")
	case time.Now().Unix() > claims.Exp:
		return "", "", fmt.Errorf("token expired")
	case claims.Email == "" || !claims.Verified:
		return "", "", fmt.Errorf("email is not verified")
	}
	return claims.Email, claims.Name, nil
}

// devLogin signs in as anyone. main refuses to enable it off localhost.
func (s *Server) devLogin(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.DevLogin {
		http.NotFound(w, r)
		return
	}
	var in struct{ Email, Name string }
	if !readJSON(w, r, &in) {
		return
	}
	email, ok := cleanEmail(in.Email)
	if !ok {
		writeError(w, http.StatusBadRequest, "Enter a full email address.")
		return
	}
	if err := s.startSession(w, email, in.Name); err != nil {
		serverError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		if err := s.store.signOut(c.Value); err != nil {
			serverError(w, err)
			return
		}
	}
	http.SetCookie(w, s.cookie(sessionCookie, "", "/", -1))
	w.WriteHeader(http.StatusNoContent)
}

func cleanEmail(in string) (string, bool) {
	in = strings.ToLower(strings.TrimSpace(in))
	a, err := mail.ParseAddress(in)
	if err != nil || a.Address != in || len(in) > 254 {
		return "", false
	}
	return in, true
}
