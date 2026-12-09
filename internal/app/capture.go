// Package app composes capture, extraction, and the reader use cases.
package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/blob"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/ingest"
	"github.com/Wade11s/Max/internal/store"
)

const (
	DatabaseName = "reader.db"
	BlobDirName  = "blobs"
	ReaderPage   = 30
)

// Reader owns the local database, blobs, extraction workers, and the Agent
// supervisor.
type Reader struct {
	dir      string
	store    *store.Store
	blobs    *blob.Store
	fetcher  *ingest.Fetcher
	now      func() time.Time
	capture  sync.Mutex
	queue    chan domain.VersionID
	cancel   context.CancelFunc
	workers  sync.WaitGroup
	startOne sync.Once
	closeOne sync.Once

	agentCfg     AgentConfig
	agentRunners map[domain.AgentID]agent.Runner
	agentWake    chan struct{}
	agentCancel  context.CancelFunc
	agentWorkers sync.WaitGroup
	agentMu      sync.Mutex
	agentCancels map[domain.TaskID]context.CancelFunc
	agentStreams map[domain.TaskID]*strings.Builder
}

// CaptureOutcome is one capture result and whether it matched an existing item.
type CaptureOutcome struct {
	Item      ItemView
	Duplicate bool
}

func Open(ctx context.Context, dir string) (*Reader, error) {
	if strings.TrimSpace(dir) == "" {
		return nil, fmt.Errorf("%w: data directory is empty", domain.ErrInvalid)
	}
	dir = filepath.Clean(dir)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("reader: create data directory: %w", err)
	}
	opened, err := store.Open(ctx, filepath.Join(dir, DatabaseName))
	if err != nil {
		return nil, fmt.Errorf("reader: open store: %w", err)
	}
	blobs, err := blob.New(filepath.Join(dir, BlobDirName))
	if err != nil {
		opened.Close()
		return nil, fmt.Errorf("reader: open blobs: %w", err)
	}
	agentCfg, err := LoadAgentConfig()
	if err != nil {
		opened.Close()
		return nil, fmt.Errorf("reader: agent config: %w", err)
	}
	runners, err := agentCfg.Runners(filepath.Join(dir, AgentWorkDirName))
	if err != nil {
		opened.Close()
		return nil, fmt.Errorf("reader: agent runner: %w", err)
	}
	return &Reader{
		dir:          dir,
		store:        opened,
		blobs:        blobs,
		fetcher:      ingest.NewFetcher(),
		now:          func() time.Time { return time.Now().UTC() },
		queue:        make(chan domain.VersionID, 1024),
		agentCfg:     agentCfg,
		agentRunners: runners,
		agentWake:    make(chan struct{}, 1),
		agentCancels: map[domain.TaskID]context.CancelFunc{},
		agentStreams: map[domain.TaskID]*strings.Builder{},
	}, nil
}

func (r *Reader) Dir() string { return r.dir }

// StartupReport records work that startup performed for the evidence log.
type StartupReport struct {
	InterruptedTasks int64
	RemovedBlobs     int
	RemovedTemps     int
	Requeued         int
	ResumedTasks     int
}

