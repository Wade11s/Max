package app

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func (r *Reader) OpenItem(ctx context.Context, id domain.ContentID) (ItemView, error) {
	if _, err := r.store.OpenContent(ctx, id, r.now()); err != nil {
		return ItemView{}, err
	}
	return r.view(ctx, id)
}

func (r *Reader) RecordProgress(ctx context.Context, id domain.ContentID, bps int) (ItemView, error) {
	if _, err := r.store.RecordProgress(ctx, id, bps, r.now()); err != nil {
		return ItemView{}, err
	}
	return r.view(ctx, id)
}

func (r *Reader) FinishReading(ctx context.Context, id domain.ContentID, kind string) (ItemView, error) {
	completion := domain.CompletionKind(kind)
	if !completion.Valid() {
		return ItemView{}, fmt.Errorf("%w: completion kind %q", domain.ErrInvalid, kind)
	}
	if _, err := r.store.FinishContent(ctx, id, completion, r.now()); err != nil {
		return ItemView{}, err
	}
	return r.view(ctx, id)
}

func (r *Reader) ReopenItem(ctx context.Context, id domain.ContentID) (ItemView, error) {
	if _, err := r.store.ReopenContent(ctx, id, r.now()); err != nil {
		return ItemView{}, err
	}
	return r.view(ctx, id)
}

func (r *Reader) ArchiveItem(ctx context.Context, id domain.ContentID, archived bool) (ItemView, error) {
	if _, err := r.store.ArchiveContent(ctx, id, archived, r.now()); err != nil {
		return ItemView{}, err
	}
	return r.view(ctx, id)
}

func (r *Reader) ShortlistItem(ctx context.Context, id domain.ContentID, shortlisted bool) (ItemView, error) {
	if _, err := r.store.ShortlistContent(ctx, id, shortlisted, r.now()); err != nil {
		return ItemView{}, err
	}
	return r.view(ctx, id)
}

func (r *Reader) CreateNote(ctx context.Context, contentID domain.ContentID, title, markdown string) (domain.Note, error) {
	return r.store.CreateNote(ctx, store.CreateNoteInput{
		ContentID: contentID,
		Title:     title,
		Markdown:  markdown,
		Origin:    domain.OriginHuman,
		Now:       r.now(),
	})
}

// NoteView pairs a note with the typed resources it cites.
type NoteView struct {
	Note  domain.Note
	Links []domain.NoteLink
}

type NoteListPage struct {
	Notes []NoteView
	Page  store.PageInfo
}

func (r *Reader) ListNotes(ctx context.Context, contentID domain.ContentID, cursor string) (NoteListPage, error) {
	var filter *domain.ContentID
	if contentID != "" {
		filter = &contentID
	}
	page, err := r.store.ListNotes(ctx, filter, store.Page{Size: ReaderPage, Cursor: cursor})
	if err != nil {
		return NoteListPage{}, err
	}
	ids := make([]domain.NoteID, len(page.Notes))
	for i, note := range page.Notes {
		ids[i] = note.ID
	}
	links, err := r.store.NoteLinksForNotes(ctx, ids)
	if err != nil {
		return NoteListPage{}, err
	}
	out := NoteListPage{Notes: make([]NoteView, len(page.Notes)), Page: page.Page}
	for i, note := range page.Notes {
		out.Notes[i] = NoteView{Note: note, Links: links[note.ID]}
	}
	return out, nil
}

func (r *Reader) ListNoteRevisions(ctx context.Context, id domain.NoteID, cursor string) (store.NoteRevisionPage, error) {
	return r.store.ListNoteRevisions(ctx, id, store.Page{Size: ReaderPage, Cursor: cursor})
}

type NoteEditResult struct {
	Note     domain.Note
	Conflict *domain.RevisionConflict
}

func (r *Reader) EditNote(ctx context.Context, id domain.NoteID, expected int, title, markdown string) (NoteEditResult, error) {
	note, err := r.store.EditNote(ctx, store.EditNoteInput{
		NoteID:           id,
		ExpectedRevision: expected,
		Title:            title,
		Markdown:         markdown,
		Origin:           domain.OriginHuman,
		Now:              r.now(),
	})
	if err == nil {
		return NoteEditResult{Note: note}, nil
	}
	var conflict *domain.RevisionConflict
	if errors.As(err, &conflict) {
		return NoteEditResult{Conflict: conflict}, nil
	}
	return NoteEditResult{}, err
}

type SelectionInput struct {
	ContentID domain.ContentID
	VersionID domain.VersionID
	BlockID   domain.BlockID
	Quote     string
	Start     int
	End       int
}

type SelectionResult struct {
	Resource domain.ResourceID
	Kind     string
	Quote    string
	Page     int
}

