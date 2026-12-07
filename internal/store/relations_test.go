package store_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func TestDirectedVersionScopedRelations(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	first := createContent(t, s, "First")
	second := createContent(t, s, "Second")
	v1, _, _ := createVersion(t, s, first.ID, "First body about SQLite.")
	v2, _, _ := createVersion(t, s, second.ID, "Second body about SQLite and readers.")

	from := domain.ResourceID(first.ID)
	to := domain.ResourceID(second.ID)
	input := store.SuggestRelationInput{
		From:        from,
		To:          to,
		Type:        domain.RelationRelated,
		FromVersion: v1.ID,
		ToVersion:   v2.ID,
		Rationale:   "Both discuss SQLite",
		Evidence:    "SQLite",
		Origin:      domain.OriginAgent,
		TaskID:      "tk_test",
		Now:         fixed(10),
	}
	relation, created, err := s.SuggestRelation(ctx, input)
	if err != nil {
		t.Fatalf("SuggestRelation: %v", err)
	}
	if !created || relation.Status != domain.RelationSuggested {
		t.Fatalf("relation = %+v created=%v", relation, created)
	}
	again, created, err := s.SuggestRelation(ctx, input)
	if err != nil {
		t.Fatalf("repeat SuggestRelation: %v", err)
	}
	if created || again.ID != relation.ID {
		t.Fatalf("repeat created=%v id=%s", created, again.ID)
	}

	reverse, created, err := s.SuggestRelation(ctx, store.SuggestRelationInput{
		From: to, To: from, Type: domain.RelationRelated,
		FromVersion: v2.ID, ToVersion: v1.ID,
		Rationale: "Reverse direction", Evidence: "SQLite",
		Origin: domain.OriginAgent, Now: fixed(11),
	})
	if err != nil {
		t.Fatalf("reverse: %v", err)
	}
	if !created || reverse.Key() == relation.Key() {
		t.Fatalf("reverse relation = %+v", reverse)
	}

	dismissal, err := s.DismissRelation(ctx, relation.ID, fixed(12))
	if err != nil {
		t.Fatalf("DismissRelation: %v", err)
	}
	if dismissal.Key() != relation.Key() {
		t.Fatalf("dismissal key = %+v, want %+v", dismissal.Key(), relation.Key())
	}
	if _, err := s.DismissRelation(ctx, relation.ID, fixed(13)); err != nil {
		t.Fatalf("repeat dismiss: %v", err)
	}
	dismissed, err := s.GetRelation(ctx, relation.ID)
	if err != nil {
		t.Fatal(err)
	}
	if dismissed.Status != domain.RelationDismissed {
		t.Fatalf("dismissed relation = %+v", dismissed)
	}
	hidden, created, err := s.SuggestRelation(ctx, input)
	if err != nil {
		t.Fatalf("suggest after dismiss: %v", err)
	}
	if created || hidden.ID != relation.ID || hidden.Status != domain.RelationDismissed {
		t.Fatalf("dismissed pair resurfaced: %+v created=%v", hidden, created)
	}
	if _, err := s.PinRelation(ctx, relation.ID, fixed(14)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("pin dismissed err = %v", err)
	}

	newVersion, _, _ := createVersion(t, s, first.ID, "New first body.")
	later, created, err := s.SuggestRelation(ctx, store.SuggestRelationInput{
		From: from, To: to, Type: domain.RelationRelated,
		FromVersion: newVersion.ID, ToVersion: v2.ID,
		Rationale: "New version still related", Evidence: "SQLite",
		Origin: domain.OriginAgent, Now: fixed(15),
	})
	if err != nil {
		t.Fatalf("later version: %v", err)
	}
	if !created || later.Key() == relation.Key() {
		t.Fatalf("later version relation = %+v created=%v", later, created)
	}

	pinned, err := s.PinRelation(ctx, later.ID, fixed(16))
	if err != nil {
		t.Fatalf("PinRelation: %v", err)
	}
	if pinned.Status != domain.RelationPinned {
		t.Fatalf("pinned = %+v", pinned)
	}
	if pinned, err = s.PinRelation(ctx, later.ID, fixed(17)); err != nil || pinned.Status != domain.RelationPinned {
		t.Fatalf("repeat pin = %+v err=%v", pinned, err)
	}

	dismissals, err := s.ListRelationDismissals(ctx, from, store.Page{Size: 10})
	if err != nil {
		t.Fatalf("ListRelationDismissals: %v", err)
	}
	if len(dismissals.Dismissals) != 1 {
		t.Fatalf("dismissals = %+v", dismissals.Dismissals)
	}
	relations, err := s.ListRelations(ctx, from, store.Page{Size: 10})
	if err != nil {
		t.Fatalf("ListRelations: %v", err)
	}
	if len(relations.Relations) != 3 {
		t.Fatalf("relations = %d", len(relations.Relations))
	}
}

