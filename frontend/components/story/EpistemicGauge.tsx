"use client";

import Link from 'next/link';
import { useId, useState } from 'react';

import {
  EvidenceLensToggle,
  InfoExplainer,
  useEvidenceLens,
} from '@/components/EvidenceLensProvider';
import SourceLogo from '@/components/SourceLogo';
import {
  describeEvidence,
  humanRoleLabel,
  type EvidenceSegmentKey,
} from '@/lib/epistemicCopy';
import type { EpistemicOpinion, EpistemicOriginContribution } from '@/lib/types';

/**
 * EpistemicGauge — Interactive Evidence Consensus Spectrum.
 *
 * Progressive Epistemic Disclosure:
 *   - Default (`Plain` lens): Translates Subjective Logic `(b, d, u, K)` into
 *     human-first journalism signals ("Well-confirmed across newsrooms",
 *     "84% Confirmed · 16% Still open · 0% Contradicted", interactive segment
 *     inspection, tactile disagreement meter, and visual newsroom contribution
 *     bars showing why syndicated wire copies don't inflate confirmation).
 *   - Forensic (`Math` lens, 1-click synced sitewide): Reveals the archival
 *     `0.00–1.00` drafting scale, expectation pin `E = b + 0.5u`, exact
 *     `(b, d, u, K)` masses, unnormalized Dempster conflict math, and per-origin
 *     Shafer discount `α / bᵢ / dᵢ / uᵢ` breakdown.
 */

export interface EpistemicGaugeProps {
  opinion: EpistemicOpinion;
  variant?: 'dossier' | 'compact';
  className?: string;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function VerdictGlyph({
  tone,
}: {
  tone: 'verified' | 'developing' | 'disputed' | 'neutral';
}) {
  if (tone === 'disputed') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        className="shrink-0 text-[var(--wire-red)]"
      >
        <polygon
          points="7,1.5 13,12 1,12"
          stroke="currentColor"
          strokeWidth="1.25"
          fill="color-mix(in srgb, var(--wire-red) 14%, transparent)"
        />
        <line
          x1="7"
          y1="5.2"
          x2="7"
          y2="8.4"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <circle cx="7" cy="10.2" r="0.7" fill="currentColor" />
      </svg>
    );
  }
  if (tone === 'verified') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        className="shrink-0 text-[var(--verified-teal)]"
      >
        <circle
          cx="7"
          cy="7"
          r="5.5"
          stroke="currentColor"
          strokeWidth="1.25"
          fill="color-mix(in srgb, var(--verified-teal) 14%, transparent)"
        />
        <path
          d="M4.6 7.1 6.3 8.8 9.6 5.4"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (tone === 'developing') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        className="shrink-0 text-[var(--signal-amber)]"
      >
        <circle
          cx="7"
          cy="7"
          r="5.4"
          stroke="currentColor"
          strokeWidth="1.25"
          fill="color-mix(in srgb, var(--signal-amber) 12%, transparent)"
        />
        <circle cx="7" cy="7" r="2.1" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-[var(--foreground-muted)]"
    >
      <circle
        cx="7"
        cy="7"
        r="5.2"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeDasharray="2.2 1.8"
      />
      <circle cx="7" cy="7" r="1.6" fill="currentColor" />
    </svg>
  );
}

function ConflictTensionBars({
  bars,
  high,
}: {
  bars: 0 | 1 | 2 | 3;
  high: boolean;
}) {
  return (
    <span className="inline-flex items-end gap-[2.5px]" aria-hidden="true">
      {[1, 2, 3].map((level) => {
        const active = level <= bars;
        return (
          <span
            key={level}
            className="w-[3px] rounded-[1px]"
            style={{
              height: `${5 + level * 2.5}px`,
              backgroundColor: active
                ? high
                  ? 'var(--wire-red)'
                  : 'var(--signal-amber)'
                : 'var(--border-strong)',
              opacity: active ? 1 : 0.45,
            }}
          />
        );
      })}
    </span>
  );
}

