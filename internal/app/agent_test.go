package app

import (
	"context"
	"errors"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

type fakeAgent struct {
	mu    sync.Mutex
	specs []agent.RunSpec
	run   func(context.Context, agent.RunSpec, agent.Sink) (agent.RawResult, error)
}

func (f *fakeAgent) Run(ctx context.Context, spec agent.RunSpec, sink agent.Sink) (agent.RawResult, error) {
	f.mu.Lock()
	f.specs = append(f.specs, spec)
	f.mu.Unlock()
	if sink != nil {
		sink.Emit(agent.Event{Kind: agent.EventIdentity, Provider: spec.Provider, Model: spec.Model})
	}
	return f.run(ctx, spec, sink)
}

func (f *fakeAgent) lastSpec() agent.RunSpec {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.specs) == 0 {
		return agent.RunSpec{}
	}
	return f.specs[len(f.specs)-1]
}

func (f *fakeAgent) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.specs)
}

func okAgent(text string) *fakeAgent {
	return &fakeAgent{run: func(_ context.Context, spec agent.RunSpec, sink agent.Sink) (agent.RawResult, error) {
		if sink != nil {
			sink.Emit(agent.Event{Kind: agent.EventFirstText, Text: "x", Elapsed: 5 * time.Millisecond})
		}
		return agent.RawResult{
			Text: text, Provider: spec.Provider, Model: spec.Model, StopReason: "stop",
			FirstResult: 5 * time.Millisecond, Duration: 10 * time.Millisecond,
		}, nil
	}}
}

