// Package mcp implements a zero-dependency MCP 5.1.0 Stdio <-> Streamable HTTP
// JSON-RPC 2.0 bridge so desktop MCP hosts (Claude Desktop, Cursor, Zed) can
// connect to Ultra News with a single static binary and zero Python/Node runtime.
package mcp

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/ssrf"
)

const (
	// DefaultEndpoint is the production Ultra News MCP 5.1.0 Streamable HTTP endpoint.
	DefaultEndpoint = "https://ultra-news-emc.koyeb.app/api/v1/mcp"
	// DefaultProtocolVersion is the MCP protocol version negotiated over HTTP.
	DefaultProtocolVersion = "2026-07-28"
	// DefaultRequestTimeout bounds every outbound JSON-RPC HTTP POST round-trip.
	DefaultRequestTimeout = 30 * time.Second
	// MaxMessageBytes caps individual JSON-RPC frames in either direction at 8 MiB.
	MaxMessageBytes = 8 << 20

	// JSON-RPC 2.0 error codes.
	CodeParseError     = -32700
	CodeInvalidRequest = -32600
	CodeTransportError = -32002
	CodeUpstreamHTTP   = -32003
)

// Config configures the MCP Stdio <-> Streamable HTTP bridge.
type Config struct {
	Endpoint        string
	ProtocolVersion string
	Timeout         time.Duration
	// HTTPClient is optional; when nil, an SSRF-protected client is constructed.
	HTTPClient *http.Client
	// Stderr receives optional diagnostic warnings; Stdout is strictly reserved
	// for newline-delimited JSON-RPC 2.0 frames.
	Stderr io.Writer
}

// Bridge forwards newline-delimited JSON-RPC 2.0 messages from an io.Reader
// (os.Stdin) to an MCP Streamable HTTP endpoint and writes single-line responses
// to an io.Writer (os.Stdout).
type Bridge struct {
	endpoint        string
	protocolVersion string
	timeout         time.Duration
	httpClient      *http.Client
	stderr          io.Writer

	mu        sync.Mutex
	sessionID string
}

// NewBridge validates cfg and constructs a ready-to-run MCP Bridge.
func NewBridge(cfg Config) (*Bridge, error) {
	endpoint := strings.TrimSpace(cfg.Endpoint)
	if endpoint == "" {
		endpoint = DefaultEndpoint
	}
	parsed, err := url.Parse(endpoint)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return nil, fmt.Errorf("invalid MCP HTTP endpoint %q", endpoint)
	}

	proto := strings.TrimSpace(cfg.ProtocolVersion)
	if proto == "" {
		proto = DefaultProtocolVersion
	}

	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = DefaultRequestTimeout
	}

	client := cfg.HTTPClient
	if client == nil {
		client = ssrf.NewHTTPClient(timeout)
	}

	return &Bridge{
		endpoint:        endpoint,
		protocolVersion: proto,
		timeout:         timeout,
		httpClient:      client,
		stderr:          cfg.Stderr,
	}, nil
}

// Run reads newline-delimited JSON-RPC 2.0 messages from in until EOF or ctx
// cancellation and writes compact newline-delimited JSON-RPC 2.0 responses to out.
func (b *Bridge) Run(ctx context.Context, in io.Reader, out io.Writer) error {
	br := bufio.NewReaderSize(in, 64*1024)
	bw := bufio.NewWriterSize(out, 64*1024)
	defer func() { _ = bw.Flush() }()

	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		line, tooLong, isEOF, readErr := readJSONRPCLine(br, MaxMessageBytes)
		if readErr != nil {
			return readErr
		}

		if tooLong {
			resp := buildErrorEnvelope(nil, CodeInvalidRequest, fmt.Sprintf("JSON-RPC frame exceeds %d-byte limit", MaxMessageBytes))
			if err := writeLine(bw, resp); err != nil {
				return err
			}
			if isEOF {
				return nil
			}
			continue
		}

		trimmed := bytes.TrimSpace(line)
		if len(trimmed) > 0 {
			reply, err := b.ForwardMessage(ctx, trimmed)
			if err != nil {
				return err
			}
			if len(reply) > 0 {
				if err := writeLine(bw, reply); err != nil {
					return err
				}
			}
		}

		if isEOF {
			return nil
		}
	}
}

type inspectedFrame struct {
	isBatch        bool
	isNotification bool
	hasID          bool
	rawID          json.RawMessage
}

