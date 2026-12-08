package agent

import (
	"fmt"
	"strings"

	"github.com/Wade11s/Max/internal/domain"
)

const (
	maxRecommendations    = 4
	maxRecommendationText = 300
)

// RelationResult is one validated discover_relations answer.
type RelationResult struct {
	Relations       []domain.RelationProposal
	Recommendations []Recommendation
	TagOperations   []domain.TagOperation
}

// Recommendation is one Agent suggestion to read a candidate next. It is stored
// as a ReadingRecommendation, never as a Relation.
type Recommendation struct {
	Target domain.ContentID
	Reason string
}

// EnvelopeRelation is one proposed connection with quoted evidence per side.
type EnvelopeRelation struct {
	Target     string   `json:"target"`
	Type       string   `json:"type"`
	Rationale  string   `json:"rationale"`
	FromQuotes []string `json:"from_quotes"`
	ToQuotes   []string `json:"to_quotes"`
}

// EnvelopeRecommendation is one suggestion with its reason.
type EnvelopeRecommendation struct {
	Target string `json:"target"`
	Reason string `json:"reason"`
}

// EnvelopeTagOperation is one structured tag action. Each operation uses only
// its own fields, and the parser rejects fields that belong to another shape.
type EnvelopeTagOperation struct {
	Op       string `json:"op"`
	Tag      string `json:"tag"`
	Resource string `json:"resource"`
	From     string `json:"from"`
	Into     string `json:"into"`
	Reason   string `json:"reason"`
}

// ParseRelationResult validates one discover_relations envelope against the
// supplied item, candidates, and tag targets. Unknown targets, missing
// rationale, missing evidence on either side, and unlocatable quotes reject the
// whole answer. A delete operation becomes a proposal only.
func ParseRelationResult(language domain.Language, text string, pack ContextPack) (RelationResult, error) {
	body, _, err := ExtractEnvelope(text)
	if err != nil {
		return RelationResult{}, err
	}
	envelope, err := ParseEnvelope(body)
	if err != nil {
		return RelationResult{}, err
	}
	if len(envelope.Claims) != 0 || envelope.Message != "" || len(envelope.Quotes) != 0 {
		return RelationResult{}, Errorf(CodeInvalidOutput, "a relation answer may only contain relations, recommendations, or tag operations")
	}
	if !pack.RelationReady() {
		return RelationResult{}, Errorf(CodeInvalidOutput, "the relation context has no candidates")
	}
	if len(envelope.Relations) > domain.MaxRelationProposals {
		return RelationResult{}, Errorf(CodeInvalidOutput, "at most %d relations are allowed", domain.MaxRelationProposals)
	}
	byTarget := make(map[domain.ContentID]Candidate, len(pack.Candidates))
	for _, candidate := range pack.Candidates {
		byTarget[candidate.ContentID] = candidate
	}
	result := RelationResult{
		Relations:       make([]domain.RelationProposal, 0, len(envelope.Relations)),
		Recommendations: make([]Recommendation, 0, len(envelope.Recommendations)),
		TagOperations:   make([]domain.TagOperation, 0, len(envelope.TagOperations)),
	}
	seen := map[string]bool{}
	for index, raw := range envelope.Relations {
		target := domain.ContentID(strings.TrimSpace(raw.Target))
		candidate, ok := byTarget[target]
		if !ok {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d names a target that is not in the context pack", index+1)
		}
		kind := domain.RelationType(raw.Type)
		if !kind.Valid() {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d has type %q", index+1, raw.Type)
		}
		rationale, err := answerText(raw.Rationale, maxClaimRunes, language)
		if err != nil {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d rationale: %s", index+1, err)
		}
		if len(raw.FromQuotes) == 0 || len(raw.FromQuotes) > domain.MaxRelationEvidenceQuotes {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d needs 1 to %d item quotes", index+1, domain.MaxRelationEvidenceQuotes)
		}
		if len(raw.ToQuotes) == 0 || len(raw.ToQuotes) > domain.MaxRelationEvidenceQuotes {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d needs 1 to %d target quotes", index+1, domain.MaxRelationEvidenceQuotes)
		}
		fromQuotes, err := ResolveQuotes(pack.Blocks, raw.FromQuotes)
		if err != nil {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d item evidence: %s", index+1, err)
		}
		toQuotes, err := ResolveQuotes(candidate.Blocks, raw.ToQuotes)
		if err != nil {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d target evidence: %s", index+1, err)
		}
		proposal := domain.RelationProposal{
			From:       pack.SourceID,
			To:         target,
			Type:       kind,
			Rationale:  rationale,
			FromQuotes: fromQuotes,
			ToQuotes:   toQuotes,
		}
		key := string(target) + "\x00" + string(kind)
		if seen[key] {
			return RelationResult{}, Errorf(CodeInvalidOutput, "relation %d repeats a target and type", index+1)
		}
		seen[key] = true
		result.Relations = append(result.Relations, proposal)
	}
	if len(envelope.Recommendations) > maxRecommendations {
		return RelationResult{}, Errorf(CodeInvalidOutput, "at most %d recommendations are allowed", maxRecommendations)
	}
	recommended := map[domain.ContentID]bool{}
	for index, raw := range envelope.Recommendations {
		target := domain.ContentID(strings.TrimSpace(raw.Target))
		if _, ok := byTarget[target]; !ok {
			return RelationResult{}, Errorf(CodeInvalidOutput, "recommendation %d names a target that is not in the context pack", index+1)
		}
		reason, err := answerText(raw.Reason, maxRecommendationText, language)
		if err != nil {
			return RelationResult{}, Errorf(CodeInvalidOutput, "recommendation %d reason: %s", index+1, err)
		}
		if recommended[target] {
			return RelationResult{}, Errorf(CodeInvalidOutput, "recommendation %d repeats a target", index+1)
		}
		recommended[target] = true
		result.Recommendations = append(result.Recommendations, Recommendation{Target: target, Reason: reason})
	}
	allowed := make(map[domain.ResourceID]bool, len(pack.TagTargets))
	for _, target := range pack.TagTargets {
		allowed[target.ResourceID] = true
	}
	for index, raw := range envelope.TagOperations {
		op := domain.TagOperation{Kind: domain.TagOperationKind(strings.TrimSpace(raw.Op))}
		if err := mapTagOperation(raw, &op); err != nil {
			return RelationResult{}, Errorf(CodeInvalidOutput, "tag operation %d: %s", index+1, err)
		}
		if err := op.Validate(); err != nil {
			return RelationResult{}, Errorf(CodeInvalidOutput, "tag operation %d: %s", index+1, err)
		}
		if op.Kind == domain.TagOpAssign && !allowed[op.ResourceID] {
			return RelationResult{}, Errorf(CodeInvalidOutput, "tag operation %d targets a resource that is not in the context pack", index+1)
		}
		result.TagOperations = append(result.TagOperations, op)
	}
	if err := domain.ValidateTagOperations(result.TagOperations, allowed); err != nil {
		return RelationResult{}, Errorf(CodeInvalidOutput, "%s", err)
	}
	return result, nil
}

