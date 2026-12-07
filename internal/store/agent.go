package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

// SetTaskRuntime records the model identity the adapter observed before the
// prompt. It is written while the task is running so a crash keeps the proof.
func (s *Store) SetTaskRuntime(ctx context.Context, id domain.TaskID, identity domain.RuntimeIdentity, now time.Time) (domain.AgentTask, error) {
	if err := identity.Validate(); err != nil {
		return domain.AgentTask{}, err
	}
	return s.transitionTask(ctx, "task.runtime", id, now, func(task *domain.AgentTask) error {
		if task.State != domain.TaskRunning {
			return fmt.Errorf("%w: task %s is %s", domain.ErrState, task.ID, task.State)
		}
		task.Runtime = identity
		return nil
	})
}

// SetFirstResult records the time to the first streamed text once.
func (s *Store) SetFirstResult(ctx context.Context, id domain.TaskID, elapsed time.Duration, now time.Time) (domain.AgentTask, error) {
	return s.transitionTask(ctx, "task.first_result", id, now, func(task *domain.AgentTask) error {
		return domain.MarkFirstResult(task, elapsed)
	})
}

func (s *Store) TaskInput(ctx context.Context, id domain.TaskID) (domain.TaskInput, error) {
	var input domain.TaskInput
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT task_id, question, selection_block_id, selection_quote,
			selection_start, selection_end FROM agent_task_inputs WHERE task_id = ?`, string(id))
		if err != nil {
			return err
		}
		taskID, err := row.String(0)
		if err != nil {
			return err
		}
		question, err := row.String(1)
		if err != nil {
			return err
		}
		block, err := row.String(2)
		if err != nil {
			return err
		}
		quote, err := row.String(3)
		if err != nil {
			return err
		}
		start, err := row.Int(4)
		if err != nil {
			return err
		}
		end, err := row.Int(5)
		if err != nil {
			return err
		}
		input = domain.TaskInput{
			TaskID:           domain.TaskID(taskID),
			Question:         question,
			SelectionBlockID: domain.BlockID(block),
			SelectionQuote:   quote,
			SelectionStart:   int(start),
			SelectionEnd:     int(end),
		}
		return nil
	})
	return input, err
}

// QueuedTasks returns every queued task in submission order so startup can
// resume work that never started.
func (s *Store) QueuedTasks(ctx context.Context) ([]domain.AgentTask, error) {
	return s.listAllTasks(ctx, "queued")
}

func (s *Store) ListContentTasks(ctx context.Context, contentID domain.ContentID, limit int) ([]domain.AgentTask, error) {
	if limit < 1 || limit > MaxPageSize {
		return nil, fmt.Errorf("%w: task limit %d", domain.ErrInvalid, limit)
	}
	var tasks []domain.AgentTask
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, limit,
			`SELECT `+taskColumns+` FROM agent_tasks WHERE content_id = ?
				ORDER BY created_at_ms DESC, task_id DESC`, string(contentID))
		if err != nil {
			return err
		}
		tasks = make([]domain.AgentTask, 0, len(rows))
		for _, row := range rows {
			task, err := scanTask(row)
			if err != nil {
				return err
			}
			tasks = append(tasks, task)
		}
		return nil
	})
	return tasks, err
}

func (s *Store) ActiveContentTask(ctx context.Context, contentID domain.ContentID) (domain.AgentTask, bool, error) {
	var task domain.AgentTask
	found := false
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT `+taskColumns+` FROM agent_tasks
			WHERE content_id = ? AND state IN ('queued','running')
			ORDER BY created_at_ms DESC, task_id DESC`, string(contentID))
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return nil
			}
			return err
		}
		found = true
		task, err = scanTask(row)
		return err
	})
	return task, found, err
}

func (s *Store) listAllTasks(ctx context.Context, state domain.TaskState) ([]domain.AgentTask, error) {
	var tasks []domain.AgentTask
	cursor := ""
	for {
		page, err := s.ListTasks(ctx, TaskQuery{
			Page:  Page{Size: MaxPageSize, Cursor: cursor},
			State: &state,
		})
		if err != nil {
			return nil, err
		}
		tasks = append(tasks, page.Tasks...)
		if !page.Page.HasMore {
			return tasks, nil
		}
		cursor = page.Page.NextCursor
	}
}
