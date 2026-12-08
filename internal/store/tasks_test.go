package store_test

import (
	"context"
	"errors"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func taskRequest(contentID domain.ContentID, key string) domain.TaskRequest {
	return domain.TaskRequest{
		Kind:           domain.TaskSummarize,
		AgentID:        "pi",
		Provider:       "magpie",
		Model:          "dgx-spark/Inkling-2-Mini",
		Language:       "zh-Hans",
		IdempotencyKey: key,
		ContentID:      contentID,
	}
}

func TestTaskDedupAndTransitions(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Task")
	req := taskRequest(item.ID, "summary:"+string(item.ID))

	first, err := s.SubmitTask(ctx, req, fixed(1))
	if err != nil {
		t.Fatalf("SubmitTask: %v", err)
	}
	if first.Reused || first.Task.State != domain.TaskQueued || first.Task.Attempts != 1 {
		t.Fatalf("first submission = %+v", first)
	}
	again, err := s.SubmitTask(ctx, req, fixed(2))
	if err != nil {
		t.Fatal(err)
	}
	if !again.Reused || again.Task.ID != first.Task.ID {
		t.Fatalf("active reuse = %+v", again)
	}

	running, err := s.StartTask(ctx, first.Task.ID, fixed(3))
	if err != nil {
		t.Fatalf("StartTask: %v", err)
	}
	if running.State != domain.TaskRunning {
		t.Fatalf("running = %+v", running)
	}
	if _, err := s.SubmitTask(ctx, req, fixed(4)); err != nil {
		t.Fatalf("reuse running: %v", err)
	}
	if _, err := s.CompleteTask(ctx, first.Task.ID, "", fixed(5)); err != nil {
		t.Fatalf("CompleteTask: %v", err)
	}
	if _, err := s.StartTask(ctx, first.Task.ID, fixed(6)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("start succeeded err = %v", err)
	}

	repeat, err := s.SubmitTask(ctx, req, fixed(7))
	if err != nil {
		t.Fatalf("submit after success: %v", err)
	}
	if !repeat.Reused || repeat.Task.ID != first.Task.ID {
		t.Fatalf("successful task was not reused: %+v", repeat)
	}
	next, err := s.RegenerateTask(ctx, req, fixed(8))
	if err != nil {
		t.Fatalf("regenerate after success: %v", err)
	}
	if next.Reused || next.Task.ParentTaskID != first.Task.ID {
		t.Fatalf("regenerated task = %+v", next.Task)
	}
	if _, err := s.RegenerateTask(ctx, req, fixed(9)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("regenerate active err = %v", err)
	}
	if _, err := s.CompleteTask(ctx, next.Task.ID, "", fixed(10)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("complete queued err = %v", err)
	}
	cancelled, err := s.CancelTask(ctx, next.Task.ID, fixed(11))
	if err != nil {
		t.Fatalf("CancelTask: %v", err)
	}
	if cancelled.State != domain.TaskCancelled {
		t.Fatalf("cancelled = %+v", cancelled)
	}
	retry, err := s.SubmitTask(ctx, req, fixed(12))
	if err != nil {
		t.Fatalf("retry after cancel: %v", err)
	}
	if retry.Reused || retry.Task.ParentTaskID != next.Task.ID {
		t.Fatalf("retry = %+v", retry.Task)
	}
}

func TestTaskRuntimeAndFirstResultAreStored(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Runtime")
	sub, err := s.SubmitTask(ctx, taskRequest(item.ID, "runtime:"+string(item.ID)), fixed(1))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetTaskRuntime(ctx, sub.Task.ID, domain.RuntimeIdentity{
		Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini", ResponseModel: "",
	}, fixed(2)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("runtime before start err = %v", err)
	}
	if _, err := s.StartTask(ctx, sub.Task.ID, fixed(3)); err != nil {
		t.Fatal(err)
	}
	stored, err := s.SetTaskRuntime(ctx, sub.Task.ID, domain.RuntimeIdentity{
		Provider: "magpie", Model: "dgx-spark/Inkling-2-Mini", ResponseModel: "served-alias",
	}, fixed(4))
	if err != nil {
		t.Fatal(err)
	}
	if stored.Runtime.Provider != "magpie" || stored.Runtime.ResponseModel != "served-alias" {
		t.Fatalf("runtime = %+v", stored.Runtime)
	}
	first, err := s.SetFirstResult(ctx, sub.Task.ID, 1500*time.Millisecond, fixed(5))
	if err != nil {
		t.Fatal(err)
	}
	if first.FirstResultMS != 1500 {
		t.Fatalf("first result = %d", first.FirstResultMS)
	}
	again, err := s.SetFirstResult(ctx, sub.Task.ID, 9000*time.Millisecond, fixed(6))
	if err != nil {
		t.Fatal(err)
	}
	if again.FirstResultMS != 1500 {
		t.Fatalf("first result was overwritten: %d", again.FirstResultMS)
	}
	if again.StartedAt == nil || !again.StartedAt.Equal(fixed(3)) {
		t.Fatalf("started at = %v", again.StartedAt)
	}
	reloaded, err := s.GetTask(ctx, sub.Task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.Runtime.Model != "dgx-spark/Inkling-2-Mini" || reloaded.FirstResultMS != 1500 {
		t.Fatalf("reloaded = %+v", reloaded)
	}
}

func TestQueuedTasksResumeAndRunningTasksInterrupt(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Restart")
	queued, err := s.SubmitTask(ctx, taskRequest(item.ID, "queued:"+string(item.ID)), fixed(1))
	if err != nil {
		t.Fatal(err)
	}
	running, err := s.SubmitTask(ctx, taskRequest(item.ID, "running:"+string(item.ID)), fixed(1))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.StartTask(ctx, running.Task.ID, fixed(2)); err != nil {
		t.Fatal(err)
	}
	pending, err := s.QueuedTasks(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(pending) != 1 || pending[0].ID != queued.Task.ID {
		t.Fatalf("queued = %+v", pending)
	}
	report, err := s.Reconcile(ctx, fixed(9))
	if err != nil {
		t.Fatal(err)
	}
	if report.Interrupted != 1 {
		t.Fatalf("interrupted = %d", report.Interrupted)
	}
	reloaded, err := s.GetTask(ctx, running.Task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.State != domain.TaskFailed || reloaded.ErrorCode != "interrupted" {
		t.Fatalf("interrupted task = %+v", reloaded)
	}
	pending, err = s.QueuedTasks(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(pending) != 1 || pending[0].ID != queued.Task.ID {
		t.Fatalf("queued after reconcile = %+v", pending)
	}
}

func TestListTasksPagesEveryTask(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Pages")
	var newestFirst []domain.TaskID
	for i := 0; i < 3; i++ {
		sub, err := s.SubmitTask(ctx, taskRequest(item.ID, "page:"+string(rune('a'+i))), fixed(i+1))
		if err != nil {
			t.Fatal(err)
		}
		newestFirst = append([]domain.TaskID{sub.Task.ID}, newestFirst...)
	}

	var walk []domain.TaskID
	cursor := ""
	for {
		page, err := s.ListTasks(ctx, store.TaskQuery{Page: store.Page{Size: 1, Cursor: cursor}})
		if err != nil {
			t.Fatalf("ListTasks page: %v", err)
		}
		if len(page.Tasks) != 1 {
			t.Fatalf("page carried %d tasks", len(page.Tasks))
		}
		walk = append(walk, page.Tasks[0].ID)
		if !page.Page.HasMore {
			break
		}
		cursor = page.Page.NextCursor
	}
	if len(walk) != len(newestFirst) {
		t.Fatalf("walked %d tasks, submitted %d: %+v", len(walk), len(newestFirst), walk)
	}
	for i, id := range newestFirst {
		if walk[i] != id {
			t.Fatalf("page %d = %s, want %s (newest first)", i, walk[i], id)
		}
	}
}

func TestQueuedTasksResumeBeyondTheFirstPage(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "reader.db")
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	item := createContent(t, s, "Many queued")
	total := store.MaxPageSize + 1
	submitted := make(map[domain.TaskID]bool, total)
	for i := 0; i < total; i++ {
		sub, err := s.SubmitTask(ctx, taskRequest(item.ID, "many:"+strconv.Itoa(i)), fixed(i+1))
		if err != nil {
			t.Fatal(err)
		}
		submitted[sub.Task.ID] = true
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := store.Open(ctx, path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	pending, err := reopened.QueuedTasks(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(pending) != total {
		t.Fatalf("resumed %d queued tasks, want %d", len(pending), total)
	}
	for _, task := range pending {
		if !submitted[task.ID] {
			t.Fatalf("resumed unknown task %s", task.ID)
		}
		delete(submitted, task.ID)
	}
	if len(submitted) != 0 {
		t.Fatalf("%d queued tasks were left behind", len(submitted))
	}
}

func TestRestartReconciliation(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	path := filepath.Join(dir, "reader.db")
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	item, err := s.CreateContent(ctx, store.CreateContentInput{
		Type: domain.ContentBlog, Title: "Crash", AcquiredAt: fixed(0), Now: fixed(0),
	})
	if err != nil {
		t.Fatal(err)
	}
	runningIDs := []domain.TaskID{}
	for i := 0; i < 2; i++ {
		sub, err := s.SubmitTask(ctx, taskRequest(item.ID, "task-"+string(rune('a'+i))), fixed(1))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := s.StartTask(ctx, sub.Task.ID, fixed(2)); err != nil {
			t.Fatal(err)
		}
		runningIDs = append(runningIDs, sub.Task.ID)
	}
	queued, err := s.SubmitTask(ctx, taskRequest(item.ID, "task-queued"), fixed(3))
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}

	reopened, err := store.Open(ctx, path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer reopened.Close()
	report, err := reopened.Reconcile(ctx, fixed(10))
	if err != nil {
		t.Fatalf("Reconcile: %v", err)
	}
	if report.Interrupted != 2 {
		t.Fatalf("interrupted = %d", report.Interrupted)
	}
	for _, id := range runningIDs {
		task, err := reopened.GetTask(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		if task.State != domain.TaskFailed || task.ErrorCode != "interrupted" {
			t.Fatalf("reconciled task = %+v", task)
		}
	}
	stillQueued, err := reopened.GetTask(ctx, queued.Task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stillQueued.State != domain.TaskQueued {
		t.Fatalf("queued task changed: %+v", stillQueued)
	}
	second, err := reopened.Reconcile(ctx, fixed(11))
	if err != nil {
		t.Fatal(err)
	}
	if second.Interrupted != 0 {
		t.Fatalf("second reconcile interrupted = %d", second.Interrupted)
	}
	tasks, err := reopened.ListTasks(ctx, store.TaskQuery{Page: store.Page{Size: 10}})
	if err != nil {
		t.Fatal(err)
	}
	if len(tasks.Tasks) != 3 {
		t.Fatalf("task rows after reconcile = %d", len(tasks.Tasks))
	}
}

func TestSubmitRelationTaskRejectsOtherKinds(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Relation submission")

	req := taskRequest(item.ID, "relations:reject")
	if _, err := s.SubmitRelationTask(ctx, req, fixed(1)); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("summary kind err = %v", err)
	}
	req.Kind = domain.TaskDiscoverRelations
	submission, err := s.SubmitRelationTask(ctx, req, fixed(2))
	if err != nil {
		t.Fatalf("SubmitRelationTask: %v", err)
	}
	if submission.Task.Kind != domain.TaskDiscoverRelations {
		t.Fatalf("submission = %+v", submission.Task)
	}
}
