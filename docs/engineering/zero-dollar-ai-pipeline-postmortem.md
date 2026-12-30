# Production Postmortem of a $0 Distributed AI Pipeline: Brief Starvation, locmem Split-Brain, DataDome 200-OK Poisoning, and Keeping pgvector Under 512 MB

Running a continuous AI news intelligence pipeline on a $0 stack — **Neon Postgres + pgvector (512 MB cap)**, **Koyeb (512 MB RAM API)**, **Vercel (Next.js 16)**, **GitHub Actions (batch compute)**, and **Groq free tier** — looks clean on an architecture diagram.

In practice, it is a distributed systems stress test.

Not because the free tiers crash loudly, though Neon did when it hit 512 MB. The hardest failures were **silent**: every GitHub Actions job exited `0`, every Koyeb health check returned `200 OK`, every pytest suite passed green — yet briefs stopped generating, caches never invalidated across hosts, bot-challenge interstitials overwrote corroborated journalism, a 14-day backlog hid today's breaking news, browser MCP inspectors were blocked before reaching our view, `/sitemap.xml` failed XML parsing, and our Trust Graph stayed pinned at zero across every newsroom.

This postmortem documents the **six real production failures** diagnosed during our live audit, plus the **Neon 512 MB storage & egress recovery** that keeps a pgvector-backed corpus running indefinitely on free infrastructure — with the exact code fixes, migrations, and before/after measurements from this repository.

---

## The $0 Topology (and Why It Breaks Code Written for Celery + Redis)

Ultra News runs one codebase across two deployment topologies: a standard Docker/VPS stack (Celery workers + Celery Beat + Redis) and a **$0 worker-less, broker-less stack** where heavy batch work moves onto ephemeral GitHub Actions runners (`ubuntu-latest`: 7 GB RAM, 4 vCPU) while the Koyeb API stays a small 512 MB read-mostly server (holding the warmed 384d `BAAI/bge-small-en-v1.5` model at ~349 MiB RSS):

```mermaid
flowchart LR
    subgraph GHA["GitHub Actions · Ephemeral Runners (7 GB RAM · CACHE_BACKEND=locmem)"]
        PIPE["pipeline.yml · every 30 min<br/>run_pipeline --workers 8 --synthesize 4<br/>CELERY_DISPATCH_ENABLED=0"]
        MAINT["maintenance.yml · daily 04:17 UTC<br/>retention --apply --compact<br/>compute_trust · db_report"]
    end

    PG[("Neon Postgres 16 + pgvector<br/>512 MB Storage Cap<br/>CorpusState · BriefingSnapshot<br/>Story · Article · RawDocument")]

    subgraph SERVING["Public Serving Tier"]
        API["Koyeb Free Tier · 512 MB RAM<br/>Django Ninja ASGI · 1 worker<br/>CACHE_BACKEND=locmem · bge-small warmed"]
        WEB["Vercel · Next.js 16<br/>App Router RSC + ISR · sitemap.xml"]
    end

    LLM["Groq Free Tier<br/>gpt-oss-120b → gpt-oss-20b<br/>(Keyless Extractive Fallback)"]
    MCP["Browser MCP Inspectors & Agents<br/>Streamable HTTP /api/v1/mcp"]

    PIPE -->|"Ingest · Cluster · Synthesize · Briefing"| PG
    MAINT -->|"DELETE · VACUUM · Compact · Trust Graph"| PG
    PIPE -.->|"Briefs & Hourly Digest"| LLM
    PG --> API
    API -.->|"/ask SSE"| LLM
    API --> WEB
    MCP -->|"OPTIONS / POST JSON-RPC 2.0"| API
```

Almost every bug below came from one underlying fault line: **assumptions that hold when a long-lived worker shares Redis with the API break silently when batch jobs run in a short-lived CI process with `locmem` cache and no Celery Beat.**

---

## Failure 1: `_synthesize()` SQL Archive Starvation (`0 briefs written` → `4 briefs written`)

