package app

import (
	"context"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

// TestItemMutationsReturnCurrentRelationCounts covers the card badge: a
// reading command answers with the item and its relation counts, so a card
// does not lose pinned and suggested counts until the next list reload.
func TestItemMutationsReturnCurrentRelationCounts(t *testing.T) {
	ctx := context.Background()
	r := agentReader(t, t.TempDir(), nil)
	source := seedReadable(t, r, "Reading on a quiet machine",
		"Local reading keeps the source and the reading state together.")
	suggested := seedReadable(t, r, "Canonical items for personal reading",
		"Canonical items make local reading stable across every view.")
	pinned := seedReadable(t, r, "A local index for quiet notes",
		"A local index keeps every note beside its source.")
	for _, pair := range []struct {
		target   ItemView
		relation domain.RelationType
		pin      bool
	}{
		{suggested, domain.RelationRelated, false},
		{pinned, domain.RelationExtends, true},
	} {
		relation, _, err := r.store.SuggestRelation(ctx, store.SuggestRelationInput{
			From:        domain.ResourceID(source.Item.ID),
			To:          domain.ResourceID(pair.target.Item.ID),
			Type:        pair.relation,
			FromVersion: source.Readable.ID,
			ToVersion:   pair.target.Readable.ID,
			Rationale:   "两篇都在讲本地阅读。",
			Evidence:    "both items describe local reading",
			Origin:      domain.OriginHuman,
			Now:         r.now(),
		})
		if err != nil {
			t.Fatal(err)
		}
		if pair.pin {
			if _, err := r.store.PinRelation(ctx, relation.ID, r.now()); err != nil {
				t.Fatal(err)
			}
		}
	}
	want := domain.RelationCounts{Pinned: 1, Suggested: 1}
	mutations := []struct {
		name string
		call func() (ItemView, error)
	}{
		{"OpenItem", func() (ItemView, error) { return r.OpenItem(ctx, source.Item.ID) }},
		{"RecordProgress", func() (ItemView, error) { return r.RecordProgress(ctx, source.Item.ID, 4200) }},
		{"FinishReading", func() (ItemView, error) { return r.FinishReading(ctx, source.Item.ID, "read") }},
		{"ReopenItem", func() (ItemView, error) { return r.ReopenItem(ctx, source.Item.ID) }},
		{"ArchiveItem", func() (ItemView, error) { return r.ArchiveItem(ctx, source.Item.ID, false) }},
		{"ShortlistItem", func() (ItemView, error) { return r.ShortlistItem(ctx, source.Item.ID, true) }},
	}
	for _, mutation := range mutations {
		view, err := mutation.call()
		if err != nil {
			t.Fatalf("%s: %v", mutation.name, err)
		}
		if view.Relations != want {
			t.Fatalf("%s returned relations %+v, want %+v", mutation.name, view.Relations, want)
		}
	}
}
