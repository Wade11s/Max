package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const noteColumns = `note_id, resource_id, content_id, title, markdown, revision, created_at_ms, updated_at_ms`

type CreateNoteInput struct {
	ContentID       domain.ContentID
	Title           string
	Markdown        string
	Origin          domain.Origin
	TaskID          domain.TaskID
	FromAgentOutput bool
	Confirmed       bool
	Now             time.Time
}

func (s *Store) CreateNote(ctx context.Context, input CreateNoteInput) (domain.Note, error) {
	var note domain.Note
	_, err := s.Write(ctx, "note.create", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if input.FromAgentOutput {
			if err := domain.SummarySaveAllowed(input.Confirmed); err != nil {
				return nil, err
			}
		}
		if input.ContentID != "" {
			if _, err := loadContent(ctx, r, input.ContentID); err != nil {
				return nil, err
			}
		}
		resource := domain.NewResourceID()
		var revision domain.NoteRevision
		var err error
		note, revision, err = domain.NewNote(domain.NewNoteID(), resource, input.ContentID,
			input.Title, input.Markdown, input.Origin, input.Now)
		if err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL:  `INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?, 'note', ?)`,
				Args: []any{string(resource), toMS(input.Now)},
			},
			{
				SQL: `INSERT INTO notes(` + noteColumns + `) VALUES (?,?,?,?,?,?,?,?)`,
				Args: []any{string(note.ID), string(note.Resource), string(note.ContentID),
					note.Title, note.Markdown, int64(note.Revision), toMS(note.CreatedAt), toMS(note.UpdatedAt)},
			},
			noteRevisionStmt(revision),
		}, nil
	})
	if err != nil {
		return domain.Note{}, err
	}
	return note, nil
}

type EditNoteInput struct {
	NoteID           domain.NoteID
	ExpectedRevision int
	Title            string
	Markdown         string
	Origin           domain.Origin
	TaskID           domain.TaskID
	Now              time.Time
}

func (s *Store) EditNote(ctx context.Context, input EditNoteInput) (domain.Note, error) {
	var note domain.Note
	_, err := s.Write(ctx, "note.edit", func(ctx context.Context, r Reader) ([]Stmt, error) {
		var err error
		row, err := r.One(ctx, `SELECT `+noteColumns+` FROM notes WHERE note_id = ?`, string(input.NoteID))
		if err != nil {
			return nil, err
		}
		note, err = scanNote(row)
		if err != nil {
			return nil, err
		}
		revision, err := domain.EditNote(&note, input.ExpectedRevision, input.Title, input.Markdown,
			input.Origin, input.TaskID, input.Now)
		if err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL: `UPDATE notes SET title = ?, markdown = ?, revision = ?, updated_at_ms = ?
					WHERE note_id = ? AND revision = ?`,
				Args: []any{note.Title, note.Markdown, int64(note.Revision), toMS(note.UpdatedAt),
					string(note.ID), int64(input.ExpectedRevision)},
				Guard: true,
			},
			noteRevisionStmt(revision),
		}, nil
	})
	if err != nil {
		return domain.Note{}, err
	}
	return note, nil
}

func noteRevisionStmt(revision domain.NoteRevision) Stmt {
	return Stmt{
		SQL: `INSERT INTO note_revisions(note_id, revision, parent_revision, title, markdown, origin, task_id, created_at_ms)
			VALUES (?,?,?,?,?,?,?,?)`,
		Args: []any{string(revision.NoteID), int64(revision.Revision), int64(revision.ParentRevision),
			revision.Title, revision.Markdown, string(revision.Origin), string(revision.TaskID), toMS(revision.CreatedAt)},
	}
}

func (s *Store) GetNote(ctx context.Context, id domain.NoteID) (domain.Note, error) {
	var note domain.Note
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT `+noteColumns+` FROM notes WHERE note_id = ?`, string(id))
		if err != nil {
			return err
		}
		note, err = scanNote(row)
		return err
	})
	return note, err
}

type NotePage struct {
	Notes []domain.Note
	Page  PageInfo
}

func (s *Store) ListNotes(ctx context.Context, contentID *domain.ContentID, page Page) (NotePage, error) {
	size, err := page.limit()
	if err != nil {
		return NotePage{}, err
	}
	var result NotePage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if contentID != nil {
			where = append(where, "content_id = ?")
			args = append(args, string(*contentID))
		}
		if page.Cursor != "" {
			where = append(where, "(updated_at_ms < ? OR (updated_at_ms = ? AND note_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+noteColumns+` FROM notes WHERE `+strings.Join(where, " AND ")+
				` ORDER BY updated_at_ms DESC, note_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(7)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Notes = make([]domain.Note, 0, len(rows))
		for _, row := range rows {
			note, err := scanNote(row)
			if err != nil {
				return err
			}
			result.Notes = append(result.Notes, note)
		}
		return nil
	})
	return result, err
}

