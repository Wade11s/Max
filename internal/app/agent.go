package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/agent/acp"
	"github.com/Wade11s/Max/internal/agent/pi"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

const (
	AcceptanceAgentModel = "magpie/dgx-spark/Inkling-2-Mini"
	FxBinaryName         = "fx"
	EnvAgentModel        = "MAX_READER_AGENT_MODEL"
	EnvAgentBinary       = "MAX_READER_AGENT_BIN"
	SettingDisclosure    = "agent.provider.disclosure"
	settingDefaultPre    = "agent.default."
	AgentTaskListLimit   = 20
	AgentChatPageSize    = 50
)

// AgentConfig pins one build to one provider, model, and language.
type AgentConfig struct {
	Target        agent.Target
	Binary        string
	FxBinary      string
	Language      domain.Language
	FirstResponse time.Duration
	ContextRunes  int
}

func LoadAgentConfig() (AgentConfig, error) {
	spec := os.Getenv(EnvAgentModel)
	if strings.TrimSpace(spec) == "" {
		spec = AcceptanceAgentModel
	}
	parsed, err := domain.ParseTargetModel(spec)
	if err != nil {
		return AgentConfig{}, fmt.Errorf("%w: %s: %v", domain.ErrInvalid, EnvAgentModel, err)
	}
	binary := os.Getenv(EnvAgentBinary)
	if strings.TrimSpace(binary) == "" {
		binary = "pi"
	}
	return AgentConfig{
		Target:        agent.Target{Provider: parsed.Provider, Model: parsed.Model},
		Binary:        binary,
		FxBinary:      FxBinaryName,
		Language:      domain.LanguageChinese,
		FirstResponse: pi.DefaultFirstResponse,
		ContextRunes:  AgentContextRunes,
	}, nil
}

// Runners builds one transport per execution adapter. A binary that is missing fails its own task when it runs,
// never at startup.
func (c AgentConfig) Runners(workRoot string) (map[domain.AgentID]agent.Runner, error) {
	piTransport, err := pi.New(pi.Config{
		Binary:        c.Binary,
		WorkRoot:      workRoot,
		Target:        c.Target,
		FirstResponse: c.FirstResponse,
		Timeout:       domain.MaxTaskBudget(),
	})
	if err != nil {
		return nil, err
	}
	fxTransport, err := acp.New(acp.Config{
		Binary:        c.FxBinary,
		WorkRoot:      workRoot,
		Target:        c.Target,
		FirstResponse: c.FirstResponse,
		Timeout:       domain.MaxTaskBudget(),
	})
	if err != nil {
		return nil, err
	}
	return map[domain.AgentID]agent.Runner{
		domain.AgentPi: piTransport,
		domain.AgentFx: fxTransport,
	}, nil
}

type AgentSettings struct {
	Acknowledged bool
	Provider     string
	Defaults     domain.AgentDefaults
}

func (r *Reader) AgentSettings(ctx context.Context) (AgentSettings, error) {
	settings := AgentSettings{
		Provider: r.agentCfg.Target.Provider,
		Defaults: domain.DefaultAgentDefaults(),
	}
	value, found, err := r.store.GetSetting(ctx, SettingDisclosure)
	if err != nil {
		return AgentSettings{}, err
	}
	settings.Acknowledged = found && value == r.agentCfg.Target.Provider
	for kind, fallback := range map[domain.TaskKind]domain.AgentID{
		domain.TaskSummarize:         settings.Defaults.Summarize,
		domain.TaskChat:              settings.Defaults.Chat,
		domain.TaskDiscoverRelations: settings.Defaults.DiscoverRelations,
	} {
		stored, found, err := r.store.GetSetting(ctx, settingDefaultPre+string(kind))
		if err != nil {
			return AgentSettings{}, err
		}
		agentID := fallback
		if found && domain.AgentID(stored).Valid() {
			agentID = domain.AgentID(stored)
		}
		switch kind {
		case domain.TaskSummarize:
			settings.Defaults.Summarize = agentID
		case domain.TaskChat:
			settings.Defaults.Chat = agentID
		case domain.TaskDiscoverRelations:
			settings.Defaults.DiscoverRelations = agentID
		}
	}
	return settings, nil
}

