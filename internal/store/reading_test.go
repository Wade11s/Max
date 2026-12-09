package store_test

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"testing"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

func TestBlockKindsSurviveStorageAndOldRowsDefaultToParagraph(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Block kinds")
	version, err := s.CreateVersion(ctx, store.CreateVersionInput{ContentID: item.ID, Original: domain.BlobRef{Hash: "0000000000000000000000000000000000000000000000000000000000000000", Size: 1, MediaType: "text/plain"}, Now: fixed(1)})
	if err != nil {
		t.Fatal(err)
	}
	heading := domain.TextBlock{ID: "tb_h", ContentID: item.ID, VersionID: version.ID, Index: 0, StartChar: 0, EndChar: 9, Anchor: "h", Kind: domain.BlockHeading}
	quote := domain.TextBlock{ID: "tb_q", ContentID: item.ID, VersionID: version.ID, Index: 1, StartChar: 11, EndChar: 20, Anchor: "q", Kind: domain.BlockQuote}
	if err := s.FinalizeVersion(ctx, store.FinalizeVersionInput{VersionID: version.ID, Normalized: domain.BlobRef{Hash: "0000000000000000000000000000000000000000000000000000000000000000", Size: 1, MediaType: "text/plain"}, Blocks: []domain.TextBlock{heading, quote}, Chunks: []domain.TextChunk{domain.BuildChunks(heading, "# Heading")[0], domain.BuildChunks(quote, "> A quote")[0]}, Now: fixed(2)}); err != nil {
		t.Fatal(err)
	}
	got, err := s.GetBlock(ctx, "tb_q")
	if err != nil || got.Kind != domain.BlockQuote {
		t.Fatalf("quote = %+v err=%v", got, err)
	}
}

func TestReadingLifecycleAndHistory(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Reading")

	inbox, err := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, Inbox: true})
	if err != nil {
		t.Fatalf("inbox: %v", err)
	}
	if len(inbox.Items) != 1 || inbox.Items[0].ID != item.ID {
		t.Fatalf("inbox before open = %+v", inbox.Items)
	}

	opened, err := s.OpenContent(ctx, item.ID, fixed(1))
	if err != nil {
		t.Fatalf("OpenContent: %v", err)
	}
	if opened.ReadingState != domain.ReadingReading || opened.LastOpenedAt == nil || opened.TriagedAt == nil {
		t.Fatalf("opened = %+v", opened)
	}
	inbox, _ = s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, Inbox: true})
	if len(inbox.Items) != 0 {
		t.Fatalf("open left item in inbox")
	}
	continuing, err := s.ListContinueReading(ctx, store.Page{Size: 10})
	if err != nil || len(continuing.Items) != 1 {
		t.Fatalf("continue reading = %+v err=%v", continuing.Items, err)
	}

	progressed, err := s.RecordProgress(ctx, item.ID, 5000, fixed(2))
	if err != nil {
		t.Fatalf("RecordProgress: %v", err)
	}
	if progressed.ReadingState != domain.ReadingReading || progressed.ProgressBPS != 5000 {
		t.Fatalf("progress changed state: %+v", progressed)
	}
	if _, err := s.FinishContent(ctx, item.ID, domain.CompletionRead, fixed(3)); err != nil {
		t.Fatalf("FinishContent: %v", err)
	}
	finished, _ := s.GetContent(ctx, item.ID)
	if finished.ReadingState != domain.ReadingFinished || finished.Completion != domain.CompletionRead {
		t.Fatalf("finished = %+v", finished)
	}
	if finished.ProgressBPS != 10000 || finished.CompletedAt == nil {
		t.Fatalf("finish fields = %+v", finished)
	}

	reopenedByOpen, err := s.OpenContent(ctx, item.ID, fixed(4))
	if err != nil {
		t.Fatalf("Open finished: %v", err)
	}
	if reopenedByOpen.ReadingState != domain.ReadingFinished || reopenedByOpen.Completion != domain.CompletionRead {
		t.Fatalf("ordinary open changed finished state: %+v", reopenedByOpen)
	}
	if _, err := s.FinishContent(ctx, item.ID, domain.CompletionSkimmed, fixed(5)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("second finish err = %v", err)
	}

	reopened, err := s.ReopenContent(ctx, item.ID, fixed(6))
	if err != nil {
		t.Fatalf("ReopenContent: %v", err)
	}
	if reopened.ReadingState != domain.ReadingReading || reopened.Completion != "" || reopened.CompletedAt != nil {
		t.Fatalf("reopened = %+v", reopened)
	}
	if _, err := s.ReopenContent(ctx, item.ID, fixed(7)); !errors.Is(err, domain.ErrState) {
		t.Fatalf("second reopen err = %v", err)
	}
	if _, err := s.FinishContent(ctx, item.ID, domain.CompletionSkimmed, fixed(8)); err != nil {
		t.Fatalf("finish skimmed: %v", err)
	}

	events, err := s.ListReadingEvents(ctx, item.ID, store.Page{Size: 20})
	if err != nil {
		t.Fatalf("ListReadingEvents: %v", err)
	}
	wantKinds := []domain.ReadingEventKind{
		domain.EventFinish, domain.EventReopen, domain.EventOpen, domain.EventFinish,
		domain.EventProgress, domain.EventOpen,
	}
	if len(events.Events) != len(wantKinds) {
		t.Fatalf("events = %d: %+v", len(events.Events), events.Events)
	}
	for i, want := range wantKinds {
		if events.Events[i].Kind != want {
			t.Fatalf("event %d = %s, want %s", i, events.Events[i].Kind, want)
		}
	}
	if events.Events[0].Completion != domain.CompletionSkimmed || events.Events[3].Completion != domain.CompletionRead {
		t.Fatalf("finish events lost completion kinds: %+v", events.Events)
	}

	history, err := s.CompletionHistory(ctx, fixed(0), fixed(100), store.Page{Size: 10})
	if err != nil {
		t.Fatalf("CompletionHistory: %v", err)
	}
	if len(history.Events) != 2 {
		t.Fatalf("completion history = %+v", history.Events)
	}
	readCount, skimCount := 0, 0
	for _, event := range history.Events {
		switch event.Completion {
		case domain.CompletionRead:
			readCount++
		case domain.CompletionSkimmed:
			skimCount++
		}
	}
	if readCount != 1 || skimCount != 1 {
		t.Fatalf("completion counts read=%d skim=%d", readCount, skimCount)
	}

	archived, err := s.ArchiveContent(ctx, item.ID, true, fixed(9))
	if err != nil {
		t.Fatalf("ArchiveContent: %v", err)
	}
	if !archived.Archived() || archived.ReadingState != domain.ReadingFinished {
		t.Fatalf("archive changed reading state: %+v", archived)
	}
	unarchived, _ := s.ArchiveContent(ctx, item.ID, false, fixed(10))
	if unarchived.Archived() {
		t.Fatalf("unarchive left archive time")
	}
}

