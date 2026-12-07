package pi

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Wade11s/Max/internal/agent"
)

// Isolation flags proven by the Pi RPC spike. No tools, no extensions, no
// session, no skills, no context files, and no approval prompts.
var isolationFlags = []string{
	"--mode", "rpc",
	"--no-session",
	"--no-tools",
	"--no-extensions",
	"--no-mcp",
	"--no-skills",
	"--no-prompt-templates",
	"--no-context-files",
	"--no-approve",
	"--thinking", "off",
}

type frame struct {
	Type    string          `json:"type"`
	ID      string          `json:"id"`
	Command string          `json:"command"`
	Success *bool           `json:"success"`
	Error   string          `json:"error"`
	Data    json.RawMessage `json:"data"`
	Message json.RawMessage `json:"message"`

	Aborted   *bool `json:"aborted"`
	WillRetry *bool `json:"willRetry"`

	AssistantMessageEvent *struct {
		Type  string `json:"type"`
		Delta string `json:"delta"`
	} `json:"assistantMessageEvent"`
}

type stateData struct {
	IsStreaming    bool              `json:"isStreaming"`
	IsCompacting   bool              `json:"isCompacting"`
	SessionFile    *string           `json:"sessionFile"`
	SessionID      string            `json:"sessionId"`
	MessageCount   int               `json:"messageCount"`
	Model          *modelData        `json:"model"`
	ThinkingLevel  string            `json:"thinkingLevel"`
	AutoCompaction bool              `json:"autoCompactionEnabled"`
	Sections       map[string]string `json:"sections"`
}

type modelData struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

type commandsData struct {
	Commands []json.RawMessage `json:"commands"`
}

type promptData struct {
	Disposition string `json:"disposition"`
}

type messageData struct {
	Role          string          `json:"role"`
	Content       json.RawMessage `json:"content"`
	StopReason    string          `json:"stopReason"`
	Provider      string          `json:"provider"`
	Model         string          `json:"model"`
	ResponseModel string          `json:"responseModel"`
	ErrorMessage  string          `json:"errorMessage"`
}

type contentBlock struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type session struct {
	spec   agent.RunSpec
	target agent.Target
	sink   agent.Sink

	out    io.Writer
	in     *bufio.Reader
	write  sync.Mutex
	nextID int

	started     time.Time
	prompted    time.Time
	firstResult time.Duration

	promptSent  bool
	promptAcked bool
	gotState    bool
	gotCommands bool
	streaming   bool
	abortSent   bool
	settled     bool

	assistant *messageData
	deltaSeen bool
	observed  agent.Target
}

type frameRead struct {
	line []byte
	err  error
}

func newSession(spec agent.RunSpec, sink agent.Sink, in io.Reader, out io.Writer) *session {
	if sink == nil {
		sink = agent.SinkFunc(func(agent.Event) {})
	}
	return &session{
		spec:    spec,
		target:  spec.Target(),
		sink:    sink,
		out:     out,
		in:      bufio.NewReaderSize(in, 64<<10),
		started: time.Now(),
	}
}

func (s *session) send(command map[string]any) error {
	s.write.Lock()
	defer s.write.Unlock()
	s.nextID++
	if _, ok := command["id"]; !ok {
		command["id"] = "req-" + strconv.Itoa(s.nextID)
	}
	data, err := json.Marshal(command)
	if err != nil {
		return agent.Errorf(agent.CodeProtocol, "cannot encode a command")
	}
	data = append(data, '\n')
	if _, err := s.out.Write(data); err != nil {
		return agent.Errorf(agent.CodeProtocol, "cannot write to the agent process")
	}
	return nil
}