func agentReader(t *testing.T, dir string, runner agent.Runner) *Reader {
	t.Helper()
	r, err := Open(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if runner != nil {
		r.agentRunners[domain.AgentPi] = runner
	}
	t.Cleanup(func() { r.Close() })
	return r
}

func startReader(t *testing.T, r *Reader) {
	t.Helper()
	if _, err := r.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func seedReadable(t *testing.T, r *Reader, title string, paragraphs ...string) ItemView {
	t.Helper()
	ctx := context.Background()
	item, err := r.store.CreateContent(ctx, store.CreateContentInput{
		Type:       domain.ContentBlog,
		Title:      title,
		Source:     "https://example.com/" + strings.ReplaceAll(title, " ", "-"),
		AcquiredAt: r.now(),
		Now:        r.now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	text := strings.Join(paragraphs, "\n\n")
	original, err := r.blobs.PutBytes(ctx, []byte("<html>"+text+"</html>"))
	if err != nil {
		t.Fatal(err)
	}
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: "text/html"},
		Parser:    "go-readability/v2",
		Sanitizer: "sanitizer/v1",
		Now:       r.now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	var blocks []domain.TextBlock
	var chunks []domain.TextChunk
	cursor := 0
	for index, paragraph := range paragraphs {
		runes := []rune(paragraph)
		block := domain.TextBlock{
			ID:        domain.NewBlockID(),
			ContentID: item.ID,
			VersionID: version.ID,
			Index:     index,
			StartChar: cursor,
			EndChar:   cursor + len(runes),
			Anchor:    "p-" + string(rune('a'+index)),
		}
		blocks = append(blocks, block)
		chunks = append(chunks, domain.BuildChunks(block, paragraph)...)
		cursor += len(runes) + 2
	}
	normalized, err := r.blobs.PutBytes(ctx, []byte(strings.Join(paragraphs, "\n\n")))
	if err != nil {
		t.Fatal(err)
	}
	if err := r.store.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID:  version.ID,
		Normalized: domain.BlobRef{Hash: normalized.Hash, Size: normalized.Size, MediaType: "text/plain"},
		Blocks:     blocks,
		Chunks:     chunks,
		Title:      title,
		Now:        r.now(),
	}); err != nil {
		t.Fatal(err)
	}
	view, err := r.GetItem(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if view.Readable == nil {
		t.Fatalf("seeded item is not readable")
	}
	return view
}

func waitTask(t *testing.T, r *Reader, id domain.TaskID, want domain.TaskState) domain.AgentTask {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		task, err := r.store.GetTask(context.Background(), id)
		if err != nil {
			t.Fatal(err)
		}
		if task.State == want {
			return task
		}
		if !task.State.Active() {
			t.Fatalf("task ended %s while waiting for %s (%s: %s)", task.State, want, task.ErrorCode, task.ErrorMessage)
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("task %s never reached %s", id, want)
	return domain.AgentTask{}
}

func summaryEnvelope(quote string) string {
	return `<final_json>{"claims":[{"text":"港口在黎明开放。","quotes":["` + quote + `"]}]}</final_json>`
}

func TestAgentSummaryCommitsCitationsAndReuses(t *testing.T) {
	dir := t.TempDir()
	runner := okAgent(summaryEnvelope("The ferry left at six."))
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Harbor", "The harbor opened at dawn.", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	var task TaskView
	var firstResource domain.ResourceID
	var latest domain.Summary

	t.Run("requires provider disclosure", func(t *testing.T) {
		if _, err := r.SubmitSummary(ctx, view.Item.ID, false, ""); agent.CodeOf(err) != agent.CodeProviderDisclosureNeeded {
			t.Fatalf("run before disclosure err = %v", err)
		}
		if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("commits the summary with citations", func(t *testing.T) {
		var err error
		task, err = r.SubmitSummary(ctx, view.Item.ID, false, "")
		if err != nil {
			t.Fatalf("SubmitSummary: %v", err)
		}
		done := waitTask(t, r, task.ID, domain.TaskSucceeded)
		if done.ResultResource == "" || done.Runtime.Provider != "magpie" || done.Runtime.Model != "dgx-spark/Inkling-2-Mini" {
			t.Fatalf("task = %+v", done)
		}
		if done.FirstResultMS <= 0 {
			t.Fatalf("first result was not recorded: %+v", done)
		}
		summary, found, err := r.store.LatestSummary(ctx, view.Item.ID)
		if err != nil || !found {
			t.Fatalf("LatestSummary found=%v err=%v", found, err)
		}
		firstResource = summary.Resource
		claims, err := r.store.ListSummaryClaims(ctx, summary.Resource, store.Page{Size: 10})
		if err != nil || len(claims.Claims) != 1 {
			t.Fatalf("claims = %+v err=%v", claims.Claims, err)
		}
		citations, err := r.store.ListSummaryCitations(ctx, summary.Resource, 0, store.Page{Size: 10})
		if err != nil || len(citations.Citations) != 1 {
			t.Fatalf("citations = %+v err=%v", citations.Citations, err)
		}
		if citations.Citations[0].Quote != "The ferry left at six." || citations.Citations[0].VersionID != view.Readable.ID {
			t.Fatalf("citation = %+v", citations.Citations[0])
		}
		if summary.AgentID != "pi" || summary.ModelID != "dgx-spark/Inkling-2-Mini" {
			t.Fatalf("summary identity = %+v", summary)
		}
	})

	t.Run("equivalent submission reuses the task", func(t *testing.T) {
		again, err := r.SubmitSummary(ctx, view.Item.ID, false, "")
		if err != nil {
			t.Fatal(err)
		}
		if again.ID != task.ID {
			t.Fatalf("equivalent submission = %s, want %s", again.ID, task.ID)
		}
		if before := runner.count(); before != 1 {
			t.Fatalf("runner calls = %d", before)
		}
	})

	t.Run("regenerate creates a new version", func(t *testing.T) {
		second, err := r.SubmitSummary(ctx, view.Item.ID, true, "")
		if err != nil {
			t.Fatalf("regenerate: %v", err)
		}
		if second.ID == task.ID {
			t.Fatal("regenerate reused the previous task")
		}
		waitTask(t, r, second.ID, domain.TaskSucceeded)
		regenerated, _, err := r.store.LatestSummary(ctx, view.Item.ID)
		if err != nil {
			t.Fatal(err)
		}
		latest = regenerated
		if latest.Version != 2 || latest.Resource == firstResource {
			t.Fatalf("regenerated summary = %+v", latest)
		}
		if runner.count() != 2 {
			t.Fatalf("runner calls after regenerate = %d", runner.count())
		}
	})

	t.Run("saving to a note needs confirmation", func(t *testing.T) {
		if _, err := r.SaveSummaryToNote(ctx, latest.Resource, false); !errors.Is(err, domain.ErrConfirmationRequired) {
			t.Fatalf("unconfirmed save err = %v", err)
		}
		note, err := r.SaveSummaryToNote(ctx, latest.Resource, true)
		if err != nil {
			t.Fatalf("confirmed save: %v", err)
		}
		if !strings.Contains(note.Note.Markdown, "港口在黎明开放。") ||
			!strings.Contains(note.Note.Markdown, "dgx-spark/Inkling-2-Mini") {
			t.Fatalf("note markdown = %q", note.Note.Markdown)
		}
	})
}

func TestAgentChatKeepsVisibleHistoryAndSelection(t *testing.T) {
	dir := t.TempDir()
	runner := okAgent(`<final_json>{"message":"渡轮六点离港。","quotes":["The ferry left at six."]}</final_json>`)
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Harbor chat", "The harbor opened at dawn.", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	block := domain.TextBlock{}
	quote := "The ferry left at six."
	var state AgentState

	t.Run("records the visible turns with the selection", func(t *testing.T) {
		fields, err := r.ReadItem(ctx, view.Item.ID, "")
		if err != nil || len(fields.Blocks) < 2 {
			t.Fatalf("ReadItem err=%v blocks=%d", err, len(fields.Blocks))
		}
		block = fields.Blocks[1]
		task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{
			Question: "When did the ferry leave?",
			BlockID:  block.ID,
			Quote:    quote,
			Start:    block.StartChar,
			End:      block.StartChar + len([]rune(quote)),
		}, "")
		if err != nil {
			t.Fatalf("SubmitChat: %v", err)
		}
		waitTask(t, r, task.ID, domain.TaskSucceeded)
		state, err = r.AgentState(ctx, view.Item.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(state.Chat) != 2 {
			t.Fatalf("chat = %+v", state.Chat)
		}
		if state.Chat[0].Role != domain.ChatUser || state.Chat[0].Text != "When did the ferry leave?" {
			t.Fatalf("user turn = %+v", state.Chat[0])
		}
		if state.Chat[1].Role != domain.ChatAssistant || state.Chat[1].AgentID != "pi" ||
			state.Chat[1].ModelID != "dgx-spark/Inkling-2-Mini" || len(state.Chat[1].Citations) != 1 {
			t.Fatalf("assistant turn = %+v", state.Chat[1])
		}
		if spec := runner.lastSpec(); spec.Context.Selection == nil || spec.Context.Selection.Quote != quote {
			t.Fatalf("selection was not packed: %+v", spec.Context.Selection)
		}
	})

	t.Run("second question sees history without itself", func(t *testing.T) {
		task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: "And the harbor?"}, "")
		if err != nil {
			t.Fatalf("second chat: %v", err)
		}
		waitTask(t, r, task.ID, domain.TaskSucceeded)
		spec := runner.lastSpec()
		if len(spec.Context.History) != 2 {
			t.Fatalf("history = %+v", spec.Context.History)
		}
		for _, turn := range spec.Context.History {
			if strings.Contains(turn.Text, "And the harbor?") {
				t.Fatalf("the current question leaked into history: %+v", spec.Context.History)
			}
		}
	})

	t.Run("saves only the reply to a note", func(t *testing.T) {
		if _, err := r.SaveChatToNote(ctx, state.Chat[0].ID, true); !errors.Is(err, domain.ErrInvalid) {
			t.Fatalf("saving a user turn err = %v", err)
		}
		note, err := r.SaveChatToNote(ctx, state.Chat[1].ID, true)
		if err != nil {
			t.Fatalf("save chat: %v", err)
		}
		if !strings.Contains(note.Note.Markdown, "渡轮六点离港。") {
			t.Fatalf("chat note = %q", note.Note.Markdown)
		}
	})
}

func TestAgentChatHistoryKeepsTheNewestTurns(t *testing.T) {
	dir := t.TempDir()
	runner := okAgent(`<final_json>{"message":"渡轮六点离港。","quotes":["The ferry left at six."]}</final_json>`)
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Long chat", "The harbor opened at dawn.", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	questions := []string{"q1 harbor", "q2 ferry", "q3 dawn", "q4 pier", "q5 crew", "q6 tide", "q7 gulls", "q8 bell"}
	for _, question := range questions[:len(questions)-1] {
		task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: question}, "")
		if err != nil {
			t.Fatalf("submit %q: %v", question, err)
		}
		waitTask(t, r, task.ID, domain.TaskSucceeded)
	}
	last := questions[len(questions)-1]
	task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: last}, "")
	if err != nil {
		t.Fatalf("submit %q: %v", last, err)
	}
	waitTask(t, r, task.ID, domain.TaskSucceeded)
	history := runner.lastSpec().Context.History
	if len(history) != AgentHistoryTurns {
		t.Fatalf("history has %d turns: %+v", len(history), history)
	}
	want := []string{questions[4], questions[5], questions[6]}
	for i, question := range want {
		turn := history[i*2]
		if turn.Role != string(domain.ChatUser) || turn.Text != question {
			t.Fatalf("history turn %d = %+v, want the user turn %q", i*2, turn, question)
		}
		if history[i*2+1].Role != string(domain.ChatAssistant) {
			t.Fatalf("history turn %d = %+v, want an assistant turn", i*2+1, history[i*2+1])
		}
	}
	for _, turn := range history {
		if strings.Contains(turn.Text, last) {
			t.Fatalf("the current question leaked into history: %+v", history)
		}
		if strings.Contains(turn.Text, questions[0]) || strings.Contains(turn.Text, questions[3]) {
			t.Fatalf("history kept a turn older than the newest six: %+v", history)
		}
	}
}

