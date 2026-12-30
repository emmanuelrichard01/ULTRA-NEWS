# Why Cosine Similarity Fails at News Event Clustering — and Lifting F1 from 0.61 to 0.91 at $0 Cost

Every news aggregator eventually tries the same weekend prototype: embed headlines with a sentence transformer, throw them into `pgvector`, cluster anything above cosine similarity `0.80`, and call it a day.

In a generic reader, that works well enough. A few merged opinion columns or split wire stories look like minor UI quirks.

In **Ultra News**, clustering is not a UI convenience — it is the load-bearing core of the product. Ultra News promotes stories across verification tiers strictly by counting independent publishers (`Story.independent_count` in `backend/core/clustering.py`):

- `1` independent publisher → **The Wire** (unconfirmed)
- `2` independent publishers → **Developing** (one independent confirmation)
- `3+` independent publishers → **Corroborated / Reporting** (multi-newsroom consensus)

That design makes clustering errors violently asymmetric:

- A **false negative** (missed merge) splits one breaking story into two single-source Wire entries. Recall suffers, which is annoying.
- A **false positive** (false merge) **fabricates corroboration out of unrelated events**. Two unrelated articles from two newsrooms suddenly appear as a confirmed Developing story — violating the product's core claim.

When we measured single-stage bi-encoder clustering (`BAAI/bge-small-en-v1.5`, 384d) on both a live 500-article production corpus and a 62-pair adversarial benchmark (`backend/core/evals/clustering_pairs.json`), we hit a hard wall: **no scalar cosine threshold separates same-event paraphrases from same-topic non-matches**. At `cos >= 0.80`, Stage-1 achieved only **0.609 F1** (Recall `0.467`, Precision `0.875`, 2 false merges).

By keeping our exact same 384d local embedding model and adding a deterministic, zero-LLM Stage-2 event verifier strictly inside the `[0.71, 0.85)` gray zone — plus wire-copy syndication detection downstream — we lifted benchmark **F1 from 0.609 to 0.909**, pushed **Precision to 1.000** (`0.000` False Merge Rate), rescued **13** misclassified pairs with **0 regressions**, and kept inference cost at **$0** inside a 512 MB API host.

This post walks through the measured failure modes, why larger embedding models did not fix them, the exact deterministic verification logic (including a subtle decimal regex bug that bit us during development), and why even perfect clustering still lies about corroboration unless you separate syndicated wire reprints from original reporting.

---

## 1. The Irreducible Overlap of Bi-Encoder Cosine Similarity

Start with the data. Calibrating `BAAI/bge-small-en-v1.5` against a live 500-article corpus (`python manage.py calibrate_threshold`) and our labeled benchmark produced four overlapping similarity bands:

| Pair Class | Example Pair | Raw Cosine (`bge-small-en-v1.5`) |
| --- | --- | ---: |
| Same event, wire syndication | *"More Than 170 Migrants Rescued From Burning Boat in English Channel"* vs *"More than 170 migrants rescued after boat catches fire in Channel"* | `0.9602` |
| Same event, wire syndication | *"US revokes visa of Brazilian ambassador amid deepening diplomatic spat"* vs *"White House revokes visa of Brazil's ambassador to US"* | `0.9311` |
| **Different event, actor collision** | *"CBN holds benchmark interest rate steady at 27.25%"* vs *"CBN cuts benchmark interest rate to 26.25%"* | **`0.8111`** |
| **Different event, actor collision** | *"Federal Reserve holds interest rate steady at 4.25 percent"* vs *"Federal Reserve raises interest rate to 4.50 percent"* | **`0.8095`** |
| Same event, wire syndication | *"Ukraine drone strikes kill five near Moscow, Russia says"* vs *"Ukraine hits more Wildberries sites as strike kills five in Moscow region"* | `0.8055` |
| **Different event, same topic** | *"Naval operations can help Nigeria achieve 2mn barrels daily crude oil output"* vs *"Why US warships operate in Nigerian waters – Navy"* | **`0.7693`** *(0.801 live with excerpts)* |
| **Same event, heavy paraphrase** | *"CBN Retains Benchmark Interest Rate at 27.25% Amid Inflation Concerns"* vs *"Apex Bank Keeps Monetary Policy Rate Unchanged at 27.25 Percent"* | **`0.7657`** |
| **Different event, opinion trap** | *"When China's open-source AI is a trap"* vs *"Sovereign AI, independent of America and China, is a pipe dream"* | **`0.7298`** |
| **Same event, heavy paraphrase** | *"OpenAI Unveils New Flagship AI System Globally"* vs *"Sam Altman Announces Next-Generation AI Model Release"* | **`0.7266`** |
| **Same event, heavy paraphrase** | *"Federal Reserve holds benchmark rate steady at 4.25% for third meeting"* vs *"Jerome Powell keeps borrowing costs unchanged at 4.25 percent"* | **`0.7231`** |

