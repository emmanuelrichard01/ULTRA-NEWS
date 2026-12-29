# ULTRA-NEWS v5 — System Architecture

> Reflects `main` HEAD (`methodology_version: "evidence-graph-v1"`, `MCP 5.0.0`). Where a constant or performance bound was chosen by measurement, the reproducible command is named — re-run it rather than taking prose on faith.

---

## 1. Architectural Thesis

Most news aggregators and AI news assistants collapse at three structural fault lines:

1. **Article-level feeds confuse volume with verification.** Ten outlets reprinting one Associated Press wire dispatch look like ten independent confirmations unless syndication lineage is collapsed before counting.
2. **Official statements masquerade as corroborated facts.** When a ministry or corporate spokesperson issues a press release and four newsrooms quote it, the underlying claim still rests on a single interested-party origin (`primary_source_only = true`).
3. **Ungrounded AI chat fabricates certainty.** Standard RAG over raw articles lets one heavily covered event dominate context slots, blends unconfirmed rumors with corroborated consensus, and treats absence from the index as proof of falsehood.

**ULTRA-NEWS's core architectural bet:** the primary database entity is a **`Story`** (a real-world event cluster) decomposed into atomic **`StoryClaim`** propositions linked via traceable **`ClaimEvidence`** spans, where every corroboration metric counts **independent reporting origins** rather than raw articles or syndicated mirrors.

---

## 2. End-to-End v5 Pipeline Architecture

```mermaid
flowchart TD
    subgraph ING["1. Ingestion & Immutable Versioning (hourly CI / Celery)"]
        FEEDS["56 Monitored Feeds (45 Newsrooms + 11 Tier-0 Primary)"]
        SSRF["SSRF Guard + URL Canonicalizer (core/url_safety.py)"]
        FETCH["Conditional GET (ETag / 304) + Trafilatura + nh3"]
        GUARD["Interstitial Filter + Non-Latin UNK Guard"]
        VER["Article + RawDocument + Immutable ArticleVersion"]
        FEEDS --> SSRF --> FETCH --> GUARD --> VER
    end

    subgraph CLU["2. V6 Hybrid Event-Resolution & Graph Reconciliation"]
        EMB["fastembed BAAI/bge-small-en-v1.5 (384d CPU, Title-Weighted Hygiene)"]
        HNSW["Stage-1 Hybrid Recall: Story HNSW + Article Max-Sim HNSW + GIN FTS"]
        V2["Stage-2 Verifier: Digest/Modality Guards, Written Numbers, ONNX Cross-Encoder"]
        V3["Stage-3 Narrow-Band Batched LLM Judge (Gemini 3.5 Flash-Lite, ~3-5% pairs)"]
        V4["Stage-4 Post-Hoc Graph Reconciler: Splits, Complete-Linkage Merges, Storylines"]
        EMB --> HNSW --> V2 --> V3 --> V4
    end

    subgraph EVID["3. Lineage, Atomic Claims & Synthesis"]
        SYN["Syndication Collapse: PSL Domain + Wire Datelines + Shingles >= 0.45"]
        CLAIMS["Atomic Claim Graph: StoryClaim + ClaimEvidence + Sensitive Caps"]
        TOPIC["Dual-Signal Topic Vote + Materialized 12h Momentum + Trust Graph"]
        BRIEF["Structured AI Brief + BriefingSnapshot (LLM Preset or Extractive)"]
        SYN --> CLAIMS --> TOPIC --> BRIEF
    end

    subgraph AUDIO["4. Studio Broadcast Audio Pipeline"]
        SCRIPT["Spoken Normalization (strip citations, expand currencies/acronyms)"]
        TTS["TTS Auto Chain: Gemini 3.8 Flash TTS -> Kokoro-82M ONNX Fallback"]
        MASTER["FFmpeg Mastering (80Hz HPF, -16 LUFS, 64kbps Mono MP3 + Chapters)"]
        R2["Cloudflare R2 Audio CDN Worker (HTTP 206 Seeking, 48h Prune)"]
        SCRIPT --> TTS --> MASTER --> R2
    end

    subgraph SRV["5. Multi-Surface Serving & Distribution"]
        PG[("PostgreSQL 16 + pgvector + CorpusState")]
        API["Django Ninja API (Koyeb 512MB, ETag, Rate Limits)"]
        WEB["Next.js 16 App Router ISR (Vercel)"]
        MCP["Remote MCP 5.0.0 (Streamable HTTP /api/v1/mcp + Stdio)"]
        ASK["Wire Room v2 SSE (/api/v1/ask: 4 Modes + Inline Verify)"]
        DIST["Edition/Topic/Watchlist/Podcast RSS + AlertDelivery Webhooks"]
    end

    VER --> EMB
    V4 --> SYN
    BRIEF --> SCRIPT
    BRIEF --> PG
    R2 --> PG
    PG --> API
    API --> WEB
    API --> MCP
    API --> ASK
    API --> DIST
```

