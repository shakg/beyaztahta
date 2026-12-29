package main

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"strings"

	_ "modernc.org/sqlite"
)

// Versions before PostgreSQL kept everything in one SQLite file. It is copied
// over on the first start and then left alone, as a backup.

// openSQLite returns nil when there is no file.
func openSQLite(path string) (*sql.DB, error) {
	if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=secure_delete(1)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

func importSQLite(tx *sql.Tx, path string) error {
	var done, used bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM imports WHERE source = 'sqlite'), EXISTS (SELECT 1 FROM users)`).Scan(&done, &used); err != nil {
		return err
	}
	if done {
		return nil
	}
	old, err := openSQLite(path)
	if old == nil {
		return err
	}
	defer old.Close()
	if used {
		return errors.New("PostgreSQL already has accounts, so the old file can't be brought in. Move it away to start without it")
	}

	var counts []string
	for _, t := range []struct{ name, columns string }{
		{"users", "id, email, name"},
		{"sessions", "token_hash, user_id, expires_at"},
		{"boards", "id, owner_id, name, link_role, doc"},
		{"members", "board_id, email, role"},
	} {
		n, err := copyTable(old, tx, t.name, t.columns)
		if err != nil {
			return fmt.Errorf("%s: %w", t.name, err)
		}
		counts = append(counts, fmt.Sprintf("%d %s", n, t.name))
	}
	if _, err := tx.Exec(`INSERT INTO imports (source) VALUES ('sqlite')`); err != nil {
		return err
	}
	log.Printf("bringing over from %s: %s", path, strings.Join(counts, ", "))
	return nil
}

func copyTable(from *sql.DB, to *sql.Tx, table, columns string) (int, error) {
	rows, err := from.Query(`SELECT ` + columns + ` FROM ` + table)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	names := strings.Split(columns, ", ")
	marks := make([]string, len(names))
	for i := range marks {
		marks[i] = fmt.Sprintf("$%d", i+1)
	}
	insert := `INSERT INTO ` + table + ` (` + columns + `) VALUES (` + strings.Join(marks, ", ") + `)`

	n := 0
	for ; rows.Next(); n++ {
		row, into := make([]any, len(names)), make([]any, len(names))
		for i := range row {
			into[i] = &row[i]
		}
		if err := rows.Scan(into...); err != nil {
			return n, err
		}
		for i, v := range row {
			if b, ok := v.([]byte); ok { // the first save of a board was stored as a blob
				v = string(b)
			}
			if s, ok := v.(string); ok { // PostgreSQL takes neither of these
				row[i] = strings.ReplaceAll(strings.ToValidUTF8(s, "\uFFFD"), "\x00", "")
			}
		}
		if _, err := to.Exec(insert, row...); err != nil {
			return n, err
		}
	}
	return n, rows.Err()
}

// deleteFromSQLite removes a person from the old file too, if it is still there.
func deleteFromSQLite(path, email string) error {
	old, err := openSQLite(path)
	if old == nil {
		return err
	}
	defer old.Close()
	for _, q := range []string{`DELETE FROM users WHERE email = ?`, `DELETE FROM members WHERE email = ?`} {
		if _, err := old.Exec(q, email); err != nil {
			return err
		}
	}
	_, err = old.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	return err
}

// deleteSQLite removes the old file for good, once its data is in PostgreSQL.
func (s *Store) deleteSQLite(path string) error {
	var done bool
	if err := s.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM imports WHERE source = 'sqlite')`).Scan(&done); err != nil {
		return err
	}
	if !done {
		return errors.New("it was never imported")
	}
	for _, f := range []string{path + "-wal", path + "-shm", path} {
		if err := os.Remove(f); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}
