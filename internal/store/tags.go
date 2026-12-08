package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const (
	tagColumns        = `tag_id, canonical_name, origin, created_at_ms, merged_into_tag_id, merged_at_ms`
	assignmentColumns = `assignment_id, tag_id, resource_id, origin, reason, task_id, merge_id, merge_role, created_at_ms`
	mergeColumns      = `merge_id, source_tag_id, target_tag_id, source_name, target_name, origin,
		moved_count, duplicate_count, created_at_ms, undone_at_ms, superseded_at_ms`
	auditColumns = `audit_id, tag_id, merge_id, action, origin, before, after, created_at_ms`
)

type CreateTagInput struct {
	Name   string
	Origin domain.Origin
	Now    time.Time
}

func (s *Store) CreateTag(ctx context.Context, input CreateTagInput) (domain.Tag, bool, error) {
	var tag domain.Tag
	created := false
	_, err := s.Write(ctx, "tag.create", func(ctx context.Context, r Reader) ([]Stmt, error) {
		name, err := domain.NormalizeTagName(input.Name)
		if err != nil {
			return nil, err
		}
		existing, found, err := tagByName(ctx, r, name)
		if err != nil {
			return nil, err
		}
		if found {
			tag = existing
			return nil, nil
		}
		tag, err = domain.NewTag(domain.NewTagID(), name, input.Origin, input.Now)
		if err != nil {
			return nil, err
		}
		created = true
		return []Stmt{
			{
				SQL:  `INSERT INTO tags(` + tagColumns + `) VALUES (?,?,?,?,NULL,NULL)`,
				Args: []any{string(tag.ID), tag.Name, string(tag.Origin), toMS(tag.CreatedAt)},
			},
			auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: tag.ID, Action: domain.AuditTagCreate,
				Origin: tag.Origin, After: tag.Name, CreatedAt: input.Now}),
		}, nil
	})
	if err != nil {
		return domain.Tag{}, false, err
	}
	return tag, created, nil
}

type RenameTagInput struct {
	TagID  domain.TagID
	Name   string
	Origin domain.Origin
	Now    time.Time
}

func (s *Store) RenameTag(ctx context.Context, input RenameTagInput) (domain.Tag, error) {
	var tag domain.Tag
	_, err := s.Write(ctx, "tag.rename", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if !input.Origin.Valid() {
			return nil, domain.ErrInvalid
		}
		if input.Now.IsZero() {
			return nil, fmt.Errorf("%w: rename time is zero", domain.ErrInvalid)
		}
		existing, err := loadTag(ctx, r, input.TagID)
		if err != nil {
			return nil, err
		}
		if existing.MergedInto != "" {
			return nil, fmt.Errorf("%w: tag %s was merged into %s", domain.ErrState, existing.ID, existing.MergedInto)
		}
		name, err := domain.NormalizeTagName(input.Name)
		if err != nil {
			return nil, err
		}
		tag = existing
		if name == existing.Name {
			return nil, nil
		}
		owner, found, err := tagNameOwner(ctx, r, name)
		if err != nil {
			return nil, err
		}
		if found && owner != existing.ID {
			return nil, fmt.Errorf("%w: tag name %q is already used by %s", domain.ErrConflict, name, owner)
		}
		stmts := []Stmt{}
		if found && owner == existing.ID {
			stmts = append(stmts, Stmt{
				SQL:  `DELETE FROM tag_aliases WHERE name = ? AND tag_id = ?`,
				Args: []any{name, string(existing.ID)},
			})
		}
		stmts = append(stmts,
			Stmt{
				SQL: `INSERT INTO tag_aliases(name, tag_id, origin, merge_id, origin_tag_id, created_at_ms)
					VALUES (?,?,?,'','',?) ON CONFLICT(name) DO NOTHING`,
				Args: []any{existing.Name, string(existing.ID), string(input.Origin), toMS(input.Now)},
			},
			Stmt{
				SQL:   `UPDATE tags SET canonical_name = ? WHERE tag_id = ? AND canonical_name = ? AND merged_into_tag_id IS NULL`,
				Args:  []any{name, string(existing.ID), existing.Name},
				Guard: true,
			},
			auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: existing.ID, Action: domain.AuditTagRename,
				Origin: input.Origin, Before: existing.Name, After: name, CreatedAt: input.Now}),
		)
		tag.Name = name
		return stmts, nil
	})
	if err != nil {
		return domain.Tag{}, err
	}
	return tag, nil
}

