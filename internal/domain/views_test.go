package domain_test

import (
	"errors"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

func TestSavedViewValidatesAndKeepsSort(t *testing.T) {
	view, err := domain.NewSavedView("sv_1", "  Deep   reads ", domain.ContentPaper, domain.ReadingReading, "tg_1", "", at(1))
	if err != nil {
		t.Fatal(err)
	}
	if view.Name != "Deep reads" || view.Sort != domain.SortNewest || view.Pinned() {
		t.Fatalf("view = %+v", view)
	}
	if err := view.Update("Papers to finish", domain.ContentPaper, domain.ReadingFinished, "", domain.SortOldest, at(2)); err != nil {
		t.Fatal(err)
	}
	if view.Sort != domain.SortOldest || view.State != domain.ReadingFinished {
		t.Fatalf("updated = %+v", view)
	}
	if err := view.Pin(true, at(3)); err != nil {
		t.Fatal(err)
	}
	if !view.Pinned() {
		t.Fatal("pin did not stick")
	}
	if err := view.Pin(false, at(4)); err != nil {
		t.Fatal(err)
	}
	if view.Pinned() {
		t.Fatal("unpin did not stick")
	}
	if _, err := domain.NewSavedView("sv_2", "x", domain.ContentType("video"), "", "", "", at(1)); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("invalid type err = %v", err)
	}
	if _, err := domain.NewSavedView("sv_2", "x", "", "", "", domain.ViewSort("title"), at(1)); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("invalid sort err = %v", err)
	}
}

func TestStaleThresholdAndWeekStart(t *testing.T) {
	if domain.DefaultStaleDays != 30 {
		t.Fatalf("default stale days = %d", domain.DefaultStaleDays)
	}
	if err := domain.ValidateStaleDays(0); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("zero days err = %v", err)
	}
	if err := domain.ValidateStaleDays(365); err != nil {
		t.Fatalf("365 days err = %v", err)
	}
	if err := domain.ValidateStaleDays(366); !errors.Is(err, domain.ErrInvalid) {
		t.Fatalf("366 days err = %v", err)
	}
	monday := time.Date(2026, time.February, 9, 15, 4, 5, 0, time.UTC)
	if got := domain.WeekStart(monday); !got.Equal(time.Date(2026, time.February, 9, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("week start = %s", got)
	}
	sunday := time.Date(2026, time.February, 15, 23, 0, 0, 0, time.UTC)
	if got := domain.WeekStart(sunday); !got.Equal(time.Date(2026, time.February, 9, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("sunday week start = %s", got)
	}
}
