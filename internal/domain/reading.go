package domain

import "time"

type ReadingState string

const (
	ReadingUnread   ReadingState = "unread"
	ReadingReading  ReadingState = "reading"
	ReadingFinished ReadingState = "finished"
)

func (s ReadingState) Valid() bool {
	return s == ReadingUnread || s == ReadingReading || s == ReadingFinished
}

type CompletionKind string

const (
	CompletionRead    CompletionKind = "read"
	CompletionSkimmed CompletionKind = "skimmed"
)

func (k CompletionKind) Valid() bool { return k == CompletionRead || k == CompletionSkimmed }

type ReadingEventKind string

const (
	EventOpen      ReadingEventKind = "open"
	EventProgress  ReadingEventKind = "progress"
	EventFinish    ReadingEventKind = "finish"
	EventReopen    ReadingEventKind = "reopen"
	EventArchive   ReadingEventKind = "archive"
	EventShortlist ReadingEventKind = "shortlist"
	EventPlan      ReadingEventKind = "plan"
	EventTriage    ReadingEventKind = "triage"
)

func (k ReadingEventKind) Valid() bool {
	switch k {
	case EventOpen, EventProgress, EventFinish, EventReopen, EventArchive, EventShortlist, EventPlan, EventTriage:
		return true
	}
	return false
}

// ReadingEvent is append-only history. It snapshots the state after the
// command so completion history survives Reopen.
type ReadingEvent struct {
	ID          EventID
	ContentID   ContentID
	Kind        ReadingEventKind
	At          time.Time
	State       ReadingState
	Completion  CompletionKind
	ProgressBPS int
	Archived    bool
	Shortlisted bool
}

func eventFor(item ContentItem, kind ReadingEventKind, now time.Time) ReadingEvent {
	return ReadingEvent{
		ID:          NewEventID(),
		ContentID:   item.ID,
		Kind:        kind,
		At:          now,
		State:       item.ReadingState,
		Completion:  item.Completion,
		ProgressBPS: item.ProgressBPS,
		Archived:    item.Archived(),
		Shortlisted: item.Shortlisted(),
	}
}

func markTriaged(item *ContentItem, now time.Time) {
	if item.TriagedAt == nil {
		item.TriagedAt = &now
	}
}

// Open starts an unread item or records another visit. Opening a finished
// item leaves it finished and never completes anything.
func Open(item *ContentItem, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if !item.ReadingState.Valid() {
		return ReadingEvent{}, invalidf("reading state %q", item.ReadingState)
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("open time is zero")
	}
	if item.ReadingState == ReadingUnread {
		item.ReadingState = ReadingReading
	}
	item.LastOpenedAt = &now
	markTriaged(item, now)
	item.UpdatedAt = now
	return eventFor(*item, EventOpen, now), nil
}

// RecordProgress stores basis points without changing reading state. Reaching
// 10000 does not finish the item.
func RecordProgress(item *ContentItem, bps int, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if bps < 0 || bps > 10000 {
		return ReadingEvent{}, invalidf("progress %d outside 0..10000 basis points", bps)
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("progress time is zero")
	}
	item.ProgressBPS = bps
	item.UpdatedAt = now
	return eventFor(*item, EventProgress, now), nil
}

// Finish is the only transition that completes an item. A finished item must
// be reopened before its completion kind can change.
func Finish(item *ContentItem, kind CompletionKind, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if !kind.Valid() {
		return ReadingEvent{}, invalidf("completion kind %q", kind)
	}
	if item.ReadingState == ReadingFinished {
		return ReadingEvent{}, statef("content %s is already finished", item.ID)
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("finish time is zero")
	}
	item.ReadingState = ReadingFinished
	item.Completion = kind
	item.CompletedAt = &now
	item.ProgressBPS = 10000
	markTriaged(item, now)
	item.UpdatedAt = now
	return eventFor(*item, EventFinish, now), nil
}

// Reopen moves finished content back to reading and clears only the current
// completion fields. Earlier finish events remain in history.
func Reopen(item *ContentItem, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if item.ReadingState != ReadingFinished {
		return ReadingEvent{}, statef("content %s is %s, not finished", item.ID, item.ReadingState)
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("reopen time is zero")
	}
	item.ReadingState = ReadingReading
	item.Completion = ""
	item.CompletedAt = nil
	item.UpdatedAt = now
	return eventFor(*item, EventReopen, now), nil
}

// Archive changes only the archive timestamp. Reading state and completion
// history stay untouched.
func Archive(item *ContentItem, archived bool, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("archive time is zero")
	}
	switch {
	case archived && item.ArchivedAt == nil:
		item.ArchivedAt = &now
		markTriaged(item, now)
	case !archived && item.ArchivedAt != nil:
		item.ArchivedAt = nil
	}
	item.UpdatedAt = now
	return eventFor(*item, EventArchive, now), nil
}

func Shortlist(item *ContentItem, on bool, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("shortlist time is zero")
	}
	switch {
	case on && item.ShortlistedAt == nil:
		item.ShortlistedAt = &now
		markTriaged(item, now)
	case !on && item.ShortlistedAt != nil:
		item.ShortlistedAt = nil
	}
	item.UpdatedAt = now
	return eventFor(*item, EventShortlist, now), nil
}

func Plan(item *ContentItem, planned *time.Time, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("plan update time is zero")
	}
	if planned != nil {
		copy := *planned
		item.PlannedFor = &copy
	} else {
		item.PlannedFor = nil
	}
	item.UpdatedAt = now
	return eventFor(*item, EventPlan, now), nil
}

func Triage(item *ContentItem, now time.Time) (ReadingEvent, error) {
	if item == nil {
		return ReadingEvent{}, invalidf("content item is nil")
	}
	if now.IsZero() {
		return ReadingEvent{}, invalidf("triage time is zero")
	}
	markTriaged(item, now)
	item.UpdatedAt = now
	return eventFor(*item, EventTriage, now), nil
}
