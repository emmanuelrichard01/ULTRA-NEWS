// Package sse implements a resilient WHATWG Server-Sent Events (SSE) stream client
// for Ultra News (/api/v1/stream) with Last-Event-ID cursor tracking, idle-stall
// watchdogs, capped exponential backoff with jitter, and corroboration filtering.
package sse

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/ssrf"
)

const (
	// DefaultBaseURL is the production Ultra News API origin.
	DefaultBaseURL = "https://ultra-news-emc.koyeb.app"
	// DefaultStreamPath is the breaking-news SSE endpoint path.
	DefaultStreamPath = "/api/v1/stream"
	// DefaultBaseBackoff is the initial reconnect wait before exponential scaling.
	DefaultBaseBackoff = 500 * time.Millisecond
	// DefaultMaxBackoff caps reconnect wait during sustained outages.
	DefaultMaxBackoff = 30 * time.Second
	// DefaultIdleTimeout closes half-open stalled TCP streams (server pings every 5s).
	DefaultIdleTimeout = 90 * time.Second
)

// ErrPermanentHTTPStatus indicates a non-retryable 4xx response from the stream endpoint.
var ErrPermanentHTTPStatus = errors.New("sse: permanent upstream HTTP error")

// Event represents a single parsed Server-Sent Events frame.
type Event struct {
	ID    string `json:"id,omitempty"`
	Event string `json:"event"`
	Data  string `json:"data"`
	Retry int    `json:"retry_ms,omitempty"`
}

// Config configures the resilient SSE stream watcher.
type Config struct {
	URL           string
	InitialLastID string
	MinSources    int
	EventType     string
	BaseBackoff   time.Duration
	MaxBackoff    time.Duration
	IdleTimeout   time.Duration
	// MaxReconnects bounds reconnect attempts when > 0 (0 = reconnect until ctx canceled).
	MaxReconnects int
	// HTTPClient is optional; when nil, an SSRF-protected streaming client is used.
	HTTPClient *http.Client
	// OnReconnect is an optional observability hook invoked prior to backoff sleep.
	OnReconnect func(attempt int, wait time.Duration, lastEventID string, reason error)
}

// Client consumes an SSE stream across server rotations and transient network drops.
type Client struct {
	cfg        Config
	streamURL  string
	httpClient *http.Client

	mu          sync.Mutex
	lastEventID string
	baseBackoff time.Duration
}

// NewClient validates cfg and initializes a resilient SSE Client.
func NewClient(cfg Config) (*Client, error) {
	resolvedURL, err := ResolveStreamURL(cfg.URL, cfg.MinSources, cfg.EventType)
	if err != nil {
		return nil, err
	}
	base := cfg.BaseBackoff
	if base <= 0 {
		base = DefaultBaseBackoff
	}
	maxB := cfg.MaxBackoff
	if maxB <= 0 {
		maxB = DefaultMaxBackoff
	}
	if maxB < base {
		maxB = base
	}
	idle := cfg.IdleTimeout
	if idle <= 0 {
		idle = DefaultIdleTimeout
	}
	cfg.BaseBackoff = base
	cfg.MaxBackoff = maxB
	cfg.IdleTimeout = idle

	httpClient := cfg.HTTPClient
	if httpClient == nil {
		// Notice: http.Client.Timeout MUST be 0 for long-lived SSE streams;
		// phase timeouts (Connect, TLS, ResponseHeader) and our per-read idle
		// watchdog bound dead connections without killing active streams.
		transport := ssrf.NewTransport(ssrf.TransportOptions{
			ConnectTimeout:        8 * time.Second,
			TLSHandshakeTimeout:   8 * time.Second,
			ResponseHeaderTimeout: 15 * time.Second,
			IdleConnTimeout:       90 * time.Second,
		})
		httpClient = &http.Client{
			Transport: transport,
			CheckRedirect: func(req *http.Request, via []*http.Request) error {
				if len(via) >= 5 {
					return errors.New("sse: stopped after 5 redirects")
				}
				if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
					return fmt.Errorf("%w: disallowed redirect scheme %q", ssrf.ErrBlockedAddress, req.URL.Scheme)
				}
				return nil
			},
		}
	}

	return &Client{
		cfg:         cfg,
		streamURL:   resolvedURL,
		httpClient:  httpClient,
		lastEventID: strings.TrimSpace(cfg.InitialLastID),
		baseBackoff: base,
	}, nil
}

// LastEventID returns the most recent non-empty SSE event ID observed by the client.
func (c *Client) LastEventID() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.lastEventID
}

