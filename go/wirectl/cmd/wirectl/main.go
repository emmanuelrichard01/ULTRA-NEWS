// Command wirectl is Ultra News's zero-dependency static Go operations, feed
// auditing, cryptographic receipt verification, SSE streaming, and MCP 5.1.0
// stdio bridge binary.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/mcp"
	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/probe"
	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/receipt"
	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/sse"
)

const Version = "1.0.0"

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := run(ctx, os.Args[1:], os.Stdin, os.Stdout, os.Stderr)
	stop()
	os.Exit(code)
}

func run(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		printUsage(stderr)
		return 2
	}

	switch args[0] {
	case "help", "-h", "--help":
		printUsage(stdout)
		return 0
	case "version", "-v", "--version":
		fmt.Fprintf(stdout, "wirectl %s (ultranews-receipt-v1 / MCP 5.1.0 / Go stdlib)\n", Version)
		return 0
	case "probe":
		return runProbe(ctx, args[1:], stdout, stderr)
	case "verify-receipt":
		return runVerifyReceipt(ctx, args[1:], stdin, stdout, stderr)
	case "watch":
		return runWatch(ctx, args[1:], stdout, stderr)
	case "mcp-stdio":
		return runMCPStdio(ctx, args[1:], stdin, stdout, stderr)
	default:
		fmt.Fprintf(stderr, "wirectl: unknown command %q\n\n", args[0])
		printUsage(stderr)
		return 2
	}
}

func printUsage(w io.Writer) {
	fmt.Fprintf(w, `wirectl %s — Ultra News Zero-Dependency Wire Operations & Verification CLI

Usage:
  wirectl <command> [flags]

Commands:
  probe            Concurrently audit RSS/Atom/RDF feed health, latency & freshness
  verify-receipt   Verify an ultranews-receipt-v1 Ed25519 + RFC 9162 Merkle bundle offline
  watch            Stream live corroborated stories over resilient SSE (Last-Event-ID)
  mcp-stdio        Bridge MCP 5.1.0 Stdio (Claude Desktop / Cursor / Zed) <-> Streamable HTTP
  version          Print wirectl version

Examples:
  wirectl probe --registry backend/core/source_registry.py --workers 32 --timeout 8s
  wirectl verify-receipt story.receipt.json --jwks https://ultra-news-emc.koyeb.app/api/v1/.well-known/ultranews-issuer.json
  wirectl watch --url https://ultra-news-emc.koyeb.app --min-sources 2 --event-type corroborated
  wirectl mcp-stdio --endpoint https://ultra-news-emc.koyeb.app/api/v1/mcp
`, Version)
}

func runProbe(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("probe", flag.ContinueOnError)
	fs.SetOutput(stderr)

	registryPath := fs.String("registry", "backend/core/source_registry.py", "Path to Python source_registry.py")
	urlsJSON := fs.String("urls-json", "", "Path to JSON file of feed URLs or source objects")
	workers := fs.Int("workers", probe.DefaultWorkers, "Bounded concurrent probe workers")
	timeout := fs.Duration("timeout", probe.DefaultTimeout, "Per-feed HTTP timeout (e.g. 8s)")
	maxAgeDays := fs.Int("max-age-days", probe.DefaultMaxAgeDays, "Maximum newest-entry age in days before marking stale")
	jsonOut := fs.Bool("json", false, "Emit machine-readable JSON report")
	failThreshold := fs.Int("fail-threshold", 5, "Exit non-zero if (failed + stale) exceeds this threshold (<0 disables)")

	reordered := reorderFlagsFirst(args, map[string]bool{"json": true, "h": true, "help": true})
	if err := fs.Parse(reordered); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}

	var (
		sources []probe.FeedSource
		err     error
	)
	if strings.TrimSpace(*urlsJSON) != "" {
		sources, err = probe.LoadSourcesFromJSON(*urlsJSON)
	} else {
		sources, err = probe.LoadSourcesFromRegistry(*registryPath)
	}
	if err != nil {
		fmt.Fprintf(stderr, "wirectl probe: %v\n", err)
		return 1
	}

	rep, err := probe.Audit(ctx, sources, probe.Config{
		Workers:    *workers,
		Timeout:    *timeout,
		MaxAgeDays: *maxAgeDays,
	})
	if err != nil {
		fmt.Fprintf(stderr, "wirectl probe: %v\n", err)
		return 1
	}

	if *jsonOut {
		enc := json.NewEncoder(stdout)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", "  ")
		_ = enc.Encode(rep)
	} else {
		probe.FormatReport(stdout, rep)
	}

	if *failThreshold >= 0 && (rep.FailedCount+rep.StaleCount) > *failThreshold {
		if !*jsonOut {
			fmt.Fprintf(stderr, "\nwirectl probe: degraded feeds (%d) exceeded --fail-threshold (%d)\n",
				rep.FailedCount+rep.StaleCount, *failThreshold)
		}
		return 1
	}
	return 0
}