func TestAgentQueueKeepsEverySubmission(t *testing.T) {
	dir := t.TempDir()
	gate := make(chan struct{})
	started := make(chan struct{}, 1)
	runner := &fakeAgent{run: func(ctx context.Context, spec agent.RunSpec, _ agent.Sink) (agent.RawResult, error) {
		select {
		case started <- struct{}{}:
		default:
		}
		select {
		case <-gate:
		case <-ctx.Done():
			return agent.RawResult{}, agent.ErrCancelled
		}
		return agent.RawResult{Text: `<final_json>{"message":"渡轮六点离港。","quotes":["The ferry left at six."]}</final_json>`,
			Provider: spec.Provider, Model: spec.Model, StopReason: "stop"}, nil
	}}
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Burst", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	ids := make([]domain.TaskID, 0, 70)
	submit := func(question string) {
		t.Helper()
		task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: question}, "")
		if err != nil {
			t.Fatalf("submit %q: %v", question, err)
		}
		ids = append(ids, task.ID)
	}
	submit("burst gate")
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("the first run never started")
	}
	total := 70
	for i := 1; i < total; i++ {
		submit("burst " + strconv.Itoa(i))
	}
	close(gate)
	for _, id := range ids {
		waitTask(t, r, id, domain.TaskSucceeded)
	}
	if runner.count() != total {
		t.Fatalf("runner calls = %d, want %d", runner.count(), total)
	}
}

