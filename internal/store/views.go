package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const (
	SettingStaleDays = "review.stale_days"
	viewColumns      = `view_id, name, content_type, reading_state, tag_id, sort, pinned_at_ms, created_at_ms, updated_at_ms`
)

func (s *Store) GetSetting(ctx context.Context, key string) (string, bool, error) {
	var value string
	found := false
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT value FROM settings WHERE key = ?`, key)
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return nil
			}
			return err
		}
		value, err = row.String(0)
		found = err == nil
		return err
	})
	return value, found, err
}

func (s *Store) PutSetting(ctx context.Context, key, value string, now time.Time) error {
	if strings.TrimSpace(key) == "" {
		return fmt.Errorf("%w: setting key is empty", domain.ErrInvalid)
	}
	if now.IsZero() {
		return fmt.Errorf("%w: setting time is zero", domain.ErrInvalid)
	}
	_, err := s.Write(ctx, "setting.put", func(_ context.Context, _ Reader) ([]Stmt, error) {
		return []Stmt{{
			SQL: `INSERT INTO settings(key, value, updated_at_ms) VALUES (?,?,?)
				ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at_ms = excluded.updated_at_ms`,
			Args: []any{key, value, toMS(now)},
		}}, nil
	})
	return err
}

type SaveSavedViewInput struct {
	ID    domain.SavedViewID
	Name  string
	Type  domain.ContentType
	State domain.ReadingState
	TagID domain.TagID
	Sort  domain.ViewSort
	Now   time.Time
}

type SaveSavedViewOutcome struct {
	View    domain.SavedView
	Created bool
}

func (s *Store) SaveSavedView(ctx context.Context, input SaveSavedViewInput) (SaveSavedViewOutcome, error) {
	var outcome SaveSavedViewOutcome
	_, err := s.Write(ctx, "saved_view.save", func(ctx context.Context, r Reader) ([]Stmt, error) {
		name, err := domain.NormalizeViewName(input.Name)
		if err != nil {
			return nil, err
		}
		var existing domain.SavedView
		found := false
		if input.ID != "" {
			existing, err = loadSavedView(ctx, r, input.ID)
			if err != nil {
				return nil, err
			}
			found = true
		} else {
			existing, found, err = savedViewByName(ctx, r, name)
			if err != nil {
				return nil, err
			}
		}
		if found {
			owner, owned, err := savedViewNameOwner(ctx, r, name)
			if err != nil {
				return nil, err
			}
			if owned && owner != existing.ID {
				return nil, fmt.Errorf("%w: saved view name %q is already used", domain.ErrConflict, name)
			}
			if err := existing.Update(name, input.Type, input.State, input.TagID, input.Sort, input.Now); err != nil {
				return nil, err
			}
			if existing.TagID != "" {
				if _, err := loadTag(ctx, r, existing.TagID); err != nil {
					return nil, err
				}
			}
			outcome.View = existing
			return []Stmt{{
				SQL: `UPDATE saved_views SET name = ?, content_type = ?, reading_state = ?, tag_id = ?,
					sort = ?, updated_at_ms = ? WHERE view_id = ?`,
				Args: []any{existing.Name, string(existing.Type), string(existing.State), string(existing.TagID),
					string(existing.Sort), toMS(existing.UpdatedAt), string(existing.ID)},
				Guard: true,
			}}, nil
		}
		view, err := domain.NewSavedView(domain.NewSavedViewID(), name, input.Type, input.State, input.TagID, input.Sort, input.Now)
		if err != nil {
			return nil, err
		}
		if view.TagID != "" {
			if _, err := loadTag(ctx, r, view.TagID); err != nil {
				return nil, err
			}
		}
		outcome.View = view
		outcome.Created = true
		return []Stmt{{
			SQL: `INSERT INTO saved_views(` + viewColumns + `) VALUES (?,?,?,?,?,?,NULL,?,?)`,
			Args: []any{string(view.ID), view.Name, string(view.Type), string(view.State), string(view.TagID),
				string(view.Sort), toMS(view.CreatedAt), toMS(view.UpdatedAt)},
		}}, nil
	})
	if err != nil {
		return SaveSavedViewOutcome{}, err
	}
	return outcome, nil
}

func (s *Store) SetSavedViewPinned(ctx context.Context, id domain.SavedViewID, pinned bool, now time.Time) (domain.SavedView, error) {
	var view domain.SavedView
	_, err := s.Write(ctx, "saved_view.pin", func(ctx context.Context, r Reader) ([]Stmt, error) {
		var err error
		view, err = loadSavedView(ctx, r, id)
		if err != nil {
			return nil, err
		}
		if err := view.Pin(pinned, now); err != nil {
			return nil, err
		}
		return []Stmt{{
			SQL:   `UPDATE saved_views SET pinned_at_ms = ?, updated_at_ms = ? WHERE view_id = ?`,
			Args:  []any{nullMS(view.PinnedAt), toMS(view.UpdatedAt), string(view.ID)},
			Guard: true,
		}}, nil
	})
	if err != nil {
		return domain.SavedView{}, err
	}
	return view, nil
}

func (s *Store) DeleteSavedView(ctx context.Context, id domain.SavedViewID) error {
	_, err := s.Write(ctx, "saved_view.delete", func(_ context.Context, _ Reader) ([]Stmt, error) {
		return []Stmt{{
			SQL:   `DELETE FROM saved_views WHERE view_id = ?`,
			Args:  []any{string(id)},
			Guard: true,
		}}, nil
	})
	return err
}

type SavedViewPage struct {
	Views []domain.SavedView
	Page  PageInfo
}

func (s *Store) ListSavedViews(ctx context.Context, page Page) (SavedViewPage, error) {
	size, err := page.limit()
	if err != nil {
		return SavedViewPage{}, err
	}
	var result SavedViewPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if page.Cursor != "" {
			where = append(where, "(updated_at_ms < ? OR (updated_at_ms = ? AND view_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+viewColumns+` FROM saved_views WHERE `+strings.Join(where, " AND ")+
				` ORDER BY updated_at_ms DESC, view_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(8)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Views = make([]domain.SavedView, 0, len(rows))
		for _, row := range rows {
			view, err := scanSavedView(row)
			if err != nil {
				return err
			}
			result.Views = append(result.Views, view)
		}
		return nil
	})
	return result, err
}