func (r *Reader) AcknowledgeProvider(ctx context.Context, confirmed bool) (AgentSettings, error) {
	if !confirmed {
		return AgentSettings{}, fmt.Errorf("%w: provider disclosure needs explicit confirmation", domain.ErrInvalid)
	}
	if err := r.store.PutSetting(ctx, SettingDisclosure, r.agentCfg.Target.Provider, r.now()); err != nil {
		return AgentSettings{}, err
	}
	return r.AgentSettings(ctx)
}

func (r *Reader) SetDefaultAgent(ctx context.Context, kind string, agentID string) (AgentSettings, error) {
	taskKind := domain.TaskKind(kind)
	if !taskKind.Valid() {
		return AgentSettings{}, fmt.Errorf("%w: task kind %q", domain.ErrInvalid, kind)
	}
	id := domain.AgentID(agentID)
	if !id.Valid() {
		return AgentSettings{}, fmt.Errorf("%w: agent %q", domain.ErrInvalid, agentID)
	}
	if err := r.store.PutSetting(ctx, settingDefaultPre+string(taskKind), string(id), r.now()); err != nil {
		return AgentSettings{}, err
	}
	return r.AgentSettings(ctx)
}

func (r *Reader) ensureAgentAvailable(ctx context.Context, kind domain.TaskKind) (domain.AgentID, error) {
	settings, err := r.AgentSettings(ctx)
	if err != nil {
		return "", err
	}
	if !settings.Acknowledged {
		return "", agent.Errorf(agent.CodeProviderDisclosureNeeded,
			"confirm where Agent content is sent before the first run")
	}
	agentID := settings.Defaults.For(kind)
	if _, ok := r.agentRunners[agentID]; !ok {
		return "", agent.Errorf(agent.CodeUnsupportedAgent, "agent %q is not available", agentID)
	}
	return agentID, nil
}

func taskLanguage(value string, fallback domain.Language) (domain.Language, error) {
	if strings.TrimSpace(value) == "" {
		return fallback, nil
	}
	language := domain.Language(value)
	if !language.Valid() {
		return "", fmt.Errorf("%w: language %q", domain.ErrInvalid, value)
	}
	return language, nil
}

func idempotencyKey(payload any) (string, error) {
	data, err := json.Marshal(payload)
	if err != nil {
		return "", fmt.Errorf("reader: encode task request: %w", err)
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:]), nil
}

