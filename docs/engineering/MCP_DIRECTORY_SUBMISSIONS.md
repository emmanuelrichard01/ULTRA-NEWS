# MCP Directory & Registry Submission Playbook — ULTRA-NEWS v5.0.0

> Ready-to-submit manifests, verification commands, metadata sheets, and exact Pull Request snippets for listing **ULTRA-NEWS Remote MCP Server (`v5.0.0`)** across the public MCP discovery ecosystem.
>
> **No external third-party PRs are opened automatically.** Review each block below, run the live preflight verification commands, and submit in the recommended order (Official MCP Registry & Glama first, so Glama score badges and backlinks are ready before opening Awesome list PRs).

---

## Canonical Server Metadata (Single Source of Truth)

| Field | Value |
| :--- | :--- |
| **Registry Namespace (`server.json`)** | `io.github.emmanuelrichard01/ultra-news` |
| **Display Name** | `Ultra News` |
| **Server Version** | `5.0.0` (methodology: `evidence-graph-v1`) |
| **Remote Endpoint (Streamable HTTP)** | `https://ultra-news-emc.koyeb.app/api/v1/mcp` |
| **Protocol Versions** | `2025-03-26` (primary), `2024-11-05` (backward-compatible) |
| **Authentication** | None (`readOnly: true`, public anonymous access, CORS `*`) |
| **Rate Limit & Guardrails** | `30 req/min` per IP · `64 KB` max body · max `10` JSON-RPC batch items · strict `-32602` schema validation |
| **Web Application** | `https://ultra-news.vercel.app` |
| **Methodology & Live Evals** | `https://ultra-news.vercel.app/methodology` · `https://ultra-news-emc.koyeb.app/api/v1/methodology/evals` |
| **Repository** | `https://github.com/emmanuelrichard01/ULTRA-NEWS` |
| **License** | `MIT` |
| **Local / Stdio Bridge** | `python3 tools/ultranews-mcp/ultranews_mcp.py` (zero dependencies) or `python backend/manage.py run_mcp` (self-hosted) |
| **Capabilities** | **13** read-only tools · **3** static resources · **4** parameterized resource templates · **5** prompts |
| **Short Description (91 chars, ≤100 cap)** | `Corroborated news intelligence, atomic claim verification, and source trust graph over MCP.` |
| **Tags / Keywords** | `news`, `fact-checking`, `verification`, `journalism`, `intelligence`, `osint`, `evidence-graph`, `read-only`, `streamable-http` |

### Repo Manifests Already Committed
- Root [`server.json`](../../server.json) — conforms to `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`.
- Root [`smithery.yaml`](../../smithery.yaml) — Streamable HTTP remote server config (`type: http`, zero required secrets).

---

## 0. Live Endpoint Preflight Verification (Run Before Submitting)

Every registry (`mcp-publisher`, Smithery, Glama, `awesome-remote-mcp-servers`) probes the live endpoint during review. Run these commands to verify `GET`, `OPTIONS`, `initialize`, `tools/list`, a real `tools/call`, and strict `-32602` error validation:

```bash
# 1. Discovery document (HTTP 200, version 5.0.0, readOnly: true, 13 tools)
curl -fsS https://ultra-news-emc.koyeb.app/api/v1/mcp | jq '{name, version, transport, readOnly, tools: (.tools | length), resources: (.resources | length), templates: (.resourceTemplates | length), prompts: (.prompts | length)}'

# 2. CORS preflight (HTTP 204, Access-Control-Allow-Origin: *, MCP-Protocol-Version: 2025-03-26)
curl -i -sS -X OPTIONS https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Origin: https://glama.ai" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: Content-Type, MCP-Protocol-Version"

# 3. MCP initialize handshake (protocolVersion 2025-03-26)
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"preflight","version":"1.0"}}}' | jq .

# 4. List all 13 read-only tools
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | jq '[.result.tools[].name]'

# 5. Live tool execution (get_methodology — fast, deterministic, zero LLM cost)
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_methodology","arguments":{}}}' | jq '.result.structuredContent | {methodology_version, principles: (.editorial_principles | length)}'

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

# Validate and publish root server.json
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
  > Evidence-first corroborated news intelligence, atomic claim verification, syndication collapse, and source trust graph — 13 read-only tools over Streamable HTTP (zero auth).
- **Recommended Tags:** `news`, `fact-checking`, `research`, `verification`, `intelligence`, `osint`, `read-only`
- **Suggested Test Prompt in Smithery Playground:**
  > *"Call `get_wire_briefing` and summarize today's top corroborated stories, explicitly noting independent reporting origins versus syndicated wire reprints."*

---

## 3. Glama (`https://glama.ai/mcp/servers`)