// run drives the protocol until settlement, cancellation, or failure.
func (s *session) run(ctx context.Context) (agent.RawResult, error) {
	frames := make(chan frameRead, 64)
	go func() {
		defer close(frames)
		for {
			line, err := s.in.ReadBytes('\n')
			if len(line) > 0 {
				frames <- frameRead{line: line}
			}
			if err != nil {
				frames <- frameRead{err: err}
				return
			}
		}
	}()

	if err := s.send(map[string]any{"id": "state-1", "type": "get_state"}); err != nil {
		return agent.RawResult{}, err
	}
	firstDeadline := time.NewTimer(s.spec.FirstResponseTimeout)
	defer firstDeadline.Stop()
	firstResponse := firstDeadline.C
	totalDeadline := time.NewTimer(s.spec.Timeout)
	defer totalDeadline.Stop()

	for {
		select {
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return agent.RawResult{}, agent.Errorf(agent.CodeTimeout, "the task exceeded its time limit")
			}
			return s.abort(frames, agent.ErrCancelled)
		case <-totalDeadline.C:
			return agent.RawResult{}, agent.Errorf(agent.CodeTimeout, "the task exceeded its time limit")
		case <-firstResponse:
			return agent.RawResult{}, agent.Errorf(agent.CodeFirstResponseTimeout,
				"the agent did not answer its first command in time")
		case read, ok := <-frames:
			if !ok {
				return agent.RawResult{}, agent.Errorf(agent.CodeNoSettlement, "the agent process ended before settling")
			}
			if read.err != nil && len(read.line) == 0 {
				return agent.RawResult{}, agent.Errorf(agent.CodeNoSettlement, "the agent process ended before settling")
			}
			var record frame
			if err := json.Unmarshal(read.line, &record); err != nil {
				return agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent wrote a record that is not JSON")
			}
			select {
			case <-ctx.Done():
				if record.Type == "agent_settled" {
					return agent.RawResult{}, agent.ErrCancelled
				}
				return s.abort(frames, agent.ErrCancelled)
			default:
			}
			if record.Type == "response" && firstResponse != nil {
				firstDeadline.Stop()
				firstResponse = nil
			}
			done, result, err := s.handle(record)
			if err != nil {
				return agent.RawResult{}, err
			}
			if done {
				return result, nil
			}
		}
	}
}

func (s *session) abort(frames <-chan frameRead, reason error) (agent.RawResult, error) {
	if !s.promptSent || s.settled {
		return agent.RawResult{}, reason
	}
	if !s.abortSent {
		s.abortSent = true
		if err := s.send(map[string]any{"type": "abort"}); err != nil {
			return agent.RawResult{}, err
		}
	}
	deadline := time.NewTimer(10 * time.Second)
	defer deadline.Stop()
	for {
		select {
		case <-deadline.C:
			return agent.RawResult{}, agent.Errorf(agent.CodeTimeout, "the agent did not settle after abort")
		case read, ok := <-frames:
			if !ok {
				return agent.RawResult{}, agent.Errorf(agent.CodeNoSettlement, "the agent process ended before settling")
			}
			if read.err != nil && len(read.line) == 0 {
				return agent.RawResult{}, agent.Errorf(agent.CodeNoSettlement, "the agent process ended before settling")
			}
			var record frame
			if err := json.Unmarshal(read.line, &record); err != nil {
				return agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent wrote a record that is not JSON")
			}
			if record.Type == "agent_settled" {
				s.settled = true
				return agent.RawResult{}, reason
			}
			if record.Type == "response" && record.Command == "abort" {
				continue
			}
		}
	}
}

func (s *session) handle(record frame) (bool, agent.RawResult, error) {
	if record.Type == "response" {
		return s.handleResponse(record)
	}
	return s.handleEvent(record)
}

