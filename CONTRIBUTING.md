# Contributing to ULTRA-NEWS

ULTRA-NEWS is built around a strict engineering principle: **measure, don't guess**. Corroboration counts (`Story.independent_count`, `Story.original_reporting_count`) are the product's core claim, so every clustering change, feed pack, and bug fix is backed by deterministic tests and reproducible benchmarks.

Two of the highest-leverage ways to contribute — even without touching Django or Next.js — are:

1. **Expanding the open clustering evaluation dataset** (`backend/core/evals/clustering_pairs.json`) with real-world adversarial headline pairs.
2. **Contributing live-verified OPML 2.0 domain feed packs** (`presets/*.opml`) for new regions, beats, or primary-source regulators.

---

## 1. Local Setup & Verification

### Docker Compose (Recommended)

```bash
git clone https://github.com/emmanuelrichard01/ULTRA-NEWS.git
cd ULTRA-NEWS
make setup          # build images, start postgres+pgvector & redis, migrate, seed
make test           # backend pytest + frontend tsc & eslint
make lint           # ruff (backend) + tsc & eslint (frontend)
make eval           # 62-pair clustering benchmark (Stage-1 vs Two-Stage verifier)
```

No LLM API key is required for local development or testing. Keyless mode is a first-class supported configuration — briefs and `/ask` degrade cleanly to extractive synthesis.

### Running Directly Without Docker

Backend requires **Python 3.11+**, **PostgreSQL 16 + pgvector**, and either **Redis 7** or `CACHE_BACKEND=locmem`. Frontend requires **Node.js 20+**.

```bash
# Backend (from backend/)
pip install -r requirements.txt
pip install ruff==0.16.1

# Prefetch the local 384d embedding model BEFORE running pytest (see §2 below)
python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='BAAI/bge-small-en-v1.5')"

ruff check .
python manage.py makemigrations --check --dry-run
python -m pytest -q --create-db
python manage.py eval_clustering --show-errors
python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.85

# Frontend (from frontend/)
npm ci
npx tsc --noEmit
npm run lint
NEXT_PUBLIC_API_URL=https://api.example.com npm run build
```

> **Note on migrations in pytest:** Never pass `--nomigrations`. Critical schema features — including pgvector (`0006`) and the full-text `search_vector` trigger (`0013`) — exist only in migrations.

---

## 2. The Zero-Network Pytest Guard

`backend/conftest.py` installs an autouse fixture (`no_outbound_network`) that patches `socket.create_connection` and raises `RuntimeError` whenever any test attempts to open a socket outside loopback/compose hosts (`localhost`, `127.0.0.1`, `::1`, `0.0.0.0`, `db`, `redis`, `postgres`).

This exists because of two real incidents where a refactored HTTP/LLM call bypassed a stale SDK mock and silently hit live endpoints during test runs.

- Always mock the HTTP client (`httpx`, `requests`) or provider adapter your code path actually invokes.
- Always prefetch `BAAI/bge-small-en-v1.5` before running `pytest` on a fresh machine; otherwise a Hugging Face cache miss will trigger the socket guard.
- Only opt out with `@pytest.mark.allow_network` for explicit live-integration scripts that are not part of default CI.

---

## 3. Contributing Adversarial Pairs to the Clustering Eval Dataset

The versioned benchmark lives in [`backend/core/evals/clustering_pairs.json`](backend/core/evals/clustering_pairs.json) and is evaluated on the live `BAAI/bge-small-en-v1.5` model by [`backend/core/management/commands/eval_clustering.py`](backend/core/management/commands/eval_clustering.py).

For background on why single-stage cosine fails and how the `[0.71, 0.85)` gray-zone verifier works, read [`docs/engineering/two-stage-news-clustering.md`](docs/engineering/two-stage-news-clustering.md).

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
| --- | --- | --- |
| `id` | `string` | Globally unique `snake_case` identifier (`wire_*`, `para_*`, `neg_*`). |
| `category` | `string` | One of the 6 canonical categories below. |
| `same_event` | `boolean` | `true` if both headlines describe the **same concrete real-world event** within a 72h window; `false` otherwise. |
| `a`, `b` | `string` | Realistic standalone news headlines (plain text, no HTML entities). |

### Category Definitions (Current Baseline: 62 Pairs — 30 Positive / 32 Negative)

