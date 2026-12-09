package ipc

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

type fakeBackend struct {
	page         app.ItemPage
	view         app.ItemView
	read         app.ReadView
	outcome      app.CaptureOutcome
	retry        app.ItemView
	err          error
	capturedURL  string
	capturedType domain.ContentType
	importPath   string
}

func (f *fakeBackend) ListInbox(context.Context, string) (app.ItemPage, error) {
	return f.page, f.err
}

func (f *fakeBackend) ListLibrary(context.Context, string, string, string) (app.ItemPage, error) {
	return f.page, f.err
}

func (f *fakeBackend) GetItem(context.Context, domain.ContentID) (app.ItemView, error) {
	return f.view, f.err
}

func (f *fakeBackend) ReadItem(context.Context, domain.ContentID, string) (app.ReadView, error) {
	return f.read, f.err
}

func (f *fakeBackend) CaptureURL(_ context.Context, url string, kind domain.ContentType) (app.CaptureOutcome, error) {
	f.capturedURL = url
	f.capturedType = kind
	return f.outcome, f.err
}

func (f *fakeBackend) ImportPDF(_ context.Context, path string, kind domain.ContentType) (app.CaptureOutcome, error) {
	f.importPath = path
	f.capturedType = kind
	return f.outcome, f.err
}

func (f *fakeBackend) RetryExtraction(context.Context, domain.ContentID) (app.ItemView, error) {
	return f.retry, f.err
}

func succeededView() app.ItemView {
	version := domain.ContentVersion{
		ID:        "cv_1",
		ContentID: "ci_1",
		Ordinal:   1,
		State:     domain.ExtractionSucceeded,
		Normalized: domain.BlobRef{
			Hash:      strings.Repeat("a", 64),
			Size:      2400,
			MediaType: "text/plain",
		},
	}
	item := domain.ContentItem{
		ID:             "ci_1",
		Type:           domain.ContentPaper,
		Title:          "Local-first software",
		Author:         "Martin Kleppmann",
		Source:         "arXiv",
		CanonicalURL:   "https://arxiv.org/abs/1806.10254",
		CurrentVersion: version.ID,
		ReadingState:   domain.ReadingUnread,
		AcquiredAt:     time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC),
		UpdatedAt:      time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC),
	}
	readable := version
	return app.ItemView{Item: item, Version: version, Readable: &readable}
}

func TestListAndGetMapDTOs(t *testing.T) {
	view := succeededView()
	backend := &fakeBackend{
		page: app.ItemPage{
			Items: []app.ItemView{view},
			Page:  store.PageInfo{NextCursor: "next", HasMore: true},
		},
		view: view,
	}
	service := NewService()
	Configure(service, backend, nil)
	page, err := service.ListInbox(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Items) != 1 || !page.HasMore || page.NextCursor != "next" {
		t.Fatalf("page = %+v", page)
	}
	got := page.Items[0]
	if got.ID != "ci_1" || got.Title != "Local-first software" || got.Type != "paper" {
		t.Fatalf("item = %+v", got)
	}
	if got.ExtractionState != "succeeded" || !got.Readable || got.CanRetry {
		t.Fatalf("state = %+v", got)
	}
	if got.ReadingMinutes != 2 {
		t.Fatalf("reading minutes = %d", got.ReadingMinutes)
	}
	if got.AcquiredAt != "2026-02-03T04:05:06Z" {
		t.Fatalf("acquired = %q", got.AcquiredAt)
	}
	lib, err := service.ListLibrary(context.Background(), "", "paper", "unread")
	if err != nil {
		t.Fatal(err)
	}
	if len(lib.Items) != 1 {
		t.Fatalf("library = %+v", lib)
	}
	single, err := service.GetItem(context.Background(), "ci_1")
	if err != nil || single.ID != "ci_1" {
		t.Fatalf("get = %+v err=%v", single, err)
	}
}

func TestFailedAndEmptyViews(t *testing.T) {
	failedVersion := domain.ContentVersion{
		ID: "cv_2", ContentID: "ci_2", Ordinal: 2, State: domain.ExtractionFailed,
		FailureCode: "restricted", FailureMessage: "the source answered HTTP 403",
	}
	item := domain.ContentItem{
		ID: "ci_2", Type: domain.ContentBlog, Title: "Restricted", ReadingState: domain.ReadingUnread,
		AcquiredAt: time.Now().UTC(), UpdatedAt: time.Now().UTC(),
	}
	service := NewService()
	Configure(service, &fakeBackend{view: app.ItemView{Item: item, Version: failedVersion}}, nil)
	got, err := service.GetItem(context.Background(), "ci_2")
	if err != nil {
		t.Fatal(err)
	}
	if got.ExtractionState != "failed" || got.FailureCode != "restricted" || !got.CanRetry || got.Readable {
		t.Fatalf("failed = %+v", got)
	}
	if got.ReadingMinutes != 0 {
		t.Fatalf("failed reading minutes = %d", got.ReadingMinutes)
	}

	Configure(service, &fakeBackend{view: app.ItemView{Item: item}}, nil)
	got, err = service.GetItem(context.Background(), "ci_2")
	if err != nil {
		t.Fatal(err)
	}
	if got.ExtractionState != "failed" || got.FailureCode != "no_version" || got.CanRetry {
		t.Fatalf("empty = %+v", got)
	}
}