### Symptom
Consecutive 30-minute runs of `.github/workflows/pipeline.yml` (`python manage.py run_pipeline --workers 8 --synthesize 4`) finished green with healthy ingestion and clustering counts — and **`0 briefs written`**. Freshly corroborated stories landed on the site with no AI intelligence brief (`synthesis_status = 'idle'`), even though Groq quota was untouched.

### Root Cause
In `backend/core/management/commands/run_pipeline.py`, `_synthesize(limit)` previously sliced the top `limit * 4` stories across the entire archive by `-independent_count` **before** filtering eligibility in Python:

```python
# BEFORE — starved every new story once 16 historical mega-stories existed
candidates = (
    Story.objects
    .filter(status__in=[Story.Status.DEVELOPING, Story.Status.CORROBORATED])
    .order_by('-independent_count', '-last_updated_at')[:limit * 4]
)
for story in candidates:
    if not _should_resynthesize(story):
        continue
```

With `--synthesize 4`, `limit * 4` is `16`. The moment 16 historical mega-stories in the database had high `independent_count` (10–25 outlets) and `synthesis_status = COMPLETED` at their peak outlet count, those exact 16 rows occupied every slot of `[:16]` on every run. `_should_resynthesize(story)` returned `False` for all 16, the loop exited with `written = 0`, and **every newly developing 2–6 outlet story was permanently starved**.

A secondary `$0` quirk compounded operational visibility: inside `core/tasks.py`, `synthesize_story_brief` tracks `MAX_SYNTHESIS_DAILY_REQUESTS` in Django's cache. Under `CACHE_BACKEND=locmem`, an ephemeral Actions runner starts every run with an empty cache — so the daily counter resets to `0` on every invocation and `--synthesize 4` is the *only* actual inference spend ceiling on the cron path.

### Fix
In `backend/core/management/commands/run_pipeline.py` (`_synthesize()`), we pushed all eligibility predicates into SQL **before** ordering and slicing, scoped to a rolling 14-day `last_updated_at` window:

```python
cooldown_cutoff = timezone.now() - RESYNTHESIS_COOLDOWN
fresh_cutoff = timezone.now() - timedelta(days=14)
eligible = (
    Q(synthesis_status=Story.SynthesisStatus.IDLE)
    | (
        Q(independent_count__gte=F('synthesis_independent_count') + NEW_OUTLETS_BEFORE_RESYNTHESIS)
        & (Q(synthesized_at__isnull=True) | Q(synthesized_at__lte=cooldown_cutoff))
    )
)

candidates = (
    Story.objects
    .filter(
        status__in=[Story.Status.DEVELOPING, Story.Status.CORROBORATED],
        last_updated_at__gte=fresh_cutoff,
    )
    .exclude(synthesis_status=Story.SynthesisStatus.PENDING)
    .filter(eligible)
    .order_by('-independent_count', '-last_updated_at')[:limit * 4]
)
```

- **Verified result:** Live runs went immediately from **`0 briefs written`** to **`4 briefs written`** per slot.
- **Regression guard:** `test_synthesize_not_starved_by_completed_archive_mega_stories` in `backend/core/tests/test_production_fixes.py` seeds 25 completed 12-outlet mega-stories alongside one fresh 2-outlet story and asserts the fresh story is synthesized.

---

## Failure 2: `locmem` Split-Brain Across GitHub Actions and Koyeb (`CorpusState` + `BriefingSnapshot`)

### Symptom
To run without a paid Redis instance, both `pipeline.yml` and the Koyeb API set `CACHE_BACKEND=locmem`. Because `LocMemCache` lives inside process RAM, GitHub Actions and Koyeb had completely disjoint caches — creating three silent split-brain failures:

