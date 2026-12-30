// Package probe implements a high-concurrency RSS/Atom/RDF feed health, latency,
// and freshness auditor backed by the socket-level SSRF transport.
package probe

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/ssrf"
)

const (
	// DefaultWorkers is the default bounded concurrency semaphore size.
	DefaultWorkers = 32
	// DefaultTimeout is the per-feed end-to-end HTTP request deadline.
	DefaultTimeout = 8 * time.Second
	// DefaultMaxAgeDays flags HTTP-200 feeds whose newest entry is older than 30 days.
	DefaultMaxAgeDays = 30
	// MaxFeedBytes caps every feed response body at 4 MiB (4 << 20).
	MaxFeedBytes = 4 << 20
	// UserAgent matches the canonical Ultra News crawler signature.
	UserAgent = "UltraNewsBot/3.0"
)

// FeedStatus classifies the outcome of probing a single feed.
type FeedStatus string

const (
	StatusHealthy FeedStatus = "healthy"
	StatusStale   FeedStatus = "stale"
	StatusFailed  FeedStatus = "failed"
)

// FailureKind provides actionable root-cause categorization for degraded feeds.
type FailureKind string

const (
	FailureNone         FailureKind = ""
	FailureSSRFBlocked  FailureKind = "ssrf_blocked"
	FailureTimeout      FailureKind = "timeout"
	FailureNetwork      FailureKind = "network_error"
	FailureHTTPStatus   FailureKind = "http_status"
	FailureOversized    FailureKind = "oversized_body"
	FailureInvalidXML   FailureKind = "invalid_xml"
	FailureEmptyFeed    FailureKind = "empty_feed"
	FailureMissingDates FailureKind = "missing_dates"
	FailureFrozenFeed   FailureKind = "frozen_stale"
)

// FeedSource represents one configured newsroom or primary institutional feed.
type FeedSource struct {
	Name            string `json:"name"`
	URL             string `json:"url"`
	PublisherDomain string `json:"publisher_domain,omitempty"`
	SourceType      string `json:"source_type,omitempty"`
	Region          string `json:"region,omitempty"`
	Category        string `json:"category,omitempty"`
	Tier            int    `json:"tier"`
}

// FeedResult records the observed health, freshness, and latency of one feed.
type FeedResult struct {
	Name          string      `json:"name"`
	URL           string      `json:"url"`
	Tier          int         `json:"tier"`
	Region        string      `json:"region,omitempty"`
	Status        FeedStatus  `json:"status"`
	FailureKind   FailureKind `json:"failure_kind,omitempty"`
	HTTPStatus    int         `json:"http_status,omitempty"`
	FeedFormat    string      `json:"feed_format,omitempty"`
	ItemCount     int         `json:"item_count"`
	DatedItems    int         `json:"dated_items"`
	NewestEntryAt string      `json:"newest_entry_at,omitempty"`
	AgeDays       float64     `json:"age_days,omitempty"`
	BytesRead     int         `json:"bytes_read"`
	LatencyMs     float64     `json:"latency_ms"`
	Error         string      `json:"error,omitempty"`
}

// LatencyStats summarizes per-feed response latency in milliseconds.
type LatencyStats struct {
	MinMs  float64 `json:"min_ms"`
	P50Ms  float64 `json:"p50_ms"`
	P95Ms  float64 `json:"p95_ms"`
	P99Ms  float64 `json:"p99_ms"`
	MaxMs  float64 `json:"max_ms"`
	MeanMs float64 `json:"mean_ms"`
}

// Report aggregates the full fleet probe run.
type Report struct {
	EvaluatedAt      string         `json:"evaluated_at"`
	Workers          int            `json:"workers"`
	TimeoutMs        int64          `json:"timeout_ms"`
	MaxAgeDays       int            `json:"max_age_days"`
	WallClockMs      float64        `json:"wall_clock_ms"`
	TotalFeeds       int            `json:"total_feeds"`
	HealthyCount     int            `json:"healthy_count"`
	StaleCount       int            `json:"stale_count"`
	FailedCount      int            `json:"failed_count"`
	FailureBreakdown map[string]int `json:"failure_breakdown"`
	Latency          LatencyStats   `json:"latency"`
	Results          []FeedResult   `json:"results"`
}

