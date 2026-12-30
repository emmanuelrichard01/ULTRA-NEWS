# ULTRA-NEWS V7 — System Architecture, Epistemic Calculus & Capacity Engineering

> Reflects `main` HEAD (`methodology_version: "evidence-graph-v1"`, `epistemic_methodology: "subjective-logic-abf-cbf-v1"`, `receipt_schema: "ultranews-receipt-v1"`, `MCP 5.1.0`). Every constant, mathematical invariant, and memory/storage bound in this document corresponds directly to production code and reproducible verification commands.

---

## 1. Architectural Thesis & Clean Domain Boundary

News intelligence systems fail systematically along three structural axes:

1. **Volume-for-verification confusion:** Article-centric feeds treat ten syndicated reprints of one Associated Press dispatch, two conglomerate sibling outlets, or three secondary "as first reported by" blog summaries as independent confirmations.
2. **Zadeh's paradox & official-statement inflation:** Treating four newsrooms quoting one government press briefing as corroborated fact (`primary_source_only = true`) inflates single-party claims, while normalizing conflicting evidence by $1 - K$ conceals active factual disputes behind artificial certainty.
3. **Opaque, unverifiable server authority:** Typical RAG pipelines emit unsigned prose, apply black-box partisan slant labels that falsely penalize short RSS/paywalled excerpts for "omitting" deep-body entities, and render absence from their index as proof of falsehood.

**ULTRA-NEWS V7** enforces two foundational architectural invariants:

- **Story & Atomic Claim Ontology:** The primary persisted unit is a **`Story`** (a real-world atomic event cluster, optionally linked into a macro multi-day **`Storyline`** saga) decomposed into **`StoryClaim`** propositions backed by **`ClaimEvidence`** spans and chronological **`StoryStatusEvent`** lifecycle transitions.
- **Zero-ORM Pure Functional Kernels:** All four frontier verification engines — **Hierarchical Subjective Logic** (`core/services/epistemics.py`), **Directed Information Cascade DAG** (`core/cascade.py`), **Length-Guarded Framing & Omission JSD** (`core/services/framing.py`), and **Ed25519 + RFC 9162 Merkle Receipts** (`core/services/crypto_receipt.py`) — are pure Python domain modules with **zero Django ORM imports** and **zero hidden clock or network reads**. Thin boundary adapters translate projected Postgres rows into immutable domain dataclasses, enabling deterministic unit testing, keyless offline operation, and independent cross-language re-implementation in Rust, Go, and TypeScript WebCrypto.

---

## 2. End-to-End V7 System Architecture

```mermaid
flowchart TD
    subgraph ING["1. 3-Plane Global Ingestion & Streaming Guard (10m Go ingestd + WebSub + Hourly CI)"]
        FEEDS["261 Live-Verified Feeds (221 Domains, 220 Parent Orgs, 64 Jurisdictions, 19 Languages)"]
        PUSH["Cloudflare Edge WebSub Receiver (/webhooks/websub -> R2 websub-inbox/) + Cron Dispatcher (10m)"]
        GO["Go ingestd (32x HTTP/2 Pool, Socket SSRF Guard, RSS/Atom/JSON/Sitemap/WHO/ReliefWeb/SEC EDGAR)"]
        LAZY["Lazy Deep-Fetch (Promoted 2+ & Primary Only, 4 MiB Cutoff, lxml + Trafilatura + nh3)"]
        VER["Article (content='') + R2 Gzip raw-docs/ + Lazy ArticleVersion (unnest Bulk Writes)"]
        FEEDS --> GO
        PUSH --> GO
        GO --> VER
        VER -.->|"only on 2+ / primary promotion"| LAZY
        LAZY --> VER
    end

    subgraph CLU["2. V6+ Multilingual Fixed-Round-Trip Batch Event Resolution & Storyline Graph"]
        EMB["MultilingualE5Embedder: Xenova/multilingual-e5-small (384d, SentencePiece + int8 ONNX, ~274 MB RSS)"]
        HNSW["Stage-1 Batched pgvector LATERAL + unnest Recall (2.6 q/art: Story HNSW + Article Max-Sim + GIN FTS)"]
        V2["Stage-2 Deterministic Multilingual Verifier (EN/FR/ES/DE/PT/AR/UK/JA/HI/SW) + ONNX Cross-Encoder"]
        V3["Stage-3 Narrow-Band Batched LLM Judge (Hourly lane: Gemini 3.5 Flash-Lite)"]
        V4["Stage-4 Post-Hoc Graph Reconciler (Splits, Complete-Linkage Merges, Storylines)"]
        EMB --> HNSW --> V2 --> V3 --> V4
    end

    subgraph FORENSIC["3. V7 Causal Lineage, Subjective Logic, Framing & Crypto Core"]
        DAG["Directed Cascade DAG (Cross-Outlet Attribution, ext: Virtual Nodes, Quote-Stripped 5-Grams)"]
        SL["Hierarchical Subjective Logic (Shafer Discount -> ABF -> CBF + Exact Dempster K)"]
        FRM["Length-Guarded Framing Engine (Headline+80w vs >=200w JSD_2 + Interval Spread)"]
        LIFE["Living StoryStatusEvent Trajectory + Tier Gate (orig >= 3 or eff >= 2.6, K < 0.35)"]
        RCPT["Signed Receipt Builder (ultranews-receipt-v1: RFC 8785 JCS + RFC 9162 Merkle + Ed25519)"]
        DAG --> SL --> FRM --> LIFE --> RCPT
    end

    subgraph AUDIO["4. Studio Broadcast Audio Pipeline"]
        SCRIPT["Spoken Normalization (strip citations, expand currencies and units)"]
        TTS["Neural TTS Failover (Gemini 3.8 Flash TTS -> Kokoro-82M ONNX CPU)"]
        MASTER["FFmpeg Mastering (80Hz HPF, -16 LUFS, 64kbps Mono MP3 + Sample Chapters)"]
        R2A["Cloudflare R2 Audio CDN & Private raw-docs/ Worker (HTTP 206 Seeking, 48h Audio Prune)"]
        SCRIPT --> TTS --> MASTER --> R2A
    end

    subgraph SRV["5. Edge Shield, Multi-Surface Serving & 5-Runtime Verification"]
        PG[("PostgreSQL 16 + pgvector + CorpusState + BriefingSnapshot")]
        API["Django Ninja v7 API (Koyeb 512 MB, ~365 MB RSS, .defer() Projections, Vary: Accept)"]
        SHIELD["Cloudflare Edge Shield Worker (300+ PoP SWR + R2 Cold Failover + sub-1ms Verify + WebSub)"]
        WEB["Next.js 16 Static ISR (Vercel, Off-White Satoshi Variable UI, 3D Wire Globe) + WebCrypto Audit"]
        MCP["Remote MCP 5.1.0 (2026-07-28, 17 Tools, 5 Resources, 6 Templates, 5 Prompts) + Agent .md"]
        SSE["Coalesced Shared-Snapshot Postgres SSE (/api/v1/stream, Last-Event-ID)"]
        HOOK["Standard Webhooks HMAC-SHA256 + DNS-SSRF Guard + Watchlist/Podcast RSS"]
        POLY["Offline Polyglot Verifiers: Rust ultranews-proof (870 KB) + Go 1.24 wirectl + SDKs"]
    end

    VER --> EMB
    V4 --> DAG
    LIFE --> SCRIPT
    RCPT --> PG
    R2A --> PG
    PG --> API
    API --> SHIELD
    API --> SSE
    API --> HOOK
    SHIELD --> WEB
    SHIELD --> MCP
    RCPT --> POLY
```

### Technology Stack & Module Depth Rationale

