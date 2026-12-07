package ingest

import (
	"fmt"
	"net/url"
	"sort"
	"strings"

	"github.com/Wade11s/Max/internal/domain"
)

// Canonical is the stable identity of a URL capture plus the aliases that
// resolve to it. Type is inferred from the host and path; callers may override
// it with a type the user chose.
type Canonical struct {
	URL      string
	FetchURL string
	Aliases  []string
	Type     domain.ContentType
	Source   string
}

var trackingParams = map[string]bool{
	"fbclid":               true,
	"gclid":                true,
	"igshid":               true,
	"mc_cid":               true,
	"mc_eid":               true,
	"ref_src":              true,
	"ref_url":              true,
	"si":                   true,
	"spm":                  true,
	"utm_campaign":         true,
	"utm_content":          true,
	"utm_id":               true,
	"utm_medium":           true,
	"utm_name":             true,
	"utm_source":           true,
	"utm_term":             true,
	"vero_conv":            true,
	"vero_id":              true,
	"yclid":                true,
	"__twitter_impression": true,
	"_hsenc":               true,
	"_hsmi":                true,
	"mkt_tok":              true,
	"trk":                  true,
	"trkCampaign":          true,
	"sc_cid":               true,
}

// Canonicalize parses a capture URL into its canonical form and aliases.
func Canonicalize(raw string) (Canonical, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return Canonical{}, fmt.Errorf("%w: URL is empty", domain.ErrInvalid)
	}
	if len(raw) > 4096 {
		return Canonical{}, fmt.Errorf("%w: URL is longer than 4096 characters", domain.ErrInvalid)
	}
	if !strings.Contains(raw, "://") && !strings.Contains(raw, ":") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return Canonical{}, fmt.Errorf("%w: %v", domain.ErrInvalid, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return Canonical{}, fmt.Errorf("%w: scheme %q is not supported", domain.ErrInvalid, u.Scheme)
	}
	if u.Host == "" {
		return Canonical{}, fmt.Errorf("%w: URL has no host", domain.ErrInvalid)
	}
	if u.User != nil {
		return Canonical{}, fmt.Errorf("%w: URL carries credentials", domain.ErrInvalid)
	}
	u.Fragment = ""
	u.RawFragment = ""
	u.Host = normalizeHost(u.Host)
	u.Path = normalizePath(u.Path)
	query := u.Query()
	if u.Host == "x.com" || u.Host == "twitter.com" {
		query.Del("s")
		query.Del("t")
	}
	u.RawQuery = cleanQuery(query)
	base := u.String()

	canonical := Canonical{URL: base, FetchURL: base, Type: inferType(u.Host, u.Path), Source: displayHost(u.Host)}
	canonical.Aliases = append(canonical.Aliases, base)
	if variant := alternateSlash(base); variant != "" {
		canonical.Aliases = append(canonical.Aliases, variant)
	}
	if u.Host == "x.com" {
		canonical.Aliases = append(canonical.Aliases,
			strings.Replace(base, "https://x.com/", "https://twitter.com/", 1),
			strings.Replace(base, "https://x.com/", "https://www.twitter.com/", 1),
		)
	}
	if u.Host == "arxiv.org" {
		if arx, ok := canonicalizeArxiv(base); ok {
			canonical.URL = arx.URL
			canonical.Aliases = append(canonical.Aliases, arx.Aliases...)
			canonical.Type = domain.ContentPaper
		}
	}
	canonical.Aliases = uniqueStrings(canonical.Aliases...)
	return canonical, nil
}

type arxivID struct {
	ID      string
	Version string
}

func parseArxivPath(p string) (arxivID, bool) {
	p = strings.TrimSuffix(strings.TrimPrefix(p, "/"), "/")
	for _, prefix := range []string{"abs/", "pdf/"} {
		if !strings.HasPrefix(p, prefix) {
			continue
		}
		id := strings.TrimSuffix(strings.TrimPrefix(p, prefix), ".pdf")
		if id == "" {
			return arxivID{}, false
		}
		var version string
		if i := strings.LastIndex(id, "v"); i > 0 && i < len(id)-1 {
			candidate := id[i+1:]
			if isDigits(candidate) {
				version = id[i:]
				id = id[:i]
			}
		}
		if !looksLikeArxivID(id) {
			return arxivID{}, false
		}
		return arxivID{ID: id, Version: version}, true
	}
	return arxivID{}, false
}

