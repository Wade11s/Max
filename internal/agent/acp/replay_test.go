package acp

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/acp-go-sdk"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
)

const (
	targetProvider = "magpie"
	targetModel    = "dgx-spark/Inkling-2-Mini"
	helperEnv      = "MAX_READER_ACP_TEST_AGENT"
)

func TestMain(m *testing.M) {
	if os.Getenv(helperEnv) == "1" {
		server := newFakeAgent()
		server.prompt = func(_ context.Context, req acp.PromptRequest) (acp.PromptResponse, error) {
			_ = server.conn.SessionUpdate(context.Background(), acp.SessionNotification{
				SessionId: "helper-session",
				Update: acp.SessionUpdate{AgentMessageChunk: &acp.SessionUpdateAgentMessageChunk{
					Content:       acp.TextBlock("<final_json>{\"claims\":[{\"text\":\"渡轮六点离港。\",\"quotes\":[\"The ferry left at six.\"]}]}</final_json>"),
					SessionUpdate: "agent_message_chunk",
				}},
			})
			return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
		}
		server.envOptions = true
		conn := acp.NewAgentSideConnection(server, os.Stdout, os.Stdin)
		server.conn = conn
		<-conn.Done()
		os.Exit(0)
	}
	os.Exit(m.Run())
}

type fakeAgent struct {
	mu   sync.Mutex
	conn *acp.AgentSideConnection

	initialize func(context.Context, acp.InitializeRequest) (acp.InitializeResponse, error)
	newSession func(context.Context, acp.NewSessionRequest) (acp.NewSessionResponse, error)
	setOption  func(context.Context, acp.SetSessionConfigOptionRequest) (acp.SetSessionConfigOptionResponse, error)
	prompt     func(context.Context, acp.PromptRequest) (acp.PromptResponse, error)

	envOptions bool
	prompts    int
	authCalls  int
	cancels    int
}

func newFakeAgent() *fakeAgent {
	fake := &fakeAgent{}
	fake.initialize = func(context.Context, acp.InitializeRequest) (acp.InitializeResponse, error) {
		return acp.InitializeResponse{
			ProtocolVersion: acp.ProtocolVersionNumber,
			AgentInfo:       &acp.Implementation{Name: "fx", Version: "test"},
		}, nil
	}
	fake.newSession = func(context.Context, acp.NewSessionRequest) (acp.NewSessionResponse, error) {
		return acp.NewSessionResponse{
			SessionId:     "session-1",
			ConfigOptions: fake.options(targetProvider, targetModel),
		}, nil
	}
	fake.setOption = func(_ context.Context, params acp.SetSessionConfigOptionRequest) (acp.SetSessionConfigOptionResponse, error) {
		if params.ValueId == nil {
			return acp.SetSessionConfigOptionResponse{}, acp.NewInvalidParams(nil)
		}
		provider, model := targetProvider, targetModel
		if string(params.ValueId.ConfigId) == "provider" {
			provider = string(params.ValueId.Value)
		}
		if string(params.ValueId.ConfigId) == "model" {
			model = string(params.ValueId.Value)
		}
		return acp.SetSessionConfigOptionResponse{ConfigOptions: fake.options(provider, model)}, nil
	}
	fake.prompt = func(context.Context, acp.PromptRequest) (acp.PromptResponse, error) {
		return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
	}
	return fake
}

func (f *fakeAgent) options(provider, model string) []acp.SessionConfigOption {
	if f.envOptions {
		if value := os.Getenv("FX_PROVIDER"); value != "" {
			provider = value
		}
		if value := os.Getenv("FX_MODEL"); value != "" {
			model = value
		}
	}
	return []acp.SessionConfigOption{selectOption("provider", provider), selectOption("model", model)}
}

func selectOption(id, value string) acp.SessionConfigOption {
	options := acp.SessionConfigSelectOptionsUngrouped{{
		Name:  value,
		Value: acp.SessionConfigValueId(value),
	}}
	return acp.SessionConfigOption{Select: &acp.SessionConfigOptionSelect{
		Id:           acp.SessionConfigId(id),
		Name:         id,
		Type:         "select",
		CurrentValue: acp.SessionConfigValueId(value),
		Options:      acp.SessionConfigSelectOptions{Ungrouped: &options},
	}}
}

