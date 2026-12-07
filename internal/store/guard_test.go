package store

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

func TestGuardedUpdateReportsConflict(t *testing.T) {
	ctx := context.Background()
	s, err := Open(ctx, filepath.Join(t.TempDir(), "reader.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	now := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)
	item, err := s.CreateContent(ctx, CreateContentInput{
		Type: domain.ContentBlog, Title: "Guard", AcquiredAt: now, Now: now,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = s.Write(ctx, "test.guard", func(ctx context.Context, r Reader) ([]Stmt, error) {
		current, err := loadContent(ctx, r, item.ID)
		if err != nil {
			return nil, err
		}
		before := current
		if _, err := s.db.Execute(ctx, `UPDATE content_items SET updated_at_ms = ? WHERE content_id = ?`,
			toMS(now.Add(time.Second)), string(item.ID)); err != nil {
			return nil, err
		}
		current.ReadingState = domain.ReadingReading
		current.UpdatedAt = now.Add(2 * time.Second)
		return []Stmt{contentStateUpdate(current, before)}, nil
	})
	if !errors.Is(err, ErrConflict) {
		t.Fatalf("guarded write err = %v, want ErrConflict", err)
	}
}
