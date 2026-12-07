package domain

import (
	"fmt"
	"strings"
	"time"
)

const MaxTagNameRunes = 64

// NormalizeTagName lowercases, collapses whitespace, and trims. Canonical
// names are unique after this normalization.
func NormalizeTagName(raw string) (string, error) {
	name := strings.Join(strings.Fields(strings.ToLower(raw)), " ")
	if name == "" {
		return "", invalidf("tag name is empty")
	}
	if len([]rune(name)) > MaxTagNameRunes {
		return "", invalidf("tag name exceeds %d runes", MaxTagNameRunes)
	}
	return name, nil
}

type Tag struct {
	ID         TagID
	Name       string
	Origin     Origin
	CreatedAt  time.Time
	MergedInto TagID
	MergedAt   *time.Time
}

func (t Tag) Active() bool { return t.MergedInto == "" }

func NewTag(id TagID, name string, origin Origin, now time.Time) (Tag, error) {
	if id == "" {
		return Tag{}, invalidf("tag id is empty")
	}
	normalized, err := NormalizeTagName(name)
	if err != nil {
		return Tag{}, err
	}
	if !origin.Valid() {
		return Tag{}, invalidf("tag origin %q", origin)
	}
	if now.IsZero() {
		return Tag{}, invalidf("tag creation time is zero")
	}
	return Tag{ID: id, Name: normalized, Origin: origin, CreatedAt: now}, nil
}

// CanDelete enforces the Agent rule. An Agent-originated delete only runs with
// an explicit user confirmation; a merged source tag cannot be deleted.
func (t Tag) CanDelete(origin Origin, confirmed bool) error {
	if !origin.Valid() {
		return invalidf("delete origin %q", origin)
	}
	if t.MergedInto != "" {
		return statef("tag %s was merged into %s", t.ID, t.MergedInto)
	}
	if origin == OriginAgent && !confirmed {
		return fmt.Errorf("%w: agent cannot delete tag %s", ErrConfirmationRequired, t.ID)
	}
	return nil
}

type TagAlias struct {
	Name        string
	TagID       TagID
	Origin      Origin
	MergeID     TagMergeID
	OriginTagID TagID
	CreatedAt   time.Time
}

type TagMergeRole string

const (
	MergeMoved     TagMergeRole = "moved"
	MergeDuplicate TagMergeRole = "duplicate"
)

func (r TagMergeRole) Valid() bool { return r == MergeMoved || r == MergeDuplicate }

type TagAssignment struct {
	ID         AssignmentID
	TagID      TagID
	ResourceID ResourceID
	Origin     Origin
	Reason     string
	TaskID     TaskID
	CreatedAt  time.Time
	MergeID    TagMergeID
	MergeRole  TagMergeRole
}

func NewTagAssignment(id AssignmentID, tag TagID, resource ResourceID, origin Origin, reason string, task TaskID, now time.Time) (TagAssignment, error) {
	if id == "" || tag == "" || resource == "" {
		return TagAssignment{}, invalidf("tag assignment has an empty id")
	}
	if !origin.Valid() {
		return TagAssignment{}, invalidf("assignment origin %q", origin)
	}
	if now.IsZero() {
		return TagAssignment{}, invalidf("assignment time is zero")
	}
	return TagAssignment{
		ID:         id,
		TagID:      tag,
		ResourceID: resource,
		Origin:     origin,
		Reason:     reason,
		TaskID:     task,
		CreatedAt:  now,
	}, nil
}

type TagMerge struct {
	ID           TagMergeID
	Source       TagID
	Target       TagID
	SourceName   string
	TargetName   string
	Origin       Origin
	Moved        int
	Duplicate    int
	CreatedAt    time.Time
	UndoneAt     *time.Time
	SupersededAt *time.Time
}

func (m TagMerge) Undone() bool     { return m.UndoneAt != nil }
func (m TagMerge) Superseded() bool { return m.SupersededAt != nil }

