# `wirectl` — Ultra News Zero-Dependency Go Operations & Verification CLI

`wirectl` is a **100% pure Go 1.24 standard-library** static binary and package suite (`zero` external modules in `go.mod`) engineered for Ultra News production operations, offline cryptographic receipt verification, resilient breaking-news streaming, and desktop MCP 5.1.0 bridging.

Because `wirectl` relies exclusively on the Go standard library (`net/http`, `net/netip`, `crypto/ed25519`, `crypto/sha256`, `encoding/xml`, `encoding/json`, `context`, `sync`), it compiles to a single self-contained static executable on Linux, macOS, and Windows in under 2 seconds with zero supply-chain risk.

---

## Build & Test

```bash
cd go/wirectl

# Static compile (zero external downloads required)
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o wirectl ./cmd/wirectl

# Static analysis & race-detector test suite
go vet ./...
go test -race -v ./...
```

---

## Four Core Capabilities

### 1. High-Concurrency Feed Health & Freshness Auditor (`wirectl probe`)

Extracts all 103 global newsroom and Tier-0 primary institutional feeds directly from `backend/core/source_registry.py` (or a JSON list), probes them concurrently through a bounded worker semaphore (`--workers 32`) over a **TCP-socket-level SSRF & DNS-rebinding guard** (`net.Dialer.Control`), enforces a strict `4 MiB` (`io.LimitReader(4<<20)`) response cap, decodes RSS 2.0, RSS 1.0 (RDF), and Atom feeds (including Latin-1 / Windows-1252 institutional charsets), detects HTTP-200 frozen feeds older than `--max-age-days`, and reports `p50`/`p95`/`p99` latency quantiles plus categorized failures.

```bash
wirectl probe \
  --registry ../../backend/core/source_registry.py \
  --workers 32 \
  --timeout 8s \
  --max-age-days 30 \
  --fail-threshold 5
```

Add `--json` for CI/CD pipelines and automated monitoring.

---

### 2. Offline `ultranews-receipt-v1` Ed25519 + RFC 9162 Merkle Verifier (`wirectl verify-receipt`)

Independently verifies Ultra News cryptographic verification receipts offline with 5-runtime bit-for-bit parity across Python (`crypto_receipt.py`), Browser TypeScript (`cryptoVerify.ts`), Rust (`ultranews-proof`), Go (`wirectl`), and Cloudflare Edge Shield (`workers/edge-shield`):

1. **RFC 8785 (JCS)** deterministic UTF-8 key-sorted JSON canonicalization (`-0.0 -> 0`, `1.0 -> 1`, unescaped UTF-8).
2. **RFC 9162 Domain-Separated Leaf Digests**: `SHA256(0x00 || UTF8(JCS({kind, id, data})))`.
3. **RFC 9162 §2.1.1 Split-Promote Merkle Root**: largest power of two `k < n` split (`0x01 || left_32B || right_32B`, never duplicating odd leaves), cross-checked against both top-level `merkle_root` and signed `payload.merkle_root` + `payload.leaf_count`.
4. **Canonical Payload Proof Hash**: `proof_hash = SHA256(UTF8(JCS(payload)))`.
5. **Public Key Binding & Ed25519 Signature**: verifies `key_id == SHA256(raw_32B_pub)[:16]`, strictly pins against the issuer JWKS (`/.well-known/ultranews-issuer.json`) when `--jwks` is supplied, and verifies the 64-byte Ed25519 signature over `UTF8(JCS(payload))`.

```bash
# Verify offline against embedded public key
wirectl verify-receipt story.receipt.json

# Verify pinned to live or downloaded Ultra News issuer JWKS
wirectl verify-receipt story.receipt.json \
  --jwks https://ultra-news-emc.koyeb.app/api/v1/.well-known/ultranews-issuer.json \
  --json
```

Exit codes: `0` = valid, `2` = invalid / tampered / untrusted key, `1` = I/O error. *(Full specification: [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).)*

---

### 3. Resilient Breaking-News SSE Watcher (`wirectl watch`)

Consumes `/api/v1/stream` using a WHATWG-compliant SSE frame parser, tracks `Last-Event-ID` across disconnects and 300-second server rotations, arms an idle-stream stall watchdog, and reconnects automatically using capped exponential backoff with jitter.

```bash
wirectl watch \
  --url https://ultra-news-emc.koyeb.app \
  --min-sources 2 \
  --event-type corroborated \
  --json
```

---

### 4. Single-Binary MCP 5.1.0 Stdio ↔ Streamable HTTP Bridge (`wirectl mcp-stdio`)

Allows any desktop MCP host (**Claude Desktop**, **Cursor**, **Zed**) to connect to Ultra News's remote MCP `5.1.0` (`2026-07-28`) Streamable HTTP server using a single local binary — zero `npx`, Node.js, or Python runtime required.

```bash
wirectl mcp-stdio --endpoint https://ultra-news-emc.koyeb.app/api/v1/mcp
```

Example `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "ultra-news": {
      "command": "/usr/local/bin/wirectl",
      "args": [
        "mcp-stdio",
        "--endpoint",
        "https://ultra-news-emc.koyeb.app/api/v1/mcp"
      ]
    }
  }
}
```

---

## Architecture Layout

```text
go/wirectl/
├── go.mod                         # Go 1.24, zero external dependencies
├── cmd/wirectl/main.go            # CLI subcommands & signal-safe lifecycle
└── internal/
    ├── ssrf/dialer.go             # Socket-level net.Dialer.Control SSRF & DNS-rebinding guard
    ├── probe/probe.go             # Bounded-concurrency RSS/Atom/RDF feed health auditor
    ├── receipt/verify.go          # JCS + RFC 9162 Merkle + Ed25519 offline verifier
    ├── sse/client.go              # WHATWG SSE parser, Last-Event-ID & jittered backoff
    └── mcp/bridge.go              # MCP 5.1.0 JSON-RPC 2.0 Stdio <-> Streamable HTTP bridge
```
