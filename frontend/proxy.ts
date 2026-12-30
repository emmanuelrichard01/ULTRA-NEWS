import { NextRequest, NextResponse } from 'next/server';

/**
 * Next.js 16 Request Proxy — Agent-Native Markdown Content Negotiation.
 *
 * Allows AI agents, research scripts, and CLI clients to fetch clean,
 * structured Markdown directly from canonical Ultra News web URLs via either:
 *   1. HTTP content negotiation: `Accept: text/markdown`
 *   2. Explicit `.md` suffix: `/story/<slug>.md`, `/briefing.md`,
 *      `/track-record.md`, `/methodology.md`
 *
 * Ordinary browser requests (`Accept: text/html,...`) pass through untouched
 * so Vercel Static ISR caching stays 100% intact.
 */
function prefersMarkdown(request: NextRequest): boolean {
  const accept = (request.headers.get('accept') || '').toLowerCase();
  if (!accept.includes('text/markdown')) return false;
  if (!accept.includes('text/html')) return true;
  // If both are listed, respect whichever appears with higher priority / earlier.
  return accept.indexOf('text/markdown') < accept.indexOf('text/html');
}

export function proxy(request: NextRequest) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return NextResponse.next();
  }

  const { pathname, searchParams } = request.nextUrl;

  // Never intercept internal assets, API routes, llms.txt, sitemaps, or OG images.
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/logos/') ||
    pathname.startsWith('/images/') ||
    pathname.includes('/opengraph-image') ||
    pathname === '/llms.txt' ||
    pathname === '/llms-full.txt'
  ) {
    return NextResponse.next();
  }

  const isMdSuffix =
    pathname === '/briefing.md' ||
    pathname === '/track-record.md' ||
    pathname === '/methodology.md' ||
    pathname === '/wire.md' ||
    /^\/story\/[a-z0-9][a-z0-9-]{0,199}\.md$/i.test(pathname);

  const isNegotiablePath =
    pathname === '/' ||
    pathname === '/briefing' ||
    pathname === '/track-record' ||
    pathname === '/methodology' ||
    /^\/story\/[a-z0-9][a-z0-9-]{0,199}$/i.test(pathname);

  if (isMdSuffix || (isNegotiablePath && prefersMarkdown(request))) {
    const cleanPath = isMdSuffix
      ? pathname === '/wire.md'
        ? '/'
        : pathname.slice(0, -3)
      : pathname;
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = '/api/markdown';
    rewriteUrl.searchParams.set('path', cleanPath);
    if (searchParams.get('region')) {
      rewriteUrl.searchParams.set('region', searchParams.get('region')!);
    }
    if (searchParams.get('days')) {
      rewriteUrl.searchParams.set('days', searchParams.get('days')!);
    }
    return NextResponse.rewrite(rewriteUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/',
    '/wire.md',
    '/briefing',
    '/briefing.md',
    '/track-record',
    '/track-record.md',
    '/methodology',
    '/methodology.md',
    '/story/:path*',
  ],
};