1. **Stale feeds and semantic answers:** After clustering new articles, `cluster_pending_articles()` called `answer_cache.invalidate_all()`, which incremented `ask:cache:generation` inside the Actions runner's local memory — and then the runner exited. Koyeb's API kept reading its own unchanging generation key (`feed:{current_generation()}:...` in `backend/api/api.py` and semantic lookup in `backend/core/services/answer_cache.py`), serving stale feed pages and stale `/ask` answers until TTL expiry.
2. **Warmed Briefings evaporated on job exit:** At the end of every batch pass, `run_pipeline.py` called `get_briefing_optional()` (`backend/core/services/briefing.py`) to pre-generate the hourly LLM Briefing. It burned a Groq call, wrote the JSON digest into runner `locmem`, and exited — throwing the entire briefing away. The first reader to visit `/briefing` on Koyeb suffered a cold cache miss and triggered a redundant LLM generation on the 512 MB API host.
3. **One-shot source registry deploys:** Updating `backend/core/source_registry.py` (adding 7 Tier-0 primary sources, fixing France 24's misattribution as AFP, setting `skip_deep_fetch=True`) had no cross-process marker to trigger a single automatic sync without wiping circuit-broken sources or user-imported OPML feeds on every cron run.

### Fix
We added two lightweight coordination tables in `backend/core/migrations/0023_v4_intelligence_and_state.py` (`backend/core/models.py`):

1. **`CorpusState(key PK, generation PositiveBigIntegerField, updated_at)`**:
   - `answer_cache.invalidate_all()` atomically increments `generation = F("generation") + 1` in Postgres and updates L1 `locmem`.
   - `answer_cache.current_generation()` reads from L1 `locmem` with a short **15-second TTL** (`_GENERATION_L1_TTL_SECONDS = 15`), falling back to a single primary-key lookup in Postgres. Koyeb sees every GitHub Actions generation bump within ≤15 seconds at ~4 tiny PK queries per minute — zero Redis required.
   - `core/seeding.py` (`sync_registry_if_changed()`) reuses `CorpusState` under `key="source_registry_hash"` storing a deterministic 60-bit SHA-256 fingerprint of `SOURCES`. After a deploy changes `source_registry.py`, `run_pipeline` applies the diff exactly once and leaves circuit-broken sources and OPML imports untouched on subsequent runs.
2. **`BriefingSnapshot(cache_key unique, window_hours, synthesis_type, model, payload JSONField, created_at)`**:
   - `build_briefing()` checks L1 `locmem` → L2 Postgres `BriefingSnapshot` (within the 1-hour `CACHE_SECONDS` window) → LLM generation only on a genuine miss, then persists to both L1 and L2 and prunes snapshots older than 7 days (~168 tiny rows, negligible under Neon's 512 MB cap).

- **Verified result:** Zero redundant cold Briefing LLM generations on Koyeb; bounded ≤15s cross-host cache invalidation with zero Redis dependency.
- **Regression guards:** `test_briefing_persists_across_locmem_process_boundary`, `test_corpus_generation_survives_locmem_process_boundary`, and `test_sync_registry_if_changed_runs_once_and_preserves_circuit_breaker` in `backend/core/tests/test_production_fixes.py`.

---

## Failure 3: HTTP 200-OK DataDome & Video-Blocker Interstitial Poisoning

### Symptom
Live corroborated story cards and `/briefing` summaries suddenly showed:

> *"JavaScript is disabled in your browser. Please enable JavaScript to proceed. A required part of this site couldn't load."* (from **Le Monde English**)

and:

> *"One of your browser extensions seems to be blocking the video player from loading. To watch this content, you may need to disable it on this site."* (from **France 24**)

### Root Cause
In `backend/core/services/scraper.py`, `RSSScraper._enrich()` deep-fetched each new article URL with `httpx`, called `response.raise_for_status()`, ran `trafilatura.extract()`, and replaced the RSS summary whenever `len(full_text) > len(entry['summary'])`.

Modern anti-bot WAFs like **DataDome** deliberately serve JavaScript challenge shells with **HTTP `200 OK`**, not `403` or `429`. Because the challenge boilerplate was longer than a concise RSS lede, `trafilatura` extracted the interstitial verbatim and overwrote the clean RSS summary. On France 24 pages, an embedded video-player warning sat at the top of the DOM and was extracted ahead of the opening paragraph.

The blast radius was wider than cosmetic text:
1. The poisoned excerpt got embedded into `Article.embedding`, corrupting clustering similarity and topic classification.
2. When that article was the earliest report in a cluster, `Story.summary` inherited the DataDome wall — so a 6-outlet corroborated story rendered a JavaScript error as its front-page summary and fed it into `/briefing`.

### Fix (Four-Layer Defense + Data Migration Backfill)
1. **Prevent at fetch time (`Source.skip_deep_fetch`, migration `0023`):** Added a boolean flag on `Source` and set `skip_deep_fetch: True` in `backend/core/source_registry.py` for known paywalled/WAF-gated domains (**Le Monde English**, **NYT World/Homepage/Technology**, **Washington Post World**, **The Economist**, **Vanguard Nigeria**) so we keep their clean RSS metadata instead of hammering guaranteed 403s or 200-OK WAF walls.
2. **Reject at extraction time (`is_interstitial_text()` in `backend/core/services/scraper.py`):** Scans the opening 600 characters of `trafilatura` output against 12 compiled interstitial patterns (`javascript is disabled in your browser`, `a required part of this site couldn't load`, `attention required | cloudflare`, `verify you are human`, `browser extensions seems to be blocking the video player`, etc.) and discards poisoned deep-fetches so the RSS summary survives. Separately, `_BOILERPLATE_PATTERNS` strips France 24's inline video-blocker sentence while keeping the real reporting paragraph right after it.
3. **Self-heal on cluster join and render:** `cluster_article()` (`backend/core/clustering.py`, lines 533–539) automatically replaces a poisoned `Story.summary` when any clean sibling article joins the cluster, and `_story_payload()` in `backend/core/services/briefing.py` refuses to render or pass interstitial text into the Briefing prompt.
4. **Retroactive DB scrub (`backend/core/migrations/0024_backfill_v4_data.py`):** One-time data migration scanning existing `Story.summary` rows matching DataDome / video-blocker substrings and replacing each with the earliest clean sibling article excerpt in the cluster. (Migration `0024` simultaneously fixed a second subtle rollout bug: migration `0023` added `Story.original_reporting_count` with `default=1`, which caused untouched pre-V4 20-outlet stories to report `1 original, 19 wire reprints` in MCP and RSS feeds until backfilled with `GREATEST(independent_count, 1)` where no article was flagged `is_syndicated=TRUE`.)

---

## Failure 4: Oldest-First 500-Article Clustering Backlog Starvation

### Symptom
After a 14-day period of workflow inactivity, ingestion resumed cleanly and pulled fresh articles from all active feeds — yet **today's breaking news stayed invisible on The Wire and Developing for hours**, sitting in Postgres with `Article.story_id IS NULL`.

### Root Cause
Two deliberate invariants from the Celery Beat architecture collided during batch recovery on GitHub Actions:

1. In `backend/core/tasks.py`, `cluster_pending_articles()` processes `Article.objects.filter(story__isnull=True).order_by('published_date')[:500]` — **oldest first**, capped at `MAX_ARTICLES_PER_CLUSTER_RUN = 500`. Both choices are intentional: oldest-first ensures the earliest outlet creates the `Story` and accurately receives `is_primary_source = True`, and the 500-row cap guarantees a Celery task finishes inside its 300-second Redis lock (`clustering_lock`).
2. Previously, `run_pipeline.py` called `cluster_pending_articles(deadline_seconds=options['cluster_seconds'])` **exactly once** per 30-minute cron run.

After 14 days of backlog, thousands of historical articles sat ahead of today's breaking news. Draining only 500 oldest articles every 30 minutes — while each new run ingested hundreds more fresh articles at the tail — starved today's breaking stories for hours.

*(This came on top of an earlier topology trap we had already fixed in `run_pipeline.py`: before explicitly setting `settings.CELERY_DISPATCH_ENABLED = False` and `settings.MOMENTUM_REFRESH_ON_CLUSTER = False`, every promoted story attempted `.delay()` against a non-existent Redis broker, blocking ~39 seconds per call on reconnect retries, while per-match momentum refreshes burned ~1.3s/match — reducing throughput to **70 articles in 25 minutes before job kill** vs **500 articles in 157 seconds** afterward.)*

### Fix
In `backend/core/management/commands/run_pipeline.py` (commit `6122579`, lines 123–131), `run_pipeline` now loops `cluster_pending_articles()` up to 20 passes (**up to 10,000 articles in a single run**) bounded by one shared monotonic `--cluster-seconds 900` deadline:

```python
cluster_deadline = time.monotonic() + options['cluster_seconds']
clustered = "Clustered 0 articles"
for _ in range(20):
    remaining = int(cluster_deadline - time.monotonic())
    if remaining <= 10:
        break
    clustered = cluster_pending_articles(deadline_seconds=remaining)
    if not Article.objects.filter(story__isnull=True).exists():
        break
```

Chronological ordering and the 300-second Celery lock stay intact, each 500-article pass commits cleanly and advances `CorpusState`, and a multi-thousand-article post-outage backlog drains straight through to live breaking news inside a single runner slot.

---

## Failure 5: `django-cors-headers` Intercepting Streamable HTTP `/api/v1/mcp` Preflights

### Symptom
Our public, read-only Streamable HTTP MCP endpoint (`/api/v1/mcp`, `backend/api/mcp_http.py`) worked cleanly over `curl`, Claude Desktop, and our first test suite — yet every browser-based MCP Inspector (`https://inspector.modelcontextprotocol.io`) failed immediately on CORS preflight.

### Root Cause
`mcp_endpoint()` explicitly handled `OPTIONS` preflights:

```python
if request.method == "OPTIONS":
    return _apply_mcp_headers(HttpResponse(status=204))
```

setting `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET, POST, OPTIONS`, and `Access-Control-Allow-Headers: Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version`.

The problem was middleware ordering in `backend/config/settings.py`:

```python
MIDDLEWARE = [
    ...
    'corsheaders.middleware.CorsMiddleware',   # runs BEFORE URL routing!
    'django.middleware.common.CommonMiddleware',
    ...
]

CORS_ALLOWED_ORIGINS = FRONTEND_URLS   # locked strictly to our Vercel domain
CORS_ALLOW_CREDENTIALS = True
```

When a browser sent an `OPTIONS /api/v1/mcp` preflight carrying `Origin: https://inspector.modelcontextprotocol.io` and `Access-Control-Request-Method: POST`, `django-cors-headers` intercepted it **before Django ever routed the request to `mcp_endpoint()`**. Because `inspector.modelcontextprotocol.io` was not in `CORS_ALLOWED_ORIGINS`, `CorsMiddleware` short-circuited with an empty `200 OK` and **no `Access-Control-Allow-Origin` header**, causing the browser to abort the connection.

And why did our initial unit test miss it? Because `client.options("/api/v1/mcp")` without `HTTP_ORIGIN` and `HTTP_ACCESS_CONTROL_REQUEST_METHOD` is not treated as a CORS preflight by `django-cors-headers`!

### Fix
One surgical line in `backend/config/settings.py` (line 192):

```python
# Let the public read-only Streamable HTTP MCP endpoint (/api/v1/mcp) handle
# its own wildcard CORS preflights for browser-based MCP inspectors/clients.
CORS_URLS_REGEX = r"^/(?!api/v1/mcp$).*$"
```

Every authenticated or credentialed API route keeps its strict `CORS_ALLOWED_ORIGINS` + `CORS_ALLOW_CREDENTIALS = True` boundary, while the stateless, cookie-less `/api/v1/mcp` route handles its own wildcard preflights cleanly.

- **Regression guard:** `test_mcp_http_discovery_cors_and_jsonrpc_lifecycle` in `backend/core/tests/test_opml_and_mcp.py` now sends a real cross-origin browser preflight (`HTTP_ORIGIN="https://inspector.modelcontextprotocol.io"`, `HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST"`, `HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type, mcp-protocol-version"`) and asserts `204` + `Access-Control-Allow-Origin: *`.

---

## Failure 6: 118 Unescaped `&` Image URLs Breaking `/sitemap.xml` + The Ghost Trust Graph

Two quieter production failures surfaced in the same audit:

### 6A. 118 Unescaped `&` Characters Breaking Next.js `/sitemap.xml`
`frontend/app/sitemap.ts` builds Next.js's `MetadataRoute.Sitemap` from editions, topics, static routes, and up to ~150 deduplicated stories (`record` + 2 pages of `latest`), attaching publisher lead photos via `images: [story.image_url]`.

Publisher image CDNs (BBC, Guardian, NYT, Al Jazeera, WordPress/Imgix resizers) routinely include multi-parameter query strings like `?w=1200&h=630&fit=crop`. **Next.js emits `images` entries verbatim inside `<image:loc>...</image:loc>` without XML-escaping.** In production, **118 image URLs containing bare `&` characters** broke strict XML parsing across the entire `/sitemap.xml` response (`xmlParseEntityRef: no name`), silently blocking Google Search Console from indexing any URL in the file.

**Fix (`frontend/app/sitemap.ts`, lines 24–31 & 99):** Escape `&`, `<`, `>`, `"`, and `'` via `escapeXml(story.image_url)` before handing URLs to Next.js.
- **Verified result:** `/sitemap.xml` parses as **100% valid XML with 168 URLs**.

### 6B. The Ghost Trust Graph (`0` → `40` Active Newsrooms)
Ultra News computes evidence-based newsroom reputation (`Source.articles_broken_first` and `Source.corroboration_rate`) in `backend/core/trust.py` via a single database aggregation query (`compute_trust_graph()`).

In `backend/config/settings.py`, `compute_trust_metrics` was scheduled exclusively inside `CELERY_BEAT_SCHEDULE` (`crontab(hour=3, minute=0)`). On the `$0` deployment, there is no Celery Beat process. Nothing ever errored; the columns simply stayed at **`0` broken first / `0.0%` corroboration rate** for every publisher while the Source Directory rendered them as live metrics.

**Fix:** Added `backend/core/management/commands/compute_trust.py` (`python manage.py compute_trust`) and wired it directly into `.github/workflows/maintenance.yml` (daily at `04:17 UTC`).
- **Verified result:** Trust Graph moved from **`0` computed sources** to **`40` active newsrooms** refreshed daily.

---

## Keeping pgvector Under Neon's 512 MB Free-Tier Cap

All six fixes above sit on top of our hardest infrastructure constraint: **Neon's 512 MB storage limit and monthly egress quota** (detailed in `docs/incidents/2026-09-neon-capacity.md`).

Measured on our running corpus, each article consumes **~9.2 KB** (dominated by the 384d `VectorField`, its pgvector HNSW index, `Article.content`, and the GIN-indexed `search_vector`) plus **~3.7 KB** per `RawDocument`. At ~1,000 articles/day across 40+ active feeds, that is **~4.6 GB/year** — meaning our original VPS retention defaults (`14d` raw text / `45d` payloads / `90d` uncorroborated stories) mathematically guaranteed hitting 512 MB.

When Neon hit 100% on September 8, 2026 (immediately following an August data-transfer lockout caused by loading every historical URL per source *before* conditional GET — burning ~0.4–0.5 GB/day even on `304 Not Modified`), three defects turned a quota alert into a self-locking outage:

1. **Retention deadlocked at 100% disk.** `run_retention()` originally ran `RawDocument DELETE` → `Article UPDATE` (blanking stale embeddings/content) → `Story DELETE`. Under PostgreSQL MVCC, an `UPDATE` writes new row versions before reclaiming old ones — so **the step meant to free space needed free space first**. It crashed with `could not extend file because project size limit (512 MB) has been exceeded`, and the `Story DELETE` after it (which reclaims the ~95% of rows that are single-source noise and writes in place without extending files) never ran.
2. **Our own database errors tripped publisher circuit breakers.** `scrape_single_source` caught `OperationalError: could not extend file`, logged it as a feed failure, and after 12 runs (`Source.FAILURE_THRESHOLD = 12`) deactivated healthy publishers like Politico.
3. **Plain `VACUUM` leaves physical file size high.** After recovery deleted 16,051 uncorroborated stories, purged 2,934 raw documents, and cleared 15,117 payloads, physical disk size still reported 92% because `VACUUM` marks pages reusable in place rather than shrinking files, while blind `VACUUM FULL` rewrites entire tables into new files and would blow straight past 512 MB.

### The Storage Architecture That Keeps Neon Stable

1. **Neon-sized retention windows in workflows** (`.github/workflows/pipeline.yml` & `maintenance.yml`):
   - `RETENTION_RAW_DOCUMENT_DAYS=3`
   - `RETENTION_ARTICLE_PAYLOAD_DAYS=14` (clears `Article.embedding` and `Article.content` while keeping the `Article` and `Story` rows linkable)
   - `RETENTION_UNCORROBORATED_STORY_DAYS=10` (corroborated 2+ outlet stories are kept indefinitely)
   - `DATABASE_BUDGET_MB=512`
2. **Full-disk-safe retention ordering (`backend/core/retention.py`):**
   - `DELETE` uncorroborated stories + articles first → `DELETE` old `RawDocument` rows → plain `VACUUM (ANALYZE)` to make freed pages reusable → **batched** `UPDATE` (`PAYLOAD_BATCH = 2000`) to blank old payloads into space just freed. Every step is isolated so one failure never skips the rest.
   - If `run_pipeline` hits a capacity signature (`project size limit`, `could not extend file`, `diskfull` in `core/storage.py`), it immediately triggers `_recover_capacity()` instead of waiting up to 24 hours for `maintenance.yml`.
3. **Database-error isolation & auto-recovery (`backend/core/storage.py`):**
   - `is_database_error()` walks the exception cause chain; DB errors are re-raised rather than charged against publishers, and `reactivate_sources_disabled_by_our_database()` restores any feed previously disabled by storage errors.
4. **Headroom-proven `VACUUM (FULL, ANALYZE)` (`compact_tables()` in `core/storage.py`):**
   - Runs smallest table first (`maintenance.yml`: `python manage.py retention --apply --compact`), and only rewrites a table when `live_mb * 1.8 <= (budget_mb - current_mb - 24)` and reclaimable gain is at least `16 MB`. Each successful compaction enlarges headroom for the next table.
5. **Egress cut via post-200 index lookup (`core/tasks.py` & `scraper.py`):**
   - Deduplication now queries `Article.objects.filter(url__in=candidates)` **only after** a conditional GET returns `200 OK` — a `304 Not Modified` transfers zero database URLs.
6. **Live vs on-disk visibility on every run (`manage.py db_report`):**
   - Prints both physical disk usage and live heap bytes (`pg_column_size`) into `GITHUB_STEP_SUMMARY` after every pipeline and maintenance run, raising `::warning::` when live data crosses 80% of budget.

**Steady-state production footprint on Neon:** **`285.8 MB` on disk / `512 MB` budget (`56%`)**, with **`133.9 MB` live data (`26%`)** and `151.9 MB` reusable in-place headroom.

---

## Before / After Scorecard

| Production Subsystem | Before Fix | After Fix | Guard / Verification |
| --- | --- | --- | --- |
| Story brief synthesis (`_synthesize`) | `0 briefs written` (archive starvation past 16 mega-stories) | **`4 briefs written`** per 30-min slot | `test_synthesize_not_starved_by_completed_archive_mega_stories` |
| Cross-host cache & briefing sync | `locmem` split-brain; stale feeds & thrown-away LLM briefings | **`CorpusState` (≤15s L1 TTL)** + **`BriefingSnapshot` L2** | `test_briefing_persists_across_locmem_process_boundary`, `test_corpus_generation_survives_locmem_process_boundary` |
| Interstitial / WAF hygiene | HTTP 200-OK DataDome & video-blocker walls in story summaries | **0 poisoned summaries** (`skip_deep_fetch` + `is_interstitial_text` + migration `0024`) | `test_interstitial_detection_and_video_blocker_stripping` |
| Post-outage backlog drain | 500 oldest articles/run starving live breaking news | **Up to 20 × 500 = 10,000 articles/run** within 900s budget | `run_pipeline.py` multi-batch deadline loop |
| Streamable HTTP MCP (`/api/v1/mcp`) | Browser preflight blocked by `CorsMiddleware` (`200`, no ACAO) | **`204 No Content` + `Access-Control-Allow-Origin: *`** | `test_mcp_http_discovery_cors_and_jsonrpc_lifecycle` |
| Next.js `/sitemap.xml` | Unparseable XML (**118 unescaped `&`** in `<image:loc>`) | **Valid XML · 168 URLs** (`escapeXml()`) | `frontend/app/sitemap.ts` + XML parser validation |
| Source Trust Graph | **`0`** sources computed (Celery Beat absent on `$0` path) | **`40` active newsrooms** updated daily (`maintenance.yml`) | `test_compute_trust_command_updates_source_metrics` |
| Neon Postgres + pgvector storage | **512 MB / 512 MB (100%)** lockouts + breaker cascade | **`285.8 MB` / `512 MB` (56%) · `133.9 MB` live (26%)** | `core/tests/test_capacity.py` + `manage.py db_report` |

---

## Five Operational Rules From Running $0 Pipelines

1. **Never slice in SQL before filtering eligibility in Python.** If the sort key correlates with already-processed records (`-independent_count`), head-of-line starvation is guaranteed the day your archive exceeds the slice size.
2. **If two processes share Postgres but not Redis, Postgres *is* your coordination bus.** Two tiny tables (`CorpusState` + `BriefingSnapshot`) and a 15-second L1 TTL gave us cross-host invalidation and shared LLM caching without adding a single managed service.
3. **Never trust HTTP `200 OK` from a publisher URL.** Treat every deep-fetched HTML body as untrusted until proven not to be a WAF challenge, and ensure downstream clustering and rendering self-heal if poisoned text ever slips past ingest.
4. **Always test CORS middleware with real external `Origin` and `Access-Control-Request-Method` headers.** Django's test client happily routes a bare `OPTIONS` call straight into your view while `django-cors-headers` silently kills real browser preflights in production.
5. **Design database retention to succeed at 100% disk.** Order `DELETE` → `VACUUM` → batched `UPDATE`, isolate DB errors from upstream circuit breakers, and alert on *live* bytes rather than physical relation size alone.

---

## Addendum — V7 Production Architecture Evolution (December 2026)

As Ultra News scaled from 40 feeds to **103 live feeds across 95 independent desks**, four additional production failure modes were diagnosed and solved permanently at `$0/month`:

1. **Monthly Neon Egress Exhaustion (`5.71 GB / 5 GB` → `26.55 MB / 5 GB` = `0.52%`):** Provisioned a co-located Frankfurt Neon Postgres 16 database (`aws-eu-central-1`, matching Koyeb `fra`), deployed **Cloudflare Edge Shield** (`workers/edge-shield/` — 300+ PoP SWR read cache + zero-egress R2 cold-failover snapshots + `<1 ms` edge Ed25519 receipt verification), routed Vercel server/ISR fetches through Edge Shield via `API_URL`, eliminated `Article.content` duplication, and enforced `.defer()` / scalar projections everywhere.
2. **Frozen Archive Feed Pollution (`MAX_INGEST_ARTICLE_AGE_DAYS = 14`):** Institutional feeds (such as WHO RSS returning 2020 COVID archive items) previously injected multi-year zombie rows ahead of breaking news under oldest-first clustering. `fetch_source_articles()` now drops entries older than 14 days at ingest, and `cluster_pending_articles()` selects the newest `250` pending articles (`order_by('-published_date')[:250]`, then reversed chronologically per batch) so fresh breaking news is never starved.
3. **25-Minute CI Pipeline Timeout Prevention:** Bounded `.github/workflows/pipeline.yml` to hourly `:17` runs with `--cluster-seconds 420 --synthesize 4 --story-audio 8`, completing full 103-feed ingest + V6 clustering + V7 forensics + `-16 LUFS` Kokoro-82M / Gemini Studio Audio upload cleanly in **~14 minutes**.
4. **Coalesced `0`-Idle-Query Postgres SSE & Pure Static ISR:** Removed dynamic `searchParams` SSR bailouts from `/verify`, `/briefing`, `/corrections`, and `/track-record`, and moved `/api/v1/stream` to a shared `100`-slot `CorpusState`-gated buffer issuing `0` `StoryStatusEvent` queries while idle.

