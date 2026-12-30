# Ultra News — Cloudflare Edge Shield Worker (`ultra-news-edge`)

Global edge caching, R2 cold-failover snapshot shield, and sub-millisecond edge cryptographic verification sitting in front of Ultra News's Koyeb API + Neon Postgres stack.

## What It Solves

1. **>90% Origin & Neon Egress Shield:** Caches public read routes (`/api/v1/stories*`, `/api/v1/briefing*`, `/api/v1/track-record`, `/api/v1/sources*`, `/api/v1/.well-known/*`, `/api/v1/feeds/*`) at Cloudflare's 300+ edge PoPs (`caches.default`, `Vary: Accept`) with route-calibrated TTLs (`60s`–`3600s`).
2. **Zero-Downtime R2 Cold Failover:** Every 10 minutes (and on background cache fills via `ctx.waitUntil`), canonical hot snapshots are saved under `edge-snapshots/` in Cloudflare R2 (zero egress fees). If Koyeb restarts or Neon returns `402`/`5xx`/timeout, the Worker transparently serves the last-known-good R2 snapshot with `X-UltraNews-Edge-Cache: STALE-R2-FALLBACK`.
3. **Sub-Millisecond Edge Ed25519 Verification:** `POST /api/v1/receipts/verify` validates `ultranews-receipt-v1` RFC 9162 Merkle trees + Ed25519 signatures directly at Cloudflare's edge using WebCrypto against edge-cached JWKS — zero origin/DB roundtrips.
4. **Zero-Buffer Passthrough:** `/api/v1/stream` (SSE), `POST /api/v1/mcp`, `/api/v1/ask`, `/api/v1/verify`, and `/api/v1/admin/*` stream straight through untouched.

## Testing & Deployment

```bash
# Run cross-language Python -> Edge Shield verification tests
node workers/edge-shield/test/verify.mjs

# Deploy to Cloudflare Workers
npx wrangler deploy --config workers/edge-shield/wrangler.jsonc
```
