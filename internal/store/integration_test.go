package store_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
	"github.com/Wade11s/Max/internal/testutil"
)

func TestPagedReadPerformance(t *testing.T) {
	ctx := context.Background()
	env := testutil.New(t)
	env.SeedContent(t, 1000)

	const (
		pageSize = 100
		pages    = 10
	)
	seen := make(map[domain.ContentID]bool, 1000)
	cursor := ""
	total := 0
	var previous *domain.ContentItem
	for i := 0; i < pages; i++ {
		page, err := env.Store.ListContent(ctx, store.ContentQuery{
			Page: store.Page{Size: pageSize, Cursor: cursor},
		})
		if err != nil {
			t.Fatalf("page %d: %v", i+1, err)
		}
		if len(page.Items) != pageSize {
			t.Fatalf("page %d returned %d items", i+1, len(page.Items))
		}
		for j := range page.Items {
			item := &page.Items[j]
			if seen[item.ID] {
				t.Fatalf("duplicate item %s", item.ID)
			}
			seen[item.ID] = true
			if previous != nil && item.AcquiredAt.After(previous.AcquiredAt) {
				t.Fatalf("page order broke at %s", item.ID)
			}
			previous = item
		}
		total += len(page.Items)
		if !page.Page.HasMore && i != pages-1 {
			t.Fatalf("page %d reported no more pages", i+1)
		}
		cursor = page.Page.NextCursor
	}
	if total != 1000 {
		t.Fatalf("total = %d, want 1000", total)
	}
	if cursor != "" {
		t.Fatalf("last page still has a cursor")
	}

	cursor = ""
	samples := make([]time.Duration, 0, 5)
	for i := 0; i < 5; i++ {
		start := time.Now()
		page, err := env.Store.ListContent(ctx, store.ContentQuery{
			Page: store.Page{Size: pageSize, Cursor: cursor},
		})
		elapsed := time.Since(start)
		if err != nil {
			t.Fatalf("sample %d: %v", i+1, err)
		}
		if len(page.Items) != pageSize {
			t.Fatalf("sample %d returned %d items", i+1, len(page.Items))
		}
		for j := range page.Items {
			if !seen[page.Items[j].ID] {
				t.Fatalf("sample %d returned an unknown item", i+1)
			}
		}
		samples = append(samples, elapsed)
		cursor = page.Page.NextCursor
		t.Logf("sample %d: %d items in %s", i+1, len(page.Items), elapsed)
	}
	sorted := append([]time.Duration(nil), samples...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	median := sorted[len(sorted)/2]
	t.Logf("median %s, range %s..%s, limit 250ms", median, sorted[0], sorted[len(sorted)-1])
	if median > 250*time.Millisecond {
		t.Fatalf("median paged read %s exceeds 250ms", median)
	}
}

func TestRestartReconcilesTasksAndBlobs(t *testing.T) {
	ctx := context.Background()
	env := testutil.New(t)
	item := env.CreateContent(t, "Restart", fixed(0))

	original, err := env.Blobs.PutBytes(ctx, []byte("original source bytes"))
	if err != nil {
		t.Fatalf("blob Put: %v", err)
	}
	version, err := env.Store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: "text/html"},
		Now:       fixed(1),
	})
	if err != nil {
		t.Fatalf("CreateVersion: %v", err)
	}
	task := submitTask(t, env.Store, item.ID, "restart-task")
	if _, err := env.Store.StartTask(ctx, task.ID, fixed(2)); err != nil {
		t.Fatal(err)
	}
	orphan, err := env.Blobs.PutBytes(ctx, []byte("unreferenced"))
	if err != nil {
		t.Fatal(err)
	}
	stale := filepath.Join(env.Blobs.Root(), "tmp", "stale.partial")
	if err := os.WriteFile(stale, []byte("partial"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := env.Store.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := store.Open(ctx, env.Path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	report, err := reopened.Reconcile(ctx, fixed(10))
	if err != nil {
		t.Fatalf("Reconcile: %v", err)
	}
	if report.Interrupted != 1 {
		t.Fatalf("interrupted = %d", report.Interrupted)
	}
	failed, err := reopened.GetTask(ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if failed.State != domain.TaskFailed || failed.ErrorCode != "interrupted" {
		t.Fatalf("task after reconcile = %+v", failed)
	}
	if version.State != domain.ExtractionPending {
		t.Fatalf("version state = %s", version.State)
	}
	if pending, err := reopened.GetVersion(ctx, version.ID); err != nil || pending.State != domain.ExtractionPending {
		t.Fatalf("pending version after restart = %+v err=%v", pending, err)
	}
	removed, err := env.Blobs.CleanupAllTemps()
	if err != nil || removed != 1 {
		t.Fatalf("CleanupAllTemps = %d err=%v", removed, err)
	}
	if _, err := os.Stat(stale); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("stale partial remains: %v", err)
	}
	removed, err = env.Blobs.Reconcile(ctx, func(hash string) bool { return hash == original.Hash })
	if err != nil || removed != 1 {
		t.Fatalf("blob Reconcile = %d err=%v", removed, err)
	}
	if _, err := env.Blobs.Stat(original.Hash); err != nil {
		t.Fatalf("original blob gone: %v", err)
	}
	if _, err := env.Blobs.Stat(orphan.Hash); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("orphan blob remains: %v", err)
	}
	second, err := reopened.Reconcile(ctx, fixed(11))
	if err != nil || second.Interrupted != 0 {
		t.Fatalf("second reconcile = %+v err=%v", second, err)
	}
}