func loadSavedView(ctx context.Context, r Reader, id domain.SavedViewID) (domain.SavedView, error) {
	row, err := r.One(ctx, `SELECT `+viewColumns+` FROM saved_views WHERE view_id = ?`, string(id))
	if err != nil {
		return domain.SavedView{}, err
	}
	return scanSavedView(row)
}

func savedViewByName(ctx context.Context, r Reader, name string) (domain.SavedView, bool, error) {
	row, err := r.One(ctx, `SELECT `+viewColumns+` FROM saved_views WHERE name = ? COLLATE NOCASE`, name)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return domain.SavedView{}, false, nil
		}
		return domain.SavedView{}, false, err
	}
	view, err := scanSavedView(row)
	return view, err == nil, err
}

func savedViewNameOwner(ctx context.Context, r Reader, name string) (domain.SavedViewID, bool, error) {
	row, err := r.One(ctx, `SELECT view_id FROM saved_views WHERE name = ? COLLATE NOCASE`, name)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return "", false, nil
		}
		return "", false, err
	}
	id, err := row.String(0)
	return domain.SavedViewID(id), err == nil, err
}

func scanSavedView(row Row) (domain.SavedView, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.SavedView{}, err
	}
	name, err := row.String(1)
	if err != nil {
		return domain.SavedView{}, err
	}
	contentType, err := row.String(2)
	if err != nil {
		return domain.SavedView{}, err
	}
	state, err := row.String(3)
	if err != nil {
		return domain.SavedView{}, err
	}
	tag, err := row.String(4)
	if err != nil {
		return domain.SavedView{}, err
	}
	sort, err := row.String(5)
	if err != nil {
		return domain.SavedView{}, err
	}
	pinned, err := row.TimePtr(6)
	if err != nil {
		return domain.SavedView{}, err
	}
	created, err := row.Int(7)
	if err != nil {
		return domain.SavedView{}, err
	}
	updated, err := row.Int(8)
	if err != nil {
		return domain.SavedView{}, err
	}
	return domain.SavedView{
		ID:        domain.SavedViewID(id),
		Name:      name,
		Type:      domain.ContentType(contentType),
		State:     domain.ReadingState(state),
		TagID:     domain.TagID(tag),
		Sort:      domain.ViewSort(sort),
		PinnedAt:  pinned,
		CreatedAt: fromMS(created),
		UpdatedAt: fromMS(updated),
	}, nil
}

func (s *Store) SetTagPinned(ctx context.Context, id domain.TagID, pinned bool, now time.Time) error {
	if now.IsZero() {
		return fmt.Errorf("%w: tag pin time is zero", domain.ErrInvalid)
	}
	_, err := s.Write(ctx, "tag.pin", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if _, err := loadTag(ctx, r, id); err != nil {
			return nil, err
		}
		if !pinned {
			return []Stmt{{SQL: `DELETE FROM tag_pins WHERE tag_id = ?`, Args: []any{string(id)}}}, nil
		}
		return []Stmt{{
			SQL: `INSERT INTO tag_pins(tag_id, pinned_at_ms) VALUES (?,?)
				ON CONFLICT(tag_id) DO UPDATE SET pinned_at_ms = excluded.pinned_at_ms`,
			Args: []any{string(id), toMS(now)},
		}}, nil
	})
	return err
}

func (s *Store) PinnedTagIDs(ctx context.Context) ([]domain.TagID, error) {
	var ids []domain.TagID
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, 1000,
			`SELECT p.tag_id FROM tag_pins p JOIN tags t ON t.tag_id = p.tag_id
			 WHERE t.merged_into_tag_id IS NULL ORDER BY p.pinned_at_ms DESC, p.tag_id DESC`)
		if err != nil {
			return err
		}
		ids = make([]domain.TagID, 0, len(rows))
		for _, row := range rows {
			id, err := row.String(0)
			if err != nil {
				return err
			}
			ids = append(ids, domain.TagID(id))
		}
		return nil
	})
	return ids, err
}

