import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';

import {
  BORDER_STRONG,
  INK,
  MUTED,
  OG_SIZE,
  PAPER,
  RULE,
  SIGNAL_AMBER,
  SUBTLE,
  SURFACE,
  SURFACE_ELEVATED,
  TriMassBar,
  VERIFIED_TEAL,
  WIRE_RED,
  Wordmark,
  formatUtcStamp,
  hostLabel,
  loadOgFonts,
  sanitizeOgText,
  truncateProofHash,
} from '@/lib/og';
import { SITE_URL } from '@/lib/site';
import type { ClaimVerificationResult } from '@/lib/types';

/**
 * Dynamic Shareable Verification Proof Card PNG (`GET /api/og/verify?q=...`).
 *
 * Calls backend `POST /api/v1/verify` and renders a 1200×630 archival broadsheet
 * proof card carrying the claim, epistemic verdict pill (never rendering
 * `not_seen_on_wire` as false), tri-mass `(b, u, d)` Subjective Logic bar,
 * independent reporting origins vs collapsed wire reprints, top cited domains,
 * and truncated cryptographic `proof_hash`.
 */

export const runtime = 'nodejs';

const API_URL = (
  process.env.API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:8000'
).replace(/\/+$/, '');

interface VerdictVisual {
  label: string;
  fg: string;
  bg: string;
  border: string;
  dot: string;
}

const VERDICT_VISUALS: Record<string, VerdictVisual> = {
  corroborated: {
    label: 'Corroborated',
    fg: VERIFIED_TEAL,
    bg: '#e8f0f5',
    border: '#9bb8cc',
    dot: VERIFIED_TEAL,
  },
  developing: {
    label: 'Developing',
    fg: SIGNAL_AMBER,
    bg: '#f7efe3',
    border: '#dfc194',
    dot: SIGNAL_AMBER,
  },
  partially_supported: {
    label: 'Partially supported',
    fg: SIGNAL_AMBER,
    bg: '#f7efe3',
    border: '#dfc194',
    dot: SIGNAL_AMBER,
  },
  disputed: {
    label: 'Disputed',
    fg: WIRE_RED,
    bg: '#f8eae7',
    border: '#e0aba2',
    dot: WIRE_RED,
  },
  contradicted: {
    label: 'Contradicted',
    fg: WIRE_RED,
    bg: '#f8eae7',
    border: '#e0aba2',
    dot: WIRE_RED,
  },
  unsupported: {
    label: 'Attributed only',
    fg: MUTED,
    bg: SURFACE,
    border: BORDER_STRONG,
    dot: SIGNAL_AMBER,
  },
  single_source_unconfirmed: {
    label: 'Single source',
    fg: MUTED,
    bg: SURFACE,
    border: BORDER_STRONG,
    dot: SIGNAL_AMBER,
  },
  not_seen_on_wire: {
    label: 'Not seen on wire',
    fg: MUTED,
    bg: SURFACE_ELEVATED,
    border: BORDER_STRONG,
    dot: SUBTLE,
  },
};

function claimHeadlineSize(text: string): number {
  const n = text.length;
  if (n < 60) return 56;
  if (n < 105) return 46;
  if (n < 165) return 38;
  return 32;
}

