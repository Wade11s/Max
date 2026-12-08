package store

import (
	"context"
	"fmt"
	"strings"

	"github.com/Wade11s/Max/internal/domain"
)

// ResourceKinds returns the kind of each bounded Resource id. Missing ids are
// absent from the result.
func (s *Store) ResourceKinds(ctx context.Context, ids []domain.ResourceID) (map[domain.ResourceID]string, error) {
	out := make(map[domain.ResourceID]string, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	if len(ids) > MaxPageSize {
		return nil, fmt.Errorf("%w: resource kind list %d", domain.ErrInvalid, len(ids))
	}
	placeholders := make([]string, len(ids))
	args := make([]any, len(ids))
	for index, id := range ids {
		placeholders[index] = "?"
		args[index] = string(id)
	}
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, MaxPageSize,
			`SELECT resource_id, kind FROM resources WHERE resource_id IN (`+
				strings.Join(placeholders, ",")+`)`, args...)
		if err != nil {
			return err
		}
		for _, row := range rows {
			id, err := row.String(0)
			if err != nil {
				return err
			}
			kind, err := row.String(1)
			if err != nil {
				return err
			}
			out[domain.ResourceID(id)] = kind
		}
		return nil
	})
	return out, err
}

// TagNamesForResources returns active tag names per Resource, capped per
// resource so one heavily tagged item cannot grow an Agent prompt without
// bound.
func (s *Store) TagNamesForResources(ctx context.Context, ids []domain.ResourceID) (map[domain.ResourceID][]string, error) {
	out := make(map[domain.ResourceID][]string, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	if len(ids) > MaxPageSize {
		return nil, fmt.Errorf("%w: tag name list %d", domain.ErrInvalid, len(ids))
	}
	placeholders := make([]string, len(ids))
	args := make([]any, len(ids))
	for index, id := range ids {
		placeholders[index] = "?"
		args[index] = string(id)
	}
	err := s.read(ctx, func(ctx context.Context, r Reader) error {
		rows, err := r.Many(ctx, MaxPageSize,
			`SELECT ta.resource_id, t.canonical_name FROM tag_assignments ta
			 JOIN tags t ON t.tag_id = ta.tag_id
			 WHERE t.merged_into_tag_id IS NULL AND ta.resource_id IN (`+
				strings.Join(placeholders, ",")+`)
			 ORDER BY ta.resource_id ASC, t.canonical_name ASC`, args...)
		if err != nil {
			return err
		}
		for _, row := range rows {
			resource, err := row.String(0)
			if err != nil {
				return err
			}
			name, err := row.String(1)
			if err != nil {
				return err
			}
			id := domain.ResourceID(resource)
			if len(out[id]) >= 40 {
				continue
			}
			out[id] = append(out[id], name)
		}
		return nil
	})
	return out, err
}
