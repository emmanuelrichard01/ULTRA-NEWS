/**
 * webhook-receiver.ts — Standard Webhooks + `X-UltraNews-Signature` Receiver Recipe
 *
 * Verifies inbound Ultra News watchlist & corroboration alerts using:
 *   - Constant-time HMAC-SHA256 verification (`verifyWebhookSignature`) over the
 *     exact raw request bytes (never re-serializing JSON before HMAC!).
 *   - 300-second replay window enforcement (`webhook-timestamp` / `X-UltraNews-Timestamp`).
 *   - Bounded in-memory idempotency guard over `webhook-id` preventing duplicate
 *     processing of retries within the active replay window.
 *
 * Drop-in compatible with:
 *   - Next.js App Router (`export const POST = createUltraNewsWebhookHandler(...)`)
 *   - Cloudflare Workers / Vercel Edge / Bun.serve / Deno.serve (`Request -> Promise<Response>`)
 *
 * Standalone self-test (zero npm installs required on Node 22+):
 *   node examples/webhook-receiver.ts --self-test
 */

import {
  signWebhookPayload,
  verifyWebhookSignature,
} from '../sdk/typescript/src/index.ts';

export interface UltraNewsWebhookAlertPayload {
  event: 'ultranews.watchlist.alert' | string;
  rule: string;
  trigger_reasons?: string[];
  story: {
    slug: string;
    url: string;
    title: string;
    status: string;
    independent_count: number;
    original_reporting_count: number;
    wire_reprints: number;
    lead?: string;
    belief?: number;
    conflict_k?: number;
    proof_hash?: string;
    first_seen_at: string;
    last_updated_at: string;
  };
}

export interface WebhookReceiverConfig {
  /** Shared webhook secret (`whsec_<base64>` or raw UTF-8 secret from `ALERT_WEBHOOK_SECRET`). */
  secret: string;
  /** Maximum allowed timestamp skew in seconds (default: 300 = 5 minutes). */
  maxAgeSeconds?: number;
  /** Maximum raw request body bytes accepted before rejecting with HTTP 413 (default: 262_144). */
  maxBodyBytes?: number;
  /** Callback invoked at most once per unique verified `webhook-id`. */
  onAlert: (
    payload: UltraNewsWebhookAlertPayload,
    meta: { webhookId: string | null; eventHeader: string | null }
  ) => Promise<void> | void;
}

/**
 * Bounded TTL cache tracking recently processed `webhook-id` values inside the
 * replay window so upstream retries are acknowledged idempotently without double-firing.
 */
class ReplayIdempotencyRing {
  private readonly seen = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = 2_048) {
    this.maxEntries = maxEntries;
  }

  hasOrRecord(webhookId: string, nowSeconds: number, ttlSeconds: number): boolean {
    for (const [id, expiresAt] of this.seen) {
      if (expiresAt < nowSeconds) {
        this.seen.delete(id);
      } else {
        // Map preserves insertion order; stop scanning once entries are still fresh.
        break;
      }
    }
    if (this.seen.has(webhookId)) {
      return true;
    }
    if (this.seen.size >= this.maxEntries) {
      const oldestKey = this.seen.keys().next().value;
      if (oldestKey !== undefined) {
        this.seen.delete(oldestKey);
      }
    }
    this.seen.set(webhookId, nowSeconds + ttlSeconds);
    return false;
  }
}

/**
 * Build a Web-Standard `(request: Request) => Promise<Response>` webhook endpoint
 * verifying Standard Webhooks + `X-UltraNews-Signature` with replay protection.
 */
export function createUltraNewsWebhookHandler(config: WebhookReceiverConfig) {
  const maxAgeSeconds = config.maxAgeSeconds ?? 300;
  const maxBodyBytes = config.maxBodyBytes ?? 256 * 1024;
  const idempotency = new ReplayIdempotencyRing();

  return async function handleWebhook(
    request: Request,
    nowSecondsOverride?: number
  ): Promise<Response> {
    if (request.method !== 'POST') {
      return Response.json(
        { ok: false, error: 'Method not allowed; expected POST.' },
        { status: 405, headers: { Allow: 'POST' } }
      );
    }

    const rawBuffer = await request.arrayBuffer();
    if (rawBuffer.byteLength === 0 || rawBuffer.byteLength > maxBodyBytes) {
      return Response.json(
        { ok: false, error: 'Payload empty or exceeds maximum permitted size.' },
        { status: rawBuffer.byteLength === 0 ? 400 : 413 }
      );
    }

    const rawBytes = new Uint8Array(rawBuffer);
    const verified = await verifyWebhookSignature(
      rawBytes,
      request.headers,
      config.secret,
      maxAgeSeconds,
      nowSecondsOverride !== undefined ? { nowSeconds: nowSecondsOverride } : {}
    );

    if (!verified) {
      return Response.json(
        { ok: false, error: 'Invalid or expired webhook HMAC signature.' },
        { status: 401 }
      );
    }

    const nowSec = nowSecondsOverride ?? Math.floor(Date.now() / 1000);
    const webhookId = request.headers.get('webhook-id');
    if (webhookId && idempotency.hasOrRecord(webhookId, nowSec, maxAgeSeconds)) {
      return Response.json({ ok: true, duplicate: true, webhook_id: webhookId }, { status: 200 });
    }

    let payload: UltraNewsWebhookAlertPayload;
    try {
      payload = JSON.parse(new TextDecoder().decode(rawBytes)) as UltraNewsWebhookAlertPayload;
    } catch {
      return Response.json({ ok: false, error: 'Invalid UTF-8 JSON body.' }, { status: 400 });
    }

    await config.onAlert(payload, {
      webhookId,
      eventHeader: request.headers.get('x-ultranews-event'),
    });

    return Response.json({ ok: true, duplicate: false, webhook_id: webhookId }, { status: 200 });
  };
}

