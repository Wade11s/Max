package domain

import (
	"strings"
	"time"
)

// SummarySaveAllowed gates copying a Summary into a Note. Only an explicit
// user command may pass confirmation.
func SummarySaveAllowed(confirmed bool) error {
	if !confirmed {
		return ErrConfirmationRequired
	}
	return nil
}

type Summary struct {
	Resource  ResourceID
	ContentID ContentID
	TaskID    TaskID
	Version   int
	Claims    []Claim
	AgentID   string
	ModelID   string
	Language  string
	Partial   bool
	Coverage  string
	CreatedAt time.Time
}

type Claim struct {
	Text      string
	Citations []Citation
}

type Citation struct {
	VersionID VersionID
	BlockID   BlockID
	Quote     string
	StartChar int
	EndChar   int
	Page      int
}

func (c Citation) Validate() error {
	if c.VersionID == "" || c.BlockID == "" {
		return invalidf("citation has an empty version or block")
	}
	if c.Quote == "" {
		return invalidf("citation quote is empty")
	}
	if c.StartChar < 0 || c.EndChar <= c.StartChar {
		return invalidf("citation range %d..%d", c.StartChar, c.EndChar)
	}
	if c.EndChar-c.StartChar != len([]rune(c.Quote)) {
		return invalidf("citation offsets do not match the quote length")
	}
	if c.Page < 0 {
		return invalidf("citation page %d", c.Page)
	}
	return nil
}

func (s Summary) Validate() error {
	if s.Resource == "" || s.ContentID == "" || s.TaskID == "" {
		return invalidf("summary has an empty id")
	}
	if s.Version < 1 {
		return invalidf("summary version %d", s.Version)
	}
	if s.AgentID == "" || s.ModelID == "" || s.Language == "" {
		return invalidf("summary must record agent, model, and language")
	}
	if len(s.Claims) == 0 {
		return invalidf("summary has no claims")
	}
	for i, claim := range s.Claims {
		if strings.TrimSpace(claim.Text) == "" {
			return invalidf("summary claim %d is empty", i)
		}
		if len(claim.Citations) == 0 {
			return invalidf("summary claim %d has no citations", i)
		}
		for _, citation := range claim.Citations {
			if err := citation.Validate(); err != nil {
				return err
			}
		}
	}
	if s.CreatedAt.IsZero() {
		return invalidf("summary creation time is zero")
	}
	return nil
}

// LocateQuote finds an exact quotation in normalized text. Offsets are rune
// indexes and end is exclusive. from is a rune index to start searching at.
func LocateQuote(text, quote string, from int) (start, end int, err error) {
	if quote == "" {
		return 0, 0, invalidf("quote is empty")
	}
	haystack := []rune(text)
	needle := []rune(quote)
	if from < 0 || from > len(haystack) {
		return 0, 0, invalidf("search start %d outside text", from)
	}
	for i := from; i+len(needle) <= len(haystack); i++ {
		match := true
		for j, r := range needle {
			if haystack[i+j] != r {
				match = false
				break
			}
		}
		if match {
			return i, i + len(needle), nil
		}
	}
	return 0, 0, invalidf("quote %q not found from rune %d", quote, from)
}
