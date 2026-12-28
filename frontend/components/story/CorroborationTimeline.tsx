"use client";

import { useState } from 'react';
import { formatDistanceToNow, differenceInMinutes } from 'date-fns';

import { groupByOutlet, mergedFeedCount } from '@/lib/outlets';
import { cleanExcerpt } from '@/lib/text';
import type { StoryArticle } from '@/lib/types';

/**
 * CorroborationTimeline — the story page's centrepiece.
 *
 * This is the one thing the product knows that a reader cannot get anywhere
 * else: not just that six outlets covered an event, but WHO broke it, HOW LONG
 * each took to follow, and WHAT each one chose to say. It answers "should I
 * believe this yet?" — which is the question the whole product exists for.
 *
 * The previous version drew a step-chart of cumulative article count against
 * time. It looked analytical but answered nothing: readers don't have a question
 * shaped like "how many articles existed at 14:20". Worse, it plotted articles
 * rather than publishers, so one outlet filing three updates looked identical to
 * three newsrooms independently confirming.
 *
 * Here each row is a PUBLISHER joining the story, in order, with the lag from
 * the first report and their own headline. The elapsed gaps are the analysis.
 */

interface EventTimelineEntry {
  when: string;
  event: string;
  source: string;
}

interface CorroborationTimelineProps {
  articles: StoryArticle[];
  eventTimeline?: EventTimelineEntry[];
}

