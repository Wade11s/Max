package store_test

import (
	"context"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func TestCaptureLookupsAndFailedVersion(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item, err := s.CreateContent(ctx, store.CreateContentInput{
		Type:         domain.ContentPaper,
		Title:        "Captured",
		CanonicalURL: "https://arxiv.org/abs/1806.10254",
		AcquiredAt:   fixed(0),
		Now:          fixed(0),
	})
	if err != nil {
		t.Fatal(err)
	}
	if id, ok, err := s.FindContentByCanonicalURL(ctx, item.CanonicalURL); err != nil || !ok || id != item.ID {
		t.Fatalf("canonical lookup = %s %v %v", id, ok, err)
	}
	if _, ok, err := s.FindContentByCanonicalURL(ctx, "https://example.com/none"); err != nil || ok {
		t.Fatalf("missing canonical lookup ok=%v err=%v", ok, err)
	}

	failed, err := s.CreateFailedVersion(ctx, store.CreateFailedVersionInput{
		ContentID:     item.ID,
		Code:          "network_error",
		Message:       "the source is offline",
		Parser:        "readeck-go-readability/v2.1.3",
		Sanitizer:     "nfc-text/v1",
		Retrieval:     `{"capture":"url"}`,
		SourceAliases: []string{"https://arxiv.org/abs/1806.10254", "https://arxiv.org/pdf/1806.10254"},
		Now:           fixed(1),
	})
	if err != nil {
		t.Fatalf("CreateFailedVersion: %v", err)
	}
	if failed.State != domain.ExtractionFailed || failed.FailureCode != "network_error" || failed.Ordinal != 1 {
		t.Fatalf("failed version = %+v", failed)
	}
	if id, ok, err := s.FindContentByAlias(ctx, "https://arxiv.org/pdf/1806.10254"); err != nil || !ok || id != item.ID {
		t.Fatalf("alias lookup = %s %v %v", id, ok, err)
	}

	pending := ref([]byte("body"), "text/html")
	version, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID:     item.ID,
		Original:      pending,
		Parser:        "readeck-go-readability/v2.1.3",
		Sanitizer:     "nfc-text/v1",
		Retrieval:     `{"capture":"url"}`,
		SourceAliases: []string{"https://arxiv.org/pdf/1806.10254v2"},
		Now:           fixed(2),
	})
	if err != nil {
		t.Fatal(err)
	}
	if id, ok, err := s.FindContentByOriginalHash(ctx, pending.Hash); err != nil || !ok || id != item.ID {
		t.Fatalf("hash lookup = %s %v %v", id, ok, err)
	}
	versions, err := s.PendingVersions(ctx, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(versions.Versions) != 1 || versions.Versions[0].ID != version.ID {
		t.Fatalf("pending = %+v", versions.Versions)
	}

	if err := s.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID: version.ID, Normalized: ref([]byte("normalized"), "text/plain"),
		Title: "Local-first software", Author: "Martin Kleppmann", Source: "arXiv", Now: fixed(3),
	}); err != nil {
		t.Fatal(err)
	}
	updated, err := s.GetContent(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Title != "Local-first software" || updated.Author != "Martin Kleppmann" || updated.Source != "arXiv" {
		t.Fatalf("updated = %+v", updated)
	}
	if updated.CurrentVersion != version.ID {
		t.Fatalf("current version = %q, want %q", updated.CurrentVersion, version.ID)
	}
}

func TestBlobHashesPagesOriginalAndNormalized(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Hashes")
	original := ref([]byte("original"), "text/html")
	version, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID, Original: original, Now: fixed(1),
	})
	if err != nil {
		t.Fatal(err)
	}
	normalized := ref([]byte("normalized"), "text/plain")
	block := domain.TextBlock{
		ID: domain.NewBlockID(), ContentID: item.ID, VersionID: version.ID,
		Index: 0, StartChar: 0, EndChar: 10, Anchor: "b-0",
	}
	if err := s.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID: version.ID, Normalized: normalized, Blocks: []domain.TextBlock{block},
		Chunks: domain.BuildChunks(block, "normalized"), Now: fixed(2),
	}); err != nil {
		t.Fatal(err)
	}
	page, err := s.BlobHashes(ctx, store.Page{Size: 1})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Hashes) != 1 || !page.Page.HasMore {
		t.Fatalf("first page = %+v", page)
	}
	next, err := s.BlobHashes(ctx, store.Page{Size: 10, Cursor: page.Page.NextCursor})
	if err != nil {
		t.Fatal(err)
	}
	if len(next.Hashes) != 1 || next.Hashes[0] == page.Hashes[0] {
		t.Fatalf("second page = %+v", next)
	}
	seen := map[string]bool{page.Hashes[0]: true, next.Hashes[0]: true}
	if !seen[original.Hash] || !seen[normalized.Hash] {
		t.Fatalf("hashes = %v", seen)
	}
}
