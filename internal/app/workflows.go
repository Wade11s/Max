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
	// TimelinePageSize is the public page size of completion history. The
	// acquisition view returns its whole window in one response.
	TimelinePageSize = 100
	DefaultWeeks     = 8
	MaxWeeks         = 26
)

type TodayEntry struct {
	Item             ItemView
	Source           string
	Reason           string
	RecommendationID domain.RecommendationID
}

type TodayView struct {
	Entries         []TodayEntry
	Hidden          []TodayEntry
	Recommendations []TodayEntry
	TotalMinutes    int
	StaleDays       int
}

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

// InsightWeeks is how many weeks the Insights flow chart shows, ending with this week.
const InsightWeeks = 12

// InsightsView feeds the Insights charts. Weeks start at the same UTC Monday as Review.
type InsightsView struct {
	Now   time.Time
	Weeks []store.WeekFlow
	Ages  []int
}

func (r *Reader) Insights(ctx context.Context) (InsightsView, error) {
	now := r.now()
	from := domain.WeekStart(now).AddDate(0, 0, -7*(InsightWeeks-1))
	weeks, err := r.store.WeeklyFlow(ctx, from, InsightWeeks)
	if err != nil {
		return InsightsView{}, err
	}
	ages, err := r.store.UnreadAges(ctx, now)
	if err != nil {
		return InsightsView{}, err
	}
	return InsightsView{Now: now, Weeks: weeks, Ages: ages}, nil
}

type todayCandidate struct {
	content domain.ContentItem
	source  string
}

type todaySlot struct {
	candidate todayCandidate
	hidden    bool
}

// loadOverrides reads every Today override through the store cursor.
func (r *Reader) loadOverrides(ctx context.Context) ([]domain.TodayOverride, error) {
	var out []domain.TodayOverride
	cursor := ""
	for {
		page, err := r.store.ListTodayOverrides(ctx, store.Page{Size: store.MaxPageSize, Cursor: cursor})
		if err != nil {
			return nil, err
		}
		out = append(out, page.Overrides...)
		if !page.Page.HasMore {
			return out, nil
		}
		cursor = page.Page.NextCursor
	}
}

// todayCandidates reads every Continue Reading and Shortlist item through the
// store cursor, so Today never truncates a queue at a fixed page size.
func (r *Reader) todayCandidates(ctx context.Context) ([]todayCandidate, error) {
	out := make([]todayCandidate, 0, store.MaxPageSize)
	seen := map[domain.ContentID]bool{}
	cursor := ""
	for {
		page, err := r.store.ListContinueReading(ctx, store.Page{Size: store.MaxPageSize, Cursor: cursor})
		if err != nil {
			return nil, err
		}
		for _, item := range page.Items {
			if seen[item.ID] {
				continue
			}
			seen[item.ID] = true
			out = append(out, todayCandidate{content: item, source: "continue"})
		}
		if !page.Page.HasMore {
			break
		}
		cursor = page.Page.NextCursor
	}
	shortlisted := true
	notArchived := false
	cursor = ""
	for {
		page, err := r.store.ListContent(ctx, store.ContentQuery{
			Page:        store.Page{Size: store.MaxPageSize, Cursor: cursor},
			Shortlisted: &shortlisted,
			Archived:    &notArchived,
		})
		if err != nil {
			return nil, err
		}
		for _, item := range page.Items {
			if seen[item.ID] {
				continue
			}
			seen[item.ID] = true
			out = append(out, todayCandidate{content: item, source: "shortlist"})
		}
		if !page.Page.HasMore {
			return out, nil
		}
		cursor = page.Page.NextCursor
	}
}

// todaySequence places manually ordered items first, in their stored order,
// then every automatic candidate in source order. A new automatic item lands
// after the manual sequence, so it never reorders what the reader arranged.
func (r *Reader) todaySequence(ctx context.Context) ([]todaySlot, error) {
	candidates, err := r.todayCandidates(ctx)
	if err != nil {
		return nil, err
	}
	overrides, err := r.loadOverrides(ctx)
	if err != nil {
		return nil, err
	}
	byID := make(map[domain.ContentID]todayCandidate, len(candidates))
	for _, candidate := range candidates {
		byID[candidate.content.ID] = candidate
	}
	slots := make([]todaySlot, 0, len(candidates))
	placed := make(map[domain.ContentID]bool, len(overrides))
	for _, item := range overrides {
		candidate, ok := byID[item.ItemID]
		if !ok {
			continue
		}
		placed[item.ItemID] = true
		slots = append(slots, todaySlot{candidate: candidate, hidden: item.Hidden()})
	}
	for _, candidate := range candidates {
		if placed[candidate.content.ID] {
			continue
		}
		slots = append(slots, todaySlot{candidate: candidate})
	}
	return slots, nil
}

func (r *Reader) saveTodayOrder(ctx context.Context, slots []todaySlot) error {
	items := make([]store.TodayOrderItem, len(slots))
	for i, slot := range slots {
		items[i] = store.TodayOrderItem{ItemID: slot.candidate.content.ID, Hidden: slot.hidden}
	}
	return r.store.SaveTodayOrder(ctx, items, r.now())
}

