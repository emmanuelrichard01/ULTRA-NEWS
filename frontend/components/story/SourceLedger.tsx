"use client";

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';

import { GlassSlidingLens } from '@/components/LiquidGlass';
import SourceLogo from '@/components/SourceLogo';
import type { StoryArticle } from '@/lib/types';
import { PlayIcon } from '@/components/icons';

type SourceFilter = 'all' | 'original' | 'primary' | 'video';

/**
 * SourceLedger — every article behind the story, grouped by outlet.
 *
 * Ultra News shows excerpts and links out; it does not host publisher copy. So
 * the ledger is the page's accountability record: every claim above traces to
 * something here, and each row goes to the newsroom that wrote it.
 */
export default function SourceLedger({ articles }: { articles: StoryArticle[] }) {
  const [filter, setFilter] = useState<SourceFilter>('all');
  const filterRef = useRef<HTMLDivElement>(null);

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
    <section aria-labelledby="ledger-heading" className="py-6">
      <h2 id="ledger-heading" className="text-display-lg font-display text-[var(--foreground)]">
        Every source
      </h2>
      <p className="mb-5 mt-1.5 max-w-[65ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
        {articles.length} {articles.length === 1 ? 'article' : 'articles'} from{' '}
        {groups.length} {groups.length === 1 ? 'outlet' : 'outlets'}. Links go to
        the original reporting; outlet names open their transparency profile.
      </p>

      {filterPills.length > 1 && (
        <div
          ref={filterRef}
          role="group"
          aria-label="Filter sources"
          className="glass-track mb-6 inline-flex max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-[var(--radius-pill)] p-0.5"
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

      <div className="space-y-6">
        {filteredGroups.map(([outlet, outletArticles]) => {
          const domain = outletArticles[0]?.source.publisher;
          const region = outletArticles[0]?.source.region;
          return (
            <div key={outlet}>
              <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                <SourceLogo domain={domain} name={outlet} size="md" />
                {domain ? (
                  <Link
                    href={`/sources/${encodeURIComponent(domain)}`}
                    data-cursor="inspect"
                    data-cursor-label="Publisher"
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
                  <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                    {outletArticles.length} updates
                  </span>
                )}
              </div>

              <ul className="space-y-2.5 border-l border-[var(--border)] pl-4">
                {outletArticles.map((article) => (
                  <li key={article.url}>
                    <a
                      href={article.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-cursor="external"
                      className="group inline-flex max-w-full items-baseline gap-1.5"
                    >
                      <span className="headline-link text-[14.5px] leading-[1.48] text-[var(--foreground-muted)] transition-colors group-hover:text-[var(--accent)]">
                        {article.title}
                      </span>
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="shrink-0 translate-y-[1px] text-[var(--foreground-subtle)] transition-transform duration-150 [@media(hover:hover)_and_(pointer:fine)]:group-hover:translate-x-[1px] [@media(hover:hover)_and_(pointer:fine)]:group-hover:-translate-y-[1px]"
                        aria-hidden="true"
                      >
                        <path d="M7 17 17 7M9 7h8v8" />
                      </svg>
                    </a>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <time
                        dateTime={new Date(article.published_date).toISOString()}
                        className="font-data text-[11px] text-[var(--foreground-subtle)]"
                        suppressHydrationWarning
                      >
                        {formatDistanceToNow(new Date(article.published_date), { addSuffix: true })}
                      </time>
                      {article.is_syndicated && (
                        <span className="font-data inline-flex items-center rounded-[var(--radius-chip)] border border-[var(--border-strong)] px-1.5 py-[1px] text-[10px] text-[var(--foreground-subtle)]">
                          {article.wire_credit ? `${article.wire_credit} wire reprint` : 'Wire reprint'}
                        </span>
                      )}
                      {article.video_url && (
                        <a
                          href={article.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-cursor="external"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--foreground-muted)] underline-offset-2 hover:text-[var(--accent)] hover:underline"
                        >
                          <PlayIcon size={8} />
                          Watch at {article.source.name}
                        </a>
                      )}
                    </div>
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
