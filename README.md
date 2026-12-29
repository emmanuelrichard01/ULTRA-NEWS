# ULTRA-NEWS — Evidence-First Corroborated News Intelligence Platform & Remote MCP 5.0.0 Server

> **Stories, not articles — verified across independent reporting origins, stripped of syndicated wire-copy echo chambers, decomposed into atomic claims, and queryable live by both humans and AI agents over Streamable HTTP MCP 5.0.0.**

[![Live App](https://img.shields.io/badge/live-ultra--news.vercel.app-0f766e.svg)](https://ultra-news.vercel.app)
[![Remote MCP 5.0.0](https://img.shields.io/badge/MCP_5.0.0-Streamable_HTTP_Zero--Auth-1d4ed8.svg)](https://ultra-news-emc.koyeb.app/api/v1/mcp)
[![Eval Gates](https://img.shields.io/badge/eval_gates-13%2F13_strict-0f766e.svg)](https://ultra-news-emc.koyeb.app/api/v1/methodology/evals)
[![Clustering F1](https://img.shields.io/badge/clustering_F1-0.909_(0%25_FMR)-15803d.svg)](docs/engineering/two-stage-news-clustering.md)
[![Python](https://img.shields.io/badge/python-3.11-blue.svg)](backend/requirements.txt)
[![Next.js](https://img.shields.io/badge/next.js-16_App_Router-black.svg)](frontend/package.json)
[![PostgreSQL](https://img.shields.io/badge/postgres-16_+_pgvector-336791.svg)](backend/core/models.py)
[![License: MIT](https://img.shields.io/badge/license-MIT-gray.svg)](#license)

---

## Why ULTRA-NEWS Exists

Modern news feeds and AI news assistants break on three compounding failures:

1. **Syndication echo chambers:** Ten newspapers reprinting identical AP, Reuters, AFP, or NAN wire copy look like ten independent confirmations unless syndication lineage is collapsed before counting.
2. **Official-statement inflation:** When a government ministry or corporate press desk issues a claim and four newsrooms quote it, standard aggregators treat the echo as corroborated fact instead of a single interested-party assertion.
3. **Ungrounded AI chat:** Generic RAG over raw articles blends single-source rumors with multi-newsroom reporting, lets one viral event crowd out context, and hallucinates verdicts when an event is absent from its index.

**ULTRA-NEWS** fixes all three deterministically in PostgreSQL 16 + `pgvector`: articles are grouped via two-stage event verification into `Story` clusters, syndicated wire copies are collapsed into single reporting origins (`independence_group_id`), claims are evaluated atomically (`StoryClaim` + `ClaimEvidence`) with strict sensitive-claim restraint, material article edits and corrections are archived immutably (`ArticleVersion`), and absence from monitored feeds is always surfaced transparently as `not_seen_on_wire` — never `"false"`.

### Live Production Endpoints

| Surface | Live URL | Notes |
| :--- | :--- | :--- |
| **Web Application (Vercel)** | [ultra-news.vercel.app](https://ultra-news.vercel.app) | Next.js 16 App Router ISR · Liquid Glass broadsheet UI |
| **Backend API (Koyeb)** | [ultra-news-emc.koyeb.app/api/v1/docs](https://ultra-news-emc.koyeb.app/api/v1/docs) | Django Ninja OpenAPI · REST + Wire Room v2 SSE |
| **Remote MCP 5.0.0 (Streamable HTTP)** | `https://ultra-news-emc.koyeb.app/api/v1/mcp` | Read-only · Zero auth · 13 tools, 3 resources, 4 templates, 5 prompts |
| **Broadcast Audio CDN (Cloudflare R2)** | `https://ultra-news-audio.emma-moghalu.workers.dev` | `-16 LUFS` chaptered MP3 · HTTP 206 seeking · Podcast RSS |
| **Live Public Eval Scorecard** | [api/v1/methodology/evals](https://ultra-news-emc.koyeb.app/api/v1/methodology/evals) | Real-time JSON output of `manage.py run_evals` (13/13 gates) |
| **Agent Discovery & Feeds** | [`/llms.txt`](https://ultra-news.vercel.app/llms.txt) · [Watchlist RSS](https://ultra-news-emc.koyeb.app/api/v1/feeds/watch.xml?q=Nigeria&min_sources=2&original_only=1) · [Podcast RSS](https://ultra-news-emc.koyeb.app/api/v1/feeds/briefing-audio.xml) | Zero-auth XML & Markdown discovery |

---

## Measured Systems & ML Proof

| Dimension | Baseline (V3) | V5 Production (Measured) | How to Reproduce |
| :--- | :--- | :--- | :--- |
| **Event Clustering (62-pair eval)** | F1 `0.609` · Precision `0.875` · FMR `6.2%` | **F1 `0.909` · Precision `1.000` · FMR `0.0%`** | `make eval` (CI-enforced gate) |
| **Editorial & Security Gates** | Manual spot checks | **`13/13` passing (`0.0%` false corroboration)** | `python manage.py run_evals --strict` |
| **Syndication & Origin Collapse** | All domains counted equally | Collapses **AP/Reuters/AFP/NAN/Bloomberg** datelines + shingle containment `>= 0.45` | [`core/syndication.py`](backend/core/syndication.py) |
| **Primary-Source Separation** | `0` primary feeds | **56 monitored feeds (11 Tier-0 primary):** Fed, SEC, ECB, BoE, UK Gov, BIS, WHO, DeepMind, Hugging Face, OpenAI, Anthropic | [`core/source_registry.py`](backend/core/source_registry.py) |
| **AI Agent Access (MCP 5.0.0)** | None | **Streamable HTTP** (`/api/v1/mcp`) + stdio bridge · **13 tools**, **3 resources**, **4 templates**, **5 prompts** | [`backend/core/mcp.py`](backend/core/mcp.py) · [`server.json`](server.json) |
| **Studio Broadcast Audio** | Browser speech only | **Gemini 3.8 Flash TTS → Kokoro-82M ONNX** failover → FFmpeg `-16 LUFS` → Cloudflare R2 | [`core/services/briefing_audio.py`](backend/core/services/briefing_audio.py) |
| **Production Test & Ops Rigor** | 180 tests · `locmem` split-brain | **`314+` Postgres+pgvector pytest tests** (zero-network guard) · `CorpusState` + `BriefingSnapshot` · **`$0/mo`** | `make test` · [Postmortem](docs/engineering/zero-dollar-ai-pipeline-postmortem.md) |

---

## Live Production Surfaces

| Route | Surface | What It Delivers |
| :--- | :--- | :--- |
| [`/`](https://ultra-news.vercel.app/) | **The Wire** | Front-page broadsheet bento, `WirePulseStrip` (live audio status, corroboration mix, registry uptime, inline claim check), `BeatActivityStrip` (7-day sparklines across 9 beats), confirmed-vs-unconfirmed split, and topic browser. |
| `/story/[slug]` | **Story Verification Dossier** | 3-lens interactive pure-SVG `EvidenceConstellation` (*Coverage Lineage* Bézier origin flow, *Global Reach* coverage map, *Claim × Newsroom Stance Matrix*), dual-series `CoverageCadence` pickup curve, atomic `ClaimLedger`, `FramingMatrix` with interactive Keyword Lens, studio Kokoro-82M/Gemini chaptered audio player, dual event/publication timeline, corrections log, and Markdown/JSON export. |
| [`/record`](https://ultra-news.vercel.app/record) | **The Record** | Corroboration-weighted archive (`independent_count` desc) with `EditionIntelligenceHeader` Corroboration Depth Distribution, aggregate Originality Index, and Beat Share breakdown. |
| [`/developing`](https://ultra-news.vercel.app/developing) | **Developing** | 12-hour velocity-ranked feed (`momentum_outlets`) paired with a log-scaled **Momentum Scatter / Velocity Radar** and **Crossing Watch** tracking 2-outlet stories nearing The Record (`3+`). |
| [`/verify`](https://ultra-news.vercel.app/verify) | **Claim Verification Workbench** | Atomic verification workbench decomposing compound headlines into sub-claims with an SVG Evidence Balance Gauge, 3 qualitative Dimension Cards (`evidence_strength`, `freshness`, `coverage_completeness`), `?q=` shareable links, recent check history, and Markdown/JSON export. |
| [`/briefing`](https://ultra-news.vercel.app/briefing) | **The Briefing** | Hourly global + 7 regional corroborated digests (`africa`, `nigeria`, `europe`, `americas`, `asia`, `middle-east`, `oceania`), `BriefingVisualSummary` originality/beat/chapter index, synced chaptered studio audio player, and edition diffs (`+ NEW`, `▲ +N outlets`, `− rotated out`). |
| [`/sources/[domain]`](https://ultra-news.vercel.app/rss) | **Publisher Transparency Profiles** | Individual newsroom profiles (`/sources/bbci.co.uk`, etc.) plus `/rss` directory showing parent organization, region, `articles_broken_first`, `corroboration_rate`, `original_reporting_rate`, captured corrections, topic beats, and separated feed health. |
| [`/corrections`](https://ultra-news.vercel.app/corrections) | **Corrections & Retractions Ledger** | Immutable, filterable public archive (`correction`, `retraction`, `title_update`, `material_edit`) preserving prior headlines and editor notes rather than silently overwriting them. |
| [`/methodology`](https://ultra-news.vercel.app/methodology) | **Methodology & Live Eval Scorecard** | Open epistemic spec (`evidence-graph-v1`), status & sensitive-claim rules, known corpus limits, and live **13/13** public evaluation scorecard hydrated from `GET /api/v1/methodology/evals`. |
| `/admin/editorial` | **Editorial Review Console** | `noindex` protected console (`X-Admin-Key` constant-time session auth) for cluster split/merge, manual brief re-synthesis, source identity overrides, and live rolling audit trail (`GET /api/v1/admin/editorial/audit`). |

---

## The Wire Room v2 (Ask AI Investigative Desk)

Accessible from any page via `Cmd/Ctrl + K` or scoped to an individual story dossier, **The Wire Room v2** (`POST /api/v1/ask`) turns raw RAG into an inspectable investigative workflow:

- **4 Analytical Research Modes:**
  - **`Brief`** (`synthesize`) — Grounded multi-outlet wire synthesis with explicit corroboration weighting.
  - **`Fact-Check`** (`verify`) — Runs `verify_claim_atomic()` over retrieved clusters and emits an **inline Atomic Claim Verdict Card** (status, evidence strength, syndication warnings, sub-claim rows) above the streamed analysis.
  - **`Framing`** (`framing`) — Side-by-side newsroom word-choice, emphasis, and slant audit across independent publishers.
  - **`Timeline`** (`timeline`) — Chronological separation of real-world event sequence versus newsroom filing cadence.
- **Corroboration Threshold Floor:** Real-time composer toggle (`Any wire` `1+` · `2+ Confirmed` · `3+ Record`) restricting retrieval before synthesis.
- **Live SSE Pipeline Telemetry:** Streams real pipeline stages (`parse` → `retrieve` → `audit` → `verify` → `synthesize`), an **Evidence Audit provenance bar** (`original_origins` vs `wire_reprints` collapsed + regional reach), clickable `[n]` citations with hover previews, deterministic zero-hallucination follow-up chips (5-turn thread), and plain abstention when the wire does not yet cover a topic.
- **Keyless Extractive Mode:** Runs completely without an LLM key (or degrades gracefully on provider outage) by returning structured extractive digests directly from retrieved clusters.

---

## Remote MCP 5.0.0 Server Quickstart

ULTRA-NEWS hosts a public, **zero-authentication, strictly read-only** Model Context Protocol server (`v5.0.0`, Streamable HTTP `2025-03-26` & `2024-11-05`) at:

```text
https://ultra-news-emc.koyeb.app/api/v1/mcp
```

Registry & directory descriptors live in root [`server.json`](server.json), [`smithery.yaml`](smithery.yaml), and [`docs/engineering/MCP_DIRECTORY_SUBMISSIONS.md`](docs/engineering/MCP_DIRECTORY_SUBMISSIONS.md).

### Live MCP 5.0.0 Capabilities (`backend/core/mcp.py`)

**13 Read-Only Tools** (all annotated `readOnlyHint: true`, `idempotentHint: true`, strict JSON-RPC `-32602` validation):

| Tool | Purpose |
| :--- | :--- |
| `get_wire_briefing` | Today's corroborated Wire Room Briefing (`2+` independent newsrooms) with origin/reprint split, coverage health, changes since prior snapshot, and developing watch list (`region`, `topic`, `hours`). |
| `search_verified_stories` | Hybrid semantic + structured search across the corroborated story graph (`query`, `topic`, `region`, `min_independent`, `hours`, `from`, `to`, `include_wire_reprints`, `limit`, `offset`). |
| `get_story_dossier` | Complete verification dossier by `slug`: consensus lead, atomic claims, newsroom comparison, dual timeline, discrepancies, open questions, corrections, and contributing articles. |
| `check_claim_corroboration` | Decomposes and verifies a `claim` across independent reporting origins; returns legacy status (`corroborated`, `developing`, `single_source_unconfirmed`, `not_seen_on_wire`), expanded status, atomic `sub_claims`, strength, and syndication warnings. |
| `list_source_trust` | Lists monitored newsrooms and Tier-0 primary institutions with separated ingestion health and Trust Graph metrics (`source_type`, `region`, `include_unhealthy`, `limit`). |
| `compare_newsroom_coverage` | Compares agreed facts, material disagreements vs editorial emphasis, primary sources, and syndication lineage for a story `slug` (optional `outlets` filter). |
| `get_event_timeline` | Returns separated Event Timeline (when developments happened) and Publication/Update Timeline (when newsrooms filed or revised), plus captured corrections for a `slug`. |
| `get_claim_evidence` | Returns atomic claims for a story `slug` (optional `claim_id`) with traceable per-article evidence spans, `stance`, `directness`, `evidence_class`, and `independence_group_id`. |
| `get_source_profile` | Multidimensional publisher profile by `domain` (e.g., `bbci.co.uk`) or source name: parent org, region, historical corroboration/originality rates, corrections, and feed health. |
| `get_story_updates` | Material changes on a story `slug` since an ISO-8601 `since` timestamp (new independent reports, primary documents, headline edits, corrections, wire pickups). |
| `get_regional_briefing` | Corroborated regional/country briefing (`region`: `global`, `africa`, `nigeria`, `europe`, `americas`, `asia`, `middle-east`, `oceania`; optional `topic`, `hours`). |
| `get_corrections_and_retractions` | Captured article corrections, retractions, headline updates, and material edits across the wire or filtered by `story_slug` and `reason`. |
| `get_methodology` | Machine-readable epistemic specification (`evidence-graph-v1`), claim status rules, independence policy, sensitive-claim caps, and known limitations. |

- **3 Static Resources:** `ultranews://briefing/latest`, `ultranews://sources/trust`, `ultranews://methodology/current`
- **4 Resource Templates:** `ultranews://stories/{slug}/dossier`, `ultranews://stories/{slug}/comparison`, `ultranews://stories/{slug}/timeline`, `ultranews://sources/{domain}/profile`
- **5 Prompts:** `global_wire_briefing`, `compare_newsrooms`, `investigate_claim`, `nigeria_west_africa_briefing`, `story_changes_since_yesterday`

### Client Configurations (Copy-Paste)

#### Claude Desktop

Connect directly via **Settings → Connectors → Add custom connector** with URL `https://ultra-news-emc.koyeb.app/api/v1/mcp`, or add the zero-dependency stdio bridge to `claude_desktop_config.json` (no Postgres or Django required locally):

```json
{
  "mcpServers": {
    "ultra-news": {
      "command": "python3",
      "args": ["/path/to/ULTRA-NEWS/tools/ultranews-mcp/ultranews_mcp.py"],
      "env": {
        "ULTRANEWS_MCP_URL": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
      }
    }
  }
}
```

#### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "ultra-news": {
      "url": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
    }
  }
}
```

#### Windsurf (`~/.codeium/windsurf/mcp_config.json`)

```json
{
  "mcpServers": {
    "ultra-news": {
      "serverUrl": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
    }
  }
}
```

#### Claude Code CLI

```bash
claude mcp add --transport http ultra-news https://ultra-news-emc.koyeb.app/api/v1/mcp
```

#### Self-Hosted Local Stdio (Direct Database)

```json
{
  "mcpServers": {
    "ultra-news": {
      "command": "python",
      "args": ["backend/manage.py", "run_mcp"],
      "env": {
        "DATABASE_URL": "postgresql://postgres:postgres@localhost:5432/ultranews",
        "SECRET_KEY": "your-secret-key"
      }
    }
  }
}
```

#### Verify Live MCP Over `curl` (JSON-RPC 2.0)

```bash
# 1. Inspect capabilities & all 13 tools
curl -fsS https://ultra-news-emc.koyeb.app/api/v1/mcp | jq '{name, version, readOnly, tools: (.tools | length)}'

# 2. Initialize MCP 2025-03-26 session
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl-check","version":"1.0"}}}' | jq .

# 3. Call check_claim_corroboration live
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"check_claim_corroboration","arguments":{"claim":"Federal Reserve holds interest rates steady"}}}' | jq '.result.structuredContent | {verdict, expanded_status, evidence_strength, note}'
```

---

## Architecture & CI Quality Gates

Full system design, ER diagrams, SSE sequence flows, and security boundaries are documented in **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)**.

```mermaid
flowchart TD
    ING["Ingestion (56 Feeds, SSRF Guard, ETag 304, Trafilatura, nh3, ArticleVersion)"]
    CLU["Two-Stage Clustering (bge-small-en-v1.5 384d + pgvector HNSW + Stage-2 Verifier)"]
    EVID["Evidence Graph v5 (Syndication Collapse, StoryClaim + ClaimEvidence, Trust Graph)"]
    AUDIO["Studio Broadcast Audio (Gemini 3.8 TTS -> Kokoro-82M ONNX -> FFmpeg -16 LUFS -> R2)"]
    PG[("PostgreSQL 16 + pgvector + CorpusState + BriefingSnapshot")]
    API["Django Ninja API (Koyeb 512MB) + Next.js 16 ISR (Vercel)"]
    OUT["Web Dossiers · Wire Room v2 SSE · MCP 5.0.0 · Watchlist/Podcast RSS · Alerts"]

    ING --> CLU --> EVID --> PG
    EVID --> AUDIO --> PG
    PG --> API --> OUT
```

### Enforced GitHub Actions CI Gates ([`.github/workflows/ci.yml`](.github/workflows/ci.yml))

1. **Pinned Python Lint:** `ruff==0.16.1` against `backend/pyproject.toml`.
2. **Schema Integrity:** `python manage.py makemigrations --check --dry-run` against live PostgreSQL 16 + `pgvector`.
3. **Full Integration Suite (`314+` tests):** `python -m pytest -q --create-db` with an autouse zero-network socket guard (`backend/conftest.py`) that fails any unmocked outbound TCP call.
4. **Two-Stage Clustering Benchmark (62 labeled pairs):** `python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.85` (currently `1.000` Precision, `0.909` F1, `0.0%` FMR).
5. **Editorial & Security Launch Gate (13/13 checks):** `python manage.py run_evals --strict` enforcing zero false corroboration, wire-copy collapse, official-statement separation, sensitive-claim caps, immutable correction classification, SSRF/URL canonicalization, and strict MCP v5 `-32602` validation.
6. **Frontend Verification:** `npx tsc --noEmit`, `npm run lint`, and `npm run build` on Node 20.

---

## REST & Feed API Overview

All endpoints live under `/api/v1/` (public reads metered at `60 req/min` per IP; `X-Internal-Token` exempts Next.js build/ISR reads only and never `/ask`):

| Endpoint | Method | Auth | Description |
| :--- | :---: | :---: | :--- |
| `/stories` · `/stories/{slug}` · `/stories/{slug}/related` | GET | — | Story editions (`sort=latest\|momentum\|significance`, `min_sources`, `category`, `q`), full dossiers, and semantic related clusters. |
| `/stories/{slug}/comparison` · `/updates` · `/audio` | GET | — | Newsroom coverage comparison, material updates since timestamp, and cached studio story audio. |
| `/verify` | POST | — | Atomic claim decomposition & corroboration check against independent reporting origins. |
| `/ask` | POST | — | **Wire Room v2** streamed SSE investigative desk (`mode=synthesize\|verify\|framing\|timeline`, `min_outlets`, `region`, `story`, `history`). |
| `/briefing` | GET | — | Global and regional corroborated briefings (`region`, `topic`, `hours`), chaptered R2 audio, and edition diffs. |
| `/sources` · `/sources/{domain}/profile` | GET | — | Source registry and multidimensional publisher transparency profiles. |
| `/corrections` | GET | — | Immutable ledger of captured corrections, retractions, headline updates, and material edits. |
| `/methodology` · `/methodology/evals` | GET | — | Machine-readable epistemic specification and live 13/13 evaluation scorecard JSON. |
| `/mcp` | GET/POST | — | Remote MCP 5.0.0 Streamable HTTP discovery (`GET`) and JSON-RPC 2.0 (`POST`). |
| `/feeds/{wire,developing,record}.xml` · `/feeds/topic/{slug}.xml` · `/feeds/watch.xml` · `/feeds/briefing-audio.xml` | GET | — | Edition RSS, per-topic RSS, custom Watchlist RSS (`?q=...&min_sources=2&original_only=1`), and iTunes Podcast RSS. |
| `/health/live` · `/health` · `/metrics` | GET | — / Token | Liveness (`200`), deep readiness (`503` when degraded), and access-controlled Prometheus metrics. |
| `/admin/trigger-ingest` | POST | OIDC JWT | Triggers ingestion from GitHub Actions pinned to `GITHUB_OIDC_REPOSITORY`. |
| `/admin/seed-db` · `/admin/editorial/audit` · `/admin/stories/{slug}/split` · `/admin/stories/merge` · `/admin/stories/{slug}/synthesize` · `/admin/sources/{domain}/override` | GET/POST | `X-Admin-Key` | Constant-time protected editorial review operations with rolling audit trail. |

---

## Local Development & Self-Hosting

### 1. Docker Compose Quickstart (PostgreSQL 16 + pgvector + Redis + Next.js)

```bash
git clone https://github.com/emmanuelrichard01/ULTRA-NEWS.git
cd ULTRA-NEWS
cp .env.example .env

make setup     # build images, start services, run migrations, seed 56 sources
make pipeline  # synchronous ingest -> cluster -> momentum -> briefing (no worker needed)
```

- **Frontend:** `http://localhost:3000`
- **API OpenAPI Docs:** `http://localhost:8000/api/v1/docs`
- **Local MCP Discovery:** `http://localhost:8000/api/v1/mcp`

**AI & Audio are completely optional.** Without API keys, `/ask` and `/briefing` run in deterministic extractive mode and audio falls back to in-browser Web Speech. To enable hosted LLM synthesis, set a free Groq key (`LLM_PROVIDER=groq`, `LLM_API_KEY=<key>`); to enable studio broadcast audio, set `TTS_PROVIDER=auto` (Gemini 3.8 Flash TTS with automatic Apache-2.0 Kokoro-82M ONNX fallback) plus `AUDIO_STORAGE_URL` and `AUDIO_UPLOAD_TOKEN`.

### 2. Essential Developer Commands

```bash
make help               # List all Makefile targets
make pipeline           # Synchronous ingest -> cluster -> momentum -> synthesis
make eval               # 62-pair two-stage clustering benchmark
make test               # Full backend pytest + frontend tsc/eslint
make lint               # ruff + tsc + eslint
make mcp                # Run local stdio MCP 5.0.0 server
make trust              # Recompute Source Trust Graph metrics
make sources            # Validate all feeds in core/source_registry.py
make retention          # Dry-run tiered retention report

# Direct backend management commands (inside backend/)
python manage.py run_evals --strict            # 13/13 editorial & security launch gate
python manage.py db_report                     # Live vs total Postgres usage vs budget
python manage.py generate_briefing_audio       # Master & upload -16 LUFS briefing MP3
python manage.py import_opml presets/nigeria-macro-tech.opml
python manage.py dispatch_alerts --dry-run     # Preview Telegram/Slack/Discord alerts
```

### 3. Personal Intelligence: Curated OPML 2.0 Packs & Watchlist Alerts

Turn any self-hosted instance into a domain-specific intelligence engine in one command (54 live-verified feeds across 4 packs in [`presets/`](presets/README.md)):

```bash
python manage.py import_opml presets/nigeria-macro-tech.opml
python manage.py import_opml presets/ai-infra-research.opml
python manage.py import_opml presets/global-central-banks-primary.opml --source-type primary
python manage.py import_opml presets/global-geopolitics.opml
```

Configure `WATCHLIST_RULES` plus `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` (or `SLACK_WEBHOOK_URL` / `DISCORD_WEBHOOK_URL` / `ALERT_WEBHOOK_URL`) to receive deduplicated, corroboration-gated alerts via `manage.py dispatch_alerts` (`AlertDelivery`).

### 4. Key Environment Variables (Full List in [`.env.example`](.env.example))

| Scope | Variables | Purpose |
| :--- | :--- | :--- |
| **Core Backend** | `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `DATABASE_URL`, `REDIS_URL`, `FRONTEND_URL` | Fails closed on startup when `DEBUG=0` and `SECRET_KEY` is unset. |
| **Security & Auth** | `ADMIN_API_KEY`, `GITHUB_OIDC_REPOSITORY`, `INTERNAL_API_TOKEN`, `REVALIDATE_SECRET`, `TRUST_PROXY_HEADERS` | Constant-time editorial admin auth, repo-pinned OIDC ingest, SSR read rate-limit exemption, ISR cache purges. |
| **LLM Synthesis** | `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_FALLBACK_MODELS`, `MAX_ASK_DAILY_REQUESTS` | Presets: `groq` (default), `cerebras`, `openrouter`, `gemini`, `openai`, `ollama`, `none`. |
| **Broadcast Audio** | `TTS_PROVIDER` (`auto`\|`gemini`\|`kokoro`\|`none`), `GEMINI_API_KEY` / `TTS_API_KEY`, `AUDIO_STORAGE_URL`, `AUDIO_UPLOAD_TOKEN`, `AUDIO_RETENTION_HOURS` | Gemini 3.8 Flash TTS with Kokoro-82M ONNX failover to Cloudflare R2 (`48h` default retention). |
| **Storage Budget** | `DATABASE_BUDGET_MB`, `RETENTION_RAW_DOCUMENT_DAYS`, `RETENTION_ARTICLE_PAYLOAD_DAYS`, `RETENTION_UNCORROBORATED_STORY_DAYS` | Tuned to `512 MB` (`3d` / `14d` / `10d`) on Neon free tier; `14d` / `45d` / `90d` defaults for VPS. |
| **Frontend** | `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL`, `INTERNAL_API_TOKEN`, `REVALIDATE_SECRET`, `IMAGE_HOST_ALLOWLIST` | Keep `INTERNAL_API_TOKEN` server-only (never `NEXT_PUBLIC_`); never set image allowlist to `**`. |

### 5. Zero-Cost Production Deployment

The production stack runs live at zero monthly spend across **GitHub Actions** (hourly `:17` pipeline + Kokoro/Gemini audio mastering), **Neon** (PostgreSQL 16 + `pgvector`), **Koyeb** (512 MB Django Ninja API + MCP 5.0.0), **Cloudflare R2** (audio CDN worker), and **Vercel** (Next.js 16 ISR). See **[`GO-LIVE.md`](GO-LIVE.md)** and **[`DEPLOYMENT.md`](DEPLOYMENT.md)** for exact setup steps.

---

## Deep-Dive Documentation

| Document | Covers |
| :--- | :--- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | End-to-end v5 pipeline, Evidence Graph ER model, Wire Room v2 SSE, Studio Audio, MCP 5.0.0 & CI eval gates |
| [`docs/engineering/two-stage-news-clustering.md`](docs/engineering/two-stage-news-clustering.md) | Why cosine similarity fails at news clustering and how Stage-2 lifted F1 from `0.609` → `0.909` (0% FMR) |
| [`docs/engineering/zero-dollar-ai-pipeline-postmortem.md`](docs/engineering/zero-dollar-ai-pipeline-postmortem.md) | 6 production failures diagnosed and fixed across Neon, Koyeb, Vercel, and GitHub Actions |
| [`docs/engineering/MCP_DIRECTORY_SUBMISSIONS.md`](docs/engineering/MCP_DIRECTORY_SUBMISSIONS.md) | Official MCP Registry, Smithery, Glama, mcp.so, and Awesome MCP submission playbook & PR templates |
| [`docs/AI.md`](docs/AI.md) | Embeddings, hybrid retrieval, Wire Room prompts, fallback chains, and epistemic limits |
| [`docs/incidents/2026-09-neon-capacity.md`](docs/incidents/2026-09-neon-capacity.md) | Neon 512 MB storage & transfer incident postmortem, tiered retention, and compaction runbook |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Expanding the 62-pair clustering benchmark, golden editorial evals, and curated OPML packs |
| [`GO-LIVE.md`](GO-LIVE.md) · [`DEPLOYMENT.md`](DEPLOYMENT.md) | Step-by-step zero-cost deployment and standard Docker/Celery production topologies |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) · [`docs/SOP.md`](docs/SOP.md) | Explicit non-goals, architectural trade-offs, and engineering conventions |

---

## License

MIT License © 2025–2026 Ultra News