### Technology Stack

| Layer | Implementation | Architectural Rationale |
| :--- | :--- | :--- |
| **API & Transport** | Django 5 + Django Ninja (`/api/v1/*`) + ASGI | Typed schemas, OpenAPI docs, native async SSE streaming for `/ask`, zero DRF serialization overhead. |
| **Database & Vector** | PostgreSQL 16 + `pgvector` (`HnswIndex`) | Single ACID store for relational evidence graph, 384d vector ANN search, GIN full-text search, and cross-process coordination (`CorpusState`). |
| **Embeddings** | `fastembed` (`BAAI/bge-small-en-v1.5`, 384d, ONNX CPU) | Zero per-article API spend; pre-warmed at ASGI start (`config/asgi.py`); empirically outperformed 768d/1024d models on same-event separation (`manage.py benchmark_embeddings`). |
| **Sanitization** | `nh3` (Rust HTML sanitizer) + `trafilatura` | Eliminates stored XSS; combined with `is_interstitial_text()` to block HTTP 200-OK DataDome/CAPTCHA/ad-blocker walls. |
| **LLM Synthesis** | Pluggable presets (`groq`, `cerebras`, `openrouter`, `gemini`, `openai`, `ollama`, `none`) | Per-model fallback chains; keyless extractive mode is a first-class operational mode, not a crash path. |
| **Broadcast Audio** | Gemini 3.8 Flash TTS → Kokoro-82M ONNX → FFmpeg → Cloudflare R2 | Synthesized once per snapshot (`BriefingSnapshot.cache_key`) or story script hash; $0 CDN egress via Cloudflare Worker (`workers/audio-cdn/`). |
| **Frontend** | Next.js 16 App Router (RSC + ISR + Liquid Glass UI) | Static/ISR HTML with zero `<main>` CSR bailouts, pure-SVG data visualizations (`EvidenceConstellation`, `CoverageCadence`, `EditionIntelligenceHeader`), tag-based revalidation. |
| **MCP Server** | Native stateless JSON-RPC 2.0 (`core/mcp.py` + `api/mcp_http.py`) | Zero external MCP SDK runtime dependencies; supports Streamable HTTP (`2025-03-26` & `2024-11-05`) and local stdio (`manage.py run_mcp` / `tools/ultranews-mcp/ultranews_mcp.py`). |

---

## 3. Evidence Graph v5 Data Model

All relational, vector, revision, claim, snapshot, and alert-delivery state lives in PostgreSQL 16 (`backend/core/models.py`):

```mermaid
erDiagram
    Source ||--o{ Article : publishes
    Source ||--o{ RawDocument : fetches
    Story ||--o{ Article : groups
    Story ||--o{ StoryClaim : decomposes_into
    Story ||--o{ AlertDelivery : triggers
    Article ||--o| RawDocument : full_text
    Article ||--o{ ArticleVersion : revisions
    StoryClaim ||--o{ ClaimEvidence : backed_by
    Article ||--o{ ClaimEvidence : evidences
    Category }o--o{ Story : classifies

    Source {
        string name
        string url UK
        string publisher_domain
        string parent_organization
        string source_type
        string source_role
        string trust_tier
        string region
        int consecutive_failures
        datetime last_success_at
        int articles_broken_first
        float corroboration_rate
        float original_reporting_rate
    }

    Story {
        string slug UK
        string title
        string status
        int source_count
        int independent_count
        int original_reporting_count
        int momentum_outlets
        float velocity_score
        json ai_summary
        vector_384 embedding
    }

    Article {
        string slug UK
        string url UK
        string canonical_url
        string author
        string content_hash
        bool is_primary_source
        bool is_syndicated
        string wire_credit
        string independence_group_id
        int version_count
        tsvector search_vector
        vector_384 embedding
    }

    ArticleVersion {
        int version_number
        string title
        string version_reason
        string correction_note
        datetime captured_at
    }

    StoryClaim {
        string claim_hash
        string claim_text
        string claim_type
        string status
        string expanded_status
        string evidence_strength
        int independence_group_count
        bool primary_source_only
        string sensitive_category
        string methodology_version
    }

    ClaimEvidence {
        string stance
        string directness
        string evidence_class
        string independence_group_id
        string span_excerpt
    }

    BriefingSnapshot {
        string cache_key UK
        int window_hours
        string synthesis_type
        json payload
        datetime created_at
    }

    AlertDelivery {
        string rule_name
        string channel
        int independent_count_at_send
        datetime sent_at
    }
```

