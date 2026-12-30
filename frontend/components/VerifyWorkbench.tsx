"use client";

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { EditorialCard, Reveal } from '@/components/EditorialMotion';
import { EvidenceLensToggle, useEvidenceLens } from '@/components/EvidenceLensProvider';
import { ArrowRight, CheckIcon, DownloadIcon, LinkIcon } from '@/components/icons';
import { useGlassPointer } from '@/components/LiquidGlass';
import SourceLogo, { SourceLogoStack } from '@/components/SourceLogo';
import { EpistemicGauge } from '@/components/story/EpistemicGauge';
import ListenButton from '@/components/story/ListenButton';
import { VerificationReceiptTrigger } from '@/components/story/VerificationReceiptModal';
import VoiceInput from '@/components/VoiceInput';
import { verifyClaim } from '@/lib/api';
import { SITE_URL } from '@/lib/site';
import { relativeTime } from '@/lib/time';
import type {
  ClaimEvidenceLink,
  ClaimVerificationResult,
  VerificationSubClaim,
} from '@/lib/types';

/**
 * Interactive Atomic Claim Verification Workbench.
 *
 * Splits compound headlines into atomic propositions, checks each against
 * independent reporting origins (collapsing wire reprints), integrates
 * Subjective Logic `(b, d, u, K)` epistemic consensus and Ed25519 receipts,
 * generates shareable Proof Card PNGs, and never labels `not_seen_on_wire`
 * as false.
 */

const RECENT_STORAGE_KEY = 'ultranews:verify:recent';
const MAX_RECENT_CHECKS = 5;
const URL_SYNC_EVENT = 'ultranews:verify-url';

interface RecentCheck {
  claim: string;
  status: string;
  strength: string;
}

const STATUS_STYLE: Record<string, { label: string; badge: string; dot: string }> = {
  corroborated: {
    label: 'Corroborated',
    badge: 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]',
    dot: 'var(--verified-teal)',
  },
  developing: {
    label: 'Developing',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
    dot: 'var(--signal-amber)',
  },
  partially_supported: {
    label: 'Partially supported',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
    dot: 'var(--signal-amber)',
  },
  disputed: {
    label: 'Disputed',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
    dot: 'var(--wire-red)',
  },
  contradicted: {
    label: 'Contradicted',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
    dot: 'var(--wire-red)',
  },
  unsupported: {
    label: 'Attributed only',
    badge: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
    dot: 'var(--signal-amber)',
  },
  single_source_unconfirmed: {
    label: 'Single source',
    badge: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
    dot: 'var(--signal-amber)',
  },
  not_seen_on_wire: {
    label: 'Not seen on wire',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-subtle)]',
    dot: 'var(--foreground-subtle)',
  },
};

const STANCE_COLOR: Record<string, string> = {
  supports: 'text-[var(--verified-teal)]',
  contradicts: 'text-[var(--wire-red)]',
  attributes: 'text-[var(--signal-amber)]',
  mentions: 'text-[var(--foreground-subtle)]',
  contextualises: 'text-[var(--foreground-muted)]',
  unclear: 'text-[var(--foreground-subtle)]',
};

type BalanceBucket = 'supports' | 'attributes' | 'contradicts';
type CompoundBucket = 'corroborated' | 'developing' | 'disputed' | 'unseen';

interface DimensionSpec {
  id: 'strength' | 'freshness' | 'coverage';
  kicker: string;
  label: string;
  detail: string;
  steps: 0 | 1 | 2 | 3;
  colorVar: string;
}

// ==========================================================================
// Client URL & Reduced-Motion Subscriptions (SSR Hydration Safe)
// ==========================================================================

function readUrlQuery(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = new URLSearchParams(window.location.search).get('q');
    return typeof raw === 'string' ? raw.slice(0, 500) : '';
  } catch {
    return '';
  }
}

function subscribeUrlQuery(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('popstate', onStoreChange);
  window.addEventListener(URL_SYNC_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('popstate', onStoreChange);
    window.removeEventListener(URL_SYNC_EVENT, onStoreChange);
  };
}

function syncVerifyUrl(trimmed: string) {
  if (typeof window === 'undefined') return;
  try {
    const nextUrl = trimmed
      ? `/verify?q=${encodeURIComponent(trimmed)}`
      : '/verify';
    window.history.replaceState(null, '', nextUrl);
    window.dispatchEvent(new Event(URL_SYNC_EVENT));
  } catch {
    // Ignore History API restrictions in sandboxed contexts.
  }
}

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function subscribeReducedMotion(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', onStoreChange);
  return () => mq.removeEventListener('change', onStoreChange);
}

// ==========================================================================
// Formatting, Citations & Embed Builders
// ==========================================================================

function resolveProofHash(res: ClaimVerificationResult): string | null {
  const raw = res.proof_hash || res.verification_receipt?.proof_hash || '';
  const clean = raw.replace(/^sha256:/i, '').trim();
  return clean || null;
}

function formatShortHash(hash: string | null): string | null {
  if (!hash) return null;
  if (hash.length <= 16) return `sha256:${hash}`;
  return `sha256:${hash.slice(0, 10)}…${hash.slice(-4)}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getStrengthSpec(
  strength: ClaimVerificationResult['evidence_strength'],
  expandedStatus: string
): DimensionSpec {
  const contested = expandedStatus === 'disputed' || expandedStatus === 'contradicted';
  switch (strength) {
    case 'high':
      return {
        id: 'strength',
        kicker: 'Evidence strength',
        label: 'High',
        detail: '3+ independent reporting origins',
        steps: 3,
        colorVar: '--verified-teal',
      };
    case 'moderate':
      return {
        id: 'strength',
        kicker: 'Evidence strength',
        label: 'Moderate',
        detail: '2 origins or cautious sourcing',
        steps: 2,
        colorVar: '--signal-amber',
      };
    case 'limited':
      return {
        id: 'strength',
        kicker: 'Evidence strength',
        label: 'Limited',
        detail: contested ? 'Contested or refuted reports' : 'Single origin or official-only',
        steps: 1,
        colorVar: contested ? '--wire-red' : '--signal-amber',
      };
    default:
      return {
        id: 'strength',
        kicker: 'Evidence strength',
        label: 'Insufficient',
        detail: 'No verified wire match',
        steps: 0,
        colorVar: '--foreground-subtle',
      };
  }
}

function getFreshnessSpec(freshness: ClaimVerificationResult['freshness']): DimensionSpec {
  switch (freshness) {
    case 'breaking':
      return {
        id: 'freshness',
        kicker: 'Freshness',
        label: 'Breaking',
        detail: 'Updated within 2 hours',
        steps: 3,
        colorVar: '--wire-red',
      };
    case 'recent':
      return {
        id: 'freshness',
        kicker: 'Freshness',
        label: 'Recent',
        detail: 'Updated within 24 hours',
        steps: 3,
        colorVar: '--verified-teal',
      };
    case 'aging':
      return {
        id: 'freshness',
        kicker: 'Freshness',
        label: 'Aging',
        detail: '24–72 hour window',
        steps: 2,
        colorVar: '--signal-amber',
      };
    case 'stale':
      return {
        id: 'freshness',
        kicker: 'Freshness',
        label: 'Stale',
        detail: 'Older than 72 hours',
        steps: 1,
        colorVar: '--foreground-subtle',
      };
    default:
      return {
        id: 'freshness',
        kicker: 'Freshness',
        label: 'Unknown',
        detail: 'No matched timeline',
        steps: 0,
        colorVar: '--foreground-subtle',
      };
  }
}

function getCoverageSpec(coverage: ClaimVerificationResult['coverage_completeness']): DimensionSpec {
  switch (coverage) {
    case 'broad':
      return {
        id: 'coverage',
        kicker: 'Coverage',
        label: 'Broad',
        detail: 'Healthy multi-region feed reach',
        steps: 3,
        colorVar: '--verified-teal',
      };
    case 'partial':
      return {
        id: 'coverage',
        kicker: 'Coverage',
        label: 'Partial',
        detail: 'Degraded feeds or narrow scope',
        steps: 2,
        colorVar: '--signal-amber',
      };
    default:
      return {
        id: 'coverage',
        kicker: 'Coverage',
        label: 'Limited',
        detail: 'Feed outages or narrow reach',
        steps: 1,
        colorVar: '--wire-red',
      };
  }
}

function classifyCompoundBucket(sub: VerificationSubClaim): CompoundBucket {
  const status = sub.expanded_status || sub.status;
  if (status === 'corroborated') return 'corroborated';
  if (status === 'disputed' || status === 'contradicted') return 'disputed';
  if (status === 'not_seen_on_wire') return 'unseen';
  return 'developing';
}

function readRecentChecks(): RecentCheck[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.sessionStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentCheck =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as RecentCheck).claim === 'string' &&
          (item as RecentCheck).claim.trim().length >= 3 &&
          typeof (item as RecentCheck).status === 'string' &&
          typeof (item as RecentCheck).strength === 'string'
      )
      .slice(0, MAX_RECENT_CHECKS);
  } catch {
    return [];
  }
}

function writeRecentChecks(items: RecentCheck[]) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      RECENT_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_RECENT_CHECKS))
    );
  } catch {
    // Ignore storage quota or private-mode failures.
  }
}

function verificationToMarkdownCitation(
  res: ClaimVerificationResult,
  shareUrl: string,
  pngUrl: string,
  origin: string
): string {
  const overallLabel = (
    STATUS_STYLE[res.expanded_status] ??
    STATUS_STYLE[res.verdict] ??
    STATUS_STYLE.not_seen_on_wire
  ).label;
  const proofHash = resolveProofHash(res);

  const lines = [
    `# Ultra News · Claim Verification Citation`,
    '',
    `- **Claim:** ${res.claim}`,
    `- **Verdict:** ${overallLabel} (\`${res.expanded_status}\` / tier \`${res.verdict}\`)`,
    `- **Dimensions:** Strength \`${res.evidence_strength}\` · Freshness \`${res.freshness}\` · Coverage \`${res.coverage_completeness}\``,
  ];

  if (res.epistemic) {
    lines.push(
      `- **Subjective Logic (b, u, d, K):** belief \`${res.epistemic.belief.toFixed(2)}\`, uncertainty \`${res.epistemic.uncertainty.toFixed(2)}\`, disbelief \`${res.epistemic.disbelief.toFixed(2)}\`, conflict K \`${res.epistemic.conflict_k.toFixed(2)}\``
    );
  }
  if (proofHash) {
    const sigSuffix = res.verification_receipt?.signature ? ' (Ed25519 signed)' : '';
    lines.push(`- **Proof hash:** \`sha256:${proofHash}\`${sigSuffix}`);
  }
  lines.push(
    `- **Methodology:** ${res.methodology_version}`,
    `- **Checked at:** ${res.generated_at}`,
    `- **Audit permalink:** ${shareUrl}`,
    `- **Proof Card PNG:** ${pngUrl}`,
    '',
    `## Assessment`,
    res.note,
    ''
  );

  if (res.syndication_warning) {
    lines.push(`> ${res.syndication_warning}`, '');
  }

  const citedUrls = new Map<string, { outlet: string; origin: string; stance: string }>();

  if (res.sub_claims.length > 0) {
    lines.push(`## Atomic Sub-Claims (${res.sub_claims.length})`);
    res.sub_claims.forEach((sc) => {
      lines.push(
        `- **[${sc.expanded_status}]** ${sc.text} (${sc.independence_group_count} independent reporting origin${sc.independence_group_count === 1 ? '' : 's'}, strength: ${sc.evidence_strength})`
      );
      for (const ev of sc.evidence_sample ?? []) {
        if (ev.url && !citedUrls.has(ev.url)) {
          citedUrls.set(ev.url, {
            outlet: ev.outlet,
            origin: ev.is_syndicated
              ? `wire reprint${ev.wire_credit ? ` (${ev.wire_credit})` : ''}`
              : ev.origin,
            stance: ev.stance,
          });
        }
        const excerptPart = ev.span_excerpt ? ` — “${ev.span_excerpt}”` : '';
        lines.push(
          `  - [${ev.stance}] [${ev.outlet}](${ev.url}) (${ev.origin})${excerptPart}`
        );
      }
    });
    lines.push('');
  }

  if (citedUrls.size > 0) {
    lines.push(`## Cited Source URLs`);
    for (const [url, meta] of citedUrls.entries()) {
      lines.push(`- [${meta.outlet}](${url}) — ${meta.stance}, ${meta.origin}`);
    }
    lines.push('');
  }

  if (res.related_matches.length > 0) {
    lines.push(`## Matched Wire Room Stories`);
    for (const m of res.related_matches) {
      const orig = m.original_reporting_count ?? m.independent_count;
      lines.push(
        `- [${m.title}](${origin}/story/${m.slug}) — ${m.independent_count} publishers (${orig} original)`
      );
    }
    lines.push('');
  }

  if (res.limitations.length > 0) {
    lines.push(`## Epistemic Limitations`);
    for (const lim of res.limitations) lines.push(`- ${lim}`);
  }
  return lines.join('\n');
}

