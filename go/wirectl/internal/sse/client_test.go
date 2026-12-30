package sse

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestParseStreamWHATWGEdgeCases(t *testing.T) {
	t.Parallel()

	raw := ": keep-alive comment\r\n" +
		"id: 101\r\n" +
		"event: story_transition\r\n" +
		"retry: 1500\r\n" +
		"data: {\"id\":1,\"status\":\"developing\", \r\n" +
		"data: \"independent_count\":2}\r\n" +
		"\r\n" +
		"id: bad\x00nul\n" +
		"data: second payload\r" +
		"\r"

	var got []Event
	if err := ParseStream(strings.NewReader(raw), func(ev Event) error {
		got = append(got, ev)
		return nil
	}); err != nil {
		t.Fatalf("ParseStream failed: %v", err)
	}

	if len(got) != 2 {
		t.Fatalf("expected 2 events, got %d: %+v", len(got), got)
	}
	if got[0].ID != "101" || got[0].Event != "story_transition" || got[0].Retry != 1500 {
		t.Fatalf("unexpected first event metadata: %+v", got[0])
	}
	if !strings.Contains(got[0].Data, "\n\"independent_count\":2}") {
		t.Fatalf("expected multi-line data joined by \\n, got %q", got[0].Data)
	}
	// NUL in second id must be ignored per WHATWG spec, retaining last valid id "101".
	if got[1].ID != "101" || got[1].Event != "message" || got[1].Data != "second payload" {
		t.Fatalf("unexpected second event: %+v", got[1])
	}
}

func TestClientReconnectTracksLastEventIDAndFiltersCorroborated(t *testing.T) {
	t.Parallel()

	var (
		connCount    atomic.Int32
		mu           sync.Mutex
		seenLastIDs  []string
		reconnectedC = make(chan struct{}, 4)
	)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := connCount.Add(1)
		mu.Lock()
		seenLastIDs = append(seenLastIDs, r.Header.Get("Last-Event-ID"))
		mu.Unlock()

		if r.URL.Path != "/api/v1/stream" {
			http.NotFound(w, r)
			return
		}

		w.Header().Set("Content-Type", "text/event-stream")
		flusher, _ := w.(http.Flusher)

		switch n {
		case 1:
			// Connection 1: emit connected, ping, a 1-source wire story (filtered out),
			// a 3-source corroborated story (id=41), then abruptly drop TCP stream!
			_, _ = fmt.Fprint(w, "event: connected\ndata: {\"status\":\"listening\"}\n\n")
			_, _ = fmt.Fprint(w, "event: ping\ndata: {\"ts\":\"2026-12-29T20:00:00Z\"}\n\n")
			_, _ = fmt.Fprint(w, "id: 40\nevent: story_transition\ndata: {\"slug\":\"wire-item\",\"status\":\"wire\",\"original_reporting_count\":1}\n\n")
			_, _ = fmt.Fprint(w, "id: 41\nevent: story_transition\ndata: {\"slug\":\"rate-cut\",\"event_type\":\"corroborated\",\"original_reporting_count\":3}\n\n")
			if flusher != nil {
				flusher.Flush()
			}
			return
		case 2:
			// Connection 2: simulate transient Koyeb 503 overload (must trigger jittered backoff retry).
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = fmt.Fprint(w, "capacity")
			return
		default:
			// Connection 3: verify Last-Event-ID == "41" arrived and deliver id=42!
			_, _ = fmt.Fprint(w, "id: 42\nevent: new_story\ndata: {\"slug\":\"summit-accord\",\"status\":\"corroborated\",\"independent_count\":4}\n\n")
			if flusher != nil {
				flusher.Flush()
			}
			return
		}
	}))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	client, err := NewClient(Config{
		URL:         srv.URL,
		MinSources:  2,
		EventType:   "corroborated",
		BaseBackoff: 20 * time.Millisecond,
		MaxBackoff:  80 * time.Millisecond,
		IdleTimeout: 2 * time.Second,
		HTTPClient:  srv.Client(),
		OnReconnect: func(_ int, _ time.Duration, _ string, _ error) {
			select {
			case reconnectedC <- struct{}{}:
			default:
			}
		},
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}

	var received []Event
	errStop := errors.New("collected target events")
	err = client.Watch(ctx, func(ev Event) error {
		received = append(received, ev)
		if len(received) == 2 {
			return errStop
		}
		return nil
	})
	if !errors.Is(err, errStop) {
		t.Fatalf("expected Watch to return errStop after 2 corroborated events, got: %v", err)
	}

	if len(received) != 2 || received[0].ID != "41" || received[1].ID != "42" {
		t.Fatalf("unexpected filtered events: %+v", received)
	}

	mu.Lock()
	ids := append([]string(nil), seenLastIDs...)
	mu.Unlock()

	if len(ids) < 3 || ids[0] != "" || ids[1] != "41" || ids[2] != "41" {
		t.Fatalf("expected Last-Event-ID progression [\"\", \"41\", \"41\"], got %q", ids)
	}
}

func TestComputeBackoffBoundsAndFailsFastOn404(t *testing.T) {
	t.Parallel()

	for attempt := 1; attempt <= 20; attempt++ {
		d := ComputeBackoff(100*time.Millisecond, 2*time.Second, attempt)
		if d < 50*time.Millisecond || d > 2*time.Second {
			t.Fatalf("backoff out of bounds on attempt %d: %s", attempt, d)
		}
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.NotFound(w, nil)
	}))
	defer srv.Close()

	c, err := NewClient(Config{
		URL:         srv.URL + "/wrong-path",
		BaseBackoff: 10 * time.Millisecond,
		HTTPClient:  srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewClient: %v", err)
	}
	err = c.Watch(context.Background(), func(_ Event) error { return nil })
	if !errors.Is(err, ErrPermanentHTTPStatus) {
		t.Fatalf("expected permanent HTTP 404 failure without infinite retry, got: %v", err)
	}
}