type AssignTagInput struct {
	TagID      domain.TagID
	ResourceID domain.ResourceID
	Origin     domain.Origin
	Reason     string
	TaskID     domain.TaskID
	Now        time.Time
}

func (s *Store) AssignTag(ctx context.Context, input AssignTagInput) (domain.TagAssignment, bool, error) {
	var assignment domain.TagAssignment
	created := false
	_, err := s.Write(ctx, "tag.assign", func(ctx context.Context, r Reader) ([]Stmt, error) {
		tag, err := loadTag(ctx, r, input.TagID)
		if err != nil {
			return nil, err
		}
		if tag.MergedInto != "" {
			return nil, fmt.Errorf("%w: tag %s was merged into %s", domain.ErrState, tag.ID, tag.MergedInto)
		}
		if _, err := r.One(ctx, `SELECT kind FROM resources WHERE resource_id = ?`, string(input.ResourceID)); err != nil {
			return nil, err
		}
		row, err := r.One(ctx, `SELECT `+assignmentColumns+` FROM tag_assignments WHERE tag_id = ? AND resource_id = ?`,
			string(input.TagID), string(input.ResourceID))
		if err == nil {
			assignment, err = scanAssignment(row)
			return nil, err
		}
		if !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		assignment, err = domain.NewTagAssignment(domain.NewAssignmentID(), input.TagID,
			input.ResourceID, input.Origin, input.Reason, input.TaskID, input.Now)
		if err != nil {
			return nil, err
		}
		created = true
		return []Stmt{
			{
				SQL: `INSERT INTO tag_assignments(` + assignmentColumns + `) VALUES (?,?,?,?,?,?,?,'',?)`,
				Args: []any{string(assignment.ID), string(assignment.TagID), string(assignment.ResourceID),
					string(assignment.Origin), assignment.Reason, string(assignment.TaskID),
					"", toMS(assignment.CreatedAt)},
			},
			auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: assignment.TagID, Action: domain.AuditTagAssign,
				Origin: assignment.Origin, After: string(assignment.ResourceID), CreatedAt: input.Now}),
		}, nil
	})
	if err != nil {
		return domain.TagAssignment{}, false, err
	}
	return assignment, created, nil
}

func (s *Store) UnassignTag(ctx context.Context, id domain.AssignmentID, origin domain.Origin, now time.Time) error {
	_, err := s.Write(ctx, "tag.unassign", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if !origin.Valid() {
			return nil, domain.ErrInvalid
		}
		if now.IsZero() {
			return nil, fmt.Errorf("%w: unassign time is zero", domain.ErrInvalid)
		}
		row, err := r.One(ctx, `SELECT `+assignmentColumns+` FROM tag_assignments WHERE assignment_id = ?`, string(id))
		if err != nil {
			return nil, err
		}
		assignment, err := scanAssignment(row)
		if err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL:   `DELETE FROM tag_assignments WHERE assignment_id = ?`,
				Args:  []any{string(id)},
				Guard: true,
			},
			auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: assignment.TagID,
				Action: domain.AuditTagUnassign, Origin: origin, Before: string(assignment.ResourceID), CreatedAt: now}),
		}, nil
	})
	return err
}

type MergeTagsInput struct {
	Source domain.TagID
	Target domain.TagID
	Origin domain.Origin
	Now    time.Time
}

type MergeOutcome struct {
	Merge   domain.TagMerge
	Changed bool
}

