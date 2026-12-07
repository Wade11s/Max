package store_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func TestSavedViewPersistsFiltersAndPins(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "reader.db")
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	item := createContent(t, s, "Filtered")
	tag, _, err := s.CreateTag(ctx, store.CreateTagInput{Name: "Papers", Origin: domain.OriginHuman, Now: fixed(1)})
	if err != nil {
		t.Fatal(err)
	}
	outcome, err := s.SaveSavedView(ctx, store.SaveSavedViewInput{
		Name: "Reading papers", Type: domain.ContentPaper, State: domain.ReadingReading,
		TagID: tag.ID, Sort: domain.SortOldest, Now: fixed(2),
	})
	if err != nil {
		t.Fatal(err)
	}
	if !outcome.Created || outcome.View.TagID != tag.ID || outcome.View.Sort != domain.SortOldest {
		t.Fatalf("saved = %+v", outcome)
	}
	updated, err := s.SaveSavedView(ctx, store.SaveSavedViewInput{
		Name: "reading PAPERS", Type: domain.ContentBlog, Sort: domain.SortNewest, Now: fixed(3),
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated.Created || updated.View.ID != outcome.View.ID {
		t.Fatalf("case-insensitive name should update: %+v", updated)
	}
	pinned, err := s.SetSavedViewPinned(ctx, outcome.View.ID, true, fixed(4))
	if err != nil {
		t.Fatal(err)
	}
	if !pinned.Pinned() {
		t.Fatal("view did not pin")
	}
	_ = item
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	page, err := reopened.ListSavedViews(ctx, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Views) != 1 || !page.Views[0].Pinned() || page.Views[0].Type != domain.ContentBlog {
		t.Fatalf("reopened views = %+v", page.Views)
	}
	if err := reopened.DeleteSavedView(ctx, page.Views[0].ID); err != nil {
		t.Fatal(err)
	}
	page, _ = reopened.ListSavedViews(ctx, store.Page{Size: 10})
	if len(page.Views) != 0 {
		t.Fatalf("delete left views: %+v", page.Views)
	}
}

func TestContentTagFilterSortAndCount(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	first, err := s.CreateContent(ctx, store.CreateContentInput{
		Type: domain.ContentBlog, Title: "First", AcquiredAt: fixed(0), Now: fixed(0),
	})
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.CreateContent(ctx, store.CreateContentInput{
		Type: domain.ContentBlog, Title: "Second", AcquiredAt: fixed(86_400_000), Now: fixed(86_400_000),
	})
	if err != nil {
		t.Fatal(err)
	}
	tag, _, err := s.CreateTag(ctx, store.CreateTagInput{Name: "Keep", Origin: domain.OriginHuman, Now: fixed(1)})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.AssignTag(ctx, store.AssignTagInput{
		TagID: tag.ID, ResourceID: domain.ResourceID(second.ID), Origin: domain.OriginHuman, Now: fixed(1),
	}); err != nil {
		t.Fatal(err)
	}
	page, err := s.ListContent(ctx, store.ContentQuery{
		Page: store.Page{Size: 10}, TagID: &tag.ID, Sort: domain.SortOldest,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 1 || page.Items[0].ID != second.ID {
		t.Fatalf("tag filter = %+v", page.Items)
	}
	count, err := s.CountContent(ctx, store.ContentQuery{TagID: &tag.ID})
	if err != nil || count != 1 {
		t.Fatalf("count = %d err=%v", count, err)
	}
	from := fixed(500)
	page, err = s.ListContent(ctx, store.ContentQuery{
		Page: store.Page{Size: 10}, AcquiredFrom: &from, Sort: domain.SortOldest,
	})
	if err != nil || len(page.Items) != 1 || page.Items[0].ID != second.ID {
		t.Fatalf("date filter = %+v err=%v", page.Items, err)
	}
	if first.ID == second.ID {
		t.Fatal("items share an id")
	}
}

func TestReviewCountsAndAcquisitionDays(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	from := fixed(0)
	to := fixed(7 * 86_400_000)
	item, err := s.CreateContent(ctx, store.CreateContentInput{
		Type: domain.ContentBlog, Title: "Reviewed", AcquiredAt: fixed(1000), Now: fixed(1000),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishContent(ctx, item.ID, domain.CompletionSkimmed, fixed(2_000)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ReopenContent(ctx, item.ID, fixed(3_000)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishContent(ctx, item.ID, domain.CompletionRead, fixed(4_000)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ArchiveContent(ctx, item.ID, true, fixed(5_000)); err != nil {
		t.Fatal(err)
	}
	counts, err := s.ReviewCounts(ctx, from, to)
	if err != nil {
		t.Fatal(err)
	}
	if counts.Saved != 1 || counts.Finished != 1 || counts.Skimmed != 1 || counts.Archived != 1 {
		t.Fatalf("review counts = %+v", counts)
	}
	history, err := s.CompletionHistory(ctx, from, to, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(history.Events) != 2 {
		t.Fatalf("history lost a completion after Reopen: %+v", history.Events)
	}
	days, err := s.AcquisitionDays(ctx, from, to)
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 1 || days[0].Saved != 1 || days[0].Remaining != 0 {
		t.Fatalf("days = %+v", days)
	}
}

func TestTodayOrderKeepsHiddenAndSettings(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	first := createContent(t, s, "First")
	second := createContent(t, s, "Second")
	if _, err := s.SetTodayOverride(ctx, store.TodayOverrideInput{
		ItemID: first.ID, Position: 0, Hidden: true, Now: fixed(1),
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.SetTodayOrder(ctx, []domain.ContentID{second.ID, first.ID}, fixed(2)); err != nil {
		t.Fatal(err)
	}
	page, err := s.ListTodayOverrides(ctx, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Overrides) != 2 {
		t.Fatalf("overrides = %+v", page.Overrides)
	}
	for _, override := range page.Overrides {
		if override.ItemID == first.ID {
			if !override.Hidden() {
				t.Fatal("reorder restored a hidden Today item")
			}
			if override.Position != 1 {
				t.Fatalf("first position = %d", override.Position)
			}
		}
	}
	if err := s.SetTagPinned(ctx, "tg_missing", true, fixed(3)); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("pin missing tag err = %v", err)
	}
	if _, _, err := s.GetSetting(ctx, store.SettingStaleDays); err != nil {
		t.Fatal(err)
	}
	if err := s.PutSetting(ctx, store.SettingStaleDays, "45", fixed(4)); err != nil {
		t.Fatal(err)
	}
	value, found, err := s.GetSetting(ctx, store.SettingStaleDays)
	if err != nil || !found || value != "45" {
		t.Fatalf("setting = %q found=%v err=%v", value, found, err)
	}
}