func TestAgentRestartResumesEveryQueuedTask(t *testing.T) {
	dir := t.TempDir()
	runner := okAgent(summaryEnvelope("The ferry left at six."))
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Restart many", "The ferry left at six.")
	ctx := context.Background()
	const total = 70
	ids := make([]domain.TaskID, 0, total)
	for i := 0; i < total; i++ {
		sub, err := r.store.SubmitTask(ctx, domain.TaskRequest{
			Kind: domain.TaskSummarize, AgentID: "pi", Provider: "magpie",
			Model: "dgx-spark/Inkling-2-Mini", Language: "zh-Hans",
			IdempotencyKey: "restart-many:" + strconv.Itoa(i), ContentID: view.Item.ID,
		}, r.now())
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, sub.Task.ID)
	}
	if err := r.Close(); err != nil {
		t.Fatal(err)
	}
	reopened := agentReader(t, dir, runner)
	report, err := reopened.Start(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if report.ResumedTasks != total {
		t.Fatalf("resumed %d tasks, want %d", report.ResumedTasks, total)
	}
	for _, id := range ids {
		waitTask(t, reopened, id, domain.TaskSucceeded)
	}
	if runner.count() != total {
		t.Fatalf("runner calls = %d, want %d", runner.count(), total)
	}
}