func (f *fakeAgent) Authenticate(context.Context, acp.AuthenticateRequest) (acp.AuthenticateResponse, error) {
	f.mu.Lock()
	f.authCalls++
	f.mu.Unlock()
	return acp.AuthenticateResponse{}, nil
}

func (f *fakeAgent) Initialize(ctx context.Context, params acp.InitializeRequest) (acp.InitializeResponse, error) {
	return f.initialize(ctx, params)
}

func (f *fakeAgent) Logout(context.Context, acp.LogoutRequest) (acp.LogoutResponse, error) {
	return acp.LogoutResponse{}, nil
}

func (f *fakeAgent) Cancel(ctx context.Context, params acp.CancelNotification) error {
	f.mu.Lock()
	f.cancels++
	f.mu.Unlock()
	return nil
}

func (f *fakeAgent) CloseSession(context.Context, acp.CloseSessionRequest) (acp.CloseSessionResponse, error) {
	return acp.CloseSessionResponse{}, nil
}

func (f *fakeAgent) DeleteSession(context.Context, acp.DeleteSessionRequest) (acp.DeleteSessionResponse, error) {
	return acp.DeleteSessionResponse{}, nil
}

func (f *fakeAgent) ListSessions(context.Context, acp.ListSessionsRequest) (acp.ListSessionsResponse, error) {
	return acp.ListSessionsResponse{}, nil
}

func (f *fakeAgent) NewSession(ctx context.Context, params acp.NewSessionRequest) (acp.NewSessionResponse, error) {
	return f.newSession(ctx, params)
}

func (f *fakeAgent) Prompt(ctx context.Context, params acp.PromptRequest) (acp.PromptResponse, error) {
	f.mu.Lock()
	f.prompts++
	f.mu.Unlock()
	return f.prompt(ctx, params)
}

func (f *fakeAgent) ResumeSession(context.Context, acp.ResumeSessionRequest) (acp.ResumeSessionResponse, error) {
	return acp.ResumeSessionResponse{}, nil
}

func (f *fakeAgent) SetSessionConfigOption(ctx context.Context, params acp.SetSessionConfigOptionRequest) (acp.SetSessionConfigOptionResponse, error) {
	return f.setOption(ctx, params)
}

func (f *fakeAgent) SetSessionMode(context.Context, acp.SetSessionModeRequest) (acp.SetSessionModeResponse, error) {
	return acp.SetSessionModeResponse{}, nil
}

func (f *fakeAgent) counts() (prompts, auth, cancels int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.prompts, f.authCalls, f.cancels
}

func replaySpec() agent.RunSpec {
	return agent.RunSpec{
		TaskID: "tk_acp", Kind: domain.TaskSummarize, Agent: domain.AgentFx,
		Provider: targetProvider, Model: targetModel, Language: domain.LanguageChinese,
		Context: agent.ContextPack{
			Title: "Harbor", ContentType: "blog", Source: "https://example.com/harbor",
			Blocks: []agent.SourceBlock{{
				ID:   "tb_1",
				Text: "The ferry left at six. The lantern burned low on the kitchen table.",
			}},
		},
		IdempotencyKey:       "key",
		FirstResponseTimeout: 5 * time.Second,
		Timeout:              30 * time.Second,
	}
}

// runPair runs one session against an agent on the other end of a pair of pipes.
func runPair(t *testing.T, ctx context.Context, spec agent.RunSpec, fake *fakeAgent, sink agent.Sink, tune func(*session)) (agent.RawResult, error) {
	t.Helper()
	clientToAgentReader, clientToAgentWriter := io.Pipe()
	agentToClientReader, agentToClientWriter := io.Pipe()
	agentConn := acp.NewAgentSideConnection(fake, agentToClientWriter, clientToAgentReader)
	fake.conn = agentConn
	t.Cleanup(func() {
		_ = clientToAgentWriter.Close()
		_ = agentToClientWriter.Close()
	})
	side := newClient(sink)
	conn := acp.NewClientSideConnection(side, clientToAgentWriter, agentToClientReader)
	sess := newSession(spec, side, conn, t.TempDir())
	if tune != nil {
		tune(sess)
	}
	return sess.run(ctx)
}

