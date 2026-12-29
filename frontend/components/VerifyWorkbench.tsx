"use client";

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';

import { EditorialCard, Reveal } from '@/components/EditorialMotion';
import { ArrowRight, CheckIcon, DownloadIcon, LinkIcon } from '@/components/icons';
import { useGlassPointer } from '@/components/LiquidGlass';
import ListenButton from '@/components/story/ListenButton';
import SourceLogo, { SourceLogoStack } from '@/components/SourceLogo';
import VoiceInput from '@/components/VoiceInput';
import { verifyClaim } from '@/lib/api';
import { relativeTime } from '@/lib/time';
import type {
  ClaimEvidenceLink,
  ClaimVerificationResult,
  VerificationSubClaim,
} from '@/lib/types';

/**
 * Interactive Atomic Claim Verification Workbench (Blueprint §4.4).
 *
 * Splits compound headlines into atomic propositions, checks each against
 * independent reporting origins (collapsing wire reprints), separates
 * evidence strength from freshness and coverage completeness, and never
 * labels `not_seen_on_wire` as false.
 */

const RECENT_STORAGE_KEY = 'ultranews:verify:recent';
const MAX_RECENT_CHECKS = 5;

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

function verificationToMarkdown(res: ClaimVerificationResult): string {
  const lines = [
    `# Claim Verification Dossier`,
    '',
    `- **Input claim:** ${res.claim}`,
    `- **Verdict (legacy):** ${res.verdict}`,
    `- **Expanded status:** ${res.expanded_status}`,
    `- **Evidence strength:** ${res.evidence_strength}`,
    `- **Freshness:** ${res.freshness}`,
    `- **Coverage completeness:** ${res.coverage_completeness}`,
    `- **Methodology:** ${res.methodology_version}`,
    `- **Checked at:** ${res.generated_at}`,
    '',
    `## Assessment`,
    res.note,
    '',
  ];

  if (res.syndication_warning) {
    lines.push(`> ${res.syndication_warning}`, '');
  }

  if (res.sub_claims.length > 0) {
    lines.push(`## Atomic Sub-Claims (${res.sub_claims.length})`);
    res.sub_claims.forEach((sc, i) => {
      lines.push(
        `${i + 1}. **[${sc.expanded_status}]** ${sc.text} (${sc.independence_group_count} independent reporting origin${sc.independence_group_count === 1 ? '' : 's'}, strength: ${sc.evidence_strength})`
      );
      for (const ev of sc.evidence_sample ?? []) {
        lines.push(`   - [${ev.stance}] **${ev.outlet}** (${ev.origin}) — ${ev.span_excerpt || ev.url}`);
      }
    });
    lines.push('');
  }

  if (res.related_matches.length > 0) {
    lines.push(`## Matched Wire Clusters`);
    for (const m of res.related_matches) {
      lines.push(
        `- **${m.title}** — ${m.independent_count} publishers (${m.original_reporting_count ?? m.independent_count} original) · /story/${m.slug}`
      );
    }
    lines.push('');
  }

  if (res.limitations.length > 0) {
    lines.push(`## Limitations`);
    for (const lim of res.limitations) lines.push(`- ${lim}`);
  }
  return lines.join('\n');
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

function buildProofCardText(res: ClaimVerificationResult, shareUrl: string): string {
  const overallLabel = (
    STATUS_STYLE[res.expanded_status] ??
    STATUS_STYLE[res.verdict] ??
    STATUS_STYLE.not_seen_on_wire
  ).label;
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
  const outlets = primaryMatch?.outlets?.slice(0, 5) ?? [];

  const lines = [
    `ULTRA NEWS · FORENSIC PROOF CARD`,
    `Verdict: ${overallLabel.toUpperCase()}`,
    `Dimensions: Strength ${res.evidence_strength} · Freshness ${res.freshness} · Coverage ${res.coverage_completeness}`,
    `Claim: “${res.claim}”`,
  ];

  if (originCount > 0) {
    lines.push(
      `Reporting origins: ${originCount} independent${reprints > 0 ? ` (${reprints} wire reprint${reprints === 1 ? '' : 's'} collapsed)` : ''}`
    );
  }
  if (outlets.length > 0) {
    lines.push(`Cited outlets: ${outlets.join(', ')}`);
  }
  if (res.note?.trim()) {
    lines.push(`Assessment: ${res.note.trim()}`);
  }
  if (res.sub_claims.length > 1) {
    lines.push(
      `Atomic split (${res.sub_claims.length}): ` +
        res.sub_claims
          .map((sc, i) => {
            const label = (
              STATUS_STYLE[sc.expanded_status] ??
              STATUS_STYLE[sc.status] ??
              STATUS_STYLE.not_seen_on_wire
            ).label;
            return `#${i + 1} ${label} (${sc.independence_group_count} orig)`;
          })
          .join(' · ')
    );
  }
  lines.push(`Audit link: ${shareUrl}`);
  return lines.join('\n');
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
          className="min-w-0 py-3.5 sm:px-4 sm:py-4 first:pt-3.5 sm:first:pl-0 last:pb-3.5 sm:last:pr-0"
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
              const delayMs = cardIdx * 65 + stepIdx * 55;
              return (
                <span
                  key={stepIdx}
                  className="relative h-1.5 flex-1 overflow-hidden rounded-[2px] bg-[var(--border)]"
                >
                  {active && (
                    <span
                      className="block h-full rounded-[2px] transition-[width,opacity] duration-[420ms] ease-[var(--ease-out)]"
                      style={{
                        width: armed ? '100%' : '12%',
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

function SubClaimRow({ sub, index }: { sub: VerificationSubClaim; index: number }) {
  const [open, setOpen] = useState(index === 0);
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
            <span className="rank-numeral !text-[1.25rem]" aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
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

interface VerifyWorkbenchProps {
  initialQuery?: string;
  examples: { label: string; claim: string }[];
}

export default function VerifyWorkbench({ initialQuery = '', examples }: VerifyWorkbenchProps) {
  const [claim, setClaim] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClaimVerificationResult | null>(null);
  const [copiedProof, setCopiedProof] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [recentChecks, setRecentChecks] = useState<RecentCheck[]>([]);
  const [compoundFilter, setCompoundFilter] = useState<CompoundBucket | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const buttonPointer = useGlassPointer<HTMLButtonElement>();
  const proofPointer = useGlassPointer<HTMLButtonElement>();
  const linkPointer = useGlassPointer<HTMLButtonElement>();
  const mdPointer = useGlassPointer<HTMLButtonElement>();
  const jsonPointer = useGlassPointer<HTMLButtonElement>();

  // Hydrate recent checks strictly after mount to avoid SSR hydration mismatches.
  useEffect(() => {
    setRecentChecks(readRecentChecks());
  }, []);

  const runCheck = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setError('Enter a headline or factual claim (at least 3 characters).');
      return;
    }
    setClaim(trimmed);
    setLoading(true);
    setError(null);
    setCompoundFilter(null);
    setCopiedProof(false);
    setCopiedMd(false);
    setCopiedLink(false);

    if (typeof window !== 'undefined') {
      try {
        window.history.replaceState(null, '', '/verify?q=' + encodeURIComponent(trimmed));
      } catch {
        // Ignore History API restrictions in sandboxed contexts.
      }
    }

    try {
      const data = await verifyClaim(trimmed, 5);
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
      setError(err instanceof Error ? err.message : 'Unable to verify claim right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery.trim().length >= 3) {
      void runCheck(initialQuery);
    }
    // Only auto-run once when arriving via `/verify?q=...`
  }, [initialQuery]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runCheck(claim);
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!loading) void runCheck(claim);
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

  const handleCopyProofCard = async () => {
    if (!result || typeof window === 'undefined') return;
    const targetClaim = (result.claim || claim).trim();
    const shareUrl = `${window.location.origin}/verify?q=${encodeURIComponent(targetClaim)}`;
    const proof = buildProofCardText(result, shareUrl);
    if (await copyTextSafe(proof)) {
      setCopiedProof(true);
      setTimeout(() => setCopiedProof(false), 1800);
    }
  };

  const handleCopyMd = async () => {
    if (!result) return;
    const md = verificationToMarkdown(result);
    if (await copyTextSafe(md)) {
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } else {
      downloadText('ultra-news-verification.md', md, 'text/markdown;charset=utf-8');
    }
  };

  const handleCopyShareLink = async () => {
    if (!result || typeof window === 'undefined') return;
    const targetClaim = (result.claim || claim).trim();
    const shareUrl = `${window.location.origin}/verify?q=${encodeURIComponent(targetClaim)}`;
    if (await copyTextSafe(shareUrl)) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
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

  return (
    <div className="mt-6 min-w-0">
      {/* ========================================= Liquid Glass Spotlight Composer */}
      <Reveal immediate>
        <form
          onSubmit={handleSubmit}
          className="glass-surface relative overflow-hidden rounded-[20px] border border-[var(--glass-border-strong)]"
        >
          <div className="prism-hairline" aria-hidden="true" />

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
                  onFinal={(text) => void runCheck(text)}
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
              className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--background)]/80 px-3.5 py-3 text-[15.5px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] transition-[border-color,box-shadow] duration-[160ms] ease-[var(--ease-out)] focus:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 sm:text-[16px]"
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
                onClick={() => void runCheck(ex.claim)}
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
                  onClick={() => void runCheck(item.claim)}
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

      {/* Initial forensic loading skeleton before first verdict lands */}
      {loading && !result && (
        <div aria-busy="true" className="mt-7 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]/60 p-5 sm:p-6">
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

      {/* ========================================= 3-Second Forensic Verdict Stage */}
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
              <div className="prism-hairline" aria-hidden="true" />

              <div className="p-5 sm:p-7">
                {/* 1. Unmistakable Status Badge + Methodology + Studio Audio & Proof Card Actions */}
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
                    </p>
                  </div>

                  {/* Action Toolbar: Studio Audio + One-Click Proof Card + Exports */}
                  <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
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
                    <button
                      type="button"
                      onClick={() => void handleCopyProofCard()}
                      data-cursor="copy"
                      data-cursor-label={copiedProof ? 'Copied' : 'Proof Card'}
                      {...proofPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-[var(--foreground)]"
                    >
                      {copiedProof && <CheckIcon size={11} className="text-[var(--verified-teal)]" />}
                      <span>{copiedProof ? 'Copied proof card' : 'Copy proof card'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyShareLink()}
                      data-cursor="copy"
                      {...linkPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                    >
                      {copiedLink ? <CheckIcon size={11} className="text-[var(--verified-teal)]" /> : <LinkIcon size={11} />}
                      <span>{copiedLink ? 'Copied' : 'Link'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyMd()}
                      data-cursor="copy"
                      {...mdPointer}
                      className="glass-control font-data inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                    >
                      {copiedMd && <CheckIcon size={11} className="text-[var(--verified-teal)]" />}
                      <span>{copiedMd ? 'Copied MD' : 'MD'}</span>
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
                </div>

                {/* 2. Plain-English Verdict Lead (immediate 3-second clarity) */}
                <p className="font-display mt-4 break-words text-[clamp(1.3rem,1.5vw+0.78rem,1.72rem)] leading-[1.26] text-[var(--foreground)]">
                  {result.note}
                </p>

                {result.syndication_warning && (
                  <p className="mt-3.5 border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/8 px-3.5 py-2 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                    {result.syndication_warning}
                  </p>
                )}

                {/* 3. Animated 3-Dimension Epistemic Gauges */}
                <DimensionCards result={result} />

                {/* 4. Proportional Stance Bar (Supports / Attributes / Contradicts) */}
                <EvidenceBalanceGauge result={result} />
              </div>
            </EditorialCard>
          </Reveal>

          {/* Expandable Atomic Sub-Claim Breakdown Cards */}
          {result.sub_claims.length > 0 && (
            <div className="border-t border-[var(--border)] pt-7">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <p className="eyebrow">Atomic proposition breakdown</p>
                  <h2 className="text-display-md font-display mt-1 text-[var(--foreground)]">
                    Each claim, evaluated separately
                  </h2>
                </div>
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

              <ol className="mt-4 space-y-3">
                {visibleSubClaims.map(({ sc, originalIndex }) => (
                  <SubClaimRow
                    key={`${sc.text}-${originalIndex}`}
                    sub={sc}
                    index={originalIndex}
                  />
                ))}
              </ol>
            </div>
          )}

          {/* Matched Wire Room Story Clusters */}
          {result.related_matches.length > 0 && (
            <div className="border-t border-[var(--border)] pt-7">
              <p className="eyebrow">Matched Wire Room clusters</p>
              <h2 className="text-display-md font-display mt-1 text-[var(--foreground)]">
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
              <p className="eyebrow mb-2.5">Limitations &amp; epistemic boundaries</p>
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