### Core Model Responsibilities

- **`Source`**: Separates **ingestion health** (`last_fetched_at`, `last_success_at`, `consecutive_failures`, circuit breaker at `FAILURE_THRESHOLD = 12`, conditional GET `etag` / `last_modified`) from **editorial identity & reporting metrics** (`publisher_domain` via bundled Public Suffix List `tldextract`, `parent_organization`, `source_type` `news | primary`, `source_role` `wire_service | major_newsroom | specialist | regional_newsroom | primary_institution | aggregator`, `trust_tier` `auto_publish | review_queue`, `articles_broken_first`, `corroboration_rate`, `original_reporting_rate`).
- **`Story`**: Event cluster primary entity. Tracks `source_count` (total articles), `independent_count` (distinct registrable publishers), `original_reporting_count` (distinct non-syndicated reporting origins), `status` (`wire | developing | corroborated`), materialized `momentum_outlets` (12h distinct publisher pickup, avoiding 251 ms per-request `COUNT(DISTINCT)` joins in favor of a 7.6 ms partial index scan), `ai_summary` JSON (consensus brief, discrepancies, open questions, event timeline, cached studio audio metadata), and normalized 384d centroid `embedding` (`HnswIndex`, `m=16`, `ef_construction=64`, `vector_cosine_ops`).
- **`Article` & `RawDocument`**: `Article` enforces an **excerpt-only display contract** (~40-word `excerpt` + outbound link, `canonical_url` stripped of tracking params, `author`, `video_url`, `is_syndicated`, `wire_credit`, `independence_group_id`, `version_count`, trigger-maintained `search_vector` GIN index, and 384d HNSW `embedding`). `RawDocument` holds internal-only full extracted prose for embedding, syndication shingling, and synthesis — never rendered to readers and pruned aggressively under tiered retention.
- **`ArticleVersion`**: Compact immutable revision ledger (`uniq_article_version_number`). Whenever re-ingestion or feed updates reveal a changed headline, substantive body edit (word Jaccard `< 0.85`), explicit editor's note (`correction`), or `retraction`, a new immutable row is written instead of silently overwriting prior claims.
- **`StoryClaim` & `ClaimEvidence`**: Decomposes a story into independently evaluable atomic propositions (`fact | attribution | figure | timeline | discrepancy`) with traceable per-article links (`uniq_claim_article_evidence`) carrying `stance` (`supports | contradicts | mentions | attributes | contextualises | unclear`), `directness` (`direct | reported | inferred`), `evidence_class` (`primary | firsthand_reporting | secondary_reporting | wire_reprint | official_statement | expert_analysis`), `independence_group_id`, and `span_excerpt`.
- **`BriefingSnapshot` & `CorpusState`**: Cross-process Postgres state eliminating `locmem` split-brain on zero-cost deployments where GitHub Actions runs ingestion/clustering/audio and Koyeb serves HTTP. `CorpusState` stores a monotonic generation counter polled with a 15s L1 TTL; `BriefingSnapshot` persists warmed hourly global (`briefing:v1:*`) and regional (`briefing:v2:*`) digests plus Cloudflare R2 audio chapter manifests.
- **`AlertDelivery`**: Deduplication and escalation ledger (`uniq_alert_rule_channel_story`) powering `manage.py dispatch_alerts` for Telegram, Slack, Discord, and custom webhooks.

---

## 4. V6 Hybrid Event-Resolution Clustering, Syndication Collapse & Topic Consensus

### 4.1 Four-Stage Hybrid Event Resolution & Storyline Ontology

