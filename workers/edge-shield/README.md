# Ultra News — Cloudflare Edge Shield Worker (`ultra-news-edge`)

Global edge caching, zero-egress R2 cold-failover snapshot shield, and sub-millisecond edge cryptographic verification sitting in front of Ultra News's Frankfurt Koyeb API + Neon Postgres stack.

- **Live Endpoint:** `https://ultra-news-edge.emma-moghalu.workers.dev`
- **Backing Origin:** `https://ultra-news-emc.koyeb.app`
- **R2 Snapshot Bucket:** `ultra-news-audio` (`edge-snapshots/` prefix, 10-minute cron refresh)

## Request Routing Architecture

```mermaid
flowchart LR
    REQ["Incoming Client / Vercel ISR Request"] --> EDGE["Cloudflare Edge Shield (300+ PoPs)"]
    EDGE -->|"POST /api/v1/receipts/verify"| VER["Edge WebCrypto Ed25519 + RFC 9162 Verify (<1 ms, 0 DB hits)"]
    EDGE -->|"/stream, /ask, /verify, POST /mcp, /admin/*"| BYP["Zero-Buffer Origin Passthrough (X-UltraNews-Edge-Cache: BYPASS)"]
    EDGE -->|"Public GET Routes (Vary: Accept)"| CACHE{"Cloudflare caches.default SWR Hit?"}
    CACHE -->|"HIT"| HIT["Serve Edge Cache (X-UltraNews-Edge-Cache: HIT)"]
    CACHE -->|"MISS"| ORIG["Fetch Koyeb Origin (Forwards X-Internal-Token)"]
    ORIG -->|"200 OK"| FILL["Return Response + ctx.waitUntil Save R2 Snapshot"]
    ORIG -->|"Timeout / 402 / 5xx"| R2["Serve R2 Snapshot (X-UltraNews-Edge-Cache: STALE-R2-FALLBACK)"]
```

## Capabilities

1. **`>90%` Origin & Neon Egress Shield:** Caches public read routes (`/api/v1/stories*`, `/api/v1/topics`, `/api/v1/briefing*`, `/api/v1/track-record`, `/api/v1/sources*`, `/api/v1/corrections`, `/api/v1/methodology*`, `/api/v1/.well-known/*`, `/api/v1/feeds/*`) across Cloudflare's 300+ PoPs (`caches.default`, `Vary: Accept`) with route-calibrated TTLs (`60s`–`3600s`). Forwards `X-Internal-Token` on cache MISS so Next.js ISR builds stay exempt from per-IP read throttling.
2. **Zero-Downtime R2 Cold Failover:** Every 10 minutes (`*/10 * * * *`) and on background fills via `ctx.waitUntil`, five canonical snapshots (`stories-frontpage.json`, `briefing-global.json`, `track-record-30d.json`, `sources.json`, `issuer-jwks.json`, each capped at `2 MiB`) are saved under `edge-snapshots/` in Cloudflare R2. If Koyeb cold-starts or Neon returns `402`/`5xx`/timeout, the Worker transparently serves `X-UltraNews-Edge-Cache: STALE-R2-FALLBACK`.
3. **Sub-Millisecond Edge Ed25519 Verification:** `POST /api/v1/receipts/verify` validates `ultranews-receipt-v1` RFC 8785 JCS + RFC 9162 Merkle trees + Ed25519 signatures directly at Cloudflare's edge using WebCrypto against edge-cached JWKS (`X-UltraNews-Edge-Cache: EDGE-VERIFIED`) — zero origin or DB traffic.
4. **Zero-Buffer Passthrough & Full CORS:** `/api/v1/stream` (SSE), `POST /api/v1/mcp`, `/api/v1/ask`, `/api/v1/verify`, and `/api/v1/admin/*` stream straight through untouched, with CORS allowing `X-Admin-Key`, `MCP-Protocol-Version`, and `Mcp-Session-Id`.

## Wiring With Vercel Next.js 16

Set Vercel's server-only `API_URL` environment variable to `https://ultra-news-edge.emma-moghalu.workers.dev` while keeping `NEXT_PUBLIC_API_URL=https://ultra-news-emc.koyeb.app`. All Next.js build, SSR, ISR, Markdown, and OG card fetches flow through Edge Shield, holding Neon monthly data transfer below `1%` of its 5 GB cap.

## Testing & Deployment

```bash
# Run cross-language Python -> Edge Shield verification tests
node workers/edge-shield/test/verify.mjs

# Deploy to Cloudflare Workers
npx wrangler deploy --config workers/edge-shield/wrangler.jsonc
```