func runVerifyReceipt(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("verify-receipt", flag.ContinueOnError)
	fs.SetOutput(stderr)

	jwksLocation := fs.String("jwks", "", "Optional path or URL to issuer JWKS (/.well-known/ultranews-issuer.json)")
	jsonOut := fs.Bool("json", false, "Emit machine-readable JSON verification report")

	reordered := reorderFlagsFirst(args, map[string]bool{"json": true, "h": true, "help": true})
	if err := fs.Parse(reordered); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}

	pos := fs.Args()
	if len(pos) != 1 {
		fmt.Fprintln(stderr, "Usage: wirectl verify-receipt <receipt.json|-> [--jwks <url-or-file>] [--json]")
		return 2
	}

	var (
		rawReceipt []byte
		err        error
	)
	if pos[0] == "-" {
		rawReceipt, err = io.ReadAll(io.LimitReader(stdin, 16<<20))
	} else {
		rawReceipt, err = os.ReadFile(pos[0])
	}
	if err != nil {
		fmt.Fprintf(stderr, "wirectl verify-receipt: failed to read receipt: %v\n", err)
		return 1
	}

	var jwks *receipt.IssuerJWKS
	if strings.TrimSpace(*jwksLocation) != "" {
		loadCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		jwks, err = receipt.LoadJWKS(loadCtx, *jwksLocation, nil)
		cancel()
		if err != nil {
			fmt.Fprintf(stderr, "wirectl verify-receipt: failed to load JWKS: %v\n", err)
			return 1
		}
	}

	res := receipt.VerifyReceiptBytes(rawReceipt, jwks)
	if *jsonOut {
		enc := json.NewEncoder(stdout)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", "  ")
		_ = enc.Encode(res)
	} else {
		printHumanReceiptResult(stdout, res)
	}

	if !res.Valid {
		return 2
	}
	return 0
}

func printHumanReceiptResult(w io.Writer, res *receipt.VerificationResult) {
	verdict := "VALID"
	if !res.Valid {
		verdict = "INVALID"
	}
	fmt.Fprintf(w, "Receipt Verdict: %s\n", verdict)
	if res.ReceiptID != "" {
		fmt.Fprintf(w, "  Receipt ID:   %s\n", res.ReceiptID)
	}
	if res.StorySlug != "" {
		fmt.Fprintf(w, "  Story Slug:   %s\n", res.StorySlug)
	}
	fmt.Fprintf(w, "  Key ID:       %s (source: %s, binding_ok=%t)\n", res.KeyID, res.KeySource, res.KeyIDValid)
	fmt.Fprintf(w, "  Merkle Tree:  %d leaves checked (valid=%t, root=%s)\n",
		res.LeavesChecked, res.MerkleValid, res.ComputedMerkleRoot)
	fmt.Fprintf(w, "  Proof Hash:   %s (valid=%t)\n", res.ComputedProofHash, res.ProofHashValid)
	fmt.Fprintf(w, "  Ed25519 Sig:  valid=%t\n", res.SignatureValid)
	if len(res.Errors) > 0 {
		fmt.Fprintf(w, "  Errors:\n")
		for _, e := range res.Errors {
			fmt.Fprintf(w, "    - %s\n", e)
		}
	}
}

func runWatch(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("watch", flag.ContinueOnError)
	fs.SetOutput(stderr)

	baseURL := fs.String("url", sse.DefaultBaseURL, "Ultra News base URL or explicit /api/v1/stream URL")
	minSources := fs.Int("min-sources", 2, "Minimum independent/original reporting sources required")
	eventType := fs.String("event-type", "corroborated", "Filter by event/status (e.g. corroborated, developing, all)")
	lastID := fs.String("last-event-id", "", "Resume SSE replay from a known Last-Event-ID cursor")
	maxEvents := fs.Int("max-events", 0, "Exit after receiving N matching events (0 = stream continuously)")
	jsonOut := fs.Bool("json", false, "Emit newline-delimited JSON objects")

	reordered := reorderFlagsFirst(args, map[string]bool{"json": true, "h": true, "help": true})
	if err := fs.Parse(reordered); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}

	client, err := sse.NewClient(sse.Config{
		URL:           *baseURL,
		InitialLastID: *lastID,
		MinSources:    *minSources,
		EventType:     *eventType,
		OnReconnect: func(attempt int, wait time.Duration, curLastID string, reason error) {
			if !*jsonOut {
				fmt.Fprintf(stderr, "wirectl watch: reconnecting in %s (attempt=%d, last_event_id=%q, reason=%v)\n",
					wait.Round(time.Millisecond), attempt, curLastID, reason)
			}
		},
	})
	if err != nil {
		fmt.Fprintf(stderr, "wirectl watch: %v\n", err)
		return 2
	}

	errDone := errors.New("max events reached")
	seen := 0
	watchErr := client.Watch(ctx, func(ev sse.Event) error {
		seen++
		if *jsonOut {
			emitWatchJSON(stdout, ev)
		} else {
			emitWatchHuman(stdout, ev)
		}
		if *maxEvents > 0 && seen >= *maxEvents {
			return errDone
		}
		return nil
	})

	if watchErr == nil || errors.Is(watchErr, errDone) || errors.Is(watchErr, context.Canceled) {
		return 0
	}
	fmt.Fprintf(stderr, "wirectl watch: %v\n", watchErr)
	return 1
}

