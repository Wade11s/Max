package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func relationRunner(t *testing.T, ops []map[string]string) *fakeAgent {
	t.Helper()
	return &fakeAgent{run: func(_ context.Context, spec agent.RunSpec, sink agent.Sink) (agent.RawResult, error) {
		if spec.Kind != domain.TaskDiscoverRelations || len(spec.Context.Candidates) == 0 {
			return agent.RawResult{}, fmt.Errorf("unexpected run kind %s", spec.Kind)
		}
		candidate := spec.Context.Candidates[0]
		fromQuote := string([]rune(spec.Context.Blocks[0].Text)[:18])
		toQuote := string([]rune(candidate.Blocks[0].Text)[:18])
		body := map[string]any{
			"relations": []map[string]any{{
				"target":      string(candidate.ContentID),
				"type":        "extends",
				"rationale":   "这篇论文解释了本地阅读为何需要规范条目。",
				"from_quotes": []string{fromQuote},
				"to_quotes":   []string{toQuote},
			}},
			"recommendations": []map[string]string{{
				"target": string(candidate.ContentID),
				"reason": "先读这一篇，理解规范条目如何支撑本地阅读。",
			}},
		}
		if len(ops) > 0 {
			resolved := make([]map[string]string, len(ops))
			for index, op := range ops {
				resolved[index] = op
				if op["op"] == "assign" && resolved[index]["resource"] == "" {
					resolved[index]["resource"] = string(spec.Context.SourceID)
					resolved[index]["reason"] = "主题相同"
				}
			}
			body["tag_operations"] = resolved
		}
		encoded, err := json.Marshal(body)
		if err != nil {
			return agent.RawResult{}, err
		}
		if sink != nil {
			sink.Emit(agent.Event{Kind: agent.EventFirstText, Text: "x", Elapsed: 5 * time.Millisecond})
		}
		return agent.RawResult{
			Text:     "<final_json>" + string(encoded) + "</final_json>",
			Provider: spec.Provider, Model: spec.Model, StopReason: "stop",
			FirstResult: 5 * time.Millisecond, Duration: 10 * time.Millisecond,
		}, nil
	}}
}

