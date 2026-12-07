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

type NoteLink struct {
	NoteID     NoteID
	ResourceID ResourceID
	CreatedAt  time.Time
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

// EditNote appends a revision. An Agent edit must name the revision it saw;
// a mismatch returns the current text so the caller can show a diff.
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