Single-stage `BAAI/bge-small-en-v1.5` cosine similarity leaves a hard overlap band (`[0.62, 0.88)`) where vocabulary-divergent paraphrases miss (`"CBN"` vs `"Apex Bank"`) while distinct same-country incidents falsely merge (`"Truck crash kills 41 in Nigeria"` vs `"Plane crash kills four near Nigerian airport"`), and greedy arrival-order assignment creates order-dependent splits.

ULTRA-NEWS V6 (`core/event_verifier.py`, `core/clustering.py`, `core/services/event_judge.py`, `core/reconciliation.py`) resolves events through a 4-stage precision-first cascade plus two-level ontology (`Story` vs `Storyline`):

1. **Pre-Cluster Content Hygiene & Title-Weighted Embeddings**: Classifies every article (`report | digest | live_blog | gallery | commentary`) so multi-topic digests (`Morning recap:`, `Tuesday briefing:`) never poison single-event clusters, strips RSS boilerplate (`VIDEO:`, `BREAKING:`) prior to batch embedding, and weights centroids by **independent publisher group** (preventing a 5-article local flood from drowning global wires).
2. **Stage-1 Hybrid Candidate Recall**: Combines pgvector HNSW Story centroid search (`ef_search=100`, `hnsw.iterative_scan=strict_order`), Article Max-Sim HNSW search (preventing centroid dilution), and Postgres GIN lexical recall (`Article.search_vector`).
3. **Stage-2 Deterministic Guards + Calibrated ONNX Cross-Encoder**: Enforces non-Latin `[UNK]` guards, digest isolation, written-number normalization (`four` → `num:4`, `forty-one` → `num:41`), exclusive physical & editorial event frames (`aviation_crash` vs `road_crash` vs `maritime_accident` vs `natural_disaster`, `rate_hold` vs `rate_hike` vs `rate_cut`, `protest_march` vs `kinetic_attack`) EVEN above the `0.85` auto-merge ceiling, continuous temporal decay, and batched CPU ONNX Cross-Encoder reranking (`Xenova/ms-marco-MiniLM-L-12-v2`, enabled on 7 GB CI runners, OFF on the 512 MB Koyeb API host).
4. **Stage-3 Narrow-Band Batched LLM Event Judge (`core/services/event_judge.py`)**: Consulted ONLY on the narrow uncertain band, packing up to 16 pairs per JSON prompt on `gemini-3.5-flash-lite` (with symmetric caching, per-run budget cap, and keyless graceful degradation), returning `same_event | same_storyline | unrelated`.
5. **Stage-4 Post-Hoc Graph Reconciliation & Two-Level `Storyline` Assembly (`core/reconciliation.py`)**: Runs `manage.py reconcile_clusters` after each pipeline batch:
   - **Pass 1 (Cohesion Splits):** Ejects digests, modality conflicts, and LLM-confirmed outliers against the cluster's hard-news medoid.
   - **Pass 2 (Complete-Linkage Graph Merge):** Heals order-dependent splits using medoid embeddings, a `0.78` complete-linkage cohesion floor, and Gemini Flash-Lite verification below `0.94` cosine.
   - **Pass 3 (Two-Level `Storyline` Threads):** Links distinct corroborated atomic `Story` clusters into macro developing sagas (`/storyline/[slug]`, `GET /api/v1/storylines`, additive MCP `get_story_dossier.storyline`) without polluting atomic claim ledgers.
   - **Editorial Feedback Flywheel (`ClusteringDecisionLog`):** Every admin split/merge on `/admin/editorial` persists permanent gold-labeled training pairs powering `manage.py calibrate_clustering_model`.

Measured on the 72-pair + 3-wave B-Cubed/ARI CI benchmark (`backend/core/evals/clustering_pairs.json`, `clustering_clusters.json`, `manage.py eval_clustering`):

| Pipeline | Pair Precision | Pair Recall | Pair F1 | False Merge Rate | Wave B-Cubed F1 | Wave Purity |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Stage-1 cosine only (`>= 0.80`) | `0.882` | `0.455` | `0.600` | `5.1%` | `0.914` | `0.963` |
| **V6 Hybrid Verified** | **`1.000`** | **`0.849`** | **`0.918`** | **`0.0%`** | **`0.952`** | **`1.000`** |