// Start reconciles state, starts the extraction worker, and requeues pending
// versions. It must run after App.WhenReady, never during client generation.
func (r *Reader) Start(ctx context.Context) (StartupReport, error) {
	var report StartupReport
	if r.store == nil {
		return report, errors.New("reader: store is closed")
	}
	now := r.now()
	reconcile, err := r.store.Reconcile(ctx, now)
	if err != nil {
		return report, fmt.Errorf("reader: reconcile tasks: %w", err)
	}
	report.InterruptedTasks = reconcile.Interrupted

	removedTemps, err := r.blobs.CleanupAllTemps()
	if err != nil {
		return report, fmt.Errorf("reader: clean temporary blobs: %w", err)
	}
	report.RemovedTemps = removedTemps

	keep := map[string]bool{}
	cursor := ""
	for {
		page, err := r.store.BlobHashes(ctx, store.Page{Size: store.MaxPageSize, Cursor: cursor})
		if err != nil {
			return report, fmt.Errorf("reader: list blob hashes: %w", err)
		}
		for _, hash := range page.Hashes {
			keep[hash] = true
		}
		if !page.Page.HasMore {
			break
		}
		cursor = page.Page.NextCursor
	}
	removedBlobs, err := r.blobs.Reconcile(ctx, func(hash string) bool { return keep[hash] })
	if err != nil {
		return report, fmt.Errorf("reader: reconcile blobs: %w", err)
	}
	report.RemovedBlobs = removedBlobs

	pending, err := r.pendingVersions(ctx)
	if err != nil {
		return report, err
	}

	workerCtx, cancel := context.WithCancel(ctx)
	r.cancel = cancel
	r.startOne.Do(func() {
		r.workers.Add(1)
		go r.work(workerCtx)
	})
	for _, id := range pending {
		if r.enqueue(id) {
			report.Requeued++
		}
	}

	queued, err := r.store.QueuedTasks(ctx)
	if err != nil {
		return report, fmt.Errorf("reader: list queued Agent tasks: %w", err)
	}
	agentCtx, cancelAgent := context.WithCancel(ctx)
	r.agentCancel = cancelAgent
	r.agentWorkers.Add(1)
	go r.agentWork(agentCtx)
	report.ResumedTasks = len(queued)
	r.signalAgentWork()
	return report, nil
}

func (r *Reader) pendingVersions(ctx context.Context) ([]domain.VersionID, error) {
	var ids []domain.VersionID
	cursor := ""
	for {
		page, err := r.store.PendingVersions(ctx, store.Page{Size: store.MaxPageSize, Cursor: cursor})
		if err != nil {
			return nil, fmt.Errorf("reader: list pending versions: %w", err)
		}
		for _, version := range page.Versions {
			ids = append(ids, version.ID)
		}
		if !page.Page.HasMore {
			return ids, nil
		}
		cursor = page.Page.NextCursor
	}
}

func (r *Reader) Close() error {
	var err error
	r.closeOne.Do(func() {
		if r.cancel != nil {
			r.cancel()
		}
		if r.agentCancel != nil {
			r.agentCancel()
		}
		r.workers.Wait()
		r.agentWorkers.Wait()
		if r.store != nil {
			err = r.store.Close()
			r.store = nil
		}
	})
	return err
}

func (r *Reader) enqueue(id domain.VersionID) bool {
	select {
	case r.queue <- id:
		return true
	default:
		return false
	}
}

func (r *Reader) work(ctx context.Context) {
	defer r.workers.Done()
	for {
		select {
		case <-ctx.Done():
			return
		case id := <-r.queue:
			r.processVersion(ctx, id)
		}
	}
}

// ItemView joins the canonical item with its latest attempt and the version
// that Reader can display.
type ItemView struct {
	Item      domain.ContentItem
	Version   domain.ContentVersion
	Readable  *domain.ContentVersion
	Relations domain.RelationCounts
}

type ItemPage struct {
	Items []ItemView
	Page  store.PageInfo
}

type ReadView struct {
	Item      ItemView
	Blocks    []domain.TextBlock
	BlockText []string
	Page      store.PageInfo
}

func (r *Reader) ListInbox(ctx context.Context, cursor string) (ItemPage, error) {
	return r.listItems(ctx, store.ContentQuery{
		Page:     store.Page{Size: ReaderPage, Cursor: cursor},
		Archived: boolPtr(false),
		Inbox:    true,
	})
}

func (r *Reader) ListLibrary(ctx context.Context, cursor, contentType, readingState string) (ItemPage, error) {
	query := store.ContentQuery{
		Page:     store.Page{Size: ReaderPage, Cursor: cursor},
		Archived: boolPtr(false),
	}
	if contentType != "" {
		t := domain.ContentType(contentType)
		if !t.Valid() {
			return ItemPage{}, fmt.Errorf("%w: content type %q", domain.ErrInvalid, contentType)
		}
		query.Type = &t
	}
	if readingState != "" {
		s := domain.ReadingState(readingState)
		if !s.Valid() {
			return ItemPage{}, fmt.Errorf("%w: reading state %q", domain.ErrInvalid, readingState)
		}
		query.State = &s
	}
	return r.listItems(ctx, query)
}

