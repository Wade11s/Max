package store_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func TestNoteRevisionsAndConflicts(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Note Source")

	note, err := s.CreateNote(ctx, store.CreateNoteInput{
		ContentID: item.ID,
		Title:     "First note",
		Markdown:  "body one",
		Origin:    domain.OriginHuman,
		Now:       fixed(1),
	})
	if err != nil {
		t.Fatalf("CreateNote: %v", err)
	}
	if note.Revision != 1 {
		t.Fatalf("note = %+v", note)
	}
	resources, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, ResourceID: func() *domain.ResourceID { r := domain.ResourceID(note.Resource); return &r }(),
	})
	if err != nil {
		t.Fatalf("assignment list: %v", err)
	}
	if len(resources.Assignments) != 0 {
		t.Fatalf("new note unexpectedly tagged")
	}

	edited, err := s.EditNote(ctx, store.EditNoteInput{
		NoteID: note.ID, ExpectedRevision: 1, Title: "Second", Markdown: "body two",
		Origin: domain.OriginHuman, Now: fixed(2),
	})
	if err != nil {
		t.Fatalf("EditNote: %v", err)
	}
	if edited.Revision != 2 || edited.Markdown != "body two" {
		t.Fatalf("edited = %+v", edited)
	}
	_, err = s.EditNote(ctx, store.EditNoteInput{
		NoteID: note.ID, ExpectedRevision: 1, Title: "Stale", Markdown: "stale",
		Origin: domain.OriginAgent, TaskID: "tk_1", Now: fixed(3),
	})
	var conflict *domain.RevisionConflict
	if !errors.As(err, &conflict) {
		t.Fatalf("stale edit err = %v", err)
	}
	if conflict.Current != 2 || conflict.CurrentMarkdown != "body two" {
		t.Fatalf("conflict = %+v", conflict)
	}
	agentEdit, err := s.EditNote(ctx, store.EditNoteInput{
		NoteID: note.ID, ExpectedRevision: 2, Title: "Agent", Markdown: "agent body",
		Origin: domain.OriginAgent, TaskID: "tk_1", Now: fixed(4),
	})
	if err != nil {
		t.Fatalf("agent edit: %v", err)
	}
	if agentEdit.Revision != 3 {
		t.Fatalf("agent revision = %d", agentEdit.Revision)
	}
	revisions, err := s.ListNoteRevisions(ctx, note.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatalf("ListNoteRevisions: %v", err)
	}
	if len(revisions.Revisions) != 3 {
		t.Fatalf("revisions = %d", len(revisions.Revisions))
	}
	if revisions.Revisions[0].Revision != 3 || revisions.Revisions[2].Revision != 1 {
		t.Fatalf("revision order = %+v", revisions.Revisions)
	}
	if revisions.Revisions[0].Origin != domain.OriginAgent || revisions.Revisions[0].TaskID != "tk_1" {
		t.Fatalf("agent revision provenance = %+v", revisions.Revisions[0])
	}

	listed, err := s.ListNotes(ctx, &item.ID, store.Page{Size: 10})
	if err != nil || len(listed.Notes) != 1 {
		t.Fatalf("ListNotes = %+v err=%v", listed.Notes, err)
	}
}

func TestSummarySaveRequiresConfirmation(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Summary Source")

	_, err := s.CreateNote(ctx, store.CreateNoteInput{
		ContentID: item.ID, Title: "Summary", Markdown: "generated",
		Origin: domain.OriginAgent, FromAgentOutput: true, Now: fixed(1),
	})
	if !errors.Is(err, domain.ErrConfirmationRequired) {
		t.Fatalf("unconfirmed summary save err = %v", err)
	}
	note, err := s.CreateNote(ctx, store.CreateNoteInput{
		ContentID: item.ID, Title: "Summary", Markdown: "generated",
		Origin: domain.OriginAgent, FromAgentOutput: true, Confirmed: true, Now: fixed(2),
	})
	if err != nil {
		t.Fatalf("confirmed summary save: %v", err)
	}
	if note.Revision != 1 {
		t.Fatalf("note = %+v", note)
	}
}

