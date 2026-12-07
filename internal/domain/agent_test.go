package domain_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

func TestAgentDefaultsChoosePerKind(t *testing.T) {
	defaults := domain.DefaultAgentDefaults()
	if defaults.For(domain.TaskSummarize) != domain.AgentPi || defaults.For(domain.TaskChat) != domain.AgentPi {
		t.Fatalf("defaults = %+v", defaults)
	}
	changed, err := defaults.With(domain.TaskChat, domain.AgentFx)
	if err != nil {
		t.Fatal(err)
	}
	if changed.For(domain.TaskChat) != domain.AgentFx || changed.For(domain.TaskSummarize) != domain.AgentPi {
		t.Fatalf("changed = %+v", changed)
	}
	if _, err := defaults.With(domain.TaskKind("synthesize"), domain.AgentPi); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("unknown kind err = %v", err)
	}
	if _, err := defaults.With(domain.TaskChat, domain.AgentID("codex")); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("unknown agent err = %v", err)
	}
}

func TestTargetModelKeepsSlashesInsideTheModel(t *testing.T) {
	model, err := domain.ParseTargetModel("magpie/dgx-spark/Inkling-2-Mini")
	if err != nil {
		t.Fatal(err)
	}
	if model.Provider != "magpie" || model.Model != "dgx-spark/Inkling-2-Mini" {
		t.Fatalf("model = %+v", model)
	}
	if model.CLIArg() != "magpie/dgx-spark/Inkling-2-Mini" {
		t.Fatalf("cli arg = %q", model.CLIArg())
	}
	for _, bad := range []string{"", "model-only", "/model", "provider/", "provider/mod el"} {
		if _, err := domain.ParseTargetModel(bad); !errors.Is(err, domain.ErrInvalid) {
			t.Fatalf("ParseTargetModel(%q) err = %v", bad, err)
		}
	}
}

func TestChatMessageValidation(t *testing.T) {
	now := time.Unix(1, 0).UTC()
	user := domain.ChatMessage{
		ID: "msg_1", ContentID: "ci_1", TaskID: "tk_1", Role: domain.ChatUser,
		Text: "When did the ferry leave?", CreatedAt: now,
	}
	if err := user.Validate(); err != nil {
		t.Fatalf("user message: %v", err)
	}
	user.AgentID = "pi"
	if err := user.Validate(); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("user identity err = %v", err)
	}
	reply := domain.ChatMessage{
		ID: "msg_2", ContentID: "ci_1", TaskID: "tk_1", Role: domain.ChatAssistant,
		Text: "渡轮六点离港。", AgentID: "pi", ModelID: "dgx-spark/Inkling-2-Mini",
		Language: domain.LanguageChinese, CreatedAt: now,
	}
	if err := reply.Validate(); err != nil {
		t.Fatalf("reply message: %v", err)
	}
	reply.ModelID = ""
	if err := reply.Validate(); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("reply without model err = %v", err)
	}
	reply.ModelID = "m"
	reply.Text = strings.Repeat("x", 5001)
	if err := reply.Validate(); err != nil {
		t.Fatalf("long text is validated at output parsing, not here: %v", err)
	}
}

func TestTaskInputValidatesSelection(t *testing.T) {
	good := domain.TaskInput{
		TaskID: "tk_1", Question: "What does it say?",
		SelectionBlockID: "tb_1", SelectionQuote: "the ferry left at six", SelectionStart: 29, SelectionEnd: 50,
	}
	if err := good.Validate(); err != nil {
		t.Fatalf("good input: %v", err)
	}
	bad := good
	bad.SelectionEnd = 40
	if err := bad.Validate(); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("offset mismatch err = %v", err)
	}
	noBlock := good
	noBlock.SelectionBlockID = ""
	if err := noBlock.Validate(); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("quote without block err = %v", err)
	}
	quiet := domain.TaskInput{TaskID: "tk_1", Question: "Summary please"}
	if err := quiet.Validate(); err != nil {
		t.Fatalf("no selection: %v", err)
	}
}

func TestMarkFirstResultKeepsTheFirstSample(t *testing.T) {
	now := time.Unix(1, 0).UTC()
	task := &domain.AgentTask{ID: "tk_1", State: domain.TaskRunning, CreatedAt: now, UpdatedAt: now}
	if err := domain.MarkFirstResult(task, 1200*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	if err := domain.MarkFirstResult(task, 900*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	if task.FirstResultMS != 1200 {
		t.Fatalf("first result = %d", task.FirstResultMS)
	}
	task.State = domain.TaskSucceeded
	if err := domain.MarkFirstResult(task, time.Second); !errors.Is(err, domain.ErrState) {
		t.Fatalf("settled task err = %v", err)
	}
}
