package domain_test

import (
	"errors"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

func TestTaskKindBudgetsCoverEveryKind(t *testing.T) {
	cases := map[domain.TaskKind]time.Duration{
		domain.TaskSummarize:         120 * time.Second,
		domain.TaskChat:              120 * time.Second,
		domain.TaskDiscoverRelations: 240 * time.Second,
	}
	for kind, want := range cases {
		if got := kind.Budget(); got != want {
			t.Fatalf("%s budget = %s, want %s", kind, got, want)
		}
	}
	if domain.TaskStandardBudget != 120*time.Second || domain.TaskRelationBudget != 240*time.Second {
		t.Fatalf("named budgets = %s / %s", domain.TaskStandardBudget, domain.TaskRelationBudget)
	}
	longest := domain.MaxTaskBudget()
	for kind := range cases {
		if kind.Budget() > longest {
			t.Fatalf("%s budget exceeds the transport budget %s", kind, longest)
		}
	}
	if longest != domain.TaskRelationBudget {
		t.Fatalf("transport budget = %s", longest)
	}
}

func TestTagOperationsArePerKindShapes(t *testing.T) {
	allowed := map[domain.ResourceID]bool{"rs_1": true}
	ops := []domain.TagOperation{
		domain.TagCreateOperation{Name: "Local first"},
		domain.TagAssignOperation{Name: "Local first", ResourceID: "rs_1", Reason: "主题相同"},
		domain.TagMergeOperation{Source: "Local first", Target: "reading"},
		domain.TagDeleteRequest{Name: "reading", Reason: "重复标签"},
	}
	if err := domain.ValidateTagOperations(ops, allowed); err != nil {
		t.Fatalf("ValidateTagOperations: %v", err)
	}
	invalid := map[string]domain.TagOperation{
		"create without a name":  domain.TagCreateOperation{},
		"assign without target":  domain.TagAssignOperation{Name: "reading"},
		"assign outside the set": domain.TagAssignOperation{Name: "reading", ResourceID: "rs_9"},
		"merge into itself":      domain.TagMergeOperation{Source: "reading", Target: "Reading"},
		"delete without a name":  domain.TagDeleteRequest{},
		"reason too long":        domain.TagCreateOperation{Name: "reading", Reason: string(make([]rune, domain.MaxTagOperationReasonRunes+1))},
	}
	for name, op := range invalid {
		if err := domain.ValidateTagOperations([]domain.TagOperation{op}, allowed); err == nil {
			t.Fatalf("%s was accepted", name)
		}
	}
	if err := domain.ValidateTagOperations(
		[]domain.TagOperation{domain.TagDeleteRequest{}, nil}, allowed); err == nil {
		t.Fatalf("a nil operation was accepted")
	}
}

func TestValidateTagOperationsRejectsARepeatedMerge(t *testing.T) {
	ops := []domain.TagOperation{
		domain.TagMergeOperation{Source: "Machine Learning", Target: "ml"},
		domain.TagMergeOperation{Source: "machine  learning", Target: "ML"},
	}
	if err := domain.ValidateTagOperations(ops, nil); err == nil {
		t.Fatalf("a repeated merge was accepted")
	}
}

func TestUserTagDeleteCommandNeedsAProposal(t *testing.T) {
	if _, err := domain.NewUserTagDeleteCommand("   "); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("empty proposal err = %v", err)
	}
	cmd, err := domain.NewUserTagDeleteCommand(" prop_1 ")
	if err != nil {
		t.Fatalf("NewUserTagDeleteCommand: %v", err)
	}
	if cmd.ProposalID != "prop_1" {
		t.Fatalf("command = %+v", cmd)
	}
}