function buildEmbeddableHtmlSnippet(
  res: ClaimVerificationResult,
  shareUrl: string,
  pngUrl: string
): string {
  const overallLabel = (
    STATUS_STYLE[res.expanded_status] ??
    STATUS_STYLE[res.verdict] ??
    STATUS_STYLE.not_seen_on_wire
  ).label;
  const proofHash = resolveProofHash(res);
  const shortHash = formatShortHash(proofHash);
  const primaryMatch = res.lead_match ?? res.related_matches[0] ?? null;
  const maxSubOrigins = res.sub_claims.reduce(
    (max, sc) => Math.max(max, sc.independence_group_count || 0),
    0
  );
  const originCount =
    primaryMatch?.original_reporting_count ??
    primaryMatch?.independent_count ??
    maxSubOrigins;

  const escapedClaim = escapeHtml(res.claim);
  const escapedLabel = escapeHtml(overallLabel);
  const escapedShareUrl = escapeHtml(shareUrl);
  const escapedPngUrl = escapeHtml(pngUrl);
  const metaParts = [
    `Verdict: ${escapedLabel}`,
    `${originCount} independent ${originCount === 1 ? 'origin' : 'origins'}`,
    ...(shortHash ? [escapeHtml(shortHash)] : []),
  ];

  return [
    `<figure style="margin:0;max-width:640px;border:1px solid #e2e2de;border-radius:12px;overflow:hidden;background:#f8f8f6;font-family:system-ui,-apple-system,sans-serif;color:#111214;">`,
    `  <a href="${escapedShareUrl}" target="_blank" rel="noopener noreferrer" style="display:block;text-decoration:none;color:inherit;">`,
    `    <img src="${escapedPngUrl}" alt="Ultra News Verification Proof Card: ${escapedLabel} — ${escapedClaim}" width="1200" height="630" style="display:block;width:100%;height:auto;border-bottom:1px solid #e2e2de;" loading="lazy" />`,
    `  </a>`,
    `  <figcaption style="padding:10px 14px;font-size:12px;line-height:1.45;color:#494d54;display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;">`,
    `    <span>${metaParts.join(' · ')}</span>`,
    `    <a href="${escapedShareUrl}" target="_blank" rel="noopener noreferrer" style="color:#0f5678;text-decoration:underline;">Inspect audit on Ultra News</a>`,
    `  </figcaption>`,
    `</figure>`,
  ].join('\n');
}