func (r *Reader) SaveSelection(ctx context.Context, kind string, in SelectionInput) (SelectionResult, error) {
	if in.ContentID == "" || in.VersionID == "" || in.BlockID == "" {
		return SelectionResult{}, fmt.Errorf("%w: selection ids are empty", domain.ErrInvalid)
	}
	block, err := r.store.GetBlock(ctx, in.BlockID)
	if err != nil {
		return SelectionResult{}, err
	}
	if block.ContentID != in.ContentID || block.VersionID != in.VersionID {
		return SelectionResult{}, fmt.Errorf("%w: block belongs to another version", store.ErrConflict)
	}
	version, err := r.store.GetVersion(ctx, in.VersionID)
	if err != nil {
		return SelectionResult{}, err
	}
	data, err := r.blobs.ReadFile(version.Normalized.Hash)
	if err != nil {
		return SelectionResult{}, fmt.Errorf("reader: read normalized text: %w", err)
	}
	runes := []rune(string(data))
	if block.StartChar < 0 || block.EndChar > len(runes) || block.EndChar <= block.StartChar {
		return SelectionResult{}, fmt.Errorf("reader: block %s is outside the normalized text", block.ID)
	}
	text := string(runes[block.StartChar:block.EndChar])
	input := store.SaveSelectionInput{
		ContentID: in.ContentID,
		VersionID: in.VersionID,
		BlockID:   in.BlockID,
		BlockText: text,
		Quote:     in.Quote,
		StartChar: in.Start,
		EndChar:   in.End,
		Now:       r.now(),
	}
	switch kind {
	case "passage":
		passage, err := r.store.SavePassage(ctx, input)
		if err != nil {
			return SelectionResult{}, err
		}
		return SelectionResult{Resource: passage.Resource, Kind: kind, Quote: passage.Quote, Page: passage.Page}, nil
	case "highlight":
		highlight, err := r.store.SaveHighlight(ctx, input)
		if err != nil {
			return SelectionResult{}, err
		}
		return SelectionResult{Resource: highlight.Resource, Kind: kind, Quote: highlight.Quote, Page: highlight.Page}, nil
	default:
		return SelectionResult{}, fmt.Errorf("%w: selection kind %q", domain.ErrInvalid, kind)
	}
}

func (r *Reader) CreateNoteFromSelection(ctx context.Context, in SelectionInput, title, markdown string) (NoteView, SelectionResult, error) {
	selection, err := r.SaveSelection(ctx, "passage", in)
	if err != nil {
		return NoteView{}, SelectionResult{}, err
	}
	note, err := r.CreateNote(ctx, in.ContentID, title, markdown)
	if err != nil {
		return NoteView{}, SelectionResult{}, err
	}
	if err := r.store.LinkNote(ctx, note.ID, selection.Resource, r.now()); err != nil {
		return NoteView{}, SelectionResult{}, err
	}
	if err := r.store.LinkNote(ctx, note.ID, domain.ResourceID(in.ContentID), r.now()); err != nil {
		return NoteView{}, SelectionResult{}, err
	}
	links, err := r.store.NoteLinksForNotes(ctx, []domain.NoteID{note.ID})
	if err != nil {
		return NoteView{}, SelectionResult{}, err
	}
	return NoteView{Note: note, Links: links[note.ID]}, selection, nil
}

func (r *Reader) ListSelections(ctx context.Context, id domain.ContentID) (store.SelectionPage, error) {
	passages, err := r.allSelections(ctx, id, false)
	if err != nil {
		return store.SelectionPage{}, err
	}
	highlights, err := r.allSelections(ctx, id, true)
	if err != nil {
		return store.SelectionPage{}, err
	}
	passages.Highlights = highlights.Highlights
	return passages, nil
}

// allSelections reads every passage or highlight of one item through the store
// cursor, so Saved from this item shows the whole list instead of the first
// page.
func (r *Reader) allSelections(ctx context.Context, id domain.ContentID, highlights bool) (store.SelectionPage, error) {
	out := store.SelectionPage{}
	cursor := ""
	for {
		page := store.Page{Size: store.MaxPageSize, Cursor: cursor}
		var next store.SelectionPage
		var err error
		if highlights {
			next, err = r.store.ListHighlights(ctx, id, page)
		} else {
			next, err = r.store.ListPassages(ctx, id, page)
		}
		if err != nil {
			return store.SelectionPage{}, err
		}
		out.Passages = append(out.Passages, next.Passages...)
		out.Highlights = append(out.Highlights, next.Highlights...)
		if !next.Page.HasMore {
			return out, nil
		}
		cursor = next.Page.NextCursor
	}
}

type TagView struct {
	Tag    domain.Tag
	Pinned bool
}

func (r *Reader) ListTags(ctx context.Context) ([]TagView, error) {
	page, err := r.store.ListTags(ctx, false, store.Page{Size: store.MaxPageSize})
	if err != nil {
		return nil, err
	}
	pinned, err := r.store.PinnedTagIDs(ctx)
	if err != nil {
		return nil, err
	}
	pinnedSet := map[domain.TagID]bool{}
	for _, id := range pinned {
		pinnedSet[id] = true
	}
	out := make([]TagView, 0, len(page.Tags))
	for _, tag := range page.Tags {
		out = append(out, TagView{Tag: tag, Pinned: pinnedSet[tag.ID]})
	}
	return out, nil
}

