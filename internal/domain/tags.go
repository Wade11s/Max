package domain

import (
	"fmt"
	"strings"
	"time"
)

const MaxTagNameRunes = 64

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

// TagOperationKind is one structured Agent tag action. Delete is only a
// proposal; it never executes inside a task commit.
type TagOperationKind string

const (
	TagOpCreate TagOperationKind = "create"
	TagOpAssign TagOperationKind = "assign"
	TagOpMerge  TagOperationKind = "merge"
	TagOpDelete TagOperationKind = "delete"
)

func (k TagOperationKind) Valid() bool {
	return k == TagOpCreate || k == TagOpAssign || k == TagOpMerge || k == TagOpDelete
}

const (
	// MaxAgentTagOperations bounds the operations one Agent answer may carry.
	MaxAgentTagOperations = 8
	// MaxTagOperationReasonRunes bounds the stored reason.
	MaxTagOperationReasonRunes = 300
)

// TagOperation is one validated Agent tag action. Assign always names a
// Resource supplied in the context pack; nothing outside it can be targeted.
type TagOperation struct {
	Kind       TagOperationKind
	Name       string // create, assign, and delete tag name
	Source     string // merge source tag name
	Target     string // merge target tag name
	ResourceID ResourceID
	Reason     string
}

func (o TagOperation) Validate() error {
	if !o.Kind.Valid() {
		return invalidf("tag operation %q", o.Kind)
	}
	if len([]rune(o.Reason)) > MaxTagOperationReasonRunes {
		return invalidf("tag operation reason exceeds %d runes", MaxTagOperationReasonRunes)
	}
	switch o.Kind {
	case TagOpCreate:
		if _, err := NormalizeTagName(o.Name); err != nil {
			return err
		}
	case TagOpAssign:
		if _, err := NormalizeTagName(o.Name); err != nil {
			return err
		}
		if o.ResourceID == "" {
			return invalidf("tag assignment has no resource")
		}
	case TagOpMerge:
		source, err := NormalizeTagName(o.Source)
		if err != nil {
			return err
		}
		target, err := NormalizeTagName(o.Target)
		if err != nil {
			return err
		}
		if source == target {
			return invalidf("cannot merge tag %q into itself", source)
		}
	case TagOpDelete:
		if _, err := NormalizeTagName(o.Name); err != nil {
			return err
		}
	}
	return nil
}

// ValidateTagOperations rejects an unexpected operation, a duplicate merge, or
// an assign target outside the supplied Resources.
func ValidateTagOperations(ops []TagOperation, allowed map[ResourceID]bool) error {
	if len(ops) > MaxAgentTagOperations {
		return invalidf("an Agent answer allows at most %d tag operations", MaxAgentTagOperations)
	}
	merged := map[string]bool{}
	for index, op := range ops {
		if err := op.Validate(); err != nil {
			return invalidf("tag operation %d: %s", index+1, err)
		}
		if op.Kind == TagOpAssign && !allowed[op.ResourceID] {
			return invalidf("tag operation %d targets a resource outside the context pack", index+1)
		}
		if op.Kind == TagOpMerge {
			pair := op.Source + "\x00" + op.Target
			if merged[pair] {
				return invalidf("tag operation %d repeats a merge", index+1)
			}
			merged[pair] = true
		}
	}
	return nil
}

// TagDeleteProposal records an Agent deletion request. Only a later confirmed
// user command may execute it.
type TagDeleteProposal struct {
	ID         string
	TaskID     TaskID
	TagID      TagID
	TagName    string
	Reason     string
	CreatedAt  time.Time
	ResolvedAt *time.Time
}

func (p TagDeleteProposal) Open() bool { return p.ResolvedAt == nil }
