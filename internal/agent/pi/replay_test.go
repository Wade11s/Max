package pi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
)

func replaySpec() agent.RunSpec {
	return agent.RunSpec{
		TaskID: "tk_replay", Kind: domain.TaskSummarize, Agent: domain.AgentPi,
		Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini", Language: domain.LanguageChinese,
		Context: agent.ContextPack{
			Title: "Harbor", ContentType: "blog", Source: "https://example.com/harbor",
			Blocks: []agent.SourceBlock{{
				ID:   "tb_1",
				Text: "The lantern burned low on the kitchen table while the rain kept its steady rhythm against the window.",
			}},
		},
		IdempotencyKey:       "key",
		FirstResponseTimeout: 5 * time.Second,
		Timeout:              30 * time.Second,
	}
}

func readFrames(t *testing.T, name string) []string {
	t.Helper()
	data, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) == 0 {
		t.Fatalf("fixture %s is empty", name)
	}
	return lines
}

func mutate(t *testing.T, frames []string, edit func(map[string]any)) []string {
	t.Helper()
	out := make([]string, 0, len(frames))
	for _, line := range frames {
		var record map[string]any
		if err := json.Unmarshal([]byte(line), &record); err != nil {
			t.Fatalf("fixture record: %v", err)
		}
		edit(record)
		data, err := json.Marshal(record)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, string(data))
	}
	return out
}

func runReplay(t *testing.T, spec agent.RunSpec, frames []string, sink agent.Sink) (agent.RawResult, error) {
	t.Helper()
	sess := newSession(spec, sink, strings.NewReader(strings.Join(frames, "\n")+"\n"), io.Discard)
	return sess.run(context.Background())
}

func TestReplaySummaryRunSettlesWithTargetIdentity(t *testing.T) {
	frames := readFrames(t, "summary.jsonl")
	var first agent.Event
	deltas := ""
	sink := agent.SinkFunc(func(event agent.Event) {
		switch event.Kind {
		case agent.EventFirstText:
			first = event
		case agent.EventTextDelta:
			deltas += event.Text
		}
	})
	result, err := runReplay(t, replaySpec(), frames, sink)
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	if result.Provider != "magpie" || result.Model != "dgx-spark/Inkling-2-Mini" {
		t.Fatalf("identity = %+v", result)
	}
	if result.StopReason != "stop" {
		t.Fatalf("stop reason = %q", result.StopReason)
	}
	if !strings.Contains(result.Text, "<final_json>") || !strings.Contains(result.Text, "rain kept its steady rhythm") {
		t.Fatalf("text = %q", result.Text)
	}
	if !strings.Contains(result.Text, "雨声") {
		t.Fatalf("replayed answer is not Chinese: %q", result.Text)
	}
	if first.Kind != agent.EventFirstText || first.Elapsed <= 0 {
		t.Fatalf("first text event = %+v", first)
	}
	if deltas != result.Text {
		t.Fatalf("streamed %d chars, settled %d", len(deltas), len(result.Text))
	}
}

