/**
 * Shared publisher image host policy, placeholder detection, and proxy helpers.
 *
 * Keeps the server-side `/api/image-proxy` strictly scoped to the verified CDN
 * domains of Ultra News's monitored source registry (never an open proxy),
 * while giving `NewsImage` client-side awareness of placeholder assets and
 * hosts that require same-origin proxying to avoid ORB/hotlink 403 failures.
 */

/**
 * Allowed publisher & newsroom CDN host suffixes (exact domain or subdomain).
 * Mirrors `backend/core/source_registry.py` + verified live production image CDNs.
 */
export const ALLOWED_IMAGE_HOST_SUFFIXES: readonly string[] = [
  // Tier 1 Wire Services & Tier 2 Global Newsrooms
  'apnews.com',
  'reuters.com',
  'reutersmedia.net',
  'upi.com',
  'yna.co.kr',
  'aa.com.tr',
  'bbci.co.uk',
  'bbc.co.uk',
  'guim.co.uk',
  'theguardian.com',
  'aljazeera.com',
  'npr.org',
  'brightspotcdn.com',
  'nyt.com',
  'nytimes.com',
  'cbsnewsstatic.com',
  'cbsnews.com',
  's-nbcnews.com',
  'nbcnews.com',
  'abcnewsfe.com',
  'abcnews.go.com',
  'abc-cdn.net.au',
  'abc.net.au',
  'france24.com',
  'dw.com',
  '365dm.com',
  'skynews.com',
  'washingtonpost.com',
  'arcpublishing.com',
  'theglobeandmail.com',
  'lemde.fr',
  'lemonde.fr',
  'elpais.com',
  'euronews.com',
  'euromaidanpress.com',
  'balkaninsight.com',
  'ft.com',
  'ft-static.com',

  // Asia-Pacific & Oceania
  'tosshub.com',
  'indiatoday.in',
  'toiimg.com',
  'indiatimes.com',
  'thehindu.com',
  'thgim.com',
  'i-scmp.com',
  'scmp.com',
  'japantimes.co.jp',
  'sphdigital.com.sg',
  'straitstimes.com',
  'channelnewsasia.com',
  'mediacorp.sg',
  'dawn.com',
  'rappler.com',
  'smh.com.au',
  'ffx.io',
  'newsroom.co.nz',

  // Africa
  'punchng.com',
  'premiumtimesng.com',
  'dailytrust.com',
  'vanguardngr.com',
  'techcabal.com',
  'channelstv.com',
  'nairametrics.com',
  'dailymaverick.co.za',
  'africanews.com',
  'theafricareport.com',
  'capitalfm.co.ke',
  'capitalfm.africa',
  'myjoyonline.com',

  // Middle East
  'arabnews.com',
  'assets.maestronewsroom.com',
  'thenationalnews.com',
  'middleeasteye.net',
  'jpost.com',

  // Latin America
  'mercopress.com',
  'batimes.com.ar',
  'perfil.com',
  'riotimesonline.com',

  // Specialist Tech, Business, Science, Health, Climate, Policy
  'theverge.com',
  'vox-cdn.com',
  'techcrunch.com',
  'arstechnica.net',
  'arstechnica.com',
  'wired.com',
  'condenast.com',
  'economist.com',
  'wsj.net',
  'newscientist.com',
  'technologyreview.com',
  'sciencedaily.com',
  'phys.org',
  'science.org',
  'sciencemag.org',
  'b-cdn.net',
  'politico.com',
  'axios.com',
  'propublica.org',
  'statnews.com',
  'restofworld.org',
  'semafor.com',
  '404media.co',
  'storage.ghost.io',
  'insideclimatenews.org',
  'espncdn.com',

  // Official Tier-0 Primary Institutions & AI Research Labs
  'federalreserve.gov',
  'sec.gov',
  'europa.eu',
  'bankofengland.co.uk',
  'boj.or.jp',
  'gov.uk',
  'bis.org',
  'who.int',
  'un.org',
  'unitednations.entermediadb.net',
  'wto.org',
  'iaea.org',
  'nasa.gov',
  'esa.int',
  'state.gov',
  'fda.gov',
  'deepmind.google',
  'storage.googleapis.com',
  'lh3.googleusercontent.com',
  'huggingface.co',
  'openai.com',
  'anthropic.com',
  'nvidia.com',
  'fb.com',
  'cloudflare.com',

  // Shared Newsroom Delivery CDNs (also in next.config.ts)
  'wp.com',
  'cloudfront.net',
  'akamaized.net',
  'ctfassets.net',
  'sanity.io',
  'substackcdn.com',
  'gstatic.com',
  'amazonaws.com',
];

