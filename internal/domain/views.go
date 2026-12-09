package domain

import (
	"strings"
	"time"
)

const MaxSavedViewNameRunes = 60

// ViewSort is the library order a saved view keeps.
type ViewSort string

const (
	SortNewest ViewSort = "newest"
	SortOldest ViewSort = "oldest"
)

func (s ViewSort) Valid() bool { return s == SortNewest || s == SortOldest }

type SavedView struct {
	ID        SavedViewID
	Name      string
	Type      ContentType
	State     ReadingState
	TagID     TagID
	Sort      ViewSort
	PinnedAt  *time.Time
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (v SavedView) Pinned() bool { return v.PinnedAt != nil }

func NormalizeViewName(raw string) (string, error) {
	name := strings.Join(strings.Fields(raw), " ")
	if name == "" {
		return "", invalidf("saved view name is empty")
	}
	if len([]rune(name)) > MaxSavedViewNameRunes {
		return "", invalidf("saved view name exceeds %d runes", MaxSavedViewNameRunes)
	}
	return name, nil
}

func NewSavedView(id SavedViewID, name string, typ ContentType, state ReadingState, tag TagID, sort ViewSort, now time.Time) (SavedView, error) {
	if id == "" {
		return SavedView{}, invalidf("saved view id is empty")
	}
	normalized, err := NormalizeViewName(name)
	if err != nil {
		return SavedView{}, err
	}
	if typ != "" && !typ.Valid() {
		return SavedView{}, invalidf("saved view content type %q", typ)
	}
	if state != "" && !state.Valid() {
		return SavedView{}, invalidf("saved view reading state %q", state)
	}
	if sort == "" {
		sort = SortNewest
	}
	if !sort.Valid() {
		return SavedView{}, invalidf("saved view sort %q", sort)
	}
	if now.IsZero() {
		return SavedView{}, invalidf("saved view time is zero")
	}
	return SavedView{
		ID:        id,
		Name:      normalized,
		Type:      typ,
		State:     state,
		TagID:     tag,
		Sort:      sort,
		CreatedAt: now,
		UpdatedAt: now,
	}, nil
}

func (v *SavedView) Update(name string, typ ContentType, state ReadingState, tag TagID, sort ViewSort, now time.Time) error {
	if v == nil {
		return invalidf("saved view is nil")
	}
	normalized, err := NormalizeViewName(name)
	if err != nil {
		return err
	}
	if typ != "" && !typ.Valid() {
		return invalidf("saved view content type %q", typ)
	}
	if state != "" && !state.Valid() {
		return invalidf("saved view reading state %q", state)
	}
	if sort == "" {
		sort = SortNewest
	}
	if !sort.Valid() {
		return invalidf("saved view sort %q", sort)
	}
	if now.IsZero() {
		return invalidf("saved view time is zero")
	}
	v.Name = normalized
	v.Type = typ
	v.State = state
	v.TagID = tag
	v.Sort = sort
	v.UpdatedAt = now
	return nil
}

func (v *SavedView) Pin(pinned bool, now time.Time) error {
	if v == nil {
		return invalidf("saved view is nil")
	}
	if now.IsZero() {
		return invalidf("saved view time is zero")
	}
	if pinned && v.PinnedAt == nil {
		v.PinnedAt = &now
	}
	if !pinned {
		v.PinnedAt = nil
	}
	v.UpdatedAt = now
	return nil
}

const (
	DefaultStaleDays = 30
	MinStaleDays     = 1
	MaxStaleDays     = 365
)

func ValidateStaleDays(days int) error {
	if days < MinStaleDays || days > MaxStaleDays {
		return invalidf("stale threshold %d outside %d..%d days", days, MinStaleDays, MaxStaleDays)
	}
	return nil
}

// WeekStart returns Monday 00:00 in the caller's local timezone.
func WeekStart(now time.Time) time.Time {
	loc := now.Location()
	local := now.In(loc)
	day := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	offset := (int(day.Weekday()) + 6) % 7
	return day.AddDate(0, 0, -offset)
}

func DayStart(when time.Time) time.Time {
	loc := when.Location()
	local := when.In(loc)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
}