func TestReplayCancellationWaitsForSettlement(t *testing.T) {
	frames := readFrames(t, "abort.jsonl")
	byType := func(kind string, role string) []string {
		var out []string
		for _, line := range frames {
			var record map[string]any
			if err := json.Unmarshal([]byte(line), &record); err != nil {
				t.Fatalf("fixture record: %v", err)
			}
			if record["type"] != kind {
				continue
			}
			if role != "" {
				message, _ := record["message"].(map[string]any)
				if message == nil || message["role"] != role {
					continue
				}
			}
			out = append(out, line)
		}
		return out
	}
	abortResponse := byType("response", "")[0]
	assistantEnd := byType("message_end", "assistant")
	delta := byType("message_update", "")
	settled := byType("agent_settled", "")
	stateResponse := `{"type":"response","command":"get_state","success":true,"data":{"isStreaming":false,"model":{"provider":"magpie","id":"dgx-spark/Inkling-2-Mini"}}}`
	promptResponse := `{"type":"response","command":"prompt","success":true,"data":{"disposition":"started"}}`
	commandsResponse := `{"type":"response","command":"get_commands","success":true,"data":{"commands":[]}}`
	flow := []string{
		stateResponse,
		commandsResponse,
		promptResponse,
		`{"type":"agent_start"}`,
		`{"type":"turn_start"}`,
		`{"type":"message_start","message":{"role":"assistant","content":[]}}`,
		delta[0],
	}
	post := []string{abortResponse}
	post = append(post, assistantEnd...)
	post = append(post, `{"type":"turn_end"}`, `{"type":"agent_end","willRetry":false}`)
	post = append(post, settled...)

	spec := replaySpec()
	spec.Kind = domain.TaskChat
	spec.Context.Question = "Write the integers."

	frameReader, frameWriter := io.Pipe()
	commandReader, commandWriter := io.Pipe()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	abortSeen := make(chan struct{})
	go func() {
		defer frameWriter.Close()
		write := func(lines ...string) {
			for _, line := range lines {
				if _, err := io.WriteString(frameWriter, line+"\n"); err != nil {
					return
				}
			}
		}
		readCommand := func() string {
			buffer := make([]byte, 4096)
			n, err := commandReader.Read(buffer)
			if err != nil {
				return ""
			}
			return string(buffer[:n])
		}
		_ = readCommand() // get_state
		write(flow[0])
		_ = readCommand() // get_commands
		write(flow[1])
		_ = readCommand() // prompt
		write(flow[2:]...)
		if !strings.Contains(readCommand(), `"type":"abort"`) {
			return
		}
		close(abortSeen)
		write(post...)
	}()

	sink := agent.SinkFunc(func(event agent.Event) {
		if event.Kind == agent.EventFirstText {
			cancel()
		}
	})
	sess := newSession(spec, sink, frameReader, commandWriter)
	_, err := sess.run(ctx)
	if !errors.Is(err, agent.ErrCancelled) {
		t.Fatalf("run err = %v", err)
	}
	select {
	case <-abortSeen:
	default:
		t.Fatal("the adapter never sent abort")
	}
	if agent.CodeOf(err) != agent.CodeCancelled {
		t.Fatalf("code = %s", agent.CodeOf(err))
	}
}

func TestReplayFailsClosed(t *testing.T) {
	tests := map[string]struct {
		edit func([]string) []string
		code agent.Code
	}{
		"another model in get_state": {func(frames []string) []string {
			return mutate(t, frames, func(record map[string]any) {
				if record["type"] == "response" && record["command"] == "get_state" {
					data := record["data"].(map[string]any)
					data["model"] = map[string]any{"provider": "magpie", "id": "default-model"}
				}
			})
		}, agent.CodeModelMismatch},
		"another model in the assistant message": {func(frames []string) []string {
			return mutate(t, frames, func(record map[string]any) {
				if record["type"] == "message_end" {
					message := record["message"].(map[string]any)
					if message["role"] == "assistant" {
						message["model"] = "other-model"
					}
				}
			})
		}, agent.CodeModelMismatch},
		"a session file despite no-session": {func(frames []string) []string {
			return mutate(t, frames, func(record map[string]any) {
				if record["type"] == "response" && record["command"] == "get_state" {
					record["data"].(map[string]any)["sessionFile"] = "/tmp/session.jsonl"
				}
			})
		}, agent.CodeProtocol},
		"commands loaded": {func(frames []string) []string {
			return mutate(t, frames, func(record map[string]any) {
				if record["type"] == "response" && record["command"] == "get_commands" {
					record["data"] = map[string]any{"commands": []any{map[string]any{"name": "skill"}}}
				}
			})
		}, agent.CodeProtocol},
		"a queued disposition": {func(frames []string) []string {
			return mutate(t, frames, func(record map[string]any) {
				if record["type"] == "response" && record["command"] == "prompt" {
					record["data"] = map[string]any{"disposition": "queued"}
				}
			})
		}, agent.CodeUnsupportedDisposition},
		"a tool event": {func(frames []string) []string {
			return append(append([]string{}, frames[:6]...),
				`{"type":"tool_execution_start","toolCallId":"c1","toolName":"bash","args":{}}`)
		}, agent.CodeProtocol},
		"an unknown lifecycle event": {func(frames []string) []string {
			return append(append([]string{}, frames[:6]...), `{"type":"something_new"}`)
		}, agent.CodeProtocol},
		"a failed automatic retry": {func(frames []string) []string {
			return append(append([]string{}, frames[:6]...),
				`{"type":"auto_retry_end","success":false,"attempt":1}`)
		}, agent.CodeProviderFailed},
		"no settlement": {func(frames []string) []string {
			return frames[:len(frames)-1]
		}, agent.CodeNoSettlement},
		"an aborted settlement without a cancellation request": {func(frames []string) []string {
			return mutate(t, frames, func(record map[string]any) {
				if record["type"] == "agent_settled" {
					record["aborted"] = true
				}
			})
		}, agent.CodeCancelled},
	}
	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			spec := replaySpec()
			_, err := runReplay(t, spec, test.edit(readFrames(t, "summary.jsonl")), nil)
			if err == nil {
				t.Fatal("run succeeded")
			}
			if got := agent.CodeOf(err); got != test.code {
				t.Fatalf("code = %s, want %s (%v)", got, test.code, err)
			}
		})
	}
}

