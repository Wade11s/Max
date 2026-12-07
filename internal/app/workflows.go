package app

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

const (
	TodayPageSize    = 100
	TimelinePageSize = 100
	DefaultWeeks     = 8
	MaxWeeks         = 26
)

type TodayEntry struct {
	Item   ItemView
	Source string
}

type TodayView struct {
	Entries      []TodayEntry
	Hidden       []TodayEntry
	TotalMinutes int
	StaleDays    int
}

// ReadingMinutes is the displayed estimate for one succeeded version.
func ReadingMinutes(version domain.ContentVersion) int {
	if version.Normalized.Size <= 0 {
		return 1
	}
	minutes := int((version.Normalized.Size + 1199) / 1200)
	if minutes < 1 {
		return 1
	}
	return minutes
}

func (v ItemView) ReadingMinutes() int {
	if v.Readable == nil {
		return 0
	}
	return ReadingMinutes(*v.Readable)
}

func (r *Reader) ListLibraryFiltered(ctx context.Context, cursor, contentType, readingState, tagID, sortKey string) (ItemPage, error) {
	query := store.ContentQuery{
		Page:     store.Page{Size: ReaderPage, Cursor: cursor},
		Archived: boolPtr(false),
	}
	if contentType != "" {
		t := domain.ContentType(contentType)
		if !t.Valid() {
			return ItemPage{}, fmt.Errorf("%w: content type %q", domain.ErrInvalid, contentType)
		}
		query.Type = &t
	}
	if readingState != "" {
		s := domain.ReadingState(readingState)
		if !s.Valid() {
			return ItemPage{}, fmt.Errorf("%w: reading state %q", domain.ErrInvalid, readingState)
		}
		query.State = &s
	}
	if tagID != "" {
		tag := domain.TagID(tagID)
		query.TagID = &tag
	}
	if sortKey != "" {
		s := domain.ViewSort(sortKey)
		if !s.Valid() {
			return ItemPage{}, fmt.Errorf("%w: sort %q", domain.ErrInvalid, sortKey)
		}
		query.Sort = s
	}
	return r.listItems(ctx, query)
}

func (r *Reader) StaleDays(ctx context.Context) int {
	raw, found, err := r.store.GetSetting(ctx, store.SettingStaleDays)
	if err != nil || !found {
		return domain.DefaultStaleDays
	}
	days, err := strconv.Atoi(raw)
	if err != nil || domain.ValidateStaleDays(days) != nil {
		return domain.DefaultStaleDays
	}
	return days
}

func (r *Reader) SetStaleDays(ctx context.Context, days int) (ReviewView, error) {
	if err := domain.ValidateStaleDays(days); err != nil {
		return ReviewView{}, err
	}
	if err := r.store.PutSetting(ctx, store.SettingStaleDays, strconv.Itoa(days), r.now()); err != nil {
		return ReviewView{}, err
	}
	return r.Review(ctx)
}

type ReviewView struct {
	From      time.Time
	To        time.Time
	Saved     int
	Finished  int
	Skimmed   int
	Archived  int
	Stale     int
	StaleDays int
}

func (r *Reader) Review(ctx context.Context) (ReviewView, error) {
	now := r.now()
	from := domain.WeekStart(now)
	to := from.AddDate(0, 0, 7)
	if to.After(now) {
		to = now.Add(time.Millisecond)
	}
	counts, err := r.store.ReviewCounts(ctx, from, to)
	if err != nil {
		return ReviewView{}, err
	}
	days := r.StaleDays(ctx)
	staleBefore := now.AddDate(0, 0, -days)
	unread := domain.ReadingUnread
	notArchived := false
	stale, err := r.store.CountContent(ctx, store.ContentQuery{
		State:      &unread,
		Archived:   &notArchived,
		AcquiredTo: &staleBefore,
	})
	if err != nil {
		return ReviewView{}, err
	}
	return ReviewView{
		From:      from,
		To:        to,
		Saved:     counts.Saved,
		Finished:  counts.Finished,
		Skimmed:   counts.Skimmed,
		Archived:  counts.Archived,
		Stale:     stale,
		StaleDays: days,
	}, nil
}

