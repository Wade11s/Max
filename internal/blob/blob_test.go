package blob_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/blob"
)

func newStore(t *testing.T) *blob.Store {
	t.Helper()
	store, err := blob.New(t.TempDir())
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	return store
}

func TestPutIsContentAddressedAndAtomic(t *testing.T) {
	store := newStore(t)
	content := bytes.Repeat([]byte("reader content\n"), 1000)
	ref, err := store.Put(context.Background(), bytes.NewReader(content))
	if err != nil {
		t.Fatalf("Put: %v", err)
	}
	sum := sha256.Sum256(content)
	want := hex.EncodeToString(sum[:])
	if ref.Hash != want || ref.Size != int64(len(content)) {
		t.Fatalf("ref = %+v, want hash %s size %d", ref, want, len(content))
	}
	got, err := store.ReadFile(ref.Hash)
	if err != nil {
		t.Fatalf("ReadFile: %v", err)
	}
	if !bytes.Equal(got, content) {
		t.Fatalf("read %d bytes, want %d", len(got), len(content))
	}
	entries, err := os.ReadDir(filepath.Join(store.Root(), "tmp"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("partial files left behind: %v", entries)
	}

	again, err := store.PutBytes(context.Background(), content)
	if err != nil {
		t.Fatalf("second Put: %v", err)
	}
	if again.Hash != ref.Hash {
		t.Fatalf("second hash = %s", again.Hash)
	}
}

type failingReader struct {
	sent bool
}

func (f *failingReader) Read(p []byte) (int, error) {
	if f.sent {
		return 0, errors.New("read failed")
	}
	f.sent = true
	return copy(p, "partial"), nil
}

func TestPutFailureLeavesNoBlob(t *testing.T) {
	store := newStore(t)
	_, err := store.Put(context.Background(), &failingReader{})
	if err == nil {
		t.Fatalf("Put succeeded with a failing reader")
	}
	entries, err := os.ReadDir(filepath.Join(store.Root(), "tmp"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("partial file left: %v", entries)
	}
	shards, err := os.ReadDir(filepath.Join(store.Root(), "sha256"))
	if err != nil {
		t.Fatal(err)
	}
	if len(shards) != 0 {
		t.Fatalf("object left after failed put: %v", shards)
	}
}

func TestCleanupTempsUsesAge(t *testing.T) {
	store := newStore(t)
	old := filepath.Join(store.Root(), "tmp", "old.partial")
	fresh := filepath.Join(store.Root(), "tmp", "fresh.partial")
	for _, path := range []string{old, fresh} {
		if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	past := time.Now().Add(-2 * time.Hour)
	if err := os.Chtimes(old, past, past); err != nil {
		t.Fatal(err)
	}
	removed, err := store.CleanupTemps(time.Hour)
	if err != nil {
		t.Fatalf("CleanupTemps: %v", err)
	}
	if removed != 1 {
		t.Fatalf("removed = %d, want 1", removed)
	}
	if _, err := os.Stat(old); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("old partial still exists: %v", err)
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Fatalf("fresh partial removed: %v", err)
	}
}

func TestCleanupTempsRejectsNegativeAge(t *testing.T) {
	store := newStore(t)
	partial := filepath.Join(store.Root(), "tmp", "partial")
	if err := os.WriteFile(partial, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CleanupTemps(-time.Second); err == nil {
		t.Fatalf("negative age was accepted")
	}
	if _, err := os.Stat(partial); err != nil {
		t.Fatalf("negative age removed a partial: %v", err)
	}
}

func TestCleanupAllTempsRemovesEveryPartial(t *testing.T) {
	store := newStore(t)
	paths := []string{
		filepath.Join(store.Root(), "tmp", "old.partial"),
		filepath.Join(store.Root(), "tmp", "fresh.partial"),
	}
	for _, path := range paths {
		if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	removed, err := store.CleanupAllTemps()
	if err != nil {
		t.Fatalf("CleanupAllTemps: %v", err)
	}
	if removed != len(paths) {
		t.Fatalf("removed = %d, want %d", removed, len(paths))
	}
	for _, path := range paths {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("partial remains: %s", path)
		}
	}
}

func TestReconcileKeepsReferencedBlobs(t *testing.T) {
	store := newStore(t)
	kept, err := store.PutBytes(context.Background(), []byte("kept"))
	if err != nil {
		t.Fatal(err)
	}
	orphan, err := store.PutBytes(context.Background(), []byte("orphan"))
	if err != nil {
		t.Fatal(err)
	}
	removed, err := store.Reconcile(context.Background(), func(hash string) bool { return hash == kept.Hash })
	if err != nil {
		t.Fatalf("Reconcile: %v", err)
	}
	if removed != 1 {
		t.Fatalf("removed = %d, want 1", removed)
	}
	if _, err := store.Stat(kept.Hash); err != nil {
		t.Fatalf("kept blob gone: %v", err)
	}
	if _, err := store.Stat(orphan.Hash); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("orphan blob remains: %v", err)
	}
}

func TestConcurrentPutsConverge(t *testing.T) {
	store := newStore(t)
	content := bytes.Repeat([]byte("same bytes\n"), 4096)
	const workers = 12
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	hashes := make(chan string, workers)
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ref, err := store.Put(context.Background(), bytes.NewReader(content))
			if err != nil {
				errs <- err
				return
			}
			hashes <- ref.Hash
		}()
	}
	wg.Wait()
	close(errs)
	close(hashes)
	for err := range errs {
		t.Fatalf("concurrent Put: %v", err)
	}
	first := ""
	for hash := range hashes {
		if first == "" {
			first = hash
		}
		if hash != first {
			t.Fatalf("hashes differ: %s and %s", first, hash)
		}
	}
	got, err := store.ReadFile(first)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, content) {
		t.Fatalf("concurrent writes corrupted the blob")
	}
}

func TestOpenRejectsInvalidHash(t *testing.T) {
	store := newStore(t)
	if _, err := store.Open("../../etc/passwd"); !errors.Is(err, blob.ErrInvalidHash) {
		t.Fatalf("Open traversal err = %v", err)
	}
	if _, err := store.Open(repeatHex("A")); !errors.Is(err, blob.ErrInvalidHash) {
		t.Fatalf("Open uppercase err = %v", err)
	}
}

func repeatHex(s string) string {
	out := make([]byte, 64)
	for i := range out {
		out[i] = s[0]
	}
	return string(out)
}