| Layer | Implementation | Architectural Rationale |
| :--- | :--- | :--- |
| **API & Streaming** | Django 5 + `EdgeCachedNinjaAPI` (`/api/v1/*`) + ASGI | Explicit route-level edge `Cache-Control` + `Vary: Accept` (`application/json` vs `text/markdown`), native async generators for `/stream` and `/ask`. |
| **Relational + Vector Store** | PostgreSQL 16 + `pgvector` (`HnswIndex`, `m=16`, `ef_construction=64`) | Single ACID store unifying evidence graph, 384d HNSW ANN search, GIN lexical search, monotonic `StoryStatusEvent` SSE cursors, and `CorpusState` generation invalidation. |
| **Multilingual Embeddings** | Custom `MultilingualE5Embedder` (`Xenova/multilingual-e5-small`, 384d, native C++ `sentencepiece.bpe.model` + int8 ONNX, `threads=2`, `enable_cpu_mem_arena=False`) | Replaces HF Rust `tokenizer.json` (+285 MB RSS) with 5.1 MB SentencePiece + fairseq XLM-R mapping (`~274 MB` model RSS; `~365 MB` total on Koyeb 512 MB), unlocking 100+ languages with InfoNCE cone calibration and asymmetric `embed_query`. |
| **3-Plane Ingestion & Sanitization** | Cloudflare Edge WebSub + Cron Dispatcher (`ultra-news-cron`) + **Go `ingestd`** (32x HTTP/2, socket SSRF guard, multi-protocol, `unnest` bulk writes) + lazy deep-fetch (`4 MiB` cutoff, `trafilatura`, `nh3`, R2 gzip `raw-docs/`) | Decouples high-volume feed polling from Python; cuts clustering DB load from `28.7 -> 2.6 q/art`; keeps Neon storage small by offloading full-text `raw-docs/` to private auth-only R2. |
| **Epistemic & Forensic Core** | Pure-Python `epistemics.py`, `cascade.py`, `framing.py`, `crypto_receipt.py` | Zero LLM calls, zero ORM coupling, deterministic across architectures, verifiable offline (`max_delta: 0.0` Rust cross-audit). |
| **Edge Resilience** | Cloudflare Workers (`workers/edge-shield/`, `workers/audio-cdn/`, `workers/cron-dispatcher/`) + R2 | Cuts Neon/Koyeb read egress by `>90%`, serves `STALE-R2-FALLBACK` snapshots during cold starts/maintenance, verifies Ed25519 receipts at the edge in `<1 ms`, receives WebSub pushes, and dispatches 10m ingest/drain runs. |
| **Frontend** | Next.js 16 App Router (Pure Static ISR + `proxy.ts` Markdown + off-white WCAG canvas + self-hosted Satoshi Variable & `IBM Plex Mono` + 3D `WireGlobeCanvas`) | Zero `searchParams` SSR bailouts on public pages, server `API_URL` routed through Cloudflare Edge Shield, pure archival SVG instruments, in-browser WebCrypto Ed25519 verification. |
| **Polyglot Verifiers & SDKs** | Rust (`rust/ultranews-proof`), Go 1.24 (`go/wirectl`, `go/ingestd`), TS & Python (`sdk/`) | Eliminates single-server trust: `#![forbid(unsafe_code)]` Rust audits both Ed25519/Merkle proofs and Subjective Logic math; Go handles both zero-dep CLI/MCP bridging (`wirectl`) and 32x concurrent feed ingestion (`ingestd`). |

---

## 3. Verification & Epistemic Pipeline Deep-Dive

```mermaid
flowchart TD
    IN["Clustered Story Articles + R2 / RawDocument Full Prose"]
    ATTR["Cascade Signal 1: Explicit Attribution & Outbound Links (Overrides Clock Skew -> ext: Virtual Origins)"]
    SHING["Cascade Signal 2 & 3: Quote-Stripped Asymmetric 5-Gram Containment + 12 Wire Agency Datelines"]
    CONTRA["Scoped Contradiction Detector (Entity Overlap + Masked Defense Idioms + Disjoint Numeric Spread > 15%)"]
    DISC["4-Factor Shafer Discount: alpha = min(0.95, alpha_class * alpha_cascade * alpha_org * alpha_rel)"]
    ABF["Intra-Group Fusion: Idempotent Averaging Belief Fusion (ABF Collapses Wire Copies & Citation Chains)"]
    CBF["Inter-Group Fusion: Order-Invariant Cumulative Belief Fusion (CBF) -> (b, d, u)"]
    CONF["Exact O(|G|) Binary-Frame Dempster Conflict Mass K (No 1-K Normalization; Zadeh-Paradox Immune)"]
    GATE["Single Non-Primary Ceiling (b <= 0.55, u >= 0.45) + Corroborated Tier Gate (K < 0.35)"]
    FRAME["Length-Guarded Framing Matrix (Headline+80w Universal vs >=200w Full-Body Entity JSD_2 & Hedging)"]
    MERKLE["RFC 9162 Domain-Separated SHA-256 Merkle Tree (Articles + Claims + Epistemics + Coverage Health)"]
    ED["RFC 8785 JCS Canonical Payload + Ed25519 Signature -> ultranews-receipt-v1"]

    IN --> ATTR --> SHING --> CONTRA --> DISC --> ABF --> CBF --> CONF --> GATE
    IN --> FRAME --> MERKLE
    GATE --> MERKLE --> ED
```

### 3.1 Global Multilingual & Tier-0 Primary Source Registry (`backend/core/source_registry.py`)

Audited totals across `SOURCES` and `SOURCE_METADATA_BY_DOMAIN`:

- **261 live-verified feeds · 221 independent `publisher_domain`s · 220 distinct `parent_organization`s · 64 countries/jurisdictions · 19 languages** (`en: 202`, `es: 14`, `fr: 10`, `ar: 8`, `de: 6`, `pt: 5`, `ja: 2`, `it: 2`, `nl: 2`, plus `sw`, `ha`, `ko`, `hi`, `id`, `zh`, `no`, `sv`, `da`, `uk`).
- **Breakdown by Editorial Role (`source_role`):**
  - **Wire Services (`13`):** AP News, Reuters, UPI, Yonhap, Anadolu Agency, EFE, DPA, ANSA, Kyodo News, PAP, Belga, Swissinfo/Keystone-SDA, MAP.
  - **Tier-0 Primary Institutions (`36`):** Federal Reserve, SEC EDGAR, ECB, European Commission, Bank of England, Bank of Japan, UK Government, BIS, IMF, World Bank, UN, WTO, IAEA, WHO (OData), ReliefWeb, NASA, ESA, U.S. State Dept, FDA, CDC, NOAA, FEMA, EU Council, Central Banks (Canada, Australia, India, Brazil, Nigeria, South Africa), plus AI/infra primary labs (Google DeepMind, OpenAI, Anthropic, Hugging Face, NVIDIA, Meta, Cloudflare).
  - **Major Global Newsrooms (`65`):** BBC (EN/AR/FR/ES/HA/SW), The Guardian, NYT, Washington Post, Financial Times, Al Jazeera (EN/AR), France 24 (EN/FR/ES/AR), DW (EN/DE/ES/AR), Le Monde, El País, Euronews, Der Spiegel, FAZ, Zeit, La Repubblica, Corriere, NOS, NRC, Folha, Estadão, NHK, Asahi, Chosun, The Hindu, Straits Times, CNA, Sydney Morning Herald, Globe and Mail, NPR, CBS, NBC, ABC, Sky News, etc.
  - **Specialist Publications (`42`):** The Economist, ProPublica, STAT News, Rest of World, Semafor, 404 Media, Science (AAAS), Nature, Carbon Brief, Inside Climate News, MIT Technology Review, Ars Technica, Wired, The Verge, TechCrunch, Politico, Axios, Defense One, Breaking Defense, TechCabal, Nairametrics, etc.
  - **Regional Newsrooms (`105`):** Spanning West/East/Southern/Central Africa (`30` feeds), MENA (`22`), South/East/Southeast Asia (`32`), Europe/Nordics/Balkans/Ukraine (`59`), North & Latin America (`78`), and Oceania (`14`).
- **Breakdown by Geographic Region (`region`):**
  - **Americas:** `78` · **Europe:** `59` · **Asia:** `32` · **Africa:** `30` · **Global:** `26` · **Middle East:** `22` · **Oceania:** `14`.
- **Identity, Protocol & Freshness Safeguards:** Registrable domains are resolved offline via a bundled Public Suffix List snapshot (`tldextract` with `suffix_list_urls=()`, plus explicit `publisher_domain` overrides). Each source declares a `feed_protocol` (`rss`, `json_feed`, `news_sitemap`, `who_odata`, `reliefweb_api`, `sec_edgar`) and `poll_tier` (`wire`, `newsroom`, `primary`) driving Go `ingestd`'s adaptive conditional-GET cadence. `manage.py validate_sources --max-age-days 30` and `wirectl probe` reject HTTP-200 frozen feeds whose newest entry exceeds the staleness horizon.

### 3.2 V6+ Multilingual Four-Stage Hybrid Event Resolution & Two-Level `Storyline` Ontology

Single-threshold embedding cosine similarity fails in the overlap band, either splitting vocabulary-divergent / cross-lingual paraphrases or falsely merging distinct same-country disasters. V6+ (`core/embeddings.py`, `core/batch_clustering.py`, `core/clustering.py`, `core/event_verifier.py`, `core/services/event_judge.py`, `core/reconciliation.py`) resolves events across 19 monitored languages through four precision-first stages:

