package acp

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
	"unicode"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
)

// TestLiveFxSummary is target-model evidence for the installed fx build. It is
// skipped unless MAX_READER_FX_LIVE=1 because it spends a real provider call.
func TestLiveFxSummary(t *testing.T) {
	if os.Getenv("MAX_READER_FX_LIVE") != "1" {
		t.Skip("set MAX_READER_FX_LIVE=1 to run the live fx acceptance")
	}
	if _, err := exec.LookPath("fx"); err != nil {
		t.Skip("fx is not on PATH")
	}
	transport, err := New(Config{
		WorkRoot:      t.TempDir(),
		Target:        agent.Target{Provider: targetProvider, Model: targetModel},
		FirstResponse: 60 * time.Second,
		Timeout:       120 * time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	spec := agent.RunSpec{
		TaskID: "tk_live_fx", Kind: domain.TaskSummarize, Agent: domain.AgentFx,
		Provider: targetProvider, Model: targetModel, Language: domain.LanguageChinese,
		Context: agent.ContextPack{
			Title: "Redundant hulls", ContentType: "blog", Source: "https://example.com/hull",
			Blocks: []agent.SourceBlock{{
				ID:        "tb_1",
				StartChar: 0,
				Text: "Naval engineers value redundant hull design because a single failure " +
					"at sea rarely survives the voyage. When a weld in tank two cracked " +
					"during a storm in 2019, the crew shut that valve and finished the voyage.",
			}},
		},
		IdempotencyKey:       "live",
		FirstResponseTimeout: 60 * time.Second,
		Timeout:              120 * time.Second,
	}
	var identity agent.Event
	started := time.Now()
	result, err := transport.Run(context.Background(), spec, agent.SinkFunc(func(event agent.Event) {
		if event.Kind == agent.EventIdentity {
			identity = event
		}
	}))
	if err != nil {
		t.Fatalf("live fx run: %v", err)
	}
	elapsed := time.Since(started)
	if result.Provider != targetProvider || result.Model != targetModel {
		t.Fatalf("identity = %+v", result)
	}
	if identity.Provider != targetProvider || identity.Model != targetModel {
		t.Fatalf("identity event = %+v", identity)
	}
	if result.StopReason != "end_turn" || result.FirstResult <= 0 {
		t.Fatalf("result = %+v", result)
	}
	parsed, err := agent.ParseResult(domain.TaskSummarize, domain.LanguageChinese, result.Text, spec.Context.Blocks)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(parsed.Claims) == 0 || !hasHan(parsed.Claims[0].Text) {
		t.Fatalf("claims = %+v", parsed.Claims)
	}
	for _, claim := range parsed.Claims {
		if strings.Contains(claim.Text, "<final_json>") {
			t.Fatalf("envelope text entered a claim: %q", claim.Text)
		}
		for _, citation := range claim.Citations {
			if citation.Quote == "" || !strings.Contains(spec.Context.Blocks[0].Text, citation.Quote) {
				t.Fatalf("citation = %+v", citation)
			}
		}
	}
	if elapsed > 120*time.Second {
		t.Fatalf("live Summary took %s, over the 120-second budget", elapsed)
	}
	t.Logf("fx live summary: %s, %d chunks in %s, first result %s",
		identity.Provider+"/"+identity.Model, len(parsed.Claims), elapsed.Round(time.Millisecond),
		result.FirstResult.Round(time.Millisecond))
}

func hasHan(text string) bool {
	for _, r := range text {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}
