# MCP Directory & Registry Submission Playbook — ULTRA-NEWS v5.1.0

> Ready-to-submit manifests, verification commands, metadata sheets, and exact Pull Request snippets for listing **ULTRA-NEWS Remote MCP Server (`v5.1.0`)** across the public MCP discovery ecosystem.
>
> **No external third-party PRs are opened automatically.** Review each block below, run the live preflight verification commands, and submit in the recommended order (Official MCP Registry & Glama first, so Glama score badges and backlinks are ready before opening Awesome list PRs).

---

## Canonical Server Metadata (Single Source of Truth)

| Field | Value |
| :--- | :--- |
| **Registry Namespace (`server.json`)** | `io.github.emmanuelrichard01/ultra-news` |
| **Display Name** | `Ultra News` |
| **Server Version** | `5.1.0` (methodology: `evidence-graph-v1` · `subjective-logic-abf-cbf-v1` · `ultranews-receipt-v1`) |
| **Remote Endpoint (Streamable HTTP)** | `https://ultra-news-emc.koyeb.app/api/v1/mcp` |
| **MCP Server Card & RFC 9727 Catalog** | `https://ultra-news-emc.koyeb.app/api/v1/.well-known/mcp/server-card.json` · `https://ultra-news-emc.koyeb.app/api/v1/.well-known/api-catalog` |
| **Ed25519 Receipt Issuer JWKS** | `https://ultra-news-emc.koyeb.app/api/v1/.well-known/ultranews-issuer.json` |
| **Protocol Versions** | `2026-07-28` (primary), `2025-11-25`, `2025-03-26`, `2024-11-05` |
| **Authentication** | None (`readOnly: true`, public anonymous access, CORS `*`) |
| **Rate Limit & Guardrails** | `30 req/min` per IP · `64 KB` max body · max `10` JSON-RPC batch items · strict `-32602` schema validation |
| **Web Application** | `https://ultra-news.vercel.app` |
| **Methodology, Track Record & Live Evals** | `https://ultra-news.vercel.app/methodology` · `https://ultra-news.vercel.app/track-record` · `https://ultra-news-emc.koyeb.app/api/v1/methodology/evals` |
| **Repository** | `https://github.com/emmanuelrichard01/ULTRA-NEWS` |
| **License** | `MIT` |
| **Local / Stdio Bridges** | Zero-dep Go single binary (`go/wirectl`: `wirectl mcp-stdio --endpoint https://ultra-news-emc.koyeb.app/api/v1/mcp`), zero-dep Python (`python3 tools/ultranews-mcp/ultranews_mcp.py`), or self-hosted (`python backend/manage.py run_mcp`) |
| **Capabilities** | **17** read-only tools · **5** static resources · **6** parameterized resource templates · **5** prompts |
| **Short Description (94 chars, <=100 cap)** | `Epistemic news verification, Subjective Logic, Ed25519 receipts, and source trust over MCP.` |
| **Tags / Keywords** | `news`, `fact-checking`, `verification`, `journalism`, `intelligence`, `osint`, `evidence-graph`, `cryptographic-receipts`, `read-only`, `streamable-http` |

### Repo Manifests Already Committed
- Root [`server.json`](../../server.json) — conforms to `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json` (`v5.1.0`, 17 tools, 5 resources, 6 templates, 5 prompts).
- Root [`smithery.yaml`](../../smithery.yaml) — Streamable HTTP remote server config (`type: http`, zero required secrets).

---

## 0. Live Endpoint Preflight Verification (Run Before Submitting)

Every registry (`mcp-publisher`, Smithery, Glama, `awesome-remote-mcp-servers`) probes the live endpoint during review. Run these commands to verify `GET`, `OPTIONS`, `initialize`, `tools/list`, a real `tools/call`, and strict `-32602` error validation:

```bash
# 1. Discovery document (HTTP 200, version 5.1.0, readOnly: true, 17 tools, 5 resources, 6 templates, 5 prompts)
curl -fsS https://ultra-news-emc.koyeb.app/api/v1/mcp \
  | jq '{name, version, protocolVersions, transport, readOnly, tools: (.tools | length), resources: (.resources | length), templates: (.resourceTemplates | length), prompts: (.prompts | length)}'

# 2. CORS preflight (HTTP 204, Access-Control-Allow-Origin: *, MCP-Protocol-Version: 2026-07-28)
curl -i -sS -X OPTIONS https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Origin: https://glama.ai" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: Content-Type, MCP-Protocol-Version"

# 3. MCP initialize handshake (protocolVersion 2026-07-28)
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28","capabilities":{},"clientInfo":{"name":"preflight","version":"1.0"}}}' | jq .

# 4. List all 17 read-only tools
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | jq '[.result.tools[].name]'

# 5. Live tool execution (get_wire_track_record — fast, deterministic, zero LLM cost)
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_wire_track_record","arguments":{"days":30}}}' \
  | jq '.result.structuredContent | {window_days, funnel}'

# 6. Strict boundary validation check (must return JSON-RPC error -32602)
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_regional_briefing","arguments":{"region":"mars"}}}' | jq '.error'
```

---

## 1. Official MCP Registry (`registry.modelcontextprotocol.io`)

Publishing to the official MCP Registry automatically feeds downstream aggregators (Glama, GitHub MCP Registry, mcpnav, and IDE marketplaces).

