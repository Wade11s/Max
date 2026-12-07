package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const contentColumns = `content_id, content_type, title, author, source, canonical_url,
	current_version_id, reading_state, completion_kind, progress_bps,
	acquired_at_ms, last_opened_at_ms, completed_at_ms, archived_at_ms,
	triaged_at_ms, shortlisted_at_ms, planned_for_ms, updated_at_ms`

type CreateContentInput struct {
	ID           domain.ContentID
	Type         domain.ContentType
	Title        string
	Author       string
	Source       string
	CanonicalURL string
	AcquiredAt   time.Time
	Now          time.Time
}

func (s *Store) CreateContent(ctx context.Context, input CreateContentInput) (domain.ContentItem, error) {
	id := input.ID
	if id == "" {
		id = domain.NewContentID()
	}
	now := input.Now
	if now.IsZero() {
		now = input.AcquiredAt
	}
	item := domain.ContentItem{
		ID:           id,
		Type:         input.Type,
		Title:        input.Title,
		Author:       input.Author,
		Source:       input.Source,
		CanonicalURL: input.CanonicalURL,
		ReadingState: domain.ReadingUnread,
		AcquiredAt:   input.AcquiredAt,
		UpdatedAt:    now,
	}
	if err := item.Validate(); err != nil {
		return domain.ContentItem{}, err
	}
	_, err := s.Write(ctx, "content.create", func(_ context.Context, _ Reader) ([]Stmt, error) {
		return []Stmt{
			{
				SQL:  `INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?, 'content_item', ?)`,
				Args: []any{string(id), toMS(now)},
			},
			{
				SQL: `INSERT INTO content_items(` + contentColumns + `) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
				Args: []any{
					string(id), string(item.Type), item.Title, item.Author, item.Source, item.CanonicalURL,
					"", string(item.ReadingState), "", item.ProgressBPS,
					toMS(item.AcquiredAt), nil, nil, nil, nil, nil, nil, toMS(item.UpdatedAt),
				},
			},
		}, nil
	})
	if err != nil {
		return domain.ContentItem{}, err
	}
	return item, nil
}

func (s *Store) GetContent(ctx context.Context, id domain.ContentID) (domain.ContentItem, error) {
	var item domain.ContentItem
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		var err error
		item, err = loadContent(ctx, r, id)
		return err
	})
	return item, err
}

type ContentQuery struct {
	Page         Page
	State        *domain.ReadingState
	Type         *domain.ContentType
	Archived     *bool
	Shortlisted  *bool
	Inbox        bool
	TagID        *domain.TagID
	AcquiredFrom *time.Time
	AcquiredTo   *time.Time
	Sort         domain.ViewSort
}

type ContentPage struct {
	Items []domain.ContentItem
	Page  PageInfo
}

func (q ContentQuery) sort() (domain.ViewSort, error) {
	if q.Sort == "" {
		return domain.SortNewest, nil
	}
	if !q.Sort.Valid() {
		return "", fmt.Errorf("%w: content sort %q", domain.ErrInvalid, q.Sort)
	}
	return q.Sort, nil
}

func (q ContentQuery) where() ([]string, []any, error) {
	if q.State != nil && !q.State.Valid() {
		return nil, nil, fmt.Errorf("%w: reading state %q", domain.ErrInvalid, *q.State)
	}
	if q.Type != nil && !q.Type.Valid() {
		return nil, nil, fmt.Errorf("%w: content type %q", domain.ErrInvalid, *q.Type)
	}
	where := []string{"1=1"}
	args := []any{}
	if q.State != nil {
		where = append(where, "reading_state = ?")
		args = append(args, string(*q.State))
	}
	if q.Type != nil {
		where = append(where, "content_type = ?")
		args = append(args, string(*q.Type))
	}
	if q.Archived != nil {
		if *q.Archived {
			where = append(where, "archived_at_ms IS NOT NULL")
		} else {
			where = append(where, "archived_at_ms IS NULL")
		}
	}
	if q.Shortlisted != nil {
		if *q.Shortlisted {
			where = append(where, "shortlisted_at_ms IS NOT NULL")
		} else {
			where = append(where, "shortlisted_at_ms IS NULL")
		}
	}
	if q.Inbox {
		where = append(where, "triaged_at_ms IS NULL")
	}
	if q.TagID != nil {
		where = append(where, "EXISTS (SELECT 1 FROM tag_assignments ta WHERE ta.resource_id = content_items.content_id AND ta.tag_id = ?)")
		args = append(args, string(*q.TagID))
	}
	if q.AcquiredFrom != nil {
		where = append(where, "acquired_at_ms >= ?")
		args = append(args, toMS(*q.AcquiredFrom))
	}
	if q.AcquiredTo != nil {
		where = append(where, "acquired_at_ms < ?")
		args = append(args, toMS(*q.AcquiredTo))
	}
	return where, args, nil
}

func (s *Store) ListContent(ctx context.Context, query ContentQuery) (ContentPage, error) {
	sort, err := query.sort()
	if err != nil {
		return ContentPage{}, err
	}
	size, err := query.Page.limit()
	if err != nil {
		return ContentPage{}, err
	}
	where, args, err := query.where()
	if err != nil {
		return ContentPage{}, err
	}
	var result ContentPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(query.Page.Cursor)
		if err != nil {
			return err
		}
		order := " ORDER BY acquired_at_ms DESC, content_id DESC"
		if query.Page.Cursor != "" {
			if sort == domain.SortOldest {
				where = append(where, "(acquired_at_ms > ? OR (acquired_at_ms = ? AND content_id > ?))")
			} else {
				where = append(where, "(acquired_at_ms < ? OR (acquired_at_ms = ? AND content_id < ?))")
			}
			args = append(args, n, n, id)
		}
		if sort == domain.SortOldest {
			order = " ORDER BY acquired_at_ms ASC, content_id ASC"
		}
		sql := `SELECT ` + contentColumns + ` FROM content_items WHERE ` + strings.Join(where, " AND ") + order
		rows, err := r.Many(ctx, size+1, sql, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			ms, _ := row.Int(10)
			id, _ := row.String(0)
			return ms, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Items, err = scanContentRows(rows)
		return err
	})
	return result, err
}

func (s *Store) CountContent(ctx context.Context, query ContentQuery) (int, error) {
	where, args, err := query.where()
	if err != nil {
		return 0, err
	}
	var total int
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT COUNT(*) FROM content_items WHERE `+strings.Join(where, " AND "), args...)
		if err != nil {
			return err
		}
		n, err := row.Int(0)
		if err != nil {
			return err
		}
		total = int(n)
		return nil
	})
	return total, err
}

func (s *Store) ListContinueReading(ctx context.Context, page Page) (ContentPage, error) {
	size, err := page.limit()
	if err != nil {
		return ContentPage{}, err
	}
	var result ContentPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		where := []string{"reading_state = 'reading'", "last_opened_at_ms IS NOT NULL"}
		args := []any{}
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		if page.Cursor != "" {
			where = append(where, "(last_opened_at_ms < ? OR (last_opened_at_ms = ? AND content_id < ?))")
			args = append(args, n, n, id)
		}
		sql := `SELECT ` + contentColumns + ` FROM content_items WHERE ` + strings.Join(where, " AND ") +
			` ORDER BY last_opened_at_ms DESC, content_id DESC`
		rows, err := r.Many(ctx, size+1, sql, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			ms, _ := row.Int(11)
			id, _ := row.String(0)
			return ms, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Items, err = scanContentRows(rows)
		return err
	})
	return result, err
}