type override struct {
	position int
	hidden   bool
}

func (r *Reader) loadOverrides(ctx context.Context) (map[domain.ContentID]override, error) {
	out := map[domain.ContentID]override{}
	cursor := ""
	for {
		page, err := r.store.ListTodayOverrides(ctx, store.Page{Size: store.MaxPageSize, Cursor: cursor})
		if err != nil {
			return nil, err
		}
		for _, item := range page.Overrides {
			out[item.ItemID] = override{position: item.Position, hidden: item.Hidden()}
		}
		if !page.Page.HasMore {
			return out, nil
		}
		cursor = page.Page.NextCursor
	}
}

func (r *Reader) Today(ctx context.Context) (TodayView, error) {
	overrides, err := r.loadOverrides(ctx)
	if err != nil {
		return TodayView{}, err
	}
	view := TodayView{StaleDays: r.StaleDays(ctx)}
	type candidate struct {
		content domain.ContentItem
		source  string
		rank    int
	}
	var candidates []candidate
	seen := map[domain.ContentID]bool{}
	reading, err := r.store.ListContinueReading(ctx, store.Page{Size: TodayPageSize})
	if err != nil {
		return TodayView{}, err
	}
	for _, item := range reading.Items {
		if seen[item.ID] {
			continue
		}
		seen[item.ID] = true
		candidates = append(candidates, candidate{content: item, source: "continue", rank: len(candidates)})
	}
	notArchived := false
	shortlisted := true
	short, err := r.store.ListContent(ctx, store.ContentQuery{
		Page:        store.Page{Size: TodayPageSize},
		Shortlisted: &shortlisted,
		Archived:    &notArchived,
	})
	if err != nil {
		return TodayView{}, err
	}
	for _, item := range short.Items {
		if seen[item.ID] {
			continue
		}
		seen[item.ID] = true
		candidates = append(candidates, candidate{content: item, source: "shortlist", rank: len(candidates)})
	}
	type keyed struct {
		candidate
		explicit bool
		key      int
	}
	keys := make([]keyed, 0, len(candidates))
	for _, c := range candidates {
		k := keyed{candidate: c}
		if o, found := overrides[c.content.ID]; found && !o.hidden {
			k.explicit = true
			k.key = o.position
		} else {
			k.key = c.rank
		}
		keys = append(keys, k)
	}
	sort.SliceStable(keys, func(i, j int) bool {
		if keys[i].key != keys[j].key {
			return keys[i].key < keys[j].key
		}
		if keys[i].explicit != keys[j].explicit {
			return keys[i].explicit
		}
		return keys[i].rank < keys[j].rank
	})
	for _, k := range keys {
		item, err := r.view(ctx, k.content.ID)
		if err != nil {
			return TodayView{}, err
		}
		if o, found := overrides[k.content.ID]; found && o.hidden {
			view.Hidden = append(view.Hidden, TodayEntry{Item: item, Source: k.source})
			continue
		}
		view.Entries = append(view.Entries, TodayEntry{Item: item, Source: k.source})
		view.TotalMinutes += item.ReadingMinutes()
	}
	return view, nil
}

