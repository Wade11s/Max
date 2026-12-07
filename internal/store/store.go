// Package store owns the SQLite schema and every fixed-batch write.
package store

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/egoist/mygo/plugins/sqlite"
)

var (
	ErrNotFound  = errors.New("store: not found")
	ErrConflict  = errors.New("store: conflict")
	ErrUnbounded = errors.New("store: unbounded query")
	ErrCorrupt   = errors.New("store: corrupt row")
)

const (
	DefaultPageSize = 50
	MaxPageSize     = 200
)

// Page requires a positive size. An empty cursor starts at the first page.
type Page struct {
	Size   int
	Cursor string
}

func (p Page) limit() (int, error) {
	if p.Size < 1 || p.Size > MaxPageSize {
		return 0, fmt.Errorf("%w: page size %d outside 1..%d", domain.ErrInvalid, p.Size, MaxPageSize)
	}
	return p.Size, nil
}

type PageInfo struct {
	NextCursor string
	HasMore    bool
}

// Stmt is one engine-neutral statement. Guard marks a statement whose
// precondition must change exactly one row.
type Stmt struct {
	SQL   string
	Args  []any
	Guard bool
}

type WriteResult struct {
	Changes int64
}

type Row []any

func (r Row) Int(i int) (int64, error) {
	if i >= len(r) {
		return 0, ErrCorrupt
	}
	v, ok := r[i].(int64)
	if !ok {
		return 0, fmt.Errorf("%w: column %d is %T, want integer", ErrCorrupt, i, r[i])
	}
	return v, nil
}

func (r Row) String(i int) (string, error) {
	if i >= len(r) {
		return "", ErrCorrupt
	}
	v, ok := r[i].(string)
	if !ok {
		return "", fmt.Errorf("%w: column %d is %T, want string", ErrCorrupt, i, r[i])
	}
	return v, nil
}

func (r Row) Float(i int) (float64, error) {
	if i >= len(r) {
		return 0, ErrCorrupt
	}
	v, ok := r[i].(float64)
	if !ok {
		return 0, fmt.Errorf("%w: column %d is %T, want float", ErrCorrupt, i, r[i])
	}
	return v, nil
}

func (r Row) Bool(i int) (bool, error) {
	v, err := r.Int(i)
	if err != nil {
		return false, err
	}
	return v != 0, nil
}

// TimePtr reads a nullable Unix millisecond timestamp.
func (r Row) TimePtr(i int) (*time.Time, error) {
	if i >= len(r) {
		return nil, ErrCorrupt
	}
	if r[i] == nil {
		return nil, nil
	}
	v, ok := r[i].(int64)
	if !ok {
		return nil, fmt.Errorf("%w: column %d is %T, want timestamp", ErrCorrupt, i, r[i])
	}
	t := fromMS(v)
	return &t, nil
}

type Reader struct {
	db      *sqlite.DB
	observe func(sql string, limit int)
}

func (r Reader) One(ctx context.Context, sql string, args ...any) (Row, error) {
	rows, err := r.query(ctx, sql, 1, args)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, ErrNotFound
	}
	return rows[0], nil
}

func (r Reader) Many(ctx context.Context, limit int, sql string, args ...any) ([]Row, error) {
	return r.query(ctx, sql, limit, args)
}

func (r Reader) query(ctx context.Context, sql string, limit int, args []any) ([]Row, error) {
	if limit < 1 || limit > MaxPageSize+1 {
		return nil, fmt.Errorf("%w: read limit %d", ErrUnbounded, limit)
	}
	if strings.Contains(strings.ToUpper(sql), " LIMIT ") {
		return nil, fmt.Errorf("%w: caller supplied LIMIT", ErrUnbounded)
	}
	bounded := sql + " LIMIT " + strconv.Itoa(limit)
	if r.observe != nil {
		r.observe(sql, limit)
	}
	rows, err := r.db.Query(ctx, bounded, args...)
	if err != nil {
		return nil, err
	}
	out := make([]Row, len(rows.Values))
	for i, values := range rows.Values {
		out[i] = Row(values)
	}
	return out, nil
}

// manyOffset is the only paged read with an offset. Search uses it because
// FTS rank has no stable numeric cursor.
func (r Reader) manyOffset(ctx context.Context, limit, offset int, sql string, args ...any) ([]Row, error) {
	if limit < 1 || limit > MaxPageSize+1 || offset < 0 {
		return nil, fmt.Errorf("%w: search limit %d offset %d", ErrUnbounded, limit, offset)
	}
	if strings.Contains(strings.ToUpper(sql), " LIMIT ") {
		return nil, fmt.Errorf("%w: caller supplied LIMIT", ErrUnbounded)
	}
	bounded := sql + " LIMIT ? OFFSET ?"
	if r.observe != nil {
		r.observe(sql, limit)
	}
	rows, err := r.db.Query(ctx, bounded, append(args, limit, offset)...)
	if err != nil {
		return nil, err
	}
	out := make([]Row, len(rows.Values))
	for i, values := range rows.Values {
		out[i] = Row(values)
	}
	return out, nil
}

