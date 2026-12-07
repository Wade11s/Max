package store_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func ref(data []byte, media string) domain.BlobRef {
	sum := sha256.Sum256(data)
	return domain.BlobRef{Hash: hex.EncodeToString(sum[:]), Size: int64(len(data)), MediaType: media}
}

func createVersion(t *testing.T, s *store.Store, contentID domain.ContentID, text string) (domain.ContentVersion, domain.TextBlock, []domain.TextChunk) {
	t.Helper()
	ctx := context.Background()
	original := ref([]byte("<html>"+text+"</html>"), "text/html")
	version, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID:     contentID,
		Original:      original,
		Parser:        "go-readability/v2",
		Sanitizer:     "sanitizer/v1",
		Retrieval:     `{"fetched":true}`,
		SourceAliases: []string{"https://example.com/a", "https://example.com/a?utm=1"},
		Now:           fixed(1),
	})
	if err != nil {
		t.Fatalf("CreateVersion: %v", err)
	}
	block := domain.TextBlock{
		ID:        domain.NewBlockID(),
		ContentID: contentID,
		VersionID: version.ID,
		Index:     0,
		StartChar: 0,
		EndChar:   len([]rune(text)),
		Anchor:    "p-1",
	}
	chunks := domain.BuildChunks(block, text)
	err = s.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID:  version.ID,
		Normalized: ref([]byte(text), "text/plain"),
		Blocks:     []domain.TextBlock{block},
		Chunks:     chunks,
		Now:        fixed(2),
	})
	if err != nil {
		t.Fatalf("FinalizeVersion: %v", err)
	}
	final, err := s.GetVersion(ctx, version.ID)
	if err != nil {
		t.Fatalf("GetVersion: %v", err)
	}
	return final, block, chunks
}

func TestContentVersionFinalizationIsImmutable(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Versioned")

	version, block, _ := createVersion(t, s, item.ID, "SQLite is an embedded database with FTS5.")
	if version.State != domain.ExtractionSucceeded || version.Ordinal != 1 {
		t.Fatalf("version = %+v", version)
	}
	item, err := s.GetContent(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if item.CurrentVersion != version.ID {
		t.Fatalf("current version = %s, want %s", item.CurrentVersion, version.ID)
	}
	blocks, err := s.ListBlocks(ctx, version.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatalf("ListBlocks: %v", err)
	}
	if len(blocks.Blocks) != 1 || blocks.Blocks[0].ID != block.ID {
		t.Fatalf("blocks = %+v", blocks.Blocks)
	}
	aliases, err := s.ListVersionAliases(ctx, version.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatalf("ListVersionAliases: %v", err)
	}
	if len(aliases.Aliases) != 2 {
		t.Fatalf("aliases = %v", aliases.Aliases)
	}

	err = s.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID:  version.ID,
		Normalized: ref([]byte("again"), "text/plain"),
		Now:        fixed(3),
	})
	if !errors.Is(err, domain.ErrState) {
		t.Fatalf("second finalize err = %v, want ErrState", err)
	}
	unchanged, err := s.GetVersion(ctx, version.ID)
	if err != nil {
		t.Fatal(err)
	}
	if unchanged.State != domain.ExtractionSucceeded || unchanged.Normalized != version.Normalized || !unchanged.FinalizedAt.Equal(*version.FinalizedAt) {
		t.Fatalf("terminal version changed: %+v", unchanged)
	}
	if err := s.FailVersion(ctx, store.FailVersionInput{
		VersionID: version.ID, Code: "restricted", Message: "login required", Now: fixed(3),
	}); !errors.Is(err, domain.ErrState) {
		t.Fatalf("fail finalized version err = %v, want ErrState", err)
	}

	second, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  ref([]byte("second"), "text/html"),
		Now:       fixed(4),
	})
	if err != nil {
		t.Fatalf("second CreateVersion: %v", err)
	}
	if second.Ordinal != 2 {
		t.Fatalf("second ordinal = %d", second.Ordinal)
	}
	err = s.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID:  second.ID,
		Normalized: ref([]byte("new body"), "text/plain"),
		Blocks: []domain.TextBlock{{
			ID:        domain.NewBlockID(),
			ContentID: item.ID,
			VersionID: second.ID,
			Index:     0,
			StartChar: 0,
			EndChar:   8,
			Anchor:    "p-1",
		}},
		Now: fixed(5),
	})
	if err != nil {
		t.Fatalf("finalize second: %v", err)
	}
	item, _ = s.GetContent(ctx, item.ID)
	if item.CurrentVersion != second.ID {
		t.Fatalf("current version = %s, want second %s", item.CurrentVersion, second.ID)
	}
	versions, err := s.ListVersions(ctx, item.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatalf("ListVersions: %v", err)
	}
	if len(versions.Versions) != 2 || versions.Versions[0].ID != second.ID {
		t.Fatalf("versions = %+v", versions.Versions)
	}
	if versions.Versions[1].State != domain.ExtractionSucceeded {
		t.Fatalf("first version lost success: %+v", versions.Versions[1])
	}
}

func TestOlderVersionDoesNotReplaceCurrent(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Ordering")
	first, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID, Original: ref([]byte("first"), "text/html"), Now: fixed(1),
	})
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID, Original: ref([]byte("second"), "text/html"), Now: fixed(2),
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range []domain.ContentVersion{second, first} {
		err := s.FinalizeVersion(ctx, store.FinalizeVersionInput{
			VersionID:  v.ID,
			Normalized: ref([]byte("body"), "text/plain"),
			Now:        fixed(3),
		})
		if err != nil {
			t.Fatalf("finalize %s: %v", v.ID, err)
		}
	}
	item, _ = s.GetContent(ctx, item.ID)
	if item.CurrentVersion != second.ID {
		t.Fatalf("current version = %s, want %s", item.CurrentVersion, second.ID)
	}
}

