package app

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/ingest"
	"github.com/Wade11s/Max/internal/store"
)

func testReader(t *testing.T) *Reader {
	t.Helper()
	r, err := Open(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { r.Close() })
	if _, err := r.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	return r
}

func articleHTML(title, phrase string) string {
	var body strings.Builder
	body.WriteString("<!doctype html><html><head><title>")
	body.WriteString(title)
	body.WriteString("</title><meta name=\"author\" content=\"Ada Lovelace\"></head><body>")
	body.WriteString("<nav>Home About</nav><article><h1>")
	body.WriteString(title)
	body.WriteString("</h1>")
	for i := 0; i < 20; i++ {
		body.WriteString("<p>")
		body.WriteString(phrase)
		body.WriteString(" This paragraph carries enough words to pass the extraction quality gate.</p>")
	}
	body.WriteString("</article></body></html>")
	return body.String()
}

func serve(t *testing.T, handler http.HandlerFunc) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return server
}

func waitForState(t *testing.T, r *Reader, id domain.ContentID, want domain.ExtractionState) ItemView {
	t.Helper()
	deadline := time.Now().Add(180 * time.Second)
	for time.Now().Before(deadline) {
		view, err := r.GetItem(context.Background(), id)
		if err != nil {
			t.Fatal(err)
		}
		if view.Version.State == want {
			return view
		}
		time.Sleep(20 * time.Millisecond)
	}
	view, _ := r.GetItem(context.Background(), id)
	t.Fatalf("item stayed %s, want %s", view.Version.State, want)
	return ItemView{}
}

func TestCaptureURLDeduplicatesAndReads(t *testing.T) {
	server := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if r.URL.Path == "/moved" {
			http.Redirect(w, r, "/essay", http.StatusFound)
			return
		}
		_, _ = w.Write([]byte(articleHTML("Local-first software", "Local-first software keeps ownership with the user.")))
	})
	r := testReader(t)

	outcome, err := r.CaptureURL(context.Background(), server.URL+"/essay?utm_source=newsletter", "")
	if err != nil {
		t.Fatal(err)
	}
	if outcome.Duplicate {
		t.Fatal("first capture was a duplicate")
	}
	view := waitForState(t, r, outcome.Item.Item.ID, domain.ExtractionSucceeded)
	if view.Item.Title != "Local-first software" || view.Item.Author != "Ada Lovelace" {
		t.Fatalf("metadata = %+v", view.Item)
	}
	read, err := r.ReadItem(context.Background(), view.Item.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(read.Blocks) == 0 || !strings.Contains(strings.Join(read.BlockText, "\n"), "keeps ownership") {
		t.Fatalf("reader blocks = %+v", read.BlockText)
	}
	if strings.Contains(strings.Join(read.BlockText, "\n"), "Home About") {
		t.Fatal("navigation leaked into Reader")
	}

	again, err := r.CaptureURL(context.Background(), server.URL+"/essay", "")
	if err != nil {
		t.Fatal(err)
	}
	if !again.Duplicate || again.Item.Item.ID != view.Item.ID {
		t.Fatalf("repeat capture = %+v", again)
	}
	versions, err := r.store.ListVersions(context.Background(), view.Item.ID, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(versions.Versions) != 1 {
		t.Fatalf("repeat created %d versions", len(versions.Versions))
	}

	redirected, err := r.CaptureURL(context.Background(), server.URL+"/moved", "")
	if err != nil {
		t.Fatal(err)
	}
	if !redirected.Duplicate || redirected.Item.Item.ID != view.Item.ID {
		t.Fatalf("redirect alias = %+v", redirected)
	}
}

func TestCaptureURLDeduplicatesByContentHash(t *testing.T) {
	body := articleHTML("Same bytes", "The same bytes appear under two addresses.")
	server := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(body))
	})
	r := testReader(t)
	first, err := r.CaptureURL(context.Background(), server.URL+"/one", "")
	if err != nil {
		t.Fatal(err)
	}
	waitForState(t, r, first.Item.Item.ID, domain.ExtractionSucceeded)
	second, err := r.CaptureURL(context.Background(), server.URL+"/two", "")
	if err != nil {
		t.Fatal(err)
	}
	if !second.Duplicate || second.Item.Item.ID != first.Item.Item.ID {
		t.Fatalf("hash duplicate = %+v", second)
	}
	page, err := r.ListLibrary(context.Background(), "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 1 {
		t.Fatalf("library has %d items", len(page.Items))
	}
}