func looksLikeArxivID(id string) bool {
	if id == "" || strings.ContainsAny(id, " \t\n") {
		return false
	}
	return strings.Contains(id, ".") || strings.Contains(id, "/")
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func canonicalizeArxiv(base string) (Canonical, bool) {
	u, err := url.Parse(base)
	if err != nil || u.Host != "arxiv.org" {
		return Canonical{}, false
	}
	id, ok := parseArxivPath(u.Path)
	if !ok {
		return Canonical{}, false
	}
	canonical := "https://arxiv.org/abs/" + id.ID
	aliases := []string{
		canonical,
		"https://arxiv.org/pdf/" + id.ID,
		"https://arxiv.org/abs/" + id.ID + id.Version,
		"https://arxiv.org/pdf/" + id.ID + id.Version,
	}
	aliases = append(aliases, base)
	return Canonical{URL: canonical, Aliases: uniqueStrings(aliases...)}, true
}

func normalizeHost(host string) string {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	if strings.HasSuffix(host, ":80") {
		host = strings.TrimSuffix(host, ":80")
	}
	if strings.HasSuffix(host, ":443") {
		host = strings.TrimSuffix(host, ":443")
	}
	host = strings.TrimPrefix(host, "www.")
	switch host {
	case "twitter.com", "mobile.twitter.com", "mobile.x.com":
		host = "x.com"
	}
	return host
}

func displayHost(host string) string {
	host = strings.TrimPrefix(host, "www.")
	switch host {
	case "x.com":
		return "X"
	case "arxiv.org":
		return "arXiv"
	case "nvlpubs.nist.gov":
		return "NIST"
	case "modelcontextprotocol.io":
		return "Model Context Protocol"
	case "agentclientprotocol.com":
		return "Agent Client Protocol"
	}
	return host
}

func normalizePath(p string) string {
	if p == "" {
		return "/"
	}
	if p != "/" {
		p = strings.TrimSuffix(p, "/")
	}
	return p
}

func alternateSlash(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Path == "" || u.Path == "/" {
		return ""
	}
	if strings.HasSuffix(u.Path, "/") {
		u.Path = strings.TrimSuffix(u.Path, "/")
	} else {
		u.Path += "/"
	}
	return u.String()
}

func cleanQuery(values url.Values) string {
	for key := range values {
		if trackingParams[key] || strings.HasPrefix(key, "utm_") {
			delete(values, key)
		}
	}
	if len(values) == 0 {
		return ""
	}
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	out := make(url.Values, len(values))
	for _, key := range keys {
		out[key] = values[key]
	}
	return out.Encode()
}

func inferType(host, path string) domain.ContentType {
	switch {
	case host == "x.com" && strings.Contains(path, "/status/"):
		return domain.ContentXPost
	case host == "arxiv.org", host == "doi.org", host == "dx.doi.org",
		host == "aclanthology.org", host == "openreview.net", host == "jmlr.org",
		host == "proceedings.mlr.press", host == "papers.nips.cc",
		host == "dl.acm.org", host == "ieeexplore.ieee.org":
		return domain.ContentPaper
	case host == "w3.org" && strings.HasPrefix(path, "/TR/"),
		strings.HasSuffix(host, "nist.gov"),
		host == "owasp.org",
		host == "modelcontextprotocol.io",
		host == "agentclientprotocol.com",
		strings.Contains(host, "research."),
		host == "openai.com" && strings.HasPrefix(path, "/research/"),
		host == "anthropic.com" && strings.HasPrefix(path, "/research/"):
		return domain.ContentTechReport
	}
	return domain.ContentBlog
}

func uniqueStrings(values ...string) []string {
	seen := make(map[string]bool, len(values))
	out := make([]string, 0, len(values))
	for _, value := range values {
		if value == "" || seen[value] {
			continue
		}
		seen[value] = true
		out = append(out, value)
	}
	return out
}
