package acp

import (
	"context"
	"strings"
	"sync"
	"time"

	"github.com/coder/acp-go-sdk"

	"github.com/Wade11s/Max/internal/agent"
)

// client answers ACP requests from fx. It advertises no filesystem, terminal,
// or elicitation capability and records a task failure for every such request
// instead of granting it.
type client struct {
	sink agent.Sink

	mu          sync.Mutex
	text        strings.Builder
	sawText     bool
	prompted    time.Time
	firstResult time.Duration
	failure     error
}

var _ acp.Client = (*client)(nil)

func newClient(sink agent.Sink) *client {
	if sink == nil {
		sink = agent.SinkFunc(func(agent.Event) {})
	}
	return &client{sink: sink}
}

func (c *client) startPrompt(now time.Time) {
	c.mu.Lock()
	c.prompted = now
	c.mu.Unlock()
}

func (c *client) result() (string, time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.text.String(), c.firstResult
}

func (c *client) failureOf() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.failure
}

func (c *client) fail(err error) {
	c.mu.Lock()
	if c.failure == nil {
		c.failure = err
	}
	c.mu.Unlock()
}

func (c *client) appendText(text string) {
	c.mu.Lock()
	c.text.WriteString(text)
	first := !c.sawText && agent.HasEnvelope(c.text.String())
	var elapsed time.Duration
	if first {
		c.sawText = true
		c.firstResult = time.Since(c.prompted)
		elapsed = c.firstResult
	}
	c.mu.Unlock()
	if first {
		c.sink.Emit(agent.Event{Kind: agent.EventFirstText, Text: text, Elapsed: elapsed})
	}
	c.sink.Emit(agent.Event{Kind: agent.EventTextDelta, Text: text})
}

// SessionUpdate keeps answer text and fails closed on anything that would
// carry an action. Reasoning and session bookkeeping are not answer text.
func (c *client) SessionUpdate(_ context.Context, params acp.SessionNotification) error {
	update := params.Update
	switch {
	case update.AgentMessageChunk != nil:
		block := update.AgentMessageChunk.Content
		if block.Text == nil {
			c.fail(agent.Errorf(agent.CodeProtocol, "fx streamed content that is not text"))
			return nil
		}
		c.appendText(block.Text.Text)
	case update.AgentThoughtChunk != nil:
	case update.UserMessageChunk != nil:
	case update.AvailableCommandsUpdate != nil:
	case update.SessionInfoUpdate != nil:
	case update.UsageUpdate != nil:
	case update.CurrentModeUpdate != nil:
	case update.ConfigOptionUpdate != nil:
	case update.ToolCall != nil, update.ToolCallUpdate != nil:
		c.fail(agent.Errorf(agent.CodeProtocol, "fx tried to use a tool"))
	default:
		c.fail(agent.Errorf(agent.CodeProtocol, "fx streamed an unsupported session update"))
	}
	return nil
}

// RequestPermission refuses every request. It selects no option, so no
// permission is ever granted, and the attempt fails.
func (c *client) RequestPermission(_ context.Context, _ acp.RequestPermissionRequest) (acp.RequestPermissionResponse, error) {
	c.fail(agent.Errorf(agent.CodeProtocol, "fx asked for a permission this reader never grants"))
	return acp.RequestPermissionResponse{
		Outcome: acp.RequestPermissionOutcome{
			Cancelled: &acp.RequestPermissionOutcomeCancelled{Outcome: "cancelled"},
		},
	}, nil
}

func (c *client) CreateElicitation(_ context.Context, _ acp.CreateElicitationRequest) (acp.CreateElicitationResponse, error) {
	c.fail(agent.Errorf(agent.CodeProtocol, "fx asked for user input this reader never provides"))
	return acp.CreateElicitationResponse{
		Decline: &acp.CreateElicitationDecline{Action: "decline"},
	}, nil
}

func (c *client) CompleteElicitation(_ context.Context, _ acp.CompleteElicitationNotification) error {
	return nil
}

func (c *client) ReadTextFile(_ context.Context, _ acp.ReadTextFileRequest) (acp.ReadTextFileResponse, error) {
	c.fail(agent.Errorf(agent.CodeProtocol, "fx tried to read a file"))
	return acp.ReadTextFileResponse{}, agent.Errorf(agent.CodeProtocol, "this reader advertises no file access")
}

func (c *client) WriteTextFile(_ context.Context, _ acp.WriteTextFileRequest) (acp.WriteTextFileResponse, error) {
	c.fail(agent.Errorf(agent.CodeProtocol, "fx tried to write a file"))
	return acp.WriteTextFileResponse{}, agent.Errorf(agent.CodeProtocol, "this reader advertises no file access")
}

func (c *client) CreateTerminal(_ context.Context, _ acp.CreateTerminalRequest) (acp.CreateTerminalResponse, error) {
	c.fail(agent.Errorf(agent.CodeProtocol, "fx tried to start a terminal command"))
	return acp.CreateTerminalResponse{}, agent.Errorf(agent.CodeProtocol, "this reader advertises no terminal")
}

func (c *client) KillTerminal(_ context.Context, _ acp.KillTerminalRequest) (acp.KillTerminalResponse, error) {
	return acp.KillTerminalResponse{}, agent.Errorf(agent.CodeProtocol, "this reader advertises no terminal")
}

func (c *client) TerminalOutput(_ context.Context, _ acp.TerminalOutputRequest) (acp.TerminalOutputResponse, error) {
	return acp.TerminalOutputResponse{}, agent.Errorf(agent.CodeProtocol, "this reader advertises no terminal")
}

func (c *client) ReleaseTerminal(_ context.Context, _ acp.ReleaseTerminalRequest) (acp.ReleaseTerminalResponse, error) {
	return acp.ReleaseTerminalResponse{}, agent.Errorf(agent.CodeProtocol, "this reader advertises no terminal")
}

func (c *client) WaitForTerminalExit(_ context.Context, _ acp.WaitForTerminalExitRequest) (acp.WaitForTerminalExitResponse, error) {
	return acp.WaitForTerminalExitResponse{}, agent.Errorf(agent.CodeProtocol, "this reader advertises no terminal")
}