func TestAgentRelationTaskCommitsEvidenceRecommendationAndTags(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	runner := relationRunner(t, []map[string]string{
		{"op": "create", "tag": "ml"},
		{"op": "assign", "tag": "ml"},
		{"op": "merge", "from": "ml", "into": "machine learning"},
	})
	r := agentReader(t, dir, runner)
	source := seedReadable(t, r, "Reading on a quiet machine",
		"Local reading keeps the source and the reading state together.")
	prior := seedReadable(t, r, "Canonical items for personal reading",
		"Canonical items make local reading stable across every view.")
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	tag, _, err := r.store.CreateTag(ctx, store.CreateTagInput{
		Name: "reading", Origin: domain.OriginHuman, Now: r.now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []domain.ContentID{source.Item.ID, prior.Item.ID} {
		if _, _, err := r.store.AssignTag(ctx, store.AssignTagInput{
			TagID: tag.ID, ResourceID: domain.ResourceID(id), Origin: domain.OriginHuman, Now: r.now(),
		}); err != nil {
			t.Fatal(err)
		}
	}
	existing, _, err := r.store.CreateTag(ctx, store.CreateTagInput{
		Name: "machine learning", Origin: domain.OriginHuman, Now: r.now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := r.store.AssignTag(ctx, store.AssignTagInput{
		TagID: existing.ID, ResourceID: domain.ResourceID(prior.Item.ID), Origin: domain.OriginHuman, Now: r.now(),
	}); err != nil {
		t.Fatal(err)
	}
	startReader(t, r)

	today, err := r.Today(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(today.Recommendations) != 0 {
		t.Fatalf("recommendations appeared before any relation task: %+v", today.Recommendations)
	}

	task, err := r.SubmitRelationTask(ctx, source.Item.ID, "")
	if err != nil {
		t.Fatalf("SubmitRelationTask: %v", err)
	}
	done := waitTask(t, r, task.ID, domain.TaskSucceeded)
	if done.Runtime.Provider != "magpie" || done.Runtime.Model != "dgx-spark/Inkling-2-Mini" {
		t.Fatalf("runtime identity = %+v", done.Runtime)
	}
	relations, err := r.ListRelations(ctx, source.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(relations) != 1 {
		t.Fatalf("relations = %+v", relations)
	}
	relation := relations[0]
	if relation.Relation.Origin != domain.OriginAgent || relation.Relation.TaskID != task.ID {
		t.Fatalf("provenance = %+v", relation.Relation)
	}
	if len(relation.FromQuotes) != 1 || len(relation.ToQuotes) != 1 {
		t.Fatalf("evidence = %+v / %+v", relation.FromQuotes, relation.ToQuotes)
	}
	if relation.Relation.Type != domain.RelationExtends {
		t.Fatalf("type = %s", relation.Relation.Type)
	}
	if relation.ToContent != prior.Item.ID {
		t.Fatalf("target = %s", relation.ToContent)
	}

	recommendations, err := r.ReadingRecommendations(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(recommendations) != 1 || recommendations[0].Recommendation.TaskID != task.ID {
		t.Fatalf("recommendations = %+v", recommendations)
	}
	today, err = r.Today(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(today.Recommendations) != 1 || len(today.Entries) != 0 {
		t.Fatalf("Today mixed recommendations into the queue: %+v", today)
	}

	assignments, err := r.ListTagAssignments(ctx, domain.ResourceID(source.Item.ID))
	if err != nil {
		t.Fatal(err)
	}
	if len(assignments.Assignments) != 2 {
		t.Fatalf("assignments = %+v", assignments.Assignments)
	}
	for _, assignment := range assignments.Assignments {
		if assignment.TagID == existing.ID {
			if assignment.Origin != domain.OriginAgent || assignment.TaskID != task.ID {
				t.Fatalf("merged assignment provenance = %+v", assignment)
			}
		}
	}
	merges, err := r.ListTagMerges(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(merges.Merges) != 1 || merges.Merges[0].Origin != domain.OriginAgent {
		t.Fatalf("merges = %+v", merges.Merges)
	}

	again, err := r.SubmitRelationTask(ctx, source.Item.ID, "")
	if err != nil {
		t.Fatalf("repeat submission: %v", err)
	}
	if again.ID != task.ID {
		t.Fatalf("repeat task = %s, want %s", again.ID, task.ID)
	}
	if runner.count() != 1 {
		t.Fatalf("runner count = %d", runner.count())
	}
}

func TestAgentRelationTaskRejectsInventedTargetWithNoArtifact(t *testing.T) {
	ctx := context.Background()
	runner := &fakeAgent{run: func(_ context.Context, spec agent.RunSpec, _ agent.Sink) (agent.RawResult, error) {
		text := `<final_json>{"relations":[{"target":"ci_missing","type":"related","rationale":"看起来相关。","from_quotes":["` +
			string([]rune(spec.Context.Blocks[0].Text)[:18]) + `"],"to_quotes":["` +
			string([]rune(spec.Context.Candidates[0].Blocks[0].Text)[:18]) + `"]}]}</final_json>`
		return agent.RawResult{Text: text, Provider: spec.Provider, Model: spec.Model}, nil
	}}
	r := agentReader(t, t.TempDir(), runner)
	source := seedReadable(t, r, "Reading on a quiet machine", "Local reading keeps the source.")
	seedReadable(t, r, "Canonical items", "Canonical items make local reading stable.")
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	tag, _, err := r.store.CreateTag(ctx, store.CreateTagInput{Name: "reading", Origin: domain.OriginHuman, Now: r.now()})
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range []ItemView{source} {
		if _, _, err := r.store.AssignTag(ctx, store.AssignTagInput{
			TagID: tag.ID, ResourceID: domain.ResourceID(item.Item.ID), Origin: domain.OriginHuman, Now: r.now(),
		}); err != nil {
			t.Fatal(err)
		}
	}
	startReader(t, r)
	task, err := r.SubmitRelationTask(ctx, source.Item.ID, "")
	if err != nil {
		t.Fatalf("SubmitRelationTask: %v", err)
	}
	failed := waitTask(t, r, task.ID, domain.TaskFailed)
	if failed.ErrorCode != string(agent.CodeInvalidOutput) {
		t.Fatalf("error code = %s (%s)", failed.ErrorCode, failed.ErrorMessage)
	}
	relations, err := r.ListRelations(ctx, source.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(relations) != 0 {
		t.Fatalf("invented target created a relation: %+v", relations)
	}
	recommendations, err := r.ReadingRecommendations(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(recommendations) != 0 {
		t.Fatalf("invented target created a recommendation: %+v", recommendations)
	}
}

// TestRelationTaskWithoutReadableCandidatesCompletes covers a neighbor that
// shares a Tag but has no extracted text. The task records the attempt and
// succeeds with nothing to report instead of failing the provider run.
func TestRelationTaskWithoutReadableCandidatesCompletes(t *testing.T) {
	ctx := context.Background()
	runner := &fakeAgent{run: func(_ context.Context, spec agent.RunSpec, _ agent.Sink) (agent.RawResult, error) {
		return agent.RawResult{}, fmt.Errorf("relation run started with %d candidates", len(spec.Context.Candidates))
	}}
	r := agentReader(t, t.TempDir(), runner)
	source := seedReadable(t, r, "Reading on a quiet machine",
		"Local reading keeps the source and the reading state together.")
	server := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	})
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	startReader(t, r)
	captured, err := r.CaptureURL(ctx, server.URL+"/restricted", "")
	if err != nil {
		t.Fatal(err)
	}
	failed := waitForState(t, r, captured.Item.Item.ID, domain.ExtractionFailed)
	tag, _, err := r.store.CreateTag(ctx, store.CreateTagInput{
		Name: "reading", Origin: domain.OriginHuman, Now: r.now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []domain.ContentID{source.Item.ID, failed.Item.ID} {
		if _, _, err := r.store.AssignTag(ctx, store.AssignTagInput{
			TagID: tag.ID, ResourceID: domain.ResourceID(id), Origin: domain.OriginHuman, Now: r.now(),
		}); err != nil {
			t.Fatal(err)
		}
	}

	task, err := r.SubmitRelationTask(ctx, source.Item.ID, "")
	if err != nil {
		t.Fatalf("SubmitRelationTask: %v", err)
	}
	done := waitTask(t, r, task.ID, domain.TaskSucceeded)
	if done.ErrorCode != "" {
		t.Fatalf("completed task carries error %s: %s", done.ErrorCode, done.ErrorMessage)
	}
	if runner.count() != 0 {
		t.Fatalf("a task with no readable candidate still called the runner %d times", runner.count())
	}
	relations, err := r.ListRelations(ctx, source.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(relations) != 0 {
		t.Fatalf("relations = %+v", relations)
	}
	recommendations, err := r.ReadingRecommendations(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(recommendations) != 0 {
		t.Fatalf("recommendations = %+v", recommendations)
	}
}