func TestFailedVersionKeepsPriorCurrent(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Failure")
	good, _, _ := createVersion(t, s, item.ID, "good text")
	failed, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID, Original: ref([]byte("bad"), "text/html"), Now: fixed(3),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.FailVersion(ctx, store.FailVersionInput{
		VersionID: failed.ID, Code: "restricted", Message: "login required", Now: fixed(4),
	}); err != nil {
		t.Fatalf("FailVersion: %v", err)
	}
	got, err := s.GetVersion(ctx, failed.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.State != domain.ExtractionFailed || got.FailureCode != "restricted" {
		t.Fatalf("failed version = %+v", got)
	}
	item, _ = s.GetContent(ctx, item.ID)
	if item.CurrentVersion != good.ID {
		t.Fatalf("failed version replaced current: %s", item.CurrentVersion)
	}
	if err := s.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID: failed.ID, Normalized: ref([]byte("x"), "text/plain"), Now: fixed(5),
	}); !errors.Is(err, domain.ErrState) {
		t.Fatalf("finalize failed version err = %v", err)
	}
}

func TestTextChunksStayBounded(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Long")
	text := ""
	for i := 0; i < 300; i++ {
		text += "SQLite notes and reader design. "
	}
	version, err := s.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID, Original: ref([]byte("original"), "text/html"), Now: fixed(1),
	})
	if err != nil {
		t.Fatal(err)
	}
	block := domain.TextBlock{
		ID: domain.NewBlockID(), ContentID: item.ID, VersionID: version.ID,
		Index: 0, StartChar: 0, EndChar: len([]rune(text)), Anchor: "p-1",
	}
	chunks := domain.BuildChunks(block, text)
	for _, chunk := range chunks {
		if len([]rune(chunk.Text)) > domain.MaxChunkRunes {
			t.Fatalf("chunk has %d runes", len([]rune(chunk.Text)))
		}
	}
	if err := s.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID: version.ID, Normalized: ref([]byte(text), "text/plain"),
		Blocks: []domain.TextBlock{block}, Chunks: chunks, Now: fixed(2),
	}); err != nil {
		t.Fatal(err)
	}
	hits, err := s.Search(ctx, store.SearchQuery{Text: "sqlite", Page: store.Page{Size: 5}})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(hits.Hits) != 5 || !hits.Page.HasMore {
		t.Fatalf("hits = %d hasMore=%v", len(hits.Hits), hits.Page.HasMore)
	}
	next, err := s.Search(ctx, store.SearchQuery{
		Text: "sqlite", Page: store.Page{Size: 5, Cursor: hits.Page.NextCursor},
	})
	if err != nil {
		t.Fatalf("second Search: %v", err)
	}
	if len(next.Hits) == 0 || next.Hits[0].Ordinal == hits.Hits[0].Ordinal && next.Hits[0].BlockID == hits.Hits[0].BlockID {
		t.Fatalf("search cursor repeated the first page")
	}
}

func TestContentFilters(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	blog := createContent(t, s, "Blog")
	paper, err := s.CreateContent(ctx, store.CreateContentInput{
		Type: domain.ContentPaper, Title: "Paper", AcquiredAt: fixed(1), Now: fixed(1),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.OpenContent(ctx, blog.ID, fixed(2)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishContent(ctx, paper.ID, domain.CompletionSkimmed, fixed(3)); err != nil {
		t.Fatal(err)
	}
	archived, err := s.ArchiveContent(ctx, paper.ID, true, fixed(4))
	if err != nil {
		t.Fatal(err)
	}
	if !archived.Archived() {
		t.Fatalf("archive failed")
	}
	state := domain.ReadingReading
	reading, err := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, State: &state})
	if err != nil || len(reading.Items) != 1 || reading.Items[0].ID != blog.ID {
		t.Fatalf("reading filter = %+v err=%v", reading.Items, err)
	}
	paperType := domain.ContentPaper
	papers, err := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, Type: &paperType})
	if err != nil || len(papers.Items) != 1 || papers.Items[0].ID != paper.ID {
		t.Fatalf("type filter = %+v err=%v", papers.Items, err)
	}
	yes := true
	archivedItems, err := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, Archived: &yes})
	if err != nil || len(archivedItems.Items) != 1 {
		t.Fatalf("archive filter = %+v err=%v", archivedItems.Items, err)
	}
	inbox, err := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, Inbox: true})
	if err != nil || len(inbox.Items) != 0 {
		t.Fatalf("inbox filter = %+v err=%v", inbox.Items, err)
	}
	if _, err := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, State: func() *domain.ReadingState { s := domain.ReadingState("bad"); return &s }()}); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("invalid filter err = %v", err)
	}
}

func TestContentPaginationHandlesEqualAcquisitionTimes(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	for i := 0; i < 5; i++ {
		if _, err := s.CreateContent(ctx, store.CreateContentInput{
			Type: domain.ContentBlog, Title: "Tie", AcquiredAt: fixed(0), Now: fixed(0),
		}); err != nil {
			t.Fatal(err)
		}
	}
	seen := map[domain.ContentID]bool{}
	cursor := ""
	for {
		page, err := s.ListContent(ctx, store.ContentQuery{
			Page: store.Page{Size: 2, Cursor: cursor},
		})
		if err != nil {
			t.Fatalf("page: %v", err)
		}
		for _, item := range page.Items {
			if seen[item.ID] {
				t.Fatalf("duplicate item %s", item.ID)
			}
			seen[item.ID] = true
		}
		if !page.Page.HasMore {
			break
		}
		cursor = page.Page.NextCursor
	}
	if len(seen) != 5 {
		t.Fatalf("saw %d items, want 5", len(seen))
	}
}
