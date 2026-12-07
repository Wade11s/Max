package ingest

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strings"
	"time"
)

const (
	MaxDownloadBytes = 32 << 20
	FetchTimeout     = 30 * time.Second
	UserAgent        = "MaxReader/0.1 (local personal reader)"
)

// Fetched is the bytes and final address of one URL capture.
type Fetched struct {
	Body        []byte
	FinalURL    string
	Status      int
	ContentType string
}

// FetchError is a capture failure before extraction. Code is stable for the UI.
type FetchError struct {
	Code    string
	Message string
	Status  int
}

func (e *FetchError) Error() string { return e.Code + ": " + e.Message }

func fetchFail(code, format string, args ...any) *FetchError {
	return &FetchError{Code: code, Message: fmt.Sprintf(format, args...)}
}

// Fetcher downloads a URL with a bounded body and a browser-like user agent.
type Fetcher struct {
	Client    *http.Client
	MaxBytes  int64
	UserAgent string
}

func NewFetcher() *Fetcher {
	return &Fetcher{
		Client: &http.Client{
			Timeout: FetchTimeout,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 10 {
					return errors.New("too many redirects")
				}
				return nil
			},
		},
		MaxBytes:  MaxDownloadBytes,
		UserAgent: UserAgent,
	}
}

// Fetch returns the response body. HTTP status failures carry a stable code
// and no partial body; access controls are never bypassed.
func (f *Fetcher) Fetch(ctx context.Context, rawURL string) (Fetched, error) {
	if f.Client == nil {
		f.Client = &http.Client{Timeout: FetchTimeout}
	}
	limit := f.MaxBytes
	if limit <= 0 {
		limit = MaxDownloadBytes
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return Fetched{}, fetchFail("invalid_url", "%v", err)
	}
	req.Header.Set("User-Agent", f.UserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5")
	resp, err := f.Client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return Fetched{}, fetchFail("timeout", "capture was cancelled or timed out")
		}
		return Fetched{}, fetchFail("network_error", "%v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		code := "http_error"
		switch resp.StatusCode {
		case http.StatusUnauthorized, http.StatusPaymentRequired, http.StatusForbidden:
			code = "restricted"
		case http.StatusNotFound, http.StatusGone:
			code = "not_found"
		case http.StatusTooManyRequests:
			code = "rate_limited"
		}
		return Fetched{}, &FetchError{
			Code:    code,
			Message: fmt.Sprintf("the source answered HTTP %d", resp.StatusCode),
			Status:  resp.StatusCode,
		}
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return Fetched{}, fetchFail("network_error", "reading the response failed: %v", err)
	}
	if int64(len(body)) > limit {
		return Fetched{}, fetchFail("too_large", "the source is larger than %d MiB", limit>>20)
	}
	finalURL := rawURL
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	contentType := resp.Header.Get("Content-Type")
	if contentType == "" {
		contentType = http.DetectContentType(body)
	}
	return Fetched{
		Body:        body,
		FinalURL:    finalURL,
		Status:      resp.StatusCode,
		ContentType: contentType,
	}, nil
}

// MediaKind identifies which parser handles a response.
type MediaKind string

const (
	MediaHTML MediaKind = "html"
	MediaPDF  MediaKind = "pdf"
)

// DetectMedia classifies a response from its content type, extension, and
// leading bytes. The bytes win over a wrong header.
func DetectMedia(fetched Fetched) (MediaKind, error) {
	if len(fetched.Body) >= 4 && string(fetched.Body[:4]) == "%PDF" {
		return MediaPDF, nil
	}
	mediaType, _, _ := mime.ParseMediaType(fetched.ContentType)
	switch mediaType {
	case "application/pdf", "application/x-pdf":
		return MediaPDF, nil
	case "text/html", "application/xhtml+xml", "text/plain":
		return MediaHTML, nil
	}
	head := strings.TrimSpace(string(fetched.Body[:min(len(fetched.Body), 512)]))
	lower := strings.ToLower(head)
	if strings.HasPrefix(lower, "<!doctype html") || strings.HasPrefix(lower, "<html") {
		return MediaHTML, nil
	}
	if strings.HasSuffix(strings.ToLower(fetched.FinalURL), ".pdf") {
		return MediaPDF, nil
	}
	return "", fetchFail("unsupported_media", "the source is %q, not HTML or PDF", fetched.ContentType)
}
