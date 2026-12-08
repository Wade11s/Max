package acp

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/coder/acp-go-sdk"

	"github.com/Wade11s/Max/internal/agent"
)

const (
	cancelGrace         = 10 * time.Second
	cancelNotifyTimeout = 2 * time.Second
)

type promptResult struct {
	response acp.PromptResponse
	err      error
}

type session struct {
	spec    agent.RunSpec
	target  agent.Target
	sink    agent.Sink
	client  *client
	conn    *acp.ClientSideConnection
	workDir string
	grace   time.Duration
	started time.Time
}

func newSession(spec agent.RunSpec, side *client, conn *acp.ClientSideConnection, workDir string) *session {
	return &session{
		spec:    spec,
		target:  spec.Target(),
		sink:    side.sink,
		client:  side,
		conn:    conn,
		workDir: workDir,
		grace:   cancelGrace,
		started: time.Now(),
	}
}

// run performs initialize, session/new, the target-model check, and one
// prompt. The session/prompt response is the only terminal signal.
func (s *session) run(ctx context.Context) (agent.RawResult, error) {
	deadline := s.started.Add(s.spec.Timeout)

	initCtx, cancelInit := context.WithDeadline(ctx, earlier(deadline, s.started.Add(s.spec.FirstResponseTimeout)))
	initResp, err := s.conn.Initialize(initCtx, acp.InitializeRequest{
		ProtocolVersion:    acp.ProtocolVersionNumber,
		ClientCapabilities: acp.ClientCapabilities{},
		ClientInfo:         &acp.Implementation{Name: "Max Reader", Version: "0.1.0"},
	})
	expired := initCtx.Err() == context.DeadlineExceeded
	cancelInit()
	if err != nil {
		return agent.RawResult{}, callFailure(ctx, err, expired, true)
	}
	if initResp.ProtocolVersion != acp.ProtocolVersionNumber {
		return agent.RawResult{}, agent.Errorf(agent.CodeProtocol,
			"fx answered ACP version %d instead of version 1", initResp.ProtocolVersion)
	}

	sessCtx, cancelSession := context.WithDeadline(ctx, deadline)
	newSess, err := s.conn.NewSession(sessCtx, acp.NewSessionRequest{
		Cwd:        s.workDir,
		McpServers: []acp.McpServer{},
	})
	expired = sessCtx.Err() == context.DeadlineExceeded
	cancelSession()
	if err != nil {
		return agent.RawResult{}, callFailure(ctx, err, expired, false)
	}
	if newSess.SessionId == "" {
		return agent.RawResult{}, agent.Errorf(agent.CodeProtocol, "fx created a session without an id")
	}
	if err := s.requireTarget(newSess.ConfigOptions, "session/new"); err != nil {
		return agent.RawResult{}, err
	}
	if err := s.setTarget(ctx, newSess.SessionId, deadline); err != nil {
		return agent.RawResult{}, err
	}
	if err := ctx.Err(); err != nil {
		return agent.RawResult{}, parentFailure(ctx)
	}

	s.sink.Emit(agent.Event{
		Kind:     agent.EventIdentity,
		Provider: s.target.Provider,
		Model:    s.target.Model,
	})
	return s.prompt(ctx, newSess.SessionId, deadline)
}

// setTarget confirms the target through each config-option response. fx may
// ignore the request and still answer with the complete option list, so the
// response body is the authority.
func (s *session) setTarget(ctx context.Context, sid acp.SessionId, deadline time.Time) error {
	for _, option := range []struct{ id, value string }{
		{"provider", s.target.Provider},
		{"model", s.target.Model},
	} {
		callCtx, cancel := context.WithDeadline(ctx, deadline)
		resp, err := s.conn.SetSessionConfigOption(callCtx, acp.SetSessionConfigOptionRequest{
			ValueId: &acp.SetSessionConfigOptionValueId{
				ConfigId:  acp.SessionConfigId(option.id),
				SessionId: sid,
				Value:     acp.SessionConfigValueId(option.value),
			},
		})
		expired := callCtx.Err() == context.DeadlineExceeded
		cancel()
		if err != nil {
			return callFailure(ctx, err, expired, false)
		}
		if err := s.requireTarget(resp.ConfigOptions, "session/set_config_option"); err != nil {
			return err
		}
	}
	return nil
}

// requireTarget reads both selectors from the complete option list. A missing
// option is a mismatch: this adapter never runs on a model it cannot see.
func (s *session) requireTarget(options []acp.SessionConfigOption, stage string) error {
	for _, want := range []struct{ id, value string }{
		{"provider", s.target.Provider},
		{"model", s.target.Model},
	} {
		got, found := optionValue(options, want.id)
		if !found {
			return agent.Errorf(agent.CodeModelMismatch,
				"fx reported no %s in the %s options", want.id, stage)
		}
		if got != want.value {
			return agent.Errorf(agent.CodeModelMismatch,
				"fx selected %s %q instead of %q", want.id, got, want.value)
		}
	}
	return nil
}

func optionValue(options []acp.SessionConfigOption, id string) (string, bool) {
	for _, option := range options {
		if option.Select == nil {
			continue
		}
		if !strings.EqualFold(string(option.Select.Id), id) {
			continue
		}
		return string(option.Select.CurrentValue), true
	}
	return "", false
}