// ResolveStreamURL normalizes a base origin or explicit stream URL into the full
// /api/v1/stream URL.
func ResolveStreamURL(rawURL string, minSources int, eventType string) (string, error) {
	target := strings.TrimSpace(rawURL)
	if target == "" {
		target = DefaultBaseURL
	}
	u, err := url.Parse(target)
	if err != nil {
		return "", fmt.Errorf("invalid stream URL %q: %w", rawURL, err)
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return "", fmt.Errorf("stream URL %q must use http or https with a non-empty host", rawURL)
	}
	if u.Path == "" || u.Path == "/" {
		u.Path = DefaultStreamPath
	}
	q := u.Query()
	changed := false
	if minSources > 0 && q.Get("min_sources") == "" {
		q.Set("min_sources", strconv.Itoa(minSources))
		changed = true
	}
	cleanType := strings.TrimSpace(eventType)
	if cleanType != "" && !strings.EqualFold(cleanType, "all") && cleanType != "*" && q.Get("event_type") == "" {
		q.Set("event_type", cleanType)
		changed = true
	}
	if changed {
		u.RawQuery = q.Encode()
	}
	return u.String(), nil
}

// Watch connects to the SSE stream, emits matching events to handler, tracks
// Last-Event-ID, and automatically reconnects with capped exponential backoff
// and jitter until ctx is canceled, handler returns an error, or a permanent
// error occurs.
func (c *Client) Watch(ctx context.Context, handler func(Event) error) error {
	attempt := 0
	reconnects := 0

	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		cleanRotation, receivedFrames, err := c.consumeOnce(ctx, handler)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil && (errors.Is(err, ErrPermanentHTTPStatus) || errors.Is(err, ssrf.ErrBlockedAddress) || isHandlerStop(err)) {
			return unwrapHandlerStop(err)
		}

		if c.cfg.MaxReconnects > 0 && reconnects >= c.cfg.MaxReconnects {
			if err != nil {
				return err
			}
			return io.EOF
		}
		reconnects++

		if cleanRotation || receivedFrames {
			attempt = 0
		} else {
			attempt++
		}

		var wait time.Duration
		if cleanRotation {
			// Server sent explicit event: reconnect (e.g. 300s max_lifetime rotation);
			// add only a tiny jittered pause (50..200ms) to avoid thundering herds.
			wait = 50*time.Millisecond + time.Duration(rand.Int64N(int64(150*time.Millisecond)))
		} else {
			wait = ComputeBackoff(c.currentBaseBackoff(), c.cfg.MaxBackoff, attempt)
		}

		if c.cfg.OnReconnect != nil {
			c.cfg.OnReconnect(attempt, wait, c.LastEventID(), err)
		}

		timer := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			timer.Stop()
			return ctx.Err()
		case <-timer.C:
		}
	}
}

type handlerStopError struct{ err error }

func (e handlerStopError) Error() string { return e.err.Error() }
func (e handlerStopError) Unwrap() error { return e.err }

func isHandlerStop(err error) bool {
	var target handlerStopError
	return errors.As(err, &target)
}

func unwrapHandlerStop(err error) error {
	var target handlerStopError
	if errors.As(err, &target) {
		return target.err
	}
	return err
}

func (c *Client) currentBaseBackoff() time.Duration {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.baseBackoff
}

func (c *Client) updateLastID(id string) {
	c.mu.Lock()
	c.lastEventID = id
	c.mu.Unlock()
}

func (c *Client) updateRetryMs(ms int) {
	if ms <= 0 {
		return
	}
	d := time.Duration(ms) * time.Millisecond
	if d > c.cfg.MaxBackoff {
		d = c.cfg.MaxBackoff
	}
	c.mu.Lock()
	c.baseBackoff = d
	c.mu.Unlock()
}

func (c *Client) consumeOnce(ctx context.Context, handler func(Event) error) (cleanRotation bool, receivedFrames bool, err error) {
	streamCtx, cancelStream := context.WithCancel(ctx)
	defer cancelStream()

	req, err := http.NewRequestWithContext(streamCtx, http.MethodGet, c.streamURL, nil)
	if err != nil {
		return false, false, err
	}
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Cache-Control", "no-cache")
	req.Header.Set("User-Agent", "UltraNews-WireCtl/1.0")
	if lastID := c.LastEventID(); lastID != "" {
		req.Header.Set("Last-Event-ID", lastID)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return false, false, err
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		// Retry 408 Request Timeout, 429 Too Many Requests, and 5xx server errors;
		// fail fast on other 4xx client errors.
		if resp.StatusCode >= 400 && resp.StatusCode < 500 &&
			resp.StatusCode != http.StatusRequestTimeout &&
			resp.StatusCode != http.StatusTooManyRequests {
			return false, false, fmt.Errorf("%w: HTTP %d", ErrPermanentHTTPStatus, resp.StatusCode)
		}
		return false, false, fmt.Errorf("sse: upstream returned HTTP %d", resp.StatusCode)
	}

	// Idle watchdog cancels streamCtx if no bytes arrive within IdleTimeout.
	watchdog := newIdleWatchdog(c.cfg.IdleTimeout, cancelStream)
	defer watchdog.Stop()

	watchedReader := &touchReader{r: resp.Body, onRead: watchdog.Touch}

	parseErr := ParseStream(watchedReader, func(ev Event) error {
		receivedFrames = true
		if ev.ID != "" {
			c.updateLastID(ev.ID)
		}
		if ev.Retry > 0 {
			c.updateRetryMs(ev.Retry)
		}
		if ev.Event == "reconnect" {
			cleanRotation = true
			return nil
		}
		if !MatchesFilter(ev, c.cfg.MinSources, c.cfg.EventType) {
			return nil
		}
		if hErr := handler(ev); hErr != nil {
			return handlerStopError{err: hErr}
		}
		return nil
	})

	if watchdog.Tripped() && ctx.Err() == nil {
		return false, receivedFrames, fmt.Errorf("sse: stream idle for >%s", c.cfg.IdleTimeout)
	}
	return cleanRotation, receivedFrames, parseErr
}

