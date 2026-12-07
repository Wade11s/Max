package domain

import (
	"strings"
	"time"
)

type Note struct {
	ID        NoteID
	Resource  ResourceID
	ContentID ContentID
	Title     string
	Markdown  string
	Revision  int
	CreatedAt time.Time
	UpdatedAt time.Time
}

// LinkKind is the resource a note links to.
type LinkKind string

const (
	LinkContent   LinkKind = "content"
	LinkPassage   LinkKind = "passage"
	LinkHighlight LinkKind = "highlight"
	LinkNote      LinkKind = "note"
	LinkSummary   LinkKind = "summary"
)

func (k LinkKind) Valid() bool {
	switch k {
	case LinkContent, LinkPassage, LinkHighlight, LinkNote, LinkSummary:
		return true
	}
	return false
}

// NoteLink joins a note to a resource. Passage and highlight links carry the
// citation the reader needs to reopen the source passage.
type NoteLink struct {
	NoteID     NoteID
	ResourceID ResourceID
	Kind       LinkKind
	ContentID  ContentID
	VersionID  VersionID
	BlockID    BlockID
	Quote      string
	StartChar  int
	EndChar    int
	Page       int
	CreatedAt  time.Time
}

// ParseLinkKind maps a resource kind to the typed note link kind.
func ParseLinkKind(raw string) (LinkKind, error) {
	switch raw {
	case "content_item", "content":
		return LinkContent, nil
	case "passage":
		return LinkPassage, nil
	case "highlight":
		return LinkHighlight, nil
	case "note":
		return LinkNote, nil
	case "summary":
		return LinkSummary, nil
	}
	return "", invalidf("note link kind %q", raw)
}

type NoteRevision struct {
	NoteID         NoteID
	Revision       int
	ParentRevision int
	Title          string
	Markdown       string
	Origin         Origin
	TaskID         TaskID
	CreatedAt      time.Time
}

func NewNote(id NoteID, resource ResourceID, content ContentID, title, markdown string, origin Origin, now time.Time) (Note, NoteRevision, error) {
	if id == "" || resource == "" {
		return Note{}, NoteRevision{}, invalidf("note has an empty id")
	}
	if strings.TrimSpace(title) == "" && strings.TrimSpace(markdown) == "" {
		return Note{}, NoteRevision{}, invalidf("note has no title or markdown")
	}
	if !origin.Valid() {
		return Note{}, NoteRevision{}, invalidf("note origin %q", origin)
	}
	if now.IsZero() {
		return Note{}, NoteRevision{}, invalidf("note creation time is zero")
	}
	note := Note{
		ID:        id,
		Resource:  resource,
		ContentID: content,
		Title:     title,
		Markdown:  markdown,
		Revision:  1,
		CreatedAt: now,
		UpdatedAt: now,
	}
	revision := NoteRevision{
		NoteID:         id,
		Revision:       1,
		ParentRevision: 0,
		Title:          title,
		Markdown:       markdown,
		Origin:         origin,
		CreatedAt:      now,
	}
	return note, revision, nil
}

func EditNote(note *Note, expected int, title, markdown string, origin Origin, task TaskID, now time.Time) (NoteRevision, error) {
	if note == nil {
		return NoteRevision{}, invalidf("note is nil")
	}
	if expected != note.Revision {
		return NoteRevision{}, &RevisionConflict{
			NoteID:          note.ID,
			Expected:        expected,
			Current:         note.Revision,
			CurrentTitle:    note.Title,
			CurrentMarkdown: note.Markdown,
		}
	}
	if strings.TrimSpace(title) == "" && strings.TrimSpace(markdown) == "" {
		return NoteRevision{}, invalidf("note has no title or markdown")
	}
	if !origin.Valid() {
		return NoteRevision{}, invalidf("note origin %q", origin)
	}
	if now.IsZero() {
		return NoteRevision{}, invalidf("note edit time is zero")
	}
	parent := note.Revision
	note.Revision++
	note.Title = title
	note.Markdown = markdown
	note.UpdatedAt = now
	return NoteRevision{
		NoteID:         note.ID,
		Revision:       note.Revision,
		ParentRevision: parent,
		Title:          title,
		Markdown:       markdown,
		Origin:         origin,
		TaskID:         task,
		CreatedAt:      now,
	}, nil
}