Look at those numbers. The classes do not merely touch — they invert:

- Two **opposite** central-bank decisions (`hold at 27.25%` vs `cut to 26.25%`) score **`0.8111`**.
- Two **unrelated** AI opinion columns score **`0.7298`**.
- Meanwhile, genuine heavy paraphrases covering the **exact same event** (`OpenAI`/`Sam Altman`, `Fed`/`Jerome Powell`, `CBN`/`Apex Bank`) land between **`0.7231` and `0.7657`**.

On the live corpus, running `calibrate_threshold` with a running-mean cluster centroid showed how rapidly things collapse below `0.80`:

- At **`0.80`**, the largest cluster on the 500-article corpus was a genuine 6-article breaking event.
- At **`0.78`**, a separate Russian beach drone explosion was absorbed into the Moscow drone strike cluster.
- At **`0.68`**, centroid drift caused runaway topic bleed: the largest cluster swelled to **112 articles of unrelated geopolitics**.

And even `0.80` was not truly safe. On December 13, 2026, our live pipeline log recorded a false merge at `score=0.801` fusing a Nigerian crude-oil production story (*"Naval operations can help Nigeria achieve 2mn barrels daily"*) with a commentary explainer (*"Why US warships operate in Nigerian waters – Navy"*).

A single cosine threshold leaves you trapped between two bad outcomes: raise it to `0.82+` and throw away most cross-newsroom paraphrases, or lower it to `0.72` and turn your corroboration engine into a topic-blob generator.

---

## 2. Why Bigger Embeddings Were Not the Answer

The obvious first instinct was to upgrade from 384-dimensional `BAAI/bge-small-en-v1.5` to a heavier 768d or 1024d encoder. We wrote `python manage.py benchmark_embeddings` (`backend/core/management/commands/benchmark_embeddings.py`) specifically to measure **separation** — the gap between the weakest true same-event pair and the strongest false different-event pair:

$$\text{separation} = \min_{(a,b) \in \text{Same}} \cos(a,b) - \max_{(a,b) \in \text{Diff}} \cos(a,b)$$

Any negative separation means the classes overlap and no scalar threshold exists. Across `BAAI/bge-base-en-v1.5`, `thenlper/gte-base`, `jinaai/jina-embeddings-v2-base-en`, and 1024d candidates, **larger bi-encoders scored worse separation than the 384d model**.

That result makes complete sense once you look at what a bi-encoder actually computes:

1. **Bi-encoders optimize topical similarity, not event identity.** They encode headline A and headline B independently without cross-attention between them. `"CBN holds benchmark interest rate steady at 27.25%"` and `"CBN cuts benchmark interest rate to 26.25%"` share the same institution, domain, syntax, and numeric format. In topical vector space, they *should* be neighbors — even though they assert contradictory facts.
2. **Short headlines lack coreference context.** Regional epithets (`"Apex Bank"` → Central Bank of Nigeria, `"Downing Street"` → UK government, `"Brussels"` → EU) and executive metonymy (`"Sam Altman"` → OpenAI, `"Andrew Bailey"` → Bank of England) sit far apart in a general encoder unless surrounded by body context that introduces topic noise of its own.
3. **Production memory and storage budgets are real.** On Ultra News's free-tier Koyeb API host (512 MB RAM), a single Gunicorn worker holding `bge-small-en-v1.5` warmed at startup (`config/asgi.py`) uses **349 MiB RSS** (two workers hit **587 MiB**). Meanwhile, Neon Postgres caps the entire database — tables, B-trees, GIN search indexes, and pgvector HNSW graphs — at **512 MB**. Doubling or tripling vector dimensionality would double HNSW storage weight while failing to eliminate the negative separation gap.