func TestAgentCancellationWritesNoArtifact(t *testing.T) {
	dir := t.TempDir()
	started := make(chan struct{}, 1)
	runner := &fakeAgent{run: func(ctx context.Context, spec agent.RunSpec, sink agent.Sink) (agent.RawResult, error) {
		if sink != nil {
			sink.Emit(agent.Event{Kind: agent.EventFirstText, Text: "x", Elapsed: time.Millisecond})
		}
		started <- struct{}{}
		<-ctx.Done()
		return agent.RawResult{}, agent.ErrCancelled
	}}
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Cancel", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	task, err := r.SubmitSummary(ctx, view.Item.ID, false, "")
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("runner never started")
	}
	waitTask(t, r, task.ID, domain.TaskRunning)
	cancelled, err := r.CancelAgentTask(ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !cancelled.State.Active() && cancelled.State != domain.TaskCancelled {
		t.Fatalf("cancel returned %s", cancelled.State)
	}
	done := waitTask(t, r, task.ID, domain.TaskCancelled)
	if done.ResultResource != "" {
		t.Fatalf("cancelled task has a result: %+v", done)
	}
	if _, found, err := r.store.LatestSummary(ctx, view.Item.ID); err != nil || found {
		t.Fatalf("cancellation wrote a summary: found=%v err=%v", found, err)
	}
}

func TestAgentRestartInterruptsRunningAndResumesQueued(t *testing.T) {
	dir := t.TempDir()
	runner := okAgent(summaryEnvelope("The ferry left at six."))
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Restart", "The ferry left at six.")
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	request := func(key string) domain.TaskRequest {
		return domain.TaskRequest{
			Kind: domain.TaskSummarize, AgentID: "pi", Provider: "magpie",
			Model: "dgx-spark/Inkling-2-Mini", Language: "zh-Hans",
			IdempotencyKey: key, ContentID: view.Item.ID,
		}
	}
	running, err := r.store.SubmitTask(ctx, request("running-restart"), r.now())
	if err != nil {
		t.Fatal(err)
	}
	if _, err := r.store.StartTask(ctx, running.Task.ID, r.now()); err != nil {
		t.Fatal(err)
	}
	queued, err := r.store.SubmitTask(ctx, request("queued-restart"), r.now())
	if err != nil {
		t.Fatal(err)
	}
	if err := r.Close(); err != nil {
		t.Fatal(err)
	}
	reopened := agentReader(t, dir, runner)
	startReader(t, reopened)

	t.Run("interrupts the running task", func(t *testing.T) {
		interrupted := waitTask(t, reopened, running.Task.ID, domain.TaskFailed)
		if interrupted.ErrorCode != "interrupted" {
			t.Fatalf("interrupted task = %+v", interrupted)
		}
		if interrupted.ResultResource != "" {
			t.Fatalf("interrupted task has a result: %+v", interrupted)
		}
	})

	t.Run("resumes the queued task without rerunning the interrupted one", func(t *testing.T) {
		done := waitTask(t, reopened, queued.Task.ID, domain.TaskSucceeded)
		if done.ResultResource == "" {
			t.Fatalf("resumed task = %+v", done)
		}
		if runner.count() != 1 {
			t.Fatalf("runner calls = %d, the interrupted task must not rerun", runner.count())
		}
	})
}