1. **Multilingual Content Hygiene & Fixed-Round-Trip Batching:** Isolates multi-topic roundups (`digest`, `live_blog`, `gallery`, `commentary`), strips boilerplate prefixes, embeds `64`-article chunks with `MultilingualE5Embedder` (`"passage: "` + InfoNCE `calibrate_cosine`), and weights Story centroids by independent publisher group. `core/batch_clustering.py` replaces serial SQL (`28.7 q/art`) with chunked `unnest` + `LATERAL` HNSW lookups and bulk writes (`2.6 q/art`).
2. **Stage-1 Hybrid Recall:** Union of `pgvector` HNSW Story centroid search (`ef_search=100`, `hnsw.iterative_scan=strict_order`), Article Max-Sim HNSW search, and Postgres GIN full-text recall (`Article.search_vector`).
3. **Stage-2 Deterministic Multilingual Verifier + ONNX Cross-Encoder:** Enforces multilingual entity aliases (EN/FR/ES/DE/PT/AR/UK/JA/HI/SW), written-number and verb-before-digit casualty normalization (`"killing 7"` → `cas:7`, `forty-one` → `num:41`), mutually exclusive physical/monetary event frames (`aviation_crash` vs `road_crash`, `rate_hold` vs `rate_hike` vs `rate_cut`) even above `0.85` calibrated cosine, and CPU ONNX Cross-Encoder reranking (`Xenova/ms-marco-MiniLM-L-12-v2` on 7 GB CI runners; disabled on 512 MB Koyeb). Non-Latin `[UNK]` rejection is automatically disabled under `multilingual-e5-small`.
4. **Stage-3 Batched LLM Judge & Stage-4 Graph Reconciliation:** In the hourly `pipeline.yml` lane (`CLUSTERING_LLM_JUDGE_ENABLED=1`), uncertain-band pairs batch up to 16 per JSON call to `gemini-3.5-flash-lite` (`same_event | same_storyline | unrelated`); the fast 10-minute `ingest.yml` drain lane sets `CLUSTERING_LLM_JUDGE_ENABLED=0` for high-throughput burst draining (~25s per 500 articles). Post-batch `reconcile_clusters` executes Pass 1 medoid outlier splits, Pass 2 complete-linkage merges (`>= 0.78` floor), and Pass 3 **`Storyline`** assembly (`/storyline/[slug]`), linking multi-day sagas without merging atomic claim ledgers.

Measured on the 72-pair + 3-wave B-Cubed CI benchmark (`python manage.py eval_clustering` on live `Xenova/multilingual-e5-small`):

| Pipeline | Pair Precision | Pair Recall | Pair F1 | False Merge Rate | Wave B-Cubed F1 | Wave Purity |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Stage-1 cosine only (`>= 0.80`) | `0.882` | `0.455` | `0.600` | `5.1%` | `0.914` | `0.963` |
| **V6+ Multilingual 4-Stage Verified** | **`1.000`** | **`0.818`** | **`0.900`** | **`0.0%`** | **`0.971`** | **`1.000`** |

### 3.3 Directed Information Cascade & Scoop-Origin DAG (`backend/core/cascade.py`)

`build_cascade_dag()` reconstructs a deterministic, cycle-free causal reporting DAG (`schema_version: "cascade-v1"`) assigning each article a `cascade_role` (`primary_origin`, `true_origin`, `independent_corroborator`, `secondary_citation`, `syndicated_wire_copy`, `retracted`):

1. **Signal 1 — Explicit Cross-Outlet Attribution & Outbound Links:** Matches attribution patterns (`"first reported by X"`, `"according to X"`, `"citing X"`, `"as reported by X"`, `"told X"`, `"via X"`) and `<a href>` domains against cluster outlets plus a 60+ global scoop gazetteer (FT, WSJ, Bloomberg, Reuters, AP, AFP, NYT, WaPo, Politico, Axios, The Information, etc.), enforcing uppercase boundaries on short 2–3-letter acronyms (`AP`, `FT`, `DW`). Explicit attribution **always overrides publication timestamps** (immune to RSS feed clock skew) and creates typed **`external_origins`** virtual root nodes (`ext:<slug>`) whenever an unmonitored desk broke the scoop.
2. **Signal 2 — Quote-Stripped Asymmetric 5-Gram Containment:** Direct quotations (`"..."`, `“...”`, `«...»`) and wire datelines/bylines are stripped *before* shingling so two independent newsrooms quoting the same official press release or speech are never misclassified as wire copies:
   $$C(v_{\text{child}} \subseteq v_{\text{parent}}) = \frac{|S_5(v_{\text{child}}) \cap S_5(v_{\text{parent}})|}{\max(1,\; |S_5(v_{\text{child}})|)}$$
   With $\ge 4$ shared 5-grams and a 15-minute feed-clock jitter window (permitted in reverse timestamp order only when forward containment exceeds reverse by $> 0.05$), $C \ge 0.55$ classifies `syndicated_wire_copy` and $0.25 \le C < 0.55$ classifies `secondary_citation`.
3. **Signal 3 — 12-Agency Wire Datelines:** Recognizes `AP`, `Reuters`, `AFP`, `UPI`, `Yonhap`, `Anadolu`, `PA Media`, `dpa`, `EFE`, `NAN`, `Bloomberg`, and `Xinhua` credits while protecting native wire domains (`apnews.com`, `reuters.com`, `upi.com`, `yna.co.kr`, `aa.com.tr`, etc.) from self-syndication.

### 3.4 Hierarchical Subjective Logic & Exact Dempster Conflict Calculus (`backend/core/services/epistemics.py`)

Ultra News evaluates stories and atomic claims over the binary frame of discernment $\Theta = \{\text{Supported}, \text{Contradicted}\}$ with non-informative prior weight $W = 2.0$ and base rate $a_0 = 0.5$ (`methodology: "subjective-logic-abf-cbf-v1"`):

1. **4-Factor Shafer Evidence Discounting:** Every evidence item $i$ receives effective trust weight $\alpha_i \in [0, 0.95]$:
   $$\alpha_i = \min\!\left(0.95,\; \alpha_{\text{class}}(i) \cdot \alpha_{\text{cascade}}(i) \cdot \alpha_{\text{org}}(g) \cdot \alpha_{\text{rel}}(i)\right)$$
   - **Evidence Class ($\alpha_{\text{class}}$):** `primary` / `primary_institution` $= 0.90$; `firsthand_reporting` $= 0.85$; `secondary_reporting` / `wire_reprint` $= 0.65$; `official_statement` / `attributes` / `expert_analysis` $= 0.32$.
   - **Cascade Lineage ($\alpha_{\text{cascade}}$):** `primary_origin` / `true_origin` / `independent_corroborator` $= 1.0$; `secondary_citation` $= 0.20$; `syndicated_wire_copy` $= 0.0$; `retracted` $= 0.0$.
   - **Corporate Parent Sibling Discount ($\alpha_{\text{org}}$):** Across distinct active origin groups sharing a normalized `parent_organization` (e.g., NBC News + Sky News under Comcast; Ars Technica + Wired under Condé Nast; Euronews + Africanews under Euronews SA), the first group receives $\alpha_{\text{org}} = 1.0$ and the $k$-th sibling ($k \ge 2$) receives $\alpha_{\text{org}} = 0.25 / 2^{k-2}$.
   - **Empirical-Bayes Publisher Reliability ($\alpha_{\text{rel}} \in [0.55, 1.0]$):** $(c + \tau \cdot 0.85)/(n + \tau)$ with $\tau = 20.0$ (unmeasured cold-start default $0.85$).
   - Supporting items map to $(b_i, d_i, u_i) = (\alpha_i, 0, 1-\alpha_i)$ with positive evidence $r_i = W b_i / u_i, s_i = 0$; contradicting items map to $(0, \alpha_i, 1-\alpha_i)$ with negative evidence $r_i = 0, s_i = W d_i / u_i$.