func (r *Reader) listItems(ctx context.Context, query store.ContentQuery) (ItemPage, error) {
	page, err := r.store.ListContent(ctx, query)
	if err != nil {
		return ItemPage{}, err
	}
	out := ItemPage{Items: make([]ItemView, 0, len(page.Items)), Page: page.Page}
	resources := make([]domain.ResourceID, 0, len(page.Items))
	for _, item := range page.Items {
		resources = append(resources, domain.ResourceID(item.ID))
	}
	counts, err := r.store.RelationCounts(ctx, resources)
	if err != nil {
		return ItemPage{}, err
	}
	for _, item := range page.Items {
		view, err := r.view(ctx, item.ID)
		if err != nil {
			return ItemPage{}, err
		}
		view.Relations = counts[domain.ResourceID(item.ID)]
		out.Items = append(out.Items, view)
	}
	return out, nil
}

func (r *Reader) GetItem(ctx context.Context, id domain.ContentID) (ItemView, error) {
	view, err := r.view(ctx, id)
	if err != nil {
		return ItemView{}, err
	}
	counts, err := r.store.RelationCounts(ctx, []domain.ResourceID{domain.ResourceID(id)})
	if err != nil {
		return ItemView{}, err
	}
	view.Relations = counts[domain.ResourceID(id)]
	return view, nil
}

// view reads the version before the item so a succeeded version never pairs
// with metadata its extraction has not promoted yet.
func (r *Reader) view(ctx context.Context, id domain.ContentID) (ItemView, error) {
	latest, err := r.latestVersion(ctx, id)
	if err != nil {
		return ItemView{}, err
	}
	item, err := r.store.GetContent(ctx, id)
	if err != nil {
		return ItemView{}, err
	}
	view := ItemView{Item: item, Version: latest}
	if item.CurrentVersion != "" {
		if item.CurrentVersion == latest.ID {
			if latest.State == domain.ExtractionSucceeded {
				readable := latest
				view.Readable = &readable
			}
		} else {
			current, err := r.store.GetVersion(ctx, item.CurrentVersion)
			if err != nil {
				return ItemView{}, err
			}
			if current.State == domain.ExtractionSucceeded {
				view.Readable = &current
			}
		}
	}
	return view, nil
}

func (r *Reader) latestVersion(ctx context.Context, id domain.ContentID) (domain.ContentVersion, error) {
	page, err := r.store.ListVersions(ctx, id, store.Page{Size: 1})
	if err != nil {
		return domain.ContentVersion{}, err
	}
	if len(page.Versions) == 0 {
		return domain.ContentVersion{}, nil
	}
	return page.Versions[0], nil
}

// ReadItem returns a bounded page of normalized blocks for the readable
// version. A pending or failed item returns no knowledge.
func (r *Reader) ReadItem(ctx context.Context, id domain.ContentID, cursor string) (ReadView, error) {
	view, err := r.GetItem(ctx, id)
	if err != nil {
		return ReadView{}, err
	}
	out := ReadView{Item: view}
	if view.Readable == nil {
		return out, nil
	}
	blocks, err := r.store.ListBlocks(ctx, view.Readable.ID, store.Page{Size: ReaderPage, Cursor: cursor})
	if err != nil {
		return ReadView{}, err
	}
	if len(blocks.Blocks) == 0 {
		return out, nil
	}
	data, err := r.blobs.ReadFile(view.Readable.Normalized.Hash)
	if err != nil {
		return ReadView{}, fmt.Errorf("reader: read normalized text: %w", err)
	}
	runes := []rune(string(data))
	out.Page = blocks.Page
	out.Blocks = blocks.Blocks
	out.BlockText = make([]string, len(blocks.Blocks))
	for i, block := range blocks.Blocks {
		if block.StartChar < 0 || block.EndChar > len(runes) || block.EndChar <= block.StartChar {
			return ReadView{}, fmt.Errorf("reader: block %s is outside the normalized text", block.ID)
		}
		out.BlockText[i] = string(runes[block.StartChar:block.EndChar])
	}
	return out, nil
}