```bash
# Install mcp-publisher (macOS / Linux)
brew install mcp-publisher
# or download a release binary from https://github.com/modelcontextprotocol/registry/releases

# Authenticate via GitHub OAuth to verify the `io.github.emmanuelrichard01/*` namespace
mcp-publisher login github

# Validate and publish root server.json (v5.1.0)
mcp-publisher publish
```

Verify after publishing:
```bash
curl -fsS "https://registry.modelcontextprotocol.io/v0/servers?search=ultra-news" | jq .
```

---

## 2. Smithery (`https://smithery.ai/new`)

Smithery detects root [`smithery.yaml`](../../smithery.yaml) and supports direct remote Streamable HTTP URLs.

- **Submission URL:** `https://smithery.ai/new`
- **Connection Mode:** Remote Server (Streamable HTTP)
- **Endpoint URL:** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
- **GitHub Repository:** `https://github.com/emmanuelrichard01/ULTRA-NEWS`
- **Authentication:** None (public read-only)
- **Display Name:** `Ultra News`
- **Summary (1-liner):**
  > Epistemic corroborated news intelligence across 261 global feeds (19 languages, 64 jurisdictions) — Subjective Logic `(b, d, u, K)`, Cascade DAGs, offline Ed25519 receipts, and 17 read-only tools over Streamable HTTP (zero auth).
- **Recommended Tags:** `news`, `fact-checking`, `research`, `verification`, `intelligence`, `osint`, `read-only`
- **Suggested Test Prompt in Smithery Playground:**
  > *"Call `get_wire_briefing` and summarize today's top corroborated stories, explicitly reporting independent reporting origins versus collapsed wire reprints and each story's Subjective Logic `(b, d, u, K)` score."*

---

## 3. Glama (`https://glama.ai/mcp/servers`)

Glama indexes both open-source repositories and live remote connectors, and grades tool schemas + endpoint health (note: `punkpeye/awesome-mcp-servers` requires a Glama backlink/badge before merging PRs).

- **Submission URL:** `https://glama.ai/mcp/servers` (click **Submit Server**)
- **Repository URL:** `https://github.com/emmanuelrichard01/ULTRA-NEWS`
- **Remote Connector URL:** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
- **Transport:** `Streamable HTTP` (plus zero-dependency Go `wirectl mcp-stdio` and Python `tools/ultranews-mcp/ultranews_mcp.py` stdio bridges)
- **Authentication:** None (`readOnly: true`)
- **Category:** `Research` / `Search & Data Extraction`
- **Tags:** `news`, `fact-checking`, `verification`, `journalism`, `osint`, `read-only`, `python`, `rust`, `go`
- **Description:**
  > Epistemic corroborated news intelligence and atomic claim verification MCP server (`v5.1.0`, protocol `2026-07-28`) monitoring 261 global newsroom and primary institutional feeds across 64 jurisdictions and 19 languages. Collapses syndicated wire reprints and corporate-parent echoes via Directed Cascade DAGs, scores evidence with Hierarchical Subjective Logic `(b, d, u, K)`, emits offline-verifiable Ed25519 + RFC 9162 Merkle receipts (`ultranews-receipt-v1`), and exposes 17 read-only tools, 5 static resources, 6 resource templates, and 5 investigative prompts over Streamable HTTP with zero authentication.
- **After Glama Approves:** Copy the Glama listing URL (`https://glama.ai/mcp/servers/emmanuelrichard01/ULTRA-NEWS`) and score badge into `README.md` before opening the `punkpeye/awesome-mcp-servers` PR below.

---

## 4. mcp.so (`https://mcp.so`)

- **Submission URL:** `https://mcp.so/submit`
- **Server Name:** `Ultra News`
- **Server Type:** Remote Streamable HTTP & Self-Hostable Python/Go
- **GitHub Repository:** `https://github.com/emmanuelrichard01/ULTRA-NEWS`
- **Hosted Endpoint URL:** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
- **Category:** `News & Research` / `Search`
- **Tags:** `news`, `fact-checking`, `corroboration`, `claim-verification`, `osint`, `streamable-http`, `zero-auth`
- **Short Description:**
  > Epistemic news intelligence & atomic claim verification over MCP 5.1.0 — 17 read-only tools with Subjective Logic `(b, d, u, K)`, Cascade DAGs, length-guarded framing JSD, Track Record stats, and Ed25519 + RFC 9162 receipts (zero auth).
- **Client Config Snippet (paste in setup box):**
  ```json
  {
    "mcpServers": {
      "ultra-news": {
        "url": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
      }
    }
  }
  ```

---

## 5. Awesome MCP Servers Pull Requests (Ready-to-Submit Snippets)

> **Important per upstream `CONTRIBUTING.md`:**
> - `punkpeye/awesome-mcp-servers` covers open-source self-hostable / hybrid servers AND requires a Glama backlink/badge in the project's `README.md`.
> - `punkpeye/awesome-remote-mcp-servers` is the dedicated companion list for hosted remote Streamable HTTP URLs (no install required).
> - `appcypher/awesome-mcp-servers` maintains a categorized list with inline icons under `## 🧬 Research & Data` or `## 🔍 Search & Web`.

### 5A. `punkpeye/awesome-mcp-servers`

- **Target Repo:** `https://github.com/punkpeye/awesome-mcp-servers`
- **Target File:** `README.md`
- **Target Section:** `### 🔬 <a name="research"></a>Research` (alphabetical under `E` for `emmanuelrichard01/ULTRA-NEWS`, or `### 🔎 <a name="search"></a>Search & Data Extraction`)
- **PR Title:** `Add Ultra News — epistemic news verification & cryptographic provenance MCP 5.1.0 server`
- **Exact Entry Line (add once Glama badge URL is active):**
  ```markdown
  - [emmanuelrichard01/ULTRA-NEWS](https://github.com/emmanuelrichard01/ULTRA-NEWS) 🐍 ☁️ 🏠 - Epistemic corroborated news intelligence, atomic claim verification, and cryptographic receipt MCP 5.1.0 server (17 read-only tools, 5 resources, 6 templates, 5 prompts). Collapses wire syndication via Cascade DAGs, scores consensus via Subjective Logic `(b, d, u, K)`, emits offline-verifiable Ed25519 + RFC 9162 receipts, and serves zero-auth Streamable HTTP plus Go/Python stdio bridges.
  ```
- **PR Description:**
  ```markdown
  ## Summary
  Adds **ULTRA-NEWS** (`v5.1.0`), an open-source (MIT) epistemic corroborated news intelligence platform and strictly read-only MCP server supporting both remote Streamable HTTP (`https://ultra-news-emc.koyeb.app/api/v1/mcp`, zero auth) and zero-dependency local stdio bridges (`go/wirectl` or `tools/ultranews-mcp/ultranews_mcp.py`).

  ## Capabilities
  - **17 strictly read-only tools** (`readOnlyHint: true`): `get_wire_briefing`, `search_verified_stories`, `get_story_dossier`, `check_claim_corroboration`, `list_source_trust`, `compare_newsroom_coverage`, `get_event_timeline`, `get_claim_evidence`, `get_source_profile`, `get_story_updates`, `get_regional_briefing`, `get_corrections_and_retractions`, `get_methodology`, `get_story_trajectory`, `get_wire_track_record`, `get_story_cascade_and_framing`, `get_verification_receipt`
  - **5 static resources**, **6 resource templates**, and **5 investigative prompts**
  - **Epistemic & cryptographic guarantees:** Directed Cascade DAG wire collapse, Hierarchical Subjective Logic `(b, d, u, K)` immune to Zadeh's paradox, length-guarded framing JSD, `not_seen_on_wire` abstention, and offline-verifiable Ed25519 + RFC 9162 Merkle receipts (`ultranews-receipt-v1`)

  ## Checklist
  - [x] Public MIT-licensed GitHub repository (`emmanuelrichard01/ULTRA-NEWS`)
  - [x] Placed in alphabetical order under `Research`
  - [x] Glama listing submitted & backlinked in `README.md` *(update with live Glama URL before clicking Create PR)*
  - [x] Verified live MCP `initialize`, `tools/list`, and `tools/call` on protocol `2026-07-28`
  ```

### 5B. `punkpeye/awesome-remote-mcp-servers`

- **Target Repo:** `https://github.com/punkpeye/awesome-remote-mcp-servers`
- **Target File:** `README.md`
- **Target Section:** `### 🔎 <a name="search--data-extraction"></a>Search & Data Extraction` (or `### 🔬 <a name="science--research"></a>Science & Research`, alphabetical under `U` for `Ultra News`)
- **PR Title:** `Add Ultra News remote MCP 5.1.0 server (zero-auth Streamable HTTP)`
- **Exact Entry Line:**
  ```markdown
  - [Ultra News](https://ultra-news.vercel.app) `https://ultra-news-emc.koyeb.app/api/v1/mcp`
    🔓 - Epistemic corroborated news intelligence, Subjective Logic `(b, d, u, K)` verification, Cascade DAGs, and offline-verifiable Ed25519 + RFC 9162 receipts across 261 global feeds in 19 languages (17 read-only tools, 5 static resources, 6 templates, 5 prompts).
  ```
- **PR Description:**
  ```markdown
  ## Summary
  Adds **Ultra News** (`https://ultra-news-emc.koyeb.app/api/v1/mcp`), a public, zero-auth (`🔓`), strictly read-only remote Streamable HTTP MCP 5.1.0 server.

  ## Live Handshake Proof
  - `GET https://ultra-news-emc.koyeb.app/api/v1/mcp` returns discovery JSON (`version: "5.1.0"`, `protocolVersions: ["2026-07-28", "2025-11-25", "2025-03-26", "2024-11-05"]`, `readOnly: true`)
  - `POST https://ultra-news-emc.koyeb.app/api/v1/mcp` answers JSON-RPC 2.0 `initialize`, `tools/list` (17 tools), `resources/list` (5 static resources), `resources/templates/list` (6 templates), and `prompts/list` (5 prompts)
  - Source repository & open methodology: https://github.com/emmanuelrichard01/ULTRA-NEWS · https://ultra-news.vercel.app/methodology
  ```

### 5C. `appcypher/awesome-mcp-servers`

- **Target Repo:** `https://github.com/appcypher/awesome-mcp-servers`
- **Target File:** `README.md`
- **Target Section:** `## 🧬 <a name="research-data"></a>Research & Data` (alphabetical under `U`)
- **PR Title:** `Add Ultra News to Research & Data`
- **Exact Entry Line:**
  ```markdown
  - <img src="https://ultra-news.vercel.app/icon.svg" height="14"/> [Ultra News](https://github.com/emmanuelrichard01/ULTRA-NEWS) - Epistemic corroborated news intelligence, atomic claim verification, Cascade DAG wire collapse, Subjective Logic `(b, d, u, K)`, and offline Ed25519 receipts via Streamable HTTP MCP 5.1.0 (17 read-only tools, zero auth) or Go/Python stdio bridges
  ```
- **PR Description:**
  ```markdown
  ## Summary
  Adds **Ultra News** under **Research & Data**.

  - **Repository:** https://github.com/emmanuelrichard01/ULTRA-NEWS
  - **Live Zero-Auth Remote MCP (`2026-07-28` Streamable HTTP):** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
  - **Capabilities:** 17 read-only tools for corroborated wire briefings, semantic story search, atomic claim verification, Subjective Logic `(b, d, u, K)` & Cascade DAG lineage, length-guarded framing comparison, Public Track Record metrics, corrections ledger, and signed Ed25519 + RFC 9162 verification receipts.
  ```

---

## 6. Post-Listing Maintenance Checklist

- Keep [`server.json`](../../server.json), [`smithery.yaml`](../../smithery.yaml), and `SERVER_INFO["version"]` in [`backend/core/mcp.py`](../../backend/core/mcp.py) synchronized on every MCP contract release (bump SemVer cleanly — never publish `"latest"` or version ranges to the official MCP Registry).
- Run `python manage.py run_evals --strict` before any release to ensure strict `-32602` boundary validation and all 13/13 editorial & security gates stay green.
- Once Glama indexes the repository, add the Glama score badge to `README.md` to satisfy `punkpeye/awesome-mcp-servers`'s backlink requirement.