2. **Intra-Group Idempotent Averaging Belief Fusion (ABF):** Dependent items sharing an `independence_group_id`, wire credit, publisher domain, or transitive `parent_article_id` / `external_parent_id` root fuse via weighted averaging:
   $$\bar{r}_g = \frac{\sum_{i \in g} \alpha_i r_i}{\sum_{i \in g} \alpha_i}, \qquad \bar{s}_g = \frac{\sum_{i \in g} \alpha_i s_i}{\sum_{i \in g} \alpha_i}, \qquad (b_g, d_g, u_g) = \frac{(\bar{r}_g,\; \bar{s}_g,\; W)}{\bar{r}_g + \bar{s}_g + W}$$
   *(Derivative `secondary_citation` echoes inside a group whose root origin already holds the same stance are excluded from the average so citations neither inflate nor dilute their cited scoop.)* **Idempotence guarantee:** 50 identical wire reprints produce the exact same $(\bar{r}_g, \bar{s}_g)$ as 1 report — syndication volume never shrinks uncertainty $u$.

3. **Inter-Group Cumulative Belief Fusion (CBF) & Source-Tier Ceiling:** Independent origin groups $g \in G$ fuse additively (order-invariant):
   $$R = \sum_{g \in G} \bar{r}_g, \qquad S = \sum_{g \in G} \bar{s}_g, \qquad (b, d, u) = \frac{(R,\; S,\; W)}{R + S + W}, \qquad P_{\text{proj}} = b + a_0 u$$
   If $|G_{\text{org}}| = 1$ and no primary institutional document is present, non-uncertain mass is clamped to $b + d \le 0.55$ ($u \ge 0.45$).

