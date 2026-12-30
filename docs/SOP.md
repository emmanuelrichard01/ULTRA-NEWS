# Standard Operating Procedures

> Engineering, architecture, security, and deployment standards for **Ultra News V7**.

---

## 1. Code Standards

### Python (Backend & SDK)
- **Strict type hints** on all function signatures (`def build_cascade_dag(...) -> CascadeResult`).
- **Zero-ORM pure domain kernels:** Core forensic engines (`core/services/epistemics.py`, `core/cascade.py`, `core/services/framing.py`, `core/services/crypto_receipt.py`) must import **zero** Django ORM models, make **zero** network calls, and take explicit timestamps rather than calling wall clocks internally. Thin boundary adapters translate projected ORM rows into immutable dataclasses.
- **No bare `except`:** Catch specific exceptions and log structured context (`structlog` / `logging`). Never use `print()` in library/runtime code.
- **Narrow database writes & `.defer()` reads:** Always pass explicit `update_fields=[...]` on `.save()` calls and `.defer("content", "embedding", "search_vector", ...)` or `.only(...)` / `.values(...)` on list/API queries so TOAST blobs and 384d vectors are never pulled unnecessarily over Neon.
- **No implicit side effects in `post_save` signals:** Cache invalidation (`CorpusState` generation bump) and ISR revalidation are triggered explicitly via `core/invalidation.py`.
- **Lint gate:** Must pass `ruff==0.16.1` (`ruff check .` in `backend/`, `sdk/python/`, and `examples/`) with 0 findings.

### TypeScript / Next.js 16 (Frontend & SDK)
- **Strict TypeScript (`npx tsc --noEmit`) & ESLint (`--max-warnings=0`)** — zero `any`, zero unused vars.
- **Shared types & API layer:** All API response interfaces live in `frontend/lib/types.ts`; all fetch wrappers live in `frontend/lib/api.ts` (server fetches route through `API_URL` → Cloudflare Edge Shield; public client/MCP/SSE links use `NEXT_PUBLIC_API_URL`).
- **Pure Static ISR by default:** Public routes (`/`, `/track-record`, `/verify`, `/briefing`, `/briefing/[region]`, `/corrections`, `/methodology`, `/sources`) must never opt into dynamic SSR via `searchParams` props; read URL query params inside client island components so Vercel CDN caches full HTML.
- **Design & Typography System:** Self-hosted **Satoshi Variable** (`300..900` normal + italic via `next/font/local` in `frontend/app/layout.tsx`) for display and UI text, paired with **`IBM Plex Mono`** for tabular telemetry. Use semantic CSS variables (`var(--foreground)`, `var(--surface)`, `var(--verified-teal)`, `var(--wire-red)`) — never hardcode theme hex colors or add heavy third-party charting libraries when archival pure SVG suffices.
- **Never prefix server secrets with `NEXT_PUBLIC_`:** `INTERNAL_API_TOKEN` and `REVALIDATE_SECRET` must stay strictly server-side.

### Rust (`rust/ultranews-proof`) & Go (`go/wirectl`, `go/ingestd`) & Cloudflare Workers (`workers/*`)
- **Rust:** Crate-wide `#![forbid(unsafe_code)]`; must pass `cargo test` and `cargo clippy --all-targets -- -D warnings` with 0 warnings; Ed25519 verification must use `verify_strict`.
- **Go:** `go/wirectl` maintains zero external module dependencies (`go.mod` stdlib only); `go/ingestd` uses `pgx/v5` + Go stdlib for 32x HTTP/2 feed ingestion and single-query `unnest` bulk writes. Both must pass `go vet ./...` and `go test -race ./...`; all outbound fetches must enforce socket-level `net.Dialer.Control` SSRF validation.
- **Cloudflare Workers:** Must pass `node workers/edge-shield/test/verify.mjs` (cross-language receipt conformance) and `node workers/cron-dispatcher/test/dispatcher.mjs` (dispatch cadence + HTTP 503 degraded-health drain detection); always keep SSE (`/api/v1/stream`), `/api/v1/ask`, `/api/v1/verify`, `POST /api/v1/mcp`, `/webhooks/websub`, and `/api/v1/admin/*` zero-buffer passthrough (`BYPASS`).

### Comments
- Comment **why**, never *what*. Put mathematical derivations and system invariants in [`docs/ARCHITECTURE.md`](ARCHITECTURE.md).

---

## 2. Data Integrity & Single Source of Truth