### 4.2 Syndication & Ownership Lineage (`core/syndication.py`)

Counting registrable domains (`Story.independent_count`) via the bundled Public Suffix List (`tldextract`, offline snapshot with `suffix_list_urls=()`) prevents one newsroom with five RSS feeds from corroborating itself, but leaves wire syndication unaddressed. `analyze_cluster_syndication()` runs chronologically over each cluster:

1. **Explicit wire attribution**: Detects datelines/bylines for `AP`, `Reuters`, `AFP`, `NAN`, `Bloomberg`, `PA Media`, `dpa`, `Xinhua`, and `Anadolu`. The earliest publisher carrying a wire credit creates the wire origin group (`wire:<agency>:<hash>`); subsequent publishers inherit that exact `independence_group_id` and receive `is_syndicated = True`. Wire origin domains (`apnews.com`, `reuters.com`, `afp.com`, `bloomberg.com`, `nannews.ng`) are never marked syndicated against themselves.
2. **Shingle containment near-duplicate detection**: Computes word 4/5-gram containment (`|A ∩ B| / min(|A|, |B|)`) rather than Jaccard (because publishers routinely trim wire stories to three paragraphs, diluting Jaccard while keeping near-100% prefix containment). Containment `>= 0.45` with `>= 6` shared shingles collapses the reprint into the earlier publisher's `independence_group_id`.
3. **Parent ownership & primary separation**: Known corporate parents (`Source.parent_organization`) and institutional primary feeds (`source_type = 'primary'`) are surfaced explicitly in newsroom comparisons (`compare_newsroom_coverage`) and the `EvidenceConstellation` flow graph.

### 4.3 Dual-Signal Semantic Topics & Editions

- **Topics (`core/topics.py`)**: Combines publisher filing signals (URL section, RSS `<category>` tags, feed section) with prototype-embedding semantic distinctiveness (`top-1 - mean(rest)` rather than an absolute floor, lifting corpus coverage from `53%` → `98%`), resolved via one vote per publisher (`Story.primary_category`).
- **Three Editions — Orderings of One Corpus**:
  - **The Wire** (`-first_seen_at, -id`): Immutable cursor pagination.
  - **Developing** (`-momentum_outlets, -last_updated_at, -id`): Capped snapshot ranked by distinct publishers gained in the trailing 12 hours (`published_date`, never `created_at`).
  - **The Record** (`-independent_count, -source_count`): Capped snapshot ranked by independent corroboration weight.

---

## 5. Wire Room v2 (Multi-Mode Ask AI) & Broadcast Audio Architecture

### 5.1 Wire Room v2 SSE Pipeline (`POST /api/v1/ask`)

`AskRequest` supports four investigative modes (`synthesize`, `verify`, `framing`, `timeline`), real-time corroboration floors (`min_outlets: 1..10`), regional scoping (`region`), single-story scoping (`story`), and up to 5 conversation turns (`history`). Streaming runs through an async generator (`core/services/ask.py`) pulling synchronous provider tokens via `sync_to_async` so time-to-first-token drops from ~10s to a single round trip:

```mermaid
sequenceDiagram
    participant UI as Wire Room v2 Modal (Next.js)
    participant API as Django Ninja /api/v1/ask
    participant Cache as Semantic Answer Cache (CorpusState)
    participant Ret as Hybrid Retrieval (pgvector + GIN FTS)
    participant Ev as Atomic Claim Verifier (evidence.py)
    participant LLM as Pluggable LLM Stream / Extractive

    UI->>API: POST /api/v1/ask (query, mode, min_outlets, region, story, history)
    API->>API: Rate Limit (IP quota) + Embed Query (384d)
    API->>Cache: Lookup composite scope (scope|m=mode|o=min|r=region), cos >= 0.95
    alt Semantic Cache Hit (generation matches CorpusState)
        Cache-->>API: Cached answer + used citations
        API-->>UI: SSE metadata (cached=true) -> chunk -> done -> [DONE]
    else Fresh Investigation
        API-->>UI: SSE stage: parse
        API->>Ret: retrieve_stories(vec, query, min_outlets, region)
        API-->>UI: SSE stage: retrieve + stage: audit
        API-->>UI: SSE metadata (citations, evidence_audit: origins vs reprints)
        opt mode == verify or fact-check intent
            API->>Ev: verify_claim_atomic(query, matched_stories, articles)
            API-->>UI: SSE stage: verify -> verification (verdict, sub_claims, strength)
        end
        API-->>UI: SSE stage: synthesize
        API->>LLM: Mode-specific prompt (fenced reader query as untrusted data)
        loop Incremental token stream
            LLM-->>API: token (normalize Unicode 【1】 -> [1])
            API-->>UI: SSE chunk
        end
        Note over API,LLM: On provider outage: emits degraded event + extractive summary
        API-->>UI: SSE followups (deterministic from open_questions/discrepancies)
        API->>Cache: Store answer + cited-only stories (when history empty & complete)
        API-->>UI: SSE done (latency_ms, model, mode) + [DONE]
    end
```

