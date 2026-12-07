package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const readingEventColumns = `event_id, content_id, kind, at_ms, state, completion_kind, progress_bps, archived, shortlisted`

func (s *Store) OpenContent(ctx context.Context, id domain.ContentID, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "open", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.Open(item, now)
	})
}

func (s *Store) RecordProgress(ctx context.Context, id domain.ContentID, bps int, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "progress", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.RecordProgress(item, bps, now)
	})
}

func (s *Store) FinishContent(ctx context.Context, id domain.ContentID, kind domain.CompletionKind, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "finish", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.Finish(item, kind, now)
	})
}

func (s *Store) ReopenContent(ctx context.Context, id domain.ContentID, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "reopen", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.Reopen(item, now)
	})
}

func (s *Store) ArchiveContent(ctx context.Context, id domain.ContentID, archived bool, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "archive", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.Archive(item, archived, now)
	})
}

func (s *Store) ShortlistContent(ctx context.Context, id domain.ContentID, on bool, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "shortlist", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.Shortlist(item, on, now)
	})
}

func (s *Store) PlanContent(ctx context.Context, id domain.ContentID, planned *time.Time, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "plan", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.Plan(item, planned, now)
	})
}

func (s *Store) TriageContent(ctx context.Context, id domain.ContentID, now time.Time) (domain.ContentItem, error) {
	return s.transitionContent(ctx, "triage", id, now, func(item *domain.ContentItem) (domain.ReadingEvent, error) {
		return domain.Triage(item, now)
	})
}

func (s *Store) transitionContent(ctx context.Context, name string, id domain.ContentID, now time.Time, transition func(*domain.ContentItem) (domain.ReadingEvent, error)) (domain.ContentItem, error) {
	var result domain.ContentItem
	_, err := s.Write(ctx, "reading."+name, func(ctx context.Context, r Reader) ([]Stmt, error) {
		item, err := loadContent(ctx, r, id)
		if err != nil {
			return nil, err
		}
		before := item
		event, err := transition(&item)
		if err != nil {
			return nil, err
		}
		result = item
		return []Stmt{contentStateUpdate(item, before), readingEventInsert(event)}, nil
	})
	if err != nil {
		return domain.ContentItem{}, err
	}
	return result, nil
}

func contentStateUpdate(item, before domain.ContentItem) Stmt {
	return Stmt{
		SQL: `UPDATE content_items SET reading_state = ?, completion_kind = ?, progress_bps = ?,
			last_opened_at_ms = ?, completed_at_ms = ?, archived_at_ms = ?, triaged_at_ms = ?,
			shortlisted_at_ms = ?, planned_for_ms = ?, updated_at_ms = ?
			WHERE content_id = ? AND updated_at_ms = ? AND reading_state = ?`,
		Args: []any{
			string(item.ReadingState), string(item.Completion), int64(item.ProgressBPS),
			nullMS(item.LastOpenedAt), nullMS(item.CompletedAt), nullMS(item.ArchivedAt),
			nullMS(item.TriagedAt), nullMS(item.ShortlistedAt), nullMS(item.PlannedFor),
			toMS(item.UpdatedAt), string(item.ID), toMS(before.UpdatedAt), string(before.ReadingState),
		},
		Guard: true,
	}
}

func readingEventInsert(event domain.ReadingEvent) Stmt {
	return Stmt{
		SQL: `INSERT INTO reading_events(` + readingEventColumns + `) VALUES (?,?,?,?,?,?,?,?,?)`,
		Args: []any{
			string(event.ID), string(event.ContentID), string(event.Kind), toMS(event.At),
			string(event.State), string(event.Completion), int64(event.ProgressBPS),
			boolInt(event.Archived), boolInt(event.Shortlisted),
		},
	}
}

type ReadingEventPage struct {
	Events []domain.ReadingEvent
	Page   PageInfo
}

func (s *Store) ListReadingEvents(ctx context.Context, contentID domain.ContentID, page Page) (ReadingEventPage, error) {
	return s.listReadingEvents(ctx, page, "content_id = ?", []any{string(contentID)})
}

func (s *Store) CompletionHistory(ctx context.Context, from, to time.Time, page Page) (ReadingEventPage, error) {
	if !to.After(from) {
		return ReadingEventPage{}, fmt.Errorf("%w: completion history range", domain.ErrInvalid)
	}
	return s.listReadingEvents(ctx, page, "kind = 'finish' AND at_ms >= ? AND at_ms < ?",
		[]any{toMS(from), toMS(to)})
}

func (s *Store) listReadingEvents(ctx context.Context, page Page, whereSQL string, args []any) (ReadingEventPage, error) {
	size, err := page.limit()
	if err != nil {
		return ReadingEventPage{}, err
	}
	var result ReadingEventPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{whereSQL}
		if page.Cursor != "" {
			where = append(where, "(at_ms < ? OR (at_ms = ? AND event_id < ?))")
			args = append(args, n, n, id)
		}
		sql := `SELECT ` + readingEventColumns + ` FROM reading_events WHERE ` +
			strings.Join(where, " AND ") + ` ORDER BY at_ms DESC, event_id DESC`
		rows, err := r.Many(ctx, size+1, sql, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(3)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Events = make([]domain.ReadingEvent, 0, len(rows))
		for _, row := range rows {
			event, err := scanReadingEvent(row)
			if err != nil {
				return err
			}
			result.Events = append(result.Events, event)
		}
		return nil
	})
	return result, err
}

func scanReadingEvent(row Row) (domain.ReadingEvent, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	content, err := row.String(1)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	kindRaw, err := row.String(2)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	kind := domain.ReadingEventKind(kindRaw)
	if !kind.Valid() {
		return domain.ReadingEvent{}, fmt.Errorf("%w: event kind %q", ErrCorrupt, kindRaw)
	}
	at, err := row.Int(3)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	stateRaw, err := row.String(4)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	state, err := parseReadingState(stateRaw)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	completionRaw, err := row.String(5)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	completion, err := parseCompletion(completionRaw)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	progress, err := row.Int(6)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	archived, err := row.Bool(7)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	shortlisted, err := row.Bool(8)
	if err != nil {
		return domain.ReadingEvent{}, err
	}
	return domain.ReadingEvent{
		ID:          domain.EventID(id),
		ContentID:   domain.ContentID(content),
		Kind:        kind,
		At:          fromMS(at),
		State:       state,
		Completion:  completion,
		ProgressBPS: int(progress),
		Archived:    archived,
		Shortlisted: shortlisted,
	}, nil
}