export function EpistemicGauge({
  opinion,
  variant = 'dossier',
  className = '',
}: EpistemicGaugeProps) {
  const uid = useId().replace(/:/g, '');
  const hatchId = `epistemic-u-hatch-${uid}`;
  const swatchHatchId = `epistemic-u-swatch-${uid}`;
  const { isMath } = useEvidenceLens();
  const [hoveredSegment, setHoveredSegment] = useState<EvidenceSegmentKey | null>(null);
  const [pinnedSegment, setPinnedSegment] = useState<EvidenceSegmentKey | null>(null);
  const activeSegment = hoveredSegment ?? pinnedSegment;

  const view = describeEvidence(opinion);
  const { b, d, u, k, projected, effectiveOrigins, confirmedPct, openPct, contradictedPct } =
    view.norm;

  const hasConflict = view.conflictTier !== 'none';
  const highConflict = view.conflictTier === 'moderate' || view.conflictTier === 'sharp';

  const bWidth = Number((b * 100).toFixed(3));
  const uWidth = Number((u * 100).toFixed(3));
  const dWidth = Math.max(0, Number((100 - bWidth - uWidth).toFixed(3)));
  const projPct = Number((projected * 100).toFixed(2));

  const ariaSummary = isMath
    ? `${view.headline}. Belief b=${b.toFixed(2)}, Unverified u=${u.toFixed(2)}, Disbelief d=${d.toFixed(2)}${
        hasConflict ? `, Conflict K=${k.toFixed(2)}` : ''
      }.`
    : `${view.headline}. ${confirmedPct}% confirmed, ${openPct}% still open, ${contradictedPct}% contradicted${
        hasConflict ? `. ${view.conflictLabel}.` : '.'
      }`;

  // -------------------------------------------------------------------------
  // Compact variant — sleek scannable micro-bar for StoryMasthead & ClaimLedger
  // -------------------------------------------------------------------------
  if (variant === 'compact') {
    return (
      <div
        className={`inline-flex min-w-[9rem] flex-col gap-1.5 ${className}`}
        title={ariaSummary}
      >
        <div className="flex items-center justify-between gap-2 text-[11px] leading-none tabular-nums">
          {isMath ? (
            <span className="font-data inline-flex items-center gap-1.5 text-[10px] text-[var(--foreground-muted)]">
              <span className="font-semibold text-[var(--verified-teal)]">b {confirmedPct}%</span>
              <span className="text-[var(--border-strong)]" aria-hidden="true">
                /
              </span>
              <span className="text-[var(--foreground-subtle)]">u {openPct}%</span>
              {d >= 0.01 && (
                <>
                  <span className="text-[var(--border-strong)]" aria-hidden="true">
                    /
                  </span>
                  <span className="font-semibold text-[var(--wire-red)]">d {contradictedPct}%</span>
                </>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium">
              <span
                className={
                  view.tone === 'disputed'
                    ? 'font-semibold text-[var(--wire-red)]'
                    : view.tone === 'verified'
                      ? 'font-semibold text-[var(--verified-teal)]'
                      : 'font-semibold text-[var(--foreground)]'
                }
              >
                {view.shortStatus}
              </span>
              {view.tone !== 'disputed' && openPct > 0 && confirmedPct > 0 && (
                <span className="font-data text-[10px] font-normal text-[var(--foreground-subtle)]">
                  · {openPct}% open
                </span>
              )}
            </span>
          )}

          {hasConflict && (
            <span
              className={`font-data shrink-0 text-[10px] font-semibold ${
                highConflict ? 'text-[var(--wire-red)]' : 'text-[var(--signal-amber)]'
              }`}
            >
              {isMath ? `K=${k.toFixed(2)}` : highConflict ? 'Disputed' : 'Tension'}
            </span>
          )}
        </div>

        <svg
          width="100%"
          height="6"
          role="img"
          aria-label={ariaSummary}
          className="block w-full overflow-hidden rounded-full"
        >
          <defs>
            <pattern
              id={hatchId}
              width="5"
              height="5"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="5"
                stroke="var(--border-strong)"
                strokeWidth="1.2"
              />
            </pattern>
          </defs>
          <rect x="0%" y="0" width="100%" height="6" rx="3" fill="var(--surface)" />
          {bWidth > 0 && (
            <rect x="0%" y="0" width={`${bWidth}%`} height="6" fill="var(--verified-teal)" />
          )}
          {uWidth > 0 && (
            <rect x={`${bWidth}%`} y="0" width={`${uWidth}%`} height="6" fill={`url(#${hatchId})`} />
          )}
          {dWidth > 0 && (
            <rect
              x={`${bWidth + uWidth}%`}
              y="0"
              width={`${dWidth}%`}
              height="6"
              fill="var(--wire-red)"
            />
          )}
          <rect
            x="0.35"
            y="0.35"
            width="99.3%"
            height="5.3"
            rx="2.65"
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="0.7"
          />
        </svg>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Dossier variant — Interactive Evidence Consensus Spectrum
  // -------------------------------------------------------------------------
  const contributions: EpistemicOriginContribution[] = Array.isArray(opinion.origin_contributions)
    ? opinion.origin_contributions
    : [];

  const segmentOrder: EvidenceSegmentKey[] = ['confirmed', 'open', 'contradicted'];
  const activeCopy = activeSegment ? view.segments[activeSegment] : null;

  const toggleSegment = (seg: EvidenceSegmentKey) => {
    setPinnedSegment((prev) => (prev === seg ? null : seg));
  };

  return (
    <section
      aria-label="Newsroom agreement and evidence breakdown"
      className={`rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-4 sm:px-5 sm:py-5 ${className}`}
    >
      {/* Header: Human Verdict + Desk Count + Plain/Math Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <VerdictGlyph tone={view.tone} />
          <p className="font-display text-[19px] font-semibold leading-[1.2] tracking-[-0.02em] text-[var(--foreground)] sm:text-[21px]">
            {view.headline}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
            {isMath
              ? `${effectiveOrigins.toFixed(effectiveOrigins % 1 === 0 ? 0 : 1)} eff. origins · b+u+d=1`
              : view.desksPhrase}
          </span>
          <InfoExplainer
            label="How Ultra News scores agreement"
            title="How this consensus bar works"
            align="right"
          >
            <p>
              <strong className="font-semibold text-[var(--foreground)]">Confirmed</strong> counts
              independent newsrooms reporting the same facts after collapsing wire reprints.
            </p>
            <p>
              <strong className="font-semibold text-[var(--foreground)]">Still open</strong>{' '}
              measures what has not been independently verified yet — missing coverage is never
              called false.
            </p>
            <p>
              <strong className="font-semibold text-[var(--foreground)]">Contradicted</strong>{' '}
              flags direct disagreements between independent desks without averaging them away.
            </p>
          </InfoExplainer>
          <EvidenceLensToggle size="xs" />
        </div>
      </div>

      {/* Dynamic 1-sentence insight: morphs cleanly when hovering OR clicking/pinning a segment */}
      <div className="mt-1.5 flex min-h-[2.6em] items-start justify-between gap-3">
        <p className="max-w-[68ch] text-[13.5px] leading-[1.55] text-[var(--foreground-muted)] transition-colors duration-150">
          {activeCopy
            ? isMath
              ? activeCopy.mathInsight
              : activeCopy.insight
            : view.summary}
        </p>
        {pinnedSegment && (
          <button
            type="button"
            onClick={() => setPinnedSegment(null)}
            className="font-data shrink-0 cursor-pointer rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
          >
            Reset
          </button>
        )}
      </div>

      {/* Interactive 3-Zone Evidence Spectrum Bar */}
      <div className="mt-3.5">
        {isMath && (
          <div className="font-data mb-1 flex items-center justify-between text-[9.5px] tabular-nums text-[var(--foreground-subtle)]">
            <span>0.00</span>
            <span>0.25</span>
            <span>0.50</span>
            <span>0.75</span>
            <span>1.00</span>
          </div>
        )}

        <div
          role="group"
          aria-label={ariaSummary}
          onMouseLeave={() => setHoveredSegment(null)}
          className="relative flex h-3.5 w-full overflow-hidden rounded-full border border-[var(--border-strong)] bg-[var(--surface)]"
        >
          {bWidth > 0 && (
            <button
              type="button"
              onMouseEnter={() => setHoveredSegment('confirmed')}
              onFocus={() => setHoveredSegment('confirmed')}
              onBlur={() => setHoveredSegment(null)}
              onClick={() => toggleSegment('confirmed')}
              aria-label={`${view.segments.confirmed.label}: ${confirmedPct}%`}
              style={{ width: `${bWidth}%` }}
              className={`h-full cursor-pointer bg-[var(--verified-teal)] transition-opacity duration-150 focus:outline-none ${
                activeSegment && activeSegment !== 'confirmed' ? 'opacity-35' : 'opacity-100'
              }`}
            />
          )}

          {uWidth > 0 && (
            <button
              type="button"
              onMouseEnter={() => setHoveredSegment('open')}
              onFocus={() => setHoveredSegment('open')}
              onBlur={() => setHoveredSegment(null)}
              onClick={() => toggleSegment('open')}
              aria-label={`${view.segments.open.label}: ${openPct}%`}
              style={{
                width: `${uWidth}%`,
                backgroundImage:
                  'repeating-linear-gradient(135deg, transparent 0px, transparent 3px, color-mix(in srgb, var(--border-strong) 75%, transparent) 3px, color-mix(in srgb, var(--border-strong) 75%, transparent) 4.5px)',
              }}
              className={`h-full cursor-pointer border-l border-[var(--surface-elevated)] bg-[var(--surface)] transition-opacity duration-150 first:border-l-0 focus:outline-none ${
                activeSegment && activeSegment !== 'open' ? 'opacity-35' : 'opacity-100'
              }`}
            />
          )}

          {dWidth > 0 && (
            <button
              type="button"
              onMouseEnter={() => setHoveredSegment('contradicted')}
              onFocus={() => setHoveredSegment('contradicted')}
              onBlur={() => setHoveredSegment(null)}
              onClick={() => toggleSegment('contradicted')}
              aria-label={`${view.segments.contradicted.label}: ${contradictedPct}%`}
              style={{ width: `${dWidth}%` }}
              className={`h-full cursor-pointer border-l border-[var(--surface-elevated)] bg-[var(--wire-red)] transition-opacity duration-150 first:border-l-0 focus:outline-none ${
                activeSegment && activeSegment !== 'contradicted' ? 'opacity-35' : 'opacity-100'
              }`}
            />
          )}
        </div>

        {/* Expectation pin shown only in Math lens */}
        {isMath ? (
          <div className="relative mt-1 h-5">
            <div
              className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
              style={{ left: `${Math.max(8, Math.min(92, projPct))}%` }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--foreground)]" aria-hidden="true" />
              <span className="font-data mt-0.5 whitespace-nowrap text-[9.5px] tabular-nums text-[var(--foreground-subtle)]">
                E = {projected.toFixed(2)}
              </span>
            </div>
          </div>
        ) : (
          <p className="font-data mt-1.5 text-[10px] text-[var(--foreground-subtle)]">
            Hover or click any segment below to inspect what it means
          </p>
        )}
      </div>

      {/* Newsroom Disagreement / Conflict Callout */}
      {hasConflict && (
        <div
          role="note"
          className={`mt-3 rounded-[10px] border-l-2 py-2.5 pl-3 pr-3 text-[12.5px] leading-[1.5] ${
            highConflict
              ? 'border-[var(--wire-red)] bg-[var(--wire-red)]/[0.06]'
              : 'border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.07]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-2 text-[11.5px] font-semibold ${
                highConflict ? 'text-[var(--wire-red)]' : 'text-[var(--signal-amber)]'
              }`}
            >
              <ConflictTensionBars bars={view.conflictBars} high={highConflict} />
              <span>
                {isMath
                  ? `Conflict notch · K = ${k.toFixed(2)}`
                  : `Newsrooms disagree · ${view.conflictLabel}`}
              </span>
            </span>
            <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
              {isMath ? 'Unnormalized Dempster mass' : 'Confidence capped'}
            </span>
          </div>
          <p className="mt-1 text-[var(--foreground-muted)]">
            {isMath
              ? 'Independent desks contradict on key details. Conflict mass K is preserved explicitly rather than divided out, keeping belief discounted until reporting converges.'
              : view.conflictExplanation}
          </p>
        </div>
      )}

      {/* Interactive 3-Column Breakdown (synced with bar above) */}
      <dl
        onMouseLeave={() => setHoveredSegment(null)}
        className="mt-3.5 grid grid-cols-3 divide-x divide-[var(--border)] border-t border-[var(--border)] pt-3"
      >
        {segmentOrder.map((key, idx) => {
          const seg = view.segments[key];
          const isFocused = activeSegment === key;
          const isDimmed = activeSegment !== null && !isFocused;
          const padClass = idx === 0 ? 'pr-2.5 sm:pr-3' : idx === 1 ? 'px-2.5 sm:px-3' : 'pl-2.5 sm:pl-3';

          return (
            <button
              key={key}
              type="button"
              onMouseEnter={() => setHoveredSegment(key)}
              onFocus={() => setHoveredSegment(key)}
              onBlur={() => setHoveredSegment(null)}
              onClick={() => toggleSegment(key)}
              aria-pressed={pinnedSegment === key}
              className={`group cursor-pointer rounded-[8px] py-1 text-left transition-[opacity,background-color] duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40 ${padClass} ${
                isDimmed ? 'opacity-45' : 'opacity-100'
              } ${pinnedSegment === key ? 'bg-[var(--surface)]/75' : ''}`}
            >
              <dt className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--foreground-muted)] group-hover:text-[var(--foreground)]">
                {key === 'confirmed' && (
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] bg-[var(--verified-teal)]"
                    aria-hidden="true"
                  />
                )}
                {key === 'open' && (
                  <svg
                    width="10"
                    height="10"
                    viewBox="0 0 10 10"
                    aria-hidden="true"
                    className="shrink-0"
                  >
                    <defs>
                      <pattern
                        id={swatchHatchId}
                        width="4"
                        height="4"
                        patternUnits="userSpaceOnUse"
                        patternTransform="rotate(45)"
                      >
                        <line
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="4"
                          stroke="var(--border-strong)"
                          strokeWidth="1.2"
                        />
                      </pattern>
                    </defs>
                    <rect
                      x="0.5"
                      y="0.5"
                      width="9"
                      height="9"
                      rx="2"
                      fill={`url(#${swatchHatchId})`}
                      stroke="var(--border-strong)"
                      strokeWidth="0.7"
                    />
                  </svg>
                )}
                {key === 'contradicted' && (
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px] bg-[var(--wire-red)]"
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{isMath ? seg.mathLabel : seg.label}</span>
              </dt>

              <dd className="font-data mt-1 flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
                <span
                  className={`text-[18px] font-semibold leading-none sm:text-[20px] ${
                    key === 'contradicted' && seg.pct >= 10
                      ? 'text-[var(--wire-red)]'
                      : key === 'confirmed' && seg.pct >= 65
                        ? 'text-[var(--verified-teal)]'
                        : 'text-[var(--foreground)]'
                  }`}
                >
                  {isMath ? seg.mass.toFixed(2) : `${seg.pct}%`}
                </span>
                {isMath && (
                  <span className="text-[11px] text-[var(--foreground-subtle)]">{seg.pct}%</span>
                )}
              </dd>

              <p className="mt-1 text-[11px] leading-snug text-[var(--foreground-subtle)]">
                {seg.shortSub}
              </p>
            </button>
          );
        })}
      </dl>

      {/* Expandable Newsroom Contribution Ledger (Visual in Plain mode, Full Formula + α table in Math mode) */}
      <details className="group mt-3.5 border-t border-[var(--border)] pt-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[12px] font-medium text-[var(--foreground-muted)] transition-colors duration-150 hover:text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <svg
              width="12"
              height="12"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 transition-transform duration-150 ease-[var(--ease-out)] group-open:rotate-90 motion-reduce:transition-none"
            >
              <path d="M4.2 2.4 7.8 6l-3.6 3.6" />
            </svg>
            <span>
              {isMath
                ? 'Inspect Subjective Logic math & Shafer discounts'
                : 'See how each newsroom shaped this score'}
            </span>
          </span>
          <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
            {contributions.length > 0
              ? isMath
                ? `${contributions.length} groups · K=${k.toFixed(3)}`
                : `${contributions.length} ${contributions.length === 1 ? 'newsroom group' : 'newsroom groups'}`
              : isMath
                ? `K=${k.toFixed(3)}`
                : 'Methodology'}
          </span>
        </summary>

        <div className="mt-3.5 space-y-4">
          {/* Plain-English visual contribution bars */}
          {!isMath && contributions.length > 0 && (
            <ul className="divide-y divide-[var(--border)]">
              {contributions.map((item, idx) => {
                const isWire = (item.cascade_role || '').toLowerCase() === 'syndicated_wire_copy';
                const weightPct = Math.round(clamp01(item.alpha) * 100);
                const supportsPct = Math.round(clamp01(item.belief) * 100);
                const opposesPct = Math.round(clamp01(item.disbelief) * 100);

                return (
                  <li
                    key={`${item.group_id}-${item.domain}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <SourceLogo domain={item.domain} name={item.outlet_name} size="xs" />
                      {item.domain ? (
                        <Link
                          href={`/sources/${encodeURIComponent(item.domain)}`}
                          className="truncate text-[13px] font-medium text-[var(--foreground)] hover:text-[var(--verified-teal)] hover:underline"
                        >
                          {item.outlet_name || item.domain}
                        </Link>
                      ) : (
                        <span className="truncate text-[13px] font-medium text-[var(--foreground)]">
                          {item.outlet_name || item.group_id}
                        </span>
                      )}
                      <span
                        className={`font-data rounded-full border px-2 py-[1px] text-[10px] ${
                          isWire
                            ? 'border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/10 text-[var(--signal-amber)]'
                            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)]'
                        }`}
                      >
                        {humanRoleLabel(item.cascade_role)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div
                        className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                        aria-hidden="true"
                      >
                        <div
                          style={{
                            width: `${isWire ? 6 : Math.max(weightPct, 8)}%`,
                            backgroundColor:
                              opposesPct >= 10
                                ? 'var(--wire-red)'
                                : isWire
                                  ? 'var(--signal-amber)'
                                  : 'var(--verified-teal)',
                          }}
                          className="h-full rounded-full"
                        />
                      </div>
                      <span className="font-data w-28 text-right text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                        {isWire
                          ? 'Collapsed copy'
                          : opposesPct >= 10
                            ? 'Reports conflict'
                            : supportsPct > 0
                              ? `${weightPct}% weight`
                              : 'Logged'}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {!isMath && contributions.length === 0 && (
            <p className="text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
              Ultra News groups articles by story, collapses syndicated wire copies back to their
              original desk, and measures agreement across independent newsrooms. Switch to{' '}
              <strong className="font-medium text-[var(--foreground)]">Math</strong> above to see
              the exact Subjective Logic equations.
            </p>
          )}

          {/* Full forensic specification table + Shafer discount table when Math mode is active */}
          {isMath && (
            <>
              <div className="overflow-x-auto">
                <table className="font-data w-full border-collapse text-left text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-[var(--border-strong)] text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                      <th className="py-1.5 pr-3 font-semibold">Term</th>
                      <th className="py-1.5 pr-3 font-semibold">Definition</th>
                      <th className="py-1.5 text-right font-semibold">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)] text-[var(--foreground-muted)]">
                    <tr>
                      <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">(b, d, u)</td>
                      <td className="py-1.5 pr-3">
                        Subjective Logic binomial opinion (ABF intra-group, CBF inter-group)
                      </td>
                      <td className="py-1.5 text-right text-[var(--foreground)]">
                        ({b.toFixed(3)}, {d.toFixed(3)}, {u.toFixed(3)})
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">K</td>
                      <td className="py-1.5 pr-3">
                        1 − [∏(bᵢ + uᵢ) + ∏(dᵢ + uᵢ) − ∏uᵢ] (exact binary Dempster conflict)
                      </td>
                      <td
                        className={`py-1.5 text-right font-semibold ${
                          highConflict
                            ? 'text-[var(--wire-red)]'
                            : hasConflict
                              ? 'text-[var(--signal-amber)]'
                              : 'text-[var(--foreground)]'
                        }`}
                      >
                        {k.toFixed(4)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">E</td>
                      <td className="py-1.5 pr-3">Projected expectation b + a·u (base rate a = 0.50)</td>
                      <td className="py-1.5 text-right text-[var(--foreground)]">
                        {projected.toFixed(4)}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">N_eff</td>
                      <td className="py-1.5 pr-3">
                        Effective independent reporting origins after wire &amp; owner discounting
                      </td>
                      <td className="py-1.5 text-right text-[var(--foreground)]">
                        {effectiveOrigins.toFixed(2)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {contributions.length > 0 ? (
                <div className="overflow-x-auto border-t border-[var(--border)] pt-3">
                  <p className="font-data mb-2 text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                    Per-origin Shafer discount α &amp; mass contributions
                  </p>
                  <table className="font-data w-full border-collapse text-left text-[11px] tabular-nums">
                    <thead>
                      <tr className="border-b border-[var(--border-strong)] text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                        <th className="py-1.5 pr-3 font-semibold">Origin desk</th>
                        <th className="py-1.5 pr-3 font-semibold">Role</th>
                        <th className="py-1.5 pr-3 text-right font-semibold">α</th>
                        <th className="py-1.5 pr-3 text-right font-semibold">bᵢ</th>
                        <th className="py-1.5 pr-3 text-right font-semibold">dᵢ</th>
                        <th className="py-1.5 text-right font-semibold">uᵢ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {contributions.map((item, idx) => (
                        <tr
                          key={`${item.group_id}-${item.domain}-${idx}`}
                          className="text-[var(--foreground-muted)]"
                        >
                          <td className="py-1.5 pr-3">
                            <div className="flex items-center gap-1.5">
                              <SourceLogo domain={item.domain} name={item.outlet_name} size="xs" />
                              {item.domain ? (
                                <Link
                                  href={`/sources/${encodeURIComponent(item.domain)}`}
                                  className="truncate font-medium text-[var(--foreground)] transition-colors duration-150 hover:text-[var(--verified-teal)] hover:underline"
                                >
                                  {item.outlet_name || item.domain}
                                </Link>
                              ) : (
                                <span className="truncate font-medium text-[var(--foreground)]">
                                  {item.outlet_name || item.group_id}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 pr-3 whitespace-nowrap text-[10.5px]">
                            {humanRoleLabel(item.cascade_role)}
                          </td>
                          <td className="py-1.5 pr-3 text-right text-[var(--foreground)]">
                            {clamp01(item.alpha).toFixed(2)}
                          </td>
                          <td className="py-1.5 pr-3 text-right text-[var(--verified-teal)]">
                            {clamp01(item.belief).toFixed(2)}
                          </td>
                          <td
                            className={`py-1.5 pr-3 text-right ${
                              item.disbelief >= 0.05
                                ? 'font-semibold text-[var(--wire-red)]'
                                : 'text-[var(--foreground-subtle)]'
                            }`}
                          >
                            {clamp01(item.disbelief).toFixed(2)}
                          </td>
                          <td className="py-1.5 text-right text-[var(--foreground-subtle)]">
                            {clamp01(item.uncertainty).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="font-data border-t border-[var(--border)] pt-2.5 text-[11px] text-[var(--foreground-subtle)]">
                  Per-origin breakdown is omitted for this summary snapshot; aggregate triplet
                  computed via {opinion.methodology || 'subjective-logic-v1'}.
                </p>
              )}
            </>
          )}
        </div>
      </details>
    </section>
  );
}

export default EpistemicGauge;
