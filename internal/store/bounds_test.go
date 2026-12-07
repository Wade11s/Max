package store

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

func TestReaderRejectsUnboundedQueries(t *testing.T) {
	ctx := context.Background()
	s, err := Open(ctx, filepath.Join(t.TempDir(), "reader.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	r := Reader{db: s.db}
	if _, err := r.Many(ctx, 10, `SELECT 1 LIMIT 1`); !errors.Is(err, ErrUnbounded) {
		t.Fatalf("caller LIMIT err = %v", err)
	}
	if _, err := r.Many(ctx, 0, `SELECT 1`); !errors.Is(err, ErrUnbounded) {
		t.Fatalf("zero limit err = %v", err)
	}
	if _, err := r.Many(ctx, MaxPageSize+2, `SELECT 1`); !errors.Is(err, ErrUnbounded) {
		t.Fatalf("oversized limit err = %v", err)
	}
	if _, err := r.manyOffsetSearch(ctx, 0, 0, `SELECT 1`); !errors.Is(err, ErrUnbounded) {
		t.Fatalf("zero search limit err = %v", err)
	}
}

func TestReadQueriesCarryABound(t *testing.T) {
	ctx := context.Background()
	s, err := Open(ctx, filepath.Join(t.TempDir(), "reader.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var observed []string
	var limits []int
	s.observe = func(sql string, limit int) {
		observed = append(observed, sql)
		limits = append(limits, limit)
	}
	if _, err := s.ListContent(ctx, ContentQuery{Page: Page{Size: 10}}); err != nil {
		t.Fatalf("ListContent: %v", err)
	}
	if len(observed) == 0 {
		t.Fatalf("no read was observed")
	}
	for i, sql := range observed {
		if strings.Contains(strings.ToUpper(sql), " LIMIT ") {
			t.Fatalf("caller SQL contains LIMIT: %s", sql)
		}
		if limits[i] < 1 || limits[i] > MaxPageSize+1 {
			t.Fatalf("read limit = %d", limits[i])
		}
	}
}

func TestPagedListUsesAcquiredIndex(t *testing.T) {
	ctx := context.Background()
	s, err := Open(ctx, filepath.Join(t.TempDir(), "reader.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	rows, err := s.db.Query(ctx, `EXPLAIN QUERY PLAN
		SELECT content_id FROM content_items
		ORDER BY acquired_at_ms DESC, content_id DESC LIMIT 101`)
	if err != nil {
		t.Fatalf("query plan: %v", err)
	}
	plan := ""
	for _, row := range rows.Values {
		for _, value := range row {
			if text, ok := value.(string); ok {
				plan += text + "\n"
			}
		}
	}
	t.Log(plan)
	if !strings.Contains(plan, "content_items_acquired") {
		t.Fatalf("paged list does not use the acquired index:\n%s", plan)
	}
}

func TestNoteLinksForNotesReadsOnePage(t *testing.T) {
	ctx := context.Background()
	s, err := Open(ctx, filepath.Join(t.TempDir(), "reader.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	first, err := s.CreateContent(ctx, CreateContentInput{Type: domain.ContentBlog, Title: "First source",
		AcquiredAt: time.UnixMilli(1), Now: time.UnixMilli(1)})
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.CreateContent(ctx, CreateContentInput{Type: domain.ContentBlog, Title: "Second source",
		AcquiredAt: time.UnixMilli(1), Now: time.UnixMilli(1)})
	if err != nil {
		t.Fatal(err)
	}
	notes := make([]domain.NoteID, 0, 20)
	for i := 0; i < 20; i++ {
		note, err := s.CreateNote(ctx, CreateNoteInput{
			ContentID: first.ID,
			Title:     "Note",
			Markdown:  "body",
			Origin:    domain.OriginHuman,
			Now:       time.UnixMilli(int64(i + 1)),
		})
		if err != nil {
			t.Fatalf("CreateNote: %v", err)
		}
		if err := s.LinkNote(ctx, note.ID, domain.ResourceID(first.ID), time.UnixMilli(int64(i+1))); err != nil {
			t.Fatalf("LinkNote first: %v", err)
		}
		if err := s.LinkNote(ctx, note.ID, domain.ResourceID(second.ID), time.UnixMilli(int64(i+1))); err != nil {
			t.Fatalf("LinkNote second: %v", err)
		}
		notes = append(notes, note.ID)
	}
	reads := 0
	s.observe = func(string, int) { reads++ }
	links, err := s.NoteLinksForNotes(ctx, notes)
	if err != nil {
		t.Fatalf("NoteLinksForNotes: %v", err)
	}
	if reads != 1 {
		t.Fatalf("note link read used %d queries for 20 notes", reads)
	}
	for _, note := range notes {
		if len(links[note]) != 2 {
			t.Fatalf("note %s links = %d", note, len(links[note]))
		}
		for _, link := range links[note] {
			if link.Kind != domain.LinkContent || link.ContentID == "" {
				t.Fatalf("link = %+v", link)
			}
		}
	}
}