func TestReadingHistorySurvivesRestart(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "reader.db")
	first, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	item, err := first.CreateContent(ctx, store.CreateContentInput{
		Type: domain.ContentPaper, Title: "Restart", AcquiredAt: fixed(0), Now: fixed(0),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := first.OpenContent(ctx, item.ID, fixed(1)); err != nil {
		t.Fatal(err)
	}
	if _, err := first.FinishContent(ctx, item.ID, domain.CompletionRead, fixed(2)); err != nil {
		t.Fatal(err)
	}
	if _, err := first.ReopenContent(ctx, item.ID, fixed(3)); err != nil {
		t.Fatal(err)
	}
	if _, err := first.FinishContent(ctx, item.ID, domain.CompletionSkimmed, fixed(4)); err != nil {
		t.Fatal(err)
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}

	second, err := store.Open(ctx, path)
	if err != nil {
		t.Fatalf("reopen: %v", err)
	}
	defer second.Close()
	current, err := second.GetContent(ctx, item.ID)
	if err != nil {
		t.Fatal(err)
	}
	if current.ReadingState != domain.ReadingFinished || current.Completion != domain.CompletionSkimmed {
		t.Fatalf("current after restart = %+v", current)
	}
	events, err := second.ListReadingEvents(ctx, item.ID, store.Page{Size: 20})
	if err != nil {
		t.Fatal(err)
	}
	if len(events.Events) != 4 {
		t.Fatalf("events after restart = %d", len(events.Events))
	}
	history, err := second.CompletionHistory(ctx, fixed(0), fixed(100), store.Page{Size: 20})
	if err != nil {
		t.Fatal(err)
	}
	if len(history.Events) != 2 {
		t.Fatalf("completion history after restart = %d", len(history.Events))
	}
}

func TestArchiveAndShortlistAreIndependent(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Independent")

	archived, err := s.ArchiveContent(ctx, item.ID, true, fixed(1))
	if err != nil {
		t.Fatal(err)
	}
	if !archived.Archived() || archived.ReadingState != domain.ReadingUnread || !archived.Triaged() {
		t.Fatalf("archive unread = %+v", archived)
	}
	inbox, _ := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, Inbox: true})
	if len(inbox.Items) != 0 {
		t.Fatalf("archived item stayed in inbox")
	}
	opened, _ := s.OpenContent(ctx, item.ID, fixed(2))
	if !opened.Archived() || opened.ReadingState != domain.ReadingReading {
		t.Fatalf("open changed archive: %+v", opened)
	}
	shortlisted, err := s.ShortlistContent(ctx, item.ID, true, fixed(3))
	if err != nil {
		t.Fatal(err)
	}
	if !shortlisted.Shortlisted() || !shortlisted.Triaged() {
		t.Fatalf("shortlist = %+v", shortlisted)
	}
	listed, _ := s.ListContent(ctx, store.ContentQuery{Page: store.Page{Size: 10}, Shortlisted: boolPtr(true)})
	if len(listed.Items) != 1 {
		t.Fatalf("shortlisted list = %+v", listed.Items)
	}
	unarchived, _ := s.ArchiveContent(ctx, item.ID, false, fixed(4))
	if unarchived.Archived() || !unarchived.Shortlisted() {
		t.Fatalf("unarchive changed shortlist: %+v", unarchived)
	}
}

