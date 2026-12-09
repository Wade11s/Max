package ingest

import (
	"strings"
	"testing"
	"time"

	"github.com/Wade11s/Max/internal/domain"
)

func TestCanonicalizeTrackingAndHost(t *testing.T) {
	got, err := Canonicalize("HTTPS://WWW.Example.COM:443/Post/?utm_source=x&utm_medium=y&b=2&a=1#section")
	if err != nil {
		t.Fatal(err)
	}
	want := "https://example.com/Post?a=1&b=2"
	if got.URL != want {
		t.Fatalf("URL = %q, want %q", got.URL, want)
	}
	if got.Type != domain.ContentBlog {
		t.Fatalf("type = %s", got.Type)
	}
}

func TestCanonicalizeArxivAliases(t *testing.T) {
	got, err := Canonicalize("https://arxiv.org/pdf/1806.10254v2.pdf")
	if err != nil {
		t.Fatal(err)
	}
	if got.URL != "https://arxiv.org/abs/1806.10254" {
		t.Fatalf("URL = %q", got.URL)
	}
	if got.FetchURL != "https://arxiv.org/pdf/1806.10254v2.pdf" {
		t.Fatalf("FetchURL = %q", got.FetchURL)
	}
	if got.Type != domain.ContentPaper {
		t.Fatalf("type = %q", got.Type)
	}
	for _, want := range []string{
		"https://arxiv.org/pdf/1806.10254v2",
		"https://arxiv.org/pdf/1806.10254",
		"https://arxiv.org/abs/1806.10254v2",
	} {
		if !contains(got.Aliases, want) {
			t.Fatalf("aliases %v do not contain %q", got.Aliases, want)
		}
	}
}

func TestCanonicalizeXPost(t *testing.T) {
	got, err := Canonicalize("https://mobile.twitter.com/martinkl/status/1587518056615608326?s=20")
	if err != nil {
		t.Fatal(err)
	}
	if got.URL != "https://x.com/martinkl/status/1587518056615608326" {
		t.Fatalf("URL = %q", got.URL)
	}
	if got.Type != domain.ContentXPost {
		t.Fatalf("type = %q", got.Type)
	}
	if !contains(got.Aliases, "https://twitter.com/martinkl/status/1587518056615608326") {
		t.Fatalf("aliases = %v", got.Aliases)
	}
}

func TestCanonicalizeInfersTypes(t *testing.T) {
	cases := map[string]domain.ContentType{
		"https://modelcontextprotocol.io/specification/2025-11-25": domain.ContentTechReport,
		"https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf":   domain.ContentTechReport,
		"https://www.w3.org/TR/annotation-model/":                  domain.ContentTechReport,
		"https://dl.acm.org/doi/10.1145/3359591.3359737":           domain.ContentPaper,
		"https://example.com/notes":                                domain.ContentBlog,
	}
	for raw, want := range cases {
		got, err := Canonicalize(raw)
		if err != nil {
			t.Fatalf("%s: %v", raw, err)
		}
		if got.Type != want {
			t.Errorf("%s: type = %s, want %s", raw, got.Type, want)
		}
	}
}

func TestCanonicalizeRejectsUnsafeURLs(t *testing.T) {
	for _, raw := range []string{
		"",
		"javascript:alert(1)",
		"file:///etc/passwd",
		"https://user:secret@example.com/a",
		"not a url at all",
		"https://example.com/" + strings.Repeat("a", 4100),
	} {
		if _, err := Canonicalize(raw); err == nil {
			t.Errorf("%q was accepted", raw)
		}
	}
}

func TestSanitizeNormalizesWithoutReordering(t *testing.T) {
	raw := "Cafe\u0301\r\nline two\u0002joined\u0000end\u000b\x0cnext\n\n\n\nlast  "
	got := Sanitize(raw)
	want := "Café\nline two-joined end\n\nnext\n\nlast"
	if got != want {
		t.Fatalf("Sanitize = %q, want %q", got, want)
	}
}

func TestBuildDocumentOffsets(t *testing.T) {
	text, blocks := BuildDocument([]Paragraph{
		{Text: "alpha", Page: 0},
		{Text: "βeta", Page: 2},
	}, "pdf")
	if text != "alpha\n\nβeta" {
		t.Fatalf("text = %q", text)
	}
	if len(blocks) != 2 {
		t.Fatalf("blocks = %d", len(blocks))
	}
	runes := []rune(text)
	if got := string(runes[blocks[1].StartChar:blocks[1].EndChar]); got != "βeta" {
		t.Fatalf("second block = %q", got)
	}
	if blocks[1].Page != 2 || !strings.HasPrefix(blocks[1].Anchor, "pdf-0001-") {
		t.Fatalf("block = %+v", blocks[1])
	}
	for i, b := range blocks {
		if b.Kind != domain.BlockParagraph {
			t.Fatalf("plain block %d kind = %q", i, b.Kind)
		}
	}
}

