package probe

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLoadSourcesFromRealRegistry(t *testing.T) {
	t.Parallel()

	registryPath := filepath.Clean("../../../../backend/core/source_registry.py")
	sources, err := LoadSourcesFromRegistry(registryPath)
	if err != nil {
		t.Fatalf("LoadSourcesFromRegistry(%q) failed: %v", registryPath, err)
	}
	if len(sources) != 103 {
		t.Fatalf("expected 103 sources from source_registry.py, got %d", len(sources))
	}
	if sources[0].Name != "AP News" || !strings.HasPrefix(sources[0].URL, "https://") {
		t.Fatalf("unexpected first source: %+v", sources[0])
	}
	last := sources[len(sources)-1]
	if last.Name != "Cloudflare Blog" || last.Tier != 0 {
		t.Fatalf("unexpected last source: %+v", last)
	}
}

func TestLoadSourcesIgnoresPythonCommentsAndConcatenation(t *testing.T) {
	t.Parallel()

	tmp := filepath.Join(t.TempDir(), "registry.py")
	content := `
# Comment before SOURCES = [{"name": "Fake", "url": "http://127.0.0.1/fake"}]
SOURCES = [
    # Legacy feed removed:
    # {"name": "Dead CNN", "url": "http://rss.cnn.com/rss/edition.rss"},
    {
        "name": "Split " "Wire",
        'url': 'https://example.org/'
               'feed.xml',
        "tier": 1,
        "region": "global",
    },
]
`
	if err := os.WriteFile(tmp, []byte(content), 0o600); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	sources, err := LoadSourcesFromRegistry(tmp)
	if err != nil {
		t.Fatalf("LoadSourcesFromRegistry: %v", err)
	}
	if len(sources) != 1 {
		t.Fatalf("expected 1 source, got %d: %+v", len(sources), sources)
	}
	if sources[0].Name != "Split Wire" || sources[0].URL != "https://example.org/feed.xml" || sources[0].Tier != 1 {
		t.Fatalf("unexpected parsed source: %+v", sources[0])
	}
}

func TestParseSourcesJSONVariants(t *testing.T) {
	t.Parallel()

	s1, err := ParseSourcesJSON([]byte(`["https://a.example/rss", "https://b.example/atom"]`))
	if err != nil || len(s1) != 2 {
		t.Fatalf("string array JSON failed: len=%d err=%v", len(s1), err)
	}

	s2, err := ParseSourcesJSON([]byte(`{"sources":[{"name":"Desk A","url":"https://a.example/rss","tier":2}]}`))
	if err != nil || len(s2) != 1 || s2[0].Name != "Desk A" || s2[0].Tier != 2 {
		t.Fatalf("object wrapper JSON failed: %+v err=%v", s2, err)
	}
}

