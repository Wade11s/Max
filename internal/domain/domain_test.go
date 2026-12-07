package domain_test

import (
	"errors"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/Wade11s/Max/internal/domain"
)

var t0 = time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

func at(ms int) time.Time { return t0.Add(time.Duration(ms) * time.Millisecond) }

func item(state domain.ReadingState) domain.ContentItem {
	return domain.ContentItem{
		ID:           "ci_one",
		Type:         domain.ContentBlog,
		Title:        "Title",
		ReadingState: state,
		AcquiredAt:   t0,
		UpdatedAt:    t0,
	}
}

func TestReadingTransitions(t *testing.T) {
	it := item(domain.ReadingUnread)

	open, err := domain.Open(&it, at(1))
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	if it.ReadingState != domain.ReadingReading {
		t.Fatalf("state = %s, want reading", it.ReadingState)
	}
	if it.LastOpenedAt == nil || it.TriagedAt == nil {
		t.Fatalf("open did not set last-opened and triage: %+v", it)
	}
	if open.Kind != domain.EventOpen || open.State != domain.ReadingReading {
		t.Fatalf("open event = %+v", open)
	}

	progress, err := domain.RecordProgress(&it, 4200, at(2))
	if err != nil {
		t.Fatalf("RecordProgress: %v", err)
	}
	if it.ProgressBPS != 4200 || it.ReadingState != domain.ReadingReading {
		t.Fatalf("progress changed state: %+v", it)
	}
	if progress.Kind != domain.EventProgress {
		t.Fatalf("progress event = %+v", progress)
	}

	if _, err := domain.Finish(&it, domain.CompletionRead, at(3)); err != nil {
		t.Fatalf("Finish(read): %v", err)
	}
	if it.ReadingState != domain.ReadingFinished || it.Completion != domain.CompletionRead {
		t.Fatalf("finish state = %+v", it)
	}
	if it.ProgressBPS != 10000 || it.CompletedAt == nil {
		t.Fatalf("finish progress/completion = %+v", it)
	}

	if _, err := domain.Open(&it, at(4)); err != nil {
		t.Fatalf("Open finished: %v", err)
	}
	if it.ReadingState != domain.ReadingFinished || it.Completion != domain.CompletionRead {
		t.Fatalf("ordinary open changed finished state: %+v", it)
	}
	if _, err := domain.Finish(&it, domain.CompletionSkimmed, at(5)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("second Finish err = %v, want ErrState", err)
	}

	if _, err := domain.Reopen(&it, at(6)); err != nil {
		t.Fatalf("Reopen: %v", err)
	}
	if it.ReadingState != domain.ReadingReading || it.Completion != "" || it.CompletedAt != nil {
		t.Fatalf("reopen did not clear completion: %+v", it)
	}
	if it.ProgressBPS != 10000 {
		t.Fatalf("reopen changed progress = %d", it.ProgressBPS)
	}
	if _, err := domain.Reopen(&it, at(7)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("second Reopen err = %v, want ErrState", err)
	}
}

func TestArchiveIsIndependent(t *testing.T) {
	it := item(domain.ReadingUnread)
	if _, err := domain.Archive(&it, true, at(1)); err != nil {
		t.Fatalf("Archive: %v", err)
	}
	if !it.Archived() || it.ReadingState != domain.ReadingUnread {
		t.Fatalf("archive changed reading state: %+v", it)
	}
	if !it.Triaged() {
		t.Fatalf("archive did not triage")
	}

	it = item(domain.ReadingFinished)
	it.Completion = domain.CompletionSkimmed
	completed := at(1)
	it.CompletedAt = &completed
	if _, err := domain.Archive(&it, true, at(2)); err != nil {
		t.Fatalf("Archive finished: %v", err)
	}
	if it.ReadingState != domain.ReadingFinished || it.Completion != domain.CompletionSkimmed {
		t.Fatalf("archive changed finished state: %+v", it)
	}
	if _, err := domain.Archive(&it, false, at(3)); err != nil {
		t.Fatalf("Unarchive: %v", err)
	}
	if it.Archived() {
		t.Fatalf("unarchive left archive time")
	}
}

func TestOpenDoesNotFinish(t *testing.T) {
	it := item(domain.ReadingUnread)
	if _, err := domain.Open(&it, t0); err != nil {
		t.Fatal(err)
	}
	if _, err := domain.RecordProgress(&it, 10000, t0); err != nil {
		t.Fatal(err)
	}
	if it.ReadingState == domain.ReadingFinished {
		t.Fatalf("progress finished the item")
	}
	if it.Completion != "" {
		t.Fatalf("open/progress set completion %q", it.Completion)
	}
}