| Domain | Authoritative Location | Invariant |
| :--- | :--- | :--- |
| **Source Registry (261 feeds)** | `backend/core/source_registry.py` (`SOURCES`, `SOURCE_METADATA_BY_DOMAIN`) | Single source of truth for `publisher_domain`, `parent_organization`, `region`, `source_role`, `language`, `feed_protocol`, `poll_tier`, `skip_deep_fetch` across 221 domains, 220 parent orgs, 64 jurisdictions, and 19 languages. Synced automatically via `CorpusState` fingerprint (`source_registry_hash`). |
| **Topic Taxonomy (9 topics)** | `backend/core/topics.py` (`TOPICS`) | Mirrored in `frontend/lib/types.ts` (`CATEGORY_MAP`); tested against drift. Uses asymmetric `embed_query` prototypes (`TOPIC_DISTINCTIVENESS_MIN = 0.043`). |
| **Event Resolution** | `backend/core/batch_clustering.py` + `core/clustering.py` + `core/embeddings.py` + `core/event_verifier.py` + `core/reconciliation.py` | Precision is non-negotiable (`>= 0.95`, `0%` FMR on CI). Never lower `GRAY_ZONE_FLOOR` to chase recall at the cost of false merges. Keep `MultilingualE5Embedder` on native SentencePiece (`~274 MB` RSS) rather than HF JSON tokenizer (`491 MB`). |
| **Cascade Lineage** | `backend/core/cascade.py` + `core/syndication.py` | Explicit attribution overrides RSS clock skew; quotes stripped before 5-gram shingling. |
| **Subjective Logic Epistemics** | `backend/core/services/epistemics.py` (mirrored in `rust/ultranews-proof/src/epistemics.rs`) | Idempotent ABF within origin groups; order-invariant CBF across groups; exact Dempster `K` without `1 - K` division; single non-primary cap `b <= 0.55`. |
| **Framing & Omission JSD** | `backend/core/services/framing.py` | Universal comparison strictly on `headline + 80 words`; deep-body subset `>= 200` words (`not_comparable` guard). |
| **Crypto Receipts** | `backend/core/services/crypto_receipt.py` (mirrored across TS, Rust, Go, Edge Worker) | Any change to leaf schema or JCS canonicalization MUST preserve 5-runtime byte parity and `max_delta: 0.0` Rust epistemic audit. |
| **Corroboration Lifecycle & Track Record** | `backend/core/lifecycle.py` + `core/services/track_record.py` | Monotonic `StoryStatusEvent` IDs; `Corroborated` tier gated on `(orig >= 3 or eff >= 2.6) and K < 0.35`. |
| **MCP `5.1.0` Surface** | `backend/core/mcp.py` + `backend/api/mcp_http.py` | Strictly read-only, `additionalProperties: false`, JSON-RPC `-32602` validation; keep `server.json`, `smithery.yaml`, and `MCP_DIRECTORY_SUBMISSIONS.md` synced on version bumps. |
| **Sanitization & SSRF** | `backend/core/services/scraper.py` (`nh3`, `4 MiB` cap) + `core/url_safety.py` + `go/ingestd/internal/ssrf/` | Security boundary — never bypass `is_safe_outbound_url`, socket-level SSRF dialers, or `nh3` sanitization. |

---

## 3. Git & PR Conventions

- **Conventional Commits:** `feat(scope): ...`, `fix(scope): ...`, `docs(scope): ...`, `refactor(scope): ...`, `chore(scope): ...`.
- **Branches:** `main` is always deployable (triggers GitHub CI, Vercel production deploy, and Koyeb deploy). Use `feat/*` or `fix/*` for PRs.
- **Never commit:** `.env`, private Ed25519 keys, `celerybeat-schedule`, `node_modules/`, `.next/`, `target/`, `__pycache__/`, or token files.

---

## 4. Testing & Quality Gates

Every PR targeting `main` must pass [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) plus polyglot verification when touching verifiers, SDKs, `ingestd`, or Edge Workers:

1. **Zero-Network Pytest Suite (`572` tests):** `backend/conftest.py` blocks all non-loopback outbound sockets via an autouse fixture. Always prefetch `Xenova/multilingual-e5-small` (`onnx/model_quantized.onnx` + `sentencepiece.bpe.model`) before running `python -m pytest -q --create-db`. Never pass `--nomigrations`.
2. **Migration Hygiene:** `python manage.py makemigrations --check --dry-run` must report no pending model changes.
3. **Clustering Benchmark Gate:** `python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.88 --fail-under-bcubed-f1 0.90`.
4. **Editorial & Security Launch Gate:** `python manage.py run_evals --strict` (`13/13` scenarios, `0.0%` false corroboration rate).
5. **Frontend Build Gate:** `npx tsc --noEmit && npm run lint && npm run build`.
6. **Polyglot Conformance:**
   - Rust: `cargo test && cargo clippy --all-targets -- -D warnings`
   - Go (`wirectl` & `ingestd`): `go vet ./... && go test -race ./...`
   - Cloudflare Workers: `node workers/edge-shield/test/verify.mjs && node workers/cron-dispatcher/test/dispatcher.mjs`
   - TypeScript SDK: `npx --prefix frontend tsc --noEmit -p sdk/typescript/tsconfig.json`

---

## 5. Production Deployment & Verification Protocol

Active zero-cost production stack: **Vercel** (Next.js 16 frontend) → **Cloudflare Workers + R2** (`ultra-news-edge`, `ultra-news-audio`, `ultra-news-cron`) → **Koyeb `fra`** (Django Ninja API, 512 MB RAM) → **Neon Postgres 16 + `pgvector`** (`eu-central-1` Frankfurt, 512 MB cap) + **GitHub Actions** (`ingest.yml` fast 10m Go `ingestd` + batch cluster, `pipeline.yml` hourly `:17` full forensics/synthesis/audio, `maintenance.yml` daily `04:17 UTC`).

### Deploy & Post-Deploy Checklist
1. Merge/push green CI commit to `main` (Vercel and Koyeb auto-deploy; Cloudflare Workers deploy via `npx wrangler deploy --config workers/<worker>/wrangler.jsonc` when `workers/` changes).
2. Verify each tier:
   ```bash
   # Liveness & readiness
   curl -fsS https://ultra-news-emc.koyeb.app/api/v1/health/live
   curl -fsS https://ultra-news-emc.koyeb.app/api/v1/health | jq '{status, db, pending_clustering, sources_failing}'
   curl -fsS https://ultra-news-emc.koyeb.app/api/v1/sources | jq length  # 261

   # Edge Shield cache HIT + <1ms edge receipt verify + Cron Dispatcher health
   curl -fsSI "https://ultra-news-edge.emma-moghalu.workers.dev/api/v1/stories?limit=5" | grep -i x-ultranews-edge-cache
   curl -fsS "https://ultra-news-cron.emma-moghalu.workers.dev/health" | jq .

   # Remote MCP 5.1.0 discovery (17 tools, 5 resources, 6 templates, 5 prompts)
   curl -fsS https://ultra-news-emc.koyeb.app/api/v1/mcp | jq '{version, tools: (.tools|length), resources: (.resources|length), templates: (.resourceTemplates|length)}'

   # Public eval scorecard (13/13)
   curl -fsS https://ultra-news-emc.koyeb.app/api/v1/methodology/evals | jq '{passed, total, all_passed}'
   ```
3. Verify zero-JS SSR (`User-Agent: Grok/1.0`) on `/` and `/track-record`, plus `Accept: text/markdown` on `/briefing.md`.

### Rollback
- **Vercel:** Instant rollback to any prior `READY` deployment via Vercel dashboard or CLI.
- **Koyeb:** Instant rollback to the previous `HEALTHY` deployment.
- **Cloudflare Workers:** Roll back via `wrangler rollback` (ensure Cloudflare account is `Emma.moghalu@gmail.com`).
- **Database:** Migrations are forward-only; never write destructive schema drops without a two-phase deploy.

---

## 6. Calibrated Constants & Failure-Handling Rules

- **Never hand-tune calibrated constants** (`EMBEDDING_MATCH_THRESHOLD`, `GRAY_ZONE_FLOOR`, `TOPIC_DISTINCTIVENESS_MIN`) without re-running `calibrate_threshold`, `calibrate_topics`, or `eval_clustering` and keeping CI gates green.
- **Degrade, never dead-end:** Keyless LLM mode (`LLM_PROVIDER=none`), local Kokoro-82M TTS failover, and R2 `STALE-R2-FALLBACK` cold-failover snapshots must always remain functional.
- **Never blame publishers for database errors:** `core/storage.is_database_error()` isolates Postgres quota/connection errors from `Source.FAILURE_THRESHOLD` circuit breakers.
- **Low-cardinality metrics only:** Never attach raw story slugs or URLs to Prometheus labels.