func (r *Reader) CreateTag(ctx context.Context, name string) (TagView, bool, error) {
	tag, created, err := r.store.CreateTag(ctx, store.CreateTagInput{
		Name: name, Origin: domain.OriginHuman, Now: r.now(),
	})
	if err != nil {
		return TagView{}, false, err
	}
	return TagView{Tag: tag}, created, nil
}

func (r *Reader) RenameTag(ctx context.Context, id domain.TagID, name string) (TagView, error) {
	tag, err := r.store.RenameTag(ctx, store.RenameTagInput{
		TagID: id, Name: name, Origin: domain.OriginHuman, Now: r.now(),
	})
	if err != nil {
		return TagView{}, err
	}
	return TagView{Tag: tag}, nil
}

func (r *Reader) AssignTag(ctx context.Context, tag domain.TagID, resource domain.ResourceID) (domain.TagAssignment, bool, error) {
	return r.store.AssignTag(ctx, store.AssignTagInput{
		TagID: tag, ResourceID: resource, Origin: domain.OriginHuman, Now: r.now(),
	})
}

func (r *Reader) UnassignTag(ctx context.Context, id domain.AssignmentID) error {
	return r.store.UnassignTag(ctx, id, domain.OriginHuman, r.now())
}

func (r *Reader) MergeTags(ctx context.Context, source, target domain.TagID) (store.MergeOutcome, error) {
	return r.store.MergeTags(ctx, store.MergeTagsInput{
		Source: source, Target: target, Origin: domain.OriginHuman, Now: r.now(),
	})
}

func (r *Reader) UndoMerge(ctx context.Context, id domain.TagMergeID) (domain.TagMerge, error) {
	return r.store.UndoMerge(ctx, id, r.now())
}

func (r *Reader) DeleteTag(ctx context.Context, id domain.TagID, confirmed bool) error {
	if !confirmed {
		return fmt.Errorf("%w: deleting tag %s", domain.ErrConfirmationRequired, id)
	}
	return r.store.DeleteTag(ctx, store.DeleteTagInput{
		TagID: id, Origin: domain.OriginHuman, Confirmed: true, Now: r.now(),
	})
}

func (r *Reader) PinTag(ctx context.Context, id domain.TagID, pinned bool) error {
	return r.store.SetTagPinned(ctx, id, pinned, r.now())
}

func (r *Reader) ListTagAssignments(ctx context.Context, resource domain.ResourceID) (store.AssignmentPage, error) {
	return r.store.ListTagAssignments(ctx, store.AssignmentQuery{
		Page:       store.Page{Size: store.MaxPageSize},
		ResourceID: &resource,
	})
}

func (r *Reader) ListTagMerges(ctx context.Context) (store.MergePage, error) {
	return r.store.ListTagMerges(ctx, store.Page{Size: store.MaxPageSize})
}

type RelationView struct {
	Relation  domain.Relation
	FromTitle string
	ToTitle   string
}

func (r *Reader) ListRelations(ctx context.Context, id domain.ContentID) ([]RelationView, error) {
	page, err := r.store.ListRelations(ctx, domain.ResourceID(id), store.Page{Size: store.MaxPageSize})
	if err != nil {
		return nil, err
	}
	out := make([]RelationView, 0, len(page.Relations))
	for _, relation := range page.Relations {
		view := RelationView{Relation: relation}
		if item, err := r.store.GetContent(ctx, domain.ContentID(relation.From)); err == nil {
			view.FromTitle = item.Title
		}
		if item, err := r.store.GetContent(ctx, domain.ContentID(relation.To)); err == nil {
			view.ToTitle = item.Title
		}
		out = append(out, view)
	}
	return out, nil
}

func (r *Reader) CreateRelation(ctx context.Context, from, to domain.ContentID, relationType, rationale, evidence string) (domain.Relation, error) {
	if from == to {
		return domain.Relation{}, fmt.Errorf("%w: choose a different item", domain.ErrInvalid)
	}
	if strings.TrimSpace(rationale) == "" || strings.TrimSpace(evidence) == "" {
		return domain.Relation{}, fmt.Errorf("%w: a relation needs a rationale and evidence", domain.ErrInvalid)
	}
	kind := domain.RelationType(relationType)
	if !kind.Valid() {
		return domain.Relation{}, fmt.Errorf("%w: relation type %q", domain.ErrInvalid, relationType)
	}
	source, err := r.store.GetContent(ctx, from)
	if err != nil {
		return domain.Relation{}, err
	}
	target, err := r.store.GetContent(ctx, to)
	if err != nil {
		return domain.Relation{}, err
	}
	relation, _, err := r.store.SuggestRelation(ctx, store.SuggestRelationInput{
		From:        domain.ResourceID(from),
		To:          domain.ResourceID(to),
		Type:        kind,
		FromVersion: source.CurrentVersion,
		ToVersion:   target.CurrentVersion,
		Rationale:   strings.TrimSpace(rationale),
		Evidence:    strings.TrimSpace(evidence),
		Origin:      domain.OriginHuman,
		Now:         r.now(),
	})
	return relation, err
}
