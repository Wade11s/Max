package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const summaryColumns = `summary_resource_id, content_id, task_id, version, agent_id, model_id,
	language, partial, coverage, created_at_ms`

type SaveSummaryInput struct {
	ContentID domain.ContentID
	TaskID    domain.TaskID
	Claims    []domain.Claim
	AgentID   string
	ModelID   string
	Language  string
	Partial   bool
	Coverage  string
	Now       time.Time
}

func (s *Store) SaveSummary(ctx context.Context, input SaveSummaryInput) (domain.Summary, error) {
	return s.writeSummary(ctx, "summary.save", input, false)
}

// CompleteSummary stores a new Summary version and the terminal task state in
// one commit. A task that is no longer running wins, and no artifact is written.
func (s *Store) CompleteSummary(ctx context.Context, input SaveSummaryInput) (domain.Summary, error) {
	return s.writeSummary(ctx, "summary.complete", input, true)
}

func (s *Store) writeSummary(ctx context.Context, name string, input SaveSummaryInput, completeTask bool) (domain.Summary, error) {
	var summary domain.Summary
	_, err := s.Write(ctx, name, func(ctx context.Context, r Reader) ([]Stmt, error) {
		if _, err := loadContent(ctx, r, input.ContentID); err != nil {
			return nil, err
		}
		taskRow, err := r.One(ctx, `SELECT content_id, kind FROM agent_tasks WHERE task_id = ?`, string(input.TaskID))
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
		if taskContent != string(input.ContentID) {
			return nil, fmt.Errorf("%w: task %s belongs to another item", domain.ErrInvalid, input.TaskID)
		}
		if domain.TaskKind(taskKind) != domain.TaskSummarize {
			return nil, fmt.Errorf("%w: task %s is %s", domain.ErrInvalid, input.TaskID, taskKind)
		}
		if completeTask {
			state, err := taskState(ctx, r, input.TaskID)
			if err != nil {
				return nil, err
			}
			if state != domain.TaskRunning {
				return nil, fmt.Errorf("%w: task %s is %s", ErrConflict, input.TaskID, state)
			}
		}
		row, err := r.One(ctx, `SELECT COALESCE(MAX(version), 0) FROM summaries WHERE content_id = ?`, string(input.ContentID))
		if err != nil {
			return nil, err
		}
		maxVersion, err := row.Int(0)
		if err != nil {
			return nil, err
		}
		summary = domain.Summary{
			Resource:  domain.NewResourceID(),
			ContentID: input.ContentID,
			TaskID:    input.TaskID,
			Version:   int(maxVersion) + 1,
			Claims:    input.Claims,
			AgentID:   input.AgentID,
			ModelID:   input.ModelID,
			Language:  input.Language,
			Partial:   input.Partial,
			Coverage:  input.Coverage,
			CreatedAt: input.Now,
		}
		if err := summary.Validate(); err != nil {
			return nil, err
		}
		for _, claim := range summary.Claims {
			for _, citation := range claim.Citations {
				if err := validateCitation(ctx, r, summary.ContentID, citation); err != nil {
					return nil, err
				}
			}
		}
		stmts := []Stmt{
			{
				SQL:  `INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?, 'summary', ?)`,
				Args: []any{string(summary.Resource), toMS(summary.CreatedAt)},
			},
			{
				SQL: `INSERT INTO summaries(` + summaryColumns + `) VALUES (?,?,?,?,?,?,?,?,?,?)`,
				Args: []any{string(summary.Resource), string(summary.ContentID), string(summary.TaskID),
					int64(summary.Version), summary.AgentID, summary.ModelID, summary.Language,
					boolInt(summary.Partial), summary.Coverage, toMS(summary.CreatedAt)},
			},
		}
		for claimIndex, claim := range summary.Claims {
			stmts = append(stmts, Stmt{
				SQL:  `INSERT INTO summary_claims(summary_resource_id, ordinal, text) VALUES (?,?,?)`,
				Args: []any{string(summary.Resource), int64(claimIndex), claim.Text},
			})
			for citationIndex, citation := range claim.Citations {
				stmts = append(stmts, Stmt{
					SQL: `INSERT INTO summary_citations(summary_resource_id, claim_ordinal, ordinal,
						version_id, block_id, quote, start_char, end_char, page) VALUES (?,?,?,?,?,?,?,?,?)`,
					Args: []any{string(summary.Resource), int64(claimIndex), int64(citationIndex),
						string(citation.VersionID), string(citation.BlockID), citation.Quote,
						int64(citation.StartChar), int64(citation.EndChar), pageValue(citation.Page)},
				})
			}
		}
		if completeTask {
			stmts = append(stmts, Stmt{
				SQL: `UPDATE agent_tasks SET state = 'succeeded', result_resource_id = ?,
					error_code = '', error_message = '', updated_at_ms = ?
					WHERE task_id = ? AND state = 'running'`,
				Args:  []any{string(summary.Resource), toMS(input.Now), string(input.TaskID)},
				Guard: true,
			})
		}
		return stmts, nil
	})
	if err != nil {
		return domain.Summary{}, err
	}
	return summary, nil
}

func (s *Store) GetSummary(ctx context.Context, resource domain.ResourceID) (domain.Summary, error) {
	var summary domain.Summary
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT `+summaryColumns+` FROM summaries WHERE summary_resource_id = ?`, string(resource))
		if err != nil {
			return err
		}
		summary, err = scanSummary(row)
		return err
	})
	return summary, err
}

// LatestSummary returns the newest Summary for an item.
func (s *Store) LatestSummary(ctx context.Context, contentID domain.ContentID) (domain.Summary, bool, error) {
	var summary domain.Summary
	found := false
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT `+summaryColumns+` FROM summaries WHERE content_id = ?
			ORDER BY version DESC`, string(contentID))
		if err != nil {
			if errors.Is(err, ErrNotFound) {
				return nil
			}
			return err
		}
		found = true
		summary, err = scanSummary(row)
		return err
	})
	return summary, found, err
}

