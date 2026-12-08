package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

// TagOperationResult reports what one Agent answer changed.
type TagOperationResult struct {
	Created         int
	Assigned        int
	Merged          int
	Skipped         int
	DeleteProposals int
}

type tagWorkspace struct {
	ctx     context.Context
	r       Reader
	task    domain.TaskID
	now     time.Time
	tags    map[string]domain.Tag
	pending []domain.TagAssignment
	stmts   []Stmt
	out     TagOperationResult
	merges  []domain.TagMergeID
}

// agentTagStatements applies validated Agent tag operations inside a larger
// write plan. Every row carries Agent provenance and the task id. An unknown
// tag, an assign target outside the Resources table, or an unsupported shape
// rejects the whole answer before any statement commits.
func agentTagStatements(ctx context.Context, r Reader, task domain.TaskID, ops []domain.TagOperation, now time.Time) ([]Stmt, TagOperationResult, error) {
	if len(ops) == 0 {
		return nil, TagOperationResult{}, nil
	}
	w := &tagWorkspace{ctx: ctx, r: r, task: task, now: now, tags: map[string]domain.Tag{}}
	for index, op := range ops {
		if err := w.apply(index, op); err != nil {
			return nil, TagOperationResult{}, err
		}
	}
	return w.stmts, w.out, nil
}

func (w *tagWorkspace) apply(index int, op domain.TagOperation) error {
	if err := op.Validate(); err != nil {
		return fmt.Errorf("%w: tag operation %d: %s", domain.ErrInvalid, index+1, err)
	}
	if w.now.IsZero() {
		return fmt.Errorf("%w: tag operation time is zero", domain.ErrInvalid)
	}
	switch op.Kind {
	case domain.TagOpCreate:
		return w.create(op)
	case domain.TagOpAssign:
		return w.assign(op)
	case domain.TagOpMerge:
		return w.merge(op)
	case domain.TagOpDelete:
		return w.proposeDelete(index, op)
	}
	return fmt.Errorf("%w: tag operation %q", domain.ErrInvalid, op.Kind)
}

func (w *tagWorkspace) create(op domain.TagOperation) error {
	name, err := domain.NormalizeTagName(op.Name)
	if err != nil {
		return err
	}
	if _, found := w.tags[name]; found {
		w.out.Skipped++
		return nil
	}
	existing, found, err := tagByName(w.ctx, w.r, name)
	if err != nil {
		return err
	}
	if found {
		w.tags[existing.Name] = existing
		w.out.Skipped++
		return nil
	}
	tag, err := domain.NewTag(domain.NewTagID(), name, domain.OriginAgent, w.now)
	if err != nil {
		return err
	}
	w.tags[name] = tag
	w.stmts = append(w.stmts,
		Stmt{
			SQL:  `INSERT INTO tags(` + tagColumns + `) VALUES (?,?,?,?,NULL,NULL)`,
			Args: []any{string(tag.ID), tag.Name, string(tag.Origin), toMS(tag.CreatedAt)},
		},
		auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: tag.ID, Action: domain.AuditTagCreate,
			Origin: tag.Origin, After: tag.Name, CreatedAt: w.now}),
	)
	w.out.Created++
	return nil
}

func (w *tagWorkspace) assign(op domain.TagOperation) error {
	tag, found, err := w.activeTag(op.Name)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("%w: tag %q does not exist", domain.ErrInvalid, op.Name)
	}
	row, err := w.r.One(w.ctx, `SELECT kind FROM resources WHERE resource_id = ?`, string(op.ResourceID))
	if err != nil {
		return err
	}
	kind, err := row.String(0)
	if err != nil {
		return err
	}
	if kind != string(domain.ResourceContentItem) {
		return fmt.Errorf("%w: tag assignment target %s is a %s", domain.ErrInvalid, op.ResourceID, kind)
	}
	existing, err := w.hasAssignment(tag.ID, op.ResourceID)
	if err != nil {
		return err
	}
	if existing {
		w.out.Skipped++
		return nil
	}
	assignment, err := domain.NewTagAssignment(domain.NewAssignmentID(), tag.ID, op.ResourceID,
		domain.OriginAgent, op.Reason, w.task, w.now)
	if err != nil {
		return err
	}
	w.pending = append(w.pending, assignment)
	w.stmts = append(w.stmts,
		Stmt{
			SQL: `INSERT INTO tag_assignments(` + assignmentColumns + `) VALUES (?,?,?,?,?,?,?,'',?)`,
			Args: []any{string(assignment.ID), string(assignment.TagID), string(assignment.ResourceID),
				string(assignment.Origin), assignment.Reason, string(assignment.TaskID),
				"", toMS(assignment.CreatedAt)},
		},
		auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: assignment.TagID, Action: domain.AuditTagAssign,
			Origin: assignment.Origin, After: string(assignment.ResourceID), CreatedAt: w.now}),
	)
	w.out.Assigned++
	return nil
}

