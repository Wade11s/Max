// Package ipc exposes typed use cases to the MyGo page.
package ipc

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
	"github.com/egoist/mygo"
)

const maxCursorLength = 512

// Backend is the app use case surface the service renders.
type Backend interface {
	ListInbox(context.Context, string) (app.ItemPage, error)
	ListLibrary(context.Context, string, string, string) (app.ItemPage, error)
	GetItem(context.Context, domain.ContentID) (app.ItemView, error)
	ReadItem(context.Context, domain.ContentID, string) (app.ReadView, error)
	CaptureURL(context.Context, string, domain.ContentType) (app.CaptureOutcome, error)
	ImportPDF(context.Context, string, domain.ContentType) (app.CaptureOutcome, error)
	RetryExtraction(context.Context, domain.ContentID) (app.ItemView, error)
}

// Service is bound to the page as ReaderService.
type Service struct {
	mu      sync.RWMutex
	backend Backend
	initErr error
}

func NewService() *Service { return &Service{} }

// Configure attaches the started reader or the startup failure to a bound
// service. It is a package function so the page cannot call it.
func Configure(service *Service, backend Backend, err error) {
	service.mu.Lock()
	defer service.mu.Unlock()
	service.backend = backend
	service.initErr = err
}

func (s *Service) use() (Backend, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.initErr != nil {
		return nil, codeError("startup_failed", s.initErr.Error())
	}
	if s.backend == nil {
		return nil, codeError("not_ready", "the reader is still opening its data")
	}
	return s.backend, nil
}

// Item is one canonical item as the page renders it.
type Item struct {
	ID                string `json:"id"`
	Type              string `json:"type"`
	Title             string `json:"title"`
	Author            string `json:"author"`
	Source            string `json:"source"`
	CanonicalURL      string `json:"canonicalUrl"`
	ReadingState      string `json:"readingState"`
	Completion        string `json:"completion"`
	ProgressBPS       int    `json:"progressBps"`
	Archived          bool   `json:"archived"`
	Shortlisted       bool   `json:"shortlisted"`
	ExtractionState   string `json:"extractionState"`
	FailureCode       string `json:"failureCode,omitempty"`
	FailureMessage    string `json:"failureMessage,omitempty"`
	Readable          bool   `json:"readable"`
	CanRetry          bool   `json:"canRetry"`
	ReadingMinutes    int    `json:"readingMinutes"`
	RelationPinned    int    `json:"relationPinned"`
	RelationSuggested int    `json:"relationSuggested"`
	AcquiredAt        string `json:"acquiredAt"`
	VersionID         string `json:"versionId"`
	VersionOrdinal    int    `json:"versionOrdinal"`
}

type ItemPage struct {
	Items      []Item `json:"items"`
	NextCursor string `json:"nextCursor,omitempty"`
	HasMore    bool   `json:"hasMore"`
}

type Block struct {
	ID        string `json:"id"`
	Anchor    string `json:"anchor"`
	Page      int    `json:"page,omitempty"`
	StartChar int    `json:"startChar"`
	EndChar   int    `json:"endChar"`
	Text      string `json:"text"`
	Kind      string `json:"kind"`
}

type ReaderPage struct {
	Item       Item    `json:"item"`
	Blocks     []Block `json:"blocks"`
	NextCursor string  `json:"nextCursor,omitempty"`
	HasMore    bool    `json:"hasMore"`
}

type CaptureResult struct {
	Canceled  bool `json:"canceled"`
	Duplicate bool `json:"duplicate"`
	Item      Item `json:"item"`
}

func (s *Service) ListInbox(ctx context.Context, cursor string) (ItemPage, error) {
	backend, err := s.use()
	if err != nil {
		return ItemPage{}, err
	}
	if err := validateCursor(cursor); err != nil {
		return ItemPage{}, err
	}
	page, err := backend.ListInbox(ctx, cursor)
	if err != nil {
		return ItemPage{}, mapError(err)
	}
	return itemPage(page), nil
}

