# Roadmap

> Living engineering log. Tracks everything shipped through **Ultra News V7** (`evidence-graph-v1` · `subjective-logic-abf-cbf-v1` · `ultranews-receipt-v1` · `MCP 5.1.0`), what is deliberately excluded, and high-leverage frontier work ahead for 2027+.

---

## Shipped (V1 → V7 Live in Production)

### 1. Corpus & 3-Plane Global Ingestion Engine
- [x] Expanded from 41 → 103 → **261 live-verified feeds across 221 independent publisher domains, 220 corporate parent organizations, 64 countries/jurisdictions, and 19 languages** (13 wire services, 36 Tier-0 primary institutions, 65 major newsrooms, 42 specialist publications, 105 regional desks).
- [x] **3-Plane Ingestion Architecture:** Cloudflare Edge WebSub push receiver (`/webhooks/websub` → R2 `websub-inbox/`) + Cloudflare Cron Dispatcher (`ultra-news-cron`, 10m cadence with HTTP 503 degraded-health drain detection) + high-concurrency **Go `ingestd`** (`go/ingestd`, 32x HTTP/2 worker pool, multi-protocol RSS/Atom/JSON Feed/Google News Sitemap/WHO OData/ReliefWeb/SEC EDGAR, socket-level SSRF dialer, single-query `unnest` bulk writes).
- [x] **R2 Raw-Doc Offloading & Lazy Deep-Fetch:** Full-text HTML extraction runs lazily only for promoted (`2+`) or primary-source articles and stores gzip-compressed prose in private auth-only Cloudflare R2 `raw-docs/` (`ultra-news-audio`) rather than inflating Neon Postgres storage.
- [x] Offline Public Suffix List (`tldextract` bundled snapshot) + explicit corporate `parent_organization` mapping (Comcast, Condé Nast, Euronews SA, etc.).
- [x] Conditional GET (`ETag` / `If-Modified-Since`) + adaptive tier backoff (`wire` / `newsroom` / `primary`) + `4 MiB` streaming HTML cutoff, `nh3` sanitization, DataDome/CAPTCHA interstitial rejection, and `MAX_INGEST_ARTICLE_AGE_DAYS = 14` freshness guard.
- [x] Immutable copy-on-write `ArticleVersion` ledger capturing `correction`, `retraction`, `material_edit`, and `title_update` events.
- [x] Curated **OPML 2.0** domain packs (`presets/`) + `import_opml` / `export_opml` + `validate_sources --max-age-days 30` + Go `wirectl probe` TCP-socket SSRF-guarded feed auditor.

### 2. Multilingual Event Resolution & Fixed-Round-Trip Batch Engine (V6+)
- [x] **Low-RAM Multilingual Embeddings (`Xenova/multilingual-e5-small`):** Custom `MultilingualE5Embedder` (`core/embeddings.py`) pairing native C++ `sentencepiece.bpe.model` (5.1 MB, fairseq XLM-R ID mapping) with int8 ONNX (`model_quantized.onnx`, `enable_cpu_mem_arena=False`), slashing model RSS from `491 MB` → **`274 MB`** (`~365 MB` total on Koyeb 512 MB), plus InfoNCE cone calibration (`calibrate_cosine`) and asymmetric `embed_query` (`"query: "`) for search and multilingual zero-shot topic classification.
- [x] **Fixed-Round-Trip Batch Clustering (`core/batch_clustering.py`):** Chunked `64`-article `pgvector` `LATERAL` + `unnest` queries + bulk writes reducing DB load from **`28.7` → `2.6 queries/article`** (`11x` fewer Neon round-trips), split between a fast 10-minute deterministic drain lane (`ingest.yml`) and an hourly LLM-judge + reconciliation lane (`pipeline.yml`).
- [x] **4-stage hybrid event resolution**: `multilingual-e5-small` (384d, `threads=2`) + Story/Article HNSW & GIN FTS recall → deterministic multilingual entity/quantity/frame-conflict verifier (EN/FR/ES/DE/PT/AR/UK/JA/HI/SW) + CPU ONNX Cross-Encoder (`Xenova/ms-marco-MiniLM-L-12-v2` on CI) → narrow-band batched `gemini-3.5-flash-lite` judge → post-batch graph reconciler (`reconcile_clusters`).
- [x] CI clustering benchmark (**72 adversarial pairs + 3 multi-event cluster waves** on `Xenova/multilingual-e5-small`): **Precision `1.000` · Recall `0.818` · F1 `0.900` · `0.0%` False Merge Rate · Wave B-Cubed F1 `0.971` · Wave Purity `1.000`**.
- [x] **Two-level `Storyline` ontology** (`/storyline/[slug]`): threads multi-day developing sagas across distinct atomic `Story` clusters without fusing claim ledgers.
- [x] Materialized momentum counters (`momentum_outlets`), publisher-weighted centroids, and content-kind hygiene (`digest`, `live_blog`, `gallery`, `commentary` isolation).
- [x] **Editorial Review Console (`/admin/editorial`)**: constant-time `X-Admin-Key` cluster split/merge (logging gold calibration rows in `ClusteringDecisionLog`), manual brief synthesis, source overrides, and rolling 100-entry audit log.