// Config configures a concurrent feed probe execution.
type Config struct {
	Workers    int
	Timeout    time.Duration
	MaxAgeDays int
	Now        time.Time
	// HTTPClient is optional; when nil, an SSRF-guarded client (ssrf.NewHTTPClient)
	// is constructed automatically. Injecting a custom client is intended for
	// unit tests running against local httptest servers on 127.0.0.1.
	HTTPClient *http.Client
}

// Audit probes all sources concurrently using a bounded worker semaphore.
func Audit(ctx context.Context, sources []FeedSource, cfg Config) (*Report, error) {
	workers := cfg.Workers
	if workers <= 0 {
		workers = DefaultWorkers
	}
	if workers > len(sources) && len(sources) > 0 {
		workers = len(sources)
	}
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	maxAgeDays := cfg.MaxAgeDays
	if maxAgeDays <= 0 {
		maxAgeDays = DefaultMaxAgeDays
	}
	now := cfg.Now
	if now.IsZero() {
		now = time.Now().UTC()
	}

	client := cfg.HTTPClient
	if client == nil {
		client = ssrf.NewHTTPClient(timeout)
	}

	started := time.Now()
	results := make([]FeedResult, len(sources))

	if len(sources) > 0 {
		sem := make(chan struct{}, workers)
		var wg sync.WaitGroup
		wg.Add(len(sources))

		for idx, src := range sources {
			go func(i int, s FeedSource) {
				defer wg.Done()
				select {
				case sem <- struct{}{}:
					defer func() { <-sem }()
				case <-ctx.Done():
					results[i] = FeedResult{
						Name:        s.Name,
						URL:         s.URL,
						Tier:        s.Tier,
						Region:      s.Region,
						Status:      StatusFailed,
						FailureKind: FailureTimeout,
						Error:       ctx.Err().Error(),
					}
					return
				}
				results[i] = probeSingleFeed(ctx, client, s, timeout, maxAgeDays, now)
			}(idx, src)
		}
		wg.Wait()
	}

	wallClockMs := float64(time.Since(started).Microseconds()) / 1000.0
	breakdown := make(map[string]int)
	latencies := make([]float64, 0, len(results))
	healthyCount, staleCount, failedCount := 0, 0, 0

	for _, r := range results {
		latencies = append(latencies, r.LatencyMs)
		switch r.Status {
		case StatusHealthy:
			healthyCount++
		case StatusStale:
			staleCount++
			if r.FailureKind != FailureNone {
				breakdown[string(r.FailureKind)]++
			}
		default:
			failedCount++
			if r.FailureKind != FailureNone {
				breakdown[string(r.FailureKind)]++
			}
		}
	}

	return &Report{
		EvaluatedAt:      now.UTC().Format(time.RFC3339),
		Workers:          workers,
		TimeoutMs:        timeout.Milliseconds(),
		MaxAgeDays:       maxAgeDays,
		WallClockMs:      roundMillis(wallClockMs),
		TotalFeeds:       len(sources),
		HealthyCount:     healthyCount,
		StaleCount:       staleCount,
		FailedCount:      failedCount,
		FailureBreakdown: breakdown,
		Latency:          computeLatencyStats(latencies),
		Results:          results,
	}, nil
}

