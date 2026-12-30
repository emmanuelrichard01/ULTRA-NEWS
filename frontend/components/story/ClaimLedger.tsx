"use client";

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { GlassSlidingLens } from '@/components/LiquidGlass';
import SourceLogo from '@/components/SourceLogo';
import { EpistemicGauge } from './EpistemicGauge';
import type { StoryClaimItem } from '@/lib/types';

/**
 * ClaimLedger — auditable claim-level verification table.
 *
 * Replaces opaque "story is true" labels with atomic claims, explicit
 * reporting-origin counts, qualitative evidence strength, sensitive-claim
 * notices, and expandable per-article evidence spans with stance + lineage.
 */

const STATUS_META: Record<
  string,
  { label: string; border: string; text: string; bg: string }
> = {
  corroborated: {
    label: 'Corroborated',
    border: 'border-[var(--accent)]/40',
    text: 'text-[var(--accent)]',
    bg: 'bg-[var(--accent)]/10',
  },
  developing: {
    label: 'Developing',
    border: 'border-[var(--border-strong)]',
    text: 'text-[var(--foreground)]',
    bg: 'bg-[var(--surface)]',
  },
  disputed: {
    label: 'Disputed',
    border: 'border-[var(--accent-secondary)]/50',
    text: 'text-[var(--accent-secondary)]',
    bg: 'bg-[var(--accent-secondary)]/10',
  },
  contradicted: {
    label: 'Contradicted',
    border: 'border-[var(--wire-red)]/50',
    text: 'text-[var(--wire-red)]',
    bg: 'bg-[var(--wire-red)]/10',
  },
  unsupported: {
    label: 'Attributed only',
    border: 'border-[var(--accent-secondary)]/40',
    text: 'text-[var(--accent-secondary)]',
    bg: 'bg-[var(--accent-secondary)]/10',
  },
  partially_supported: {
    label: 'Partially supported',
    border: 'border-[var(--accent-secondary)]/40',
    text: 'text-[var(--accent-secondary)]',
    bg: 'bg-[var(--accent-secondary)]/10',
  },
  single_source_unconfirmed: {
    label: 'Single origin',
    border: 'border-[var(--border-strong)]',
    text: 'text-[var(--foreground-muted)]',
    bg: 'bg-[var(--surface)]',
  },
  not_seen_on_wire: {
    label: 'Not seen on wire',
    border: 'border-[var(--border)]',
    text: 'text-[var(--foreground-subtle)]',
    bg: 'bg-[var(--surface)]',
  },
};

const STANCE_LABELS: Record<string, string> = {
  supports: 'Supports',
  contradicts: 'Contradicts',
  attributes: 'Attributes to source',
  mentions: 'Mentions',
  contextualises: 'Contextualises',
  unclear: 'Unclear',
};

const CLASS_LABELS: Record<string, string> = {
  primary: 'Primary document',
  official_statement: 'Official statement',
  firsthand_reporting: 'Firsthand reporting',
  secondary_reporting: 'Secondary reporting',
  wire_reprint: 'Wire reprint',
  expert_analysis: 'Analysis',
};

type FilterKey = 'all' | 'corroborated' | 'disputed' | 'attributed' | 'sensitive';

function bucketOf(claim: StoryClaimItem): 'corroborated' | 'developing' | 'disputed' | 'attributed' {
  const s = claim.expanded_status || claim.status;
  if (s === 'disputed' || s === 'contradicted') return 'disputed';
  if (s === 'corroborated') return 'corroborated';
  if (claim.primary_source_only || s === 'unsupported' || s === 'single_source_unconfirmed') {
    return 'attributed';
  }
  return 'developing';
}

