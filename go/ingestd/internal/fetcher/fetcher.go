package fetcher

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/errgroup"

	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/parsers"
	"github.com/emmanuelrichard01/ultra-news/go/ingestd/internal/urlutil"
)

const (
	DefaultUserAgent = "Mozilla/5.0 (compatible; UltraNewsBot/4.0; +https://github.com/emmanuelrichard01/ULTRA-NEWS)"
	SECUserAgent     = "UltraNews editorial@ultranews.app"
	MaxBodyBytes     = 4 * 1024 * 1024
	DefaultTimeout   = 12 * time.Second
	MaxAttempts      = 3
	PerHostLimit     = 2
)

// Source represents a scheduled feed row from core_source.
type Source struct {
	ID                     int64
	Name                   string
	URL                    string
	PublisherDomain        string
	ScraperType            string
	SourceType             string
	FetchTier              string
	FetchIntervalMinutes   int
	ETag                   string
	LastModified           string
	ConsecutiveFailures    int
	UnchangedStreak        int
	ConsecutiveEmptyParses int
}

// FetchOutcome captures the result of fetching and parsing one source.
type FetchOutcome struct {
	Source      Source
	NotModified bool
	ETag        string
	LastMod     string
	Entries     []parsers.Entry
	Err         error
	StatusCode  int
	Elapsed     time.Duration
}

// Client manages pooled HTTP/2 feed fetching with per-host politeness and SSRF protection.
type Client struct {
	httpClient *http.Client
	hostMu     sync.Mutex
	hostSems   map[string]chan struct{}
}

// New creates an SSRF-hardened pooled HTTP/2 client.
func New() *Client {
	dialer := &net.Dialer{
		Timeout:   6 * time.Second,
		KeepAlive: 30 * time.Second,
	}
	transport := &http.Transport{
		DialContext:           urlutil.SafeDialContext(dialer),
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          128,
		MaxIdleConnsPerHost:   4,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   6 * time.Second,
		ResponseHeaderTimeout: 10 * time.Second,
	}
	client := &http.Client{
		Transport: transport,
		Timeout:   DefaultTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 6 {
				return errors.New("stopped after 6 redirects")
			}
			return urlutil.ValidateOutboundURL(req.URL.String())
		},
	}
	return &Client{
		httpClient: client,
		hostSems:   make(map[string]chan struct{}),
	}
}

func (c *Client) acquireHost(ctx context.Context, rawURL string) (func(), error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return func() {}, err
	}
	host := strings.ToLower(u.Hostname())
	c.hostMu.Lock()
	sem, ok := c.hostSems[host]
	if !ok {
		sem = make(chan struct{}, PerHostLimit)
		c.hostSems[host] = sem
	}
	c.hostMu.Unlock()

	select {
	case sem <- struct{}{}:
		return func() { <-sem }, nil
	case <-ctx.Done():
		return func() {}, ctx.Err()
	}
}

// FetchAll fetches and parses every source concurrently up to `concurrency` workers.
func (c *Client) FetchAll(ctx context.Context, sources []Source, concurrency int) []FetchOutcome {
	if concurrency < 1 {
		concurrency = 16
	}
	outcomes := make([]FetchOutcome, len(sources))
	g, gctx := errgroup.WithContext(ctx)
	g.SetLimit(concurrency)

	for i, src := range sources {
		i, src := i, src
		g.Go(func() error {
			outcomes[i] = c.FetchOne(gctx, src)
			return nil
		})
	}
	_ = g.Wait()
	return outcomes
}

// FetchOne performs conditional GET + retry + protocol parsing for one source.
func (c *Client) FetchOne(ctx context.Context, src Source) FetchOutcome {
	start := time.Now()
	out := FetchOutcome{Source: src}

	if err := urlutil.ValidateOutboundURL(src.URL); err != nil {
		out.Err = fmt.Errorf("unsafe feed url: %w", err)
		out.Elapsed = time.Since(start)
		return out
	}

	release, err := c.acquireHost(ctx, src.URL)
	if err != nil {
		out.Err = err
		out.Elapsed = time.Since(start)
		return out
	}
	defer release()

	ua := DefaultUserAgent
	if strings.EqualFold(src.ScraperType, "sec_edgar") || strings.Contains(strings.ToLower(src.URL), "sec.gov") {
		ua = SECUserAgent
	}
	accept := "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, application/json;q=0.8, */*;q=0.5"
	if strings.EqualFold(src.ScraperType, "who_odata") || strings.EqualFold(src.ScraperType, "reliefweb") || strings.EqualFold(src.ScraperType, "json_api") {
		accept = "application/json, */*;q=0.5"
	}

	var resp *http.Response
	var lastErr error
	for attempt := 0; attempt < MaxAttempts; attempt++ {
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodGet, src.URL, nil)
		if reqErr != nil {
			out.Err = reqErr
			out.Elapsed = time.Since(start)
			return out
		}
		req.Header.Set("User-Agent", ua)
		req.Header.Set("Accept", accept)
		if src.ETag != "" {
			req.Header.Set("If-None-Match", src.ETag)
		}
		if src.LastModified != "" {
			req.Header.Set("If-Modified-Since", src.LastModified)
		}

		resp, lastErr = c.httpClient.Do(req)
		if lastErr == nil && resp.StatusCode < 500 && resp.StatusCode != 429 {
			break
		}
		if resp != nil {
			_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
			_ = resp.Body.Close()
			if lastErr == nil {
				lastErr = fmt.Errorf("HTTP %d", resp.StatusCode)
			}
		}
		if attempt < MaxAttempts-1 {
			backoff := time.Duration(400*(1<<attempt)+rand.Intn(300)) * time.Millisecond
			select {
			case <-time.After(backoff):
			case <-ctx.Done():
				out.Err = ctx.Err()
				out.Elapsed = time.Since(start)
				return out
			}
		}
	}

	if lastErr != nil {
		out.Err = lastErr
		out.Elapsed = time.Since(start)
		return out
	}
	defer resp.Body.Close()

	out.StatusCode = resp.StatusCode
	if resp.StatusCode == http.StatusNotModified {
		out.NotModified = true
		out.Elapsed = time.Since(start)
		return out
	}
	if resp.StatusCode >= 400 {
		out.Err = fmt.Errorf("HTTP %d", resp.StatusCode)
		out.Elapsed = time.Since(start)
		return out
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, MaxBodyBytes+1))
	if err != nil {
		out.Err = fmt.Errorf("read body: %w", err)
		out.Elapsed = time.Since(start)
		return out
	}
	if len(body) > MaxBodyBytes {
		out.Err = fmt.Errorf("feed exceeded %d byte cap", MaxBodyBytes)
		out.Elapsed = time.Since(start)
		return out
	}

	entries, err := parsers.Parse(src.ScraperType, src.URL, body)
	if err != nil {
		out.Err = err
		out.Elapsed = time.Since(start)
		return out
	}

	etag := resp.Header.Get("ETag")
	if len(etag) > 300 {
		etag = etag[:300]
	}
	lastMod := resp.Header.Get("Last-Modified")
	if len(lastMod) > 120 {
		lastMod = lastMod[:120]
	}

	out.ETag = etag
	out.LastMod = lastMod
	out.Entries = entries
	out.Elapsed = time.Since(start)
	return out
}
