package store

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

// CreateFailedVersion records an extraction attempt that failed before any
// original bytes existed, as a network failure does. A previous successful
// version stays current.
type CreateFailedVersionInput struct {
	ID            domain.VersionID
	ContentID     domain.ContentID
	Code          string
	Message       string
	Parser        string
	Sanitizer     string
	Retrieval     string
	SourceAliases []string
	Now           time.Time
}

func (s *Store) CreateFailedVersion(ctx context.Context, input CreateFailedVersionInput) (domain.ContentVersion, error) {
	id := input.ID
	if id == "" {
		id = domain.NewVersionID()
	}
	var version domain.ContentVersion
	_, err := s.Write(ctx, "version.create_failed", func(ctx context.Context, r Reader) ([]Stmt, error) {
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
		finalized := input.Now
		version = domain.ContentVersion{
			ID:             id,
			ContentID:      input.ContentID,
			Ordinal:        int(maxOrdinal) + 1,
			State:          domain.ExtractionFailed,
			Parser:         input.Parser,
			Sanitizer:      input.Sanitizer,
			Retrieval:      input.Retrieval,
			SourceAliases:  input.SourceAliases,
			FailureCode:    input.Code,
			FailureMessage: input.Message,
			CreatedAt:      input.Now,
			FinalizedAt:    &finalized,
		}
		if err := version.Validate(); err != nil {
			return nil, err
		}
		stmts := []Stmt{{
			SQL: `INSERT INTO content_versions(` + versionColumns + `) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			Args: []any{
				string(version.ID), string(version.ContentID), int64(version.Ordinal), string(version.State),
				"", int64(0), "", "", int64(0), "", version.Parser, version.Sanitizer, version.Retrieval,
				version.FailureCode, version.FailureMessage, toMS(version.CreatedAt), nullMS(version.FinalizedAt),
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

// FindContentByCanonicalURL returns the item that owns a canonical URL.
func (s *Store) FindContentByCanonicalURL(ctx context.Context, canonicalURL string) (domain.ContentID, bool, error) {
	canonicalURL = strings.TrimSpace(canonicalURL)
	if canonicalURL == "" {
		return "", false, nil
	}
	var id domain.ContentID
	found := false
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT content_id FROM content_items WHERE canonical_url = ?`, canonicalURL)
		if err == ErrNotFound {
			return nil
		}
		if err != nil {
			return err
		}
		raw, err := row.String(0)
		if err != nil {
			return err
		}
		id = domain.ContentID(raw)
		found = true
		return nil
	})
	return id, found, err
}

// FindContentByAlias returns the item whose version lists the alias.
func (s *Store) FindContentByAlias(ctx context.Context, alias string) (domain.ContentID, bool, error) {
	alias = strings.TrimSpace(alias)
	if alias == "" {
		return "", false, nil
	}
	var id domain.ContentID
	found := false
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT v.content_id FROM content_version_aliases a
			JOIN content_versions v ON v.version_id = a.version_id
			WHERE a.alias = ?`, alias)
		if err == ErrNotFound {
			return nil
		}
		if err != nil {
			return err
		}
		raw, err := row.String(0)
		if err != nil {
			return err
		}
		id = domain.ContentID(raw)
		found = true
		return nil
	})
	return id, found, err
}

// FindContentByOriginalHash returns the item that already stores these bytes.
func (s *Store) FindContentByOriginalHash(ctx context.Context, hash string) (domain.ContentID, bool, error) {
	hash = strings.TrimSpace(hash)
	if hash == "" {
		return "", false, nil
	}
	var id domain.ContentID
	found := false
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT content_id FROM content_versions WHERE original_hash = ?`, hash)
		if err == ErrNotFound {
			return nil
		}
		if err != nil {
			return err
		}
		raw, err := row.String(0)
		if err != nil {
			return err
		}
		id = domain.ContentID(raw)
		found = true
		return nil
	})
	return id, found, err
}

// UpdateContentMetadata fills title, author, and source after extraction.
func (s *Store) UpdateContentMetadata(ctx context.Context, id domain.ContentID, title, author, source string, now time.Time) error {
	if id == "" {
		return fmt.Errorf("%w: content id is empty", domain.ErrInvalid)
	}
	_, err := s.Write(ctx, "content.metadata", func(_ context.Context, _ Reader) ([]Stmt, error) {
		return []Stmt{{
			SQL:   `UPDATE content_items SET title = ?, author = ?, source = ?, updated_at_ms = ? WHERE content_id = ?`,
			Args:  []any{title, author, source, toMS(now), string(id)},
			Guard: true,
		}}, nil
	})
	return err
}

type BlobHashPage struct {
	Hashes []string
	Page   PageInfo
}

// BlobHashes pages over every original and normalized hash so startup can
// reconcile the blob directory without an unbounded query.
func (s *Store) BlobHashes(ctx context.Context, page Page) (BlobHashPage, error) {
	size, err := page.limit()
	if err != nil {
		return BlobHashPage{}, err
	}
	_, after, err := decodeCursor(page.Cursor)
	if err != nil {
		return BlobHashPage{}, err
	}
	var result BlobHashPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, size+1, `SELECT hash FROM (
			SELECT original_hash AS hash FROM content_versions WHERE original_hash <> ''
			UNION
			SELECT normalized_hash AS hash FROM content_versions WHERE normalized_hash <> ''
		) WHERE hash > ? ORDER BY hash ASC`, after)
		if err != nil {
			return err
		}
		more := len(rows) > size
		if more {
			rows = rows[:size]
		}
		result.Hashes = make([]string, 0, len(rows))
		for _, row := range rows {
			hash, err := row.String(0)
			if err != nil {
				return err
			}
			result.Hashes = append(result.Hashes, hash)
		}
		if more && len(result.Hashes) > 0 {
			result.Page = PageInfo{HasMore: true, NextCursor: encodeCursor(0, result.Hashes[len(result.Hashes)-1])}
		}
		return nil
	})
	return result, err
}

// PendingVersions lists extraction attempts that still need a worker.
func (s *Store) PendingVersions(ctx context.Context, page Page) (VersionPage, error) {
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
		where := []string{"extraction_state = 'pending'"}
		args := []any{}
		if page.Cursor != "" {
			where = append(where, "(created_at_ms > ? OR (created_at_ms = ? AND version_id > ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+versionColumns+` FROM content_versions WHERE `+strings.Join(where, " AND ")+
				` ORDER BY created_at_ms ASC, version_id ASC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			ms, _ := row.Int(15)
			id, _ := row.String(0)
			return ms, id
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