type TaskView struct {
	ID            domain.TaskID
	Kind          domain.TaskKind
	State         domain.TaskState
	AgentID       string
	Provider      string
	Model         string
	Language      domain.Language
	Runtime       domain.RuntimeIdentity
	FirstResultMS int64
	// StreamText is the decoded Chat answer streamed so far, only on the
	// active task in AgentState.
	StreamText     string
	ErrorCode      string
	ErrorMessage   string
	ResultResource domain.ResourceID
	StartedAt      *time.Time
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

func TaskFrom(task domain.AgentTask) TaskView {
	return TaskView{
		ID:             task.ID,
		Kind:           task.Kind,
		State:          task.State,
		AgentID:        task.AgentID,
		Provider:       task.Provider,
		Model:          task.Model,
		Language:       domain.Language(task.Language),
		Runtime:        task.Runtime,
		FirstResultMS:  task.FirstResultMS,
		ErrorCode:      task.ErrorCode,
		ErrorMessage:   task.ErrorMessage,
		ResultResource: task.ResultResource,
		StartedAt:      task.StartedAt,
		CreatedAt:      task.CreatedAt,
		UpdatedAt:      task.UpdatedAt,
	}
}

type SummaryView struct {
	Resource      domain.ResourceID
	ContentID     domain.ContentID
	TaskID        domain.TaskID
	Version       int
	Claims        []domain.Claim
	AgentID       string
	ModelID       string
	Language      domain.Language
	Partial       bool
	Coverage      string
	CreatedAt     time.Time
	TotalVersions int
}

type AgentState struct {
	Settings AgentSettings
	Summary  *SummaryView
	Chat     []domain.ChatMessage
	Tasks    []TaskView
	Active   *TaskView
	// ContextPartial says a Chat on this item sees only part of it. Chat rows
	// do not store coverage, so it is derived from the same block selection
	// the prompt uses.
	ContextPartial  bool
	ContextCoverage string
}

func (r *Reader) AgentState(ctx context.Context, contentID domain.ContentID) (AgentState, error) {
	if contentID == "" {
		return AgentState{}, fmt.Errorf("%w: item is empty", domain.ErrInvalid)
	}
	settings, err := r.AgentSettings(ctx)
	if err != nil {
		return AgentState{}, err
	}
	state := AgentState{Settings: settings}
	view, err := r.GetItem(ctx, contentID)
	if err != nil {
		return AgentState{}, err
	}
	if view.Readable != nil {
		runes, err := r.normalizedRunes(ctx, *view.Readable)
		if err != nil {
			return AgentState{}, err
		}
		blocks, total, err := r.contextBlocks(ctx, *view.Readable, runes)
		if err != nil {
			return AgentState{}, err
		}
		state.ContextPartial, state.ContextCoverage = coverageOf(len(blocks), total)
	}
	summary, found, err := r.store.LatestSummary(ctx, contentID)
	if err != nil {
		return AgentState{}, err
	}
	if found {
		view, err := r.summaryView(ctx, summary)
		if err != nil {
			return AgentState{}, err
		}
		state.Summary = &view
	}
	chat, err := r.store.ListChatMessages(ctx, contentID, store.Page{Size: AgentChatPageSize})
	if err != nil {
		return AgentState{}, err
	}
	state.Chat = make([]domain.ChatMessage, 0, len(chat.Messages))
	for _, message := range chat.Messages {
		message.Citations = chat.Citations[message.ID]
		state.Chat = append(state.Chat, message)
	}
	tasks, err := r.store.ListContentTasks(ctx, contentID, AgentTaskListLimit)
	if err != nil {
		return AgentState{}, err
	}
	state.Tasks = make([]TaskView, 0, len(tasks))
	for _, task := range tasks {
		view := TaskFrom(task)
		state.Tasks = append(state.Tasks, view)
		if task.State.Active() && state.Active == nil {
			active := view
			active.StreamText = r.streamText(task.ID)
			state.Active = &active
		}
	}
	return state, nil
}

func (r *Reader) summaryView(ctx context.Context, summary domain.Summary) (SummaryView, error) {
	claims, err := r.store.ListSummaryClaims(ctx, summary.Resource, store.Page{Size: store.MaxPageSize})
	if err != nil {
		return SummaryView{}, err
	}
	out := SummaryView{
		Resource:      summary.Resource,
		ContentID:     summary.ContentID,
		TaskID:        summary.TaskID,
		Version:       summary.Version,
		AgentID:       summary.AgentID,
		ModelID:       summary.ModelID,
		Language:      domain.Language(summary.Language),
		Partial:       summary.Partial,
		Coverage:      summary.Coverage,
		CreatedAt:     summary.CreatedAt,
		TotalVersions: summary.Version,
		Claims:        make([]domain.Claim, 0, len(claims.Claims)),
	}
	for ordinal, claim := range claims.Claims {
		citations, err := r.store.ListSummaryCitations(ctx, summary.Resource, ordinal, store.Page{Size: store.MaxPageSize})
		if err != nil {
			return SummaryView{}, err
		}
		out.Claims = append(out.Claims, domain.Claim{Text: claim.Text, Citations: citations.Citations})
	}
	return out, nil
}

func (r *Reader) SubmitSummary(ctx context.Context, contentID domain.ContentID, regenerate bool, language string) (TaskView, error) {
	agentID, err := r.ensureAgentAvailable(ctx, domain.TaskSummarize)
	if err != nil {
		return TaskView{}, err
	}
	lang, err := taskLanguage(language, r.agentCfg.Language)
	if err != nil {
		return TaskView{}, err
	}
	view, err := r.GetItem(ctx, contentID)
	if err != nil {
		return TaskView{}, err
	}
	if view.Readable == nil {
		return TaskView{}, fmt.Errorf("%w: the item has no readable text yet", domain.ErrInvalid)
	}
	key, err := idempotencyKey(struct {
		Kind     domain.TaskKind
		Agent    domain.AgentID
		Provider string
		Model    string
		Language domain.Language
		Content  domain.ContentID
		Version  domain.VersionID
	}{
		Kind: domain.TaskSummarize, Agent: agentID,
		Provider: r.agentCfg.Target.Provider, Model: r.agentCfg.Target.Model,
		Language: lang, Content: contentID, Version: view.Readable.ID,
	})
	if err != nil {
		return TaskView{}, err
	}
	req := domain.TaskRequest{
		Kind:           domain.TaskSummarize,
		AgentID:        string(agentID),
		Provider:       r.agentCfg.Target.Provider,
		Model:          r.agentCfg.Target.Model,
		Language:       string(lang),
		IdempotencyKey: "summary:" + key,
		ContentID:      contentID,
	}
	var submission domain.TaskSubmission
	if regenerate {
		submission, err = r.store.RegenerateTask(ctx, req, r.now())
	} else {
		submission, err = r.store.SubmitTask(ctx, req, r.now())
	}
	if err != nil {
		return TaskView{}, err
	}
	if !submission.Reused && submission.Task.State.Active() {
		r.signalAgentWork()
	}
	return TaskFrom(submission.Task), nil
}

type ChatInput struct {
	Question string
	BlockID  domain.BlockID
	Quote    string
	Start    int
	End      int
}

func (r *Reader) SubmitChat(ctx context.Context, contentID domain.ContentID, input ChatInput, language string) (TaskView, error) {
	agentID, err := r.ensureAgentAvailable(ctx, domain.TaskChat)
	if err != nil {
		return TaskView{}, err
	}
	lang, err := taskLanguage(language, r.agentCfg.Language)
	if err != nil {
		return TaskView{}, err
	}
	question := strings.TrimSpace(input.Question)
	if question == "" {
		return TaskView{}, fmt.Errorf("%w: ask a question first", domain.ErrInvalid)
	}
	if len([]rune(question)) > agent.MaxQuestionRunes {
		return TaskView{}, fmt.Errorf("%w: the question is too long", domain.ErrInvalid)
	}
	view, err := r.GetItem(ctx, contentID)
	if err != nil {
		return TaskView{}, err
	}
	if view.Readable == nil {
		return TaskView{}, fmt.Errorf("%w: the item has no readable text yet", domain.ErrInvalid)
	}
	if input.BlockID != "" {
		if err := r.checkSelection(ctx, view, input); err != nil {
			return TaskView{}, err
		}
	}
	key, err := idempotencyKey(struct {
		Kind     domain.TaskKind
		Agent    domain.AgentID
		Provider string
		Model    string
		Language domain.Language
		Content  domain.ContentID
		Version  domain.VersionID
		Question string
		Block    domain.BlockID
		Quote    string
		Start    int
		End      int
	}{
		Kind: domain.TaskChat, Agent: agentID,
		Provider: r.agentCfg.Target.Provider, Model: r.agentCfg.Target.Model,
		Language: lang, Content: contentID, Version: view.Readable.ID,
		Question: question, Block: input.BlockID, Quote: input.Quote, Start: input.Start, End: input.End,
	})
	if err != nil {
		return TaskView{}, err
	}
	req := domain.TaskRequest{
		Kind:           domain.TaskChat,
		AgentID:        string(agentID),
		Provider:       r.agentCfg.Target.Provider,
		Model:          r.agentCfg.Target.Model,
		Language:       string(lang),
		IdempotencyKey: "chat:" + key,
		ContentID:      contentID,
	}
	taskInput := domain.TaskInput{
		Question:         question,
		SelectionBlockID: input.BlockID,
		SelectionQuote:   input.Quote,
		SelectionStart:   input.Start,
		SelectionEnd:     input.End,
	}
	submission, err := r.store.SubmitChatTask(ctx, req, taskInput, domain.NewMessageID(), r.now())
	if err != nil {
		return TaskView{}, err
	}
	if !submission.Reused && submission.Task.State.Active() {
		r.signalAgentWork()
	}
	return TaskFrom(submission.Task), nil
}

func (r *Reader) checkSelection(ctx context.Context, view ItemView, input ChatInput) error {
	if input.Quote == "" || input.End <= input.Start {
		return fmt.Errorf("%w: the selection has no text", domain.ErrInvalid)
	}
	block, err := r.store.GetBlock(ctx, input.BlockID)
	if err != nil {
		return err
	}
	if block.VersionID != view.Readable.ID || block.ContentID != view.Item.ID {
		return fmt.Errorf("%w: the selection is from another version", domain.ErrInvalid)
	}
	text, err := r.blockText(ctx, *view.Readable, block)
	if err != nil {
		return err
	}
	if input.Start < block.StartChar || input.End > block.EndChar {
		return fmt.Errorf("%w: the selection is outside its block", domain.ErrInvalid)
	}
	local := []rune(text)
	start := input.Start - block.StartChar
	end := input.End - block.StartChar
	if start < 0 || end > len(local) || string(local[start:end]) != input.Quote {
		return fmt.Errorf("%w: the selection text no longer matches the source", domain.ErrInvalid)
	}
	return nil
}

func (r *Reader) CancelAgentTask(ctx context.Context, taskID domain.TaskID) (TaskView, error) {
	task, err := r.store.GetTask(ctx, taskID)
	if err != nil {
		return TaskView{}, err
	}
	switch task.State {
	case domain.TaskQueued:
		updated, err := r.store.CancelTask(ctx, taskID, r.now())
		if err != nil {
			return TaskView{}, err
		}
		return TaskFrom(updated), nil
	case domain.TaskRunning:
		r.agentMu.Lock()
		cancel := r.agentCancels[taskID]
		r.agentMu.Unlock()
		if cancel != nil {
			cancel()
		}
		return TaskFrom(task), nil
	default:
		return TaskFrom(task), nil
	}
}

func (r *Reader) SaveSummaryToNote(ctx context.Context, summaryResource domain.ResourceID, confirmed bool) (NoteView, error) {
	if err := domain.SummarySaveAllowed(confirmed); err != nil {
		return NoteView{}, err
	}
	summary, err := r.store.GetSummary(ctx, summaryResource)
	if err != nil {
		return NoteView{}, err
	}
	view, err := r.summaryView(ctx, summary)
	if err != nil {
		return NoteView{}, err
	}
	title, markdown := summaryNoteText(view)
	note, err := r.store.CreateNote(ctx, store.CreateNoteInput{
		ContentID:       summary.ContentID,
		Title:           title,
		Markdown:        markdown,
		Origin:          domain.OriginHuman,
		TaskID:          summary.TaskID,
		FromAgentOutput: true,
		Confirmed:       true,
		Now:             r.now(),
	})
	if err != nil {
		return NoteView{}, err
	}
	return NoteView{Note: note}, nil
}

func (r *Reader) SaveChatToNote(ctx context.Context, messageID string, confirmed bool) (NoteView, error) {
	if err := domain.SummarySaveAllowed(confirmed); err != nil {
		return NoteView{}, err
	}
	message, err := r.store.GetChatMessage(ctx, messageID)
	if err != nil {
		return NoteView{}, err
	}
	if message.Role != domain.ChatAssistant {
		return NoteView{}, fmt.Errorf("%w: only an Agent reply can be saved", domain.ErrInvalid)
	}
	view, err := r.GetItem(ctx, message.ContentID)
	if err != nil {
		return NoteView{}, err
	}
	title := "Chat answer"
	if view.Item.Title != "" {
		title = "Chat answer on " + view.Item.Title
	}
	markdown := chatNoteText(message, view.Item.Title)
	note, err := r.store.CreateNote(ctx, store.CreateNoteInput{
		ContentID:       message.ContentID,
		Title:           title,
		Markdown:        markdown,
		Origin:          domain.OriginHuman,
		TaskID:          message.TaskID,
		FromAgentOutput: true,
		Confirmed:       true,
		Now:             r.now(),
	})
	if err != nil {
		return NoteView{}, err
	}
	return NoteView{Note: note}, nil
}

func summaryNoteText(summary SummaryView) (string, string) {
	title := fmt.Sprintf("Summary v%d", summary.Version)
	var markdown strings.Builder
	markdown.WriteString("## " + title + "\n\n")
	for _, claim := range summary.Claims {
		markdown.WriteString(claim.Text + "\n\n")
		for _, citation := range claim.Citations {
			markdown.WriteString("> " + citation.Quote + "\n")
			if citation.Page > 0 {
				markdown.WriteString(fmt.Sprintf(">\n> Page %d\n", citation.Page))
			}
			markdown.WriteString("\n")
		}
	}
	markdown.WriteString(fmt.Sprintf("Generated by %s · %s", summary.AgentID, summary.ModelID))
	if summary.Partial && summary.Coverage != "" {
		markdown.WriteString("\n\n" + summary.Coverage)
	}
	return title, markdown.String()
}

func chatNoteText(message domain.ChatMessage, itemTitle string) string {
	var markdown strings.Builder
	markdown.WriteString(message.Text + "\n\n")
	for _, citation := range message.Citations {
		markdown.WriteString("> " + citation.Quote + "\n")
		if citation.Page > 0 {
			markdown.WriteString(fmt.Sprintf(">\n> Page %d\n", citation.Page))
		}
		markdown.WriteString("\n")
	}
	markdown.WriteString(fmt.Sprintf("Generated by %s · %s", message.AgentID, message.ModelID))
	if itemTitle != "" {
		markdown.WriteString("\n\nFrom " + itemTitle)
	}
	return markdown.String()
}