func (s *Service) ListLibrary(ctx context.Context, cursor, contentType, readingState string) (ItemPage, error) {
	backend, err := s.use()
	if err != nil {
		return ItemPage{}, err
	}
	if err := validateCursor(cursor); err != nil {
		return ItemPage{}, err
	}
	if contentType != "" && !domain.ContentType(contentType).Valid() {
		return ItemPage{}, codeError("invalid_request", "unknown content type")
	}
	if readingState != "" && !domain.ReadingState(readingState).Valid() {
		return ItemPage{}, codeError("invalid_request", "unknown reading state")
	}
	page, err := backend.ListLibrary(ctx, cursor, contentType, readingState)
	if err != nil {
		return ItemPage{}, mapError(err)
	}
	return itemPage(page), nil
}

func (s *Service) GetItem(ctx context.Context, id string) (Item, error) {
	backend, err := s.use()
	if err != nil {
		return Item{}, err
	}
	contentID, err := validateID(id)
	if err != nil {
		return Item{}, err
	}
	view, err := backend.GetItem(ctx, contentID)
	if err != nil {
		return Item{}, mapError(err)
	}
	return item(view), nil
}

func (s *Service) ReadItem(ctx context.Context, id, cursor string) (ReaderPage, error) {
	backend, err := s.use()
	if err != nil {
		return ReaderPage{}, err
	}
	contentID, err := validateID(id)
	if err != nil {
		return ReaderPage{}, err
	}
	if err := validateCursor(cursor); err != nil {
		return ReaderPage{}, err
	}
	view, err := backend.ReadItem(ctx, contentID, cursor)
	if err != nil {
		return ReaderPage{}, mapError(err)
	}
	out := ReaderPage{Item: item(view.Item), Blocks: make([]Block, len(view.Blocks))}
	for i, block := range view.Blocks {
		text := ""
		if i < len(view.BlockText) {
			text = view.BlockText[i]
		}
		out.Blocks[i] = Block{ID: string(block.ID), Anchor: block.Anchor, Page: block.Page,
			StartChar: block.StartChar, EndChar: block.EndChar, Text: text, Kind: string(block.Kind)}
	}
	out.NextCursor = view.Page.NextCursor
	out.HasMore = view.Page.HasMore
	return out, nil
}

func (s *Service) CaptureURL(ctx context.Context, url, contentType string) (CaptureResult, error) {
	backend, err := s.use()
	if err != nil {
		return CaptureResult{}, err
	}
	url = strings.TrimSpace(url)
	if url == "" {
		return CaptureResult{}, codeError("invalid_request", "enter a URL to capture")
	}
	if len(url) > 4096 {
		return CaptureResult{}, codeError("invalid_request", "the URL is longer than 4096 characters")
	}
	kind, err := contentKind(contentType)
	if err != nil {
		return CaptureResult{}, err
	}
	outcome, err := backend.CaptureURL(ctx, url, kind)
	if err != nil {
		return CaptureResult{}, mapError(err)
	}
	return CaptureResult{Duplicate: outcome.Duplicate, Item: item(outcome.Item)}, nil
}

// ImportPDF opens the system file picker and reads the chosen file in Go.
func (s *Service) ImportPDF(ctx context.Context, contentType string) (CaptureResult, error) {
	backend, err := s.use()
	if err != nil {
		return CaptureResult{}, err
	}
	kind, err := contentKind(contentType)
	if err != nil {
		return CaptureResult{}, err
	}
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent:      mygo.CallerWindow(ctx),
		Title:       "Import a PDF",
		ButtonLabel: "Import",
		Message:     "Choose one local PDF.",
		Filters: []mygo.FileFilter{{
			Name:       "PDF documents",
			Extensions: []string{"pdf"},
			MIMETypes:  []string{"application/pdf"},
		}},
	})
	if err != nil {
		return CaptureResult{}, codeError("dialog_failed", err.Error())
	}
	if len(paths) == 0 {
		return CaptureResult{Canceled: true}, nil
	}
	outcome, err := backend.ImportPDF(ctx, paths[0], kind)
	if err != nil {
		return CaptureResult{}, mapError(err)
	}
	return CaptureResult{Duplicate: outcome.Duplicate, Item: item(outcome.Item)}, nil
}

func (s *Service) ImportPDFPath(ctx context.Context, path, contentType string) (CaptureResult, error) {
	backend, err := s.use()
	if err != nil {
		return CaptureResult{}, err
	}
	path = strings.TrimSpace(path)
	if path == "" || len(path) > 4096 || strings.ContainsRune(path, '\x00') {
		return CaptureResult{}, codeError("invalid_request", "the PDF path is invalid")
	}
	kind, err := contentKind(contentType)
	if err != nil {
		return CaptureResult{}, err
	}
	outcome, err := backend.ImportPDF(ctx, path, kind)
	if err != nil {
		return CaptureResult{}, mapError(err)
	}
	return CaptureResult{Duplicate: outcome.Duplicate, Item: item(outcome.Item)}, nil
}

