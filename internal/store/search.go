package store

import (
	"context"
	"fmt"
	"strings"

	"github.com/Wade11s/Max/internal/domain"
)

type SearchQuery struct {
	Text      string
	Page      Page
	ContentID *domain.ContentID
}

type SearchHit struct {
	BlockID   domain.BlockID
	ContentID domain.ContentID
	VersionID domain.VersionID
	Ordinal   int
	Snippet   string
	Score     float64
}

type SearchPage struct {
	Hits []SearchHit
	Page PageInfo
}

func (s *Store) Search(ctx context.Context, query SearchQuery) (SearchPage, error) {
	text := strings.TrimSpace(query.Text)
	if text == "" {
		return SearchPage{}, fmt.Errorf("%w: search text is empty", domain.ErrInvalid)
	}
	size, err := query.Page.limit()
	if err != nil {
		return SearchPage{}, err
	}
	offset, _, err := decodeCursor(query.Page.Cursor)
	if err != nil {
		return SearchPage{}, err
	}
	if offset < 0 {
		return SearchPage{}, fmt.Errorf("%w: negative search offset", domain.ErrInvalid)
	}
	var result SearchPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		where := []string{"search_chunks MATCH ?"}
		args := []any{text}
		if query.ContentID != nil {
			where = append(where, "content_id = ?")
			args = append(args, string(*query.ContentID))
		}
		sql := `SELECT block_id, content_id, version_id, ordinal,
			snippet(search_chunks, 0, '[', ']', '...', 12), bm25(search_chunks)
			FROM search_chunks WHERE ` + strings.Join(where, " AND ") +
			` ORDER BY bm25(search_chunks), block_id, ordinal`
		rows, err := r.manyOffsetSearch(ctx, size+1, int(offset), sql, args...)
		if err != nil {
			return err
		}
		more := len(rows) > size
		if more {
			rows = rows[:size]
		}
		if more {
			result.Page = PageInfo{HasMore: true, NextCursor: encodeCursor(offset+int64(size), "")}
		}
		result.Hits = make([]SearchHit, 0, len(rows))
		for _, row := range rows {
			hit, err := scanSearchHit(row)
			if err != nil {
				return err
			}
			result.Hits = append(result.Hits, hit)
		}
		return nil
	})
	return result, err
}

func scanSearchHit(row Row) (SearchHit, error) {
	block, err := row.String(0)
	if err != nil {
		return SearchHit{}, err
	}
	content, err := row.String(1)
	if err != nil {
		return SearchHit{}, err
	}
	version, err := row.String(2)
	if err != nil {
		return SearchHit{}, err
	}
	ordinal, err := row.Int(3)
	if err != nil {
		return SearchHit{}, err
	}
	snippet, err := row.String(4)
	if err != nil {
		return SearchHit{}, err
	}
	score, err := row.Float(5)
	if err != nil {
		return SearchHit{}, err
	}
	return SearchHit{
		BlockID:   domain.BlockID(block),
		ContentID: domain.ContentID(content),
		VersionID: domain.VersionID(version),
		Ordinal:   int(ordinal),
		Snippet:   snippet,
		Score:     score,
	}, nil
}
