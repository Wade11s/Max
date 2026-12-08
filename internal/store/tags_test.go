package store_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func mustTag(t *testing.T, s *store.Store, name string) domain.Tag {
	t.Helper()
	tag, _, err := s.CreateTag(context.Background(), store.CreateTagInput{
		Name: name, Origin: domain.OriginHuman, Now: fixed(1),
	})
	if err != nil {
		t.Fatalf("CreateTag %q: %v", name, err)
	}
	return tag
}

func mustAssign(t *testing.T, s *store.Store, tag domain.Tag, resource domain.ResourceID) domain.TagAssignment {
	t.Helper()
	assignment, _, err := s.AssignTag(context.Background(), store.AssignTagInput{
		TagID: tag.ID, ResourceID: resource, Origin: domain.OriginHuman, Now: fixed(2),
	})
	if err != nil {
		t.Fatalf("AssignTag: %v", err)
	}
	return assignment
}

func TestTagMergeRolesRepeatAndUndo(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item1 := createContent(t, s, "One")
	item2 := createContent(t, s, "Two")
	item3 := createContent(t, s, "Three")
	goTag := mustTag(t, s, "Go")
	golang := mustTag(t, s, "Golang")

	mustAssign(t, s, goTag, domain.ResourceID(item1.ID))
	mustAssign(t, s, goTag, domain.ResourceID(item2.ID))
	mustAssign(t, s, golang, domain.ResourceID(item2.ID))

	assigned, created, err := s.AssignTag(ctx, store.AssignTagInput{
		TagID: goTag.ID, ResourceID: domain.ResourceID(item1.ID), Origin: domain.OriginAgent, Now: fixed(3),
	})
	if err != nil {
		t.Fatal(err)
	}
	if created || assigned.TagID != goTag.ID {
		t.Fatalf("duplicate assignment created=%v %+v", created, assigned)
	}

	outcome, err := s.MergeTags(ctx, store.MergeTagsInput{
		Source: goTag.ID, Target: golang.ID, Origin: domain.OriginAgent, Now: fixed(4),
	})
	if err != nil {
		t.Fatalf("MergeTags: %v", err)
	}
	if !outcome.Changed || outcome.Merge.Moved != 1 || outcome.Merge.Duplicate != 1 {
		t.Fatalf("merge = %+v", outcome)
	}
	source, _ := s.GetTag(ctx, goTag.ID)
	if source.MergedInto != golang.ID {
		t.Fatalf("source = %+v", source)
	}
	aliases, err := s.ListTagAliases(ctx, golang.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(aliases.Aliases) != 1 || aliases.Aliases[0].Name != "go" {
		t.Fatalf("target aliases = %+v", aliases.Aliases)
	}
	targetAssignments, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, TagID: &golang.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(targetAssignments.Assignments) != 2 {
		t.Fatalf("target assignments = %+v", targetAssignments.Assignments)
	}
	hiddenAssignments, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, TagID: &goTag.ID,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(hiddenAssignments.Assignments) != 0 {
		t.Fatalf("merged source assignments still visible: %+v", hiddenAssignments.Assignments)
	}

	repeat, err := s.MergeTags(ctx, store.MergeTagsInput{
		Source: goTag.ID, Target: golang.ID, Origin: domain.OriginAgent, Now: fixed(5),
	})
	if err != nil {
		t.Fatalf("repeat merge: %v", err)
	}
	if repeat.Changed || repeat.Merge.ID != outcome.Merge.ID {
		t.Fatalf("repeat merge = %+v", repeat)
	}
	merges, _ := s.ListTagMerges(ctx, store.Page{Size: 10})
	if len(merges.Merges) != 1 {
		t.Fatalf("merge rows = %d", len(merges.Merges))
	}

	undone, err := s.UndoMerge(ctx, outcome.Merge.ID, fixed(6))
	if err != nil {
		t.Fatalf("UndoMerge: %v", err)
	}
	if undone.UndoneAt == nil {
		t.Fatalf("undo time missing: %+v", undone)
	}
	source, _ = s.GetTag(ctx, goTag.ID)
	if source.MergedInto != "" {
		t.Fatalf("source still merged: %+v", source)
	}
	restored, _ := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, TagID: &goTag.ID,
	})
	if len(restored.Assignments) != 2 {
		t.Fatalf("restored source assignments = %+v", restored.Assignments)
	}
	targetAfter, _ := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, TagID: &golang.ID,
	})
	if len(targetAfter.Assignments) != 1 {
		t.Fatalf("target after undo = %+v", targetAfter.Assignments)
	}
	if _, err := s.UndoMerge(ctx, outcome.Merge.ID, fixed(7)); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("second undo err = %v", err)
	}

	outcome2, err := s.MergeTags(ctx, store.MergeTagsInput{
		Source: goTag.ID, Target: golang.ID, Origin: domain.OriginHuman, Now: fixed(8),
	})
	if err != nil {
		t.Fatalf("second merge: %v", err)
	}
	movedAssignments, _ := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, ResourceID: func() *domain.ResourceID { r := domain.ResourceID(item1.ID); return &r }(),
	})
	for _, assignment := range movedAssignments.Assignments {
		if assignment.TagID == golang.ID {
			if err := s.UnassignTag(ctx, assignment.ID, domain.OriginHuman, fixed(9)); err != nil {
				t.Fatalf("UnassignTag: %v", err)
			}
		}
	}
	if _, err := s.UndoMerge(ctx, outcome2.Merge.ID, fixed(10)); err != nil {
		t.Fatalf("undo after removal: %v", err)
	}
	afterRemoval, _ := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, TagID: &goTag.ID,
	})
	if len(afterRemoval.Assignments) != 1 || afterRemoval.Assignments[0].ResourceID != domain.ResourceID(item2.ID) {
		t.Fatalf("removed assignment returned: %+v", afterRemoval.Assignments)
	}
	if _, err := s.GetContent(ctx, item3.ID); err != nil {
		t.Fatalf("content disappeared: %v", err)
	}
	agentAssignment, _, err := s.AssignTag(ctx, store.AssignTagInput{
		TagID: golang.ID, ResourceID: domain.ResourceID(item3.ID), Origin: domain.OriginAgent,
		Reason: "same topic", TaskID: "tk_agent", Now: fixed(11),
	})
	if err != nil {
		t.Fatalf("agent assign: %v", err)
	}
	provenance, err := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, ResourceID: func() *domain.ResourceID { r := domain.ResourceID(item3.ID); return &r }(),
	})
	if err != nil || len(provenance.Assignments) != 1 {
		t.Fatalf("provenance list = %+v err=%v", provenance.Assignments, err)
	}
	if provenance.Assignments[0].ID != agentAssignment.ID ||
		provenance.Assignments[0].Origin != domain.OriginAgent ||
		provenance.Assignments[0].Reason != "same topic" ||
		provenance.Assignments[0].TaskID != "tk_agent" {
		t.Fatalf("agent provenance = %+v", provenance.Assignments[0])
	}

	audits, err := s.ListTagAudit(ctx, store.Page{Size: 50})
	if err != nil {
		t.Fatal(err)
	}
	actions := map[domain.TagAuditAction]int{}
	for _, audit := range audits.Audits {
		actions[audit.Action]++
	}
	if actions[domain.AuditTagMerge] != 2 || actions[domain.AuditTagUndoMerge] != 2 {
		t.Fatalf("audit actions = %+v", actions)
	}
}

