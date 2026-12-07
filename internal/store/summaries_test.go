package store_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func citationFor(t *testing.T, text string, block domain.TextBlock, quote string) domain.Citation {
	t.Helper()
	start, end, err := domain.LocateQuote(text, quote, 0)
	if err != nil {
		t.Fatalf("LocateQuote %q: %v", quote, err)
	}
	return domain.Citation{
		VersionID: block.VersionID,
		BlockID:   block.ID,
		Quote:     quote,
		StartChar: start,
		EndChar:   end,
		Page:      block.Page,
	}
}

func TestSummaryArtifactsAreVersionedAndTaggable(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Summary")
	text := "SQLite is an embedded database with FTS5."
	_, block, _ := createVersion(t, s, item.ID, text)
	task := submitTaskKind(t, s, domain.TaskSummarize, item.ID, "summary-task-1")

	claim := domain.Claim{
		Text: "SQLite provides embedded search.",
		Citations: []domain.Citation{
			citationFor(t, text, block, "embedded database"),
			citationFor(t, text, block, "FTS5"),
		},
	}
	summary, err := s.SaveSummary(ctx, store.SaveSummaryInput{
		ContentID: item.ID,
		TaskID:    task.ID,
		Claims:    []domain.Claim{claim},
		AgentID:   "pi",
		ModelID:   "dgx-spark/Inkling-2-Mini",
		Language:  "zh-Hans",
		Now:       fixed(5),
	})
	if err != nil {
		t.Fatalf("SaveSummary: %v", err)
	}
	if summary.Version != 1 || summary.Resource == "" {
		t.Fatalf("summary = %+v", summary)
	}
	metadata, err := s.GetSummary(ctx, summary.Resource)
	if err != nil {
		t.Fatalf("GetSummary: %v", err)
	}
	if metadata.AgentID != "pi" || metadata.ModelID != "dgx-spark/Inkling-2-Mini" || metadata.Language != "zh-Hans" {
		t.Fatalf("metadata = %+v", metadata)
	}
	claims, err := s.ListSummaryClaims(ctx, summary.Resource, store.Page{Size: 10})
	if err != nil || len(claims.Claims) != 1 {
		t.Fatalf("claims = %+v err=%v", claims.Claims, err)
	}
	citations, err := s.ListSummaryCitations(ctx, summary.Resource, 0, store.Page{Size: 10})
	if err != nil || len(citations.Citations) != 2 {
		t.Fatalf("citations = %+v err=%v", citations.Citations, err)
	}
	if citations.Citations[0].Quote != "embedded database" {
		t.Fatalf("citation quote = %q", citations.Citations[0].Quote)
	}

	tag := mustTag(t, s, "Summaries")
	if _, _, err := s.AssignTag(ctx, store.AssignTagInput{
		TagID: tag.ID, ResourceID: summary.Resource, Origin: domain.OriginHuman, Now: fixed(6),
	}); err != nil {
		t.Fatalf("tag summary resource: %v", err)
	}

	task2 := submitTaskKind(t, s, domain.TaskSummarize, item.ID, "summary-task-2")
	second, err := s.SaveSummary(ctx, store.SaveSummaryInput{
		ContentID: item.ID,
		TaskID:    task2.ID,
		Claims:    []domain.Claim{claim},
		AgentID:   "pi",
		ModelID:   "dgx-spark/Inkling-2-Mini",
		Language:  "zh-Hans",
		Now:       fixed(7),
	})
	if err != nil {
		t.Fatalf("regenerated summary: %v", err)
	}
	if second.Version != 2 {
		t.Fatalf("second summary version = %d", second.Version)
	}
	list, err := s.ListSummaries(ctx, item.ID, store.Page{Size: 10})
	if err != nil || len(list.Summaries) != 2 || list.Summaries[0].Resource != second.Resource {
		t.Fatalf("ListSummaries = %+v err=%v", list.Summaries, err)
	}

	_, err = s.SaveSummary(ctx, store.SaveSummaryInput{
		ContentID: item.ID, TaskID: task.ID,
		Claims:  []domain.Claim{{Text: "no citation"}},
		AgentID: "pi", ModelID: "model", Language: "zh-Hans", Now: fixed(8),
	})
	if !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("claim without citation err = %v", err)
	}
	wrong := citationFor(t, text, block, "SQLite")
	wrong.BlockID = domain.NewBlockID()
	_, err = s.SaveSummary(ctx, store.SaveSummaryInput{
		ContentID: item.ID, TaskID: task.ID,
		Claims:  []domain.Claim{{Text: "bad block", Citations: []domain.Citation{wrong}}},
		AgentID: "pi", ModelID: "model", Language: "zh-Hans", Now: fixed(9),
	})
	if err == nil {
		t.Fatalf("citation with unknown block saved")
	}
}