func (r RelationResult) HasArtifacts() bool {
	return len(r.Relations) > 0 || len(r.Recommendations) > 0 || len(r.TagOperations) > 0
}

// mapTagOperation reads only the fields the operation defines. A field from
// another shape rejects the answer instead of being silently ignored.
func mapTagOperation(raw EnvelopeTagOperation, op *domain.TagOperation) error {
	tag := strings.TrimSpace(raw.Tag)
	resource := strings.TrimSpace(raw.Resource)
	from := strings.TrimSpace(raw.From)
	into := strings.TrimSpace(raw.Into)
	op.Reason = strings.TrimSpace(raw.Reason)
	switch op.Kind {
	case domain.TagOpCreate:
		if resource != "" || from != "" || into != "" {
			return fmt.Errorf("a create operation takes only a tag")
		}
		op.Name = tag
	case domain.TagOpAssign:
		if from != "" || into != "" || tag == "" || resource == "" {
			return fmt.Errorf("an assign operation needs a tag and a resource")
		}
		op.Name = tag
		op.ResourceID = domain.ResourceID(resource)
	case domain.TagOpMerge:
		if resource != "" || tag != "" || from == "" || into == "" {
			return fmt.Errorf("a merge operation needs from and into")
		}
		op.Source = from
		op.Target = into
	case domain.TagOpDelete:
		if resource != "" || from != "" || into != "" || tag == "" {
			return fmt.Errorf("a delete operation takes only a tag")
		}
		op.Name = tag
	default:
		return fmt.Errorf("unknown operation %q", raw.Op)
	}
	return nil
}
