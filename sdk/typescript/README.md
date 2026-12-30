# `@ultranews/sdk` — Zero-Dependency TypeScript SDK

Official zero-runtime-dependency TypeScript/JavaScript client for **Ultra News V7**: corroborated multi-source news dossiers, Hierarchical Subjective Logic epistemics `(b, d, u, K)`, MCP 5.1.0 Streamable HTTP JSON-RPC, `Last-Event-ID` SSE status transitions, Standard Webhooks HMAC verification, and offline Ed25519 + RFC 9162 Merkle cryptographic receipt auditing.

Runs identically on **Node.js 18+**, **Bun**, **Deno**, **Cloudflare Workers**, **Vercel Edge**, and **modern browsers** using standard `fetch`, `ReadableStream`, and WebCrypto (`crypto.subtle`).

## Quick Start

```ts
import {
  UltraNewsClient,
  verifyReceiptOffline,
  verifyWebhookSignature,
} from '@ultranews/sdk';

const client = new UltraNewsClient({
  baseUrl: 'https://ultra-news-emc.koyeb.app',
});

// 1. Fetch today's corroborated Wire Room Briefing
const briefing = await client.getBriefing({ region: 'global', limit: 7 });
for (const item of briefing.items) {
  console.log(`[${item.independent_count} desks] ${item.title} (${item.slug})`);
}

// 2. Pull a full story dossier + inspect Subjective Logic epistemics (b, d, u, K)
const dossier = await client.getStory(briefing.items[0].slug);
if (dossier.epistemic) {
  const { belief, disbelief, uncertainty, conflict_k, label } = dossier.epistemic;
  console.log({ belief, disbelief, uncertainty, conflict_k, label });
}

// 3. Verify the story's Ed25519 + RFC 9162 Merkle receipt 100% offline
const [receipt, jwks] = await Promise.all([
  client.getStoryReceipt(dossier.slug),
  client.getIssuerJwks(),
]);
const audit = await verifyReceiptOffline(receipt, jwks);
console.log('Offline cryptographic proof valid:', audit.valid, audit.computedProofHash);
```

## Surface Overview

### REST v1 Methods
- `client.getBriefing({ region, topic, hours, limit })`
- `client.listStories({ minSources, category, sort, q, cursor, limit })`
- `client.getStory(slug)` — complete dossier (`epistemic`, `cascade`, `framing_matrix`, `claims`, `articles`)
- `client.getStoryTrajectory(slug)` — chronological `StoryStatusEvent` milestones & confirmation lag
- `client.getStoryReceipt(slug)` — signed `ultranews-receipt-v1` cryptographic bundle
- `client.getStoryMarkdown(slug)` — citation-ready Markdown via `Accept: text/markdown` (~80% fewer tokens)
- `client.verifyClaim(claim, { limit })` — atomic claim decomposition & corroboration check
- `client.getTrackRecord({ days, region, minSample })` — rolling corroboration funnel & publisher break-first ledger
- `client.getSourceProfile(domain)` — publisher ownership, corroboration history & feed health
- `client.getIssuerJwks()` — active & retired Ed25519 OKP keys (`/.well-known/ultranews-issuer.json`)

### MCP 5.1.0 JSON-RPC 2.0 (`/api/v1/mcp` — 17 tools, 5 static resources, 6 templates, 5 prompts)
- `client.mcpInitialize()` (negotiates `2026-07-28`, `2025-11-25`, `2025-03-26`, `2024-11-05`)
- `client.mcpListTools()`
- `client.mcpCallTool(name, args)` — returns `{ content, structuredContent, isError }`
- `client.mcpReadResource(uri)` — reads `ultranews://briefing/latest`, `ultranews://stories/{slug}/dossier`, `ultranews://story/{slug}/receipt`, etc.

### Live SSE Transition Stream (`/api/v1/stream`)
```ts
const ac = new AbortController();
for await (const ev of client.streamEvents({
  minSources: 3,
  eventType: ['corroborated', 'dispute_detected'],
  signal: ac.signal,
})) {
  console.log(ev.lastEventId, ev.event, ev.data);
}
```
Automatically tracks `Last-Event-ID` and reconnects seamlessly across 300-second `max_lifetime` rotations.

### Standard Webhooks + `X-UltraNews-Signature` Verification
```ts
const ok = await verifyWebhookSignature(rawBodyBytes, request.headers, process.env.ALERT_WEBHOOK_SECRET!, 300);
if (!ok) {
  return new Response('Invalid signature', { status: 401 });
}
```

### Edge Caching & Runnable Examples
- Point `baseUrl` at `https://ultra-news-edge.emma-moghalu.workers.dev` for Cloudflare 300+ PoP SWR-cached reads and `<1 ms` edge verification, or `https://ultra-news-emc.koyeb.app` for direct origin access.
- See [`examples/vercel-ai-sdk-agent.ts`](../../examples/vercel-ai-sdk-agent.ts) and [`examples/webhook-receiver.ts`](../../examples/webhook-receiver.ts) for complete runnable recipes.