type NoteRevisionPage struct {
	Revisions []domain.NoteRevision
	Page      PageInfo
}

func (s *Store) ListNoteRevisions(ctx context.Context, noteID domain.NoteID, page Page) (NoteRevisionPage, error) {
	size, err := page.limit()
	if err != nil {
		return NoteRevisionPage{}, err
	}
	var result NoteRevisionPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, _, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"note_id = ?"}
		args := []any{string(noteID)}
		if page.Cursor != "" {
			where = append(where, "revision < ?")
			args = append(args, n)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT note_id, revision, parent_revision, title, markdown, origin, task_id, created_at_ms
			 FROM note_revisions WHERE `+strings.Join(where, " AND ")+` ORDER BY revision DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			revision, _ := row.Int(1)
			return revision, ""
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Revisions = make([]domain.NoteRevision, 0, len(rows))
		for _, row := range rows {
			revision, err := scanNoteRevision(row)
			if err != nil {
				return err
			}
			result.Revisions = append(result.Revisions, revision)
		}
		return nil
	})
	return result, err
}

func scanNote(row Row) (domain.Note, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.Note{}, err
	}
	resource, err := row.String(1)
	if err != nil {
		return domain.Note{}, err
	}
	content, err := row.String(2)
	if err != nil {
		return domain.Note{}, err
	}
	title, err := row.String(3)
	if err != nil {
		return domain.Note{}, err
	}
	markdown, err := row.String(4)
	if err != nil {
		return domain.Note{}, err
	}
	revision, err := row.Int(5)
	if err != nil {
		return domain.Note{}, err
	}
	created, err := row.Int(6)
	if err != nil {
		return domain.Note{}, err
	}
	updated, err := row.Int(7)
	if err != nil {
		return domain.Note{}, err
	}
	return domain.Note{
		ID:        domain.NoteID(id),
		Resource:  domain.ResourceID(resource),
		ContentID: domain.ContentID(content),
		Title:     title,
		Markdown:  markdown,
		Revision:  int(revision),
		CreatedAt: fromMS(created),
		UpdatedAt: fromMS(updated),
	}, nil
}

func scanNoteRevision(row Row) (domain.NoteRevision, error) {
	note, err := row.String(0)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	revision, err := row.Int(1)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	parent, err := row.Int(2)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	title, err := row.String(3)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	markdown, err := row.String(4)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	originRaw, err := row.String(5)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	origin := domain.Origin(originRaw)
	if !origin.Valid() {
		return domain.NoteRevision{}, fmt.Errorf("%w: revision origin %q", ErrCorrupt, originRaw)
	}
	task, err := row.String(6)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	created, err := row.Int(7)
	if err != nil {
		return domain.NoteRevision{}, err
	}
	return domain.NoteRevision{
		NoteID:         domain.NoteID(note),
		Revision:       int(revision),
		ParentRevision: int(parent),
		Title:          title,
		Markdown:       markdown,
		Origin:         origin,
		TaskID:         domain.TaskID(task),
		CreatedAt:      fromMS(created),
	}, nil
}

func (s *Store) LinkNote(ctx context.Context, noteID domain.NoteID, resource domain.ResourceID, now time.Time) error {
	_, err := s.Write(ctx, "note.link", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if _, err := r.One(ctx, `SELECT note_id FROM notes WHERE note_id = ?`, string(noteID)); err != nil {
			return nil, err
		}
		if _, err := r.One(ctx, `SELECT kind FROM resources WHERE resource_id = ?`, string(resource)); err != nil {
			return nil, err
		}
		return []Stmt{{
			SQL: `INSERT INTO note_links(note_id, resource_id, created_at_ms) VALUES (?,?,?)
				ON CONFLICT(note_id, resource_id) DO NOTHING`,
			Args: []any{string(noteID), string(resource), toMS(now)},
		}}, nil
	})
	return err
}

const noteLinkSelect = `SELECT l.note_id, l.resource_id, r.kind,
	COALESCE(p.content_id, h.content_id, ''), COALESCE(p.version_id, h.version_id, ''),
	COALESCE(p.block_id, h.block_id, ''), COALESCE(p.quote, h.quote, ''),
	COALESCE(p.start_char, h.start_char, 0), COALESCE(p.end_char, h.end_char, 0),
	COALESCE(p.page, h.page, 0), l.created_at_ms
	FROM note_links l
	JOIN resources r ON r.resource_id = l.resource_id
	LEFT JOIN passages p ON p.resource_id = l.resource_id
	LEFT JOIN highlights h ON h.resource_id = l.resource_id`

type NoteLinkPage struct {
	Links []domain.NoteLink
	Page  PageInfo
}

