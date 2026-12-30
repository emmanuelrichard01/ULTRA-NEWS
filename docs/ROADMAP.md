# Roadmap

> Living engineering log. Tracks everything shipped through **Ultra News V7** (`evidence-graph-v1` · `subjective-logic-abf-cbf-v1` · `ultranews-receipt-v1` · `MCP 5.1.0`), what is deliberately excluded, and high-leverage frontier work ahead for 2027+.

---

## Shipped (V1 → V7 Live in Production)

### 1. Corpus & Global Ingestion
- [x] Expanded from 41 to **103 live feeds across 95 independent publisher domains, 92 corporate parent organizations, and 34 countries/jurisdictions** (5 wire services, 23 Tier-0 primary institutions, 23 major newsrooms, 24 specialist publications, 28 regional desks).
- [x] Offline Public Suffix List (`tldextract` bundled snapshot) + explicit corporate `parent_organization` mapping (Comcast, Condé Nast, Euronews SA, etc.).
- [x] Conditional GET (`ETag` / `If-Modified-Since`) + post-304 URL index dedupe (zero DB URL transfer on `304`).
- [x] `4 MiB` streaming HTML cutoff, shared single-parse `lxml` DOM, `nh3` ingest-time HTML sanitization, DataDome / video-blocker HTTP-200 interstitial rejection (`skip_deep_fetch` + `is_interstitial_text`), and `MAX_INGEST_ARTICLE_AGE_DAYS = 14` freshness guard blocking frozen archive feeds.
- [x] Immutable copy-on-write `ArticleVersion` ledger capturing `correction`, `retraction`, `material_edit`, and `title_update` events.
- [x] Curated **OPML 2.0** domain packs (`presets/`) + `import_opml` / `export_opml` + `validate_sources --max-age-days 30` + Go `wirectl probe` TCP-socket SSRF-guarded feed auditor.

### 2. Event Resolution & Two-Level Ontology (V6)
- [x] **4-stage hybrid event resolution**: `bge-small-en-v1.5` (384d, `threads=2`) + Story/Article HNSW & GIN FTS recall → deterministic entity/quantity/frame-conflict verifier + CPU ONNX Cross-Encoder (`Xenova/ms-marco-MiniLM-L-12-v2` on CI) → narrow-band batched `gemini-3.5-flash-lite` judge → post-batch graph reconciler (`reconcile_clusters`).
- [x] Expanded CI clustering benchmark to **72 adversarial pairs + 3 multi-event cluster waves**: **Precision `1.000` · Recall `0.849` · F1 `0.918` · `0.0%` False Merge Rate · Wave B-Cubed F1 `0.952` · Wave Purity `1.000`**.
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
- [x] **Editorial UI & Typography Overhaul:** Next.js 16 pure Static ISR (zero `LoadingWire` SSR gaps), self-hosted **Satoshi Variable** (`300..900`) + `IBM Plex Mono`, pure-SVG forensic instruments (`EpistemicGauge`, `CascadeLineageGraph`, `FramingOmissionMatrix`, `TrackRecordBoard`, `MethodologyBlueprint`), zero-account watchlists (`localStorage` + `#watchlist=` sharing + Standard Webhooks HMAC alerts), and live `LiveTicker` on coalesced `0`-idle-query Postgres SSE.

### 5. Production Capacity, Egress & CI Rigor
- [x] **Permanent Neon Egress & Storage Solution:** Co-located Frankfurt `ultranews-v7` (`eu-central-1`) + Koyeb `fra` + **Cloudflare Edge Shield Worker** (`ultra-news-edge`) + R2 cold failover (`STALE-R2-FALLBACK`) + `.defer()` projections + cap-safe `DELETE -> VACUUM -> batched UPDATE` retention (`33 MB / 512 MB` disk, `26.55 MB / 5 GB` = `0.52%` monthly transfer).
- [x] **Automated CI & Public Eval Scorecard:** `554` zero-network pytest tests (`conftest.py` socket guard), `13/13` strict editorial & security eval gates exposed live at `/api/v1/methodology/evals`, plus Rust/Go/TS/Edge conformance tests.

---

## Deliberately Not Done

- **A larger bi-encoder (768d / 1024d):** Benchmarked (`manage.py benchmark_embeddings`) and proved *worse* class separation while tripling HNSW footprint. Four-stage hybrid resolution solved recall without breaking the 512 MB RAM/disk envelope.
- **Black-box partisan bias scores ("Left / Center / Right"):** Replaced permanently by deterministic, length-guarded Framing & Omission `JSD_2`, numeric interval spread, and hedging index.
- **Unverified account/newsletter bloat:** Watchlists, OPML packs, Watchlist RSS, Podcast RSS, and Standard Webhooks run completely account-free rather than collecting emails for fake digests.

---

## Next (2027+ Frontier Roadmap)

| Initiative | Why It Matters |
| :--- | :--- |
| **Multilingual native-language desks & cross-lingual clustering** | Expand beyond primarily English feeds to Arabic, French, Spanish, Mandarin, Portuguese, and Swahili primary/regional newsrooms without losing precision. |
| **Primary-data connectors (court dockets, regulatory filings, official gazettes)** | Deepen Tier-0 primary verification beyond institutional RSS into structured EDGAR/gazette/central-bank data feeds. |
| **Authenticated higher-rate agent & institutional API tiers** | Offer signed API keys, higher MCP/REST quotas, and dedicated push webhook subscriptions while keeping the public verification core free and MIT-licensed. |
| **Public historical evidence-graph archive exports** | Publish periodic anonymized Parquet/JSONL snapshots of corroborated stories, trajectories, and signed receipts as an open research dataset. |
| **Observability dashboard pack (Grafana / OTel)** | Ship pre-built dashboards and alerts over existing `/metrics` Prometheus telemetry and Edge Shield logs. |
| **Click-to-load publisher video embeds & shareable Ask permalinks** | Privacy-preserving `youtube-nocookie` click-to-load embeds where publishers provide one, plus signed read-only links for Wire Room v2 answers. |