function formatLag(minutes: number): string {
  if (minutes < 1) return 'moments later';
  if (minutes < 60) return `+${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  if (hours < 24) return rem ? `+${hours}h ${rem}m` : `+${hours}h`;
  const days = Math.floor(hours / 24);
  return `+${days}d ${hours % 24}h`;
}

export default function CorroborationTimeline({
  articles,
  eventTimeline = [],
}: CorroborationTimelineProps) {
  const [expanded, setExpanded] = useState(false);
  const [viewMode, setViewMode] = useState<'publication' | 'event'>('publication');

  const outlets = groupByOutlet(articles);
  if (outlets.length === 0) return null;

  const hasEvents = eventTimeline.length > 0;
  const mergedFeeds = mergedFeedCount(outlets);
  const origin = outlets[0].firstPublishedAt;
  const visible = expanded ? outlets : outlets.slice(0, 6);
  const hidden = outlets.length - visible.length;

  return (
    <section aria-labelledby="timeline-heading" className="border-t border-[var(--border)] py-12">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">
          Evidence · {viewMode === 'publication' ? 'publication order' : 'reported event time'}
        </p>
        <div className="inline-flex rounded-full border border-[var(--border)] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('publication')}
            aria-pressed={viewMode === 'publication'}
            className={`font-data rounded-full px-2.5 py-1 text-[11px] transition-colors ${
              viewMode === 'publication'
                ? 'bg-[var(--foreground)] text-[var(--background)]'
                : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Publication time
          </button>
          <button
            type="button"
            onClick={() => setViewMode('event')}
            aria-pressed={viewMode === 'event'}
            className={`font-data rounded-full px-2.5 py-1 text-[11px] transition-colors ${
              viewMode === 'event'
                ? 'bg-[var(--foreground)] text-[var(--background)]'
                : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            {hasEvents ? `Event time (${eventTimeline.length})` : 'Event time'}
          </button>
        </div>
      </div>

      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="timeline-heading" className="text-display-lg font-display text-[var(--foreground)]">
          {viewMode === 'publication' ? 'How this was corroborated' : 'Event chronology'}
        </h2>
        <span className="font-data text-[12px] text-[var(--foreground-subtle)]">
          {outlets.length} independent {outlets.length === 1 ? 'newsroom' : 'newsrooms'}
        </span>
      </div>
      <p className="text-body-sm measure mb-8 mt-1.5 text-[var(--foreground-muted)]">
        {viewMode === 'publication' ? (
          <>
            Each newsroom the first time it published, in order, with the time elapsed since the story broke.
            {mergedFeeds > 0 && (
              <>
                {' '}
                <span className="text-[var(--foreground-subtle)]">
                  {mergedFeeds === 1
                    ? 'One feed is merged into its newsroom below — a newsroom cannot corroborate itself.'
                    : `${mergedFeeds} feeds are merged into their newsrooms below — a newsroom cannot corroborate itself.`}
                </span>
              </>
            )}
          </>
        ) : (
          'When real-world developments occurred according to dated reporting, kept separate from article publication timestamps.'
        )}
      </p>

      {viewMode === 'event' ? (
        hasEvents ? (
          <ol className="relative space-y-5 border-l border-[var(--border)] pl-6">
            {eventTimeline.map((ev, idx) => (
              <li key={idx} className="relative">
                <span
                  className="absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--accent)] bg-[var(--background)]"
                  aria-hidden="true"
                />
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-data text-[12px] font-semibold text-[var(--foreground)]">
                    {ev.when}
                  </span>
                  <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                    per {ev.source}
                  </span>
                </div>
                <p className="text-body-sm mt-1 text-[var(--foreground-muted)]">{ev.event}</p>
              </li>
            ))}
          </ol>
        ) : (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-[13px] text-[var(--foreground-muted)]">
            No distinct earlier event dates were explicitly stated in this cluster’s reporting yet.
            Switch back to <strong className="text-[var(--foreground)]">Publication time</strong> to inspect
            newsroom publication order and corroboration lag.
          </div>
        )
      ) : (
        <>

      <ol className="relative">
        {/* Spine */}
        <div
          className="absolute bottom-3 left-[7px] top-3 w-px bg-[var(--border)]"
          aria-hidden="true"
        />

        {visible.map((outlet, i) => {
          const article = outlet.first;
          const when = outlet.firstPublishedAt;
          const lag = differenceInMinutes(when, origin);
          const isFirst = i === 0;

          return (
            <li key={outlet.publisher} className="relative pb-7 pl-8 last:pb-0">
              {/* Node */}
              <span
                className={`absolute left-0 top-[5px] flex h-[15px] w-[15px] items-center justify-center rounded-full border-2 ${
                  isFirst
                    ? 'border-[var(--accent)] bg-[var(--accent)]'
                    : 'border-[var(--border-strong)] bg-[var(--background)]'
                }`}
                aria-hidden="true"
              />

              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-data text-[13px] font-semibold text-[var(--foreground)]">
                  {outlet.name}
                </span>
                {isFirst ? (
                  <span className="text-label rounded-[var(--radius-chip)] bg-[var(--accent)]/10 px-1.5 py-[2px] text-[var(--accent)]">
                    Broke it
                  </span>
                ) : (
                  <span className="font-data text-[12px] tabular-nums text-[var(--foreground-subtle)]">
                    {formatLag(lag)}
                  </span>
                )}
                <time
                  dateTime={when.toISOString()}
                  className="font-data text-[12px] text-[var(--foreground-subtle)]"
                >
                  {formatDistanceToNow(when, { addSuffix: true })}
                </time>
                {article.is_syndicated && (
                  <span className="font-data rounded bg-[var(--accent-secondary)]/12 px-1.5 py-[1px] text-[10.5px] text-[var(--accent-secondary)]">
                    Wire copy{article.wire_credit ? ` · ${article.wire_credit}` : ''}
                  </span>
                )}
                {(article.version_count ?? 1) > 1 && (
                  <span className="font-data rounded border border-[var(--border-strong)] px-1.5 py-[1px] text-[10.5px] text-[var(--foreground-muted)]">
                    v{article.version_count} updated
                  </span>
                )}
              </div>

              {/* Names the merge on the row it happened, so a reader wondering
                  where "BBC World" went can see it was folded into the BBC. */}
              {outlet.feedNames.length > 1 && (
                <p className="font-data mt-1 text-[11px] text-[var(--foreground-subtle)]">
                  {outlet.feedNames.length} feeds from this newsroom, counted
                  once: {outlet.feedNames.join(' · ')}
                </p>
              )}

              <h3 className="text-body-md mt-1.5 font-display leading-snug text-[var(--foreground)]">
                <a
                  href={article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="transition-colors hover:text-[var(--accent)]"
                >
                  {article.title}
                </a>
              </h3>

              {(() => {
                const snippet = cleanExcerpt(article.excerpt, article.title);
                return snippet ? (
                  <p className="text-body-sm measure mt-1.5 line-clamp-2 text-[var(--foreground-muted)]">
                    {snippet}
                  </p>
                ) : null;
              })()}
            </li>
          );
        })}
      </ol>

      {hidden > 0 && (
        <button
          onClick={() => setExpanded(true)}
          className="text-label mt-2 ml-8 rounded-[var(--radius-chip)] border border-[var(--border)] px-3 py-2 text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
        >
          Show {hidden} more {hidden === 1 ? 'outlet' : 'outlets'}
        </button>
      )}
        </>
      )}
    </section>
  );
}