func TestRelationRejectsUnexplainedAndWrongVersion(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	first := createContent(t, s, "A")
	second := createContent(t, s, "B")
	v1, _, _ := createVersion(t, s, first.ID, "A body")
	v2, _, _ := createVersion(t, s, second.ID, "B body")

	_, _, err := s.SuggestRelation(ctx, store.SuggestRelationInput{
		From: domain.ResourceID(first.ID), To: domain.ResourceID(second.ID),
		Type: domain.RelationRelated, FromVersion: v1.ID, ToVersion: v2.ID,
		Rationale: "related", Evidence: "", Origin: domain.OriginAgent, Now: fixed(1),
	})
	if !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("missing evidence err = %v", err)
	}
	_, _, err = s.SuggestRelation(ctx, store.SuggestRelationInput{
		From: domain.ResourceID(first.ID), To: domain.ResourceID(second.ID),
		Type: domain.RelationRelated, FromVersion: v2.ID, ToVersion: v1.ID,
		Rationale: "swapped", Evidence: "quote", Origin: domain.OriginAgent, Now: fixed(2),
	})
	if !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("wrong version owner err = %v", err)
	}
}

func TestDismissalPaginationUsesFullDirectedKey(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	first := createContent(t, s, "Dismiss A")
	second := createContent(t, s, "Dismiss B")
	v1, _, _ := createVersion(t, s, first.ID, "A body")
	v2, _, _ := createVersion(t, s, second.ID, "B body")
	from := domain.ResourceID(first.ID)
	to := domain.ResourceID(second.ID)
	types := []domain.RelationType{domain.RelationRelated, domain.RelationExtends, domain.RelationContradicts}
	ids := make([]domain.RelationID, 0, len(types))
	for _, typ := range types {
		relation, _, err := s.SuggestRelation(ctx, store.SuggestRelationInput{
			From: from, To: to, Type: typ, FromVersion: v1.ID, ToVersion: v2.ID,
			Rationale: "reason", Evidence: "quote", Origin: domain.OriginAgent, Now: fixed(1),
		})
		if err != nil {
			t.Fatalf("suggest %s: %v", typ, err)
		}
		ids = append(ids, relation.ID)
		at := fixed(10)
		if typ == domain.RelationContradicts {
			at = fixed(11)
		}
		if _, err := s.DismissRelation(ctx, relation.ID, at); err != nil {
			t.Fatalf("dismiss %s: %v", typ, err)
		}
	}
	firstPage, err := s.ListRelationDismissals(ctx, from, store.Page{Size: 2})
	if err != nil {
		t.Fatalf("first page: %v", err)
	}
	if len(firstPage.Dismissals) != 2 || !firstPage.Page.HasMore {
		t.Fatalf("first page = %+v", firstPage)
	}
	secondPage, err := s.ListRelationDismissals(ctx, from, store.Page{Size: 2, Cursor: firstPage.Page.NextCursor})
	if err != nil {
		t.Fatalf("second page: %v", err)
	}
	if len(secondPage.Dismissals) != 1 {
		t.Fatalf("second page = %+v", secondPage.Dismissals)
	}
	seen := map[domain.RelationType]bool{}
	for _, d := range append(firstPage.Dismissals, secondPage.Dismissals...) {
		if seen[d.Type] {
			t.Fatalf("duplicate dismissal type %s", d.Type)
		}
		seen[d.Type] = true
	}
	if len(seen) != 3 {
		t.Fatalf("dismissal types = %+v", seen)
	}
}
