package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const taskColumns = `task_id, kind, state, agent_id, provider, model, language,
	idempotency_key, content_id, parent_task_id, result_resource_id, attempts,
	runtime_provider, runtime_model, runtime_response_model, first_result_ms,
	error_code, error_message, started_at_ms, created_at_ms, updated_at_ms`

type taskPlanner func(active, latest *domain.AgentTask, req domain.TaskRequest, id domain.TaskID, now time.Time) (domain.TaskSubmission, error)

type taskExtra func(domain.AgentTask) ([]Stmt, error)

func (s *Store) SubmitTask(ctx context.Context, req domain.TaskRequest, now time.Time) (domain.TaskSubmission, error) {
	return s.planTask(ctx, "task.submit", req, now, domain.SubmitTask, nil)
}

func (s *Store) RegenerateTask(ctx context.Context, req domain.TaskRequest, now time.Time) (domain.TaskSubmission, error) {
	return s.planTask(ctx, "task.regenerate", req, now, domain.RegenerateTask, nil)
}

// SubmitChatTask creates or reuses a Chat task and stores its question, its
// selection, and the visible user turn in the same commit.
func (s *Store) SubmitChatTask(ctx context.Context, req domain.TaskRequest, input domain.TaskInput, messageID string, now time.Time) (domain.TaskSubmission, error) {
	return s.planTask(ctx, "task.submit_chat", req, now, domain.SubmitTask, func(task domain.AgentTask) ([]Stmt, error) {
		input.TaskID = task.ID
		if err := input.Validate(); err != nil {
			return nil, err
		}
		message := domain.ChatMessage{
			ID:        messageID,
			ContentID: task.ContentID,
			TaskID:    task.ID,
			Role:      domain.ChatUser,
			Text:      input.Question,
			CreatedAt: now,
		}
		if err := message.Validate(); err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL: `INSERT INTO agent_task_inputs(task_id, question, selection_block_id,
					selection_quote, selection_start, selection_end) VALUES (?,?,?,?,?,?)`,
				Args: []any{string(task.ID), input.Question, string(input.SelectionBlockID),
					input.SelectionQuote, int64(input.SelectionStart), int64(input.SelectionEnd)},
			},
			{
				SQL: `INSERT INTO chat_messages(message_id, content_id, task_id, role, text,
					agent_id, model_id, language, created_at_ms) VALUES (?,?,?,'user',?,'','','',?)`,
				Args: []any{message.ID, string(message.ContentID), string(message.TaskID),
					message.Text, toMS(message.CreatedAt)},
			},
		}, nil
	})
}

func (s *Store) RegenerateChatTask(ctx context.Context, req domain.TaskRequest, input domain.TaskInput, messageID string, now time.Time) (domain.TaskSubmission, error) {
	return s.planTask(ctx, "task.regenerate_chat", req, now, domain.RegenerateTask, func(task domain.AgentTask) ([]Stmt, error) {
		input.TaskID = task.ID
		if err := input.Validate(); err != nil {
			return nil, err
		}
		message := domain.ChatMessage{
			ID:        messageID,
			ContentID: task.ContentID,
			TaskID:    task.ID,
			Role:      domain.ChatUser,
			Text:      input.Question,
			CreatedAt: now,
		}
		if err := message.Validate(); err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL: `INSERT INTO agent_task_inputs(task_id, question, selection_block_id,
					selection_quote, selection_start, selection_end) VALUES (?,?,?,?,?,?)`,
				Args: []any{string(task.ID), input.Question, string(input.SelectionBlockID),
					input.SelectionQuote, int64(input.SelectionStart), int64(input.SelectionEnd)},
			},
			{
				SQL: `INSERT INTO chat_messages(message_id, content_id, task_id, role, text,
					agent_id, model_id, language, created_at_ms) VALUES (?,?,?,'user',?,'','','',?)`,
				Args: []any{message.ID, string(message.ContentID), string(message.TaskID),
					message.Text, toMS(message.CreatedAt)},
			},
		}, nil
	})
}

