package domain

import (
	"strings"
	"time"
	"unicode/utf8"
)

type Passage struct {
	Resource  ResourceID
	ContentID ContentID
	VersionID VersionID
	BlockID   BlockID
	Quote     string
	StartChar int
	EndChar   int
	Page      int
	CreatedAt time.Time
}

type Highlight struct {
	Resource  ResourceID
	ContentID ContentID
	VersionID VersionID
	BlockID   BlockID
	Quote     string
	StartChar int
	EndChar   int
	Page      int
	CreatedAt time.Time
}

func VerifySelection(block TextBlock, text, quote string, start, end int) error {
	if utf8.RuneCountInString(text) != block.EndChar-block.StartChar {
		return invalidf("block text has %d runes, range %d..%d", utf8.RuneCountInString(text), block.StartChar, block.EndChar)
	}
	if strings.TrimSpace(quote) == "" {
		return invalidf("selection quote is empty")
	}
	if start < block.StartChar || end > block.EndChar || end <= start {
		return invalidf("selection %d..%d outside block %d..%d", start, end, block.StartChar, block.EndChar)
	}
	relStart := start - block.StartChar
	foundStart, foundEnd, err := LocateQuote(text, quote, relStart)
	if err != nil {
		return err
	}
	if foundStart != relStart || foundEnd != end-block.StartChar {
		return invalidf("quote does not match selection %d..%d", start, end)
	}
	return nil
}

func newSelection(resource ResourceID, block TextBlock, text, quote string, start, end int, now time.Time) (Passage, error) {
	if resource == "" {
		return Passage{}, invalidf("selection resource id is empty")
	}
	if err := VerifySelection(block, text, quote, start, end); err != nil {
		return Passage{}, err
	}
	if now.IsZero() {
		return Passage{}, invalidf("selection time is zero")
	}
	return Passage{
		Resource:  resource,
		ContentID: block.ContentID,
		VersionID: block.VersionID,
		BlockID:   block.ID,
		Quote:     quote,
		StartChar: start,
		EndChar:   end,
		Page:      block.Page,
		CreatedAt: now,
	}, nil
}

func NewPassage(resource ResourceID, block TextBlock, text, quote string, start, end int, now time.Time) (Passage, error) {
	return newSelection(resource, block, text, quote, start, end, now)
}

func NewHighlight(resource ResourceID, block TextBlock, text, quote string, start, end int, now time.Time) (Highlight, error) {
	p, err := newSelection(resource, block, text, quote, start, end, now)
	if err != nil {
		return Highlight{}, err
	}
	return Highlight(p), nil
}