func TestRunSettlesOnEndTurnWithVerifiedIdentity(t *testing.T) {
	fake := newFakeAgent()
	fake.prompt = func(_ context.Context, _ acp.PromptRequest) (acp.PromptResponse, error) {
		for _, chunk := range []string{
			"[system] skill discovery notice\n",
			"[context] skill descriptions shortened: 58\n",
			`<final_json>{"claims":[{"text":"渡轮六点离港。","quotes":["The ferry left at six."]}]}</final_json>`,
		} {
			if err := fake.conn.SessionUpdate(context.Background(), acp.SessionNotification{
				SessionId: "session-1",
				Update: acp.SessionUpdate{AgentMessageChunk: &acp.SessionUpdateAgentMessageChunk{
					Content: acp.TextBlock(chunk), SessionUpdate: "agent_message_chunk",
				}},
			}); err != nil {
				return acp.PromptResponse{}, err
			}
		}
		if err := fake.conn.SessionUpdate(context.Background(), acp.SessionNotification{
			SessionId: "session-1",
			Update: acp.SessionUpdate{AgentThoughtChunk: &acp.SessionUpdateAgentThoughtChunk{
				Content: acp.TextBlock("reasoning"), SessionUpdate: "agent_thought_chunk",
			}},
		}); err != nil {
			return acp.PromptResponse{}, err
		}
		return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
	}
	var identity agent.Event
	var firstText agent.Event
	var deltas strings.Builder
	result, err := runPair(t, context.Background(), replaySpec(), fake, agent.SinkFunc(func(event agent.Event) {
		switch event.Kind {
		case agent.EventIdentity:
			identity = event
		case agent.EventFirstText:
			firstText = event
		case agent.EventTextDelta:
			deltas.WriteString(event.Text)
		}
	}), nil)
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	if result.Provider != targetProvider || result.Model != targetModel {
		t.Fatalf("identity = %+v", result)
	}
	if result.StopReason != "end_turn" || result.FirstResult <= 0 {
		t.Fatalf("result = %+v", result)
	}
	if identity.Provider != targetProvider || identity.Model != targetModel {
		t.Fatalf("identity event = %+v", identity)
	}
	if !strings.Contains(firstText.Text, "<final_json>") || firstText.Elapsed <= 0 {
		t.Fatalf("first answer text = %+v", firstText)
	}
	if deltas.String() != result.Text {
		t.Fatalf("streamed %q, settled %q", deltas.String(), result.Text)
	}
	parsed, err := agent.ParseResult(domain.TaskSummarize, domain.LanguageChinese, result.Text, replaySpec().Context.Blocks)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if len(parsed.Claims) != 1 || strings.Contains(parsed.Claims[0].Text, "skill") {
		t.Fatalf("claims = %+v", parsed.Claims)
	}
	if parsed.Claims[0].Citations[0].Quote != "The ferry left at six." {
		t.Fatalf("citation = %+v", parsed.Claims[0].Citations)
	}
	prompts, auth, _ := fake.counts()
	if prompts != 1 || auth != 0 {
		t.Fatalf("prompts = %d, auth = %d", prompts, auth)
	}
}

func TestInitializeAdvertisesNoClientCapability(t *testing.T) {
	fake := newFakeAgent()
	var seen acp.ClientCapabilities
	fake.initialize = func(_ context.Context, params acp.InitializeRequest) (acp.InitializeResponse, error) {
		seen = params.ClientCapabilities
		if params.ProtocolVersion != 1 {
			t.Errorf("protocol version = %d", params.ProtocolVersion)
		}
		return acp.InitializeResponse{ProtocolVersion: 1}, nil
	}
	fake.prompt = func(context.Context, acp.PromptRequest) (acp.PromptResponse, error) {
		return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
	}
	if _, err := runPair(t, context.Background(), replaySpec(), fake, nil, nil); err == nil {
		t.Fatal("empty answer accepted")
	}
	if seen.Fs.ReadTextFile || seen.Fs.WriteTextFile || seen.Terminal || seen.Elicitation != nil {
		t.Fatalf("capabilities = %+v", seen)
	}
}