type Store struct {
	mu      sync.Mutex
	db      *sqlite.DB
	observe func(sql string, limit int)
}

// Open opens one database file, asserts foreign keys, and applies migrations.
func Open(ctx context.Context, path string) (*Store, error) {
	db, err := sqlite.Open(ctx, path, sqlite.OpenOptions{})
	if err != nil {
		return nil, err
	}
	s := &Store{db: db}
	if err := s.assertForeignKeys(ctx); err != nil {
		db.Close()
		return nil, err
	}
	if err := s.migrate(ctx); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) assertForeignKeys(ctx context.Context) error {
	rows, err := s.db.Query(ctx, "PRAGMA foreign_keys")
	if err != nil {
		return err
	}
	if len(rows.Values) != 1 || len(rows.Values[0]) != 1 {
		return fmt.Errorf("store: PRAGMA foreign_keys returned %d rows", len(rows.Values))
	}
	if rows.Values[0][0] != int64(1) {
		return fmt.Errorf("store: foreign keys are not enabled")
	}
	return nil
}

func (s *Store) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.db.Close()
}

// Write holds one mutex across the bounded plan reads and the SQLite
// transaction. A plan sees a stable database, then commits its statements
// together. An empty plan is a no-op.
func (s *Store) Write(ctx context.Context, name string, plan func(context.Context, Reader) ([]Stmt, error)) (WriteResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	stmts, err := plan(ctx, Reader{db: s.db, observe: s.observe})
	if err != nil {
		return WriteResult{}, err
	}
	if len(stmts) == 0 {
		return WriteResult{}, nil
	}
	results, err := s.db.Transaction(ctx, sqliteStatements(stmts))
	if err != nil {
		return WriteResult{}, mapSQLiteError(err)
	}
	var changed int64
	for i, result := range results {
		if stmts[i].Guard && result.Changes != 1 {
			return WriteResult{}, fmt.Errorf("%w: %s statement %d changed %d rows", ErrConflict, name, i+1, result.Changes)
		}
		changed += result.Changes
	}
	return WriteResult{Changes: changed}, nil
}

func (s *Store) read(ctx context.Context, fn func(context.Context, Reader) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return fn(ctx, Reader{db: s.db, observe: s.observe})
}

func sqliteStatements(stmts []Stmt) []sqlite.Statement {
	batch := make([]sqlite.Statement, len(stmts))
	for i, stmt := range stmts {
		batch[i] = sqlite.Statement{SQL: stmt.SQL, Args: stmt.Args}
	}
	return batch
}

func mapSQLiteError(err error) error {
	var sqlErr *sqlite.Error
	if errors.As(err, &sqlErr) && sqlErr.Code == 19 {
		return fmt.Errorf("%w: %v", ErrConflict, err)
	}
	return err
}

func toMS(t time.Time) int64 { return t.UTC().UnixMilli() }

func fromMS(ms int64) time.Time { return time.UnixMilli(ms).UTC() }

func nullMS(t *time.Time) any {
	if t == nil {
		return nil
	}
	return toMS(*t)
}

func boolInt(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

type cursorPayload struct {
	N int64  `json:"n"`
	S string `json:"s"`
}

func encodeCursor(n int64, s string) string {
	data, _ := json.Marshal(cursorPayload{N: n, S: s})
	return base64.RawURLEncoding.EncodeToString(data)
}

func decodeCursor(raw string) (int64, string, error) {
	if raw == "" {
		return 0, "", nil
	}
	data, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil {
		return 0, "", fmt.Errorf("%w: cursor", domain.ErrInvalid)
	}
	var payload cursorPayload
	if err := json.Unmarshal(data, &payload); err != nil {
		return 0, "", fmt.Errorf("%w: cursor", domain.ErrInvalid)
	}
	return payload.N, payload.S, nil
}

func pageInfo(size int, rows []Row, cursor func(Row) (int64, string)) (PageInfo, []Row, error) {
	if len(rows) <= size {
		return PageInfo{}, rows, nil
	}
	rows = rows[:size]
	n, s := cursor(rows[len(rows)-1])
	return PageInfo{NextCursor: encodeCursor(n, s), HasMore: true}, rows, nil
}