func (r *Reader) Today(ctx context.Context) (TodayView, error) {
	slots, err := r.todaySequence(ctx)
	if err != nil {
		return TodayView{}, err
	}
	view := TodayView{StaleDays: r.StaleDays(ctx)}
	recommended, err := r.ReadingRecommendations(ctx)
	if err != nil {
		return TodayView{}, err
	}
	for _, recommendation := range recommended {
		view.Recommendations = append(view.Recommendations, TodayEntry{
			Item:             recommendation.Item,
			Source:           "agent",
			Reason:           recommendation.Recommendation.Reason,
			RecommendationID: recommendation.Recommendation.ID,
		})
	}
	for _, slot := range slots {
		item, err := r.view(ctx, slot.candidate.content.ID)
		if err != nil {
			return TodayView{}, err
		}
		entry := TodayEntry{Item: item, Source: slot.candidate.source}
		if slot.hidden {
			view.Hidden = append(view.Hidden, entry)
			continue
		}
		view.Entries = append(view.Entries, entry)
		view.TotalMinutes += item.ReadingMinutes()
	}
	return view, nil
}

func (r *Reader) MoveTodayItem(ctx context.Context, id domain.ContentID, delta int) (TodayView, error) {
	if delta != -1 && delta != 1 {
		return TodayView{}, fmt.Errorf("%w: today move delta %d", domain.ErrInvalid, delta)
	}
	slots, err := r.todaySequence(ctx)
	if err != nil {
		return TodayView{}, err
	}
	index := -1
	for i, slot := range slots {
		if slot.candidate.content.ID == id && !slot.hidden {
			index = i
			break
		}
	}
	if index < 0 {
		return TodayView{}, fmt.Errorf("%w: item %s is not in Today", store.ErrNotFound, id)
	}
	target := -1
	for i := index + delta; i >= 0 && i < len(slots); i += delta {
		if !slots[i].hidden {
			target = i
			break
		}
	}
	if target < 0 {
		return r.Today(ctx)
	}
	slots[index], slots[target] = slots[target], slots[index]
	if err := r.saveTodayOrder(ctx, slots); err != nil {
		return TodayView{}, err
	}
	return r.Today(ctx)
}

func (r *Reader) HideTodayItem(ctx context.Context, id domain.ContentID) (TodayView, error) {
	slots, err := r.todaySequence(ctx)
	if err != nil {
		return TodayView{}, err
	}
	found := false
	for i := range slots {
		if slots[i].candidate.content.ID != id {
			continue
		}
		found = true
		if slots[i].hidden {
			return r.Today(ctx)
		}
		slots[i].hidden = true
		break
	}
	if !found {
		return TodayView{}, fmt.Errorf("%w: item %s is not in Today", store.ErrNotFound, id)
	}
	if err := r.saveTodayOrder(ctx, slots); err != nil {
		return TodayView{}, err
	}
	return r.Today(ctx)
}

func (r *Reader) UnhideTodayItem(ctx context.Context, id domain.ContentID) (TodayView, error) {
	if err := r.store.SetTodayHidden(ctx, id, false, r.now()); err != nil {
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
	items, err := r.contentWindow(ctx, from, to)
	if err != nil {
		return TimelineView{}, err
	}
	weekDay := make([]map[time.Time]*TimelineDay, len(view.Weeks))
	for i := range weekDay {
		weekDay[i] = map[time.Time]*TimelineDay{}
	}
	for _, content := range items {
		day := domain.DayStart(content.AcquiredAt)
		wi, ok := weekIndex[domain.WeekStart(day)]
		if !ok {
			continue
		}
		entry, ok := weekDay[wi][day]
		if !ok {
			entry = &TimelineDay{Day: day}
			weekDay[wi][day] = entry
		}
		item, err := r.view(ctx, content.ID)
		if err != nil {
			return TimelineView{}, err
		}
		entry.Saved++
		if content.ReadingState != domain.ReadingFinished && content.ArchivedAt == nil {
			entry.Remaining++
		}
		entry.Entries = append(entry.Entries, item)
	}
	for wi := range view.Weeks {
		days := make([]TimelineDay, 0, len(weekDay[wi]))
		for _, entry := range weekDay[wi] {
			days = append(days, *entry)
		}
		sort.SliceStable(days, func(a, b int) bool { return days[a].Day.Before(days[b].Day) })
		for _, entry := range days {
			view.Weeks[wi].Saved += entry.Saved
			view.Weeks[wi].Remaining += entry.Remaining
		}
		view.Weeks[wi].Days = days
	}
	return view, nil
}

// contentWindow reads every acquisition in the window through the store
// cursor, so week and day totals describe exactly the entries attached below
// them.
func (r *Reader) contentWindow(ctx context.Context, from, to time.Time) ([]domain.ContentItem, error) {
	items := make([]domain.ContentItem, 0, store.MaxPageSize)
	query := store.ContentQuery{AcquiredFrom: &from, AcquiredTo: &to}
	cursor := ""
	for {
		query.Page = store.Page{Size: store.MaxPageSize, Cursor: cursor}
		page, err := r.store.ListContent(ctx, query)
		if err != nil {
			return nil, err
		}
		items = append(items, page.Items...)
		if !page.Page.HasMore {
			return items, nil
		}
		cursor = page.Page.NextCursor
	}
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