What we needed was not a bigger bi-encoder. We needed a **two-stage architecture** where the bi-encoder handles cheap candidate recall and a structured verifier adjudicates the ambiguous band.

---

## 3. Architecture: pgvector ANN + Gray-Zone Structured Event Verifier

In `backend/core/clustering.py` and `backend/core/event_verifier.py`, clustering splits into three distinct zones controlled by three constants:

- `GRAY_ZONE_FLOOR = 0.71` — fast Stage-1 rejection
- `AUTO_MERGE_THRESHOLD = 0.85` — fast Stage-1 wire auto-merge
- `VERIFIED_SCORE_THRESHOLD = 0.80` — Stage-2 acceptance threshold for `adjusted_score`

Notice a critical detail: **`AUTO_MERGE_THRESHOLD` was raised from `0.80` to `0.85`**. That pulls the `0.80–0.85` high-cosine danger zone — where opposite central-bank rate actions (`0.8095`, `0.8111`) and tight topic collisions (`0.801`) live — directly into Stage-2 inspection instead of auto-merging them blindly.

```mermaid
flowchart TD
    IN["Incoming Article<br/>title + excerpt"] --> EMB["fastembed · BAAI/bge-small-en-v1.5<br/>384d local ONNX vector"]
    EMB --> ANN["Stage 1: pgvector HNSW Shortlist<br/>top 25 stories · 7-day window<br/>reuse 1 - CosineDistance from SQL"]
    ANN --> WIN{"Within 72h<br/>published_date window?"}
    WIN -->|"No"| SKIP["Skip candidate"]
    WIN -->|"Yes"| FLOOR{"raw_cosine < 0.71<br/>GRAY_ZONE_FLOOR"}
    FLOOR -->|"Yes · early break"| REJ1["Stage-1 Auto-Reject<br/>open new Story if no match"]
    FLOOR -->|"No"| AUTO{"raw_cosine ≥ 0.85<br/>AUTO_MERGE_THRESHOLD"}
    AUTO -->|"Yes"| MERGE["Auto-Merge into Story"]
    AUTO -->|"No · Gray Zone 0.71 to 0.85"| S2["Stage 2: verify_event_match<br/>1. Canonical Entity Alias Map<br/>2. Normalized Quantity Alignment<br/>3. Event-Frame Match / Conflict Veto<br/>4. Commentary / Explainer Guard<br/>5. Disjoint Proper-Noun Brake<br/>6. Optional ONNX Cross-Encoder"]
    S2 --> DEC{"adjusted_score = clamp cos + delta<br/>≥ 0.80?"}
    DEC -->|"No"| REJ2["Gray-Zone Reject"]
    DEC -->|"Yes"| MERGE
    MERGE --> POST["Post-Merge Accounting<br/>1. _recount_cluster (PSL distinct publishers)<br/>2. refresh_cluster_syndication (wire & shingles)<br/>3. Running-mean L2-normalized centroid update"]
```

Two performance properties keep this fast in production:

1. **Zero Python cosine recomputation.** `_candidate_stories()` in `backend/core/clustering.py` annotates pgvector's `CosineDistance('embedding', article.embedding)` directly on the HNSW shortlist (`ANN_CANDIDATE_LIMIT = 25`), then computes `raw_cosine = 1.0 - float(story._distance)`. Because pgvector returns candidates nearest-first, cosine decreases monotonically — the first candidate below `0.71` triggers `break` immediately.
2. **Stage-2 executes only inside `[0.71, 0.85)`.** On our 62-pair benchmark, 30 pairs exit via `auto_reject` and 8 exit via `auto_merge`; Stage-2 runs on only 24 pairs, executing pure compiled regexes and set intersections in microseconds with zero external network calls and zero GPU/RAM overhead. (For operators on larger VPS hosts, `event_verifier.py` also exposes an opt-in local ONNX cross-encoder hook via `CLUSTERING_CROSS_ENCODER_ENABLED=1` using `Xenova/ms-marco-MiniLM-L-6-v2`, disabled by default to protect 512 MB deployments.)

### How Stage-2 Scores the Gray Zone

Inside `[0.71, 0.85)`, `verify_event_match()` starts from `raw_cosine` and accumulates an interpretable `delta` across five orthogonal event signals (`backend/core/event_verifier.py`):