func TestFailedExtractionStaysManageableAndRetries(t *testing.T) {
	var allow atomic.Bool
	server := serve(t, func(w http.ResponseWriter, r *http.Request) {
		if allow.Load() {
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(articleHTML("Recovered", "The retry fetched the article and extracted its body.")))
			return
		}
		w.WriteHeader(http.StatusForbidden)
	})
	r := testReader(t)
	failed, err := r.CaptureURL(context.Background(), server.URL+"/restricted", "")
	if err != nil {
		t.Fatal(err)
	}
	view := waitForState(t, r, failed.Item.Item.ID, domain.ExtractionFailed)
	if view.Version.FailureCode != "restricted" {
		t.Fatalf("failure = %+v", view.Version)
	}
	inbox, err := r.ListInbox(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(inbox.Items) != 1 || inbox.Items[0].Item.ID != failed.Item.Item.ID {
		t.Fatalf("inbox = %+v", inbox.Items)
	}
	read, err := r.ReadItem(context.Background(), failed.Item.Item.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(read.Blocks) != 0 || read.Item.Readable != nil {
		t.Fatalf("failed item exposed knowledge: %+v", read)
	}
	allow.Store(true)
	if _, err := r.RetryExtraction(context.Background(), failed.Item.Item.ID); err != nil {
		t.Fatal(err)
	}
	view = waitForState(t, r, failed.Item.Item.ID, domain.ExtractionSucceeded)
	if view.Version.Ordinal != 2 {
		t.Fatalf("retry ordinal = %d", view.Version.Ordinal)
	}
	read, err = r.ReadItem(context.Background(), failed.Item.Item.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(read.Blocks) == 0 {
		t.Fatal("retry exposed no blocks")
	}
}

func TestMissingBodyAndUnsupportedMedia(t *testing.T) {
	server := serve(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/empty":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte("<html><body><h1>Example Domain</h1><p>This domain is for examples.</p></body></html>"))
		default:
			w.Header().Set("Content-Type", "image/gif")
			_, _ = w.Write([]byte("GIF89a"))
		}
	})
	r := testReader(t)
	empty, err := r.CaptureURL(context.Background(), server.URL+"/empty", "")
	if err != nil {
		t.Fatal(err)
	}
	view := waitForState(t, r, empty.Item.Item.ID, domain.ExtractionFailed)
	if view.Version.FailureCode != "missing_body" {
		t.Fatalf("missing body code = %q", view.Version.FailureCode)
	}
	media, err := r.CaptureURL(context.Background(), server.URL+"/image", "")
	if err != nil {
		t.Fatal(err)
	}
	view = waitForState(t, r, media.Item.Item.ID, domain.ExtractionFailed)
	if view.Version.FailureCode != "unsupported_media" {
		t.Fatalf("media code = %q", view.Version.FailureCode)
	}
}

func TestSucceededItemExposesPromotedMetadata(t *testing.T) {
	server := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(articleHTML("Local-first software", "Local-first software keeps ownership with the user.")))
	})
	r := testReader(t)
	check := func(where string, view ItemView) {
		t.Helper()
		if view.Version.State != domain.ExtractionSucceeded {
			return
		}
		if view.Item.Title != "Local-first software" || view.Item.Author != "Ada Lovelace" {
			t.Fatalf("%s carried stale metadata with a succeeded version: title=%q author=%q", where, view.Item.Title, view.Item.Author)
		}
	}
	for i := 0; i < 5; i++ {
		outcome, err := r.CaptureURL(context.Background(), fmt.Sprintf("%s/essay-%d", server.URL, i), "")
		if err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(60 * time.Second)
		for time.Now().Before(deadline) {
			view, err := r.GetItem(context.Background(), outcome.Item.Item.ID)
			if err != nil {
				t.Fatal(err)
			}
			check("GetItem", view)
			inbox, err := r.ListInbox(context.Background(), "")
			if err != nil {
				t.Fatal(err)
			}
			for _, listed := range inbox.Items {
				check("ListInbox", listed)
			}
			if view.Version.State == domain.ExtractionSucceeded {
				break
			}
		}
	}
}

