# Ultra News — What It Does, in Plain Terms

Whether you are an engineer, a journalist, a researcher, or simply tired of reading the same breaking headline fifteen times without knowing who actually verified it, this explains what **Ultra News V7** does from start to finish — without jargon.

---

## The Problem

When a major event happens, fifty websites publish an article about it. A normal news app dumps all fifty headlines into your feed and leaves you to figure out two hard questions on your own:

1. **Are these fifty articles actually about the exact same event**, or are unrelated stories mixed together?
2. **Did fifty independent newsrooms actually confirm this**, or did forty-nine websites simply copy-paste one Associated Press wire dispatch or quote one government press release?

That second question is the one that actually matters — and almost no news aggregator or "AI news summary" answers it honestly.

---

## What Ultra News Does End-to-End

Think of Ultra News as an **automated newsroom audit desk** that works continuously in the background, turning raw RSS feeds into structured, verifiable dossiers for both humans and AI agents.

### 1. Collects Coverage Globally (261 Feeds, 221 Desks, 64 Countries, 19 Languages)
Every 10 minutes, Ultra News runs a high-concurrency Go ingestion engine (`ingestd`) backed by a Cloudflare Edge WebSub push receiver to poll **261 vetted newsroom and institutional feeds** covering **221 independent publishers** across **64 countries/jurisdictions** and **19 languages** — including **13** wire agencies (AP, Reuters, UPI, Yonhap, Anadolu, Kyodo, Antara, CNA...), **36** official primary institutions (Federal Reserve, ECB, Bank of England, Bank of Japan, RBA, Bank of Canada, SNB, BIS, SEC EDGAR, WHO OData, UN, WTO, IAEA, NASA, ESA, USGS, AI labs), global broadsheets, specialist desks, and regional newsrooms across Africa, Europe, the Americas, Asia, the Middle East, and Oceania.

- Adaptive scheduling polls breaking wire services every 5 minutes, general newsrooms every 15 minutes, and primary institutions every 60 minutes (with automatic backoff when a feed has no new items).
- It never republishes full copyrighted articles — it shows a short excerpt and links straight back to each original newsroom, and only deep-fetches full article text lazily into private gzipped Cloudflare R2 storage once a story is corroborated (`2+` independent outlets) or from an official primary source.
- It strips bot-blocker walls (like DataDome JavaScript screens) and HTML noise before storing anything, and logs whenever a publisher edits, corrects, or retracts an article (`ArticleVersion`).

### 2. Groups Articles Into Real-World Events — Across Languages (Without False Merges)
Instead of showing you 20 headlines for one story, Ultra News groups articles describing the **exact same real-world event** into a single **Story** — even when one outlet reports in English, another in Arabic, French, Spanish, German, Portuguese, Japanese, Hindi, Ukrainian, or Swahili — and links multi-day evolving crises into a broader **Storyline** saga.

- A single naive AI similarity score easily confuses *"Central bank holds rates at 27.25%"* with *"Central bank cuts rates to 26.25%"* — and falsely merging two different stories would fabricate fake corroboration.
- Ultra News therefore uses a **4-stage precision-first multilingual matcher** (`Xenova/multilingual-e5-small` via low-RAM SentencePiece + int8 ONNX): fixed-round-trip batched vector + full-text recall (`2.6` SQL queries/article) → deterministic multilingual entity aliases, event-frame & number-conflict checks + cross-encoder reranking → batched LLM adjudication only for genuinely ambiguous pairs → hourly graph cleanup. On its benchmark, it holds **100% precision (0% false merges)** and **0.971 B-Cubed F1**.

### 3. Separates Original Reporting From Wire Echo Chambers
Once articles are grouped into a Story, Ultra News traces **who copied whom**:

- **Same publisher, multiple feeds → counts once.** Two BBC feeds or five updates from one desk cannot corroborate themselves.
- **Wire reprints → collapsed to one origin.** If twelve newspapers all run the same AP or Reuters copy — or copy-paste paragraphs with the dateline stripped — Ultra News spots both the wire credit and overlapping 5-word phrases (ignoring direct quotes so two reporters quoting the same speech aren't wrongly penalized) and collapses them into a single wire origin.
- **"As first reported by…" → credited to the true scoop.** If Outlet B cites Outlet A (even if Outlet A is paywalled), Ultra News builds a **Cascade Lineage Graph** pointing back to the true reporting origin.
- **Sister outlets under one corporate owner → discounted.** Two newsrooms owned by the same parent conglomerate (e.g., NBC News and Sky News under Comcast) receive a sibling discount rather than full independent weight.
- **Official press releases → separated from journalism.** A central bank statement or government press release is labeled as a **primary source**, separated from independent journalistic confirmation.

### 4. Measures Agreement, Uncertainty, and Contradiction Honestly
Instead of slapping a black-box "95% True!" badge on a story, Ultra News computes three separate, transparent numbers using **Hierarchical Subjective Logic** (`(b, d, u, K)`):

- **Belief (`b`)** — how much independent, non-syndicated reporting supports the story.
- **Disbelief (`d`)** — how much independent reporting actively contradicts or retracts it.
- **Uncertainty (`u`)** — how much is still unknown (a single non-primary desk is always capped at `b <= 0.55`, keeping at least `45%` uncertainty).
- **Conflict (`K`)** — whether independent desks actively disagree (e.g., conflicting casualty counts or contradictory outcomes). High conflict (`K >= 0.35`) blocks a story from being marked `Corroborated` and surfaces the exact discrepancy instead of hiding it.

### 5. Audits How Different Newsrooms Frame the Same Event
Rather than labeling outlets "left" or "right", Ultra News compares what different desks actually emphasize inside a fair, length-matched window (**headline + first 80 words**, so paywalled short previews aren't unfairly accused of omitting deep paragraphs), flagging divergent entity emphasis (`JSD`), conflicting numbers (`> 15%` spread), and cautious vs. assertive language.

### 6. Signs a Cryptographic Receipt Anyone Can Audit Offline
For every Story and every Claim Check, Ultra News builds an **RFC 9162 Merkle tree** of the exact articles, provenance, claims, `(b, d, u, K)` math, and even which feeds were temporarily down (`coverage_health`), then signs it with an **Ed25519 cryptographic key** (`ultranews-receipt-v1`).

Anyone — a journalist in their browser (**"Verify locally in browser"**), an OSINT engineer running the memory-safe **Rust** CLI (`ultranews-proof`) or zero-dependency **Go** CLI (`wirectl`), or a developer using the **TypeScript / Python SDKs** — can verify mathematically offline that Ultra News did not tamper with the evidence or its math.

### 7. Serves Humans, Publishers, and AI Agents Everywhere
Every story feeds multiple clean interfaces simultaneously:

| Surface | What You Use It For |
| :--- | :--- |
| **The Wire (`/`)** | Everything newest first, with a live stream ticker, interactive 3D Wire Observatory Globe, and confirmed vs. single-desk columns side by side. |
| **Developing (`/developing`)** | Stories picking up new independent outlets *right now* (12-hour velocity). |
| **The Record (`/record`)** | Corroborated reporting ordered by weight of independent evidence. |
| **Story Dossiers (`/story/[slug]`)** | Consensus brief, `(b, d, u, K)` epistemic gauge, cascade lineage graph, framing matrix, atomic claims, corroboration timeline, and offline receipt verifier. |
| **The Briefing (`/briefing`)** | Hourly global and 7 regional digests of corroborated stories, paired with a broadcast-mastered `-16 LUFS` chaptered audio edition. |
| **Verify (`/verify`)** | Paste any headline or claim to check how well independent desks confirm or contradict it — plus a shareable proof card. |
| **Public Track Record (`/track-record`)** | Radical self-audit: how often single-source reports get confirmed, how many minutes confirmation takes, and each publisher's break-first track record with statistical confidence intervals. |
| **Ask the Wire Room (`Cmd/Ctrl + K`)** | Investigative Q&A across the verified corpus in 4 modes (`Brief`, `Fact-Check`, `Framing`, `Timeline`) with `[n]` citations — works even with zero AI keys configured. |
| **Remote MCP `5.1.0` & `.md` Routes** | Connect Claude, Cursor, or custom AI agents directly to 17 read-only verification tools (or append `.md` to pages for clean citation-ready Markdown). |

---

## What Ultra News Explicitly Does *Not* Claim

1. **Corroboration is independent agreement, not infallible truth.** Three separate newsrooms can all accurately report the same early miscount or flawed official briefing. High `b` means strong multi-desk agreement within our monitored feeds — never omniscience.
2. **"Not seen on wire" never means "false."** If a claim hasn't appeared in our 261 monitored feeds (for instance, hyper-local news or an unmonitored local broadcast), Ultra News reports `not_seen_on_wire` (`u = 1.0`) — never `"debunked"` or `"false"`.
3. **A low outlet count is not a red flag.** Every genuine investigative scoop starts at one desk before anyone else confirms it.
4. **A signed receipt proves audit integrity, not that a reporter was right.** It proves *what Ultra News observed and computed* at timestamp `T`, without tampering.

---

## How It Runs at `$0/month`

- **3-Plane Ingestion & Batch Engine:** Cloudflare Cron Dispatcher triggers fast 10-minute **Go `ingestd`** + fixed-round-trip multilingual batch clustering on GitHub Actions (`ingest.yml`), plus hourly editorial reconciliation, cascade/epistemic forensics, synthesis, and broadcast audio mastering (`pipeline.yml`, `Gemini 3.8 Flash TTS` → local `Kokoro-82M ONNX` failover).
- **Database:** Frankfurt **Neon PostgreSQL 16 + `pgvector`** with automated cap-safe retention and gzipped Cloudflare R2 raw-document offloading (`< 45 MB` live footprint against a `512 MB` free tier).
- **API & Edge Shield:** Co-located Frankfurt **Koyeb** Django Ninja API (`multilingual-e5-small` in `~274 MB` RSS) fronted by **Cloudflare Workers + R2** (caching reads across 300+ PoPs, keeping Neon egress below `1%` of quota, verifying Ed25519 receipts in `<1 ms`, receiving WebSub pushes, and serving cold-failover snapshots + audio).
- **Web Frontend:** **Vercel** Next.js 16 Static ISR with zero-JS SSR and self-hosted Satoshi Variable typography.

For full technical formulas, data schemas, and engineering benchmarks, see **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** and **[`README.md`](README.md)**.
