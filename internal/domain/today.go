package domain

import (
	"strings"
	"time"
)

// TodayOverride is the persisted user order for the Today queue. Hidden items
// stay hidden across restarts; removing an item from Today never clears
// Shortlist.
type TodayOverride struct {
	ItemID    ContentID
	Position  int
	HiddenAt  *time.Time
	UpdatedAt time.Time
}

func (o TodayOverride) Hidden() bool { return o.HiddenAt != nil }

type RecommendationStatus string

const (
	RecommendationSuggested RecommendationStatus = "suggested"
	RecommendationDismissed RecommendationStatus = "dismissed"
)

func (s RecommendationStatus) Valid() bool {
	return s == RecommendationSuggested || s == RecommendationDismissed
}

// ReadingRecommendation is an Agent-picked Today item. It is not a Relation.
type ReadingRecommendation struct {
	ID          RecommendationID
	ItemID      ContentID
	TaskID      TaskID
	Reason      string
	Status      RecommendationStatus
	CreatedAt   time.Time
	DismissedAt *time.Time
}

func NewReadingRecommendation(id RecommendationID, item ContentID, task TaskID, reason string, now time.Time) (ReadingRecommendation, error) {
	if id == "" || item == "" || task == "" {
		return ReadingRecommendation{}, invalidf("recommendation has an empty id")
	}
	if strings.TrimSpace(reason) == "" {
		return ReadingRecommendation{}, invalidf("recommendation reason is empty")
	}
	if now.IsZero() {
		return ReadingRecommendation{}, invalidf("recommendation time is zero")
	}
	return ReadingRecommendation{
		ID:        id,
		ItemID:    item,
		TaskID:    task,
		Reason:    reason,
		Status:    RecommendationSuggested,
		CreatedAt: now,
	}, nil
}

func (r *ReadingRecommendation) Dismiss(now time.Time) error {
	if r == nil {
		return invalidf("recommendation is nil")
	}
	if r.Status == RecommendationDismissed {
		return nil
	}
	if r.Status != RecommendationSuggested {
		return statef("recommendation %s is %s", r.ID, r.Status)
	}
	if now.IsZero() {
		return invalidf("dismissal time is zero")
	}
	r.Status = RecommendationDismissed
	r.DismissedAt = &now
	return nil
}