func (s *Store) planTask(ctx context.Context, name string, req domain.TaskRequest, now time.Time, plan taskPlanner, extra taskExtra) (domain.TaskSubmission, error) {
	var submission domain.TaskSubmission
	_, err := s.Write(ctx, name, func(ctx context.Context, r Reader) ([]Stmt, error) {
		active, err := r.One(ctx, `SELECT `+taskColumns+` FROM agent_tasks
			WHERE idempotency_key = ? AND state IN ('queued','running')`, req.IdempotencyKey)
		var activeTask *domain.AgentTask
		if err == nil {
			task, scanErr := scanTask(active)
			if scanErr != nil {
				return nil, scanErr
			}
			activeTask = &task
		} else if !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		latestRow, err := r.One(ctx, `SELECT `+taskColumns+` FROM agent_tasks
			WHERE idempotency_key = ? ORDER BY created_at_ms DESC, task_id DESC`, req.IdempotencyKey)
		var latest *domain.AgentTask
		if err == nil {
			task, scanErr := scanTask(latestRow)
			if scanErr != nil {
				return nil, scanErr
			}
			latest = &task
		} else if !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		submission, err = plan(activeTask, latest, req, domain.NewTaskID(), now)
		if err != nil {
			return nil, err
		}
		if submission.Reused {
			return nil, nil
		}
		task := submission.Task
		stmts := []Stmt{{
			SQL: `INSERT INTO agent_tasks(` + taskColumns + `) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			Args: []any{
				string(task.ID), string(task.Kind), string(task.State), task.AgentID, task.Provider,
				task.Model, task.Language, task.IdempotencyKey, string(task.ContentID),
				string(task.ParentTaskID), string(task.ResultResource), int64(task.Attempts),
				task.Runtime.Provider, task.Runtime.Model, task.Runtime.ResponseModel,
				int64(task.FirstResultMS), task.ErrorCode, task.ErrorMessage,
				nullMS(task.StartedAt), toMS(task.CreatedAt), toMS(task.UpdatedAt),
			},
		}}
		if extra != nil {
			more, err := extra(task)
			if err != nil {
				return nil, err
			}
			stmts = append(stmts, more...)
		}
		return stmts, nil
	})
	if err != nil {
		return domain.TaskSubmission{}, err
	}
	return submission, nil
}

func (s *Store) GetTask(ctx context.Context, id domain.TaskID) (domain.AgentTask, error) {
	var task domain.AgentTask
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT `+taskColumns+` FROM agent_tasks WHERE task_id = ?`, string(id))
		if err != nil {
			return err
		}
		task, err = scanTask(row)
		return err
	})
	return task, err
}

type TaskQuery struct {
	Page  Page
	State *domain.TaskState
}

type TaskPage struct {
	Tasks []domain.AgentTask
	Page  PageInfo
}

func (s *Store) ListTasks(ctx context.Context, query TaskQuery) (TaskPage, error) {
	if query.State != nil && !query.State.Valid() {
		return TaskPage{}, fmt.Errorf("%w: task state %q", domain.ErrInvalid, *query.State)
	}
	size, err := query.Page.limit()
	if err != nil {
		return TaskPage{}, err
	}
	var result TaskPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(query.Page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if query.State != nil {
			where = append(where, "state = ?")
			args = append(args, string(*query.State))
		}
		if query.Page.Cursor != "" {
			where = append(where, "(created_at_ms < ? OR (created_at_ms = ? AND task_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+taskColumns+` FROM agent_tasks WHERE `+strings.Join(where, " AND ")+
				` ORDER BY created_at_ms DESC, task_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(14)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Tasks = make([]domain.AgentTask, 0, len(rows))
		for _, row := range rows {
			task, err := scanTask(row)
			if err != nil {
				return err
			}
			result.Tasks = append(result.Tasks, task)
		}
		return nil
	})
	return result, err
}

func (s *Store) StartTask(ctx context.Context, id domain.TaskID, now time.Time) (domain.AgentTask, error) {
	return s.transitionTask(ctx, "task.start", id, now, func(task *domain.AgentTask) error {
		return domain.TransitionTask(task, domain.TaskRunning, "", "", "", now)
	})
}

func (s *Store) CompleteTask(ctx context.Context, id domain.TaskID, result domain.ResourceID, now time.Time) (domain.AgentTask, error) {
	return s.transitionTask(ctx, "task.complete", id, now, func(task *domain.AgentTask) error {
		return domain.TransitionTask(task, domain.TaskSucceeded, result, "", "", now)
	})
}

func (s *Store) FailTask(ctx context.Context, id domain.TaskID, code, message string, now time.Time) (domain.AgentTask, error) {
	return s.transitionTask(ctx, "task.fail", id, now, func(task *domain.AgentTask) error {
		return domain.TransitionTask(task, domain.TaskFailed, "", code, message, now)
	})
}

func (s *Store) CancelTask(ctx context.Context, id domain.TaskID, now time.Time) (domain.AgentTask, error) {
	return s.transitionTask(ctx, "task.cancel", id, now, func(task *domain.AgentTask) error {
		return domain.TransitionTask(task, domain.TaskCancelled, "", "", "", now)
	})
}

func (s *Store) transitionTask(ctx context.Context, name string, id domain.TaskID, now time.Time, transition func(*domain.AgentTask) error) (domain.AgentTask, error) {
	var result domain.AgentTask
	_, err := s.Write(ctx, name, func(ctx context.Context, r Reader) ([]Stmt, error) {
		row, err := r.One(ctx, `SELECT `+taskColumns+` FROM agent_tasks WHERE task_id = ?`, string(id))
		if err != nil {
			return nil, err
		}
		task, err := scanTask(row)
		if err != nil {
			return nil, err
		}
		before := task.State
		if err := transition(&task); err != nil {
			return nil, err
		}
		result = task
		return []Stmt{{
			SQL: `UPDATE agent_tasks SET state = ?, result_resource_id = ?, error_code = ?, error_message = ?,
				runtime_provider = ?, runtime_model = ?, runtime_response_model = ?, first_result_ms = ?,
				started_at_ms = ?, updated_at_ms = ?
				WHERE task_id = ? AND state = ?`,
			Args: []any{string(task.State), string(task.ResultResource), task.ErrorCode, task.ErrorMessage,
				task.Runtime.Provider, task.Runtime.Model, task.Runtime.ResponseModel, task.FirstResultMS,
				nullMS(task.StartedAt), toMS(task.UpdatedAt), string(task.ID), string(before)},
			Guard: true,
		}}, nil
	})
	if err != nil {
		return domain.AgentTask{}, err
	}
	return result, nil
}

type ReconcileReport struct {
	Interrupted int64
}

func (s *Store) Reconcile(ctx context.Context, now time.Time) (ReconcileReport, error) {
	if now.IsZero() {
		return ReconcileReport{}, fmt.Errorf("%w: reconcile time is zero", domain.ErrInvalid)
	}
	var report ReconcileReport
	result, err := s.Write(ctx, "reconcile", func(_ context.Context, _ Reader) ([]Stmt, error) {
		return []Stmt{{
			SQL: `UPDATE agent_tasks SET state = 'failed', error_code = 'interrupted',
				error_message = 'the app stopped while the task was running', updated_at_ms = ?
				WHERE state = 'running'`,
			Args: []any{toMS(now)},
		}}, nil
	})
	if err != nil {
		return ReconcileReport{}, err
	}
	report.Interrupted = result.Changes
	return report, nil
}

func scanTask(row Row) (domain.AgentTask, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.AgentTask{}, err
	}
	kindRaw, err := row.String(1)
	if err != nil {
		return domain.AgentTask{}, err
	}
	kind := domain.TaskKind(kindRaw)
	if !kind.Valid() {
		return domain.AgentTask{}, fmt.Errorf("%w: task kind %q", ErrCorrupt, kindRaw)
	}
	stateRaw, err := row.String(2)
	if err != nil {
		return domain.AgentTask{}, err
	}
	state := domain.TaskState(stateRaw)
	if !state.Valid() {
		return domain.AgentTask{}, fmt.Errorf("%w: task state %q", ErrCorrupt, stateRaw)
	}
	agent, err := row.String(3)
	if err != nil {
		return domain.AgentTask{}, err
	}
	provider, err := row.String(4)
	if err != nil {
		return domain.AgentTask{}, err
	}
	model, err := row.String(5)
	if err != nil {
		return domain.AgentTask{}, err
	}
	language, err := row.String(6)
	if err != nil {
		return domain.AgentTask{}, err
	}
	key, err := row.String(7)
	if err != nil {
		return domain.AgentTask{}, err
	}
	content, err := row.String(8)
	if err != nil {
		return domain.AgentTask{}, err
	}
	parent, err := row.String(9)
	if err != nil {
		return domain.AgentTask{}, err
	}
	result, err := row.String(10)
	if err != nil {
		return domain.AgentTask{}, err
	}
	attempts, err := row.Int(11)
	if err != nil {
		return domain.AgentTask{}, err
	}
	runtimeProvider, err := row.String(12)
	if err != nil {
		return domain.AgentTask{}, err
	}
	runtimeModel, err := row.String(13)
	if err != nil {
		return domain.AgentTask{}, err
	}
	runtimeResponse, err := row.String(14)
	if err != nil {
		return domain.AgentTask{}, err
	}
	firstResult, err := row.Int(15)
	if err != nil {
		return domain.AgentTask{}, err
	}
	code, err := row.String(16)
	if err != nil {
		return domain.AgentTask{}, err
	}
	message, err := row.String(17)
	if err != nil {
		return domain.AgentTask{}, err
	}
	started, err := row.TimePtr(18)
	if err != nil {
		return domain.AgentTask{}, err
	}
	created, err := row.Int(19)
	if err != nil {
		return domain.AgentTask{}, err
	}
	updated, err := row.Int(20)
	if err != nil {
		return domain.AgentTask{}, err
	}
	return domain.AgentTask{
		ID:             domain.TaskID(id),
		Kind:           kind,
		State:          state,
		AgentID:        agent,
		Provider:       provider,
		Model:          model,
		Language:       language,
		IdempotencyKey: key,
		ContentID:      domain.ContentID(content),
		ParentTaskID:   domain.TaskID(parent),
		ResultResource: domain.ResourceID(result),
		Attempts:       int(attempts),
		Runtime: domain.RuntimeIdentity{
			Provider:      runtimeProvider,
			Model:         runtimeModel,
			ResponseModel: runtimeResponse,
		},
		FirstResultMS: firstResult,
		ErrorCode:     code,
		ErrorMessage:  message,
		StartedAt:     started,
		CreatedAt:     fromMS(created),
		UpdatedAt:     fromMS(updated),
	}, nil
}
