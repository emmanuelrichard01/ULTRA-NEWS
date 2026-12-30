import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { corroborationScale } from './corroboration';

/**
 * Shared pieces for the generated social cards (`opengraph-image.tsx` files).
 *
 * The site shipped one static `og-image.png` for every page — a 1024×1024
 * square declared in metadata as 1200×630, so every platform cropped or
 * letterboxed it, and a shared story looked identical to a shared homepage.
 * A story's card now carries what the story page is about: the headline, the
 * number of independent newsrooms, and which ones.
 *
 * Satori renders these, so the usual CSS rules do not apply: layout is flex
 * only, every element with more than one child needs `display: flex`, and
 * only TTF/OTF/WOFF fonts load (not WOFF2). Colours are literal — CSS
 * variables do not exist here — and mirror the light palette in globals.css.
 */

export const OG_SIZE = { width: 1200, height: 630 };

export const INK = '#141210';
export const PAPER = '#f6f4f0';
export const MUTED = '#57524b';
export const SUBTLE = '#7d776d';
export const RULE = '#ded9cf';
export const BORDER_STRONG = '#c8c2b6';
export const SURFACE = '#eeebe5';
export const SURFACE_ELEVATED = '#fbfaf7';
export const BRAND_BLUE = '#2563eb';
export const VERIFIED_TEAL = '#17557f';
export const SIGNAL_AMBER = '#b0701a';
export const WIRE_RED = '#b3311d';

const LEVEL_COLOR = {
  single: SUBTLE,
  confirmed: SIGNAL_AMBER,
  corroborated: VERIFIED_TEAL,
} as const;

export function levelColor(outlets: number): string {
  if (outlets >= 3) return LEVEL_COLOR.corroborated;
  if (outlets >= 2) return LEVEL_COLOR.confirmed;
  return LEVEL_COLOR.single;
}

export function corroborationSentence(outlets: number): string {
  if (outlets >= 3) return `Corroborated by ${outlets} independent newsrooms`;
  if (outlets === 2) return 'Confirmed by 2 independent newsrooms';
  return 'Reported by one newsroom — not yet confirmed';
}

export function truncateProofHash(hash?: string | null): string | null {
  if (!hash) return null;
  const clean = hash.replace(/^sha256:/i, '').trim();
  if (!clean) return null;
  if (clean.length <= 16) return `sha256:${clean}`;
  return `sha256:${clean.slice(0, 10)}…${clean.slice(-4)}`;
}

export function formatUtcStamp(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return 'UTC';
  const day = date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mm = String(date.getUTCMinutes()).padStart(2, '0');
  return `${day} · ${hh}:${mm} UTC`;
}

/**
 * The fonts, read from the repo rather than fetched per render: a card is
 * generated on a crawler's first request, and a network hop to a font CDN is
 * the slowest, least reliable part of that. OFL-licensed; see assets/og-fonts.
 */
let fontsPromise: Promise<
  { name: string; data: Buffer; weight: 400 | 500 | 700; style: 'normal' | 'italic' }[]
> | null = null;

export function loadOgFonts() {
  if (!fontsPromise) {
    const dir = join(process.cwd(), 'assets', 'og-fonts');
    const load = (file: string) => readFile(join(dir, file));
    fontsPromise = Promise.all([
      load('Satoshi-Regular.woff'),
      load('Satoshi-Medium.woff'),
      load('Satoshi-Bold.woff'),
      load('IBMPlexMono-Medium.woff'),
    ]).then(([regular, medium, bold, mono]) => [
      // Display role ("Serif" alias preserved for OG templates -> Satoshi Bold)
      { name: 'Serif', data: bold, weight: 400, style: 'normal' },
      { name: 'Serif', data: medium, weight: 500, style: 'normal' },
      { name: 'Serif', data: bold, weight: 700, style: 'normal' },
      // Sans / body role -> Satoshi Regular/Medium/Bold
      { name: 'Sans', data: regular, weight: 400, style: 'normal' },
      { name: 'Sans', data: medium, weight: 500, style: 'normal' },
      { name: 'Sans', data: bold, weight: 700, style: 'normal' },
      // Telemetry / proof hashes -> IBM Plex Mono
      { name: 'Mono', data: mono, weight: 500, style: 'normal' },
    ]);
  }
  return fontsPromise;
}