func TestPassagesAndHighlightsBindVersions(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Selection")
	text := "SQLite is an embedded database with FTS5 and snippets."
	_, block, _ := createVersion(t, s, item.ID, text)
	quote := "embedded database"
	start, end, err := domain.LocateQuote(text, quote, 0)
	if err != nil {
		t.Fatal(err)
	}
	passage, err := s.SavePassage(ctx, store.SaveSelectionInput{
		ContentID: item.ID, VersionID: block.VersionID, BlockID: block.ID,
		BlockText: text, Quote: quote, StartChar: start, EndChar: end, Now: fixed(10),
	})
	if err != nil {
		t.Fatalf("SavePassage: %v", err)
	}
	if passage.Quote != quote || passage.StartChar != start || passage.EndChar != end {
		t.Fatalf("passage = %+v", passage)
	}
	highlight, err := s.SaveHighlight(ctx, store.SaveSelectionInput{
		ContentID: item.ID, VersionID: block.VersionID, BlockID: block.ID,
		BlockText: text, Quote: quote, StartChar: start, EndChar: end, Now: fixed(11),
	})
	if err != nil {
		t.Fatalf("SaveHighlight: %v", err)
	}
	if highlight.Resource == passage.Resource {
		t.Fatalf("highlight and passage share a resource")
	}
	passages, err := s.ListPassages(ctx, item.ID, store.Page{Size: 10})
	if err != nil || len(passages.Passages) != 1 {
		t.Fatalf("ListPassages = %+v err=%v", passages.Passages, err)
	}
	highlights, err := s.ListHighlights(ctx, item.ID, store.Page{Size: 10})
	if err != nil || len(highlights.Highlights) != 1 {
		t.Fatalf("ListHighlights = %+v err=%v", highlights.Highlights, err)
	}

	if _, err := s.SavePassage(ctx, store.SaveSelectionInput{
		ContentID: item.ID, VersionID: block.VersionID, BlockID: block.ID,
		BlockText: text, Quote: "not this", StartChar: 0, EndChar: 8, Now: fixed(12),
	}); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("wrong quote length err = %v", err)
	}
	saved, err := s.SavePassage(ctx, store.SaveSelectionInput{
		ContentID: item.ID, VersionID: "cv_other", BlockID: block.ID,
		BlockText: text, Quote: quote, StartChar: start, EndChar: end, Now: fixed(13),
	})
	if err == nil {
		t.Fatalf("wrong version saved: %+v", saved)
	}
	if _, err := s.SavePassage(ctx, store.SaveSelectionInput{
		ContentID: item.ID, VersionID: block.VersionID, BlockID: block.ID,
		BlockText: text, Quote: "SQLite is", StartChar: start, EndChar: end, Now: fixed(14),
	}); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("same-length wrong quote err = %v", err)
	}
}

func TestNoteLinksPointAtResources(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Linked")
	text := "SQLite is an embedded database."
	_, block, _ := createVersion(t, s, item.ID, text)
	quote := "embedded database"
	start, end, err := domain.LocateQuote(text, quote, 0)
	if err != nil {
		t.Fatal(err)
	}
	passage, err := s.SavePassage(ctx, store.SaveSelectionInput{
		ContentID: item.ID, VersionID: block.VersionID, BlockID: block.ID,
		BlockText: text, Quote: quote, StartChar: start, EndChar: end, Now: fixed(2),
	})
	if err != nil {
		t.Fatal(err)
	}
	note, err := s.CreateNote(ctx, store.CreateNoteInput{
		ContentID: item.ID, Title: "Linked note", Markdown: "body", Origin: domain.OriginHuman, Now: fixed(3),
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, resource := range []domain.ResourceID{domain.ResourceID(item.ID), passage.Resource} {
		if err := s.LinkNote(ctx, note.ID, resource, fixed(4)); err != nil {
			t.Fatalf("LinkNote: %v", err)
		}
		if err := s.LinkNote(ctx, note.ID, resource, fixed(5)); err != nil {
			t.Fatalf("repeat LinkNote: %v", err)
		}
	}
	links, err := s.ListNoteLinks(ctx, note.ID, store.Page{Size: 1})
	if err != nil {
		t.Fatalf("ListNoteLinks: %v", err)
	}
	if len(links.Links) != 1 || !links.Page.HasMore {
		t.Fatalf("first link page = %+v", links)
	}
	next, err := s.ListNoteLinks(ctx, note.ID, store.Page{Size: 1, Cursor: links.Page.NextCursor})
	if err != nil || len(next.Links) != 1 {
		t.Fatalf("second link page = %+v err=%v", next.Links, err)
	}
}