func TestShortlistTriagesWithoutFinishing(t *testing.T) {
	it := item(domain.ReadingUnread)
	if _, err := domain.Shortlist(&it, true, at(1)); err != nil {
		t.Fatal(err)
	}
	if !it.Shortlisted() || !it.Triaged() || it.ReadingState != domain.ReadingUnread {
		t.Fatalf("shortlist state = %+v", it)
	}
}

func TestLocateQuoteUsesRuneOffsets(t *testing.T) {
	text := "开头 SQLite 是嵌入式数据库 with FTS5。"
	quote := "SQLite 是嵌入式数据库"
	start, end, err := domain.LocateQuote(text, quote, 0)
	if err != nil {
		t.Fatalf("LocateQuote: %v", err)
	}
	if start != 3 {
		t.Fatalf("start = %d, want 3 runes", start)
	}
	if got := string([]rune(text)[start:end]); got != quote {
		t.Fatalf("slice = %q", got)
	}
	if _, _, err := domain.LocateQuote(text, "missing", 0); err == nil {
		t.Fatalf("missing quote found")
	}
}

func TestSplitTextChunksPreservesText(t *testing.T) {
	text := strings.Repeat("SQLite 笔记 and notes. ", 300)
	chunks := domain.SplitTextChunks(text, 1200)
	if len(chunks) < 2 {
		t.Fatalf("chunks = %d", len(chunks))
	}
	if strings.Join(chunks, "") != text {
		t.Fatalf("chunks lose or reorder text")
	}
	for _, chunk := range chunks {
		if n := utf8.RuneCountInString(chunk); n > 1200 {
			t.Fatalf("chunk has %d runes", n)
		}
	}
}

func TestRelationsAreDirectedAndNeedEvidence(t *testing.T) {
	a, err := domain.NewRelation("rl_a", "rs_a", "rs_b", domain.RelationRelated, "cv_1", "cv_2", "same topic", "quote", domain.OriginAgent, "tk_1", t0)
	if err != nil {
		t.Fatalf("NewRelation: %v", err)
	}
	b := a
	b.From, b.To = a.To, a.From
	if a.Key() == b.Key() {
		t.Fatalf("opposite directions share a key")
	}
	if _, err := domain.NewRelation("rl_b", "rs_a", "rs_b", domain.RelationRelated, "cv_1", "cv_2", "", "quote", domain.OriginAgent, "", t0); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("missing rationale err = %v", err)
	}
	dismissal, changed, err := a.Dismiss(at(1))
	if err != nil || !changed {
		t.Fatalf("Dismiss = %v changed=%v", err, changed)
	}
	if dismissal.Key() != b.Key() && dismissal.Key() != a.Key() {
		t.Fatalf("dismissal key = %+v", dismissal.Key())
	}
	if err := a.Pin(at(2)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("pin dismissed err = %v", err)
	}
}

func TestTagMergePlanClassifiesRoles(t *testing.T) {
	source, _ := domain.NewTag("tg_src", "Go", domain.OriginHuman, t0)
	target, _ := domain.NewTag("tg_dst", "Golang", domain.OriginHuman, t0)
	sourceAssignments := []domain.TagAssignment{
		{ID: "ta_1", TagID: source.ID, ResourceID: "rs_1"},
		{ID: "ta_2", TagID: source.ID, ResourceID: "rs_2"},
	}
	targetAssignments := []domain.TagAssignment{
		{ID: "ta_3", TagID: target.ID, ResourceID: "rs_2"},
	}
	plan, err := domain.PlanTagMerge("tm_1", source, target, sourceAssignments, targetAssignments, nil, domain.OriginAgent, at(1))
	if err != nil {
		t.Fatalf("PlanTagMerge: %v", err)
	}
	if plan.Merge.Moved != 1 || plan.Merge.Duplicate != 1 {
		t.Fatalf("counts moved=%d duplicate=%d", plan.Merge.Moved, plan.Merge.Duplicate)
	}
	if plan.Moved[0].TagID != target.ID || plan.Moved[0].MergeRole != domain.MergeMoved {
		t.Fatalf("moved assignment = %+v", plan.Moved[0])
	}
	if plan.Duplicates[0].TagID != source.ID || plan.Duplicates[0].MergeRole != domain.MergeDuplicate {
		t.Fatalf("duplicate assignment = %+v", plan.Duplicates[0])
	}

	merged := source
	merged.MergedInto = target.ID
	prior := plan.Merge
	repeat, err := domain.PlanTagMerge("tm_2", merged, target, nil, nil, &prior, domain.OriginAgent, at(2))
	if err != nil {
		t.Fatalf("repeat PlanTagMerge: %v", err)
	}
	if !repeat.Noop || repeat.Merge.ID != "tm_1" {
		t.Fatalf("repeat plan = %+v", repeat)
	}
	if err := prior.Undo(at(3)); err != nil {
		t.Fatalf("Undo: %v", err)
	}
	if err := prior.Undo(at(4)); !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("second Undo err = %v", err)
	}
}

