package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

type TodayOverrideInput struct {
	ItemID   domain.ContentID
	Position int
	Hidden   bool
	Now      time.Time
}

func (s *Store) SetTodayOverride(ctx context.Context, input TodayOverrideInput) (domain.TodayOverride, error) {
	if input.Position < 0 {
		return domain.TodayOverride{}, fmt.Errorf("%w: today position %d", domain.ErrInvalid, input.Position)
	}
	if input.Now.IsZero() {
		return domain.TodayOverride{}, fmt.Errorf("%w: today update time is zero", domain.ErrInvalid)
	}
	override := domain.TodayOverride{
		ItemID:    input.ItemID,
		Position:  input.Position,
		UpdatedAt: input.Now,
	}
	if input.Hidden {
		hidden := input.Now
		override.HiddenAt = &hidden
	}
	_, err := s.Write(ctx, "today.override", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if _, err := loadContent(ctx, r, input.ItemID); err != nil {
			return nil, err
		}
		return []Stmt{{
			SQL: `INSERT INTO today_overrides(content_id, position, hidden_at_ms, updated_at_ms) VALUES (?,?,?,?)
				ON CONFLICT(content_id) DO UPDATE SET position = excluded.position,
				hidden_at_ms = excluded.hidden_at_ms, updated_at_ms = excluded.updated_at_ms`,
			Args: []any{string(override.ItemID), int64(override.Position), nullMS(override.HiddenAt), toMS(override.UpdatedAt)},
		}}, nil
	})
	if err != nil {
		return domain.TodayOverride{}, err
	}
	return override, nil
}

func (s *Store) ClearTodayOverride(ctx context.Context, id domain.ContentID) error {
	_, err := s.Write(ctx, "today.clear", func(_ context.Context, _ Reader) ([]Stmt, error) {
		return []Stmt{{
			SQL:  `DELETE FROM today_overrides WHERE content_id = ?`,
			Args: []any{string(id)},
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