func (w *tagWorkspace) merge(op domain.TagOperation) error {
	source, found, err := w.mergeTag(op.Source)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("%w: tag %q does not exist", domain.ErrInvalid, op.Source)
	}
	target, found, err := w.activeTag(op.Target)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("%w: tag %q does not exist", domain.ErrInvalid, op.Target)
	}
	var prior *domain.TagMerge
	if source.MergedInto == target.ID {
		row, err := w.r.One(w.ctx, `SELECT `+mergeColumns+` FROM tag_merges
			WHERE source_tag_id = ? AND target_tag_id = ? AND undone_at_ms IS NULL
			ORDER BY created_at_ms DESC, merge_id DESC`, string(source.ID), string(target.ID))
		if err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
		if err == nil {
			merge, err := scanMerge(row)
			if err != nil {
				return err
			}
			prior = &merge
		}
	}
	sourceAssignments, err := w.assignments(source.ID)
	if err != nil {
		return err
	}
	targetAssignments, err := w.assignments(target.ID)
	if err != nil {
		return err
	}
	plan, err := domain.PlanTagMerge(domain.NewTagMergeID(), source, target,
		sourceAssignments, targetAssignments, prior, domain.OriginAgent, w.now)
	if err != nil {
		return err
	}
	if plan.Noop {
		w.out.Skipped++
		return nil
	}
	w.stmts = append(w.stmts, mergeStatements(plan, source, target, domain.OriginAgent, w.now)...)
	w.applyMergeToPending(plan, source.ID, target.ID)
	delete(w.tags, source.Name)
	w.tags[source.Name] = domain.Tag{ID: source.ID, Name: source.Name, Origin: source.Origin,
		CreatedAt: source.CreatedAt, MergedInto: target.ID, MergedAt: &w.now}
	w.tags[target.Name] = target
	w.merges = append(w.merges, plan.Merge.ID)
	w.out.Merged++
	return nil
}

func (w *tagWorkspace) proposeDelete(index int, op domain.TagOperation) error {
	tag, found, err := w.mergeTag(op.Name)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("%w: tag operation %d proposes deleting an unknown tag", domain.ErrInvalid, index+1)
	}
	if tag.MergedInto != "" {
		return fmt.Errorf("%w: tag operation %d proposes deleting a merged tag", domain.ErrInvalid, index+1)
	}
	w.stmts = append(w.stmts, Stmt{
		SQL: `INSERT INTO tag_delete_proposals(proposal_id, task_id, tag_id, tag_name, reason,
			created_at_ms, resolved_at_ms) VALUES (?,?,?,?,?,?,NULL)
			ON CONFLICT(task_id, tag_id) DO NOTHING`,
		Args: []any{domain.NewProposalID(), string(w.task), string(tag.ID), tag.Name, op.Reason, toMS(w.now)},
	})
	w.out.DeleteProposals++
	return nil
}

func (w *tagWorkspace) activeTag(name string) (domain.Tag, bool, error) {
	normalized, err := domain.NormalizeTagName(name)
	if err != nil {
		return domain.Tag{}, false, err
	}
	if tag, found := w.tags[normalized]; found {
		if tag.MergedInto != "" {
			return domain.Tag{}, false, nil
		}
		return tag, true, nil
	}
	tag, found, err := tagByName(w.ctx, w.r, normalized)
	if err != nil || !found {
		return domain.Tag{}, false, err
	}
	w.tags[tag.Name] = tag
	return tag, true, nil
}