### 5.2 Studio Broadcast Audio Pipeline (`briefing_audio.py` + `tts.py`)

Audio is generated **once per `BriefingSnapshot.cache_key`** (hourly global briefing) or **once per story script BLAKE2s hash** (`story.ai_summary['audio']`) — never per visitor:

1. **Spoken normalization (`normalize_for_speech`)**: Strips `[1]` / `【1】` citation brackets, markdown syntax, and raw URLs; expands currencies (`$4.2B` → `4.2 billion dollars`), percentages, durations (`12h` → `12 hours`), and dotted acronyms (`U.S.` → `US`).
2. **Whole-briefing neural TTS failover (`TTS_PROVIDER=auto`)**: Calls **Google Gemini 3.8 Flash TTS** (`gemini-3.8-flash-tts` → `gemini-3.8-flash-lite-tts`, voice `Charon`, anchor direction strictly in `speech_metadata.style` so directives are never spoken aloud). On free-tier `429`/`503` exhaustion or keyless forks, fails over cleanly at the whole-briefing level to Apache-2.0 **Kokoro-82M ONNX** (`bm_george` voice, CPU inference inside GitHub Actions). If both are unavailable, the frontend falls back transparently to normalized in-browser Web Speech synthesis.
3. **Sample-accurate chapters & broadcast mastering**: Each intro, story, and sign-off segment is resampled to 24 kHz 16-bit mono PCM, stitched with calibrated broadcast silence (`0.42s` / `0.62s` / `0.48s`) while recording exact `start_sec`/`end_sec` chapter boundaries, and mastered via FFmpeg (`highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11`, `libmp3lame` `64k` mono MP3).
4. **CDN delivery & retention**: Uploaded to Cloudflare R2 fronted by `workers/audio-cdn/` (`https://ultra-news-audio.emma-moghalu.workers.dev`) supporting HTTP `206` byte-range seeking and automatic `48h` object pruning, and syndicated via iTunes-compliant Podcast RSS at `/api/v1/feeds/briefing-audio.xml`.

---

## 6. Epistemic Guarantees & Security Boundaries

### 6.1 Epistemic Rules (`methodology_version: "evidence-graph-v1"`)

| Invariant | Enforcement Mechanism |
| :--- | :--- |
| **No wire-copy inflation** | Syndicated copies share one `independence_group_id` (`core/syndication.py`). Ten outlets running AP copy resolve to `independence_group_count = 1` (`single_source_unconfirmed`), never `corroborated`. |
| **Primary-source separation** | Official/institutional feeds (`source_type = 'primary'`) and attributed government/spokesperson echoes (`primary_source_only = True`) cannot independently corroborate their own assertions (`expanded_status = "unsupported"`, `legacy_status = "single_source_unconfirmed"`). |
| **Absence is never falsehood** | When no verified cluster matches in monitored feeds, `verify_claim_atomic()` returns `not_seen_on_wire` with explicit non-falsehood disclosure — never `"false"` or `"debunked"`. |
| **Sensitive-claim restraint** | Claims matching any of 6 high-impact categories (`casualties`, `military_attribution`, `election`, `legal_allegation`, `public_health`, `market_moving`) face stricter thresholds: disputed casualty figures are forced to `disputed` + `limited` strength; official statements alone cannot clear `limited`. |
| **Immutable revision audit** | Material edits, headline updates, explicit corrections, and retractions append an `ArticleVersion` row and surface on `/corrections` and `get_corrections_and_retractions`. |

### 6.2 Security & Perimeter Controls

