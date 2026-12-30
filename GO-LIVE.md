# Go Live — `$0/month` V7 Deployment, Step by Step

A follow-along walkthrough for deploying **Ultra News V7** into production at zero cost with every feature live: **261 global multilingual feeds across 19 languages**, Go `ingestd` + fixed-round-trip batch clustering, low-RAM `Xenova/multilingual-e5-small`, Hierarchical Subjective Logic `(b, d, u, K)`, Cascade DAGs, Ed25519 cryptographic receipts, Remote MCP `5.1.0`, Cloudflare Edge Shield + Cron Dispatcher + R2 RawDocs/failover, Studio Broadcast Audio, and Wire Room v2 `/ask`.

For the full reference (including Self-Hosted Docker/VPS + Celery), see **[`DEPLOYMENT.md`](DEPLOYMENT.md)**.

**Time:** ~40 minutes (most of it waiting on the first Koyeb Docker build).  
**Cost:** `$0/month` (no paid plans required).

| # | Step | Platform | Time |
| :---: | :--- | :--- | :---: |
| 0 | [Generate secrets](#step-0--generate-your-secrets) | Local terminal | 1 min |
| 1 | [Database (`pgvector`)](#step-1--database-neon--co-located-region) | Neon | 3 min |
| 2 | [AI & Audio keys (optional)](#step-2--ai--audio-keys-optional) | Groq / Gemini | 2 min |
| 3 | [Backend API](#step-3--backend-api-koyeb) | Koyeb (`fra`) | 12 min |
| 4 | [Cloudflare Edge Shield, Cron & R2](#step-4--cloudflare-edge-shield--r2-egress-shield--audio) | Cloudflare | 5 min |
| 5 | [Batch Pipeline](#step-5--batch-pipeline-github-actions) | GitHub Actions | 5 min |
| 6 | [Frontend](#step-6--frontend-vercel) | Vercel | 4 min |
| 7 | [Connect CORS & Revalidation](#step-7--connect-cors--site-urls) | Koyeb | 2 min |
| 8 | [End-to-End Verification](#step-8--verify-every-layer) | Terminal + Browser | 4 min |
| 9 | [Optional: Redis & Watchlist Alerts](#step-9--optional-upstash-redis--watchlist-alerts) | Upstash / Webhooks | optional |

> **Co-location matters:** Pick the **same region** for Neon (`aws-eu-central-1` Frankfurt) and Koyeb (`fra` Frankfurt) to minimize query latency and keep network transfer tidy.

---

## Step 0 — Generate Your Secrets

```bash
python3 -c "import secrets; print('SECRET_KEY          =', secrets.token_urlsafe(64))"
python3 -c "import secrets; print('ADMIN_API_KEY       =', secrets.token_urlsafe(32))"
python3 -c "import secrets; print('METRICS_TOKEN       =', secrets.token_urlsafe(24))"
python3 -c "import secrets; print('REVALIDATE_SECRET   =', secrets.token_urlsafe(24))"
python3 -c "import secrets; print('INTERNAL_API_TOKEN  =', secrets.token_urlsafe(32))"
python3 -c "import secrets; print('AUDIO_UPLOAD_TOKEN  =', secrets.token_urlsafe(24))"
```

Keep these in a local scratch note — never commit them. With `DEBUG=0`, Django **refuses to boot** if `SECRET_KEY` is unset.

*(Note: Ed25519 receipt signing keys are derived automatically via `HKDF-SHA256` from `SECRET_KEY` unless you set an explicit `RECEIPT_ED25519_PRIVATE_KEY`.)*

---

## Step 1 — Database (Neon — Co-Located Region)

1. [neon.tech](https://neon.tech) → **New Project** → PostgreSQL **16**, region **`aws-eu-central-1` (Frankfurt)** (matching Koyeb `fra`).
2. Open **SQL Editor** and enable `pgvector`:
   ```sql
   CREATE EXTENSION IF NOT EXISTS vector;
   ```
3. Under **Connection Details**, copy the **Pooled** connection string (`-pooler` hostname) as `DATABASE_URL`:
   ```text
   postgresql://user:pass@ep-xxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require
   ```

---

## Step 2 — AI & Audio Keys (Optional)

**Ultra News runs 100% cleanly without any AI keys.** Briefs, `/briefing`, and `/ask` fall back to deterministic extractive synthesis, all V7 forensic kernels (Cascade DAG, Subjective Logic, Framing `JSD_2`, Ed25519 receipts) run purely in Python, and audio falls back to local **Kokoro-82M ONNX** on GitHub Actions.

For full LLM synthesis & studio voice:
- **Groq (free tier, no card):** [console.groq.com/keys](https://console.groq.com/keys) → `LLM_PROVIDER=groq`, `LLM_API_KEY=gsk_...` (`openai/gpt-oss-120b` → `openai/gpt-oss-20b`).
- **Gemini (optional — Stage-3 clustering judge + Gemini 3.8 Flash TTS):** [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → `GEMINI_API_KEY=...`.

---

## Step 3 — Backend API (Koyeb)

1. [koyeb.com](https://koyeb.com) → **Create Web Service** → **GitHub** → your repository.
2. Build & instance settings:

| Field | Value |
| :--- | :--- |
| Builder | **Dockerfile** |
| Work directory | `backend` |
| Dockerfile location | `Dockerfile` |
| Instance | **Free** (`512 MB` RAM, `0.1 vCPU`) |
| Region | **Frankfurt (`fra`)** (co-located with Neon) |
| Port | **Leave Koyeb's default** (`$PORT`) |
| Health check path | **`/api/v1/health/live`** *(never `/api/v1/health` — stale ingest would trigger restart loops)* |

3. Environment variables:

```bash
DEBUG=0
SECRET_KEY=<step 0>
ADMIN_API_KEY=<step 0>
METRICS_TOKEN=<step 0>
INTERNAL_API_TOKEN=<step 0>
REVALIDATE_SECRET=<step 0>
DATABASE_URL=<step 1 pooled Neon URL>
ALLOWED_HOSTS=<exact Koyeb hostname from dashboard>

# Neon handles connection pooling
DB_CONN_MAX_AGE=0
DB_DISABLE_SERVER_SIDE_CURSORS=1

# Single ASGI worker (~274 MB model RSS / ~365 MB total with warmed multilingual-e5-small)
WEB_CONCURRENCY=1
CACHE_BACKEND=locmem

# Global daily ceilings for public demos
MAX_ASK_DAILY_REQUESTS=100
MAX_SYNTHESIS_DAILY_REQUESTS=50

# Optional LLM (omit both for keyless mode)
LLM_PROVIDER=groq
LLM_API_KEY=<step 2>
```

Deploy (~10 minutes on first build; `Xenova/multilingual-e5-small` `onnx/model_quantized.onnx` + `sentencepiece.bpe.model` are baked into the image). Wait for **Healthy** and note your Koyeb URL (`https://<your-app>.koyeb.app`).

---

## Step 4 — Cloudflare Edge Shield & R2 (Egress Shield + Audio)

This layer keeps Neon Postgres well below `1%` of its 5 GB monthly egress quota, verifies Ed25519 receipts at 300+ PoPs in `<1 ms`, accepts real-time WebSub pushes, offloads gzipped `raw-docs/` HTML from Neon, serves `STALE-R2-FALLBACK` cold-failover snapshots, runs a 10-minute backlog-aware ingestion dispatcher, and hosts mastered `-16 LUFS` audio MP3s with `$0` egress.

1. Create an R2 bucket named `ultra-news-audio` in your Cloudflare dashboard (or via `npx wrangler r2 bucket create ultra-news-audio`).
2. Update `ORIGIN_URL` in [`workers/edge-shield/wrangler.jsonc`](workers/edge-shield/wrangler.jsonc) to your Koyeb URL and deploy the Edge Shield Worker:
   ```bash
   npx wrangler deploy --config workers/edge-shield/wrangler.jsonc
   ```
   Verify it responds at `https://ultra-news-edge.<your-subdomain>.workers.dev/api/v1/stories?limit=3` (returning `X-UltraNews-Edge-Cache: MISS`, then `HIT` on retry).
3. Deploy the Audio & Private RawDocs CDN (`workers/audio-cdn/`) bound to `ultra-news-audio` and set `AUDIO_UPLOAD_TOKEN` (`npx wrangler secret put AUDIO_UPLOAD_TOKEN`).
4. Deploy the 10-minute Cron Dispatcher (`workers/cron-dispatcher/`) and set `GITHUB_DISPATCH_TOKEN` (fine-grained PAT with `Actions: Read and write` on your repo) via `npx wrangler secret put GITHUB_DISPATCH_TOKEN`.

---

## Step 5 — Batch Pipeline (GitHub Actions)

In GitHub → **Settings → Secrets and variables → Actions → New repository secret**, add:

| Secret | Value |
| :--- | :--- |
| `DATABASE_URL` | Step 1 pooled Neon string |
| `SECRET_KEY` | Step 0 |
| `API_URL` | Your Koyeb URL (`https://<your-app>.koyeb.app`) — used by `keepalive.yml` |
| `LLM_API_KEY` | Step 2 *(optional; omit for keyless)* |
| `GEMINI_API_KEY` | Step 2 *(optional; Stage-3 judge + Gemini 3.8 Flash TTS)* |
| `AUDIO_STORAGE_URL` | Your Cloudflare R2 audio worker URL *(optional)* |
| `AUDIO_UPLOAD_TOKEN` | Step 0 *(optional; matches audio CDN secret)* |

Trigger **Actions → Pipeline — ingest, cluster, momentum → Run workflow**.

`pipeline.yml` automatically seeds all **261 live feeds & 9 categories**, polls them concurrently via Go `ingestd` (`-concurrency 32`, `<= 14` days freshness guard), runs fixed-round-trip multilingual V6 clustering (`2.6` queries/article), lazily deep-fetches promoted/primary articles into R2, computes V7 Cascade DAGs + Subjective Logic + trajectories, synthesizes briefs, masters chaptered studio audio, and prints `db_report`.

**Active scheduled workflows:**
- `ingest.yml` — every 10 min via Cloudflare Cron Dispatcher (20m fallback): Go `ingestd` + fast batch cluster + lazy R2 enrich
- `pipeline.yml` — hourly (`:00` via CF Cron / `:17` fallback): full editorial reconciliation, LLM judge, V7 forensics, briefing + audio, alerts, `db_report` (supports `reembed_days` on demand)
- `maintenance.yml` — daily `04:17 UTC`: cap-safe retention + Neon compaction + R2 raw-doc GC, Trust Graph, source health, `db_report`
- `keepalive.yml` — every 15 min fallback alongside Cloudflare `ultra-news-audio`'s 5-minute keepalive

---

## Step 6 — Frontend (Vercel)

1. [vercel.com](https://vercel.com) → **Add New → Project** → import your repo.
2. Settings: **Framework**: Next.js · **Root directory**: `frontend`.
3. Environment variables:

```bash
# Server-side SSR / ISR / build fetches -> route through Cloudflare Edge Shield!
API_URL=https://ultra-news-edge.<your-subdomain>.workers.dev

# Browser / public MCP / SSE / Ask / JWKS links -> canonical Koyeb origin (no trailing slash)
NEXT_PUBLIC_API_URL=https://<your-app>.koyeb.app

# Canonical site URL (metadataBase, OG cards, sitemap.xml, robots.txt)
NEXT_PUBLIC_APP_URL=https://<your-app>.vercel.app

# Server-only secrets — NEVER prefix with NEXT_PUBLIC_
INTERNAL_API_TOKEN=<step 0>
REVALIDATE_SECRET=<step 0>
```

Deploy and copy your Vercel URL (`https://<your-app>.vercel.app`).

---

## Step 7 — Connect CORS & Site URLs

Back in **Koyeb → your service → Environment**, add:

```bash
FRONTEND_URL=https://<your-app>.vercel.app
SITE_URL=https://<your-app>.vercel.app
```

Redeploy Koyeb. Skipping `FRONTEND_URL` is the #1 cause of browser CORS blocks.

---

## Step 8 — Verify Every Layer

```bash
API=https://<your-app>.koyeb.app
EDGE=https://ultra-news-edge.<your-subdomain>.workers.dev
WEB=https://<your-app>.vercel.app

# 1. Liveness (200) and readiness (200 when fresh, 503 if degraded)
curl -fsS "$API/api/v1/health/live"
curl -fsS "$API/api/v1/health" | jq '{status, db, pending_clustering, sources_failing}'

# 2. Edge Shield cache (MISS -> HIT) & 261 seeded sources
curl -fsSI "$EDGE/api/v1/stories?limit=3" | grep -i x-ultranews-edge-cache
curl -fsS "$EDGE/api/v1/sources" | jq 'length'

# 3. Remote MCP 5.1.0 discovery (17 tools, 5 resources, 6 templates, 5 prompts)
curl -fsS "$API/api/v1/mcp" | jq '{version, tools: (.tools|length), resources: (.resources|length), templates: (.resourceTemplates|length), prompts: (.prompts|length)}'

# 4. Signed receipt verified at Cloudflare Edge (<1 ms, zero DB hit)
SLUG=$(curl -fsS "$EDGE/api/v1/stories?limit=1" | jq -r '.items[0].slug')
curl -fsS "$EDGE/api/v1/stories/$SLUG/receipt" \
  | curl -fsS -X POST "$EDGE/api/v1/receipts/verify" -H "Content-Type: application/json" --data-binary @- \
  | jq '{valid, key_id, proof_hash}'

# 5. Agent Markdown negotiation & security gates
curl -fsSI -H "Accept: text/markdown" "$WEB/briefing" | grep -iE '^(HTTP/|content-type)'
curl -s -o /dev/null -w "admin_unauth=%{http_code}\n" -X POST "$API/api/v1/admin/seed-db"   # Expect 401
curl -s -o /dev/null -w "metrics_unauth=%{http_code}\n" "$API/metrics"                      # Expect 401/403
```

Open `$WEB` in a browser and confirm:
- [ ] **The Wire** renders stories immediately (zero-JS SSR, Satoshi Variable typography) with `LiveTicker`
- [ ] A **Story Dossier** shows `(b, d, u, K)` `EpistemicGauge`, Cascade DAG, and **"Verify locally in browser"** passes via WebCrypto
- [ ] **`/track-record`** displays the corroboration funnel & publisher ledger
- [ ] **`/verify`** checks a claim and emits a signed receipt
- [ ] **`Cmd/Ctrl + K` Wire Room v2** streams cited answers

---

## Step 9 — Optional: Upstash Redis & Watchlist Alerts

- **Upstash Redis (optional):** Every page, MCP tool, `/ask`, and `/api/v1/stream` (which runs on coalesced Postgres `CorpusState` with `0` idle DB queries) works with `CACHE_BACKEND=locmem` at `WEB_CONCURRENCY=1`. Adding a free [Upstash](https://upstash.com) `REDIS_URL` only adds shared rate-limit/spend counters across multiple workers.
- **Signed Standard Webhooks / Telegram / Slack / Discord Alerts:** Add `WATCHLIST_RULES` + `ALERT_WEBHOOK_URL` + `ALERT_WEBHOOK_SECRET` (or `TELEGRAM_BOT_TOKEN`, `SLACK_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL`) to GitHub Actions secrets; `pipeline.yml` dispatches corroborated alerts automatically after each run.
- **External 5-Min Keepalive:** Point a free UptimeRobot or Better Stack monitor at `GET $API/api/v1/health/live` (5 min) and an alert check at `GET $API/api/v1/health` (15 min) so Koyeb stays permanently warm.