func TestFinishFromUnreadTriages(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Already read")
	finished, err := s.FinishContent(ctx, item.ID, domain.CompletionRead, fixed(1))
	if err != nil {
		t.Fatalf("finish unread: %v", err)
	}
	if finished.ReadingState != domain.ReadingFinished || !finished.Triaged() {
		t.Fatalf("finished unread = %+v", finished)
	}
	events, _ := s.ListReadingEvents(ctx, item.ID, store.Page{Size: 10})
	if len(events.Events) != 1 || events.Events[0].Kind != domain.EventFinish {
		t.Fatalf("events = %+v", events.Events)
	}
}

func TestPlanAndTriageEvents(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Planned")
	planned := fixed(500)
	plannedItem, err := s.PlanContent(ctx, item.ID, &planned, fixed(1))
	if err != nil {
		t.Fatal(err)
	}
	if plannedItem.PlannedFor == nil || !plannedItem.PlannedFor.Equal(planned) {
		t.Fatalf("planned = %+v", plannedItem.PlannedFor)
	}
	triaged, err := s.TriageContent(ctx, item.ID, fixed(2))
	if err != nil {
		t.Fatal(err)
	}
	if !triaged.Triaged() || triaged.ReadingState != domain.ReadingUnread {
		t.Fatalf("triage changed state: %+v", triaged)
	}
	cleared, _ := s.PlanContent(ctx, item.ID, nil, fixed(3))
	if cleared.PlannedFor != nil {
		t.Fatalf("plan clear failed")
	}
	events, _ := s.ListReadingEvents(ctx, item.ID, store.Page{Size: 10})
	if len(events.Events) != 3 {
		t.Fatalf("events = %+v", events.Events)
	}
}