func (r *Reader) MoveTodayItem(ctx context.Context, id domain.ContentID, delta int) (TodayView, error) {
	if delta != -1 && delta != 1 {
		return TodayView{}, fmt.Errorf("%w: today move delta %d", domain.ErrInvalid, delta)
	}
	current, err := r.Today(ctx)
	if err != nil {
		return TodayView{}, err
	}
	index := -1
	for i, entry := range current.Entries {
		if entry.Item.Item.ID == id {
			index = i
			break
		}
	}
	if index < 0 {
		return TodayView{}, fmt.Errorf("%w: item %s is not in Today", store.ErrNotFound, id)
	}
	target := index + delta
	if target < 0 || target >= len(current.Entries) {
		return current, nil
	}
	ids := make([]domain.ContentID, len(current.Entries))
	for i, entry := range current.Entries {
		ids[i] = entry.Item.Item.ID
	}
	ids[index], ids[target] = ids[target], ids[index]
	if err := r.store.SetTodayOrder(ctx, ids, r.now()); err != nil {
		return TodayView{}, err
	}
	return r.Today(ctx)
}

func (r *Reader) HideTodayItem(ctx context.Context, id domain.ContentID) (TodayView, error) {
	current, err := r.Today(ctx)
	if err != nil {
		return TodayView{}, err
	}
	position := 0
	for i, entry := range current.Entries {
		if entry.Item.Item.ID == id {
			position = i
			break
		}
	}
	if _, err := r.store.SetTodayOverride(ctx, store.TodayOverrideInput{
		ItemID: id, Position: position, Hidden: true, Now: r.now(),
	}); err != nil {
		return TodayView{}, err
	}
	return r.Today(ctx)
}

func (r *Reader) UnhideTodayItem(ctx context.Context, id domain.ContentID) (TodayView, error) {
	if err := r.store.ClearTodayOverride(ctx, id); err != nil {
		return TodayView{}, err
	}
	return r.Today(ctx)
}

type TimelineDay struct {
	Day       time.Time
	Saved     int
	Remaining int
	Entries   []ItemView
}

type TimelineWeek struct {
	Start     time.Time
	Saved     int
	Remaining int
	Days      []TimelineDay
}

type CompletionEntry struct {
	Item       ItemView
	Completion domain.CompletionKind
	At         time.Time
}

type TimelineView struct {
	Mode    string
	From    time.Time
	To      time.Time
	Weeks   []TimelineWeek
	History []CompletionEntry
	Page    store.PageInfo
}

func (r *Reader) Timeline(ctx context.Context, mode string, weeks int, cursor string) (TimelineView, error) {
	if mode == "" {
		mode = "acquisition"
	}
	if mode != "acquisition" && mode != "completion" {
		return TimelineView{}, fmt.Errorf("%w: timeline mode %q", domain.ErrInvalid, mode)
	}
	if weeks == 0 {
		weeks = DefaultWeeks
	}
	if weeks < 1 || weeks > MaxWeeks {
		return TimelineView{}, fmt.Errorf("%w: timeline weeks %d outside 1..%d", domain.ErrInvalid, weeks, MaxWeeks)
	}
	now := r.now()
	weekStart := domain.WeekStart(now)
	from := weekStart.AddDate(0, 0, -7*(weeks-1))
	to := weekStart.AddDate(0, 0, 7)
	view := TimelineView{Mode: mode, From: from, To: to}
	weekIndex := map[time.Time]int{}
	for i := 0; i < weeks; i++ {
		start := from.AddDate(0, 0, 7*i)
		view.Weeks = append(view.Weeks, TimelineWeek{Start: start})
		weekIndex[start] = i
	}
	if mode == "completion" {
		page, err := r.store.CompletionHistory(ctx, from, to, store.Page{Size: TimelinePageSize, Cursor: cursor})
		if err != nil {
			return TimelineView{}, err
		}
		view.Page = page.Page
		for _, event := range page.Events {
			item, err := r.view(ctx, event.ContentID)
			if err != nil {
				return TimelineView{}, err
			}
			view.History = append(view.History, CompletionEntry{
				Item: item, Completion: event.Completion, At: event.At,
			})
		}
		return view, nil
	}
	counts, err := r.store.AcquisitionDays(ctx, from, to)
	if err != nil {
		return TimelineView{}, err
	}
	dayIndex := map[time.Time][2]int{}
	for _, count := range counts {
		wi, found := weekIndex[domain.WeekStart(count.Day)]
		if !found {
			continue
		}
		view.Weeks[wi].Saved += count.Saved
		view.Weeks[wi].Remaining += count.Remaining
		view.Weeks[wi].Days = append(view.Weeks[wi].Days, TimelineDay{
			Day: count.Day, Saved: count.Saved, Remaining: count.Remaining,
		})
		dayIndex[count.Day] = [2]int{wi, len(view.Weeks[wi].Days) - 1}
	}
	page, err := r.store.ListContent(ctx, store.ContentQuery{
		Page:         store.Page{Size: TimelinePageSize, Cursor: cursor},
		AcquiredFrom: &from,
		AcquiredTo:   &to,
	})
	if err != nil {
		return TimelineView{}, err
	}
	view.Page = page.Page
	for _, content := range page.Items {
		item, err := r.view(ctx, content.ID)
		if err != nil {
			return TimelineView{}, err
		}
		day := domain.DayStart(content.AcquiredAt)
		index, found := dayIndex[day]
		if !found {
			wi, ok := weekIndex[domain.WeekStart(day)]
			if !ok {
				continue
			}
			view.Weeks[wi].Days = append(view.Weeks[wi].Days, TimelineDay{Day: day})
			index = [2]int{wi, len(view.Weeks[wi].Days) - 1}
			dayIndex[day] = index
		}
		view.Weeks[index[0]].Days[index[1]].Entries = append(view.Weeks[index[0]].Days[index[1]].Entries, item)
	}
	for i := range view.Weeks {
		sort.SliceStable(view.Weeks[i].Days, func(a, b int) bool {
			return view.Weeks[i].Days[a].Day.Before(view.Weeks[i].Days[b].Day)
		})
	}
	return view, nil
}