function buildVerdictNarration(res: ClaimVerificationResult): string {
  const overallLabel = (
    STATUS_STYLE[res.expanded_status] ??
    STATUS_STYLE[res.verdict] ??
    STATUS_STYLE.not_seen_on_wire
  ).label;
  const parts: string[] = [
    `Verification verdict: ${overallLabel}. Evidence strength is ${res.evidence_strength}, freshness is ${res.freshness}, and coverage is ${res.coverage_completeness}.`,
  ];

  const primaryMatch = res.lead_match ?? res.related_matches[0] ?? null;
  const maxSubOrigins = res.sub_claims.reduce(
    (max, sc) => Math.max(max, sc.independence_group_count || 0),
    0
  );
  const originCount =
    primaryMatch?.original_reporting_count ??
    primaryMatch?.independent_count ??
    maxSubOrigins;
  const reprints = primaryMatch?.wire_reprints ?? 0;

  if (originCount > 0) {
    const originPhrase = `${originCount} independent reporting ${originCount === 1 ? 'origin' : 'origins'}`;
    if (reprints > 0) {
      parts.push(
        `Based on ${originPhrase}, with ${reprints} syndicated wire ${reprints === 1 ? 'reprint' : 'reprints'} collapsed.`
      );
    } else {
      parts.push(`Based on ${originPhrase}.`);
    }
  }

  if (res.note?.trim()) {
    parts.push(res.note.trim());
  }

  if (res.syndication_warning?.trim()) {
    parts.push(res.syndication_warning.trim());
  }

  if (res.sub_claims.length > 0) {
    res.sub_claims.slice(0, 6).forEach((sc, i) => {
      const subLabel = (
        STATUS_STYLE[sc.expanded_status] ??
        STATUS_STYLE[sc.status] ??
        STATUS_STYLE.not_seen_on_wire
      ).label;
      const scOrigins = sc.independence_group_count || 0;
      const originPhrase =
        scOrigins > 0
          ? `${scOrigins} independent ${scOrigins === 1 ? 'origin' : 'origins'}`
          : 'no independent origins on the wire';
      const officialNote = sc.primary_source_only ? ', attributed or official source only' : '';
      parts.push(`Claim ${i + 1}: ${subLabel}, ${originPhrase}${officialNote}. ${sc.text.trim()}`);
    });
  }

  return parts.join(' ');
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ==========================================================================
// Stageshow Token-Native Interactive Verification Preview (Idle State)
// ==========================================================================

interface SpecimenBeat {
  id: 'input' | 'collapse' | 'epistemic' | 'proof';
  shortLabel: string;
  stageBadge: string;
  durationMs: number;
}

const SPECIMEN_BEATS: readonly SpecimenBeat[] = [
  {
    id: 'input',
    shortLabel: 'Input Claim',
    stageBadge: 'Decomposing atomic propositions',
    durationMs: 3000,
  },
  {
    id: 'collapse',
    shortLabel: 'Wire Collapse',
    stageBadge: '6 dispatches → 4 independent origins',
    durationMs: 3200,
  },
  {
    id: 'epistemic',
    shortLabel: 'Newsroom Agreement',
    stageBadge: 'Confirmed vs. open details scored',
    durationMs: 3400,
  },
  {
    id: 'proof',
    shortLabel: 'Verified Snapshot',
    stageBadge: 'Corroborated · Tamper-proof receipt sealed',
    durationMs: 4200,
  },
] as const;

const SPECIMEN_CLAIM =
  'ECB held its deposit rate at 2.5% while eurozone services inflation eased to 3.1%';

const SPECIMEN_ORIGINS = [
  { domain: 'ecb.europa.eu', name: 'ECB', role: 'Primary release', lag: 't=0' },
  { domain: 'reuters.com', name: 'Reuters', role: 'Wire origin', lag: '+4m' },
  { domain: 'ft.com', name: 'Financial Times', role: 'Independent', lag: '+19m' },
  { domain: 'bbci.co.uk', name: 'BBC News', role: 'Independent', lag: '+31m' },
] as const;

const SPECIMEN_WIRE_REPRINTS = [
  { domain: 'euronews.com', name: 'Euronews' },
  { domain: 'france24.com', name: 'France 24' },
];

function VerificationStageshowPreview({
  sampleClaim,
  onTryLive,
}: {
  sampleClaim?: string;
  onTryLive?: (claim: string) => void;
}) {
  const hatchId = useId();
  const { isMath } = useEvidenceLens();
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    readReducedMotion,
    () => true
  );

  // Poster frame is Beat 4 (index 3) so SSR, thumbnails, and reduced-motion
  // visitors immediately see the full completed verification story.
  const [beatIndex, setBeatIndex] = useState(3);
  const [paused, setPaused] = useState(false);
  const [hoverPaused, setHoverPaused] = useState(false);
  const [hasStartedCycle, setHasStartedCycle] = useState(false);

  // When motion is allowed, transition calmly into Beat 1 shortly after mount
  // so visitors watch the 4-beat progression unfold with clear causality.
  useEffect(() => {
    if (reducedMotion || paused || hasStartedCycle) return;
    const starter = window.setTimeout(() => {
      setBeatIndex(0);
      setHasStartedCycle(true);
    }, 900);
    return () => window.clearTimeout(starter);
  }, [reducedMotion, paused, hasStartedCycle]);

  useEffect(() => {
    if (reducedMotion || paused || hoverPaused || !hasStartedCycle) return;
    const activeBeat = SPECIMEN_BEATS[beatIndex] ?? SPECIMEN_BEATS[3];
    const timer = window.setTimeout(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setBeatIndex((prev) => (prev + 1) % SPECIMEN_BEATS.length);
    }, activeBeat.durationMs);
    return () => window.clearTimeout(timer);
  }, [beatIndex, reducedMotion, paused, hoverPaused, hasStartedCycle]);

  const effectiveBeat = reducedMotion && !hasStartedCycle ? 3 : beatIndex;
  const activeSpec = SPECIMEN_BEATS[effectiveBeat] ?? SPECIMEN_BEATS[3];
  const showCollapse = effectiveBeat >= 1;
  const showEpistemic = effectiveBeat >= 2;
  const showProof = effectiveBeat >= 3;

  const handleSelectBeat = (idx: number) => {
    setHasStartedCycle(true);
    setPaused(true);
    setBeatIndex(idx);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      handleSelectBeat((idx + 1) % SPECIMEN_BEATS.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      handleSelectBeat((idx - 1 + SPECIMEN_BEATS.length) % SPECIMEN_BEATS.length);
    }
  };

  return (
    <section
      aria-label="Interactive verification pipeline preview"
      onMouseEnter={() => setHoverPaused(true)}
      onMouseLeave={() => setHoverPaused(false)}
      onFocus={() => setHoverPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setHoverPaused(false);
        }
      }}
      className="mt-8 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]"
    >
      {/* Top Specimen Instrument Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)]/55 px-4 py-2.5 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
            Audit specimen
          </span>
          <span className="font-data text-[10px] text-[var(--border-strong)]" aria-hidden="true">
            /
          </span>
          <div
            role="tablist"
            aria-label="Verification pipeline stages"
            className="flex flex-wrap items-center gap-1"
          >
            {SPECIMEN_BEATS.map((beat, idx) => {
              const active = effectiveBeat === idx;
              const passed = effectiveBeat > idx;
              return (
                <button
                  key={beat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectBeat(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] transition-[border-color,background-color,color] duration-[160ms] ease-[var(--ease-out)] motion-reduce:transition-none ${
                    active
                      ? 'border-[var(--foreground)] bg-[var(--surface-elevated)] font-medium text-[var(--foreground)]'
                      : passed
                        ? 'border-[var(--border)] bg-transparent text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                        : 'border-transparent bg-transparent text-[var(--foreground-subtle)] hover:border-[var(--border)] hover:text-[var(--foreground-muted)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-[160ms] ease-[var(--ease-out)] motion-reduce:transition-none"
                    style={{
                      backgroundColor: active
                        ? idx === 1
                          ? 'var(--signal-amber)'
                          : 'var(--verified-teal)'
                        : passed
                          ? 'var(--verified-teal)'
                          : 'var(--border-strong)',
                    }}
                  />
                  <span>{beat.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!reducedMotion && (
            <button
              type="button"
              onClick={() => {
                setHasStartedCycle(true);
                setPaused((v) => !v);
              }}
              aria-pressed={paused}
              className="font-data rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-0.5 text-[10.5px] text-[var(--foreground-muted)] transition-[border-color,color] duration-[150ms] ease-[var(--ease-out)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
            >
              {paused ? 'Resume' : 'Pause'}
            </button>
          )}
          {sampleClaim && onTryLive && (
            <button
              type="button"
              onClick={() => onTryLive(sampleClaim)}
              className="font-data inline-flex items-center gap-1 text-[10.5px] text-[var(--accent)] hover:underline"
            >
              <span>Run live check</span>
              <ArrowRight size={10} />
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Column Archival Dossier Stage (Collapses Cleanly on Mobile) */}
      <div className="grid grid-cols-1 divide-y divide-[var(--border)] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* Left Canvas: Claim -> Atomic Split -> Wire Collapse */}
        <div className="min-w-0 p-4 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-data inline-flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full transition-colors duration-[180ms] ease-[var(--ease-out)] motion-reduce:transition-none"
                style={{
                  backgroundColor: showProof
                    ? 'var(--verified-teal)'
                    : showEpistemic
                      ? 'var(--verified-teal)'
                      : showCollapse
                        ? 'var(--signal-amber)'
                        : 'var(--foreground-subtle)',
                }}
              />
              {activeSpec.stageBadge}
            </span>
            <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
              2 propositions
            </span>
          </div>

          <p className="font-display mt-2.5 text-[clamp(1.25rem,1.4vw+0.78rem,1.62rem)] leading-[1.2] text-[var(--foreground)]">
            “{SPECIMEN_CLAIM}”
          </p>

          {/* Beat 1+: Atomic Propositions */}
          <div className="mt-4 space-y-2 border-t border-[var(--border)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)]/65 px-3 py-2">
              <span className="text-[13px] text-[var(--foreground)]">
                ECB held its deposit rate at 2.5%
              </span>
              <span
                className={`font-data shrink-0 rounded-full border px-2 py-0.5 text-[10px] tabular-nums transition-[border-color,background-color,color] duration-[200ms] ease-[var(--ease-out)] motion-reduce:transition-none ${
                  showEpistemic
                    ? 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]'
                    : showCollapse
                      ? 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground)]'
                      : 'border-[var(--border)] bg-transparent text-[var(--foreground-subtle)]'
                }`}
              >
                {showEpistemic
                  ? 'Corroborated · b 0.88'
                  : showCollapse
                    ? '4 independent origins'
                    : 'Atomic split'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)]/65 px-3 py-2">
              <span className="text-[13px] text-[var(--foreground)]">
                Eurozone services inflation eased to 3.1%
              </span>
              <span
                className={`font-data shrink-0 rounded-full border px-2 py-0.5 text-[10px] tabular-nums transition-[border-color,background-color,color] duration-[200ms] ease-[var(--ease-out)] motion-reduce:transition-none ${
                  showEpistemic
                    ? 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/10 text-[var(--signal-amber)]'
                    : showCollapse
                      ? 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground)]'
                      : 'border-[var(--border)] bg-transparent text-[var(--foreground-subtle)]'
                }`}
              >
                {showEpistemic
                  ? 'Hedged · K 0.09'
                  : showCollapse
                    ? '2 origins · 1 hedged'
                    : 'Atomic split'}
              </span>
            </div>
          </div>

          {/* Beat 2+: Independent Origins vs Collapsed Wire Reprints */}
          <div
            className="mt-4 border-t border-[var(--border)] pt-4 transition-[opacity,transform] duration-[240ms] ease-[var(--ease-out)] motion-reduce:transition-none"
            style={{
              opacity: showCollapse ? 1 : 0.32,
              transform: showCollapse ? 'translateY(0)' : 'translateY(3px)',
            }}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                Independent origins
              </span>
              <span className="font-data text-[10.5px] tabular-nums text-[var(--signal-amber)]">
                {showCollapse ? '2 syndicated reprints collapsed → Reuters' : 'Awaiting provenance'}
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {SPECIMEN_ORIGINS.map((desk) => (
                <span
                  key={desk.domain}
                  className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--background)]/75 px-2.5 py-1 text-[11px] text-[var(--foreground)]"
                >
                  <SourceLogo domain={desk.domain} name={desk.name} size="xs" />
                  <span>{desk.name}</span>
                  <span className="text-[10px] text-[var(--foreground-subtle)]">{desk.lag}</span>
                </span>
              ))}

              <span className="font-data inline-flex items-center gap-1.5 rounded-full border border-dashed border-[var(--signal-amber)]/55 bg-[var(--signal-amber)]/8 px-2.5 py-1 text-[10.5px] text-[var(--signal-amber)]">
                <SourceLogoStack
                  sources={SPECIMEN_WIRE_REPRINTS}
                  max={2}
                  size="xs"
                  showOverflow={false}
                  ringClassName="ring-1 ring-[var(--surface-elevated)]"
                />
                <span>2 wire reprints collapsed</span>
              </span>
            </div>
          </div>
        </div>

        {/* Right Telemetry Rail: Plain-English Agreement / Subjective Logic (b, u, d, K) + Verification Receipt */}
        <div className="flex min-w-0 flex-col justify-between gap-5 bg-[var(--surface)]/30 p-4 sm:p-6 lg:col-span-5">
          {/* Beat 3+: Agreement Bar & Newsroom Tension */}
          <div
            className="transition-[opacity,transform] duration-[240ms] ease-[var(--ease-out)] motion-reduce:transition-none"
            style={{
              opacity: showEpistemic ? 1 : 0.34,
              transform: showEpistemic ? 'translateY(0)' : 'translateY(3px)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                {isMath ? 'Consensus simplex (b, u, d)' : 'Agreement across newsrooms'}
              </span>
              <div className="flex items-center gap-2">
                <span className="font-data text-[11px] font-medium text-[var(--verified-teal)]">
                  {showEpistemic ? 'Confirmed' : 'Pending'}
                </span>
                <EvidenceLensToggle size="xs" />
              </div>
            </div>

            <div className="mt-2.5">
              <svg
                viewBox="0 0 320 12"
                preserveAspectRatio="none"
                className="block h-3 w-full overflow-hidden rounded-full border border-[var(--border-strong)]"
                role="img"
                aria-label={
                  showEpistemic
                    ? 'Specimen consensus: 81% confirmed, 14% still open, 5% contradicted'
                    : 'Specimen consensus awaiting evidence'
                }
              >
                <defs>
                  <pattern
                    id={hatchId}
                    width="6"
                    height="6"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect width="6" height="6" fill="var(--surface)" />
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="6"
                      stroke="var(--border-strong)"
                      strokeWidth="1.4"
                    />
                  </pattern>
                </defs>
                <rect x="0" y="0" width="320" height="12" fill={`url(#${hatchId})`} />
                <g
                  className="origin-left transition-transform duration-[280ms] ease-[var(--ease-out)] motion-reduce:transition-none"
                  style={{ transform: showEpistemic ? 'scaleX(1)' : 'scaleX(0.01)' }}
                >
                  <rect x="0" y="0" width="259" height="12" fill="var(--verified-teal)" />
                  <rect x="304" y="0" width="16" height="12" fill="var(--wire-red)" />
                </g>
              </svg>
            </div>

            <div className="font-data mt-2.5 grid grid-cols-3 gap-2 text-[11px] tabular-nums">
              <div>
                <span className="block text-[9.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                  {isMath ? 'Belief b' : 'Confirmed'}
                </span>
                <span className="font-semibold text-[var(--verified-teal)]">
                  {showEpistemic ? (isMath ? '0.81' : '81%') : isMath ? '0.00' : '0%'}
                </span>
              </div>
              <div>
                <span className="block text-[9.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                  {isMath ? 'Unverified u' : 'Still open'}
                </span>
                <span className="font-semibold text-[var(--foreground)]">
                  {showEpistemic ? (isMath ? '0.14' : '14%') : isMath ? '1.00' : '100%'}
                </span>
              </div>
              <div>
                <span className="block text-[9.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                  {isMath ? 'Contradicted d' : 'Contradicted'}
                </span>
                <span className="font-semibold text-[var(--wire-red)]">
                  {showEpistemic ? (isMath ? '0.05' : '5%') : isMath ? '0.00' : '0%'}
                </span>
              </div>
            </div>

            <div className="mt-3 rounded-[8px] border-l-2 border-[var(--signal-amber)] bg-[var(--background)]/75 py-1.5 pl-2.5 pr-2">
              <p className="text-[11.5px] leading-relaxed text-[var(--foreground-muted)]">
                <strong className="font-semibold text-[var(--signal-amber)]">
                  {isMath ? 'Conflict K = 0.09' : 'Minor newsroom tension'}
                </strong>{' '}
                — 1 outlet hedged the services inflation figure, so confirmation stays capped rather
                than averaged away.
              </p>
            </div>
          </div>

          {/* Beat 4: Tamper-Proof Verification Snapshot */}
          <div
            className="border-t border-[var(--border)] pt-4 transition-[opacity,transform] duration-[240ms] ease-[var(--ease-out)] motion-reduce:transition-none"
            style={{
              opacity: showProof ? 1 : 0.34,
              transform: showProof ? 'translateY(0)' : 'translateY(3px)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                {isMath ? 'Ed25519 verification receipt' : 'Tamper-proof snapshot'}
              </span>
              <span className="font-data inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--verified-teal)]">
                {showProof && <CheckIcon size={10} />}
                <span>{showProof ? 'Verified' : 'Unsealed'}</span>
              </span>
            </div>

            <div className="font-data mt-2 space-y-1 text-[11px] tabular-nums text-[var(--foreground-muted)]">
              {isMath ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--foreground-subtle)]">Merkle proof</span>
                    <code className="text-[var(--foreground)]">sha256:4c91e7a0…9b3d</code>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--foreground-subtle)]">Signature</span>
                    <span className="text-[var(--foreground)]">RFC 9162 · Ed25519</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--foreground-subtle)]">Unseen rule</span>
                    <span className="text-[var(--foreground-subtle)]">not_seen_on_wire ≠ false</span>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--foreground-subtle)]">Record integrity</span>
                    <span className="text-[var(--foreground)]">Cryptographically sealed</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--foreground-subtle)]">Missing coverage</span>
                    <span className="text-[var(--foreground)]">Marked open, never false</span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ==========================================================================