func TestAgentDefaultAgentRoutesWithoutFallback(t *testing.T) {
	ctx := context.Background()
	t.Run("the selected agent runs the task", func(t *testing.T) {
		dir := t.TempDir()
		piRunner := okAgent(summaryEnvelope("The ferry left at six."))
		r := agentReader(t, dir, piRunner)
		fxRunner := okAgent(summaryEnvelope("The ferry left at six."))
		r.agentRunners[domain.AgentFx] = fxRunner
		view := seedReadable(t, r, "Defaults", "The ferry left at six.")
		startReader(t, r)
		if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
			t.Fatal(err)
		}
		settings, err := r.SetDefaultAgent(ctx, string(domain.TaskSummarize), string(domain.AgentFx))
		if err != nil {
			t.Fatal(err)
		}
		if settings.Defaults.Summarize != domain.AgentFx || settings.Defaults.Chat != domain.AgentPi {
			t.Fatalf("settings = %+v", settings)
		}
		task, err := r.SubmitSummary(ctx, view.Item.ID, false, "")
		if err != nil {
			t.Fatal(err)
		}
		done := waitTask(t, r, task.ID, domain.TaskSucceeded)
		if done.AgentID != string(domain.AgentFx) {
			t.Fatalf("task agent = %q", done.AgentID)
		}
		if fxRunner.count() != 1 || piRunner.count() != 0 {
			t.Fatalf("fx runs = %d, pi runs = %d", fxRunner.count(), piRunner.count())
		}
		if fxRunner.lastSpec().Kind != domain.TaskSummarize {
			t.Fatalf("fx spec = %+v", fxRunner.lastSpec())
		}
	})
	t.Run("a failed agent never falls back", func(t *testing.T) {
		dir := t.TempDir()
		piRunner := okAgent(summaryEnvelope("The ferry left at six."))
		r := agentReader(t, dir, piRunner)
		fxRunner := &fakeAgent{run: func(context.Context, agent.RunSpec, agent.Sink) (agent.RawResult, error) {
			return agent.RawResult{}, agent.Errorf(agent.CodeProviderFailed, "the provider failed")
		}}
		r.agentRunners[domain.AgentFx] = fxRunner
		view := seedReadable(t, r, "Fallback", "The ferry left at six.")
		startReader(t, r)
		if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
			t.Fatal(err)
		}
		if _, err := r.SetDefaultAgent(ctx, string(domain.TaskChat), string(domain.AgentFx)); err != nil {
			t.Fatal(err)
		}
		task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: "Who?"}, "")
		if err != nil {
			t.Fatal(err)
		}
		done := waitTask(t, r, task.ID, domain.TaskFailed)
		if done.ErrorCode != string(agent.CodeProviderFailed) {
			t.Fatalf("failure = %+v", done)
		}
		if fxRunner.count() != 1 || piRunner.count() != 0 {
			t.Fatalf("fx runs = %d, pi runs = %d", fxRunner.count(), piRunner.count())
		}
		if _, err := r.SetDefaultAgent(ctx, "synthesize", "pi"); !errors.Is(err, domain.ErrInvalid) {
			t.Fatalf("unknown kind err = %v", err)
		}
	})
	t.Run("an agent without a runner is refused", func(t *testing.T) {
		dir := t.TempDir()
		r := agentReader(t, dir, okAgent(summaryEnvelope("The ferry left at six.")))
		delete(r.agentRunners, domain.AgentFx)
		view := seedReadable(t, r, "Unavailable", "The ferry left at six.")
		startReader(t, r)
		if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
			t.Fatal(err)
		}
		if _, err := r.SetDefaultAgent(ctx, string(domain.TaskChat), string(domain.AgentFx)); err != nil {
			t.Fatal(err)
		}
		if _, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: "Who?"}, ""); agent.CodeOf(err) != agent.CodeUnsupportedAgent {
			t.Fatalf("unsupported default err = %v", err)
		}
	})
}

