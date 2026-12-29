/**
 * Canonical publisher & wire-service brand logo registry for ULTRA-NEWS.
 *
 * Every logo is self-hosted as an optimized 128x128 PNG under
 * `/public/logos/sources/<slug>.png` — zero third-party runtime icon requests,
 * zero hotlink failures, zero CORS leaks, and calibrated light/dark framing.
 */

export type SourceLogoFrame =
  /** Full-bleed solid colored or dark square brand mark (object-cover). */
  | 'bleed'
  /** Crisp white rounded tile (for dark-ink marks & white-background emblems). */
  | 'card'
  /** Self-contained circular / rounded-corner colored mark with transparent outer corners. */
  | 'float';

export interface SourceLogoMeta {
  slug: string;
  src: string;
  label: string;
  frame: SourceLogoFrame;
  /** Subtle inner breathing room inside a white card for edge-to-edge transparent marks. */
  padded?: boolean;
}

const REGISTRY: Record<string, SourceLogoMeta> = {
  'abc-australia': {
    slug: 'abc-australia',
    src: '/logos/sources/abc-australia.png',
    label: 'ABC News (Australia)',
    frame: 'card',
    padded: true,
  },
  'abc-news': {
    slug: 'abc-news',
    src: '/logos/sources/abc-news.png',
    label: 'ABC News',
    frame: 'bleed',
  },
  afp: {
    slug: 'afp',
    src: '/logos/sources/afp.png',
    label: 'AFP',
    frame: 'float',
  },
  'al-jazeera': {
    slug: 'al-jazeera',
    src: '/logos/sources/al-jazeera.png',
    label: 'Al Jazeera',
    frame: 'bleed',
  },
  anthropic: {
    slug: 'anthropic',
    src: '/logos/sources/anthropic.png',
    label: 'Anthropic',
    frame: 'card',
  },
  'ap-news': {
    slug: 'ap-news',
    src: '/logos/sources/ap-news.png',
    label: 'AP News',
    frame: 'card',
  },
  'ars-technica': {
    slug: 'ars-technica',
    src: '/logos/sources/ars-technica.png',
    label: 'Ars Technica',
    frame: 'float',
  },
  axios: {
    slug: 'axios',
    src: '/logos/sources/axios.png',
    label: 'Axios',
    frame: 'card',
  },
  'bank-of-england': {
    slug: 'bank-of-england',
    src: '/logos/sources/bank-of-england.png',
    label: 'Bank of England',
    frame: 'card',
    padded: true,
  },
  bbc: {
    slug: 'bbc',
    src: '/logos/sources/bbc.png',
    label: 'BBC News',
    frame: 'card',
  },
  bis: {
    slug: 'bis',
    src: '/logos/sources/bis.png',
    label: 'Bank for International Settlements',
    frame: 'card',
  },
  bloomberg: {
    slug: 'bloomberg',
    src: '/logos/sources/bloomberg.png',
    label: 'Bloomberg',
    frame: 'bleed',
  },
  'cbs-news': {
    slug: 'cbs-news',
    src: '/logos/sources/cbs-news.png',
    label: 'CBS News',
    frame: 'bleed',
  },
  'daily-trust': {
    slug: 'daily-trust',
    src: '/logos/sources/daily-trust.png',
    label: 'Daily Trust',
    frame: 'card',
    padded: true,
  },
  deepmind: {
    slug: 'deepmind',
    src: '/logos/sources/deepmind.png',
    label: 'Google DeepMind',
    frame: 'float',
  },
  dw: {
    slug: 'dw',
    src: '/logos/sources/dw.png',
    label: 'DW News',
    frame: 'bleed',
  },
  ecb: {
    slug: 'ecb',
    src: '/logos/sources/ecb.png',
    label: 'European Central Bank',
    frame: 'bleed',
  },
  economist: {
    slug: 'economist',
    src: '/logos/sources/economist.png',
    label: 'The Economist',
    frame: 'bleed',
  },
  'federal-reserve': {
    slug: 'federal-reserve',
    src: '/logos/sources/federal-reserve.png',
    label: 'Federal Reserve',
    frame: 'bleed',
  },
  france24: {
    slug: 'france24',
    src: '/logos/sources/france24.png',
    label: 'France 24',
    frame: 'bleed',
  },
  'globe-and-mail': {
    slug: 'globe-and-mail',
    src: '/logos/sources/globe-and-mail.png',
    label: 'The Globe and Mail',
    frame: 'bleed',
  },
  'gov-uk': {
    slug: 'gov-uk',
    src: '/logos/sources/gov-uk.png',
    label: 'UK Government',
    frame: 'bleed',
  },
  guardian: {
    slug: 'guardian',
    src: '/logos/sources/guardian.png',
    label: 'The Guardian',
    frame: 'bleed',
  },
  huggingface: {
    slug: 'huggingface',
    src: '/logos/sources/huggingface.png',
    label: 'Hugging Face',
    frame: 'float',
  },
  'india-today': {
    slug: 'india-today',
    src: '/logos/sources/india-today.png',
    label: 'India Today',
    frame: 'card',
  },
  'japan-times': {
    slug: 'japan-times',
    src: '/logos/sources/japan-times.png',
    label: 'The Japan Times',
    frame: 'card',
  },
  'le-monde': {
    slug: 'le-monde',
    src: '/logos/sources/le-monde.png',
    label: 'Le Monde',
    frame: 'bleed',
  },
  'mit-tech-review': {
    slug: 'mit-tech-review',
    src: '/logos/sources/mit-tech-review.png',
    label: 'MIT Technology Review',
    frame: 'float',
  },
  'nbc-news': {
    slug: 'nbc-news',
    src: '/logos/sources/nbc-news.png',
    label: 'NBC News',
    frame: 'float',
  },
  'new-scientist': {
    slug: 'new-scientist',
    src: '/logos/sources/new-scientist.png',
    label: 'New Scientist',
    frame: 'card',
  },
  npr: {
    slug: 'npr',
    src: '/logos/sources/npr.png',
    label: 'NPR News',
    frame: 'card',
  },
  nyt: {
    slug: 'nyt',
    src: '/logos/sources/nyt.png',
    label: 'The New York Times',
    frame: 'card',
  },
  openai: {
    slug: 'openai',
    src: '/logos/sources/openai.png',
    label: 'OpenAI',
    frame: 'card',
    padded: true,
  },
  'phys-org': {
    slug: 'phys-org',
    src: '/logos/sources/phys-org.png',
    label: 'Phys.org',
    frame: 'card',
    padded: true,
  },
  politico: {
    slug: 'politico',
    src: '/logos/sources/politico.png',
    label: 'Politico',
    frame: 'bleed',
  },
  'premium-times': {
    slug: 'premium-times',
    src: '/logos/sources/premium-times.png',
    label: 'Premium Times',
    frame: 'card',
  },
  punch: {
    slug: 'punch',
    src: '/logos/sources/punch.png',
    label: 'Punch',
    frame: 'card',
  },
  reuters: {
    slug: 'reuters',
    src: '/logos/sources/reuters.png',
    label: 'Reuters',
    frame: 'card',
    padded: true,
  },
  'science-daily': {
    slug: 'science-daily',
    src: '/logos/sources/science-daily.png',
    label: 'Science Daily',
    frame: 'card',
  },
  scmp: {
    slug: 'scmp',
    src: '/logos/sources/scmp.png',
    label: 'South China Morning Post',
    frame: 'card',
    padded: true,
  },
  sec: {
    slug: 'sec',
    src: '/logos/sources/sec.png',
    label: 'US SEC',
    frame: 'card',
    padded: true,
  },
  'sky-news': {
    slug: 'sky-news',
    src: '/logos/sources/sky-news.png',
    label: 'Sky News',
    frame: 'bleed',
  },
  'straits-times': {
    slug: 'straits-times',
    src: '/logos/sources/straits-times.png',
    label: 'The Straits Times',
    frame: 'bleed',
  },
  techcabal: {
    slug: 'techcabal',
    src: '/logos/sources/techcabal.png',
    label: 'TechCabal',
    frame: 'bleed',
  },
  techcrunch: {
    slug: 'techcrunch',
    src: '/logos/sources/techcrunch.png',
    label: 'TechCrunch',
    frame: 'bleed',
  },
  'the-verge': {
    slug: 'the-verge',
    src: '/logos/sources/the-verge.png',
    label: 'The Verge',
    frame: 'card',
    padded: true,
  },
  'times-of-india': {
    slug: 'times-of-india',
    src: '/logos/sources/times-of-india.png',
    label: 'Times of India',
    frame: 'float',
  },
  vanguard: {
    slug: 'vanguard',
    src: '/logos/sources/vanguard.png',
    label: 'Vanguard Nigeria',
    frame: 'card',
    padded: true,
  },
  'washington-post': {
    slug: 'washington-post',
    src: '/logos/sources/washington-post.png',
    label: 'The Washington Post',
    frame: 'float',
  },
  who: {
    slug: 'who',
    src: '/logos/sources/who.png',
    label: 'WHO News',
    frame: 'card',
    padded: true,
  },
  wired: {
    slug: 'wired',
    src: '/logos/sources/wired.png',
    label: 'WIRED',
    frame: 'bleed',
  },
};