func (s *session) handleResponse(record frame) (bool, agent.RawResult, error) {
	if record.Success == nil {
		return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "a command response has no success flag")
	}
	if !*record.Success {
		return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent rejected a command")
	}
	switch record.Command {
	case "get_state":
		if s.gotState || s.promptSent {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent answered get_state out of order")
		}
		s.gotState = true
		var state stateData
		if err := json.Unmarshal(record.Data, &state); err != nil {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "get_state returned no readable state")
		}
		if state.SessionFile != nil {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent opened a session despite --no-session")
		}
		if state.IsStreaming || state.IsCompacting {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent was busy at startup")
		}
		if state.Model == nil {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeModelMismatch, "the agent reported no selected model")
		}
		if state.Model.Provider != s.target.Provider || state.Model.ID != s.target.Model {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeModelMismatch,
				"the agent selected %s/%s instead of the requested model", state.Model.Provider, state.Model.ID)
		}
		s.observed = agent.Target{Provider: state.Model.Provider, Model: state.Model.ID}
		s.sink.Emit(agent.Event{
			Kind:     agent.EventIdentity,
			Provider: s.observed.Provider,
			Model:    s.observed.Model,
		})
		if err := s.send(map[string]any{"id": "commands-1", "type": "get_commands"}); err != nil {
			return false, agent.RawResult{}, err
		}
		return false, agent.RawResult{}, nil
	case "get_commands":
		if s.gotCommands {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent answered get_commands twice")
		}
		s.gotCommands = true
		var commands commandsData
		if err := json.Unmarshal(record.Data, &commands); err != nil {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "get_commands returned no readable list")
		}
		if len(commands.Commands) != 0 {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent loaded commands while no extensions were allowed")
		}
		if err := s.sendPrompt(); err != nil {
			return false, agent.RawResult{}, err
		}
		return false, agent.RawResult{}, nil
	case "prompt":
		if s.promptAcked {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent accepted the prompt twice")
		}
		var data promptData
		if err := json.Unmarshal(record.Data, &data); err != nil || data.Disposition != "started" {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeUnsupportedDisposition,
				"the agent did not start the prompt")
		}
		s.promptAcked = true
		return false, agent.RawResult{}, nil
	case "abort":
		return false, agent.RawResult{}, nil
	default:
		return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent sent an unexpected response")
	}
}

func (s *session) sendPrompt() error {
	prompt, err := agent.BuildPrompt(s.spec)
	if err != nil {
		return err
	}
	s.prompted = time.Now()
	s.promptSent = true
	return s.send(map[string]any{"id": "prompt-1", "type": "prompt", "message": prompt})
}

func (s *session) handleEvent(record frame) (bool, agent.RawResult, error) {
	switch record.Type {
	case "agent_start", "turn_start", "queue_update", "auto_retry_start", "entry_appended":
		return false, agent.RawResult{}, nil
	case "auto_retry_end":
		if record.Success != nil && !*record.Success {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProviderFailed,
				"the provider failed and the automatic retry gave up")
		}
		return false, agent.RawResult{}, nil
	case "message_start":
		return false, agent.RawResult{}, nil
	case "message_update":
		if record.AssistantMessageEvent == nil {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "a message update has no assistant event")
		}
		switch record.AssistantMessageEvent.Type {
		case "text_delta":
			s.streaming = true
			if !s.deltaSeen {
				s.deltaSeen = true
				s.firstResult = time.Since(s.prompted)
				s.sink.Emit(agent.Event{Kind: agent.EventFirstText, Text: record.AssistantMessageEvent.Delta, Elapsed: s.firstResult})
			}
			s.sink.Emit(agent.Event{Kind: agent.EventTextDelta, Text: record.AssistantMessageEvent.Delta})
			return false, agent.RawResult{}, nil
		case "thinking_start", "thinking_delta", "thinking_end", "text_start", "text_end":
			return false, agent.RawResult{}, nil
		default:
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent streamed an unsupported content event")
		}
	case "message_end":
		var message messageData
		if err := json.Unmarshal(record.Message, &message); err != nil {
			return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "a message is not readable")
		}
		if message.Role == "assistant" {
			if err := s.acceptAssistant(message); err != nil {
				return false, agent.RawResult{}, err
			}
		}
		return false, agent.RawResult{}, nil
	case "turn_end":
		return false, agent.RawResult{}, nil
	case "agent_end":
		if record.WillRetry != nil && *record.WillRetry {
			return false, agent.RawResult{}, nil
		}
		return false, agent.RawResult{}, nil
	case "agent_settled":
		s.settled = true
		return s.finish(record)
	case "tool_execution_start", "tool_execution_update", "tool_execution_end":
		return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent tried to use a tool")
	case "compaction_start", "compaction_end", "session_info_changed", "thinking_level_changed",
		"extension_error", "extension_ui_request", "bash_execution_update":
		return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol,
			"the agent emitted an unsupported lifecycle event (%s)", record.Type)
	default:
		return false, agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "the agent emitted an unknown event %q", record.Type)
	}
}

