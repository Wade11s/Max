package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

type SaveSelectionInput struct {
	ContentID domain.ContentID
	VersionID domain.VersionID
	BlockID   domain.BlockID
	// BlockText is the normalized text of BlockID. The store verifies the
	// quote against it before saving the selection.
	BlockText string
	Quote     string
	StartChar int
	EndChar   int
	Now       time.Time
}

func (s *Store) SavePassage(ctx context.Context, input SaveSelectionInput) (domain.Passage, error) {
	var passage domain.Passage
	_, err := s.Write(ctx, "passage.create", func(ctx context.Context, r Reader) ([]Stmt, error) {
		block, err := loadBlock(ctx, r, input.BlockID)
		if err != nil {
			return nil, err
		}
		if block.ContentID != input.ContentID || block.VersionID != input.VersionID {
			return nil, domain.ErrConflict
		}
		resource := domain.NewResourceID()
		passage, err = domain.NewPassage(resource, block, input.BlockText, input.Quote, input.StartChar, input.EndChar, input.Now)
		if err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL:  `INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?, 'passage', ?)`,
				Args: []any{string(passage.Resource), toMS(passage.CreatedAt)},
			},
			{
				SQL: `INSERT INTO passages(resource_id, content_id, version_id, block_id, quote, start_char, end_char, page, created_at_ms)
					VALUES (?,?,?,?,?,?,?,?,?)`,
				Args: []any{string(passage.Resource), string(passage.ContentID), string(passage.VersionID),
					string(passage.BlockID), passage.Quote, int64(passage.StartChar), int64(passage.EndChar),
					pageValue(passage.Page), toMS(passage.CreatedAt)},
			},
		}, nil
	})
	if err != nil {
		return domain.Passage{}, err
	}
	return passage, nil
}

func (s *Store) SaveHighlight(ctx context.Context, input SaveSelectionInput) (domain.Highlight, error) {
	var highlight domain.Highlight
	_, err := s.Write(ctx, "highlight.create", func(ctx context.Context, r Reader) ([]Stmt, error) {
		block, err := loadBlock(ctx, r, input.BlockID)
		if err != nil {
			return nil, err
		}
		if block.ContentID != input.ContentID || block.VersionID != input.VersionID {
			return nil, domain.ErrConflict
		}
		resource := domain.NewResourceID()
		highlight, err = domain.NewHighlight(resource, block, input.BlockText, input.Quote, input.StartChar, input.EndChar, input.Now)
		if err != nil {
			return nil, err
		}
		return []Stmt{
			{
				SQL:  `INSERT INTO resources(resource_id, kind, created_at_ms) VALUES (?, 'highlight', ?)`,
				Args: []any{string(highlight.Resource), toMS(highlight.CreatedAt)},
			},
			{
				SQL: `INSERT INTO highlights(resource_id, content_id, version_id, block_id, quote, start_char, end_char, page, created_at_ms)
					VALUES (?,?,?,?,?,?,?,?,?)`,
				Args: []any{string(highlight.Resource), string(highlight.ContentID), string(highlight.VersionID),
					string(highlight.BlockID), highlight.Quote, int64(highlight.StartChar), int64(highlight.EndChar),
					pageValue(highlight.Page), toMS(highlight.CreatedAt)},
			},
		}, nil
	})
	if err != nil {
		return domain.Highlight{}, err
	}
	return highlight, nil
}

type SelectionPage struct {
	Passages   []domain.Passage
	Highlights []domain.Highlight
	Page       PageInfo
}

func (s *Store) ListPassages(ctx context.Context, contentID domain.ContentID, page Page) (SelectionPage, error) {
	var result SelectionPage
	err := s.listSelections(ctx, "passages", contentID, page, func(rows []Row) error {
		for _, row := range rows {
			p, err := scanPassage(row)
			if err != nil {
				return err
			}
			result.Passages = append(result.Passages, p)
		}
		return nil
	}, &result.Page)
	return result, err
}

func (s *Store) ListHighlights(ctx context.Context, contentID domain.ContentID, page Page) (SelectionPage, error) {
	var result SelectionPage
	err := s.listSelections(ctx, "highlights", contentID, page, func(rows []Row) error {
		for _, row := range rows {
			h, err := scanHighlight(row)
			if err != nil {
				return err
			}
			result.Highlights = append(result.Highlights, h)
		}
		return nil
	}, &result.Page)
	return result, err
}

func (s *Store) listSelections(ctx context.Context, table string, contentID domain.ContentID, page Page, scan func([]Row) error, info *PageInfo) error {
	if table != "passages" && table != "highlights" {
		return fmt.Errorf("%w: selection table %q", domain.ErrInvalid, table)
	}
	size, err := page.limit()
	if err != nil {
		return err
	}
	return s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"content_id = ?"}
		args := []any{string(contentID)}
		if page.Cursor != "" {
			where = append(where, "(created_at_ms < ? OR (created_at_ms = ? AND resource_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT resource_id, content_id, version_id, block_id, quote, start_char, end_char, page, created_at_ms
			 FROM `+table+` WHERE `+strings.Join(where, " AND ")+` ORDER BY created_at_ms DESC, resource_id DESC`,
			args...)
		if err != nil {
			return err
		}
		next, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			ms, _ := row.Int(8)
			id, _ := row.String(0)
			return ms, id
		})
		if err != nil {
			return err
		}
		*info = next
		return scan(rows)
	})
}

func scanPassage(row Row) (domain.Passage, error) {
	resource, err := row.String(0)
	if err != nil {
		return domain.Passage{}, err
	}
	content, err := row.String(1)
	if err != nil {
		return domain.Passage{}, err
	}
	version, err := row.String(2)
	if err != nil {
		return domain.Passage{}, err
	}
	block, err := row.String(3)
	if err != nil {
		return domain.Passage{}, err
	}
	quote, err := row.String(4)
	if err != nil {
		return domain.Passage{}, err
	}
	start, err := row.Int(5)
	if err != nil {
		return domain.Passage{}, err
	}
	end, err := row.Int(6)
	if err != nil {
		return domain.Passage{}, err
	}
	page, err := optionalInt(row, 7)
	if err != nil {
		return domain.Passage{}, err
	}
	created, err := row.Int(8)
	if err != nil {
		return domain.Passage{}, err
	}
	return domain.Passage{
		Resource:  domain.ResourceID(resource),
		ContentID: domain.ContentID(content),
		VersionID: domain.VersionID(version),
		BlockID:   domain.BlockID(block),
		Quote:     quote,
		StartChar: int(start),
		EndChar:   int(end),
		Page:      page,
		CreatedAt: fromMS(created),
	}, nil
}

func scanHighlight(row Row) (domain.Highlight, error) {
	p, err := scanPassage(row)
	if err != nil {
		return domain.Highlight{}, err
	}
	return domain.Highlight{
		Resource:  p.Resource,
		ContentID: p.ContentID,
		VersionID: p.VersionID,
		BlockID:   p.BlockID,
		Quote:     p.Quote,
		StartChar: p.StartChar,
		EndChar:   p.EndChar,
		Page:      p.Page,
		CreatedAt: p.CreatedAt,
	}, nil
}

func pageValue(page int) any {
	if page <= 0 {
		return nil
	}
	return int64(page)
}

func optionalInt(row Row, i int) (int, error) {
	if row[i] == nil {
		return 0, nil
	}
	n, err := row.Int(i)
	if err != nil {
		return 0, err
	}
	return int(n), nil
}