### 3. Frontier Epistemic, Forensic & Cryptographic Core (V7)
- [x] **Directed Information Cascade & Scoop-Origin DAG (`core/cascade.py`):** Explicit cross-outlet attribution (overriding feed clock skew) + `ext:<slug>` virtual external scoop nodes + quote-stripped asymmetric 5-gram containment + 12 wire agency datelines.
- [x] **Hierarchical Subjective Logic `(b, d, u, K)` (`core/services/epistemics.py`):** 4-factor Shafer discounting (`alpha <= 0.95`) including corporate-parent geometric sibling discounting → idempotent intra-group **ABF** (collapsing 50 wire reprints to 1) → order-invariant inter-group **CBF** → exact `O(|G|)` binary-frame **Dempster Conflict Mass `K`** (Zadeh-paradox immune; `K >= 0.35` blocks `Corroborated`) + single non-primary ceiling (`b <= 0.55`) + 4-pathway scoped contradiction detector.
- [x] **Length-Guarded Framing & Omission Engine (`core/services/framing.py`):** Paywall-fair universal `headline + 80 words` window vs `>= 200`-word full-body subset (`not_comparable` guard), inverted-pyramid entity `JSD_2`, unit-normalized interval numeric spreads (`> 15%`), and hedging index.
- [x] **5-Runtime Cryptographic Receipts (`ultranews-receipt-v1`):** RFC 8785 JCS + RFC 9162 domain-separated SHA-256 Merkle tree (committing articles, per-article epistemic provenance, claims, `(b, d, u, K)`, and negative `coverage_health`) + Ed25519 signature + RFC 8037 Issuer JWKS — verified byte-for-byte across **Python**, **Browser TypeScript WebCrypto**, **`#![forbid(unsafe_code)]` Rust** (`rust/ultranews-proof` with `max_delta: 0.0` independent Subjective Logic audit), **zero-dependency Go 1.24** (`go/wirectl`), and **Cloudflare Edge Shield** (`<1 ms` edge verification).
- [x] **Living Trajectory & Public Track Record (`/track-record`):** Monotonic `StoryStatusEvent` milestones, rolling corroboration funnel, `p25/p50/p75/p90` latency quantiles, post-corroboration stability, and Empirical-Bayes (`tau = 15`) + Wilson 95% CI Publisher Break-First Ledger (`low_sample` guard `n < 5`).