func (s *Store) MergeTags(ctx context.Context, input MergeTagsInput) (MergeOutcome, error) {
	var outcome MergeOutcome
	_, err := s.Write(ctx, "tag.merge", func(ctx context.Context, r Reader) ([]Stmt, error) {
		source, err := loadTag(ctx, r, input.Source)
		if err != nil {
			return nil, err
		}
		target, err := loadTag(ctx, r, input.Target)
		if err != nil {
			return nil, err
		}
		var prior *domain.TagMerge
		if source.MergedInto == target.ID {
			row, err := r.One(ctx, `SELECT `+mergeColumns+` FROM tag_merges
				WHERE source_tag_id = ? AND target_tag_id = ? AND undone_at_ms IS NULL
				ORDER BY created_at_ms DESC, merge_id DESC`, string(source.ID), string(target.ID))
			if err != nil && !errors.Is(err, ErrNotFound) {
				return nil, err
			}
			if err == nil {
				merge, err := scanMerge(row)
				if err != nil {
					return nil, err
				}
				prior = &merge
			}
		}
		sourceAssignments, err := allAssignmentsForTag(ctx, r, source.ID)
		if err != nil {
			return nil, err
		}
		targetAssignments, err := allAssignmentsForTag(ctx, r, target.ID)
		if err != nil {
			return nil, err
		}
		plan, err := domain.PlanTagMerge(domain.NewTagMergeID(), source, target,
			sourceAssignments, targetAssignments, prior, input.Origin, input.Now)
		if err != nil {
			return nil, err
		}
		outcome.Merge = plan.Merge
		if plan.Noop {
			return nil, nil
		}
		outcome.Changed = true
		return mergeStatements(plan, source, target, input.Origin, input.Now), nil
	})
	if err != nil {
		return MergeOutcome{}, err
	}
	return outcome, nil
}

// mergeStatements plans the fixed statements of one merge. Callers that run a
// merge inside a larger Agent result commit reuse it unchanged.
func mergeStatements(plan domain.TagMergePlan, source, target domain.Tag, origin domain.Origin, now time.Time) []Stmt {
	mergeID := string(plan.Merge.ID)
	return []Stmt{
		{
			SQL: `UPDATE tag_merges SET superseded_at_ms = ?
				WHERE undone_at_ms IS NULL AND superseded_at_ms IS NULL AND merge_id <> ''
				AND (merge_id IN (SELECT merge_id FROM tag_assignments WHERE tag_id = ? AND merge_id <> '')
				OR merge_id IN (SELECT merge_id FROM tag_aliases WHERE tag_id = ? AND merge_id <> ''))`,
			Args: []any{toMS(now), string(source.ID), string(source.ID)},
		},
		{
			SQL: `INSERT INTO tag_aliases(name, tag_id, origin, merge_id, origin_tag_id, created_at_ms)
				VALUES (?,?,?,?,'',?) ON CONFLICT(name) DO NOTHING`,
			Args: []any{source.Name, string(target.ID), string(origin), mergeID, toMS(now)},
		},
		{
			SQL: `UPDATE tag_aliases SET tag_id = ?, merge_id = ?, origin_tag_id = ?
				WHERE tag_id = ?`,
			Args: []any{string(target.ID), mergeID, string(source.ID), string(source.ID)},
		},
		{
			SQL: `UPDATE tag_assignments SET merge_id = ?, merge_role = 'duplicate'
				WHERE tag_id = ? AND resource_id IN (SELECT resource_id FROM tag_assignments WHERE tag_id = ?)`,
			Args: []any{mergeID, string(source.ID), string(target.ID)},
		},
		{
			SQL: `UPDATE tag_assignments SET tag_id = ?, merge_id = ?, merge_role = 'moved'
				WHERE tag_id = ? AND NOT (merge_id = ? AND merge_role = 'duplicate')`,
			Args: []any{string(target.ID), mergeID, string(source.ID), mergeID},
		},
		{
			SQL:   `UPDATE tags SET merged_into_tag_id = ?, merged_at_ms = ? WHERE tag_id = ? AND merged_into_tag_id IS NULL AND canonical_name = ?`,
			Args:  []any{string(target.ID), toMS(now), string(source.ID), source.Name},
			Guard: true,
		},
		{
			SQL: `INSERT INTO tag_merges(` + mergeColumns + `) VALUES (?,?,?,?,?,?,?,?,?,NULL,NULL)`,
			Args: []any{mergeID, string(plan.Merge.Source), string(plan.Merge.Target),
				plan.Merge.SourceName, plan.Merge.TargetName, string(plan.Merge.Origin),
				int64(plan.Merge.Moved), int64(plan.Merge.Duplicate), toMS(plan.Merge.CreatedAt)},
		},
		auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: source.ID, MergeID: plan.Merge.ID,
			Action: domain.AuditTagMerge, Origin: origin,
			Before: source.Name, After: target.Name, CreatedAt: now}),
	}
}