// CaptureURL adds one URL to the library. A canonical URL, a verified alias,
// or the same original bytes return the existing item unchanged.
func (r *Reader) CaptureURL(ctx context.Context, rawURL string, contentType domain.ContentType) (CaptureOutcome, error) {
	if contentType != "" && !contentType.Valid() {
		return CaptureOutcome{}, fmt.Errorf("%w: content type %q", domain.ErrInvalid, contentType)
	}
	canonical, err := ingest.Canonicalize(rawURL)
	if err != nil {
		return CaptureOutcome{}, err
	}
	if contentType == "" {
		contentType = canonical.Type
	}

	r.capture.Lock()
	defer r.capture.Unlock()

	if id, ok, err := r.findDuplicate(ctx, canonical); err != nil {
		return CaptureOutcome{}, err
	} else if ok {
		return r.duplicate(ctx, id)
	}

	fetched, fetchErr := r.fetcher.Fetch(ctx, canonical.FetchURL)
	if fetchErr != nil {
		item, err := r.failedURLItem(ctx, canonical, contentType, fetchErr)
		if err != nil {
			return CaptureOutcome{}, err
		}
		return r.outcome(ctx, item.ID, false)
	}

	finalCanonical, err := ingest.Canonicalize(fetched.FinalURL)
	if err != nil {
		finalCanonical = canonical
	}
	aliases := unique(append(append([]string{rawURL}, canonical.Aliases...), finalCanonical.Aliases...)...)
	if finalCanonical.URL != canonical.URL {
		if id, ok, err := r.findDuplicate(ctx, finalCanonical); err != nil {
			return CaptureOutcome{}, err
		} else if ok {
			return r.duplicate(ctx, id)
		}
	}
	if contentType == "" {
		contentType = finalCanonical.Type
	}

	original, err := r.blobs.PutBytes(ctx, fetched.Body)
	if err != nil {
		return CaptureOutcome{}, fmt.Errorf("reader: store original: %w", err)
	}
	if id, ok, err := r.store.FindContentByOriginalHash(ctx, original.Hash); err != nil {
		return CaptureOutcome{}, err
	} else if ok {
		return r.duplicate(ctx, id)
	}
	media, mediaErr := ingest.DetectMedia(fetched)
	if mediaErr != nil {
		item, err := r.createItem(ctx, finalCanonical.URL, contentType, titleForURL(finalCanonical.URL), finalCanonical.Source)
		if err != nil {
			return CaptureOutcome{}, err
		}
		ref := domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: mediaTypeFor(fetched)}
		if err := r.failWithOriginal(ctx, item.ID, ref, aliases, fetched.FinalURL, mediaErr); err != nil {
			return CaptureOutcome{}, err
		}
		return r.outcome(ctx, item.ID, false)
	}

	originalRef := domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: mediaTypeFor(fetched)}
	item, err := r.createItem(ctx, finalCanonical.URL, contentType, titleForURL(finalCanonical.URL), finalCanonical.Source)
	if err != nil {
		return CaptureOutcome{}, err
	}
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  originalRef,
		Parser:    parserFor(media),
		Sanitizer: ingest.SanitizerID,
		Retrieval: retrievalJSON(retrievalInfo{
			Capture: "url", FinalURL: finalCanonical.URL, MediaType: fetched.ContentType, FetchURL: fetched.FinalURL,
		}),
		SourceAliases: aliases,
		Now:           r.now(),
	})
	if err != nil {
		return CaptureOutcome{}, err
	}
	r.enqueue(version.ID)
	return r.outcome(ctx, item.ID, false)
}

func (r *Reader) findDuplicate(ctx context.Context, canonical ingest.Canonical) (domain.ContentID, bool, error) {
	if id, ok, err := r.store.FindContentByCanonicalURL(ctx, canonical.URL); err != nil || ok {
		return id, ok, err
	}
	for _, alias := range canonical.Aliases {
		if id, ok, err := r.store.FindContentByAlias(ctx, alias); err != nil || ok {
			return id, ok, err
		}
	}
	return "", false, nil
}