func loadContent(ctx context.Context, r Reader, id domain.ContentID) (domain.ContentItem, error) {
	row, err := r.One(ctx, `SELECT `+contentColumns+` FROM content_items WHERE content_id = ?`, string(id))
	if err != nil {
		return domain.ContentItem{}, err
	}
	return scanContent(row)
}

func scanContentRows(rows []Row) ([]domain.ContentItem, error) {
	items := make([]domain.ContentItem, 0, len(rows))
	for _, row := range rows {
		item, err := scanContent(row)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, nil
}

func scanContent(row Row) (domain.ContentItem, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.ContentItem{}, err
	}
	ctype, err := row.String(1)
	if err != nil {
		return domain.ContentItem{}, err
	}
	contentType, err := parseContentType(ctype)
	if err != nil {
		return domain.ContentItem{}, err
	}
	title, err := row.String(2)
	if err != nil {
		return domain.ContentItem{}, err
	}
	author, err := row.String(3)
	if err != nil {
		return domain.ContentItem{}, err
	}
	source, err := row.String(4)
	if err != nil {
		return domain.ContentItem{}, err
	}
	url, err := row.String(5)
	if err != nil {
		return domain.ContentItem{}, err
	}
	version, err := row.String(6)
	if err != nil {
		return domain.ContentItem{}, err
	}
	state, err := row.String(7)
	if err != nil {
		return domain.ContentItem{}, err
	}
	readingState, err := parseReadingState(state)
	if err != nil {
		return domain.ContentItem{}, err
	}
	completion, err := row.String(8)
	if err != nil {
		return domain.ContentItem{}, err
	}
	kind, err := parseCompletion(completion)
	if err != nil {
		return domain.ContentItem{}, err
	}
	progress, err := row.Int(9)
	if err != nil {
		return domain.ContentItem{}, err
	}
	acquired, err := row.Int(10)
	if err != nil {
		return domain.ContentItem{}, err
	}
	lastOpened, err := row.TimePtr(11)
	if err != nil {
		return domain.ContentItem{}, err
	}
	completed, err := row.TimePtr(12)
	if err != nil {
		return domain.ContentItem{}, err
	}
	archived, err := row.TimePtr(13)
	if err != nil {
		return domain.ContentItem{}, err
	}
	triaged, err := row.TimePtr(14)
	if err != nil {
		return domain.ContentItem{}, err
	}
	shortlisted, err := row.TimePtr(15)
	if err != nil {
		return domain.ContentItem{}, err
	}
	planned, err := row.TimePtr(16)
	if err != nil {
		return domain.ContentItem{}, err
	}
	updated, err := row.Int(17)
	if err != nil {
		return domain.ContentItem{}, err
	}
	item := domain.ContentItem{
		ID:             domain.ContentID(id),
		Type:           contentType,
		Title:          title,
		Author:         author,
		Source:         source,
		CanonicalURL:   url,
		CurrentVersion: domain.VersionID(version),
		ReadingState:   readingState,
		Completion:     kind,
		ProgressBPS:    int(progress),
		AcquiredAt:     fromMS(acquired),
		LastOpenedAt:   lastOpened,
		CompletedAt:    completed,
		ArchivedAt:     archived,
		TriagedAt:      triaged,
		ShortlistedAt:  shortlisted,
		PlannedFor:     planned,
		UpdatedAt:      fromMS(updated),
	}
	if err := item.Validate(); err != nil {
		return domain.ContentItem{}, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	return item, nil
}

func parseContentType(raw string) (domain.ContentType, error) {
	t := domain.ContentType(raw)
	if !t.Valid() {
		return "", fmt.Errorf("%w: content type %q", ErrCorrupt, raw)
	}
	return t, nil
}

func parseReadingState(raw string) (domain.ReadingState, error) {
	s := domain.ReadingState(raw)
	if !s.Valid() {
		return "", fmt.Errorf("%w: reading state %q", ErrCorrupt, raw)
	}
	return s, nil
}

func parseCompletion(raw string) (domain.CompletionKind, error) {
	if raw == "" {
		return "", nil
	}
	k := domain.CompletionKind(raw)
	if !k.Valid() {
		return "", fmt.Errorf("%w: completion kind %q", ErrCorrupt, raw)
	}
	return k, nil
}
