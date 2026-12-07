//go:build e2e

package ipc

import (
	"context"

	"github.com/Wade11s/Max/internal/app"
)

type SeedReport = app.SeedReport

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