type ReviewCounts struct {
	Saved    int
	Finished int
	Skimmed  int
	Archived int
}

func (s *Store) ReviewCounts(ctx context.Context, from, to time.Time) (ReviewCounts, error) {
	if !to.After(from) {
		return ReviewCounts{}, fmt.Errorf("%w: review range", domain.ErrInvalid)
	}
	var counts ReviewCounts
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT COUNT(*) FROM content_items WHERE acquired_at_ms >= ? AND acquired_at_ms < ?`,
			toMS(from), toMS(to))
		if err != nil {
			return err
		}
		n, err := row.Int(0)
		if err != nil {
			return err
		}
		counts.Saved = int(n)
		rows, err := r.Many(ctx, 2,
			`SELECT completion_kind, COUNT(*) FROM reading_events
			 WHERE kind = 'finish' AND at_ms >= ? AND at_ms < ? GROUP BY completion_kind`,
			toMS(from), toMS(to))
		if err != nil {
			return err
		}
		for _, row := range rows {
			kind, err := row.String(0)
			if err != nil {
				return err
			}
			n, err := row.Int(1)
			if err != nil {
				return err
			}
			switch domain.CompletionKind(kind) {
			case domain.CompletionRead:
				counts.Finished = int(n)
			case domain.CompletionSkimmed:
				counts.Skimmed = int(n)
			}
		}
		row, err = r.One(ctx, `SELECT COUNT(*) FROM reading_events
			WHERE kind = 'archive' AND archived = 1 AND at_ms >= ? AND at_ms < ?`, toMS(from), toMS(to))
		if err != nil {
			return err
		}
		n, err = row.Int(0)
		if err != nil {
			return err
		}
		counts.Archived = int(n)
		return nil
	})
	return counts, err
}

type DayCount struct {
	Day       time.Time
	Saved     int
	Remaining int
}

func (s *Store) AcquisitionDays(ctx context.Context, from, to time.Time) ([]DayCount, error) {
	if !to.After(from) {
		return nil, fmt.Errorf("%w: acquisition range", domain.ErrInvalid)
	}
	var days []DayCount
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, 400,
			`SELECT acquired_at_ms / 86400000 AS day, COUNT(*),
				SUM(CASE WHEN reading_state <> 'finished' AND archived_at_ms IS NULL THEN 1 ELSE 0 END)
			 FROM content_items WHERE acquired_at_ms >= ? AND acquired_at_ms < ?
			 GROUP BY day ORDER BY day ASC`, toMS(from), toMS(to))
		if err != nil {
			return err
		}
		days = make([]DayCount, 0, len(rows))
		for _, row := range rows {
			day, err := row.Int(0)
			if err != nil {
				return err
			}
			saved, err := row.Int(1)
			if err != nil {
				return err
			}
			remaining, err := row.Int(2)
			if err != nil {
				return err
			}
			days = append(days, DayCount{
				Day:       fromMS(day * 86400000),
				Saved:     int(saved),
				Remaining: int(remaining),
			})
		}
		return nil
	})
	return days, err
}

// SetTodayOrder writes the visible Today positions in one batch. A hidden
// override keeps its hidden time, so reorder never restores a hidden item.
func (s *Store) SetTodayOrder(ctx context.Context, ids []domain.ContentID, now time.Time) error {
	if len(ids) == 0 {
		return nil
	}
	if len(ids) > 1000 {
		return fmt.Errorf("%w: today order has %d items", domain.ErrInvalid, len(ids))
	}
	if now.IsZero() {
		return fmt.Errorf("%w: today order time is zero", domain.ErrInvalid)
	}
	_, err := s.Write(ctx, "today.order", func(ctx context.Context, r Reader) ([]Stmt, error) {
		placeholders := make([]string, len(ids))
		args := make([]any, len(ids))
		seen := map[domain.ContentID]bool{}
		for i, id := range ids {
			if id == "" || seen[id] {
				return nil, fmt.Errorf("%w: today order repeats %q", domain.ErrInvalid, id)
			}
			seen[id] = true
			placeholders[i] = "?"
			args[i] = string(id)
		}
		row, err := r.One(ctx, `SELECT COUNT(*) FROM content_items WHERE content_id IN (`+
			strings.Join(placeholders, ",")+`)`, args...)
		if err != nil {
			return nil, err
		}
		n, err := row.Int(0)
		if err != nil {
			return nil, err
		}
		if int(n) != len(ids) {
			return nil, fmt.Errorf("%w: today order names %d items but %d exist", ErrNotFound, len(ids), n)
		}
		stmts := make([]Stmt, 0, len(ids))
		for i, id := range ids {
			stmts = append(stmts, Stmt{
				SQL: `INSERT INTO today_overrides(content_id, position, hidden_at_ms, updated_at_ms)
					VALUES (?,?,NULL,?)
					ON CONFLICT(content_id) DO UPDATE SET position = excluded.position,
					updated_at_ms = excluded.updated_at_ms`,
				Args: []any{string(id), int64(i), toMS(now)},
			})
		}
		return stmts, nil
	})
	return err
}
