package app

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

var workflowNow = time.Date(2026, time.February, 11, 12, 0, 0, 0, time.UTC)

func workflowReader(t *testing.T) *Reader {
	t.Helper()
	r := testReader(t)
	r.now = func() time.Time { return workflowNow }
	return r
}

type seededItem struct {
	Item    domain.ContentItem
	Version domain.ContentVersion
	Block   domain.TextBlock
	Text    string
}

func seedContent(t *testing.T, r *Reader, title, text string, acquired time.Time) seededItem {
	t.Helper()
	ctx := context.Background()
	item, err := r.store.CreateContent(ctx, store.CreateContentInput{
		Type:       domain.ContentBlog,
		Title:      title,
		Author:     "Ada Reader",
		Source:     "example.com",
		AcquiredAt: acquired,
		Now:        acquired,
	})
	if err != nil {
		t.Fatal(err)
	}
	original, err := r.blobs.Put(ctx, strings.NewReader("<html>"+title+"</html>"))
	if err != nil {
		t.Fatal(err)
	}
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: "text/html"},
		Parser:    "test/html",
		Sanitizer: "test/v1",
		Now:       acquired,
	})
	if err != nil {
		t.Fatal(err)
	}
	normalized, err := r.blobs.Put(ctx, strings.NewReader(text))
	if err != nil {
		t.Fatal(err)
	}
	runes := []rune(text)
	block := domain.TextBlock{
		ID:        domain.NewBlockID(),
		ContentID: item.ID,
		VersionID: version.ID,
		Index:     0,
		StartChar: 0,
		EndChar:   len(runes),
		Anchor:    "test-0000",
	}
	chunks := []domain.TextChunk{{
		BlockID: block.ID, ContentID: item.ID, VersionID: version.ID, Ordinal: 0, Text: text,
	}}
	if err := r.store.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID:  version.ID,
		Normalized: domain.BlobRef{Hash: normalized.Hash, Size: normalized.Size, MediaType: "text/plain"},
		Blocks:     []domain.TextBlock{block},
		Chunks:     chunks,
		Title:      title,
		Author:     "Ada Reader",
		Source:     "example.com",
		Now:        acquired,
	}); err != nil {
		t.Fatal(err)
	}
	final, err := r.store.GetContent(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	return seededItem{Item: final, Version: version, Block: block, Text: text}
}

