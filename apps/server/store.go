package main

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

const (
	roleOwner  = "owner"
	roleEditor = "editor"
	roleViewer = "viewer"
	roleNone   = "none"

	sessionLife = 30 * 24 * time.Hour
)

var errNotFound = errors.New("not found")

const maxBoards = 50 // that one person can own

const (
	errLastBoard     = opError("This is your only board. Wipe it instead.")
	errTooManyBoards = opError("You have 50 boards, which is the most you can have. Delete one first.")
)

const schema = `
CREATE TABLE IF NOT EXISTS users (
	id    TEXT PRIMARY KEY,
	email TEXT NOT NULL UNIQUE,
	name  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
	token_hash TEXT PRIMARY KEY,
	user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS boards (
	id        TEXT PRIMARY KEY,
	owner_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	name      TEXT NOT NULL,
	link_role TEXT NOT NULL DEFAULT 'none',
	doc       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS boards_owner ON boards(owner_id);
CREATE TABLE IF NOT EXISTS members (
	board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
	email    TEXT NOT NULL,
	role     TEXT NOT NULL,
	PRIMARY KEY (board_id, email)
);
CREATE INDEX IF NOT EXISTS members_email ON members(email);
-- When someone last opened a board. Signing in returns to the latest one, and
-- boards opened through a link stay in the person's list.
CREATE TABLE IF NOT EXISTS visits (
	user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	board_id  TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
	opened_at BIGINT NOT NULL,
	PRIMARY KEY (user_id, board_id)
);
CREATE INDEX IF NOT EXISTS visits_board ON visits(board_id);
-- Who wrote and erased what, for the board's owner. See activity.go.
CREATE TABLE IF NOT EXISTS activity (
	id       TEXT PRIMARY KEY,
	board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
	user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	at       BIGINT NOT NULL,
	kind     TEXT NOT NULL,
	before   TEXT NOT NULL,
	after    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_board ON activity(board_id, at, id);
-- Layouts a person saved to start boards from. See templates.go.
CREATE TABLE IF NOT EXISTS templates (
	id         TEXT PRIMARY KEY,
	owner_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	name       TEXT NOT NULL,
	board      TEXT NOT NULL,
	created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS templates_owner ON templates(owner_id);
CREATE TABLE IF NOT EXISTS imports (
	source TEXT PRIMARY KEY,
	at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
`

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

type Board struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Owner    string   `json:"owner"`
	Role     string   `json:"role"`
	LinkRole string   `json:"linkRole,omitempty"`
	Members  []Member `json:"members,omitempty"`
}

type Member struct {
	Email string `json:"email"`
	Name  string `json:"name"` // empty until they sign in for the first time
	Role  string `json:"role"`
}

type Store struct{ db *sql.DB }

// openStore waits for the database to come up, creates the tables and, once,
// brings over the data of an older SQLite version if its file is there.
func openStore(url, oldPath string) (*Store, error) {
	db, err := sql.Open("pgx", url)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(10)
	for deadline := time.Now().Add(30 * time.Second); ; time.Sleep(time.Second) {
		if err = db.Ping(); err == nil {
			break
		}
		if time.Now().After(deadline) {
			db.Close()
			return nil, err
		}
	}
	if err := prepare(db, oldPath); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db}, nil
}

func prepare(db *sql.DB, oldPath string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// One process at a time.
	if _, err := tx.Exec(`SELECT pg_advisory_xact_lock(7719420)`); err != nil {
		return err
	}
	if _, err := tx.Exec(schema); err != nil {
		return err
	}
	if err := importSQLite(tx, oldPath); err != nil {
		return fmt.Errorf("import %s: %w", oldPath, err)
	}
	return tx.Commit()
}

func randomID(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func hashToken(t string) string {
	h := sha256.Sum256([]byte(t))
	return hex.EncodeToString(h[:])
}

func notFound(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return errNotFound
	}
	return err
}