func TestLaterMergeSupersedesEarlierUndo(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Supersede")
	a := mustTag(t, s, "A")
	b := mustTag(t, s, "B")
	c := mustTag(t, s, "C")
	mustAssign(t, s, a, domain.ResourceID(item.ID))

	first, err := s.MergeTags(ctx, store.MergeTagsInput{Source: a.ID, Target: b.ID, Origin: domain.OriginAgent, Now: fixed(2)})
	if err != nil {
		t.Fatalf("merge A->B: %v", err)
	}
	second, err := s.MergeTags(ctx, store.MergeTagsInput{Source: b.ID, Target: c.ID, Origin: domain.OriginAgent, Now: fixed(3)})
	if err != nil {
		t.Fatalf("merge B->C: %v", err)
	}
	if !second.Changed {
		t.Fatalf("second merge no-op")
	}
	merges, _ := s.ListTagMerges(ctx, store.Page{Size: 10})
	for _, merge := range merges.Merges {
		if merge.ID == first.Merge.ID && merge.SupersededAt == nil {
			t.Fatalf("earlier merge not superseded: %+v", merge)
		}
	}
	if _, err := s.UndoMerge(ctx, first.Merge.ID, fixed(4)); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("undo superseded err = %v", err)
	}
	if _, err := s.UndoMerge(ctx, second.Merge.ID, fixed(5)); err != nil {
		t.Fatalf("undo later merge: %v", err)
	}
	assignments, _ := s.ListTagAssignments(ctx, store.AssignmentQuery{Page: store.Page{Size: 10}, TagID: &b.ID})
	if len(assignments.Assignments) != 1 {
		t.Fatalf("assignment after undo = %+v", assignments.Assignments)
	}
}

