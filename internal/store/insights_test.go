package store_test

import (
	"context"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

const day = 86_400_000

func TestWeeklyFlowIsZeroOnAnEmptyLibrary(t *testing.T) {
	s := openStore(t)
	weeks, err := s.WeeklyFlow(context.Background(), fixed(0), 12)
	if err != nil {
		t.Fatal(err)
	}
	if len(weeks) != 12 {
		t.Fatalf("weeks = %d", len(weeks))
	}
	for i, w := range weeks {
		if w.Saved != 0 || w.Read != 0 || w.Skimmed != 0 {
			t.Fatalf("week %d = %+v", i, w)
		}
		if !w.Start.Equal(fixed(i * 7 * day)) {
			t.Fatalf("week %d starts %v", i, w.Start)
		}
	}
}

func TestWeeklyFlowCountsSavesAndEveryFinishInItsWeek(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	first, err := s.CreateContent(ctx, store.CreateContentInput{Type: domain.ContentBlog, Title: "Week one", AcquiredAt: fixed(day), Now: fixed(day)})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateContent(ctx, store.CreateContentInput{Type: domain.ContentPaper, Title: "Week two", AcquiredAt: fixed(8 * day), Now: fixed(8 * day)}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishContent(ctx, first.ID, domain.CompletionSkimmed, fixed(2*day)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ReopenContent(ctx, first.ID, fixed(9*day)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishContent(ctx, first.ID, domain.CompletionRead, fixed(10*day)); err != nil {
		t.Fatal(err)
	}
	weeks, err := s.WeeklyFlow(ctx, fixed(0), 3)
	if err != nil {
		t.Fatal(err)
	}
	want := []store.WeekFlow{{Saved: 1, Skimmed: 1}, {Saved: 1, Read: 1}, {}}
	for i, w := range weeks {
		if w.Saved != want[i].Saved || w.Read != want[i].Read || w.Skimmed != want[i].Skimmed {
			t.Fatalf("week %d = %+v, want %+v", i, w, want[i])
		}
	}
}

func TestWeeklyFlowRejectsUnboundedRanges(t *testing.T) {
	s := openStore(t)
	for _, n := range []int{0, store.MaxInsightWeeks + 1} {
		if _, err := s.WeeklyFlow(context.Background(), fixed(0), n); err == nil {
			t.Fatalf("weeks %d accepted", n)
		}
	}
}

func TestUnreadAgesBucketsOpenItemsOnly(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	now := fixed(200 * day)
	ages := []int{0, 3, 10, 60, 120, 120}
	var ids []domain.ContentID
	for _, a := range ages {
		at := fixed(200*day - a*day - 1)
		item, err := s.CreateContent(ctx, store.CreateContentInput{Type: domain.ContentBlog, Title: "Aged", AcquiredAt: at, Now: at})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, item.ID)
	}
	if _, err := s.FinishContent(ctx, ids[4], domain.CompletionRead, now); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ArchiveContent(ctx, ids[5], true, now); err != nil {
		t.Fatal(err)
	}
	got, err := s.UnreadAges(ctx, now)
	if err != nil {
		t.Fatal(err)
	}
	want := []int{1, 1, 1, 1, 0}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("ages = %v, want %v", got, want)
		}
	}
	empty, err := openStore(t).UnreadAges(ctx, now)
	if err != nil || len(empty) != 5 {
		t.Fatalf("empty = %v err %v", empty, err)
	}
}
