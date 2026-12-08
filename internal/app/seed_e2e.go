//go:build e2e

package app

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

type SeedReport struct {
	Total                 int
	Continue              int
	Shortlist             int
	FinishedRead          int
	FinishedSkimmed       int
	Archived              int
	OldUnread             int
	ExpectedToday         int
	ExpectedTimelineSaved int
	ExpectedTodayMinutes  int
	ExpectedLibraryPapers int
	Tags                  int
	TagAssignments        int
	Highlights            int
	HighlightItemID       domain.ContentID
}

func (r *Reader) SeedWorkflowData(ctx context.Context, count int) (SeedReport, error) {
	if count < 1 || count > 5000 {
		return SeedReport{}, fmt.Errorf("%w: seed count %d", domain.ErrInvalid, count)
	}
	now := r.now()
	report := SeedReport{Total: count}
	body := strings.Repeat("Seeded reading text keeps the library realistic. ", 60)
	original, err := r.blobs.Put(ctx, strings.NewReader("<html><body>"+body+"</body></html>"))
	if err != nil {
		return SeedReport{}, err
	}
	normalized, err := r.blobs.Put(ctx, strings.NewReader(body))
	if err != nil {
		return SeedReport{}, err
	}
	types := []domain.ContentType{domain.ContentBlog, domain.ContentXPost, domain.ContentTechReport, domain.ContentPaper}
	tags := make([]domain.TagID, 0, 5)
	for i := 0; i < 5; i++ {
		tag, _, err := r.store.CreateTag(ctx, store.CreateTagInput{
			Name: "seed topic " + strconv.Itoa(i+1), Origin: domain.OriginHuman, Now: now,
		})
		if err != nil {
			return SeedReport{}, err
		}
		tags = append(tags, tag.ID)
	}
	report.Tags = len(tags)
	weekStart := domain.WeekStart(now)
	timelineFrom := weekStart.AddDate(0, 0, -7*7)
	timelineTo := weekStart.AddDate(0, 0, 7)
	var firstBlock domain.TextBlock
	var firstContent domain.ContentID
	for i := 0; i < count; i++ {
		acquired := now.AddDate(0, 0, -(i % 400)).Add(-time.Duration(i) * time.Minute)
		item, err := r.store.CreateContent(ctx, store.CreateContentInput{
			ID:           domain.NewContentID(),
			Type:         types[i%len(types)],
			Title:        fmt.Sprintf("Seed item %04d", i+1),
			Author:       "Seed Author",
			Source:       "seed.example.com",
			CanonicalURL: fmt.Sprintf("https://seed.example.com/item/%04d", i+1),
			AcquiredAt:   acquired,
			Now:          acquired,
		})
		if err != nil {
			return SeedReport{}, err
		}
		version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
			ContentID: item.ID,
			Original:  domain.BlobRef{Hash: original.Hash, Size: original.Size, MediaType: "text/html"},
			Parser:    "seed/html",
			Sanitizer: "seed/v1",
			Now:       acquired,
		})
		if err != nil {
			return SeedReport{}, err
		}
		runes := []rune(body)
		block := domain.TextBlock{
			ID: domain.NewBlockID(), ContentID: item.ID, VersionID: version.ID,
			Index: 0, StartChar: 0, EndChar: len(runes), Anchor: fmt.Sprintf("seed-%04d", i),
		}
		parts := domain.SplitTextChunks(body, domain.MaxChunkRunes)
		chunks := make([]domain.TextChunk, len(parts))
		for ordinal, part := range parts {
			chunks[ordinal] = domain.TextChunk{
				BlockID: block.ID, ContentID: item.ID, VersionID: version.ID, Ordinal: ordinal, Text: part,
			}
		}
		if err := r.store.FinalizeVersion(ctx, store.FinalizeVersionInput{
			VersionID:  version.ID,
			Normalized: domain.BlobRef{Hash: normalized.Hash, Size: normalized.Size, MediaType: "text/plain"},
			Blocks:     []domain.TextBlock{block},
			Chunks:     chunks,
			Title:      item.Title,
			Author:     "Seed Author",
			Source:     "seed.example.com",
			Now:        acquired,
		}); err != nil {
			return SeedReport{}, err
		}
		if i == 0 {
			firstBlock = block
			firstContent = item.ID
		}
		if i < 120 {
			if _, err := r.store.OpenContent(ctx, item.ID, now.Add(-time.Duration(i)*time.Minute)); err != nil {
				return SeedReport{}, err
			}
			report.Continue++
		} else if i < 145 {
			if _, err := r.store.ShortlistContent(ctx, item.ID, true, now.Add(-time.Duration(i)*time.Minute)); err != nil {
				return SeedReport{}, err
			}
			report.Shortlist++
		} else if i < 165 {
			if _, err := r.store.FinishContent(ctx, item.ID, domain.CompletionRead, now.Add(-time.Duration(i)*time.Minute)); err != nil {
				return SeedReport{}, err
			}
			report.FinishedRead++
		} else if i < 180 {
			if _, err := r.store.FinishContent(ctx, item.ID, domain.CompletionSkimmed, now.Add(-time.Duration(i)*time.Minute)); err != nil {
				return SeedReport{}, err
			}
			report.FinishedSkimmed++
		} else if i < 200 {
			if _, err := r.store.ArchiveContent(ctx, item.ID, true, now.Add(-time.Duration(i)*time.Minute)); err != nil {
				return SeedReport{}, err
			}
			report.Archived++
		}
		if i >= 120 && acquired.Before(now.AddDate(0, 0, -domain.DefaultStaleDays)) {
			report.OldUnread++
		}
		if types[i%len(types)] == domain.ContentPaper && (i < 100 || i >= 120) {
			report.ExpectedLibraryPapers++
		}
		if _, _, err := r.store.AssignTag(ctx, store.AssignTagInput{
			TagID: tags[i%len(tags)], ResourceID: domain.ResourceID(item.ID),
			Origin: domain.OriginHuman, Now: now,
		}); err != nil {
			return SeedReport{}, err
		}
		report.TagAssignments++
		if !acquired.Before(timelineFrom) && acquired.Before(timelineTo) {
			report.ExpectedTimelineSaved++
		}
	}
	// One item carries more highlights than the first selection page held
	// before pagination was completed.
	runes := []rune(body)
	for i := 0; i < 31; i++ {
		start := i * 24
		end := start + 12
		if end > len(runes) {
			break
		}
		if _, err := r.store.SaveHighlight(ctx, store.SaveSelectionInput{
			ContentID: firstContent,
			VersionID: firstBlock.VersionID,
			BlockID:   firstBlock.ID,
			BlockText: body,
			Quote:     string(runes[start:end]),
			StartChar: start,
			EndChar:   end,
			Now:       now.Add(-time.Duration(i) * time.Second),
		}); err != nil {
			return SeedReport{}, err
		}
		report.Highlights++
	}
	report.HighlightItemID = firstContent
	report.ExpectedToday = report.Continue + report.Shortlist
	report.ExpectedTodayMinutes = (report.ExpectedToday * int((normalized.Size+1199)/1200))
	if report.ExpectedToday == 0 && count > 0 {
		return SeedReport{}, errors.New("seed produced no Today entries")
	}
	return report, nil
}

