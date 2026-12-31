/**
 * Ultra News — Briefing Audio CDN + Koyeb Keep-Warm Worker
 *
 * Serves pre-generated neural briefing MP3 files from Cloudflare R2 with:
 *   - Full HTTP byte-range streaming (206 Partial Content) for instant scrubbing
 *     on iOS Safari, Chrome, Firefox, and Podcast RSS clients
 *   - Immutable CDN Cache-Control and permissive read CORS
 *   - Constant-time authenticated PUT/LIST/DELETE endpoints for the GitHub
 *     Actions pipeline (no boto3 / S3 SigV4 dependency in Python)
 *   - A 5-minute Cron Trigger keeping the Koyeb API dyno warm at $0
 */

const ALLOWED_PREFIX = "briefings/";
const SAFE_KEY_RE = /^briefings\/[a-zA-Z0-9._-]+\.(mp3|ogg|webm|wav|json)$/;
const RAW_DOC_PREFIX = "raw-docs/";
const SAFE_RAW_DOC_KEY_RE = /^(?:raw-docs\/[a-zA-Z0-9._/-]+\.(?:txt\.gz|txt|html\.gz)|websub-inbox\/[a-zA-Z0-9._/-]+\.(?:xml|json))$/;
const WEBSUB_PREFIX = "websub-inbox/";
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB hard ceiling per briefing file

const READ_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, If-None-Match, Content-Type",
  "Access-Control-Expose-Headers": "Accept-Ranges, Content-Length, Content-Range, ETag",
};

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...READ_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function sha256Bytes(value) {
  const encoded = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return new Uint8Array(digest);
}

/**
 * Constant-time Bearer token check using fixed-length SHA-256 digests so
 * neither length nor prefix timing leaks the secret.
 */
async function isAuthorized(request, env) {
  const expected = env.AUDIO_UPLOAD_TOKEN;
  if (!expected || typeof expected !== "string") return false;
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7).trim();
  if (!provided) return false;
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(expected)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

function parseSingleRange(rangeHeader, totalSize) {
  if (!rangeHeader || !rangeHeader.startsWith("bytes=")) return null;
  const spec = rangeHeader.slice(6).split(",")[0].trim();
  const [startStr, endStr] = spec.split("-");
  if (startStr === "" && endStr === "") return null;

  let start;
  let end;
  if (startStr === "") {
    const suffix = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  }

  if (start < 0 || start >= totalSize || end < start) return null;
  end = Math.min(end, totalSize - 1);
  return { offset: start, length: end - start + 1, start, end };
}

const TTS_MAX_CHARS = 1900; // Aura-2 accepts up to 2000 characters per request
const AURA_SPEAKERS = new Set([
  "apollo", "arcas", "aries", "atlas", "draco", "hermes", "hyperion", "janus",
  "jupiter", "mars", "neptune", "odysseus", "orion", "orpheus", "pluto", "saturn", "zeus",
  "amalthea", "andromeda", "asteria", "athena", "aurora", "callista", "cora", "cordelia",
  "delia", "electra", "harmonia", "helena", "hera", "iris", "juno", "luna", "minerva",
  "ophelia", "pandora", "phoebe", "thalia", "theia", "vesta",
]);