func inspectIncomingJSONRPC(raw []byte) (*inspectedFrame, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, errors.New("empty message")
	}

	if trimmed[0] == '[' {
		var items []json.RawMessage
		if err := json.Unmarshal(trimmed, &items); err != nil {
			return nil, err
		}
		if len(items) == 0 {
			return &inspectedFrame{isBatch: true, isNotification: false}, nil
		}
		allNotifs := true
		for _, item := range items {
			var obj map[string]json.RawMessage
			if err := json.Unmarshal(item, &obj); err != nil {
				allNotifs = false
				break
			}
			if _, hasID := obj["id"]; hasID {
				allNotifs = false
				break
			}
		}
		return &inspectedFrame{
			isBatch:        true,
			isNotification: allNotifs,
		}, nil
	}

	var obj map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &obj); err != nil {
		return nil, err
	}
	idVal, hasID := obj["id"]
	_, hasMethod := obj["method"]

	return &inspectedFrame{
		isBatch:        false,
		isNotification: hasMethod && !hasID,
		hasID:          hasID,
		rawID:          idVal,
	}, nil
}

// ForwardMessage validates and forwards a single raw JSON-RPC 2.0 line to the
// remote Streamable HTTP MCP endpoint. Returns nil slice when no stdout frame
// should be emitted (i.e. JSON-RPC 2.0 notifications / HTTP 202 Accepted).
func (b *Bridge) ForwardMessage(ctx context.Context, rawLine []byte) ([]byte, error) {
	info, parseErr := inspectIncomingJSONRPC(rawLine)
	if parseErr != nil {
		return buildErrorEnvelope(nil, CodeParseError, fmt.Sprintf("Parse error: %v", parseErr)), nil
	}

	// Compact outbound payload so multi-space lines stay clean on the wire.
	var compactReq bytes.Buffer
	if err := json.Compact(&compactReq, rawLine); err != nil {
		return buildErrorEnvelope(info.rawID, CodeParseError, fmt.Sprintf("Parse error: %v", err)), nil
	}

	reqCtx, cancel := context.WithTimeout(ctx, b.timeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, b.endpoint, bytes.NewReader(compactReq.Bytes()))
	if err != nil {
		if info.isNotification {
			return nil, nil
		}
		return buildErrorEnvelope(info.rawID, CodeTransportError, fmt.Sprintf("MCP request build error: %v", err)), nil
	}

	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Mcp-Protocol-Version", b.protocolVersion)
	req.Header.Set("User-Agent", "UltraNews-WireCtl/1.0")
	if sid := b.currentSessionID(); sid != "" {
		req.Header.Set("Mcp-Session-Id", sid)
	}

	resp, err := b.httpClient.Do(req)
	if err != nil {
		// If parent context was canceled (e.g. host IDE shutting down bridge), exit cleanly.
		if ctx.Err() != nil && reqCtx.Err() == ctx.Err() {
			return nil, ctx.Err()
		}
		if info.isNotification {
			b.logStderr("mcp-stdio: notification forward failed: %v\n", err)
			return nil, nil
		}
		return buildErrorEnvelope(info.rawID, CodeTransportError, fmt.Sprintf("MCP upstream transport failure: %v", err)), nil
	}
	defer func() { _ = resp.Body.Close() }()

	if sid := strings.TrimSpace(resp.Header.Get("Mcp-Session-Id")); sid != "" {
		b.setSessionID(sid)
	}

	body, readErr := io.ReadAll(io.LimitReader(resp.Body, MaxMessageBytes+1))
	if readErr != nil {
		if info.isNotification {
			return nil, nil
		}
		return buildErrorEnvelope(info.rawID, CodeTransportError, fmt.Sprintf("MCP response read error: %v", readErr)), nil
	}
	if len(body) > MaxMessageBytes {
		if info.isNotification {
			return nil, nil
		}
		return buildErrorEnvelope(info.rawID, CodeUpstreamHTTP, fmt.Sprintf("MCP upstream response exceeded %d-byte limit", MaxMessageBytes)), nil
	}

	// Per MCP Streamable HTTP spec, notifications return 202 Accepted with empty body.
	trimmedBody := bytes.TrimSpace(body)
	if resp.StatusCode == http.StatusAccepted || resp.StatusCode == http.StatusNoContent || len(trimmedBody) == 0 {
		if info.isNotification {
			return nil, nil
		}
		if resp.StatusCode >= 400 {
			return buildErrorEnvelope(info.rawID, CodeUpstreamHTTP, fmt.Sprintf("MCP upstream returned HTTP %d with empty body", resp.StatusCode)), nil
		}
		return nil, nil
	}

	// Handle optional text/event-stream responses from Streamable HTTP servers
	// by extracting the JSON-RPC data payload if Content-Type is text/event-stream.
	if strings.HasPrefix(strings.ToLower(resp.Header.Get("Content-Type")), "text/event-stream") {
		if extracted := extractLastSSEDataJSON(trimmedBody); len(extracted) > 0 {
			trimmedBody = extracted
		}
	}

	// Ensure response is valid JSON; if upstream proxy returned HTML (e.g. 502/503),
	// wrap cleanly into a JSON-RPC 2.0 error envelope preserving the request id!
	var compactResp bytes.Buffer
	if err := json.Compact(&compactResp, trimmedBody); err != nil {
		if info.isNotification {
			return nil, nil
		}
		snippet := truncateBytes(trimmedBody, 160)
		return buildErrorEnvelope(
			info.rawID,
			CodeUpstreamHTTP,
			fmt.Sprintf("MCP upstream HTTP %d returned non-JSON body: %s", resp.StatusCode, snippet),
		), nil
	}

	if info.isNotification {
		return nil, nil
	}

	// If upstream returned a JSON-RPC error object with `"id": null` (e.g. pre-parse
	// HTTP 429 rate-limit response) for a single request that carried a real `"id"`,
	// restore the caller's request ID so desktop MCP hosts correlate the error
	// instead of hanging indefinitely.
	outBytes := compactResp.Bytes()
	if !info.isBatch && info.hasID && len(info.rawID) > 0 && string(info.rawID) != "null" {
		outBytes = restoreMissingErrorID(outBytes, info.rawID)
	}

	return outBytes, nil
}

