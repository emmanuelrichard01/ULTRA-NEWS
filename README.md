# ULTRA-NEWS V4 — Corroborated Wire Room & AI Agent Intelligence Engine

> **Stories, not articles — verified across independent newsrooms, stripped of wire-copy reprints, and queryable live by both humans and AI agents over MCP.**

[![Live App](https://img.shields.io/badge/live-ultra--news.vercel.app-0f766e.svg)](https://ultra-news.vercel.app)
[![Live MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%202025--03--26-1d4ed8.svg)](https://ultra-news-emc.koyeb.app/api/v1/mcp)
[![Python](https://img.shields.io/badge/python-3.11-blue.svg)](backend/requirements.txt)
[![Django](https://img.shields.io/badge/django-5.x-green.svg)](backend/config/settings.py)
[![Next.js](https://img.shields.io/badge/next.js-16-black.svg)](frontend/package.json)
[![PostgreSQL](https://img.shields.io/badge/postgres-16+pgvector-blue.svg)](backend/core/models.py)

---

## Measured Systems & ML Proof (Not Just a Demo)

| Dimension | Baseline (V3) | V4 Production (Measured) | How to Reproduce |
| :--- | :--- | :--- | :--- |
| **Event Clustering (62-pair eval)** | F1 `0.609` · Precision `0.875` · FMR `6.2%` | **F1 `0.909` · Precision `1.000` · FMR `0.0%`** | `make eval` (CI-enforced gate) |
| **Syndication Awareness** | All outlets counted equally | Separates **original reporting** vs AP/Reuters/AFP/NAN wire reprints | [`core/syndication.py`](backend/core/syndication.py) |
| **Primary-Source Grounding** | `0` primary feeds | **7 official Tier-0 feeds** (Fed, SEC, ECB, BoE, UK Gov, UN Press, WHO) | [`core/source_registry.py`](backend/core/source_registry.py) |
| **AI Agent Access (MCP)** | None | **Live Streamable HTTP** (`/api/v1/mcp`) + stdio bridge (`5` tools, `2` resources) | `curl https://ultra-news-emc.koyeb.app/api/v1/mcp` |
| **Personal Intelligence** | Static edition RSS only | **OPML 2.0 presets**, custom Watchlist RSS, Telegram/Slack/Discord alerts | [`presets/`](presets/) · [`core/alerts.py`](backend/core/alerts.py) |
| **Production Test & Ops Rigor** | 180 tests · `locmem` split-brain | **254+ Postgres+pgvector tests** · `CorpusState` + `BriefingSnapshot` · **$0/mo** | `make test` · [`docs/engineering/`](docs/engineering/) |

**Live surfaces:**
- **Web Wire Room:** [ultra-news.vercel.app](https://ultra-news.vercel.app) · [Daily Briefing](https://ultra-news.vercel.app/briefing) · [Source Trust Registry & Feeds](https://ultra-news.vercel.app/rss) · [`/llms.txt`](https://ultra-news.vercel.app/llms.txt)
- **Live MCP Endpoint (Read-Only, Zero Auth):** `https://ultra-news-emc.koyeb.app/api/v1/mcp`
- **Custom Watchlist RSS:** `https://ultra-news-emc.koyeb.app/api/v1/feeds/watch.xml?q=Nigeria&min_sources=2&original_only=1`

### 30-Second MCP Quickstart (Claude / Cursor / Antigravity)

```json
{
  "mcpServers": {
    "ultra-news": {
      "url": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
    }
  }
}
```

Need stdio instead of Streamable HTTP? Use the zero-dependency bridge without cloning Postgres or Django:
```bash
python3 tools/ultranews-mcp/ultranews_mcp.py
```

### Deep-Dive Engineering Writeups

- **[Why Cosine Similarity Fails at News Event Clustering — Lifting F1 from 0.61 to 0.91 at $0 Cost](docs/engineering/two-stage-news-clustering.md)** — embedding separation analysis, gray-zone entity/frame verification, decimal-leakage debugging, and wire-syndication inflation.
- **[Production Postmortem of a $0 Distributed AI Pipeline](docs/engineering/zero-dollar-ai-pipeline-postmortem.md)** — SQL brief starvation, `locmem` split-brain across CI & API hosts, HTTP 200-OK DataDome poisoning, CORS preflight traps, and staying inside Neon's 512 MB cap.
- **[Contributing to the Open Clustering Benchmark & OPML Packs](CONTRIBUTING.md)**

---

## What This Is

Ultra News is a news intelligence platform built around a single architectural bet: **stories, not articles, are the primary entity.** When AP, BBC, and The Guardian all cover the same event, their articles are semantically clustered via `pgvector` HNSW + two-stage event verification into one `Story` object with an explicit independent publisher count, an **original-vs-wire-reprint** breakdown, a verification lifecycle status, and a velocity score tracking how fast coverage is accumulating.

Coverage is presented as three **editions** — each a different ordering of the
whole corpus rather than a slice of it, so none can run dry:

| Edition | Ordering | What it answers |
| ------ | -------- | --------- |
| **The Wire** | Newest first | What just landed? |
| **Developing** | Independent outlets gained in the last 12h | What is gaining corroboration *right now*? |
| **The Record** | Weight of independent corroboration | What do multiple newsrooms agree happened? |
| **Topics** | Any edition, filtered | 9 topics, assigned by publisher filing + semantic vote. |

**The Briefing** (`/briefing`) answers *what happened today, in two minutes?* — an hourly, cited digest of stories confirmed by at least two independent newsrooms, persisted in Postgres (`BriefingSnapshot`) and working keyless via extractive fallback.

**Ask the Wire Room** answers questions from clustered reporting via streamed SSE with numbered citations, story scoping, multi-turn follow-ups, and a semantic answer cache invalidated across processes via `CorpusState`.

---

## Architecture at a Glance

Three things distinguish this from an RSS reader, and all three live in the
clustering step: articles are matched **semantically** rather than by title,
corroboration counts **distinct publishers** rather than articles, and the
editions are **orderings of one corpus** rather than separate collections.

```mermaid
flowchart TB
    subgraph ING["Ingestion · every 15 min"]
        direction LR
        FEEDS["41 RSS feeds"] -->|"conditional GET · ETag / 304"| PARSE["feedparser"]
        PARSE --> FETCH["trafilatura<br/>full-text extraction"]
        FETCH --> CLEAN["nh3 sanitise<br/>+ boilerplate strip"]
    end

    subgraph CLU["Clustering · every 3 min"]
        direction TB
        EMBED["fastembed · bge-small-en-v1.5<br/>384d, local inference"]
        ANN{{"pgvector HNSW shortlist<br/>vector_cosine_ops"}}
        JOIN["join existing story"]
        NEW["open new story"]
        COUNT["recount distinct publishers<br/>via Public Suffix List"]

        EMBED --> ANN
        ANN -->|"cosine ≥ 0.80<br/>threshold measured, not guessed"| JOIN
        ANN -->|"below threshold"| NEW
        JOIN --> COUNT
        NEW --> COUNT
        COUNT --> TOPIC["semantic topic assignment<br/>+ distinctiveness gate"]
    end

    subgraph SRV["Serving"]
        direction TB
        API["Django Ninja API<br/>conditional GET · ETag"]
        WIRE["The Wire<br/>-first_seen_at"]
        DEV["Developing<br/>-momentum_outlets"]
        REC["The Record<br/>-independent_count"]
        ASK["Ask the Wire Room<br/>retrieval → LLM → extractive fallback"]

        API --> WIRE & DEV & REC
        API --> ASK
    end

    PG[("PostgreSQL 16<br/>+ pgvector")]
    RD[("Redis<br/>cache · broker · budgets")]
    WEB["Next.js 16<br/>RSC + ISR"]

    CLEAN --> EMBED
    TOPIC --> PG
    PG --> API
    RD -.-> API
    ASK -.->|"semantic answer cache<br/>≥ 0.95 similarity"| RD
    WIRE & DEV & REC --> WEB
    TOPIC -.->|"targeted revalidation"| WEB
```

**Why momentum is a stored column.** It decays with the clock, not with writes:
a story that drew ten outlets thirteen hours ago has zero momentum now, and
nothing touched its row to say so. A periodic sweep recomputes what is still
inside the window and bulk-zeroes what has aged out — which is why it is a
materialised value rather than a cache. Computing it per request cost 251 ms;
reading the column costs 7.6 ms.

### Deployment topologies

The same codebase runs in two shapes. On the free path the batch work moves to
CI runners, because that is where the memory is.

```mermaid
flowchart LR
    subgraph PAID["Standard · Celery"]
        direction TB
        B1["Django API"] --- R1[("Redis")]
        R1 --- W1["Celery worker"]
        W1 --- BEAT["Celery beat"]
        W1 --- D1[("Postgres")]
        B1 --- D1
    end

    subgraph FREE["$0 · no worker, no broker"]
        direction TB
        GA["GitHub Actions cron<br/>7 GB · ingest, cluster, momentum"]
        B2["Koyeb API · 512 MB<br/>1 worker + embedding model"]
        D2[("Neon Postgres<br/>+ pgvector")]
        V2["Vercel frontend"]
        GA --> D2
        D2 --> B2
        B2 --> V2
    end
```

| Layer | Technology | Why |
| ------- | ----------- | ----- |
| **API** | Django Ninja | Typed, fast, auto-documented. Better than DRF for this scope. |
| **Clustering** | pgvector + fastembed (`bge-small-en-v1.5`, 384d) | Local ML inference. No API costs. Cosine similarity > exact title match. |
| **Frontend** | Next.js 16 (RSC + App Router) | Server components for data; ISR for caching. |
| **Processing** | Celery + Redis | Proper task queue. Retry, monitoring, no raw threading. |
| **Sanitization** | nh3 (Rust-based) | Closes the stored XSS vector from `dangerouslySetInnerHTML`. |
| **Search** | PostgreSQL `SearchVectorField` + GIN, maintained by a DB trigger | Pragmatic. The trigger means the vector cannot drift from the row whichever path writes it. |

### Data Model

```
Source ──┐
         ├── Article ──→ Story (cluster)
         └── RawDocument (1:1 with Article, internal-only full text)

Story ──→ [wire | developing | corroborated]
       ──→ velocity_score (independent outlets/hour)
       ──→ independent_count (unique PUBLISHERS — two feeds from one
           newsroom count once; a newsroom cannot corroborate itself)
       ──→ embedding (384d vector, cluster centroid)
```

- **`Source`** — RSS feed config with tier/region metadata + health tracking (consecutive failures, last_fetched_at).
- **`Story`** — The primary entity. A real-world event with source_count, independent_count, velocity, status.
- **`Article`** — Individual piece from one source. Excerpt-only display (~40 words) + outbound link.
- **`RawDocument`** — Full extracted text. Internal-only. Powers embeddings and future AI summarization.

### Key Trade-offs

| Decision | What we chose | What we rejected | Why |
| ---------- | -------------- | ----------------- | ----- |
| Clustering | Semantic vectors, cosine ≥ 0.80 | Exact title match | Three outlets write three headlines for one event. The threshold is set by measurement (`manage.py calibrate_threshold`) above every different-event pair in the labelled set — it prefers missing a merge to inventing one. |
| Embedding model | `bge-small-en-v1.5` (384d, local) | Larger models; API embeddings | Zero API cost, runs in Docker. Benchmarked against 768d/1024d alternatives (`manage.py benchmark_embeddings`) — they scored *worse* separation on our labelled pairs, so bigger is not better here. |
| Pagination | Cursor on `(first_seen_at, id)` | Cursor on velocity/score | Only immutable keys can paginate. Ranking scores are rewritten by clustering, so paging them repeats and drops rows; ranked editions are capped snapshots instead. |
| Display model | Excerpt-only (~40 words) | Full article rendering | We're an aggregator, not a publisher. Outbound links respect the source. |
| Auth (ingest) | GitHub OIDC JWT | Static API key alone | Key rotation without redeployment. Verifiable identity chain. |

---

## API Endpoints

All under `/api/v1/`:

Read endpoints are rate limited to 60 requests/minute per IP. A caller presenting
`X-Internal-Token` matching `INTERNAL_API_TOKEN` is exempt — that is how a
`next build` and ISR revalidation avoid throttling themselves. It grants nothing
else, and `/ask` is never exempt because it can call a paid model provider.

| Endpoint | Method | Auth | Description |
| ---------- | -------- | ------ | ------------- |
| `/stories` | GET | — | List stories. `sort=latest\|momentum\|significance`, `min_sources`, `category`. Only `latest` paginates — ranking keys are mutable. |
| `/stories/{slug}` | GET | — | Story detail: all contributing articles, timeline, framing, `independent_count`. Each article carries `source.publisher`, which is the identity corroboration is counted in — several feeds can share one newsroom. |
| `/stories/{slug}/related` | GET | — | Semantically related stories via pgvector similarity search. |
| `/news` | GET | — | List articles. Full-text search via `q=`, category filter. |
| `/articles/{slug}` | GET | — | Single article detail (excerpt + outbound link). |
| `/sources` | GET | — | Source registry: all feeds with tier, region, health, article counts, `publisher_domain`, and the trust metrics from `core/trust.py` (`articles_broken_first`, `corroboration_rate`). |
| `/ask` | POST | — | Question answering over clustered reporting, **streamed over SSE**. The first event carries a citation table; answers cite stories as `[n]`. Optional `story` (scope to one story) and `history` (up to three earlier turns). Semantic answer cache; degrades to source-derived output without a model. |
| `/briefing` | GET | — | The Briefing: today's stories confirmed by 2+ independent newsrooms, an overview and one cited line each, plus a "what to watch" list. Cached per hour and per story set. |
| `/health/live` | GET | — | Liveness only: is the process serving HTTP? Touches nothing, always 200. Point platform health checks and uptime monitors here. |
| `/health` | GET | — | DB, cache, ingest freshness, clustering backlog, failing sources. **Returns 503 when degraded.** For monitoring, not for orchestrators — a restart cannot fix stale ingest. |
| `/metrics` | GET | Token/IP | Prometheus metrics. Access-controlled. |
| `/feeds/{wire,developing,record}.xml` | GET | — | Outbound RSS, one per edition. Each item states its corroboration level. |
| `/admin/trigger-ingest` | POST | OIDC JWT | Trigger Celery ingestion via GitHub Actions. |
| `/admin/seed-db` | POST | API Key | Seed categories + sources from the source registry. |

---

## Quick Start

```bash
# 1. Clone & build
git clone https://github.com/emmanuelrichard01/ULTRA-NEWS.git
cd ULTRA-NEWS
make setup    # builds, starts, migrates, seeds

# 2. Access
# Frontend:  http://localhost:3000
# API Docs:  http://localhost:8000/api/v1/docs

# 3. Populate it — ingest, cluster and score in one pass
make pipeline
```

`make pipeline` runs synchronously and needs no Celery worker, so it works
identically on a laptop and on a CI runner. `make ingest` is the queued variant
for when workers are running.

**AI is optional.** With no key configured, briefs and `/ask` answers are built
from the retrieved sources directly — a supported mode, not a broken one. To turn
on generated answers, [get a free Groq key](https://console.groq.com/keys)
(free tier, no card — the preset runs `openai/gpt-oss-120b` with
`gpt-oss-20b` as fallback) and set two variables:

```bash
LLM_PROVIDER=groq
LLM_API_KEY=<your key>
```

### Developer Commands

```bash
make help              # Show all commands

# Lifecycle
make status            # Service health check
make logs              # Tail all service logs  (also: -backend -worker -frontend)
make restart           # Restart all services
make clean             # Stop services, remove containers
make nuke              # ⚠️ Stop services + delete all data

# Pipeline
make pipeline          # ingest → cluster → momentum, synchronously
make ingest            # Queue ingestion on the Celery workers
make momentum          # Recompute the Developing edition's momentum column

# Data hygiene & Bring-Your-Own-Feeds
make retention         # Report what retention WOULD delete (dry run)
make retention-apply   # Apply tiered retention — deletes data
make sources           # Check every feed in the registry resolves
make trust             # Recompute per-source Trust Graph metrics
python manage.py import_opml feeds.opml        # Import Feedly/Inoreader/Miniflux OPML
python manage.py export_opml > feeds.opml      # Export active sources as OPML 2.0
# Database budget — what CI runs after every pipeline and maintenance job
python manage.py db_report                 # size vs DATABASE_BUDGET_MB, live data vs reusable
python manage.py retention --apply --compact   # retention, then VACUUM FULL where it provably fits
make recategorize      # Re-run semantic topic assignment

# Calibration & evaluation — measure, don't guess
make eval              # 62-pair benchmark: Stage-1 (cos >= 0.80) vs Two-Stage verifier
make calibrate         # Clustering threshold vs labelled pairs
make calibrate-topics  # Topic coverage and accuracy
make benchmark         # Compare embedding models on same-event separation

# AI Agent Integration (Model Context Protocol)
make mcp               # Start stdio MCP server exposing verified stories, dossiers, claim checks

# Observability
make health            # 503 when degraded, not just a body field
make metrics           # Domain metrics

# Quality
make lint              # ruff + tsc + eslint
make test              # Full suite
make shell             # Django shell
make db-shell          # psql
```

**On `make eval` & Two-Stage Clustering.** Single-stage `bge-small-en-v1.5` cosine similarity at `0.80` leaves an overlap band (`[0.71, 0.85)`) where heavy paraphrases miss (`"CBN"` vs `"Apex Bank"`) and high-cosine same-topic pairs falsely merge (`"holds rate"` vs `"cuts rate"`). Stage-2 verification (`core/event_verifier.py`) checks canonical entity aliases, normalized quantities, event-frame conflicts, and commentary leads inside the gray zone—lifting 62-pair benchmark F1 from **0.609 → 0.909** and Precision from **0.875 → 1.000** (0.0% false merge rate).

### Connect to Claude / Cursor / AI Agents via MCP

Ultra News exposes a read-only **Model Context Protocol (MCP)** server over both **live Streamable HTTP** (`POST /api/v1/mcp`, `GET /api/v1/mcp` for discovery) and **local stdio** (`python manage.py run_mcp`) with zero extra dependencies.

**Tools:** `get_wire_briefing`, `search_verified_stories`, `get_story_dossier`, `check_claim_corroboration`, `list_source_trust`  
**Resources:** `ultranews://briefing/latest`, `ultranews://sources/trust`

**Remote Streamable HTTP (live deployment — zero local setup):**

```json
{
  "mcpServers": {
    "ultra-news": {
      "url": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
    }
  }
}
```

**Local stdio (self-hosted instance):**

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

### Personal Intelligence: OPML Presets, Watchlist RSS & Alerts

1. **Import a curated domain OPML pack in 1 command:**
   ```bash
   python manage.py import_opml presets/nigeria-macro-tech.opml
   python manage.py import_opml presets/ai-infra-research.opml
   python manage.py import_opml presets/global-central-banks-primary.opml --source-type primary
   python manage.py import_opml presets/global-geopolitics.opml
   ```
2. **Subscribe via filtered Watchlist RSS (zero auth)** in Feedly, NetNewsWire, Slack, Discord, or n8n:
   - Per-topic feed: `/api/v1/feeds/topic/{slug}.xml?min_sources=2`
   - Custom watchlist feed: `/api/v1/feeds/watch.xml?q=Federal+Reserve&min_sources=2&original_only=1`
3. **Proactive Telegram / Slack / Discord / Webhook Alerts (`manage.py dispatch_alerts`):**
   ```bash
   python manage.py dispatch_alerts --name "Nigeria Macro" --query "CBN OR Nigeria" --min-sources 2 --original-only --dry-run
   ```
   Set `WATCHLIST_RULES` + `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` (or `SLACK_WEBHOOK_URL` / `DISCORD_WEBHOOK_URL` / `ALERT_WEBHOOK_URL`) in GitHub Actions secrets for automatic deduplicated delivery after every ingest.

---

## Environment Variables

Copy `.env.example` to `.env` and configure:

### Backend

| Variable | Required | Description |
| :--- | :---: | :--- |
| `SECRET_KEY` | ✅ | Django security key. **The app refuses to start when `DEBUG=0` and this is unset** rather than falling back to a default key committed to this repo. |
| `DEBUG` | ✅ | `1` for dev, `0` for production |
| `ALLOWED_HOSTS` | ✅ | Comma-separated hostnames |
| `ADMIN_API_KEY` | ✅ | API key for admin endpoints (compared in constant time) |
| `DATABASE_URL` | ✅ | PostgreSQL connection string |
| `REDIS_URL` | ✅ | Redis connection string |
| `CELERY_BROKER_URL` | ✅ | Celery broker (same as REDIS_URL) |
| `CELERY_RESULT_BACKEND` | ✅ | Celery results (same as REDIS_URL) |
| `FRONTEND_URL` | ✅ | Frontend URL (for CORS) |
| `GITHUB_OIDC_REPOSITORY` | ⚠️ | `owner/repo` allowed to call OIDC-authenticated admin endpoints. **Without it OIDC auth is refused outright** — a valid GitHub Actions token only proves the request came from GitHub, not from *your* workflow. |
| `TRUST_PROXY_HEADERS` | — | `1` only when behind a proxy that overwrites `X-Forwarded-For`. Off by default so rate limiting keys off `REMOTE_ADDR`, which a client cannot forge. |
| `TRUSTED_PROXY_COUNT` | — | Proxy hops in front of the app (default `1`). |
| `NEXTJS_URL` | — | Next.js origin for on-demand cache purges. Blank disables revalidation. |
| `REVALIDATE_SECRET` | — | Shared secret for the purge webhook. Must match the frontend. |
| `LLM_PROVIDER` | — | `groq` (default) · `cerebras` · `openrouter` · `gemini` · `openai` · `ollama` · `none`. The preset supplies base URL, model and fallback chain, so provider + key is a complete config. |
| `LLM_API_KEY` | — | Provider key. Without it, `/ask` and story briefs degrade to extractive summaries instead of failing. |
| `LLM_MODEL` | — | Overrides the preset. **Leave blank unless you mean it** — pointing it at another provider's model 404s every call while the key looks valid. |
| `LLM_FALLBACK_MODELS` | — | Overrides the preset chain. Presets run strongest-first, largest-daily-allowance-last, so free-tier quota exhaustion degrades quality rather than removing the feature. |
| `WEB_CONCURRENCY` | — | Gunicorn workers (default `1`). Each loads its own copy of the embedding model: 349 MiB for one, 587 MiB for two. Raise it only when the host has the memory. |
| `MAX_ASK_DAILY_REQUESTS` | — | Daily `/ask` spend ceiling (default `500`). |
| `MAX_SYNTHESIS_DAILY_REQUESTS` | — | Daily background-synthesis ceiling (default `200`). |
| `RETENTION_RAW_DOCUMENT_DAYS` | — | Days to keep full extracted text (default `14`; `3` on the Neon free tier). |
| `RETENTION_ARTICLE_PAYLOAD_DAYS` | — | Days before an article's body and embedding are cleared (default `45`; `14` on Neon). |
| `RETENTION_UNCORROBORATED_STORY_DAYS` | — | Days before a story no second newsroom picked up is deleted (default `90`; `10` on Neon). The defaults suit a VPS; on a 512 MB database they are what filled it — see [the incident report](docs/incidents/2026-09-neon-capacity.md). |
| `DATABASE_BUDGET_MB` | — | Storage ceiling in MB (`512` on Neon free). Enables the `db_report` warning at 80% of **live** data and lets `retention --compact` prove a table rewrite fits before running it. Unset means unbounded. |
| `INTERNAL_API_TOKEN` | — | Exempts a trusted caller from per-IP rate limiting on the public **read** endpoints, and nothing else. Set it here and in the frontend's server environment, or a `next build` — 100+ requests in seconds from one IP — exhausts the 60/min budget and the pages meant to be static prerender empty. Leave blank to meter every caller. `/ask` is never exempt. |

### Frontend

| Variable | Required | Description |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_API_URL` | ✅ | Backend API URL (no trailing slash) |
| `NEXT_PUBLIC_APP_URL` | — | Canonical public URL. Drives `metadataBase`, every Open Graph tag, the canonical links, `robots.txt` and `sitemap.xml`. Falls back to Vercel's own URL vars, then localhost. |
| `INTERNAL_API_TOKEN` | — | Must match the backend's. Sent on **server-side** fetches only, so builds and ISR revalidation are not rate limited. Deliberately not `NEXT_PUBLIC_` — that prefix would inline it into the client bundle and hand every visitor a key that switches off the rate limiter. Next reads `.env` from the Next project root, so for a host-run `npm run build` it must be in `frontend/.env` or exported. |
| `REVALIDATE_SECRET` | — | Must match the backend. The purge route returns 503 when unset — it fails closed. |
| `IMAGE_HOST_ALLOWLIST` | — | Comma-separated `next/image` host allowlist. Defaults to the CDNs used by the source registry. Never set to `**` — that makes the deployment an open image proxy. |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | — | Google Search Console ownership token. Emitted as a meta tag only when set. |
| `NEXT_PUBLIC_BING_SITE_VERIFICATION` | — | Bing Webmaster Tools token (`msvalidate.01`). Emitted only when set. |

---

## Observability

`/metrics` exposes Prometheus metrics (access-controlled — see
`METRICS_TOKEN` / `METRICS_ALLOWED_IPS`). `/api/v1/health` returns 503 when
degraded, so uptime checks work without parsing the body.

The metric to alert on first is **`ultranews_articles_pending_clustering`**.
Articles are invisible to readers until clustered, so a rising backlog means the
product is quietly going stale while every request still returns 200 — no
request-level check reveals it.

| Signal | Metric |
| :--- | :--- |
| Clustering falling behind | `ultranews_articles_pending_clustering` |
| Feeds breaking | `ultranews_ingest_outcomes_total{outcome="failure"}` |
| Primary model degrading | `ultranews_llm_calls_total{outcome="fallback"}` |
| Inference cost | `ultranews_answer_cache_total{result="hit"}` |
| Latency by route | `ultranews_http_request_seconds` |

Every response carries `X-Request-ID`, bound into structlog's context, so JSON
logs for one request can be grouped in an aggregator. An upstream
`X-Request-ID` is honoured so the id spans the proxy.

Error tracking via Sentry is optional and off unless `SENTRY_DSN` is set.

## Testing

```bash
cd backend && python -m pytest -q      # or: make test
```

Migrations **must** run for the suite — parts of the schema exist only as
migrations, not as model state (`0006` installs pgvector, `0013` installs the
`search_vector` trigger). `pytest.ini` therefore does not pass `--nomigrations`.

**Tests cannot reach the network.** An autouse fixture in `backend/conftest.py`
fails any test that opens a socket to a non-local host. This is not a
precaution — twice, a test mocked one vendor's SDK, the code beneath it changed
route, the mock silently stopped intercepting, and the suite made live billed
API calls. Nothing failed, so nothing surfaced it. Opt out with
`@pytest.mark.allow_network` when a call is genuinely intended.

Lint rules are pinned in `backend/pyproject.toml` and ruff is pinned in CI. A
bare `ruff check .` means "whatever the installed version enables by default",
which turns an upstream release into a red build with no code change behind it.

---

## Project Status

Verified on a live stack: **180 tests passing** (1 skipped), clean typecheck,
zero lint errors, frontend builds. Production recovered from the September 2026
Neon storage incident ([report](docs/incidents/2026-09-neon-capacity.md)) and
now reports its database budget on every CI run.

Runs at **$0** with every feature intact.
**[GO-LIVE.md](GO-LIVE.md)** is the step-by-step walkthrough;
[DEPLOYMENT.md](DEPLOYMENT.md#the-0-path--full-features-nothing-given-up) is the
reference behind it.

### Working

- Semantic clustering with a threshold calibrated against real data
- Corroboration measured in **independent publishers**, resolved via the Public
  Suffix List — two feeds from one newsroom count once
- Three editions, each an ordering of the whole corpus
- Front page pairs the most recent **confirmed** stories against the most recent
  **unconfirmed** ones, so the product's central question is legible before a
  word is read, alongside a momentum ranking drawn from `momentum_outlets`
- Feed cards compare how each outlet worded the same event, marking the words
  unique to one of them
- Story pages: a sticky evidence rail (independent newsrooms, pickup span, who
  broke it, scroll-spy contents), verification statement, conflicts-first brief
  with key facts and a dated timeline, listen-to-brief via on-device speech,
  suggested questions, corroboration timeline, pickup-pattern curve, framing
  matrix, source ledger
- An editorial front page: live ticker, lead bento, fastest-moving ranking,
  confirmed-vs-unconfirmed split and a topic browser
- The Briefing, topic insights (corroboration mix, most active newsrooms), a
  searchable and sortable source directory
- Briefs validated before display: claims or facts attributed to outlets outside
  the story are dropped
- SEO: generated share cards per page (a story's card carries its newsroom
  count), JSON-LD graphs with breadcrumbs, evidence-first descriptions, sitemap
  with images, real RSS alternates, `llms.txt`, `security.txt`, SVG favicon and
  a manifest with shortcuts; previews and branch deployments excluded from
  indexing
- Sharing that carries the evidence: the system share sheet on phones, and on
  desktop a menu with copy link, downloadable story card and intent links for
  WhatsApp, X, Bluesky, Threads, LinkedIn, Telegram, Reddit and email. The
  pre-filled text leads with the newsroom count, links are UTM-tagged, and no
  network SDK is loaded
- Video badges: publisher video is detected at ingest (og:video, player
  embeds, feed media, /video/ pages) and counted per newsroom. Cards say a
  story has video and the source ledger links "Watch at <outlet>". Ultra News
  never re-hosts or plays publisher video
- Topics from two signals and a vote: where the publisher filed the piece
  (URL section, RSS categories, feed section, the outlet's beat) plus what
  the text is about, then one vote per publisher to decide a story's primary
  topic. Untagged live stories fell from 28%; coupon and promo-code pages are
  dropped at ingest
- Topic pages with a pulse: today against the beat's own norm, a week's
  sparkline, how much is confirmed, the leading story, and the beats it runs
  into (`/api/v1/topics`)
- Source health with circuit breaker, conditional GET and transient-error retry
- Question answering with story-level retrieval, streamed answers, numbered
  citations, story scope, follow-up conversations and a semantic answer cache
- Built for phones: Ask opens as a swipe-to-dismiss bottom sheet with the
  follow-up box pinned within thumb reach, ask by voice and listen to answers
  (on-device speech APIs, hidden where unsupported), a floating Ask button that
  tucks away while reading, the story's evidence as a swipeable strip, touch-
  sized citations, 16px inputs (no iOS zoom) and safe-area padding
- Outbound RSS per edition
- Tiered retention ordered to run at a storage cap, safe compaction, a database
  budget report on every CI run, Prometheus metrics, request correlation
- Pluggable LLM providers with presets and per-model fallback chains, so free-tier
  quota exhaustion degrades answer quality instead of removing the feature. The
  Groq preset runs `openai/gpt-oss-120b` → `gpt-oss-20b` (the Llama models it
  used were retired on 2026-08-16), with reasoning-model handling
- Runs with no Celery worker (`manage.py run_pipeline`), which is what makes the
  zero-cost deployment possible without dropping anything

### Known limits

- **Cross-lingual & ultra-divergent paraphrases still miss at zero API cost.** Stage-2 entity/frame verification (`core/event_verifier.py`) rescues aliases like `CBN` ↔ `Apex Bank` and `Fed` ↔ `Powell` (`0.609 → 0.909` F1 on the 62-pair benchmark), but genuinely novel metaphors outside the `[0.71, 0.85)` recall floor still stay separate unless an optional cross-encoder (`CLUSTERING_CROSS_ENCODER_ENABLED=1`) is enabled.
- **Publisher independence is inferred from domains**, so outlets under common corporate ownership count separately. Feeds sharing a domain — "BBC News" and "BBC World" — are correctly counted once; the UI derives this in one place (`frontend/lib/outlets.ts`).
- **Wire syndication detection is precision-biased**: explicit wire datelines/bylines and high shingle containment (`>= 0.45`) are flagged as reprints, while heavily rewritten wire pickups remain counted as original.
- Coverage skews toward English-language feeds.

See [docs/ROADMAP.md](docs/ROADMAP.md) for what is deliberately not done, and why.

---

## Documentation

| Document | Covers |
| --- | --- |
| [docs/engineering/two-stage-news-clustering.md](docs/engineering/two-stage-news-clustering.md) | Why cosine similarity fails at news clustering, gray-zone verification, 62-pair eval (`0.609 → 0.909` F1) |
| [docs/engineering/zero-dollar-ai-pipeline-postmortem.md](docs/engineering/zero-dollar-ai-pipeline-postmortem.md) | Production postmortem across Neon, Koyeb, Vercel, and GitHub Actions |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to add labeled pairs to the open clustering benchmark & curated OPML packs |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, clustering, caching, performance, security |
| [docs/AI.md](docs/AI.md) | How the AI works end to end — embeddings, retrieval, prompts, providers, limits |
| [docs/ROADMAP.md](docs/ROADMAP.md) | What is deliberately not done, and why |
| [docs/SOP.md](docs/SOP.md) | Working conventions |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Running it, both topologies, anti-inactivity ops, and watchlist alerts |
| [docs/incidents/2026-09-neon-capacity.md](docs/incidents/2026-09-neon-capacity.md) | The Neon storage and transfer incident: timeline, causes, fixes, runbook |

---

## License

MIT License © 2025–2026 Ultra News