/** The U mark, as vector — same geometry as /images/logo-*.png. */
export function LogoMark({ size = 44, tile = INK }: { size?: number; tile?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 500 500">
      <rect width="500" height="500" rx="110" fill={tile} />
      <path
        d="M124 104H204V270A46.5 46.5 0 0 0 297 270V177H376V270A126 126 0 0 1 124 270Z"
        fill="#ffffff"
      />
      <rect x="297" y="104" width="79" height="73" fill={BRAND_BLUE} />
    </svg>
  );
}

export function Wordmark({
  color = INK,
  size = 30,
  tile = INK,
}: {
  color?: string;
  size?: number;
  tile?: string;
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <LogoMark size={Math.round(size * 1.4)} tile={tile} />
      <div
        style={{
          display: 'flex',
          fontFamily: 'Serif',
          fontSize: size,
          color,
          letterSpacing: '-0.02em',
        }}
      >
        Ultra News
      </div>
    </div>
  );
}

/** Six rising bars, filled by corroboration — the meter on every card on the site. */
export function Meter({ outlets, scale = 1 }: { outlets: number; scale?: number }) {
  const color = levelColor(outlets);
  // The same curve as the site meter, imported rather than copied so the two
  // can never disagree about what "six outlets" looks like.
  const filled = outlets <= 0 ? 0 : Math.max(1, Math.round(corroborationScale(outlets) * 6));
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 5 * scale }}>
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          style={{
            width: 7 * scale,
            height: (16 + i * 5) * scale,
            borderRadius: 2,
            backgroundColor: i < filled ? color : RULE,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Satori-safe archival tri-mass Subjective Logic simplex bar (b + u + d = 1).
 *
 * Uncertainty `u` uses mathematically clipped 45-degree diagonal lines rather
 * than `<pattern>`/`<clipPath>` so Satori renders identical hatched geometry
 * across Node and Edge runtimes.
 */
export function TriMassBar({
  belief,
  uncertainty,
  disbelief,
  width = 1072,
  height = 14,
}: {
  belief: number;
  uncertainty: number;
  disbelief: number;
  width?: number;
  height?: number;
}) {
  const safeB = Number.isFinite(belief) ? Math.max(0, belief) : 0;
  const safeU = Number.isFinite(uncertainty) ? Math.max(0, uncertainty) : 0;
  const safeD = Number.isFinite(disbelief) ? Math.max(0, disbelief) : 0;
  const sum = safeB + safeU + safeD;

  const normB = sum > 0 ? safeB / sum : 0;
  const normD = sum > 0 ? safeD / sum : 0;

  const bW = Math.round(normB * width);
  const dW = Math.round(normD * width);
  const uW = Math.max(0, width - bW - dW);
  const uStart = bW;
  const uEnd = bW + uW;

  const step = 9;
  const hatchLines: { x1: number; y1: number; x2: number; y2: number }[] = [];
  if (uW > 3) {
    // Line equation x(y) = offset + (height - y): slope -1 (45° rising left-to-right).
    for (let offset = uStart - height; offset <= uEnd; offset += step) {
      // Intersect segment from (offset, height) to (offset + height, 0) with [uStart, uEnd].
      const xAtBottom = offset;
      const xAtTop = offset + height;
      const clampedX1 = Math.max(uStart, xAtBottom);
      const clampedX2 = Math.min(uEnd, xAtTop);
      if (clampedX2 <= clampedX1) continue;
      const y1 = height - (clampedX1 - offset);
      const y2 = height - (clampedX2 - offset);
      hatchLines.push({ x1: clampedX1, y1, x2: clampedX2, y2 });
    }
  }

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <rect x="0" y="0" width={width} height={height} rx="3" fill={SURFACE} />
      {bW > 0 && <rect x="0" y="0" width={bW} height={height} fill={VERIFIED_TEAL} />}
      {uW > 0 && (
        <g>
          <rect x={uStart} y="0" width={uW} height={height} fill={SURFACE} />
          {hatchLines.map((ln, idx) => (
            <line
              key={idx}
              x1={ln.x1}
              y1={ln.y1}
              x2={ln.x2}
              y2={ln.y2}
              stroke="#aca598"
              strokeWidth="1.2"
            />
          ))}
        </g>
      )}
      {dW > 0 && <rect x={uEnd} y="0" width={dW} height={height} fill={WIRE_RED} />}
      <rect
        x="0.5"
        y="0.5"
        width={width - 1}
        height={height - 1}
        rx="2.5"
        fill="none"
        stroke={BORDER_STRONG}
        strokeWidth="1"
      />
    </svg>
  );
}

/** Headline size that keeps three lines inside the card at 1200px. */
export function headlineSize(text: string, wide: boolean): number {
  const n = text.length;
  if (wide) return n < 55 ? 84 : n < 90 ? 70 : n < 130 ? 58 : 50;
  return n < 45 ? 70 : n < 75 ? 58 : n < 110 ? 48 : 42;
}

/**
 * A publisher photograph as a data URI, or null.
 *
 * Only JPEG and PNG (Satori cannot decode WebP or AVIF), under 2 MB, within
 * 3 seconds. Publisher CDNs hotlink-block, time out and serve odd formats
 * often enough that any failure simply drops the photo: a card without a
 * picture is fine, a card that fails to render is a broken share.
 */
export async function photoDataUri(url: string | null | undefined): Promise<string | null> {
  if (!url || !/^https:\/\//.test(url)) return null;
  const { isPlaceholderImageUrl } = await import('@/lib/imageHosts');
  if (isPlaceholderImageUrl(url)) return null;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(3000),
      headers: { 'User-Agent': 'UltraNewsCardBot/1.0 (+social card preview)' },
      next: { revalidate: 86400 },
    });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (type !== 'image/jpeg' && type !== 'image/png') return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength < 800 || buf.byteLength > 2_000_000) return null;
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