func TestTagRenameAndDeleteRules(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Tagged")
	tag := mustTag(t, s, "Reading Notes")
	mustAssign(t, s, tag, domain.ResourceID(item.ID))

	renamed, err := s.RenameTag(ctx, store.RenameTagInput{
		TagID: tag.ID, Name: "Notes", Origin: domain.OriginHuman, Now: fixed(2),
	})
	if err != nil {
		t.Fatalf("RenameTag: %v", err)
	}
	if renamed.Name != "notes" {
		t.Fatalf("renamed = %+v", renamed)
	}
	aliases, _ := s.ListTagAliases(ctx, tag.ID, store.Page{Size: 10})
	if len(aliases.Aliases) != 1 || aliases.Aliases[0].Name != "reading notes" {
		t.Fatalf("aliases = %+v", aliases.Aliases)
	}

	other := mustTag(t, s, "Other")
	if _, err := s.RenameTag(ctx, store.RenameTagInput{
		TagID: other.ID, Name: "Notes", Origin: domain.OriginHuman, Now: fixed(3),
	}); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("rename collision err = %v", err)
	}

	if err := s.DeleteTag(ctx, store.DeleteTagInput{TagID: other.ID, Origin: domain.OriginAgent, Now: fixed(4)}); !errors.Is(err, domain.ErrConfirmationRequired) {
		t.Fatalf("agent delete err = %v", err)
	}
	if err := s.DeleteTag(ctx, store.DeleteTagInput{TagID: other.ID, Origin: domain.OriginAgent, Now: fixed(5)}); !errors.Is(err, domain.ErrConfirmationRequired) {
		t.Fatalf("agent delete is never confirmed: %v", err)
	}
	if err := s.DeleteTag(ctx, store.DeleteTagInput{TagID: other.ID, Origin: domain.OriginHuman, Now: fixed(5)}); err != nil {
		t.Fatalf("human delete: %v", err)
	}
	if _, err := s.GetTag(ctx, other.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("deleted tag still exists: %v", err)
	}

	deletable := mustTag(t, s, "Delete Me")
	mustAssign(t, s, deletable, domain.ResourceID(item.ID))
	if err := s.DeleteTag(ctx, store.DeleteTagInput{TagID: deletable.ID, Origin: domain.OriginHuman, Now: fixed(6)}); err != nil {
		t.Fatalf("human delete: %v", err)
	}
	if _, err := s.GetContent(ctx, item.ID); err != nil {
		t.Fatalf("content disappeared after tag delete: %v", err)
	}
	assignments, _ := s.ListTagAssignments(ctx, store.AssignmentQuery{
		Page: store.Page{Size: 10}, ResourceID: func() *domain.ResourceID { r := domain.ResourceID(item.ID); return &r }(),
	})
	for _, assignment := range assignments.Assignments {
		if assignment.TagID == deletable.ID {
			t.Fatalf("deleted tag kept an assignment")
		}
	}
	aliases, _ = s.ListTagAliases(ctx, deletable.ID, store.Page{Size: 10})
	if len(aliases.Aliases) != 0 {
		t.Fatalf("deleted tag kept aliases: %+v", aliases.Aliases)
	}

	merged := mustTag(t, s, "Merged Source")
	if _, err := s.MergeTags(ctx, store.MergeTagsInput{Source: merged.ID, Target: tag.ID, Origin: domain.OriginHuman, Now: fixed(7)}); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteTag(ctx, store.DeleteTagInput{TagID: tag.ID, Origin: domain.OriginHuman, Now: fixed(8)}); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("delete merge target err = %v", err)
	}
	if err := s.DeleteTag(ctx, store.DeleteTagInput{TagID: merged.ID, Origin: domain.OriginHuman, Now: fixed(9)}); !errors.Is(err, domain.ErrState) {
		t.Fatalf("delete merged source err = %v", err)
	}
}