| Signal | Condition | Delta | Why It Exists |
| --- | --- | ---: | --- |
| **Event Frame** | Mutually exclusive frames (10 pairs in `_CONFLICTING_FRAME_PAIRS`) | **`-0.14`** | Strong veto when the same actor has opposite/distinct news (`rate_hold` vs `rate_cut`, `product_launch` vs `legal_enforcement`, `energy_output` vs `naval_military_ops`) |
| **Event Frame** | Shared event frame (12 regex frames in `_EVENT_FRAMES`) | **`+0.05`** | Confirms both headlines describe the same class of action (`rate_hold`, `kinetic_attack`, `diplomacy_sanction`, etc.) |
| **Quantities** | Shared normalized quantity (`pct:`, `mag:`, `num:`) | **`+0.10`** | Specific shared facts (`27.25%` = `27.25 percent`, `$2.4 billion` = `$2.4bn`, `25 bps` = `25 basis points`, `42`-day truce) are high-precision event anchors |
| **Quantities** | Both assert quantities, none match (`disjoint_quantities`) | **`-0.08`** | Separates `27.25%` vs `26.25%`, `M6.8` vs `M5.4` earthquakes, `$18m` vs `$120m` SEC actions |
| **Quantities** | One asserts a quantity, the other has none & no shared frame | **`-0.05`** | Separates hard quantitative news (`2mn barrels daily`) from general explainers |
| **Entities** | Shared canonical entity (35 alias groups in `_ENTITY_ALIAS_GROUPS`) | **`+0.04`** | Bridges acronyms, capitals, and executive metonymy (`CBN` ↔ `Apex Bank`, `OpenAI` ↔ `Sam Altman`, `EU` ↔ `Brussels`, `Fed` ↔ `Jerome Powell`) |
| **Entities** | Shared proper noun only (no canonical alias match) | **`+0.02`** | Weak positive anchor for smaller local actors/locations |
| **Entities** | No shared entity at all (`no_shared_entity`) | **`-0.06`** | Gray-zone matches without a single shared actor are almost always topic bleed |
| **Commentary Guard** | Either headline leads with `Opinion`, `Analysis`, `Why`, `When`, `How`, etc., without a shared quantity or shared `(entity + frame)` | **`-0.07`** | Stops explainers and op-eds from fusing into breaking-news clusters or into each other |
| **Proper-Noun Brake** | Both name disjoint proper nouns (`pn:`), with no shared quantity or frame | **`-0.04`** | Separates distinct incidents inside the same country (`Moscow` vs `Russian beach`, `Winnipeg` vs `Indo-Pacific`) |

Excerpt fallback is intentionally narrow: `extract_canonical_entities()` checks titles first and consults the first 200 characters of `excerpt_a` / `excerpt_b` **only** to resolve a canonical alias when the titles themselves share no direct canonical entity (for instance, when a headline says *"Apex Bank"* and its lede mentions *"CBN"*). Unconstrained excerpt matching reintroduces cross-topic noise.

---

## 4. Four Real Failure Modes — Including the Regex Bug That Nearly Broke Precision

Designing the verifier on paper took an hour. Making it hold **1.000 precision** against adversarial pairs surfaced four concrete failure modes worth documenting.

### Failure Mode 1: Decimal-Fraction Regex Leakage (`.25` in `27.25%` vs `26.25%`)

This was the nastiest bug we hit while testing central-bank pairs. Consider:

- Headline A: `"CBN holds benchmark interest rate steady at 27.25%"`
- Headline B: `"CBN cuts benchmark interest rate to 26.25%"`

Our first draft of the quantity extractors had two innocent-looking regexes:

```python
# BUGGY DRAFT — DO NOT USE
_PCT_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*(?:%|percent|per\s+cent)\b", re.I)
_BARE_NUM_RE = re.compile(r"\b(\d{2,4})\b")
```

Two bugs interacted catastrophically:

1. **`%` is a non-word character (`\W`).** Placing `\b` *after* `(?:%|percent|per\s+cent)` meant `27.25%` at end-of-string (or followed by whitespace/punctuation) **failed to match `_PCT_RE` entirely** because there is no word boundary between `%` and end-of-string!
2. **`.` is also a word boundary.** When `_BARE_NUM_RE` scanned `"27.25%"` and `"26.25%"`, `\b(\d{2,4})\b` split right across the decimal point, extracting `{num:27, num:25}` from `27.25%` and `{num:26, num:25}` from `26.25%`.