func (s *Service) RetryExtraction(ctx context.Context, id string) (Item, error) {
	backend, err := s.use()
	if err != nil {
		return Item{}, err
	}
	contentID, err := validateID(id)
	if err != nil {
		return Item{}, err
	}
	view, err := backend.RetryExtraction(ctx, contentID)
	if err != nil {
		return Item{}, mapError(err)
	}
	return item(view), nil
}

func itemPage(page app.ItemPage) ItemPage {
	out := ItemPage{
		Items:      make([]Item, len(page.Items)),
		NextCursor: page.Page.NextCursor,
		HasMore:    page.Page.HasMore,
	}
	for i, view := range page.Items {
		out.Items[i] = item(view)
	}
	return out
}

func item(view app.ItemView) Item {
	version := view.Version
	out := Item{
		ID:                string(view.Item.ID),
		Type:              string(view.Item.Type),
		Title:             view.Item.Title,
		Author:            view.Item.Author,
		Source:            view.Item.Source,
		CanonicalURL:      view.Item.CanonicalURL,
		ReadingState:      string(view.Item.ReadingState),
		Completion:        string(view.Item.Completion),
		ProgressBPS:       view.Item.ProgressBPS,
		Archived:          view.Item.Archived(),
		Shortlisted:       view.Item.Shortlisted(),
		ExtractionState:   string(version.State),
		FailureCode:       version.FailureCode,
		FailureMessage:    version.FailureMessage,
		Readable:          view.Readable != nil,
		CanRetry:          version.State == domain.ExtractionFailed,
		ReadingMinutes:    0,
		RelationPinned:    view.Relations.Pinned,
		RelationSuggested: view.Relations.Suggested,
		AcquiredAt:        view.Item.AcquiredAt.UTC().Format(time.RFC3339),
		VersionID:         string(version.ID),
		VersionOrdinal:    version.Ordinal,
	}
	if version.State == "" {
		out.ExtractionState = string(domain.ExtractionFailed)
		out.CanRetry = false
		if view.Item.CurrentVersion == "" {
			out.FailureCode = "no_version"
			out.FailureMessage = "capture did not create an extraction attempt"
		}
	}
	if version.State == domain.ExtractionSucceeded {
		out.ReadingMinutes = readingMinutes(version)
	}
	return out
}

func readingMinutes(version domain.ContentVersion) int {
	return app.ReadingMinutes(version)
}

func contentKind(raw string) (domain.ContentType, error) {
	if raw == "" {
		return "", nil
	}
	kind := domain.ContentType(raw)
	if !kind.Valid() {
		return "", codeError("invalid_request", "choose Blog, X Post, Tech Report, or Paper")
	}
	return kind, nil
}

func validateCursor(cursor string) error {
	if len(cursor) > maxCursorLength {
		return codeError("invalid_request", "the page cursor is too long")
	}
	if strings.ContainsAny(cursor, " \t\n\r") {
		return codeError("invalid_request", "the page cursor is invalid")
	}
	return nil
}

func validateID(raw string) (domain.ContentID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", codeError("invalid_request", "an item id is required")
	}
	if len(raw) > 64 || strings.ContainsAny(raw, " \t\n\r") {
		return "", codeError("invalid_request", "the item id is invalid")
	}
	return domain.ContentID(raw), nil
}

func codeError(code, message string) error {
	return fmt.Errorf("%s: %s", code, message)
}

func mapError(err error) error {
	switch {
	case errors.Is(err, store.ErrNotFound):
		return codeError("not_found", "the item does not exist")
	case errors.Is(err, domain.ErrConfirmationRequired):
		return codeError("confirmation_required", "confirm this deletion before it runs")
	case errors.Is(err, domain.ErrInvalid):
		text := strings.TrimPrefix(err.Error(), "domain: invalid value: ")
		return codeError("invalid_request", text)
	case errors.Is(err, domain.ErrState), errors.Is(err, store.ErrConflict):
		return codeError("conflict", err.Error())
	default:
		return codeError("failed", err.Error())
	}
}