// Result Instruments
// ==========================================================================

function DimensionCards({ result }: { result: ClaimVerificationResult }) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setArmed(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const cards = [
    getStrengthSpec(result.evidence_strength, result.expanded_status),
    getFreshnessSpec(result.freshness),
    getCoverageSpec(result.coverage_completeness),
  ];

  return (
    <div
      className="mt-5 grid grid-cols-1 divide-y divide-[var(--border)] border-y border-[var(--border)] sm:grid-cols-3 sm:divide-x sm:divide-y-0"
      aria-label="Verification dimensions"
    >
      {cards.map((card, cardIdx) => (
        <div
          key={card.id}
          className="min-w-0 py-3.5 first:pt-3.5 last:pb-3.5 sm:px-4 sm:py-4 sm:first:pl-0 sm:last:pr-0"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              {card.kicker}
            </span>
            <span
              className="font-data text-[12px] font-semibold"
              style={{ color: `var(${card.colorVar})` }}
            >
              {card.label}
            </span>
          </div>

          <div
            className="mt-2.5 flex items-center gap-1.5"
            role="meter"
            aria-label={`${card.kicker}: ${card.label}`}
            aria-valuemin={0}
            aria-valuemax={3}
            aria-valuenow={card.steps}
            aria-valuetext={`${card.label} — ${card.detail}`}
          >
            {[0, 1, 2].map((stepIdx) => {
              const active = stepIdx < card.steps;
              const delayMs = cardIdx * 55 + stepIdx * 45;
              return (
                <span
                  key={stepIdx}
                  className="relative h-1.5 flex-1 overflow-hidden rounded-[2px] bg-[var(--border)]"
                >
                  {active && (
                    <span
                      className="block h-full w-full origin-left rounded-[2px] transition-[transform,opacity] duration-[280ms] ease-[var(--ease-out)] motion-reduce:transition-none"
                      style={{
                        transform: armed ? 'scaleX(1)' : 'scaleX(0.15)',
                        opacity: armed ? 1 : 0.35,
                        transitionDelay: `${delayMs}ms`,
                        backgroundColor: `var(${card.colorVar})`,
                      }}
                    />
                  )}
                </span>
              );
            })}
          </div>

          <p className="font-data mt-2 truncate text-[10.5px] text-[var(--foreground-subtle)]">
            {card.detail}
          </p>
        </div>
      ))}
    </div>
  );
}

