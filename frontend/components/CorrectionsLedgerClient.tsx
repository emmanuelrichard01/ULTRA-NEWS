"use client";

import Link from 'next/link';
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';

import { BrandGlyph } from '@/components/BrandMark';
import { EditorialCard, Reveal } from '@/components/EditorialMotion';
import { GlassSlidingLens } from '@/components/LiquidGlass';
import SourceLogo from '@/components/SourceLogo';
import { ArrowRight } from '@/components/icons';
import { relativeTime } from '@/lib/time';
import type { CorrectionRecord } from '@/lib/types';

/**
 * Client filter & single-elevation renderer for `/corrections`.
 *
 * Allows `/corrections` to serve 100% Static ISR (`revalidate = 300`, zero
 * `searchParams` server bailout) while supporting instant reason filtering
 * (`all | correction | retraction | material_edit | title_update`) and optional
 * `?reason=` / `?story=` URL synchronization.
 */

export type ReasonFilter = 'all' | 'correction' | 'retraction' | 'material_edit' | 'title_update';

const REASONS: ReadonlyArray<{ id: ReasonFilter; label: string }> = [
  { id: 'all', label: 'All revisions' },
  { id: 'correction', label: 'Corrections' },
  { id: 'retraction', label: 'Retractions' },
  { id: 'material_edit', label: 'Material edits' },
  { id: 'title_update', label: 'Headline updates' },
];

const REASON_STYLE: Record<string, { label: string; badge: string; dot: string }> = {
  correction: {
    label: 'Correction',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
    dot: 'bg-[var(--signal-amber)]',
  },
  retraction: {
    label: 'Retraction',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
    dot: 'bg-[var(--wire-red)]',
  },
  material_edit: {
    label: 'Material edit',
    badge: 'border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]',
    dot: 'bg-[var(--verified-teal)]',
  },
  title_update: {
    label: 'Headline update',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
    dot: 'bg-[var(--foreground-subtle)]',
  },
};

const SEARCH_EVENT = 'ultranews:corrections-query';

function readSearchSnapshot(): string {
  if (typeof window === 'undefined') return '';
  return window.location.search || '';
}

function subscribeSearch(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('popstate', onStoreChange);
  window.addEventListener(SEARCH_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('popstate', onStoreChange);
    window.removeEventListener(SEARCH_EVENT, onStoreChange);
  };
}

function updateSearchParams(reason: ReasonFilter, story: string | null): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  if (reason !== 'all') params.set('reason', reason);
  if (story) params.set('story', story);
  const qs = params.toString();
  const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', nextUrl);
  window.dispatchEvent(new Event(SEARCH_EVENT));
}

function formatUtcStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export default function CorrectionsLedgerClient({
  corrections,
}: {
  corrections: CorrectionRecord[];
}) {
  const searchString = useSyncExternalStore(subscribeSearch, readSearchSnapshot, () => '');
  const filterTrackRef = useRef<HTMLDivElement>(null);

  const { activeReason, storyFilter } = useMemo(() => {
    const params = new URLSearchParams(searchString);
    const rawReason = (params.get('reason') || 'all').trim().toLowerCase();
    const validReason: ReasonFilter = REASONS.some((r) => r.id === rawReason)
      ? (rawReason as ReasonFilter)
      : 'all';
    const rawStory = (params.get('story') || '').trim();
    return {
      activeReason: validReason,
      storyFilter: rawStory || null,
    };
  }, [searchString]);

  const storyScoped = useMemo(() => {
    if (!storyFilter) return corrections;
    const needle = storyFilter.toLowerCase();
    return corrections.filter((c) => (c.story_slug || '').toLowerCase() === needle);
  }, [corrections, storyFilter]);

  const countsByReason = useMemo(() => {
    return storyScoped.reduce<Record<string, number>>((acc, item) => {
      acc[item.version_reason] = (acc[item.version_reason] ?? 0) + 1;
      return acc;
    }, {});
  }, [storyScoped]);

  const filtered = useMemo(() => {
    if (activeReason === 'all') return storyScoped;
    return storyScoped.filter((item) => item.version_reason === activeReason);
  }, [activeReason, storyScoped]);

  const handleSelectReason = useCallback(
    (nextReason: ReasonFilter) => {
      updateSearchParams(nextReason, storyFilter);
    },
    [storyFilter]
  );

  const handleClearStory = useCallback(() => {
    updateSearchParams(activeReason, null);
  }, [activeReason]);

  const handleResetAll = useCallback(() => {
    updateSearchParams('all', null);
  }, []);

  return (
    <div>
      {/* Filter Rail + Summary Strip */}
      <div className="border-b border-[var(--border)] pb-6 pt-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div
            ref={filterTrackRef}
            role="group"
            aria-label="Filter revisions by reason"
            className="glass-track relative inline-flex max-w-full flex-wrap items-center gap-1 rounded-[var(--radius-card)] p-1 sm:rounded-[var(--radius-pill)]"
          >
            <GlassSlidingLens
              containerRef={filterTrackRef}
              activeKey={activeReason}
              variant="pill"
            />
            {REASONS.map((r) => {
              const active = r.id === activeReason;
              const count =
                r.id === 'all' ? storyScoped.length : (countsByReason[r.id] ?? 0);
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectReason(r.id)}
                  className={`font-data relative z-[1] inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] px-3 py-1.5 text-[11.5px] transition-colors duration-150 ${
                    active
                      ? 'font-medium text-[var(--inverse-foreground)]'
                      : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span>{r.label}</span>
                  <span
                    className={`tabular-nums text-[10.5px] ${
                      active ? 'opacity-80' : 'text-[var(--foreground-subtle)]'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {storyFilter && (
            <div className="flex items-center gap-2">
              <span className="font-data truncate rounded-full border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-3 py-1 text-[11px] text-[var(--accent)]">
                Story: {storyFilter}
              </span>
              <button
                type="button"
                onClick={handleClearStory}
                className="font-data cursor-pointer text-[11px] text-[var(--foreground-subtle)] underline underline-offset-2 hover:text-[var(--foreground)]"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {storyScoped.length > 0 && (
          <dl className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {(['correction', 'retraction', 'material_edit', 'title_update'] as const).map((key) => {
              const style = REASON_STYLE[key];
              const count = countsByReason[key] ?? 0;
              return (
                <div
                  key={key}
                  className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5"
                >
                  <dt className="font-data flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                    <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
                    {style.label}s
                  </dt>
                  <dd className="font-display mt-1 text-[26px] leading-none tabular-nums text-[var(--foreground)]">
                    {count}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </div>

      {/* Empty State or Single-Elevation Immutable Ledger */}
      {filtered.length === 0 ? (
        <Reveal as="section" immediate index={0} className="pt-10">
          <EditorialCard
            tone="elevated"
            surfaceClassName="flex flex-col items-center px-6 py-14 text-center sm:px-10"
          >
            <BrandGlyph size={38} variant="static" className="mb-5 opacity-90" />
            <h2 className="text-display-md font-display text-balance text-[var(--foreground)]">
              {activeReason !== 'all'
                ? `No ${activeReason.replace(/_/g, ' ')}s logged for this view`
                : 'No pending retractions or revisions'}
            </h2>
            <p className="text-body-md measure mt-3 text-[var(--foreground-muted)]">
              Prior snapshots are archived automatically whenever a monitored newsroom republishes a
              modified headline, corrects figures, or issues a retraction. Zero matching entries are
              currently recorded.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {(activeReason !== 'all' || storyFilter) && (
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="pill pill-solid cursor-pointer"
                >
                  View all revisions
                </button>
              )}
              <Link href="/sources" className="pill pill-outline">
                Source transparency
              </Link>
              <Link href="/methodology" className="pill pill-outline">
                How revisions work
              </Link>
            </div>
          </EditorialCard>
        </Reveal>
      ) : (
        <ol className="mt-8 space-y-4">
          {filtered.map((item, idx) => {
            const style = REASON_STYLE[item.version_reason] ?? {
              label: item.version_reason.replace(/_/g, ' '),
              badge: 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)]',
              dot: 'bg-[var(--foreground-subtle)]',
            };
            const hasDistinctClusterTitle =
              Boolean(item.story_title) &&
              item.story_title?.trim().toLowerCase() !== item.revised_title.trim().toLowerCase();

            return (
              <Reveal
                key={`${item.article_id}-v${item.version_number}`}
                as="div"
                index={Math.min(idx, 5)}
              >
                <li>
                  <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
                    {/* Metadata Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${style.badge}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
                          {style.label}
                        </span>
                        <span className="font-data rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--foreground-muted)]">
                          v{item.version_number}
                        </span>
                        <Link
                          href={`/sources/${encodeURIComponent(item.publisher_domain)}`}
                          data-cursor="inspect"
                          data-cursor-label="Publisher"
                          className="font-data inline-flex items-center gap-1.5 truncate text-[12px] font-semibold text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                        >
                          <SourceLogo domain={item.publisher_domain} name={item.outlet} size="sm" />
                          <span className="truncate">{item.outlet}</span>
                        </Link>
                        <span className="font-data hidden text-[11px] text-[var(--foreground-subtle)] sm:inline">
                          ({item.publisher_domain})
                        </span>
                      </div>

                      <time
                        dateTime={item.captured_at}
                        title={formatUtcStamp(item.captured_at)}
                        suppressHydrationWarning
                        className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]"
                      >
                        captured {relativeTime(new Date(item.captured_at))} ·{' '}
                        {formatUtcStamp(item.captured_at)}
                      </time>
                    </div>

                    {/* Flat Hairline Snapshot vs Story Cluster Comparison (Zero Double Elevation) */}
                    {hasDistinctClusterTitle && item.story_slug ? (
                      <div className="mt-4 grid gap-4 md:grid-cols-2 md:divide-x md:divide-[var(--border)]">
                        <div className="min-w-0">
                          <span className="font-data block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                            Archived snapshot · v{item.version_number}
                          </span>
                          <h2 className="font-display mt-1.5 text-[21px] leading-snug text-[var(--foreground)]">
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-cursor="external"
                              className="headline-link transition-colors hover:text-[var(--accent)]"
                            >
                              {item.revised_title}
                            </a>
                          </h2>
                        </div>

                        <div className="min-w-0 border-t border-[var(--border)] pt-3.5 md:border-t-0 md:pl-5 md:pt-0">
                          <span className="font-data block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--verified-teal)]">
                            Story cluster record
                          </span>
                          <p className="font-display mt-1.5 text-[21px] leading-snug text-[var(--foreground)]">
                            <Link
                              href={`/story/${item.story_slug}`}
                              data-cursor="read"
                              className="headline-link transition-colors hover:text-[var(--accent)]"
                            >
                              {item.story_title}
                            </Link>
                          </p>
                        </div>
                      </div>
                    ) : (
                      <h2 className="font-display mt-4 text-[22px] leading-snug text-[var(--foreground)]">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-cursor="external"
                          className="headline-link transition-colors hover:text-[var(--accent)]"
                        >
                          {item.revised_title}
                        </a>
                      </h2>
                    )}

                    {/* Recorded Editor Note (Flat Left Hairline Callout — Zero Nested Box) */}
                    {item.correction_note && (
                      <div className="mt-3.5 border-l-2 border-[var(--signal-amber)] pl-3.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                        <span className="font-data mr-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--signal-amber)]">
                          Recorded note
                        </span>
                        {item.correction_note}
                      </div>
                    )}

                    {/* Footer Action Strip */}
                    <div className="font-data mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-[11.5px] text-[var(--foreground-subtle)]">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                        {item.story_slug && (
                          <Link
                            href={`/story/${item.story_slug}`}
                            data-cursor="read"
                            className="group inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                          >
                            <span>Inspect story cluster</span>
                            <ArrowRight size={12} className="nudge-arrow" />
                          </Link>
                        )}
                        <Link
                          href={`/sources/${encodeURIComponent(item.publisher_domain)}`}
                          data-cursor="inspect"
                          className="hover:text-[var(--foreground)] hover:underline"
                        >
                          Source dossier
                        </Link>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-cursor="external"
                          className="hover:text-[var(--foreground)] hover:underline"
                        >
                          Publisher article ↗
                        </a>
                      </div>

                      {item.source_updated_at && (
                        <span className="tabular-nums">
                          Publisher updated {formatUtcStamp(item.source_updated_at)}
                        </span>
                      )}
                    </div>
                  </EditorialCard>
                </li>
              </Reveal>
            );
          })}
        </ol>
      )}
    </div>
  );
}