const DOMAIN_TO_SLUG: Record<string, string> = {
  'abc.net.au': 'abc-australia',
  'go.com': 'abc-news',
  'abcnews.go.com': 'abc-news',
  'abcnews.com': 'abc-news',
  'afp.com': 'afp',
  'aljazeera.com': 'al-jazeera',
  'anthropic.com': 'anthropic',
  'apnews.com': 'ap-news',
  'ap.org': 'ap-news',
  'arstechnica.com': 'ars-technica',
  'axios.com': 'axios',
  'bankofengland.co.uk': 'bank-of-england',
  'bbci.co.uk': 'bbc',
  'bbc.co.uk': 'bbc',
  'bbc.com': 'bbc',
  'bis.org': 'bis',
  'bloomberg.com': 'bloomberg',
  'cbsnews.com': 'cbs-news',
  'dailytrust.com': 'daily-trust',
  'deepmind.google': 'deepmind',
  'deepmind.com': 'deepmind',
  'dw.com': 'dw',
  'europa.eu': 'ecb',
  'ecb.europa.eu': 'ecb',
  'economist.com': 'economist',
  'federalreserve.gov': 'federal-reserve',
  'france24.com': 'france24',
  'theglobeandmail.com': 'globe-and-mail',
  'gov.uk': 'gov-uk',
  'theguardian.com': 'guardian',
  'guardian.co.uk': 'guardian',
  'huggingface.co': 'huggingface',
  'indiatoday.in': 'india-today',
  'japantimes.co.jp': 'japan-times',
  'lemonde.fr': 'le-monde',
  'technologyreview.com': 'mit-tech-review',
  'nbcnews.com': 'nbc-news',
  'newscientist.com': 'new-scientist',
  'npr.org': 'npr',
  'nytimes.com': 'nyt',
  'openai.com': 'openai',
  'phys.org': 'phys-org',
  'politico.com': 'politico',
  'premiumtimesng.com': 'premium-times',
  'punchng.com': 'punch',
  'reuters.com': 'reuters',
  'sciencedaily.com': 'science-daily',
  'scmp.com': 'scmp',
  'sec.gov': 'sec',
  'skynews.com': 'sky-news',
  'news.sky.com': 'sky-news',
  'sky.com': 'sky-news',
  'straitstimes.com': 'straits-times',
  'techcabal.com': 'techcabal',
  'techcrunch.com': 'techcrunch',
  'theverge.com': 'the-verge',
  'indiatimes.com': 'times-of-india',
  'timesofindia.indiatimes.com': 'times-of-india',
  'vanguardngr.com': 'vanguard',
  'washingtonpost.com': 'washington-post',
  'who.int': 'who',
  'wired.com': 'wired',
};