func TestFirstResponseDeadlineIsOwnedByTheAdapter(t *testing.T) {
	spec := replaySpec()
	spec.FirstResponseTimeout = 40 * time.Millisecond
	reader, writer := io.Pipe()
	defer writer.Close()
	sess := newSession(spec, nil, reader, io.Discard)
	_, err := sess.run(context.Background())
	if agent.CodeOf(err) != agent.CodeFirstResponseTimeout {
		t.Fatalf("err = %v", err)
	}
}

func TestTotalDeadlineFailsTheTaskAsTimeout(t *testing.T) {
	frames := readFrames(t, "summary.jsonl")[:3]
	spec := replaySpec()
	spec.FirstResponseTimeout = 100 * time.Millisecond
	spec.Timeout = 200 * time.Millisecond
	reader, writer := io.Pipe()
	defer writer.Close()
	go func() {
		for _, line := range frames {
			_, _ = io.WriteString(writer, line+"\n")
		}
		time.Sleep(time.Second)
	}()
	sess := newSession(spec, nil, reader, io.Discard)
	_, err := sess.run(context.Background())
	if agent.CodeOf(err) != agent.CodeTimeout {
		t.Fatalf("timeout err = %v", err)
	}
}

func TestSessionReadsOnlyLFRecords(t *testing.T) {
	frames := readFrames(t, "summary.jsonl")
	// A U+2028 inside a JSON string must not split the record.
	frames = mutate(t, frames, func(record map[string]any) {
		if record["type"] == "message_end" {
			message := record["message"].(map[string]any)
			if message["role"] == "assistant" {
				message["content"] = []any{map[string]any{
					"type": "text",
					"text": "<final_json>{\"claims\":[{\"text\":\"雨\u2028声\",\"quotes\":[\"rain kept its steady rhythm\"]}]}</final_json>",
				}}
			}
		}
	})
	result, err := runReplay(t, replaySpec(), frames, nil)
	if err != nil {
		t.Fatalf("run: %v", err)
	}
	if !strings.Contains(result.Text, "\u2028") {
		t.Fatalf("text = %q", result.Text)
	}
}

func TestNewRejectsUnpinnedConfig(t *testing.T) {
	base := Config{WorkRoot: t.TempDir(), Target: agent.Target{Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini"}}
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
	spec.Model = "another-model"
	if _, err := transport.Run(context.Background(), spec, nil); agent.CodeOf(err) != agent.CodeModelMismatch {
		t.Fatalf("model mismatch err = %v", err)
	}
}
