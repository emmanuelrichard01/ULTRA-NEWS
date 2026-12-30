# Deployment Guide (V7 Reference)

> **Recommended `$0/month` Production Stack:** Vercel (Next.js 16 Static ISR) + Cloudflare Edge Shield & R2 (`ultra-news-edge`) + Koyeb `fra` (Django Ninja API, 512 MB) + Neon Postgres 16 + `pgvector` (`eu-central-1`) + GitHub Actions (hourly batch compute).
>
> **Self-Hosted / VPS Stack:** Docker Compose (PostgreSQL 16 + `pgvector` + Redis 7 + Celery Workers/Beat + Django Ninja + Next.js 16).
>
> Want a linear step-by-step recipe? Follow **[`GO-LIVE.md`](GO-LIVE.md)**.

---

## 1. The `$0/month` Production Topology (Live Reference Architecture)

Ultra News V7 runs with **zero paid infrastructure and zero disabled features** — including all 103 feeds, V6 4-stage event resolution, Subjective Logic `(b, d, u, K)`, Ed25519 receipts, Remote MCP `5.1.0`, Studio Broadcast Audio, coalesced SSE, and Wire Room v2 `/ask`:

```mermaid
flowchart LR
    GHA["GitHub Actions (Hourly :17, 7 GB RAM)"] -->|"Ingest, V6 Cluster, V7 Forensics"| NEON[("Neon Postgres 16 + pgvector (Frankfurt eu-central-1, 512 MB)")]
    GHA -->|"Upload -16 LUFS MP3"| R2[("Cloudflare R2 ($0 Egress)")]
    NEON -->|".defer() Projections"| KOYEB["Koyeb Free ASGI API (fra, 512 MB RAM, ~305 MB RSS)"]
    KOYEB -->|"Origin Fill + SSE/Ask/MCP"| EDGE["Cloudflare Edge Shield Worker (300+ PoPs SWR + sub-1ms Verify)"]
    EDGE <-->|"R2 Snapshots / STALE-R2-FALLBACK"| R2
    EDGE -->|"API_URL (Server ISR)"| VERCEL["Vercel Next.js 16 App Router (Pure Static ISR)"]
```

| Layer | Provider | Measured V7 Footprint | Why This Choice |
| :--- | :--- | :--- | :--- |
| **Frontend** | **Vercel** Free | 58/58 Static ISR routes | Global CDN, pure Static ISR (`revalidate = 60–300s`), `proxy.ts` Markdown negotiation. |
| **Edge Shield & Storage** | **Cloudflare Workers + R2** Free | `<1 ms` edge Ed25519 verify · 5 R2 failover snapshots · 48h audio CDN | Cuts Neon Postgres egress by `>90%` (live measured: **`26.55 MB` = `0.52%`** of 5 GB cap) and serves `STALE-R2-FALLBACK` during cold starts. |
| **API & MCP Server** | **Koyeb** Free (`fra`, 512 MB RAM) | `~292–305 MB` steady-state RSS (`WEB_CONCURRENCY=1`) | Co-located in Frankfurt with Neon; fits warmed `bge-small-en-v1.5` (`threads=2`) with `~200 MB` headroom. |
| **Database** | **Neon** Free (`aws-eu-central-1`, 512 MB) | **`33.0 MB` / `512 MB` (6%)** disk · **`26.55 MB` / `5 GB` (0.52%)** egress | Postgres 16 + `pgvector` HNSW; cap-safe retention keeps live + indexes `< 290 MB` indefinitely. |
| **Batch Compute** | **GitHub Actions** (`ubuntu-latest`) | 7 GB RAM, 4 vCPU, ~14 min full run (`--cluster-seconds 420`) | Heavy embedding, ONNX Cross-Encoder, Kokoro-82M TTS, and retention run off the 512 MB API host. |
| **LLM & TTS** | **Groq** / **Gemini** / **Keyless** | Optional (`LLM_PROVIDER=none` supported) | Keyless extractive fallback + local Apache-2.0 Kokoro-82M ONNX audio failover. |

### 1.1 Neon Postgres (`aws-eu-central-1`)
1. Create a Postgres 16 project in **`aws-eu-central-1` (Frankfurt)** to co-locate with Koyeb `fra`.
2. Run `CREATE EXTENSION IF NOT EXISTS vector;` in the SQL Editor.
3. Use the **Pooled** connection string (`-pooler`) for `DATABASE_URL` and set `DB_CONN_MAX_AGE=0` + `DB_DISABLE_SERVER_SIDE_CURSORS=1`.