func probeSingleFeed(
	parentCtx context.Context,
	client *http.Client,
	src FeedSource,
	timeout time.Duration,
	maxAgeDays int,
	now time.Time,
) (res FeedResult) {
	name := src.Name
	if name == "" {
		name = src.URL
	}
	res = FeedResult{
		Name:   name,
		URL:    src.URL,
		Tier:   src.Tier,
		Region: src.Region,
	}

	start := time.Now()
	defer func() {
		ms := float64(time.Since(start).Microseconds()) / 1000.0
		if ms < 0.1 {
			ms = 0.1
		}
		res.LatencyMs = roundMillis(ms)
	}()

	parsedURL, err := url.Parse(src.URL)
	if err != nil || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") || parsedURL.Host == "" {
		res.Status = StatusFailed
		res.FailureKind = FailureNetwork
		res.Error = fmt.Sprintf("invalid http/https feed URL %q", src.URL)
		return res
	}

	reqCtx, cancel := context.WithTimeout(parentCtx, timeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, src.URL, nil)
	if err != nil {
		res.Status = StatusFailed
		res.FailureKind = FailureNetwork
		res.Error = err.Error()
		return res
	}
	req.Header.Set("User-Agent", UserAgent)
	req.Header.Set("Accept", "application/rss+xml, application/atom+xml, application/rdf+xml, application/xml, text/xml;q=0.9, */*;q=0.5")

	resp, err := client.Do(req)
	if err != nil {
		res.Status = StatusFailed
		switch {
		case errors.Is(err, ssrf.ErrBlockedAddress):
			res.FailureKind = FailureSSRFBlocked
		case errors.Is(err, context.DeadlineExceeded) || isTimeoutError(err):
			res.FailureKind = FailureTimeout
		default:
			res.FailureKind = FailureNetwork
		}
		res.Error = err.Error()
		return res
	}
	defer func() { _ = resp.Body.Close() }()

	res.HTTPStatus = resp.StatusCode
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		// Drain a small prefix so keep-alive connections can recycle cleanly.
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		res.Status = StatusFailed
		res.FailureKind = FailureHTTPStatus
		res.Error = fmt.Sprintf("HTTP %d", resp.StatusCode)
		return res
	}

	// Strictly enforce the 4 MiB byte cap via io.LimitReader.
	limited := io.LimitReader(resp.Body, MaxFeedBytes+1)
	rawBody, readErr := io.ReadAll(limited)
	res.BytesRead = min(len(rawBody), MaxFeedBytes)

	if len(rawBody) > MaxFeedBytes {
		res.Status = StatusFailed
		res.FailureKind = FailureOversized
		res.Error = fmt.Sprintf("feed payload exceeds %d-byte cap (4 MiB)", MaxFeedBytes)
		return res
	}
	if readErr != nil {
		res.Status = StatusFailed
		if errors.Is(readErr, context.DeadlineExceeded) || isTimeoutError(readErr) {
			res.FailureKind = FailureTimeout
		} else {
			res.FailureKind = FailureNetwork
		}
		res.Error = readErr.Error()
		return res
	}

	parsed, parseErr := ParseFeedXML(rawBody)
	if parseErr != nil {
		res.Status = StatusFailed
		res.FailureKind = FailureInvalidXML
		res.Error = parseErr.Error()
		return res
	}

	res.FeedFormat = parsed.Format
	res.ItemCount = parsed.ItemCount
	res.DatedItems = parsed.DatedItems

	if parsed.ItemCount == 0 {
		res.Status = StatusFailed
		res.FailureKind = FailureEmptyFeed
		res.Error = "valid feed XML contains 0 items/entries"
		return res
	}

	if parsed.NewestTime.IsZero() {
		res.Status = StatusStale
		res.FailureKind = FailureMissingDates
		res.Error = fmt.Sprintf("%d items parsed but no valid publication timestamps found", parsed.ItemCount)
		return res
	}

	res.NewestEntryAt = parsed.NewestTime.UTC().Format(time.RFC3339)
	ageHours := now.Sub(parsed.NewestTime).Hours()
	if ageHours < 0 {
		// Minor publisher clock skew or pre-dated timezone offset ahead by minutes.
		ageHours = 0
	}
	res.AgeDays = math.Round((ageHours/24.0)*100) / 100

	maxAge := time.Duration(maxAgeDays) * 24 * time.Hour
	if now.Sub(parsed.NewestTime) > maxAge {
		res.Status = StatusStale
		res.FailureKind = FailureFrozenFeed
		res.Error = fmt.Sprintf("frozen feed: newest entry is %.1f days old (max %d days)", res.AgeDays, maxAgeDays)
		return res
	}

	res.Status = StatusHealthy
	return res
}

// ParsedFeed holds metadata extracted from an RSS 2.0, RSS 1.0 (RDF), or Atom XML document.
type ParsedFeed struct {
	Format     string
	ItemCount  int
	DatedItems int
	NewestTime time.Time
}