// prompt waits for the session/prompt stop reason. The prompt call is detached
// from the task context on purpose: a cancel or timeout sends session/cancel
// and then still waits for the agent's response.
func (s *session) prompt(ctx context.Context, sid acp.SessionId, deadline time.Time) (agent.RawResult, error) {
	prompt, err := agent.BuildPrompt(s.spec)
	if err != nil {
		return agent.RawResult{}, err
	}
	remaining := time.Until(deadline)
	if remaining <= 0 {
		return agent.RawResult{}, agent.Errorf(agent.CodeTimeout, "the task exceeded its time limit")
	}
	s.client.startPrompt(time.Now())
	promptCtx, cancelPrompt := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelPrompt()
	done := make(chan promptResult, 1)
	go func() {
		response, err := s.conn.Prompt(promptCtx, acp.PromptRequest{
			SessionId: sid,
			Prompt:    []acp.ContentBlock{acp.TextBlock(prompt)},
		})
		done <- promptResult{response: response, err: err}
	}()

	timer := time.NewTimer(remaining)
	defer timer.Stop()
	var graceTimer *time.Timer
	defer func() {
		if graceTimer != nil {
			graceTimer.Stop()
		}
	}()

	ctxDone := ctx.Done()
	totalDone := timer.C
	var graceDone <-chan time.Time
	cancelSent := false
	timedOut := false
	stop := func(timeout bool) {
		cancelSent = true
		timedOut = timeout
		s.sendCancel(sid)
		graceTimer = time.NewTimer(s.grace)
		graceDone = graceTimer.C
		timer.Stop()
		totalDone = nil
		ctxDone = nil
	}

	for {
		select {
		case res := <-done:
			if timedOut {
				return agent.RawResult{}, agent.Errorf(agent.CodeTimeout, "fx did not finish in time")
			}
			if cancelSent {
				return agent.RawResult{}, agent.ErrCancelled
			}
			if res.err != nil {
				return agent.RawResult{}, callFailure(ctx, res.err, false, false)
			}
			if failure := s.client.failureOf(); failure != nil {
				return agent.RawResult{}, failure
			}
			text, first := s.client.result()
			switch res.response.StopReason {
			case acp.StopReasonEndTurn:
				if text == "" {
					return agent.RawResult{}, agent.Errorf(agent.CodeInvalidOutput, "fx returned no answer text")
				}
				return agent.RawResult{
					Text:        text,
					Provider:    s.target.Provider,
					Model:       s.target.Model,
					StopReason:  string(acp.StopReasonEndTurn),
					FirstResult: first,
					Duration:    time.Since(s.started),
				}, nil
			case acp.StopReasonCancelled:
				return agent.RawResult{}, agent.ErrCancelled
			case acp.StopReasonMaxTokens:
				return agent.RawResult{}, agent.Errorf(agent.CodeProviderFailed,
					"fx stopped because the answer reached its token limit")
			case acp.StopReasonMaxTurnRequests:
				return agent.RawResult{}, agent.Errorf(agent.CodeProviderFailed,
					"fx stopped after too many turns")
			case acp.StopReasonRefusal:
				return agent.RawResult{}, agent.Errorf(agent.CodeProviderFailed, "fx declined to answer")
			default:
				return agent.RawResult{}, agent.Errorf(agent.CodeProtocol,
					"fx returned an unsupported stop reason %q", res.response.StopReason)
			}
		case <-ctxDone:
			stop(false)
		case <-totalDone:
			stop(true)
		case <-graceDone:
			if failure := s.client.failureOf(); failure != nil {
				return agent.RawResult{}, failure
			}
			if timedOut {
				return agent.RawResult{}, agent.Errorf(agent.CodeTimeout, "fx did not answer the cancellation")
			}
			return agent.RawResult{}, agent.ErrCancelled
		}
	}
}

func (s *session) sendCancel(sid acp.SessionId) {
	ctx, cancel := context.WithTimeout(context.Background(), cancelNotifyTimeout)
	defer cancel()
	_ = s.conn.Cancel(ctx, acp.CancelNotification{SessionId: sid})
}

// callFailure maps a transport error to a stable task code without embedding
// provider frames, credentials, or paths.
func callFailure(parent context.Context, err error, expired bool, first bool) error {
	if failure := parentFailure(parent); failure != nil {
		return failure
	}
	if expired {
		if first {
			return agent.Errorf(agent.CodeFirstResponseTimeout, "fx did not answer its first request in time")
		}
		return agent.Errorf(agent.CodeTimeout, "fx did not answer in time")
	}
	var requestErr *acp.RequestError
	if errors.As(err, &requestErr) {
		switch requestErr.Code {
		case -32000:
			return agent.Errorf(agent.CodeAuthRequired, "fx needs you to sign in before it can run a task")
		case -32601:
			return agent.Errorf(agent.CodeProtocol, "fx does not support a required ACP method")
		case -32800:
			return agent.Errorf(agent.CodeProtocol, "fx cancelled the request unexpectedly")
		}
	}
	return agent.Errorf(agent.CodeProviderFailed, "fx rejected the request")
}

func parentFailure(parent context.Context) error {
	switch parent.Err() {
	case context.Canceled:
		return agent.ErrCancelled
	case context.DeadlineExceeded:
		return agent.Errorf(agent.CodeTimeout, "the task exceeded its time limit")
	}
	return nil
}

func earlier(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}