Glama indexes both open-source repositories and live remote connectors, and grades tool schemas + endpoint health (note: `punkpeye/awesome-mcp-servers` requires a Glama backlink/badge before merging PRs).

- **Submission URL:** `https://glama.ai/mcp/servers` (click **Submit Server**)
- **Repository URL:** `https://github.com/emmanuelrichard01/ULTRA-NEWS`
- **Remote Connector URL:** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
- **Transport:** `Streamable HTTP` (plus zero-dependency stdio bridge at `tools/ultranews-mcp/ultranews_mcp.py`)
- **Authentication:** None (`readOnly: true`)
- **Category:** `Research` / `Search & Data Extraction`
- **Tags:** `news`, `fact-checking`, `verification`, `journalism`, `osint`, `read-only`, `python`
- **Description:**
  > Evidence-first corroborated news intelligence and atomic claim verification MCP server (`v5.0.0`). Collapses AP/Reuters/AFP/NAN wire-copy syndication into distinct reporting origins, separates primary institutional sources from independent newsrooms, tracks immutable article revisions/corrections, and exposes 13 read-only tools, 3 resources, 4 resource templates, and 5 investigative prompts over Streamable HTTP with zero authentication.
- **After Glama Approves:** Copy the Glama listing URL (`https://glama.ai/mcp/servers/emmanuelrichard01/ULTRA-NEWS`) and score badge into `README.md` before opening the `punkpeye/awesome-mcp-servers` PR below.

---

## 4. mcp.so (`https://mcp.so`)

- **Submission URL:** `https://mcp.so/submit`
- **Server Name:** `Ultra News`
- **Server Type:** Remote Streamable HTTP & Self-Hostable Python
- **GitHub Repository:** `https://github.com/emmanuelrichard01/ULTRA-NEWS`
- **Hosted Endpoint URL:** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
- **Category:** `News & Research` / `Search`
- **Tags:** `news`, `fact-checking`, `corroboration`, `claim-verification`, `osint`, `streamable-http`, `zero-auth`
- **Short Description:**
  > Corroborated news intelligence and atomic claim verification over MCP 5.0.0 — 13 read-only tools separating original reporting from wire-copy reprints, comparing newsroom framing, tracking corrections, and scoring source reliability with zero auth required.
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
- **PR Title:** `Add Ultra News — corroborated news intelligence & atomic claim verification MCP server`
- **Exact Entry Line (add once Glama badge URL is active):**
  ```markdown
  - [emmanuelrichard01/ULTRA-NEWS](https://github.com/emmanuelrichard01/ULTRA-NEWS) 🐍 ☁️ 🏠 - Evidence-first corroborated news intelligence and atomic claim verification MCP 5.0.0 server (13 read-only tools, 3 resources, 4 templates, 5 prompts). Collapses wire-copy syndication into independent reporting origins, compares newsroom framing, tracks corrections, and exposes a public zero-auth Streamable HTTP endpoint alongside a self-hosted stdio bridge.
  ```