// ComputeBackoff returns a jittered exponential backoff delay in [0.5*d, 1.0*d],
// where d = min(maxDelay, baseDelay * 2^(attempt-1)).
func ComputeBackoff(baseDelay, maxDelay time.Duration, attempt int) time.Duration {
	if baseDelay <= 0 {
		baseDelay = DefaultBaseBackoff
	}
	if maxDelay < baseDelay {
		maxDelay = baseDelay
	}
	shift := attempt - 1
	if shift < 0 {
		shift = 0
	}
	if shift > 30 {
		shift = 30
	}

	// Guard against int64 overflow while scaling.
	scaled := baseDelay
	for i := 0; i < shift; i++ {
		if scaled >= maxDelay {
			scaled = maxDelay
			break
		}
		if scaled > maxDelay/2 {
			scaled = maxDelay
			break
		}
		scaled *= 2
	}
	if scaled > maxDelay {
		scaled = maxDelay
	}

	half := scaled / 2
	if half <= 0 {
		return scaled
	}
	jitter := time.Duration(rand.Int64N(int64(scaled-half) + 1))
	return half + jitter
}

// ParseStream parses a WHATWG Server-Sent Events byte stream (handling LF, CRLF,
// and bare CR line endings, multi-line data concatenation, comments, id, event,
// and retry directives) and invokes emit for each dispatched event.
func ParseStream(r io.Reader, emit func(Event) error) error {
	br := bufio.NewReaderSize(r, 32*1024)

	var (
		eventType string
		lastID    string
		hasID     bool
		retryMs   int
		dataLines []string
	)

	resetFrame := func() {
		eventType = ""
		hasID = false
		retryMs = 0
		dataLines = dataLines[:0]
	}

	dispatch := func() error {
		if len(dataLines) == 0 && eventType == "" && !hasID && retryMs == 0 {
			return nil
		}
		// Per WHATWG SSE spec: if data buffer is empty, do not fire message event
		// unless an explicit retry/id update needs tracking; however if dataLines
		// is non-empty (even `[""]` from `data:\n\n`), dispatch the event.
		if len(dataLines) == 0 && eventType == "" {
			idToEmit := ""
			if hasID {
				idToEmit = lastID
			}
			if idToEmit != "" || retryMs > 0 {
				if err := emit(Event{ID: idToEmit, Event: "control", Retry: retryMs}); err != nil {
					return err
				}
			}
			resetFrame()
			return nil
		}

		evName := eventType
		if evName == "" {
			evName = "message"
		}
		ev := Event{
			ID:    lastID,
			Event: evName,
			Data:  strings.Join(dataLines, "\n"),
			Retry: retryMs,
		}
		resetFrame()
		return emit(ev)
	}

	for {
		line, isEOF, err := readSSELine(br)
		if err != nil {
			return err
		}

		if line == "" {
			if dErr := dispatch(); dErr != nil {
				return dErr
			}
			if isEOF {
				return nil
			}
			continue
		}

		// Comment / heartbeat line starting with ':'
		if line[0] == ':' {
			if isEOF {
				return dispatch()
			}
			continue
		}

		field, value := line, ""
		if colon := strings.IndexByte(line, ':'); colon >= 0 {
			field = line[:colon]
			value = line[colon+1:]
			// WHATWG SSE: strip at most ONE leading U+0020 SPACE from value.
			if len(value) > 0 && value[0] == ' ' {
				value = value[1:]
			}
		}

		switch field {
		case "event":
			eventType = value
		case "data":
			dataLines = append(dataLines, value)
		case "id":
			// WHATWG SSE: ignore id field if value contains U+0000 NULL.
			if !strings.ContainsRune(value, '\x00') {
				lastID = value
				hasID = true
			}
		case "retry":
			if ms, convErr := parseDigitsOnly(value); convErr == nil {
				retryMs = ms
			}
		}

		if isEOF {
			return dispatch()
		}
	}
}