The result? Both headlines appeared to share **`num:25`**, handing a **false `+0.10` shared-quantity boost** to a pair of *opposite* rate decisions!

The fix in `backend/core/event_verifier.py` (`extract_quantities()`, lines 180–185 and 226–261) locks down three invariants:

```python
# `%` is non-word, so `\b` only applies to the spelled-out forms.
_PCT_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*(?:%|(?:percent|per\s+cent)\b)", re.IGNORECASE)
_MAG_RE = re.compile(
    r"(?:\$|€|£|₦)?\b(\d+(?:\.\d+)?)\s*(trillion|billion|million|bn|mn|b|m|k|bps|basis\s+points)\b",
    re.IGNORECASE,
)
_BARE_NUM_RE = re.compile(r"(?<![\d.])(\d{2,4})(?![\d.%])")
```

- `\b` is scoped strictly inside the spelled-out `percent|per cent` branch so `27.25%` and `27.25 percent` both normalize to `pct:27.25`.
- `_PCT_RE` and `_MAG_RE` record their character spans in `consumed`, and `_BARE_NUM_RE` skips any overlapping span **and** enforces negative lookbehind/lookahead `(?<![\d.])` / `(?![\d.%])` so fractional digits never leak as bare integers.
- Calendar years (`1900 <= n <= 2099`) are excluded so two unrelated stories mentioning `"2026"` never look like a shared factual count.

This invariant is permanently pinned by `test_quantity_extraction_normalizes_percentages_and_avoids_decimal_leaks` in `backend/core/tests/test_event_verifier.py`.

### Failure Mode 2: High-Cosine Actor Collisions (`rate_hold` vs `rate_cut` / `rate_hike`)

Once decimal leakage was fixed, look at what Stage-2 does to the two pairs that fooled Stage-1 (`cos >= 0.80`):

- **`neg_cbn_hold_vs_cut_high_cos`**: *"CBN holds benchmark interest rate steady at 27.25%"* vs *"CBN cuts benchmark interest rate to 26.25%"*
  - Raw cosine: **`0.8111`** → Stage-1 **FALSE POSITIVE**
  - Stage-2 enters gray zone (`< 0.85`): `conflicting_event_frames` (`rate_hold` vs `rate_cut`, `-0.14`) + `disjoint_quantities` (`pct:27.25` vs `pct:26.25`, `-0.08`) + `shared_entity:ent:cbn` (`+0.04`) = `-0.18`
  - Adjusted score: **`0.6311`** → **REJECTED**
- **`neg_fed_hold_vs_hike_high_cos`**: *"Federal Reserve holds interest rate steady at 4.25 percent"* vs *"Federal Reserve raises interest rate to 4.50 percent"*
  - Raw cosine: **`0.8095`** → Stage-1 **FALSE POSITIVE**
  - Stage-2 delta: `-0.14 - 0.08 + 0.04 = -0.18`
  - Adjusted score: **`0.6295`** → **REJECTED**

And on the December 13, 2026 live false merge (`neg_nigeria_navy_prod_regression`):

- *"Naval operations can help Nigeria achieve 2mn barrels daily crude oil output"* vs *"Why US warships operate in Nigerian waters – Navy"*
  - Raw cosine: `0.7693` title-only (`0.801` live with excerpts)
  - Stage-2 signals: `conflicting_event_frames` (`energy_output` vs `naval_military_ops`, `-0.14`) + `asymmetric_quantity` (`-0.05`) + `shared_entity:ent:nigeria` (`+0.04`) + `commentary_or_explainer_guard` (`-0.07`) + `disjoint_proper_nouns` (`-0.04`) = **`-0.26`**
  - Adjusted score: **`0.5093`** (and `0.541` even at the live `0.801` cosine) → decisively rejected.

### Failure Mode 3: Vocabulary-Divergent Paraphrases (`CBN` ↔ `Apex Bank`)

In the opposite direction, Stage-2 rescues heavy paraphrases that Stage-1 could never touch:

- **`para_cbn_apex_bank`**: *"CBN Retains Benchmark Interest Rate at 27.25% Amid Inflation Concerns"* vs *"Apex Bank Keeps Monetary Policy Rate Unchanged at 27.25 Percent"*
  - Raw cosine: **`0.7657`** → Stage-1 **FALSE NEGATIVE**
  - Stage-2: `shared_frame:rate_hold (+0.05)` + `shared_quantity:pct:27.25 (+0.10)` + `shared_entity:ent:cbn (+0.04)` = `+0.19`
  - Adjusted score: **`0.9557`** → **RESCUED**
- **`para_fed_powell_hold`**: *"Federal Reserve holds benchmark rate steady at 4.25% for third meeting"* vs *"Jerome Powell keeps borrowing costs unchanged at 4.25 percent"*
  - Raw cosine: **`0.7231`** → Stage-2 `+0.19` → Adjusted score: **`0.9131`** → **RESCUED**
- **`para_eu_google_antitrust`**: *"European Union fines Alphabet \$2.4 billion in landmark antitrust ruling"* vs *"Brussels hits Google with \$2.4bn competition penalty over search dominance"*
  - Raw cosine: **`0.7471`** → `shared_frame:legal_enforcement (+0.05)` + `shared_quantity:mag:2.4b (+0.10)` + `shared_entity:ent:eu,ent:google (+0.04)` → Adjusted score: **`0.9371`** → **RESCUED**
- **`para_openai_altman`**: *"OpenAI Unveils New Flagship AI System Globally"* vs *"Sam Altman Announces Next-Generation AI Model Release"*
  - Raw cosine: **`0.7266`** → `shared_frame:product_launch (+0.05)` + `shared_entity:ent:openai (+0.04)` → Adjusted score: **`0.8166`** → **RESCUED**

### Failure Mode 4: Wire-Copy Syndication Breaks Naive Publisher Counts

Suppose your clustering achieves 1.000 precision and you already deduplicate multiple feeds from the same newsroom via the Public Suffix List (`derive_publisher_domain()` in `backend/core/models.py`, so `feeds.bbci.co.uk` and `www.bbci.co.uk` count once).

You still have a structural blind spot: **ten independent newspapers reprinting identical AP, Reuters, AFP, or NAN wire copy will still read as "10 independent outlets corroborating."**

In `backend/core/syndication.py`, we added a pure-Python, zero-LLM syndication pass (`refresh_cluster_syndication()`) that runs inside `cluster_article()` immediately after `_recount_cluster()`. It orders the cluster chronologically (`published_date`, `id`) and separates **independent publishers** (`Story.independent_count`) from **original reporting** (`Story.original_reporting_count`) using two signals:

1. **Strict explicit wire-credit attribution (`detect_wire_credit()`):** Checks title, excerpt, and the opening 800 / closing 400 characters of body prose (where datelines like `LAGOS (AP) —` and tails like `Reporting by ...; Editing by ...` or `(NAN)` appear) across 9 agencies (`AP`, `Reuters`, `AFP`, `NAN`, `Bloomberg`, `PA Media`, `dpa`, `Xinhua`, `Anadolu`). Patterns are deliberately strict so an original investigation saying *"first mentioned by Reuters"* is **not** flagged as syndicated copy. The earliest publisher carrying a wire credit establishes the wire origin and counts **once**; subsequent distinct publishers carrying the same wire credit are marked `is_syndicated=True`.
2. **Word k-gram shingle containment (`shingle_containment()`):** Even when a newspaper strips the `(AP)` dateline, verbatim or lightly trimmed wire reprints are caught by computing word k-gram containment against every earlier non-syndicated publisher in the cluster:

$$\text{containment}(A, B) = \frac{|S_k(A) \cap S_k(B)|}{\min(|S_k(A)|, |S_k(B)|)}$$

We deliberately use **containment** (`SYNDICATION_SHINGLE_THRESHOLD = 0.45`, `MIN_SHARED_SHINGLES = 6`, with `k = 5` for ≥25 words and `k = 4` for shorter 12–24 word excerpts) instead of Jaccard similarity. Newsrooms routinely trim a 500-word wire dispatch down to its first three paragraphs: Jaccard divides by the union and drops sharply, while containment stays near `1.0` over the shared prefix.

