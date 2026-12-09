package app

import (
	"context"
	"fmt"
	"strings"

	"github.com/Wade11s/Max/internal/agent"
	"github.com/Wade11s/Max/internal/domain"
	"github.com/Wade11s/Max/internal/store"
)

const (
	AgentWorkDirName  = "agent-work"
	AgentContextRunes = 24000
	AgentHistoryTurns = 6
	AgentNoteLimit    = 3
	AgentNoteRunes    = 2000
	agentBlockPage    = 200
)

func (r *Reader) normalizedRunes(ctx context.Context, version domain.ContentVersion) ([]rune, error) {
	if version.Normalized.Hash == "" {
		return nil, fmt.Errorf("%w: the item has no normalized text", domain.ErrInvalid)
	}
	data, err := r.blobs.ReadFile(version.Normalized.Hash)
	if err != nil {
		return nil, fmt.Errorf("reader: read normalized text: %w", err)
	}
	return []rune(string(data)), nil
}

func (r *Reader) blockText(ctx context.Context, version domain.ContentVersion, block domain.TextBlock) (string, error) {
	runes, err := r.normalizedRunes(ctx, version)
	if err != nil {
		return "", err
	}
	if block.StartChar < 0 || block.EndChar > len(runes) || block.EndChar <= block.StartChar {
		return "", fmt.Errorf("%w: block %s is outside the normalized text", domain.ErrInvalid, block.ID)
	}
	return string(runes[block.StartChar:block.EndChar]), nil
}

func (r *Reader) packAgentContext(ctx context.Context, view ItemView, task domain.AgentTask, input domain.TaskInput) (agent.ContextPack, error) {
	if view.Readable == nil {
		return agent.ContextPack{}, fmt.Errorf("%w: the item has no readable text yet", domain.ErrInvalid)
	}
	version := *view.Readable
	runes, err := r.normalizedRunes(ctx, version)
	if err != nil {
		return agent.ContextPack{}, err
	}
	pack := agent.ContextPack{
		SourceID:    view.Item.ID,
		Title:       view.Item.Title,
		Source:      view.Item.Source,
		ContentType: string(view.Item.Type),
		Question:    input.Question,
	}
	blocks, total, err := r.contextBlocks(ctx, version, runes)
	if err != nil {
		return agent.ContextPack{}, err
	}
	pack.Blocks = blocks
	if len(pack.Blocks) == 0 {
		return agent.ContextPack{}, fmt.Errorf("%w: the item has no readable blocks", domain.ErrInvalid)
	}
	if input.HasSelection() {
		selection, err := r.packSelection(ctx, version, runes, input, &pack)
		if err != nil {
			return agent.ContextPack{}, err
		}
		pack.Selection = selection
	}
	if partial, coverage := coverageOf(len(pack.Blocks), total); partial {
		pack.Partial, pack.Coverage = true, coverage
	}
	notes, err := r.store.ListNotes(ctx, &view.Item.ID, store.Page{Size: AgentNoteLimit})
	if err != nil {
		return agent.ContextPack{}, err
	}
	for _, note := range notes.Notes {
		pack.Notes = append(pack.Notes, agent.Note{
			Title:    note.Title,
			Markdown: truncateRunes(note.Markdown, AgentNoteRunes),
		})
	}
	if task.Kind == domain.TaskDiscoverRelations {
		candidates, targets, err := r.packRelationCandidates(ctx, view)
		if err != nil {
			return agent.ContextPack{}, err
		}
		pack.Candidates = candidates
		pack.TagTargets = targets
	}
	if task.Kind == domain.TaskChat {
		history, err := r.store.RecentChatMessages(ctx, view.Item.ID, AgentHistoryTurns*2)
		if err != nil {
			return agent.ContextPack{}, err
		}
		turns := make([]agent.Turn, 0, len(history))
		for _, message := range history {
			if message.TaskID == task.ID {
				continue
			}
			turns = append(turns, agent.Turn{Role: string(message.Role), Text: truncateRunes(message.Text, AgentNoteRunes)})
		}
		if len(turns) > AgentHistoryTurns {
			turns = turns[len(turns)-AgentHistoryTurns:]
		}
		pack.History = turns
	}
	return pack, nil
}

// contextBlocks picks, in order and within the rune budget, the blocks an Agent
// prompt carries. total counts every block of the version. Both the prompt and
// the coverage label in AgentState use it, so the label cannot drift from what
// the model saw.
func (r *Reader) contextBlocks(ctx context.Context, version domain.ContentVersion, runes []rune) ([]agent.SourceBlock, int, error) {
	var blocks []agent.SourceBlock
	used, total := 0, 0
	cursor := ""
	for {
		page, err := r.store.ListBlocks(ctx, version.ID, store.Page{Size: agentBlockPage, Cursor: cursor})
		if err != nil {
			return nil, 0, err
		}
		for _, block := range page.Blocks {
			total++
			if block.StartChar < 0 || block.EndChar > len(runes) || block.EndChar <= block.StartChar {
				return nil, 0, fmt.Errorf("%w: block %s is outside the normalized text", domain.ErrInvalid, block.ID)
			}
			text := string(runes[block.StartChar:block.EndChar])
			if strings.TrimSpace(text) == "" {
				continue
			}
			size := len([]rune(text))
			if used+size > r.agentCfg.ContextRunes && len(blocks) > 0 {
				continue
			}
			blocks = append(blocks, agent.SourceBlock{ID: block.ID, StartChar: block.StartChar, Page: block.Page, Text: text})
			used += size
		}
		if !page.Page.HasMore {
			return blocks, total, nil
		}
		cursor = page.Page.NextCursor
	}
}

func coverageOf(sent, total int) (bool, string) {
	if total <= sent {
		return false, ""
	}
	return true, fmt.Sprintf("The prompt includes %d of %d blocks, about %d%% of the item.", sent, total, (sent*100)/total)
}

func (r *Reader) packSelection(ctx context.Context, version domain.ContentVersion, runes []rune, input domain.TaskInput, pack *agent.ContextPack) (*agent.Selection, error) {
	block, err := r.store.GetBlock(ctx, input.SelectionBlockID)
	if err != nil {
		return nil, err
	}
	if block.VersionID != version.ID {
		return nil, fmt.Errorf("%w: the selection is from another version", domain.ErrInvalid)
	}
	if input.SelectionStart < block.StartChar || input.SelectionEnd > block.EndChar {
		return nil, fmt.Errorf("%w: the selection is outside the block", domain.ErrInvalid)
	}
	if string(runes[input.SelectionStart:input.SelectionEnd]) != input.SelectionQuote {
		return nil, fmt.Errorf("%w: the selection text changed", domain.ErrInvalid)
	}
	found := false
	for _, supplied := range pack.Blocks {
		if supplied.ID == block.ID {
			found = true
			break
		}
	}
	if !found {
		pack.Blocks = append(pack.Blocks, agent.SourceBlock{
			ID:        block.ID,
			StartChar: block.StartChar,
			Page:      block.Page,
			Text:      string(runes[block.StartChar:block.EndChar]),
		})
		pack.Partial = true
		if pack.Coverage == "" {
			pack.Coverage = "The prompt includes the selected block and an early part of the item."
		}
	}
	return &agent.Selection{
		BlockID: block.ID,
		Quote:   input.SelectionQuote,
		Start:   input.SelectionStart,
		End:     input.SelectionEnd,
	}, nil
}

func truncateRunes(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit]) + "…"
}
