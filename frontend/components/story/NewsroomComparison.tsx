"use client";

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { EditorialCard } from '@/components/EditorialMotion';
import SourceLogo from '@/components/SourceLogo';
import type { NewsroomComparison as NewsroomComparisonData } from '@/lib/types';

/**
 * NewsroomComparison — side-by-side comparison of how independent newsrooms
 * and primary sources cover the same event.
 *
 * Explicitly separates editorial emphasis from factual contradiction, groups
 * by publisher domain, surfaces parent organisations and regions, and makes
 * wire syndication lineage visible rather than hidden.
 */

export default function NewsroomComparison({
  comparison,
}: {
  comparison?: NewsroomComparisonData | null;
}) {
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [originalOnly, setOriginalOnly] = useState(false);

  const newsrooms = useMemo(() => comparison?.newsrooms ?? [], [comparison?.newsrooms]);
  const primarySources = comparison?.primary_sources ?? [];

  const filteredNewsrooms = useMemo(() => {
    return newsrooms.filter((n) => {
      if (originalOnly && n.is_syndicated) return false;
      if (selectedDomains.length > 0 && !selectedDomains.includes(n.publisher_domain)) {
        return false;
      }
      return true;
    });
  }, [newsrooms, originalOnly, selectedDomains]);

  if (!comparison || newsrooms.length + primarySources.length < 2) return null;

  const toggleDomain = (domain: string) => {
    setSelectedDomains((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain]
    );
  };

  return (
    <section
      id="comparison"
      aria-labelledby="comparison-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] py-6"
    >
      <p className="eyebrow mb-2.5">Newsroom comparison</p>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="comparison-heading" className="text-display-lg font-display text-[var(--foreground)]">
          What newsrooms are reporting
        </h2>
        <span className="font-data text-[12px] tabular-nums text-[var(--foreground-subtle)]">
          {comparison.syndication_summary.independent_reporting_origins} reporting{' '}
          {comparison.syndication_summary.independent_reporting_origins === 1 ? 'origin' : 'origins'} ·{' '}
          {comparison.syndication_summary.total_publishers} publishers
        </span>
      </div>
      <p className="mt-1.5 max-w-[65ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
        {comparison.syndication_summary.explanation} {comparison.emphasis_disclaimer}
      </p>

      {/* Primary / Official sources separated cleanly from journalism */}
      {primarySources.length > 0 && (
        <div className="mt-6 rounded-[var(--radius-card)] border border-[var(--accent)]/25 bg-[var(--accent)]/[0.05] p-4 sm:p-5">
          <h3 className="text-label mb-2.5 flex items-center gap-2 text-[var(--accent)]">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            Primary &amp; official sources ({primarySources.length})
          </h3>
          <ul className="space-y-3">
            {primarySources.map((src) => (
              <li key={src.publisher_domain} className="text-[13.5px]">
                <div className="flex flex-wrap items-center gap-2">
                  <SourceLogo domain={src.publisher_domain} name={src.outlet} size="sm" />
                  <span className="font-data font-semibold text-[var(--foreground)]">{src.outlet}</span>
                  <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                    {src.region}
                  </span>
                </div>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-cursor="external"
                  className="headline-link mt-0.5 inline-block text-[var(--foreground-muted)] hover:text-[var(--accent)]"
                >
                  {src.headline}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Interactive outlet filter bar */}
      <div className="mt-6 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOriginalOnly((v) => !v)}
          aria-pressed={originalOnly}
          className={`font-data rounded-full border px-3 py-1 text-[11px] transition-[color,border-color,background-color,transform] duration-150 active:scale-[0.97] ${
            originalOnly
              ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
              : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
          }`}
        >
          {originalOnly ? 'Original only (active)' : 'Original reporting only'}
        </button>
        {newsrooms.slice(0, 8).map((n) => {
          const active = selectedDomains.includes(n.publisher_domain);
          return (
            <button
              key={n.publisher_domain}
              type="button"
              onClick={() => toggleDomain(n.publisher_domain)}
              aria-pressed={active}
              className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-[color,border-color,background-color,transform] duration-150 active:scale-[0.97] ${
                active
                  ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                  : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
              }`}
            >
              <SourceLogo domain={n.publisher_domain} name={n.outlet} size="xs" />
              <span>{n.outlet}</span>
            </button>
          );
        })}
        {selectedDomains.length > 0 && (
          <button
            type="button"
            onClick={() => setSelectedDomains([])}
            className="font-data px-2 py-1 text-[11px] text-[var(--foreground-subtle)] underline underline-offset-2 hover:text-[var(--foreground)]"
          >
            Reset
          </button>
        )}
      </div>

      {/* Side-by-side comparison cards */}
      <div className="mt-5 grid gap-3.5 sm:grid-cols-2">
        {filteredNewsrooms.slice(0, 8).map((n) => (
          <EditorialCard
            key={n.publisher_domain}
            tone="elevated"
            surfaceClassName="flex flex-col justify-between p-4"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <SourceLogo domain={n.publisher_domain} name={n.outlet} size="md" />
                  <div className="min-w-0">
                    <Link
                      href={`/sources/${encodeURIComponent(n.publisher_domain)}`}
                      data-cursor="inspect"
                      data-cursor-label="Publisher"
                      className="font-data text-[13px] font-semibold text-[var(--foreground)] transition-colors hover:text-[var(--accent)] hover:underline"
                    >
                      {n.outlet}
                    </Link>
                    {n.parent_organization && (
                      <span className="font-data ml-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                        ({n.parent_organization})
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {n.is_first_to_report && (
                    <span className="font-data rounded-[var(--radius-chip)] bg-[var(--accent)]/12 px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                      First
                    </span>
                  )}
                  {n.is_syndicated ? (
                    <span className="font-data rounded-[var(--radius-chip)] bg-[var(--accent-secondary)]/12 px-1.5 py-0.5 text-[10px] text-[var(--accent-secondary)]">
                      Wire{n.wire_credit ? ` · ${n.wire_credit}` : ''}
                    </span>
                  ) : (
                    <span className="font-data rounded-[var(--radius-chip)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)]">
                      Original
                    </span>
                  )}
                </div>
              </div>

              <h3 className="font-display mt-2.5 text-[17px] leading-[1.28] text-[var(--foreground)]">
                <a
                  href={n.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-cursor="external"
                  className="headline-link transition-colors hover:text-[var(--accent)]"
                >
                  {n.headline}
                </a>
              </h3>

              {n.editorial_emphasis && n.editorial_emphasis !== n.headline && (
                <p className="mt-2 text-[13px] leading-[1.58] text-[var(--foreground-muted)]">
                  <span className="font-data mr-1 text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                    Emphasis:
                  </span>
                  {n.editorial_emphasis}
                </p>
              )}

              {n.distinctive_terms.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1">
                  {n.distinctive_terms.slice(0, 4).map((term) => (
                    <span
                      key={term}
                      className="font-data rounded-[var(--radius-chip)] border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)]"
                    >
                      {term}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="font-data mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-[10.5px] text-[var(--foreground-subtle)]">
              <span className="capitalize">
                {n.region.replace(/-/g, ' ')}
                {n.author ? ` · ${n.author}` : ''}
              </span>
              <span className="tabular-nums">
                {n.version_count > 1 ? `v${n.version_count} updated · ` : ''}
                {n.independence_group_id}
              </span>
            </div>
          </EditorialCard>
        ))}
      </div>

      {/* Shared wire / syndication groups */}
      {comparison.syndication_summary.shared_origin_groups.length > 0 && (
        <div className="mt-5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]/70 px-4 py-3.5 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
          <p className="font-data mb-1.5 flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground)]">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--foreground-subtle)]" aria-hidden="true" />
            Syndication &amp; shared reporting origins
          </p>
          <ul className="space-y-1">
            {comparison.syndication_summary.shared_origin_groups.map((grp) => (
              <li key={grp.independence_group_id}>
                <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                  {grp.independence_group_id}:
                </span>{' '}
                {grp.outlets.join(', ')} (counted as one reporting origin).
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