func (m *TagMerge) Undo(now time.Time) error {
	if m == nil {
		return invalidf("tag merge is nil")
	}
	if m.UndoneAt != nil {
		return fmt.Errorf("%w: merge %s was already undone", ErrConflict, m.ID)
	}
	if m.SupersededAt != nil {
		return fmt.Errorf("%w: merge %s was superseded by a later merge", ErrConflict, m.ID)
	}
	if now.IsZero() {
		return invalidf("undo time is zero")
	}
	m.UndoneAt = &now
	return nil
}

type TagMergePlan struct {
	Merge      TagMerge
	Moved      []TagAssignment
	Duplicates []TagAssignment
	Noop       bool
}

// PlanTagMerge classifies source assignments as moved or duplicate. Repeating
// an active merge returns the prior merge as a no-op.
func PlanTagMerge(mergeID TagMergeID, source, target Tag, sourceAssignments, targetAssignments []TagAssignment, prior *TagMerge, origin Origin, now time.Time) (TagMergePlan, error) {
	if mergeID == "" {
		return TagMergePlan{}, invalidf("merge id is empty")
	}
	if source.ID == "" || target.ID == "" {
		return TagMergePlan{}, invalidf("merge tag id is empty")
	}
	if source.ID == target.ID {
		return TagMergePlan{}, invalidf("cannot merge tag %s into itself", source.ID)
	}
	if !origin.Valid() {
		return TagMergePlan{}, invalidf("merge origin %q", origin)
	}
	if now.IsZero() {
		return TagMergePlan{}, invalidf("merge time is zero")
	}
	if source.MergedInto == target.ID {
		if prior != nil && prior.Source == source.ID && prior.Target == target.ID && prior.UndoneAt == nil {
			return TagMergePlan{Merge: *prior, Noop: true}, nil
		}
		return TagMergePlan{}, fmt.Errorf("%w: tag %s is already merged into %s", ErrConflict, source.ID, target.ID)
	}
	if source.MergedInto != "" {
		return TagMergePlan{}, statef("tag %s was merged into %s", source.ID, source.MergedInto)
	}
	if target.MergedInto != "" {
		return TagMergePlan{}, statef("tag %s was merged into %s", target.ID, target.MergedInto)
	}
	if source.Name == target.Name {
		return TagMergePlan{}, statef("tags %s and %s share a canonical name", source.ID, target.ID)
	}
	onTarget := make(map[ResourceID]bool, len(targetAssignments))
	for _, a := range targetAssignments {
		onTarget[a.ResourceID] = true
	}
	plan := TagMergePlan{
		Merge: TagMerge{
			ID:         mergeID,
			Source:     source.ID,
			Target:     target.ID,
			SourceName: source.Name,
			TargetName: target.Name,
			Origin:     origin,
			CreatedAt:  now,
		},
	}
	for _, a := range sourceAssignments {
		if onTarget[a.ResourceID] {
			a.MergeID = mergeID
			a.MergeRole = MergeDuplicate
			plan.Duplicates = append(plan.Duplicates, a)
			continue
		}
		a.TagID = target.ID
		a.MergeID = mergeID
		a.MergeRole = MergeMoved
		plan.Moved = append(plan.Moved, a)
	}
	plan.Merge.Moved = len(plan.Moved)
	plan.Merge.Duplicate = len(plan.Duplicates)
	return plan, nil
}

type TagAuditAction string

const (
	AuditTagCreate    TagAuditAction = "create"
	AuditTagRename    TagAuditAction = "rename"
	AuditTagAssign    TagAuditAction = "assign"
	AuditTagUnassign  TagAuditAction = "unassign"
	AuditTagMerge     TagAuditAction = "merge"
	AuditTagUndoMerge TagAuditAction = "undo_merge"
	AuditTagDelete    TagAuditAction = "delete"
)

type TagAudit struct {
	ID        AuditID
	TagID     TagID
	MergeID   TagMergeID
	Action    TagAuditAction
	Origin    Origin
	Before    string
	After     string
	CreatedAt time.Time
}
