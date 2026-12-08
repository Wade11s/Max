package agent

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/Wade11s/Max/internal/domain"
)

const (
	maxRecommendations    = 4
	maxRecommendationText = 300

	tagOpCreate = "create"
	tagOpAssign = "assign"
	tagOpMerge  = "merge"
	tagOpDelete = "delete"
)

type RelationResult struct {
	Relations       []domain.RelationProposal
	Recommendations []Recommendation
	TagOperations   []domain.TagOperation
}

type Recommendation struct {
	Target domain.ContentID
	Reason string
}

type EnvelopeRelation struct {
	Target     string   `json:"target"`
	Type       string   `json:"type"`
	Rationale  string   `json:"rationale"`
	FromQuotes []string `json:"from_quotes"`
	ToQuotes   []string `json:"to_quotes"`
}

type EnvelopeRecommendation struct {
	Target string `json:"target"`
	Reason string `json:"reason"`
}

// The per-kind shapes below are decoded strictly, so a field that belongs to
// another kind rejects the answer instead of being ignored.
type EnvelopeTagCreate struct {
	Op     string `json:"op"`
	Tag    string `json:"tag"`
	Reason string `json:"reason"`
}

type EnvelopeTagAssign struct {
	Op       string `json:"op"`
	Tag      string `json:"tag"`
	Resource string `json:"resource"`
	Reason   string `json:"reason"`
}

type EnvelopeTagMerge struct {
	Op     string `json:"op"`
	From   string `json:"from"`
	Into   string `json:"into"`
	Reason string `json:"reason"`
}

type EnvelopeTagDelete struct {
	Op     string `json:"op"`
	Tag    string `json:"tag"`
	Reason string `json:"reason"`
}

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
		op, err := parseTagOperation(raw)
		if err != nil {
			return RelationResult{}, Errorf(CodeInvalidOutput, "tag operation %d: %s", index+1, err)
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

func parseTagOperation(raw json.RawMessage) (domain.TagOperation, error) {
	var header struct {
		Op string `json:"op"`
	}
	if err := json.Unmarshal(raw, &header); err != nil {
		return nil, fmt.Errorf("is not a JSON object")
	}
	var err error
	switch strings.TrimSpace(header.Op) {
	case tagOpCreate:
		var body EnvelopeTagCreate
		if err = decodeTagOperation(raw, &body); err == nil {
			return domain.TagCreateOperation{Name: body.Tag, Reason: body.Reason}, nil
		}
	case tagOpAssign:
		var body EnvelopeTagAssign
		if err = decodeTagOperation(raw, &body); err == nil {
			return domain.TagAssignOperation{
				Name:       body.Tag,
				ResourceID: domain.ResourceID(strings.TrimSpace(body.Resource)),
				Reason:     body.Reason,
			}, nil
		}
	case tagOpMerge:
		var body EnvelopeTagMerge
		if err = decodeTagOperation(raw, &body); err == nil {
			return domain.TagMergeOperation{Source: body.From, Target: body.Into, Reason: body.Reason}, nil
		}
	case tagOpDelete:
		var body EnvelopeTagDelete
		if err = decodeTagOperation(raw, &body); err == nil {
			return domain.TagDeleteRequest{Name: body.Tag, Reason: body.Reason}, nil
		}
	default:
		return nil, fmt.Errorf("unknown operation %q", header.Op)
	}
	return nil, err
}

func decodeTagOperation(raw json.RawMessage, target any) error {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		return fmt.Errorf("does not match its operation shape: %s", err)
	}
	return nil
}
