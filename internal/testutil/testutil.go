// Package testutil builds temporary stores for integration tests.
package testutil

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/blob"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

var BaseTime = time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC)

type Env struct {
	Store *store.Store
	Blobs *blob.Store
	Dir   string
	Path  string
}

func New(t *testing.T) *Env {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "reader.db")
	s, err := store.Open(context.Background(), path)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	blobs, err := blob.New(filepath.Join(dir, "blobs"))
	if err != nil {
		s.Close()
		t.Fatalf("blob.New: %v", err)
	}
	env := &Env{Store: s, Blobs: blobs, Dir: dir, Path: path}
	t.Cleanup(func() { env.Store.Close() })
	return env
}

func (e *Env) CreateContent(t *testing.T, title string, acquired time.Time) domain.ContentItem {
	t.Helper()
	item, err := e.Store.CreateContent(context.Background(), store.CreateContentInput{
		Type:       domain.ContentBlog,
		Title:      title,
		Source:     "https://example.com/" + title,
		AcquiredAt: acquired,
		Now:        acquired,
	})
	if err != nil {
		t.Fatalf("CreateContent %q: %v", title, err)
	}
	return item
}

func (e *Env) SeedContent(t *testing.T, n int) []domain.ContentItem {
	t.Helper()
	items := make([]domain.ContentItem, 0, n)
	for i := 0; i < n; i++ {
		items = append(items, e.CreateContent(t, "Item "+pad4(i), BaseTime.Add(time.Duration(i)*time.Millisecond)))
	}
	return items
}

func pad4(n int) string {
	const digits = "0123456789"
	out := []byte{'0', '0', '0', '0'}
	for i := 3; i >= 0; i-- {
		out[i] = digits[n%10]
		n /= 10
	}
	return string(out)
}