async function readStreamBytes(value) {
  if (value instanceof Response) return new Uint8Array(await value.arrayBuffer());
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  if (value && typeof value.getReader === "function") {
    return new Uint8Array(await new Response(value).arrayBuffer());
  }
  if (value && typeof value.audio === "string") {
    const bin = atob(value.audio);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return null;
}

/**
 * Interactive speech on Workers AI: Deepgram Aura-2 (natural, ~1s) returning
 * 24 kHz 16-bit WAV, falling back to MeloTTS (MP3) if Aura errors.
 */
async function synthesizeSpeech(request, env) {
  if (!env.AI) return jsonResponse({ error: "ai_binding_missing" }, 503);
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "invalid_json" }, 400);
  }
  const text = String(body?.text || "").replace(/\s+/g, " ").trim().slice(0, TTS_MAX_CHARS);
  if (!text) return jsonResponse({ error: "empty_text" }, 400);
  const speaker = AURA_SPEAKERS.has(body?.speaker) ? body.speaker : "orion";

  const errors = [];
  try {
    const out = await env.AI.run("@cf/deepgram/aura-2-en", {
      text,
      speaker,
      encoding: "linear16",
      container: "wav",
      sample_rate: 24000,
    });
    const bytes = await readStreamBytes(out);
    if (bytes && bytes.byteLength > 44) {
      return new Response(bytes, {
        status: 200,
        headers: {
          "Content-Type": "audio/wav",
          "Cache-Control": "no-store",
          "X-TTS-Model": "aura-2-en",
          "X-TTS-Voice": speaker,
        },
      });
    }
    errors.push("aura: empty audio");
  } catch (err) {
    errors.push(`aura: ${String(err).slice(0, 200)}`);
  }

  try {
    const out = await env.AI.run("@cf/myshell-ai/melotts", { prompt: text, lang: "en" });
    const bytes = await readStreamBytes(out);
    if (bytes && bytes.byteLength > 0) {
      return new Response(bytes, {
        status: 200,
        headers: {
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-store",
          "X-TTS-Model": "melotts",
          "X-TTS-Voice": "en",
        },
      });
    }
    errors.push("melotts: empty audio");
  } catch (err) {
    errors.push(`melotts: ${String(err).slice(0, 200)}`);
  }

  console.error(JSON.stringify({ event: "tts_error", errors }));
  return jsonResponse({ error: "tts_failed", detail: errors }, 502);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const key = url.pathname.replace(/^\/+/, "");

    if (method === "OPTIONS") {
      return new Response(null, { status: 204, headers: READ_CORS_HEADERS });
    }

    if (key === "" || key === "health") {
      return jsonResponse({ status: "ok", service: "ultra-news-audio" });
    }

    // Authenticated interactive TTS (Verify / Ask clips) on Workers AI.
    if (key === "tts" && method === "POST") {
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      return synthesizeSpeech(request, env);
    }

    // Authenticated listing for rolling retention pruning (`briefings/`, `raw-docs/`, `websub-inbox/`).
    if (
      method === "GET" &&
      (key === "briefings" ||
        key === "briefings/" ||
        key === "raw-docs" ||
        key === "raw-docs/" ||
        key === "websub-inbox" ||
        key === "websub-inbox/")
    ) {
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      const prefix = key.startsWith("raw-docs")
        ? RAW_DOC_PREFIX
        : key.startsWith("websub-inbox")
          ? WEBSUB_PREFIX
          : ALLOWED_PREFIX;
      const listed = await env.AUDIO_BUCKET.list({
        prefix,
        limit: 500,
      });
      return jsonResponse({
        objects: listed.objects.map((o) => ({
          key: o.key,
          size: o.size,
          uploaded: o.uploaded ? o.uploaded.toISOString() : null,
          etag: o.httpEtag,
        })),
        truncated: listed.truncated,
      });
    }

    const isBriefingKey = SAFE_KEY_RE.test(key);
    const isRawDocKey = SAFE_RAW_DOC_KEY_RE.test(key) && !key.includes("..");
    if (!isBriefingKey && !isRawDocKey) {
      return jsonResponse({ error: "invalid_key" }, 400);
    }

    // Raw article text is strictly private (internal AI/evidence processing only).
    if (isRawDocKey) {
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      if (method === "GET" || method === "HEAD") {
        const obj = method === "HEAD" ? await env.AUDIO_BUCKET.head(key) : await env.AUDIO_BUCKET.get(key);
        if (!obj) {
          return jsonResponse({ error: "not_found" }, 404);
        }
        return new Response(method === "HEAD" ? null : obj.body, {
          status: 200,
          headers: {
            "Content-Type": obj.httpMetadata?.contentType || "application/gzip",
            "Content-Length": String(obj.size),
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      if (method === "PUT") {
        if (!request.body) {
          return jsonResponse({ error: "empty_body" }, 400);
        }
        const contentType = request.headers.get("Content-Type") || "application/gzip";
        const uploaded = await env.AUDIO_BUCKET.put(key, request.body, {
          httpMetadata: {
            contentType,
            cacheControl: "private, no-store",
          },
        });
        return jsonResponse({ key: uploaded.key, size: uploaded.size, etag: uploaded.httpEtag }, 201);
      }
      if (method === "DELETE") {
        await env.AUDIO_BUCKET.delete(key);
        return jsonResponse({ deleted: key }, 200);
      }
      return jsonResponse({ error: "method_not_allowed" }, 405);
    }

    // Public read / byte-range audio streaming from R2.
    if (method === "GET" || method === "HEAD") {
      const headObj = await env.AUDIO_BUCKET.head(key);
      if (!headObj) {
        return jsonResponse({ error: "not_found" }, 404);
      }

      const contentType =
        headObj.httpMetadata?.contentType ||
        (key.endsWith(".mp3") ? "audio/mpeg" : "application/octet-stream");

      const baseHeaders = {
        ...READ_CORS_HEADERS,
        "Content-Type": contentType,
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=604800, immutable",
        ETag: headObj.httpEtag,
        "X-Content-Type-Options": "nosniff",
      };

      const ifNoneMatch = request.headers.get("If-None-Match");
      if (ifNoneMatch && ifNoneMatch === headObj.httpEtag) {
        return new Response(null, { status: 304, headers: baseHeaders });
      }

      const rangeHeader = request.headers.get("Range");
      if (rangeHeader) {
        const parsed = parseSingleRange(rangeHeader, headObj.size);
        if (!parsed) {
          return new Response(null, {
            status: 416,
            headers: {
              ...baseHeaders,
              "Content-Range": `bytes */${headObj.size}`,
            },
          });
        }

        if (method === "HEAD") {
          return new Response(null, {
            status: 206,
            headers: {
              ...baseHeaders,
              "Content-Length": String(parsed.length),
              "Content-Range": `bytes ${parsed.start}-${parsed.end}/${headObj.size}`,
            },
          });
        }

        const rangedObj = await env.AUDIO_BUCKET.get(key, {
          range: { offset: parsed.offset, length: parsed.length },
        });
        if (!rangedObj) {
          return jsonResponse({ error: "not_found" }, 404);
        }
        return new Response(rangedObj.body, {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Length": String(parsed.length),
            "Content-Range": `bytes ${parsed.start}-${parsed.end}/${headObj.size}`,
          },
        });
      }

      if (method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            ...baseHeaders,
            "Content-Length": String(headObj.size),
          },
        });
      }

      const fullObj = await env.AUDIO_BUCKET.get(key);
      if (!fullObj) {
        return jsonResponse({ error: "not_found" }, 404);
      }
      return new Response(fullObj.body, {
        status: 200,
        headers: {
          ...baseHeaders,
          "Content-Length": String(fullObj.size),
        },
      });
    }

    // Authenticated audio upload (streamed directly to R2).
    if (method === "PUT") {
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      const lenHeader = request.headers.get("Content-Length");
      if (lenHeader) {
        const declared = Number.parseInt(lenHeader, 10);
        if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
          return jsonResponse({ error: "payload_too_large" }, 413);
        }
      }
      if (!request.body) {
        return jsonResponse({ error: "empty_body" }, 400);
      }

      const contentType = request.headers.get("Content-Type") || "audio/mpeg";
      const uploaded = await env.AUDIO_BUCKET.put(key, request.body, {
        httpMetadata: {
          contentType,
          cacheControl: "public, max-age=604800, immutable",
        },
      });

      return jsonResponse(
        {
          key: uploaded.key,
          size: uploaded.size,
          etag: uploaded.httpEtag,
          url: `${url.origin}/${uploaded.key}`,
        },
        201
      );
    }

    // Authenticated deletion for rolling retention.
    if (method === "DELETE") {
      if (!(await isAuthorized(request, env))) {
        return jsonResponse({ error: "unauthorized" }, 401);
      }
      await env.AUDIO_BUCKET.delete(key);
      return jsonResponse({ deleted: key }, 200);
    }

    return jsonResponse({ error: "method_not_allowed" }, 405);
  },

  async scheduled(_controller, env, ctx) {
    const target = env.KEEPALIVE_URL || "https://ultra-news-emc.koyeb.app/api/v1/health/live";
    ctx.waitUntil(
      fetch(target, {
        method: "GET",
        headers: { "User-Agent": "UltraNewsKeepAlive/1.0" },
      })
        .then((res) => {
          console.log(JSON.stringify({ event: "keepalive", target, status: res.status }));
        })
        .catch((err) => {
          console.error(JSON.stringify({ event: "keepalive_error", target, error: String(err) }));
        })
    );
  },
};
