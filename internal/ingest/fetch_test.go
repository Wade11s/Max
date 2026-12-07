package ingest

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestFetcherFollowsRedirectAndBoundsBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/old":
			http.Redirect(w, r, "/new", http.StatusMovedPermanently)
		case "/new":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte("<html><body>ok</body></html>"))
		default:
			w.WriteHeader(http.StatusForbidden)
		}
	}))
	defer server.Close()

	fetcher := NewFetcher()
	got, err := fetcher.Fetch(context.Background(), server.URL+"/old")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasSuffix(got.FinalURL, "/new") {
		t.Fatalf("final URL = %q", got.FinalURL)
	}
	if len(got.Body) == 0 {
		t.Fatal("body is empty")
	}

	_, err = fetcher.Fetch(context.Background(), server.URL+"/restricted")
	var fetchErr *FetchError
	if !errors.As(err, &fetchErr) || fetchErr.Code != "restricted" || fetchErr.Status != http.StatusForbidden {
		t.Fatalf("restricted error = %#v", err)
	}
}

func TestFetcherRejectsOversizedBody(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(strings.Repeat("x", 2048)))
	}))
	defer server.Close()
	fetcher := NewFetcher()
	fetcher.MaxBytes = 1024
	_, err := fetcher.Fetch(context.Background(), server.URL)
	var fetchErr *FetchError
	if !errors.As(err, &fetchErr) || fetchErr.Code != "too_large" {
		t.Fatalf("oversize error = %#v", err)
	}
}

func TestDetectMediaUsesBytesOverHeader(t *testing.T) {
	kind, err := DetectMedia(Fetched{Body: []byte("%PDF-1.7\n"), ContentType: "text/html", FinalURL: "https://example.com/a"})
	if err != nil || kind != MediaPDF {
		t.Fatalf("kind = %v err = %v", kind, err)
	}
	kind, err = DetectMedia(Fetched{Body: []byte("<!doctype html><html></html>"), ContentType: "application/octet-stream", FinalURL: "https://example.com/a"})
	if err != nil || kind != MediaHTML {
		t.Fatalf("kind = %v err = %v", kind, err)
	}
	if _, err := DetectMedia(Fetched{Body: []byte("GIF89a"), ContentType: "image/gif", FinalURL: "https://example.com/a.gif"}); err == nil {
		t.Fatal("image was accepted")
	}
}