func (r *Reader) duplicate(ctx context.Context, id domain.ContentID) (CaptureOutcome, error) {
	view, err := r.GetItem(ctx, id)
	if err != nil {
		return CaptureOutcome{}, err
	}
	return CaptureOutcome{Item: view, Duplicate: true}, nil
}

func (r *Reader) outcome(ctx context.Context, id domain.ContentID, duplicate bool) (CaptureOutcome, error) {
	view, err := r.GetItem(ctx, id)
	if err != nil {
		return CaptureOutcome{}, err
	}
	return CaptureOutcome{Item: view, Duplicate: duplicate}, nil
}

func (r *Reader) createItem(ctx context.Context, canonicalURL string, contentType domain.ContentType, title, source string) (domain.ContentItem, error) {
	now := r.now()
	return r.store.CreateContent(ctx, store.CreateContentInput{
		Type:         contentType,
		Title:        title,
		Source:       source,
		CanonicalURL: canonicalURL,
		AcquiredAt:   now,
		Now:          now,
	})
}

func (r *Reader) failedURLItem(ctx context.Context, canonical ingest.Canonical, contentType domain.ContentType, failure error) (domain.ContentItem, error) {
	item, err := r.createItem(ctx, canonical.URL, contentType, titleForURL(canonical.URL), canonical.Source)
	if err != nil {
		return domain.ContentItem{}, err
	}
	code, message := failureDetail(failure)
	if _, err := r.store.CreateFailedVersion(ctx, store.CreateFailedVersionInput{
		ContentID: item.ID,
		Code:      code,
		Message:   message,
		Parser:    "none",
		Sanitizer: ingest.SanitizerID,
		Retrieval: retrievalJSON(retrievalInfo{
			Capture: "url", FinalURL: canonical.URL, FetchURL: canonical.FetchURL,
		}),
		SourceAliases: canonical.Aliases,
		Now:           r.now(),
	}); err != nil {
		return domain.ContentItem{}, err
	}
	return item, nil
}

func (r *Reader) failWithOriginal(ctx context.Context, id domain.ContentID, original domain.BlobRef, aliases []string, fetchURL string, failure error) error {
	now := r.now()
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID:     id,
		Original:      original,
		Parser:        "none",
		Sanitizer:     ingest.SanitizerID,
		Retrieval:     retrievalJSON(retrievalInfo{Capture: "url", MediaType: original.MediaType, FetchURL: fetchURL}),
		SourceAliases: aliases,
		Now:           now,
	})
	if err != nil {
		return err
	}
	code, message := failureDetail(failure)
	return r.store.FailVersion(ctx, store.FailVersionInput{
		VersionID: version.ID, Code: code, Message: message, Now: r.now(),
	})
}

