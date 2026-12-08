package store_test

import (
	"context"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func TestAllResourceKindsAreTaggable(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Every kind")
	text := "SQLite is an embedded database with FTS5."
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
	highlight, err := s.SaveHighlight(ctx, store.SaveSelectionInput{
		ContentID: item.ID, VersionID: block.VersionID, BlockID: block.ID,
		BlockText: text, Quote: quote, StartChar: start, EndChar: end, Now: fixed(3),
	})
	if err != nil {
		t.Fatal(err)
	}
	note, err := s.CreateNote(ctx, store.CreateNoteInput{
		ContentID: item.ID, Title: "Note", Markdown: "body", Origin: domain.OriginHuman, Now: fixed(4),
	})
	if err != nil {
		t.Fatal(err)
	}
	task := submitTaskKind(t, s, domain.TaskSummarize, item.ID, "resource-task")
	summary, err := s.SaveSummary(ctx, store.SaveSummaryInput{
		ContentID: item.ID, TaskID: task.ID,
		Claims: []domain.Claim{{
			Text:      "SQLite is embedded.",
			Citations: []domain.Citation{citationFor(t, text, block, quote)},
		}},
		AgentID: "pi", ModelID: "model", Language: "zh-Hans", Now: fixed(5),
	})
	if err != nil {
		t.Fatal(err)
	}

	tag := mustTag(t, s, "Everything")
	resources := []domain.ResourceID{
		domain.ResourceID(item.ID),
		passage.Resource,
		highlight.Resource,
		note.Resource,
		summary.Resource,
	}
	for _, resource := range resources {
		if _, _, err := s.AssignTag(ctx, store.AssignTagInput{
			TagID: tag.ID, ResourceID: resource, Origin: domain.OriginHuman, Now: fixed(6),
		}); err != nil {
			t.Fatalf("assign to %s: %v", resource, err)
		}
	}
	assignments, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, TagID: &tag.ID,
	})
	if err != nil {
		t.Fatalf("ListTagAssignments: %v", err)
	}
	if len(assignments.Assignments) != len(resources) {
		t.Fatalf("assignments = %d, want %d", len(assignments.Assignments), len(resources))
	}
}