function deriveTriMass(res: ClaimVerificationResult): {
  belief: number;
  uncertainty: number;
  disbelief: number;
  conflictK: number;
  fromBackend: boolean;
} {
  if (res.epistemic) {
    const b = Number.isFinite(res.epistemic.belief) ? Math.max(0, res.epistemic.belief) : 0;
    const d = Number.isFinite(res.epistemic.disbelief) ? Math.max(0, res.epistemic.disbelief) : 0;
    const u = Number.isFinite(res.epistemic.uncertainty)
      ? Math.max(0, res.epistemic.uncertainty)
      : Math.max(0, 1 - b - d);
    const k = Number.isFinite(res.epistemic.conflict_k) ? Math.max(0, res.epistemic.conflict_k) : 0;
    const total = b + u + d;
    if (total > 0) {
      return {
        belief: b / total,
        uncertainty: u / total,
        disbelief: d / total,
        conflictK: k,
        fromBackend: true,
      };
    }
  }

  const key = res.expanded_status || res.verdict || 'not_seen_on_wire';
  if (key === 'not_seen_on_wire') {
    return { belief: 0, uncertainty: 1, disbelief: 0, conflictK: 0, fromBackend: false };
  }

  let supports = 0;
  let contradicts = 0;
  let attributes = 0;
  for (const sc of res.sub_claims ?? []) {
    for (const ev of sc.evidence_sample ?? []) {
      if (ev.stance === 'supports') supports += 1;
      else if (ev.stance === 'contradicts') contradicts += 1;
      else if (ev.stance === 'attributes') attributes += 1;
    }
  }

  const totalStances = supports + contradicts + attributes;
  if (totalStances > 0) {
    const floorU =
      res.evidence_strength === 'high'
        ? 0.14
        : res.evidence_strength === 'moderate'
          ? 0.34
          : 0.56;
    const mass = 1 - floorU;
    const b = mass * ((supports + attributes * 0.35) / totalStances);
    const d = mass * (contradicts / totalStances);
    const u = Math.max(0, 1 - b - d);
    const k = supports > 0 && contradicts > 0 ? Math.min(0.65, (2 * b * d) / Math.max(0.1, b + d)) : 0;
    return { belief: b, uncertainty: u, disbelief: d, conflictK: k, fromBackend: false };
  }

  if (key === 'corroborated') {
    return { belief: 0.78, uncertainty: 0.22, disbelief: 0, conflictK: 0, fromBackend: false };
  }
  if (key === 'developing' || key === 'partially_supported') {
    return { belief: 0.52, uncertainty: 0.48, disbelief: 0, conflictK: 0, fromBackend: false };
  }
  if (key === 'contradicted') {
    return { belief: 0.08, uncertainty: 0.32, disbelief: 0.6, conflictK: 0.18, fromBackend: false };
  }
  if (key === 'disputed') {
    return { belief: 0.34, uncertainty: 0.34, disbelief: 0.32, conflictK: 0.26, fromBackend: false };
  }
  return { belief: 0.3, uncertainty: 0.7, disbelief: 0, conflictK: 0, fromBackend: false };
}

function collectCitedDomains(res: ClaimVerificationResult): string[] {
  const seen = new Set<string>();
  const domains: string[] = [];

  const pushUnique = (raw: string | null | undefined) => {
    const val = (raw ?? '').trim();
    if (!val) return;
    const normalized = val.replace(/^www\./i, '');
    const key = normalized.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    domains.push(normalized);
  };

  for (const sc of res.sub_claims ?? []) {
    for (const ev of sc.evidence_sample ?? []) {
      pushUnique(ev.publisher_domain || ev.outlet);
    }
  }
  for (const outlet of res.lead_match?.outlets ?? []) {
    pushUnique(outlet);
  }
  for (const match of res.related_matches ?? []) {
    for (const outlet of match.outlets ?? []) {
      pushUnique(outlet);
    }
  }
  return domains;
}

async function fetchVerification(claim: string): Promise<ClaimVerificationResult | null> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (process.env.INTERNAL_API_TOKEN) {
      headers['X-Internal-Token'] = process.env.INTERNAL_API_TOKEN;
    }
    const res = await fetch(`${API_URL}/api/v1/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ claim, limit: 5 }),
      signal: AbortSignal.timeout(6000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as ClaimVerificationResult;
  } catch {
    return null;
  }
}

function buildFallbackCard(claim: string, unavailable: boolean) {
  const host = hostLabel(SITE_URL);
  const safeClaim = sanitizeOgText(claim);
  const headline = safeClaim
    ? `“${safeClaim}”`
    : 'Verify any headline against the independent wire.';
  const subline = unavailable
    ? 'Live verification archive is temporarily unreachable. Open /verify on Ultra News to run a fresh atomic audit.'
    : 'Pass ?q=<claim> to generate a verifiable broadsheet proof card with tri-mass consensus, wire-reprint collapse, and signed Merkle hash.';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        width: '100%',
        height: '100%',
        padding: '48px 60px 44px',
        background: PAPER,
        color: INK,
        fontFamily: 'Sans',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingBottom: 18,
          borderBottom: `1px solid ${RULE}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <Wordmark size={26} />
          <div style={{ display: 'flex', width: 1, height: 24, background: RULE }} />
          <div
            style={{
              display: 'flex',
              fontFamily: 'Mono',
              fontSize: 14,
              letterSpacing: '0.11em',
              textTransform: 'uppercase',
              color: SUBTLE,
            }}
          >
            Verification Proof Card
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 16px',
            borderRadius: 999,
            border: `1px solid ${BORDER_STRONG}`,
            background: SURFACE_ELEVATED,
            fontFamily: 'Mono',
            fontSize: 14,
            color: MUTED,
          }}
        >
          <div style={{ display: 'flex', width: 8, height: 8, borderRadius: 999, background: SUBTLE }} />
          <span>{unavailable ? 'Verification pending' : 'Ready to audit'}</span>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div
          style={{
            display: 'block',
            fontFamily: 'Serif',
            fontSize: claim ? claimHeadlineSize(claim) : 64,
            lineHeight: 1.06,
            letterSpacing: '-0.02em',
            color: INK,
            lineClamp: 3,
          }}
        >
          {headline}
        </div>
        <div
          style={{
            display: 'block',
            fontSize: 21,
            lineHeight: 1.42,
            color: MUTED,
            maxWidth: 960,
            lineClamp: 2,
          }}
        >
          {subline}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
          borderTop: `2px solid ${INK}`,
          paddingTop: 18,
        }}
      >
        <TriMassBar belief={0} uncertainty={1} disbelief={0} width={1080} height={14} />
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontFamily: 'Mono',
            fontSize: 14,
            color: SUBTLE,
          }}
        >
          <div style={{ display: 'flex', gap: 20 }}>
            <span>Unverified u = 1.00</span>
            <span>·</span>
            <span>not_seen_on_wire is never false</span>
          </div>
          <div style={{ display: 'flex' }}>{host}/verify</div>
        </div>
      </div>
    </div>
  );
}