// ImportPDF stores one local PDF chosen by the native file dialog. The bytes
// are read by Go; they never cross the IPC boundary.
func (r *Reader) ImportPDF(ctx context.Context, path string, contentType domain.ContentType) (CaptureOutcome, error) {
	if contentType != "" && !contentType.Valid() {
		return CaptureOutcome{}, fmt.Errorf("%w: content type %q", domain.ErrInvalid, contentType)
	}
	abs, err := filepath.Abs(strings.TrimSpace(path))
	if err != nil || path == "" {
		return CaptureOutcome{}, fmt.Errorf("%w: PDF path is invalid", domain.ErrInvalid)
	}
	if !strings.EqualFold(filepath.Ext(abs), ".pdf") {
		return CaptureOutcome{}, fmt.Errorf("%w: %s is not a PDF", domain.ErrInvalid, filepath.Base(abs))
	}
	info, err := os.Stat(abs)
	if err != nil {
		return CaptureOutcome{}, fmt.Errorf("%w: %v", domain.ErrInvalid, err)
	}
	if info.IsDir() {
		return CaptureOutcome{}, fmt.Errorf("%w: %s is a directory", domain.ErrInvalid, filepath.Base(abs))
	}
	if info.Size() > ingest.MaxDownloadBytes {
		return CaptureOutcome{}, fmt.Errorf("%w: the PDF is larger than %d MiB", domain.ErrInvalid, ingest.MaxDownloadBytes>>20)
	}
	body, err := os.ReadFile(abs)
	if err != nil {
		return CaptureOutcome{}, fmt.Errorf("%w: reading the PDF failed: %v", domain.ErrInvalid, err)
	}
	sum := sha256.Sum256(body)
	hash := hex.EncodeToString(sum[:])

	r.capture.Lock()
	defer r.capture.Unlock()
	canonical := "file://" + filepath.ToSlash(abs)
	if id, ok, err := r.store.FindContentByCanonicalURL(ctx, canonical); err != nil {
		return CaptureOutcome{}, err
	} else if ok {
		return r.duplicate(ctx, id)
	}
	if id, ok, err := r.store.FindContentByOriginalHash(ctx, hash); err != nil {
		return CaptureOutcome{}, err
	} else if ok {
		return r.duplicate(ctx, id)
	}
	if contentType == "" {
		contentType = pdfType(filepath.Base(abs))
	}
	original, err := r.blobs.PutBytes(ctx, body)
	if err != nil {
		return CaptureOutcome{}, fmt.Errorf("reader: store PDF: %w", err)
	}
	title := strings.TrimSuffix(filepath.Base(abs), filepath.Ext(abs))
	item, err := r.createItem(ctx, canonical, contentType, title, "PDF file")
	if err != nil {
		return CaptureOutcome{}, err
	}
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: "application/pdf"},
		Parser:    ingest.PDFParserID,
		Sanitizer: ingest.SanitizerID,
		Retrieval: retrievalJSON(retrievalInfo{Capture: "file", MediaType: "application/pdf"}),
		Now:       r.now(),
	})
	if err != nil {
		return CaptureOutcome{}, err
	}
	r.enqueue(version.ID)
	return r.outcome(ctx, item.ID, false)
}

// RetryExtraction creates a new immutable attempt. URL captures re-fetch;
// file captures re-extract the stored original.
func (r *Reader) RetryExtraction(ctx context.Context, id domain.ContentID) (ItemView, error) {
	item, err := r.store.GetContent(ctx, id)
	if err != nil {
		return ItemView{}, err
	}
	latest, err := r.latestVersion(ctx, id)
	if err != nil {
		return ItemView{}, err
	}
	if latest.State == domain.ExtractionPending || latest.State == domain.ExtractionSucceeded {
		return r.GetItem(ctx, id)
	}
	if latest.FailureCode == "" && latest.Original.IsZero() {
		return ItemView{}, fmt.Errorf("%w: the failed attempt has no original to retry", domain.ErrState)
	}
	aliases := []string{item.CanonicalURL}
	if page, err := r.store.ListVersionAliases(ctx, latest.ID, store.Page{Size: store.MaxPageSize}); err == nil {
		aliases = append(aliases, page.Aliases...)
	}
	info := parseRetrieval(latest.Retrieval)

	if info.Capture == "url" && item.CanonicalURL != "" {
		return r.retryURL(ctx, item, info, aliases)
	}
	if latest.Original.IsZero() {
		return ItemView{}, fmt.Errorf("%w: the failed attempt has no original to retry", domain.ErrState)
	}
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID:     item.ID,
		Original:      latest.Original,
		Parser:        latest.Parser,
		Sanitizer:     latest.Sanitizer,
		Retrieval:     latest.Retrieval,
		SourceAliases: aliases,
		Now:           r.now(),
	})
	if err != nil {
		return ItemView{}, err
	}
	r.enqueue(version.ID)
	return r.GetItem(ctx, id)
}

