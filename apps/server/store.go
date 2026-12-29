package main

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	_ "modernc.org/sqlite"
)

const (
	roleOwner  = "owner"
	roleEditor = "editor"
	roleViewer = "viewer"
	roleNone   = "none"

	sessionLife = 30 * 24 * time.Hour
)

var errNotFound = errors.New("not found")

const schema = `
CREATE TABLE IF NOT EXISTS users (
	id    TEXT PRIMARY KEY,
	email TEXT NOT NULL UNIQUE,
	name  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
	token_hash TEXT PRIMARY KEY,
	user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS boards (
	id        TEXT PRIMARY KEY,
	owner_id  TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
	name      TEXT NOT NULL,
	link_role TEXT NOT NULL DEFAULT 'none',
	doc       TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
	board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
	email    TEXT NOT NULL,
	role     TEXT NOT NULL,
	PRIMARY KEY (board_id, email)
);
CREATE INDEX IF NOT EXISTS members_email ON members(email);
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

func openStore(path string) (*Store, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db}, nil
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

// signIn creates the user and their empty board the first time, then opens a session.
func (s *Store) signIn(email, name string) (token string, err error) {
	tx, err := s.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	var id string
	err = tx.QueryRow(`INSERT INTO users (id, email, name) VALUES (?, ?, ?)
		ON CONFLICT(email) DO UPDATE SET name = excluded.name RETURNING id`, randomID(12), email, name).Scan(&id)
	if err != nil {
		return "", err
	}
	doc, _ := json.Marshal(newDoc())
	if _, err = tx.Exec(`INSERT INTO boards (id, owner_id, name, doc) VALUES (?, ?, ?, ?)
		ON CONFLICT(owner_id) DO NOTHING`, randomID(16), id, name+"’s board", doc); err != nil {
		return "", err
	}
	if _, err = tx.Exec(`DELETE FROM sessions WHERE expires_at < ?`, time.Now().Unix()); err != nil {
		return "", err
	}
	token = randomID(32)
	if _, err = tx.Exec(`INSERT INTO sessions VALUES (?, ?, ?)`, hashToken(token), id, time.Now().Add(sessionLife).Unix()); err != nil {
		return "", err
	}
	return token, tx.Commit()
}

func (s *Store) signOut(token string) error {
	_, err := s.db.Exec(`DELETE FROM sessions WHERE token_hash = ?`, hashToken(token))
	return err
}

// deleteUser removes everything held about a person: account, sessions, board
// and invitations to other boards.
func (s *Store) deleteUser(email string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var found int64
	for _, q := range []string{`DELETE FROM users WHERE email = ?`, `DELETE FROM members WHERE email = ?`} {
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
		WHERE s.token_hash = ? AND s.expires_at > ?`, hashToken(token), time.Now().Unix()).Scan(&u.ID, &u.Email, &u.Name)
	return u, notFound(err)
}

// boards lists the user's own board first, then the ones shared with them by name.
func (s *Store) boards(u *User) ([]Board, error) {
	rows, err := s.db.Query(`
		SELECT b.id, b.name, o.name, CASE WHEN b.owner_id = ?1 THEN 'owner' ELSE m.role END AS role
		FROM boards b JOIN users o ON o.id = b.owner_id
		LEFT JOIN members m ON m.board_id = b.id AND m.email = ?2
		WHERE b.owner_id = ?1 OR m.email IS NOT NULL
		ORDER BY b.owner_id != ?1, b.name`, u.ID, u.Email)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Board{}
	for rows.Next() {
		var b Board
		if err := rows.Scan(&b.ID, &b.Name, &b.Owner, &b.Role); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// board returns errNotFound both when it doesn't exist and when u has no access.
func (s *Store) board(id string, u *User) (*Board, error) {
	b := &Board{ID: id}
	var ownerID, member string
	err := s.db.QueryRow(`SELECT b.name, b.owner_id, o.name, b.link_role, COALESCE(m.role, '')
		FROM boards b JOIN users o ON o.id = b.owner_id
		LEFT JOIN members m ON m.board_id = b.id AND m.email = ?
		WHERE b.id = ?`, u.Email, id).Scan(&b.Name, &ownerID, &b.Owner, &b.LinkRole, &member)
	if err != nil {
		return nil, notFound(err)
	}
	switch {
	case ownerID == u.ID:
		b.Role = roleOwner
	case member == roleEditor || b.LinkRole == roleEditor:
		b.Role = roleEditor
	case member == roleViewer || b.LinkRole == roleViewer:
		b.Role = roleViewer
	default:
		return nil, errNotFound
	}
	return b, nil
}

func (s *Store) members(boardID string) ([]Member, error) {
	rows, err := s.db.Query(`SELECT m.email, COALESCE(u.name, ''), m.role FROM members m
		LEFT JOIN users u ON u.email = m.email WHERE m.board_id = ? ORDER BY m.email`, boardID)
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
	_, err := s.db.Exec(`UPDATE boards SET name = ?, link_role = ? WHERE id = ?`, name, linkRole, id)
	return err
}

func (s *Store) setMember(boardID, email, role string) error {
	_, err := s.db.Exec(`INSERT INTO members VALUES (?, ?, ?)
		ON CONFLICT(board_id, email) DO UPDATE SET role = excluded.role`, boardID, email, role)
	return err
}

func (s *Store) removeMember(boardID, email string) error {
	_, err := s.db.Exec(`DELETE FROM members WHERE board_id = ? AND email = ?`, boardID, email)
	return err
}

func (s *Store) loadDoc(id string) (*Doc, error) {
	var raw []byte
	if err := s.db.QueryRow(`SELECT doc FROM boards WHERE id = ?`, id).Scan(&raw); err != nil {
		return nil, notFound(err)
	}
	d := &Doc{}
	return d, json.Unmarshal(raw, d)
}

func (s *Store) saveDoc(id string, raw []byte) error {
	_, err := s.db.Exec(`UPDATE boards SET doc = ? WHERE id = ?`, string(raw), id)
	return err
}