// mergeTag resolves a name that may already be merged so an identical repeat
// becomes a no-op instead of a self-merge error.
func (w *tagWorkspace) mergeTag(name string) (domain.Tag, bool, error) {
	normalized, err := domain.NormalizeTagName(name)
	if err != nil {
		return domain.Tag{}, false, err
	}
	if tag, found := w.tags[normalized]; found {
		return tag, true, nil
	}
	// Prefer the canonical row even after a merge, so repeating the same
	// merge resolves the original source and becomes a no-op.
	row, err := w.r.One(w.ctx, `SELECT `+tagColumns+` FROM tags WHERE canonical_name = ?`, normalized)
	if err == nil {
		tag, err := scanTag(row)
		if err != nil {
			return domain.Tag{}, false, err
		}
		w.tags[normalized] = tag
		return tag, true, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return domain.Tag{}, false, err
	}
	tag, found, err := tagByName(w.ctx, w.r, normalized)
	if err != nil || !found {
		return domain.Tag{}, false, err
	}
	w.tags[tag.Name] = tag
	return tag, true, nil
}

func (w *tagWorkspace) hasAssignment(tag domain.TagID, resource domain.ResourceID) (bool, error) {
	for _, assignment := range w.pending {
		if assignment.TagID == tag && assignment.ResourceID == resource && assignment.MergeRole != domain.MergeDuplicate {
			return true, nil
		}
	}
	_, err := w.r.One(w.ctx, `SELECT 1 FROM tag_assignments WHERE tag_id = ? AND resource_id = ?`,
		string(tag), string(resource))
	if err == nil {
		return true, nil
	}
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	return false, err
}

func (w *tagWorkspace) assignments(tag domain.TagID) ([]domain.TagAssignment, error) {
	stored, err := allAssignmentsForTag(w.ctx, w.r, tag)
	if err != nil {
		return nil, err
	}
	out := append([]domain.TagAssignment{}, stored...)
	for _, assignment := range w.pending {
		if assignment.TagID == tag {
			out = append(out, assignment)
		}
	}
	return out, nil
}

func (w *tagWorkspace) applyMergeToPending(plan domain.TagMergePlan, source, target domain.TagID) {
	duplicates := make(map[domain.ResourceID]bool, len(plan.Duplicates))
	for _, assignment := range plan.Duplicates {
		duplicates[assignment.ResourceID] = true
	}
	next := w.pending[:0]
	for _, assignment := range w.pending {
		if assignment.TagID != source {
			next = append(next, assignment)
			continue
		}
		if duplicates[assignment.ResourceID] {
			continue
		}
		assignment.TagID = target
		assignment.MergeID = plan.Merge.ID
		assignment.MergeRole = domain.MergeMoved
		next = append(next, assignment)
	}
	w.pending = next
}

// TagDeleteProposalPage lists Agent deletion proposals awaiting confirmation.
type TagDeleteProposalPage struct {
	Proposals []domain.TagDeleteProposal
	Page      PageInfo
}

func (s *Store) ListTagDeleteProposals(ctx context.Context, openOnly bool, page Page) (TagDeleteProposalPage, error) {
	size, err := page.limit()
	if err != nil {
		return TagDeleteProposalPage{}, err
	}
	var result TagDeleteProposalPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if openOnly {
			where = append(where, "resolved_at_ms IS NULL")
		}
		if page.Cursor != "" {
			where = append(where, "(created_at_ms < ? OR (created_at_ms = ? AND proposal_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT proposal_id, task_id, tag_id, tag_name, reason, created_at_ms, resolved_at_ms
			 FROM tag_delete_proposals WHERE `+strings.Join(where, " AND ")+
				` ORDER BY created_at_ms DESC, proposal_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(5)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Proposals = make([]domain.TagDeleteProposal, 0, len(rows))
		for _, row := range rows {
			proposal, err := scanDeleteProposal(row)
			if err != nil {
				return err
			}
			result.Proposals = append(result.Proposals, proposal)
		}
		return nil
	})
	return result, err
}