// retryURL re-reads the address the failed attempt requested. A PDF capture
// retries its PDF address, never the canonical page, and the new version
// records the parser that will run.
func (r *Reader) retryURL(ctx context.Context, item domain.ContentItem, info retrievalInfo, aliases []string) (ItemView, error) {
	source := info.FetchURL
	if source == "" {
		source = item.CanonicalURL
	}
	fetched, fetchErr := r.fetcher.Fetch(ctx, source)
	if fetchErr != nil {
		code, message := failureDetail(fetchErr)
		if _, err := r.store.CreateFailedVersion(ctx, store.CreateFailedVersionInput{
			ContentID:     item.ID,
			Code:          code,
			Message:       message,
			Parser:        "none",
			Sanitizer:     ingest.SanitizerID,
			Retrieval:     retrievalJSON(retrievalInfo{Capture: "url", FinalURL: item.CanonicalURL, FetchURL: source}),
			SourceAliases: aliases,
			Now:           r.now(),
		}); err != nil {
			return ItemView{}, err
		}
		return r.GetItem(ctx, item.ID)
	}
	original, err := r.blobs.PutBytes(ctx, fetched.Body)
	if err != nil {
		return ItemView{}, err
	}
	ref := domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: mediaTypeFor(fetched)}
	media, mediaErr := ingest.DetectMedia(fetched)
	if mediaErr != nil {
		if err := r.failWithOriginal(ctx, item.ID, ref, aliases, fetched.FinalURL, mediaErr); err != nil {
			return ItemView{}, err
		}
		return r.GetItem(ctx, item.ID)
	}
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  ref,
		Parser:    parserFor(media),
		Sanitizer: ingest.SanitizerID,
		Retrieval: retrievalJSON(retrievalInfo{
			Capture: "url", FinalURL: fetched.FinalURL, MediaType: fetched.ContentType, FetchURL: fetched.FinalURL,
		}),
		SourceAliases: aliases,
		Now:           r.now(),
	})
	if err != nil {
		return ItemView{}, err
	}
	r.enqueue(version.ID)
	return r.GetItem(ctx, item.ID)
}

func (r *Reader) processVersion(ctx context.Context, id domain.VersionID) {
	version, err := r.store.GetVersion(ctx, id)
	if err != nil || version.State != domain.ExtractionPending {
		return
	}
	item, err := r.store.GetContent(ctx, version.ContentID)
	if err != nil {
		r.failVersion(ctx, id, "content_missing", "the captured item no longer exists")
		return
	}
	func() {
		defer func() {
			if recovered := recover(); recovered != nil {
				r.failVersion(ctx, id, "extraction_panicked", fmt.Sprintf("extraction stopped unexpectedly: %v", recovered))
			}
		}()
		data, err := r.blobs.ReadFile(version.Original.Hash)
		if err != nil {
			r.failVersion(ctx, id, "original_missing", "the original file is missing")
			return
		}
		now := r.now()
		info := parseRetrieval(version.Retrieval)
		var doc ingest.Document
		var extractErr error
		if version.Original.MediaType == "application/pdf" || strings.HasPrefix(version.Parser, "pdfium") || strings.HasPrefix(version.Parser, "pending") && looksLikePDF(data) {
			doc, extractErr = ingest.ExtractPDF(ctx, data, item.Type, info.FinalURL, now)
		} else {
			finalURL := info.FinalURL
			if finalURL == "" {
				finalURL = item.CanonicalURL
			}
			doc, extractErr = ingest.ExtractHTML(data, finalURL, item.Type, now)
		}
		if extractErr != nil {
			if ctx.Err() != nil && errors.Is(extractErr, context.Canceled) {
				return
			}
			code, message := failureDetail(extractErr)
			r.failVersion(ctx, id, code, message)
			return
		}
		normalized, err := r.blobs.PutBytes(ctx, []byte(doc.Text))
		if err != nil {
			r.failVersion(ctx, id, "storage_failed", err.Error())
			return
		}
		blocks, chunks := domainBlocks(version, doc)
		title, author, source := item.Title, item.Author, item.Source
		if doc.Title != "" {
			title = doc.Title
		}
		if doc.Author != "" {
			author = doc.Author
		}
		if doc.Source != "" {
			source = doc.Source
		}
		if err := r.store.FinalizeVersion(ctx, store.FinalizeVersionInput{
			VersionID:  version.ID,
			Normalized: domain.BlobRef{Hash: normalized.Hash, Size: normalized.Size, MediaType: "text/plain"},
			Blocks:     blocks,
			Chunks:     chunks,
			Title:      title,
			Author:     author,
			Source:     source,
			Now:        now,
		}); err != nil {
			r.failVersion(ctx, id, "finalize_failed", err.Error())
			return
		}
	}()
}

