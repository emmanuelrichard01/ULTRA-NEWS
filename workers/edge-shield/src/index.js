/**
 * Ultra News — Global Edge Shield, SWR Cache, R2 Cold-Failover & Edge Receipt Verifier
 *
 * Production architecture:
 *   1. Caches public read API routes at Cloudflare's edge (caches.default + Vary: Accept)
 *      with per-route TTLs, slashing origin + Neon Postgres public egress by >90%.
 *   2. Persists canonical hot snapshots (frontpage, briefing, track-record, sources, JWKS)
 *      in Cloudflare R2 (`edge-snapshots/`) via cron and background `ctx.waitUntil` writes.
 *      If Koyeb cold-starts or Neon ever returns 402/5xx/timeout, the Worker transparently
 *      serves the last-known-good R2 snapshot (`X-UltraNews-Edge-Cache: STALE-R2-FALLBACK`).
 *   3. Verifies `ultranews-receipt-v1` cryptographic bundles (`POST /api/v1/receipts/verify`)
 *      directly at Cloudflare's 300+ edge PoPs in <1ms using WebCrypto SHA-256 + Ed25519
 *      against edge-cached issuer JWKS (zero origin/DB roundtrips).
 *   4. Streams SSE (`/api/v1/stream`), MCP (`/api/v1/mcp`), Ask AI, Verify, and Admin routes
 *      directly through without response buffering.
 */

const SNAPSHOT_PREFIX = "edge-snapshots/";
const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024; // 2 MB cap per cached JSON snapshot
const ORIGIN_TIMEOUT_MS = 10_000;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Last-Event-ID, Mcp-Protocol-Version, Mcp-Session-Id, X-Admin-Key, X-Internal-Token",
  "Access-Control-Expose-Headers":
    "X-UltraNews-Edge-Cache, X-UltraNews-Origin-Status, ETag, Cache-Control",
};

/**
 * Canonical high-traffic routes backed by R2 cold-failover snapshots.
 */
const CANONICAL_R2_ROUTES = [
  { path: "/api/v1/stories?limit=30", key: "stories-frontpage.json", ttl: 60 },
  { path: "/api/v1/briefing", key: "briefing-global.json", ttl: 120 },
  { path: "/api/v1/track-record?days=30&region=global&min_sample=5", key: "track-record-30d.json", ttl: 300 },
  { path: "/api/v1/sources", key: "sources.json", ttl: 300 },
  { path: "/api/v1/.well-known/ultranews-issuer.json", key: "issuer-jwks.json", ttl: 3600 },
];

/**
 * Resolve edge cache TTL (seconds) and optional R2 fallback key for a GET request.
 * Returns null for routes that must bypass edge caching (SSE, admin, mutations).
 */
export function resolveCachePolicy(url) {
  const path = url.pathname;
  if (
    path.startsWith("/api/v1/stream") ||
    path.startsWith("/api/v1/admin") ||
    path.startsWith("/api/v1/health") ||
    path.startsWith("/api/v1/tts") ||
    path.startsWith("/api/v1/ask")
  ) {
    return null;
  }

  if (
    path === "/api/v1/.well-known/ultranews-issuer.json" ||
    path === "/api/v1/receipts/public-key"
  ) {
    return { ttl: 3600, swr: 86400, r2Key: "issuer-jwks.json" };
  }
  if (
    path === "/api/v1/.well-known/mcp/server-card.json" ||
    path === "/api/v1/.well-known/api-catalog" ||
    path === "/api/v1/mcp"
  ) {
    return { ttl: 600, swr: 3600, r2Key: null };
  }
  if (path === "/api/v1/track-record") {
    const days = url.searchParams.get("days") || "30";
    const region = url.searchParams.get("region") || "global";
    const minSample = url.searchParams.get("min_sample") || "5";
    const r2Key =
      days === "30" && region === "global" && minSample === "5"
        ? "track-record-30d.json"
        : null;
    return { ttl: 300, swr: 1800, r2Key };
  }
  if (path === "/api/v1/sources" && !url.search) {
    return { ttl: 300, swr: 1800, r2Key: "sources.json" };
  }
  if (
    path.startsWith("/api/v1/sources/") ||
    path.startsWith("/api/v1/methodology")
  ) {
    return { ttl: 300, swr: 1800, r2Key: null };
  }
  if (path === "/api/v1/briefing" && !url.search) {
    return { ttl: 120, swr: 900, r2Key: "briefing-global.json" };
  }
  if (path === "/api/v1/stories" && (url.search === "" || url.search === "?limit=30")) {
    return { ttl: 60, swr: 600, r2Key: "stories-frontpage.json" };
  }
  if (
    path.startsWith("/api/v1/stories") ||
    path.startsWith("/api/v1/briefing") ||
    path.startsWith("/api/v1/storylines") ||
    path.startsWith("/api/v1/topics") ||
    path.startsWith("/api/v1/corrections") ||
    path.startsWith("/api/v1/feeds/") ||
    path.startsWith("/api/v1/news")
  ) {
    return { ttl: 60, swr: 300, r2Key: null };
  }
  return null;
}