// ParseFeedXML parses RSS 2.0 (<rss><channel><item><pubDate>), RSS 1.0 / RDF
// (<rdf:RDF><item><dc:date>), and Atom (<feed><entry><updated>/<published>)
// using only Go's standard encoding/xml package.
func ParseFeedXML(data []byte) (*ParsedFeed, error) {
	// Strip UTF-8 BOM and leading whitespace that appear in legacy institutional feeds.
	trimmed := bytes.TrimLeft(data, "\xef\xbb\xbf \t\r\n")
	if len(trimmed) == 0 {
		return nil, errors.New("empty response body")
	}

	dec := xml.NewDecoder(bytes.NewReader(trimmed))
	dec.Strict = false
	dec.Entity = xml.HTMLEntity
	dec.CharsetReader = stdlibCharsetReader

	var (
		format       string
		rootSeen     bool
		inItem       bool
		itemDepth    int
		currentDepth int
		activeField  string
		fieldBuf     strings.Builder
		itemHasDate  bool
		itemBestTime time.Time

		itemCount       int
		datedItems      int
		newestItemTime  time.Time
		channelFallback time.Time
	)

	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			// If we already parsed a recognized feed root and complete items before
			// trailing garbage, only fail when no root or zero items were decoded.
			if !rootSeen || itemCount == 0 {
				return nil, fmt.Errorf("xml decode error: %w", err)
			}
			break
		}

		switch t := tok.(type) {
		case xml.StartElement:
			currentDepth++
			local := strings.ToLower(t.Name.Local)

			if !rootSeen {
				rootSeen = true
				switch local {
				case "rss":
					format = "rss2"
				case "feed":
					format = "atom"
				case "rdf":
					format = "rdf"
				default:
					return nil, fmt.Errorf("unexpected root XML element <%s> (not RSS/Atom/RDF)", t.Name.Local)
				}
				continue
			}

			if !inItem && (local == "item" || local == "entry") {
				inItem = true
				itemDepth = currentDepth
				itemCount++
				itemHasDate = false
				itemBestTime = time.Time{}
				activeField = ""
				fieldBuf.Reset()
				continue
			}

			if inItem && currentDepth == itemDepth+1 {
				if isDateTag(local) {
					activeField = local
					fieldBuf.Reset()
				}
			} else if !inItem && (local == "lastbuilddate" || local == "pubdate" || local == "updated" || local == "date") {
				activeField = "channel:" + local
				fieldBuf.Reset()
			}

		case xml.CharData:
			if activeField != "" && fieldBuf.Len() < 256 {
				fieldBuf.Write(t)
			}

		case xml.EndElement:
			local := strings.ToLower(t.Name.Local)

			if activeField != "" {
				if inItem && currentDepth == itemDepth+1 && local == activeField {
					if ts, ok := ParseFeedTimestamp(fieldBuf.String()); ok {
						// In Atom, prefer <published> or <updated> whichever is valid; keep newest valid timestamp on the entry.
						if !itemHasDate || ts.After(itemBestTime) {
							itemBestTime = ts
							itemHasDate = true
						}
					}
					activeField = ""
					fieldBuf.Reset()
				} else if !inItem && activeField == "channel:"+local {
					if ts, ok := ParseFeedTimestamp(fieldBuf.String()); ok {
						if ts.After(channelFallback) {
							channelFallback = ts
						}
					}
					activeField = ""
					fieldBuf.Reset()
				}
			}

			if inItem && currentDepth == itemDepth && (local == "item" || local == "entry") {
				if itemHasDate {
					datedItems++
					if itemBestTime.After(newestItemTime) {
						newestItemTime = itemBestTime
					}
				}
				inItem = false
				itemDepth = 0
				activeField = ""
				fieldBuf.Reset()
			}

			currentDepth--
		}
	}

	if !rootSeen {
		return nil, errors.New("no XML root element found")
	}
	if newestItemTime.IsZero() && !channelFallback.IsZero() {
		newestItemTime = channelFallback
	}

	return &ParsedFeed{
		Format:     format,
		ItemCount:  itemCount,
		DatedItems: datedItems,
		NewestTime: newestItemTime,
	}, nil
}

func isDateTag(local string) bool {
	switch local {
	case "pubdate", "updated", "published", "date", "issued", "modified":
		return true
	default:
		return false
	}
}