// signIn creates the user and an empty board the first time, then opens a session.
func (s *Store) signIn(email, name string) (token string, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	var id string
	err = tx.QueryRow(`INSERT INTO users (id, email, name) VALUES ($1, $2, $3)
		ON CONFLICT(email) DO UPDATE SET name = excluded.name RETURNING id`, randomID(12), email, name).Scan(&id)
	if err != nil {
		return "", err
	}
	// The upsert above locks the user's row, so two sign-ins can't both add one.
	var has bool
	if err = tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM boards WHERE owner_id = $1)`, id).Scan(&has); err != nil {
		return "", err
	}
	if !has {
		if _, err = insertBoard(tx, id, name+"’s board", newDoc()); err != nil {
			return "", err
		}
	}
	if _, err = tx.Exec(`DELETE FROM sessions WHERE expires_at < $1`, time.Now().Unix()); err != nil {
		return "", err
	}
	token = randomID(32)
	if _, err = tx.Exec(`INSERT INTO sessions VALUES ($1, $2, $3)`, hashToken(token), id, time.Now().Add(sessionLife).Unix()); err != nil {
		return "", err
	}
	return token, tx.Commit()
}

func insertBoard(tx *sql.Tx, ownerID, name string, doc *Doc) (id string, err error) {
	raw, err := json.Marshal(doc)
	if err != nil {
		return "", err
	}
	id = randomID(16)
	_, err = tx.Exec(`INSERT INTO boards (id, owner_id, name, doc) VALUES ($1, $2, $3, $4)`, id, ownerID, name, string(raw))
	return id, err
}

// lockOwner makes changes to the number of boards a person has wait for each
// other, and returns that number.
func lockOwner(tx *sql.Tx, id string) (boards int, err error) {
	if _, err = tx.Exec(`SELECT 1 FROM users WHERE id = $1 FOR UPDATE`, id); err != nil {
		return 0, err
	}
	err = tx.QueryRow(`SELECT count(*) FROM boards WHERE owner_id = $1`, id).Scan(&boards)
	return boards, err
}

func (s *Store) createBoard(u *User, name string, doc *Doc) (*Board, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	n, err := lockOwner(tx, u.ID)
	if err != nil {
		return nil, err
	}
	if n >= maxBoards {
		return nil, errTooManyBoards
	}
	id, err := insertBoard(tx, u.ID, name, doc)
	if err != nil {
		return nil, err
	}
	return &Board{ID: id, Name: name, Owner: u.Name, Role: roleOwner, LinkRole: roleNone}, tx.Commit()
}

// deleteBoard keeps the last one, so that everyone always has a board.
func (s *Store) deleteBoard(id string, owner *User) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	n, err := lockOwner(tx, owner.ID)
	if err != nil {
		return err
	}
	if n <= 1 {
		return errLastBoard
	}
	if _, err := tx.Exec(`DELETE FROM boards WHERE id = $1 AND owner_id = $2`, id, owner.ID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) signOut(token string) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE token_hash = $1`, hashToken(token))
	return err
}

// deleteUser removes everything held about a person: account, sessions, boards,
// templates and invitations to other boards.
func (s *Store) deleteUser(email string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var found int64
	for _, q := range []string{`DELETE FROM users WHERE email = $1`, `DELETE FROM members WHERE email = $1`} {
		res, err := tx.Exec(q, email)
		if err != nil {
			return err
		}
		n, _ := res.RowsAffected()
		found += n
	}
	if found == 0 {
		return errNotFound
	}
	return tx.Commit()
}

func (s *Store) userByToken(token string) (*User, error) {
	u := &User{}
	err := s.db.QueryRow(`SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > $2`, hashToken(token), time.Now().Unix()).Scan(&u.ID, &u.Email, &u.Name)
	return u, notFound(err)
}

// access is what someone who doesn't own the board can do, given their own
// role on it (if any) and the role the link gives. Empty means nothing.
func access(member, link string) string {
	switch {
	case member == roleEditor || link == roleEditor:
		return roleEditor
	case member == roleViewer || link == roleViewer:
		return roleViewer
	}
	return ""
}