- **PR Description:**
  ```markdown
  ## Summary
  Adds **ULTRA-NEWS** (`v5.0.0`), an open-source (MIT) evidence-first corroborated news intelligence platform and read-only MCP server supporting both remote Streamable HTTP (`https://ultra-news-emc.koyeb.app/api/v1/mcp`, zero auth) and local/self-hosted stdio (`tools/ultranews-mcp/ultranews_mcp.py` or `python backend/manage.py run_mcp`).

  ## Capabilities
  - **13 strictly read-only tools** (`readOnlyHint: true`): `get_wire_briefing`, `search_verified_stories`, `get_story_dossier`, `check_claim_corroboration`, `list_source_trust`, `compare_newsroom_coverage`, `get_event_timeline`, `get_claim_evidence`, `get_source_profile`, `get_story_updates`, `get_regional_briefing`, `get_corrections_and_retractions`, `get_methodology`
  - **3 static resources**, **4 resource templates**, and **5 investigative prompts**
  - **Epistemic guarantees:** deterministic wire-copy syndication collapse (AP/Reuters/AFP/NAN), primary-source separation, immutable corrections ledger, and `not_seen_on_wire` abstention (never marking absence as falsehood)

  ## Checklist
  - [x] Public MIT-licensed GitHub repository (`emmanuelrichard01/ULTRA-NEWS`)
  - [x] Placed in alphabetical order under `Research`
  - [x] Glama listing submitted & backlinked in `README.md` *(update with live Glama URL before clicking Create PR)*
  - [x] Verified live MCP `initialize`, `tools/list`, and `tools/call` on protocol `2025-03-26`
  ```

### 5B. `punkpeye/awesome-remote-mcp-servers`

- **Target Repo:** `https://github.com/punkpeye/awesome-remote-mcp-servers`
- **Target File:** `README.md`
- **Target Section:** `### 🔎 <a name="search--data-extraction"></a>Search & Data Extraction` (or `### 🔬 <a name="science--research"></a>Science & Research`, alphabetical under `U` for `Ultra News`)
- **PR Title:** `Add Ultra News remote MCP server (zero-auth Streamable HTTP)`
- **Exact Entry Line:**
  ```markdown
  - [Ultra News](https://ultra-news.vercel.app) `https://ultra-news-emc.koyeb.app/api/v1/mcp`
    🔓 - Evidence-first corroborated news intelligence and atomic claim verification (13 read-only tools, 3 resources, 4 templates, 5 prompts). Separates original reporting from AP/Reuters/AFP wire reprints, compares newsroom framing, and tracks publisher corrections.
  ```
- **PR Description:**
  ```markdown
  ## Summary
  Adds **Ultra News** (`https://ultra-news-emc.koyeb.app/api/v1/mcp`), a public, zero-auth (`🔓`), strictly read-only remote Streamable HTTP MCP 5.0.0 server.

  ## Live Handshake Proof
  - `GET https://ultra-news-emc.koyeb.app/api/v1/mcp` returns discovery JSON (`version: "5.0.0"`, `protocolVersions: ["2025-03-26", "2024-11-05"]`, `readOnly: true`)
  - `POST https://ultra-news-emc.koyeb.app/api/v1/mcp` answers JSON-RPC 2.0 `initialize`, `tools/list` (13 tools), `resources/list` (3 resources), `resources/templates/list` (4 templates), and `prompts/list` (5 prompts)
  - Source repository & open methodology: https://github.com/emmanuelrichard01/ULTRA-NEWS · https://ultra-news.vercel.app/methodology
  ```

### 5C. `appcypher/awesome-mcp-servers`

- **Target Repo:** `https://github.com/appcypher/awesome-mcp-servers`
- **Target File:** `README.md`
- **Target Section:** `## 🧬 <a name="research-data"></a>Research & Data` (alphabetical under `U`)
- **PR Title:** `Add Ultra News to Research & Data`
- **Exact Entry Line:**
  ```markdown
  - <img src="https://ultra-news.vercel.app/icon.svg" height="14"/> [Ultra News](https://github.com/emmanuelrichard01/ULTRA-NEWS) - Evidence-first corroborated news intelligence, atomic claim verification, syndication collapse, dual timelines, and source trust profiles via Streamable HTTP MCP 5.0.0 (13 read-only tools, zero auth) or local stdio
  ```
- **PR Description:**
  ```markdown
  ## Summary
  Adds **Ultra News** under **Research & Data**.

  - **Repository:** https://github.com/emmanuelrichard01/ULTRA-NEWS
  - **Live Zero-Auth Remote MCP (`2025-03-26` Streamable HTTP):** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
  - **Capabilities:** 13 read-only tools for corroborated wire briefings, semantic story search, atomic claim verification, newsroom framing comparison, dual event/publication timelines, corrections ledger, and multidimensional source trust profiles.
  ```

---

## 6. Post-Listing Maintenance Checklist

- Keep [`server.json`](../../server.json), [`smithery.yaml`](../../smithery.yaml), and `SERVER_INFO["version"]` in [`backend/core/mcp.py`](../../backend/core/mcp.py) synchronized on every MCP contract release (bump SemVer cleanly — never publish `"latest"` or version ranges to the official MCP Registry).
- Run `python manage.py run_evals --strict` before any release to ensure strict `-32602` boundary validation and all 13/13 editorial & security gates stay green.
- Once Glama indexes the repository, add the Glama score badge to `README.md` to satisfy `punkpeye/awesome-mcp-servers`'s backlink requirement.
