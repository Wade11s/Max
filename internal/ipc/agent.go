package ipc

import (
	"context"
	"strings"
	"sync"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/domain"
)

type AgentBackend interface {
	AgentState(context.Context, domain.ContentID) (app.AgentState, error)
	SubmitSummary(context.Context, domain.ContentID, bool, string) (app.TaskView, error)
	SubmitChat(context.Context, domain.ContentID, app.ChatInput, string) (app.TaskView, error)
	SubmitRelationTask(context.Context, domain.ContentID, string) (app.TaskView, error)
	CancelAgentTask(context.Context, domain.TaskID) (app.TaskView, error)
	AcknowledgeProvider(context.Context, bool) (app.AgentSettings, error)
	SetDefaultAgent(context.Context, string, string) (app.AgentSettings, error)
	SaveSummaryToNote(context.Context, domain.ResourceID, bool) (app.NoteView, error)
	SaveChatToNote(context.Context, string, bool) (app.NoteView, error)
}

type AgentService struct {
	mu      sync.RWMutex
	backend AgentBackend
	initErr error
}

func NewAgentService() *AgentService { return &AgentService{} }

func ConfigureAgent(service *AgentService, backend AgentBackend, err error) {
	service.mu.Lock()
	defer service.mu.Unlock()
	service.backend = backend
	service.initErr = err
}

func (s *AgentService) use() (AgentBackend, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.initErr != nil {
		return nil, codeError("startup_failed", s.initErr.Error())
	}
	if s.backend == nil {
		return nil, codeError("not_ready", "the reader is still opening its data")
	}
	return s.backend, nil
}

type AgentCitation struct {
	VersionID string `json:"versionId"`
	BlockID   string `json:"blockId"`
	Quote     string `json:"quote"`
	Start     int    `json:"startChar"`
	End       int    `json:"endChar"`
	Page      int    `json:"page,omitempty"`
}

type AgentClaim struct {
	Text      string          `json:"text"`
	Citations []AgentCitation `json:"citations"`
}

type AgentTask struct {
	ID              string `json:"id"`
	Kind            string `json:"kind"`
	State           string `json:"state"`
	AgentID         string `json:"agentId"`
	Provider        string `json:"provider"`
	Model           string `json:"model"`
	Language        string `json:"language"`
	RuntimeProvider string `json:"runtimeProvider,omitempty"`
	RuntimeModel    string `json:"runtimeModel,omitempty"`
	RuntimeResponse string `json:"runtimeResponseModel,omitempty"`
	FirstResultMS   int64  `json:"firstResultMs,omitempty"`
	StreamText      string `json:"streamText,omitempty"`
	ErrorCode       string `json:"errorCode,omitempty"`
	ErrorMessage    string `json:"errorMessage,omitempty"`
	ResultResource  string `json:"resultResource,omitempty"`
	StartedAt       string `json:"startedAt,omitempty"`
	CreatedAt       string `json:"createdAt"`
	UpdatedAt       string `json:"updatedAt"`
}

type AgentSummary struct {
	Resource  string       `json:"resource"`
	ContentID string       `json:"contentId"`
	TaskID    string       `json:"taskId"`
	Version   int          `json:"version"`
	Claims    []AgentClaim `json:"claims"`
	AgentID   string       `json:"agentId"`
	ModelID   string       `json:"modelId"`
	Language  string       `json:"language"`
	Partial   bool         `json:"partial"`
	Coverage  string       `json:"coverage,omitempty"`
	CreatedAt string       `json:"createdAt"`
}

type AgentChatMessage struct {
	ID        string          `json:"id"`
	TaskID    string          `json:"taskId"`
	Role      string          `json:"role"`
	Text      string          `json:"text"`
	AgentID   string          `json:"agentId,omitempty"`
	ModelID   string          `json:"modelId,omitempty"`
	Language  string          `json:"language,omitempty"`
	Citations []AgentCitation `json:"citations"`
	CreatedAt string          `json:"createdAt"`
}

type AgentSettings struct {
	Acknowledged     bool   `json:"acknowledged"`
	Provider         string `json:"provider"`
	DefaultSummarize string `json:"defaultSummarize"`
	DefaultChat      string `json:"defaultChat"`
	DefaultRelations string `json:"defaultRelations"`
}

type AgentState struct {
	Settings AgentSettings      `json:"settings"`
	Summary  *AgentSummary      `json:"summary"`
	Chat     []AgentChatMessage `json:"chat"`
	Tasks    []AgentTask        `json:"tasks"`
	Active   *AgentTask         `json:"active"`
	// ContextPartial says Chat on this item sees only part of it.
	ContextPartial  bool   `json:"contextPartial"`
	ContextCoverage string `json:"contextCoverage,omitempty"`
}