// SeedLaterVersion adds one readable version to an item through the real
// version and block store. It exists only in the e2e build so a verification
// run can prove version-scoped relation behavior without a source edit path.
func (r *Reader) SeedLaterVersion(ctx context.Context, id domain.ContentID) (ItemView, error) {
	item, err := r.store.GetContent(ctx, id)
	if err != nil {
		return ItemView{}, err
	}
	latest, err := r.latestVersion(ctx, id)
	if err != nil {
		return ItemView{}, err
	}
	if latest.State != domain.ExtractionSucceeded {
		return ItemView{}, fmt.Errorf("%w: the item has no succeeded version", domain.ErrState)
	}
	runes, err := r.normalizedRunes(ctx, latest)
	if err != nil {
		return ItemView{}, err
	}
	page, err := r.store.ListBlocks(ctx, latest.ID, store.Page{Size: store.MaxPageSize})
	if err != nil {
		return ItemView{}, err
	}
	version, err := r.store.CreateVersion(ctx, store.CreateVersionInput{
		ContentID: item.ID,
		Original:  latest.Original,
		Parser:    latest.Parser,
		Sanitizer: latest.Sanitizer,
		Retrieval: latest.Retrieval,
		Now:       r.now(),
	})
	if err != nil {
		return ItemView{}, err
	}
	blocks := make([]domain.TextBlock, 0, len(page.Blocks))
	chunks := make([]domain.TextChunk, 0, len(page.Blocks))
	for _, block := range page.Blocks {
		if block.EndChar > len(runes) || block.EndChar <= block.StartChar {
			return ItemView{}, fmt.Errorf("%w: stored block is outside the normalized text", domain.ErrState)
		}
		next := block
		next.ID = domain.NewBlockID()
		next.VersionID = version.ID
		blocks = append(blocks, next)
		chunks = append(chunks, domain.BuildChunks(next, string(runes[next.StartChar:next.EndChar]))...)
	}
	if err := r.store.FinalizeVersion(ctx, store.FinalizeVersionInput{
		VersionID:  version.ID,
		Normalized: latest.Normalized,
		Blocks:     blocks,
		Chunks:     chunks,
		Now:        r.now(),
	}); err != nil {
		return ItemView{}, err
	}
	return r.GetItem(ctx, item.ID)
}