// ListNoteLinks reads one note's typed links in resource order.
func (s *Store) ListNoteLinks(ctx context.Context, noteID domain.NoteID, page Page) (NoteLinkPage, error) {
	size, err := page.limit()
	if err != nil {
		return NoteLinkPage{}, err
	}
	var result NoteLinkPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		_, after, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"l.note_id = ?"}
		args := []any{string(noteID)}
		if page.Cursor != "" {
			where = append(where, "l.resource_id > ?")
			args = append(args, after)
		}
		rows, err := r.Many(ctx, size+1, noteLinkSelect+" WHERE "+strings.Join(where, " AND ")+
			` ORDER BY l.resource_id ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			resource, _ := row.String(1)
			return 0, resource
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Links, err = scanNoteLinks(rows)
		return err
	})
	return result, err
}

// NoteLinksForNotes reads the typed links for one page of notes with a bounded
// join per read instead of one query per note.
func (s *Store) NoteLinksForNotes(ctx context.Context, noteIDs []domain.NoteID) (map[domain.NoteID][]domain.NoteLink, error) {
	out := map[domain.NoteID][]domain.NoteLink{}
	if len(noteIDs) == 0 {
		return out, nil
	}
	if len(noteIDs) > MaxPageSize {
		return nil, fmt.Errorf("%w: note link read names %d notes", domain.ErrInvalid, len(noteIDs))
	}
	placeholders := make([]string, len(noteIDs))
	args := make([]any, len(noteIDs))
	for i, id := range noteIDs {
		placeholders[i] = "?"
		args[i] = string(id)
	}
	cursorNote, cursorResource := "", ""
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		for {
			where := []string{"l.note_id IN (" + strings.Join(placeholders, ",") + ")"}
			queryArgs := append([]any{}, args...)
			if cursorNote != "" {
				where = append(where, "(l.note_id > ? OR (l.note_id = ? AND l.resource_id > ?))")
				queryArgs = append(queryArgs, cursorNote, cursorNote, cursorResource)
			}
			rows, err := r.Many(ctx, MaxPageSize+1, noteLinkSelect+" WHERE "+strings.Join(where, " AND ")+
				` ORDER BY l.note_id ASC, l.resource_id ASC`, queryArgs...)
			if err != nil {
				return err
			}
			links, err := scanNoteLinks(rows)
			if err != nil {
				return err
			}
			for _, link := range links {
				out[link.NoteID] = append(out[link.NoteID], link)
			}
			if len(rows) <= MaxPageSize {
				return nil
			}
			last := rows[len(rows)-1]
			cursorNote, err = last.String(0)
			if err != nil {
				return err
			}
			cursorResource, err = last.String(1)
			if err != nil {
				return err
			}
		}
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

func scanNoteLinks(rows []Row) ([]domain.NoteLink, error) {
	links := make([]domain.NoteLink, 0, len(rows))
	for _, row := range rows {
		link, err := scanNoteLink(row)
		if err != nil {
			return nil, err
		}
		links = append(links, link)
	}
	return links, nil
}

func scanNoteLink(row Row) (domain.NoteLink, error) {
	note, err := row.String(0)
	if err != nil {
		return domain.NoteLink{}, err
	}
	resource, err := row.String(1)
	if err != nil {
		return domain.NoteLink{}, err
	}
	kindRaw, err := row.String(2)
	if err != nil {
		return domain.NoteLink{}, err
	}
	kind, err := domain.ParseLinkKind(kindRaw)
	if err != nil {
		return domain.NoteLink{}, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	content, err := row.String(3)
	if err != nil {
		return domain.NoteLink{}, err
	}
	version, err := row.String(4)
	if err != nil {
		return domain.NoteLink{}, err
	}
	block, err := row.String(5)
	if err != nil {
		return domain.NoteLink{}, err
	}
	quote, err := row.String(6)
	if err != nil {
		return domain.NoteLink{}, err
	}
	start, err := row.Int(7)
	if err != nil {
		return domain.NoteLink{}, err
	}
	end, err := row.Int(8)
	if err != nil {
		return domain.NoteLink{}, err
	}
	page, err := row.Int(9)
	if err != nil {
		return domain.NoteLink{}, err
	}
	created, err := row.Int(10)
	if err != nil {
		return domain.NoteLink{}, err
	}
	// A content link's resource id is the content id; passage and highlight
	// links carry it on the citation row.
	if kind == domain.LinkContent {
		content = resource
	}
	return domain.NoteLink{
		NoteID:     domain.NoteID(note),
		ResourceID: domain.ResourceID(resource),
		Kind:       kind,
		ContentID:  domain.ContentID(content),
		VersionID:  domain.VersionID(version),
		BlockID:    domain.BlockID(block),
		Quote:      quote,
		StartChar:  int(start),
		EndChar:    int(end),
		Page:       int(page),
		CreatedAt:  fromMS(created),
	}, nil
}