func (s *AgentService) State(ctx context.Context, contentID string) (AgentState, error) {
	backend, err := s.use()
	if err != nil {
		return AgentState{}, err
	}
	id, err := validateID(contentID)
	if err != nil {
		return AgentState{}, err
	}
	state, err := backend.AgentState(ctx, id)
	if err != nil {
		return AgentState{}, mapAgentError(err)
	}
	return agentStateDTO(state), nil
}

func (s *AgentService) SubmitSummary(ctx context.Context, contentID string, regenerate bool, language string) (AgentTask, error) {
	backend, err := s.use()
	if err != nil {
		return AgentTask{}, err
	}
	id, err := validateID(contentID)
	if err != nil {
		return AgentTask{}, err
	}
	task, err := backend.SubmitSummary(ctx, id, regenerate, language)
	if err != nil {
		return AgentTask{}, mapAgentError(err)
	}
	return agentTaskDTO(task), nil
}

func (s *AgentService) SubmitChat(ctx context.Context, contentID, question, blockID, quote string, start, end int, language string) (AgentTask, error) {
	backend, err := s.use()
	if err != nil {
		return AgentTask{}, err
	}
	id, err := validateID(contentID)
	if err != nil {
		return AgentTask{}, err
	}
	if len([]rune(question)) > agent.MaxQuestionRunes {
		return AgentTask{}, codeError("invalid_request", "the question is too long")
	}
	input := app.ChatInput{Question: question, Quote: quote, Start: start, End: end}
	if strings.TrimSpace(blockID) != "" {
		if len(blockID) > 64 || strings.ContainsAny(blockID, " \t\n\r") {
			return AgentTask{}, codeError("invalid_request", "the block id is invalid")
		}
		input.BlockID = domain.BlockID(blockID)
	}
	task, err := backend.SubmitChat(ctx, id, input, language)
	if err != nil {
		return AgentTask{}, mapAgentError(err)
	}
	return agentTaskDTO(task), nil
}

func (s *AgentService) SubmitRelations(ctx context.Context, contentID, language string) (AgentTask, error) {
	backend, err := s.use()
	if err != nil {
		return AgentTask{}, err
	}
	id, err := validateID(contentID)
	if err != nil {
		return AgentTask{}, err
	}
	task, err := backend.SubmitRelationTask(ctx, id, language)
	if err != nil {
		return AgentTask{}, mapAgentError(err)
	}
	return agentTaskDTO(task), nil
}

func (s *AgentService) CancelTask(ctx context.Context, taskID string) (AgentTask, error) {
	backend, err := s.use()
	if err != nil {
		return AgentTask{}, err
	}
	id := domain.TaskID(strings.TrimSpace(taskID))
	if id == "" || len(taskID) > 64 || strings.ContainsAny(taskID, " \t\n\r") {
		return AgentTask{}, codeError("invalid_request", "a task id is required")
	}
	task, err := backend.CancelAgentTask(ctx, id)
	if err != nil {
		return AgentTask{}, mapAgentError(err)
	}
	return agentTaskDTO(task), nil
}

func (s *AgentService) AcknowledgeProvider(ctx context.Context, confirmed bool) (AgentSettings, error) {
	backend, err := s.use()
	if err != nil {
		return AgentSettings{}, err
	}
	settings, err := backend.AcknowledgeProvider(ctx, confirmed)
	if err != nil {
		return AgentSettings{}, mapAgentError(err)
	}
	return agentSettingsDTO(settings), nil
}

func (s *AgentService) SetDefaultAgent(ctx context.Context, kind, agentID string) (AgentSettings, error) {
	backend, err := s.use()
	if err != nil {
		return AgentSettings{}, err
	}
	settings, err := backend.SetDefaultAgent(ctx, kind, agentID)
	if err != nil {
		return AgentSettings{}, mapAgentError(err)
	}
	return agentSettingsDTO(settings), nil
}

func (s *AgentService) SaveSummaryNote(ctx context.Context, summaryResource string, confirmed bool) (Note, error) {
	backend, err := s.use()
	if err != nil {
		return Note{}, err
	}
	resource := domain.ResourceID(strings.TrimSpace(summaryResource))
	if resource == "" || len(summaryResource) > 64 {
		return Note{}, codeError("invalid_request", "a summary id is required")
	}
	view, err := backend.SaveSummaryToNote(ctx, resource, confirmed)
	if err != nil {
		return Note{}, mapAgentError(err)
	}
	return noteDTO(view.Note), nil
}

