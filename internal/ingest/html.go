package ingest

import (
	"bytes"
	"encoding/json"
	"html"
	"net/url"
	"strings"
	"time"

	readability "codeberg.org/readeck/go-readability/v2"
	"github.com/Wade11s/Max/internal/domain"
	xhtml "golang.org/x/net/html"
)

const HTMLParserID = "readeck-go-readability/v2.1.3"

// Document is the parser output before it becomes an immutable version.
type Document struct {
	Type      domain.ContentType
	Title     string
	Author    string
	Source    string
	Parser    string
	Retrieval string
	Text      string
	Blocks    []Block
}

type retrieval struct {
	Capture     string `json:"capture"`
	FinalURL    string `json:"final_url,omitempty"`
	Status      int    `json:"status,omitempty"`
	ContentType string `json:"content_type,omitempty"`
	FetchedAt   string `json:"fetched_at,omitempty"`
	Name        string `json:"name,omitempty"`
	Bytes       int64  `json:"bytes,omitempty"`
}

var (
	strongRestrictedMarkers = []string{
		"premium access",
		"subscribers only",
		"subscribe to continue",
		"subscribe to read",
		"purchase access",
		"rent this article",
		"you have reached your article limit",
		"institutional access required",
	}
	weakRestrictedMarkers = []string{
		"institutional access",
		"sign in to continue",
		"sign in to read",
		"access denied",
		"access to this page has been denied",
		"verify you are human",
		"enable javascript and cookies to continue",
		"this content is for members",
	}
)

// ExtractHTML parses an article body with readability. The page is fetched
// first, so access controls are never bypassed.
func ExtractHTML(body []byte, finalURL string, contentType domain.ContentType, now time.Time) (Document, error) {
	if isRestricted(body) {
		return Document{}, failf("restricted", "the source shows an access restriction")
	}
	parsed, err := url.Parse(finalURL)
	if err != nil {
		return Document{}, failf("invalid_url", "the final URL is invalid: %v", err)
	}
	article, err := readability.FromReader(bytes.NewReader(body), parsed)
	if err != nil {
		return Document{}, failf("parse_failed", "readability failed: %v", err)
	}
	if article.Node == nil {
		return Document{}, failf("missing_body", "readability found no article body")
	}
	var buf bytes.Buffer
	if err := article.RenderText(&buf); err != nil {
		return Document{}, failf("parse_failed", "rendering the article failed: %v", err)
	}
	text := Sanitize(buf.String())
	if failure := CheckQuality(text, contentType); failure != nil {
		return Document{}, failure
	}
	paragraphs := SplitParagraphs(text)
	normalized, blocks := BuildDocument(paragraphs, "html")
	title := strings.TrimSpace(article.Title())
	if title == "" {
		title = fallbackTitle(parsed)
	}
	source := strings.TrimSpace(article.SiteName())
	if source == "" {
		source = displayHost(normalizeHost(parsed.Host))
	}
	meta, _ := json.Marshal(retrieval{
		Capture:     "url",
		FinalURL:    finalURL,
		Status:      200,
		ContentType: "text/html",
		FetchedAt:   now.UTC().Format(time.RFC3339),
	})
	return Document{
		Type:      contentType,
		Title:     title,
		Author:    strings.TrimSpace(article.Byline()),
		Source:    source,
		Parser:    HTMLParserID,
		Retrieval: string(meta),
		Text:      normalized,
		Blocks:    blocks,
	}, nil
}

func isRestricted(body []byte) bool {
	lower := strings.ToLower(html.UnescapeString(string(body)))
	for _, marker := range strongRestrictedMarkers {
		if strings.Contains(lower, marker) {
			return true
		}
	}
	visible := visibleText(body)
	if len([]rune(visible)) > 3000 {
		return false
	}
	for _, marker := range weakRestrictedMarkers {
		if strings.Contains(strings.ToLower(visible), marker) {
			return true
		}
	}
	return false
}

func visibleText(body []byte) string {
	tokenizer := xhtml.NewTokenizer(bytes.NewReader(body))
	var buf strings.Builder
	for {
		switch tokenizer.Next() {
		case xhtml.ErrorToken:
			return buf.String()
		case xhtml.TextToken:
			buf.WriteString(html.UnescapeString(string(tokenizer.Text())))
			buf.WriteByte(' ')
		}
	}
}

func fallbackTitle(u *url.URL) string {
	if u.Path != "" && u.Path != "/" {
		last := u.Path[strings.LastIndex(u.Path, "/")+1:]
		if last != "" {
			return last
		}
	}
	return u.Host
}