### 1.2 Koyeb ASGI API (`fra`)
- **Builder:** Dockerfile · **Work directory:** `backend` · **Instance:** Free (`512 MB`, `fra`) · **Port:** leave Koyeb default (`$PORT`).
- **Health check path:** **`/api/v1/health/live`** *(always use `/health/live` for orchestrators — `/health` returns `503` on stale ingest, which restarting the container cannot fix)*.
- **Critical memory invariant:** Keep `WEB_CONCURRENCY=1` (1 ASGI worker = `~305–349 MiB` RSS; 2 workers = `587 MiB` → OOM on 512 MB). The `BAAI/bge-small-en-v1.5` model is baked into the Docker image at build time and warmed at ASGI boot (`config/asgi.py`).
- **Anti-sleep:** `.github/workflows/keepalive.yml` pings `/api/v1/health/live` every 15 minutes as a backstop; add a free 5-minute external monitor (UptimeRobot / Better Stack) on `/api/v1/health/live` (and an alert on `/api/v1/health`) so Koyeb's 60-minute idle sleep never triggers.

### 1.3 Cloudflare Edge Shield Worker (`workers/edge-shield/`) & R2 Audio CDN
- Create R2 bucket `ultra-news-audio` in your Cloudflare account.
- Deploy Edge Shield:
  ```bash
  npx wrangler deploy --config workers/edge-shield/wrangler.jsonc
  ```
- Bindings (`wrangler.jsonc`): `SNAPSHOT_BUCKET -> ultra-news-audio`, `ORIGIN_URL -> https://<your-koyeb-app>.koyeb.app`, cron `*/10 * * * *`.
- Edge Shield caches public read routes (`/api/v1/stories*`, `/api/v1/topics`, `/api/v1/briefing*`, `/api/v1/track-record`, `/api/v1/sources*`, `/api/v1/corrections`, `/api/v1/methodology*`, `/api/v1/.well-known/*`, `/api/v1/feeds/*`), forwards `X-Internal-Token` on cache MISS, bypasses `/api/v1/stream`, `/api/v1/ask`, `/api/v1/verify`, `POST /api/v1/mcp`, and `/api/v1/admin/*`, and verifies `POST /api/v1/receipts/verify` in `<1 ms` at the edge.

### 1.4 Vercel Frontend (`frontend/`)
- **Root directory:** `frontend` · **Framework:** Next.js 16.
- Set **`API_URL`** (server-side only) to your **Cloudflare Edge Shield URL** (`https://ultra-news-edge.<subdomain>.workers.dev`) so all Next.js build/SSR/ISR/Markdown/OG fetches hit Cloudflare's 300+ PoP cache instead of draining Neon egress.
- Set **`NEXT_PUBLIC_API_URL`** to your **canonical Koyeb URL** (`https://<your-app>.koyeb.app`, no trailing slash) so browser `/ask`, SSE `/stream`, `/verify`, `/admin/editorial`, and public MCP links resolve directly to the origin.
- Set **`INTERNAL_API_TOKEN`** and **`REVALIDATE_SECRET`** server-side only (never `NEXT_PUBLIC_`).

### 1.5 GitHub Actions Workflows (`.github/workflows/`)
| Workflow | Schedule | Responsibilities |
| :--- | :--- | :--- |
| **`pipeline.yml`** | Hourly (`17 * * * *`) + `workflow_dispatch` | Migrations, 103-feed ingest (`<= 14d` freshness guard), V6 4-stage clustering (`--cluster-seconds 420`), V7 Cascade/Subjective Logic/Framing/Trajectory, brief synthesis (`--synthesize 4`), chaptered `-16 LUFS` studio audio (`--story-audio 8`), signed watchlist alerts, daily retention (`03:17 UTC`), and `db_report`. |
| **`maintenance.yml`** | Daily (`17 4 * * *`) | Topic calibration, cap-safe retention + headroom-verified `VACUUM FULL` compaction (`--apply --compact`), Trust Graph refresh (`compute_trust`), source-health audit (`validate_sources`), and `db_report`. |
| **`keepalive.yml`** | Every 15 min (`7,22,37,52 * * * *`) | Retried liveness ping against `API_URL/api/v1/health/live`. |
| **`ci.yml`** | Push & PR to `main` | `ruff==0.16.1`, migration check, `554` zero-network pytest tests, V6 72-pair + 3-wave clustering benchmark, `13/13` strict editorial evals, and Next.js 16 typecheck/lint/build. |