func (s *AgentService) SaveChatNote(ctx context.Context, messageID string, confirmed bool) (Note, error) {
	backend, err := s.use()
	if err != nil {
		return Note{}, err
	}
	id := strings.TrimSpace(messageID)
	if id == "" || len(id) > 64 {
		return Note{}, codeError("invalid_request", "a message id is required")
	}
	view, err := backend.SaveChatToNote(ctx, id, confirmed)
	if err != nil {
		return Note{}, mapAgentError(err)
	}
	return noteDTO(view.Note), nil
}

func mapAgentError(err error) error {
	if code, ok := agent.TaskCode(err); ok {
		return codeError(string(code), agent.UserMessage(err))
	}
	return mapError(err)
}

func agentTaskDTO(task app.TaskView) AgentTask {
	out := AgentTask{
		ID:              string(task.ID),
		Kind:            string(task.Kind),
		State:           string(task.State),
		AgentID:         task.AgentID,
		Provider:        task.Provider,
		Model:           task.Model,
		Language:        string(task.Language),
		RuntimeProvider: task.Runtime.Provider,
		RuntimeModel:    task.Runtime.Model,
		RuntimeResponse: task.Runtime.ResponseModel,
		FirstResultMS:   task.FirstResultMS,
		StreamText:      task.StreamText,
		ErrorCode:       task.ErrorCode,
		ErrorMessage:    task.ErrorMessage,
		ResultResource:  string(task.ResultResource),
		CreatedAt:       formatTime(task.CreatedAt),
		UpdatedAt:       formatTime(task.UpdatedAt),
	}
	if task.StartedAt != nil {
		out.StartedAt = formatTime(*task.StartedAt)
	}
	return out
}

func agentCitationDTO(citation domain.Citation) AgentCitation {
	return AgentCitation{
		VersionID: string(citation.VersionID),
		BlockID:   string(citation.BlockID),
		Quote:     citation.Quote,
		Start:     citation.StartChar,
		End:       citation.EndChar,
		Page:      citation.Page,
	}
}

func agentSettingsDTO(settings app.AgentSettings) AgentSettings {
	return AgentSettings{
		Acknowledged:     settings.Acknowledged,
		Provider:         settings.Provider,
		DefaultSummarize: string(settings.Defaults.Summarize),
		DefaultChat:      string(settings.Defaults.Chat),
		DefaultRelations: string(settings.Defaults.DiscoverRelations),
	}
}

func agentStateDTO(state app.AgentState) AgentState {
	out := AgentState{
		Settings:        agentSettingsDTO(state.Settings),
		Chat:            make([]AgentChatMessage, 0, len(state.Chat)),
		Tasks:           make([]AgentTask, 0, len(state.Tasks)),
		ContextPartial:  state.ContextPartial,
		ContextCoverage: state.ContextCoverage,
	}
	if state.Summary != nil {
		summary := AgentSummary{
			Resource:  string(state.Summary.Resource),
			ContentID: string(state.Summary.ContentID),
			TaskID:    string(state.Summary.TaskID),
			Version:   state.Summary.Version,
			Claims:    make([]AgentClaim, 0, len(state.Summary.Claims)),
			AgentID:   state.Summary.AgentID,
			ModelID:   state.Summary.ModelID,
			Language:  string(state.Summary.Language),
			Partial:   state.Summary.Partial,
			Coverage:  state.Summary.Coverage,
			CreatedAt: formatTime(state.Summary.CreatedAt),
		}
		for _, claim := range state.Summary.Claims {
			item := AgentClaim{Text: claim.Text, Citations: make([]AgentCitation, 0, len(claim.Citations))}
			for _, citation := range claim.Citations {
				item.Citations = append(item.Citations, agentCitationDTO(citation))
			}
			summary.Claims = append(summary.Claims, item)
		}
		out.Summary = &summary
	}
	for _, message := range state.Chat {
		dto := AgentChatMessage{
			ID:        message.ID,
			TaskID:    string(message.TaskID),
			Role:      string(message.Role),
			Text:      message.Text,
			AgentID:   message.AgentID,
			ModelID:   message.ModelID,
			Language:  string(message.Language),
			Citations: make([]AgentCitation, 0, len(message.Citations)),
			CreatedAt: formatTime(message.CreatedAt),
		}
		for _, citation := range message.Citations {
			dto.Citations = append(dto.Citations, agentCitationDTO(citation))
		}
		out.Chat = append(out.Chat, dto)
	}
	for _, task := range state.Tasks {
		out.Tasks = append(out.Tasks, agentTaskDTO(task))
	}
	if state.Active != nil {
		active := agentTaskDTO(*state.Active)
		out.Active = &active
	}
	return out
}
