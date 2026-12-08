package domain

import (
	"fmt"
	"sort"
	"time"
)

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

// Dismiss records the exact directed version pair.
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

const (
	// MaxRelationCandidates bounds the prior reading a relation task may see.
	MaxRelationCandidates = 6
	// MaxRelationProposals bounds the relations one task may write.
	MaxRelationProposals = 5
	// MaxRelationEvidenceQuotes bounds the quotes per side of one relation.
	MaxRelationEvidenceQuotes = 2
)

// RelationCandidate is one prior item offered to a relation task. A candidate
// needs a search hit or a shared tag, so a task never reviews the whole Library.
// Candidate membership is not a relation: none is stored without quotes from
// both sides and a rationale from the Agent.
type RelationCandidate struct {
	ContentID  ContentID
	VersionID  VersionID
	Title      string
	SharedTags int
	SearchHits int
}

func (c RelationCandidate) HasSignal() bool { return c.SharedTags > 0 || c.SearchHits > 0 }

// SelectRelationCandidates drops the source item and weaker duplicates, orders
// shared tags before search hits, and hard-limits the set.
func SelectRelationCandidates(self ContentID, candidates []RelationCandidate, limit int) ([]RelationCandidate, error) {
	if limit < 1 || limit > MaxRelationCandidates {
		return nil, invalidf("relation candidate limit %d outside 1..%d", limit, MaxRelationCandidates)
	}
	best := make(map[ContentID]RelationCandidate, len(candidates))
	for _, candidate := range candidates {
		if candidate.ContentID == "" || candidate.ContentID == self {
			continue
		}
		if !candidate.HasSignal() {
			continue
		}
		previous, found := best[candidate.ContentID]
		if found {
			if !strongerCandidate(candidate, previous) {
				continue
			}
		}
		best[candidate.ContentID] = candidate
	}
	out := make([]RelationCandidate, 0, len(best))
	for _, candidate := range best {
		out = append(out, candidate)
	}
	sort.SliceStable(out, func(i, j int) bool { return strongerCandidate(out[i], out[j]) })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// strongerCandidate orders by shared tags, then search hits, then item id so the
// same Library always produces the same prompt.
func strongerCandidate(a, b RelationCandidate) bool {
	if a.SharedTags != b.SharedTags {
		return a.SharedTags > b.SharedTags
	}
	if a.SearchHits != b.SearchHits {
		return a.SearchHits > b.SearchHits
	}
	return a.ContentID < b.ContentID
}

// RelationEvidence is one side of the quoted support for a relation.
type RelationEvidence struct {
	Side      string
	Citations []Citation
}

func (e RelationEvidence) Valid() bool {
	if e.Side != "from" && e.Side != "to" {
		return false
	}
	if len(e.Citations) == 0 || len(e.Citations) > MaxRelationEvidenceQuotes {
		return false
	}
	for _, citation := range e.Citations {
		if err := citation.Validate(); err != nil {
			return false
		}
	}
	return true
}

// RelationProposal is one Agent proposal before the store resolves versions.
type RelationProposal struct {
	From       ContentID
	To         ContentID
	Type       RelationType
	Rationale  string
	FromQuotes []Citation
	ToQuotes   []Citation
}

func (p RelationProposal) Validate() error {
	if p.From == "" || p.To == "" {
		return invalidf("relation proposal has an empty endpoint")
	}
	if p.From == p.To {
		return invalidf("relation proposal connects %s to itself", p.From)
	}
	if !p.Type.Valid() {
		return invalidf("relation proposal type %q", p.Type)
	}
	if p.Rationale == "" {
		return invalidf("relation proposal %s/%s has no rationale", p.From, p.To)
	}
	if len(p.FromQuotes) == 0 || len(p.FromQuotes) > MaxRelationEvidenceQuotes {
		return invalidf("relation proposal needs 1 to %d source quotes", MaxRelationEvidenceQuotes)
	}
	if len(p.ToQuotes) == 0 || len(p.ToQuotes) > MaxRelationEvidenceQuotes {
		return invalidf("relation proposal needs 1 to %d target quotes", MaxRelationEvidenceQuotes)
	}
	for _, citation := range append(append([]Citation{}, p.FromQuotes...), p.ToQuotes...) {
		if err := citation.Validate(); err != nil {
			return err
		}
	}
	return nil
}

// EvidenceText renders the directed support a relation row stores.
func (p RelationProposal) EvidenceText() string {
	return fmt.Sprintf("From %s: %s\nTo %s: %s", p.From, p.FromQuotes[0].Quote, p.To, p.ToQuotes[0].Quote)
}

// RelationCounts is what a card shows: confirmed connections and suggestions
// are separate numbers.
type RelationCounts struct {
	Pinned    int
	Suggested int
}

func (c RelationCounts) Visible() bool { return c.Pinned+c.Suggested > 0 }
