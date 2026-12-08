//go:build e2e

package app

import (
	"context"
	"testing"
)

func TestSeedLaterVersionKeepsTheItemTitleAndSource(t *testing.T) {
	ctx := context.Background()
	r := agentReader(t, t.TempDir(), relationRunner(t, nil))
	before := seedReadable(t, r, "Later version item", "One canonical item is the whole point.")

	after, err := r.SeedLaterVersion(ctx, before.Item.ID)
	if err != nil {
		t.Fatalf("SeedLaterVersion: %v", err)
	}
	if after.Item.Title != before.Item.Title || after.Item.Source != before.Item.Source {
		t.Fatalf("seed changed the item identity: %+v", after.Item)
	}
	if after.Version.Ordinal <= before.Version.Ordinal {
		t.Fatalf("seed did not add a later version: %d -> %d", before.Version.Ordinal, after.Version.Ordinal)
	}
	if after.Readable == nil || after.Readable.ID != after.Item.CurrentVersion {
		t.Fatalf("seed version is not the readable current version: %+v", after.Readable)
	}
}