var feedTimeLayouts = []string{
	time.RFC3339,
	time.RFC3339Nano,
	time.RFC1123Z,
	time.RFC1123,
	"Mon, 2 Jan 2006 15:04:05 -0700",
	"Mon, 2 Jan 2006 15:04:05 MST",
	"Mon, 02 Jan 2006 15:04:05 -0700 (MST)",
	"Mon, 2 Jan 2006 15:04:05 -0700 (MST)",
	"Mon, 02 Jan 2006 15:04 -0700",
	"Mon, 2 Jan 2006 15:04 -0700",
	"Mon, 02 Jan 2006 15:04 MST",
	"Mon, 2 Jan 2006 15:04 MST",
	time.RFC822Z,
	time.RFC822,
	"02 Jan 2006 15:04:05 -0700",
	"2 Jan 2006 15:04:05 -0700",
	"02 Jan 2006 15:04:05 MST",
	"2 Jan 2006 15:04:05 MST",
	"2006-01-02T15:04:05-0700",
	"2006-01-02T15:04:05.999999999-0700",
	"2006-01-02 T15:04:05 Z",
	"2006-01-02 T15:04:05 -0700",
	"2006-01-02 T15:04:05 -07:00",
	"2006-01-02 15:04:05Z",
	"2006-01-02 15:04:05 Z",
	"2006-01-02 15:04:05 -0700",
	"2006-01-02 15:04:05 MST",
	"2006-01-02T15:04:05",
	"2006-01-02 15:04:05",
	"2006-01-02",
}

// ParseFeedTimestamp parses RFC 822 / RFC 1123 / RFC 2822 / RFC 3339 / ISO-8601
// timestamps emitted across real-world RSS 2.0, RDF, and Atom feeds.
func ParseFeedTimestamp(raw string) (time.Time, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return time.Time{}, false
	}
	// Collapse internal runs of whitespace/newlines common in indented XML tags.
	s = strings.Join(strings.Fields(s), " ")
	// Normalize common non-standard UTC suffixes (" UT" and RFC1123 " Z" as used by WHO).
	if strings.HasSuffix(s, " UT") {
		s = strings.TrimSuffix(s, " UT") + " UTC"
	} else if strings.HasSuffix(s, " Z") && strings.Contains(s, ",") {
		s = strings.TrimSuffix(s, " Z") + " UTC"
	}

	for _, layout := range feedTimeLayouts {
		if ts, err := time.Parse(layout, s); err == nil {
			return ts.UTC(), true
		}
	}
	return time.Time{}, false
}

// Windows-1252 0x80..0x9F code point mapping for zero-dependency legacy RSS decoding.
var cp1252Table = [32]rune{
	0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
	0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
	0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
	0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178,
}

func stdlibCharsetReader(charset string, input io.Reader) (io.Reader, error) {
	norm := strings.ToLower(strings.TrimSpace(charset))
	switch norm {
	case "", "utf-8", "utf8", "us-ascii", "ascii":
		return input, nil
	case "iso-8859-1", "iso_8859-1", "iso8859-1", "latin1", "latin-1":
		raw, err := io.ReadAll(input)
		if err != nil {
			return nil, err
		}
		var out bytes.Buffer
		out.Grow(len(raw) + len(raw)/8)
		var buf [utf8.UTFMax]byte
		for _, b := range raw {
			n := utf8.EncodeRune(buf[:], rune(b))
			out.Write(buf[:n])
		}
		return &out, nil
	case "windows-1252", "cp1252", "iso-8859-15", "latin9":
		raw, err := io.ReadAll(input)
		if err != nil {
			return nil, err
		}
		var out bytes.Buffer
		out.Grow(len(raw) + len(raw)/8)
		var buf [utf8.UTFMax]byte
		for _, b := range raw {
			r := rune(b)
			if b >= 0x80 && b <= 0x9F {
				r = cp1252Table[b-0x80]
			}
			n := utf8.EncodeRune(buf[:], r)
			out.Write(buf[:n])
		}
		return &out, nil
	default:
		return nil, fmt.Errorf("unsupported XML charset %q", charset)
	}
}