Downstream APIs, RSS feeds, and the MCP server (`get_story_dossier`) now surface both numbers side by side — e.g. `4 independent outlets (2 original, 2 wire reprints)` — so readers and AI agents see reach *and* true sourcing independence.

---

## 5. Verified Benchmark Results (62 Labeled Pairs)

All figures below come directly from running `python manage.py eval_clustering --show-errors` against the versioned 62-pair dataset (`30` positive, `32` negative) in `backend/core/evals/clustering_pairs.json` on the live `BAAI/bge-small-en-v1.5` model:

| Pipeline | Precision | Recall | F1 | False Merge Rate (FMR) | TP / FP / FN / TN |
| --- | ---: | ---: | ---: | ---: | :---: |
| **Stage-1** (`cos >= 0.80`) | `0.875` | `0.467` | `0.609` | `0.062` | `14 / 2 / 16 / 30` |
| **Two-Stage Verified** (`[0.71, 0.85)`) | **`1.000`** | **`0.833`** | **`0.909`** | **`0.000`** | **`25 / 0 / 5 / 32`** |

**Delta:** `+0.125` Precision, `+0.366` Recall, **`+0.300` F1**, `-0.062` FMR — **13 pairs rescued by Stage-2, 0 pairs regressed**.

### Per-Category Breakdown

| Category | Pairs (Pos / Neg) | Stage-1 Accuracy | Two-Stage Accuracy | What Changed |
| --- | :---: | :---: | :---: | --- |
| `actor_collision` | 12 (0 / 12) | `10 / 12` | **`12 / 12`** | Blocked both high-cosine central-bank rate contradictions (`0.8095`, `0.8111`) |
| `heavy_paraphrase` | 20 (20 / 0) | `5 / 20` | **`15 / 20`** | Rescued 10 vocabulary-divergent paraphrases across central banks, tech, antitrust, tariffs, and ceasefires |
| `wire_syndication` | 10 (10 / 0) | `9 / 10` | **`10 / 10`** | Rescued `wire_serbia_factory_blast` (`0.7479` → `0.8379`) |
| `numeric_contradiction` | 4 (0 / 4) | `4 / 4` | **`4 / 4`** | Preserved `0` false merges across distinct quakes, fines, layoffs, crashes |
| `opinion_commentary_trap` | 5 (0 / 5) | `5 / 5` | **`5 / 5`** | Kept all commentary/explainer traps rejected |
| `same_topic_different_event` | 11 (0 / 11) | `11 / 11` | **`11 / 11`** | Preserved `0` false merges (including Dec 2026 Nigeria Navy regression) |

---

## 6. Honest Error Analysis: Where the Verifier Still Leaves Recall on the Table

A `0.909` F1 with `1.000` precision means **5 genuine paraphrases still go unmerged** (`FN = 5`). Inspecting all five from `--show-errors` is instructive:

```text
Remaining Stage-2 errors:
  [heavy_paraphrase] para_anthropic_amodei_launch  cos=0.6888 adj=0.6888 reasons=['below_gray_zone']
  [heavy_paraphrase] para_opec_supply_hold         cos=0.6866 adj=0.6866 reasons=['below_gray_zone']
  [heavy_paraphrase] para_apple_cook_device        cos=0.6825 adj=0.6825 reasons=['below_gray_zone']
  [heavy_paraphrase] para_tesla_musk_robotaxi      cos=0.7404 adj=0.7404 reasons=['shared_entity:ent:tesla', 'disjoint_proper_nouns']
  [heavy_paraphrase] para_google_deepmind_protein  cos=0.7177 adj=0.7177 reasons=['shared_entity:ent:google', 'disjoint_proper_nouns']
```

They fall into two clean buckets:

1. **Below the Stage-1 recall floor (`3` pairs, `cos` `0.682–0.689`):** *"OPEC+ agrees to keep oil output curbs unchanged through June"* vs *"Oil cartel holds crude production cuts steady until mid-year"* (`0.6866`), plus the Anthropic/Amodei and Apple/Cook pairs, never enter `[0.71, 0.85)`. We deliberately did not drop `GRAY_ZONE_FLOOR` to `0.68`: recall that at `0.68` on the live corpus, unrelated geopolitics begins flooding the candidate pool. Trading 3 paraphrases to keep Stage-2 out of low-cosine noise is the right precision-first bargain.
2. **Entity match cancelled by disjoint proper nouns (`2` pairs, `cos` `0.718–0.740`):**
   - `para_tesla_musk_robotaxi` (`0.7404`): shares `ent:tesla` (`+0.04`), but `"Austin"` vs `"Texas"` triggers `disjoint_proper_nouns` (`-0.04`) with no shared quantity or product-launch keyword match, leaving `delta = 0.00`.
   - `para_google_deepmind_protein` (`0.7177`): shares `ent:google` (`+0.04`), but `"AlphaFold"` vs `"Alphabet"` triggers `disjoint_proper_nouns` (`-0.04`) because `"protein modeling system"` didn't match the `product_launch` regex alongside `"open-weights AlphaFold upgrade"`.

These five misses are clean, legible, and fixable without eroding precision — either by expanding geographic/entity hierarchy or enabling the optional local ONNX cross-encoder (`CLUSTERING_CROSS_ENCODER_ENABLED=1`) on hosts with >1 GB RAM.

---

## 7. Reproducing the Benchmark Locally and in CI

Every number in this write-up is reproducible in under 10 seconds with no API key and no external database writes:

```bash
# Inside Docker Compose
make eval

# Or directly inside backend/
python manage.py eval_clustering --show-errors

# Machine-readable JSON report
python manage.py eval_clustering --json

# CI quality gate (enforced on every PR in .github/workflows/ci.yml)
python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.85
```

Both `.github/workflows/ci.yml` and `backend/core/tests/test_event_verifier.py` (`test_62_pair_clustering_benchmark_guards`) enforce the invariants on every pull request:

- `precision >= 0.95`
- `false_merge_rate <= 0.05`
- `f1 >= 0.85` and strictly greater than Stage-1 baseline F1
- `len(regressed_by_stage2) == 0`

If you have real-world headline pairs that break either Stage-1 or Stage-2 — especially regional epithets, tricky numeric contradictions, or high-cosine actor collisions — see [`CONTRIBUTING.md`](../../CONTRIBUTING.md) for how to add them to `backend/core/evals/clustering_pairs.json`.

---

## Addendum — V6 / V7 Evolution (December 2026)

Since the original 62-pair two-stage release above, Ultra News expanded both the event-resolution pipeline and its CI benchmark while preserving **`1.000` Pair Precision (`0.0%` False Merge Rate)**:

- **Expanded 72-Pair + 3-Wave Benchmark (`python manage.py eval_clustering`):** Added 10 adversarial pairs (`72` total: `33` positive / `39` negative) plus **3 multi-event cluster waves** scored with B-Cubed F1 and cluster purity. V6 achieves **Pair Precision `1.000` · Recall `0.849` · F1 `0.918` · `0.0%` FMR · Wave B-Cubed F1 `0.952` · Wave Purity `1.000`** (enforced in CI via `--fail-under-precision 0.95 --fail-under-f1 0.88 --fail-under-bcubed-f1 0.90`).
- **4-Stage Hybrid Event Resolution:** Extended Stage-1 recall to union Story HNSW (`25`) + Article Max-Sim HNSW (`20`) + Postgres GIN FTS (`15`); added written-number normalization (`forty-one` → `num:41`), content-kind isolation (`digest`/`live_blog`/`gallery`/`commentary`), and an optional CPU ONNX Cross-Encoder (`Xenova/ms-marco-MiniLM-L-12-v2` on 7 GB CI runners) in Stage-2; introduced a narrow-band batched LLM judge (`gemini-3.5-flash-lite`) in Stage-3; and added Stage-4 post-hoc graph reconciliation (`core/reconciliation.py`) assembling multi-day **`Storyline`** sagas (`/storyline/[slug]`) without fusing atomic claim ledgers.
- **V7 Directed Cascade DAG & Hierarchical Subjective Logic:** Upgraded syndication accounting (`core/cascade.py` + `core/services/epistemics.py`) with explicit cross-outlet attribution overriding feed clock skew, `ext:<slug>` virtual scoop nodes, quote-stripped asymmetric 5-gram containment across 12 wire agencies, corporate-parent sibling discounting, and idempotent ABF / order-invariant CBF `(b, d, u, K)` fusion. See [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) for the full V7 derivation.

