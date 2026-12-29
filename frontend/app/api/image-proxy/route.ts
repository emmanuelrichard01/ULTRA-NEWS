import { NextRequest, NextResponse } from 'next/server';

import { isAllowedImageHost, isPlaceholderImageUrl } from '@/lib/imageHosts';

/**
 * SSRF-hardened, publisher-allowlisted same-origin image proxy.
 *
 * Recovers legitimate editorial photographs that fail direct browser loading due
 * to publisher `Cross-Origin-Resource-Policy: same-origin` headers, Referer
 * hotlink 403s (`net::ERR_BLOCKED_BY_ORB`), or `http://` URLs under our strict
 * HTTPS CSP.
 *
 * Security invariants:
 *   - Strictly scoped to `ALLOWED_IMAGE_HOST_SUFFIXES` (never an open proxy).
 *   - Rejects non-HTTP(S), credentials in URL, non-standard ports, IP literals,
 *     and internal/local domains — re-checked on EVERY redirect hop (max 3).
 *   - Rejects non-image MIME types, SVG (`image/svg+xml` XSS risk), tiny
 *     broken/tracking pixels (< 800 bytes), and payloads over 5 MB.
 *   - Served with `Cross-Origin-Resource-Policy: same-origin`, `nosniff`, and
 *     24h CDN edge caching (`s-maxage=86400, stale-while-revalidate=604800`).
 */

export const runtime = 'nodejs';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB hard cap
const MIN_BYTES = 800; // Reject 1x1 pixels & empty stub images
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 8500;

const UPSTREAM_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

function validateTargetUrl(raw: string): URL | null {
  if (!raw || raw.length > 2000) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') return null;
  if (!isAllowedImageHost(parsed.hostname)) return null;
  if (isPlaceholderImageUrl(parsed.toString())) return null;

  return parsed;
}

async function readBoundedBytes(body: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get('url') ?? '';
  let currentUrl = validateTargetUrl(rawUrl);

  if (!currentUrl) {
    return NextResponse.json(
      { error: 'Image URL is missing, disallowed, or invalid.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    let response: Response | null = null;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        headers: UPSTREAM_HEADERS,
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        cache: 'no-store',
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) {
          return new NextResponse(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
        }
        let resolved: string;
        try {
          resolved = new URL(location, currentUrl).toString();
        } catch {
          return new NextResponse(null, { status: 400, headers: { 'Cache-Control': 'no-store' } });
        }
        const nextValid = validateTargetUrl(resolved);
        if (!nextValid) {
          return new NextResponse(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
        }
        currentUrl = nextValid;
        continue;
      }

      break;
    }

    if (!response || !response.ok || !response.body) {
      return new NextResponse(null, {
        status: response?.status === 404 ? 404 : 502,
        headers: { 'Cache-Control': 'public, max-age=300' },
      });
    }

    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    // Strictly allow raster photography formats; reject HTML interstitials and SVG (XSS vector).
    if (!contentType.startsWith('image/') || contentType === 'image/svg+xml' || contentType === 'image/x-icon') {
      return new NextResponse(null, {
        status: 415,
        headers: { 'Cache-Control': 'public, max-age=300' },
      });
    }

    const contentLength = Number(response.headers.get('content-length') || '0');
    if (contentLength > MAX_BYTES) {
      return new NextResponse(null, { status: 413, headers: { 'Cache-Control': 'no-store' } });
    }

    const bytes = await readBoundedBytes(response.body, MAX_BYTES);
    if (!bytes || bytes.byteLength < MIN_BYTES) {
      return new NextResponse(null, {
        status: 422,
        headers: { 'Cache-Control': 'public, max-age=300' },
      });
    }

    return new NextResponse(bytes as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'X-Image-Proxy': 'ultra-wire',
      },
    });
  } catch {
    return new NextResponse(null, {
      status: 504,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
