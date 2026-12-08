package domain

import (
	"errors"
	"testing"
)

func TestSelectRelationCandidatesIsBoundedAndDeterministic(t *testing.T) {
	many := make([]RelationCandidate, 0, 20)
	for i := 0; i < 20; i++ {
		id := ContentID("ci_" + string(rune('a'+i)))
		many = append(many, RelationCandidate{
			ContentID: id, VersionID: "cv_1", SharedTags: i % 3, SearchHits: 1,
		})
	}
	selected, err := SelectRelationCandidates("ci_self", many, 4)
	if err != nil {
		t.Fatalf("SelectRelationCandidates: %v", err)
	}
	if len(selected) != 4 {
		t.Fatalf("selected %d candidates, want 4", len(selected))
	}
	for i := 1; i < len(selected); i++ {
		if strongerCandidate(selected[i], selected[i-1]) {
			t.Fatalf("candidates out of order at %d: %+v", i, selected)
		}
	}
	again, err := SelectRelationCandidates("ci_self", many, 4)
	if err != nil {
		t.Fatal(err)
	}
	for i := range selected {
		if selected[i].ContentID != again[i].ContentID {
			t.Fatalf("selection is not deterministic: %+v vs %+v", selected, again)
		}
	}
}

func TestSelectRelationCandidatesDropsSelfAndWeakItems(t *testing.T) {
	selected, err := SelectRelationCandidates("ci_1", []RelationCandidate{
		{ContentID: "ci_1", SharedTags: 9, SearchHits: 9, VersionID: "cv_1"},
		{ContentID: "ci_2", SharedTags: 0, SearchHits: 0, VersionID: "cv_2"},
		{ContentID: "ci_3", SharedTags: 1, SearchHits: 0, VersionID: "cv_3"},
		{ContentID: "ci_4", SharedTags: 0, SearchHits: 2, VersionID: "cv_4"},
	}, MaxRelationCandidates)
	if err != nil {
		t.Fatalf("SelectRelationCandidates: %v", err)
	}
	if len(selected) != 2 {
		t.Fatalf("selected = %+v, want only the tagged and searched candidates", selected)
	}
	if selected[0].ContentID != "ci_3" || selected[1].ContentID != "ci_4" {
		t.Fatalf("selected = %+v", selected)
	}
}

func TestSelectRelationCandidatesRejectsAnUnboundedLimit(t *testing.T) {
	if _, err := SelectRelationCandidates("ci_1", nil, MaxRelationCandidates+1); !errors.Is(err, ErrInvalid) {
		t.Fatalf("limit err = %v", err)
	}
	if _, err := SelectRelationCandidates("ci_1", nil, 0); !errors.Is(err, ErrInvalid) {
		t.Fatalf("zero limit err = %v", err)
	}
}

func TestRelationProposalNeedsBothSidesAndRationale(t *testing.T) {
	from := []Citation{{VersionID: "cv_1", BlockID: "tb_1", Quote: "one", StartChar: 0, EndChar: 3}}
	to := []Citation{{VersionID: "cv_2", BlockID: "tb_2", Quote: "two", StartChar: 0, EndChar: 3}}
	valid := RelationProposal{From: "ci_1", To: "ci_2", Type: RelationExtends,
		Rationale: "理由", FromQuotes: from, ToQuotes: to}
	if err := valid.Validate(); err != nil {
		t.Fatalf("valid proposal: %v", err)
	}
	cases := map[string]RelationProposal{
		"no rationale":  {From: "ci_1", To: "ci_2", Type: RelationRelated, FromQuotes: from, ToQuotes: to},
		"no target":     {From: "ci_1", Type: RelationRelated, Rationale: "理由", FromQuotes: from, ToQuotes: to},
		"same endpoint": {From: "ci_1", To: "ci_1", Type: RelationRelated, Rationale: "理由", FromQuotes: from, ToQuotes: to},
		"bad type":      {From: "ci_1", To: "ci_2", Type: "similar", Rationale: "理由", FromQuotes: from, ToQuotes: to},
		"no from quote": {From: "ci_1", To: "ci_2", Type: RelationRelated, Rationale: "理由", ToQuotes: to},
		"no to quote":   {From: "ci_1", To: "ci_2", Type: RelationRelated, Rationale: "理由", FromQuotes: from},
	}
	for name, proposal := range cases {
		if err := proposal.Validate(); !errors.Is(err, ErrInvalid) {
			t.Fatalf("%s err = %v", name, err)
		}
	}
}
