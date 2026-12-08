package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

// ProposedRelation is one Agent relation after quote location. The store
// re-checks both versions against the current versions before writing.
type ProposedRelation struct {
	To         domain.ContentID
	ToVersion  domain.VersionID
	Type       domain.RelationType
	Rationale  string
	FromQuotes []domain.Citation
	ToQuotes   []domain.Citation
}

// ProposedRecommendation is one Agent suggestion to read a candidate next.
type ProposedRecommendation struct {
	ContentID domain.ContentID
	Reason    string
}

type CompleteRelationTaskInput struct {
	TaskID          domain.TaskID
	ContentID       domain.ContentID
	FromVersion     domain.VersionID
	Relations       []ProposedRelation
	Recommendations []ProposedRecommendation
	TagOperations   []domain.TagOperation
	Now             time.Time
}

// RelationTaskResult reports what one relation commit changed.
type RelationTaskResult struct {
	Created         int
	Existing        int
	Dismissed       int
	Recommendations int
	TagOperations   TagOperationResult
}

// CompleteRelationTask writes relations, their evidence, recommendations, and
// Agent tag operations in one commit with the terminal task state. A task that
// is no longer running wins and writes nothing.
func (s *Store) CompleteRelationTask(ctx context.Context, input CompleteRelationTaskInput) (RelationTaskResult, error) {
	var result RelationTaskResult
	_, err := s.Write(ctx, "relation.complete_task", func(ctx context.Context, r Reader) ([]Stmt, error) {
		taskRow, err := r.One(ctx, `SELECT content_id, kind, state FROM agent_tasks WHERE task_id = ?`, string(input.TaskID))
		if err != nil {
			return nil, err
		}
		taskContent, err := taskRow.String(0)
		if err != nil {
			return nil, err
		}
		taskKind, err := taskRow.String(1)
		if err != nil {
			return nil, err
		}
		taskState, err := taskRow.String(2)
		if err != nil {
			return nil, err
		}
		if taskContent != string(input.ContentID) {
			return nil, fmt.Errorf("%w: task %s belongs to another item", domain.ErrInvalid, input.TaskID)
		}
		if domain.TaskKind(taskKind) != domain.TaskDiscoverRelations {
			return nil, fmt.Errorf("%w: task %s is %s", domain.ErrInvalid, input.TaskID, taskKind)
		}
		if domain.TaskState(taskState) != domain.TaskRunning {
			return nil, fmt.Errorf("%w: task %s is %s", ErrConflict, input.TaskID, taskState)
		}
		source, err := loadContent(ctx, r, input.ContentID)
		if err != nil {
			return nil, err
		}
		if source.CurrentVersion == "" || source.CurrentVersion != input.FromVersion {
			return nil, fmt.Errorf("%w: relation source version changed", domain.ErrConflict)
		}
		if len(input.Relations) > domain.MaxRelationProposals {
			return nil, fmt.Errorf("%w: at most %d relations per task", domain.ErrInvalid, domain.MaxRelationProposals)
		}
		stmts := make([]Stmt, 0, 8)
		for index, proposal := range input.Relations {
			if proposal.To == input.ContentID {
				return nil, fmt.Errorf("%w: relation %d connects the item to itself", domain.ErrInvalid, index+1)
			}
			target, err := loadContent(ctx, r, proposal.To)
			if err != nil {
				return nil, fmt.Errorf("%w: relation %d target %s: %s", domain.ErrInvalid, index+1, proposal.To, err)
			}
			if target.CurrentVersion == "" || target.CurrentVersion != proposal.ToVersion {
				return nil, fmt.Errorf("%w: relation %d target version changed", domain.ErrConflict, index+1)
			}
			shape := domain.RelationProposal{
				From:       input.ContentID,
				To:         proposal.To,
				Type:       proposal.Type,
				Rationale:  proposal.Rationale,
				FromQuotes: proposal.FromQuotes,
				ToQuotes:   proposal.ToQuotes,
			}
			if err := shape.Validate(); err != nil {
				return nil, fmt.Errorf("%w: relation %d: %s", domain.ErrInvalid, index+1, err)
			}
			for _, citation := range proposal.FromQuotes {
				if err := validateCitation(ctx, r, input.ContentID, citation); err != nil {
					return nil, err
				}
			}
			for _, citation := range proposal.ToQuotes {
				if err := validateCitation(ctx, r, proposal.To, citation); err != nil {
					return nil, err
				}
			}
			key := domain.RelationKey{
				From:        domain.ResourceID(input.ContentID),
				To:          domain.ResourceID(proposal.To),
				Type:        proposal.Type,
				FromVersion: input.FromVersion,
				ToVersion:   proposal.ToVersion,
			}
			found, err := relationExists(ctx, r, key)
			if err != nil {
				return nil, err
			}
			if found {
				result.Existing++
				continue
			}
			dismissed, err := relationDismissed(ctx, r, key)
			if err != nil {
				return nil, err
			}
			if dismissed {
				result.Dismissed++
				continue
			}
			relation, err := domain.NewRelation(domain.NewRelationID(),
				key.From, key.To, proposal.Type, input.FromVersion, proposal.ToVersion,
				proposal.Rationale, shape.EvidenceText(), domain.OriginAgent, input.TaskID, input.Now)
			if err != nil {
				return nil, err
			}
			stmts = append(stmts, Stmt{
				SQL: `INSERT INTO relations(` + relationColumns + `) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
				Args: []any{
					string(relation.ID), string(relation.From), string(relation.To), string(relation.Type),
					string(relation.FromVersion), string(relation.ToVersion), relation.Rationale,
					relation.Evidence, string(relation.Origin), string(relation.Status), string(relation.TaskID),
					toMS(relation.CreatedAt), toMS(relation.UpdatedAt),
				},
			})
			for ordinal, citation := range proposal.FromQuotes {
				stmts = append(stmts, relationCitationStmt(relation.ID, "from", ordinal, citation))
			}
			for ordinal, citation := range proposal.ToQuotes {
				stmts = append(stmts, relationCitationStmt(relation.ID, "to", ordinal, citation))
			}
			result.Created++
		}
		for index, proposed := range input.Recommendations {
			target, err := loadContent(ctx, r, proposed.ContentID)
			if err != nil {
				return nil, fmt.Errorf("%w: recommendation %d: %s", domain.ErrInvalid, index+1, err)
			}
			if target.ReadingState != domain.ReadingUnread || target.Archived() {
				return nil, fmt.Errorf("%w: recommendation %d targets an item that is not unread", domain.ErrInvalid, index+1)
			}
			recommendation, err := domain.NewReadingRecommendation(domain.NewRecommendationID(),
				proposed.ContentID, input.TaskID, proposed.Reason, input.Now)
			if err != nil {
				return nil, err
			}
			stmts = append(stmts, Stmt{
				SQL: `INSERT INTO reading_recommendations(recommendation_id, content_id, task_id,
					reason, status, created_at_ms, dismissed_at_ms) VALUES (?,?,?,?,'suggested',?,NULL)
					ON CONFLICT(task_id, content_id) DO NOTHING`,
				Args: []any{string(recommendation.ID), string(recommendation.ItemID), string(recommendation.TaskID),
					recommendation.Reason, toMS(recommendation.CreatedAt)},
			})
			result.Recommendations++
		}
		if len(input.TagOperations) > 0 {
			tagStmts, summary, err := agentTagStatements(ctx, r, input.TaskID, input.TagOperations, input.Now)
			if err != nil {
				return nil, err
			}
			stmts = append(stmts, tagStmts...)
			result.TagOperations = summary
		}
		stmts = append(stmts, Stmt{
			SQL: `UPDATE agent_tasks SET state = 'succeeded', result_resource_id = '',
				error_code = '', error_message = '', updated_at_ms = ?
				WHERE task_id = ? AND state = 'running'`,
			Args:  []any{toMS(input.Now), string(input.TaskID)},
			Guard: true,
		})
		return stmts, nil
	})
	if err != nil {
		return RelationTaskResult{}, err
	}
	return result, nil
}

func relationCitationStmt(id domain.RelationID, side string, ordinal int, citation domain.Citation) Stmt {
	return Stmt{
		SQL: `INSERT INTO relation_citations(relation_id, side, ordinal, version_id, block_id,
			quote, start_char, end_char, page) VALUES (?,?,?,?,?,?,?,?,?)`,
		Args: []any{string(id), side, int64(ordinal), string(citation.VersionID), string(citation.BlockID),
			citation.Quote, int64(citation.StartChar), int64(citation.EndChar), pageValue(citation.Page)},
	}
}

func relationExists(ctx context.Context, r Reader, key domain.RelationKey) (bool, error) {
	_, err := r.One(ctx, `SELECT 1 FROM relations
		WHERE from_resource_id = ? AND to_resource_id = ? AND relation_type = ?
		AND from_version_id = ? AND to_version_id = ?`,
		string(key.From), string(key.To), string(key.Type), string(key.FromVersion), string(key.ToVersion))
	if err == nil {
		return true, nil
	}
	if err == ErrNotFound {
		return false, nil
	}
	return false, err
}

func relationDismissed(ctx context.Context, r Reader, key domain.RelationKey) (bool, error) {
	_, err := r.One(ctx, `SELECT 1 FROM relation_dismissals
		WHERE from_resource_id = ? AND to_resource_id = ? AND relation_type = ?
		AND from_version_id = ? AND to_version_id = ?`,
		string(key.From), string(key.To), string(key.Type), string(key.FromVersion), string(key.ToVersion))
	if err == nil {
		return true, nil
	}
	if err == ErrNotFound {
		return false, nil
	}
	return false, err
}

// RelationEvidencePage is the quoted support stored for one relation.
type RelationEvidencePage struct {
	From []domain.Citation
	To   []domain.Citation
}

func (s *Store) ListRelationEvidence(ctx context.Context, id domain.RelationID) (RelationEvidencePage, error) {
	var page RelationEvidencePage
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, MaxPageSize,
			`SELECT side, version_id, block_id, quote, start_char, end_char, page
			 FROM relation_citations WHERE relation_id = ? ORDER BY side ASC, ordinal ASC`, string(id))
		if err != nil {
			return err
		}
		for _, row := range rows {
			side, err := row.String(0)
			if err != nil {
				return err
			}
			citation, err := scanCitation(row[1:])
			if err != nil {
				return err
			}
			if side == "from" {
				page.From = append(page.From, citation)
			} else if side == "to" {
				page.To = append(page.To, citation)
			} else {
				return fmt.Errorf("%w: relation evidence side %q", ErrCorrupt, side)
			}
		}
		return nil
	})
	return page, err
}

// RelationCounts counts the latest visible relation per directed triple for
// each supplied Resource. A newer version replaces an older one and a
// dismissed pair is invisible until a later version creates a new suggestion.
func (s *Store) RelationCounts(ctx context.Context, resources []domain.ResourceID) (map[domain.ResourceID]domain.RelationCounts, error) {
	out := make(map[domain.ResourceID]domain.RelationCounts, len(resources))
	if len(resources) > MaxPageSize {
		return nil, fmt.Errorf("%w: relation count resource list %d", domain.ErrInvalid, len(resources))
	}
	for start := 0; start < len(resources); start += 90 {
		end := start + 90
		if end > len(resources) {
			end = len(resources)
		}
		if err := s.relationCountChunk(ctx, resources[start:end], out); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Store) relationCountChunk(ctx context.Context, resources []domain.ResourceID, out map[domain.ResourceID]domain.RelationCounts) error {
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(resources)), ",")
	args := make([]any, 0, len(resources)*2)
	for _, resource := range resources {
		args = append(args, string(resource))
	}
	for _, resource := range resources {
		args = append(args, string(resource))
	}
	return s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, MaxPageSize,
			`WITH ranked AS (
				SELECT from_resource_id, to_resource_id, relation_type, status,
					ROW_NUMBER() OVER (
						PARTITION BY from_resource_id, to_resource_id, relation_type
						ORDER BY updated_at_ms DESC, relation_id DESC
					) AS rn
				FROM relations
				WHERE status <> 'dismissed'
					AND (from_resource_id IN (`+placeholders+`) OR to_resource_id IN (`+placeholders+`))
			), endpoints AS (
				SELECT from_resource_id AS resource_id, status FROM ranked WHERE rn = 1
				UNION ALL
				SELECT to_resource_id AS resource_id, status FROM ranked WHERE rn = 1
			)
			SELECT resource_id, status, COUNT(*) FROM endpoints GROUP BY resource_id, status`,
			args...)
		if err != nil {
			return err
		}
		for _, row := range rows {
			resource, err := row.String(0)
			if err != nil {
				return err
			}
			status, err := row.String(1)
			if err != nil {
				return err
			}
			count, err := row.Int(2)
			if err != nil {
				return err
			}
			current := out[domain.ResourceID(resource)]
			switch domain.RelationStatus(status) {
			case domain.RelationPinned:
				current.Pinned += int(count)
			case domain.RelationSuggested:
				current.Suggested += int(count)
			default:
				return fmt.Errorf("%w: relation count status %q", ErrCorrupt, status)
			}
			out[domain.ResourceID(resource)] = current
		}
		return nil
	})
}
