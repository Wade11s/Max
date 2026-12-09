package store

import (
	"context"
	"fmt"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const weekMS = 7 * 86_400_000

// MaxInsightWeeks bounds the weekly flow query.
const MaxInsightWeeks = 52

// WeekFlow counts what was saved and finished in one week starting at Start.
type WeekFlow struct {
	Start   time.Time
	Saved   int
	Read    int
	Skimmed int
}

// UnreadAgeBuckets are the upper bounds of each age bucket; the last bucket is open.
var UnreadAgeBuckets = []time.Duration{24 * time.Hour, 7 * 24 * time.Hour, 30 * 24 * time.Hour, 90 * 24 * time.Hour}

// WeeklyFlow returns one entry per week from `from` (a week start) for `weeks` weeks,
// zero-filled. Finishes come from reading_events, so a reopen and second finish count twice.
func (s *Store) WeeklyFlow(ctx context.Context, from time.Time, weeks int) ([]WeekFlow, error) {
	if weeks < 1 || weeks > MaxInsightWeeks {
		return nil, fmt.Errorf("%w: weeks %d", domain.ErrInvalid, weeks)
	}
	out := make([]WeekFlow, weeks)
	for i := range out {
		out[i].Start = from.AddDate(0, 0, 7*i)
	}
	start := toMS(from)
	end := start + int64(weeks)*weekMS
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		saved, err := r.Many(ctx, MaxInsightWeeks,
			`SELECT (acquired_at_ms - ?) / ?, COUNT(*) FROM content_items
			 WHERE acquired_at_ms >= ? AND acquired_at_ms < ? GROUP BY 1`,
			start, weekMS, start, end)
		if err != nil {
			return err
		}
		for _, row := range saved {
			i, n, err := bucketCount(row, weeks)
			if err != nil {
				return err
			}
			out[i].Saved = n
		}
		finished, err := r.Many(ctx, 2*MaxInsightWeeks,
			`SELECT (at_ms - ?) / ?, completion_kind, COUNT(*) FROM reading_events
			 WHERE kind = 'finish' AND at_ms >= ? AND at_ms < ? GROUP BY 1, 2`,
			start, weekMS, start, end)
		if err != nil {
			return err
		}
		for _, row := range finished {
			idx, err := row.Int(0)
			if err != nil {
				return err
			}
			kind, err := row.String(1)
			if err != nil {
				return err
			}
			n, err := row.Int(2)
			if err != nil {
				return err
			}
			if idx < 0 || int(idx) >= weeks {
				continue
			}
			switch domain.CompletionKind(kind) {
			case domain.CompletionRead:
				out[idx].Read = int(n)
			case domain.CompletionSkimmed:
				out[idx].Skimmed = int(n)
			}
		}
		return nil
	})
	return out, err
}

// UnreadAges counts open items (not finished, not archived) by time since capture.
// The result has len(UnreadAgeBuckets)+1 entries.
func (s *Store) UnreadAges(ctx context.Context, now time.Time) ([]int, error) {
	out := make([]int, len(UnreadAgeBuckets)+1)
	b := UnreadAgeBuckets
	nowMS := toMS(now)
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, len(out),
			`SELECT CASE
			   WHEN ? - acquired_at_ms < ? THEN 0
			   WHEN ? - acquired_at_ms < ? THEN 1
			   WHEN ? - acquired_at_ms < ? THEN 2
			   WHEN ? - acquired_at_ms < ? THEN 3
			   ELSE 4 END, COUNT(*)
			 FROM content_items WHERE reading_state <> 'finished' AND archived_at_ms IS NULL GROUP BY 1`,
			nowMS, b[0].Milliseconds(), nowMS, b[1].Milliseconds(),
			nowMS, b[2].Milliseconds(), nowMS, b[3].Milliseconds())
		if err != nil {
			return err
		}
		for _, row := range rows {
			i, n, err := bucketCount(row, len(out))
			if err != nil {
				return err
			}
			out[i] = n
		}
		return nil
	})
	return out, err
}

func bucketCount(row Row, size int) (int, int, error) {
	idx, err := row.Int(0)
	if err != nil {
		return 0, 0, err
	}
	n, err := row.Int(1)
	if err != nil {
		return 0, 0, err
	}
	if idx < 0 || int(idx) >= size {
		return 0, 0, fmt.Errorf("store: bucket %d outside %d", idx, size)
	}
	return int(idx), int(n), nil
}