export async function GET(request: NextRequest) {
  const rawQ = request.nextUrl.searchParams.get('q') ?? '';
  const query = rawQ.trim().slice(0, 500);
  const download = request.nextUrl.searchParams.get('download') === '1';

  const fonts = await loadOgFonts();
  const baseHeaders: Record<string, string> = {
    'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
  };
  if (download) {
    baseHeaders['Content-Disposition'] = 'attachment; filename="ultra-news-proof-card.png"';
  }

  if (query.length < 3) {
    return new ImageResponse(buildFallbackCard('', false), {
      ...OG_SIZE,
      fonts,
      headers: baseHeaders,
    });
  }

  const result = await fetchVerification(query);
  if (!result) {
    return new ImageResponse(buildFallbackCard(query, true), {
      ...OG_SIZE,
      fonts,
      headers: {
        ...baseHeaders,
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  }

  const statusKey = result.expanded_status || result.verdict || 'not_seen_on_wire';
  const isNotSeen =
    statusKey === 'not_seen_on_wire' || result.verdict === 'not_seen_on_wire';
  const visual = VERDICT_VISUALS[statusKey] ?? VERDICT_VISUALS.not_seen_on_wire;
  const triMass = deriveTriMass(result);

  const primaryMatch = result.lead_match ?? result.related_matches?.[0] ?? null;
  const maxSubOrigins = (result.sub_claims ?? []).reduce(
    (max, sc) => Math.max(max, sc.independence_group_count || 0),
    0
  );
  const independentOrigins =
    primaryMatch?.original_reporting_count ??
    primaryMatch?.independent_count ??
    maxSubOrigins;

  const sampledSyndicated = (result.sub_claims ?? []).reduce(
    (acc, sc) => acc + (sc.evidence_sample ?? []).filter((ev) => ev.is_syndicated).length,
    0
  );
  const wireReprints =
    typeof primaryMatch?.wire_reprints === 'number'
      ? primaryMatch.wire_reprints
      : sampledSyndicated;

  const domains = collectCitedDomains(result)
    .map((d) => sanitizeOgText(d))
    .filter(Boolean);
  const shownDomains = domains.slice(0, 5);
  const extraDomains = Math.max(0, domains.length - shownDomains.length);

  const shortProof = truncateProofHash(
    result.proof_hash ?? result.verification_receipt?.proof_hash ?? null
  );
  const hasEd25519 = Boolean(result.verification_receipt?.signature);
  const utcStamp = formatUtcStamp(result.generated_at);
  const host = hostLabel(SITE_URL);
  const claimDisplay = sanitizeOgText(
    (result.claim || query).trim(),
    'Verified claim on Ultra News'
  );
  const noteDisplay = isNotSeen
    ? 'Absence from Ultra News’s monitored wire corpus records zero matching reports — never a ruling that this claim is false.'
    : sanitizeOgText(result.note?.trim() || '');

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          padding: '44px 60px 40px',
          background: PAPER,
          color: INK,
          fontFamily: 'Sans',
        }}
      >
        {/* 1. Masthead + Epistemic Verdict Pill */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingBottom: 16,
            borderBottom: `1px solid ${RULE}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <Wordmark size={26} />
            <div style={{ display: 'flex', width: 1, height: 22, background: RULE }} />
            <div
              style={{
                display: 'flex',
                fontFamily: 'Mono',
                fontSize: 13.5,
                letterSpacing: '0.11em',
                textTransform: 'uppercase',
                color: SUBTLE,
              }}
            >
              Verification Proof Card
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '8px 18px',
              borderRadius: 999,
              border: `1.5px solid ${visual.border}`,
              background: visual.bg,
              fontFamily: 'Mono',
              fontSize: 16,
              fontWeight: 500,
              color: visual.fg,
            }}
          >
            <div
              style={{
                display: 'flex',
                width: 9,
                height: 9,
                borderRadius: 999,
                background: visual.dot,
              }}
            />
            <span>{visual.label}</span>
          </div>
        </div>

        {/* 2. Audited Claim + Concise Epistemic Note */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              display: 'block',
              fontFamily: 'Serif',
              fontSize: claimHeadlineSize(claimDisplay),
              lineHeight: 1.07,
              letterSpacing: '-0.02em',
              color: INK,
              lineClamp: 3,
            }}
          >
            {`“${claimDisplay}”`}
          </div>
          {noteDisplay && (
            <div
              style={{
                display: 'block',
                fontSize: 19,
                lineHeight: 1.38,
                color: MUTED,
                lineClamp: 2,
                maxWidth: 1040,
              }}
            >
              {noteDisplay}
            </div>
          )}
        </div>

        {/* 3. Tri-Mass (b, u, d) Consensus Simplex + Conflict K */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '16px 20px',
            borderRadius: 10,
            border: `1px solid ${RULE}`,
            background: SURFACE_ELEVATED,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontFamily: 'Mono',
              fontSize: 13.5,
            }}
          >
            <div
              style={{
                display: 'flex',
                letterSpacing: '0.09em',
                textTransform: 'uppercase',
                color: SUBTLE,
              }}
            >
              {triMass.fromBackend
                ? 'Subjective Logic Consensus (b, u, d)'
                : isNotSeen
                  ? 'Epistemic Mass · Unobserved on Wire'
                  : 'Epistemic Consensus Mass (b, u, d)'}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
              <span style={{ color: VERIFIED_TEAL }}>
                {`b ${triMass.belief.toFixed(2)}`}
              </span>
              <span style={{ color: MUTED }}>
                {`u ${triMass.uncertainty.toFixed(2)}`}
              </span>
              <span style={{ color: triMass.disbelief > 0 ? WIRE_RED : SUBTLE }}>
                {`d ${triMass.disbelief.toFixed(2)}`}
              </span>
              {triMass.conflictK >= 0.05 && (
                <span style={{ color: WIRE_RED }}>
                  {`· Conflict K ${triMass.conflictK.toFixed(2)}`}
                </span>
              )}
            </div>
          </div>

          <TriMassBar
            belief={triMass.belief}
            uncertainty={triMass.uncertainty}
            disbelief={triMass.disbelief}
            width={1038}
            height={14}
          />

          {/* Origins vs Wire Reprints + Top Cited Domains */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              paddingTop: 4,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontFamily: 'Mono',
                fontSize: 14,
                color: INK,
              }}
            >
              <span>
                {`${independentOrigins} independent ${independentOrigins === 1 ? 'origin' : 'origins'}`}
              </span>
              <span style={{ color: SUBTLE }}>·</span>
              <span style={{ color: wireReprints > 0 ? SIGNAL_AMBER : SUBTLE }}>
                {`${wireReprints} wire ${wireReprints === 1 ? 'reprint' : 'reprints'} collapsed`}
              </span>
            </div>

            {shownDomains.length > 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {shownDomains.map((dom) => (
                  <div
                    key={dom}
                    style={{
                      display: 'flex',
                      padding: '3px 9px',
                      borderRadius: 6,
                      border: `1px solid ${RULE}`,
                      background: PAPER,
                      fontFamily: 'Mono',
                      fontSize: 12.5,
                      color: MUTED,
                    }}
                  >
                    {dom}
                  </div>
                ))}
                {extraDomains > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      fontFamily: 'Mono',
                      fontSize: 12.5,
                      color: SUBTLE,
                    }}
                  >
                    {`+${extraDomains}`}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', fontFamily: 'Mono', fontSize: 13, color: SUBTLE }}>
                {isNotSeen ? 'not_seen_on_wire is never false' : 'No cited desk domains'}
              </div>
            )}
          </div>
        </div>

        {/* 4. Archival Cryptographic Ledger Footer */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: `2px solid ${INK}`,
            paddingTop: 14,
            fontFamily: 'Mono',
            fontSize: 14,
            color: MUTED,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {shortProof ? (
              <>
                <span style={{ color: INK }}>{shortProof}</span>
                {hasEd25519 && (
                  <span style={{ color: VERIFIED_TEAL }}>· Ed25519 signed</span>
                )}
              </>
            ) : (
              <span>{result.methodology_version || 'ultra-news-verify'}</span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, color: SUBTLE }}>
            <span>{utcStamp}</span>
            <span>·</span>
            <span>{host}/verify</span>
          </div>
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts,
      headers: baseHeaders,
    }
  );
}