// ConfirmTagDeleteProposal executes one Agent deletion proposal. It requires
// the explicit confirmed flag, so no Agent path can call it.
func (s *Store) ConfirmTagDeleteProposal(ctx context.Context, id string, confirmed bool, now time.Time) (domain.Tag, error) {
	if !confirmed {
		return domain.Tag{}, fmt.Errorf("%w: deleting an Agent tag needs user confirmation", domain.ErrConfirmationRequired)
	}
	var tag domain.Tag
	_, err := s.Write(ctx, "tag.confirm_delete", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if now.IsZero() {
			return nil, fmt.Errorf("%w: delete time is zero", domain.ErrInvalid)
		}
		row, err := r.One(ctx, `SELECT proposal_id, task_id, tag_id, tag_name, reason,
			created_at_ms, resolved_at_ms FROM tag_delete_proposals WHERE proposal_id = ?`, id)
		if err != nil {
			return nil, err
		}
		proposal, err := scanDeleteProposal(row)
		if err != nil {
			return nil, err
		}
		if !proposal.Open() {
			return nil, fmt.Errorf("%w: deletion proposal %s was already resolved", ErrConflict, id)
		}
		tag, err = loadTag(ctx, r, proposal.TagID)
		if err != nil {
			return nil, err
		}
		if err := tag.CanDelete(domain.OriginAgent, true); err != nil {
			return nil, err
		}
		row, err = r.One(ctx, `SELECT COUNT(*) FROM tags WHERE merged_into_tag_id = ?`, string(tag.ID))
		if err != nil {
			return nil, err
		}
		mergedSources, err := row.Int(0)
		if err != nil {
			return nil, err
		}
		if mergedSources > 0 {
			return nil, fmt.Errorf("%w: tag %s is the target of %d merge(s)", ErrConflict, tag.ID, mergedSources)
		}
		row, err = r.One(ctx, `SELECT COUNT(*) FROM tag_assignments WHERE tag_id = ?`, string(tag.ID))
		if err != nil {
			return nil, err
		}
		assignments, err := row.Int(0)
		if err != nil {
			return nil, err
		}
		return []Stmt{
			{SQL: `DELETE FROM tag_assignments WHERE tag_id = ?`, Args: []any{string(tag.ID)}},
			{SQL: `DELETE FROM tag_aliases WHERE tag_id = ?`, Args: []any{string(tag.ID)}},
			{SQL: `DELETE FROM tags WHERE tag_id = ?`, Args: []any{string(tag.ID)}, Guard: true},
			auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: tag.ID, Action: domain.AuditTagDelete,
				Origin: domain.OriginAgent, Before: fmt.Sprintf("%s assignments=%d", tag.Name, assignments),
				CreatedAt: now}),
			{
				SQL:  `UPDATE tag_delete_proposals SET resolved_at_ms = ? WHERE tag_id = ? AND resolved_at_ms IS NULL`,
				Args: []any{toMS(now), string(tag.ID)},
			},
		}, nil
	})
	if err != nil {
		return domain.Tag{}, err
	}
	return tag, nil
}

func scanDeleteProposal(row Row) (domain.TagDeleteProposal, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.TagDeleteProposal{}, err
	}
	task, err := row.String(1)
	if err != nil {
		return domain.TagDeleteProposal{}, err
	}
	tag, err := row.String(2)
	if err != nil {
		return domain.TagDeleteProposal{}, err
	}
	name, err := row.String(3)
	if err != nil {
		return domain.TagDeleteProposal{}, err
	}
	reason, err := row.String(4)
	if err != nil {
		return domain.TagDeleteProposal{}, err
	}
	created, err := row.Int(5)
	if err != nil {
		return domain.TagDeleteProposal{}, err
	}
	resolved, err := row.TimePtr(6)
	if err != nil {
		return domain.TagDeleteProposal{}, err
	}
	return domain.TagDeleteProposal{
		ID:         id,
		TaskID:     domain.TaskID(task),
		TagID:      domain.TagID(tag),
		TagName:    name,
		Reason:     reason,
		CreatedAt:  fromMS(created),
		ResolvedAt: resolved,
	}, nil
}