// LoadSourcesFromRegistry parses the SOURCES list of dicts directly from Python's
// backend/core/source_registry.py without invoking a Python subprocess.
// Comments (# ...) are stripped lexically outside string literals so commented-out
// historical feeds are never probed.
func LoadSourcesFromRegistry(path string) ([]FeedSource, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read source registry %q: %w", path, err)
	}
	content := string(raw)

	idx := findSourcesListStart(content)
	if idx < 0 {
		return nil, fmt.Errorf("could not locate SOURCES = [ ... ] in %q", path)
	}

	dicts, err := extractPythonListOfDicts(content[idx:])
	if err != nil {
		return nil, fmt.Errorf("parse SOURCES in %q: %w", path, err)
	}

	sources := make([]FeedSource, 0, len(dicts))
	for _, d := range dicts {
		feedURL := strings.TrimSpace(d["url"])
		if feedURL == "" {
			continue
		}
		tier, _ := strconv.Atoi(d["tier"])
		sources = append(sources, FeedSource{
			Name:            d["name"],
			URL:             feedURL,
			PublisherDomain: d["publisher_domain"],
			SourceType:      d["source_type"],
			Region:          d["region"],
			Category:        d["category"],
			Tier:            tier,
		})
	}

	if len(sources) == 0 {
		return nil, fmt.Errorf("0 feed URLs extracted from %q", path)
	}
	return sources, nil
}

func findSourcesListStart(src string) int {
	lines := strings.SplitAfter(src, "\n")
	offset := 0
	for _, line := range lines {
		trimmed := strings.TrimLeft(line, " \t")
		if strings.HasPrefix(trimmed, "SOURCES") {
			rest := strings.TrimLeft(trimmed[len("SOURCES"):], " \t")
			if strings.HasPrefix(rest, "=") || strings.HasPrefix(rest, ":") {
				if bracket := strings.IndexByte(line, '['); bracket >= 0 {
					return offset + bracket
				}
			}
		}
		offset += len(line)
	}
	return -1
}

type pyTokenKind int

const (
	tokPunct pyTokenKind = iota
	tokString
	tokIdent
)

type pyToken struct {
	kind pyTokenKind
	val  string
}

func tokenizePythonLiteralBlock(s string) ([]pyToken, error) {
	var tokens []pyToken
	bracketDepth := 0
	i := 0
	n := len(s)

	for i < n {
		c := s[i]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' {
			i++
			continue
		}
		// Strip Python line comments.
		if c == '#' {
			for i < n && s[i] != '\n' {
				i++
			}
			continue
		}
		// String literal (single, double, or triple quoted).
		if c == '"' || c == '\'' {
			quote := c
			triple := i+2 < n && s[i+1] == quote && s[i+2] == quote
			var sb strings.Builder
			if triple {
				i += 3
				closed := false
				for i+2 < n {
					if s[i] == quote && s[i+1] == quote && s[i+2] == quote {
						i += 3
						closed = true
						break
					}
					if s[i] == '\\' && i+1 < n {
						i++
						sb.WriteByte(unescapePyChar(s[i]))
						i++
						continue
					}
					sb.WriteByte(s[i])
					i++
				}
				if !closed {
					return nil, errors.New("unterminated triple-quoted Python string")
				}
			} else {
				i++
				closed := false
				for i < n {
					if s[i] == quote {
						i++
						closed = true
						break
					}
					if s[i] == '\\' && i+1 < n {
						i++
						sb.WriteByte(unescapePyChar(s[i]))
						i++
						continue
					}
					sb.WriteByte(s[i])
					i++
				}
				if !closed {
					return nil, errors.New("unterminated Python string literal")
				}
			}
			// Adjacent Python string literals implicitly concatenate.
			if len(tokens) > 0 && tokens[len(tokens)-1].kind == tokString {
				tokens[len(tokens)-1].val += sb.String()
			} else {
				tokens = append(tokens, pyToken{kind: tokString, val: sb.String()})
			}
			continue
		}

		if c == '[' || c == ']' || c == '{' || c == '}' || c == ':' || c == ',' {
			tokens = append(tokens, pyToken{kind: tokPunct, val: string(c)})
			if c == '[' {
				bracketDepth++
			} else if c == ']' {
				bracketDepth--
				if bracketDepth == 0 {
					return tokens, nil
				}
			}
			i++
			continue
		}

		// Numbers, booleans (True/False/None), or identifiers.
		start := i
		for i < n {
			ch := s[i]
			if ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' ||
				ch == '#' || ch == ',' || ch == ':' || ch == '[' || ch == ']' ||
				ch == '{' || ch == '}' || ch == '"' || ch == '\'' {
				break
			}
			i++
		}
		tokens = append(tokens, pyToken{kind: tokIdent, val: s[start:i]})
	}

	return nil, errors.New("unterminated SOURCES list (missing closing ']')")
}