export default function ClaimLedger({ claims }: { claims?: StoryClaimItem[] }) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<FilterKey>('all');
  const filterRef = useRef<HTMLDivElement>(null);

  const summary = useMemo(() => {
    const items = claims ?? [];
    let corroborated = 0;
    let developing = 0;
    let disputed = 0;
    let attributed = 0;
    let sensitive = 0;
    for (const c of items) {
      const b = bucketOf(c);
      if (b === 'corroborated') corroborated += 1;
      else if (b === 'disputed') disputed += 1;
      else if (b === 'attributed') attributed += 1;
      else developing += 1;
      if (c.sensitive_category) sensitive += 1;
    }
    return {
      total: items.length,
      corroborated,
      developing,
      disputed,
      attributed,
      sensitive,
    };
  }, [claims]);

  const filteredClaims = useMemo(() => {
    const items = claims ?? [];
    if (filter === 'all') return items;
    if (filter === 'corroborated') return items.filter((c) => bucketOf(c) === 'corroborated');
    if (filter === 'disputed') return items.filter((c) => bucketOf(c) === 'disputed');
    if (filter === 'attributed') return items.filter((c) => bucketOf(c) === 'attributed');
    if (filter === 'sensitive') return items.filter((c) => Boolean(c.sensitive_category));
    return items;
  }, [claims, filter]);

  if (!claims || claims.length === 0) return null;

  const toggle = (id: string) =>
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const expandableVisible = filteredClaims.filter((c) => c.evidence.length > 0);
  const allOpen =
    expandableVisible.length > 0 &&
    expandableVisible.every((c) => Boolean(openIds[c.claim_id]));

  const toggleAll = () => {
    if (allOpen) {
      setOpenIds({});
    } else {
      const next: Record<string, boolean> = {};
      expandableVisible.forEach((c) => {
        next[c.claim_id] = true;
      });
      setOpenIds(next);
    }
  };

  const filterPills: { key: FilterKey; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: summary.total },
    ...(summary.corroborated > 0
      ? [{ key: 'corroborated' as const, label: 'Corroborated', count: summary.corroborated }]
      : []),
    ...(summary.disputed > 0
      ? [{ key: 'disputed' as const, label: 'Disputed', count: summary.disputed }]
      : []),
    ...(summary.attributed > 0
      ? [{ key: 'attributed' as const, label: 'Attributed / single', count: summary.attributed }]
      : []),
    ...(summary.sensitive > 0
      ? [{ key: 'sensitive' as const, label: 'High-impact', count: summary.sensitive }]
      : []),
  ];

  const segments = [
    { key: 'corroborated', count: summary.corroborated, label: 'Corroborated', color: 'var(--verified-teal)' },
    { key: 'developing', count: summary.developing, label: 'Developing', color: 'var(--foreground-muted)' },
    { key: 'attributed', count: summary.attributed, label: 'Attributed / single', color: 'var(--signal-amber)' },
    { key: 'disputed', count: summary.disputed, label: 'Disputed', color: 'var(--wire-red)' },
  ].filter((s) => s.count > 0);

  return (
    <section
      id="claims"
      aria-labelledby="claims-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] py-6"
    >
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="claims-heading" className="text-display-lg font-display text-[var(--foreground)]">
          What each claim rests on
        </h2>
        <span className="font-data text-[12px] tabular-nums text-[var(--foreground-subtle)]">
          {claims.length} atomic {claims.length === 1 ? 'claim' : 'claims'}
        </span>
      </div>
      <p className="mb-5 mt-1.5 max-w-[65ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
        Claims are evaluated per independent reporting origin. Wire reprints share one origin,
        and attributed official assertions are separated from independent verification.
      </p>

      {/* Consensus Breakdown Bar */}
      {summary.total >= 2 && (
        <div className="mb-6">
          <div
            className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
            role="img"
            aria-label={`Claim breakdown: ${segments.map((s) => `${s.count} ${s.label.toLowerCase()}`).join(', ')}`}
          >
            {segments.map((seg) => (
              <div
                key={seg.key}
                style={{
                  width: `${(seg.count / summary.total) * 100}%`,
                  backgroundColor: seg.color,
                }}
                className="h-full border-r border-[var(--background)] last:border-r-0"
              />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            {segments.map((seg) => (
              <span
                key={seg.key}
                className="font-data inline-flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--foreground-muted)]"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: seg.color }}
                  aria-hidden="true"
                />
                <strong className="font-semibold text-[var(--foreground)]">{seg.count}</strong>{' '}
                {seg.label}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Filter pills + expand/collapse all */}
      {(filterPills.length > 2 || expandableVisible.length > 1) && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          {filterPills.length > 2 && (
            <div
              ref={filterRef}
              role="group"
              aria-label="Filter claims by status"
              className="glass-track inline-flex max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-[var(--radius-pill)] p-0.5"
            >
              <GlassSlidingLens
                containerRef={filterRef}
                activeKey={filter}
                selector='[aria-pressed="true"]'
                variant="pill"
              />
              {filterPills.map((pill) => {
                const active = filter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setFilter(pill.key)}
                    aria-pressed={active}
                    className={`font-data relative z-[1] shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] px-3 py-1 text-[11px] transition-colors ${
                      active
                        ? 'font-medium text-[var(--inverse-foreground)]'
                        : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {pill.label}{' '}
                    <span className="tabular-nums opacity-75">{pill.count}</span>
                  </button>
                );
              })}
            </div>
          )}
          {expandableVisible.length > 1 && (
            <button
              type="button"
              data-cursor="inspect"
              onClick={toggleAll}
              className="font-data text-[11px] text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-2 transition-colors hover:text-[var(--foreground)]"
            >
              {allOpen ? 'Collapse all evidence' : 'Expand all evidence'}
            </button>
          )}
        </div>
      )}

      <ol className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {filteredClaims.map((claim) => {
          const meta = STATUS_META[claim.expanded_status] ?? STATUS_META[claim.status] ?? STATUS_META.single_source_unconfirmed;
          const isExpanded = Boolean(openIds[claim.claim_id]);
          return (
            <li key={claim.claim_id} className="py-5">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`font-data rounded-[var(--radius-chip)] border px-2 py-0.5 text-[11px] font-medium ${meta.border} ${meta.bg} ${meta.text}`}
                  >
                    {meta.label}
                  </span>
                  <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                    Evidence: <strong className="font-medium text-[var(--foreground-muted)]">{claim.evidence_strength}</strong>
                  </span>
                  <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                    · {claim.independence_group_count}{' '}
                    {claim.independence_group_count === 1 ? 'reporting origin' : 'reporting origins'}
                  </span>
                  {claim.primary_source_only && (
                    <span className="font-data rounded-[var(--radius-chip)] border border-[var(--accent-secondary)]/40 bg-[var(--accent-secondary)]/10 px-2 py-0.5 text-[10.5px] text-[var(--accent-secondary)]">
                      Official / attributed only
                    </span>
                  )}
                  {claim.sensitive_category && (
                    <span className="font-data rounded-[var(--radius-chip)] border border-[var(--border-strong)] px-2 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
                      High-impact: {claim.sensitive_category.replace(/_/g, ' ')}
                    </span>
                  )}
                </div>

                {claim.epistemic && (
                  <EpistemicGauge
                    opinion={claim.epistemic}
                    variant="compact"
                    className="w-40 shrink-0"
                  />
                )}
              </div>

              <p className="mt-2.5 max-w-[65ch] text-[15px] leading-[1.6] text-[var(--foreground)]">
                {claim.claim_text}
              </p>

              {claim.limitations && claim.limitations.length > 0 && (
                <p className="font-data mt-2 max-w-[65ch] text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
                  {claim.limitations[0]}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                {claim.evidence.length > 0 && (
                  <button
                    type="button"
                    data-cursor="inspect"
                    onClick={() => toggle(claim.claim_id)}
                    aria-expanded={isExpanded}
                    className="font-data inline-flex items-center gap-1.5 text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                  >
                    <span>
                      {isExpanded ? 'Hide' : 'Inspect'} {claim.evidence.length}{' '}
                      {claim.evidence.length === 1 ? 'evidence link' : 'evidence links'}
                    </span>
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      className={`transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    >
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                )}
                <Link
                  href={`/verify?q=${encodeURIComponent(claim.claim_text)}`}
                  data-cursor="verify"
                  className="font-data text-[11px] text-[var(--foreground-subtle)] transition-colors hover:text-[var(--verified-teal)]"
                >
                  Verify in workbench →
                </Link>
              </div>

              {isExpanded && claim.evidence.length > 0 && (
                <ul className="mt-3.5 space-y-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]/70 p-4">
                  {claim.evidence.map((ev, idx) => (
                    <li key={`${claim.claim_id}-${idx}`} className="text-[12.5px]">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <a
                          href={ev.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-cursor="external"
                          className="font-data inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--accent)]"
                        >
                          <SourceLogo domain={ev.publisher_domain} name={ev.outlet} size="xs" />
                          <span>{ev.outlet}</span>
                        </a>
                        {ev.publisher_domain && (
                          <Link
                            href={`/sources/${encodeURIComponent(ev.publisher_domain)}`}
                            className="font-data text-[10.5px] text-[var(--foreground-subtle)] hover:text-[var(--verified-teal)] hover:underline"
                          >
                            profile
                          </Link>
                        )}
                        <span className="font-data rounded-[var(--radius-chip)] bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
                          {STANCE_LABELS[ev.stance] ?? ev.stance}
                        </span>
                        <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                          {CLASS_LABELS[ev.evidence_class] ?? ev.evidence_class}
                          {ev.wire_credit ? ` (${ev.wire_credit})` : ''}
                        </span>
                        <span className="font-data text-[10px] text-[var(--foreground-subtle)]">
                          · group {ev.independence_group_id}
                        </span>
                      </div>
                      {ev.span_excerpt && (
                        <p className="mt-1.5 max-w-[65ch] text-[13px] leading-[1.58] text-[var(--foreground-muted)]">
                          “{ev.span_excerpt}”
                        </p>
                      )}
                      {ev.rationale && (
                        <p className="font-data mt-1 text-[11px] text-[var(--foreground-subtle)]">
                          {ev.rationale}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