func (s *Store) UndoMerge(ctx context.Context, id domain.TagMergeID, now time.Time) (domain.TagMerge, error) {
	var merge domain.TagMerge
	_, err := s.Write(ctx, "tag.undo_merge", func(ctx context.Context, r Reader) ([]Stmt, error) {
		row, err := r.One(ctx, `SELECT `+mergeColumns+` FROM tag_merges WHERE merge_id = ?`, string(id))
		if err != nil {
			return nil, err
		}
		merge, err = scanMerge(row)
		if err != nil {
			return nil, err
		}
		if err := merge.Undo(now); err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL: `UPDATE tag_assignments SET tag_id = ?, merge_id = '', merge_role = ''
					WHERE merge_id = ? AND merge_role = 'moved' AND tag_id = ?`,
				Args: []any{string(merge.Source), string(merge.ID), string(merge.Target)},
			},
			{
				SQL: `UPDATE tag_assignments SET merge_id = '', merge_role = ''
					WHERE merge_id = ? AND merge_role = 'duplicate' AND tag_id = ?`,
				Args: []any{string(merge.ID), string(merge.Source)},
			},
			{
				SQL:  `DELETE FROM tag_aliases WHERE merge_id = ? AND origin_tag_id = ''`,
				Args: []any{string(merge.ID)},
			},
			{
				SQL: `UPDATE tag_aliases SET tag_id = ?, merge_id = '', origin_tag_id = ''
					WHERE merge_id = ? AND origin_tag_id = ?`,
				Args: []any{string(merge.Source), string(merge.ID), string(merge.Source)},
			},
			{
				SQL:   `UPDATE tags SET merged_into_tag_id = NULL, merged_at_ms = NULL WHERE tag_id = ? AND merged_into_tag_id = ?`,
				Args:  []any{string(merge.Source), string(merge.Target)},
				Guard: true,
			},
			{
				SQL:   `UPDATE tag_merges SET undone_at_ms = ? WHERE merge_id = ? AND undone_at_ms IS NULL AND superseded_at_ms IS NULL`,
				Args:  []any{toMS(now), string(merge.ID)},
				Guard: true,
			},
			auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: merge.Source, MergeID: merge.ID,
				Action: domain.AuditTagUndoMerge, Origin: merge.Origin,
				Before: merge.TargetName, After: merge.SourceName, CreatedAt: now}),
		}, nil
	})
	if err != nil {
		return domain.TagMerge{}, err
	}
	return merge, nil
}

type DeleteTagInput struct {
	TagID     domain.TagID
	Origin    domain.Origin
	Confirmed bool
	Now       time.Time
}

func (s *Store) DeleteTag(ctx context.Context, input DeleteTagInput) error {
	_, err := s.Write(ctx, "tag.delete", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if input.Now.IsZero() {
			return nil, fmt.Errorf("%w: delete time is zero", domain.ErrInvalid)
		}
		tag, err := loadTag(ctx, r, input.TagID)
		if err != nil {
			return nil, err
		}
		if err := tag.CanDelete(input.Origin, input.Confirmed); err != nil {
			return nil, err
		}
		row, err := r.One(ctx, `SELECT COUNT(*) FROM tags WHERE merged_into_tag_id = ?`, string(tag.ID))
		if err != nil {
			return nil, err
		}
		mergedSources, err := row.Int(0)
		if err != nil {
			return nil, err
		}
		if mergedSources > 0 {
			return nil, fmt.Errorf("%w: tag %s is the target of %d merge(s)", domain.ErrConflict, tag.ID, mergedSources)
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
			{
				SQL:  `DELETE FROM tag_assignments WHERE tag_id = ?`,
				Args: []any{string(tag.ID)},
			},
			{
				SQL:  `DELETE FROM tag_aliases WHERE tag_id = ?`,
				Args: []any{string(tag.ID)},
			},
			{
				SQL:   `DELETE FROM tags WHERE tag_id = ?`,
				Args:  []any{string(tag.ID)},
				Guard: true,
			},
			auditStmt(domain.TagAudit{ID: domain.NewAuditID(), TagID: tag.ID, Action: domain.AuditTagDelete,
				Origin: input.Origin, Before: fmt.Sprintf("%s assignments=%d", tag.Name, assignments),
				CreatedAt: input.Now}),
		}, nil
	})
	return err
}

