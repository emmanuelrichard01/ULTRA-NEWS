"use client";

import Link from 'next/link';
import { useState } from 'react';

import CorroborationMeter from '@/components/CorroborationMeter';
import {
  EvidenceLensToggle,
  InfoExplainer,
  useEvidenceLens,
} from '@/components/EvidenceLensProvider';
import { SourceLogoStack } from '@/components/SourceLogo';
import { ArrowRight, CheckIcon } from '@/components/icons';
import { describeEvidence } from '@/lib/epistemicCopy';
import { relativeTime } from '@/lib/time';
import { humanizeToken, verdictStyleFor } from './formatters';
import {
  AUDIT_STRENGTH_STYLE,
  type Citation,
  type EpistemicMass,
  type EvidenceAudit,
  type PipelineStage,
  type VerificationResult,
} from './types';

/**
 * Compact Newsroom Agreement bar — human-first in `Plain` lens
 * ("67% confirmed · 33% open"), exact Subjective Logic `(b, u, d, K)` in `Math` lens.
 */
export function EpistemicMiniBar({
  epistemic,
  compact = false,
  showExplainer = false,
}: {
  epistemic: EpistemicMass;
  compact?: boolean;
  showExplainer?: boolean;
}) {
  const { isMath } = useEvidenceLens();
  const view = describeEvidence(epistemic);
  const { b, d, u, k, confirmedPct, openPct, contradictedPct } = view.norm;
  const total = b + d + u || 1;
  const bPct = (b / total) * 100;
  const uPct = (u / total) * 100;
  const dPct = (d / total) * 100;
  const disputed = k >= 0.25;

  return (
    <div
      className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 ${compact ? '' : 'pt-0.5'}`}
      title={
        isMath
          ? `Subjective Logic: b=${b.toFixed(2)}, u=${u.toFixed(2)}, d=${d.toFixed(2)}, K=${k.toFixed(2)}`
          : `${confirmedPct}% confirmed by independent desks, ${openPct}% still open, ${contradictedPct}% contradicted`
      }
    >
      <div
        aria-hidden="true"
        className={`flex overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface-sunken)] ${compact ? 'h-1.5 w-16' : 'h-[6px] w-24'}`}
      >
        {bPct > 0 && (
          <span
            style={{ width: `${bPct}%` }}
            className="h-full bg-[var(--verified-teal)] transition-[width] duration-300"
          />
        )}
        {uPct > 0 && (
          <span
            style={{ width: `${uPct}%` }}
            className="h-full bg-[var(--border-strong)]/70 transition-[width] duration-300"
          />
        )}
        {dPct > 0 && (
          <span
            style={{ width: `${dPct}%` }}
            className="h-full bg-[var(--wire-red)] transition-[width] duration-300"
          />
        )}
      </div>

      {isMath ? (
        <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-muted)]">
          b {confirmedPct}% · u {openPct}%
          {d > 0.01 ? ` · d ${contradictedPct}%` : ''}
        </span>
      ) : (
        <span className="text-[11.5px] font-medium tabular-nums text-[var(--foreground)]">
          <span className="text-[var(--verified-teal)]">{confirmedPct}% confirmed</span>
          {openPct > 0 && (
            <span className="font-normal text-[var(--foreground-subtle)]">
              {' '}
              · {openPct}% open
            </span>
          )}
          {contradictedPct > 0 && (
            <span className="text-[var(--wire-red)]"> · {contradictedPct}% disputed</span>
          )}
        </span>
      )}

      {disputed && (
        <span className="font-data rounded-full border border-[var(--wire-red)]/35 bg-[var(--wire-red)]/10 px-1.5 py-[1px] text-[10px] font-semibold tabular-nums text-[var(--wire-red)]">
          {isMath ? `Disputed · K ${k.toFixed(2)}` : 'Newsrooms disagree'}
        </span>
      )}

      {showExplainer && (
        <InfoExplainer
          label="How confirmation and open scores work"
          title="How this score works"
          align="left"
        >
          <p>
            <strong className="font-semibold text-[var(--foreground)]">Confirmed</strong> reflects
            independent newsrooms reporting the same facts after collapsing syndicated wire copies.
          </p>
          <p>
            <strong className="font-semibold text-[var(--foreground)]">Open</strong> marks details
            not yet verified by additional desks — missing coverage is never treated as false.
          </p>
        </InfoExplainer>
      )}
    </div>
  );
}

export function PipelineTrace({
  stages,
  streaming,
  hasText,
  waitingText,
}: {
  stages: PipelineStage[];
  streaming: boolean;
  hasText: boolean;
  waitingText: string;
}) {
  const [expanded, setExpanded] = useState(false);

  if (streaming && !hasText) {
    if (stages.length === 0) {
      return (
        <div
          aria-busy="true"
          className="space-y-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] p-4"
        >
          <p className="font-data flex items-center gap-2.5 text-[11.5px] text-[var(--foreground-muted)]">
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-55" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent)]" />
            </span>
            <span>{waitingText}</span>
          </p>
          <div className="space-y-2">
            <div className="skeleton h-3 w-full rounded-full" />
            <div className="skeleton h-3 w-10/12 rounded-full" />
            <div className="skeleton h-3 w-7/12 rounded-full" />
          </div>
        </div>
      );
    }

    return (
      <div
        aria-busy="true"
        className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3.5"
      >
        <ol className="space-y-1.5">
          {stages.map((s) => (
            <li
              key={s.stage}
              className="font-data flex min-w-0 items-baseline gap-2 text-[11.5px] leading-snug"
            >
              {s.done ? (
                <CheckIcon size={12} className="mt-0.5 shrink-0 text-[var(--verified-teal)]" />
              ) : (
                <span className="relative mt-[3px] flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-55" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent)]" />
                </span>
              )}
              <span
                className={
                  s.done
                    ? 'text-[var(--foreground-muted)]'
                    : 'font-medium text-[var(--foreground)]'
                }
              >
                {s.label}
              </span>
              {s.detail && (
                <span className="truncate text-[10.5px] text-[var(--foreground-subtle)]">
                  · {s.detail}
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="mt-3 space-y-2">
          <div className="skeleton h-2.5 w-full rounded-full" />
          <div className="skeleton h-2.5 w-8/12 rounded-full" />
        </div>
      </div>
    );
  }

  if (stages.length === 0) return null;

  const lastSummary = stages.filter((s) => s.label).slice(-1)[0]?.label;

  return (
    <div className="text-[11px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="font-data inline-flex max-w-full items-center gap-1.5 rounded-[var(--radius-pill)] text-[var(--foreground-subtle)] transition-colors hover:text-[var(--foreground)]"
      >
        <CheckIcon size={11} className="shrink-0 text-[var(--verified-teal)]" />
        <span className="truncate">
          Audit trace ({stages.length} stage{stages.length === 1 ? '' : 's'}
          {lastSummary ? ` · ${lastSummary}` : ''})
        </span>
        <span aria-hidden="true" className="shrink-0 text-[10px]">
          {expanded ? '▴' : '▾'}
        </span>
      </button>

      {expanded && (
        <ol className="mt-2 space-y-1 border-l border-[var(--border)] pl-3">
          {stages.map((s) => (
            <li
              key={s.stage}
              className="font-data flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[11px] leading-snug text-[var(--foreground-muted)]"
            >
              <CheckIcon size={10} className="shrink-0 text-[var(--verified-teal)]" />
              <span>{s.label}</span>
              {s.detail && <span className="text-[var(--foreground-subtle)]">· {s.detail}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function EvidenceAuditStrip({ audit }: { audit: EvidenceAudit }) {
  const strengthStyle =
    AUDIT_STRENGTH_STYLE[audit.evidence_strength] ?? AUDIT_STRENGTH_STYLE.limited;
  const disputed = (audit.disputed_clusters ?? 0) > 0;
  const hasPrimary = (audit.primary_backed_clusters ?? 0) > 0;

  return (
    <div
      aria-label="Evidence audit provenance"
      className="space-y-2 rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/75 px-3.5 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span
            className={`font-data rounded-full border px-2 py-0.5 text-[10.5px] font-semibold leading-none ${strengthStyle.className}`}
          >
            {strengthStyle.label}
          </span>
          <span className="font-data text-[11px] font-medium tabular-nums text-[var(--verified-teal)]">
            {audit.original_origins} original {audit.original_origins === 1 ? 'desk' : 'desks'}
          </span>
          {audit.wire_reprints > 0 && (
            <span className="font-data text-[11px] font-medium tabular-nums text-[var(--signal-amber)]">
              {audit.wire_reprints} wire {audit.wire_reprints === 1 ? 'reprint' : 'reprints'} collapsed
            </span>
          )}
          {hasPrimary && (
            <span className="font-data rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-1.5 py-[1px] text-[10px] font-medium text-[var(--foreground)]">
              Primary source
            </span>
          )}
          {disputed && !audit.epistemic_summary && (
            <span className="font-data rounded-full border border-[var(--wire-red)]/35 bg-[var(--wire-red)]/10 px-1.5 py-[1px] text-[10px] font-semibold text-[var(--wire-red)]">
              {audit.disputed_clusters} disputed
            </span>
          )}
        </div>

        <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
          {audit.stories_scanned} {audit.stories_scanned === 1 ? 'story' : 'stories'} ·{' '}
          {audit.total_publishers} {audit.total_publishers === 1 ? 'outlet' : 'outlets'}
          {audit.regions.length > 0
            ? ` · ${audit.regions.length} ${audit.regions.length === 1 ? 'region' : 'regions'}`
            : ''}
          {audit.min_outlets_applied > 1 ? ` · ≥${audit.min_outlets_applied}` : ''}
        </span>
      </div>

      {audit.epistemic_summary && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)]/70 pt-1.5">
          <EpistemicMiniBar epistemic={audit.epistemic_summary} showExplainer />
          <EvidenceLensToggle size="xs" />
        </div>
      )}
    </div>
  );
}

export function ClaimVerdictCard({
  result,
  query,
  onNavigate,
}: {
  result: VerificationResult;
  query: string;
  onNavigate: () => void;
}) {
  const style = verdictStyleFor(result.expanded_status || result.verdict);

  return (
    <section
      aria-label="Atomic claim verdict"
      className={`overflow-hidden rounded-[12px] border bg-[var(--surface-elevated)] ${style.cardBorder}`}
    >
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-data inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`} />
              Claim verdict
            </span>
            <span
              className={`font-data rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-none ${style.badge}`}
            >
              {style.label}
            </span>
          </div>
          <Link
            href={`/verify?q=${encodeURIComponent(query)}`}
            onClick={onNavigate}
            data-cursor="verify"
            className="font-data group inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] transition-opacity duration-[150ms] hover:opacity-80"
          >
            Full audit in /verify
            <ArrowRight size={11} className="nudge-arrow" />
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
            <span className="font-data text-[var(--foreground-subtle)]">
              Strength:{' '}
              <strong className="font-semibold text-[var(--foreground)]">
                {humanizeToken(result.evidence_strength)}
              </strong>
            </span>
            <span className="font-data text-[var(--foreground-subtle)]">
              Freshness:{' '}
              <strong className="font-semibold text-[var(--foreground)]">
                {humanizeToken(result.freshness)}
              </strong>
            </span>
            <span className="font-data text-[var(--foreground-subtle)]">
              Coverage:{' '}
              <strong className="font-semibold text-[var(--foreground)]">
                {humanizeToken(result.coverage_completeness)}
              </strong>
            </span>
          </div>

          {result.epistemic && <EpistemicMiniBar epistemic={result.epistemic} compact />}
        </div>

        {result.note && (
          <p className="text-[13px] leading-relaxed text-[var(--foreground-muted)]">
            {result.note}
          </p>
        )}

        {result.syndication_warning && (
          <p className="font-data rounded-[8px] border border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/10 px-2.5 py-1.5 text-[11px] leading-snug text-[var(--signal-amber)]">
            {result.syndication_warning}
          </p>
        )}

        {result.sub_claims.length > 0 && (
          <ol className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-1">
            {result.sub_claims.map((sc, i) => {
              const scStyle = verdictStyleFor(sc.expanded_status || sc.status);
              return (
                <li
                  key={`${i}-${sc.text.slice(0, 24)}`}
                  className="py-2.5 first:pt-2 last:pb-0"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      #{i + 1}
                    </span>
                    <span
                      className={`font-data rounded-full border px-2 py-0.5 text-[10px] font-medium leading-none ${scStyle.badge}`}
                    >
                      {scStyle.label}
                    </span>
                    <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      {sc.independence_group_count}{' '}
                      {sc.independence_group_count === 1 ? 'desk' : 'desks'}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-[var(--foreground)]">
                    {sc.text}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}

export function CitationCard({
  cite,
  active,
  onHover,
  onClose,
}: {
  cite: Citation;
  active: boolean;
  onHover: (n: number | null) => void;
  onClose: () => void;
}) {
  const { isMath } = useEvidenceLens();
  const hasOriginBreakdown =
    typeof cite.original_reporting_count === 'number' &&
    cite.original_reporting_count !== cite.independent_count;
  const epView = cite.epistemic ? describeEvidence(cite.epistemic) : null;
  const isDisputed = (cite.epistemic?.conflict_k ?? 0) >= 0.25;

  return (
    <Link
      href={`/story/${cite.slug}`}
      onClick={onClose}
      onMouseEnter={() => onHover(cite.n)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(cite.n)}
      onBlur={() => onHover(null)}
      data-cursor="read"
      data-active={active}
      className="group flex h-full gap-2.5 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] p-3 transition-[border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-sm)] data-[active=true]:border-[var(--accent)] data-[active=true]:shadow-[var(--shadow-sm)]"
    >
      <span className="cite-chip !mx-0 mt-0.5 shrink-0" data-active={active}>
        {cite.n}
      </span>
      <div className="min-w-0 flex-1">
        <span className="headline-link line-clamp-2 text-[13.5px] font-medium leading-snug text-[var(--foreground)]">
          {cite.title}
        </span>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <CorroborationMeter outlets={cite.independent_count} size="sm" />
          {cite.outlets && cite.outlets.length > 0 && (
            <SourceLogoStack
              sources={cite.outlets}
              totalCount={cite.independent_count}
              max={4}
              size="xs"
            />
          )}
          {hasOriginBreakdown && (
            <span className="font-data text-[10.5px] tabular-nums text-[var(--verified-teal)]">
              {cite.original_reporting_count} original / {cite.independent_count}
            </span>
          )}
          {cite.wire_reprints != null && cite.wire_reprints > 0 && (
            <span className="font-data text-[10.5px] tabular-nums text-[var(--signal-amber)]">
              {cite.wire_reprints} wire
            </span>
          )}
          {cite.first_seen_at && (
            <span
              className="font-data text-[10.5px] text-[var(--foreground-subtle)]"
              suppressHydrationWarning
            >
              {relativeTime(new Date(cite.first_seen_at))}
            </span>
          )}
        </div>

        {(epView || cite.has_primary_source || cite.proof_hash) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--border)]/65 pt-1.5">
            {epView && (
              <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                {isMath
                  ? `b ${epView.norm.confirmedPct}% · u ${epView.norm.openPct}%`
                  : `${epView.norm.confirmedPct}% confirmed`}
              </span>
            )}
            {isDisputed && (
              <span className="font-data rounded-full border border-[var(--wire-red)]/35 bg-[var(--wire-red)]/10 px-1.5 py-[1px] text-[9.5px] font-semibold text-[var(--wire-red)]">
                Disputed
              </span>
            )}
            {cite.has_primary_source && (
              <span className="font-data rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-[1px] text-[9.5px] text-[var(--foreground-muted)]">
                Primary source
              </span>
            )}
            {cite.proof_hash && (
              <span
                title={`Tamper-proof snapshot sha256:${cite.proof_hash}`}
                className="font-data inline-flex items-center gap-1 text-[10px] text-[var(--verified-teal)]"
              >
                <CheckIcon size={9} />
                <span>{isMath ? 'Signed' : 'Verified'}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </Link>
  );
}
