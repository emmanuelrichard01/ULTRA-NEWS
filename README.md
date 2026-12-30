# ULTRA-NEWS — Epistemic News Verification Engine, Cryptographic Provenance & Remote MCP 5.1.0 Server

> **Events, not articles — resolved across 261 global newsroom and primary institutional feeds in 19 languages, ingested via a 3-plane Cloudflare Edge + Go `ingestd` + fixed-round-trip batch clustering engine, stripped of syndicated wire echo chambers via directed cascade DAGs, evaluated with Hierarchical Subjective Logic `(b, d, u, K)`, signed as offline-verifiable Ed25519 + RFC 9162 Merkle receipts (`ultranews-receipt-v1`), and queryable live over Streamable HTTP MCP `5.1.0`.**

[![Live Web](https://img.shields.io/badge/live-ultra--news.vercel.app-0f766e.svg)](https://ultra-news.vercel.app)
[![Edge Shield](https://img.shields.io/badge/edge_shield-Cloudflare_Workers_+_R2-f38020.svg)](https://ultra-news-edge.emma-moghalu.workers.dev/api/v1/stories?limit=3)
[![Remote MCP 5.1.0](https://img.shields.io/badge/MCP_5.1.0-2026--07--28_Streamable_HTTP-1d4ed8.svg)](https://ultra-news-emc.koyeb.app/api/v1/mcp)
[![Global Corpus](https://img.shields.io/badge/corpus-261_feeds_·_221_desks_·_64_jurisdictions_·_19_langs-0f766e.svg)](backend/core/source_registry.py)
[![Crypto Receipts](https://img.shields.io/badge/receipts-Ed25519_+_RFC_9162_(5_runtimes)-15803d.svg)](backend/core/services/crypto_receipt.py)
[![Clustering](https://img.shields.io/badge/clustering-1.000_Prec_·_0.971_B3--F1_(0%25_FMR)-15803d.svg)](docs/engineering/two-stage-news-clustering.md)
[![Eval Gates](https://img.shields.io/badge/eval_gates-13%2F13_strict-0f766e.svg)](https://ultra-news-emc.koyeb.app/api/v1/methodology/evals)
[![License: MIT](https://img.shields.io/badge/license-MIT-gray.svg)](#license)

> Looking for a jargon-free explanation of how Ultra News works? Read **[`OVERVIEW.md`](OVERVIEW.md)** first.

---

## Why ULTRA-NEWS Exists

News aggregators and LLM search wrappers fail at three structural fault lines:

1. **Syndication echo chambers:** Ten newspapers reprinting one Associated Press or Reuters wire dispatch look like ten independent confirmations unless reporting lineage, cross-outlet citations, and corporate parent ownership are collapsed before fusion.
2. **Official-statement inflation & Zadeh's paradox:** When four outlets quote one ministry press release, standard RAG treats a single interested-party assertion as corroborated consensus; when two outlets flatly contradict each other, naive Dempster normalization divides by `1 - K` and hides the dispute.
3. **Unverifiable server claims & opaque framing labels:** Most news-AI pipelines emit unsigned summaries, assign black-box partisan labels that penalize paywalled RSS excerpts for "omitting" deep-body text, and hallucinate `"false"` when an event simply has not appeared in monitored feeds.

**ULTRA-NEWS V7** solves these deterministically in PostgreSQL 16 + `pgvector` and pure, zero-ORM domain kernels:

- **Global Multilingual Multi-Origin Corpus:** **261 live-verified feeds · 221 independent publisher domains · 220 distinct parent organizations · 64 countries/jurisdictions · 19 languages** (Tier-0 Primary Institutions: **36**, Tier-1 Wires: **13**, Tier-2 Major Global: **65**, Tier-3 Specialist: **42**, Tier-4 Regional: **105** — Americas **78**, Europe **59**, Asia **32**, Africa **30**, Global **26**, Middle East **22**, Oceania **14**).
- **3-Plane High-Throughput Ingestion Engine:** **Cloudflare Edge** (`ultra-news-cron` 10-minute backlog-aware dispatcher + `/webhooks/websub` real-time push receiver + private gzipped R2 `raw-docs/` & `websub-inbox/`) → **Go `ingestd`** (32x HTTP/2 multi-protocol fetcher for RSS/Atom/JSON Feed, Google News Sitemaps, WHO OData, ReliefWeb & SEC EDGAR with adaptive tier backoff and batched `unnest` inserts) → **Python Fixed-Round-Trip Batch Clustering** (`2.6` SQL queries/article, ~11.2x faster than sequential clustering, backed by low-RAM SentencePiece + int8 ONNX `Xenova/multilingual-e5-small` at `~274 MB` RSS and lazy post-promotion HTML deep-fetch).
- **Causal Lineage & Epistemic Calculus:** Reconstructs a **Directed Information Cascade DAG** (explicit cross-outlet attribution + `external_origin` virtual scoop nodes + quote-stripped asymmetric 5-gram containment), fuses evidence via **Hierarchical Subjective Logic** (idempotent intra-group **ABF** + order-invariant inter-group **CBF** + exact binary-frame **Dempster Conflict Mass `K`** immune to Zadeh's paradox + single-non-primary ceiling `b <= 0.55`), and audits cross-desk emphasis via **Length-Guarded Framing & Omission JSD** (`headline + 80 words` universal window vs `>= 200`-word full-body subset).
- **5-Runtime Cryptographic Receipt Conformance (`ultranews-receipt-v1`):** Every story dossier and claim check commits article provenance hashes, claims, `(b, d, u, K)` opinions, and negative feed `coverage_health` into an **RFC 9162 domain-separated SHA-256 Merkle tree** signed with **Ed25519** over **RFC 8785 JCS** — verified bit-for-bit across **Python**, **Browser TypeScript WebCrypto**, **`#![forbid(unsafe_code)]` Rust** (`ultranews-proof`, 870 KB binary + independent Subjective Logic cross-auditor matching declared `(b, d, u, K)` to `max_delta: 0.0`), **zero-dependency Go 1.24** (`wirectl`), and **Cloudflare Edge Shield** (`<1 ms` edge verification).
- **Epistemic Restraint:** Absence from monitored feeds is always surfaced as `not_seen_on_wire` — never `"false"`. Material headline edits, corrections, and retractions append immutable `ArticleVersion` and `StoryStatusEvent` records.

### Live Production Endpoints

| Surface | Live URL | Capabilities |
| :--- | :--- | :--- |
| **Web Application (Vercel)** | [ultra-news.vercel.app](https://ultra-news.vercel.app) | Next.js 16 App Router Static ISR · Self-hosted **Satoshi Variable** + `IBM Plex Mono` · Interactive 3D Wire Observatory Globe · Pure-SVG forensic instruments |
| **Cloudflare Edge Shield** | [ultra-news-edge.emma-moghalu.workers.dev](https://ultra-news-edge.emma-moghalu.workers.dev/api/v1/stories?limit=3) | 300+ PoP SWR read cache (`>90%` Neon egress shield) · R2 `STALE-R2-FALLBACK` cold failover · `<1 ms` edge Ed25519 verification · `/webhooks/websub` push receiver |
| **Cloudflare Cron Dispatcher** | `https://ultra-news-cron.emma-moghalu.workers.dev` | 10-minute Cloudflare Cron dispatcher routing `ingest.yml` (switches to drain mode if `pending_clustering > 600`) and hourly `pipeline.yml` |
| **REST & SSE API (Koyeb `fra`)** | [ultra-news-emc.koyeb.app/api/v1/docs](https://ultra-news-emc.koyeb.app/api/v1/docs) | Django Ninja v7 OpenAPI · Coalesced Postgres `Last-Event-ID` SSE (`/stream`) · Wire Room v2 (`/ask`) · Warmed `multilingual-e5-small` (`~274 MB` model RSS) |
| **Remote MCP `5.1.0` (Streamable HTTP)** | `https://ultra-news-emc.koyeb.app/api/v1/mcp` | Zero-auth · Read-only · `2026-07-28`, `2025-11-25`, `2025-03-26`, `2024-11-05` · **17 tools, 5 static resources, 6 templates, 5 prompts** |
| **Ed25519 Receipt Issuer JWKS** | [api/v1/.well-known/ultranews-issuer.json](https://ultra-news-emc.koyeb.app/api/v1/.well-known/ultranews-issuer.json) | RFC 8037 OKP Ed25519 public keyset for offline `ultranews-receipt-v1` auditing |
| **Agent & API Discovery** | [/.well-known/mcp/server-card.json](https://ultra-news-emc.koyeb.app/api/v1/.well-known/mcp/server-card.json) · [/.well-known/api-catalog](https://ultra-news-emc.koyeb.app/api/v1/.well-known/api-catalog) | MCP Server Card + RFC 9727 `application/linkset+json` API Catalog |
| **Agent Markdown & LLM Indices** | [`/llms.txt`](https://ultra-news.vercel.app/llms.txt) · [`/llms-full.txt`](https://ultra-news.vercel.app/llms-full.txt) · [`/briefing.md`](https://ultra-news.vercel.app/briefing.md) · [`/track-record.md`](https://ultra-news.vercel.app/track-record.md) | `Accept: text/markdown` & `.md` routes (~80% fewer tokens than HTML) + `X-Markdown-Tokens` budget header |
| **Public Track Record** | [ultra-news.vercel.app/track-record](https://ultra-news.vercel.app/track-record) | Rolling corroboration funnel, latency quantiles (`p25/p50/p75/p90`), Empirical-Bayes + Wilson 95% CI break-first ledger |
| **Broadcast Audio & Private RawDocs CDN** | `https://ultra-news-audio.emma-moghalu.workers.dev` | Gemini 3.8 Flash TTS → Kokoro-82M ONNX failover · `-16 LUFS` chaptered MP3 (`HTTP 206`) · Auth-only gzipped `raw-docs/` & `websub-inbox/` R2 storage · 5m Koyeb keepalive |
| **Live Public Eval Scorecard** | [api/v1/methodology/evals](https://ultra-news-emc.koyeb.app/api/v1/methodology/evals) | Real-time JSON output of `manage.py run_evals --strict` (13/13 editorial & security gates) |

---

## Verified Systems & Mathematical Proof

| Subsystem | V7 Production Specification (Verified in Code) | Implementation & Reproduction |
| :--- | :--- | :--- |
| **Global Multilingual Corpus** | **261 live feeds · 221 independent `publisher_domain`s · 220 `parent_organization`s · 64 jurisdictions · 19 languages** (36 primary institutions, 13 wires, 65 major newsrooms, 42 specialist, 105 regional) | [`core/source_registry.py`](backend/core/source_registry.py) · `python manage.py validate_sources --max-age-days 30` |
| **3-Plane Ingestion Engine** | **Go `ingestd`** (`32x` HTTP/2 multi-protocol: RSS/Atom/JSON Feed, News Sitemaps, WHO OData, ReliefWeb, SEC EDGAR + WebSub R2 inbox + adaptive `wire`/`newsroom`/`primary` backoff) + **Fixed-Round-Trip Batch Clustering (`2.6` queries/article, ~11.2x speedup)** + **Lazy R2 RawDocs** | [`go/ingestd`](go/ingestd) · [`core/batch_clustering.py`](backend/core/batch_clustering.py) · [`core/services/raw_storage.py`](backend/core/services/raw_storage.py) · [`workers/cron-dispatcher`](workers/cron-dispatcher) |
| **Multilingual V6 Event Resolution** | **`Xenova/multilingual-e5-small`** (SentencePiece + int8 ONNX, 384d, 100 languages, `~274 MB` RSS) · **Pair Precision `1.000` · Recall `0.818` · F1 `0.900` · `0.0%` FMR · Wave B-Cubed F1 `0.971` · Wave Purity `1.000`** | [`core/embeddings.py`](backend/core/embeddings.py) · [`core/clustering.py`](backend/core/clustering.py) · [`core/reconciliation.py`](backend/core/reconciliation.py) · `make eval` |
| **Hierarchical Subjective Logic** | 4-factor Shafer discounting (`alpha <= 0.95`) → intra-group idempotent **ABF** → inter-group **CBF** `(b, d, u)` + exact `O(|G|)` binary-frame **Dempster `K`** (no `1 - K` division) + single-org ceiling `b <= 0.55` + 4-pathway scoped contradiction detector | [`core/services/epistemics.py`](backend/core/services/epistemics.py) |
| **Directed Cascade DAG** | Explicit cross-outlet attribution (overrides feed clock skew) + `ext:<slug>` virtual external scoop nodes + quote-stripped asymmetric 5-gram containment (`>= 0.55` wire copy, `>= 0.25` secondary citation) + 12 wire dateline agencies | [`core/cascade.py`](backend/core/cascade.py) · [`core/syndication.py`](backend/core/syndication.py) |
| **Length-Guarded Framing & JSD** | Universal `headline + 80 words` comparison window vs `>= 200`-word full-body omission (`not_comparable` guard for paywalled excerpts), inverted-pyramid entity `JSD_2 in [0, 1]`, interval numeric spread `> 15%`, hedging index `in [-1, 1]` | [`core/services/framing.py`](backend/core/services/framing.py) |
| **5-Runtime Crypto Receipts** | `ultranews-receipt-v1`: RFC 8785 JCS + RFC 9162 `0x00`/`0x01` split-promote SHA-256 Merkle tree + Ed25519 verified identically in **Python**, **Browser WebCrypto TS**, **Rust** (`870 KB` `#![forbid(unsafe_code)]`, `max_delta: 0.0` epistemic audit), **Go 1.24** (`0` deps), and **Cloudflare Edge Shield** (`<1 ms`) | [`core/services/crypto_receipt.py`](backend/core/services/crypto_receipt.py) · [`rust/ultranews-proof`](rust/ultranews-proof) · [`go/wirectl`](go/wirectl) · [`workers/edge-shield`](workers/edge-shield) |
| **Living Trajectory & Track Record** | Monotonic `StoryStatusEvent` ledger + coalesced 100-client Postgres `Last-Event-ID` SSE (`0` idle DB queries) + Empirical-Bayes (`tau = 15`) & Wilson 95% CI break-first ledger | [`core/lifecycle.py`](backend/core/lifecycle.py) · [`api/stream.py`](backend/api/stream.py) · [`core/services/track_record.py`](backend/core/services/track_record.py) |
| **Capacity, Egress & Test Rigor** | **`0.52%` Neon monthly egress** & **`< 45 MB / 512 MB` DB disk** (raw HTML offloaded gzipped to R2) · **`13/13` strict eval gates** · **`572` zero-network pytest tests** + Go race & Worker tests · **`$0/mo`** live footprint | `python manage.py run_evals --strict` · `python manage.py db_report` · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) |

---

## System Architecture Diagrams

Full mathematical derivations, ER schemas, Neon `512 MB` & Koyeb `512 MB` capacity budgets, and explicit epistemic non-claims live in **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)**.

### 1. 3-Plane Ingestion & End-to-End Platform Architecture

```mermaid
flowchart TB
    subgraph L1["1 · 3-Plane Global Ingestion Engine (Edge Push + Go ingestd + Lazy R2 RawDocs)"]
        direction LR
        CRON["Cloudflare Cron Dispatcher (10m) + WebSub Edge Receiver (/webhooks/websub -> R2 websub-inbox/)"]
        GO["Go ingestd (32x HTTP/2: RSS/Atom/JSON, News Sitemaps, WHO OData, ReliefWeb, SEC EDGAR + SSRF Guard)"]
        TIER["Adaptive Tier Scheduler (wire 5m / newsroom 15m / primary 60m + unchanged_streak Backoff + Batched unnest SQL)"]
        LAZY["Lazy Post-Promotion Deep-Fetch (Only 2+ Outlet & Primary Stories -> Gzipped Cloudflare R2 raw-docs/)"]
        CRON --> GO --> TIER --> LAZY
    end

    subgraph L2["2 · Multilingual V6 Batch Event Resolution (2.6 SQL Queries/Article)"]
        direction LR
        C1["Xenova/multilingual-e5-small (SentencePiece + int8 ONNX, 384d, 100 Langs, ~274 MB RSS)"]
        C2["Stage 1: Batched LATERAL + unnest Story HNSW + Article Max-Sim HNSW + Postgres GIN FTS"]
        C3["Stage 2: Multilingual Entity Aliases + Event-Frame & Quantity Guards + ONNX Cross-Encoder"]
        C4["Stage 3 & 4 (Hourly): Batched Gemini Flash-Lite Judge + Graph Reconciler + Storylines"]
        C1 --> C2 --> C3 --> C4
    end

    subgraph L3["3 · V7 Zero-ORM Forensic & Epistemic Core"]
        direction LR
        E1["Directed Cascade DAG (Cross-Outlet Attribution, ext: Virtual Scoops, 5-Grams)"]
        E2["Hierarchical Subjective Logic (Shafer -> ABF -> CBF + Exact Dempster K)"]
        E3["Length-Guarded Framing Matrix (Headline+80w vs >=200w JSD_2 & Hedging)"]
        E4["StoryStatusEvent Trajectory + RFC 9162 Merkle + Ed25519 Receipt"]
        E1 --> E2 --> E3 --> E4
    end

    subgraph L4["4 · Persistence & Broadcast Audio Mastering"]
        direction LR
        DB[("Neon PostgreSQL 16 + pgvector (Frankfurt eu-central-1)")]
        AUD["Gemini 3.8 Flash TTS -> Kokoro-82M ONNX -> FFmpeg -16 LUFS MP3"]
        R2[("Cloudflare R2 (Private raw-docs/ & websub-inbox/ + Chaptered Audio CDN + Edge Failover)")]
        AUD --> R2
    end

    subgraph L5["5 · Global Edge Shield, Serving Surfaces & Independent Verifiers"]
        direction LR
        API["Django Ninja v7 API (Koyeb fra, 512 MB RAM, .defer Projections)"]
        EDGE["Cloudflare Edge Shield Worker (300+ PoP SWR, R2 Failover, sub-1ms Verify)"]
        WEB["Vercel Next.js 16 Static ISR (Satoshi UI, 3D Wire Globe, Pure SVG, WebCrypto)"]
        MCP["Remote MCP 5.1.0 (17 Tools, 5 Resources, 6 Templates, 5 Prompts) + Agent .md"]
        RT["Coalesced Postgres SSE (/stream) + Wire Room v2 (/ask) + HMAC Webhooks"]
        POLY["Offline Verifiers: Rust ultranews-proof, Go wirectl, TS & Python SDKs"]
    end

    TIER --> C1
    LAZY --> R2
    C4 --> E1
    E4 --> DB
    E4 --> AUD
    DB --> API
    API --> EDGE
    API --> RT
    EDGE <--> R2
    EDGE --> WEB
    EDGE --> MCP
    E4 -.->|"Signed Receipt + Issuer JWKS"| POLY
```

### 2. Inside the Verification Engine — From Cluster to Signed Epistemic Receipt

```mermaid
flowchart TD
    IN["Matched Multilingual Story Cluster (Articles + R2 RawDocument Prose + Source Registry Metadata)"]

    subgraph CASCADE["Causal Reporting Lineage (core/cascade.py)"]
        direction LR
        S1["Signal 1: Explicit Attribution & Outbound Links (Overrides Clock Skew -> ext: Virtual Origins)"]
        S2["Signal 2: Quote-Stripped Asymmetric 5-Gram Containment (>= 0.55 Wire Copy, >= 0.25 Citation)"]
        S3["Signal 3: 12 Wire Agency Datelines (AP, Reuters, AFP, UPI, Yonhap, Anadolu, NAN...)"]
        S1 --> S2 --> S3
    end

    subgraph EPI["Hierarchical Subjective Logic (core/services/epistemics.py)"]
        direction TB
        SC["4-Pathway Scoped Contradiction Detector (Defense-Idiom Mask + Disjoint Intervals > 15%)"]
        SH["4-Factor Shafer Discount: alpha = min(0.95, class * cascade * parent_org * reliability)"]
        ABF["Intra-Group Idempotent ABF (50 Reprints of One Wire == 1 Report; Uncertainty Unchanged)"]
        CBF["Inter-Group Order-Invariant CBF -> Belief b, Disbelief d, Uncertainty u"]
        DK["Exact O(|G|) Binary-Frame Dempster Conflict Mass K (No 1-K Division; Zadeh-Immune)"]
        GT["Verification Gates: Single Non-Primary Ceiling (b <= 0.55) + Corroborated Gate (K < 0.35)"]
        SC --> SH --> ABF --> CBF --> DK --> GT
    end

    subgraph FRAME["Framing & Omission Audit (core/services/framing.py)"]
        direction TB
        W1["Universal Comparison: Headline + First 80 Words (Paywall-Fair Omission & Salience)"]
        W2["Full-Body Subset: >= 200 Words Only (Short Excerpts Marked not_comparable)"]
        W3["Inverted-Pyramid Entity JSD_2, Unit-Normalized Numeric Spreads & Hedging Index"]
        W1 --> W3
        W2 --> W3
    end

    subgraph CRYPTO["Cryptographic Attestation (core/services/crypto_receipt.py)"]
        direction LR
        MK["RFC 9162 Domain-Separated SHA-256 Merkle Tree (Articles + Provenance + Claims + Epistemics + Coverage Health)"]
        JCS["RFC 8785 Canonical JSON (JCS) + SHA-256 proof_hash + Ed25519 Signature"]
        OUT["ultranews-receipt-v1 Bundle (Verified Offline Across 5 Runtimes, max_delta = 0.0)"]
        MK --> JCS --> OUT
    end

    IN --> CASCADE
    IN --> FRAME
    CASCADE --> EPI
    EPI --> CRYPTO
    FRAME --> CRYPTO
```

### 3. Zero-Cost (`$0/mo`) Cloud Topology & Neon Egress Shield

```mermaid
flowchart TB
    subgraph BATCH["Batch Compute · GitHub Actions (7 GB RAM, 4 vCPU, $0)"]
        ING["ingest.yml (Every 10m via CF Cron): Go ingestd (32x HTTP/2) -> Batch Cluster (2.6 q/art) -> Lazy R2 Enrich"]
        PIPE["pipeline.yml (Hourly :00): Go ingestd -> V6 Reconcile & LLM Judge -> V7 Forensics -> Briefing + Audio -> Alerts"]
        MAINT["maintenance.yml (Daily 04:17 UTC): Cap-Safe Retention (Neon + R2 GC) + Trust Graph + db_report"]
    end

    subgraph CORE["Co-Located EU Core (Frankfurt)"]
        NEON[("Neon Postgres 16 + pgvector (eu-central-1): 261 Sources, 384d Multilingual HNSW, < 1% Egress Cap")]
        KOYEB["Koyeb Free ASGI API (fra, 512 MB RAM, ~365 MB Total RSS, 1 Worker, multilingual-e5-small Warmed)"]
    end

    subgraph EDGE["Cloudflare Global Edge (300+ PoPs, $0)"]
        CROND["Cron Dispatcher Worker (ultra-news-cron): 10m Backlog-Aware Dispatcher"]
        SHIELD["Edge Shield Worker (ultra-news-edge): SWR Cache + sub-1ms Ed25519 Verify + /webhooks/websub"]
        ACDN["Audio & RawDocs Worker (ultra-news-audio): Auth-Only raw-docs/ & websub-inbox/ + Audio CDN + 5m Keepalive"]
        R2[("Cloudflare R2 ($0 Egress): Gzipped RawDocs + WebSub Inbox + 5 Hot Failover Snapshots + 48h Audio MP3s")]
    end

    subgraph CLIENT["Consumers & Web Frontend"]
        VERCEL["Vercel Next.js 16 Static ISR (API_URL -> Edge Shield; NEXT_PUBLIC_API_URL -> Koyeb)"]
        USERS["Readers (Browser WebCrypto) · AI Agents (MCP 5.1.0 & .md) · CLI (Rust / Go / SDKs)"]
    end

    CROND -.->|"workflow_dispatch"| ING
    CROND -.->|"workflow_dispatch (:00)"| PIPE
    ING -->|"Bulk unnest Writes"| NEON
    PIPE -->|"Write Stories, Vectors, Receipts"| NEON
    MAINT -->|"Prune & Compact"| NEON
    ING <-->|"Drain WebSub + Gzip RawDocs"| ACDN
    PIPE -->|"Upload -16 LUFS MP3"| ACDN
    ACDN <--> R2
    ACDN -.->|"5m Keepalive"| KOYEB
    NEON -->|".defer() Scalar Projections"| KOYEB
    KOYEB -->|"Cache Fill + Zero-Buffer SSE/Ask/MCP"| SHIELD
    SHIELD <-->|"R2 Snapshots + WebSub Push"| R2
    SHIELD -->|"Cached JSON & Markdown"| VERCEL
    ACDN -->|"HTTP 206 Audio Stream"| USERS
    VERCEL --> USERS
    SHIELD -->|"Edge-Verified Receipts & API"| USERS
```

### 4. Live Request, Coalesced SSE & 5-Runtime Proof Verification Flow

```mermaid
sequenceDiagram
    actor User as Human Reader or AI Agent
    participant Web as Vercel SSR / MCP 5.1.0
    participant Edge as Cloudflare Edge Shield
    participant API as Koyeb Django Ninja API
    participant PG as Neon Postgres 16
    participant Verifier as Offline Verifier (Browser / Rust / Go / Python)

    User->>Web: Request Story Dossier, /track-record, or MCP tools/call
    Web->>Edge: GET /api/v1/stories/{slug} (Accept: json or text/markdown)
    alt Edge Cache HIT
        Edge-->>Web: Cached Response (X-UltraNews-Edge-Cache: HIT, 0 DB queries)
    else Edge Cache MISS
        Edge->>API: Forward Request (+ X-Internal-Token)
        API->>PG: Projected .defer() Query
        PG-->>API: Story + Epistemic (b, d, u, K) + Cascade + Claims
        API-->>Edge: JSON / Markdown + Cache-Control
        Edge-->>Web: Response (async snapshot backup to R2)
    end
    Web-->>User: Rendered Dossier / Structured MCP Content

    User->>API: GET /api/v1/stream (Last-Event-ID, min_sources=2)
    Note over API,PG: Coalesced SharedTickerBuffer (100 clients max, 0 SQL queries while CorpusState generation unchanged)
    API-->>User: event: status_event (created -> developing -> corroborated -> dispute_detected)

    User->>Edge: GET /stories/{slug}/receipt + /.well-known/ultranews-issuer.json
    Edge-->>User: ultranews-receipt-v1 + RFC 8037 Ed25519 JWKS
    User->>Verifier: Audit Locally Offline (or POST Edge /api/v1/receipts/verify <1ms)
    Verifier->>Verifier: Recompute RFC 8785 JCS + RFC 9162 Merkle Root + Ed25519 Sig + Subjective Logic (b, d, u, K)
    Verifier-->>User: VERIFIED (valid=true, epistemic_matches_declared=true, max_delta=0.0)
```

---

## Web Verification Surfaces & Forensic Instruments

| Route | Surface | Forensic Instruments Delivered |
| :--- | :--- | :--- |
| [`/`](https://ultra-news.vercel.app/) | **The Wire** | Broadsheet front page set in self-hosted **Satoshi Variable** + `IBM Plex Mono` with `LiveTicker` (`EventSource` on `/api/v1/stream?min_sources=2` with `visibilitychange` slot release), `WirePulseStrip`, collapsed wire-reprint badges (`N original · M wire collapsed`), `--wire-red` `Disputed` (`K >= 0.25`) markers, and active `Storyline` threads. |
| `/story/[slug]` | **Story Verification Dossier** | `CorroborationTrajectoryStrip` (milestone lag rail), `EpistemicGauge` (`(b, u, d)` archival tri-mass simplex bar + 45° hatched uncertainty + Conflict `K` notch + expandable Shafer/ABF/CBF math ledger), `CascadeLineageGraph` (log-lag causal DAG with collapsed wire pools & shared-owner brackets), `FramingOmissionMatrix` (3-tab length-guarded omission, regional `JSD_2` split & numeric discrepancies), atomic `ClaimLedger`, chaptered studio audio, and `VerificationReceiptModal` (*"Verify locally in browser"* via WebCrypto + `.md` / `.receipt.json` export). |
| `/storyline/[slug]` | **Developing Storyline Sagas** | Macro multi-day narrative threads linking distinct corroborated atomic `Story` clusters without fusing their atomic claim ledgers. |
| [`/track-record`](https://ultra-news.vercel.app/track-record) | **Public Track Record** | Pure Static ISR (`revalidate = 300`) asymmetric bento: pure-SVG Corroboration Funnel, dimensional `p25/p50/p75/p90` confirmation latency quantile ruler, inverted ink stability monolith, live `StoryStatusEvent` promotions, and sortable Empirical-Bayes (`tau = 15`) + Wilson 95% CI Publisher Break-First Ledger with `low_sample` guard (`n < 5`). |
| [`/verify`](https://ultra-news.vercel.app/verify) | **Claim Verification Workbench** | Pure Static ISR workbench with `?q=` client permalink sync, atomic sub-claim decomposition, `EpistemicGauge`, signed `ultranews-receipt-v1` receipt even on `not_seen_on_wire` checks, dynamic 1200×630 shareable Proof Card PNG (`/api/og/verify?q=...`), and 4-beat interactive specimen. |
| [`/briefing`](https://ultra-news.vercel.app/briefing) · `/briefing/[region]` | **The Briefing** | Pure Static ISR (`revalidate = 120`) hourly global and 7 pre-rendered regional editions (`africa`, `americas`, `europe`, `asia`, `middle-east`, `oceania`, `nigeria`) with synced `-16 LUFS` chaptered studio audio and edition diffs. |
| [`/record`](https://ultra-news.vercel.app/record) · [`/developing`](https://ultra-news.vercel.app/developing) | **The Record & Developing** | Corroboration-weighted archive (`independent_count` desc) and 12-hour velocity-ranked feed (`momentum_outlets`) with Velocity Radar and Crossing Watch (`2 -> 3+` origins). |
| [`/sources`](https://ultra-news.vercel.app/sources) · `/sources/[domain]` | **Publisher Transparency Profiles** | Registry of 221 publisher domains across 64 jurisdictions and 19 languages separating feed ingestion health from rolling 90-day Empirical-Bayes break-first confirmation rate, Wilson 95% CI ruler, median lead time, originality %, and logged corrections. |
| [`/rss#watchlist`](https://ultra-news.vercel.app/rss#watchlist) | **Feeds & Zero-Account Watchlists** | `WatchlistWorkspace` persisted in `localStorage` with `#watchlist=<base64url>` stateless sharing, live debounced matching-story preview, custom Watchlist RSS, Standard Webhooks HMAC config generator, and one-click combined **OPML 2.0** export. |
| [`/corrections`](https://ultra-news.vercel.app/corrections) | **Corrections & Retractions Ledger** | Pure Static ISR archive of immutable `ArticleVersion` records (`correction`, `retraction`, `material_edit`, `title_update`) with instant client filtering. |
| [`/methodology`](https://ultra-news.vercel.app/methodology) | **Methodology & Dimensional Blueprint** | Interactive pure-SVG monochrome technical drawing (`MethodologyBlueprint`) detailing all 6 V7 pipeline stages, formulas, resource budgets, and live `13/13` eval scorecard. |
| `/admin/editorial` | **Editorial Review Console** | `noindex` constant-time `X-Admin-Key` console for cluster split/merge (feeding `ClusteringDecisionLog` gold calibration pairs), manual brief synthesis, source overrides, and rolling 100-entry audit log. |

### The Wire Room v2 (`Cmd/Ctrl + K` Investigative Desk — `POST /api/v1/ask`)

Accessible globally or scoped to a single story dossier with four analytical modes (`Brief` / `synthesize`, `Fact-Check` / `verify`, `Framing` / `framing`, `Timeline` / `timeline`), real-time corroboration floors (`1+` · `2+ Confirmed` · `3+ Record`), live SSE stage telemetry (`parse` → `retrieve` → `audit` → `verify` → `synthesize`), Evidence Audit origin-vs-reprint provenance bar, `[n]` citations, up to 5 turns of conversational follow-up, and first-class **keyless extractive fallback** when no LLM API key is configured.

---

## 5-Runtime Cryptographic Receipt Conformance (`ultranews-receipt-v1`)

Every story (`/api/v1/stories/{slug}/receipt`) and claim check (`POST /api/v1/verify`) produces a deterministic `ultranews-receipt-v1` bundle signed with Ed25519 and pinned to `/api/v1/.well-known/ultranews-issuer.json` (RFC 8037 OKP JWKS). Five independent implementations verify receipts with 100% byte-for-byte parity:

| Runtime | Location | Footprint & Verification Capabilities |
| :--- | :--- | :--- |
| **1. Python Signer & Verifier** | [`backend/core/services/crypto_receipt.py`](backend/core/services/crypto_receipt.py) · [`sdk/python`](sdk/python) | Signs via `cryptography` (or HKDF-SHA256 key derived from `SECRET_KEY`); commits per-article epistemic provenance into Merkle leaves; stateless verification in `<1 ms`. |
| **2. Browser TypeScript WebCrypto** | [`frontend/lib/cryptoVerify.ts`](frontend/lib/cryptoVerify.ts) · [`sdk/typescript`](sdk/typescript) | Zero-dependency `globalThis.crypto.subtle` verifier powering *"Verify locally in browser"* on every dossier and `/verify` check. |
| **3. Memory-Safe Rust CLI & Crate** | [`rust/ultranews-proof`](rust/ultranews-proof) | `#![forbid(unsafe_code)]`, **870 KB** stripped release binary (`ed25519_dalek::verify_strict`), RFC 9162 inclusion proof generator, **plus** independent Subjective Logic `(b, d, u, K)` recomputation auditor (`--audit-epistemics`, live verified `max_delta: 0.0`). |
| **4. Zero-Dependency Go 1.24 CLI** | [`go/wirectl`](go/wirectl) | Pure Go 1.24 stdlib (`zero` external modules in `go.mod`): `verify-receipt`, 261-feed TCP-socket SSRF-guarded `probe`, `Last-Event-ID` SSE `watch`, and `mcp-stdio` bridge. |
| **5. Cloudflare Edge Shield Worker** | [`workers/edge-shield`](workers/edge-shield) | `<1 ms` edge `POST /api/v1/receipts/verify` across 300+ Cloudflare PoPs against edge-cached JWKS, plus SWR read caching, `/webhooks/websub` push receiver, and R2 `STALE-R2-FALLBACK` cold failover. |

### Copy-Paste Offline Verification Commands

```bash
# 1. Fetch a live signed story receipt and the issuer's Ed25519 JWKS
SLUG=$(curl -fsS https://ultra-news-emc.koyeb.app/api/v1/briefing | jq -r '.items[0].slug')
curl -fsS "https://ultra-news-emc.koyeb.app/api/v1/stories/${SLUG}/receipt" -o story.receipt.json
curl -fsS "https://ultra-news-emc.koyeb.app/api/v1/.well-known/ultranews-issuer.json" -o issuer.jwks.json

# 2. Verify + audit Subjective Logic (b, d, u, K) math independently in Rust (#![forbid(unsafe_code)])
cd rust/ultranews-proof && cargo build --release && cd ../..
./rust/ultranews-proof/target/release/ultranews-proof verify story.receipt.json \
  --jwks issuer.jwks.json --audit-epistemics --json
./rust/ultranews-proof/target/release/ultranews-proof inclusion story.receipt.json --leaf 0

# 3. Verify in pure zero-dependency Go 1.24 + audit all 261 live feeds with socket-level SSRF guard
cd go/wirectl && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o wirectl ./cmd/wirectl && cd ../..
./go/wirectl/wirectl verify-receipt story.receipt.json --jwks issuer.jwks.json --json
./go/wirectl/wirectl probe --registry backend/core/source_registry.py --workers 32 --max-age-days 30

# 4. Verify via Cloudflare Edge Shield (<1 ms, zero DB/origin hit) or Python CLI recipe
curl -fsS -X POST https://ultra-news-edge.emma-moghalu.workers.dev/api/v1/receipts/verify \
  -H "Content-Type: application/json" --data-binary @story.receipt.json | jq '{valid, key_id, proof_hash}'
python3 examples/verify-receipt-offline.py story.receipt.json --jwks issuer.jwks.json
```

---

## Remote MCP `5.1.0` Server & Agent-Native Discovery

ULTRA-NEWS hosts a public, **zero-authentication, strictly read-only** Model Context Protocol server (`v5.1.0`, negotiating protocol versions `2026-07-28`, `2025-11-25`, `2025-03-26`, and `2024-11-05`) over Streamable HTTP:

```text
https://ultra-news-emc.koyeb.app/api/v1/mcp
```

- **Discovery Descriptors:**
  - MCP Server Card: `https://ultra-news-emc.koyeb.app/api/v1/.well-known/mcp/server-card.json`
  - RFC 9727 API Catalog Linkset: `https://ultra-news-emc.koyeb.app/api/v1/.well-known/api-catalog`
  - LLM Context Guides: `https://ultra-news.vercel.app/llms.txt` & `https://ultra-news.vercel.app/llms-full.txt`
  - Markdown Content Negotiation (~80% token savings): send `Accept: text/markdown` to `/`, `/briefing`, `/story/{slug}`, `/track-record`, `/methodology` (or `/api/v1/stories/{slug}` and `/api/v1/briefing`), or request `.md` suffixes directly (`/wire.md`, `/briefing.md`, `/story/{slug}.md`, `/track-record.md`, `/methodology.md`).

### Live MCP `5.1.0` Capabilities (`backend/core/mcp.py`)

**17 Read-Only Tools** (all `readOnlyHint: true`, `idempotentHint: true`, `additionalProperties: false`, strict JSON-RPC `-32602` validation, emitting both text `content` and typed `structuredContent`):

| # | Tool | Purpose |
| :---: | :--- | :--- |
| 1 | `get_wire_briefing` | Corroborated Wire Room Briefing (`2+` independent newsrooms) with origin/reprint split, coverage health, snapshot diffs, and watch list (`region`, `topic`, `hours`, `limit`). |
| 2 | `search_verified_stories` | Hybrid semantic + lexical search across the story graph (`query`, `topic`, `region`, `min_independent`, `hours`, `from`, `to`, `include_wire_reprints`, `limit`, `offset`). |
| 3 | `get_story_dossier` | Complete verification dossier by `slug`: consensus lead, Subjective Logic `(b, d, u, K)`, Cascade DAG, Framing Matrix, trajectory, atomic claims, dual timeline, corrections, and articles. |
| 4 | `check_claim_corroboration` | Decomposes and verifies a `claim` across independent reporting origins; returns status (`corroborated`, `developing`, `single_source_unconfirmed`, `not_seen_on_wire`), expanded status, `(b, d, u, K)`, `sub_claims`, and signed receipt. |
| 5 | `list_source_trust` | Lists monitored newsrooms and Tier-0 primary institutions with separated ingestion health and Trust Graph metrics (`source_type`, `region`, `include_unhealthy`, `limit`). |
| 6 | `compare_newsroom_coverage` | Compares agreed facts, material disagreements vs editorial emphasis, length-guarded `framing_matrix`, primary-source alignment, and syndication lineage for `slug`. |
| 7 | `get_event_timeline` | Separated Event Timeline (real-world developments) vs Publication/Update Timeline (newsroom filing & revision cadence) plus corrections for `slug`. |
| 8 | `get_claim_evidence` | Atomic claims for `slug` (optional `claim_id`) with traceable per-article evidence spans, `stance`, `directness`, `evidence_class`, `(b, d, u, K)`, and `independence_group_id`. |
| 9 | `get_source_profile` | Publisher profile by `domain` (e.g., `bbci.co.uk`): parent org, country, rolling 90d Empirical-Bayes break-first track record, Wilson 95% CI, originality %, corrections, and feed health. |
| 10 | `get_story_updates` | Material changes on `slug` since an ISO-8601 `since` timestamp (new independent origins, primary documents, headline edits, corrections, wire pickups). |
| 11 | `get_regional_briefing` | Corroborated regional/country briefing (`region`: `global`, `africa`, `nigeria`, `europe`, `americas`, `asia`, `middle-east`, `oceania`; optional `topic`, `hours`, `limit`). |
| 12 | `get_corrections_and_retractions` | Immutable ledger of captured corrections, retractions, headline updates, and material edits (`story_slug`, `reason`, `limit`). |
| 13 | `get_methodology` | Machine-readable epistemic specification (`evidence-graph-v1` + `subjective-logic-abf-cbf-v1`), claim status rules, sensitive-claim caps, and known corpus limits. |
| 14 | `get_story_trajectory` | Chronological `StoryStatusEvent` milestones (`created`, `developing`, `corroborated`, `primary_added`, `dispute_detected`, `correction`, `merged`, `split`) and confirmation latencies for `slug`. |
| 15 | `get_wire_track_record` | Rolling corroboration funnel, latency quantiles (`p25/p50/p75/p90`), and Empirical-Bayes + Wilson 95% CI publisher break-first ledger (`days`, `region`, `min_sample`). |
| 16 | `get_story_cascade_and_framing` | Directed Information Cascade & Scoop-Origin DAG alongside the deterministic length-guarded cross-newsroom Framing, Omission & JSD Matrix for `slug`. |
| 17 | `get_verification_receipt` | Signed, offline-verifiable `ultranews-receipt-v1` Ed25519 + RFC 9162 Merkle cryptographic bundle for `slug`. |

- **11 Resource Surfaces:**
  - **5 Static Resources (`resources/list`):** `ultranews://briefing/latest`, `ultranews://sources/trust`, `ultranews://methodology/current`, `ultranews://track-record/current`, `ultranews://issuer/keys`.
  - **6 Parameterized URI Templates (`resources/templates/list`):** `ultranews://stories/{slug}/dossier`, `ultranews://stories/{slug}/comparison`, `ultranews://stories/{slug}/timeline`, `ultranews://story/{slug}/trajectory`, `ultranews://story/{slug}/receipt`, `ultranews://sources/{domain}/profile`.
- **5 Prompts:** `global_wire_briefing`, `compare_newsrooms`, `investigate_claim`, `nigeria_west_africa_briefing`, `story_changes_since_yesterday`.

### Client Configurations (Copy-Paste)

#### Claude Code CLI / Cursor (`.cursor/mcp.json`) / Windsurf

```bash
claude mcp add --transport http ultra-news https://ultra-news-emc.koyeb.app/api/v1/mcp
```

```json
{
  "mcpServers": {
    "ultra-news": {
      "url": "https://ultra-news-emc.koyeb.app/api/v1/mcp"
    }
  }
}
```

*(For Windsurf `~/.codeium/windsurf/mcp_config.json`, use `"serverUrl"` in place of `"url"`. Ready-to-copy files also live in [`examples/cursor-mcp.json`](examples/cursor-mcp.json) and [`examples/claude-desktop-mcp.json`](examples/claude-desktop-mcp.json).)*

#### Claude Desktop (Direct Connector or Zero-Dependency `wirectl` Static Binary Bridge)

Connect via **Settings → Connectors → Add custom connector** with `https://ultra-news-emc.koyeb.app/api/v1/mcp`, or use the single-binary Go `wirectl mcp-stdio` bridge (or Python `tools/ultranews-mcp/ultranews_mcp.py` bridge) with zero database or Node.js runtime required:

```json
{
  "mcpServers": {
    "ultra-news": {
      "command": "/path/to/ULTRA-NEWS/go/wirectl/wirectl",
      "args": ["mcp-stdio", "--endpoint", "https://ultra-news-emc.koyeb.app/api/v1/mcp"]
    }
  }
}
```

#### Verify Live MCP `5.1.0` Over `curl` (JSON-RPC 2.0 · `2026-07-28`)

```bash
# 1. Inspect capabilities & all 17 read-only tools
curl -fsS https://ultra-news-emc.koyeb.app/api/v1/mcp \
  | jq '{name, version, protocolVersions, readOnly, tools: (.tools | length), resources: (.resources | length), templates: (.resourceTemplates | length), prompts: (.prompts | length)}'

# 2. Initialize MCP 2026-07-28 session
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2026-07-28","capabilities":{},"clientInfo":{"name":"curl-audit","version":"1.0"}}}' | jq .

# 3. Verify a claim atomically with Subjective Logic (b, d, u, K)
curl -fsS -X POST https://ultra-news-emc.koyeb.app/api/v1/mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"check_claim_corroboration","arguments":{"claim":"Federal Reserve holds interest rates steady"}}}' \
  | jq '.result.structuredContent | {verdict, expanded_status, epistemic, proof_hash}'
```

---

## Zero-Dependency SDKs (`sdk/`) & Production Agent Recipes (`examples/`)

Both official SDKs wrap REST v1, MCP `5.1.0` JSON-RPC, `Last-Event-ID` SSE streaming, Standard Webhooks HMAC-SHA256 verification, and offline `ultranews-receipt-v1` Ed25519 + RFC 9162 Merkle auditing with **zero mandatory runtime dependencies**.

### TypeScript / JavaScript SDK ([`sdk/typescript`](sdk/typescript) — Node 18+, Bun, Deno, Workers, Browser)

```ts
import { UltraNewsClient, verifyReceiptOffline } from './sdk/typescript/src';

const client = new UltraNewsClient({ baseUrl: 'https://ultra-news-emc.koyeb.app' });
const briefing = await client.getBriefing({ region: 'global', limit: 5 });
const dossier = await client.getStory(briefing.items[0].slug);

console.log(dossier.title, dossier.epistemic); // { belief, disbelief, uncertainty, conflict_k, label }

const [receipt, jwks] = await Promise.all([
  client.getStoryReceipt(dossier.slug),
  client.getIssuerJwks(),
]);
const audit = await verifyReceiptOffline(receipt, jwks);
console.log('Ed25519 + RFC 9162 Merkle valid:', audit.valid);
```

### Python SDK ([`sdk/python`](sdk/python) — Python 3.10+ stdlib, optional `[crypto]` Ed25519)

```python
from ultranews import UltraNewsClient, verify_receipt_offline

client = UltraNewsClient()
briefing = client.get_briefing(region="global", limit=5)
slug = briefing["items"][0]["slug"]

dossier = client.get_story(slug)
receipt = client.get_story_receipt(slug)
audit = verify_receipt_offline(receipt, client.get_issuer_jwks())
print(dossier["title"], dossier.get("epistemic"), "valid=", audit.valid)
```

### Executable Recipes in [`examples/`](examples/)

| Recipe | Purpose |
| :--- | :--- |
| [`examples/vercel-ai-sdk-agent.ts`](examples/vercel-ai-sdk-agent.ts) | MCP `5.1.0` research agent gating claims on `(b, d, u, K)`, escalating automatically to `compare_newsroom_coverage` when `conflict_k >= 0.25`, and enforcing `not_seen_on_wire` non-falsehood. |
| [`examples/python-research-agent.py`](examples/python-research-agent.py) | End-to-end Python investigative agent pulling dossiers, inspecting Subjective Logic simplex posture, and auditing Ed25519 receipts offline. |
| [`examples/webhook-receiver.ts`](examples/webhook-receiver.ts) | Web-Standard `Request -> Response` webhook handler verifying Standard Webhooks (`webhook-signature`) & `X-UltraNews-Signature` over raw bytes with 300s replay & `webhook-id` idempotency ring. |
| [`examples/verify-receipt-offline.py`](examples/verify-receipt-offline.py) | Standalone offline `.receipt.json` CLI verifier against `/.well-known/ultranews-issuer.json` or local `--jwks` (exit codes `0` / `2` / `1`). |
| [`examples/claude-desktop-mcp.json`](examples/claude-desktop-mcp.json) · [`examples/cursor-mcp.json`](examples/cursor-mcp.json) | Drop-in MCP `5.1.0` host configurations. |

---

## REST, SSE, Markdown & Feed API Overview

All endpoints live under `/api/v1/` (public GET responses carry edge `Cache-Control` + `Vary: Accept`; public reads metered at `60 req/min` per IP; `X-Internal-Token` exempts Next.js ISR builds from read throttling only and never `/ask`):

| Endpoint | Method | Auth | Description |
| :--- | :---: | :---: | :--- |
| `/stories` · `/stories/{slug}` · `/stories/{slug}/related` | GET | — | Story editions (`sort=latest\|momentum\|significance`, `min_sources`, `category`, `q`), full V7 dossiers (`epistemic`, `cascade`, `framing_matrix`, `trajectory`, `verification_receipt`, `Accept: text/markdown` negotiated), and related clusters. |
| `/stories/{slug}/trajectory` · `/receipt` · `/markdown` | GET | — | Monotonic `StoryStatusEvent` trajectory & confirmation lags, signed `ultranews-receipt-v1` bundle, and direct `text/markdown` dossier (`X-Markdown-Tokens`). |
| `/stories/{slug}/comparison` · `/updates` · `/audio` | GET | — | Newsroom coverage + length-guarded `framing_matrix`, material updates since timestamp, and cached studio story MP3. |
| `/storylines` · `/storylines/{slug}` | GET | — | Macro multi-day developing `Storyline` sagas grouping related atomic `Story` clusters (`<= 4` SQL queries, generation-cached). |
| `/track-record` | GET | — | Rolling corroboration funnel, latency quantiles (`p25/p50/p75/p90`), recent transitions, and Empirical-Bayes + Wilson 95% CI break-first ledger (`days`, `region`, `min_sample`). |
| `/verify` · `/receipts/verify` | POST | — | Atomic claim decomposition + signed receipt (`/verify`), and stateless `<1 ms` zero-DB cryptographic receipt verification (`/receipts/verify`, also served at Cloudflare Edge Shield). |
| `/ask` | POST | — | **Wire Room v2** streamed SSE investigative desk (`mode=synthesize\|verify\|framing\|timeline`, `min_outlets`, `region`, `story`, `history`). |
| `/stream` | GET | — | Coalesced shared-snapshot Postgres SSE stream (`Last-Event-ID`, `?min_sources=`, `?event_type=`, max 100 concurrent connections, 0 DB queries when idle). |
| `/briefing` · `/briefing/markdown` | GET | — | Global and regional corroborated briefings (`region`, `topic`, `hours`), chaptered R2 audio, snapshot diffs, and `text/markdown` edition. |
| `/sources` · `/sources/{domain}/profile` | GET | — | 261-feed source registry (221 publisher domains, 64 jurisdictions, 19 languages) and publisher transparency profiles enriched with 90-day Empirical-Bayes break-first `track_record`. |
| `/corrections` · `/methodology` · `/methodology/evals` | GET | — | Immutable revision/retraction ledger, machine-readable epistemic spec, and live `13/13` evaluation scorecard JSON. |
| `/.well-known/ultranews-issuer.json` · `/receipts/public-key` | GET | — | RFC 8037 OKP Ed25519 public keyset (JWKS) for offline receipt verification (`max-age=3600`). |
| `/.well-known/mcp/server-card.json` · `/.well-known/api-catalog` | GET | — | MCP `5.1.0` Server Card and RFC 9727 `application/linkset+json` API Catalog. |
| `/mcp` | GET/POST | — | Remote MCP `5.1.0` Streamable HTTP discovery (`GET`) and JSON-RPC 2.0 (`POST`, `2026-07-28`). |
| `/feeds/{wire,developing,record}.xml` · `/feeds/topic/{slug}.xml` · `/feeds/watch.xml` · `/feeds/briefing-audio.xml` | GET | — | Edition RSS, per-topic RSS, corroboration-gated Watchlist RSS (`?q=...&min_sources=2&original_only=1`), and iTunes Podcast RSS. |
| `/health/live` · `/health` · `/metrics` | GET | — / Token | Process liveness (`200`), deep readiness (`503` when degraded), and access-controlled Prometheus metrics. |
| `/admin/trigger-ingest` | POST | OIDC JWT | Triggers ingestion from GitHub Actions pinned strictly to `GITHUB_OIDC_REPOSITORY`. |
| `/admin/seed-db` · `/admin/editorial/audit` · `/admin/stories/{slug}/split` · `/admin/stories/merge` · `/admin/stories/{slug}/synthesize` · `/admin/clustering/decisions` · `/admin/sources/{domain}/override` | GET/POST | `X-Admin-Key` | Constant-time protected editorial review operations updating centroids, cascade lineage, `StoryStatusEvent`, and rolling audit trail. |

---

## Local Development, CI Quality Gates & Self-Hosting

### 1. Docker Compose Quickstart (PostgreSQL 16 + `pgvector` + Redis + Next.js 16)

```bash
git clone https://github.com/emmanuelrichard01/ULTRA-NEWS.git
cd ULTRA-NEWS
cp .env.example .env

make setup     # build images, start services, run migrations, seed 261 sources
make pipeline  # synchronous ingest -> V6 cluster/reconcile -> V7 cascade/epistemics/trajectory -> briefing
```

- **Frontend:** `http://localhost:3000`
- **API OpenAPI Docs:** `http://localhost:8000/api/v1/docs`
- **Local MCP `5.1.0` Discovery:** `http://localhost:8000/api/v1/mcp`

**AI & Audio are completely optional.** Without API keys, `/ask` and `/briefing` run in deterministic extractive mode, framing/cascade/Subjective-Logic/receipt engines run 100% locally in pure Python, and audio falls back to normalized Web Speech.

### 2. Verification, Benchmark & Operations Commands

```bash
make help               # List all Makefile targets
make pipeline           # Synchronous ingest -> cluster -> reconcile -> epistemics -> synthesis
make eval               # 72-pair + 3-wave B-Cubed multilingual V6 clustering benchmark
make test               # Full backend pytest (572 zero-network tests) + frontend tsc/eslint
make lint               # ruff==0.16.1 + tsc --noEmit + eslint
make mcp                # Run local stdio MCP 5.1.0 server
make trust              # Recompute Source Trust Graph metrics
make sources            # Validate all 261 feeds (with 30-day freshness guard)
make retention          # Dry-run cap-safe tiered retention report

# Direct backend management commands (inside backend/)
python manage.py run_evals --strict                         # 13/13 editorial & security launch gate
python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.88 --fail-under-bcubed-f1 0.90
python manage.py reembed_corpus --days 14 --batch-size 128  # Batch re-embed active corpus & centroids
python manage.py backfill_trajectory --days 30              # Idempotent StoryStatusEvent reconstruction
python manage.py db_report                                  # Physical vs live Postgres MB vs budget
python manage.py generate_briefing_audio                    # Master & upload -16 LUFS briefing MP3
python manage.py dispatch_alerts --dry-run                  # Preview signed Standard Webhooks / alerts

# High-concurrency Go ingestion daemon, polyglot verifiers, SDKs & Cloudflare Workers
(cd go/ingestd && go vet ./... && go test -race ./...)
(cd rust/ultranews-proof && cargo test && cargo clippy --all-targets -- -D warnings)
(cd go/wirectl && go vet ./... && go test -race ./...)
npx --prefix frontend tsc --noEmit -p sdk/typescript/tsconfig.json
node workers/edge-shield/test/verify.mjs
node --test workers/edge-shield/test/websub.test.mjs workers/cron-dispatcher/test/dispatcher.test.mjs
```

### 3. Curated OPML 2.0 Packs & Signed Standard Webhooks Alerts

Import domain-specific OPML 2.0 packs (`presets/`) or export your own via `manage.py export_opml`:

```bash
python manage.py import_opml presets/nigeria-macro-tech.opml
python manage.py import_opml presets/ai-infra-research.opml
python manage.py import_opml presets/global-central-banks-primary.opml --source-type primary
python manage.py import_opml presets/global-geopolitics.opml
```

Configure `WATCHLIST_RULES` (supporting `triggers`: `corroboration_reached`, `dispute_detected`, `correction_issued`, `primary_source_added`, `original_only`, `escalate_delta`, and `quiet_hours_utc`) alongside `ALERT_WEBHOOK_URL` + `ALERT_WEBHOOK_SECRET` (`whsec_<base64>` or UTF-8 secret) or `TELEGRAM_BOT_TOKEN` / `SLACK_WEBHOOK_URL` / `DISCORD_WEBHOOK_URL`. Outbound webhooks enforce `https://` + DNS-resolution SSRF protection and emit Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`) and `X-UltraNews-Signature: sha256=<hex>`.

### 4. Key Environment Variables (Full List in [`.env.example`](.env.example))

| Scope | Variables | Purpose |
| :--- | :--- | :--- |
| **Core Backend** | `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `DATABASE_URL`, `REDIS_URL`, `FRONTEND_URL` | Fails closed on startup when `DEBUG=0` and `SECRET_KEY` is unset. |
| **Crypto & Webhooks** | `RECEIPT_ED25519_PRIVATE_KEY`, `ALERT_WEBHOOK_SECRET`, `ALERT_WEBHOOK_URL` | Optional explicit Ed25519 key (otherwise derived deterministically via `HKDF-SHA256` from `SECRET_KEY`, leaking zero secret bits in JWKS); Standard Webhooks HMAC-SHA256 secret. |
| **Security & Auth** | `ADMIN_API_KEY`, `GITHUB_OIDC_REPOSITORY`, `INTERNAL_API_TOKEN`, `REVALIDATE_SECRET`, `TRUST_PROXY_HEADERS` | Constant-time editorial admin auth, repo-pinned OIDC ingest, SSR read rate-limit exemption, ISR tag purges. |
| **LLM & Audio** | `LLM_PROVIDER`, `LLM_API_KEY`, `TTS_PROVIDER` (`auto`\|`gemini`\|`kokoro`\|`none`), `GEMINI_API_KEY`, `AUDIO_STORAGE_URL`, `AUDIO_UPLOAD_TOKEN` | Pluggable LLM synthesis (`groq`, `cerebras`, `openrouter`, `gemini`, `openai`, `ollama`, `none`); Gemini 3.8 Flash TTS with Kokoro-82M ONNX failover to Cloudflare R2; `AUDIO_UPLOAD_TOKEN` also secures private R2 `raw-docs/` & `websub-inbox/`. |
| **Storage Budget** | `DATABASE_BUDGET_MB`, `LAZY_DEEP_FETCH_ENABLED`, `RETENTION_RAW_DOCUMENT_DAYS`, `RETENTION_ARTICLE_PAYLOAD_DAYS`, `RETENTION_UNCORROBORATED_STORY_DAYS`, `RETENTION_STATUS_EVENT_DAYS` | Lazy post-promotion R2 raw-doc offloading + cap-safe retention (`DELETE -> VACUUM -> batched UPDATE`) keeping live heap + HNSW/GIN indexes comfortably inside Neon's `512 MB` budget. |
| **Frontend (Vercel)** | `API_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL`, `INTERNAL_API_TOKEN`, `REVALIDATE_SECRET`, `IMAGE_HOST_ALLOWLIST` | Point server-side `API_URL` at Cloudflare Edge Shield (`ultra-news-edge`) to slash Neon egress; keep `NEXT_PUBLIC_API_URL` at Koyeb for public MCP/SSE/Ask URLs; keep `INTERNAL_API_TOKEN` server-only (never `NEXT_PUBLIC_`). |

---

## Deep-Dive Documentation

| Document | Covers |
| :--- | :--- |
| [`OVERVIEW.md`](OVERVIEW.md) | Plain-English, jargon-free explanation of what Ultra News does end-to-end and what it does not claim |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Complete V7 architecture, Subjective Logic / Cascade / Framing / Merkle-Ed25519 math, ER schema, Neon 512 MB & Koyeb 512 MB budgets, and explicit Epistemic Guarantees & Non-Claims |
| [`docs/AI.md`](docs/AI.md) | Local multilingual embeddings (`Xenova/multilingual-e5-small`), V6 4-stage clustering, Wire Room v2 RAG modes, brief validation, Studio Audio TTS failover, and verified constants |
| [`go/ingestd/`](go/ingestd/) | High-concurrency Go HTTP/2 ingestion daemon (`32x` multi-protocol RSS/Atom/JSON/Sitemap/WHO OData/ReliefWeb/SEC EDGAR + adaptive tier scheduling + R2 WebSub inbox drain) |
| [`rust/ultranews-proof/README.md`](rust/ultranews-proof/README.md) | `#![forbid(unsafe_code)]` Rust offline Ed25519 + RFC 9162 Merkle verifier & independent Subjective Logic auditor |
| [`go/wirectl/README.md`](go/wirectl/README.md) | Zero-dependency Go 1.24 operations CLI: SSRF-guarded 261-feed prober, offline receipt verifier, SSE watcher, and `mcp-stdio` bridge |
| [`workers/edge-shield/README.md`](workers/edge-shield/README.md) · [`workers/cron-dispatcher/`](workers/cron-dispatcher/) | Cloudflare Edge Shield Worker (300+ PoP SWR cache, R2 failover, `<1 ms` edge verify, `/webhooks/websub`) & 10-minute backlog-aware Cron Dispatcher |
| [`sdk/typescript/README.md`](sdk/typescript/README.md) · [`sdk/python/README.md`](sdk/python/README.md) | Zero-dependency TypeScript (`@ultranews/sdk`) and Python (`ultranews`) client SDKs |
| [`tools/ultranews-mcp/README.md`](tools/ultranews-mcp/README.md) · [`docs/engineering/MCP_DIRECTORY_SUBMISSIONS.md`](docs/engineering/MCP_DIRECTORY_SUBMISSIONS.md) | Stdio MCP `5.1.0` bridge and directory submission playbook (Official Registry, Smithery, Glama, Awesome lists) |
| [`docs/engineering/two-stage-news-clustering.md`](docs/engineering/two-stage-news-clustering.md) | Why raw cosine similarity fails at news event resolution and how multi-stage verification eliminated false merges |
| [`docs/engineering/zero-dollar-ai-pipeline-postmortem.md`](docs/engineering/zero-dollar-ai-pipeline-postmortem.md) | Production failures diagnosed and fixed across Neon, Koyeb, Vercel, Cloudflare, and GitHub Actions |
| [`docs/incidents/2026-09-neon-capacity.md`](docs/incidents/2026-09-neon-capacity.md) | Neon 512 MB storage & egress incident postmortem, cap-safe retention ordering, and V7 Frankfurt + Edge Shield permanent resolution |
| [`GO-LIVE.md`](GO-LIVE.md) · [`DEPLOYMENT.md`](DEPLOYMENT.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`docs/SOP.md`](docs/SOP.md) · [`docs/ROADMAP.md`](docs/ROADMAP.md) | Step-by-step `$0` deploy recipe, full deployment reference, benchmark/OPML contributor guide, engineering SOP, and living roadmap |

---

## License

MIT License © 2025–2026 Ultra News