func unescapePyChar(c byte) byte {
	switch c {
	case 'n':
		return '\n'
	case 'r':
		return '\r'
	case 't':
		return '\t'
	case '\\':
		return '\\'
	case '"':
		return '"'
	case '\'':
		return '\''
	default:
		return c
	}
}

func extractPythonListOfDicts(s string) ([]map[string]string, error) {
	tokens, err := tokenizePythonLiteralBlock(s)
	if err != nil {
		return nil, err
	}
	if len(tokens) < 2 || tokens[0].val != "[" {
		return nil, errors.New("expected opening '[' for SOURCES")
	}

	var (
		dicts      []map[string]string
		current    map[string]string
		braceDepth int
		listDepth  int
	)

	for i := 0; i < len(tokens); i++ {
		tok := tokens[i]
		if tok.kind == tokPunct {
			switch tok.val {
			case "[":
				listDepth++
			case "]":
				listDepth--
			case "{":
				braceDepth++
				if listDepth == 1 && braceDepth == 1 {
					current = make(map[string]string)
				}
			case "}":
				if listDepth == 1 && braceDepth == 1 && current != nil {
					dicts = append(dicts, current)
					current = nil
				}
				braceDepth--
			}
			continue
		}

		// Top-level dict entry: "key" : value
		if listDepth == 1 && braceDepth == 1 && current != nil &&
			(tok.kind == tokString || tok.kind == tokIdent) &&
			i+2 < len(tokens) && tokens[i+1].kind == tokPunct && tokens[i+1].val == ":" {
			key := tok.val
			valTok := tokens[i+2]
			if valTok.kind == tokString || valTok.kind == tokIdent {
				current[key] = valTok.val
				i += 2
			}
		}
	}

	return dicts, nil
}

// LoadSourcesFromJSON parses feed sources from a JSON file accepting any of:
//  1. ["https://...", "https://..."]
//  2. [{"name": "...", "url": "..."}, ...]
//  3. {"sources": [...]} or {"urls": [...]}
func LoadSourcesFromJSON(path string) ([]FeedSource, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read urls JSON %q: %w", path, err)
	}
	return ParseSourcesJSON(raw)
}

// ParseSourcesJSON decodes flexible JSON feed list payloads.
func ParseSourcesJSON(raw []byte) ([]FeedSource, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, errors.New("empty JSON input")
	}

	// Case 1 or 2: top-level array
	if trimmed[0] == '[' {
		var rawItems []json.RawMessage
		if err := json.Unmarshal(trimmed, &rawItems); err != nil {
			return nil, fmt.Errorf("invalid JSON array: %w", err)
		}
		return decodeRawSourceSlice(rawItems)
	}

	// Case 3: wrapper object {"sources": [...]} or {"urls": [...]}
	var wrapper struct {
		Sources []json.RawMessage `json:"sources"`
		URLs    []json.RawMessage `json:"urls"`
	}
	if err := json.Unmarshal(trimmed, &wrapper); err != nil {
		return nil, fmt.Errorf("invalid JSON feed list: %w", err)
	}
	items := wrapper.Sources
	if len(items) == 0 {
		items = wrapper.URLs
	}
	return decodeRawSourceSlice(items)
}

func decodeRawSourceSlice(items []json.RawMessage) ([]FeedSource, error) {
	out := make([]FeedSource, 0, len(items))
	for idx, item := range items {
		t := bytes.TrimSpace(item)
		if len(t) == 0 {
			continue
		}
		if t[0] == '"' {
			var u string
			if err := json.Unmarshal(t, &u); err != nil {
				return nil, fmt.Errorf("entry %d: %w", idx, err)
			}
			u = strings.TrimSpace(u)
			if u != "" {
				out = append(out, FeedSource{Name: u, URL: u})
			}
			continue
		}
		var src FeedSource
		if err := json.Unmarshal(t, &src); err != nil {
			return nil, fmt.Errorf("entry %d: %w", idx, err)
		}
		src.URL = strings.TrimSpace(src.URL)
		if src.URL != "" {
			if src.Name == "" {
				src.Name = src.URL
			}
			out = append(out, src)
		}
	}
	if len(out) == 0 {
		return nil, errors.New("0 feed URLs found in JSON")
	}
	return out, nil
}