func TestContentVersionFreezesAtomically(t *testing.T) {
	original := domain.BlobRef{Hash: strings.Repeat("a", 64), Size: 12, MediaType: "text/html"}
	normalized := domain.BlobRef{Hash: strings.Repeat("b", 64), Size: 9, MediaType: "text/plain"}
	v := domain.ContentVersion{
		ID: "vr_one", ContentID: "ci_one", Ordinal: 1,
		State: domain.ExtractionPending, Original: original, CreatedAt: t0,
	}
	if err := v.Finalize(at(1)); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("finalize without a normalized blob err = %v, want ErrInvalid", err)
	}
	if v.State != domain.ExtractionPending || v.FinalizedAt != nil {
		t.Fatalf("failed finalize sealed the version: %+v", v)
	}
	v.Normalized = normalized
	if err := v.Finalize(at(2)); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if v.State != domain.ExtractionSucceeded || v.FinalizedAt == nil {
		t.Fatalf("finalize = %+v", v)
	}
	if err := v.Finalize(at(3)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("second Finalize err = %v, want ErrState", err)
	}
	if err := v.Fail("code", "message", at(4)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("Fail after success err = %v, want ErrState", err)
	}
	if v.State != domain.ExtractionSucceeded || v.Normalized != normalized {
		t.Fatalf("terminal version changed: %+v", v)
	}

	failed := domain.ContentVersion{
		ID: "vr_two", ContentID: "ci_one", Ordinal: 2,
		State: domain.ExtractionPending, Original: original, CreatedAt: t0,
		FinalizedAt: v.FinalizedAt,
	}
	if err := failed.Finalize(at(5)); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("finalize with a finalization time err = %v, want ErrInvalid", err)
	}
	failed.FinalizedAt = nil
	if err := failed.Fail("", "", at(6)); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("fail without detail err = %v, want ErrInvalid", err)
	}
	if failed.State != domain.ExtractionPending || failed.FinalizedAt != nil {
		t.Fatalf("failed fail sealed the version: %+v", failed)
	}
	if err := failed.Fail("restricted", "login required", at(7)); err != nil {
		t.Fatalf("Fail: %v", err)
	}
	if err := failed.Fail("other", "other", at(8)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("second Fail err = %v, want ErrState", err)
	}
}

func TestTaskDedupAndStateMachine(t *testing.T) {
	req := domain.TaskRequest{
		Kind:           domain.TaskSummarize,
		AgentID:        "pi",
		Provider:       "magpie",
		Model:          "dgx-spark/Inkling-2-Mini",
		Language:       "zh-Hans",
		IdempotencyKey: "item:ci_one:summarize",
		ContentID:      "ci_one",
	}
	active := &domain.AgentTask{ID: "tk_1", State: domain.TaskQueued, IdempotencyKey: req.IdempotencyKey}
	sub, err := domain.SubmitTask(active, active, req, "tk_2", t0)
	if err != nil {
		t.Fatalf("reuse: %v", err)
	}
	if !sub.Reused || sub.Task.ID != "tk_1" {
		t.Fatalf("reuse = %+v", sub)
	}
	other := req
	other.IdempotencyKey = "other"
	if _, err := domain.SubmitTask(active, active, other, "tk_2", t0); !errors.Is(err, domain.ErrState) {
		t.Fatalf("key mismatch err = %v", err)
	}
	if _, err := domain.RegenerateTask(active, active, req, "tk_2", t0); !errors.Is(err, domain.ErrState) {
		t.Fatalf("regenerate active err = %v", err)
	}

	done := *active
	if err := domain.TransitionTask(&done, domain.TaskSucceeded, "", "", "", t0); !errors.Is(err, domain.ErrState) {
		t.Fatalf("queued -> succeeded err = %v", err)
	}
	if err := domain.TransitionTask(&done, domain.TaskRunning, "", "", "", t0); err != nil {
		t.Fatal(err)
	}
	if err := domain.TransitionTask(&done, domain.TaskSucceeded, "", "", "", t0); err != nil {
		t.Fatal(err)
	}
	if err := domain.TransitionTask(&done, domain.TaskRunning, "", "", "", t0); !errors.Is(err, domain.ErrState) {
		t.Fatalf("terminal -> running err = %v", err)
	}
	sub, err = domain.SubmitTask(nil, &done, req, "tk_3", at(1))
	if err != nil {
		t.Fatalf("repeat after success: %v", err)
	}
	if !sub.Reused || sub.Task.ID != "tk_1" {
		t.Fatalf("repeat after success = %+v", sub)
	}
	sub, err = domain.RegenerateTask(nil, &done, req, "tk_3", at(1))
	if err != nil {
		t.Fatalf("regenerate: %v", err)
	}
	if sub.Reused || sub.Task.ParentTaskID != "tk_1" {
		t.Fatalf("regenerated task = %+v", sub.Task)
	}
}