func (s *session) acceptAssistant(message messageData) error {
	blocks, err := message.blocks()
	if err != nil {
		return err
	}
	for _, block := range blocks {
		switch block.Type {
		case "text", "thinking":
		case "toolCall", "tool_call":
			return agent.Errorf(agent.CodeProtocol, "the agent returned a tool call")
		default:
			return agent.Errorf(agent.CodeProtocol, "the agent returned an unsupported content block")
		}
	}
	if message.Provider == "" || message.Model == "" {
		return agent.Errorf(agent.CodeModelMismatch, "the assistant message does not name its provider and model")
	}
	if message.Provider != s.target.Provider || message.Model != s.target.Model {
		return agent.Errorf(agent.CodeModelMismatch,
			"the assistant answered with %s/%s instead of the requested model", message.Provider, message.Model)
	}
	s.assistant = &message
	return nil
}

func (s *session) finish(record frame) (bool, agent.RawResult, error) {
	if s.abortSent {
		return false, agent.RawResult{}, agent.ErrCancelled
	}
	if record.Aborted != nil && *record.Aborted {
		return false, agent.RawResult{}, agent.ErrCancelled
	}
	if s.assistant == nil {
		return false, agent.RawResult{}, agent.Errorf(agent.CodeNoSettlement, "the agent settled without an assistant message")
	}
	if s.assistant.StopReason == "aborted" {
		return false, agent.RawResult{}, agent.ErrCancelled
	}
	if s.assistant.StopReason != "stop" {
		return false, agent.RawResult{}, agent.Errorf(agent.CodeProviderFailed, "the model stopped before finishing")
	}
	text := assistantText(*s.assistant)
	if text == "" {
		return false, agent.RawResult{}, agent.Errorf(agent.CodeInvalidOutput, "the assistant message has no text")
	}
	return true, agent.RawResult{
		Text:          text,
		Provider:      s.assistant.Provider,
		Model:         s.assistant.Model,
		ResponseModel: s.assistant.ResponseModel,
		StopReason:    s.assistant.StopReason,
		FirstResult:   s.firstResult,
		Duration:      time.Since(s.started),
	}, nil
}

func assistantText(message messageData) string {
	blocks, err := message.blocks()
	if err != nil {
		return ""
	}
	var out string
	for _, block := range blocks {
		if block.Type == "text" {
			out += block.Text
		}
	}
	return out
}

func (m messageData) blocks() ([]contentBlock, error) {
	trimmed := strings.TrimSpace(string(m.Content))
	if trimmed == "" || trimmed == `""` || trimmed == "null" {
		return nil, nil
	}
	if strings.HasPrefix(trimmed, `"`) {
		var text string
		if err := json.Unmarshal(m.Content, &text); err != nil {
			return nil, agent.Errorf(agent.CodeProtocol, "a message content string is not readable")
		}
		return []contentBlock{{Type: "text", Text: text}}, nil
	}
	var blocks []contentBlock
	if err := json.Unmarshal(m.Content, &blocks); err != nil {
		return nil, agent.Errorf(agent.CodeProtocol, "a message is not readable")
	}
	return blocks, nil
}
