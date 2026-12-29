"use client";

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { NewsroomComparison as NewsroomComparisonData } from '@/lib/types';

/**
 * NewsroomComparison — side-by-side comparison of how independent newsrooms
 * and primary sources cover the same event (Blueprint §6 & §10.1).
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
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t border-[var(--border)] py-12"
    >
      <p className="eyebrow mb-3">Analysis · Newsroom comparison</p>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="comparison-heading" className="text-display-lg font-display text-[var(--foreground)]">
          What newsrooms are reporting
        </h2>
        <span className="font-data text-[12px] text-[var(--foreground-subtle)]">
          {comparison.syndication_summary.independent_reporting_origins} reporting{' '}
          {comparison.syndication_summary.independent_reporting_origins === 1 ? 'origin' : 'origins'} ·{' '}
          {comparison.syndication_summary.total_publishers} publishers
        </span>
      </div>
      <p className="text-body-sm measure mt-1.5 text-[var(--foreground-muted)]">
        {comparison.syndication_summary.explanation} {comparison.emphasis_disclaimer}
      </p>

      {/* Primary / Official sources separated cleanly from journalism */}
      {primarySources.length > 0 && (
        <div className="mt-6 border-l-2 border-[var(--accent)] bg-[var(--accent)]/[0.06] p-4">
          <h3 className="text-label mb-2 text-[var(--accent)]">
            Primary & official sources ({primarySources.length})
          </h3>
          <ul className="space-y-2.5">
            {primarySources.map((src) => (
              <li key={src.publisher_domain} className="text-[13px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-data font-semibold text-[var(--foreground)]">{src.outlet}</span>
                  <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                    {src.region}
                  </span>
                </div>
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 block text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--accent)]"
                >
                  {src.headline}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Interactive outlet filter bar */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOriginalOnly((v) => !v)}
          aria-pressed={originalOnly}
          className={`font-data rounded-full border px-3 py-1 text-[11.5px] transition-colors ${
            originalOnly
              ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
              : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
          }`}
        >
          {originalOnly ? '✓ Original reporting only' : 'Original reporting only'}
        </button>
        {newsrooms.slice(0, 8).map((n) => {
          const active = selectedDomains.includes(n.publisher_domain);
          return (
            <button
              key={n.publisher_domain}
              type="button"
              onClick={() => toggleDomain(n.publisher_domain)}
              aria-pressed={active}
              className={`font-data rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                active
                  ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                  : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
              }`}
            >
              {n.outlet}
            </button>
          );
        })}
        {selectedDomains.length > 0 && (
          <button
            type="button"
            onClick={() => setSelectedDomains([])}
            className="font-data px-2 py-1 text-[11px] text-[var(--foreground-subtle)] underline hover:text-[var(--foreground)]"
          >
            Reset
          </button>
        )}
      </div>

      {/* Side-by-side comparison cards */}
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        {filteredNewsrooms.slice(0, 8).map((n) => (
          <article
            key={n.publisher_domain}
            className="flex flex-col justify-between border border-[var(--border)] bg-[var(--surface-elevated)] p-4"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Link
                    href={`/sources/${encodeURIComponent(n.publisher_domain)}`}
                    className="font-data text-[13px] font-semibold text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                  >
                    {n.outlet}
                  </Link>
                  {n.parent_organization && (
                    <span className="font-data ml-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                      ({n.parent_organization})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {n.is_first_to_report && (
                    <span className="font-data rounded bg-[var(--accent)]/10 px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                      First on wire
                    </span>
                  )}
                  {n.is_syndicated ? (
                    <span className="font-data rounded bg-[var(--accent-secondary)]/12 px-1.5 py-0.5 text-[10px] text-[var(--accent-secondary)]">
                      Wire copy{n.wire_credit ? ` · ${n.wire_credit}` : ''}
                    </span>
                  ) : (
                    <span className="font-data rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)]">
                      Original
                    </span>
                  )}
                </div>
              </div>

              <h3 className="font-display mt-2.5 text-[16px] leading-snug text-[var(--foreground)]">
                <a
                  href={n.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors hover:text-[var(--accent)]"
                >
                  {n.headline}
                </a>
              </h3>

              {n.editorial_emphasis && n.editorial_emphasis !== n.headline && (
                <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                  <span className="font-data mr-1 text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                    Emphasis:
                  </span>
                  {n.editorial_emphasis}
                </p>
              )}

              {n.distinctive_terms.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {n.distinctive_terms.slice(0, 4).map((term) => (
                    <span
                      key={term}
                      className="font-data rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)]"
                    >
                      {term}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="font-data mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-[10.5px] text-[var(--foreground-subtle)]">
              <span>
                {n.region}
                {n.author ? ` · ${n.author}` : ''}
              </span>
              <span>
                {n.version_count > 1 ? `v${n.version_count} updated · ` : ''}
                {n.independence_group_id}
              </span>
            </div>
          </article>
        ))}
      </div>

      {/* Shared wire / syndication groups */}
      {comparison.syndication_summary.shared_origin_groups.length > 0 && (
        <div className="mt-5 border-l-2 border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3 text-[12px] text-[var(--foreground-muted)]">
          <p className="font-data text-[11px] font-semibold uppercase tracking-wider text-[var(--foreground)]">
            Syndication & shared reporting origins
          </p>
          <ul className="mt-1.5 space-y-1">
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