func (r *Reader) failVersion(ctx context.Context, id domain.VersionID, code, message string) {
	if ctx.Err() != nil {
		return
	}
	_ = r.store.FailVersion(ctx, store.FailVersionInput{
		VersionID: id, Code: code, Message: message, Now: r.now(),
	})
}

func domainBlocks(version domain.ContentVersion, doc ingest.Document) ([]domain.TextBlock, []domain.TextChunk) {
	blocks := make([]domain.TextBlock, 0, len(doc.Blocks))
	chunks := make([]domain.TextChunk, 0, len(doc.Blocks))
	for _, block := range doc.Blocks {
		mapped := domain.TextBlock{
			ID:        domain.NewBlockID(),
			ContentID: version.ContentID,
			VersionID: version.ID,
			Index:     block.Index,
			StartChar: block.StartChar,
			EndChar:   block.EndChar,
			Page:      block.Page,
			Anchor:    block.Anchor,
			Kind:      domain.BlockKind(block.Kind),
		}
		blocks = append(blocks, mapped)
		chunks = append(chunks, domain.BuildChunks(mapped, block.Text)...)
	}
	return blocks, chunks
}

// retrievalInfo is the capture metadata each version owns. FetchURL is the
// address the attempt actually requested, so a retry can return to the same
// bytes while the item's canonical URL stays its identity.
type retrievalInfo struct {
	Capture   string `json:"capture"`
	FinalURL  string `json:"final_url"`
	MediaType string `json:"content_type"`
	FetchURL  string `json:"fetch_url,omitempty"`
}

func retrievalJSON(info retrievalInfo) string {
	data, _ := json.Marshal(info)
	return string(data)
}

func parseRetrieval(raw string) retrievalInfo {
	var info retrievalInfo
	_ = json.Unmarshal([]byte(raw), &info)
	return info
}

func failureDetail(err error) (string, string) {
	var failure *ingest.Failure
	if errors.As(err, &failure) {
		return failure.Code, failure.Message
	}
	var fetchErr *ingest.FetchError
	if errors.As(err, &fetchErr) {
		return fetchErr.Code, fetchErr.Message
	}
	if errors.Is(err, context.Canceled) {
		return "timeout", "capture was cancelled"
	}
	return "extraction_failed", err.Error()
}

func mediaTypeFor(fetched ingest.Fetched) string {
	if kind, err := ingest.DetectMedia(fetched); err == nil && kind == ingest.MediaPDF {
		return "application/pdf"
	}
	return "text/html"
}

func parserFor(media ingest.MediaKind) string {
	if media == ingest.MediaPDF {
		return ingest.PDFParserID
	}
	return ingest.HTMLParserID
}

func titleForURL(raw string) string {
	canonical, err := ingest.Canonicalize(raw)
	if err != nil {
		return raw
	}
	path := strings.TrimSuffix(canonical.URL, "/")
	if i := strings.LastIndex(path, "/"); i >= 0 && i < len(path)-1 {
		return path[i+1:]
	}
	return canonical.Source
}

func pdfType(name string) domain.ContentType {
	lower := strings.ToLower(name)
	if strings.Contains(lower, "report") || strings.Contains(lower, "spec") {
		return domain.ContentTechReport
	}
	return domain.ContentPaper
}

func looksLikePDF(data []byte) bool {
	return len(data) >= 4 && string(data[:4]) == "%PDF"
}

func boolPtr(v bool) *bool { return &v }

func unique(values ...string) []string {
	seen := make(map[string]bool, len(values))
	out := make([]string, 0, len(values))
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}