func (s *Store) GetTag(ctx context.Context, id domain.TagID) (domain.Tag, error) {
	var tag domain.Tag
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		var err error
		tag, err = loadTag(ctx, r, id)
		return err
	})
	return tag, err
}

type TagPage struct {
	Tags []domain.Tag
	Page PageInfo
}

func (s *Store) ListTags(ctx context.Context, includeMerged bool, page Page) (TagPage, error) {
	size, err := page.limit()
	if err != nil {
		return TagPage{}, err
	}
	var result TagPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		_, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if !includeMerged {
			where = append(where, "merged_into_tag_id IS NULL")
		}
		if page.Cursor != "" {
			parts := strings.Split(id, "\x1f")
			if len(parts) != 2 {
				return fmt.Errorf("%w: tag cursor", domain.ErrInvalid)
			}
			where = append(where, "(canonical_name > ? OR (canonical_name = ? AND tag_id > ?))")
			args = append(args, parts[0], parts[0], parts[1])
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+tagColumns+` FROM tags WHERE `+strings.Join(where, " AND ")+
				` ORDER BY canonical_name ASC, tag_id ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			name, _ := row.String(1)
			id, _ := row.String(0)
			return 0, name + "\x1f" + id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Tags = make([]domain.Tag, 0, len(rows))
		for _, row := range rows {
			tag, err := scanTag(row)
			if err != nil {
				return err
			}
			result.Tags = append(result.Tags, tag)
		}
		return nil
	})
	return result, err
}

type AliasPage struct {
	Aliases []domain.TagAlias
	Page    PageInfo
}

func (s *Store) ListTagAliases(ctx context.Context, tagID domain.TagID, page Page) (AliasPage, error) {
	size, err := page.limit()
	if err != nil {
		return AliasPage{}, err
	}
	var result AliasPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		_, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"tag_id = ?"}
		args := []any{string(tagID)}
		if page.Cursor != "" {
			where = append(where, "name > ?")
			args = append(args, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT name, tag_id, origin, merge_id, origin_tag_id, created_at_ms FROM tag_aliases WHERE `+
				strings.Join(where, " AND ")+` ORDER BY name ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			name, _ := row.String(0)
			return 0, name
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Aliases = make([]domain.TagAlias, 0, len(rows))
		for _, row := range rows {
			alias, err := scanAlias(row)
			if err != nil {
				return err
			}
			result.Aliases = append(result.Aliases, alias)
		}
		return nil
	})
	return result, err
}

type AssignmentQuery struct {
	Page       Page
	TagID      *domain.TagID
	ResourceID *domain.ResourceID
}

type AssignmentPage struct {
	Assignments []domain.TagAssignment
	Page        PageInfo
}

func (s *Store) ListTagAssignments(ctx context.Context, query AssignmentQuery) (AssignmentPage, error) {
	size, err := query.Page.limit()
	if err != nil {
		return AssignmentPage{}, err
	}
	var result AssignmentPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(query.Page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"t.merged_into_tag_id IS NULL"}
		args := []any{}
		if query.TagID != nil {
			where = append(where, "ta.tag_id = ?")
			args = append(args, string(*query.TagID))
		}
		if query.ResourceID != nil {
			where = append(where, "ta.resource_id = ?")
			args = append(args, string(*query.ResourceID))
		}
		if query.Page.Cursor != "" {
			where = append(where, "(ta.created_at_ms < ? OR (ta.created_at_ms = ? AND ta.assignment_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT ta.assignment_id, ta.tag_id, ta.resource_id, ta.origin, ta.reason, ta.task_id,
				ta.merge_id, ta.merge_role, ta.created_at_ms
			 FROM tag_assignments ta JOIN tags t ON t.tag_id = ta.tag_id WHERE `+
				strings.Join(where, " AND ")+` ORDER BY ta.created_at_ms DESC, ta.assignment_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(8)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Assignments = make([]domain.TagAssignment, 0, len(rows))
		for _, row := range rows {
			assignment, err := scanAssignment(row)
			if err != nil {
				return err
			}
			result.Assignments = append(result.Assignments, assignment)
		}
		return nil
	})
	return result, err
}

type MergePage struct {
	Merges []domain.TagMerge
	Page   PageInfo
}

func (s *Store) ListTagMerges(ctx context.Context, page Page) (MergePage, error) {
	size, err := page.limit()
	if err != nil {
		return MergePage{}, err
	}
	var result MergePage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if page.Cursor != "" {
			where = append(where, "(created_at_ms < ? OR (created_at_ms = ? AND merge_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+mergeColumns+` FROM tag_merges WHERE `+strings.Join(where, " AND ")+
				` ORDER BY created_at_ms DESC, merge_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(8)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Merges = make([]domain.TagMerge, 0, len(rows))
		for _, row := range rows {
			merge, err := scanMerge(row)
			if err != nil {
				return err
			}
			result.Merges = append(result.Merges, merge)
		}
		return nil
	})
	return result, err
}

