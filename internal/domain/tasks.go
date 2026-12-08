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

const (
	TaskStandardBudget = 120 * time.Second
	TaskRelationBudget = 240 * time.Second
)

func (k TaskKind) Budget() time.Duration {
	switch k {
	case TaskSummarize, TaskChat:
		return TaskStandardBudget
	case TaskDiscoverRelations:
		return TaskRelationBudget
	}
	return 0
}

func MaxTaskBudget() time.Duration {
	return max(TaskStandardBudget, TaskRelationBudget)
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
	Runtime        RuntimeIdentity
	FirstResultMS  int64
	ErrorCode      string
	ErrorMessage   string
	StartedAt      *time.Time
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
}

type TaskSubmission struct {
	Task   AgentTask
	Reused bool
}

func SubmitTask(active, latest *AgentTask, req TaskRequest, id TaskID, now time.Time) (TaskSubmission, error) {
	if err := req.validate(now); err != nil {
		return TaskSubmission{}, err
	}
	if active != nil {
		if !active.State.Active() {
			return TaskSubmission{}, statef("reusable task %s is %s", active.ID, active.State)
		}
		if active.IdempotencyKey != req.IdempotencyKey {
			return TaskSubmission{}, statef("reusable task %s has another key", active.ID)
		}
		return TaskSubmission{Task: *active, Reused: true}, nil
	}
	if latest != nil && latest.State == TaskSucceeded {
		return TaskSubmission{Task: *latest, Reused: true}, nil
	}
	return TaskSubmission{Task: req.newTask(id, latest, now)}, nil
}

func RegenerateTask(active, latest *AgentTask, req TaskRequest, id TaskID, now time.Time) (TaskSubmission, error) {
	if err := req.validate(now); err != nil {
		return TaskSubmission{}, err
	}
	if active != nil {
		return TaskSubmission{}, statef("task %s is still %s", active.ID, active.State)
	}
	return TaskSubmission{Task: req.newTask(id, latest, now)}, nil
}

func (r TaskRequest) validate(now time.Time) error {
	if !r.Kind.Valid() {
		return invalidf("task kind %q", r.Kind)
	}
	if r.IdempotencyKey == "" {
		return invalidf("idempotency key is empty")
	}
	if r.AgentID == "" || r.Provider == "" || r.Model == "" || r.Language == "" {
		return invalidf("task must record agent, provider, model, and language")
	}
	if now.IsZero() {
		return invalidf("task time is zero")
	}
	return nil
}

func (r TaskRequest) newTask(id TaskID, latest *AgentTask, now time.Time) AgentTask {
	task := AgentTask{
		ID:             id,
		Kind:           r.Kind,
		State:          TaskQueued,
		AgentID:        r.AgentID,
		Provider:       r.Provider,
		Model:          r.Model,
		Language:       r.Language,
		IdempotencyKey: r.IdempotencyKey,
		ContentID:      r.ContentID,
		Attempts:       1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if latest != nil {
		task.ParentTaskID = latest.ID
	}
	return task
}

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
	case TaskRunning:
		if task.StartedAt == nil {
			started := now
			task.StartedAt = &started
		}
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

func ReconcileTask(task *AgentTask, now time.Time) (changed bool, err error) {
	if task == nil {
		return false, invalidf("task is nil")
	}
	if task.State != TaskRunning {
		return false, nil
	}
	err = TransitionTask(task, TaskFailed, "", "interrupted", "the app stopped while the task was running", now)
	if err != nil {
		return false, err
	}
	return true, nil
}