type SummaryPage struct {
	Summaries []domain.Summary
	Page      PageInfo
}

func (s *Store) ListSummaries(ctx context.Context, contentID domain.ContentID, page Page) (SummaryPage, error) {
	size, err := page.limit()
	if err != nil {
		return SummaryPage{}, err
	}
	var result SummaryPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"content_id = ?"}
		args := []any{string(contentID)}
		if page.Cursor != "" {
			where = append(where, "(version < ? OR (version = ? AND summary_resource_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+summaryColumns+` FROM summaries WHERE `+strings.Join(where, " AND ")+
				` ORDER BY version DESC, summary_resource_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			version, _ := row.Int(3)
			id, _ := row.String(0)
			return version, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Summaries = make([]domain.Summary, 0, len(rows))
		for _, row := range rows {
			summary, err := scanSummary(row)
			if err != nil {
				return err
			}
			result.Summaries = append(result.Summaries, summary)
		}
		return nil
	})
	return result, err
}

type ClaimPage struct {
	Claims []domain.Claim
	Page   PageInfo
}

func (s *Store) ListSummaryClaims(ctx context.Context, summary domain.ResourceID, page Page) (ClaimPage, error) {
	size, err := page.limit()
	if err != nil {
		return ClaimPage{}, err
	}
	var result ClaimPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, _, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"summary_resource_id = ?"}
		args := []any{string(summary)}
		if page.Cursor != "" {
			where = append(where, "ordinal > ?")
			args = append(args, n)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT ordinal, text FROM summary_claims WHERE `+strings.Join(where, " AND ")+` ORDER BY ordinal ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			ordinal, _ := row.Int(0)
			return ordinal, ""
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Claims = make([]domain.Claim, 0, len(rows))
		for _, row := range rows {
			text, err := row.String(1)
			if err != nil {
				return err
			}
			result.Claims = append(result.Claims, domain.Claim{Text: text})
		}
		return nil
	})
	return result, err
}

type CitationPage struct {
	Citations []domain.Citation
	Page      PageInfo
}

func (s *Store) ListSummaryCitations(ctx context.Context, summary domain.ResourceID, claimOrdinal int, page Page) (CitationPage, error) {
	size, err := page.limit()
	if err != nil {
		return CitationPage{}, err
	}
	var result CitationPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, _, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"summary_resource_id = ?", "claim_ordinal = ?"}
		args := []any{string(summary), int64(claimOrdinal)}
		if page.Cursor != "" {
			where = append(where, "ordinal > ?")
			args = append(args, n)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT version_id, block_id, quote, start_char, end_char, page, ordinal
			 FROM summary_citations WHERE `+strings.Join(where, " AND ")+` ORDER BY ordinal ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			ordinal, _ := row.Int(6)
			return ordinal, ""
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Citations = make([]domain.Citation, 0, len(rows))
		for _, row := range rows {
			citation, err := scanCitation(row)
			if err != nil {
				return err
			}
			result.Citations = append(result.Citations, citation)
		}
		return nil
	})
	return result, err
}

func scanSummary(row Row) (domain.Summary, error) {
	resource, err := row.String(0)
	if err != nil {
		return domain.Summary{}, err
	}
	content, err := row.String(1)
	if err != nil {
		return domain.Summary{}, err
	}
	task, err := row.String(2)
	if err != nil {
		return domain.Summary{}, err
	}
	version, err := row.Int(3)
	if err != nil {
		return domain.Summary{}, err
	}
	agent, err := row.String(4)
	if err != nil {
		return domain.Summary{}, err
	}
	model, err := row.String(5)
	if err != nil {
		return domain.Summary{}, err
	}
	language, err := row.String(6)
	if err != nil {
		return domain.Summary{}, err
	}
	partial, err := row.Bool(7)
	if err != nil {
		return domain.Summary{}, err
	}
	coverage, err := row.String(8)
	if err != nil {
		return domain.Summary{}, err
	}
	created, err := row.Int(9)
	if err != nil {
		return domain.Summary{}, err
	}
	return domain.Summary{
		Resource:  domain.ResourceID(resource),
		ContentID: domain.ContentID(content),
		TaskID:    domain.TaskID(task),
		Version:   int(version),
		AgentID:   agent,
		ModelID:   model,
		Language:  language,
		Partial:   partial,
		Coverage:  coverage,
		CreatedAt: fromMS(created),
	}, nil
}

func scanCitation(row Row) (domain.Citation, error) {
	version, err := row.String(0)
	if err != nil {
		return domain.Citation{}, err
	}
	block, err := row.String(1)
	if err != nil {
		return domain.Citation{}, err
	}
	quote, err := row.String(2)
	if err != nil {
		return domain.Citation{}, err
	}
	start, err := row.Int(3)
	if err != nil {
		return domain.Citation{}, err
	}
	end, err := row.Int(4)
	if err != nil {
		return domain.Citation{}, err
	}
	page, err := optionalInt(row, 5)
	if err != nil {
		return domain.Citation{}, err
	}
	return domain.Citation{
		VersionID: domain.VersionID(version),
		BlockID:   domain.BlockID(block),
		Quote:     quote,
		StartChar: int(start),
		EndChar:   int(end),
		Page:      page,
	}, nil
}