func restoreMissingErrorID(compactJSON []byte, callerID json.RawMessage) []byte {
	if len(compactJSON) == 0 || compactJSON[0] != '{' {
		return compactJSON
	}
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(compactJSON, &envelope); err != nil {
		return compactJSON
	}
	if _, hasError := envelope["error"]; !hasError {
		return compactJSON
	}
	idRaw, hasID := envelope["id"]
	if !hasID || string(bytes.TrimSpace(idRaw)) == "null" {
		envelope["id"] = callerID
		if patched, err := json.Marshal(envelope); err == nil {
			var compacted bytes.Buffer
			if json.Compact(&compacted, patched) == nil {
				return compacted.Bytes()
			}
		}
	}
	return compactJSON
}

func extractLastSSEDataJSON(raw []byte) []byte {
	var dataLines []string
	var lastJSON []byte

	flush := func() {
		if len(dataLines) == 0 {
			return
		}
		joined := strings.TrimSpace(strings.Join(dataLines, "\n"))
		dataLines = dataLines[:0]
		if json.Valid([]byte(joined)) {
			lastJSON = []byte(joined)
		}
	}

	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSuffix(line, "\r")
		if line == "" {
			flush()
			continue
		}
		if strings.HasPrefix(line, "data:") {
			val := strings.TrimPrefix(line, "data:")
			if strings.HasPrefix(val, " ") {
				val = val[1:]
			}
			dataLines = append(dataLines, val)
		}
	}
	flush()
	return lastJSON
}

type rpcErrorDetail struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcErrorEnvelope struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Error   rpcErrorDetail  `json:"error"`
}

func buildErrorEnvelope(rawID json.RawMessage, code int, message string) []byte {
	id := rawID
	if len(bytes.TrimSpace(id)) == 0 || !json.Valid(id) {
		id = json.RawMessage("null")
	}
	env := rpcErrorEnvelope{
		JSONRPC: "2.0",
		ID:      id,
		Error: rpcErrorDetail{
			Code:    code,
			Message: message,
		},
	}
	encoded, _ := json.Marshal(env)
	return encoded
}

func writeLine(bw *bufio.Writer, payload []byte) error {
	if _, err := bw.Write(payload); err != nil {
		return err
	}
	if err := bw.WriteByte('\n'); err != nil {
		return err
	}
	return bw.Flush()
}

func readJSONRPCLine(br *bufio.Reader, maxBytes int) (line []byte, tooLong bool, isEOF bool, err error) {
	var buf bytes.Buffer
	for {
		chunk, isPrefix, rErr := br.ReadLine()
		if len(chunk) > 0 {
			if !tooLong {
				if buf.Len()+len(chunk) > maxBytes {
					tooLong = true
					buf.Reset()
				} else {
					buf.Write(chunk)
				}
			}
		}
		if rErr != nil {
			if errors.Is(rErr, io.EOF) {
				return buf.Bytes(), tooLong, true, nil
			}
			return nil, false, false, rErr
		}
		if !isPrefix {
			return buf.Bytes(), tooLong, false, nil
		}
	}
}

func truncateBytes(b []byte, maxLen int) string {
	s := strings.Join(strings.Fields(string(b)), " ")
	if len(s) <= maxLen {
		return s
	}
	return s[:maxLen] + "..."
}

func (b *Bridge) currentSessionID() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.sessionID
}

func (b *Bridge) setSessionID(sid string) {
	b.mu.Lock()
	b.sessionID = sid
	b.mu.Unlock()
}

func (b *Bridge) logStderr(format string, args ...any) {
	if b.stderr != nil {
		_, _ = fmt.Fprintf(b.stderr, format, args...)
	}
}