func TestSessionNewCwdIsTheIsolatedWorkDir(t *testing.T) {
	fake := newFakeAgent()
	var cwd string
	fake.newSession = func(_ context.Context, params acp.NewSessionRequest) (acp.NewSessionResponse, error) {
		cwd = params.Cwd
		if len(params.McpServers) != 0 {
			t.Errorf("mcp servers = %+v", params.McpServers)
		}
		return acp.NewSessionResponse{SessionId: "session-1", ConfigOptions: fake.options(targetProvider, targetModel)}, nil
	}
	fake.prompt = func(context.Context, acp.PromptRequest) (acp.PromptResponse, error) {
		return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
	}
	_, _ = runPair(t, context.Background(), replaySpec(), fake, nil, nil)
	if cwd == "" || !filepath.IsAbs(cwd) {
		t.Fatalf("cwd = %q", cwd)
	}
	if info, err := os.Stat(cwd); err != nil || !info.IsDir() {
		t.Fatalf("cwd is not a directory: %v", err)
	}
}

func TestTargetMismatchFailsBeforePrompt(t *testing.T) {
	tests := map[string]func(*fakeAgent){
		"session/new selects another model": func(fake *fakeAgent) {
			fake.newSession = func(context.Context, acp.NewSessionRequest) (acp.NewSessionResponse, error) {
				return acp.NewSessionResponse{
					SessionId:     "session-1",
					ConfigOptions: fake.options(targetProvider, "another-model"),
				}, nil
			}
		},
		"session/new reports no provider": func(fake *fakeAgent) {
			fake.newSession = func(context.Context, acp.NewSessionRequest) (acp.NewSessionResponse, error) {
				return acp.NewSessionResponse{
					SessionId:     "session-1",
					ConfigOptions: []acp.SessionConfigOption{selectOption("model", targetModel)},
				}, nil
			}
		},
		"set_config_option returns another model": func(fake *fakeAgent) {
			fake.setOption = func(context.Context, acp.SetSessionConfigOptionRequest) (acp.SetSessionConfigOptionResponse, error) {
				return acp.SetSessionConfigOptionResponse{
					ConfigOptions: fake.options(targetProvider, "another-model"),
				}, nil
			}
		},
	}
	for name, edit := range tests {
		t.Run(name, func(t *testing.T) {
			fake := newFakeAgent()
			edit(fake)
			_, err := runPair(t, context.Background(), replaySpec(), fake, nil, nil)
			if agent.CodeOf(err) != agent.CodeModelMismatch {
				t.Fatalf("err = %v", err)
			}
			if prompts, _, _ := fake.counts(); prompts != 0 {
				t.Fatalf("prompts = %d", prompts)
			}
		})
	}
}

func TestStopReasonsAreTerminal(t *testing.T) {
	tests := map[string]struct {
		reason acp.StopReason
		code   agent.Code
	}{
		"end_turn without text": {acp.StopReasonEndTurn, agent.CodeInvalidOutput},
		"cancelled":             {acp.StopReasonCancelled, agent.CodeCancelled},
		"max_tokens":            {acp.StopReasonMaxTokens, agent.CodeProviderFailed},
		"max_turn_requests":     {acp.StopReasonMaxTurnRequests, agent.CodeProviderFailed},
		"refusal":               {acp.StopReasonRefusal, agent.CodeProviderFailed},
		"unsupported":           {"something_new", agent.CodeProtocol},
	}
	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			fake := newFakeAgent()
			fake.prompt = func(context.Context, acp.PromptRequest) (acp.PromptResponse, error) {
				return acp.PromptResponse{StopReason: test.reason}, nil
			}
			_, err := runPair(t, context.Background(), replaySpec(), fake, nil, nil)
			if agent.CodeOf(err) != test.code {
				t.Fatalf("err = %v, want %s", err, test.code)
			}
		})
	}
}

