package store_test

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func quoteCitation(t *testing.T, text string, block domain.TextBlock, quote string) domain.Citation {
	t.Helper()
	start, end, err := domain.LocateQuote(text, quote, 0)
	if err != nil {
		t.Fatalf("LocateQuote: %v", err)
	}
	return domain.Citation{
		VersionID: block.VersionID,
		BlockID:   block.ID,
		Quote:     quote,
		StartChar: block.StartChar + start,
		EndChar:   block.StartChar + end,
		Page:      block.Page,
	}
}

func startRelationTask(t *testing.T, s *store.Store, contentID domain.ContentID, key string) domain.AgentTask {
	t.Helper()
	task := submitTaskKind(t, s, domain.TaskDiscoverRelations, contentID, key)
	if _, err := s.StartTask(context.Background(), task.ID, fixed(5)); err != nil {
		t.Fatalf("StartTask: %v", err)
	}
	return task
}

func TestCompleteRelationTaskStoresDirectedEvidenceRecommendationsAndCounts(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	source := createContent(t, s, "Reading on a quiet machine")
	prior := createContent(t, s, "Canonical items for personal reading")
	const sourceText = "Local reading keeps the source and the reading state together."
	const priorText = "Canonical items make local reading stable across every view."
	sourceVersion, sourceBlock, _ := createVersion(t, s, source.ID, sourceText)
	priorVersion, priorBlock, _ := createVersion(t, s, prior.ID, priorText)

	input := store.CompleteRelationTaskInput{
		TaskID:      startRelationTask(t, s, source.ID, "rel:1").ID,
		ContentID:   source.ID,
		FromVersion: sourceVersion.ID,
		Relations: []store.ProposedRelation{{
			To: prior.ID, ToVersion: priorVersion.ID, Type: domain.RelationExtends,
			Rationale:  "这篇论文解释了本地阅读为何需要规范条目。",
			FromQuotes: []domain.Citation{quoteCitation(t, sourceText, sourceBlock, "Local reading keeps the source")},
			ToQuotes:   []domain.Citation{quoteCitation(t, priorText, priorBlock, "Canonical items make local reading stable")},
		}},
		Recommendations: []store.ProposedRecommendation{{
			ContentID: prior.ID, Reason: "先读这一篇，理解规范条目如何支撑本地阅读。",
		}},
		Now: fixed(10),
	}
	result, err := s.CompleteRelationTask(ctx, input)
	if err != nil {
		t.Fatalf("CompleteRelationTask: %v", err)
	}
	if result.Created != 1 || result.Recommendations != 1 {
		t.Fatalf("result = %+v", result)
	}
	relations, err := s.ListRelations(ctx, domain.ResourceID(source.ID), store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(relations.Relations) != 1 {
		t.Fatalf("relations = %+v", relations.Relations)
	}
	relation := relations.Relations[0]
	if relation.From != domain.ResourceID(source.ID) || relation.To != domain.ResourceID(prior.ID) {
		t.Fatalf("direction changed: %+v", relation)
	}
	if relation.FromVersion != sourceVersion.ID || relation.ToVersion != priorVersion.ID {
		t.Fatalf("versions = %s/%s", relation.FromVersion, relation.ToVersion)
	}
	if relation.Origin != domain.OriginAgent || relation.TaskID != input.TaskID {
		t.Fatalf("provenance = %s %s", relation.Origin, relation.TaskID)
	}
	evidence, err := s.ListRelationEvidence(ctx, relation.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(evidence.From) != 1 || len(evidence.To) != 1 {
		t.Fatalf("evidence = %+v", evidence)
	}
	task, err := s.GetTask(ctx, input.TaskID)
	if err != nil {
		t.Fatal(err)
	}
	if task.State != domain.TaskSucceeded {
		t.Fatalf("task = %+v", task)
	}
	status := domain.RecommendationSuggested
	recommendations, err := s.ListRecommendations(ctx, &status, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(recommendations.Items) != 1 || recommendations.Items[0].TaskID != input.TaskID {
		t.Fatalf("recommendations = %+v", recommendations.Items)
	}

	counts, err := s.RelationCounts(ctx, []domain.ResourceID{domain.ResourceID(source.ID)})
	if err != nil {
		t.Fatal(err)
	}
	if counts[domain.ResourceID(source.ID)].Suggested != 1 {
		t.Fatalf("counts = %+v", counts)
	}
	if _, err := s.PinRelation(ctx, relation.ID, fixed(11)); err != nil {
		t.Fatal(err)
	}
	counts, err = s.RelationCounts(ctx, []domain.ResourceID{domain.ResourceID(source.ID)})
	if err != nil {
		t.Fatal(err)
	}
	if counts[domain.ResourceID(source.ID)].Pinned != 1 || counts[domain.ResourceID(source.ID)].Suggested != 0 {
		t.Fatalf("pinned counts = %+v", counts)
	}

	again := input
	again.TaskID = startRelationTask(t, s, source.ID, "rel:2").ID
	againResult, err := s.CompleteRelationTask(ctx, again)
	if err != nil {
		t.Fatal(err)
	}
	if againResult.Created != 0 || againResult.Existing != 1 {
		t.Fatalf("repeat result = %+v", againResult)
	}

	reverse := input
	reverse.TaskID = startRelationTask(t, s, prior.ID, "rel:3").ID
	reverse.ContentID = prior.ID
	reverse.FromVersion = priorVersion.ID
	reverse.Relations = []store.ProposedRelation{{
		To: source.ID, ToVersion: sourceVersion.ID, Type: domain.RelationRelated,
		Rationale:  "反向关系同样成立。",
		FromQuotes: []domain.Citation{quoteCitation(t, priorText, priorBlock, "Canonical items make local reading stable")},
		ToQuotes:   []domain.Citation{quoteCitation(t, sourceText, sourceBlock, "Local reading keeps the source")},
	}}
	reverse.Recommendations = nil
	reverseResult, err := s.CompleteRelationTask(ctx, reverse)
	if err != nil {
		t.Fatal(err)
	}
	if reverseResult.Created != 1 {
		t.Fatalf("reverse result = %+v", reverseResult)
	}
	contradiction := input
	contradiction.TaskID = startRelationTask(t, s, source.ID, "rel:4").ID
	contradiction.Relations = append([]store.ProposedRelation{}, input.Relations...)
	contradiction.Relations[0].Type = domain.RelationContradicts
	contradiction.Relations[0].Rationale = "两篇对规范条目的作用给出相反判断。"
	contradiction.Recommendations = nil
	contradictionResult, err := s.CompleteRelationTask(ctx, contradiction)
	if err != nil {
		t.Fatal(err)
	}
	if contradictionResult.Created != 1 {
		t.Fatalf("contradiction result = %+v", contradictionResult)
	}
	all, err := s.ListRelations(ctx, domain.ResourceID(source.ID), store.Page{Size: 20})
	if err != nil {
		t.Fatal(err)
	}
	if len(all.Relations) != 3 {
		t.Fatalf("relations = %+v", all.Relations)
	}
}

func TestCompleteRelationTaskRejectsWrongVersionsAndRemembersDismissal(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	source := createContent(t, s, "Source")
	prior := createContent(t, s, "Prior")
	const sourceText = "A local reader keeps one canonical source."
	const priorText = "A canonical source is the whole point."
	sourceVersion, sourceBlock, _ := createVersion(t, s, source.ID, sourceText)
	priorVersion, priorBlock, _ := createVersion(t, s, prior.ID, priorText)

	input := store.CompleteRelationTaskInput{
		TaskID:      startRelationTask(t, s, source.ID, "rel:v1").ID,
		ContentID:   source.ID,
		FromVersion: sourceVersion.ID,
		Relations: []store.ProposedRelation{{
			To: prior.ID, ToVersion: priorVersion.ID, Type: domain.RelationRelated,
			Rationale:  "两者都强调一个规范来源。",
			FromQuotes: []domain.Citation{quoteCitation(t, sourceText, sourceBlock, "one canonical source")},
			ToQuotes:   []domain.Citation{quoteCitation(t, priorText, priorBlock, "canonical source is the whole point")},
		}},
		Now: fixed(10),
	}
	wrong := input
	wrong.TaskID = startRelationTask(t, s, source.ID, "rel:wrong").ID
	wrong.Relations = append([]store.ProposedRelation{}, input.Relations...)
	wrong.Relations[0].ToVersion = "cv_missing"
	if _, err := s.CompleteRelationTask(ctx, wrong); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("wrong version err = %v", err)
	}

	result, err := s.CompleteRelationTask(ctx, input)
	if err != nil {
		t.Fatal(err)
	}
	if result.Created != 1 {
		t.Fatalf("result = %+v", result)
	}
	relations, err := s.ListRelations(ctx, domain.ResourceID(source.ID), store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	relation := relations.Relations[0]
	if _, err := s.DismissRelation(ctx, relation.ID, fixed(11)); err != nil {
		t.Fatal(err)
	}
	dismissed := input
	dismissed.TaskID = startRelationTask(t, s, source.ID, "rel:again").ID
	again, err := s.CompleteRelationTask(ctx, dismissed)
	if err != nil {
		t.Fatal(err)
	}
	if again.Created != 0 || again.Dismissed != 1 {
		t.Fatalf("dismissed result = %+v", again)
	}

	newVersion, newBlock, _ := createVersion(t, s, source.ID, sourceText+" A later version repeats the claim.")
	later := input
	later.TaskID = startRelationTask(t, s, source.ID, "rel:later").ID
	later.FromVersion = newVersion.ID
	later.Relations[0].FromQuotes = []domain.Citation{quoteCitation(t, sourceText+" A later version repeats the claim.", newBlock, "A later version repeats the claim")}
	laterResult, err := s.CompleteRelationTask(ctx, later)
	if err != nil {
		t.Fatalf("later version: %v", err)
	}
	if laterResult.Created != 1 {
		t.Fatalf("later result = %+v", laterResult)
	}
}

func TestAgentTagOperationsCommitWithProvenanceAndUndoPreservesRemoval(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	source := createContent(t, s, "Source")
	prior := createContent(t, s, "Prior")
	const sourceText = "Local reading keeps the source."
	const priorText = "Canonical items support local reading."
	sourceVersion, _, _ := createVersion(t, s, source.ID, sourceText)
	createVersion(t, s, prior.ID, priorText)

	target, _, err := s.CreateTag(ctx, store.CreateTagInput{Name: "machine learning", Origin: domain.OriginHuman, Now: fixed(3)})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.AssignTag(ctx, store.AssignTagInput{
		TagID: target.ID, ResourceID: domain.ResourceID(prior.ID), Origin: domain.OriginHuman, Now: fixed(4),
	}); err != nil {
		t.Fatal(err)
	}
	task := startRelationTask(t, s, source.ID, "rel:tags")
	input := store.CompleteRelationTaskInput{
		TaskID:      task.ID,
		ContentID:   source.ID,
		FromVersion: sourceVersion.ID,
		TagOperations: []domain.TagOperation{
			domain.TagCreateOperation{Name: "ml"},
			domain.TagAssignOperation{Name: "ml", ResourceID: domain.ResourceID(source.ID), Reason: "主题相同"},
			domain.TagMergeOperation{Source: "ml", Target: "machine learning"},
		},
		Now: fixed(10),
	}
	result, err := s.CompleteRelationTask(ctx, input)
	if err != nil {
		t.Fatalf("CompleteRelationTask: %v", err)
	}
	if result.TagOperations.Created != 1 || result.TagOperations.Assigned != 1 || result.TagOperations.Merged != 1 {
		t.Fatalf("tag result = %+v", result.TagOperations)
	}
	assignments, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page:       store.Page{Size: 10},
		ResourceID: resourcePtr(source.ID),
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(assignments.Assignments) != 1 {
		t.Fatalf("assignments = %+v", assignments.Assignments)
	}
	assignment := assignments.Assignments[0]
	if assignment.TagID != target.ID || assignment.Origin != domain.OriginAgent || assignment.TaskID != task.ID {
		t.Fatalf("provenance = %+v", assignment)
	}
	if assignment.Reason != "主题相同" || assignment.MergeRole != domain.MergeMoved || assignment.MergeID == "" {
		t.Fatalf("merge role = %+v", assignment)
	}
	merges, err := s.ListTagMerges(ctx, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(merges.Merges) != 1 || merges.Merges[0].Origin != domain.OriginAgent {
		t.Fatalf("merges = %+v", merges.Merges)
	}
	merge := merges.Merges[0]
	if merge.Moved != 1 {
		t.Fatalf("merge counts = %+v", merge)
	}

	repeat := input
	repeat.TaskID = startRelationTask(t, s, source.ID, "rel:tags-repeat").ID
	repeatResult, err := s.CompleteRelationTask(ctx, repeat)
	if err != nil {
		t.Fatalf("repeat: %v", err)
	}
	if repeatResult.TagOperations.Merged != 0 || repeatResult.TagOperations.Skipped == 0 {
		t.Fatalf("repeat tag result = %+v", repeatResult.TagOperations)
	}
	merges, err = s.ListTagMerges(ctx, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(merges.Merges) != 1 {
		t.Fatalf("repeat wrote another merge: %+v", merges.Merges)
	}

	renamed := input
	renamed.TaskID = startRelationTask(t, s, source.ID, "rel:tags-repeat-name").ID
	renamed.TagOperations = []domain.TagOperation{
		domain.TagMergeOperation{Source: " ML ", Target: "Machine Learning"},
	}
	renamedResult, err := s.CompleteRelationTask(ctx, renamed)
	if err != nil {
		t.Fatalf("repeat by another name: %v", err)
	}
	if renamedResult.TagOperations.Merged != 0 || renamedResult.TagOperations.Skipped != 1 {
		t.Fatalf("repeat by another name = %+v", renamedResult.TagOperations)
	}

	if err := s.UnassignTag(ctx, assignment.ID, domain.OriginHuman, fixed(12)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.UndoMerge(ctx, merge.ID, fixed(13)); err != nil {
		t.Fatalf("UndoMerge: %v", err)
	}
	after, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page:       store.Page{Size: 10},
		ResourceID: resourcePtr(source.ID),
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(after.Assignments) != 0 {
		t.Fatalf("removal came back after undo: %+v", after.Assignments)
	}
	priorAssignments, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page:       store.Page{Size: 10},
		ResourceID: resourcePtr(prior.ID),
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(priorAssignments.Assignments) != 1 {
		t.Fatalf("prior assignment = %+v", priorAssignments.Assignments)
	}

	proposalTask := startRelationTask(t, s, source.ID, "rel:delete")
	deleteResult, err := s.CompleteRelationTask(ctx, store.CompleteRelationTaskInput{
		TaskID: proposalTask.ID, ContentID: source.ID, FromVersion: sourceVersion.ID,
		TagOperations: []domain.TagOperation{domain.TagDeleteRequest{Name: "ml", Reason: "重复标签"}},
		Now:           fixed(14),
	})
	if err != nil {
		t.Fatalf("delete proposal: %v", err)
	}
	if deleteResult.TagOperations.DeleteProposals != 1 {
		t.Fatalf("delete result = %+v", deleteResult.TagOperations)
	}
	if _, err := s.GetTag(ctx, mustTagID(t, s, "ml")); err != nil {
		t.Fatalf("tag vanished before confirmation: %v", err)
	}
	secondProposalTask := startRelationTask(t, s, source.ID, "rel:delete-again")
	if _, err := s.CompleteRelationTask(ctx, store.CompleteRelationTaskInput{
		TaskID: secondProposalTask.ID, ContentID: source.ID, FromVersion: sourceVersion.ID,
		TagOperations: []domain.TagOperation{domain.TagDeleteRequest{Name: "ml", Reason: "仍然是重复标签"}},
		Now:           fixed(15),
	}); err != nil {
		t.Fatalf("second delete proposal: %v", err)
	}
	proposals, err := s.ListTagDeleteProposals(ctx, true, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(proposals.Proposals) != 2 {
		t.Fatalf("proposals = %+v", proposals.Proposals)
	}
	if err := s.DeleteTag(ctx, store.DeleteTagInput{TagID: mustTagID(t, s, "ml"), Origin: domain.OriginAgent, Now: fixed(16)}); !errors.Is(err, domain.ErrConfirmationRequired) {
		t.Fatalf("agent delete err = %v", err)
	}
	cmd, err := domain.NewUserTagDeleteCommand(proposals.Proposals[0].ID)
	if err != nil {
		t.Fatalf("NewUserTagDeleteCommand: %v", err)
	}
	deleted, err := s.ConfirmTagDeleteProposal(ctx, cmd, fixed(17))
	if err != nil {
		t.Fatalf("confirm delete: %v", err)
	}
	openProposals, err := s.ListTagDeleteProposals(ctx, true, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(openProposals.Proposals) != 0 {
		t.Fatalf("open proposals survived the tag deletion: %+v", openProposals.Proposals)
	}
	if deleted.Name != "ml" {
		t.Fatalf("deleted = %+v", deleted)
	}
	if _, err := s.GetContent(ctx, source.ID); err != nil {
		t.Fatalf("content vanished with the tag: %v", err)
	}
	if _, err := s.GetTag(ctx, deleted.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("tag still exists: %v", err)
	}
}

func TestSeedMergeUndoPerformance(t *testing.T) {
	if testing.Short() {
		t.Skip("seeds 1,000 assignments")
	}
	ctx := context.Background()
	s := openStore(t)
	source, _, err := s.CreateTag(ctx, store.CreateTagInput{Name: "perf source", Origin: domain.OriginHuman, Now: fixed(1)})
	if err != nil {
		t.Fatal(err)
	}
	target, _, err := s.CreateTag(ctx, store.CreateTagInput{Name: "perf target", Origin: domain.OriginHuman, Now: fixed(1)})
	if err != nil {
		t.Fatal(err)
	}
	const total = 1000
	_, err = s.Write(ctx, "test.seed_tags", func(_ context.Context, _ store.Reader) ([]store.Stmt, error) {
		stmts := make([]store.Stmt, 0, total*2)
		for i := 0; i < total; i++ {
			resource := fmt.Sprintf("rs_perf_%04d", i)
			stmts = append(stmts,
				store.Stmt{SQL: `INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?, 'content_item', ?)`,
					Args: []any{resource, int64(1)}},
				store.Stmt{SQL: `INSERT INTO tag_assignments(` + assignmentColumnsForTest + `) VALUES (?,?,?,?,?,?,?,'',?)`,
					Args: []any{fmt.Sprintf("ta_perf_%04d", i), string(source.ID), resource, "human", "", "", "", int64(1)}},
			)
		}
		return stmts, nil
	})
	if err != nil {
		t.Fatalf("seed: %v", err)
	}
	before := countAssignments(t, s, source.ID)
	if before != total {
		t.Fatalf("seeded %d assignments, want %d", before, total)
	}
	var durations []time.Duration
	for i := 0; i < 5; i++ {
		started := time.Now()
		outcome, err := s.MergeTags(ctx, store.MergeTagsInput{Source: source.ID, Target: target.ID, Origin: domain.OriginHuman, Now: fixed(20 + i*2)})
		if err != nil {
			t.Fatalf("merge %d: %v", i, err)
		}
		if !outcome.Changed || outcome.Merge.Moved != total {
			t.Fatalf("merge %d outcome = %+v", i, outcome)
		}
		if _, err := s.UndoMerge(ctx, outcome.Merge.ID, fixed(21+i*2)); err != nil {
			t.Fatalf("undo %d: %v", i, err)
		}
		if countAssignments(t, s, source.ID) != total {
			t.Fatalf("undo %d changed the assignment count", i)
		}
		durations = append(durations, time.Since(started))
	}
	sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
	median := durations[len(durations)/2]
	t.Logf("merge+undo samples: %v median=%s", durations, median)
	if median > 2*time.Second {
		t.Fatalf("median merge+undo %s exceeds 2s", median)
	}
}

const assignmentColumnsForTest = `assignment_id, tag_id, resource_id, origin, reason, task_id, merge_id, merge_role, created_at_ms`

func resourcePtr(id domain.ContentID) *domain.ResourceID {
	resource := domain.ResourceID(id)
	return &resource
}

func mustTagID(t *testing.T, s *store.Store, name string) domain.TagID {
	t.Helper()
	tags, err := s.ListTags(context.Background(), false, store.Page{Size: store.MaxPageSize})
	if err != nil {
		t.Fatal(err)
	}
	for _, tag := range tags.Tags {
		if tag.Name == name {
			return tag.ID
		}
	}
	t.Fatalf("tag %q not found", name)
	return ""
}

func countAssignments(t *testing.T, s *store.Store, tag domain.TagID) int {
	t.Helper()
	total := 0
	cursor := ""
	for {
		page, err := s.ListTagAssignments(context.Background(), store.AssignmentQuery{
			Page:  store.Page{Size: store.MaxPageSize, Cursor: cursor},
			TagID: &tag,
		})
		if err != nil {
			t.Fatal(err)
		}
		total += len(page.Assignments)
		if !page.Page.HasMore {
			return total
		}
		cursor = page.Page.NextCursor
	}
}
