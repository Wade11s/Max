package ipc

import (
	"context"
	"strings"
	"sync"
	"time"

	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

type ReadingBackend interface {
	ListLibraryFiltered(context.Context, string, string, string, string, string) (app.ItemPage, error)
	Today(context.Context) (app.TodayView, error)
	MoveTodayItem(context.Context, domain.ContentID, int) (app.TodayView, error)
	HideTodayItem(context.Context, domain.ContentID) (app.TodayView, error)
	UnhideTodayItem(context.Context, domain.ContentID) (app.TodayView, error)
	Review(context.Context) (app.ReviewView, error)
	SetStaleDays(context.Context, int) (app.ReviewView, error)
	Timeline(context.Context, string, int, string) (app.TimelineView, error)
	Insights(context.Context) (app.InsightsView, error)
	OpenItem(context.Context, domain.ContentID) (app.ItemView, error)
	RecordProgress(context.Context, domain.ContentID, int) (app.ItemView, error)
	FinishReading(context.Context, domain.ContentID, string) (app.ItemView, error)
	ReopenItem(context.Context, domain.ContentID) (app.ItemView, error)
	ArchiveItem(context.Context, domain.ContentID, bool) (app.ItemView, error)
	ShortlistItem(context.Context, domain.ContentID, bool) (app.ItemView, error)
	CreateNote(context.Context, domain.ContentID, string, string) (domain.Note, error)
	ListNotes(context.Context, domain.ContentID, string) (app.NoteListPage, error)
	ListNoteRevisions(context.Context, domain.NoteID, string) (store.NoteRevisionPage, error)
	EditNote(context.Context, domain.NoteID, int, string, string) (app.NoteEditResult, error)
	SaveSelection(context.Context, string, app.SelectionInput) (app.SelectionResult, error)
	CreateNoteFromSelection(context.Context, app.SelectionInput, string, string) (app.NoteView, app.SelectionResult, error)
	ListSelections(context.Context, domain.ContentID) (store.SelectionPage, error)
	ListRelations(context.Context, domain.ContentID) ([]app.RelationView, error)
	CreateRelation(context.Context, domain.ContentID, domain.ContentID, string, string, string) (domain.Relation, error)
	PinRelation(context.Context, domain.RelationID) (domain.Relation, error)
	DismissRelation(context.Context, domain.RelationID) (domain.RelationDismissal, error)
	DismissRecommendation(context.Context, domain.RecommendationID) (domain.ReadingRecommendation, error)
	ListTags(context.Context) ([]app.TagView, error)
	CreateTag(context.Context, string) (app.TagView, bool, error)
	RenameTag(context.Context, domain.TagID, string) (app.TagView, error)
	AssignTag(context.Context, domain.TagID, domain.ResourceID) (domain.TagAssignment, bool, error)
	UnassignTag(context.Context, domain.AssignmentID) error
	MergeTags(context.Context, domain.TagID, domain.TagID) (store.MergeOutcome, error)
	UndoMerge(context.Context, domain.TagMergeID) (domain.TagMerge, error)
	DeleteTag(context.Context, domain.TagID, bool) error
	PinTag(context.Context, domain.TagID, bool) error
	ListTagAssignments(context.Context, domain.ResourceID) (store.AssignmentPage, error)
	ListTagMerges(context.Context) (store.MergePage, error)
	ListTagDeleteProposals(context.Context, bool) (store.TagDeleteProposalPage, error)
	ConfirmTagDeleteProposal(context.Context, domain.UserTagDeleteCommand) (domain.Tag, error)
	ListSavedViews(context.Context) ([]domain.SavedView, error)
	SaveSavedView(context.Context, domain.SavedViewID, string, string, string, string, string) (domain.SavedView, bool, error)
	PinSavedView(context.Context, domain.SavedViewID, bool) (domain.SavedView, error)
	DeleteSavedView(context.Context, domain.SavedViewID) error
}

type ReadingService struct {
	mu      sync.RWMutex
	backend ReadingBackend
	initErr error
}

func NewReadingService() *ReadingService { return &ReadingService{} }

// ConfigureReading attaches the started reader or its startup failure.
func ConfigureReading(service *ReadingService, backend ReadingBackend, err error) {
	service.mu.Lock()
	defer service.mu.Unlock()
	service.backend = backend
	service.initErr = err
}

func (s *ReadingService) use() (ReadingBackend, error) {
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

type TodayItem struct {
	Item             Item   `json:"item"`
	Source           string `json:"source"`
	Reason           string `json:"reason,omitempty"`
	RecommendationID string `json:"recommendationId,omitempty"`
}

type TodayView struct {
	Entries         []TodayItem `json:"entries"`
	Hidden          []TodayItem `json:"hidden"`
	Recommendations []TodayItem `json:"recommendations"`
	TotalMinutes    int         `json:"totalMinutes"`
	StaleDays       int         `json:"staleDays"`
}

type ReviewView struct {
	From      string `json:"from"`
	To        string `json:"to"`
	Saved     int    `json:"saved"`
	Finished  int    `json:"finished"`
	Skimmed   int    `json:"skimmed"`
	Archived  int    `json:"archived"`
	Stale     int    `json:"stale"`
	StaleDays int    `json:"staleDays"`
}

type TimelineItem struct {
	Item Item   `json:"item"`
	Day  string `json:"day"`
}

type TimelineDay struct {
	Day       string         `json:"day"`
	Saved     int            `json:"saved"`
	Remaining int            `json:"remaining"`
	Entries   []TimelineItem `json:"entries"`
}

type TimelineWeek struct {
	Start     string        `json:"start"`
	Saved     int           `json:"saved"`
	Remaining int           `json:"remaining"`
	Days      []TimelineDay `json:"days"`
}

type CompletionEntry struct {
	Item       Item   `json:"item"`
	Completion string `json:"completion"`
	At         string `json:"at"`
}

type TimelineView struct {
	Mode       string            `json:"mode"`
	From       string            `json:"from"`
	To         string            `json:"to"`
	Weeks      []TimelineWeek    `json:"weeks"`
	Completion []CompletionEntry `json:"completion"`
	NextCursor string            `json:"nextCursor,omitempty"`
	HasMore    bool              `json:"hasMore"`
}

// NoteSource is one typed citation a note keeps.
type NoteSource struct {
	Kind      string `json:"kind"`
	Resource  string `json:"resource"`
	ContentID string `json:"contentId,omitempty"`
	VersionID string `json:"versionId,omitempty"`
	BlockID   string `json:"blockId,omitempty"`
	Quote     string `json:"quote,omitempty"`
	Start     int    `json:"startChar,omitempty"`
	End       int    `json:"endChar,omitempty"`
	Page      int    `json:"page,omitempty"`
	CreatedAt string `json:"createdAt"`
}

type Note struct {
	ID        string       `json:"id"`
	Resource  string       `json:"resource"`
	ContentID string       `json:"contentId,omitempty"`
	Title     string       `json:"title"`
	Markdown  string       `json:"markdown"`
	Revision  int          `json:"revision"`
	CreatedAt string       `json:"createdAt"`
	UpdatedAt string       `json:"updatedAt"`
	Sources   []NoteSource `json:"sources"`
}

type NoteRevision struct {
	NoteID    string `json:"noteId"`
	Revision  int    `json:"revision"`
	Parent    int    `json:"parentRevision"`
	Title     string `json:"title"`
	Markdown  string `json:"markdown"`
	Origin    string `json:"origin"`
	CreatedAt string `json:"createdAt"`
}

type NotePage struct {
	Notes      []Note `json:"notes"`
	NextCursor string `json:"nextCursor,omitempty"`
	HasMore    bool   `json:"hasMore"`
}

type NoteRevisionPage struct {
	Revisions  []NoteRevision `json:"revisions"`
	NextCursor string         `json:"nextCursor,omitempty"`
	HasMore    bool           `json:"hasMore"`
}

type NoteConflict struct {
	Expected        int    `json:"expected"`
	Current         int    `json:"current"`
	CurrentTitle    string `json:"currentTitle"`
	CurrentMarkdown string `json:"currentMarkdown"`
}

type NoteEditResult struct {
	Note     *Note         `json:"note,omitempty"`
	Conflict *NoteConflict `json:"conflict,omitempty"`
}

type Selection struct {
	Resource string `json:"resource"`
	Kind     string `json:"kind"`
	Content  string `json:"contentId"`
	Version  string `json:"versionId"`
	Block    string `json:"blockId"`
	Quote    string `json:"quote"`
	Start    int    `json:"startChar"`
	End      int    `json:"endChar"`
	Page     int    `json:"page,omitempty"`
	Created  string `json:"createdAt"`
}

type SelectionList struct {
	Passages   []Selection `json:"passages"`
	Highlights []Selection `json:"highlights"`
	NextCursor string      `json:"nextCursor,omitempty"`
	HasMore    bool        `json:"hasMore"`
}

type NoteFromSelection struct {
	Note      Note      `json:"note"`
	Selection Selection `json:"selection"`
}

type Tag struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Origin    string `json:"origin"`
	Pinned    bool   `json:"pinned"`
	CreatedAt string `json:"createdAt"`
}

type Assignment struct {
	ID         string `json:"id"`
	TagID      string `json:"tagId"`
	ResourceID string `json:"resourceId"`
	Origin     string `json:"origin"`
	Reason     string `json:"reason,omitempty"`
	CreatedAt  string `json:"createdAt"`
}

type TagMerge struct {
	ID           string `json:"id"`
	Source       string `json:"sourceTagId"`
	Target       string `json:"targetTagId"`
	SourceName   string `json:"sourceName"`
	TargetName   string `json:"targetName"`
	Origin       string `json:"origin"`
	Moved        int    `json:"moved"`
	Duplicate    int    `json:"duplicate"`
	CreatedAt    string `json:"createdAt"`
	UndoneAt     string `json:"undoneAt,omitempty"`
	SupersededAt string `json:"supersededAt,omitempty"`
}

type MergeResult struct {
	Merge   TagMerge `json:"merge"`
	Changed bool     `json:"changed"`
}

type Relation struct {
	ID          string          `json:"id"`
	Type        string          `json:"type"`
	Rationale   string          `json:"rationale"`
	Evidence    string          `json:"evidence"`
	Origin      string          `json:"origin"`
	Status      string          `json:"status"`
	FromID      string          `json:"fromId"`
	ToID        string          `json:"toId"`
	FromTitle   string          `json:"fromTitle,omitempty"`
	ToTitle     string          `json:"toTitle,omitempty"`
	FromContent string          `json:"fromContentId,omitempty"`
	ToContent   string          `json:"toContentId,omitempty"`
	FromQuotes  []AgentCitation `json:"fromQuotes"`
	ToQuotes    []AgentCitation `json:"toQuotes"`
	TaskID      string          `json:"taskId,omitempty"`
	CreatedAt   string          `json:"createdAt"`
	UpdatedAt   string          `json:"updatedAt"`
}

type TagDeleteProposal struct {
	ID        string `json:"id"`
	TaskID    string `json:"taskId"`
	TagID     string `json:"tagId"`
	TagName   string `json:"tagName"`
	Reason    string `json:"reason,omitempty"`
	CreatedAt string `json:"createdAt"`
}

type SavedView struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Type      string `json:"type,omitempty"`
	State     string `json:"state,omitempty"`
	TagID     string `json:"tagId,omitempty"`
	Sort      string `json:"sort"`
	Pinned    bool   `json:"pinned"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

type SavedViewResult struct {
	View    SavedView `json:"view"`
	Created bool      `json:"created"`
}

func (s *ReadingService) ListLibrary(ctx context.Context, cursor, contentType, readingState, tagID, sort string) (ItemPage, error) {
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
	page, err := backend.ListLibraryFiltered(ctx, cursor, contentType, readingState, tagID, sort)
	if err != nil {
		return ItemPage{}, mapError(err)
	}
	return itemPage(page), nil
}

func (s *ReadingService) Today(ctx context.Context) (TodayView, error) {
	backend, err := s.use()
	if err != nil {
		return TodayView{}, err
	}
	view, err := backend.Today(ctx)
	if err != nil {
		return TodayView{}, mapError(err)
	}
	return todayView(view), nil
}

func (s *ReadingService) MoveTodayItem(ctx context.Context, id string, delta int) (TodayView, error) {
	backend, err := s.use()
	if err != nil {
		return TodayView{}, err
	}
	contentID, err := validateID(id)
	if err != nil {
		return TodayView{}, err
	}
	view, err := backend.MoveTodayItem(ctx, contentID, delta)
	if err != nil {
		return TodayView{}, mapError(err)
	}
	return todayView(view), nil
}

func (s *ReadingService) HideTodayItem(ctx context.Context, id string) (TodayView, error) {
	backend, err := s.use()
	if err != nil {
		return TodayView{}, err
	}
	contentID, err := validateID(id)
	if err != nil {
		return TodayView{}, err
	}
	view, err := backend.HideTodayItem(ctx, contentID)
	if err != nil {
		return TodayView{}, mapError(err)
	}
	return todayView(view), nil
}

func (s *ReadingService) UnhideTodayItem(ctx context.Context, id string) (TodayView, error) {
	backend, err := s.use()
	if err != nil {
		return TodayView{}, err
	}
	contentID, err := validateID(id)
	if err != nil {
		return TodayView{}, err
	}
	view, err := backend.UnhideTodayItem(ctx, contentID)
	if err != nil {
		return TodayView{}, mapError(err)
	}
	return todayView(view), nil
}

func (s *ReadingService) Review(ctx context.Context) (ReviewView, error) {
	backend, err := s.use()
	if err != nil {
		return ReviewView{}, err
	}
	view, err := backend.Review(ctx)
	if err != nil {
		return ReviewView{}, mapError(err)
	}
	return reviewView(view), nil
}

func (s *ReadingService) SetStaleDays(ctx context.Context, days int) (ReviewView, error) {
	backend, err := s.use()
	if err != nil {
		return ReviewView{}, err
	}
	view, err := backend.SetStaleDays(ctx, days)
	if err != nil {
		return ReviewView{}, mapError(err)
	}
	return reviewView(view), nil
}

func (s *ReadingService) Timeline(ctx context.Context, mode string, weeks int, cursor string) (TimelineView, error) {
	backend, err := s.use()
	if err != nil {
		return TimelineView{}, err
	}
	if err := validateCursor(cursor); err != nil {
		return TimelineView{}, err
	}
	view, err := backend.Timeline(ctx, mode, weeks, cursor)
	if err != nil {
		return TimelineView{}, mapError(err)
	}
	return timelineView(view), nil
}

type InsightWeek struct {
	Start   string `json:"start"`
	Saved   int    `json:"saved"`
	Read    int    `json:"read"`
	Skimmed int    `json:"skimmed"`
}

type InsightAge struct {
	Bucket string `json:"bucket"`
	Count  int    `json:"count"`
}

type InsightsView struct {
	Now   string        `json:"now"`
	Weeks []InsightWeek `json:"weeks"`
	Ages  []InsightAge  `json:"ages"`
}

var insightAgeLabels = []string{"lt1d", "1to7d", "7to30d", "30to90d", "gt90d"}

func (s *ReadingService) Insights(ctx context.Context) (InsightsView, error) {
	backend, err := s.use()
	if err != nil {
		return InsightsView{}, err
	}
	view, err := backend.Insights(ctx)
	if err != nil {
		return InsightsView{}, mapError(err)
	}
	out := InsightsView{Now: formatTime(view.Now), Weeks: make([]InsightWeek, len(view.Weeks)), Ages: make([]InsightAge, len(view.Ages))}
	for i, w := range view.Weeks {
		out.Weeks[i] = InsightWeek{Start: formatTime(w.Start), Saved: w.Saved, Read: w.Read, Skimmed: w.Skimmed}
	}
	for i, n := range view.Ages {
		label := ""
		if i < len(insightAgeLabels) {
			label = insightAgeLabels[i]
		}
		out.Ages[i] = InsightAge{Bucket: label, Count: n}
	}
	return out, nil
}

func (s *ReadingService) OpenItem(ctx context.Context, id string) (Item, error) {
	return s.itemCommand(ctx, id, func(backend ReadingBackend, id domain.ContentID) (app.ItemView, error) {
		return backend.OpenItem(ctx, id)
	})
}

func (s *ReadingService) RecordProgress(ctx context.Context, id string, bps int) (Item, error) {
	return s.itemCommand(ctx, id, func(backend ReadingBackend, id domain.ContentID) (app.ItemView, error) {
		return backend.RecordProgress(ctx, id, bps)
	})
}

func (s *ReadingService) FinishReading(ctx context.Context, id, kind string) (Item, error) {
	return s.itemCommand(ctx, id, func(backend ReadingBackend, id domain.ContentID) (app.ItemView, error) {
		return backend.FinishReading(ctx, id, kind)
	})
}

func (s *ReadingService) ReopenItem(ctx context.Context, id string) (Item, error) {
	return s.itemCommand(ctx, id, func(backend ReadingBackend, id domain.ContentID) (app.ItemView, error) {
		return backend.ReopenItem(ctx, id)
	})
}

func (s *ReadingService) ArchiveItem(ctx context.Context, id string, archived bool) (Item, error) {
	return s.itemCommand(ctx, id, func(backend ReadingBackend, id domain.ContentID) (app.ItemView, error) {
		return backend.ArchiveItem(ctx, id, archived)
	})
}

func (s *ReadingService) ShortlistItem(ctx context.Context, id string, shortlisted bool) (Item, error) {
	return s.itemCommand(ctx, id, func(backend ReadingBackend, id domain.ContentID) (app.ItemView, error) {
		return backend.ShortlistItem(ctx, id, shortlisted)
	})
}

func (s *ReadingService) itemCommand(ctx context.Context, id string, run func(ReadingBackend, domain.ContentID) (app.ItemView, error)) (Item, error) {
	backend, err := s.use()
	if err != nil {
		return Item{}, err
	}
	contentID, err := validateID(id)
	if err != nil {
		return Item{}, err
	}
	view, err := run(backend, contentID)
	if err != nil {
		return Item{}, mapError(err)
	}
	return item(view), nil
}

func (s *ReadingService) CreateNote(ctx context.Context, contentID, title, markdown string) (Note, error) {
	backend, err := s.use()
	if err != nil {
		return Note{}, err
	}
	id, err := optionalID(contentID)
	if err != nil {
		return Note{}, err
	}
	note, err := backend.CreateNote(ctx, domain.ContentID(id), title, markdown)
	if err != nil {
		return Note{}, mapError(err)
	}
	return noteDTO(note), nil
}

func (s *ReadingService) ListNotes(ctx context.Context, contentID, cursor string) (NotePage, error) {
	backend, err := s.use()
	if err != nil {
		return NotePage{}, err
	}
	id, err := optionalID(contentID)
	if err != nil {
		return NotePage{}, err
	}
	if err := validateCursor(cursor); err != nil {
		return NotePage{}, err
	}
	page, err := backend.ListNotes(ctx, domain.ContentID(id), cursor)
	if err != nil {
		return NotePage{}, mapError(err)
	}
	out := NotePage{Notes: make([]Note, len(page.Notes)), NextCursor: page.Page.NextCursor, HasMore: page.Page.HasMore}
	for i, note := range page.Notes {
		out.Notes[i] = noteDTOWithLinks(note.Note, note.Links)
	}
	return out, nil
}

func (s *ReadingService) ListNoteRevisions(ctx context.Context, noteID, cursor string) (NoteRevisionPage, error) {
	backend, err := s.use()
	if err != nil {
		return NoteRevisionPage{}, err
	}
	id, err := requiredID(noteID, "note")
	if err != nil {
		return NoteRevisionPage{}, err
	}
	if err := validateCursor(cursor); err != nil {
		return NoteRevisionPage{}, err
	}
	page, err := backend.ListNoteRevisions(ctx, domain.NoteID(id), cursor)
	if err != nil {
		return NoteRevisionPage{}, mapError(err)
	}
	out := NoteRevisionPage{Revisions: make([]NoteRevision, len(page.Revisions)),
		NextCursor: page.Page.NextCursor, HasMore: page.Page.HasMore}
	for i, revision := range page.Revisions {
		out.Revisions[i] = NoteRevision{
			NoteID: string(revision.NoteID), Revision: revision.Revision, Parent: revision.ParentRevision,
			Title: revision.Title, Markdown: revision.Markdown, Origin: string(revision.Origin),
			CreatedAt: formatTime(revision.CreatedAt),
		}
	}
	return out, nil
}

func (s *ReadingService) EditNote(ctx context.Context, noteID string, expected int, title, markdown string) (NoteEditResult, error) {
	backend, err := s.use()
	if err != nil {
		return NoteEditResult{}, err
	}
	id, err := requiredID(noteID, "note")
	if err != nil {
		return NoteEditResult{}, err
	}
	result, err := backend.EditNote(ctx, domain.NoteID(id), expected, title, markdown)
	if err != nil {
		return NoteEditResult{}, mapError(err)
	}
	if result.Conflict != nil {
		return NoteEditResult{Conflict: &NoteConflict{
			Expected: result.Conflict.Expected, Current: result.Conflict.Current,
			CurrentTitle: result.Conflict.CurrentTitle, CurrentMarkdown: result.Conflict.CurrentMarkdown,
		}}, nil
	}
	note := noteDTO(result.Note)
	return NoteEditResult{Note: &note}, nil
}

func (s *ReadingService) SavePassage(ctx context.Context, contentID, versionID, blockID, quote string, start, end int) (Selection, error) {
	return s.saveSelection(ctx, "passage", contentID, versionID, blockID, quote, start, end)
}

func (s *ReadingService) SaveHighlight(ctx context.Context, contentID, versionID, blockID, quote string, start, end int) (Selection, error) {
	return s.saveSelection(ctx, "highlight", contentID, versionID, blockID, quote, start, end)
}

func (s *ReadingService) saveSelection(ctx context.Context, kind, contentID, versionID, blockID, quote string, start, end int) (Selection, error) {
	backend, err := s.use()
	if err != nil {
		return Selection{}, err
	}
	input, err := selectionInput(contentID, versionID, blockID, quote, start, end)
	if err != nil {
		return Selection{}, err
	}
	result, err := backend.SaveSelection(ctx, kind, input)
	if err != nil {
		return Selection{}, mapError(err)
	}
	return Selection{
		Resource: string(result.Resource), Kind: result.Kind, Content: string(input.ContentID),
		Version: string(input.VersionID), Block: string(input.BlockID), Quote: result.Quote,
		Start: input.Start, End: input.End, Page: result.Page,
	}, nil
}

func (s *ReadingService) CreateNoteFromSelection(ctx context.Context, contentID, versionID, blockID, quote, title, markdown string, start, end int) (NoteFromSelection, error) {
	backend, err := s.use()
	if err != nil {
		return NoteFromSelection{}, err
	}
	input, err := selectionInput(contentID, versionID, blockID, quote, start, end)
	if err != nil {
		return NoteFromSelection{}, err
	}
	note, selection, err := backend.CreateNoteFromSelection(ctx, input, title, markdown)
	if err != nil {
		return NoteFromSelection{}, mapError(err)
	}
	return NoteFromSelection{
		Note: noteDTOWithLinks(note.Note, note.Links),
		Selection: Selection{
			Resource: string(selection.Resource), Kind: selection.Kind, Content: contentID,
			Version: versionID, Block: blockID, Quote: selection.Quote, Start: start, End: end, Page: selection.Page,
		},
	}, nil
}

func (s *ReadingService) ListSelections(ctx context.Context, contentID string) (SelectionList, error) {
	backend, err := s.use()
	if err != nil {
		return SelectionList{}, err
	}
	id, err := requiredID(contentID, "item")
	if err != nil {
		return SelectionList{}, err
	}
	page, err := backend.ListSelections(ctx, domain.ContentID(id))
	if err != nil {
		return SelectionList{}, mapError(err)
	}
	out := SelectionList{
		Passages: make([]Selection, len(page.Passages)), Highlights: make([]Selection, len(page.Highlights)),
		NextCursor: page.Page.NextCursor, HasMore: page.Page.HasMore,
	}
	for i, passage := range page.Passages {
		out.Passages[i] = selectionDTO(passage.Resource, "passage", passage.ContentID, passage.VersionID,
			passage.BlockID, passage.Quote, passage.StartChar, passage.EndChar, passage.Page, passage.CreatedAt)
	}
	for i, highlight := range page.Highlights {
		out.Highlights[i] = selectionDTO(highlight.Resource, "highlight", highlight.ContentID, highlight.VersionID,
			highlight.BlockID, highlight.Quote, highlight.StartChar, highlight.EndChar, highlight.Page, highlight.CreatedAt)
	}
	return out, nil
}

func (s *ReadingService) ListRelations(ctx context.Context, contentID string) ([]Relation, error) {
	backend, err := s.use()
	if err != nil {
		return nil, err
	}
	id, err := requiredID(contentID, "item")
	if err != nil {
		return nil, err
	}
	views, err := backend.ListRelations(ctx, domain.ContentID(id))
	if err != nil {
		return nil, mapError(err)
	}
	out := make([]Relation, 0, len(views))
	for _, view := range views {
		out = append(out, relationDTO(view))
	}
	return out, nil
}

func (s *ReadingService) PinRelation(ctx context.Context, relationID string) (bool, error) {
	backend, err := s.use()
	if err != nil {
		return false, err
	}
	id, err := requiredID(relationID, "relation")
	if err != nil {
		return false, err
	}
	if _, err := backend.PinRelation(ctx, domain.RelationID(id)); err != nil {
		return false, mapError(err)
	}
	return true, nil
}

func (s *ReadingService) DismissRelation(ctx context.Context, relationID string) (bool, error) {
	backend, err := s.use()
	if err != nil {
		return false, err
	}
	id, err := requiredID(relationID, "relation")
	if err != nil {
		return false, err
	}
	if _, err := backend.DismissRelation(ctx, domain.RelationID(id)); err != nil {
		return false, mapError(err)
	}
	return true, nil
}

func (s *ReadingService) DismissRecommendation(ctx context.Context, recommendationID string) (bool, error) {
	backend, err := s.use()
	if err != nil {
		return false, err
	}
	id := strings.TrimSpace(recommendationID)
	if id == "" || len(id) > 64 || strings.ContainsAny(id, " \t\n\r") {
		return false, codeError("invalid_request", "a recommendation id is required")
	}
	if _, err := backend.DismissRecommendation(ctx, domain.RecommendationID(id)); err != nil {
		return false, mapError(err)
	}
	return true, nil
}

func (s *ReadingService) CreateRelation(ctx context.Context, fromID, toID, relationType, rationale, evidence string) (Relation, error) {
	backend, err := s.use()
	if err != nil {
		return Relation{}, err
	}
	from, err := requiredID(fromID, "item")
	if err != nil {
		return Relation{}, err
	}
	to, err := requiredID(toID, "item")
	if err != nil {
		return Relation{}, err
	}
	relation, err := backend.CreateRelation(ctx, domain.ContentID(from), domain.ContentID(to), relationType, rationale, evidence)
	if err != nil {
		return Relation{}, mapError(err)
	}
	views, err := backend.ListRelations(ctx, domain.ContentID(from))
	if err != nil {
		return Relation{}, mapError(err)
	}
	for _, view := range views {
		if view.Relation.ID == relation.ID {
			return relationDTO(view), nil
		}
	}
	return relationDTO(app.RelationView{Relation: relation}), nil
}

func (s *ReadingService) ListTagDeleteProposals(ctx context.Context, includeResolved bool) ([]TagDeleteProposal, error) {
	backend, err := s.use()
	if err != nil {
		return nil, err
	}
	page, err := backend.ListTagDeleteProposals(ctx, !includeResolved)
	if err != nil {
		return nil, mapError(err)
	}
	out := make([]TagDeleteProposal, 0, len(page.Proposals))
	for _, proposal := range page.Proposals {
		out = append(out, TagDeleteProposal{
			ID: proposal.ID, TaskID: string(proposal.TaskID), TagID: string(proposal.TagID),
			TagName: proposal.TagName, Reason: proposal.Reason, CreatedAt: formatTime(proposal.CreatedAt),
		})
	}
	return out, nil
}

func (s *ReadingService) ConfirmTagDelete(ctx context.Context, proposalID string, userConfirmed bool) (bool, error) {
	backend, err := s.use()
	if err != nil {
		return false, err
	}
	if !userConfirmed {
		return false, codeError("confirmation_required", "confirm this deletion before it runs")
	}
	cmd, err := domain.NewUserTagDeleteCommand(proposalID)
	if err != nil {
		return false, codeError("invalid_request", "a deletion proposal id is required")
	}
	if len(cmd.ProposalID) > 64 || strings.ContainsAny(cmd.ProposalID, " \t\n\r") {
		return false, codeError("invalid_request", "a deletion proposal id is required")
	}
	if _, err := backend.ConfirmTagDeleteProposal(ctx, cmd); err != nil {
		return false, mapError(err)
	}
	return true, nil
}

func (s *ReadingService) ListTags(ctx context.Context) ([]Tag, error) {
	backend, err := s.use()
	if err != nil {
		return nil, err
	}
	views, err := backend.ListTags(ctx)
	if err != nil {
		return nil, mapError(err)
	}
	out := make([]Tag, 0, len(views))
	for _, view := range views {
		out = append(out, tagDTO(view))
	}
	return out, nil
}

func (s *ReadingService) CreateTag(ctx context.Context, name string) (Tag, error) {
	backend, err := s.use()
	if err != nil {
		return Tag{}, err
	}
	view, _, err := backend.CreateTag(ctx, name)
	if err != nil {
		return Tag{}, mapError(err)
	}
	return tagDTO(view), nil
}

func (s *ReadingService) RenameTag(ctx context.Context, id, name string) (Tag, error) {
	backend, err := s.use()
	if err != nil {
		return Tag{}, err
	}
	tagID, err := requiredID(id, "tag")
	if err != nil {
		return Tag{}, err
	}
	view, err := backend.RenameTag(ctx, domain.TagID(tagID), name)
	if err != nil {
		return Tag{}, mapError(err)
	}
	return tagDTO(view), nil
}

func (s *ReadingService) AssignTag(ctx context.Context, tagID, resourceID string) (Assignment, error) {
	backend, err := s.use()
	if err != nil {
		return Assignment{}, err
	}
	tag, err := requiredID(tagID, "tag")
	if err != nil {
		return Assignment{}, err
	}
	resource, err := requiredID(resourceID, "resource")
	if err != nil {
		return Assignment{}, err
	}
	assignment, _, err := backend.AssignTag(ctx, domain.TagID(tag), domain.ResourceID(resource))
	if err != nil {
		return Assignment{}, mapError(err)
	}
	return assignmentDTO(assignment), nil
}

func (s *ReadingService) UnassignTag(ctx context.Context, assignmentID string) (bool, error) {
	backend, err := s.use()
	if err != nil {
		return false, err
	}
	id, err := requiredID(assignmentID, "assignment")
	if err != nil {
		return false, err
	}
	if err := backend.UnassignTag(ctx, domain.AssignmentID(id)); err != nil {
		return false, mapError(err)
	}
	return true, nil
}

func (s *ReadingService) MergeTags(ctx context.Context, source, target string) (MergeResult, error) {
	backend, err := s.use()
	if err != nil {
		return MergeResult{}, err
	}
	sourceID, err := requiredID(source, "tag")
	if err != nil {
		return MergeResult{}, err
	}
	targetID, err := requiredID(target, "tag")
	if err != nil {
		return MergeResult{}, err
	}
	outcome, err := backend.MergeTags(ctx, domain.TagID(sourceID), domain.TagID(targetID))
	if err != nil {
		return MergeResult{}, mapError(err)
	}
	return MergeResult{Merge: mergeDTO(outcome.Merge), Changed: outcome.Changed}, nil
}

func (s *ReadingService) UndoMerge(ctx context.Context, mergeID string) (TagMerge, error) {
	backend, err := s.use()
	if err != nil {
		return TagMerge{}, err
	}
	id, err := requiredID(mergeID, "merge")
	if err != nil {
		return TagMerge{}, err
	}
	merge, err := backend.UndoMerge(ctx, domain.TagMergeID(id))
	if err != nil {
		return TagMerge{}, mapError(err)
	}
	return mergeDTO(merge), nil
}

func (s *ReadingService) DeleteTag(ctx context.Context, id string, confirmed bool) (bool, error) {
	backend, err := s.use()
	if err != nil {
		return false, err
	}
	tagID, err := requiredID(id, "tag")
	if err != nil {
		return false, err
	}
	if err := backend.DeleteTag(ctx, domain.TagID(tagID), confirmed); err != nil {
		return false, mapError(err)
	}
	return true, nil
}

func (s *ReadingService) PinTag(ctx context.Context, id string, pinned bool) ([]Tag, error) {
	backend, err := s.use()
	if err != nil {
		return nil, err
	}
	tagID, err := requiredID(id, "tag")
	if err != nil {
		return nil, err
	}
	if err := backend.PinTag(ctx, domain.TagID(tagID), pinned); err != nil {
		return nil, mapError(err)
	}
	return s.ListTags(ctx)
}

func (s *ReadingService) ListTagAssignments(ctx context.Context, resourceID string) ([]Assignment, error) {
	backend, err := s.use()
	if err != nil {
		return nil, err
	}
	id, err := requiredID(resourceID, "resource")
	if err != nil {
		return nil, err
	}
	page, err := backend.ListTagAssignments(ctx, domain.ResourceID(id))
	if err != nil {
		return nil, mapError(err)
	}
	out := make([]Assignment, 0, len(page.Assignments))
	for _, assignment := range page.Assignments {
		out = append(out, assignmentDTO(assignment))
	}
	return out, nil
}

func (s *ReadingService) ListTagMerges(ctx context.Context) ([]TagMerge, error) {
	backend, err := s.use()
	if err != nil {
		return nil, err
	}
	page, err := backend.ListTagMerges(ctx)
	if err != nil {
		return nil, mapError(err)
	}
	out := make([]TagMerge, 0, len(page.Merges))
	for _, merge := range page.Merges {
		out = append(out, mergeDTO(merge))
	}
	return out, nil
}

func (s *ReadingService) ListSavedViews(ctx context.Context) ([]SavedView, error) {
	backend, err := s.use()
	if err != nil {
		return nil, err
	}
	views, err := backend.ListSavedViews(ctx)
	if err != nil {
		return nil, mapError(err)
	}
	out := make([]SavedView, 0, len(views))
	for _, view := range views {
		out = append(out, savedViewDTO(view))
	}
	return out, nil
}

func (s *ReadingService) SaveSavedView(ctx context.Context, id, name, contentType, readingState, tagID, sortKey string) (SavedViewResult, error) {
	backend, err := s.use()
	if err != nil {
		return SavedViewResult{}, err
	}
	view, created, err := backend.SaveSavedView(ctx, domain.SavedViewID(id), name, contentType, readingState, tagID, sortKey)
	if err != nil {
		return SavedViewResult{}, mapError(err)
	}
	return SavedViewResult{View: savedViewDTO(view), Created: created}, nil
}

func (s *ReadingService) PinSavedView(ctx context.Context, id string, pinned bool) (SavedView, error) {
	backend, err := s.use()
	if err != nil {
		return SavedView{}, err
	}
	viewID, err := requiredID(id, "saved view")
	if err != nil {
		return SavedView{}, err
	}
	view, err := backend.PinSavedView(ctx, domain.SavedViewID(viewID), pinned)
	if err != nil {
		return SavedView{}, mapError(err)
	}
	return savedViewDTO(view), nil
}

func (s *ReadingService) DeleteSavedView(ctx context.Context, id string) (bool, error) {
	backend, err := s.use()
	if err != nil {
		return false, err
	}
	viewID, err := requiredID(id, "saved view")
	if err != nil {
		return false, err
	}
	if err := backend.DeleteSavedView(ctx, domain.SavedViewID(viewID)); err != nil {
		return false, mapError(err)
	}
	return true, nil
}

func todayView(view app.TodayView) TodayView {
	out := TodayView{
		Entries: make([]TodayItem, len(view.Entries)), Hidden: make([]TodayItem, len(view.Hidden)),
		Recommendations: make([]TodayItem, len(view.Recommendations)),
		TotalMinutes:    view.TotalMinutes, StaleDays: view.StaleDays,
	}
	for i, entry := range view.Entries {
		out.Entries[i] = TodayItem{Item: item(entry.Item), Source: entry.Source, Reason: entry.Reason}
	}
	for i, entry := range view.Hidden {
		out.Hidden[i] = TodayItem{Item: item(entry.Item), Source: entry.Source}
	}
	for i, entry := range view.Recommendations {
		out.Recommendations[i] = TodayItem{Item: item(entry.Item), Source: entry.Source, Reason: entry.Reason,
			RecommendationID: string(entry.RecommendationID)}
	}
	return out
}

func reviewView(view app.ReviewView) ReviewView {
	return ReviewView{
		From: formatTime(view.From), To: formatTime(view.To), Saved: view.Saved, Finished: view.Finished,
		Skimmed: view.Skimmed, Archived: view.Archived, Stale: view.Stale, StaleDays: view.StaleDays,
	}
}

func timelineView(view app.TimelineView) TimelineView {
	out := TimelineView{
		Mode: view.Mode, From: formatTime(view.From), To: formatTime(view.To),
		Weeks: make([]TimelineWeek, len(view.Weeks)), Completion: make([]CompletionEntry, len(view.History)),
		NextCursor: view.Page.NextCursor, HasMore: view.Page.HasMore,
	}
	for i, week := range view.Weeks {
		tw := TimelineWeek{
			Start: formatTime(week.Start), Saved: week.Saved, Remaining: week.Remaining,
			Days: make([]TimelineDay, len(week.Days)),
		}
		for j, day := range week.Days {
			td := TimelineDay{
				Day: formatTime(day.Day), Saved: day.Saved, Remaining: day.Remaining,
				Entries: make([]TimelineItem, len(day.Entries)),
			}
			for k, itemView := range day.Entries {
				td.Entries[k] = TimelineItem{Item: item(itemView), Day: formatTime(day.Day)}
			}
			tw.Days[j] = td
		}
		out.Weeks[i] = tw
	}
	for i, entry := range view.History {
		out.Completion[i] = CompletionEntry{
			Item: item(entry.Item), Completion: string(entry.Completion), At: formatTime(entry.At),
		}
	}
	return out
}

func noteDTO(note domain.Note) Note {
	return noteDTOWithLinks(note, nil)
}

func noteDTOWithLinks(note domain.Note, links []domain.NoteLink) Note {
	out := Note{
		ID: string(note.ID), Resource: string(note.Resource), ContentID: string(note.ContentID),
		Title: note.Title, Markdown: note.Markdown, Revision: note.Revision,
		CreatedAt: formatTime(note.CreatedAt), UpdatedAt: formatTime(note.UpdatedAt),
		Sources: make([]NoteSource, len(links)),
	}
	for i, link := range links {
		out.Sources[i] = NoteSource{
			Kind: string(link.Kind), Resource: string(link.ResourceID), ContentID: string(link.ContentID),
			VersionID: string(link.VersionID), BlockID: string(link.BlockID), Quote: link.Quote,
			Start: link.StartChar, End: link.EndChar, Page: link.Page, CreatedAt: formatTime(link.CreatedAt),
		}
	}
	return out
}

func selectionInput(contentID, versionID, blockID, quote string, start, end int) (app.SelectionInput, error) {
	content, err := requiredID(contentID, "item")
	if err != nil {
		return app.SelectionInput{}, err
	}
	version, err := requiredID(versionID, "version")
	if err != nil {
		return app.SelectionInput{}, err
	}
	block, err := requiredID(blockID, "block")
	if err != nil {
		return app.SelectionInput{}, err
	}
	if strings.TrimSpace(quote) == "" {
		return app.SelectionInput{}, codeError("invalid_request", "select some text first")
	}
	if start < 0 || end <= start {
		return app.SelectionInput{}, codeError("invalid_request", "the selection range is invalid")
	}
	return app.SelectionInput{
		ContentID: domain.ContentID(content), VersionID: domain.VersionID(version),
		BlockID: domain.BlockID(block), Quote: quote, Start: start, End: end,
	}, nil
}

func selectionDTO(resource domain.ResourceID, kind string, content domain.ContentID, version domain.VersionID,
	block domain.BlockID, quote string, start, end, page int, created time.Time) Selection {
	return Selection{
		Resource: string(resource), Kind: kind, Content: string(content), Version: string(version),
		Block: string(block), Quote: quote, Start: start, End: end, Page: page, Created: formatTime(created),
	}
}

func tagDTO(view app.TagView) Tag {
	return Tag{
		ID: string(view.Tag.ID), Name: view.Tag.Name, Origin: string(view.Tag.Origin),
		Pinned: view.Pinned, CreatedAt: formatTime(view.Tag.CreatedAt),
	}
}

func assignmentDTO(assignment domain.TagAssignment) Assignment {
	return Assignment{
		ID: string(assignment.ID), TagID: string(assignment.TagID), ResourceID: string(assignment.ResourceID),
		Origin: string(assignment.Origin), Reason: assignment.Reason, CreatedAt: formatTime(assignment.CreatedAt),
	}
}

func mergeDTO(merge domain.TagMerge) TagMerge {
	out := TagMerge{
		ID: string(merge.ID), Source: string(merge.Source), Target: string(merge.Target),
		SourceName: merge.SourceName, TargetName: merge.TargetName, Origin: string(merge.Origin),
		Moved: merge.Moved, Duplicate: merge.Duplicate, CreatedAt: formatTime(merge.CreatedAt),
	}
	if merge.UndoneAt != nil {
		out.UndoneAt = formatTime(*merge.UndoneAt)
	}
	if merge.SupersededAt != nil {
		out.SupersededAt = formatTime(*merge.SupersededAt)
	}
	return out
}

func relationDTO(view app.RelationView) Relation {
	out := Relation{
		ID: string(view.Relation.ID), Type: string(view.Relation.Type), Rationale: view.Relation.Rationale,
		Evidence: view.Relation.Evidence, Origin: string(view.Relation.Origin), Status: string(view.Relation.Status),
		FromID: string(view.Relation.From), ToID: string(view.Relation.To),
		FromTitle: view.FromTitle, ToTitle: view.ToTitle,
		FromContent: string(view.FromContent), ToContent: string(view.ToContent),
		TaskID: string(view.Relation.TaskID), FromQuotes: make([]AgentCitation, 0, len(view.FromQuotes)),
		ToQuotes:  make([]AgentCitation, 0, len(view.ToQuotes)),
		CreatedAt: formatTime(view.Relation.CreatedAt), UpdatedAt: formatTime(view.Relation.UpdatedAt),
	}
	for _, citation := range view.FromQuotes {
		out.FromQuotes = append(out.FromQuotes, agentCitationDTO(citation))
	}
	for _, citation := range view.ToQuotes {
		out.ToQuotes = append(out.ToQuotes, agentCitationDTO(citation))
	}
	return out
}

func savedViewDTO(view domain.SavedView) SavedView {
	out := SavedView{
		ID: string(view.ID), Name: view.Name, Type: string(view.Type), State: string(view.State),
		TagID: string(view.TagID), Sort: string(view.Sort), Pinned: view.Pinned(),
		CreatedAt: formatTime(view.CreatedAt), UpdatedAt: formatTime(view.UpdatedAt),
	}
	return out
}

func requiredID(raw, label string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", codeError("invalid_request", "a "+label+" id is required")
	}
	if len(raw) > 64 || strings.ContainsAny(raw, " \t\n\r") {
		return "", codeError("invalid_request", "the "+label+" id is invalid")
	}
	return raw, nil
}

func optionalID(raw string) (string, error) {
	if strings.TrimSpace(raw) == "" {
		return "", nil
	}
	return requiredID(raw, "item")
}

func formatTime(when time.Time) string {
	if when.IsZero() {
		return ""
	}
	return when.UTC().Format(time.RFC3339)
}