func TestDocumentKindsKeepExactTextAndOffsets(t *testing.T) {
	text, blocks := BuildDocument([]Paragraph{{Text: "# Heading", Kind: domain.BlockHeading}, {Text: "> Quote", Kind: domain.BlockQuote}, {Text: "- item", Kind: domain.BlockListItem}, {Text: "```go\nfmt.Println(1)\n```", Kind: domain.BlockCode}, {Text: "ordinary"}}, "html")
	for i, want := range []domain.BlockKind{domain.BlockHeading, domain.BlockQuote, domain.BlockListItem, domain.BlockCode, domain.BlockParagraph} {
		if blocks[i].Kind != want {
			t.Fatalf("block %d kind = %q", i, blocks[i].Kind)
		}
		if got := string([]rune(text)[blocks[i].StartChar:blocks[i].EndChar]); got != blocks[i].Text {
			t.Fatalf("block %d text = %q", i, got)
		}
	}
}

func TestCheckQuality(t *testing.T) {
	long := strings.Repeat("The quick brown fox jumps over the lazy dog. ", 40)
	if failure := CheckQuality(long, domain.ContentBlog); failure != nil {
		t.Fatalf("normal text failed: %v", failure)
	}
	if failure := CheckQuality("A tiny page.", domain.ContentBlog); failure == nil || failure.Code != "missing_body" {
		t.Fatalf("short text = %v", failure)
	}
	joined := strings.Repeat("RetrievalAugmentedGenerationforKnowledgeIntensiveNLP", 20)
	if failure := CheckQuality(joined, domain.ContentPaper); failure == nil || failure.Code != "concatenated_text" {
		t.Fatalf("joined text = %v", failure)
	}
	cjk := strings.Repeat("这是一个用于测试的中文段落，词语之间没有空格。", 10)
	if failure := CheckQuality(cjk, domain.ContentBlog); failure != nil {
		t.Fatalf("CJK text failed: %v", failure)
	}
}

func TestExtractHTML(t *testing.T) {
	body := []byte(`<!doctype html><html><head><title>How to Do Great Work</title><meta name="author" content="Paul Graham"></head>
<body><nav>Home About</nav><article><h1>How to Do Great Work</h1>
<p>` + strings.Repeat("The first step is to decide what to work on. ", 20) + `</p>
<p>` + strings.Repeat("Curiosity, delight, and the desire to do something impressive. ", 20) + `</p>
</article></body></html>`)
	doc, err := ExtractHTML(body, "https://www.paulgraham.com/greatwork.html", domain.ContentBlog, time.Unix(1, 0))
	if err != nil {
		t.Fatal(err)
	}
	if doc.Title != "How to Do Great Work" {
		t.Fatalf("title = %q", doc.Title)
	}
	if !strings.Contains(doc.Text, "Curiosity, delight") {
		t.Fatalf("text missing body")
	}
	if strings.Contains(doc.Text, "Home About") {
		t.Fatalf("navigation was kept: %q", doc.Text[:80])
	}
	if len(doc.Blocks) < 2 || doc.Blocks[0].StartChar != 0 {
		t.Fatalf("blocks = %+v", doc.Blocks)
	}
	if !strings.Contains(doc.Retrieval, `"capture":"url"`) {
		t.Fatalf("retrieval = %s", doc.Retrieval)
	}
}

func TestExtractHTMLRejectsRestrictedAndEmpty(t *testing.T) {
	restricted := []byte(`<html><body><h1>Premium</h1><p>Subscribe to continue reading. require Premium Access</p></body></html>`)
	if _, err := ExtractHTML(restricted, "https://dl.acm.org/doi/10.1145/3359591.3359737", domain.ContentPaper, time.Unix(1, 0)); err == nil || err.(*Failure).Code != "restricted" {
		t.Fatalf("restricted = %v", err)
	}
	empty := []byte(`<html><body><h1>Example Domain</h1><p>This domain is for use in examples.</p></body></html>`)
	if _, err := ExtractHTML(empty, "https://example.com/", domain.ContentBlog, time.Unix(1, 0)); err == nil || err.(*Failure).Code != "missing_body" {
		t.Fatalf("empty = %v", err)
	}
}

func TestExtractHTMLDoesNotFlagLongArticleQuotingAMarker(t *testing.T) {
	body := []byte(`<html><head><title>Prompt injection</title></head><body><article>
<p>` + strings.Repeat("A long article about prompt injection and access control. ", 60) + `</p>
<p>The attacker may see access denied pages.</p>
</article></body></html>`)
	if _, err := ExtractHTML(body, "https://example.com/security", domain.ContentBlog, time.Unix(1, 0)); err != nil {
		t.Fatalf("long article rejected: %v", err)
	}
}

func contains(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}
