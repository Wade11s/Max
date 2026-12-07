package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

// MaxTodayOrder bounds one manual Today sequence write.
const MaxTodayOrder = 5000

// TodayOrderItem is one slot in the manual Today sequence. Slice order is the
// order the reader sees. Hidden slots keep their place without rendering.
type TodayOrderItem struct {
	ItemID domain.ContentID
	Hidden bool
}

// SaveTodayOrder replaces the manual Today sequence in one batch. Positions
// become dense, hidden timestamps survive a reorder, and overrides for items
// that left Today are dropped.
func (s *Store) SaveTodayOrder(ctx context.Context, items []TodayOrderItem, now time.Time) error {
	if len(items) == 0 || len(items) > MaxTodayOrder {
		return fmt.Errorf("%w: today order has %d items", domain.ErrInvalid, len(items))
	}
	if now.IsZero() {
		return fmt.Errorf("%w: today order time is zero", domain.ErrInvalid)
	}
	_, err := s.Write(ctx, "today.order", func(ctx context.Context, r Reader) ([]Stmt, error) {
		placeholders := make([]string, len(items))
		args := make([]any, len(items))
		seen := map[domain.ContentID]bool{}
		for i, item := range items {
			if item.ItemID == "" || seen[item.ItemID] {
				return nil, fmt.Errorf("%w: today order repeats %q", domain.ErrInvalid, item.ItemID)
			}
			seen[item.ItemID] = true
			placeholders[i] = "?"
			args[i] = string(item.ItemID)
		}
		in := `(` + strings.Join(placeholders, ",") + `)`
		row, err := r.One(ctx, `SELECT COUNT(*) FROM content_items WHERE content_id IN `+in, args...)
		if err != nil {
			return nil, err
		}
		n, err := row.Int(0)
		if err != nil {
			return nil, err
		}
		if int(n) != len(items) {
			return nil, fmt.Errorf("%w: today order names %d items but %d exist", ErrNotFound, len(items), n)
		}
		stmts := make([]Stmt, 0, len(items)+1)
		for i, item := range items {
			var hidden any
			if item.Hidden {
				hidden = toMS(now)
			}
			stmts = append(stmts, Stmt{
				SQL: `INSERT INTO today_overrides(content_id, position, hidden_at_ms, updated_at_ms)
					VALUES (?,?,?,?)
					ON CONFLICT(content_id) DO UPDATE SET position = excluded.position,
					hidden_at_ms = CASE WHEN excluded.hidden_at_ms IS NULL THEN NULL
						ELSE COALESCE(today_overrides.hidden_at_ms, excluded.hidden_at_ms) END,
					updated_at_ms = excluded.updated_at_ms`,
				Args: []any{string(item.ItemID), int64(i), hidden, toMS(now)},
			})
		}
		stmts = append(stmts, Stmt{
			SQL:  `DELETE FROM today_overrides WHERE content_id NOT IN ` + in,
			Args: args,
		})
		return stmts, nil
	})
	return err
}

// SetTodayHidden hides or restores one item without touching its position, so
// Unhide returns the item to the slot it left.
func (s *Store) SetTodayHidden(ctx context.Context, id domain.ContentID, hidden bool, now time.Time) error {
	if id == "" {
		return fmt.Errorf("%w: today item id is empty", domain.ErrInvalid)
	}
	if now.IsZero() {
		return fmt.Errorf("%w: today update time is zero", domain.ErrInvalid)
	}
	_, err := s.Write(ctx, "today.hidden", func(_ context.Context, _ Reader) ([]Stmt, error) {
		return []Stmt{{
			SQL: `UPDATE today_overrides SET
				hidden_at_ms = CASE WHEN ? THEN COALESCE(hidden_at_ms, ?) ELSE NULL END,
				updated_at_ms = ? WHERE content_id = ?`,
			Args:  []any{boolInt(hidden), toMS(now), toMS(now), string(id)},
			Guard: true,
		}}, nil
	})
	return err
}

type TodayOverridePage struct {
	Overrides []domain.TodayOverride
	Page      PageInfo
}