func TestReaderPageMapsBlockText(t *testing.T) {
	view := succeededView()
	backend := &fakeBackend{read: app.ReadView{
		Item: view,
		Blocks: []domain.TextBlock{{
			ID: "tb_1", VersionID: "cv_1", ContentID: "ci_1", Index: 0, StartChar: 0, EndChar: 7,
			Page: 3, Anchor: "pdf-0000-abcd", Kind: domain.BlockQuote,
		}},
		BlockText: []string{"A quote"},
		Page:      store.PageInfo{HasMore: true, NextCursor: "next"},
	}}
	service := NewService()
	Configure(service, backend, nil)
	page, err := service.ReadItem(context.Background(), "ci_1", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Blocks) != 1 || page.Blocks[0].Text != "A quote" || page.Blocks[0].Page != 3 || page.Blocks[0].Kind != "quote" {
		t.Fatalf("blocks = %+v", page.Blocks)
	}
	if page.Item.ID != "ci_1" || !page.HasMore || page.NextCursor != "next" {
		t.Fatalf("page = %+v", page)
	}
}

func TestCaptureValidationAndMapping(t *testing.T) {
	view := succeededView()
	backend := &fakeBackend{outcome: app.CaptureOutcome{Item: view, Duplicate: true}}
	service := NewService()
	Configure(service, backend, nil)
	got, err := service.CaptureURL(context.Background(), " https://example.com/a ", "blog")
	if err != nil {
		t.Fatal(err)
	}
	if !got.Duplicate || got.Item.ID != "ci_1" {
		t.Fatalf("capture = %+v", got)
	}
	if backend.capturedURL != "https://example.com/a" || backend.capturedType != domain.ContentBlog {
		t.Fatalf("backend = %q %q", backend.capturedURL, backend.capturedType)
	}
	for _, url := range []string{"", "   ", strings.Repeat("a", 4097)} {
		if _, err := service.CaptureURL(context.Background(), url, ""); err == nil || !strings.HasPrefix(err.Error(), "invalid_request:") {
			t.Fatalf("url %q err = %v", url[:min(len(url), 8)], err)
		}
	}
	if _, err := service.CaptureURL(context.Background(), "https://example.com", "video"); err == nil || !strings.HasPrefix(err.Error(), "invalid_request:") {
		t.Fatalf("type err = %v", err)
	}
	if _, err := service.ListLibrary(context.Background(), "", "video", ""); err == nil || !strings.HasPrefix(err.Error(), "invalid_request:") {
		t.Fatalf("library type err = %v", err)
	}
	if _, err := service.ListInbox(context.Background(), strings.Repeat("x", 600)); err == nil || !strings.HasPrefix(err.Error(), "invalid_request:") {
		t.Fatalf("cursor err = %v", err)
	}
	if _, err := service.GetItem(context.Background(), ""); err == nil || !strings.HasPrefix(err.Error(), "invalid_request:") {
		t.Fatalf("id err = %v", err)
	}
	if _, err := service.GetItem(context.Background(), "has space"); err == nil || !strings.HasPrefix(err.Error(), "invalid_request:") {
		t.Fatalf("id space err = %v", err)
	}
}

func TestServiceStatesAndErrors(t *testing.T) {
	service := NewService()
	if _, err := service.ListInbox(context.Background(), ""); err == nil || !strings.HasPrefix(err.Error(), "not_ready:") {
		t.Fatalf("not ready err = %v", err)
	}
	Configure(service, nil, errors.New("database is locked"))
	if _, err := service.ListInbox(context.Background(), ""); err == nil || !strings.HasPrefix(err.Error(), "startup_failed:") {
		t.Fatalf("startup err = %v", err)
	}
	Configure(service, &fakeBackend{err: store.ErrNotFound}, nil)
	if _, err := service.GetItem(context.Background(), "ci_missing"); err == nil || !strings.HasPrefix(err.Error(), "not_found:") {
		t.Fatalf("not found err = %v", err)
	}
	Configure(service, &fakeBackend{err: domain.ErrState}, nil)
	if _, err := service.RetryExtraction(context.Background(), "ci_1"); err == nil || !strings.HasPrefix(err.Error(), "conflict:") {
		t.Fatalf("state err = %v", err)
	}
}

func TestImportPDFPathValidation(t *testing.T) {
	backend := &fakeBackend{outcome: app.CaptureOutcome{Item: succeededView()}}
	service := NewService()
	Configure(service, backend, nil)
	got, err := service.ImportPDFPath(context.Background(), "/tmp/paper.pdf", "paper")
	if err != nil {
		t.Fatal(err)
	}
	if got.Item.ID != "ci_1" || backend.importPath != "/tmp/paper.pdf" {
		t.Fatalf("import = %+v path=%q", got, backend.importPath)
	}
	if _, err := service.ImportPDFPath(context.Background(), "", ""); err == nil || !strings.HasPrefix(err.Error(), "invalid_request:") {
		t.Fatalf("blank path err = %v", err)
	}
}

func TestDTOSerializesStableFieldNames(t *testing.T) {
	raw, err := json.Marshal(item(succeededView()))
	if err != nil {
		t.Fatal(err)
	}
	text := string(raw)
	for _, want := range []string{`"id"`, `"type"`, `"title"`, `"canonicalUrl"`, `"extractionState"`, `"readingMinutes"`, `"acquiredAt"`, `"readable"`, `"canRetry"`} {
		if !strings.Contains(text, want) {
			t.Fatalf("JSON %s is missing %s", text, want)
		}
	}
}