func emitWatchJSON(w io.Writer, ev sse.Event) {
	out := map[string]any{
		"id":    ev.ID,
		"event": ev.Event,
	}
	if json.Valid([]byte(ev.Data)) {
		out["data"] = json.RawMessage(ev.Data)
	} else {
		out["data"] = ev.Data
	}
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(out)
}

func emitWatchHuman(w io.Writer, ev sse.Event) {
	var payload map[string]any
	if err := json.Unmarshal([]byte(ev.Data), &payload); err == nil && payload != nil {
		title, _ := payload["title"].(string)
		slug, _ := payload["story_slug"].(string)
		if slug == "" {
			slug, _ = payload["slug"].(string)
		}
		status, _ := payload["event_type"].(string)
		if status == "" {
			status, _ = payload["to_status"].(string)
		}
		if status == "" {
			status, _ = payload["status"].(string)
		}
		if status == "" {
			status = ev.Event
		}
		count := 0
		for _, k := range []string{"original_reporting_count", "independent_count", "source_count"} {
			if n, ok := payload[k].(float64); ok && n > 0 {
				count = int(n)
				break
			}
		}
		idLabel := ev.ID
		if idLabel == "" {
			idLabel = "-"
		}
		fmt.Fprintf(w, "[%s] #%s %-13s (%d desks) %s",
			time.Now().UTC().Format(time.RFC3339),
			idLabel,
			strings.ToUpper(status),
			count,
			title,
		)
		if slug != "" {
			fmt.Fprintf(w, " [%s]", slug)
		}
		fmt.Fprintln(w)
		return
	}
	fmt.Fprintf(w, "[%s] #%s %s: %s\n", time.Now().UTC().Format(time.RFC3339), ev.ID, ev.Event, ev.Data)
}

func runMCPStdio(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("mcp-stdio", flag.ContinueOnError)
	fs.SetOutput(stderr)

	endpoint := fs.String("endpoint", mcp.DefaultEndpoint, "Remote MCP 5.1.0 Streamable HTTP endpoint URL")
	timeout := fs.Duration("timeout", mcp.DefaultRequestTimeout, "Per-request HTTP POST timeout")

	reordered := reorderFlagsFirst(args, map[string]bool{"h": true, "help": true})
	if err := fs.Parse(reordered); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}

	bridge, err := mcp.NewBridge(mcp.Config{
		Endpoint: *endpoint,
		Timeout:  *timeout,
		Stderr:   stderr,
	})
	if err != nil {
		fmt.Fprintf(stderr, "wirectl mcp-stdio: %v\n", err)
		return 2
	}

	if err := bridge.Run(ctx, stdin, stdout); err != nil && !errors.Is(err, context.Canceled) {
		fmt.Fprintf(stderr, "wirectl mcp-stdio: %v\n", err)
		return 1
	}
	return 0
}

// reorderFlagsFirst allows flags to appear either before or after positional
// arguments (e.g. `wirectl verify-receipt receipt.json --jwks jwks.json --json`),
// overcoming stdlib flag.FlagSet's stop-at-first-positional behavior.
func reorderFlagsFirst(args []string, boolFlags map[string]bool) []string {
	var flagsPart, posPart []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			posPart = append(posPart, args[i+1:]...)
			break
		}
		if strings.HasPrefix(arg, "-") && arg != "-" {
			flagsPart = append(flagsPart, arg)
			trimmed := strings.TrimLeft(arg, "-")
			// Value flag without inline `=val` consumes next token.
			if !strings.Contains(trimmed, "=") && !boolFlags[trimmed] && i+1 < len(args) {
				i++
				flagsPart = append(flagsPart, args[i])
			}
		} else {
			posPart = append(posPart, arg)
		}
	}
	return append(flagsPart, posPart...)
}
