package ipc

import (
	"context"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

type fakeReading struct {
	ReadingBackend
	libraryTag  string
	librarySort string
	today       app.TodayView
	review      app.ReviewView
	finishKind  string
	staleDays   int
	note        app.NoteEditResult
	deleteTagID domain.TagID
	confirmed   bool
	deleteErr   error
	selections  store.SelectionPage
	notes       app.NoteListPage
	mutation    app.ItemView
}

// mutationView is the item a reading command returns, or the default succeeded
// item when the test does not set one.
func (f *fakeReading) mutationView() app.ItemView {
	if f.mutation.Item.ID != "" {
		return f.mutation
	}
	return succeededView()
}

func (f *fakeReading) OpenItem(context.Context, domain.ContentID) (app.ItemView, error) {
	return f.mutationView(), nil
}

func (f *fakeReading) RecordProgress(context.Context, domain.ContentID, int) (app.ItemView, error) {
	return f.mutationView(), nil
}

func (f *fakeReading) ReopenItem(context.Context, domain.ContentID) (app.ItemView, error) {
	return f.mutationView(), nil
}

func (f *fakeReading) ArchiveItem(context.Context, domain.ContentID, bool) (app.ItemView, error) {
	return f.mutationView(), nil
}

func (f *fakeReading) ShortlistItem(context.Context, domain.ContentID, bool) (app.ItemView, error) {
	return f.mutationView(), nil
}

func (f *fakeReading) ListSelections(context.Context, domain.ContentID) (store.SelectionPage, error) {
	return f.selections, nil
}

func (f *fakeReading) ListNotes(context.Context, domain.ContentID, string) (app.NoteListPage, error) {
	return f.notes, nil
}

func (f *fakeReading) ListLibraryFiltered(_ context.Context, _ string, _, _, tag, sort string) (app.ItemPage, error) {
	f.libraryTag = tag
	f.librarySort = sort
	return app.ItemPage{Items: []app.ItemView{succeededView()}, Page: store.PageInfo{HasMore: true, NextCursor: "next"}}, nil
}

func (f *fakeReading) Today(context.Context) (app.TodayView, error) {
	return f.today, nil
}

func (f *fakeReading) Review(context.Context) (app.ReviewView, error) {
	return f.review, nil
}

func (f *fakeReading) Insights(context.Context) (app.InsightsView, error) {
	return app.InsightsView{}, nil
}

func (f *fakeReading) SetStaleDays(_ context.Context, days int) (app.ReviewView, error) {
	f.staleDays = days
	return f.review, nil
}

func (f *fakeReading) FinishReading(_ context.Context, _ domain.ContentID, kind string) (app.ItemView, error) {
	f.finishKind = kind
	return f.mutationView(), nil
}

func (f *fakeReading) EditNote(_ context.Context, _ domain.NoteID, expected int, _, _ string) (app.NoteEditResult, error) {
	return f.note, nil
}

func (f *fakeReading) DeleteTag(_ context.Context, id domain.TagID, confirmed bool) error {
	f.deleteTagID = id
	f.confirmed = confirmed
	return f.deleteErr
}

func (f *fakeReading) Timeline(context.Context, string, int, string) (app.TimelineView, error) {
	return app.TimelineView{}, domain.ErrInvalid
}

func TestReadingServiceMapsTodayReviewAndLibrary(t *testing.T) {
	view := succeededView()
	backend := &fakeReading{
		today: app.TodayView{
			Entries:      []app.TodayEntry{{Item: view, Source: "continue"}},
			Hidden:       []app.TodayEntry{{Item: view, Source: "shortlist"}},
			TotalMinutes: 7,
			StaleDays:    30,
		},
		review: app.ReviewView{
			From:  time.Date(2026, 2, 9, 0, 0, 0, 0, time.UTC),
			To:    time.Date(2026, 2, 11, 12, 0, 0, 0, time.UTC),
			Saved: 2, Finished: 1, Skimmed: 1, Archived: 1, Stale: 3, StaleDays: 30,
		},
	}
	service := NewReadingService()
	ConfigureReading(service, backend, nil)
	today, err := service.Today(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(today.Entries) != 1 || today.Entries[0].Source != "continue" || today.TotalMinutes != 7 {
		t.Fatalf("today = %+v", today)
	}
	if today.Entries[0].Item.ReadingMinutes != 2 || today.Entries[0].Item.Shortlisted {
		t.Fatalf("item = %+v", today.Entries[0].Item)
	}
	review, err := service.SetStaleDays(context.Background(), 45)
	if err != nil {
		t.Fatal(err)
	}
	if backend.staleDays != 45 || review.Stale != 3 || review.From != "2026-02-09T00:00:00Z" {
		t.Fatalf("review = %+v", review)
	}
	page, err := service.ListLibrary(context.Background(), "", "", "", "tg_1", "oldest")
	if err != nil {
		t.Fatal(err)
	}
	if backend.libraryTag != "tg_1" || backend.librarySort != "oldest" || !page.HasMore || page.NextCursor != "next" {
		t.Fatalf("library = %+v tag=%q sort=%q", page, backend.libraryTag, backend.librarySort)
	}
	if page.Items[0].Completion != "" || page.Items[0].Archived || page.Items[0].ProgressBPS != 0 {
		t.Fatalf("reading fields = %+v", page.Items[0])
	}
}

func TestReadingServiceCommandsAndConflicts(t *testing.T) {
	backend := &fakeReading{
		note: app.NoteEditResult{Conflict: &domain.RevisionConflict{
			NoteID: "nt_1", Expected: 1, Current: 2, CurrentTitle: "New", CurrentMarkdown: "new text",
		}},
	}
	service := NewReadingService()
	ConfigureReading(service, backend, nil)
	item, err := service.FinishReading(context.Background(), "ci_1", "skimmed")
	if err != nil {
		t.Fatal(err)
	}
	if backend.finishKind != "skimmed" || item.ReadingState != "unread" {
		t.Fatalf("finish = %+v kind=%q", item, backend.finishKind)
	}
	result, err := service.EditNote(context.Background(), "nt_1", 1, "Draft", "draft text")
	if err != nil {
		t.Fatal(err)
	}
	if result.Note != nil || result.Conflict == nil || result.Conflict.Current != 2 ||
		result.Conflict.CurrentMarkdown != "new text" {
		t.Fatalf("edit note = %+v", result)
	}
	if _, err := service.FinishReading(context.Background(), "", "read"); err == nil {
		t.Fatal("empty id accepted")
	}
	if _, err := service.Timeline(context.Background(), "weekly", 8, ""); err == nil {
		t.Fatal("timeline did not map the backend error")
	}
}

func TestReadingServiceMutationsSerialiseRelationCounts(t *testing.T) {
	view := succeededView()
	view.Relations = domain.RelationCounts{Pinned: 2, Suggested: 3}
	backend := &fakeReading{mutation: view}
	service := NewReadingService()
	ConfigureReading(service, backend, nil)
	ctx := context.Background()
	calls := []struct {
		name string
		call func() (Item, error)
	}{
		{"OpenItem", func() (Item, error) { return service.OpenItem(ctx, "ci_1") }},
		{"RecordProgress", func() (Item, error) { return service.RecordProgress(ctx, "ci_1", 4200) }},
		{"FinishReading", func() (Item, error) { return service.FinishReading(ctx, "ci_1", "read") }},
		{"ReopenItem", func() (Item, error) { return service.ReopenItem(ctx, "ci_1") }},
		{"ArchiveItem", func() (Item, error) { return service.ArchiveItem(ctx, "ci_1", false) }},
		{"ShortlistItem", func() (Item, error) { return service.ShortlistItem(ctx, "ci_1", true) }},
	}
	for _, call := range calls {
		item, err := call.call()
		if err != nil {
			t.Fatalf("%s: %v", call.name, err)
		}
		if item.RelationPinned != 2 || item.RelationSuggested != 3 {
			t.Fatalf("%s returned counts pinned=%d suggested=%d", call.name, item.RelationPinned, item.RelationSuggested)
		}
	}
}

func TestReadingServiceDeleteNeedsConfirmation(t *testing.T) {
	backend := &fakeReading{deleteErr: domain.ErrConfirmationRequired}
	service := NewReadingService()
	ConfigureReading(service, backend, nil)
	if _, err := service.DeleteTag(context.Background(), "tg_1", false); err == nil || !strings.Contains(err.Error(), "confirmation_required") {
		t.Fatalf("delete err = %v", err)
	}
	if backend.deleteTagID != "tg_1" || backend.confirmed {
		t.Fatalf("delete call id=%q confirmed=%v", backend.deleteTagID, backend.confirmed)
	}
	backend.deleteErr = nil
	if ok, err := service.DeleteTag(context.Background(), "tg_1", true); err != nil || !ok {
		t.Fatalf("confirmed delete ok=%v err=%v", ok, err)
	}
}

func TestReadingServiceReturnsEveryHighlightAndTypedNoteSources(t *testing.T) {
	selections := store.SelectionPage{Highlights: make([]domain.Highlight, 31)}
	for i := range selections.Highlights {
		selections.Highlights[i] = domain.Highlight{
			Resource:  domain.ResourceID("rs_" + strconv.Itoa(i)),
			ContentID: "ci_1",
			VersionID: "cv_1",
			BlockID:   "tb_1",
			Quote:     "quote",
			StartChar: 0,
			EndChar:   5,
		}
	}
	backend := &fakeReading{
		selections: selections,
		notes: app.NoteListPage{Notes: []app.NoteView{{
			Note: domain.Note{ID: "nt_1", Resource: "rs_note", ContentID: "ci_1", Title: "Note", Revision: 1},
			Links: []domain.NoteLink{
				{NoteID: "nt_1", ResourceID: "rs_passage", Kind: domain.LinkPassage,
					ContentID: "ci_1", VersionID: "cv_1", BlockID: "tb_1", Quote: "quote", StartChar: 4, EndChar: 9},
				{NoteID: "nt_1", ResourceID: "ci_1", Kind: domain.LinkContent, ContentID: "ci_1"},
			},
		}}},
	}
	service := NewReadingService()
	ConfigureReading(service, backend, nil)
	list, err := service.ListSelections(context.Background(), "ci_1")
	if err != nil {
		t.Fatal(err)
	}
	if len(list.Highlights) != 31 || list.HasMore {
		t.Fatalf("highlights = %d hasMore=%v", len(list.Highlights), list.HasMore)
	}
	if list.Highlights[30].Resource != "rs_30" || list.Highlights[30].Kind != "highlight" {
		t.Fatalf("last highlight = %+v", list.Highlights[30])
	}
	notes, err := service.ListNotes(context.Background(), "ci_1", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(notes.Notes) != 1 || len(notes.Notes[0].Sources) != 2 {
		t.Fatalf("note sources = %+v", notes.Notes)
	}
	passage := notes.Notes[0].Sources[0]
	if passage.Kind != "passage" || passage.Resource != "rs_passage" || passage.ContentID != "ci_1" ||
		passage.BlockID != "tb_1" || passage.Quote != "quote" || passage.Start != 4 || passage.End != 9 {
		t.Fatalf("passage source = %+v", passage)
	}
	content := notes.Notes[0].Sources[1]
	if content.Kind != "content" || content.ContentID != "ci_1" || content.Resource != "ci_1" {
		t.Fatalf("content source = %+v", content)
	}
}
