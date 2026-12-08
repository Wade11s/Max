package ipc

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/domain"
)

type fakeAgentBackend struct {
	state    app.AgentState
	task     app.TaskView
	settings app.AgentSettings
	note     app.NoteView
	err      error
	chat     app.ChatInput
	summary  [2]any
}

func (f *fakeAgentBackend) AgentState(context.Context, domain.ContentID) (app.AgentState, error) {
	return f.state, f.err
}

func (f *fakeAgentBackend) SubmitSummary(_ context.Context, _ domain.ContentID, regenerate bool, language string) (app.TaskView, error) {
	f.summary = [2]any{regenerate, language}
	return f.task, f.err
}

func (f *fakeAgentBackend) SubmitChat(_ context.Context, _ domain.ContentID, input app.ChatInput, _ string) (app.TaskView, error) {
	f.chat = input
	return f.task, f.err
}

func (f *fakeAgentBackend) SubmitRelationTask(context.Context, domain.ContentID, string) (app.TaskView, error) {
	return f.task, f.err
}

func (f *fakeAgentBackend) CancelAgentTask(context.Context, domain.TaskID) (app.TaskView, error) {
	return f.task, f.err
}

func (f *fakeAgentBackend) AcknowledgeProvider(context.Context, bool) (app.AgentSettings, error) {
	return f.settings, f.err
}

func (f *fakeAgentBackend) SetDefaultAgent(context.Context, string, string) (app.AgentSettings, error) {
	return f.settings, f.err
}

func (f *fakeAgentBackend) SaveSummaryToNote(context.Context, domain.ResourceID, bool) (app.NoteView, error) {
	return f.note, f.err
}

func (f *fakeAgentBackend) SaveChatToNote(context.Context, string, bool) (app.NoteView, error) {
	return f.note, f.err
}

func agentService(t *testing.T, backend AgentBackend, err error) *AgentService {
	t.Helper()
	service := NewAgentService()
	ConfigureAgent(service, backend, err)
	return service
}

func TestAgentStateRendersCitationsAndIdentity(t *testing.T) {
	backend := &fakeAgentBackend{state: app.AgentState{
		Settings: app.AgentSettings{
			Acknowledged: true, Provider: "magpie",
			Defaults: domain.DefaultAgentDefaults(),
		},
		Summary: &app.SummaryView{
			Resource: "rs_1", ContentID: "ci_1", TaskID: "tk_1", Version: 2,
			AgentID: "pi", ModelID: "dgx-spark/Inkling-2-Mini", Language: "zh-Hans",
			Partial: true, Coverage: "1 of 4 blocks", CreatedAt: time.Unix(1, 0).UTC(),
			Claims: []domain.Claim{{
				Text: "渡轮六点离港。",
				Citations: []domain.Citation{{
					VersionID: "cv_1", BlockID: "tb_1", Quote: "The ferry left at six.",
					StartChar: 27, EndChar: 49, Page: 3,
				}},
			}},
		},
		Chat: []domain.ChatMessage{{
			ID: "msg_1", ContentID: "ci_1", TaskID: "tk_2", Role: domain.ChatAssistant,
			Text: "渡轮六点离港。", AgentID: "pi", ModelID: "dgx-spark/Inkling-2-Mini",
			Language: domain.LanguageChinese, CreatedAt: time.Unix(2, 0).UTC(),
			Citations: []domain.Citation{{VersionID: "cv_1", BlockID: "tb_1", Quote: "The ferry left at six."}},
		}},
		Tasks: []app.TaskView{{
			ID: "tk_2", Kind: domain.TaskChat, State: domain.TaskSucceeded,
			AgentID: "pi", Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini",
			Language: domain.LanguageChinese, FirstResultMS: 820,
			Runtime:   domain.RuntimeIdentity{Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini"},
			CreatedAt: time.Unix(2, 0).UTC(), UpdatedAt: time.Unix(3, 0).UTC(),
		}},
	}}
	service := agentService(t, backend, nil)
	state, err := service.State(context.Background(), "ci_1")
	if err != nil {
		t.Fatal(err)
	}
	if state.Summary == nil || len(state.Summary.Claims) != 1 || len(state.Summary.Claims[0].Citations) != 1 {
		t.Fatalf("summary = %+v", state.Summary)
	}
	citation := state.Summary.Claims[0].Citations[0]
	if citation.BlockID != "tb_1" || citation.Start != 27 || citation.Page != 3 {
		t.Fatalf("citation = %+v", citation)
	}
	if state.Summary.AgentID != "pi" || state.Summary.Partial != true {
		t.Fatalf("summary identity = %+v", state.Summary)
	}
	if len(state.Chat) != 1 || state.Chat[0].AgentID != "pi" || len(state.Chat[0].Citations) != 1 {
		t.Fatalf("chat = %+v", state.Chat)
	}
	if len(state.Tasks) != 1 || state.Tasks[0].FirstResultMS != 820 || state.Tasks[0].RuntimeModel == "" {
		t.Fatalf("tasks = %+v", state.Tasks)
	}
	if state.Settings.DefaultSummarize != "pi" || state.Settings.Provider != "magpie" {
		t.Fatalf("settings = %+v", state.Settings)
	}
}

func TestAgentServicePassesSelectionAndValidatesIDs(t *testing.T) {
	backend := &fakeAgentBackend{task: app.TaskView{ID: "tk_1", Kind: domain.TaskChat, State: domain.TaskQueued}}
	service := agentService(t, backend, nil)
	if _, err := service.SubmitChat(context.Background(), "ci_1", "  When? ", "tb_1", "The ferry left at six.", 27, 49, "zh-Hans"); err != nil {
		t.Fatal(err)
	}
	if backend.chat.BlockID != "tb_1" || backend.chat.Start != 27 || backend.chat.Quote == "" {
		t.Fatalf("chat input = %+v", backend.chat)
	}
	if _, err := service.SubmitChat(context.Background(), "ci_1", strings.Repeat("x", agent.MaxQuestionRunes+1), "", "", 0, 0, ""); err == nil {
		t.Fatal("oversized question accepted")
	}
	if _, err := service.SubmitSummary(context.Background(), "", true, ""); err == nil {
		t.Fatal("empty item id accepted")
	}
	if _, err := service.CancelTask(context.Background(), " "); err == nil {
		t.Fatal("empty task id accepted")
	}
}

func TestAgentServiceMapsStableCodes(t *testing.T) {
	cases := map[error]string{
		agent.Errorf(agent.CodeProviderDisclosureNeeded, "confirm first"): "provider_disclosure_required",
		agent.Errorf(agent.CodeUnsupportedAgent, "no fx"):                 "agent_unavailable",
		agent.Errorf(agent.CodeModelMismatch, "another model"):            "model_mismatch",
		domain.ErrConfirmationRequired:                                    "confirmation_required",
		domain.ErrInvalid:                                                 "invalid_request",
	}
	for input, want := range cases {
		service := agentService(t, &fakeAgentBackend{err: input}, nil)
		_, err := service.SubmitSummary(context.Background(), "ci_1", false, "")
		if err == nil || !strings.HasPrefix(err.Error(), want+":") {
			t.Fatalf("%v mapped to %v, want %s", input, err, want)
		}
	}
	service := agentService(t, &fakeAgentBackend{err: errors.New("store exploded")}, nil)
	if _, err := service.SubmitSummary(context.Background(), "ci_1", false, ""); err == nil ||
		!strings.HasPrefix(err.Error(), "failed:") {
		t.Fatalf("unexpected error %v", err)
	}
}