> **GitHub 60-day cron pause:** GitHub disables scheduled workflows after 60 days without repo commits; re-enable anytime with `gh workflow enable pipeline.yml maintenance.yml keepalive.yml`.

---

## 2. Self-Hosted / Docker Compose Topology (VPS / Dedicated Host)

For full control with Celery workers + Redis 7 + local PostgreSQL 16 (`pgvector`):

```bash
git clone https://github.com/emmanuelrichard01/ULTRA-NEWS.git
cd ULTRA-NEWS
cp .env.example .env
# Edit .env with strong SECRET_KEY, ADMIN_API_KEY, and optional LLM_PROVIDER/LLM_API_KEY
make setup      # build containers, migrate, seed 103 feeds & 9 categories
make pipeline   # populate initial corroborated stories & briefing immediately
```

Docker Compose runs five services: `db` (`pgvector/pgvector:pg16`), `redis` (`redis:7-alpine`), `backend` (Django Ninja ASGI), `celery-worker` + `celery-beat`, and `frontend` (Next.js 16 standalone). On a VPS with `>= 2 GB` RAM, you may enable `CLUSTERING_CROSS_ENCODER_ENABLED=1`, raise `WEB_CONCURRENCY`, and optionally set `RETENTION_ENABLED=0` for a permanent archive.

*(Legacy note: If migrating away from an older Render service, disable Auto-Deploy or delete the old Render service once Koyeb + Vercel are live so pushes to `main` stop triggering obsolete builds.)*

---

## 3. Complete Environment Variables Reference