export function hostLabel(siteUrl: string): string {
  try {
    return new URL(siteUrl).host;
  } catch {
    return 'ultra-news';
  }
}

/**
 * A card with a large upright serif title and up to three stories under it,
 * each with its corroboration meter. Shared by the Briefing and topic cards.
 */
export function ListCard({
  kicker,
  title,
  italic,
  stories,
}: {
  kicker: string;
  title: string;
  /** Optional trailing word kept for caller compatibility — rendered upright, never italic-split. */
  italic?: string;
  stories: { title: string; outlets: number }[];
}) {
  const heading = italic ? `${title} ${italic}` : title;
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        width: '100%',
        height: '100%',
        padding: '52px 64px 48px',
        background: PAPER,
        fontFamily: 'Sans',
        color: INK,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Wordmark size={26} />
        <div
          style={{
            display: 'flex',
            fontFamily: 'Mono',
            fontSize: 17,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            color: SUBTLE,
          }}
        >
          {kicker}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          fontFamily: 'Serif',
          fontSize: 92,
          lineHeight: 1,
          letterSpacing: '-0.03em',
          color: INK,
        }}
      >
        {heading}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', borderTop: `2px solid ${INK}` }}>
        {stories.slice(0, 3).map((s, i) => (
          <div
            key={i}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 20,
              padding: '13px 0',
              borderBottom: i < Math.min(stories.length, 3) - 1 ? `1px solid ${RULE}` : 'none',
            }}
          >
            <div
              style={{
                display: 'flex',
                width: 38,
                fontFamily: 'Mono',
                fontSize: 18,
                color: SUBTLE,
              }}
            >
              {String(i + 1).padStart(2, '0')}
            </div>
            <div
              style={{
                display: 'block',
                flex: 1,
                fontSize: 25,
                fontWeight: 500,
                letterSpacing: '-0.01em',
                lineClamp: 1,
              }}
            >
              {s.title}
            </div>
            <Meter outlets={s.outlets} scale={0.7} />
            <div
              style={{
                display: 'flex',
                width: 112,
                justifyContent: 'flex-end',
                fontFamily: 'Mono',
                fontSize: 17,
                color: levelColor(s.outlets),
              }}
            >
              {s.outlets} {s.outlets === 1 ? 'outlet' : 'outlets'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