func (s *Store) ListTodayOverrides(ctx context.Context, page Page) (TodayOverridePage, error) {
	size, err := page.limit()
	if err != nil {
		return TodayOverridePage{}, err
	}
	var result TodayOverridePage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if page.Cursor != "" {
			where = append(where, "(position > ? OR (position = ? AND content_id > ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT content_id, position, hidden_at_ms, updated_at_ms FROM today_overrides WHERE `+
				strings.Join(where, " AND ")+` ORDER BY position ASC, content_id ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			position, _ := row.Int(1)
			id, _ := row.String(0)
			return position, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Overrides = make([]domain.TodayOverride, 0, len(rows))
		for _, row := range rows {
			override, err := scanTodayOverride(row)
			if err != nil {
				return err
			}
			result.Overrides = append(result.Overrides, override)
		}
		return nil
	})
	return result, err
}

func scanTodayOverride(row Row) (domain.TodayOverride, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.TodayOverride{}, err
	}
	position, err := row.Int(1)
	if err != nil {
		return domain.TodayOverride{}, err
	}
	hidden, err := row.TimePtr(2)
	if err != nil {
		return domain.TodayOverride{}, err
	}
	updated, err := row.Int(3)
	if err != nil {
		return domain.TodayOverride{}, err
	}
	return domain.TodayOverride{
		ItemID:    domain.ContentID(id),
		Position:  int(position),
		HiddenAt:  hidden,
		UpdatedAt: fromMS(updated),
	}, nil
}

type RecommendInput struct {
	ItemID domain.ContentID
	TaskID domain.TaskID
	Reason string
	Now    time.Time
}

func (s *Store) Recommend(ctx context.Context, input RecommendInput) (domain.ReadingRecommendation, bool, error) {
	var recommendation domain.ReadingRecommendation
	reused := false
	_, err := s.Write(ctx, "today.recommend", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if _, err := loadContent(ctx, r, input.ItemID); err != nil {
			return nil, err
		}
		if _, err := r.One(ctx, `SELECT task_id FROM agent_tasks WHERE task_id = ?`, string(input.TaskID)); err != nil {
			return nil, err
		}
		row, err := r.One(ctx, `SELECT recommendation_id, content_id, task_id, reason, status, created_at_ms, dismissed_at_ms
			FROM reading_recommendations WHERE task_id = ? AND content_id = ?`,
			string(input.TaskID), string(input.ItemID))
		if err == nil {
			existing, scanErr := scanRecommendation(row)
			if scanErr != nil {
				return nil, scanErr
			}
			recommendation = existing
			reused = true
			return nil, nil
		}
		if !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		recommendation, err = domain.NewReadingRecommendation(domain.NewRecommendationID(), input.ItemID,
			input.TaskID, input.Reason, input.Now)
		if err != nil {
			return nil, err
		}
		return []Stmt{{
			SQL: `INSERT INTO reading_recommendations(recommendation_id, content_id, task_id, reason, status, created_at_ms, dismissed_at_ms)
				VALUES (?,?,?,?,?,?,?)`,
			Args: []any{string(recommendation.ID), string(recommendation.ItemID), string(recommendation.TaskID),
				recommendation.Reason, string(recommendation.Status), toMS(recommendation.CreatedAt), nil},
		}}, nil
	})
	if err != nil {
		return domain.ReadingRecommendation{}, false, err
	}
	return recommendation, reused, nil
}

func (s *Store) DismissRecommendation(ctx context.Context, id domain.RecommendationID, now time.Time) (domain.ReadingRecommendation, error) {
	var recommendation domain.ReadingRecommendation
	_, err := s.Write(ctx, "today.dismiss", func(ctx context.Context, r Reader) ([]Stmt, error) {
		row, err := r.One(ctx, `SELECT recommendation_id, content_id, task_id, reason, status, created_at_ms, dismissed_at_ms
			FROM reading_recommendations WHERE recommendation_id = ?`, string(id))
		if err != nil {
			return nil, err
		}
		recommendation, err = scanRecommendation(row)
		if err != nil {
			return nil, err
		}
		wasDismissed := recommendation.Status == domain.RecommendationDismissed
		if err := recommendation.Dismiss(now); err != nil {
			return nil, err
		}
		if wasDismissed {
			return nil, nil
		}
		return []Stmt{{
			SQL: `UPDATE reading_recommendations SET status = ?, dismissed_at_ms = ?
				WHERE recommendation_id = ? AND status = 'suggested'`,
			Args:  []any{string(recommendation.Status), nullMS(recommendation.DismissedAt), string(recommendation.ID)},
			Guard: true,
		}}, nil
	})
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	return recommendation, nil
}

type RecommendationPage struct {
	Items []domain.ReadingRecommendation
	Page  PageInfo
}

func (s *Store) ListRecommendations(ctx context.Context, status *domain.RecommendationStatus, page Page) (RecommendationPage, error) {
	if status != nil && !status.Valid() {
		return RecommendationPage{}, fmt.Errorf("%w: recommendation status %q", domain.ErrInvalid, *status)
	}
	size, err := page.limit()
	if err != nil {
		return RecommendationPage{}, err
	}
	var result RecommendationPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if status != nil {
			where = append(where, "status = ?")
			args = append(args, string(*status))
		}
		if page.Cursor != "" {
			where = append(where, "(created_at_ms < ? OR (created_at_ms = ? AND recommendation_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT recommendation_id, content_id, task_id, reason, status, created_at_ms, dismissed_at_ms
			 FROM reading_recommendations WHERE `+strings.Join(where, " AND ")+
				` ORDER BY created_at_ms DESC, recommendation_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(5)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Items = make([]domain.ReadingRecommendation, 0, len(rows))
		for _, row := range rows {
			rec, err := scanRecommendation(row)
			if err != nil {
				return err
			}
			result.Items = append(result.Items, rec)
		}
		return nil
	})
	return result, err
}

func scanRecommendation(row Row) (domain.ReadingRecommendation, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	item, err := row.String(1)
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	task, err := row.String(2)
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	reason, err := row.String(3)
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	statusRaw, err := row.String(4)
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	status := domain.RecommendationStatus(statusRaw)
	if !status.Valid() {
		return domain.ReadingRecommendation{}, fmt.Errorf("%w: recommendation status %q", ErrCorrupt, statusRaw)
	}
	created, err := row.Int(5)
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	dismissed, err := row.TimePtr(6)
	if err != nil {
		return domain.ReadingRecommendation{}, err
	}
	return domain.ReadingRecommendation{
		ID:          domain.RecommendationID(id),
		ItemID:      domain.ContentID(item),
		TaskID:      domain.TaskID(task),
		Reason:      reason,
		Status:      status,
		CreatedAt:   fromMS(created),
		DismissedAt: dismissed,
	}, nil
}
