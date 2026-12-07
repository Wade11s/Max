package domain

import (
	"fmt"
	"strings"
	"time"
)

// AgentID names an execution adapter. Only Pi ships in this build.
type AgentID string

const (
	AgentPi AgentID = "pi"
	AgentFx AgentID = "fx"
)

func (a AgentID) Valid() bool { return a == AgentPi || a == AgentFx }

// Language is the answer language of one task.
type Language string

const (
	LanguageChinese Language = "zh-Hans"
	LanguageEnglish Language = "en"
)

func (l Language) Valid() bool { return l == LanguageChinese || l == LanguageEnglish }

func (l Language) Label() string {
	switch l {
	case LanguageChinese:
		return "Simplified Chinese"
	case LanguageEnglish:
		return "English"
	}
	return string(l)
}

// AgentDefaults is the configured default agent per task kind. Pi is the
// initial agent for every kind.
type AgentDefaults struct {
	Summarize         AgentID
	Chat              AgentID
	DiscoverRelations AgentID
}

func DefaultAgentDefaults() AgentDefaults {
	return AgentDefaults{Summarize: AgentPi, Chat: AgentPi, DiscoverRelations: AgentPi}
}

func (d AgentDefaults) For(kind TaskKind) AgentID {
	switch kind {
	case TaskSummarize:
		return d.Summarize
	case TaskChat:
		return d.Chat
	case TaskDiscoverRelations:
		return d.DiscoverRelations
	}
	return ""
}

func (d AgentDefaults) With(kind TaskKind, agent AgentID) (AgentDefaults, error) {
	if !kind.Valid() {
		return AgentDefaults{}, invalidf("task kind %q", kind)
	}
	if !agent.Valid() {
		return AgentDefaults{}, invalidf("agent %q", agent)
	}
	switch kind {
	case TaskSummarize:
		d.Summarize = agent
	case TaskChat:
		d.Chat = agent
	case TaskDiscoverRelations:
		d.DiscoverRelations = agent
	}
	return d, nil
}

// TaskInput is the extra request data a Chat task needs to survive a restart.
type TaskInput struct {
	TaskID           TaskID
	Question         string
	SelectionBlockID BlockID
	SelectionQuote   string
	SelectionStart   int
	SelectionEnd     int
}

func (i TaskInput) Validate() error {
	if i.TaskID == "" {
		return invalidf("task input has no task")
	}
	if strings.TrimSpace(i.Question) == "" {
		return invalidf("chat question is empty")
	}
	if i.SelectionBlockID == "" {
		if i.SelectionQuote != "" || i.SelectionStart != 0 || i.SelectionEnd != 0 {
			return invalidf("selection quote without a block")
		}
		return nil
	}
	if i.SelectionQuote == "" {
		return invalidf("selection has no quote")
	}
	if i.SelectionStart < 0 || i.SelectionEnd <= i.SelectionStart {
		return invalidf("selection range %d..%d", i.SelectionStart, i.SelectionEnd)
	}
	if i.SelectionEnd-i.SelectionStart != len([]rune(i.SelectionQuote)) {
		return invalidf("selection offsets do not match the quote length")
	}
	return nil
}

func (i TaskInput) HasSelection() bool { return i.SelectionBlockID != "" }

// ChatRole separates the visible user turn from the Agent reply.
type ChatRole string

const (
	ChatUser      ChatRole = "user"
	ChatAssistant ChatRole = "assistant"
)

func (r ChatRole) Valid() bool { return r == ChatUser || r == ChatAssistant }

// ChatMessage is one visible turn. Agent and model identity live on the reply.
type ChatMessage struct {
	ID        string
	ContentID ContentID
	TaskID    TaskID
	Role      ChatRole
	Text      string
	AgentID   string
	ModelID   string
	Language  Language
	Citations []Citation
	CreatedAt time.Time
}

func (m ChatMessage) Validate() error {
	if m.ID == "" || m.ContentID == "" || m.TaskID == "" {
		return invalidf("chat message has an empty id")
	}
	if !m.Role.Valid() {
		return invalidf("chat role %q", m.Role)
	}
	if strings.TrimSpace(m.Text) == "" {
		return invalidf("chat message is empty")
	}
	if m.CreatedAt.IsZero() {
		return invalidf("chat message time is zero")
	}
	if m.Role == ChatUser {
		if m.AgentID != "" || m.ModelID != "" || len(m.Citations) != 0 {
			return invalidf("a user message carries no agent identity or citations")
		}
		return nil
	}
	if m.AgentID == "" || m.ModelID == "" {
		return invalidf("an assistant message must record agent and model")
	}
	if !m.Language.Valid() {
		return invalidf("assistant message language %q", m.Language)
	}
	for _, citation := range m.Citations {
		if err := citation.Validate(); err != nil {
			return err
		}
	}
	return nil
}

// RuntimeIdentity is the model identity the adapter observed during a run.
// Credentials and base URLs never enter it.
type RuntimeIdentity struct {
	Provider      string
	Model         string
	ResponseModel string
}

func (r RuntimeIdentity) Validate() error {
	if strings.TrimSpace(r.Provider) == "" || strings.TrimSpace(r.Model) == "" {
		return invalidf("runtime identity needs a provider and model")
	}
	return nil
}

func (r RuntimeIdentity) Matches(provider, model string) bool {
	return r.Provider == provider && r.Model == model
}

// FirstResult reports the time from task start to the first streamed text.
func MarkFirstResult(task *AgentTask, elapsed time.Duration) error {
	if task == nil {
		return invalidf("task is nil")
	}
	if task.State != TaskRunning {
		return statef("task %s is %s, not running", task.ID, task.State)
	}
	if elapsed < 0 {
		return invalidf("first result time %s", elapsed)
	}
	if task.FirstResultMS == 0 {
		task.FirstResultMS = elapsed.Milliseconds()
	}
	return nil
}

// TargetModel splits a provider/model specification on the first slash so the
// model id keeps its own slashes.
type TargetModel struct {
	Provider string
	Model    string
}

func ParseTargetModel(spec string) (TargetModel, error) {
	spec = strings.TrimSpace(spec)
	provider, model, found := strings.Cut(spec, "/")
	if !found || strings.TrimSpace(provider) == "" || strings.TrimSpace(model) == "" {
		return TargetModel{}, invalidf("model %q must be provider/model", spec)
	}
	if strings.ContainsAny(provider, " \t\r\n") || strings.ContainsAny(model, " \t\r\n") {
		return TargetModel{}, invalidf("model %q has whitespace", spec)
	}
	return TargetModel{Provider: provider, Model: model}, nil
}

func (m TargetModel) String() string { return m.Provider + "/" + m.Model }

func (m TargetModel) Validate() error {
	if m.Provider == "" || m.Model == "" {
		return invalidf("target model needs a provider and model")
	}
	return nil
}

func (m TargetModel) CLIArg() string { return fmt.Sprintf("%s/%s", m.Provider, m.Model) }