func TestAgentPartialCoverageIsVisible(t *testing.T) {
	dir := t.TempDir()
	r := agentReader(t, dir, okAgent(summaryEnvelope("The ferry left at six.")))
	view := seedReadable(t, r, "Long", "The ferry left at six.", strings.Repeat("Filler sentence. ", 4000))
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	task, err := r.SubmitSummary(ctx, view.Item.ID, false, "")
	if err != nil {
		t.Fatal(err)
	}
	waitTask(t, r, task.ID, domain.TaskSucceeded)
	summary, found, err := r.store.LatestSummary(ctx, view.Item.ID)
	if err != nil || !found {
		t.Fatalf("summary found=%v err=%v", found, err)
	}
	if !summary.Partial || !strings.Contains(summary.Coverage, "blocks") {
		t.Fatalf("coverage = %+v", summary)
	}
	state, err := r.AgentState(ctx, view.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if state.Summary == nil || !state.Summary.Partial {
		t.Fatalf("state summary = %+v", state.Summary)
	}
}

func TestAgentStateLabelsChatCoverage(t *testing.T) {
	dir := t.TempDir()
	r := agentReader(t, dir, okAgent(summaryEnvelope("The ferry left at six.")))
	long := seedReadable(t, r, "Long chat", "The ferry left at six.", strings.Repeat("Filler sentence. ", 4000))
	short := seedReadable(t, r, "Short chat", "The ferry left at six.", "It returned at nine.")
	ctx := context.Background()
	state, err := r.AgentState(ctx, long.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !state.ContextPartial || !strings.Contains(state.ContextCoverage, "1 of 2 blocks") {
		t.Fatalf("long item coverage = %v %q", state.ContextPartial, state.ContextCoverage)
	}
	state, err = r.AgentState(ctx, short.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if state.ContextPartial || state.ContextCoverage != "" {
		t.Fatalf("short item coverage = %v %q", state.ContextPartial, state.ContextCoverage)
	}
}

func TestAgentChatStreamsDecodedAnswerWhileRunning(t *testing.T) {
	dir := t.TempDir()
	release := make(chan struct{})
	streamed := make(chan struct{})
	final := `<final_json>{"message":"渡轮六点出发。","quotes":["The ferry left at six."]}</final_json>`
	runner := &fakeAgent{run: func(ctx context.Context, spec agent.RunSpec, sink agent.Sink) (agent.RawResult, error) {
		sink.Emit(agent.Event{Kind: agent.EventFirstText, Elapsed: 5 * time.Millisecond})
		for _, delta := range []string{"<final", "_json>{\"mess", "age\":\"\\u6e21\\u8f6e", "六点"} {
			sink.Emit(agent.Event{Kind: agent.EventTextDelta, Text: delta})
		}
		close(streamed)
		select {
		case <-release:
		case <-ctx.Done():
			return agent.RawResult{}, ctx.Err()
		}
		return agent.RawResult{Text: final, Provider: spec.Provider, Model: spec.Model, StopReason: "stop",
			FirstResult: 5 * time.Millisecond, Duration: 10 * time.Millisecond}, nil
	}}
	r := agentReader(t, dir, runner)
	view := seedReadable(t, r, "Streaming", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: "何时出发？"}, "")
	if err != nil {
		t.Fatal(err)
	}
	<-streamed
	state, err := r.AgentState(ctx, view.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if state.Active == nil || state.Active.StreamText != "渡轮六点" {
		t.Fatalf("active stream = %+v", state.Active)
	}
	close(release)
	waitTask(t, r, task.ID, domain.TaskSucceeded)
	if got := r.streamText(task.ID); got != "" {
		t.Fatalf("stream kept after success: %q", got)
	}
	state, err = r.AgentState(ctx, view.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if state.Active != nil || len(state.Chat) == 0 || state.Chat[len(state.Chat)-1].Text != "渡轮六点出发。" {
		t.Fatalf("after success active=%+v chat=%+v", state.Active, state.Chat)
	}
}

func TestAgentInvalidOutputLeavesNoArtifact(t *testing.T) {
	dir := t.TempDir()
	r := agentReader(t, dir, okAgent(`<final_json>{"claims":[{"text":"港口在黎明开放。","quotes":["The ferry left at nine."]}]}</final_json>`))
	view := seedReadable(t, r, "Invented", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	task, err := r.SubmitSummary(ctx, view.Item.ID, false, "")
	if err != nil {
		t.Fatal(err)
	}
	failed := waitTask(t, r, task.ID, domain.TaskFailed)
	if failed.ErrorCode != string(agent.CodeInvalidOutput) {
		t.Fatalf("failure = %+v", failed)
	}
	if _, found, err := r.store.LatestSummary(ctx, view.Item.ID); err != nil || found {
		t.Fatalf("invalid output wrote a summary: found=%v err=%v", found, err)
	}
}

func TestAgentChatBareJSONLeavesNoReply(t *testing.T) {
	dir := t.TempDir()
	r := agentReader(t, dir, okAgent(`{"message":"渡轮六点离港。","quotes":["The ferry left at six."]}`))
	view := seedReadable(t, r, "Bare chat", "The harbor opened at dawn.", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	task, err := r.SubmitChat(ctx, view.Item.ID, ChatInput{Question: "When did the ferry leave?"}, "")
	if err != nil {
		t.Fatalf("SubmitChat: %v", err)
	}
	failed := waitTask(t, r, task.ID, domain.TaskFailed)
	if failed.ErrorCode != string(agent.CodeInvalidOutput) ||
		failed.ErrorMessage != "the answer has no final_json envelope" {
		t.Fatalf("failure = %+v", failed)
	}
	state, err := r.AgentState(ctx, view.Item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Chat) != 1 || state.Chat[0].Role != domain.ChatUser {
		t.Fatalf("bare JSON wrote a reply: %+v", state.Chat)
	}
}

func TestAgentLanguageOverride(t *testing.T) {
	dir := t.TempDir()
	r := agentReader(t, dir, okAgent(`<final_json>{"claims":[{"text":"The ferry left at six.","quotes":["The ferry left at six."]}]}</final_json>`))
	view := seedReadable(t, r, "English", "The ferry left at six.")
	startReader(t, r)
	ctx := context.Background()
	if _, err := r.AcknowledgeProvider(ctx, true); err != nil {
		t.Fatal(err)
	}
	task, err := r.SubmitSummary(ctx, view.Item.ID, false, "en")
	if err != nil {
		t.Fatal(err)
	}
	done := waitTask(t, r, task.ID, domain.TaskSucceeded)
	summary, err := r.store.GetSummary(context.Background(), done.ResultResource)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Language != "en" {
		t.Fatalf("language = %q", summary.Language)
	}
}

func TestAgentModelSelectionDefaultsToTheTarget(t *testing.T) {
	if err := os.Unsetenv(EnvAgentModel); err != nil {
		t.Fatal(err)
	}
	cfg, err := LoadAgentConfig()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Target.Name() != AcceptanceAgentModel {
		t.Fatalf("target = %q", cfg.Target.Name())
	}
	if err := os.Setenv(EnvAgentModel, "magpie/dgx-spark/Inkling-2-Mini"); err != nil {
		t.Fatal(err)
	}
	defer os.Unsetenv(EnvAgentModel)
	cfg, err = LoadAgentConfig()
	if err != nil || cfg.Target.Model != "dgx-spark/Inkling-2-Mini" {
		t.Fatalf("cfg = %+v err=%v", cfg, err)
	}
	if err := os.Setenv(EnvAgentModel, "model-without-provider"); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadAgentConfig(); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("bad model err = %v", err)
	}
}