func TestAuditDetectsHealthyRSSAtomRDFStaleOversizedAndHTTPFailures(t *testing.T) {
	t.Parallel()

	fixedNow := time.Date(2026, 12, 29, 20, 0, 0, 0, time.UTC)

	mux := http.NewServeMux()

	// 1. Fresh RSS 2.0 feed + User-Agent assertion
	mux.HandleFunc("/rss-fresh.xml", func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("User-Agent"); got != UserAgent {
			http.Error(w, "wrong user-agent: "+got, http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Fresh Wire</title>
    <item>
      <title>Breaking Story</title>
      <pubDate>Tue, 29 Dec 2026 18:30:00 +0000</pubDate>
    </item>
  </channel>
</rss>`)
	})

	// 2. Fresh Atom 1.0 feed with <updated> and <published>
	mux.HandleFunc("/atom-fresh.xml", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>UK Gov Atom</title>
  <entry>
    <title>Policy Release</title>
    <published>2026-12-28T10:00:00Z</published>
    <updated>2026-12-29T12:00:00Z</updated>
  </entry>
</feed>`)
	})

	// 3. Fresh RDF / RSS 1.0 feed with ISO-8859-1 charset & <dc:date>
	mux.HandleFunc("/rdf-latin1.xml", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `<?xml version="1.0" encoding="ISO-8859-1"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel><title>DW Europe</title></channel>
  <item>
    <title>European Summit &mdash; Day 2</title>
    <dc:date>2026-12-29T15:00:00Z</dc:date>
  </item>
</rdf:RDF>`)
	})

	// 4. Frozen HTTP-200 feed (old AP News bug: stalled 90 days ago!)
	mux.HandleFunc("/rss-frozen.xml", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Stalled Mirror</title>
    <item>
      <title>September Story</title>
      <pubDate>Tue, 15 Sep 2026 09:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`)
	})

	// 5. Oversized > 4 MiB response body
	mux.HandleFunc("/rss-oversized.xml", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		chunk := bytes.Repeat([]byte("A"), 64*1024)
		for written := 0; written < MaxFeedBytes+128*1024; written += len(chunk) {
			if _, err := w.Write(chunk); err != nil {
				return
			}
		}
	})

	// 6. HTTP 403 WAF failure
	mux.HandleFunc("/rss-403.xml", func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "WAF forbidden", http.StatusForbidden)
	})

	// 7. HTML page masquerading as HTTP 200 feed
	mux.HandleFunc("/html-200", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `<!DOCTYPE html><html><body>Not an RSS feed</body></html>`)
	})

	srv := httptest.NewServer(mux)
	defer srv.Close()

	sources := []FeedSource{
		{Name: "Fresh RSS", URL: srv.URL + "/rss-fresh.xml", Tier: 1},
		{Name: "Fresh Atom", URL: srv.URL + "/atom-fresh.xml", Tier: 0},
		{Name: "Fresh RDF", URL: srv.URL + "/rdf-latin1.xml", Tier: 2},
		{Name: "Frozen AP Mirror", URL: srv.URL + "/rss-frozen.xml", Tier: 1},
		{Name: "Oversized Feed", URL: srv.URL + "/rss-oversized.xml", Tier: 3},
		{Name: "WAF Blocked", URL: srv.URL + "/rss-403.xml", Tier: 2},
		{Name: "HTML Page", URL: srv.URL + "/html-200", Tier: 4},
	}

	rep, err := Audit(context.Background(), sources, Config{
		Workers:    4,
		Timeout:    3 * time.Second,
		MaxAgeDays: 30,
		Now:        fixedNow,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("Audit failed: %v", err)
	}

	if rep.TotalFeeds != 7 || rep.HealthyCount != 3 || rep.StaleCount != 1 || rep.FailedCount != 3 {
		t.Fatalf("unexpected counts: total=%d healthy=%d stale=%d failed=%d",
			rep.TotalFeeds, rep.HealthyCount, rep.StaleCount, rep.FailedCount)
	}

	if rep.Results[3].Status != StatusStale || rep.Results[3].FailureKind != FailureFrozenFeed {
		t.Fatalf("expected Frozen AP Mirror to be stale/frozen_stale, got %+v", rep.Results[3])
	}
	if rep.Results[4].Status != StatusFailed || rep.Results[4].FailureKind != FailureOversized {
		t.Fatalf("expected Oversized Feed to fail with oversized_body, got %+v", rep.Results[4])
	}
	if rep.Results[5].FailureKind != FailureHTTPStatus || rep.Results[5].HTTPStatus != 403 {
		t.Fatalf("expected WAF Blocked to record HTTP 403, got %+v", rep.Results[5])
	}
	if rep.Results[6].FailureKind != FailureInvalidXML {
		t.Fatalf("expected HTML Page to fail with invalid_xml, got %+v", rep.Results[6])
	}

	if rep.Latency.P50Ms <= 0 || rep.Latency.MaxMs <= 0 {
		t.Fatalf("expected non-zero latency telemetry, got: %+v", rep.Latency)
	}

	var buf bytes.Buffer
	FormatReport(&buf, rep)
	rendered := buf.String()
	for _, want := range []string{"p50=", "p95=", "frozen_stale:", "oversized_body:", "Frozen AP Mirror"} {
		if !strings.Contains(rendered, want) {
			t.Fatalf("expected formatted report to contain %q, got:\n%s", want, rendered)
		}
	}
}

func TestParseFeedTimestampRealWorldQuirks(t *testing.T) {
	t.Parallel()

	for _, raw := range []string{
		"2026-12-29 T11:35:00 Z",          // Science (AAAS) RDF dc:date
		"Sat, 10 Oct 2026 07:49:45 Z",     // WHO News RSS pubDate
		"Tue, 29 Dec 2026 18:30:00 +0000", // Standard RFC1123Z
		"2026-12-28",                      // Central bank date-only dc:date
	} {
		if ts, ok := ParseFeedTimestamp(raw); !ok || ts.Year() != 2026 {
			t.Fatalf("ParseFeedTimestamp(%q) failed: ok=%v ts=%v", raw, ok, ts)
		}
	}
}

func TestDefaultAuditBlocksSSRFFeedTargets(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = fmt.Fprint(w, `<rss version="2.0"><channel><item><title>x</title></item></channel></rss>`)
	}))
	defer srv.Close()

	// Default Config (HTTPClient == nil) uses ssrf.NewHTTPClient, which must block 127.0.0.1!
	rep, err := Audit(context.Background(), []FeedSource{
		{Name: "Internal SSRF Attempt", URL: srv.URL + "/rss.xml"},
	}, Config{Workers: 2, Timeout: 2 * time.Second})
	if err != nil {
		t.Fatalf("Audit returned error: %v", err)
	}
	if rep.FailedCount != 1 || rep.Results[0].FailureKind != FailureSSRFBlocked {
		t.Fatalf("expected SSRF guard to classify feed as ssrf_blocked, got: %+v", rep.Results[0])
	}
}