| Surface | Control | Implementation |
| :--- | :--- | :--- |
| **Outbound Scraping (SSRF)** | Blocks non-HTTP(S) schemes, URL credentials, `localhost`/`.internal`/`.local`/cloud metadata hostnames, single-label Docker hostnames, non-global IPv4/IPv6 literals, IPv4-mapped IPv6 (`::ffff:127.0.0.1`), and optional DNS rebinding checks. | `core/url_safety.py:is_safe_outbound_url` |
| **MCP 5.0.0 Boundary** | Strictly read-only (`readOnly: True`). Rejects unknown keys (`additionalProperties: False`), enforces string length caps (`query <= 240`, `claim <= 500`, `slug <= 200`), strict enum whitelists, ISO-8601 date windows (`<= 365` days) with JSON-RPC `-32602`. HTTP transport enforces `64 KB` body cap, max `10` batch items, `30 req/min` IP rate limit, and explicit wildcard CORS (`CORS_URLS_REGEX` excludes `/api/v1/mcp` from `django-cors-headers`). | `core/mcp.py` · `api/mcp_http.py` · `config/settings.py` |
| **CI Ingestion Auth** | `POST /api/v1/admin/trigger-ingest` validates GitHub OIDC JWTs pinned strictly to `GITHUB_OIDC_REPOSITORY` (refuses OIDC outright when unset). | `api/api.py:GitHubOIDCAuth` |
| **Editorial Admin Auth** | `POST /api/v1/admin/*` (`seed-db`, `stories/{slug}/split`, `stories/merge`, `sources/{domain}/override`, `stories/{slug}/synthesize`) and `GET /api/v1/admin/editorial/audit` require constant-time `X-Admin-Key` (`AdminApiKey`), log every action into a rolling 100-entry audit trail + structured `EDITORIAL_AUDIT` logs, and `/admin/editorial` sets `robots: { index: false, follow: false }`. | `api/api.py:AdminApiKey` |
| **Read Rate Limiting & SSR** | Public reads metered at `60 req/min` per IP (`REMOTE_ADDR` by default unless `TRUST_PROXY_HEADERS=1`). `X-Internal-Token` exempts Next.js build/ISR server fetches from read throttling and grants zero write privileges; `/ask` is never exempt. | `api/api.py:_consume_quota` |
| **Prompt Injection & Secrets** | Reader queries and multi-turn history questions are delimited with `<<<...>>>` and explicitly marked as untrusted data in `SYSTEM_PROMPT`. `SECRET_KEY` fails closed on startup when `DEBUG=0`. LLM SDK exceptions are logged internally and never returned to clients. | `core/services/ask.py` · `config/settings.py` |

---

## 7. Deployment Topologies, Performance & Storage Discipline

### Dual Topologies from One Codebase

```mermaid
flowchart TD
    subgraph ZERO["Production Free Path ($0/month — No Worker, No Broker)"]
        GHA["GitHub Actions Hourly Cron (:17) — 7 GB RAM, 4 vCPU"]
        NEON[("Neon PostgreSQL 16 + pgvector (512 MB cap)")]
        KOYEB["Koyeb API (512 MB, 1 Gunicorn Worker, pre-warmed bge-small)"]
        R2W["Cloudflare R2 + Audio CDN Worker ($0 egress)"]
        VERCEL["Vercel Next.js 16 App Router (ISR + Edge)"]
        GHA -->|"migrate, run_pipeline, audio, alerts, db_report"| NEON
        GHA -->|"upload mastered MP3"| R2W
        NEON --> KOYEB
        KOYEB -->|"REST + SSE + MCP 5.0.0"| VERCEL
        R2W -->|"HTTP 206 Audio"| VERCEL
    end

    subgraph STD["Self-Hosted Standard Path (Docker Compose)"]
        CEL["Celery Workers (fetch, cluster, celery) + Beat"]
        RED[("Redis 7 (Cache, Broker, Rate Limits)")]
        PG2[("PostgreSQL 16 + pgvector")]
        API2["Django Ninja API"]
        FE2["Next.js 16 Frontend"]
        CEL <--> RED
        CEL --> PG2
        API2 <--> RED
        API2 --> PG2
        API2 --> FE2
    end
```

### Hard-Won Production Rules (See [Zero-Dollar Postmortem](engineering/zero-dollar-ai-pipeline-postmortem.md))