// readSSELine reads a single line terminated by \n, \r\n, or standalone \r.
func readSSELine(br *bufio.Reader) (line string, isEOF bool, err error) {
	var buf bytes.Buffer
	for {
		b, rErr := br.ReadByte()
		if rErr != nil {
			if errors.Is(rErr, io.EOF) {
				// Strip UTF-8 BOM if at start of stream.
				s := strings.TrimPrefix(buf.String(), "\xef\xbb\xbf")
				return s, true, nil
			}
			return "", false, rErr
		}
		if b == '\n' {
			break
		}
		if b == '\r' {
			next, peekErr := br.Peek(1)
			if peekErr == nil && len(next) == 1 && next[0] == '\n' {
				_, _ = br.ReadByte()
			}
			break
		}
		// Guard against unbounded single-line memory exhaustion (cap at 4 MiB).
		if buf.Len() < 4<<20 {
			buf.WriteByte(b)
		}
	}
	return strings.TrimPrefix(buf.String(), "\xef\xbb\xbf"), false, nil
}

func parseDigitsOnly(s string) (int, error) {
	if s == "" {
		return 0, errors.New("empty retry")
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return 0, errors.New("non-digit in retry")
		}
	}
	return strconv.Atoi(s)
}

// MatchesFilter evaluates whether ev passes the caller's corroboration floor
// (minSources) and event/status filter (eventType).
//
// Housekeeping frames ("ping", "connected", "reconnect", "control") are suppressed
// unless explicitly requested via eventType.
func MatchesFilter(ev Event, minSources int, eventType string) bool {
	wantType := strings.ToLower(strings.TrimSpace(eventType))
	if wantType == "all" || wantType == "*" {
		wantType = ""
	}
	evLower := strings.ToLower(strings.TrimSpace(ev.Event))

	isHousekeeping := evLower == "ping" || evLower == "connected" || evLower == "reconnect" || evLower == "control"
	if isHousekeeping {
		return wantType != "" && evLower == wantType
	}

	var payload map[string]any
	if trimmed := strings.TrimSpace(ev.Data); strings.HasPrefix(trimmed, "{") {
		_ = json.Unmarshal([]byte(trimmed), &payload)
	}

	if wantType != "" {
		matched := evLower == wantType
		if !matched && payload != nil {
			for _, key := range []string{"event_type", "to_status", "status"} {
				if v, ok := payload[key].(string); ok && strings.EqualFold(strings.TrimSpace(v), wantType) {
					matched = true
					break
				}
			}
		}
		if !matched {
			return false
		}
	}

	if minSources > 0 && payload != nil {
		if count, found := extractSourceCount(payload); found && count < minSources {
			return false
		}
	}

	return true
}

func extractSourceCount(payload map[string]any) (int, bool) {
	for _, key := range []string{"original_reporting_count", "independent_count", "source_count"} {
		raw, exists := payload[key]
		if !exists || raw == nil {
			continue
		}
		switch n := raw.(type) {
		case float64:
			return int(n), true
		case int:
			return n, true
		}
	}
	return 0, false
}

type touchReader struct {
	r      io.Reader
	onRead func()
}

func (tr *touchReader) Read(p []byte) (int, error) {
	n, err := tr.r.Read(p)
	if n > 0 && tr.onRead != nil {
		tr.onRead()
	}
	return n, err
}

type idleWatchdog struct {
	timeout time.Duration
	cancel  context.CancelFunc
	mu      sync.Mutex
	timer   *time.Timer
	tripped bool
	stopped bool
}

func newIdleWatchdog(timeout time.Duration, cancel context.CancelFunc) *idleWatchdog {
	w := &idleWatchdog{
		timeout: timeout,
		cancel:  cancel,
	}
	w.timer = time.AfterFunc(timeout, func() {
		w.mu.Lock()
		if w.stopped {
			w.mu.Unlock()
			return
		}
		w.tripped = true
		w.mu.Unlock()
		cancel()
	})
	return w
}

func (w *idleWatchdog) Touch() {
	w.mu.Lock()
	if !w.stopped && !w.tripped {
		w.timer.Reset(w.timeout)
	}
	w.mu.Unlock()
}

func (w *idleWatchdog) Tripped() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.tripped
}

func (w *idleWatchdog) Stop() {
	w.mu.Lock()
	w.stopped = true
	w.timer.Stop()
	w.mu.Unlock()
}

// IsTimeout reports whether err is a context deadline or net.Error timeout.
func IsTimeout(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}