type AuditPage struct {
	Audits []domain.TagAudit
	Page   PageInfo
}

func (s *Store) ListTagAudit(ctx context.Context, page Page) (AuditPage, error) {
	size, err := page.limit()
	if err != nil {
		return AuditPage{}, err
	}
	var result AuditPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"1=1"}
		args := []any{}
		if page.Cursor != "" {
			where = append(where, "(created_at_ms < ? OR (created_at_ms = ? AND audit_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+auditColumns+` FROM tag_audit WHERE `+strings.Join(where, " AND ")+
				` ORDER BY created_at_ms DESC, audit_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(7)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Audits = make([]domain.TagAudit, 0, len(rows))
		for _, row := range rows {
			audit, err := scanAudit(row)
			if err != nil {
				return err
			}
			result.Audits = append(result.Audits, audit)
		}
		return nil
	})
	return result, err
}

func tagByName(ctx context.Context, r Reader, name string) (domain.Tag, bool, error) {
	row, err := r.One(ctx, `SELECT `+tagColumns+` FROM tags
		WHERE canonical_name = ? AND merged_into_tag_id IS NULL`, name)
	if err == nil {
		tag, err := scanTag(row)
		return tag, err == nil, err
	}
	if !errors.Is(err, ErrNotFound) {
		return domain.Tag{}, false, err
	}
	row, err = r.One(ctx, `SELECT t.tag_id, t.canonical_name, t.origin, t.created_at_ms,
		t.merged_into_tag_id, t.merged_at_ms
		FROM tag_aliases a JOIN tags t ON t.tag_id = a.tag_id
		WHERE a.name = ? AND t.merged_into_tag_id IS NULL`, name)
	if err == nil {
		tag, err := scanTag(row)
		return tag, err == nil, err
	}
	if errors.Is(err, ErrNotFound) {
		return domain.Tag{}, false, nil
	}
	return domain.Tag{}, false, err
}

func tagNameOwner(ctx context.Context, r Reader, name string) (domain.TagID, bool, error) {
	row, err := r.One(ctx, `SELECT tag_id FROM tags WHERE canonical_name = ? AND merged_into_tag_id IS NULL`, name)
	if err == nil {
		id, err := row.String(0)
		return domain.TagID(id), err == nil, err
	}
	if !errors.Is(err, ErrNotFound) {
		return "", false, err
	}
	row, err = r.One(ctx, `SELECT tag_id FROM tag_aliases WHERE name = ?`, name)
	if err == nil {
		id, err := row.String(0)
		return domain.TagID(id), err == nil, err
	}
	if errors.Is(err, ErrNotFound) {
		return "", false, nil
	}
	return "", false, err
}

func loadTag(ctx context.Context, r Reader, id domain.TagID) (domain.Tag, error) {
	row, err := r.One(ctx, `SELECT `+tagColumns+` FROM tags WHERE tag_id = ?`, string(id))
	if err != nil {
		return domain.Tag{}, err
	}
	return scanTag(row)
}

func scanTag(row Row) (domain.Tag, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.Tag{}, err
	}
	name, err := row.String(1)
	if err != nil {
		return domain.Tag{}, err
	}
	originRaw, err := row.String(2)
	if err != nil {
		return domain.Tag{}, err
	}
	origin := domain.Origin(originRaw)
	if !origin.Valid() {
		return domain.Tag{}, fmt.Errorf("%w: tag origin %q", ErrCorrupt, originRaw)
	}
	created, err := row.Int(3)
	if err != nil {
		return domain.Tag{}, err
	}
	mergedInto, err := optionalString(row, 4)
	if err != nil {
		return domain.Tag{}, err
	}
	mergedAt, err := row.TimePtr(5)
	if err != nil {
		return domain.Tag{}, err
	}
	return domain.Tag{
		ID:         domain.TagID(id),
		Name:       name,
		Origin:     origin,
		CreatedAt:  fromMS(created),
		MergedInto: domain.TagID(mergedInto),
		MergedAt:   mergedAt,
	}, nil
}

func optionalString(row Row, i int) (string, error) {
	if i >= len(row) {
		return "", ErrCorrupt
	}
	if row[i] == nil {
		return "", nil
	}
	return row.String(i)
}

const maxMergeAssignments = 10000

func allAssignmentsForTag(ctx context.Context, r Reader, tagID domain.TagID) ([]domain.TagAssignment, error) {
	var out []domain.TagAssignment
	after := ""
	for {
		rows, err := r.Many(ctx, MaxPageSize,
			`SELECT `+assignmentColumns+` FROM tag_assignments
			 WHERE tag_id = ? AND assignment_id > ? ORDER BY assignment_id ASC`,
			string(tagID), after)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			assignment, err := scanAssignment(row)
			if err != nil {
				return nil, err
			}
			out = append(out, assignment)
			if len(out) > maxMergeAssignments {
				return nil, fmt.Errorf("%w: tag %s has more than %d assignments", ErrConflict, tagID, maxMergeAssignments)
			}
		}
		if len(rows) < MaxPageSize {
			return out, nil
		}
		after, err = rows[len(rows)-1].String(0)
		if err != nil {
			return nil, err
		}
	}
}

func scanAssignment(row Row) (domain.TagAssignment, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	tag, err := row.String(1)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	resource, err := row.String(2)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	originRaw, err := row.String(3)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	origin := domain.Origin(originRaw)
	if !origin.Valid() {
		return domain.TagAssignment{}, fmt.Errorf("%w: assignment origin %q", ErrCorrupt, originRaw)
	}
	reason, err := row.String(4)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	task, err := row.String(5)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	merge, err := row.String(6)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	roleRaw, err := row.String(7)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	role := domain.TagMergeRole(roleRaw)
	if roleRaw != "" && !role.Valid() {
		return domain.TagAssignment{}, fmt.Errorf("%w: merge role %q", ErrCorrupt, roleRaw)
	}
	created, err := row.Int(8)
	if err != nil {
		return domain.TagAssignment{}, err
	}
	return domain.TagAssignment{
		ID:         domain.AssignmentID(id),
		TagID:      domain.TagID(tag),
		ResourceID: domain.ResourceID(resource),
		Origin:     origin,
		Reason:     reason,
		TaskID:     domain.TaskID(task),
		MergeID:    domain.TagMergeID(merge),
		MergeRole:  role,
		CreatedAt:  fromMS(created),
	}, nil
}

func scanMerge(row Row) (domain.TagMerge, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.TagMerge{}, err
	}
	source, err := row.String(1)
	if err != nil {
		return domain.TagMerge{}, err
	}
	target, err := row.String(2)
	if err != nil {
		return domain.TagMerge{}, err
	}
	sourceName, err := row.String(3)
	if err != nil {
		return domain.TagMerge{}, err
	}
	targetName, err := row.String(4)
	if err != nil {
		return domain.TagMerge{}, err
	}
	originRaw, err := row.String(5)
	if err != nil {
		return domain.TagMerge{}, err
	}
	origin := domain.Origin(originRaw)
	if !origin.Valid() {
		return domain.TagMerge{}, fmt.Errorf("%w: merge origin %q", ErrCorrupt, originRaw)
	}
	moved, err := row.Int(6)
	if err != nil {
		return domain.TagMerge{}, err
	}
	duplicate, err := row.Int(7)
	if err != nil {
		return domain.TagMerge{}, err
	}
	created, err := row.Int(8)
	if err != nil {
		return domain.TagMerge{}, err
	}
	undone, err := row.TimePtr(9)
	if err != nil {
		return domain.TagMerge{}, err
	}
	superseded, err := row.TimePtr(10)
	if err != nil {
		return domain.TagMerge{}, err
	}
	return domain.TagMerge{
		ID:           domain.TagMergeID(id),
		Source:       domain.TagID(source),
		Target:       domain.TagID(target),
		SourceName:   sourceName,
		TargetName:   targetName,
		Origin:       origin,
		Moved:        int(moved),
		Duplicate:    int(duplicate),
		CreatedAt:    fromMS(created),
		UndoneAt:     undone,
		SupersededAt: superseded,
	}, nil
}

func scanAlias(row Row) (domain.TagAlias, error) {
	name, err := row.String(0)
	if err != nil {
		return domain.TagAlias{}, err
	}
	tag, err := row.String(1)
	if err != nil {
		return domain.TagAlias{}, err
	}
	originRaw, err := row.String(2)
	if err != nil {
		return domain.TagAlias{}, err
	}
	origin := domain.Origin(originRaw)
	if !origin.Valid() {
		return domain.TagAlias{}, fmt.Errorf("%w: alias origin %q", ErrCorrupt, originRaw)
	}
	merge, err := row.String(3)
	if err != nil {
		return domain.TagAlias{}, err
	}
	originTag, err := row.String(4)
	if err != nil {
		return domain.TagAlias{}, err
	}
	created, err := row.Int(5)
	if err != nil {
		return domain.TagAlias{}, err
	}
	return domain.TagAlias{
		Name:        name,
		TagID:       domain.TagID(tag),
		Origin:      origin,
		MergeID:     domain.TagMergeID(merge),
		OriginTagID: domain.TagID(originTag),
		CreatedAt:   fromMS(created),
	}, nil
}

func scanAudit(row Row) (domain.TagAudit, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.TagAudit{}, err
	}
	tag, err := row.String(1)
	if err != nil {
		return domain.TagAudit{}, err
	}
	merge, err := row.String(2)
	if err != nil {
		return domain.TagAudit{}, err
	}
	action, err := row.String(3)
	if err != nil {
		return domain.TagAudit{}, err
	}
	originRaw, err := row.String(4)
	if err != nil {
		return domain.TagAudit{}, err
	}
	origin := domain.Origin(originRaw)
	if !origin.Valid() {
		return domain.TagAudit{}, fmt.Errorf("%w: audit origin %q", ErrCorrupt, originRaw)
	}
	before, err := row.String(5)
	if err != nil {
		return domain.TagAudit{}, err
	}
	after, err := row.String(6)
	if err != nil {
		return domain.TagAudit{}, err
	}
	created, err := row.Int(7)
	if err != nil {
		return domain.TagAudit{}, err
	}
	return domain.TagAudit{
		ID:        domain.AuditID(id),
		TagID:     domain.TagID(tag),
		MergeID:   domain.TagMergeID(merge),
		Action:    domain.TagAuditAction(action),
		Origin:    origin,
		Before:    before,
		After:     after,
		CreatedAt: fromMS(created),
	}, nil
}

func auditStmt(audit domain.TagAudit) Stmt {
	return Stmt{
		SQL: `INSERT INTO tag_audit(` + auditColumns + `) VALUES (?,?,?,?,?,?,?,?)`,
		Args: []any{string(audit.ID), string(audit.TagID), string(audit.MergeID),
			string(audit.Action), string(audit.Origin), audit.Before, audit.After, toMS(audit.CreatedAt)},
	}
}
