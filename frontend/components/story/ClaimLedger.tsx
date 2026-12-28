"use client";

import { useState } from 'react';
import type { StoryClaimItem } from '@/lib/types';

/**
 * ClaimLedger — auditable claim-level verification table (Blueprint §10.1).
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

export default function ClaimLedger({ claims }: { claims?: StoryClaimItem[] }) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  if (!claims || claims.length === 0) return null;

  const toggle = (id: string) =>
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <section
      id="claims"
      aria-labelledby="claims-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t border-[var(--border)] py-12"
    >
      <p className="eyebrow mb-3">Evidence · Claim-level ledger</p>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="claims-heading" className="text-display-lg font-display text-[var(--foreground)]">
          What each claim rests on
        </h2>
        <span className="font-data text-[12px] text-[var(--foreground-subtle)]">
          {claims.length} atomic {claims.length === 1 ? 'claim' : 'claims'}
        </span>
      </div>
      <p className="text-body-sm measure mb-6 mt-1.5 text-[var(--foreground-muted)]">
        Claims are evaluated per independent reporting origin. Wire reprints share one origin,
        and attributed official assertions are separated from independent verification.
      </p>

      <ol className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {claims.map((claim) => {
          const meta = STATUS_META[claim.expanded_status] ?? STATUS_META[claim.status] ?? STATUS_META.single_source_unconfirmed;
          const isExpanded = Boolean(openIds[claim.claim_id]);
          return (
            <li key={claim.claim_id} className="py-5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`font-data rounded-[var(--radius-chip)] border px-2 py-0.5 text-[11px] font-medium ${meta.border} ${meta.bg} ${meta.text}`}
                >
                  {meta.label}
                </span>
                <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                  Evidence: <strong className="font-medium text-[var(--foreground-muted)]">{claim.evidence_strength}</strong>
                </span>
                <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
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

              <p className="text-body-md measure mt-2.5 text-[var(--foreground)]">
                {claim.claim_text}
              </p>

              {claim.limitations && claim.limitations.length > 0 && (
                <p className="font-data mt-2 text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
                  {claim.limitations[0]}
                </p>
              )}

              {claim.evidence.length > 0 && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => toggle(claim.claim_id)}
                    aria-expanded={isExpanded}
                    className="font-data inline-flex items-center gap-1.5 text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                  >
                    <span>
                      {isExpanded ? 'Hide' : 'Inspect'} {claim.evidence.length}{' '}
                      {claim.evidence.length === 1 ? 'evidence link' : 'evidence links'}
                    </span>
                    <span aria-hidden="true">{isExpanded ? '▴' : '▾'}</span>
                  </button>

                  {isExpanded && (
                    <ul className="mt-3 space-y-3 border-l-2 border-[var(--border)] pl-4">
                      {claim.evidence.map((ev, idx) => (
                        <li key={`${claim.claim_id}-${idx}`} className="text-[12.5px]">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <a
                              href={ev.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="font-data font-semibold text-[var(--foreground)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--accent)]"
                            >
                              {ev.outlet}
                            </a>
                            <span className="font-data rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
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
                            <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                              “{ev.span_excerpt}”
                            </p>
                          )}
                          {ev.rationale && (
                            <p className="font-data mt-0.5 text-[11px] text-[var(--foreground-subtle)]">
                              {ev.rationale}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
