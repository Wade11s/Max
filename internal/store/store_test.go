package store_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func fixed(ms int) time.Time {
	return time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).Add(time.Duration(ms) * time.Millisecond)
}

func openStore(t *testing.T) *store.Store {
	t.Helper()
	s, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "reader.db"))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func createContent(t *testing.T, s *store.Store, title string) domain.ContentItem {
	t.Helper()
	item, err := s.CreateContent(context.Background(), store.CreateContentInput{
		Type:       domain.ContentBlog,
		Title:      title,
		Source:     "https://example.com/" + title,
		AcquiredAt: fixed(0),
		Now:        fixed(0),
	})
	if err != nil {
		t.Fatalf("CreateContent: %v", err)
	}
	return item
}

func TestOpenMigratesAndAssertsForeignKeys(t *testing.T) {
	s := openStore(t)
	if _, err := s.CreateContent(context.Background(), store.CreateContentInput{
		Type:       domain.ContentType("invalid"),
		AcquiredAt: fixed(0),
		Now:        fixed(0),
	}); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("invalid type err = %v", err)
	}
	item := createContent(t, s, "First")
	if item.ID == "" || item.ReadingState != domain.ReadingUnread {
		t.Fatalf("item = %+v", item)
	}
	got, err := s.GetContent(context.Background(), item.ID)
	if err != nil {
		t.Fatalf("GetContent: %v", err)
	}
	if got.Title != "First" || got.Type != domain.ContentBlog {
		t.Fatalf("got = %+v", got)
	}
}
