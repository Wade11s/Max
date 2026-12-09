package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const versionColumns = `version_id, content_id, ordinal, extraction_state,
	original_hash, original_size, original_media_type,
	normalized_hash, normalized_size, normalized_media_type,
	parser, sanitizer, retrieval, failure_code, failure_message,
	created_at_ms, finalized_at_ms`

type CreateVersionInput struct {
	ID            domain.VersionID
	ContentID     domain.ContentID
	Original      domain.BlobRef
	Parser        string
	Sanitizer     string
	Retrieval     string
	SourceAliases []string
	Now           time.Time
}

func (s *Store) CreateVersion(ctx context.Context, input CreateVersionInput) (domain.ContentVersion, error) {
	id := input.ID
	if id == "" {
		id = domain.NewVersionID()
	}
	var version domain.ContentVersion
	_, err := s.Write(ctx, "version.create", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if _, err := loadContent(ctx, r, input.ContentID); err != nil {
			return nil, err
		}
		row, err := r.One(ctx, `SELECT COALESCE(MAX(ordinal), 0) FROM content_versions WHERE content_id = ?`, string(input.ContentID))
		if err != nil {
			return nil, err
		}
		maxOrdinal, err := row.Int(0)
		if err != nil {
			return nil, err
		}
		version = domain.ContentVersion{
			ID:            id,
			ContentID:     input.ContentID,
			Ordinal:       int(maxOrdinal) + 1,
			State:         domain.ExtractionPending,
			Original:      input.Original,
			Parser:        input.Parser,
			Sanitizer:     input.Sanitizer,
			Retrieval:     input.Retrieval,
			SourceAliases: input.SourceAliases,
			CreatedAt:     input.Now,
		}
		if err := version.Validate(); err != nil {
			return nil, err
		}
		stmts := []Stmt{{
			SQL: `INSERT INTO content_versions(` + versionColumns + `) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			Args: []any{
				string(version.ID), string(version.ContentID), int64(version.Ordinal), string(version.State),
				version.Original.Hash, version.Original.Size, version.Original.MediaType,
				"", int64(0), "", version.Parser, version.Sanitizer, version.Retrieval, "", "",
				toMS(version.CreatedAt), nil,
			},
		}}
		seen := map[string]bool{}
		for _, alias := range version.SourceAliases {
			alias = strings.TrimSpace(alias)
			if alias == "" || seen[alias] {
				continue
			}
			seen[alias] = true
			stmts = append(stmts, Stmt{
				SQL:  `INSERT INTO content_version_aliases(version_id, alias) VALUES (?, ?)`,
				Args: []any{string(version.ID), alias},
			})
		}
		return stmts, nil
	})
	if err != nil {
		return domain.ContentVersion{}, err
	}
	return version, nil
}

func (s *Store) GetVersion(ctx context.Context, id domain.VersionID) (domain.ContentVersion, error) {
	var version domain.ContentVersion
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		var err error
		version, err = loadVersion(ctx, r, id)
		return err
	})
	return version, err
}

type VersionPage struct {
	Versions []domain.ContentVersion
	Page     PageInfo
}

func (s *Store) ListVersions(ctx context.Context, contentID domain.ContentID, page Page) (VersionPage, error) {
	size, err := page.limit()
	if err != nil {
		return VersionPage{}, err
	}
	var result VersionPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"content_id = ?"}
		args := []any{string(contentID)}
		if page.Cursor != "" {
			where = append(where, "(ordinal < ? OR (ordinal = ? AND version_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+versionColumns+` FROM content_versions WHERE `+strings.Join(where, " AND ")+` ORDER BY ordinal DESC, version_id DESC`,
			args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			ordinal, _ := row.Int(2)
			id, _ := row.String(0)
			return ordinal, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Versions = make([]domain.ContentVersion, 0, len(rows))
		for _, row := range rows {
			version, err := scanVersion(row)
			if err != nil {
				return err
			}
			result.Versions = append(result.Versions, version)
		}
		return nil
	})
	return result, err
}

type VersionAliasPage struct {
	Aliases []string
	Page    PageInfo
}

func (s *Store) ListVersionAliases(ctx context.Context, versionID domain.VersionID, page Page) (VersionAliasPage, error) {
	size, err := page.limit()
	if err != nil {
		return VersionAliasPage{}, err
	}
	var result VersionAliasPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		_, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"version_id = ?"}
		args := []any{string(versionID)}
		if page.Cursor != "" {
			where = append(where, "alias > ?")
			args = append(args, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT alias FROM content_version_aliases WHERE `+strings.Join(where, " AND ")+` ORDER BY alias ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			alias, _ := row.String(0)
			return 0, alias
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Aliases = make([]string, 0, len(rows))
		for _, row := range rows {
			alias, err := row.String(0)
			if err != nil {
				return err
			}
			result.Aliases = append(result.Aliases, alias)
		}
		return nil
	})
	return result, err
}

func loadVersion(ctx context.Context, r Reader, id domain.VersionID) (domain.ContentVersion, error) {
	row, err := r.One(ctx, `SELECT `+versionColumns+` FROM content_versions WHERE version_id = ?`, string(id))
	if err != nil {
		return domain.ContentVersion{}, err
	}
	return scanVersion(row)
}

func scanVersion(row Row) (domain.ContentVersion, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	contentID, err := row.String(1)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	ordinal, err := row.Int(2)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	state, err := row.String(3)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	extraction, err := parseExtraction(state)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	original, err := scanBlob(row, 4)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	normalized, err := scanBlob(row, 7)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	parser, err := row.String(10)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	sanitizer, err := row.String(11)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	retrieval, err := row.String(12)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	failureCode, err := row.String(13)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	failureMessage, err := row.String(14)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	created, err := row.Int(15)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	finalized, err := row.TimePtr(16)
	if err != nil {
		return domain.ContentVersion{}, err
	}
	version := domain.ContentVersion{
		ID:             domain.VersionID(id),
		ContentID:      domain.ContentID(contentID),
		Ordinal:        int(ordinal),
		State:          extraction,
		Original:       original,
		Normalized:     normalized,
		Parser:         parser,
		Sanitizer:      sanitizer,
		Retrieval:      retrieval,
		FailureCode:    failureCode,
		FailureMessage: failureMessage,
		CreatedAt:      fromMS(created),
		FinalizedAt:    finalized,
	}
	if err := version.Validate(); err != nil {
		return domain.ContentVersion{}, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	return version, nil
}

func scanBlob(row Row, offset int) (domain.BlobRef, error) {
	hash, err := row.String(offset)
	if err != nil {
		return domain.BlobRef{}, err
	}
	size, err := row.Int(offset + 1)
	if err != nil {
		return domain.BlobRef{}, err
	}
	mediaType, err := row.String(offset + 2)
	if err != nil {
		return domain.BlobRef{}, err
	}
	return domain.BlobRef{Hash: hash, Size: size, MediaType: mediaType}, nil
}

func parseExtraction(raw string) (domain.ExtractionState, error) {
	state := domain.ExtractionState(raw)
	if !state.Valid() {
		return "", fmt.Errorf("%w: extraction state %q", ErrCorrupt, raw)
	}
	return state, nil
}

type FinalizeVersionInput struct {
	VersionID  domain.VersionID
	Normalized domain.BlobRef
	Blocks     []domain.TextBlock
	Chunks     []domain.TextChunk
	Title      string
	Author     string
	Source     string
	Now        time.Time
}

func (s *Store) FinalizeVersion(ctx context.Context, input FinalizeVersionInput) error {
	_, err := s.Write(ctx, "version.finalize", func(ctx context.Context, r Reader) ([]Stmt, error) {
		version, err := loadVersion(ctx, r, input.VersionID)
		if err != nil {
			return nil, err
		}
		content, err := loadContent(ctx, r, version.ContentID)
		if err != nil {
			return nil, err
		}
		version.Normalized = input.Normalized
		if err := version.Finalize(input.Now); err != nil {
			return nil, err
		}
		if err := domain.ValidateText(version, input.Blocks, input.Chunks); err != nil {
			return nil, err
		}
		stmts := make([]Stmt, 0, len(input.Blocks)+len(input.Chunks)+3)
		for _, block := range input.Blocks {
			var page any
			if block.Page > 0 {
				page = int64(block.Page)
			}
			kind := block.Kind
			if kind == "" {
				kind = domain.BlockParagraph
			}
			stmts = append(stmts, Stmt{
				SQL: `INSERT INTO text_blocks(block_id, version_id, content_id, block_index, start_char, end_char, page, anchor, kind)
					VALUES (?,?,?,?,?,?,?,?,?)`,
				Args: []any{string(block.ID), string(block.VersionID), string(block.ContentID),
					int64(block.Index), int64(block.StartChar), int64(block.EndChar), page, block.Anchor, string(kind)},
			})
		}
		for _, chunk := range input.Chunks {
			stmts = append(stmts, Stmt{
				SQL: `INSERT INTO search_chunks(text, block_id, version_id, content_id, ordinal) VALUES (?,?,?,?,?)`,
				Args: []any{chunk.Text, string(chunk.BlockID), string(chunk.VersionID),
					string(chunk.ContentID), int64(chunk.Ordinal)},
			})
		}
		stmts = append(stmts, Stmt{
			SQL: `UPDATE content_versions SET extraction_state = ?, normalized_hash = ?, normalized_size = ?,
				normalized_media_type = ?, finalized_at_ms = ?
				WHERE version_id = ? AND extraction_state = 'pending'`,
			Args: []any{string(version.State), version.Normalized.Hash, version.Normalized.Size,
				version.Normalized.MediaType, toMS(input.Now), string(version.ID)},
			Guard: true,
		})
		useVersion := content.CurrentVersion == ""
		if !useVersion {
			current, err := loadVersion(ctx, r, content.CurrentVersion)
			if err != nil {
				return nil, fmt.Errorf("%w: current version %s: %v", ErrCorrupt, content.CurrentVersion, err)
			}
			useVersion = version.Ordinal > current.Ordinal
		}
		if useVersion {
			stmts = append(stmts, Stmt{
				SQL: `UPDATE content_items SET current_version_id = ?, title = ?, author = ?, source = ?, updated_at_ms = ?
					WHERE content_id = ?`,
				Args: []any{string(version.ID), input.Title, input.Author, input.Source,
					toMS(input.Now), string(version.ContentID)},
				Guard: true,
			})
		}
		return stmts, nil
	})
	return err
}

type FailVersionInput struct {
	VersionID domain.VersionID
	Code      string
	Message   string
	Now       time.Time
}

func (s *Store) FailVersion(ctx context.Context, input FailVersionInput) error {
	_, err := s.Write(ctx, "version.fail", func(ctx context.Context, r Reader) ([]Stmt, error) {
		version, err := loadVersion(ctx, r, input.VersionID)
		if err != nil {
			return nil, err
		}
		if err := version.Fail(input.Code, input.Message, input.Now); err != nil {
			return nil, err
		}
		return []Stmt{{
			SQL: `UPDATE content_versions SET extraction_state = ?, failure_code = ?, failure_message = ?, finalized_at_ms = ?
				WHERE version_id = ? AND extraction_state = 'pending'`,
			Args:  []any{string(version.State), version.FailureCode, version.FailureMessage, toMS(input.Now), string(version.ID)},
			Guard: true,
		}}, nil
	})
	return err
}

const blockColumns = `block_id, version_id, content_id, block_index, start_char, end_char, page, anchor, kind`

type BlockPage struct {
	Blocks []domain.TextBlock
	Page   PageInfo
}

func (s *Store) ListBlocks(ctx context.Context, versionID domain.VersionID, page Page) (BlockPage, error) {
	size, err := page.limit()
	if err != nil {
		return BlockPage{}, err
	}
	var result BlockPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"version_id = ?"}
		args := []any{string(versionID)}
		if page.Cursor != "" {
			where = append(where, "(block_index > ? OR (block_index = ? AND block_id > ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+blockColumns+` FROM text_blocks WHERE `+strings.Join(where, " AND ")+` ORDER BY block_index ASC, block_id ASC`,
			args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			index, _ := row.Int(3)
			id, _ := row.String(0)
			return index, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Blocks = make([]domain.TextBlock, 0, len(rows))
		for _, row := range rows {
			block, err := scanBlock(row)
			if err != nil {
				return err
			}
			result.Blocks = append(result.Blocks, block)
		}
		return nil
	})
	return result, err
}

func (s *Store) GetBlock(ctx context.Context, id domain.BlockID) (domain.TextBlock, error) {
	var block domain.TextBlock
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		var err error
		block, err = loadBlock(ctx, r, id)
		return err
	})
	return block, err
}

func loadBlock(ctx context.Context, r Reader, id domain.BlockID) (domain.TextBlock, error) {
	row, err := r.One(ctx, `SELECT `+blockColumns+` FROM text_blocks WHERE block_id = ?`, string(id))
	if err != nil {
		return domain.TextBlock{}, err
	}
	return scanBlock(row)
}

func scanBlock(row Row) (domain.TextBlock, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.TextBlock{}, err
	}
	version, err := row.String(1)
	if err != nil {
		return domain.TextBlock{}, err
	}
	content, err := row.String(2)
	if err != nil {
		return domain.TextBlock{}, err
	}
	index, err := row.Int(3)
	if err != nil {
		return domain.TextBlock{}, err
	}
	start, err := row.Int(4)
	if err != nil {
		return domain.TextBlock{}, err
	}
	end, err := row.Int(5)
	if err != nil {
		return domain.TextBlock{}, err
	}
	page := 0
	if row[6] != nil {
		n, err := row.Int(6)
		if err != nil {
			return domain.TextBlock{}, err
		}
		page = int(n)
	}
	anchor, err := row.String(7)
	if err != nil {
		return domain.TextBlock{}, err
	}
	kind, err := row.String(8)
	if err != nil {
		return domain.TextBlock{}, err
	}
	block := domain.TextBlock{
		ID:        domain.BlockID(id),
		VersionID: domain.VersionID(version),
		ContentID: domain.ContentID(content),
		Index:     int(index),
		StartChar: int(start),
		EndChar:   int(end),
		Page:      page,
		Anchor:    anchor,
		Kind:      domain.BlockKind(kind),
	}
	if err := block.Validate(); err != nil {
		return domain.TextBlock{}, fmt.Errorf("%w: %v", ErrCorrupt, err)
	}
	return block, nil
}
