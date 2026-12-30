# Contributing to ULTRA-NEWS

ULTRA-NEWS is built around a strict engineering principle: **measure, don't guess**. Corroboration counts (`Story.independent_count`, `Story.original_reporting_count`) and Hierarchical Subjective Logic `(b, d, u, K)` scores are the product's core claim, so every clustering change, forensic engine tweak, feed pack, and bug fix is backed by deterministic tests and reproducible benchmarks.

Three of the highest-leverage ways to contribute — even without touching Django or Next.js — are:

1. **Expanding the open clustering evaluation dataset** (`backend/core/evals/clustering_pairs.json`) with real-world adversarial headline pairs.
2. **Contributing live-verified OPML 2.0 domain feed packs** (`presets/*.opml`) for new regions, beats, or primary-source regulators.
3. **Expanding cross-language cryptographic & epistemic golden vectors** across Python, TypeScript WebCrypto, Rust (`rust/ultranews-proof`), Go (`go/wirectl`), and Cloudflare Edge Shield (`workers/edge-shield`).

---

## 1. Local Setup & Verification

### Docker Compose (Recommended)

```bash
git clone https://github.com/emmanuelrichard01/ULTRA-NEWS.git
cd ULTRA-NEWS
make setup          # build images, start postgres+pgvector & redis, migrate, seed 261 sources
make test           # backend pytest (572 zero-network tests) + frontend tsc & eslint
make lint           # ruff (backend) + tsc & eslint (frontend)
make eval           # 72-pair + 3-wave B-Cubed V6 clustering benchmark
```

No LLM API key is required for local development or testing. Keyless mode is a first-class supported configuration — briefs, `/briefing`, and `/ask` degrade cleanly to extractive synthesis, and all V7 forensic kernels (Cascade DAG, Subjective Logic, Framing `JSD_2`, Ed25519 receipts) run 100% locally.

### Running Directly Without Docker

Backend requires **Python 3.11+**, **PostgreSQL 16 + `pgvector`**, and either **Redis 7** or `CACHE_BACKEND=locmem`. Frontend requires **Node.js 20+**. Optional polyglot verifiers and the high-concurrency feed fetcher use **Rust stable** and **Go 1.24**.

```bash
# Backend (from backend/)
pip install -r requirements.txt
pip install ruff==0.16.1

# Prefetch the local 384d multilingual embedding model BEFORE running pytest (see §2 below)
python -c "from core.embeddings import prefetch_embedding_model; prefetch_embedding_model()"

ruff check .
python manage.py makemigrations --check --dry-run
python -m pytest -q --create-db
python manage.py eval_clustering --show-errors
python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.88 --fail-under-bcubed-f1 0.90
python manage.py run_evals --strict

# Frontend (from frontend/)
npm ci
npx tsc --noEmit
npm run lint
NEXT_PUBLIC_API_URL=https://api.example.com npm run build

# Polyglot verifiers, Go ingestd, SDKs & Cloudflare Workers (from repo root)
(cd rust/ultranews-proof && cargo test && cargo clippy --all-targets -- -D warnings)
(cd go/wirectl && go vet ./... && go test -race ./...)
(cd go/ingestd && go vet ./... && go test -race ./...)
npx --prefix frontend tsc --noEmit -p sdk/typescript/tsconfig.json
ruff check sdk/python examples
node workers/edge-shield/test/verify.mjs
node workers/cron-dispatcher/test/dispatcher.mjs
```

> **Note on migrations in pytest:** Never pass `--nomigrations`. Critical schema features — including `pgvector` (`0006`), the full-text `search_vector` trigger (`0013`), V7 epistemic/trajectory tables (`0028`), and ingestion v2 tiers/R2 raw-doc columns (`0029`) — exist only in migrations.

---

## 2. The Zero-Network Pytest Guard

