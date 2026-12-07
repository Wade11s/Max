package store_test

import (
	"context"
	"path/filepath"
	"runtime/debug"
	"strings"
	"testing"

	"github.com/egoist/mygo/plugins/sqlite"
)

func TestPinnedMyGoVersion(t *testing.T) {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		t.Fatalf("no build info")
	}
	for _, dep := range info.Deps {
		if dep.Path == "github.com/egoist/mygo" {
			if dep.Version != "v0.11.1" {
				t.Fatalf("mygo version = %s, want v0.11.1", dep.Version)
			}
			return
		}
	}
	t.Fatalf("github.com/egoist/mygo is not in build info")
}

func TestSQLiteContract(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "contract.db")
	db, err := sqlite.Open(ctx, path, sqlite.OpenOptions{})
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer db.Close()

	if rows, err := db.Query(ctx, `SELECT sqlite_version()`); err == nil && len(rows.Values) == 1 {
		t.Logf("sqlite_version=%v", rows.Values[0][0])
	}

	checks := map[string]bool{}
	pass := func(name string) {
		if checks[name] {
			t.Fatalf("duplicate SQLite check %q", name)
		}
		checks[name] = true
		t.Logf("PASS %s", name)
	}

	for _, statement := range []string{
		`CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL)`,
		`CREATE TABLE highlights (id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL REFERENCES books(id), body TEXT NOT NULL)`,
		`CREATE TABLE tx_probe (id INTEGER PRIMARY KEY, v TEXT NOT NULL)`,
	} {
		if _, err := db.Execute(ctx, statement); err != nil {
			t.Fatalf("%s: %v", statement, err)
		}
	}

	rows, err := db.Query(ctx, `PRAGMA foreign_keys`)
	if err != nil || len(rows.Values) != 1 || rows.Values[0][0] != int64(1) {
		t.Fatalf("foreign_keys = %v err=%v, want 1", rows.Values, err)
	}
	if _, err := db.Execute(ctx, `INSERT INTO highlights(book_id, body) VALUES (999, 'orphan')`); err == nil {
		t.Fatalf("foreign key did not reject an orphan")
	}
	pass("foreign keys enforced")

	_, err = db.Transaction(ctx, []sqlite.Statement{
		{SQL: `INSERT INTO tx_probe(id, v) VALUES (1, 'a')`},
		{SQL: `INSERT INTO tx_probe(id, v) VALUES (1, 'b')`},
	})
	if err == nil {
		t.Fatalf("duplicate-key transaction committed")
	}
	if n := count(t, ctx, db, `SELECT count(*) FROM tx_probe`); n != 0 {
		t.Fatalf("tx after rollback = %d rows", n)
	}
	pass("transaction rollback")

	if _, err := db.Transaction(ctx, []sqlite.Statement{{SQL: `INSERT INTO tx_probe(id, v) VALUES (2, 'committed')`}}); err != nil {
		t.Fatalf("commit: %v", err)
	}
	if n := count(t, ctx, db, `SELECT count(*) FROM tx_probe WHERE id = 2`); n != 1 {
		t.Fatalf("tx after commit = %d rows", n)
	}
	pass("transaction commit")

	if _, err := db.Execute(ctx, `CREATE VIRTUAL TABLE docs USING fts5(title, body, tokenize='porter unicode61')`); err != nil {
		t.Fatalf("fts5 create: %v", err)
	}
	pass("FTS5 create")

	for id, body := range map[int]string{
		1: "SQLite is an embedded SQLite database with FTS5.",
		2: "A local reader stores notes and uses sqlite for search.",
		3: "Green tea and gardening notes.",
	} {
		if _, err := db.Execute(ctx, `INSERT INTO docs(rowid, title, body) VALUES (?, ?, ?)`, int64(id), "doc", body); err != nil {
			t.Fatalf("insert doc %d: %v", id, err)
		}
	}
	if n := count(t, ctx, db, `SELECT count(*) FROM docs`); n != 3 {
		t.Fatalf("fts rows = %d", n)
	}
	pass("FTS5 insert")

	match, err := db.Query(ctx, `SELECT rowid, title FROM docs WHERE docs MATCH ? ORDER BY bm25(docs)`, "sqlite")
	if err != nil || len(match.Values) != 2 {
		t.Fatalf("MATCH rows=%v err=%v", match.Values, err)
	}
	pass("FTS5 MATCH")

	order, err := db.Query(ctx, `SELECT rowid, bm25(docs) FROM docs WHERE docs MATCH ? ORDER BY bm25(docs)`, "sqlite")
	if err != nil || len(order.Values) != 2 {
		t.Fatalf("bm25 rows=%v err=%v", order.Values, err)
	}
	firstID, _ := order.Values[0][0].(int64)
	firstScore, _ := order.Values[0][1].(float64)
	secondScore, _ := order.Values[1][1].(float64)
	if firstID != 1 || firstScore > secondScore {
		t.Fatalf("bm25 order = %v", order.Values)
	}
	pass("FTS5 bm25")

	snippetRows, err := db.Query(ctx, `SELECT snippet(docs, 1, '[', ']', '...', 8) FROM docs WHERE docs MATCH ? ORDER BY bm25(docs) LIMIT 1`, "sqlite")
	if err != nil || len(snippetRows.Values) != 1 {
		t.Fatalf("snippet rows=%v err=%v", snippetRows.Values, err)
	}
	snippet, _ := snippetRows.Values[0][0].(string)
	if !strings.Contains(snippet, "[") || !strings.Contains(strings.ToLower(snippet), "sqlite") {
		t.Fatalf("snippet = %q", snippet)
	}
	pass("FTS5 snippet")

	if err := db.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	reopened, err := sqlite.Open(ctx, path, sqlite.OpenOptions{})
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	rows, err = reopened.Query(ctx, `PRAGMA foreign_keys`)
	if err != nil || len(rows.Values) != 1 || rows.Values[0][0] != int64(1) {
		t.Fatalf("reopened foreign_keys = %v err=%v", rows.Values, err)
	}
	if _, err := reopened.Execute(ctx, `INSERT INTO highlights(book_id, body) VALUES (998, 'orphan')`); err == nil {
		t.Fatalf("reopened database allowed an orphan")
	}
	pass("foreign keys after reopen")

	if len(checks) != 9 {
		t.Fatalf("ran %d SQLite checks, want 9", len(checks))
	}
}

func count(t *testing.T, ctx context.Context, db *sqlite.DB, query string) int64 {
	t.Helper()
	rows, err := db.Query(ctx, query)
	if err != nil || len(rows.Values) != 1 {
		t.Fatalf("count %q: %v", query, err)
	}
	n, ok := rows.Values[0][0].(int64)
	if !ok {
		t.Fatalf("count %q = %T", query, rows.Values[0][0])
	}
	return n
}