func TestTodayOverridesAndRecommendations(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "reader.db")
	s, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	first, _ := s.CreateContent(ctx, store.CreateContentInput{Type: domain.ContentBlog, Title: "A", AcquiredAt: fixed(0), Now: fixed(0)})
	second, _ := s.CreateContent(ctx, store.CreateContentInput{Type: domain.ContentBlog, Title: "B", AcquiredAt: fixed(0), Now: fixed(0)})
	if _, err := s.ShortlistContent(ctx, first.ID, true, fixed(2)); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveTodayOrder(ctx, []store.TodayOrderItem{
		{ItemID: second.ID},
		{ItemID: first.ID, Hidden: true},
	}, fixed(3)); err != nil {
		t.Fatal(err)
	}
	hiddenItem, err := s.GetContent(ctx, first.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !hiddenItem.Shortlisted() {
		t.Fatalf("hiding from Today cleared Shortlist")
	}
	overrides, err := s.ListTodayOverrides(ctx, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(overrides.Overrides) != 2 || overrides.Overrides[0].ItemID != second.ID || !overrides.Overrides[1].Hidden() {
		t.Fatalf("overrides = %+v", overrides.Overrides)
	}

	task := submitTask(t, s, first.ID, "recommend-1")
	rec, reused, err := s.Recommend(ctx, store.RecommendInput{ItemID: first.ID, TaskID: task.ID, Reason: "next in cluster", Now: fixed(4)})
	if err != nil {
		t.Fatalf("Recommend: %v", err)
	}
	if reused {
		t.Fatalf("first recommendation reused")
	}
	again, reused, err := s.Recommend(ctx, store.RecommendInput{ItemID: first.ID, TaskID: task.ID, Reason: "again", Now: fixed(5)})
	if err != nil {
		t.Fatal(err)
	}
	if !reused || again.ID != rec.ID {
		t.Fatalf("recommendation dedup = %+v reused=%v", again, reused)
	}
	dismissed, err := s.DismissRecommendation(ctx, rec.ID, fixed(6))
	if err != nil {
		t.Fatalf("DismissRecommendation: %v", err)
	}
	if dismissed.Status != domain.RecommendationDismissed {
		t.Fatalf("dismissed = %+v", dismissed)
	}
	if _, err := s.DismissRecommendation(ctx, rec.ID, fixed(6)); err != nil {
		t.Fatalf("repeat dismiss: %v", err)
	}
	suggested, _ := s.ListRecommendations(ctx, statusPtr(domain.RecommendationSuggested), store.Page{Size: 10})
	if len(suggested.Items) != 0 {
		t.Fatalf("suggested after dismiss = %+v", suggested.Items)
	}
	all, _ := s.ListRecommendations(ctx, nil, store.Page{Size: 10})
	if len(all.Items) != 1 || all.Items[0].Status != domain.RecommendationDismissed {
		t.Fatalf("recommendations = %+v", all.Items)
	}

	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer reopened.Close()
	overrides, err = reopened.ListTodayOverrides(ctx, store.Page{Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if len(overrides.Overrides) != 2 || !overrides.Overrides[1].Hidden() {
		t.Fatalf("overrides after restart = %+v", overrides.Overrides)
	}
	if err := reopened.SetTodayHidden(ctx, first.ID, false, fixed(7)); err != nil {
		t.Fatal(err)
	}
	overrides, _ = reopened.ListTodayOverrides(ctx, store.Page{Size: 10})
	if len(overrides.Overrides) != 2 {
		t.Fatalf("restore override = %+v", overrides.Overrides)
	}
	if restored := overrides.Overrides[1]; restored.Hidden() || restored.Position != 1 {
		t.Fatalf("restore lost the slot: %+v", restored)
	}
}

func submitTask(t *testing.T, s *store.Store, contentID domain.ContentID, key string) domain.AgentTask {
	t.Helper()
	return submitTaskKind(t, s, domain.TaskDiscoverRelations, contentID, key)
}

func submitTaskKind(t *testing.T, s *store.Store, kind domain.TaskKind, contentID domain.ContentID, key string) domain.AgentTask {
	t.Helper()
	sub, err := s.SubmitTask(context.Background(), domain.TaskRequest{
		Kind:           kind,
		AgentID:        "pi",
		Provider:       "magpie",
		Model:          "dgx-spark/Inkling-2-Mini",
		Language:       "zh-Hans",
		IdempotencyKey: key,
		ContentID:      contentID,
	}, fixed(1))
	if err != nil {
		t.Fatalf("SubmitTask: %v", err)
	}
	return sub.Task
}

func boolPtr(b bool) *bool { return &b }

func statusPtr(s domain.RecommendationStatus) *domain.RecommendationStatus { return &s }

func TestConcurrentWritesSerialize(t *testing.T) {
	ctx := context.Background()
	s := openStore(t)
	item := createContent(t, s, "Concurrent")
	const writers = 24
	var wg sync.WaitGroup
	errs := make(chan error, writers)
	for i := 0; i < writers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, err := s.RecordProgress(ctx, item.ID, i*100, fixed(100+i))
			if err != nil {
				errs <- err
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent progress: %v", err)
	}
	events, err := s.ListReadingEvents(ctx, item.ID, store.Page{Size: 50})
	if err != nil {
		t.Fatal(err)
	}
	progress := 0
	for _, event := range events.Events {
		if event.Kind == domain.EventProgress {
			progress++
		}
	}
	if progress != writers {
		t.Fatalf("progress events = %d, want %d", progress, writers)
	}
}