`backend/conftest.py` installs an autouse fixture (`no_outbound_network`) that patches `socket.create_connection` and raises `RuntimeError` whenever any test attempts to open a socket outside loopback/compose hosts (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`, `db`, `redis`, `postgres`).

This prevents refactored HTTP/LLM calls from silently hitting live endpoints during test runs:

- Always mock the HTTP client (`httpx`, `requests`) or provider adapter your code path actually invokes.
- Always prefetch `Xenova/multilingual-e5-small` (`onnx/model_quantized.onnx` + `sentencepiece.bpe.model`) before running `pytest` on a fresh machine; otherwise a Hugging Face cache miss will trigger the socket guard.
- Only opt out with `@pytest.mark.allow_network` for explicit live-integration scripts that are not part of default CI.

---

## 3. Contributing Adversarial Pairs to the Clustering Eval Dataset

The versioned benchmark lives in [`backend/core/evals/clustering_pairs.json`](backend/core/evals/clustering_pairs.json) and is evaluated on the live `Xenova/multilingual-e5-small` model alongside 3 multi-event cluster waves by [`backend/core/management/commands/eval_clustering.py`](backend/core/management/commands/eval_clustering.py).

For background on why single-stage cosine fails and how the multi-stage verifier works, read [`docs/engineering/two-stage-news-clustering.md`](docs/engineering/two-stage-news-clustering.md).

### JSON Schema

Every entry in `backend/core/evals/clustering_pairs.json` is an object with five required fields:

```json
{
  "id": "para_cbn_apex_bank",
  "category": "heavy_paraphrase",
  "same_event": true,
  "a": "CBN Retains Benchmark Interest Rate at 27.25% Amid Inflation Concerns",
  "b": "Apex Bank Keeps Monetary Policy Rate Unchanged at 27.25 Percent"
}
```

| Field | Type | Rules |
| :--- | :--- | :--- |
| `id` | `string` | Globally unique `snake_case` identifier (`wire_*`, `para_*`, `neg_*`). |
| `category` | `string` | One of the 6 canonical categories below. |
| `same_event` | `boolean` | `true` if both headlines describe the **same concrete real-world event** within a 72h window; `false` otherwise. |
| `a`, `b` | `string` | Realistic standalone news headlines (plain text, no HTML entities). |

### Category Definitions (Current Baseline: 72 Pairs — 33 Positive / 39 Negative + 3 Multi-Event Waves)

| Category | Label | Current Count | What Belongs Here |
| :--- | :---: | ---: | :--- |
| `wire_syndication` | `true` | 10 | Same breaking event rewritten lightly across wire desks (AP/Reuters/AFP/BBC). |
| `heavy_paraphrase` | `true` | 23 | Same event with divergent vocabulary, acronyms, capitals, or executive metonymy (`CBN` ↔ `Apex Bank`, `EU` ↔ `Brussels`, `Anthropic` ↔ `Dario Amodei`). |
| `actor_collision` | `false` | 12 | Same institution/company/leader, **different** or **opposite** developments (rate hold vs rate cut, product launch vs lawsuit, earnings vs layoffs). |
| `same_topic_different_event` | `false` | 14 | Same beat or country, distinct events (two separate drone attacks, aviation vs road crash, oil output vs warship patrol). |
| `opinion_commentary_trap` | `false` | 9 | Op-eds, `"Why ..."` / `"When ..."` / `"Analysis:"` explainers, digests, and live-blog roundups paired against breaking news or each other. |
| `numeric_contradiction` | `false` | 4 | Structurally similar headlines differentiated by incompatible figures (M6.8 Japan quake vs M5.4 Chile quake; `$18m` vs `$120m` SEC actions). |

### What Makes a High-Value Pair

- **Real-world journalistic ambiguity**, especially from under-represented regions (Africa, South/Southeast Asia, Latin America, Middle East), domain-specific beats (energy, central banking, AI infra, sovereign debt), and high-cosine traps (`cos >= 0.72` for negatives or `cos` in `0.70–0.80` for positives).
- **Clear ground truth**: two reasonable editors must agree unconditionally on `same_event`. Do not submit vague trend pieces where "same event" is debatable.
- **No synthetic filler**: avoid trivial one-word swaps that Stage-1 already scores at `0.98` or `0.20`.

### Validating Eval or Verifier Changes

```bash
# Run full benchmark and inspect every remaining error
make eval
# or directly inside backend/:
python manage.py eval_clustering --show-errors
python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.88 --fail-under-bcubed-f1 0.90
```

If your PR also edits [`backend/core/event_verifier.py`](backend/core/event_verifier.py) or [`backend/core/clustering.py`](backend/core/clustering.py):

- **Precision is non-negotiable.** A false merge fabricates corroboration. Never lower `GRAY_ZONE_FLOOR` or add overly broad aliases just to chase one positive pair at the expense of false merges.
- Include targeted unit tests in `backend/core/tests/test_event_verifier.py` for any new extractor, alias rule, or regex edge case.
- Verify on a real corpus when altering thresholds (`python manage.py calibrate_threshold --centroid`) so you catch runaway cluster bloat that pair-level tests cannot show.

---

## 4. Contributing Verified OPML 2.0 Domain Packs (`presets/`)

Self-hosters can turn ULTRA-NEWS into a domain-specific intelligence room in a single command via [`backend/core/management/commands/import_opml.py`](backend/core/management/commands/import_opml.py):

```bash
python manage.py import_opml presets/nigeria-macro-tech.opml --dry-run
python manage.py import_opml presets/nigeria-macro-tech.opml
python manage.py import_opml presets/global-central-banks-primary.opml --source-type primary
```

Existing packs in `presets/`:

- `presets/nigeria-macro-tech.opml` — Nigerian & African macro, policy, business, and tech (12 feeds)
- `presets/ai-infra-research.opml` — AI labs, ML research, and systems engineering (12 feeds)
- `presets/global-central-banks-primary.opml` — Tier-0 primary sources: central banks, regulators, governments, IGOs (14 feeds)
- `presets/global-geopolitics.opml` — High-corroboration global wire & regional desks (16 feeds)

### OPML 2.0 File Format

Follow the exact structure parsed by [`backend/core/opml.py`](backend/core/opml.py) (which uses hardened `lxml.etree` with `resolve_entities=False, no_network=True`, deduplicates URLs, and rejects non-HTTP(S) schemes):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>ULTRA-NEWS — Your Domain Pack Title</title>
    <dateCreated>Wed, 30 Dec 2026 12:00:00 GMT</dateCreated>
    <docs>http://opml.org/spec2.opml</docs>
  </head>
  <body>
    <outline text="Section / Beat Folder" title="Section / Beat Folder">
      <outline
        type="rss"
        text="Publisher Name"
        title="Publisher Name"
        xmlUrl="https://example.org/feed.xml"
        htmlUrl="https://example.org/"
      />
    </outline>
  </body>
</opml>
```

### Mandatory Verification Before Opening an OPML PR

Every single `xmlUrl` in a new or updated `.opml` pack **must** pass both checks before submitting:

1. **Live HTTP 200 + >= 1 fresh entry using Ultra News's real `User-Agent`** (via `wirectl probe` or Python):

```bash
# Fast concurrent probe using Go wirectl (with SSRF guard & 30-day freshness check)
./go/wirectl/wirectl probe --registry backend/core/source_registry.py --workers 32 --max-age-days 30

# Or verify a single OPML pack via Python
python - <<'EOF'
from pathlib import Path
import feedparser, httpx
from core.opml import parse_opml

UA = "Mozilla/5.0 (compatible; UltraNewsBot/3.0; +https://github.com/emmanuelrichard01/ULTRA-NEWS)"
feeds = parse_opml(Path("presets/your-pack.opml").read_bytes())
assert feeds, "No feeds parsed"

for f in feeds:
    r = httpx.get(f.url, headers={"User-Agent": UA}, timeout=12.0, follow_redirects=True)
    parsed = feedparser.parse(r.content)
    assert r.status_code == 200 and len(parsed.entries) >= 1, (
        f"FAILED {f.name} ({f.url}): HTTP {r.status_code}, entries={len(parsed.entries)}"
    )
    print(f"OK  {f.name:30s} HTTP {r.status_code} ({len(parsed.entries)} entries)")
EOF
```

2. **Strict `parse_opml()` hygiene & corroboration integrity:**
   - **Zero** dead or frozen feeds (`403`, `404`, `503`, timeouts, `0` parsed entries, or newest entry older than 30 days).
   - **Zero** duplicate `xmlUrl` entries and valid XML escaping (escape `&` as `&amp;` in titles and URLs).
   - **No multi-publisher aggregator proxies** (such as Google News RSS) — they collapse distinct newsrooms onto a single `publisher_domain`, distorting `Story.independent_count`.
   - **Aim for 8–16 feeds** spanning multiple independent publishers so stories inside the domain can genuinely reach `2+` and `3+` corroboration tiers.
   - If a feed's article pages are hard-paywalled or behind DataDome/Cloudflare JS walls, note in your PR description that operators should import with `--skip-deep-fetch` (or set `skip_deep_fetch: True` when adding to `backend/core/source_registry.py`).

---

## 5. Pull Request Quality Gates

Every PR targeting `main` must pass all gates enforced by [`.github/workflows/ci.yml`](.github/workflows/ci.yml) (plus polyglot suites when modifying verifiers, SDKs, or Edge Workers):

| Gate | Command | Required Threshold |
| :--- | :--- | :--- |
| **Backend Lint** | `ruff check .` (`ruff==0.16.1`, config in `backend/pyproject.toml`) | 0 findings |
| **Migration Check** | `python manage.py makemigrations --check --dry-run` | No ungenerated migrations |
| **Backend Tests** | `python -m pytest -q --create-db` | `572` tests, 100% pass, **0 outbound network calls** |
| **V6 Clustering Benchmark** | `python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.88 --fail-under-bcubed-f1 0.90` | Pair Precision `>= 0.95`, F1 `>= 0.88`, Wave B-Cubed F1 `>= 0.90`, **0 Stage-2 regressions** |
| **Editorial & Security Evals** | `python manage.py run_evals --strict` | **13/13** scenarios pass, `0.0%` false corroboration |
| **Frontend Checks** | `npx tsc --noEmit && npm run lint && npm run build` | Clean type-check, 0 warnings, clean Static ISR build |
| **Polyglot & Workers Conformance** | `cargo test && cargo clippy -D warnings` · `go vet && go test -race ./...` (`wirectl` & `ingestd`) · `node workers/edge-shield/test/verify.mjs && node workers/cron-dispatcher/test/dispatcher.mjs` | 100% byte-for-byte `ultranews-receipt-v1` parity, `max_delta: 0.0` Rust epistemic audit, green Go & Worker tests |

### Code Review Expectations

- **Zero-ORM forensic kernels:** Keep `epistemics.py`, `cascade.py`, `framing.py`, and `crypto_receipt.py` free of Django ORM imports, network calls, and hidden wall clocks.
- **Narrow database writes & `.defer()` reads:** Pass explicit `update_fields=[...]` on `.save()` and defer `content`/`embedding`/`search_vector` on list/API paths to protect Neon's 5 GB egress budget.
- **No implicit side effects in `post_save` signals:** Cache invalidation and revalidation are called explicitly (`core/invalidation.py`), never from model signals.
- **Keep both deployment topologies working:** Any new periodic job or cross-process state must work both on Celery + Redis *and* on the worker-less `$0` GitHub Actions + `locmem` + Postgres `CorpusState` path.
- **Preserve keyless mode:** Every AI-facing feature must degrade gracefully to extractive output when `LLM_PROVIDER=none` or `LLM_API_KEY` is unset.
- **Keep diffs focused:** Include a regression test proving the bug existed before your fix (or the invariant your feature introduces).