func (r *Reader) ListSavedViews(ctx context.Context) ([]domain.SavedView, error) {
	page, err := r.store.ListSavedViews(ctx, store.Page{Size: store.MaxPageSize})
	if err != nil {
		return nil, err
	}
	views := page.Views
	sort.SliceStable(views, func(i, j int) bool {
		if views[i].Pinned() != views[j].Pinned() {
			return views[i].Pinned()
		}
		return views[i].UpdatedAt.After(views[j].UpdatedAt)
	})
	return views, nil
}

func (r *Reader) SaveSavedView(ctx context.Context, id domain.SavedViewID, name, contentType, readingState, tagID, sortKey string) (domain.SavedView, bool, error) {
	kind := domain.ContentType(contentType)
	if !kind.Valid() && kind != "" {
		return domain.SavedView{}, false, fmt.Errorf("%w: content type %q", domain.ErrInvalid, contentType)
	}
	state := domain.ReadingState(readingState)
	if !state.Valid() && state != "" {
		return domain.SavedView{}, false, fmt.Errorf("%w: reading state %q", domain.ErrInvalid, readingState)
	}
	sort := domain.ViewSort(sortKey)
	if sort != "" && !sort.Valid() {
		return domain.SavedView{}, false, fmt.Errorf("%w: sort %q", domain.ErrInvalid, sortKey)
	}
	outcome, err := r.store.SaveSavedView(ctx, store.SaveSavedViewInput{
		ID: id, Name: name, Type: kind, State: state, TagID: domain.TagID(tagID), Sort: sort, Now: r.now(),
	})
	if err != nil {
		return domain.SavedView{}, false, err
	}
	return outcome.View, outcome.Created, nil
}

func (r *Reader) PinSavedView(ctx context.Context, id domain.SavedViewID, pinned bool) (domain.SavedView, error) {
	return r.store.SetSavedViewPinned(ctx, id, pinned, r.now())
}

func (r *Reader) DeleteSavedView(ctx context.Context, id domain.SavedViewID) error {
	return r.store.DeleteSavedView(ctx, id)
}