// FormatReport renders a clean, high-signal operator summary table with latency
// quantiles and an exact failure and frozen-feed breakdown.
func FormatReport(w io.Writer, rep *Report) {
	fmt.Fprintf(w, "ULTRA NEWS FEED HEALTH & FRESHNESS AUDIT\n")
	fmt.Fprintf(w, "========================================================================\n")
	fmt.Fprintf(w, "Evaluated:   %s\n", rep.EvaluatedAt)
	fmt.Fprintf(w, "Concurrency: %d workers | Timeout: %dms | Max Age: %dd\n", rep.Workers, rep.TimeoutMs, rep.MaxAgeDays)
	fmt.Fprintf(w, "Wall-Clock:  %.1f ms across %d feeds\n", rep.WallClockMs, rep.TotalFeeds)
	fmt.Fprintf(w, "Health:      %d healthy | %d stale/frozen | %d failed\n", rep.HealthyCount, rep.StaleCount, rep.FailedCount)
	fmt.Fprintf(w, "Latency:     p50=%.1fms  p95=%.1fms  p99=%.1fms  mean=%.1fms  max=%.1fms\n",
		rep.Latency.P50Ms, rep.Latency.P95Ms, rep.Latency.P99Ms, rep.Latency.MeanMs, rep.Latency.MaxMs)

	if len(rep.FailureBreakdown) > 0 {
		fmt.Fprintf(w, "\nFailure & Stale Breakdown:\n")
		keys := make([]string, 0, len(rep.FailureBreakdown))
		for k := range rep.FailureBreakdown {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		for _, k := range keys {
			fmt.Fprintf(w, "  - %-18s %d\n", k+":", rep.FailureBreakdown[k])
		}
	}

	var degraded []FeedResult
	for _, r := range rep.Results {
		if r.Status != StatusHealthy {
			degraded = append(degraded, r)
		}
	}

	if len(degraded) > 0 {
		slices.SortFunc(degraded, func(a, b FeedResult) int {
			if c := cmp.Compare(string(a.Status), string(b.Status)); c != 0 {
				return c
			}
			return cmp.Compare(a.Name, b.Name)
		})
		fmt.Fprintf(w, "\nDegraded Feeds (%d):\n", len(degraded))
		for _, d := range degraded {
			fmt.Fprintf(w, "  [%-6s] %-30s (%7.1fms) %-15s %s\n",
				strings.ToUpper(string(d.Status)),
				truncateStr(d.Name, 30),
				d.LatencyMs,
				d.FailureKind,
				d.Error,
			)
		}
	}
}

func truncateStr(s string, maxRunes int) string {
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	if maxRunes <= 1 {
		return string(runes[:maxRunes])
	}
	return string(runes[:maxRunes-1]) + "…"
}

func computeLatencyStats(samples []float64) LatencyStats {
	if len(samples) == 0 {
		return LatencyStats{}
	}
	sorted := slices.Clone(samples)
	slices.Sort(sorted)

	var sum float64
	for _, v := range sorted {
		sum += v
	}

	return LatencyStats{
		MinMs:  roundMillis(sorted[0]),
		P50Ms:  roundMillis(quantileSorted(sorted, 0.50)),
		P95Ms:  roundMillis(quantileSorted(sorted, 0.95)),
		P99Ms:  roundMillis(quantileSorted(sorted, 0.99)),
		MaxMs:  roundMillis(sorted[len(sorted)-1]),
		MeanMs: roundMillis(sum / float64(len(sorted))),
	}
}

func quantileSorted(sorted []float64, q float64) float64 {
	n := len(sorted)
	if n == 0 {
		return 0
	}
	if n == 1 {
		return sorted[0]
	}
	pos := q * float64(n-1)
	lo := int(math.Floor(pos))
	hi := int(math.Ceil(pos))
	if lo == hi {
		return sorted[lo]
	}
	frac := pos - float64(lo)
	return sorted[lo]*(1-frac) + sorted[hi]*frac
}

func roundMillis(v float64) float64 {
	return math.Round(v*10) / 10
}

func isTimeoutError(err error) bool {
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}