/**
 * Hosts known to reject direct cross-origin browser requests even with
 * `referrerPolicy="no-referrer"` (e.g. WAF/Cloudflare hotlink or CORP blocks).
 * Routing these straight through `/api/image-proxy` avoids a wasted 403 error
 * in the browser console.
 */
const PROXY_FIRST_HOSTS: readonly string[] = [
  'techcrunch.com',
];

const PLACEHOLDER_TOKENS: readonly string[] = [
  'no-image',
  'no_image',
  'noimage',
  'placeholder',
  'default-og',
  'default_og',
  'default-image',
  'default_image',
  'default-share',
  'default_share',
  'default-thumb',
  'default_thumb',
  'facebook-default',
  'twitter-default',
  'social-default',
  'og-default',
  'og_default',
  'share-default',
  'share_default',
  'site-logo',
  'site_logo',
  'brand-logo',
  'brand_logo',
  'fallback-image',
  'fallback_image',
  'missing-image',
  'missing_image',
  'bbc_news_logo',
  'default_bbc',
  'blank.gif',
  'spacer.gif',
  'pixel.gif',
  '1x1.gif',
  '1x1.png',
  'transparent.png',
  // Verified live Straits Times 10.4KB blue "ST" brand slate
  '4e77bf2f50f582021268b732c0c75bc468d09bd4549f5672fd2ca6140ad0dada',
  // Times of India default logo asset
  '/photo/47529300.cms',
];

const NON_PHOTO_EXT = /\.(?:svg|ico|mp4|webm|m3u8|mov|mp3|wav|pdf|json|xml)$/i;
const LOGO_SEGMENT = /\/(?:favicon|apple-touch-icon|site-icon|brand-mark|avatars?|icons?|logos?)(?:\/|\.|$)/i;

/**
 * Parse optional extra allowed host suffixes from `IMAGE_HOST_ALLOWLIST`
 * (server-only env var; safe no-op in the browser).
 */
function extraEnvHostSuffixes(): string[] {
  if (typeof process === 'undefined' || !process.env?.IMAGE_HOST_ALLOWLIST) {
    return [];
  }
  return process.env.IMAGE_HOST_ALLOWLIST.split(',')
    .map((entry) => entry.trim().toLowerCase().replace(/^\*+\./, '').replace(/^\./, ''))
    .filter(Boolean);
}

/**
 * True when `hostname` matches an allowlisted publisher or newsroom CDN.
 * Rejects IP literals, single-label hosts, and internal/local domains.
 */
export function isAllowedImageHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host || !host.includes('.')) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  // Reject IPv4 and IPv6 literals outright.
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) {
    return false;
  }

  const allSuffixes = [...ALLOWED_IMAGE_HOST_SUFFIXES, ...extraEnvHostSuffixes()];
  return allSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/**
 * Client & server guard rejecting unmistakable publisher placeholder/logo URLs.
 */
export function isPlaceholderImageUrl(rawUrl?: string | null): boolean {
  const raw = (rawUrl || '').trim();
  if (!raw) return true;
  const low = raw.toLowerCase();
  if (low.startsWith('data:') || low.startsWith('javascript:') || low.startsWith('blob:')) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
  } catch {
    return true;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return true;
  }

  const path = parsed.pathname.toLowerCase();
  const full = `${path}${parsed.search.toLowerCase()}`;

  if (NON_PHOTO_EXT.test(path)) return true;
  if (LOGO_SEGMENT.test(path)) return true;
  if (PLACEHOLDER_TOKENS.some((tok) => full.includes(tok))) return true;
  if (parsed.hostname.toLowerCase().endsWith('npr.org') && path.includes('/include/images/')) {
    return true;
  }

  return false;
}

/**
 * True when a URL should bypass direct browser loading and go straight through
 * `/api/image-proxy` (e.g. `http://` URLs blocked by CSP upgrade-insecure-requests
 * or hosts known to return 403/ORB to browser requests).
 */
export function shouldPreferProxy(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:') {
      return isAllowedImageHost(parsed.hostname);
    }
    const host = parsed.hostname.toLowerCase();
    return PROXY_FIRST_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

/**
 * True when a direct-load failure can be retried via `/api/image-proxy`.
 */
export function canProxyImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return isAllowedImageHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function toProxyImageUrl(rawUrl: string): string {
  return `/api/image-proxy?url=${encodeURIComponent(rawUrl)}`;
}