func TestTodayReorderHideKeepsShortlistAndReview(t *testing.T) {
	ctx := context.Background()
	r := workflowReader(t)
	monday := time.Date(2026, time.February, 9, 9, 0, 0, 0, time.UTC)
	first := seedContent(t, r, "Continue me", "First item body text.", monday)
	second := seedContent(t, r, "Shortlist me", "Second item body text.", monday.Add(time.Hour))
	third := seedContent(t, r, "Archive me", "Third item body text.", monday.Add(2*time.Hour))
	old := seedContent(t, r, "Old unread", "Old item body text.", workflowNow.AddDate(0, 0, -40))

	if _, err := r.OpenItem(ctx, first.Item.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := r.ShortlistItem(ctx, second.Item.ID, true); err != nil {
		t.Fatal(err)
	}
	today, err := r.Today(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(today.Entries) != 2 || today.Entries[0].Item.Item.ID != first.Item.ID ||
		today.Entries[1].Source != "shortlist" {
		t.Fatalf("today = %+v", today.Entries)
	}
	if today.TotalMinutes < 2 {
		t.Fatalf("total minutes = %d", today.TotalMinutes)
	}
	reordered, err := r.MoveTodayItem(ctx, second.Item.ID, -1)
	if err != nil {
		t.Fatal(err)
	}
	if reordered.Entries[0].Item.Item.ID != second.Item.ID {
		t.Fatalf("reorder = %+v", reordered.Entries)
	}
	hidden, err := r.HideTodayItem(ctx, second.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(hidden.Entries) != 1 || len(hidden.Hidden) != 1 {
		t.Fatalf("hidden today = %+v", hidden)
	}
	kept, err := r.GetItem(ctx, second.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !kept.Item.Shortlisted() {
		t.Fatal("removing from Today cleared Shortlist")
	}
	restored, err := r.UnhideTodayItem(ctx, second.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(restored.Entries) != 2 {
		t.Fatalf("restore = %+v", restored.Entries)
	}

	if _, err := r.FinishReading(ctx, first.Item.ID, "read"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.FinishReading(ctx, second.Item.ID, "skimmed"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.ArchiveItem(ctx, third.Item.ID, true); err != nil {
		t.Fatal(err)
	}
	review, err := r.Review(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if review.Saved != 3 || review.Finished != 1 || review.Skimmed != 1 || review.Archived != 1 {
		t.Fatalf("review = %+v", review)
	}
	if review.Stale != 1 || review.StaleDays != domain.DefaultStaleDays {
		t.Fatalf("stale = %+v", review)
	}
	changed, err := r.SetStaleDays(ctx, 10)
	if err != nil {
		t.Fatal(err)
	}
	if changed.StaleDays != 10 || changed.Stale < 1 {
		t.Fatalf("stale threshold = %+v", changed)
	}
	if _, err := r.GetItem(ctx, old.Item.ID); err != nil {
		t.Fatal(err)
	}
}

func TestReadingHistoryNotesSelectionsAndRelations(t *testing.T) {
	ctx := context.Background()
	r := workflowReader(t)
	text := "The quick brown fox jumps over the lazy dog."
	first := seedContent(t, r, "First", text, workflowNow.AddDate(0, 0, -1))
	second := seedContent(t, r, "Second", "A related item body.", workflowNow.AddDate(0, 0, -2))

	if _, err := r.OpenItem(ctx, first.Item.ID); err != nil {
		t.Fatal(err)
	}
	passage, err := r.SaveSelection(ctx, "passage", SelectionInput{
		ContentID: first.Item.ID, VersionID: first.Version.ID, BlockID: first.Block.ID,
		Quote: "quick brown", Start: 4, End: 15,
	})
	if err != nil {
		t.Fatal(err)
	}
	if passage.Resource == "" || passage.Quote != "quick brown" {
		t.Fatalf("passage = %+v", passage)
	}
	highlight, err := r.SaveSelection(ctx, "highlight", SelectionInput{
		ContentID: first.Item.ID, VersionID: first.Version.ID, BlockID: first.Block.ID,
		Quote: "lazy dog", Start: 35, End: 43,
	})
	if err != nil {
		t.Fatal(err)
	}
	if highlight.Kind != "highlight" {
		t.Fatalf("highlight = %+v", highlight)
	}
	if _, err := r.SaveSelection(ctx, "passage", SelectionInput{
		ContentID: first.Item.ID, VersionID: first.Version.ID, BlockID: first.Block.ID,
		Quote: "not in the source", Start: 4, End: 21,
	}); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("wrong quote err = %v", err)
	}

	note, passage, err := r.CreateNoteFromSelection(ctx, SelectionInput{
		ContentID: first.Item.ID, VersionID: first.Version.ID, BlockID: first.Block.ID,
		Quote: "quick brown", Start: 4, End: 15,
	}, "Fox note", "A note about the quick brown fox.")
	if err != nil {
		t.Fatal(err)
	}
	if note.Revision != 1 || note.ContentID != first.Item.ID {
		t.Fatalf("note = %+v", note)
	}
	links, err := r.store.ListNoteLinks(ctx, note.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(links.Links) != 2 {
		t.Fatalf("note links = %+v", links.Links)
	}
	conflict, err := r.EditNote(ctx, note.ID, 0, "Fox note", "stale edit")
	if err != nil {
		t.Fatal(err)
	}
	if conflict.Conflict == nil || conflict.Conflict.Current != 1 {
		t.Fatalf("conflict = %+v", conflict)
	}
	if conflict.Conflict.CurrentMarkdown == "stale edit" {
		t.Fatal("conflict echoed the draft instead of the stored text")
	}
	if _, err := r.EditNote(ctx, note.ID, 1, "Fox note", "A second revision."); err != nil {
		t.Fatal(err)
	}
	revisions, err := r.ListNoteRevisions(ctx, note.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(revisions.Revisions) != 2 || revisions.Revisions[0].Revision != 2 {
		t.Fatalf("revisions = %+v", revisions.Revisions)
	}

	if _, err := r.RecordProgress(ctx, first.Item.ID, 4000); err != nil {
		t.Fatal(err)
	}
	if _, err := r.FinishReading(ctx, first.Item.ID, "read"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.ReopenItem(ctx, first.Item.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := r.FinishReading(ctx, first.Item.ID, "skimmed"); err != nil {
		t.Fatal(err)
	}
	events, err := r.store.ListReadingEvents(ctx, first.Item.ID, store.Page{Size: 20})
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[domain.ReadingEventKind]int{}
	for _, event := range events.Events {
		kinds[event.Kind]++
	}
	if kinds[domain.EventFinish] != 2 || kinds[domain.EventReopen] != 1 || kinds[domain.EventProgress] != 1 {
		t.Fatalf("history = %+v", kinds)
	}
	history, err := r.store.CompletionHistory(ctx, workflowNow.AddDate(0, 0, -7), workflowNow.Add(time.Hour), store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(history.Events) != 2 {
		t.Fatalf("completion history = %+v", history.Events)
	}

	relation, err := r.CreateRelation(ctx, first.Item.ID, second.Item.ID, "extends", "One builds on the other.", "The quick brown fox")
	if err != nil {
		t.Fatal(err)
	}
	if relation.Origin != domain.OriginHuman || relation.From == relation.To {
		t.Fatalf("relation = %+v", relation)
	}
	views, err := r.ListRelations(ctx, first.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(views) != 1 || views[0].ToTitle != "Second" {
		t.Fatalf("relation views = %+v", views)
	}
	if _, err := r.CreateRelation(ctx, first.Item.ID, first.Item.ID, "related", "self", "self"); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("self relation err = %v", err)
	}
}

func TestHumanTagsMergeRepeatUndoAndConfirmedDelete(t *testing.T) {
	ctx := context.Background()
	r := workflowReader(t)
	first := seedContent(t, r, "First", "First body.", workflowNow.AddDate(0, 0, -1))
	second := seedContent(t, r, "Second", "Second body.", workflowNow.AddDate(0, 0, -2))
	goTag, _, err := r.CreateTag(ctx, "Go")
	if err != nil {
		t.Fatal(err)
	}
	golang, _, err := r.CreateTag(ctx, "Golang")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := r.AssignTag(ctx, goTag.Tag.ID, domain.ResourceID(first.Item.ID)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := r.AssignTag(ctx, goTag.Tag.ID, domain.ResourceID(second.Item.ID)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := r.AssignTag(ctx, golang.Tag.ID, domain.ResourceID(second.Item.ID)); err != nil {
		t.Fatal(err)
	}
	outcome, err := r.MergeTags(ctx, goTag.Tag.ID, golang.Tag.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !outcome.Changed || outcome.Merge.Moved != 1 || outcome.Merge.Duplicate != 1 {
		t.Fatalf("merge = %+v", outcome)
	}
	repeat, err := r.MergeTags(ctx, goTag.Tag.ID, golang.Tag.ID)
	if err != nil {
		t.Fatal(err)
	}
	if repeat.Changed || repeat.Merge.ID != outcome.Merge.ID {
		t.Fatalf("repeat = %+v", repeat)
	}
	merges, err := r.ListTagMerges(ctx)
	if err != nil || len(merges.Merges) != 1 {
		t.Fatalf("merges = %+v err=%v", merges.Merges, err)
	}
	if _, err := r.UndoMerge(ctx, outcome.Merge.ID); err != nil {
		t.Fatal(err)
	}
	tags, err := r.ListTags(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(tags) != 2 {
		t.Fatalf("tags after undo = %+v", tags)
	}
	if err := r.DeleteTag(ctx, goTag.Tag.ID, false); !errors.Is(err, domain.ErrConfirmationRequired) {
		t.Fatalf("unconfirmed delete err = %v", err)
	}
	if err := r.DeleteTag(ctx, goTag.Tag.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := r.GetItem(ctx, first.Item.ID); err != nil {
		t.Fatalf("tag delete removed content: %v", err)
	}
	if err := r.PinTag(ctx, golang.Tag.ID, true); err != nil {
		t.Fatal(err)
	}
	tags, err = r.ListTags(ctx)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, tag := range tags {
		if tag.Tag.ID == golang.Tag.ID && tag.Pinned {
			found = true
		}
	}
	if !found {
		t.Fatalf("pin missing: %+v", tags)
	}
}

func TestSavedViewsAndFilteredLibrary(t *testing.T) {
	ctx := context.Background()
	r := workflowReader(t)
	paper := seedContent(t, r, "Paper", "Paper body.", workflowNow.AddDate(0, 0, -1))
	seedContent(t, r, "Blog", "Blog body.", workflowNow.AddDate(0, 0, -3))
	tag, _, err := r.CreateTag(ctx, "Deep")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := r.AssignTag(ctx, tag.Tag.ID, domain.ResourceID(paper.Item.ID)); err != nil {
		t.Fatal(err)
	}
	page, err := r.ListLibraryFiltered(ctx, "", "paper", "", string(tag.Tag.ID), "oldest")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 0 {
		t.Fatalf("wrong tag/type filter: %+v", page.Items)
	}
	page, err = r.ListLibraryFiltered(ctx, "", "", "", string(tag.Tag.ID), "oldest")
	if err != nil || len(page.Items) != 1 || page.Items[0].Item.ID != paper.Item.ID {
		t.Fatalf("tag filter = %+v err=%v", page.Items, err)
	}
	view, created, err := r.SaveSavedView(ctx, "", "Deep papers", "", "", string(tag.Tag.ID), "oldest")
	if err != nil || !created {
		t.Fatalf("save view = %+v created=%v err=%v", view, created, err)
	}
	if _, err := r.PinSavedView(ctx, view.ID, true); err != nil {
		t.Fatal(err)
	}
	views, err := r.ListSavedViews(ctx)
	if err != nil || len(views) != 1 || !views[0].Pinned() {
		t.Fatalf("views = %+v err=%v", views, err)
	}
	if _, _, err := r.SaveSavedView(ctx, "", "deep PAPERS", "paper", "", "", "newest"); err != nil {
		t.Fatal(err)
	}
	views, _ = r.ListSavedViews(ctx)
	if len(views) != 1 || views[0].Type != domain.ContentPaper {
		t.Fatalf("case-insensitive save = %+v", views)
	}
	if err := r.DeleteSavedView(ctx, view.ID); err != nil {
		t.Fatal(err)
	}
	views, _ = r.ListSavedViews(ctx)
	if len(views) != 0 {
		t.Fatalf("delete view = %+v", views)
	}
}

func TestTimelineGroupsAcquisitionAndCompletion(t *testing.T) {
	ctx := context.Background()
	r := workflowReader(t)
	first := seedContent(t, r, "First", "First body.", time.Date(2026, time.February, 9, 9, 0, 0, 0, time.UTC))
	seedContent(t, r, "Second", "Second body.", time.Date(2026, time.February, 10, 9, 0, 0, 0, time.UTC))
	if _, err := r.FinishReading(ctx, first.Item.ID, "read"); err != nil {
		t.Fatal(err)
	}
	timeline, err := r.Timeline(ctx, "acquisition", 4, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(timeline.Weeks) != 4 {
		t.Fatalf("weeks = %d", len(timeline.Weeks))
	}
	last := timeline.Weeks[len(timeline.Weeks)-1]
	if last.Saved != 2 || last.Remaining != 1 || len(last.Days) != 2 {
		t.Fatalf("current week = %+v", last)
	}
	history, err := r.Timeline(ctx, "completion", 4, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(history.History) != 1 || history.History[0].Completion != domain.CompletionRead {
		t.Fatalf("history = %+v", history.History)
	}
	if _, err := r.Timeline(ctx, "weekly", 4, ""); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("bad mode err = %v", err)
	}
}
