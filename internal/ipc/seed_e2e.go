//go:build e2e

package ipc

import (
	"context"

	"github.com/Wade11s/Max/internal/app"
	"github.com/Wade11s/Max/internal/domain"
)

type SeedReport = app.SeedReport

func (s *ReadingService) SeedLaterVersion(ctx context.Context, contentID string) (Item, error) {
	backend, err := s.use()
	if err != nil {
		return Item{}, err
	}
	id, err := validateID(contentID)
	if err != nil {
		return Item{}, err
	}
	seeder, ok := backend.(interface {
		SeedLaterVersion(context.Context, domain.ContentID) (app.ItemView, error)
	})
	if !ok {
		return Item{}, codeError("not_ready", "this build cannot seed a later version")
	}
	view, err := seeder.SeedLaterVersion(ctx, id)
	if err != nil {
		return Item{}, mapError(err)
	}
	return item(view), nil
}

func (s *ReadingService) SeedWorkflowData(ctx context.Context, count int) (SeedReport, error) {
	backend, err := s.use()
	if err != nil {
		return SeedReport{}, err
	}
	seeder, ok := backend.(interface {
		SeedWorkflowData(context.Context, int) (app.SeedReport, error)
	})
	if !ok {
		return SeedReport{}, codeError("not_ready", "this build cannot seed workflow data")
	}
	return seeder.SeedWorkflowData(ctx, count)
}