function EvidenceBalanceGauge({ result }: { result: ClaimVerificationResult }) {
  const [selectedBucket, setSelectedBucket] = useState<BalanceBucket | null>(null);

  const balance = useMemo(() => {
    const groups: Record<BalanceBucket, ClaimEvidenceLink[]> = {
      supports: [],
      attributes: [],
      contradicts: [],
    };
    for (const sc of result.sub_claims ?? []) {
      for (const ev of sc.evidence_sample ?? []) {
        if (ev.stance === 'supports') {
          groups.supports.push(ev);
        } else if (ev.stance === 'attributes') {
          groups.attributes.push(ev);
        } else if (ev.stance === 'contradicts') {
          groups.contradicts.push(ev);
        }
      }
    }
    const total =
      groups.supports.length + groups.attributes.length + groups.contradicts.length;
    return { groups, total };
  }, [result]);

  const isNotSeen =
    result.expanded_status === 'not_seen_on_wire' || result.verdict === 'not_seen_on_wire';

  const segments: {
    key: BalanceBucket;
    label: string;
    shortLabel: string;
    count: number;
    colorVar: string;
  }[] = [
    {
      key: 'supports',
      label: 'Supports',
      shortLabel: 'Supports',
      count: balance.groups.supports.length,
      colorVar: '--verified-teal',
    },
    {
      key: 'attributes',
      label: 'Attributes / Official-only',
      shortLabel: 'Attributes',
      count: balance.groups.attributes.length,
      colorVar: '--signal-amber',
    },
    {
      key: 'contradicts',
      label: 'Contradicts',
      shortLabel: 'Contradicts',
      count: balance.groups.contradicts.length,
      colorVar: '--wire-red',
    },
  ];

  const activeItems = selectedBucket ? balance.groups[selectedBucket] : [];
  const activeSegment = selectedBucket
    ? segments.find((seg) => seg.key === selectedBucket) ?? null
    : null;

  let cursor = 0;
  const svgBars =
    balance.total > 0
      ? segments
          .filter((seg) => seg.count > 0)
          .map((seg) => {
            const width = (seg.count / balance.total) * 100;
            const x = cursor;
            cursor += width;
            return { ...seg, x, width };
          })
      : [];

  return (
    <div className="pt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
          Evidence stance balance
        </span>
        <span className="font-data text-[11px] tabular-nums text-[var(--foreground-muted)]">
          {balance.total > 0
            ? `${balance.total} sampled evidence ${balance.total === 1 ? 'link' : 'links'}`
            : '0 sampled evidence links'}
        </span>
      </div>

      {balance.total === 0 ? (
        <div className="mt-2.5">
          <svg
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            className="h-2 w-full overflow-hidden rounded-full"
            role="img"
            aria-label="Zero sampled evidence links in the monitored wire corpus"
          >
            <rect
              x="0"
              y="0"
              width="100"
              height="6"
              rx="3"
              fill="var(--surface-sunken)"
            />
            <line
              x1="2"
              y1="3"
              x2="98"
              y2="3"
              stroke="var(--border-strong)"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          </svg>
          <p className="font-data mt-2 text-[11px] leading-relaxed text-[var(--foreground-subtle)]">
            {isNotSeen
              ? 'Zero matching evidence links in monitored feeds — not_seen_on_wire records absence from the wire corpus, never proof that a claim is false.'
              : 'No article-level stance links were attached to this cluster summary.'}
          </p>
        </div>
      ) : (
        <>
          <div className="mt-2.5 overflow-hidden rounded-full bg-[var(--surface-sunken)]">
            <svg
              viewBox="0 0 100 8"
              preserveAspectRatio="none"
              className="block h-2.5 w-full"
              role="img"
              aria-label={`Evidence stance balance: ${balance.groups.supports.length} supports, ${balance.groups.attributes.length} attributes, ${balance.groups.contradicts.length} contradicts`}
            >
              {svgBars.map((bar, idx) => {
                const dimmed = selectedBucket !== null && selectedBucket !== bar.key;
                const gap = svgBars.length > 1 && idx < svgBars.length - 1 ? 0.6 : 0;
                return (
                  <rect
                    key={bar.key}
                    x={bar.x}
                    y={0}
                    width={Math.max(0.5, bar.width - gap)}
                    height={8}
                    fill={`var(${bar.colorVar})`}
                    opacity={dimmed ? 0.28 : 1}
                    className="cursor-pointer transition-opacity duration-200 ease-[var(--ease-out)]"
                    onClick={() =>
                      setSelectedBucket((prev) => (prev === bar.key ? null : bar.key))
                    }
                  >
                    <title>
                      {bar.label}: {bar.count} ({Math.round((bar.count / balance.total) * 100)}%)
                    </title>
                  </rect>
                );
              })}
            </svg>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {segments.map((seg) => {
              const pct = Math.round((seg.count / balance.total) * 100);
              const isSelected = selectedBucket === seg.key;
              return (
                <button
                  key={seg.key}
                  type="button"
                  disabled={seg.count === 0}
                  aria-pressed={isSelected}
                  onClick={() =>
                    setSelectedBucket((prev) => (prev === seg.key ? null : seg.key))
                  }
                  className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] tabular-nums transition-[border-color,background-color,color] duration-[160ms] ease-[var(--ease-out)] disabled:cursor-default disabled:opacity-40 ${
                    isSelected
                      ? 'border-[var(--foreground)] bg-[var(--surface-elevated)] text-[var(--foreground)]'
                      : 'border-[var(--border)] bg-[var(--background)]/55 text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: `var(${seg.colorVar})` }}
                    aria-hidden="true"
                  />
                  <span>{seg.shortLabel}</span>
                  <strong className="font-semibold text-[var(--foreground)]">{seg.count}</strong>
                  <span className="text-[var(--foreground-subtle)]">({pct}%)</span>
                </button>
              );
            })}
            {selectedBucket && (
              <button
                type="button"
                onClick={() => setSelectedBucket(null)}
                className="font-data ml-auto text-[10.5px] text-[var(--foreground-subtle)] underline underline-offset-2 transition-colors hover:text-[var(--foreground)]"
              >
                Clear filter
              </button>
            )}
          </div>

          {activeSegment && activeItems.length > 0 && (
            <div
              className="mt-3 border-l-2 bg-[var(--background)]/65 py-2.5 pl-3.5 pr-3"
              style={{ borderLeftColor: `var(${activeSegment.colorVar})` }}
            >
              <p
                className="font-data text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: `var(${activeSegment.colorVar})` }}
              >
                {activeSegment.label} ({activeItems.length})
              </p>
              <ul className="mt-1.5 space-y-2">
                {activeItems.slice(0, 4).map((ev, i) => (
                  <li key={`${ev.url}-${i}`} className="min-w-0 text-[12px]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <a
                        href={ev.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-cursor="external"
                        className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)] hover:underline"
                      >
                        <SourceLogo domain={ev.publisher_domain || ev.url} name={ev.outlet} size="xs" />
                        <span>{ev.outlet} ↗</span>
                      </a>
                      <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                        {ev.is_syndicated
                          ? `wire reprint${ev.wire_credit ? ` (${ev.wire_credit})` : ''}`
                          : ev.origin === 'primary_source'
                            ? 'primary source'
                            : 'original reporting'}
                      </span>
                    </div>
                    {ev.span_excerpt && (
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] text-[var(--foreground-muted)]">
                        “{ev.span_excerpt}”
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function CompoundClaimStrip({
  subClaims,
  activeFilter,
  onSelectFilter,
}: {
  subClaims: VerificationSubClaim[];
  activeFilter: CompoundBucket | null;
  onSelectFilter: (bucket: CompoundBucket | null) => void;
}) {
  const counts: Record<CompoundBucket, number> = {
    corroborated: 0,
    developing: 0,
    disputed: 0,
    unseen: 0,
  };

  for (const sc of subClaims) {
    counts[classifyCompoundBucket(sc)] += 1;
  }

  const total = subClaims.length;
  const buckets: { key: CompoundBucket; label: string; count: number; colorVar: string }[] = [
    { key: 'corroborated', label: 'Corroborated', count: counts.corroborated, colorVar: '--verified-teal' },
    { key: 'developing', label: 'Developing', count: counts.developing, colorVar: '--signal-amber' },
    { key: 'disputed', label: 'Disputed', count: counts.disputed, colorVar: '--wire-red' },
    { key: 'unseen', label: 'Unseen', count: counts.unseen, colorVar: '--foreground-subtle' },
  ];

  return (
    <div
      className="mt-4 border-y border-[var(--border)] py-3.5"
      aria-label="Compound claim proposition summary"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
          Compound claim split · {total} atomic propositions
        </span>
        {activeFilter && (
          <button
            type="button"
            onClick={() => onSelectFilter(null)}
            className="font-data text-[10.5px] text-[var(--foreground-subtle)] underline underline-offset-2 transition-colors hover:text-[var(--foreground)]"
          >
            Show all ({total})
          </button>
        )}
      </div>

      <div
        className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
        role="img"
        aria-label={`${counts.corroborated} corroborated, ${counts.developing} developing, ${counts.disputed} disputed, ${counts.unseen} unseen propositions`}
      >
        {buckets
          .filter((b) => b.count > 0)
          .map((b) => (
            <div
              key={b.key}
              style={{
                width: `${(b.count / total) * 100}%`,
                backgroundColor: `var(${b.colorVar})`,
                opacity: activeFilter && activeFilter !== b.key ? 0.3 : 1,
              }}
              className="h-full border-r border-[var(--background)] transition-opacity duration-200 ease-[var(--ease-out)] last:border-r-0"
            />
          ))}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {buckets.map((b) => {
          const selected = activeFilter === b.key;
          return (
            <button
              key={b.key}
              type="button"
              disabled={b.count === 0}
              aria-pressed={selected}
              onClick={() => onSelectFilter(selected ? null : b.key)}
              className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] tabular-nums transition-[border-color,background-color,color] duration-[160ms] ease-[var(--ease-out)] disabled:cursor-default disabled:opacity-40 ${
                selected
                  ? 'border-[var(--foreground)] bg-[var(--surface-elevated)] text-[var(--foreground)]'
                  : 'border-[var(--border)] bg-transparent text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
              }`}
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: `var(${b.colorVar})` }}
                aria-hidden="true"
              />
              <span>{b.label}</span>
              <strong className="font-semibold text-[var(--foreground)]">{b.count}</strong>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SubClaimRow({ sub, defaultOpen }: { sub: VerificationSubClaim; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const style =
    STATUS_STYLE[sub.expanded_status] ?? STATUS_STYLE[sub.status] ?? STATUS_STYLE.not_seen_on_wire;
  const evidence = sub.evidence_sample ?? [];

  return (
    <li>
      <EditorialCard
        tone="elevated"
        className="[&:active>.editorial-card-surface]:!transform-none"
        surfaceClassName="p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${style.badge}`}
            >
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: style.dot }}
                aria-hidden="true"
              />
              {style.label}
            </span>
            <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
              {sub.independence_group_count} independent{' '}
              {sub.independence_group_count === 1 ? 'origin' : 'origins'}
            </span>
            <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
              · <strong className="text-[var(--foreground)]">{sub.evidence_strength}</strong>
            </span>
            {sub.primary_source_only && (
              <span className="font-data rounded bg-[var(--signal-amber)]/12 px-1.5 py-0.5 text-[10.5px] text-[var(--signal-amber)]">
                Official / attributed only
              </span>
            )}
          </div>

          {evidence.length > 0 && (
            <button
              type="button"
              data-cursor="inspect"
              data-cursor-label={open ? 'Collapse' : 'Inspect links'}
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)]/75 px-2.5 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors duration-[160ms] ease-[var(--ease-out)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]"
            >
              <span>
                {open
                  ? `Hide ${evidence.length}`
                  : `Inspect ${evidence.length} ${evidence.length === 1 ? 'link' : 'links'}`}
              </span>
              <svg
                width="10"
                height="10"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={`transition-transform duration-200 ease-[var(--ease-out)] ${open ? 'rotate-180' : ''}`}
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
          )}
        </div>

        <p className="mt-3 break-words text-[15px] leading-relaxed text-[var(--foreground)]">
          {sub.text}
        </p>

        {sub.epistemic && (
          <EpistemicGauge opinion={sub.epistemic} variant="compact" className="mt-2.5" />
        )}

        {evidence.length > 0 && open && (
          <ul className="mt-3.5 space-y-2.5 border-t border-[var(--border)] pt-3.5">
            {evidence.map((ev, i) => (
              <li
                key={`${ev.url}-${i}`}
                className="min-w-0 border-l-2 border-[var(--border-strong)] pl-3.5 text-[13px]"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span
                    className={`font-data text-[10.5px] font-semibold uppercase tracking-wide ${STANCE_COLOR[ev.stance] ?? 'text-[var(--foreground-muted)]'}`}
                  >
                    {ev.stance}
                  </span>
                  <Link
                    href={`/sources/${encodeURIComponent(ev.publisher_domain)}`}
                    data-cursor="inspect"
                    data-cursor-label="Publisher"
                    className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)] hover:underline"
                  >
                    <SourceLogo domain={ev.publisher_domain || ev.url} name={ev.outlet} size="xs" />
                    <span>{ev.outlet}</span>
                  </Link>
                  <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                    {ev.is_syndicated
                      ? `wire reprint${ev.wire_credit ? ` (${ev.wire_credit})` : ''}`
                      : ev.origin === 'primary_source'
                        ? 'primary source'
                        : 'original reporting'}
                  </span>
                  <span className="font-data break-all text-[10.5px] text-[var(--foreground-subtle)]">
                    · {ev.independence_group_id}
                  </span>
                </div>
                {ev.span_excerpt && (
                  <p className="mt-1 break-words text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                    “{ev.span_excerpt}”
                  </p>
                )}
                <a
                  href={ev.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-cursor="external"
                  className="font-data mt-1 inline-block text-[11px] text-[var(--accent)] hover:underline"
                >
                  Read source article ↗
                </a>
              </li>
            ))}
          </ul>
        )}
      </EditorialCard>
    </li>
  );
}

// ==========================================================================
// Main VerifyWorkbench Component
// ==========================================================================

interface VerifyWorkbenchProps {
  initialQuery?: string;
  examples: { label: string; claim: string }[];
}

export default function VerifyWorkbench({ initialQuery = '', examples }: VerifyWorkbenchProps) {
  const urlQuery = useSyncExternalStore(
    subscribeUrlQuery,
    readUrlQuery,
    () => initialQuery.slice(0, 500)
  );

  const [claim, setClaim] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClaimVerificationResult | null>(null);

  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [downloadingPng, setDownloadingPng] = useState(false);
  const [showCardPreview, setShowCardPreview] = useState(false);

  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [recentChecks, setRecentChecks] = useState<RecentCheck[]>([]);
  const [compoundFilter, setCompoundFilter] = useState<CompoundBucket | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lastTriggeredQueryRef = useRef<string>('');
  const checkSeqRef = useRef<number>(0);

  const buttonPointer = useGlassPointer<HTMLButtonElement>();
  const linkPointer = useGlassPointer<HTMLButtonElement>();
  const pngPointer = useGlassPointer<HTMLButtonElement>();
  const mdPointer = useGlassPointer<HTMLButtonElement>();
  const embedPointer = useGlassPointer<HTMLButtonElement>();
  const jsonPointer = useGlassPointer<HTMLButtonElement>();

  // Hydrate recent checks strictly after mount to avoid SSR hydration mismatches.
  useEffect(() => {
    setRecentChecks(readRecentChecks());
  }, []);

  const runCheck = useCallback(
    async (text: string, options: { syncUrl?: boolean } = {}) => {
      const { syncUrl = true } = options;
      const trimmed = text.trim();
      if (trimmed.length < 3) {
        setError('Enter a headline or factual claim (at least 3 characters).');
        return;
      }

      const seq = ++checkSeqRef.current;
      lastTriggeredQueryRef.current = trimmed;

      setClaim(trimmed);
      setLoading(true);
      setError(null);
      setCompoundFilter(null);
      setCopiedLink(false);
      setCopiedMd(false);
      setCopiedEmbed(false);
      setShowCardPreview(false);

      if (syncUrl) {
        syncVerifyUrl(trimmed);
      }

      try {
        const data = await verifyClaim(trimmed, 5);
        if (seq !== checkSeqRef.current) return;
        setResult(data);
        const entry: RecentCheck = {
          claim: trimmed,
          status: data.expanded_status || data.verdict,
          strength: data.evidence_strength,
        };
        setRecentChecks((prev) => {
          const key = trimmed.toLowerCase();
          const next = [entry, ...prev.filter((item) => item.claim.toLowerCase() !== key)].slice(
            0,
            MAX_RECENT_CHECKS
          );
          writeRecentChecks(next);
          return next;
        });
      } catch (err) {
        if (seq !== checkSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Unable to verify claim right now.');
      } finally {
        if (seq === checkSeqRef.current) {
          setLoading(false);
        }
      }
    },
    []
  );

  // Sync `?q=` on initial mount and on browser Back/Forward navigation.
  useEffect(() => {
    const target = (urlQuery || initialQuery).trim();
    if (target.length >= 3 && target !== lastTriggeredQueryRef.current) {
      void runCheck(target, { syncUrl: false });
    }
  }, [urlQuery, initialQuery, runCheck]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runCheck(claim, { syncUrl: true });
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!loading) void runCheck(claim, { syncUrl: true });
    }
  };

  const handlePaste = async () => {
    setPasteNotice(null);
    try {
      const clip = await navigator.clipboard.readText();
      if (clip.trim()) {
        setClaim(clip.trim().slice(0, 500));
        textareaRef.current?.focus();
      } else {
        setPasteNotice('Clipboard empty');
        setTimeout(() => setPasteNotice(null), 1800);
      }
    } catch {
      textareaRef.current?.focus();
      setPasteNotice('Press ⌘V to paste');
      setTimeout(() => setPasteNotice(null), 2000);
    }
  };

  const handleClearInput = () => {
    setClaim('');
    setError(null);
    textareaRef.current?.focus();
  };

  const copyTextSafe = async (content: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(content);
      return true;
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = content;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        return true;
      } catch {
        return false;
      }
    }
  };

  const resolveShareUrls = () => {
    const origin =
      typeof window !== 'undefined' && window.location.origin
        ? window.location.origin
        : SITE_URL;
    const targetClaim = (result?.claim || claim).trim();
    const encoded = encodeURIComponent(targetClaim);
    return {
      origin,
      shareUrl: `${origin}/verify?q=${encoded}`,
      pngUrl: `${origin}/api/og/verify?q=${encoded}`,
      pngDownloadPath: `/api/og/verify?q=${encoded}&download=1`,
    };
  };

  const handleCopyShareLink = async () => {
    if (!result) return;
    const { shareUrl } = resolveShareUrls();
    if (await copyTextSafe(shareUrl)) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    }
  };

  const handleDownloadProofPng = async () => {
    if (!result || downloadingPng) return;
    const { pngDownloadPath } = resolveShareUrls();
    setDownloadingPng(true);
    try {
      const res = await fetch(pngDownloadPath);
      if (!res.ok) throw new Error(`PNG fetch failed (${res.status})`);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'ultra-news-proof-card.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    } catch {
      window.open(pngDownloadPath, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloadingPng(false);
    }
  };

  const handleCopyMdCitation = async () => {
    if (!result) return;
    const { origin, shareUrl, pngUrl } = resolveShareUrls();
    const md = verificationToMarkdownCitation(result, shareUrl, pngUrl, origin);
    if (await copyTextSafe(md)) {
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } else {
      downloadText('ultra-news-verification.md', md, 'text/markdown;charset=utf-8');
    }
  };

  const handleCopyEmbedHtml = async () => {
    if (!result) return;
    const { shareUrl, pngUrl } = resolveShareUrls();
    const snippet = buildEmbeddableHtmlSnippet(result, shareUrl, pngUrl);
    if (await copyTextSafe(snippet)) {
      setCopiedEmbed(true);
      setTimeout(() => setCopiedEmbed(false), 1800);
    }
  };

  const handleClearRecent = () => {
    setRecentChecks([]);
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(RECENT_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
  };

  const overallStyle = result
    ? STATUS_STYLE[result.expanded_status] ?? STATUS_STYLE[result.verdict] ?? STATUS_STYLE.not_seen_on_wire
    : null;

  const verdictNarration = useMemo(
    () => (result ? buildVerdictNarration(result) : ''),
    [result]
  );

  const indexedSubClaims = useMemo(
    () =>
      (result?.sub_claims ?? []).map((sc, originalIndex) => ({
        sc,
        originalIndex,
      })),
    [result]
  );

  const visibleSubClaims = useMemo(
    () =>
      compoundFilter
        ? indexedSubClaims.filter(({ sc }) => classifyCompoundBucket(sc) === compoundFilter)
        : indexedSubClaims,
    [indexedSubClaims, compoundFilter]
  );

  const resultKey = result ? `${result.claim}-${result.generated_at}` : 'idle';
  const resultProofHash = result ? resolveProofHash(result) : null;
  const resultShortHash = formatShortHash(resultProofHash);
  const resultPngRelativeUrl = result
    ? `/api/og/verify?q=${encodeURIComponent((result.claim || claim).trim())}`
    : '';

  return (
    <div className="mt-6 min-w-0">
      {/* ========================================= Liquid Glass Spotlight Composer */}
      <Reveal immediate>
        <form
          onSubmit={handleSubmit}
          className="glass-surface relative overflow-hidden rounded-[20px] border border-[var(--glass-border-strong)]"
        >
          <div className="p-4 sm:p-5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="claim-input" className="eyebrow">
                Claim or headline to audit
              </label>

              <div className="flex items-center gap-1.5">
                {pasteNotice && (
                  <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                    {pasteNotice}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void handlePaste()}
                  className="font-data rounded-full border border-[var(--glass-border)] bg-[var(--glass-control-bg)] px-2.5 py-1 text-[10.5px] text-[var(--foreground-muted)] transition-[border-color,color] duration-[150ms] ease-[var(--ease-out)] hover:border-[var(--glass-border-strong)] hover:text-[var(--foreground)]"
                >
                  Paste
                </button>
                {claim.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearInput}
                    aria-label="Clear claim input"
                    className="font-data rounded-full border border-[var(--glass-border)] bg-[var(--glass-control-bg)] px-2.5 py-1 text-[10.5px] text-[var(--foreground-muted)] transition-[border-color,color] duration-[150ms] ease-[var(--ease-out)] hover:border-[var(--glass-border-strong)] hover:text-[var(--foreground)]"
                  >
                    Clear
                  </button>
                )}
                <VoiceInput
                  onTranscript={setClaim}
                  onFinal={(text) => void runCheck(text, { syncUrl: true })}
                  className="!h-7 !w-7"
                />
              </div>
            </div>

            <textarea
              ref={textareaRef}
              id="claim-input"
              name="claim"
              autoComplete="off"
              rows={3}
              maxLength={500}
              value={claim}
              onChange={(e) => setClaim(e.target.value)}
              onKeyDown={handleTextareaKeyDown}
              placeholder="Paste a headline, breaking alert, or compound statement — e.g. Central bank held rates steady while inflation fell for a third straight month"
              className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--background)]/80 px-3.5 py-3 text-[15.5px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] transition-[border-color] duration-[160ms] ease-[var(--ease-out)] focus:border-[var(--accent)] focus:outline-none sm:text-[16px]"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="font-data flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                <span>{claim.length}/500</span>
                <span className="hidden items-center gap-1 sm:inline-flex">
                  <kbd className="rounded border border-[var(--border)] bg-[var(--background)]/80 px-1.5 py-0.5 text-[10px]">
                    ⌘↵
                  </kbd>
                  <span>verify</span>
                </span>
              </div>

              <button
                {...buttonPointer}
                type="submit"
                disabled={loading}
                data-cursor="verify"
                className="pill pill-solid group disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-current border-t-transparent"
                    />
                    <span>Auditing wire…</span>
                  </>
                ) : (
                  <>
                    <span>Verify against wire</span>
                    <ArrowRight size={13} className="nudge-arrow" />
                  </>
                )}
              </button>
            </div>
          </div>

          {loading && <div className="progress-hairline" aria-hidden="true" />}
        </form>
      </Reveal>

      {/* Instant live wire examples + session recent checks (flat, zero nested boxes) */}
      <Reveal immediate delayMs={45} className="mt-4 space-y-3">
        {examples.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-data mr-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              Instant checks
            </span>
            {examples.map((ex) => (
              <button
                key={ex.label}
                type="button"
                disabled={loading}
                onClick={() => void runCheck(ex.claim, { syncUrl: true })}
                data-cursor="verify"
                className="glass-control font-data group inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-left text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] disabled:opacity-50"
              >
                <span className="truncate">{ex.label}</span>
                <ArrowRight size={10} className="nudge-arrow shrink-0 text-[var(--foreground-subtle)]" />
              </button>
            ))}
          </div>
        )}

        {recentChecks.length > 0 && (
          <div
            aria-label="Recent claim checks"
            className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)]/70 pt-3"
          >
            <span className="font-data mr-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              Recent
            </span>
            {recentChecks.map((item) => {
              const style = STATUS_STYLE[item.status] ?? STATUS_STYLE.not_seen_on_wire;
              const isCurrent =
                result !== null &&
                result.claim.trim().toLowerCase() === item.claim.trim().toLowerCase();
              return (
                <button
                  key={item.claim}
                  type="button"
                  disabled={loading}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => void runCheck(item.claim, { syncUrl: true })}
                  title={`${item.claim} — ${style.label} (${item.strength})`}
                  className={`font-data inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-[border-color,background-color,color] duration-[160ms] ease-[var(--ease-out)] disabled:opacity-60 ${
                    isCurrent
                      ? 'border-[var(--foreground)] bg-[var(--surface-elevated)] text-[var(--foreground)]'
                      : 'border-[var(--border)] bg-[var(--surface)]/65 text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: style.dot }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 max-w-[170px] truncate sm:max-w-[240px]">
                    {item.claim}
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={handleClearRecent}
              className="font-data ml-auto text-[10.5px] text-[var(--foreground-subtle)] transition-colors hover:text-[var(--foreground)]"
            >
              Clear
            </button>
          </div>
        )}
      </Reveal>

      {error && (
        <div
          role="alert"
          className="mt-5 rounded-xl border border-[var(--wire-red)]/35 bg-[var(--wire-red)]/8 px-4 py-3 text-[13.5px] text-[var(--foreground)]"
        >
          {error}
        </div>
      )}

      {/* Idle Stageshow Verification Preview before first claim is checked */}
      {!result && !loading && (
        <VerificationStageshowPreview
          sampleClaim={examples[0]?.claim}
          onTryLive={(sample) => void runCheck(sample, { syncUrl: true })}
        />
      )}

      {/* Initial forensic loading skeleton before first verdict lands */}
      {loading && !result && (
        <div
          aria-busy="true"
          className="mt-7 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]/60 p-5 sm:p-6"
        >
          <p className="font-data text-[11px] uppercase tracking-[0.09em] text-[var(--accent)]">
            Decomposing atomic propositions &amp; checking wire origins…
          </p>
          <div className="mt-4 space-y-2.5">
            <div className="skeleton h-5 w-4/5 rounded-full" />
            <div className="skeleton h-4 w-3/5 rounded-full" />
          </div>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <div className="skeleton h-14 rounded-lg" />
            <div className="skeleton h-14 rounded-lg" />
            <div className="skeleton h-14 rounded-lg" />
          </div>
        </div>
      )}

      {/* ========================================= Forensic Verdict Stage */}
      {result && overallStyle && (
        <section
          key={resultKey}
          aria-label="Verification results"
          className="mt-7 space-y-8"
        >
          <Reveal immediate>
            <EditorialCard
              tone="glass"
              className="[&:active>.editorial-card-surface]:!transform-none [&:hover>.editorial-card-surface]:!transform-none"
              surfaceClassName="overflow-hidden"
            >
              <div className="p-5 sm:p-7">
                {/* 1. Epistemic Verdict Pill + Receipt Trigger + Studio Audio */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-data inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] font-semibold ${overallStyle.badge}`}
                      >
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: overallStyle.dot }}
                          aria-hidden="true"
                        />
                        {overallStyle.label}
                      </span>
                      {result.expanded_status !== result.verdict && (
                        <span className="font-data rounded-full border border-[var(--border)] px-2.5 py-0.5 text-[10.5px] text-[var(--foreground-subtle)]">
                          Tier: {result.verdict}
                        </span>
                      )}
                      {result.sensitive_category && (
                        <span className="font-data rounded-full border border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 px-2.5 py-0.5 text-[10.5px] text-[var(--signal-amber)]">
                          Sensitive: {result.sensitive_category.replace(/_/g, ' ')}
                        </span>
                      )}
                    </div>
                    <p className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                      {result.methodology_version}
                      {resultShortHash ? ` · ${resultShortHash}` : ''}
                    </p>
                  </div>

                  <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
                    {(result.verification_receipt || result.lead_match?.slug) && (
                      <VerificationReceiptTrigger
                        receipt={result.verification_receipt}
                        slug={result.verification_receipt ? undefined : result.lead_match?.slug}
                        title={result.claim}
                      />
                    )}
                    {verdictNarration && (
                      <span data-cursor="listen" className="inline-flex max-w-full">
                        <ListenButton
                          text={verdictNarration}
                          context="verify"
                          title="Claim Verification Verdict"
                          label="Listen"
                          className="max-w-full"
                        />
                      </span>
                    )}
                  </div>
                </div>

                {/* 2. Plain-English Verdict Lead */}
                <p className="font-display mt-4 break-words text-[clamp(1.3rem,1.5vw+0.78rem,1.72rem)] leading-[1.26] text-[var(--foreground)]">
                  {result.note}
                </p>

                {result.syndication_warning && (
                  <p className="mt-3.5 border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/8 px-3.5 py-2 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                    {result.syndication_warning}
                  </p>
                )}

                {/* 3. Subjective Logic Epistemic Consensus & Conflict Gauge (when present) */}
                {result.epistemic && (
                  <div className="mt-5 border-t border-[var(--border)] pt-5">
                    <EpistemicGauge opinion={result.epistemic} variant="dossier" />
                  </div>
                )}

                {/* 4. 3-Dimension Epistemic Telemetry */}
                <DimensionCards result={result} />

                {/* 5. Proportional Stance Bar (Supports / Attributes / Contradicts) */}
                <EvidenceBalanceGauge result={result} />

                {/* 6. Proof Card Sharing & Citation Bar */}
                <div className="mt-5 border-t border-[var(--border)] pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                      Proof card &amp; citations
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCardPreview((v) => !v)}
                      aria-expanded={showCardPreview}
                      className="font-data text-[10.5px] text-[var(--accent)] hover:underline"
                    >
                      {showCardPreview ? 'Hide PNG preview' : 'Preview proof card PNG'}
                    </button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyShareLink()}
                      data-cursor="copy"
                      {...linkPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-[var(--foreground)]"
                    >
                      {copiedLink ? (
                        <CheckIcon size={11} className="text-[var(--verified-teal)]" />
                      ) : (
                        <LinkIcon size={11} />
                      )}
                      <span>{copiedLink ? 'Proof link copied' : 'Copy proof link'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={downloadingPng}
                      onClick={() => void handleDownloadProofPng()}
                      {...pngPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] disabled:opacity-60"
                    >
                      <DownloadIcon size={11} />
                      <span>{downloadingPng ? 'Rendering PNG…' : 'Download Proof Card PNG'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyMdCitation()}
                      data-cursor="copy"
                      {...mdPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                    >
                      {copiedMd && <CheckIcon size={11} className="text-[var(--verified-teal)]" />}
                      <span>{copiedMd ? 'Markdown copied' : 'Copy Markdown citation'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyEmbedHtml()}
                      data-cursor="copy"
                      {...embedPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                    >
                      {copiedEmbed && <CheckIcon size={11} className="text-[var(--verified-teal)]" />}
                      <span>{copiedEmbed ? 'HTML snippet copied' : 'Copy HTML embed'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        downloadText(
                          'ultra-news-verification.json',
                          JSON.stringify(result, null, 2),
                          'application/json;charset=utf-8'
                        )
                      }
                      {...jsonPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                    >
                      <DownloadIcon size={11} />
                      <span>JSON</span>
                    </button>
                  </div>

                  {showCardPreview && resultPngRelativeUrl && (
                    <div className="mt-3.5 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface-sunken)]">
                      {/* eslint-disable-next-line @next/next/no-img-element -- dynamic PNG route preview */}
                      <img
                        src={resultPngRelativeUrl}
                        alt={`Shareable Ultra News Verification Proof Card for ${result.claim}`}
                        width={1200}
                        height={630}
                        className="block aspect-[1200/630] w-full object-cover"
                      />
                    </div>
                  )}
                </div>
              </div>
            </EditorialCard>
          </Reveal>

          {/* Expandable Atomic Sub-Claim Breakdown Cards (no eyebrow kicker, no decorative 01..0N) */}
          {result.sub_claims.length > 0 && (
            <div className="border-t border-[var(--border)] pt-7">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h2 className="text-display-md font-display text-[var(--foreground)]">
                  Each claim, evaluated separately
                </h2>
                <span className="font-data text-[11.5px] tabular-nums text-[var(--foreground-subtle)]">
                  {result.sub_claims.length}{' '}
                  {result.sub_claims.length === 1 ? 'proposition' : 'propositions'}
                </span>
              </div>

              {result.sub_claims.length >= 2 && (
                <CompoundClaimStrip
                  subClaims={result.sub_claims}
                  activeFilter={compoundFilter}
                  onSelectFilter={setCompoundFilter}
                />
              )}

              <ul className="mt-4 space-y-3">
                {visibleSubClaims.map(({ sc, originalIndex }) => (
                  <SubClaimRow
                    key={`${sc.text}-${originalIndex}`}
                    sub={sc}
                    defaultOpen={originalIndex === 0}
                  />
                ))}
              </ul>
            </div>
          )}

          {/* Matched Wire Room Story Clusters (no eyebrow kicker above H2) */}
          {result.related_matches.length > 0 && (
            <div className="border-t border-[var(--border)] pt-7">
              <h2 className="text-display-md font-display text-[var(--foreground)]">
                Underlying stories in the archive
              </h2>
              <ul className="mt-4 grid gap-3.5 sm:grid-cols-2">
                {result.related_matches.map((m) => {
                  const orig = m.original_reporting_count ?? m.independent_count;
                  return (
                    <li key={m.slug} className="min-w-0">
                      <EditorialCard
                        cursor="read"
                        tone="elevated"
                        surfaceClassName="p-4 sm:p-5"
                      >
                        <div className="font-data flex flex-wrap items-center gap-2 text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                          <span className="uppercase">{m.status}</span>
                          <span>
                            · {m.independent_count} publishers ({orig} original)
                          </span>
                          {m.verified_event_match && (
                            <span className="text-[var(--verified-teal)]">· Event verified</span>
                          )}
                        </div>
                        <Link
                          href={`/story/${m.slug}`}
                          className="headline-link font-display mt-1.5 inline break-words text-[20px] leading-snug text-[var(--foreground)] after:absolute after:inset-0 after:content-['']"
                        >
                          {m.title}
                        </Link>
                        {m.outlets && m.outlets.length > 0 && (
                          <div className="mt-2.5 flex min-w-0 items-center gap-2">
                            <SourceLogoStack
                              sources={m.outlets}
                              totalCount={m.independent_count}
                              max={4}
                              size="xs"
                              showOverflow={false}
                            />
                            <p className="font-data min-w-0 truncate text-[11px] text-[var(--foreground-subtle)]">
                              {m.outlets.join(' · ')}
                            </p>
                          </div>
                        )}
                        {m.last_updated_at && (
                          <p
                            className="font-data mt-1 text-[10.5px] text-[var(--foreground-subtle)]"
                            suppressHydrationWarning
                          >
                            Updated {relativeTime(new Date(m.last_updated_at))}
                          </p>
                        )}
                      </EditorialCard>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Epistemic Limitations & Caveats */}
          {result.limitations.length > 0 && (
            <div className="border-t border-[var(--border)] pt-6">
              <h3 className="font-data mb-2.5 text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                Limitations &amp; epistemic boundaries
              </h3>
              <ul className="space-y-1.5 text-[13px] text-[var(--foreground-muted)]">
                {result.limitations.map((lim, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-[var(--foreground-subtle)]" aria-hidden="true">
                      ·
                    </span>
                    <span>{lim}</span>
                  </li>
                ))}
              </ul>
              <p className="font-data mt-4 text-[11px] text-[var(--foreground-subtle)]">
                Full scoring definitions and syndication rules:{' '}
                <Link href="/methodology" className="text-[var(--accent)] hover:underline">
                  Read Methodology ↗
                </Link>
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