### 4. Product Surfaces, Agent Ecosystem & Audio
- [x] **Remote MCP `5.1.0` (`2026-07-28`, Streamable HTTP):** Zero-auth, read-only server exposing **17 tools, 5 static resources, 6 resource templates, 5 prompts**, MCP Server Card, RFC 9727 API Catalog, `/llms.txt` & `/llms-full.txt`, plus Go `wirectl mcp-stdio` and Python stdio bridges.
- [x] **Dual-Surface Agent Markdown Negotiation:** `Accept: text/markdown` and `.md` routes (`/wire.md`, `/briefing.md`, `/story/{slug}.md`, `/track-record.md`, `/methodology.md`) cutting agent token consumption by ~80%.
- [x] **Zero-Dependency Official SDKs & Recipes:** `@ultranews/sdk` (`sdk/typescript`) and `ultranews` (`sdk/python`) plus executable agent, webhook, and offline verifier recipes (`examples/`).
- [x] **Wire Room v2 (`POST /api/v1/ask`):** 4 analytical modes (`Brief`, `Fact-Check`, `Framing`, `Timeline`), live SSE stages (`parse -> retrieve -> audit -> verify -> synthesize`), corroboration/region filters, 5-turn conversations, `[n]` citations, and keyless extractive fallback.
- [x] **Claim Verification Workbench (`/verify`):** Atomic sub-claim decomposition, signed receipts even on `not_seen_on_wire`, and dynamic 1200×630 shareable Proof Card PNGs (`/api/og/verify`).
- [x] **Studio Broadcast Audio:** Hourly global & 7 regional briefings + per-story audio via Gemini 3.8 Flash TTS → local Kokoro-82M ONNX failover → FFmpeg `-16 LUFS` chaptered MP3 hosted on Cloudflare R2 + Podcast RSS.
- [x] **Editorial UI & Interactive 3D Wire Observatory:** Next.js 16 pure Static ISR, off-white WCAG-compliant editorial canvas, self-hosted **Satoshi Variable** (`300..900`) + `IBM Plex Mono`, pure-SVG forensic instruments, interactive 3D Wire Observatory footer globe (`WireGlobeCanvas`), zero-account watchlists (`localStorage` + `#watchlist=` sharing + Standard Webhooks HMAC alerts), and live `LiveTicker` on coalesced `0`-idle-query Postgres SSE.

### 5. Production Capacity, Egress & CI Rigor
- [x] **Permanent Neon Egress & Storage Solution:** Co-located Frankfurt `ultranews-v7` (`eu-central-1`) + Koyeb `fra` + **Cloudflare Edge Shield + Audio/RawDocs + Cron Dispatcher Workers** + R2 cold failover (`STALE-R2-FALLBACK`) + `.defer()` projections + cap-safe `DELETE -> VACUUM -> batched UPDATE` retention.
- [x] **Automated CI & Public Eval Scorecard:** `572` zero-network pytest tests (`conftest.py` socket guard, including cross-lingual EN↔FR/ES/DE/PT/AR/HI/SW/JA/UK clustering & topic suites), `13/13` strict editorial & security eval gates exposed live at `/api/v1/methodology/evals`, plus Rust/Go/TS/Worker conformance tests.

---

## Deliberately Not Done

- **A larger bi-encoder (768d / 1024d):** Benchmarked (`manage.py benchmark_embeddings`) and proved *worse* class separation while tripling HNSW footprint. Four-stage hybrid resolution on 384d `multilingual-e5-small` solved both cross-lingual recall and precision inside the 512 MB RAM/disk envelope.
- **Black-box partisan bias scores ("Left / Center / Right"):** Replaced permanently by deterministic, length-guarded Framing & Omission `JSD_2`, numeric interval spread, and hedging index.
- **Unverified account/newsletter bloat:** Watchlists, OPML packs, Watchlist RSS, Podcast RSS, and Standard Webhooks run completely account-free rather than collecting emails for fake digests.

---

## Next (2027+ Frontier Roadmap)

| Initiative | Why It Matters |
| :--- | :--- |
| **Structured court-docket & parliamentary gazette connectors** | Extend Go `ingestd`'s multi-protocol adapter framework (already covering RSS/Atom, JSON Feed, News Sitemaps, WHO OData, ReliefWeb, SEC EDGAR) to judicial dockets and legislative roll-call APIs. |
| **Authenticated higher-rate agent & institutional API tiers** | Offer signed API keys, higher MCP/REST quotas, and dedicated push webhook subscriptions while keeping the public verification core free and MIT-licensed. |
| **Public historical evidence-graph archive exports** | Publish periodic anonymized Parquet/JSONL snapshots of corroborated stories, trajectories, and signed receipts as an open research dataset. |
| **Observability dashboard pack (Grafana / OTel)** | Ship pre-built dashboards and alerts over existing `/metrics` Prometheus telemetry and Edge Shield logs. |
| **Click-to-load publisher video embeds & shareable Ask permalinks** | Privacy-preserving `youtube-nocookie` click-to-load embeds where publishers provide one, plus signed read-only links for Wire Room v2 answers. |
