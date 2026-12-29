"use client";

import { useRef, useState } from 'react';
import { formatDistanceToNow, differenceInMinutes } from 'date-fns';

import { GlassSlidingLens } from '@/components/LiquidGlass';
import SourceLogo from '@/components/SourceLogo';
import { groupByOutlet, mergedFeedCount } from '@/lib/outlets';
import { cleanExcerpt } from '@/lib/text';
import type { StoryArticle } from '@/lib/types';

/**
 * CorroborationTimeline — who broke it, how fast others followed, and what each said.
 *
 * Each row is a publisher joining the story, in order, with the lag from the
 * first report and their own headline. Elapsed gaps carry the analysis.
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
  const toggleRef = useRef<HTMLDivElement>(null);

  const outlets = groupByOutlet(articles);
  if (outlets.length === 0) return null;

  const hasEvents = eventTimeline.length > 0;
  const mergedFeeds = mergedFeedCount(outlets);
  const origin = outlets[0].firstPublishedAt;
  const visible = expanded ? outlets : outlets.slice(0, 6);
  const hidden = outlets.length - visible.length;

  return (
    <section aria-labelledby="timeline-heading" className="py-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p className="eyebrow">
          {viewMode === 'publication' ? 'Publication order' : 'Reported event time'}
        </p>
        <div
          ref={toggleRef}
          role="group"
          aria-label="Timeline mode"
          className="glass-track inline-flex rounded-[var(--radius-pill)] p-0.5"
        >
          <GlassSlidingLens
            containerRef={toggleRef}
            activeKey={viewMode}
            selector='[aria-pressed="true"]'
            variant="pill"
          />
          <button
            type="button"
            onClick={() => setViewMode('publication')}
            aria-pressed={viewMode === 'publication'}
            className={`font-data relative z-[1] rounded-[var(--radius-pill)] px-3 py-1 text-[11px] transition-colors ${
              viewMode === 'publication'
                ? 'font-medium text-[var(--inverse-foreground)]'
                : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            Publication time
          </button>
          <button
            type="button"
            onClick={() => setViewMode('event')}
            aria-pressed={viewMode === 'event'}
            className={`font-data relative z-[1] rounded-[var(--radius-pill)] px-3 py-1 text-[11px] transition-colors ${
              viewMode === 'event'
                ? 'font-medium text-[var(--inverse-foreground)]'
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
        <span className="font-data text-[12px] tabular-nums text-[var(--foreground-subtle)]">
          {outlets.length} independent {outlets.length === 1 ? 'newsroom' : 'newsrooms'}
        </span>
      </div>
      <p className="mb-7 mt-1.5 max-w-[65ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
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
          <ol className="relative max-w-[65ch] space-y-5 border-l border-[var(--border)] pl-6">
            {eventTimeline.map((ev, idx) => (
              <li key={idx} className="relative">
                <span
                  className="absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--accent)] bg-[var(--background)]"
                  aria-hidden="true"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-data text-[12px] font-semibold tabular-nums text-[var(--foreground)]">
                    {ev.when}
                  </span>
                  <span className="font-data inline-flex items-center gap-1.5 text-[11px] text-[var(--foreground-subtle)]">
                    <span>per</span>
                    <SourceLogo name={ev.source} size="xs" />
                    <span>{ev.source}</span>
                  </span>
                </div>
                <p className="mt-1 text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">{ev.event}</p>
              </li>
            ))}
          </ol>
        ) : (
          <div className="max-w-[65ch] rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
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
                <li key={outlet.publisher} className="relative pb-6 pl-8 last:pb-0">
                  {/* Node */}
                  <span
                    className={`absolute left-0 top-[5px] flex h-[15px] w-[15px] items-center justify-center rounded-full border-2 ${
                      isFirst
                        ? 'border-[var(--accent)] bg-[var(--accent)]'
                        : 'border-[var(--border-strong)] bg-[var(--background)]'
                    }`}
                    aria-hidden="true"
                  />

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <SourceLogo
                      domain={article.source.publisher || outlet.publisher}
                      name={outlet.name}
                      size="sm"
                    />
                    <span className="font-data text-[13px] font-semibold text-[var(--foreground)]">
                      {outlet.name}
                    </span>
                    {isFirst ? (
                      <span className="text-label rounded-[var(--radius-chip)] bg-[var(--accent)]/12 px-1.5 py-[2px] text-[var(--accent)]">
                        Broke it
                      </span>
                    ) : (
                      <span className="font-data text-[12px] tabular-nums text-[var(--foreground-subtle)]">
                        {formatLag(lag)}
                      </span>
                    )}
                    <time
                      dateTime={when.toISOString()}
                      suppressHydrationWarning
                      className="font-data text-[11.5px] text-[var(--foreground-subtle)]"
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

                  {outlet.feedNames.length > 1 && (
                    <p className="font-data mt-1 text-[11px] text-[var(--foreground-subtle)]">
                      {outlet.feedNames.length} feeds from this newsroom, counted
                      once: {outlet.feedNames.join(' · ')}
                    </p>
                  )}

                  <h3 className="text-body-md mt-1.5 max-w-[65ch] font-display leading-snug text-[var(--foreground)]">
                    <a
                      href={article.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-cursor="external"
                      className="headline-link transition-colors hover:text-[var(--accent)]"
                    >
                      {article.title}
                    </a>
                  </h3>

                  {(() => {
                    const snippet = cleanExcerpt(article.excerpt, article.title);
                    return snippet ? (
                      <p className="mt-1.5 line-clamp-2 max-w-[65ch] text-[14px] leading-[1.58] text-[var(--foreground-muted)]">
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
              type="button"
              onClick={() => setExpanded(true)}
              className="text-label mt-5 ml-8 rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2 text-[var(--foreground-muted)] transition-[color,border-color,transform] duration-150 hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.97]"
            >
              Show {hidden} more {hidden === 1 ? 'outlet' : 'outlets'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
