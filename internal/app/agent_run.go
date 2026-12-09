package app

import (
	"context"
	"errors"
	"fmt"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func (r *Reader) signalAgentWork() {
	select {
	case r.agentWake <- struct{}{}:
	default:
	}
}

func (r *Reader) agentWork(ctx context.Context) {
	defer r.agentWorkers.Done()
	for {
		select {
		case <-ctx.Done():
			return
		case <-r.agentWake:
		}
		for _, task := range r.queuedAgentTasks(ctx) {
			if ctx.Err() != nil {
				return
			}
			r.runAgentTask(ctx, task.ID)
		}
	}
}

func (r *Reader) queuedAgentTasks(ctx context.Context) []domain.AgentTask {
	queued, err := r.store.QueuedTasks(ctx)
	if err != nil {
		return nil
	}
	return queued
}

func (r *Reader) runAgentTask(parent context.Context, id domain.TaskID) {
	task, err := r.store.GetTask(parent, id)
	if err != nil || task.State != domain.TaskQueued {
		return
	}
	view, err := r.GetItem(parent, task.ContentID)
	if err != nil {
		r.failAgentTask(task.ID, agent.CodeContextUnavailable, "the item could not be read")
		return
	}
	if view.Readable == nil {
		r.failAgentTask(task.ID, agent.CodeContextUnavailable, "the item has no readable text yet")
		return
	}
	var input domain.TaskInput
	if task.Kind == domain.TaskChat {
		input, err = r.store.TaskInput(parent, task.ID)
		if err != nil {
			r.failAgentTask(task.ID, agent.CodeContextUnavailable, "the question could not be read")
			return
		}
	}
	pack, err := r.packAgentContext(parent, view, task, input)
	if err != nil {
		r.failAgentTask(task.ID, agent.CodeContextUnavailable, "the item context could not be prepared")
		return
	}
	if task.Kind == domain.TaskDiscoverRelations && len(pack.Candidates) == 0 {
		r.completeRelationTaskWithoutCandidates(parent, task, view.Readable.ID)
		return
	}
	if _, err := r.store.StartTask(parent, task.ID, r.now()); err != nil {
		return
	}

	taskCtx, cancelTask := context.WithCancel(parent)
	defer cancelTask()
	r.agentMu.Lock()
	r.agentCancels[task.ID] = cancelTask
	r.agentMu.Unlock()
	defer func() {
		r.agentMu.Lock()
		delete(r.agentCancels, task.ID)
		r.agentMu.Unlock()
	}()
	if task.Kind == domain.TaskChat {
		r.openStream(task.ID)
		defer r.closeStream(task.ID)
	}

	taskBudget := task.Kind.Budget()
	runCtx, cancelRun := context.WithTimeout(taskCtx, taskBudget)
	defer cancelRun()

	language := domain.Language(task.Language)
	spec := agent.RunSpec{
		TaskID:               task.ID,
		Kind:                 task.Kind,
		Agent:                domain.AgentID(task.AgentID),
		Provider:             task.Provider,
		Model:                task.Model,
		Language:             language,
		Context:              pack,
		IdempotencyKey:       task.IdempotencyKey,
		FirstResponseTimeout: r.agentCfg.FirstResponse,
		Timeout:              taskBudget,
	}
	sink := agent.SinkFunc(func(event agent.Event) {
		switch event.Kind {
		case agent.EventIdentity:
			_, _ = r.store.SetTaskRuntime(runCtx, task.ID, domain.RuntimeIdentity{
				Provider:      event.Provider,
				Model:         event.Model,
				ResponseModel: event.ResponseModel,
			}, r.now())
		case agent.EventFirstText:
			_, _ = r.store.SetFirstResult(runCtx, task.ID, event.Elapsed, r.now())
		case agent.EventTextDelta:
			r.appendStream(task.ID, event.Text)
		}
	})
	runner, ok := r.agentRunners[domain.AgentID(task.AgentID)]
	if !ok {
		r.failAgentTask(task.ID, agent.CodeUnsupportedAgent, "the task names an agent this build cannot run")
		return
	}
	raw, runErr := runner.Run(runCtx, spec, sink)

	switch attemptOutcomeOf(parent, taskCtx) {
	case attemptShutdown:
		return
	case attemptCancelled:
		_, _ = r.store.CancelTask(context.Background(), task.ID, r.now())
		return
	}
	if runErr != nil {
		r.failAgentTask(task.ID, agent.CodeOf(runErr), agent.UserMessage(runErr))
		return
	}
	identity := domain.RuntimeIdentity{Provider: raw.Provider, Model: raw.Model}
	if !identity.Matches(task.Provider, task.Model) {
		r.failAgentTask(task.ID, agent.CodeModelMismatch, "the agent answered with another model")
		return
	}
	if task.Kind == domain.TaskDiscoverRelations {
		r.completeRelationTask(parent, task, view, pack, raw.Text, language)
		return
	}
	result, err := agent.ParseResult(task.Kind, language, raw.Text, pack.Blocks)
	if err != nil {
		r.failAgentTask(task.ID, agent.CodeOf(err), agent.UserMessage(err))
		return
	}
	if err := fillCitationVersion(&result, view.Readable.ID); err != nil {
		r.failAgentTask(task.ID, agent.CodeInvalidOutput, agent.UserMessage(err))
		return
	}
	now := r.now()
	switch task.Kind {
	case domain.TaskSummarize:
		_, err = r.store.CompleteSummary(parent, store.SaveSummaryInput{
			ContentID: task.ContentID,
			TaskID:    task.ID,
			Claims:    result.Claims,
			AgentID:   task.AgentID,
			ModelID:   raw.Model,
			Language:  task.Language,
			Partial:   pack.Partial,
			Coverage:  pack.Coverage,
			Now:       now,
		})
	case domain.TaskChat:
		_, err = r.store.CompleteChat(parent, store.CompleteChatInput{
			MessageID: domain.NewMessageID(),
			ContentID: task.ContentID,
			TaskID:    task.ID,
			Text:      result.Message,
			Citations: result.ReplyCitations(),
			AgentID:   task.AgentID,
			ModelID:   raw.Model,
			Language:  language,
			Now:       now,
		})
	default:
		err = fmt.Errorf("%w: task kind %q", domain.ErrInvalid, task.Kind)
	}
	if err == nil {
		return
	}
	if errors.Is(err, store.ErrConflict) || errors.Is(err, domain.ErrState) {
		return
	}
	r.failAgentTask(task.ID, "commit_failed", "the result could not be stored")
}

type attemptOutcome int

const (
	attemptCompleted attemptOutcome = iota
	attemptShutdown
	attemptCancelled
)

func attemptOutcomeOf(parent, task context.Context) attemptOutcome {
	if parent.Err() != nil {
		return attemptShutdown
	}
	if task.Err() != nil {
		return attemptCancelled
	}
	return attemptCompleted
}

func (r *Reader) failAgentTask(id domain.TaskID, code agent.Code, message string) {
	if message == "" {
		message = "the agent run failed"
	}
	_, _ = r.store.FailTask(context.Background(), id, string(code), message, r.now())
}

func fillCitationVersion(result *agent.Result, version domain.VersionID) error {
	for claimIndex := range result.Claims {
		for citationIndex := range result.Claims[claimIndex].Citations {
			citation := &result.Claims[claimIndex].Citations[citationIndex]
			citation.VersionID = version
			if err := citation.Validate(); err != nil {
				return err
			}
		}
	}
	return nil
}

// completeRelationTaskWithoutCandidates closes a relation task whose neighbors
// share a Tag or a search hit but have no extracted text. There is nothing to
// ask the model, so the attempt is recorded and no relation or recommendation is
// written instead of failing the run as a protocol error.
func (r *Reader) completeRelationTaskWithoutCandidates(ctx context.Context, task domain.AgentTask, fromVersion domain.VersionID) {
	if _, err := r.store.StartTask(ctx, task.ID, r.now()); err != nil {
		return
	}
	_, err := r.store.CompleteRelationTask(ctx, store.CompleteRelationTaskInput{
		TaskID:      task.ID,
		ContentID:   task.ContentID,
		FromVersion: fromVersion,
		Now:         r.now(),
	})
	if err == nil {
		return
	}
	if errors.Is(err, store.ErrConflict) || errors.Is(err, domain.ErrState) {
		return
	}
	r.failAgentTask(task.ID, "commit_failed", "the relation result could not be stored: "+err.Error())
}

func (r *Reader) completeRelationTask(ctx context.Context, task domain.AgentTask, view ItemView, pack agent.ContextPack, text string, language domain.Language) {
	result, err := agent.ParseRelationResult(language, text, pack)
	if err != nil {
		r.failAgentTask(task.ID, agent.CodeOf(err), agent.UserMessage(err))
		return
	}
	versions := make(map[domain.ContentID]domain.VersionID, len(pack.Candidates))
	for _, candidate := range pack.Candidates {
		versions[candidate.ContentID] = candidate.VersionID
	}
	input := store.CompleteRelationTaskInput{
		TaskID:        task.ID,
		ContentID:     task.ContentID,
		FromVersion:   view.Readable.ID,
		TagOperations: result.TagOperations,
		Now:           r.now(),
	}
	for _, proposal := range result.Relations {
		toVersion, ok := versions[proposal.To]
		if !ok {
			r.failAgentTask(task.ID, agent.CodeInvalidOutput, "a relation names a target that is not in the context pack")
			return
		}
		fromQuotes := make([]domain.Citation, len(proposal.FromQuotes))
		for index, citation := range proposal.FromQuotes {
			citation.VersionID = view.Readable.ID
			fromQuotes[index] = citation
		}
		toQuotes := make([]domain.Citation, len(proposal.ToQuotes))
		for index, citation := range proposal.ToQuotes {
			citation.VersionID = toVersion
			toQuotes[index] = citation
		}
		input.Relations = append(input.Relations, store.ProposedRelation{
			To:         proposal.To,
			ToVersion:  toVersion,
			Type:       proposal.Type,
			Rationale:  proposal.Rationale,
			FromQuotes: fromQuotes,
			ToQuotes:   toQuotes,
		})
	}
	for _, recommendation := range result.Recommendations {
		input.Recommendations = append(input.Recommendations, store.ProposedRecommendation{
			ContentID: recommendation.Target,
			Reason:    recommendation.Reason,
		})
	}
	_, err = r.store.CompleteRelationTask(ctx, input)
	if err == nil {
		return
	}
	if errors.Is(err, store.ErrConflict) || errors.Is(err, domain.ErrState) {
		return
	}
	r.failAgentTask(task.ID, "commit_failed", "the relation result could not be stored: "+err.Error())
}
