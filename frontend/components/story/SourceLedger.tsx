"use client";

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';

import type { StoryArticle } from '@/lib/types';
import { PlayIcon } from '@/components/icons';

type SourceFilter = 'all' | 'original' | 'primary' | 'video';

/**
 * SourceLedger — every article behind the story, grouped by outlet.
 *
 * Ultra News shows excerpts and links out; it does not host publisher copy. So
 * the ledger is the page's accountability record: every claim above traces to
 * something here, and each row goes to the newsroom that wrote it.
 *
 * Grouping by outlet rather than listing articles flat keeps a newsroom filing
 * five updates from looking like five separate corroborations.
 */
export default function SourceLedger({ articles }: { articles: StoryArticle[] }) {
  const [filter, setFilter] = useState<SourceFilter>('all');

  const { groups, counts } = useMemo(() => {
    const byOutlet = new Map<string, StoryArticle[]>();
    [...articles]
      .sort((a, b) => new Date(a.published_date).getTime() - new Date(b.published_date).getTime())
      .forEach((article) => {
        const list = byOutlet.get(article.source.name) ?? [];
        list.push(article);
        byOutlet.set(article.source.name, list);
      });

    const entries = [...byOutlet.entries()];
    const original = entries.filter(([, list]) => list.some((a) => !a.is_syndicated)).length;
    const primary = entries.filter(([, list]) => list[0]?.source.source_type === 'primary').length;
    const video = entries.filter(([, list]) => list.some((a) => Boolean(a.video_url))).length;

    return {
      groups: entries,
      counts: {
        all: entries.length,
        original,
        primary,
        video,
      },
    };
  }, [articles]);

  if (articles.length === 0) return null;

  const filteredGroups = groups.filter(([, list]) => {
    if (filter === 'original') return list.some((a) => !a.is_syndicated);
    if (filter === 'primary') return list[0]?.source.source_type === 'primary';
    if (filter === 'video') return list.some((a) => Boolean(a.video_url));
    return true;
  });

  const filterPills: { key: SourceFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All outlets', count: counts.all },
    ...(counts.original > 0 && counts.original < counts.all
      ? [{ key: 'original' as const, label: 'Original only', count: counts.original }]
      : []),
    ...(counts.primary > 0
      ? [{ key: 'primary' as const, label: 'Primary sources', count: counts.primary }]
      : []),
    ...(counts.video > 0
      ? [{ key: 'video' as const, label: 'With video', count: counts.video }]
      : []),
  ];

  return (
    <section aria-labelledby="ledger-heading" className="border-t border-[var(--border)] py-12">
      <h2 id="ledger-heading" className="text-display-lg font-display text-[var(--foreground)]">
        Every source
      </h2>
      <p className="text-body-sm measure mb-5 mt-1.5 text-[var(--foreground-muted)]">
        {articles.length} {articles.length === 1 ? 'article' : 'articles'} from{' '}
        {groups.length} {groups.length === 1 ? 'outlet' : 'outlets'}. Links go to
        the original reporting; outlet names open their transparency profile.
      </p>

      {filterPills.length > 1 && (
        <div className="mb-6 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter sources">
          {filterPills.map((pill) => {
            const active = filter === pill.key;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setFilter(pill.key)}
                aria-pressed={active}
                className={`font-data rounded-[var(--radius-chip)] border px-2.5 py-1 text-[11px] transition-colors ${
                  active
                    ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                }`}
              >
                {pill.label}{' '}
                <span className="tabular-nums opacity-75">{pill.count}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-6">
        {filteredGroups.map(([outlet, outletArticles]) => {
          const domain = outletArticles[0]?.source.publisher;
          const region = outletArticles[0]?.source.region;
          return (
            <div key={outlet}>
              <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                {domain ? (
                  <Link
                    href={`/sources/${encodeURIComponent(domain)}`}
                    className="font-data text-[13px] font-semibold text-[var(--foreground)] transition-colors hover:text-[var(--verified-teal)] hover:underline"
                  >
                    {outlet}
                  </Link>
                ) : (
                  <h3 className="font-data text-[13px] font-semibold text-[var(--foreground)]">
                    {outlet}
                  </h3>
                )}
                {region && (
                  <span className="font-data text-[10.5px] capitalize text-[var(--foreground-subtle)]">
                    {region.replace(/-/g, ' ')}
                  </span>
                )}
                {outletArticles[0]?.source.source_type === 'primary' && (
                  <span className="font-data rounded-[var(--radius-chip)] border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 px-1.5 py-[1px] text-[10px] font-medium uppercase tracking-wide text-[var(--verified-teal)]">
                    Primary source
                  </span>
                )}
                {outletArticles.length > 1 && (
                  <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                    {outletArticles.length} updates
                  </span>
                )}
              </div>

              <ul className="space-y-2 border-l border-[var(--border)] pl-4">
                {outletArticles.map((article) => (
                  <li key={article.url}>
                    <a
                      href={article.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-baseline gap-2"
                    >
                      <span className="text-body-sm text-[var(--foreground-muted)] transition-colors group-hover:text-[var(--accent)]">
                        {article.title}
                      </span>
                      <svg
                        width="11" height="11" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                        className="shrink-0 translate-y-[1px] text-[var(--foreground-subtle)]"
                        aria-hidden="true"
                      >
                        <path d="M7 17 17 7M9 7h8v8" />
                      </svg>
                    </a>
                    <time
                      dateTime={new Date(article.published_date).toISOString()}
                      className="font-data text-[11px] text-[var(--foreground-subtle)]"
                      suppressHydrationWarning
                    >
                      {formatDistanceToNow(new Date(article.published_date), { addSuffix: true })}
                    </time>
                    {article.is_syndicated && (
                      <span className="font-data ml-2 inline-flex items-center rounded-[var(--radius-chip)] border border-[var(--border-strong)] px-1.5 py-[1px] text-[10px] text-[var(--foreground-subtle)]">
                        {article.wire_credit ? `${article.wire_credit} wire reprint` : 'Wire reprint'}
                      </span>
                    )}
                    {/* Video plays on the publisher's page, in their player — never here. */}
                    {article.video_url && (
                      <a
                        href={article.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--foreground-muted)] underline-offset-2 hover:text-[var(--accent)] hover:underline"
                      >
                        <PlayIcon size={8} />
                        Watch at {article.source.name}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
