package domain

import "time"

type TaskKind string

const (
	TaskSummarize         TaskKind = "summarize"
	TaskChat              TaskKind = "chat"
	TaskDiscoverRelations TaskKind = "discover_relations"
)

func (k TaskKind) Valid() bool {
	return k == TaskSummarize || k == TaskChat || k == TaskDiscoverRelations
}

type TaskState string

const (
	TaskQueued    TaskState = "queued"
	TaskRunning   TaskState = "running"
	TaskSucceeded TaskState = "succeeded"
	TaskFailed    TaskState = "failed"
	TaskCancelled TaskState = "cancelled"
)

func (s TaskState) Valid() bool {
	switch s {
	case TaskQueued, TaskRunning, TaskSucceeded, TaskFailed, TaskCancelled:
		return true
	}
	return false
}

func (s TaskState) Active() bool { return s == TaskQueued || s == TaskRunning }

type AgentTask struct {
	ID             TaskID
	Kind           TaskKind
	State          TaskState
	AgentID        string
	Provider       string
	Model          string
	Language       string
	IdempotencyKey string
	ContentID      ContentID
	ParentTaskID   TaskID
	ResultResource ResourceID
	Attempts       int
	ErrorCode      string
	ErrorMessage   string
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

type TaskRequest struct {
	Kind           TaskKind
	AgentID        string
	Provider       string
	Model          string
	Language       string
	IdempotencyKey string
	ContentID      ContentID
	Regenerate     bool
}

type TaskSubmission struct {
	Task   AgentTask
	Reused bool
}

// PlanTaskSubmission reuses an active task for an equivalent request. An
// explicit regeneration links a new task and is refused while one is active.
func PlanTaskSubmission(active, latest *AgentTask, req TaskRequest, id TaskID, now time.Time) (TaskSubmission, error) {
	if !req.Kind.Valid() {
		return TaskSubmission{}, invalidf("task kind %q", req.Kind)
	}
	if req.IdempotencyKey == "" {
		return TaskSubmission{}, invalidf("idempotency key is empty")
	}
	if req.AgentID == "" || req.Provider == "" || req.Model == "" || req.Language == "" {
		return TaskSubmission{}, invalidf("task must record agent, provider, model, and language")
	}
	if now.IsZero() {
		return TaskSubmission{}, invalidf("task time is zero")
	}
	if active != nil && req.Regenerate {
		return TaskSubmission{}, statef("task %s is still %s", active.ID, active.State)
	}
	if !req.Regenerate && active != nil {
		if !active.State.Active() {
			return TaskSubmission{}, statef("reusable task %s is %s", active.ID, active.State)
		}
		if active.IdempotencyKey != req.IdempotencyKey {
			return TaskSubmission{}, statef("reusable task %s has another key", active.ID)
		}
		return TaskSubmission{Task: *active, Reused: true}, nil
	}
	if !req.Regenerate && latest != nil && latest.State == TaskSucceeded {
		return TaskSubmission{Task: *latest, Reused: true}, nil
	}
	task := AgentTask{
		ID:             id,
		Kind:           req.Kind,
		State:          TaskQueued,
		AgentID:        req.AgentID,
		Provider:       req.Provider,
		Model:          req.Model,
		Language:       req.Language,
		IdempotencyKey: req.IdempotencyKey,
		ContentID:      req.ContentID,
		Attempts:       1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if latest != nil {
		task.ParentTaskID = latest.ID
	}
	return TaskSubmission{Task: task}, nil
}

// TransitionTask is the only task state machine. Terminal states never move.
func TransitionTask(task *AgentTask, next TaskState, result ResourceID, code, message string, now time.Time) error {
	if task == nil {
		return invalidf("task is nil")
	}
	if !next.Valid() {
		return invalidf("task state %q", next)
	}
	if now.IsZero() {
		return invalidf("task transition time is zero")
	}
	allowed := false
	switch task.State {
	case TaskQueued:
		allowed = next == TaskRunning || next == TaskCancelled || next == TaskFailed
	case TaskRunning:
		allowed = next == TaskSucceeded || next == TaskFailed || next == TaskCancelled
	}
	if !allowed {
		return statef("task %s cannot move from %s to %s", task.ID, task.State, next)
	}
	task.State = next
	task.UpdatedAt = now
	switch next {
	case TaskSucceeded:
		task.ResultResource = result
		task.ErrorCode = ""
		task.ErrorMessage = ""
	case TaskFailed:
		task.ErrorCode = code
		task.ErrorMessage = message
	case TaskCancelled:
		task.ErrorCode = ""
		task.ErrorMessage = ""
	}
	return nil
}

// ReconcileTask fails an interrupted running task and leaves queued work
// queued. Repeating it converges.
func ReconcileTask(task *AgentTask, now time.Time) (changed bool, err error) {
	if task == nil {
		return false, invalidf("task is nil")
	}
	if task.State != TaskRunning {
		return false, nil
	}
	return true, TransitionTask(task, TaskFailed, "", "interrupted", "the app stopped while the task was running", now)
}