4. **Exact $O(|G|)$ Binary-Frame Dempster Conflict Mass $K$ (Zadeh-Paradox Immune):**
   $$K = 1 - \left[\prod_{g \in G} (b_g + u_g) + \prod_{g \in G} (d_g + u_g) - \prod_{g \in G} u_g\right]$$
   Because $(b, d, u)$ is fused via CBF without dividing by $1 - K$, high-conflict disputes never collapse onto arbitrary side-channel priors (Zadeh's paradox), while $K \in [0, 1]$ measures cross-desk contradiction directly. Reaching `Story.Status.CORROBORATED` requires `(original_reporting_count >= 3 or effective_origins >= 2.6) and conflict_k < 0.35`.

5. **4-Pathway Scoped Contradiction Detection (`analyze_scoped_contradiction`):** Masks benign narrative defense idioms (`"denied charges"`, `"pleaded not guilty"`, `"rejected proposal"`, `"dismissed lawsuit"`) and requires shared entity/token overlap plus one of: (A) explicit meta-refutation/retraction, (B) direct negation cue within 5 words preceding a claim predicate stem, (C) directional antonym flip on a shared subject (`rate_direction_conflict`, `legislative_outcome_conflict`, `survival_conflict`, etc.), or (D) unit-normalized disjoint numeric intervals with relative spread $> 15\%$.

### 3.5 Length-Guarded Cross-Newsroom Framing, Omission & JSD Engine (`backend/core/services/framing.py`)

`compute_framing_matrix()` (`schema_version: "framing-v1"`) replaces subjective left/right bias ratings with deterministic corpus measurements across up to 8 region-balanced independent non-wire desks:

1. **Length-Matched Window Guard:** Universal cross-desk salience and omission comparison runs strictly over **`headline + first 80 words`** (`scope="headline_and_lead"`). Paywalled or `skip_deep_fetch` RSS-excerpt publishers are never falsely accused of omitting deep-body context. Full-body omission runs exclusively among desks with **`>= 200` body words** (`scope="full_body"`), marking shorter desks `status="not_comparable"` on deep-body-only entities.
2. **Inverted-Pyramid Entity Salience & Base-2 Jensen-Shannon Divergence ($\text{JSD}_2$):** Canonicalizes institutional/geographic aliases (`Fed`/`FOMC` → `Federal Reserve`, `CBN` → `Central Bank of Nigeria`, `Kyiv`/`Kiev` → `Kyiv`) and unambiguous cluster surname suffixes (`Powell` → `Jerome Powell`). Each mention in sentence $s$ ($s = 0$ for headline) accumulates weight:
   $$w(s) = 3.0 \cdot \mathbb{I}[s = 0] + \frac{1}{\log_2(2 + s)}$$
   Laplace-smoothed ($\epsilon = 10^{-3}$) desk distributions $P_a(e)$ are compared against cluster centroid $M$ and across regional blocs via $\text{JSD}_2(P \parallel Q) = \frac{1}{2} D_{\text{KL}}(P \parallel \frac{P+Q}{2}) + \frac{1}{2} D_{\text{KL}}(Q \parallel \frac{P+Q}{2}) \in [0, 1]$.
3. **Unit-Normalized Interval Discrepancies & Hedging Spread:** Extracts written and digit quantities with scale multipliers and interval qualifiers (`"at least 40"` $\rightarrow [40, \infty)$, `"up to 12"` $\rightarrow [0, 12]$, `"about 350"` $\rightarrow [315, 385]$) bucketed by `(unit_class, local_anchor_entity)`, flagging pairwise disjoint intervals with relative spread $(v_{\max} - v_{\min}) / \max(v_{\max}, 10^{-9}) > 0.15$. Epistemic tone is quantified via $H_{\text{idx}} = (H - A)/(H + A + 1) \in [-1, 1]$.

### 3.6 5-Runtime Cryptographic Receipt Architecture (`ultranews-receipt-v1`)

`build_verification_receipt()` (`core/services/crypto_receipt.py`) produces an offline-verifiable cryptographic bundle committing positive evidence, epistemic math, and **negative coverage health** (`healthy_sources` + `degraded_sources` at evaluation time $T$):

- **RFC 8785 Canonical JSON (JCS):** UTF-8 (`ensure_ascii=False`), lexicographically sorted keys, compact `,`/`:` separators, `-0.0 -> 0`, whole finite floats `1.0 -> 1`.
- **RFC 9162 Domain-Separated Binary SHA-256 Merkle Tree:**
  - Leaves sorted by `(kind, id)` across `coverage_health`, `epistemic`, `article:<id>` (committing optional epistemic provenance fields `parent_organization`, `source_role`, `source_type`, `evidence_class`, `stance`, `wire_credit`, `is_retracted`, `reliability` via `_extract_article_evidence_input()`), and `claim:<hash>`:
    $$H_{\text{leaf}} = \text{SHA-256}\!\left(\texttt{0x00} \parallel \text{UTF8}(\text{JCS}(\{\texttt{"kind"}, \texttt{"id"}, \texttt{"data"}\}))\right)$$
  - Internal nodes follow RFC 9162 §2.1.1 split-promote ($k = \text{largest power of } 2 < n$, never duplicating odd trailing leaves; empty tree $= \text{SHA-256}(\texttt{""})$):
    $$\text{MTH}(L_{0..n-1}) = \text{SHA-256}\!\left(\texttt{0x01} \parallel \text{MTH}(L_{0..k-1}) \parallel \text{MTH}(L_{k..n-1})\right)$$
- **Payload Proof Hash, Ed25519 Signature & Zero-Leak Key Derivation:**
  $$\text{bytes}_{\text{canon}} = \text{UTF8}(\text{JCS}(\text{payload})), \quad \text{proof\_hash} = \text{hex}(\text{SHA-256}(\text{bytes}_{\text{canon}})), \quad \text{sig} = \text{b64url}(\text{Ed25519.Sign}(\text{bytes}_{\text{canon}}))$$
  `key_id = hex(SHA-256(pub_32B))[:16]`. When `RECEIPT_ED25519_PRIVATE_KEY` is unset, a 32-byte seed is derived via `HKDF-SHA256(ikm=SECRET_KEY, salt="ultranews-receipt-v1", info="ed25519-signing-key")`, publishing RFC 8037 OKP public keys at `/api/v1/.well-known/ultranews-issuer.json` with zero secret bit leakage.

| Conforming Runtime | Implementation | Independent Verification Properties |
| :--- | :--- | :--- |
| **Python 3.11** | `backend/core/services/crypto_receipt.py` · `sdk/python` | Primary signer + stateless `<1 ms` verifier (`POST /api/v1/receipts/verify`). |
| **Browser TypeScript** | `frontend/lib/cryptoVerify.ts` · `sdk/typescript` | Zero-dep `crypto.subtle` SHA-256 + Ed25519 audit directly inside `VerificationReceiptModal`. |
| **Rust (`#![forbid(unsafe_code)]`)** | `rust/ultranews-proof` (`870 KB` stripped binary) | `ed25519_dalek::VerifyingKey::verify_strict` (rejects small-order/malleable sigs), RFC 9162 inclusion proofs, **plus** independent `src/epistemics.rs` Subjective Logic `(b, d, u, K)` recomputation audit (live verified `max_delta: 0.0`). |
| **Go 1.24 (`0` external deps)** | `go/wirectl` (`internal/receipt/verify.go`) | Pure stdlib `crypto/ed25519` + `crypto/sha256` static CLI verifier (`wirectl verify-receipt`). |
| **Cloudflare Edge Worker** | `workers/edge-shield/src/index.js` | `<1 ms` edge `POST /api/v1/receipts/verify` across 300+ PoPs using WebCrypto + edge-cached JWKS. |

### 3.7 Living `StoryStatusEvent` Trajectory & Rolling Empirical-Bayes Track Record

- **Corroboration Trajectory (`core/lifecycle.py`):** Records idempotent `(story_id, event_type, to_status)` milestones (`created`, `developing`, `corroborated`, `primary_added`, `dispute_detected`) and repeatable discrete events (`correction`, `merged`, `split`) with monotonic `BigAutoField` IDs. Synthesizes `id=0` `created` points for pre-V7 stories and computes true original-desk `time_to_confirm_minutes` ($1\text{st} \rightarrow 2\text{nd}$) and `time_to_corroborate_minutes` ($1\text{st} \rightarrow 3\text{rd}$).
- **Rolling Public Track Record (`core/services/track_record.py`):** Zero auxiliary tables; cached under `track_record:v1:{generation}:{days}:{region}:{min_sample}` (TTL `900s`). Computes funnel conversions, post-corroboration stability (`0` retractions and `conflict_k < 0.35`), continuous linear-interpolation quantiles (`p25/p50/p75/p90`), and a `publisher_domain`-grouped **Break-First Ledger** crediting only non-syndicated, non-`secondary_citation` origins (preferring DAG `true_origin` / `primary_origin`). Ranks qualified publishers ($n \ge \text{min\_sample}$, default `5`) by Beta-Binomial Empirical-Bayes shrinkage ($\hat{p}_{\text{EB}} = (c + 15 p_0)/(n + 15)$) alongside exact **Wilson 95% confidence intervals** ($z = 1.96$), isolating `low_sample` desks so $1/1 = 100\%$ outliers cannot game rank #1.

---

## 4. Evidence Graph V7 Data Model

```mermaid
erDiagram
    Source ||--o{ Article : publishes
    Source ||--o{ RawDocument : fetches
    Storyline ||--o{ Story : threads
    Story ||--o{ Article : groups
    Story ||--o{ StoryClaim : decomposes_into
    Story ||--o{ StoryStatusEvent : transitions
    Story ||--o{ AlertDelivery : triggers
    Article ||--o| RawDocument : full_text
    Article ||--o{ ArticleVersion : revisions
    Article ||--o{ Article : cascade_parent
    StoryClaim ||--o{ ClaimEvidence : backed_by
    Article ||--o{ ClaimEvidence : evidences
    Category }o--o{ Story : classifies

    Source {
        string name
        string url UK
        string publisher_domain
        string parent_organization
        string country
        string region
        string source_type
        string source_role
        bool skip_deep_fetch
        int consecutive_failures
        int articles_broken_first
        float corroboration_rate
        float original_reporting_rate
    }

    Storyline {
        string slug UK
        string title
        int story_count
        int independent_outlet_count
        bool is_active
        vector_384 embedding
    }

    Story {
        string slug UK
        string title
        string status
        int source_count
        int independent_count
        int original_reporting_count
        int momentum_outlets
        float belief
        float disbelief
        float uncertainty
        float conflict_k
        float effective_origins
        string proof_hash
        json ai_summary
        json cascade_dag
        json framing_matrix
        vector_384 embedding
    }

    Article {
        string slug UK
        string url UK
        string canonical_url
        string content_kind
        string content_hash
        bool is_primary_source
        bool is_syndicated
        string wire_credit
        string independence_group_id
        string cascade_role
        int cascade_parent_id FK
        int version_count
        tsvector search_vector
        vector_384 embedding
    }

    RawDocument {
        string url UK
        string raw_content
        datetime fetched_at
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
        string status
        string expanded_status
        string evidence_strength
        int independence_group_count
        bool primary_source_only
        string sensitive_category
        float belief
        float disbelief
        float uncertainty
        float conflict_k
        float effective_origins
    }

    ClaimEvidence {
        string stance
        string directness
        string evidence_class
        string independence_group_id
        string span_excerpt
    }

    StoryStatusEvent {
        bigint id PK
        string event_type
        string from_status
        string to_status
        int independent_count
        int original_reporting_count
        float belief
        float conflict_k
        string trigger_domain
        datetime created_at
    }

    ClusteringDecisionLog {
        string source
        float raw_cosine
        float cross_encoder_score
        bool llm_verdict
        bool final_matched
        datetime created_at
    }

    BriefingSnapshot {
        string cache_key UK
        string synthesis_type
        json payload
        datetime created_at
    }

    CorpusState {
        string key PK
        bigint generation
        datetime updated_at
    }

    AlertDelivery {
        string rule_name
        string channel
        int independent_count_at_send
        datetime sent_at
    }
```

---

## 5. Real-Time Streaming, Agent Protocols & Distribution Architecture

### 5.1 Coalesced Shared-Snapshot Postgres SSE (`GET /api/v1/stream`) & Wire Room v2 (`POST /api/v1/ask`)

```mermaid
sequenceDiagram
    participant Client as Browser or SDK or wirectl
    participant Edge as Cloudflare Edge Shield
    participant SSE as SharedTickerBuffer
    participant Ask as Wire Room v2 Ask API
    participant PG as PostgreSQL 16 and CorpusState

    Client->>Edge: GET /api/v1/stream (Last-Event-ID: 412, min_sources=2)
    Edge->>SSE: Zero-buffer passthrough
    SSE->>SSE: Admission check (_active_streams < 100 in try/finally)
    loop Every 5s up to 300s max_lifetime
        SSE->>PG: Check CorpusState.generation (15s L1 cache)
        alt Generation unchanged
            Note over SSE,PG: Zero StoryStatusEvent SQL queries across all 100 clients
        else Generation advanced
            SSE->>PG: Single coalesced SELECT StoryStatusEvent WHERE id > high_water_id
        end
        SSE-->>Client: id: 413, event: status_event (+ legacy new_story on promotions)
    end
    SSE-->>Client: event: reconnect (reason: max_lifetime, last_event_id: 413)

    Client->>Edge: POST /api/v1/ask (query, mode=verify, min_outlets=2)
    Edge->>Ask: Zero-buffer passthrough
    Ask->>PG: Semantic Cache check (CorpusState generation + cos >= 0.95)
    Ask->>PG: Hybrid pgvector HNSW + GIN FTS retrieval
    Ask-->>Client: SSE stages (parse -> retrieve -> audit -> verify -> synthesize)
    Ask-->>Client: Inline Atomic Claim Verdict + [n] cited tokens + [DONE]
```

- **Leak-Proof Coalesced SSE (`backend/api/stream.py`):** Up to `MAX_CONCURRENT_STREAMS = 100` concurrent connections share one `asyncio.Lock`-guarded `_SharedTickerBuffer` (`100`-event ring). Active stream count is incremented and decremented strictly inside `_event_stream()`'s `try/finally` block (returning HTTP `503` + `Retry-After: 5` when full, eliminating leaked Redis slot counters on abrupt client disconnects). Clients reconnecting with a `Last-Event-ID` older than the in-memory ring transparently replay missed rows via `id__gt=since_id` using scalar `.only(...)` projections.
- **Browser & CLI Citizenry:** `frontend/components/LiveTicker.tsx` pauses its `EventSource` on `document.visibilitychange` (`hidden`) so background browser tabs never hold Koyeb SSE slots; `wirectl watch` tracks `Last-Event-ID` with stall watchdogs and jittered exponential backoff.

### 5.2 Remote MCP `5.1.0`, Discovery Standards & Agent-Native Markdown

- **Stateless MCP `5.1.0` (`backend/core/mcp.py`, `backend/api/mcp_http.py`):** Zero external MCP SDK dependencies. Negotiates protocol versions **`2026-07-28`**, **`2025-11-25`**, **`2025-03-26`**, and **`2024-11-05`**. Exposes **17 read-only tools**, **11 resource surfaces** (`5` static `ultranews://` resources via `resources/list` + `6` parameterized story/publisher URI templates via `resources/templates/list`), and **5 workflow prompts**. Enforces `64 KB` body cap, `<= 10` JSON-RPC batch items over HTTP, `30 req/min` IP quota, `additionalProperties: false`, and JSON-RPC `-32602` validation.
- **Standardized Discovery:**
  - `GET /api/v1/.well-known/mcp/server-card.json` — machine-readable MCP `5.1.0` server card.
  - `GET /api/v1/.well-known/api-catalog` — **RFC 9727** `application/linkset+json` catalog linking OpenAPI, MCP, Ed25519 JWKS, Track Record, SSE, and RSS feeds.
  - `GET /llms.txt` & `GET /llms-full.txt` — dynamic Markdown reference guides hydrated with live confirmed stories.
- **Dual-Surface Markdown Content Negotiation (`Accept: text/markdown` & `.md`):**
  - **Next.js 16 Request Proxy (`frontend/proxy.ts` + `app/api/markdown/route.ts`):** Rewrites `Accept: text/markdown` requests on `/`, `/briefing`, `/story/{slug}`, `/track-record`, `/methodology` and explicit `.md` suffixes (`/wire.md`, `/briefing.md`, `/story/{slug}.md`, `/track-record.md`, `/methodology.md`) to clean citation-ready Markdown without disturbing HTML Static ISR cache keys (`Vary: Accept`).
  - **Django Ninja API (`backend/api/api.py`):** Negotiates `Accept: text/markdown` on `/api/v1/stories/{slug}` and `/api/v1/briefing` (plus direct `/markdown` sub-routes), emitting `X-Markdown-Tokens` (~80% fewer tokens than raw HTML).

### 5.3 Standard Webhooks HMAC-SHA256 & Studio Broadcast Audio

- **Signed Watchlist Webhooks (`backend/core/alerts.py`):** Corroboration-gated `WatchRule` triggers (`corroboration_reached`, `dispute_detected`, `correction_issued`, `primary_source_added`, `original_only`, `escalate_delta`, `quiet_hours_utc`) sign compact UTF-8 JSON bytes with both **Standard Webhooks** (`webhook-id: msg_<hex>`, `webhook-timestamp`, `webhook-signature: v1,<base64(HMAC_SHA256(key, "{id}.{ts}.{body}"))>`, supporting `whsec_<base64>` and UTF-8 secrets) and `X-UltraNews-Signature: sha256=<hex>`. Outbound delivery enforces `https://` + `socket.getaddrinfo` DNS-rebinding SSRF blocking (`follow_redirects=False`), `httpx.Timeout(7.0, connect=3.0)`, bounded 2-retry jittered backoff on transient 5xx/network errors only, and secret-redacted logs.
- **Studio Broadcast Audio (`core/services/briefing_audio.py`, `tts.py`):** Synthesized once per `BriefingSnapshot.cache_key` or story BLAKE2s script hash via **Gemini 3.8 Flash TTS** (`Charon`) with whole-briefing failover to Apache-2.0 **Kokoro-82M ONNX** (`bm_george`), mastered by FFmpeg (`highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11`, `64 kbps` mono MP3 with sample-accurate chapters), and served from Cloudflare R2 (`workers/audio-cdn/`, HTTP `206` byte-range seeking, `48h` retention).

---

## 6. Capacity, Memory & Egress Engineering (Neon 512 MB / 1 GB & Koyeb 512 MB Math)

```mermaid
flowchart TD
    subgraph ZERO["Zero-Cost Production Topology ($0/month — 3-Plane Serverless + Global Edge)"]
        CRON["Cloudflare Cron Dispatcher (ultra-news-cron, */10m, HTTP 503 Drain Detection)"]
        GHA_FAST["GitHub Actions Fast Lane (ingest.yml: Go ingestd 32x + Batch Cluster 2.6 q/art)"]
        GHA_HR["GitHub Actions Hourly (:17 pipeline.yml: LLM Judge, V7 Forensics, Briefs, Studio Audio) + Daily Retention"]
        NEON[("Neon PostgreSQL 16 + pgvector (Frankfurt eu-central-1, 512 MB Cap)")]
        KOYEB["Koyeb ASGI API (Frankfurt fra, 512 MB RAM, ~365 MB RSS, SentencePiece + int8 ONNX)"]
        EDGEW["Cloudflare Edge Shield Worker (300+ PoP SWR + sub-1ms Receipt Verify + /webhooks/websub)"]
        R2S[("Cloudflare R2: edge-snapshots/ + Private raw-docs/ + websub-inbox/ + 48h Audio ($0 Egress)")]
        VERCEL["Vercel Next.js 16 App Router (Pure Static ISR, API_URL -> Edge Shield, proxy.ts Markdown)"]

        CRON -->|"workflow_dispatch (10m)"| GHA_FAST
        GHA_FAST -->|"unnest bulk ingest & batch cluster"| NEON
        GHA_FAST <-->|"drain websub-inbox/ & PUT gzip raw-docs/"| R2S
        GHA_HR -->|"V6+ judge/reconcile, V7 cascade/SL/receipts, retention"| NEON
        GHA_HR -->|"upload -16 LUFS MP3 & gzip raw-docs/"| R2S
        NEON -->|".defer() scalar projections"| KOYEB
        KOYEB -->|"origin fill"| EDGEW
        EDGEW <-->|"ctx.waitUntil write / STALE-R2-FALLBACK / websub-inbox/"| R2S
        EDGEW -->|"cached JSON, Markdown, JWKS"| VERCEL
    end

    subgraph SELF["Self-Hosted Standard Topology (Docker Compose)"]
        CEL["Celery Workers (fetch, cluster, default) + Celery Beat"]
        RED[("Redis 7 (Cache, Broker, Rate Limits)")]
        PG2[("PostgreSQL 16 + pgvector")]
        API2["Django Ninja v7 API"]
        FE2["Next.js 16 Standalone"]
        CEL <--> RED
        CEL --> PG2
        API2 <--> RED
        API2 --> PG2
        API2 --> FE2
    end
```

### 6.1 Exact Neon PostgreSQL `512 MB` / `1 GB` Storage Budget Math

At `261` active feeds (~4,500–6,000 ingested articles/day), unconstrained storage of full HTML bodies, 384d vectors, HNSW graphs, and GIN `tsvector` indexes would exhaust a `512 MB` cap within weeks. V7+ offloads full-text documents to Cloudflare R2 and bounds steady-state Postgres storage strictly inside Neon's cap:

| Table / Artifact | Retention Horizon (`settings.py`) | Per-Row Footprint & Mechanism | Steady-State Footprint |
| :--- | :--- | :--- | :---: |
| **`RawDocument` → Cloudflare R2 `raw-docs/`** | Lazy deep-fetch only (`2+` promoted / primary); Postgres fallback `3 days` | Gzip-compressed prose stored in private auth-only R2 `raw-docs/` (`ultra-news-audio`, `$0` egress) keyed by `Article.raw_doc_r2_key` (`0029` migration); keeps Neon free of multi-KB raw HTML/text bodies. | **`~2–5 MB` in Postgres** *(R2 holds full text)* |
| **`Article` (Hot Window)** | `14 days` (`RETENTION_ARTICLE_PAYLOAD_DAYS=14`) | **`Article.content = ""`** at ingest; holds 40-word `excerpt`, `vector(384)` (`1,536 B` + HNSW `m=16` graph), and `search_vector` GIN. | **`~165–195 MB`** |
| **`Article` (Warm / Archive)** | `15–90d` (`search_vector` nulled at `90d`) | `embedding=NULL`, `content=""` after 14d; `search_vector=NULL` after 90d (`clear_archived_article_search_vectors`); URL/lineage metadata survives. | **`~45–55 MB`** |
| **`Story` + `StoryClaim` + `ClaimEvidence`** | Singleton `10–30d`; Corroborated (`2+`) **Durable** | Uncorroborated singletons deleted past `RETENTION_UNCORROBORATED_STORY_DAYS`; durable `2+` stories null `embedding`, `cascade_dag`, `framing_matrix` after `90d` while keeping `(b, d, u, K)` floats, `proof_hash`, summary & claims. | **`~50–65 MB`** |
| **`StoryStatusEvent` & Aux Ledgers** | Events `90d`; Routine `ArticleVersion` `60d` (`correction`/`retraction` `365d`); `BriefingSnapshot` `3d` | Lazy copy-on-write `ArticleVersion` (`0` rows when unchanged); canonical-only `BriefingSnapshot` rows; `ClusteringDecisionLog` auto rows `14d` (editorial gold labels permanent). | **`~18–25 MB`** |
| **Total Steady-State Live + Indexes** | Enforced daily (`04:17 UTC`) + `manage.py db_report` | Leaves **`>30%` free VACUUM headroom** inside **Neon `512 MB`** (`<35%` of a **`1 GB`** allocation). | **`~280–345 MB`** |

- **Cap-Safe Retention Ordering (`core/retention.run_retention`):** In PostgreSQL MVCC, an `UPDATE` allocates a new tuple version *before* old space can be reclaimed — crashing immediately if a database hits 100% storage cap. V7 executes batched `DELETE`s **first** (in-place tuple header dead-marking requires zero file extension), runs `VACUUM (ANALYZE)` across all 11 tables in `VACUUM_TABLES` to make freed pages reusable, and **only then** executes `2,000`-row batched `UPDATE`s blanking stale vectors. Physical `VACUUM FULL` (`core/storage.compact_tables`) runs smallest-table-first and only when `live_mb * 1.8 <= headroom_mb - 24 MB`.
- **Circuit-Breaker DB-Quota Immunity (`core/storage.is_database_error`):** Distinguishes managed-Postgres capacity errors (`project size limit`, `could not extend file`, `data transfer quota`) from publisher RSS errors so a database hiccup never trips `Source.FAILURE_THRESHOLD` (`12`) and deactivates healthy feeds.

### 6.2 Exact `>90%` Neon & Origin Egress Reduction Math

Six stacked optimizations cut monthly Neon Postgres and Koyeb origin data transfer by **>90%**:

1. **Fixed-Round-Trip Batch Ingestion & Clustering (`go/ingestd` + `core/batch_clustering.py`):** `go/ingestd` writes all newly fetched articles in a single `unnest` bulk upsert and updates source watermarks in one batch statement; `batch_clustering.py` replaces serial per-article clustering (`28.7 q/art`) with `64`-article `LATERAL` + `unnest` chunks (**`2.6 q/art`**, `11x` fewer Neon round-trips).
2. **Zero Duplicate `Article.content`, R2 `raw-docs/` & Strict `.defer()` / Scalar Projections:** Writing `Article.content = ""`, offloading full-text prose to private R2 `raw-docs/`, and enforcing `.defer("content", "embedding", "search_vector", "story__embedding", "story__ai_summary", "story__cascade_dag", "story__framing_matrix")` or scalar `.values(...)` across `api.py`, `mcp.py`, `lifecycle.py`, `track_record.py`, `syndication.py`, `evidence.py`, `reconciliation.py`, and `stream.py` prevents multi-megabyte TOAST + `vector(384)` transfers on every query.
   - `GET /api/v1/stories/{slug}/related`: Replaced `prefetch_related("articles__source")` full-archive hydration (`2.7 MB` per call) with `_card_articles(related_ids)` + generation cache (`<15 KB` — **180× smaller**).
   - `GET /api/v1/storylines`: Collapsed `91`-query N+1 loop into `<= 4` batch queries + generation cache (`TTL 180s`).
   - `get_coverage_health()`: Collapsed `4` per-request queries into **`1` single `ArrayAgg` query** cached for `60s`.
3. **Coalesced `0`-Query Idle Postgres SSE (`api/stream.py`):** 100 concurrent `/api/v1/stream` subscribers issue **0** `StoryStatusEvent` queries between pipeline generations (polling only the 1-row `CorpusState` L1 cache) and at most **1** delta query per `5s` across the entire worker when generation advances.
4. **Pure Static ISR Restoration on Next.js 16 (`frontend/app/`):** Removed `searchParams` dynamic SSR bailouts from `/verify` (`revalidate = 300`), `/briefing` + pre-rendered `/briefing/[region]` (`revalidate = 120`), `/corrections` (`revalidate = 300`), and `/track-record` (`revalidate = 300`), serving Vercel CDN HTML instead of hitting Koyeb/Neon per visitor.
5. **Cloudflare Edge Shield SWR Cache (`workers/edge-shield/`):** Caches public GET API responses (`60s–3600s` `s-maxage` + `stale-while-revalidate`, `Vary: Accept`) across 300+ Cloudflare PoPs and handles `POST /api/v1/receipts/verify` at the edge with **zero** origin/DB traffic.
6. **Cloudflare R2 Cold-Failover Snapshots (`edge-snapshots/`):** Background `ctx.waitUntil` writes and 10-minute crons persist canonical JSON snapshots (`stories-frontpage.json`, `briefing-global.json`, `track-record-30d.json`, `sources.json`, `issuer-jwks.json`, capped at `2 MiB` each) into zero-egress Cloudflare R2. On Koyeb cold-start, timeout, or Neon `402`/`5xx`, the Worker transparently serves `X-UltraNews-Edge-Cache: STALE-R2-FALLBACK`.

### 6.3 Exact Koyeb `512 MB` RAM Budget Math

| Process Component | Bounding Mechanism in Code | Resident Memory (RSS) |
| :--- | :--- | :---: |
| **Python 3.11 + Django 5 + Gunicorn/Uvicorn (1 ASGI worker)** | Single ASGI worker handling async SSE + sync ORM pool cleanly | `~90 MB` |
| **Pre-warmed `MultilingualE5Embedder` (`Xenova/multilingual-e5-small`)** | Native C++ `sentencepiece.bpe.model` (`5.1 MB`, replacing `285 MB` HF Rust `tokenizer.json`) + int8 `model_quantized.onnx` (`118 MB`) with `enable_cpu_mem_arena=False`, `threads=2` in `core/embeddings.py` (Cross-Encoder disabled on 512 MB host) | **`~245–274 MB`** *(down from `491 MB`)* |
| **Django `LocMemCache` L1** | `OPTIONS={"MAX_ENTRIES": 256, "CULL_FREQUENCY": 3}` in `config/settings.py`; ad-hoc briefing permutations isolated to L1 | `<= 15 MB` |
| **Ephemeral TTS Fallback Clip LRU** | Dedicated `OrderedDict` capped at `MAX_EPHEMERAL_AUDIO_BYTES = 12 MiB` & `10` entries in `briefing_audio.py` | `<= 12 MB` |
| **Streaming Request Buffers + 100-Slot SSE Ring** | `100`-item scalar dict deque (`<150 KB`); heavy scraping runs on 7 GB GitHub Actions runners | `~10–15 MB` |
| **Total Steady-State / Peak RSS** | Leaves **`~115–145 MB` headroom** below Koyeb's hard `512 MB` cgroup OOM kill limit | **`~365–395 MB`** |

---

## 7. Epistemic Guarantees, Non-Claims & Security Boundaries

### 7.1 Enforced Deterministic Epistemic & Cryptographic Guarantees

| Guarantee | Deterministic Enforcement Mechanism |
| :--- | :--- |
| **Syndication Volume Invariance** | `syndicated_wire_copy` receives $\alpha_{\text{cascade}} = 0.0$ and same-origin items fuse via idempotent **ABF** (`core/services/epistemics.py`). 50 reprints of one wire story never reduce epistemic uncertainty $u$ and never promote a story past `wire`. |
| **Corporate Conglomerate Discounting** | Distinct newsrooms sharing a normalized `parent_organization` collapse via `resolve_independence_group()` (`evidence.py`) and receive geometric sibling discounting $\alpha_{\text{org}} = 0.25 / 2^{k-2}$ ($k \ge 2$). |
| **Official-Statement Separation** | Primary/institutional feeds (`source_type = 'primary'`) and attributed government/corporate assertions (`stance = 'attributes'`, $\alpha_{\text{class}} = 0.32$, `primary_source_only = True`) cannot self-corroborate into independent journalistic consensus. |
| **Zadeh-Paradox Immunity & Dispute Gating** | Inter-group **CBF** never divides by $1 - K$; binary-frame Dempster Conflict Mass $K$ is reported explicitly, and `Story.Status.CORROBORATED` is blocked whenever $K \ge 0.35$. |
| **Paywall-Fair Omission Auditing** | Universal framing $\text{JSD}_2$ and omission flags are restricted to `headline + 80 words`; deep-body (`>= 200` words) entities mark short RSS excerpts `not_comparable` (`core/services/framing.py`). |
| **Absence Is Never Falsehood** | Unmatched claims return `not_seen_on_wire` ($b=0, d=0, u=1$) with signed `coverage_health` disclosure — never `"false"` or `"debunked"`. |
| **Sensitive-Claim Restraint** | Six high-impact categories (`casualties`, `military_attribution`, `election`, `legal_allegation`, `public_health`, `market_moving`) enforce elevated corroboration floors and force disputed casualty counts to `disputed` + `limited` strength. |
| **Tamper-Evident Negative Coverage** | `ultranews-receipt-v1` commits `coverage_health.degraded_sources` inside both an RFC 9162 Merkle leaf and the Ed25519-signed JCS payload, preventing silent omission of dead feeds. |

### 7.2 Explicit Epistemic Non-Claims & Known Boundaries

To prevent downstream humans and autonomous agents from over-interpreting quantitative epistemic outputs, ULTRA-NEWS explicitly declares what its numbers **do not** claim:

1. **Corroboration measures independent reporting agreement, not metaphysical truth.** Three independent newsrooms can accurately report the same flawed intelligence assessment, coordinated anonymous briefing, or early emergency-service miscount before primary forensic evidence emerges. High belief $b$ means *strong multi-origin journalistic consensus within the monitored corpus at timestamp $T$*, not infallible ground truth.
2. **`not_seen_on_wire` is absence of observation, never falsification.** An event outside our 261 monitored feeds — hyper-local municipal news, unmonitored domestic broadcasts, embargoed filings, or breaking events inside the ingestion interval — yields $(b=0, d=0, u=1)$ (`Unobserved on wire`). Agents MUST treat `not_seen_on_wire` as maximum epistemic uncertainty ($u = 1.0$), never as a refutation.
3. **Cryptographic receipts prove observation and computation integrity, not external factual accuracy.** A valid Ed25519 + RFC 9162 verification from `ultranews-proof` or `wirectl` proves mathematically that Ultra News observed those exact article URLs/content hashes, attested those exact degraded feeds, and executed the Subjective Logic `(b, d, u, K)` reduction without tampering — it does not prove that a cited publisher's reporter was right.
4. **Publisher Break-First Confirmation Rate is not an editorial "truthfulness" ranking.** Specialist, investigative, and regional desks naturally exhibit lower cross-outlet pickup rates inside a 221-domain global corpus than global breaking-wire events. `/track-record` shrinks rates toward the corpus baseline via Empirical-Bayes ($\tau = 15$), reports Wilson 95% confidence intervals, and isolates `low_sample` ($n < 5$) desks, but pickup rate reflects *subsequent cross-desk corroboration*, not newsroom integrity.
5. **Corpus language and feed-protocol boundaries.** While spanning 221 independent publisher domains across 64 countries/jurisdictions and 19 languages (`Xenova/multilingual-e5-small`), paywalled scoop outlets without public full-text feeds (e.g., WSJ, Bloomberg, The Information) are captured either via metadata (`skip_deep_fetch=True`) or as virtual `ext:<slug>` cascade nodes when cited by monitored desks.
6. **Precision-biased deterministic extractors trade recall for zero hallucination.** Pure-Python scoped contradiction detection, quote-stripped 5-gram containment, and entity-salience $\text{JSD}_2$ deliberately avoid stochastic LLM judgements. Subtle implicit irony or unattributed deep paraphrases below the `0.25` 5-gram containment floor remain conservatively unlinked rather than guessed.

### 7.3 Security & Perimeter Controls

| Surface | Threat Mitigated | Enforcement Implementation |
| :--- | :--- | :--- |
| **Python Feed & HTML Scraper** | SSRF, credential leaks, private CIDR & IPv4-mapped IPv6 (`::ffff:127.0.0.1`), 100 MB HTML OOM bombs | `core/url_safety.py:is_safe_outbound_url` + `httpx.stream` `4 MiB` cutoff (`core/services/scraper.py`). |
| **Go `ingestd` & `wirectl` Transports** | DNS-rebinding TOCTOU between hostname check and TCP socket connect | `net.Dialer.Control` inspecting resolved `netip.Addr` *post-DNS / pre-connect* + `io.LimitReader(4<<20)` (`go/ingestd/internal/ssrf/`, `go/wirectl/internal/ssrf/dialer.go`). |
| **Cloudflare WebSub & Private R2 `raw-docs/`** | Unauthenticated R2 writes/reads, forged WebSub pushes, payload floods | Bearer token auth on `raw-docs/` & `websub-inbox/` (`ultra-news-audio`); HMAC-SHA256 signature verification & payload cap on `/webhooks/websub` (`ultra-news-edge`). |
| **Outbound Alert Webhooks** | Webhook SSRF, cloud metadata (`169.254.169.254`, `fd00:ec2::254`), payload forgery, replay attacks, log secret leaks | `validate_webhook_url` (`https://` default + `getaddrinfo` check, `follow_redirects=False`), Standard Webhooks HMAC-SHA256 (`300s` window, `hmac.compare_digest`), `_REDACT_PATTERNS` (`core/alerts.py`). |
| **MCP `5.1.0` HTTP & Stdio** | Write injection, JSON-RPC batch amplification, schema pollution | `readOnly: True`, `additionalProperties: False`, `64 KB` body cap, `<= 10` HTTP batch cap, `30 req/min` IP rate limit, `-32602` strict errors (`core/mcp.py`, `api/mcp_http.py`). |
| **CI OIDC & Editorial Admin** | Forged pipeline triggers, timing attacks on admin keys, unindexed admin routes | Repo-pinned GitHub OIDC JWT (`GitHubOIDCAuth`), constant-time `secrets.compare_digest` `X-Admin-Key` + 100-entry rolling audit log, `noindex` (`api/api.py`). |
| **Wire Room v2 Prompt Boundary** | Indirect prompt injection via article headlines or reader queries | Untrusted queries fenced in `<<<...>>>` data blocks; `SECRET_KEY` fails closed when `DEBUG=0`; SDK stack traces never returned (`core/services/ask.py`). |

---

## 8. Continuous Evaluation & Polyglot CI/CD Quality Gates

Every push and pull request targeting `main` must clear the automated verification pipeline ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) alongside polyglot conformance suites:

```mermaid
flowchart LR
    PR["Push / Pull Request"] --> LINT["backend-lint: ruff==0.16.1"]
    PR --> TEST["backend-test: pgvector/pg16 + Redis 7 + FFmpeg"]
    PR --> FE["frontend-build: Node 20"]
    PR --> GO["go-ingestd-test: Go 1.24"]
    PR --> WORK["workers-test: Edge Shield + Cron Dispatcher"]
    PR --> POLY["Polyglot Conformance: Rust + Go wirectl + SDKs"]

    TEST --> MIG["makemigrations --check --dry-run"]
    MIG --> PYTEST["pytest -q --create-db (572 tests, autouse zero-network socket guard)"]
    PYTEST --> CLU_EVAL["eval_clustering: 72 pairs (P >= 0.95, F1 >= 0.88) + Waves (B-Cubed >= 0.90)"]
    CLU_EVAL --> ED_EVAL["run_evals --strict: 13/13 editorial & security launch gates"]

    FE --> TSC["npx tsc --noEmit (App + @ultranews/sdk)"]
    TSC --> ESL["npm run lint (--max-warnings=0)"]
    ESL --> BUILD["npm run build (Static ISR verification)"]

    GO --> GOVET["go vet + go test -race ./... (go/ingestd)"]
    WORK --> WTEST["edge-shield/test/verify.mjs + cron-dispatcher/test/dispatcher.mjs"]
    POLY --> RUST["cargo test + clippy (forbid unsafe_code) + wirectl go test -race"]
```