func TestImportPDFReadsLocalBytes(t *testing.T) {
	r := testReader(t)
	path := filepath.Join(t.TempDir(), "paper.pdf")
	text := strings.Repeat("Local PDF extraction keeps word boundaries and page numbers. ", 12)
	if err := os.WriteFile(path, buildPDF(text), 0o600); err != nil {
		t.Fatal(err)
	}
	outcome, err := r.ImportPDF(context.Background(), path, domain.ContentPaper)
	if err != nil {
		t.Fatal(err)
	}
	waitForState(t, r, outcome.Item.Item.ID, domain.ExtractionSucceeded)
	read, err := r.ReadItem(context.Background(), outcome.Item.Item.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(read.Blocks) != 1 || read.Blocks[0].Page != 1 {
		t.Fatalf("blocks = %+v", read.Blocks)
	}
	if !strings.Contains(read.BlockText[0], "keeps word boundaries") {
		t.Fatalf("text = %q", read.BlockText[0][:100])
	}
	again, err := r.ImportPDF(context.Background(), path, domain.ContentPaper)
	if err != nil {
		t.Fatal(err)
	}
	if !again.Duplicate || again.Item.Item.ID != outcome.Item.Item.ID {
		t.Fatalf("repeat import = %+v", again)
	}
}

func TestStartupRequeuesPendingAndCleansBlobs(t *testing.T) {
	dir := t.TempDir()
	first, err := Open(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	item, err := first.createItem(context.Background(), "https://example.com/startup", domain.ContentBlog, "Startup", "example.com")
	if err != nil {
		t.Fatal(err)
	}
	body := []byte(articleHTML("Startup recovery", "Startup recovered a pending extraction from its original bytes."))
	original, err := first.blobs.PutBytes(context.Background(), body)
	if err != nil {
		t.Fatal(err)
	}
	version, err := first.store.CreateVersion(context.Background(), store.CreateVersionInput{
		ContentID: item.ID,
		Original:  domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: "text/html"},
		Parser:    ingest.HTMLParserID,
		Sanitizer: ingest.SanitizerID,
		Retrieval: retrievalJSON("url", "https://example.com/startup", "text/html"),
		Now:       time.Now().UTC(),
	})
	if err != nil {
		t.Fatal(err)
	}
	orphan, err := first.blobs.PutBytes(context.Background(), []byte("unreferenced"))
	if err != nil {
		t.Fatal(err)
	}
	stale := filepath.Join(dir, BlobDirName, "tmp", "stale.partial")
	if err := os.WriteFile(stale, []byte("tmp"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}

	second, err := Open(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	report, err := second.Start(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if report.Requeued != 1 || report.RemovedTemps != 1 || report.RemovedBlobs != 1 {
		t.Fatalf("report = %+v", report)
	}
	waitForState(t, second, item.ID, domain.ExtractionSucceeded)
	if _, err := second.blobs.Stat(orphan.Hash); err == nil {
		t.Fatal("unreferenced blob survived")
	}
	if _, err := os.Stat(stale); err == nil {
		t.Fatal("stale temporary file survived")
	}
	loaded, err := second.store.GetVersion(context.Background(), version.ID)
	if err != nil {
		t.Fatal(err)
	}
	if loaded.State != domain.ExtractionSucceeded {
		t.Fatalf("version = %s", loaded.State)
	}
}

func TestConcurrentDuplicateCaptureCreatesOneItem(t *testing.T) {
	server := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(articleHTML("Concurrent", "Concurrent capture must not duplicate the item.")))
	})
	r := testReader(t)
	var wg sync.WaitGroup
	ids := make(chan domain.ContentID, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			outcome, err := r.CaptureURL(context.Background(), server.URL+"/same", "")
			if err != nil {
				t.Errorf("capture: %v", err)
				return
			}
			ids <- outcome.Item.Item.ID
		}()
	}
	wg.Wait()
	close(ids)
	seen := map[domain.ContentID]bool{}
	for id := range ids {
		seen[id] = true
	}
	if len(seen) != 1 {
		t.Fatalf("ids = %v", seen)
	}
	page, err := r.ListLibrary(context.Background(), "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 1 {
		t.Fatalf("items = %d", len(page.Items))
	}
}

func TestDataDirectoriesAreIsolated(t *testing.T) {
	a := testReader(t)
	b := testReader(t)
	if a.Dir() == b.Dir() {
		t.Fatal("readers share a directory")
	}
	server := serve(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(articleHTML("Only A", "This item belongs to the first data directory only.")))
	})
	if _, err := a.CaptureURL(context.Background(), server.URL+"/a", ""); err != nil {
		t.Fatal(err)
	}
	page, err := b.ListLibrary(context.Background(), "", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 0 {
		t.Fatalf("second directory has %d items", len(page.Items))
	}
}

func buildPDF(text string) []byte {
	escaped := strings.NewReplacer(`\`, `\\`, `(`, `\(`, `)`, `\)`).Replace(text)
	content := "BT /F1 10 Tf 40 760 Td 14 TL (" + escaped + ") Tj ET"
	objects := []string{
		"<< /Type /Catalog /Pages 2 0 R >>",
		"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
		fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(content), content),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		"<< /Title (A test paper) /Author (Ada Lovelace) >>",
	}
	var buf bytes.Buffer
	buf.WriteString("%PDF-1.4\n")
	offsets := make([]int, len(objects)+1)
	for i, object := range objects {
		offsets[i+1] = buf.Len()
		fmt.Fprintf(&buf, "%d 0 obj\n%s\nendobj\n", i+1, object)
	}
	xref := buf.Len()
	fmt.Fprintf(&buf, "xref\n0 %d\n", len(objects)+1)
	buf.WriteString("0000000000 65535 f \n")
	for i := 1; i <= len(objects); i++ {
		fmt.Fprintf(&buf, "%010d 00000 n \n", offsets[i])
	}
	fmt.Fprintf(&buf, "trailer\n<< /Size %d /Root 1 0 R /Info 6 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objects)+1, xref)
	return buf.Bytes()
}
