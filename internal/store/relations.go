package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

const relationColumns = `relation_id, from_resource_id, to_resource_id, relation_type,
	from_version_id, to_version_id, rationale, evidence, origin, status, task_id,
	created_at_ms, updated_at_ms`

type SuggestRelationInput struct {
	From        domain.ResourceID
	To          domain.ResourceID
	Type        domain.RelationType
	FromVersion domain.VersionID
	ToVersion   domain.VersionID
	Rationale   string
	Evidence    string
	Origin      domain.Origin
	TaskID      domain.TaskID
	Now         time.Time
}

func (s *Store) SuggestRelation(ctx context.Context, input SuggestRelationInput) (domain.Relation, bool, error) {
	var relation domain.Relation
	created := false
	_, err := s.Write(ctx, "relation.suggest", func(ctx context.Context, r Reader) ([]Stmt, error) {
		if err := requireContentResource(ctx, r, input.From); err != nil {
			return nil, err
		}
		if err := requireContentResource(ctx, r, input.To); err != nil {
			return nil, err
		}
		if err := requireVersionOwnership(ctx, r, input.FromVersion, input.From); err != nil {
			return nil, err
		}
		if err := requireVersionOwnership(ctx, r, input.ToVersion, input.To); err != nil {
			return nil, err
		}
		row, err := r.One(ctx, `SELECT `+relationColumns+` FROM relations
			WHERE from_resource_id = ? AND to_resource_id = ? AND relation_type = ?
			AND from_version_id = ? AND to_version_id = ?`,
			string(input.From), string(input.To), string(input.Type),
			string(input.FromVersion), string(input.ToVersion))
		if err == nil {
			relation, err = scanRelation(row)
			return nil, err
		}
		if !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		_, err = r.One(ctx, `SELECT dismissed_at_ms FROM relation_dismissals
			WHERE from_resource_id = ? AND to_resource_id = ? AND relation_type = ?
			AND from_version_id = ? AND to_version_id = ?`,
			string(input.From), string(input.To), string(input.Type),
			string(input.FromVersion), string(input.ToVersion))
		if err == nil {
			return nil, fmt.Errorf("%w: relation suggestion was dismissed for this version pair", domain.ErrConflict)
		}
		if !errors.Is(err, ErrNotFound) {
			return nil, err
		}
		relation, err = domain.NewRelation(domain.NewRelationID(), input.From, input.To, input.Type,
			input.FromVersion, input.ToVersion, input.Rationale, input.Evidence, input.Origin, input.TaskID, input.Now)
		if err != nil {
			return nil, err
		}
		created = true
		return []Stmt{{
			SQL: `INSERT INTO relations(` + relationColumns + `) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
			Args: []any{
				string(relation.ID), string(relation.From), string(relation.To), string(relation.Type),
				string(relation.FromVersion), string(relation.ToVersion), relation.Rationale,
				relation.Evidence, string(relation.Origin), string(relation.Status), string(relation.TaskID),
				toMS(relation.CreatedAt), toMS(relation.UpdatedAt),
			},
		}}, nil
	})
	if err != nil {
		return domain.Relation{}, false, err
	}
	return relation, created, nil
}

func requireContentResource(ctx context.Context, r Reader, id domain.ResourceID) error {
	row, err := r.One(ctx, `SELECT kind FROM resources WHERE resource_id = ?`, string(id))
	if err != nil {
		return err
	}
	kind, err := row.String(0)
	if err != nil {
		return err
	}
	if kind != string(domain.ResourceContentItem) {
		return fmt.Errorf("%w: relation endpoint %s is a %s", domain.ErrInvalid, id, kind)
	}
	return nil
}

func requireVersionOwnership(ctx context.Context, r Reader, version domain.VersionID, resource domain.ResourceID) error {
	if version == "" {
		return nil
	}
	row, err := r.One(ctx, `SELECT content_id FROM content_versions WHERE version_id = ?`, string(version))
	if err != nil {
		return err
	}
	contentID, err := row.String(0)
	if err != nil {
		return err
	}
	if contentID != string(resource) {
		return fmt.Errorf("%w: version %s belongs to %s, not %s", domain.ErrInvalid, version, contentID, resource)
	}
	return nil
}

func (s *Store) GetRelation(ctx context.Context, id domain.RelationID) (domain.Relation, error) {
	var relation domain.Relation
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		row, err := r.One(ctx, `SELECT `+relationColumns+` FROM relations WHERE relation_id = ?`, string(id))
		if err != nil {
			return err
		}
		relation, err = scanRelation(row)
		return err
	})
	return relation, err
}

func (s *Store) PinRelation(ctx context.Context, id domain.RelationID, now time.Time) (domain.Relation, error) {
	var relation domain.Relation
	_, err := s.Write(ctx, "relation.pin", func(ctx context.Context, r Reader) ([]Stmt, error) {
		row, err := r.One(ctx, `SELECT `+relationColumns+` FROM relations WHERE relation_id = ?`, string(id))
		if err != nil {
			return nil, err
		}
		relation, err = scanRelation(row)
		if err != nil {
			return nil, err
		}
		if relation.Status == domain.RelationPinned {
			return nil, nil
		}
		before := relation.Status
		if err := relation.Pin(now); err != nil {
			return nil, err
		}
		return []Stmt{{
			SQL:   `UPDATE relations SET status = ?, updated_at_ms = ? WHERE relation_id = ? AND status = ?`,
			Args:  []any{string(relation.Status), toMS(relation.UpdatedAt), string(relation.ID), string(before)},
			Guard: true,
		}}, nil
	})
	if err != nil {
		return domain.Relation{}, err
	}
	return relation, nil
}

func (s *Store) DismissRelation(ctx context.Context, id domain.RelationID, now time.Time) (domain.RelationDismissal, error) {
	var dismissal domain.RelationDismissal
	_, err := s.Write(ctx, "relation.dismiss", func(ctx context.Context, r Reader) ([]Stmt, error) {
		row, err := r.One(ctx, `SELECT `+relationColumns+` FROM relations WHERE relation_id = ?`, string(id))
		if err != nil {
			return nil, err
		}
		relation, err := scanRelation(row)
		if err != nil {
			return nil, err
		}
		before := relation.Status
		var changed bool
		dismissal, changed, err = relation.Dismiss(now)
		if err != nil {
			return nil, err
		}
		if !changed {
			return nil, nil
		}
		return []Stmt{
			{
				SQL: `INSERT INTO relation_dismissals(from_resource_id, to_resource_id, relation_type,
					from_version_id, to_version_id, dismissed_at_ms) VALUES (?,?,?,?,?,?)
					ON CONFLICT DO NOTHING`,
				Args: []any{string(dismissal.From), string(dismissal.To), string(dismissal.Type),
					string(dismissal.FromVersion), string(dismissal.ToVersion), toMS(dismissal.DismissedAt)},
			},
			{
				SQL:   `UPDATE relations SET status = ?, updated_at_ms = ? WHERE relation_id = ? AND status = ?`,
				Args:  []any{string(relation.Status), toMS(relation.UpdatedAt), string(relation.ID), string(before)},
				Guard: true,
			},
		}, nil
	})
	if err != nil {
		return domain.RelationDismissal{}, err
	}
	return dismissal, nil
}

type RelationPage struct {
	Relations []domain.Relation
	Page      PageInfo
}

func (s *Store) ListRelations(ctx context.Context, resource domain.ResourceID, page Page) (RelationPage, error) {
	size, err := page.limit()
	if err != nil {
		return RelationPage{}, err
	}
	var result RelationPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"(from_resource_id = ? OR to_resource_id = ?)"}
		args := []any{string(resource), string(resource)}
		if page.Cursor != "" {
			where = append(where, "(updated_at_ms < ? OR (updated_at_ms = ? AND relation_id < ?))")
			args = append(args, n, n, id)
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT `+relationColumns+` FROM relations WHERE `+strings.Join(where, " AND ")+
				` ORDER BY updated_at_ms DESC, relation_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(12)
			id, _ := row.String(0)
			return at, id
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Relations = make([]domain.Relation, 0, len(rows))
		for _, row := range rows {
			relation, err := scanRelation(row)
			if err != nil {
				return err
			}
			result.Relations = append(result.Relations, relation)
		}
		return nil
	})
	return result, err
}

type DismissalPage struct {
	Dismissals []domain.RelationDismissal
	Page       PageInfo
}

func (s *Store) ListRelationDismissals(ctx context.Context, resource domain.ResourceID, page Page) (DismissalPage, error) {
	size, err := page.limit()
	if err != nil {
		return DismissalPage{}, err
	}
	var result DismissalPage
	err = s.read(ctx, func(ctx context.Context, r Reader) error {
		n, id, err := decodeCursor(page.Cursor)
		if err != nil {
			return err
		}
		where := []string{"(from_resource_id = ? OR to_resource_id = ?)"}
		args := []any{string(resource), string(resource)}
		if page.Cursor != "" {
			parts := strings.Split(id, "\x1f")
			if len(parts) != 5 {
				return fmt.Errorf("%w: dismissal cursor", domain.ErrInvalid)
			}
			where = append(where, `(dismissed_at_ms < ? OR (dismissed_at_ms = ? AND
				(from_resource_id, to_resource_id, relation_type, from_version_id, to_version_id) < (?,?,?,?,?)))`)
			args = append(args, n, n, parts[0], parts[1], parts[2], parts[3], parts[4])
		}
		rows, err := r.Many(ctx, size+1,
			`SELECT from_resource_id, to_resource_id, relation_type, from_version_id, to_version_id, dismissed_at_ms
			 FROM relation_dismissals WHERE `+strings.Join(where, " AND ")+
				` ORDER BY dismissed_at_ms DESC, from_resource_id DESC, to_resource_id DESC,
				relation_type DESC, from_version_id DESC, to_version_id DESC`, args...)
		if err != nil {
			return err
		}
		info, rows, err := pageInfo(size, rows, func(row Row) (int64, string) {
			at, _ := row.Int(5)
			var key [5]string
			for i := range key {
				key[i], _ = row.String(i)
			}
			return at, strings.Join(key[:], "\x1f")
		})
		if err != nil {
			return err
		}
		result.Page = info
		result.Dismissals = make([]domain.RelationDismissal, 0, len(rows))
		for _, row := range rows {
			dismissal, err := scanDismissal(row)
			if err != nil {
				return err
			}
			result.Dismissals = append(result.Dismissals, dismissal)
		}
		return nil
	})
	return result, err
}

func scanRelation(row Row) (domain.Relation, error) {
	id, err := row.String(0)
	if err != nil {
		return domain.Relation{}, err
	}
	from, err := row.String(1)
	if err != nil {
		return domain.Relation{}, err
	}
	to, err := row.String(2)
	if err != nil {
		return domain.Relation{}, err
	}
	typRaw, err := row.String(3)
	if err != nil {
		return domain.Relation{}, err
	}
	typ := domain.RelationType(typRaw)
	if !typ.Valid() {
		return domain.Relation{}, fmt.Errorf("%w: relation type %q", ErrCorrupt, typRaw)
	}
	fromVersion, err := row.String(4)
	if err != nil {
		return domain.Relation{}, err
	}
	toVersion, err := row.String(5)
	if err != nil {
		return domain.Relation{}, err
	}
	rationale, err := row.String(6)
	if err != nil {
		return domain.Relation{}, err
	}
	evidence, err := row.String(7)
	if err != nil {
		return domain.Relation{}, err
	}
	originRaw, err := row.String(8)
	if err != nil {
		return domain.Relation{}, err
	}
	origin := domain.Origin(originRaw)
	if !origin.Valid() {
		return domain.Relation{}, fmt.Errorf("%w: origin %q", ErrCorrupt, originRaw)
	}
	statusRaw, err := row.String(9)
	if err != nil {
		return domain.Relation{}, err
	}
	status := domain.RelationStatus(statusRaw)
	if !status.Valid() {
		return domain.Relation{}, fmt.Errorf("%w: relation status %q", ErrCorrupt, statusRaw)
	}
	task, err := row.String(10)
	if err != nil {
		return domain.Relation{}, err
	}
	created, err := row.Int(11)
	if err != nil {
		return domain.Relation{}, err
	}
	updated, err := row.Int(12)
	if err != nil {
		return domain.Relation{}, err
	}
	return domain.Relation{
		ID:          domain.RelationID(id),
		From:        domain.ResourceID(from),
		To:          domain.ResourceID(to),
		Type:        typ,
		FromVersion: domain.VersionID(fromVersion),
		ToVersion:   domain.VersionID(toVersion),
		Rationale:   rationale,
		Evidence:    evidence,
		Origin:      origin,
		Status:      status,
		TaskID:      domain.TaskID(task),
		CreatedAt:   fromMS(created),
		UpdatedAt:   fromMS(updated),
	}, nil
}

func scanDismissal(row Row) (domain.RelationDismissal, error) {
	from, err := row.String(0)
	if err != nil {
		return domain.RelationDismissal{}, err
	}
	to, err := row.String(1)
	if err != nil {
		return domain.RelationDismissal{}, err
	}
	typRaw, err := row.String(2)
	if err != nil {
		return domain.RelationDismissal{}, err
	}
	typ := domain.RelationType(typRaw)
	if !typ.Valid() {
		return domain.RelationDismissal{}, fmt.Errorf("%w: relation type %q", ErrCorrupt, typRaw)
	}
	fromVersion, err := row.String(3)
	if err != nil {
		return domain.RelationDismissal{}, err
	}
	toVersion, err := row.String(4)
	if err != nil {
		return domain.RelationDismissal{}, err
	}
	at, err := row.Int(5)
	if err != nil {
		return domain.RelationDismissal{}, err
	}
	return domain.RelationDismissal{
		From:        domain.ResourceID(from),
		To:          domain.ResourceID(to),
		Type:        typ,
		FromVersion: domain.VersionID(fromVersion),
		ToVersion:   domain.VersionID(toVersion),
		DismissedAt: fromMS(at),
	}, nil
}
