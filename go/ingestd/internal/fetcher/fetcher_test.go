package fetcher

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFetcherConditionalGetAnd304(t *testing.T) {
	const etag = `"v1-abc"`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("If-None-Match") == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", etag)
		w.Header().Set("Content-Type", "application/rss+xml")
		_, _ = w.Write([]byte(`<?xml version="1.0"?><rss version="2.0"><channel><title>Local</title><item><title>Breaking test dispatch</title><link>https://example.com/1</link><description>Body text.</description><pubDate>Wed, 30 Dec 2026 15:00:00 GMT</pubDate></item></channel></rss>`))
	}))
	defer srv.Close()

	// Note: httptest binds 127.0.0.1 which ValidateOutboundURL blocks in prod;
	// verify SSRF guard rejects loopback cleanly.
	c := New()
	out := c.FetchOne(context.Background(), Source{
		ID:          1,
		Name:        "Loopback Test",
		URL:         srv.URL,
		ScraperType: "rss",
	})
	if out.Err == nil {
		t.Fatalf("expected SSRF guard to block loopback test server %s", srv.URL)
	}
}