// boards lists the user's own boards first, then the ones shared with them or
// opened through a link that still works. last is the one to open: the latest
// they had open, or else the first.
func (s *Store) boards(u *User) (list []Board, last string, err error) {
	rows, err := s.db.Query(`
		SELECT b.id, b.name, o.name, b.owner_id = $1, COALESCE(m.role, ''), b.link_role, COALESCE(v.opened_at, 0)
		FROM boards b JOIN users o ON o.id = b.owner_id
		LEFT JOIN members m ON m.board_id = b.id AND m.email = $2
		LEFT JOIN visits v ON v.board_id = b.id AND v.user_id = $1
		WHERE b.owner_id = $1 OR m.email IS NOT NULL OR (v.user_id IS NOT NULL AND b.link_role <> 'none')
		ORDER BY b.owner_id <> $1, lower(b.name), b.id`, u.ID, u.Email)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	list = []Board{}
	latest := int64(-1)
	for rows.Next() {
		var b Board
		var own bool
		var member, link string
		var opened int64
		if err := rows.Scan(&b.ID, &b.Name, &b.Owner, &own, &member, &link, &opened); err != nil {
			return nil, "", err
		}
		if b.Role = access(member, link); own {
			b.Role = roleOwner
		}
		if opened > latest {
			latest, last = opened, b.ID
		}
		list = append(list, b)
	}
	return list, last, rows.Err()
}

func (s *Store) visit(boardID string, u *User) error {
	_, err := s.db.Exec(`INSERT INTO visits VALUES ($1, $2, $3)
		ON CONFLICT (user_id, board_id) DO UPDATE SET opened_at = excluded.opened_at`, u.ID, boardID, time.Now().UnixMilli())
	return err
}

// board returns errNotFound both when it doesn't exist and when u has no access.
func (s *Store) board(id string, u *User) (*Board, error) {
	b := &Board{ID: id}
	var ownerID, member string
	err := s.db.QueryRow(`SELECT b.name, b.owner_id, o.name, b.link_role, COALESCE(m.role, '')
		FROM boards b JOIN users o ON o.id = b.owner_id
		LEFT JOIN members m ON m.board_id = b.id AND m.email = $1
		WHERE b.id = $2`, u.Email, id).Scan(&b.Name, &ownerID, &b.Owner, &b.LinkRole, &member)
	if err != nil {
		return nil, notFound(err)
	}
	if b.Role = access(member, b.LinkRole); ownerID == u.ID {
		b.Role = roleOwner
	}
	if b.Role == "" {
		return nil, errNotFound
	}
	return b, nil
}

func (s *Store) members(boardID string) ([]Member, error) {
	rows, err := s.db.Query(`SELECT m.email, COALESCE(u.name, ''), m.role FROM members m
		LEFT JOIN users u ON u.email = m.email WHERE m.board_id = $1 ORDER BY m.email`, boardID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.Email, &m.Name, &m.Role); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Store) updateBoard(id, name, linkRole string) error {
	_, err := s.db.Exec(`UPDATE boards SET name = $1, link_role = $2 WHERE id = $3`, name, linkRole, id)
	return err
}

func (s *Store) setMember(boardID, email, role string) error {
	_, err := s.db.Exec(`INSERT INTO members VALUES ($1, $2, $3)
		ON CONFLICT(board_id, email) DO UPDATE SET role = excluded.role`, boardID, email, role)
	return err
}

func (s *Store) removeMember(boardID, email string) error {
	_, err := s.db.Exec(`DELETE FROM members WHERE board_id = $1 AND email = $2`, boardID, email)
	return err
}

func (s *Store) loadDoc(id string) (*Doc, error) {
	var raw []byte
	if err := s.db.QueryRow(`SELECT doc FROM boards WHERE id = $1`, id).Scan(&raw); err != nil {
		return nil, notFound(err)
	}
	d := &Doc{}
	return d, json.Unmarshal(raw, d)
}

func (s *Store) saveDoc(id string, raw []byte) error {
	_, err := s.db.Exec(`UPDATE boards SET doc = $1 WHERE id = $2`, string(raw), id)
	return err
}