/** Ordered from most specific to most general to avoid collisions (e.g. ABC Australia vs ABC News). */
const NAME_RULES: readonly [RegExp, string][] = [
  [/abc\s*news\s*\(?australia\)?|australian broadcasting/i, 'abc-australia'],
  [/\babc\s*news\b/i, 'abc-news'],
  [/\bal\s*jazeera\b/i, 'al-jazeera'],
  [/\banthropic\b/i, 'anthropic'],
  [/\bap\s*news\b|\bassociated\s*press\b|^ap$/i, 'ap-news'],
  [/\bars\s*technica\b/i, 'ars-technica'],
  [/\baxios\b/i, 'axios'],
  [/bank\s*of\s*england/i, 'bank-of-england'],
  [/\bbbc\b/i, 'bbc'],
  [/bank\s*for\s*international\s*settlements|\bbis\b/i, 'bis'],
  [/\bbloomberg\b/i, 'bloomberg'],
  [/\bcbs\s*news\b/i, 'cbs-news'],
  [/daily\s*trust/i, 'daily-trust'],
  [/deepmind/i, 'deepmind'],
  [/\bdw\s*news\b|deutsche\s*welle|\bdw\b/i, 'dw'],
  [/european\s*central\s*bank|\becb\b/i, 'ecb'],
  [/economist/i, 'economist'],
  [/federal\s*reserve|\bfed\b/i, 'federal-reserve'],
  [/france\s*24/i, 'france24'],
  [/globe\s*(?:and|&)\s*mail/i, 'globe-and-mail'],
  [/uk\s*government|\bgov\.uk\b/i, 'gov-uk'],
  [/\bguardian\b/i, 'guardian'],
  [/hugging\s*face/i, 'huggingface'],
  [/india\s*today/i, 'india-today'],
  [/japan\s*times/i, 'japan-times'],
  [/le\s*monde/i, 'le-monde'],
  [/mit\s*tech(?:nology)?\s*review/i, 'mit-tech-review'],
  [/\bnbc\s*news\b/i, 'nbc-news'],
  [/new\s*scientist/i, 'new-scientist'],
  [/\bnpr\b/i, 'npr'],
  [/new\s*york\s*times|\bnyt\b/i, 'nyt'],
  [/\bopenai\b/i, 'openai'],
  [/phys\.org/i, 'phys-org'],
  [/\bpolitico\b/i, 'politico'],
  [/premium\s*times/i, 'premium-times'],
  [/\bpunch\b/i, 'punch'],
  [/\breuters\b/i, 'reuters'],
  [/\bafp\b|agence\s*france/i, 'afp'],
  [/science\s*daily/i, 'science-daily'],
  [/south\s*china\s*morning\s*post|\bscmp\b/i, 'scmp'],
  [/\bus\s*sec\b|securities\s*and\s*exchange/i, 'sec'],
  [/sky\s*news/i, 'sky-news'],
  [/straits\s*times/i, 'straits-times'],
  [/techcabal/i, 'techcabal'],
  [/techcrunch/i, 'techcrunch'],
  [/the\s*verge/i, 'the-verge'],
  [/times\s*of\s*india/i, 'times-of-india'],
  [/\bvanguard\b/i, 'vanguard'],
  [/washington\s*post/i, 'washington-post'],
  [/world\s*health\s*organization|\bwho\s*news\b|^who$/i, 'who'],
  [/\bwired\b/i, 'wired'],
];