// ---------------------------------------------------------------------------
// RFC 8785 JCS + RFC 9162 Merkle + WebCrypto Ed25519 (ultranews-receipt-v1)
// Exact 4-language byte parity with Python, TypeScript, Rust, and Go
// ---------------------------------------------------------------------------

export function canonicalizeJson(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "null";
    if (Object.is(value, -0) || value === 0) return "0";
    if (Number.isInteger(value)) return String(value);
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const k of keys) {
      if (value[k] === undefined) continue;
      parts.push(`${JSON.stringify(k)}:${canonicalizeJson(value[k])}`);
    }
    return `{${parts.join(",")}}`;
  }
  return "null";
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function b64UrlToBytes(str) {
  if (typeof str !== "string" || !str || /[^A-Za-z0-9_-]/.test(str)) return null;
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

export async function computeLeafHash(leaf) {
  const canonical = canonicalizeJson({ kind: leaf.kind, id: leaf.id, data: leaf.data });
  const utf8 = new TextEncoder().encode(canonical);
  const prefixed = new Uint8Array(1 + utf8.length);
  prefixed[0] = 0x00;
  prefixed.set(utf8, 1);
  return bytesToHex(await sha256(prefixed));
}

async function merkleHashRange(leafBytesList) {
  const n = leafBytesList.length;
  if (n === 0) return sha256(new Uint8Array(0));
  if (n === 1) return leafBytesList[0];
  let k = 1;
  while (k * 2 < n) k *= 2;
  const [left, right] = await Promise.all([
    merkleHashRange(leafBytesList.slice(0, k)),
    merkleHashRange(leafBytesList.slice(k)),
  ]);
  const combined = new Uint8Array(1 + left.length + right.length);
  combined[0] = 0x01;
  combined.set(left, 1);
  combined.set(right, 1 + left.length);
  return sha256(combined);
}

export async function computeMerkleRoot(leafHashesHex) {
  const byteList = [];
  for (const h of leafHashesHex) {
    const b = hexToBytes(h);
    if (!b || b.length !== 32) return null;
    byteList.push(b);
  }
  return bytesToHex(await merkleHashRange(byteList));
}

export async function verifyReceiptAtEdge(receipt, jwks) {
  const errors = [];
  if (!receipt || typeof receipt !== "object") {
    return {
      valid: false,
      merkle_valid: false,
      proof_hash_valid: false,
      signature_valid: false,
      key_id: "",
      leaf_count: 0,
      verified_at_edge: true,
      errors: ["Receipt must be a JSON object"],
    };
  }

  if (receipt.schema_version !== "ultranews-receipt-v1") {
    errors.push(`Unsupported schema_version: ${String(receipt.schema_version)}`);
  }
  if (receipt.signature_algorithm !== "Ed25519") {
    errors.push(`Unsupported signature_algorithm: ${String(receipt.signature_algorithm)}`);
  }

  const leaves = Array.isArray(receipt.leaves) ? receipt.leaves : [];
  const computedLeafHashes = [];
  let leavesValid = true;
  for (let i = 0; i < leaves.length; i++) {
    const computed = await computeLeafHash(leaves[i]);
    computedLeafHashes.push(computed);
    if (computed !== leaves[i]?.leaf_hash) {
      leavesValid = false;
      errors.push(`Leaf ${i} hash mismatch`);
    }
  }

  const computedRoot = await computeMerkleRoot(computedLeafHashes);
  const merkleValid =
    leavesValid &&
    computedRoot !== null &&
    computedRoot === receipt.merkle_root &&
    computedRoot === receipt.payload?.merkle_root &&
    leaves.length === receipt.payload?.leaf_count;
  if (!merkleValid && leavesValid) {
    errors.push("Merkle root or leaf_count mismatch");
  }

  const canonicalPayloadBytes = new TextEncoder().encode(canonicalizeJson(receipt.payload ?? {}));
  const computedProofHash = bytesToHex(await sha256(canonicalPayloadBytes));
  const proofHashValid = computedProofHash === receipt.proof_hash;
  if (!proofHashValid) {
    errors.push("proof_hash does not match SHA-256(JCS(payload))");
  }

  // Pin verification key from issuer JWKS (never blindly trust embedded pubkey when JWKS is known).
  let pubKeyB64 = null;
  if (jwks && Array.isArray(jwks.keys)) {
    const matched = jwks.keys.find(
      (k) => k && k.kid === receipt.key_id && k.kty === "OKP" && k.crv === "Ed25519"
    );
    if (matched && typeof matched.x === "string") {
      pubKeyB64 = matched.x;
    } else {
      errors.push(`key_id ${String(receipt.key_id)} not found in issuer JWKS`);
    }
  } else if (typeof receipt.public_key === "string") {
    pubKeyB64 = receipt.public_key;
  }

  let signatureValid = false;
  if (pubKeyB64) {
    const rawPub = b64UrlToBytes(pubKeyB64);
    const rawSig = b64UrlToBytes(receipt.signature);
    if (!rawPub || rawPub.length !== 32) {
      errors.push("Invalid Ed25519 public key length");
    } else if (!rawSig || rawSig.length !== 64) {
      errors.push("Invalid Ed25519 signature length");
    } else {
      const expectedKid = bytesToHex(await sha256(rawPub)).slice(0, 16);
      if (expectedKid !== receipt.key_id) {
        errors.push("key_id does not match SHA-256(public_key)[:16]");
      } else {
        try {
          const cryptoKey = await crypto.subtle.importKey(
            "raw",
            rawPub,
            { name: "Ed25519" },
            false,
            ["verify"]
          );
          signatureValid = await crypto.subtle.verify(
            { name: "Ed25519" },
            cryptoKey,
            rawSig,
            canonicalPayloadBytes
          );
          if (!signatureValid) {
            errors.push("Ed25519 signature verification failed");
          }
        } catch (err) {
          errors.push(`Ed25519 runtime error: ${String(err)}`);
        }
      }
    }
  }

  return {
    valid: errors.length === 0 && merkleValid && proofHashValid && signatureValid,
    merkle_valid: merkleValid,
    proof_hash_valid: proofHashValid,
    signature_valid: signatureValid,
    key_id: String(receipt.key_id || ""),
    leaf_count: leaves.length,
    verified_at_edge: true,
    errors,
  };
}

// ---------------------------------------------------------------------------
// R2 Snapshot & Origin Fetch Helpers
// ---------------------------------------------------------------------------

async function fetchOrigin(originUrl, pathAndQuery, requestInit = {}) {
  const target = new URL(pathAndQuery, originUrl).toString();
  const headers = new Headers(requestInit.headers || {});
  headers.set("X-Forwarded-By", "ultra-news-edge");
  return fetch(target, {
    ...requestInit,
    headers,
    signal: AbortSignal.timeout(ORIGIN_TIMEOUT_MS),
  });
}

async function saveR2Snapshot(bucket, key, bodyBuffer, contentType) {
  if (!bucket || !key || bodyBuffer.byteLength > MAX_SNAPSHOT_BYTES) return;
  await bucket.put(`${SNAPSHOT_PREFIX}${key}`, bodyBuffer, {
    httpMetadata: {
      contentType: contentType || "application/json; charset=utf-8",
    },
    customMetadata: {
      capturedAt: new Date().toISOString(),
    },
  });
}

async function readR2Snapshot(bucket, key) {
  if (!bucket || !key) return null;
  const obj = await bucket.get(`${SNAPSHOT_PREFIX}${key}`);
  if (!obj) return null;
  const body = await obj.arrayBuffer();
  return {
    body,
    contentType: obj.httpMetadata?.contentType || "application/json; charset=utf-8",
    capturedAt: obj.customMetadata?.capturedAt || "",
  };
}

async function loadEdgeJwks(env) {
  const cached = await readR2Snapshot(env.SNAPSHOT_BUCKET, "issuer-jwks.json");
  if (cached) {
    try {
      return JSON.parse(new TextDecoder().decode(cached.body));
    } catch {
      // fall through to origin
    }
  }
  try {
    const res = await fetchOrigin(env.ORIGIN_URL, "/api/v1/.well-known/ultranews-issuer.json", {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const buf = await res.arrayBuffer();
      const parsed = JSON.parse(new TextDecoder().decode(buf));
      await saveR2Snapshot(env.SNAPSHOT_BUCKET, "issuer-jwks.json", buf, "application/json; charset=utf-8");
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function withCors(headers, extra = {}) {
  const out = new Headers(headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) out.set(k, v);
  for (const [k, v] of Object.entries(extra)) out.set(k, v);
  return out;
}

function jsonReply(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: withCors({ "Content-Type": "application/json; charset=utf-8" }, extraHeaders),
  });
}

async function verifyWebSubSignature(secret, rawBytes, sigHeader) {
  if (!secret) return true;
  if (!sigHeader || !sigHeader.startsWith("sha256=")) return false;
  const provided = hexToBytes(sigHeader.slice(7).trim());
  if (!provided || provided.length !== 32) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, rawBytes));
  return crypto.subtle.timingSafeEqual(provided, expected);
}

export async function handleWebSub(request, env) {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();

  // WebSub subscription verification handshake (W3C WebSub §5.3).
  if (method === "GET") {
    const mode = url.searchParams.get("hub.mode") || "";
    const challenge = url.searchParams.get("hub.challenge") || "";
    if ((mode === "subscribe" || mode === "unsubscribe") && challenge && challenge.length <= 256) {
      return new Response(challenge, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    return jsonReply({ error: "invalid_websub_challenge" }, 400);
  }

  // WebSub content distribution push (W3C WebSub §7).
  if (method === "POST") {
    const rawBuf = await request.arrayBuffer();
    if (rawBuf.byteLength === 0 || rawBuf.byteLength > MAX_SNAPSHOT_BYTES) {
      return jsonReply({ error: "invalid_payload_size" }, 413);
    }
    const rawBytes = new Uint8Array(rawBuf);
    const sig = request.headers.get("X-Hub-Signature-256") || "";
    if (!(await verifyWebSubSignature(env.WEBSUB_SECRET || "", rawBytes, sig))) {
      return jsonReply({ error: "invalid_signature" }, 401);
    }
    const head = new TextDecoder().decode(rawBytes.slice(0, 256)).trimStart().toLowerCase();
    if (!head.startsWith("<?xml") && !head.startsWith("<feed") && !head.startsWith("<rss")) {
      return jsonReply({ error: "unsupported_feed_payload" }, 400);
    }
    const digest = bytesToHex(await sha256(rawBytes)).slice(0, 12);
    const key = `websub-inbox/${Date.now()}-${digest}.xml`;
    if (env.SNAPSHOT_BUCKET) {
      await env.SNAPSHOT_BUCKET.put(key, rawBytes, {
        httpMetadata: { contentType: "application/xml; charset=utf-8", cacheControl: "private, no-store" },
        customMetadata: {
          receivedAt: new Date().toISOString(),
          link: (request.headers.get("Link") || "").slice(0, 300),
        },
      });
    }
    return jsonReply({ accepted: true, key, bytes: rawBytes.byteLength }, 202);
  }

  return jsonReply({ error: "method_not_allowed" }, 405);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const originBase = env.ORIGIN_URL || "https://ultra-news-emc.koyeb.app";

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (url.pathname === "/" || url.pathname === "/edge-health") {
      return jsonReply({
        status: "ok",
        service: "ultra-news-edge",
        origin: originBase,
        capabilities: [
          "swr-edge-cache",
          "r2-cold-failover",
          "edge-ed25519-verify",
          "websub-receiver",
          "sse-passthrough",
        ],
      });
    }

    if (url.pathname === "/webhooks/websub") {
      return handleWebSub(request, env);
    }

    // Edge-native cryptographic receipt verification (zero Neon/Koyeb hits!)
    if (method === "POST" && url.pathname === "/api/v1/receipts/verify") {
      try {
        const bodyText = await request.text();
        if (bodyText.length > 512 * 1024) {
          return jsonReply({ error: "receipt_too_large" }, 413);
        }
        const parsed = JSON.parse(bodyText);
        const receipt = parsed?.receipt ?? parsed;
        const jwks = await loadEdgeJwks(env);
        if (jwks) {
          const result = await verifyReceiptAtEdge(receipt, jwks);
          return jsonReply(result, 200, {
            "Cache-Control": "no-store",
            "X-UltraNews-Edge-Cache": "EDGE-VERIFIED",
          });
        }
      } catch (err) {
        return jsonReply(
          {
            valid: false,
            merkle_valid: false,
            proof_hash_valid: false,
            signature_valid: false,
            verified_at_edge: true,
            errors: [`Invalid JSON payload: ${String(err)}`],
          },
          400
        );
      }
    }

    // Direct streaming passthrough for non-GET or uncacheable routes (SSE, MCP POST, Verify, Ask, Admin)
    const policy = method === "GET" || method === "HEAD" ? resolveCachePolicy(url) : null;
    if (!policy) {
      const upstreamReqHeaders = new Headers(request.headers);
      upstreamReqHeaders.delete("host");
      const upstream = await fetch(new URL(url.pathname + url.search, originBase).toString(), {
        method,
        headers: upstreamReqHeaders,
        body: method === "GET" || method === "HEAD" ? undefined : request.body,
        redirect: "manual",
      });
      return new Response(upstream.body, {
        status: upstream.status,
        headers: withCors(upstream.headers, {
          "X-UltraNews-Edge-Cache": "BYPASS",
          "X-UltraNews-Origin-Status": String(upstream.status),
        }),
      });
    }

    // Edge Cache lookup (keyed by full URL + Accept negotiation bucket)
    const accept = (request.headers.get("Accept") || "").includes("text/markdown")
      ? "text/markdown"
      : "application/json";
    const cacheKeyUrl = new URL(url.toString());
    cacheKeyUrl.searchParams.set("__accept", accept);
    const cacheKey = new Request(cacheKeyUrl.toString(), { method: "GET" });
    const cache = caches.default;

    const cachedResp = await cache.match(cacheKey);
    if (cachedResp) {
      return new Response(method === "HEAD" ? null : cachedResp.body, {
        status: cachedResp.status,
        headers: withCors(cachedResp.headers, { "X-UltraNews-Edge-Cache": "HIT" }),
      });
    }

    // Cache MISS -> fetch origin with timeout & R2 cold-failover protection
    try {
      const originHeaders = {
        Accept: request.headers.get("Accept") || "application/json",
        "User-Agent": request.headers.get("User-Agent") || "UltraNewsEdge/1.0",
      };
      const internalToken = request.headers.get("X-Internal-Token");
      if (internalToken) {
        originHeaders["X-Internal-Token"] = internalToken;
      }
      const upstream = await fetchOrigin(originBase, url.pathname + url.search, {
        method: "GET",
        headers: originHeaders,
      });

      if (upstream.ok) {
        const contentType = upstream.headers.get("Content-Type") || "application/json; charset=utf-8";
        const bodyBuf = await upstream.arrayBuffer();
        const cacheHeaders = withCors(
          {
            "Content-Type": contentType,
            "Cache-Control": `public, max-age=${policy.ttl}, s-maxage=${policy.ttl}, stale-while-revalidate=${policy.swr}`,
            Vary: "Accept",
          },
          {
            "X-UltraNews-Edge-Cache": "MISS",
            "X-UltraNews-Origin-Status": String(upstream.status),
          }
        );

        const respToCache = new Response(bodyBuf.slice(0), {
          status: 200,
          headers: cacheHeaders,
        });
        ctx.waitUntil(cache.put(cacheKey, respToCache));

        if (policy.r2Key && accept === "application/json") {
          ctx.waitUntil(saveR2Snapshot(env.SNAPSHOT_BUCKET, policy.r2Key, bodyBuf.slice(0), contentType));
        }

        return new Response(method === "HEAD" ? null : bodyBuf, {
          status: 200,
          headers: cacheHeaders,
        });
      }

      // Origin error (5xx / 402 Neon egress cap / 503) -> try R2 cold-failover snapshot!
      if (policy.r2Key && (upstream.status >= 500 || upstream.status === 402 || upstream.status === 429)) {
        const snap = await readR2Snapshot(env.SNAPSHOT_BUCKET, policy.r2Key);
        if (snap) {
          console.log(
            JSON.stringify({
              event: "r2_failover_served",
              path: url.pathname,
              origin_status: upstream.status,
              captured_at: snap.capturedAt,
            })
          );
          return new Response(method === "HEAD" ? null : snap.body, {
            status: 200,
            headers: withCors(
              {
                "Content-Type": snap.contentType,
                "Cache-Control": "public, max-age=30, stale-while-revalidate=300",
                Vary: "Accept",
              },
              {
                "X-UltraNews-Edge-Cache": "STALE-R2-FALLBACK",
                "X-UltraNews-Origin-Status": String(upstream.status),
                "X-UltraNews-Snapshot-At": snap.capturedAt,
              }
            ),
          });
        }
      }

      return new Response(method === "HEAD" ? null : upstream.body, {
        status: upstream.status,
        headers: withCors(upstream.headers, {
          "X-UltraNews-Edge-Cache": "ORIGIN-ERROR",
          "X-UltraNews-Origin-Status": String(upstream.status),
        }),
      });
    } catch (err) {
      if (policy.r2Key) {
        const snap = await readR2Snapshot(env.SNAPSHOT_BUCKET, policy.r2Key);
        if (snap) {
          console.error(
            JSON.stringify({
              event: "r2_failover_on_exception",
              path: url.pathname,
              error: String(err),
              captured_at: snap.capturedAt,
            })
          );
          return new Response(method === "HEAD" ? null : snap.body, {
            status: 200,
            headers: withCors(
              {
                "Content-Type": snap.contentType,
                "Cache-Control": "public, max-age=30",
              },
              {
                "X-UltraNews-Edge-Cache": "STALE-R2-FALLBACK",
                "X-UltraNews-Snapshot-At": snap.capturedAt,
              }
            ),
          });
        }
      }
      return jsonReply({ error: "origin_unavailable", detail: String(err) }, 502);
    }
  },

  async scheduled(_controller, env, ctx) {
    const originBase = env.ORIGIN_URL || "https://ultra-news-emc.koyeb.app";
    ctx.waitUntil(
      Promise.allSettled(
        CANONICAL_R2_ROUTES.map(async (route) => {
          const res = await fetchOrigin(originBase, route.path, {
            method: "GET",
            headers: { Accept: "application/json", "User-Agent": "UltraNewsEdgeCron/1.0" },
          });
          if (!res.ok) {
            console.log(JSON.stringify({ event: "cron_snapshot_skip", path: route.path, status: res.status }));
            return;
          }
          const buf = await res.arrayBuffer();
          await saveR2Snapshot(
            env.SNAPSHOT_BUCKET,
            route.key,
            buf,
            res.headers.get("Content-Type") || "application/json; charset=utf-8"
          );
          console.log(
            JSON.stringify({ event: "cron_snapshot_saved", key: route.key, bytes: buf.byteLength })
          );
        })
      )
    );
  },
};