// ============================================================================
// Built-in Self-Test (`node examples/webhook-receiver.ts --self-test`)
// ============================================================================

async function runSelfTest(): Promise<void> {
  const secret = 'whsec_dWx0cmFuZXdzLXN0YW5kYXJkLXdlYmhvb2tzLXNlbGZ0ZXN0LWs=';
  const receivedSlugs: string[] = [];

  const handler = createUltraNewsWebhookHandler({
    secret,
    maxAgeSeconds: 300,
    onAlert: (alert) => {
      receivedSlugs.push(alert.story.slug);
    },
  });

  const sampleBody = JSON.stringify({
    event: 'ultranews.watchlist.alert',
    rule: 'Global Central Banks',
    trigger_reasons: ['Corroborated by 3 independent original origins (4 total publishers)'],
    story: {
      slug: 'cbn-monetary-policy-corroborated',
      url: 'https://ultra-news.vercel.app/story/cbn-monetary-policy-corroborated',
      title: 'Central bank announces updated liquidity corridor',
      status: 'corroborated',
      independent_count: 4,
      original_reporting_count: 3,
      wire_reprints: 1,
      first_seen_at: '2026-12-29T18:00:00Z',
      last_updated_at: '2026-12-29T18:22:00Z',
    },
  });

  const fixedNow = 1_798_570_000;
  const headers = await signWebhookPayload(sampleBody, secret, {
    webhookId: 'msg_7f9c12ab34ef9012aa112233',
    timestamp: fixedNow,
  });

  // 1. Valid signed delivery succeeds (200).
  const okRes = await handler(
    new Request('https://agent.example.com/webhooks/ultranews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: sampleBody,
    }),
    fixedNow + 12
  );
  if (okRes.status !== 200 || receivedSlugs.length !== 1) {
    throw new Error(`Expected 200 OK on authentic webhook, got ${okRes.status}`);
  }

  // 2. Duplicate delivery with same `webhook-id` inside window is deduplicated (200 duplicate=true).
  const dupRes = await handler(
    new Request('https://agent.example.com/webhooks/ultranews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: sampleBody,
    }),
    fixedNow + 15
  );
  const dupJson = (await dupRes.json()) as { duplicate?: boolean };
  if (dupRes.status !== 200 || !dupJson.duplicate || receivedSlugs.length !== 1) {
    throw new Error('Expected duplicate webhook-id to be idempotently skipped');
  }

  // 3. Tampered payload body rejected (401).
  const tamperedRes = await handler(
    new Request('https://agent.example.com/webhooks/ultranews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: sampleBody.replace('corroborated', 'tampered'),
    }),
    fixedNow + 15
  );
  if (tamperedRes.status !== 401) {
    throw new Error(`Expected 401 on tampered body, got ${tamperedRes.status}`);
  }

  // 4. Stale replay timestamp (+601s > 300s maxAgeSeconds) rejected (401).
  const replayHeaders = await signWebhookPayload(sampleBody, secret, {
    webhookId: 'msg_old_replay_attempt_999',
    timestamp: fixedNow - 601,
  });
  const expiredRes = await handler(
    new Request('https://agent.example.com/webhooks/ultranews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...replayHeaders },
      body: sampleBody,
    }),
    fixedNow
  );
  if (expiredRes.status !== 401) {
    throw new Error(`Expected 401 on expired replay timestamp, got ${expiredRes.status}`);
  }

  console.log(
    '[PASS] Standard Webhooks + X-UltraNews-Signature verified (authentic=200, idempotent-dup=200, tampered=401, replay-expired=401).'
  );
}

const proc = (globalThis as unknown as { process?: { argv?: string[] } }).process;
if (proc?.argv?.includes('--self-test')) {
  runSelfTest().catch((err) => {
    console.error(err);
    throw err;
  });
}