### Live Public Evaluation Scorecard (`GET /api/v1/methodology/evals`)

`run_editorial_eval_suite()` (`backend/core/management/commands/run_evals.py`) runs both as a hard CI merge blocker (`python manage.py run_evals --strict`) and as a live public JSON endpoint (`GET /api/v1/methodology/evals`, rendered on `/methodology`), enforcing **13/13 strict gates** (`0.0%` false corroboration rate):

- **11 Golden Editorial Scenarios** (`backend/core/evals/editorial_golden_set.json`): `developing_breaking_event`, `genuine_independent_corroboration`, `heavy_wire_syndication`, `one_original_report_many_copies`, `conflicting_casualty_figures`, `corrected_or_retracted_article`, `old_event_new_article`, `similar_distinct_events_no_merge`, `non_english_and_translated_reporting`, `primary_source_repeated_not_verified`, `misinformation_unobserved_on_wire`.
- **2 Deterministic Perimeter & Protocol Gates:** `ssrf_and_url_canonicalisation` (loopback, private CIDR, cloud metadata, and IPv4-mapped IPv6 blocking + tracking-param stripping) and `mcp_v5_strict_validation` (JSON-RPC `-32602` enforcement on invalid enums, oversized inputs, and injected keys).
- **Autouse Zero-Network Test Guard (`backend/conftest.py`):** Monkeypatches `socket.socket.connect` across the entire `572`-test pytest suite (including cross-lingual EN↔FR/ES/DE/PT/AR/HI/SW/JA/UK clustering and zero-shot topic classification suites) so any unmocked outbound TCP call fails immediately.