### Required When `DEBUG=0` (Fail-Closed Startup)
| Variable | Purpose |
| :--- | :--- |
| `SECRET_KEY` | Signs sessions, CSRF tokens, and derives default Ed25519 signing key via `HKDF-SHA256` (zero secret bits exposed in JWKS). App refuses to start if unset when `DEBUG=0`. |
| `DATABASE_URL` | PostgreSQL 16 + `pgvector` connection string (pooled URL for Neon / PgBouncer). |
| `ALLOWED_HOSTS` | Comma-separated API hostnames (container's own `socket.gethostname()` is auto-appended for platform probes). |
| `FRONTEND_URL` | Exact Vercel / frontend origin for CORS (no trailing slash). |
| `SITE_URL` | Canonical public frontend URL for RSS/Podcast/Atom item permalinks. |
| `ADMIN_API_KEY` | Constant-time `X-Admin-Key` auth for `/admin/editorial` and admin endpoints. |
| `GITHUB_OIDC_REPOSITORY` | Required to accept OIDC tokens on `/admin/trigger-ingest` (pins strictly to `owner/repo`). |

### Backend Optional & V7 Feature Variables
| Variable | Default / Example | Purpose |
| :--- | :--- | :--- |
| `INTERNAL_API_TOKEN` | random 32B secret | Exempts Next.js SSR/ISR & Edge Shield cache-MISS reads from per-IP rate limiting (never `/ask`, never writes). |
| `REVALIDATE_SECRET` | random 24B secret | Authorizes on-demand Next.js ISR tag purges (`/api/revalidate`). |
| `RECEIPT_ED25519_PRIVATE_KEY` | *(optional; HKDF from `SECRET_KEY`)* | Explicit base64url/hex 32-byte Ed25519 seed for `ultranews-receipt-v1` signing. |
| `CACHE_BACKEND` / `REDIS_URL` | `locmem` (single worker) or `redis://...` | Redis is optional at `WEB_CONCURRENCY=1`; coalesced SSE `/api/v1/stream` and `CorpusState` invalidation use Postgres. |
| `DB_CONN_MAX_AGE` / `DB_DISABLE_SERVER_SIDE_CURSORS` | `0` / `1` | Required behind Neon / PgBouncer transaction pooling. |
| `WEB_CONCURRENCY` | `1` | Keep `1` on 512 MB hosts (~305 MB RSS). |
| `LLM_PROVIDER` / `LLM_API_KEY` | `groq` \| `cerebras` \| `openrouter` \| `gemini` \| `openai` \| `ollama` \| `none` | Leave `LLM_MODEL` blank to use preset fallback chains; omit key for first-class keyless extractive mode. |
| `GEMINI_API_KEY` | *(optional)* | Powers Stage-3 narrow-band clustering judge (`gemini-3.5-flash-lite`) and primary Studio Audio (`gemini-3.8-flash-tts`). |
| `TTS_PROVIDER` | `auto` (`gemini` \| `kokoro` \| `none`) | `auto` uses Gemini 3.8 Flash TTS with automatic whole-briefing failover to local Kokoro-82M ONNX (`bm_george`). |
| `AUDIO_STORAGE_URL` / `AUDIO_UPLOAD_TOKEN` | Cloudflare R2 audio worker URL + token | Hosts mastered `-16 LUFS` chaptered MP3s with HTTP `206` seeking and `48h` auto-prune. |
| `WATCHLIST_RULES` / `ALERT_WEBHOOK_URL` / `ALERT_WEBHOOK_SECRET` | JSON rule list + `https://` URL + `whsec_...` | Corroboration-gated Standard Webhooks HMAC-SHA256 alerts (also supports `TELEGRAM_BOT_TOKEN`, `SLACK_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL`). |
| `DATABASE_BUDGET_MB` / `RETENTION_*_DAYS` | `512` / Raw `3d`, Payload `14d`, Uncorroborated `10–30d`, StatusEvents `90d` | Cap-safe retention (`DELETE -> VACUUM -> batched UPDATE`) keeping live + indexes `< 290 MB`. |
| `METRICS_TOKEN` / `METRICS_ALLOWED_IPS` | random token | Locks down `/metrics` Prometheus scrape endpoint. |
| `TRUST_PROXY_HEADERS` | `0` (set `1` only behind trusted proxy) | Prevents `X-Forwarded-For` rate-limit spoofing. |

### Frontend Variables (Vercel)
| Variable | Scope | Purpose |
| :--- | :---: | :--- |
| `API_URL` | Server-only | Cloudflare Edge Shield URL (`https://ultra-news-edge.<subdomain>.workers.dev`) for SSR/ISR/Markdown/OG fetches. |
| `NEXT_PUBLIC_API_URL` | Public | Canonical backend origin (`https://<your-app>.koyeb.app`, no trailing slash) for browser `/ask`, SSE `/stream`, `/verify`, and MCP links. |
| `NEXT_PUBLIC_APP_URL` | Public | Canonical web URL (`https://ultra-news.vercel.app`) for `metadataBase`, OG tags, `sitemap.xml`, `robots.txt`. |
| `INTERNAL_API_TOKEN` | Server-only | Must match backend; never prefix `NEXT_PUBLIC_`. |
| `REVALIDATE_SECRET` | Server-only | Must match backend. |
| `IMAGE_HOST_ALLOWLIST` | Server-only | Explicit publisher CDN hostnames for `/api/image-proxy` (never `**`). |

---

## 4. Monitoring, Health Endpoints & Troubleshooting

| Endpoint | Behavior | Where to Point It |
| :--- | :--- | :--- |
| `GET /api/v1/health/live` | Pure process liveness (`200`, touches no DB/cache) | **Koyeb health check & 5-minute keepalive monitors** |
| `GET /api/v1/health` | Deep readiness (`503` if DB/cache down, ingest stale, or clustering backlog rising) | **Alerting dashboards (UptimeRobot / Better Stack)** |
| `GET /metrics` | Prometheus metrics (gated by `METRICS_TOKEN`) | Alert first on `ultranews_articles_pending_clustering` |

| Symptom | Root Cause | Fix |
| :--- | :--- | :--- |
| Neon egress rising toward 5 GB | Vercel server fetches bypassing Edge Shield | Set Vercel `API_URL=https://ultra-news-edge.<subdomain>.workers.dev` and verify `X-UltraNews-Edge-Cache: HIT`. |
| Browser shows blank stories / console CORS error | `FRONTEND_URL` unset or has trailing slash | Set exact `FRONTEND_URL=https://<your-app>.vercel.app` on Koyeb and redeploy. |
| Koyeb `404: No active service` or boot loop | Port mismatch or health check pointed at `/health` | Leave Koyeb port default (`$PORT`) and set health check path to `/api/v1/health/live`. |
| Container OOM-killed | `WEB_CONCURRENCY > 1` on 512 MB RAM | Keep `WEB_CONCURRENCY=1`. |
| Stories stuck on `Wire` / backlog growing | Frozen feed or pipeline timeout | `MAX_INGEST_ARTICLE_AGE_DAYS=14` + `--cluster-seconds 420` prevent backlog stalls; run `python manage.py validate_sources --max-age-days 30` or `wirectl probe`. |
| `/metrics` publicly accessible | `METRICS_TOKEN` unset | Set `METRICS_TOKEN` on Koyeb and redeploy. |
