"use client";

import Link from 'next/link';
import { useId } from 'react';

import SourceLogo from '@/components/SourceLogo';
import type { EpistemicOpinion, EpistemicOriginContribution } from '@/lib/types';

/**
 * EpistemicGauge — Hierarchical Subjective Logic (b, d, u) + Dempster Conflict K
 *
 * Replaces opaque percentage confidence scores with an auditable archival
 * simplex gauge:
 *   - Belief (b): corroborated independent mass (`--verified-teal`)
 *   - Uncertainty (u): open / unmeasured mass (45-deg diagonal SVG hatch)
 *   - Disbelief (d): contradicted independent mass (`--wire-red`)
 *   - Conflict Mass (K): exact binary-frame Dempster conflict, surfaced via a
 *     dedicated Conflict Notch hairline callout whenever K >= 0.05 and never
 *     normalized away (immune to Zadeh's paradox).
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

function normalizeTriplet(
  rawB: number,
  rawD: number,
  rawU: number
): { b: number; d: number; u: number } {
  const b0 = clamp01(rawB);
  const d0 = clamp01(rawD);
  const u0 = clamp01(rawU);
  const total = b0 + d0 + u0;
  if (total <= 0) {
    return { b: 0, d: 0, u: 1 };
  }
  const b = b0 / total;
  const d = d0 / total;
  const u = Math.max(0, 1 - b - d);
  return { b, d, u };
}

function deriveLeadVerdict(
  opinion: EpistemicOpinion,
  b: number,
  d: number,
  u: number,
  k: number,
  effectiveOrigins: number
): string {
  const explicit = (opinion.label || '').trim();
  if (explicit) return explicit;
  if (b === 0 && d === 0 && u >= 0.99) return 'Unobserved on wire';
  if (k >= 0.12 || (d > b && d >= 0.25)) return 'Contested across independent desks';
  if (b >= 0.68 && effectiveOrigins >= 2.5) return 'Strong independent corroboration';
  if (effectiveOrigins >= 1.5) return 'Developing — partial corroboration';
  return 'Early reporting — high remaining uncertainty';
}

function deriveVerdictExplanation(
  b: number,
  d: number,
  u: number,
  k: number,
  effectiveOrigins: number
): string {
  if (b === 0 && d === 0 && u >= 0.99) {
    return 'No monitored independent desk has published directly on this claim yet; full mass remains open in uncertainty.';
  }
  if (k >= 0.12) {
    return `Independent desks disagree materially (K = ${k.toFixed(2)}). Belief mass stays discounted until reporting reconciles.`;
  }
  if (k >= 0.05) {
    return `Minor cross-desk tension detected (K = ${k.toFixed(2)}). Both supporting and opposing mass are kept separate.`;
  }
  if (b >= 0.68 && effectiveOrigins >= 2.5) {
    return `Supported across ${effectiveOrigins.toFixed(1)} effective independent reporting origins with low residual uncertainty.`;
  }
  if (effectiveOrigins >= 1.5) {
    return `Corroboration is building across ${effectiveOrigins.toFixed(1)} effective origins while ${Math.round(u * 100)}% remains unverified.`;
  }
  return 'Single-origin reporting is structurally capped; independent corroboration is required to reduce uncertainty.';
}

function formatRoleLabel(role: string): string {
  switch ((role || '').toLowerCase()) {
    case 'primary_origin':
      return 'Primary';
    case 'true_origin':
      return 'Origin';
    case 'independent_corroborator':
      return 'Independent';
    case 'secondary_citation':
      return 'Cited';
    case 'syndicated_wire_copy':
      return 'Wire copy';
    case 'retracted':
      return 'Retracted';
    default:
      return role ? role.replace(/_/g, ' ') : 'Desk';
  }
}

function formatPct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function formatMass(v: number): string {
  return v.toFixed(2);
}

function VerdictGlyph({
  k,
  b,
  d,
}: {
  k: number;
  b: number;
  d: number;
}) {
  if (k >= 0.12 || (d > b && d >= 0.25)) {
    return (
      <svg
        width="13"
        height="13"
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
        <line x1="7" y1="5.2" x2="7" y2="8.4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        <circle cx="7" cy="10.2" r="0.7" fill="currentColor" />
      </svg>
    );
  }
  if (k >= 0.05) {
    return (
      <svg
        width="13"
        height="13"
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        className="shrink-0 text-[var(--signal-amber)]"
      >
        <polygon
          points="7,1.5 13,12 1,12"
          stroke="currentColor"
          strokeWidth="1.25"
          fill="color-mix(in srgb, var(--signal-amber) 14%, transparent)"
        />
        <line x1="7" y1="5.2" x2="7" y2="8.4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        <circle cx="7" cy="10.2" r="0.7" fill="currentColor" />
      </svg>
    );
  }
  if (b >= 0.65) {
    return (
      <svg
        width="13"
        height="13"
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
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="shrink-0 text-[var(--foreground-muted)]"
    >
      <circle cx="7" cy="7" r="5.2" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2.2 1.8" />
      <circle cx="7" cy="7" r="1.6" fill="currentColor" />
    </svg>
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

  const { b, d, u } = normalizeTriplet(
    opinion.belief,
    opinion.disbelief,
    opinion.uncertainty
  );
  const k = clamp01(opinion.conflict_k);
  const effectiveOrigins = Number.isFinite(opinion.effective_origins)
    ? Math.max(0, opinion.effective_origins)
    : 0;
  const projected = Number.isFinite(opinion.projected_probability)
    ? clamp01(opinion.projected_probability)
    : clamp01(b + 0.5 * u);
  const hasConflict = k >= 0.05;
  const highConflict = k >= 0.12;
  const leadVerdict = deriveLeadVerdict(opinion, b, d, u, k, effectiveOrigins);
  const explanation = deriveVerdictExplanation(b, d, u, k, effectiveOrigins);

  const bPct = Number((b * 100).toFixed(3));
  const uPct = Number((u * 100).toFixed(3));
  const dPct = Math.max(0, Number((100 - bPct - uPct).toFixed(3)));
  const projPct = Number((projected * 100).toFixed(2));

  const ariaSummary = `${leadVerdict}. Belief ${formatPct(b)}, Unverified ${formatPct(u)}, Disbelief ${formatPct(d)}${
    hasConflict ? `, Conflict mass K ${k.toFixed(2)}` : ''
  }.`;

  // -------------------------------------------------------------------------
  // Compact variant — 5px archival micro-bar for ClaimLedger & StoryMasthead
  // -------------------------------------------------------------------------
  if (variant === 'compact') {
    return (
      <div
        className={`inline-flex min-w-[8.5rem] flex-col gap-1 ${className}`}
        title={ariaSummary}
      >
        <div className="font-data flex items-center justify-between gap-2 text-[10px] leading-none tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-[var(--foreground-muted)]">
            <span className="font-semibold text-[var(--verified-teal)]">
              b {formatPct(b)}
            </span>
            <span className="text-[var(--border-strong)]" aria-hidden="true">
              /
            </span>
            <span className="text-[var(--foreground-subtle)]">
              u {formatPct(u)}
            </span>
            {d >= 0.01 && (
              <>
                <span className="text-[var(--border-strong)]" aria-hidden="true">
                  /
                </span>
                <span className="font-semibold text-[var(--wire-red)]">
                  d {formatPct(d)}
                </span>
              </>
            )}
          </span>
          {hasConflict && (
            <span
              className={`font-semibold ${
                highConflict ? 'text-[var(--wire-red)]' : 'text-[var(--signal-amber)]'
              }`}
            >
              K={k.toFixed(2)}
            </span>
          )}
        </div>

        <svg
          width="100%"
          height="6"
          role="img"
          aria-label={ariaSummary}
          className="block w-full overflow-visible"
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
          <rect
            x="0%"
            y="0.5"
            width="100%"
            height="5"
            rx="1"
            fill="var(--surface)"
          />
          {bPct > 0 && (
            <rect
              x="0%"
              y="0.5"
              width={`${bPct}%`}
              height="5"
              fill="var(--verified-teal)"
            />
          )}
          {uPct > 0 && (
            <rect
              x={`${bPct}%`}
              y="0.5"
              width={`${uPct}%`}
              height="5"
              fill={`url(#${hatchId})`}
            />
          )}
          {dPct > 0 && (
            <rect
              x={`${bPct + uPct}%`}
              y="0.5"
              width={`${dPct}%`}
              height="5"
              fill="var(--wire-red)"
            />
          )}
          {bPct > 0 && bPct < 100 && (
            <line
              x1={`${bPct}%`}
              y1="0.5"
              x2={`${bPct}%`}
              y2="5.5"
              stroke="var(--paper)"
              strokeWidth="0.9"
            />
          )}
          {dPct > 0 && bPct + uPct > 0 && (
            <line
              x1={`${bPct + uPct}%`}
              y1="0.5"
              x2={`${bPct + uPct}%`}
              y2="5.5"
              stroke="var(--paper)"
              strokeWidth="0.9"
            />
          )}
          <rect
            x="0%"
            y="0.5"
            width="100%"
            height="5"
            rx="1"
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="0.7"
          />
        </svg>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Dossier variant — Full dimensional Subjective Logic simplex instrument
  // -------------------------------------------------------------------------
  const contributions: EpistemicOriginContribution[] = Array.isArray(
    opinion.origin_contributions
  )
    ? opinion.origin_contributions
    : [];

  return (
    <section
      aria-label="Epistemic consensus and conflict gauge"
      className={`border-y border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-4 sm:px-5 sm:py-5 ${className}`}
    >
      {/* Plain-English lead verdict first — zero eyebrow kickers */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <div className="flex items-center gap-2">
          <VerdictGlyph k={k} b={b} d={d} />
          <p className="font-display text-[20px] leading-[1.2] text-[var(--foreground)] sm:text-[22px]">
            {leadVerdict}
          </p>
        </div>
        <div className="font-data flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
          <span>
            {effectiveOrigins.toFixed(effectiveOrigins % 1 === 0 ? 0 : 1)} effective{' '}
            {effectiveOrigins === 1 ? 'origin' : 'origins'}
          </span>
          <span aria-hidden="true">·</span>
          <span>b + u + d = 1.00</span>
        </div>
      </div>

      <p className="mt-1.5 max-w-[68ch] text-[13.5px] leading-[1.55] text-[var(--foreground-muted)]">
        {explanation}
      </p>

      {/* Dimensional 12px tri-mass archival simplex SVG bar */}
      <div className="mt-4">
        <svg
          width="100%"
          height="46"
          role="img"
          aria-label={ariaSummary}
          className="block w-full overflow-visible"
        >
          <defs>
            <pattern
              id={hatchId}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--border-strong)"
                strokeWidth="1.25"
              />
            </pattern>
          </defs>

          {/* Top dimensional drafting scale (0.00 to 1.00, 0.7px hairlines) */}
          {[0, 25, 50, 75, 100].map((tick) => {
            const anchor =
              tick === 0 ? 'start' : tick === 100 ? 'end' : 'middle';
            return (
              <g key={tick}>
                <line
                  x1={`${tick}%`}
                  y1="12"
                  x2={`${tick}%`}
                  y2="17"
                  stroke="var(--border-strong)"
                  strokeWidth="0.7"
                />
                <text
                  x={`${tick}%`}
                  y="9"
                  textAnchor={anchor}
                  fill="var(--foreground-subtle)"
                  fontSize="9.5"
                  fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    paintOrder: 'stroke',
                    stroke: 'var(--surface-elevated)',
                    strokeWidth: 3,
                    strokeLinejoin: 'round',
                  }}
                >
                  {(tick / 100).toFixed(2)}
                </text>
              </g>
            );
          })}

          {/* Baseline rule above simplex bar */}
          <line
            x1="0%"
            y1="17"
            x2="100%"
            y2="17"
            stroke="var(--border)"
            strokeWidth="0.55"
          />

          {/* 12px tri-mass simplex bar */}
          <rect
            x="0%"
            y="19"
            width="100%"
            height="12"
            rx="1.5"
            fill="var(--surface)"
          />
          {bPct > 0 && (
            <rect
              x="0%"
              y="19"
              width={`${bPct}%`}
              height="12"
              fill="var(--verified-teal)"
            />
          )}
          {uPct > 0 && (
            <rect
              x={`${bPct}%`}
              y="19"
              width={`${uPct}%`}
              height="12"
              fill={`url(#${hatchId})`}
            />
          )}
          {dPct > 0 && (
            <rect
              x={`${bPct + uPct}%`}
              y="19"
              width={`${dPct}%`}
              height="12"
              fill="var(--wire-red)"
            />
          )}

          {/* Internal hairline separators */}
          {bPct > 0 && bPct < 100 && (
            <line
              x1={`${bPct}%`}
              y1="19"
              x2={`${bPct}%`}
              y2="31"
              stroke="var(--surface-elevated)"
              strokeWidth="1.1"
            />
          )}
          {dPct > 0 && bPct + uPct > 0 && (
            <line
              x1={`${bPct + uPct}%`}
              y1="19"
              x2={`${bPct + uPct}%`}
              y2="31"
              stroke="var(--surface-elevated)"
              strokeWidth="1.1"
            />
          )}

          {/* Outer 0.7px archival frame */}
          <rect
            x="0%"
            y="19"
            width="100%"
            height="12"
            rx="1.5"
            fill="none"
            stroke="var(--border-strong)"
            strokeWidth="0.7"
          />

          {/* Lower dimensional expectation marker E = b + 0.5u */}
          <line
            x1={`${projPct}%`}
            y1="31"
            x2={`${projPct}%`}
            y2="36.5"
            stroke="var(--foreground)"
            strokeWidth="0.85"
          />
          <circle
            cx={`${projPct}%`}
            cy="35.5"
            r="2"
            fill="var(--foreground)"
          />
          <text
            x={`${projPct}%`}
            y="45"
            textAnchor={
              projPct < 12 ? 'start' : projPct > 88 ? 'end' : 'middle'
            }
            fill="var(--foreground-subtle)"
            fontSize="9.5"
            fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
            style={{
              fontVariantNumeric: 'tabular-nums',
              paintOrder: 'stroke',
              stroke: 'var(--surface-elevated)',
              strokeWidth: 3,
              strokeLinejoin: 'round',
            }}
          >
            E = {projected.toFixed(2)}
          </text>
        </svg>
      </div>

      {/* Dedicated Conflict Notch hairline callout whenever K >= 0.05 */}
      {hasConflict && (
        <div
          role="note"
          className={`mt-3 border-l-2 py-2 pl-3 pr-2 text-[12.5px] leading-[1.5] ${
            highConflict
              ? 'border-[var(--wire-red)] bg-[var(--wire-red)]/[0.06]'
              : 'border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.07]'
          }`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span
              className={`font-data text-[11px] font-semibold uppercase tracking-[0.06em] tabular-nums ${
                highConflict ? 'text-[var(--wire-red)]' : 'text-[var(--signal-amber)]'
              }`}
            >
              Conflict notch · K = {k.toFixed(2)}
            </span>
            <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
              Unnormalized Dempster mass
            </span>
          </div>
          <p className="mt-0.5 text-[var(--foreground-muted)]">
            Independent desks contradict on key details. Conflict mass{' '}
            <span className="font-data font-medium text-[var(--foreground)]">K</span> is
            preserved explicitly rather than divided out, keeping belief discounted until
            reporting converges.
          </p>
        </div>
      )}

      {/* 3-column font-data tabular-nums readout — flat hairline grid, no nested boxes */}
      <dl className="mt-4 grid grid-cols-3 divide-x divide-[var(--border)] border-t border-[var(--border)] pt-3.5">
        <div className="pr-3">
          <dt className="font-data flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
            <span
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-[1.5px] bg-[var(--verified-teal)]"
              aria-hidden="true"
            />
            <span>Belief (b)</span>
          </dt>
          <dd className="font-data mt-1 flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
            <span className="text-[18px] font-semibold leading-none text-[var(--foreground)]">
              {formatMass(b)}
            </span>
            <span className="text-[11px] text-[var(--foreground-subtle)]">
              {formatPct(b)}
            </span>
          </dd>
          <p className="mt-1 text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
            Corroborated
          </p>
        </div>

        <div className="px-3">
          <dt className="font-data flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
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
                rx="1.5"
                fill={`url(#${swatchHatchId})`}
                stroke="var(--border-strong)"
                strokeWidth="0.7"
              />
            </svg>
            <span>Unverified (u)</span>
          </dt>
          <dd className="font-data mt-1 flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
            <span className="text-[18px] font-semibold leading-none text-[var(--foreground)]">
              {formatMass(u)}
            </span>
            <span className="text-[11px] text-[var(--foreground-subtle)]">
              {formatPct(u)}
            </span>
          </dd>
          <p className="mt-1 text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
            Open / unmeasured
          </p>
        </div>

        <div className="pl-3">
          <dt className="font-data flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
            <span
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-[1.5px] bg-[var(--wire-red)]"
              aria-hidden="true"
            />
            <span>Disbelief (d)</span>
          </dt>
          <dd className="font-data mt-1 flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
            <span
              className={`text-[18px] font-semibold leading-none ${
                d >= 0.1 ? 'text-[var(--wire-red)]' : 'text-[var(--foreground)]'
              }`}
            >
              {formatMass(d)}
            </span>
            <span className="text-[11px] text-[var(--foreground-subtle)]">
              {formatPct(d)}
            </span>
          </dd>
          <p className="mt-1 text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
            Contradicted
          </p>
        </div>
      </dl>

      {/* Expandable evidential math & per-origin Shafer discount ledger */}
      <details className="group mt-4 border-t border-[var(--border)] pt-3">
        <summary className="font-data flex cursor-pointer list-none items-center justify-between gap-2 text-[11.5px] font-medium text-[var(--foreground-muted)] transition-colors duration-150 hover:text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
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
            <span>Inspect the evidential math</span>
          </span>
          <span className="text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
            {contributions.length > 0
              ? `${contributions.length} ${contributions.length === 1 ? 'origin group' : 'origin groups'} · K = ${k.toFixed(3)}`
              : `K = ${k.toFixed(3)} · ${opinion.methodology || 'subjective-logic-v1'}`}
          </span>
        </summary>

        <div className="mt-3.5 space-y-3.5">
          {/* Dimensional formula specification table */}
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
                  <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">
                    (b, d, u)
                  </td>
                  <td className="py-1.5 pr-3">
                    Subjective Logic binomial opinion (ABF intra-group, CBF inter-group)
                  </td>
                  <td className="py-1.5 text-right text-[var(--foreground)]">
                    ({b.toFixed(3)}, {d.toFixed(3)}, {u.toFixed(3)})
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">
                    K
                  </td>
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
                  <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">
                    E
                  </td>
                  <td className="py-1.5 pr-3">
                    Projected expectation b + a·u (base rate a = 0.50)
                  </td>
                  <td className="py-1.5 text-right text-[var(--foreground)]">
                    {projected.toFixed(4)}
                  </td>
                </tr>
                <tr>
                  <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">
                    N_eff
                  </td>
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

          {/* Per-origin Shafer discount alpha & opinion contributions */}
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
                          <SourceLogo
                            domain={item.domain}
                            name={item.outlet_name}
                            size="xs"
                          />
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
                        {formatRoleLabel(item.cascade_role)}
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
              Per-origin breakdown is omitted for this summary snapshot; aggregate
              triplet computed via {opinion.methodology || 'subjective-logic-v1'}.
            </p>
          )}
        </div>
      </details>
    </section>
  );
}

export default EpistemicGauge;