func TestCancellationSendsSessionCancelAndWaitsForTheResponse(t *testing.T) {
	fake := newFakeAgent()
	cancelSeen := make(chan struct{})
	fake.prompt = func(ctx context.Context, _ acp.PromptRequest) (acp.PromptResponse, error) {
		if err := fake.conn.SessionUpdate(context.Background(), acp.SessionNotification{
			SessionId: "session-1",
			Update: acp.SessionUpdate{AgentMessageChunk: &acp.SessionUpdateAgentMessageChunk{
				Content: acp.TextBlock("<final_json>"), SessionUpdate: "agent_message_chunk",
			}},
		}); err != nil {
			return acp.PromptResponse{}, err
		}
		<-ctx.Done()
		close(cancelSeen)
		return acp.PromptResponse{StopReason: acp.StopReasonCancelled}, nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	result, err := runPair(t, ctx, replaySpec(), fake, agent.SinkFunc(func(event agent.Event) {
		if event.Kind == agent.EventFirstText {
			cancel()
		}
	}), func(sess *session) { sess.grace = 2 * time.Second })
	if !errors.Is(err, agent.ErrCancelled) {
		t.Fatalf("err = %v", err)
	}
	if result.Text != "" {
		t.Fatalf("cancelled attempt returned text %q", result.Text)
	}
	select {
	case <-cancelSeen:
	default:
		t.Fatal("the agent never saw session/cancel")
	}
	if _, _, cancels := fake.counts(); cancels != 1 {
		t.Fatalf("cancel notifications = %d", cancels)
	}
}

func TestCapabilityRefusalFailsTheTask(t *testing.T) {
	t.Run("permission request", func(t *testing.T) {
		fake := newFakeAgent()
		var outcome acp.RequestPermissionOutcome
		fake.prompt = func(ctx context.Context, _ acp.PromptRequest) (acp.PromptResponse, error) {
			resp, err := fake.conn.RequestPermission(ctx, acp.RequestPermissionRequest{
				SessionId: "session-1",
				ToolCall:  acp.ToolCallUpdate{ToolCallId: "call-1"},
				Options: []acp.PermissionOption{{
					OptionId: "allow", Name: "Allow", Kind: acp.PermissionOptionKindAllowOnce,
				}},
			})
			if err != nil {
				return acp.PromptResponse{}, err
			}
			outcome = resp.Outcome
			return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
		}
		_, err := runPair(t, context.Background(), replaySpec(), fake, nil, nil)
		if agent.CodeOf(err) != agent.CodeProtocol {
			t.Fatalf("err = %v", err)
		}
		if outcome.Selected != nil || outcome.Cancelled == nil {
			t.Fatalf("permission outcome = %+v", outcome)
		}
	})
	t.Run("file read", func(t *testing.T) {
		fake := newFakeAgent()
		var refused bool
		fake.prompt = func(ctx context.Context, _ acp.PromptRequest) (acp.PromptResponse, error) {
			_, err := fake.conn.ReadTextFile(ctx, acp.ReadTextFileRequest{
				SessionId: "session-1", Path: "/etc/hosts",
			})
			refused = err != nil
			return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
		}
		_, err := runPair(t, context.Background(), replaySpec(), fake, nil, nil)
		if agent.CodeOf(err) != agent.CodeProtocol {
			t.Fatalf("err = %v", err)
		}
		if !refused {
			t.Fatal("the client answered a file read")
		}
	})
	t.Run("tool call update", func(t *testing.T) {
		fake := newFakeAgent()
		fake.prompt = func(context.Context, acp.PromptRequest) (acp.PromptResponse, error) {
			_ = fake.conn.SessionUpdate(context.Background(), acp.SessionNotification{
				SessionId: "session-1",
				Update: acp.SessionUpdate{ToolCall: &acp.SessionUpdateToolCall{
					ToolCallId: "call-1", Title: "run a command", SessionUpdate: "tool_call",
				}},
			})
			return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
		}
		_, err := runPair(t, context.Background(), replaySpec(), fake, nil, nil)
		if agent.CodeOf(err) != agent.CodeProtocol {
			t.Fatalf("err = %v", err)
		}
	})
}

func TestAuthRequirementFailsWithoutAuthenticating(t *testing.T) {
	t.Run("session/new reports auth required", func(t *testing.T) {
		fake := newFakeAgent()
		fake.newSession = func(context.Context, acp.NewSessionRequest) (acp.NewSessionResponse, error) {
			return acp.NewSessionResponse{}, acp.NewAuthRequired(nil)
		}
		_, err := runPair(t, context.Background(), replaySpec(), fake, nil, nil)
		if agent.CodeOf(err) != agent.CodeAuthRequired {
			t.Fatalf("err = %v", err)
		}
		if _, auth, _ := fake.counts(); auth != 0 {
			t.Fatalf("authenticate calls = %d", auth)
		}
	})
	t.Run("initialize advertises methods but is not authenticated automatically", func(t *testing.T) {
		fake := newFakeAgent()
		fake.initialize = func(context.Context, acp.InitializeRequest) (acp.InitializeResponse, error) {
			return acp.InitializeResponse{
				ProtocolVersion: 1,
				AuthMethods: []acp.AuthMethod{{
					Agent: &acp.AuthMethodAgent{Id: "magpie", Name: "Magpie"},
				}},
			}, nil
		}
		fake.prompt = func(context.Context, acp.PromptRequest) (acp.PromptResponse, error) {
			return acp.PromptResponse{StopReason: acp.StopReasonEndTurn}, nil
		}
		_, _ = runPair(t, context.Background(), replaySpec(), fake, nil, nil)
		if _, auth, _ := fake.counts(); auth != 0 {
			t.Fatalf("authenticate calls = %d", auth)
		}
	})
}

func TestDeadlines(t *testing.T) {
	t.Run("initialize first response", func(t *testing.T) {
		fake := newFakeAgent()
		block := make(chan struct{})
		defer close(block)
		fake.initialize = func(context.Context, acp.InitializeRequest) (acp.InitializeResponse, error) {
			<-block
			return acp.InitializeResponse{ProtocolVersion: 1}, nil
		}
		spec := replaySpec()
		spec.FirstResponseTimeout = 50 * time.Millisecond
		_, err := runPair(t, context.Background(), spec, fake, nil, nil)
		if agent.CodeOf(err) != agent.CodeFirstResponseTimeout {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("prompt total deadline sends cancel", func(t *testing.T) {
		fake := newFakeAgent()
		fake.prompt = func(ctx context.Context, _ acp.PromptRequest) (acp.PromptResponse, error) {
			<-ctx.Done()
			return acp.PromptResponse{StopReason: acp.StopReasonCancelled}, nil
		}
		spec := replaySpec()
		spec.FirstResponseTimeout = 50 * time.Millisecond
		spec.Timeout = 100 * time.Millisecond
		_, err := runPair(t, context.Background(), spec, fake, nil, func(sess *session) {
			sess.grace = 2 * time.Second
		})
		if agent.CodeOf(err) != agent.CodeTimeout {
			t.Fatalf("err = %v", err)
		}
		if _, _, cancels := fake.counts(); cancels != 1 {
			t.Fatalf("cancel notifications = %d", cancels)
		}
	})
	t.Run("parent deadline equal to the spec timeout", func(t *testing.T) {
		fake := newFakeAgent()
		fake.prompt = func(ctx context.Context, _ acp.PromptRequest) (acp.PromptResponse, error) {
			<-ctx.Done()
			return acp.PromptResponse{StopReason: acp.StopReasonCancelled}, nil
		}
		spec := replaySpec()
		spec.FirstResponseTimeout = 50 * time.Millisecond
		spec.Timeout = 100 * time.Millisecond
		ctx, cancel := context.WithTimeout(context.Background(), spec.Timeout)
		defer cancel()
		_, err := runPair(t, ctx, spec, fake, nil, func(sess *session) {
			sess.grace = 2 * time.Second
		})
		if agent.CodeOf(err) != agent.CodeTimeout {
			t.Fatalf("err = %v, want %s", err, agent.CodeTimeout)
		}
	})
	t.Run("parent deadline earlier than the spec timeout", func(t *testing.T) {
		fake := newFakeAgent()
		fake.prompt = func(ctx context.Context, _ acp.PromptRequest) (acp.PromptResponse, error) {
			<-ctx.Done()
			return acp.PromptResponse{StopReason: acp.StopReasonCancelled}, nil
		}
		spec := replaySpec()
		spec.FirstResponseTimeout = 50 * time.Millisecond
		spec.Timeout = 100 * time.Millisecond
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
		defer cancel()
		_, err := runPair(t, ctx, spec, fake, nil, func(sess *session) {
			sess.grace = 2 * time.Second
		})
		if agent.CodeOf(err) != agent.CodeTimeout {
			t.Fatalf("err = %v, want %s", err, agent.CodeTimeout)
		}
	})
	t.Run("no response after cancel", func(t *testing.T) {
		fake := newFakeAgent()
		fake.prompt = func(context.Context, acp.PromptRequest) (acp.PromptResponse, error) {
			select {}
		}
		spec := replaySpec()
		spec.FirstResponseTimeout = 50 * time.Millisecond
		spec.Timeout = 100 * time.Millisecond
		_, err := runPair(t, context.Background(), spec, fake, nil, func(sess *session) {
			sess.grace = 50 * time.Millisecond
		})
		if agent.CodeOf(err) != agent.CodeTimeout {
			t.Fatalf("err = %v", err)
		}
	})
}

func TestSpawnEnvSetsTheTargetAndInheritsTheRest(t *testing.T) {
	t.Setenv("MAX_READER_ACP_TEST_SENTINEL", "kept")
	t.Setenv("FX_PROVIDER", "stale-provider")
	t.Setenv("FX_MODEL", "stale-model")
	for name, target := range map[string]agent.Target{
		"pinned target":       {Provider: targetProvider, Model: targetModel},
		"another pinned pair": {Provider: "another-provider", Model: "another-model"},
	} {
		t.Run(name, func(t *testing.T) {
			effective := map[string]string{}
			for _, entry := range spawnEnv(target) {
				if key, value, ok := strings.Cut(entry, "="); ok {
					effective[key] = value
				}
			}
			if got := effective["FX_PROVIDER"]; got != target.Provider {
				t.Fatalf("FX_PROVIDER = %q, want %q", got, target.Provider)
			}
			if got := effective["FX_MODEL"]; got != target.Model {
				t.Fatalf("FX_MODEL = %q, want %q", got, target.Model)
			}
			if got := effective["MAX_READER_ACP_TEST_SENTINEL"]; got != "kept" {
				t.Fatalf("inherited sentinel = %q", got)
			}
		})
	}
}

func TestRunSpawnsOneProcessWithTheTargetEnvironment(t *testing.T) {
	if _, err := os.Stat(os.Args[0]); err != nil {
		t.Skip("test binary is not available")
	}
	t.Setenv(helperEnv, "1")
	t.Setenv("FX_PROVIDER", "stale-provider")
	t.Setenv("FX_MODEL", "stale-model")
	workRoot := t.TempDir()
	transport, err := New(Config{
		Binary:   os.Args[0],
		WorkRoot: workRoot,
		Target:   agent.Target{Provider: targetProvider, Model: targetModel},
	})
	if err != nil {
		t.Fatal(err)
	}
	spec := replaySpec()
	spec.Agent = domain.AgentFx
	result, err := transport.Run(context.Background(), spec, nil)
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	if result.Provider != targetProvider || result.Model != targetModel {
		t.Fatalf("identity = %+v", result)
	}
	if !strings.Contains(result.Text, "<final_json>") {
		t.Fatalf("text = %q", result.Text)
	}
	entries, err := os.ReadDir(workRoot)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("work root left %d entries", len(entries))
	}
}

func TestNewRejectsUnpinnedConfig(t *testing.T) {
	base := Config{WorkRoot: t.TempDir(), Target: agent.Target{Provider: targetProvider, Model: targetModel}}
	for name, edit := range map[string]func(*Config){
		"no target":     func(c *Config) { c.Target = agent.Target{} },
		"no work root":  func(c *Config) { c.WorkRoot = "" },
		"bad deadlines": func(c *Config) { c.FirstResponse = 10 * time.Second; c.Timeout = 5 * time.Second },
	} {
		cfg := base
		edit(&cfg)
		if _, err := New(cfg); err == nil {
			t.Fatalf("%s: config accepted", name)
		}
	}
	transport, err := New(base)
	if err != nil {
		t.Fatal(err)
	}
	spec := replaySpec()
	spec.Provider = "another-provider"
	if _, err := transport.Run(context.Background(), spec, nil); agent.CodeOf(err) != agent.CodeModelMismatch {
		t.Fatalf("model mismatch err = %v", err)
	}
}