| Category | Label | Current Count | What Belongs Here |
| --- | :---: | ---: | --- |
| `wire_syndication` | `true` | 10 | Same breaking event rewritten lightly across wire desks (AP/Reuters/AFP/BBC). |
| `heavy_paraphrase` | `true` | 20 | Same event with divergent vocabulary, acronyms, capitals, or executive metonymy (`CBN` ↔ `Apex Bank`, `EU` ↔ `Brussels`, `Anthropic` ↔ `Dario Amodei`). |
| `actor_collision` | `false` | 12 | Same institution/company/leader, **different** or **opposite** developments (rate hold vs rate cut, product launch vs lawsuit, earnings vs layoffs). |
| `same_topic_different_event` | `false` | 11 | Same beat or country, distinct events (two separate drone attacks, oil output vs warship patrol, malaria vaccine vs mpox emergency). |
| `opinion_commentary_trap` | `false` | 5 | Op-eds, `"Why ..."` / `"When ..."` / `"Analysis:"` explainers paired against breaking news or each other. |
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
python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.85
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

- `presets/nigeria-macro-tech.opml` — Nigerian & African macro, policy, business, and tech
- `presets/ai-infra-research.opml` — AI labs, ML research, and systems engineering
- `presets/global-central-banks-primary.opml` — Tier-0 primary sources (central banks, regulators, governments, IGOs)
- `presets/global-geopolitics.opml` — High-corroboration global wire & regional desks

### OPML 2.0 File Format

Follow the exact structure parsed by [`backend/core/opml.py`](backend/core/opml.py) (which uses hardened `lxml.etree` with `resolve_entities=False, no_network=True`, deduplicates URLs, and rejects non-HTTP(S) schemes):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>ULTRA-NEWS — Your Domain Pack Title</title>
    <dateCreated>Sun, 27 Dec 2026 20:00:00 GMT</dateCreated>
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

1. **Live HTTP 200 + ≥1 parsed entry using Ultra News's real `User-Agent`:**

```bash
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
   - **Zero** dead feeds (`403`, `404`, `503`, timeouts, or `0` parsed entries).
   - **Zero** duplicate `xmlUrl` entries and valid XML escaping (escape `&` as `&amp;` in titles and URLs).
   - **No multi-publisher aggregator proxies** (such as Google News RSS) — they collapse distinct newsrooms onto a single `publisher_domain`, distorting `Story.independent_count`.
   - **Aim for 8–16 feeds** spanning multiple independent publishers so stories inside the domain can genuinely reach `2+` and `3+` corroboration tiers.
   - If a feed's article pages are hard-paywalled or behind DataDome/Cloudflare JS walls, note in your PR description that operators should import with `--skip-deep-fetch` (or set `skip_deep_fetch: True` when adding to `backend/core/source_registry.py`).

---

## 5. Pull Request Quality Gates

Every PR targeting `main` must pass all gates enforced by [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Gate | Command | Required Threshold |
| --- | --- | --- |
| **Backend Lint** | `ruff check .` (`ruff==0.16.1`, config in `backend/pyproject.toml`) | 0 findings |
| **Migration Check** | `python manage.py makemigrations --check --dry-run` | No ungenerated migrations |
| **Backend Tests** | `python -m pytest -q --create-db` | 100% pass, **0 outbound network calls** |
| **Clustering Benchmark** | `python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.85` | Precision `>= 0.95`, F1 `>= 0.85`, FMR `<= 0.05`, **0 Stage-2 regressions** |
| **Frontend Checks** | `npx tsc --noEmit && npm run lint && npm run build` | Clean type-check, lint, and production build |

### Code Review Expectations

- **Narrow database writes:** Pass explicit `update_fields=[...]` on Django `.save()` calls (especially on `Story` and `Source`) so concurrent tasks never clobber unrelated columns.
- **No implicit side effects in `post_save` signals:** Cache invalidation and revalidation are called explicitly (`core/invalidation.py`), never from model signals.
- **Keep both deployment topologies working:** Any new periodic job or cross-process state must work both on Celery + Redis *and* on the worker-less `$0` GitHub Actions + `locmem` path (`run_pipeline.py` / `maintenance.yml` / Postgres coordination tables).
- **Preserve keyless mode:** Every AI-facing feature must degrade gracefully to extractive output when `LLM_PROVIDER=none` or `LLM_API_KEY` is unset.
- **Keep diffs focused:** Include a regression test proving the bug existed before your fix (or the invariant your feature introduces).
