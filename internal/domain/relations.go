package domain

import "time"

type RelationType string

const (
	RelationRelated     RelationType = "related"
	RelationExtends     RelationType = "extends"
	RelationContradicts RelationType = "contradicts"
)

func (t RelationType) Valid() bool {
	return t == RelationRelated || t == RelationExtends || t == RelationContradicts
}

type RelationStatus string

const (
	RelationSuggested RelationStatus = "suggested"
	RelationPinned    RelationStatus = "pinned"
	RelationDismissed RelationStatus = "dismissed"
)

func (s RelationStatus) Valid() bool {
	return s == RelationSuggested || s == RelationPinned || s == RelationDismissed
}

// RelationKey is the directed uniqueness key. From and To are never sorted.
// An empty version ID means the relation is not version-scoped.
type RelationKey struct {
	From        ResourceID
	To          ResourceID
	Type        RelationType
	FromVersion VersionID
	ToVersion   VersionID
}

type Relation struct {
	ID          RelationID
	From        ResourceID
	To          ResourceID
	Type        RelationType
	FromVersion VersionID
	ToVersion   VersionID
	Rationale   string
	Evidence    string
	Origin      Origin
	Status      RelationStatus
	TaskID      TaskID
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

func (r Relation) Key() RelationKey {
	return RelationKey{r.From, r.To, r.Type, r.FromVersion, r.ToVersion}
}

// NewRelation requires an explanation. Similarity alone cannot create a
// visible relation.
func NewRelation(id RelationID, from, to ResourceID, typ RelationType, fromVersion, toVersion VersionID, rationale, evidence string, origin Origin, task TaskID, now time.Time) (Relation, error) {
	if id == "" {
		return Relation{}, invalidf("relation id is empty")
	}
	if from == "" || to == "" {
		return Relation{}, invalidf("relation endpoint is empty")
	}
	if from == to {
		return Relation{}, invalidf("relation connects %s to itself", from)
	}
	if !typ.Valid() {
		return Relation{}, invalidf("relation type %q", typ)
	}
	if rationale == "" || evidence == "" {
		return Relation{}, invalidf("relation %s/%s needs a rationale and evidence", from, to)
	}
	if !origin.Valid() {
		return Relation{}, invalidf("relation origin %q", origin)
	}
	if now.IsZero() {
		return Relation{}, invalidf("relation time is zero")
	}
	return Relation{
		ID:          id,
		From:        from,
		To:          to,
		Type:        typ,
		FromVersion: fromVersion,
		ToVersion:   toVersion,
		Rationale:   rationale,
		Evidence:    evidence,
		Origin:      origin,
		Status:      RelationSuggested,
		TaskID:      task,
		CreatedAt:   now,
		UpdatedAt:   now,
	}, nil
}

func (r *Relation) Pin(now time.Time) error {
	if r == nil {
		return invalidf("relation is nil")
	}
	if r.Status == RelationPinned {
		return nil
	}
	if r.Status != RelationSuggested {
		return statef("relation %s is %s", r.ID, r.Status)
	}
	if now.IsZero() {
		return invalidf("pin time is zero")
	}
	r.Status = RelationPinned
	r.UpdatedAt = now
	return nil
}

// Dismiss records the exact directed version pair. Repeating a dismissal is a
// no-op so retries converge.
func (r *Relation) Dismiss(now time.Time) (RelationDismissal, bool, error) {
	if r == nil {
		return RelationDismissal{}, false, invalidf("relation is nil")
	}
	dismissal := RelationDismissal{
		From:        r.From,
		To:          r.To,
		Type:        r.Type,
		FromVersion: r.FromVersion,
		ToVersion:   r.ToVersion,
		DismissedAt: now,
	}
	if r.Status == RelationDismissed {
		return dismissal, false, nil
	}
	if now.IsZero() {
		return RelationDismissal{}, false, invalidf("dismissal time is zero")
	}
	r.Status = RelationDismissed
	r.UpdatedAt = now
	return dismissal, true, nil
}

// RelationDismissal remembers that a directed, version-scoped suggestion was
// hidden. A new version pair can still produce a new suggestion.
type RelationDismissal struct {
	From        ResourceID
	To          ResourceID
	Type        RelationType
	FromVersion VersionID
	ToVersion   VersionID
	DismissedAt time.Time
}

func (d RelationDismissal) Key() RelationKey {
	return RelationKey{d.From, d.To, d.Type, d.FromVersion, d.ToVersion}
}
