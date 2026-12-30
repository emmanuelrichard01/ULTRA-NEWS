package mcp

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBridgeEndToEndInitializeNotificationToolsAndErrorEnvelopes(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if got := r.Header.Get("Content-Type"); got != "application/json" {
			t.Errorf("expected Content-Type application/json, got %q", got)
		}
		if got := r.Header.Get("Accept"); got != "application/json" {
			t.Errorf("expected Accept application/json, got %q", got)
		}
		if got := r.Header.Get("Mcp-Protocol-Version"); got != DefaultProtocolVersion {
			t.Errorf("expected Mcp-Protocol-Version %q, got %q", DefaultProtocolVersion, got)
		}

		var msg map[string]any
		if err := json.NewDecoder(r.Body).Decode(&msg); err != nil {
			http.Error(w, "bad json", http.StatusBadRequest)
			return
		}

		method, _ := msg["method"].(string)
		switch method {
		case "initialize":
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Mcp-Session-Id", "sess-ultranews-1")
			// Intentionally return pretty-printed multi-line JSON to verify Bridge compacts to 1 line!
			_, _ = w.Write([]byte("{\n  \"jsonrpc\": \"2.0\",\n  \"id\": 1,\n  \"result\": {\n    \"protocolVersion\": \"2026-07-28\",\n    \"serverInfo\": {\"name\": \"ultra-news\", \"version\": \"5.1.0\"}\n  }\n}\n"))

		case "notifications/initialized":
			if gotSid := r.Header.Get("Mcp-Session-Id"); gotSid != "sess-ultranews-1" {
				t.Errorf("expected propagated Mcp-Session-Id, got %q", gotSid)
			}
			// MCP Streamable HTTP returns 202 Accepted with empty body for notifications.
			w.WriteHeader(http.StatusAccepted)

		case "tools/list":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":"req-tools","result":{"tools":[{"name":"get_front_page_briefing"}]}}`))

		case "simulate_rate_limit":
			// Upstream mcp_http.py returns HTTP 429 with id:null before parsing body;
			// Bridge must restore caller's id (42) so desktop hosts don't hang!
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":null,"error":{"code":-32000,"message":"Rate limit exceeded."}}`))

		case "simulate_502_html":
			w.Header().Set("Content-Type", "text/html")
			w.WriteHeader(http.StatusBadGateway)
			_, _ = w.Write([]byte(`<html><body>502 Bad Gateway</body></html>`))

		case "simulate_timeout":
			time.Sleep(250 * time.Millisecond)
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer srv.Close()

	bridge, err := NewBridge(Config{
		Endpoint:   srv.URL + "/api/v1/mcp",
		Timeout:    100 * time.Millisecond,
		HTTPClient: srv.Client(),
	})
	if err != nil {
		t.Fatalf("NewBridge: %v", err)
	}

	stdinLines := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		``, // blank line ignored
		`{not valid json`,
		`{"jsonrpc":"2.0","id":"req-tools","method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":42,"method":"simulate_rate_limit"}`,
		`{"jsonrpc":"2.0","id":99,"method":"simulate_502_html"}`,
		`{"jsonrpc":"2.0","id":"slow-1","method":"simulate_timeout"}`,
	}, "\n") + "\n"

	var stdout bytes.Buffer
	if err := bridge.Run(context.Background(), strings.NewReader(stdinLines), &stdout); err != nil {
		t.Fatalf("Bridge.Run failed: %v", err)
	}

	rawOut := strings.TrimSuffix(stdout.String(), "\n")
	lines := strings.Split(rawOut, "\n")
	// 7 input messages -> 1 notification produces NO output -> exactly 6 single-line JSON-RPC responses!
	if len(lines) != 6 {
		t.Fatalf("expected 6 single-line JSON-RPC responses on stdout, got %d:\n%s", len(lines), stdout.String())
	}

	for i, line := range lines {
		if !json.Valid([]byte(line)) {
			t.Fatalf("stdout line %d is not valid single-line JSON: %q", i, line)
		}
	}

	// Line 0: initialize response compacted to single line
	if !strings.Contains(lines[0], `"version":"5.1.0"`) {
		t.Fatalf("unexpected initialize reply: %s", lines[0])
	}
	// Line 1: malformed input -> -32700 Parse error
	if !strings.Contains(lines[1], `"-32700"`) && !strings.Contains(lines[1], `-32700`) {
		t.Fatalf("expected -32700 parse error on line 1, got: %s", lines[1])
	}
	// Line 2: tools/list
	if !strings.Contains(lines[2], `"id":"req-tools"`) || !strings.Contains(lines[2], `"get_front_page_briefing"`) {
		t.Fatalf("unexpected tools/list reply: %s", lines[2])
	}
	// Line 3: HTTP 429 id:null restored to id:42
	if !strings.Contains(lines[3], `"id":42`) || !strings.Contains(lines[3], `-32000`) {
		t.Fatalf("expected restored id:42 on HTTP 429 reply, got: %s", lines[3])
	}
	// Line 4: HTML 502 wrapped in clean JSON-RPC error envelope with id:99
	if !strings.Contains(lines[4], `"id":99`) || !strings.Contains(lines[4], `-32003`) {
		t.Fatalf("expected -32003 upstream HTTP error envelope on 502 HTML, got: %s", lines[4])
	}
	// Line 5: Timeout wrapped in clean JSON-RPC transport error envelope with id:"slow-1"
	if !strings.Contains(lines[5], `"id":"slow-1"`) || !strings.Contains(lines[5], `-32002`) {
		t.Fatalf("expected -32002 transport timeout error envelope, got: %s", lines[5])
	}
}

func TestDefaultBridgeEnforcesSSRFOnLoopbackEndpoint(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":1,"result":{}}`))
	}))
	defer srv.Close()

	// Default HTTPClient == nil uses ssrf.NewHTTPClient -> blocks 127.0.0.1 and returns clean JSON-RPC error envelope!
	bridge, err := NewBridge(Config{
		Endpoint: srv.URL + "/api/v1/mcp",
		Timeout:  2 * time.Second,
	})
	if err != nil {
		t.Fatalf("NewBridge: %v", err)
	}

	var stdout bytes.Buffer
	err = bridge.Run(context.Background(), strings.NewReader(`{"jsonrpc":"2.0","id":7,"method":"ping"}`+"\n"), &stdout)
	if err != nil {
		t.Fatalf("Bridge.Run: %v", err)
	}
	got := strings.TrimSpace(stdout.String())
	if !strings.Contains(got, `"id":7`) || !strings.Contains(got, `-32002`) || !strings.Contains(got, `ssrf`) {
		t.Fatalf("expected SSRF block wrapped in JSON-RPC -32002 error envelope, got: %s", got)
	}
}