function cleanHost(input: string): string {
  let s = input.trim().toLowerCase();
  if (!s) return '';
  if (s.includes('://')) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      // keep raw
    }
  }
  s = s.split('/')[0].split('?')[0].split('#')[0];
  s = s.replace(/^(www|feeds|rss|api|m|mobile|amp)\./, '');
  return s;
}

/**
 * Resolve a publisher's canonical brand logo metadata from its domain, feed
 * URL, display name, or wire credit.
 */
export function resolveSourceLogo(
  domainOrName?: string | null,
  fallbackName?: string | null
): SourceLogoMeta | null {
  const probes = [domainOrName, fallbackName].filter(
    (v): v is string => Boolean(v && v.trim())
  );

  // Pass 1: exact & suffix domain lookup
  for (const raw of probes) {
    if (raw.includes('.') && !raw.includes(' ')) {
      const host = cleanHost(raw);
      const exact = DOMAIN_TO_SLUG[host];
      if (exact && REGISTRY[exact]) return REGISTRY[exact];

      // Try last 2 or 3 labels (e.g. feeds.bbci.co.uk -> bbci.co.uk)
      const parts = host.split('.');
      if (parts.length > 2) {
        const last3 = parts.slice(-3).join('.');
        const last2 = parts.slice(-2).join('.');
        const slug = DOMAIN_TO_SLUG[last3] ?? DOMAIN_TO_SLUG[last2];
        if (slug && REGISTRY[slug]) return REGISTRY[slug];
      }
    }
  }

  // Pass 2: display name & wire credit matching
  for (const raw of probes) {
    const trimmed = raw.trim();
    for (const [pattern, slug] of NAME_RULES) {
      if (pattern.test(trimmed) && REGISTRY[slug]) {
        return REGISTRY[slug];
      }
    }
  }

  return null;
}

/** Convenience accessor for pure SVG `<image href={...} />` renderers. */
export function getSourceLogoSrc(
  domainOrName?: string | null,
  fallbackName?: string | null
): string | null {
  return resolveSourceLogo(domainOrName, fallbackName)?.src ?? null;
}

/** Crisp 1-2 character fallback monogram when an unknown future domain appears. */
export function getSourceInitials(name?: string | null): string {
  const cleaned = (name || '')
    .replace(/^the\s+/i, '')
    .replace(/\([^)]*\)/g, '')
    .trim();
  if (!cleaned) return 'U';
  const words = cleaned.split(/[\s.-]+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}