- **Single task dispatch gate (`core/dispatch.py`)**: All Celery `.delay()` calls route through `dispatch.py`, avoiding 20-second broker retry stalls on workerless topologies (throughput improved from 70 articles/25 min timeout → **500 articles in 157 seconds**).
- **Warm query optimization**: Removing per-story full article hydration on list endpoints cut warm p50 latency from `472 ms` → **`82 ms`** (`/stories`), `1,442 ms` → **`89 ms`** (`sort=momentum`), and `781 ms` → **`88 ms`** (`sort=significance`).
- **Explicit cache invalidation**: Never uses `post_save` signals inside clustering transactions. Feed, story, and semantic answer caches invalidate monotonically via `CorpusState.generation` and targeted Next.js `REVALIDATE_SECRET` webhooks.
- **Tiered retention under 512 MB (`DATABASE_BUDGET_MB=512`)**:
  - `RawDocument`: `3d` on Neon (`14d` default VPS).
  - `Article.content` + `embedding`: `14d` on Neon (`45d` default VPS); metadata rows survive.
  - Uncorroborated singleton stories: `10d` on Neon (`90d` default VPS).
  - Corroborated stories (`2+` independent origins): retained as the durable archive.
  - Every CI run executes `manage.py db_report` to warn at 80% of live budget, and maintenance runs `manage.py retention --apply --compact`.
- **Observability**:
  - `/api/v1/health/live` (process liveness only — always `200`, for platform orchestrators).
  - `/api/v1/health` (DB, cache, ingest freshness, clustering backlog, failing feeds — returns **`503`** when degraded, for monitoring).
  - `/metrics` (access-controlled Prometheus metrics with route-pattern labels; primary alert signal: `ultranews_articles_pending_clustering`).
  - `X-Request-ID` propagated end-to-end into `structlog` JSON logs.

---

## 8. Continuous Evaluation & CI/CD Quality Gates

Every push and pull request targeting `main` must pass all jobs in [`.github/workflows/ci.yml`](../.github/workflows/ci.yml):

```mermaid
flowchart LR
    PR["Push / Pull Request"] --> LINT["backend-lint: ruff==0.16.1"]
    PR --> TEST["backend-test: pgvector/pg16 + Redis 7 + FFmpeg"]
    PR --> FE["frontend-build: Node 20"]

    TEST --> MIG["makemigrations --check --dry-run"]
    MIG --> PYTEST["pytest -q --create-db (458+ tests, zero-network guard)"]
    PYTEST --> CLU_EVAL["eval_clustering: 72 pairs (P >= 0.95, F1 >= 0.88) + Waves (B-Cubed F1 >= 0.90)"]
    CLU_EVAL --> ED_EVAL["run_evals --strict: 13/13 editorial & security gates"]

    FE --> TSC["npx tsc --noEmit"]
    TSC --> ESL["npm run lint"]
    ESL --> BUILD["npm run build"]
```

### Public Live Eval Scorecard (`GET /api/v1/methodology/evals`)

Unlike closed news-AI wrappers whose evaluation scripts live in private notebooks, ULTRA-NEWS executes `run_editorial_eval_suite()` (`backend/core/management/commands/run_evals.py`) both as a strict CI merge blocker (`python manage.py run_evals --strict`) and as a live public JSON endpoint (`GET /api/v1/methodology/evals`, 900s cache TTL, rendered interactively on `/methodology`):

- **11 golden editorial cases** (`backend/core/evals/editorial_golden_set.json`, dataset `2026-12-28.v1`): `developing_breaking_event`, `genuine_independent_corroboration`, `heavy_wire_syndication`, `one_original_report_many_copies`, `conflicting_casualty_figures`, `corrected_or_retracted_article`, `old_event_new_article`, `similar_distinct_events_no_merge`, `non_english_and_translated_reporting`, `primary_source_repeated_not_verified`, `misinformation_unobserved_on_wire`.
- **2 deterministic security & contract gates**: `ssrf_and_url_canonicalisation` (loopback/metadata/private CIDR blocking + canonical URL stripping) and `mcp_v5_strict_validation` (JSON-RPC `-32602` enforcement on invalid enums and injected arguments).
- **Zero-network test harness (`backend/conftest.py`)**: An autouse socket blocker fails any pytest test attempting an unmocked outbound TCP connection, preventing silent live API regressions.