func TestReconcileTask(t *testing.T) {
	running := domain.AgentTask{ID: "tk_1", State: domain.TaskRunning, UpdatedAt: t0}
	changed, err := domain.ReconcileTask(&running, at(1))
	if err != nil || !changed {
		t.Fatalf("reconcile = %v changed=%v", err, changed)
	}
	if running.State != domain.TaskFailed || running.ErrorCode != "interrupted" {
		t.Fatalf("reconciled task = %+v", running)
	}
	queued := domain.AgentTask{ID: "tk_2", State: domain.TaskQueued, UpdatedAt: t0}
	changed, err = domain.ReconcileTask(&queued, at(2))
	if err != nil || changed || queued.State != domain.TaskQueued {
		t.Fatalf("queued reconcile = %v changed=%v state=%s", err, changed, queued.State)
	}
	invalid := domain.AgentTask{ID: "tk_3", State: domain.TaskRunning, UpdatedAt: t0}
	changed, err = domain.ReconcileTask(&invalid, time.Time{})
	if err == nil || changed || invalid.State != domain.TaskRunning {
		t.Fatalf("invalid reconcile = %v changed=%v state=%s", err, changed, invalid.State)
	}
}

func TestNoteRevisionConflict(t *testing.T) {
	note, revision, err := domain.NewNote("nt_1", "rs_note", "ci_1", "Title", "body", domain.OriginHuman, t0)
	if err != nil {
		t.Fatalf("NewNote: %v", err)
	}
	if note.Revision != 1 || revision.Revision != 1 {
		t.Fatalf("initial revisions = %d/%d", note.Revision, revision.Revision)
	}
	rev, err := domain.EditNote(&note, 1, "Title 2", "body 2", domain.OriginAgent, "tk_1", at(1))
	if err != nil {
		t.Fatalf("EditNote: %v", err)
	}
	if note.Revision != 2 || rev.ParentRevision != 1 {
		t.Fatalf("revision = %+v note=%+v", rev, note)
	}
	_, err = domain.EditNote(&note, 1, "stale", "stale", domain.OriginAgent, "tk_2", at(2))
	var conflict *domain.RevisionConflict
	if !errors.As(err, &conflict) {
		t.Fatalf("stale edit err = %v", err)
	}
	if conflict.Current != 2 || conflict.CurrentMarkdown != "body 2" {
		t.Fatalf("conflict = %+v", conflict)
	}
	if err := domain.SummarySaveAllowed(false); !errors.Is(err, domain.ErrConfirmationRequired) {
		t.Fatalf("summary save without confirmation err = %v", err)
	}
	if err := domain.SummarySaveAllowed(true); err != nil {
		t.Fatalf("summary save confirmed err = %v", err)
	}
}

func TestSummaryRequiresClaimCitations(t *testing.T) {
	summary := domain.Summary{
		Resource:  "rs_s",
		ContentID: "ci_1",
		TaskID:    "tk_1",
		Version:   1,
		Claims:    []domain.Claim{{Text: "A claim"}},
		AgentID:   "pi",
		ModelID:   "model",
		Language:  "zh-Hans",
		CreatedAt: t0,
	}
	if err := summary.Validate(); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("claim without citation err = %v", err)
	}
	summary.Claims[0].Citations = []domain.Citation{{
		VersionID: "cv_1",
		BlockID:   "tb_1",
		Quote:     "quote",
		StartChar: 4,
		EndChar:   9,
	}}
	if err := summary.Validate(); err != nil {
		t.Fatalf("summary with citation: %v", err)
	}
}
