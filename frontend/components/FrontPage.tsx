import Link from 'next/link';

import {
  OverlayCard,
  RankedList,
  SectionHeader,
  wireCollapsePhrase,
} from './cards';
import BeatActivityStrip from './BeatActivityStrip';
import CorroborationMeter from './CorroborationMeter';
import { Reveal } from './EditorialMotion';
import LiveTicker from './LiveTicker';
import NewsImage from './NewsImage';
import TopicBrowser from './TopicBrowser';
import UnconfirmedPanel from './UnconfirmedPanel';
import WirePulseStrip, {
  type WireBriefingSummary,
  type WireSourcesSummary,
} from './WirePulseStrip';
import { relativeTime } from '@/lib/time';
import type { StoryDetail, TopicPulseResponse } from '@/lib/types';
import { ArrowRight } from '@/components/icons';

/**
 * The front page's editorial half — everything above the chronological feed.
 *
 * Opening svh discipline:
 *   1. Opening Stage  LiveTicker + Lead Confirmed Hero matched flush with the
 *                     `Moving fastest` rail inside `calc(100svh - var(--header-h))`
 *                     so 1280×800, 1440×900, and 375×812 frame a complete, calm
 *                     editorial composition with zero half-cut tiles peeking at
 *                     the bottom edge.
 *   2. Confirmed Triptych
 *                     Full-width 3-column row of secondary confirmed leads
 *                     immediately below the opening stage.
 *   3. Wire Pulse     Liquid Glass command ribbon: Briefing Audio jump,
 *                     registry health, live corroboration mix, and atomic
 *                     claim verification.
 *   4. The Gap        Confirmed and not-yet-confirmed side by side.
 *   5. Beat Pulse     7-day SVG sparklines across all nine beats.
 *   6. Topics         Interactive browser over every beat.
 */
export default function FrontPage({
  leads,
  momentum,
  feed,
  initialTopic,
  initialTopicStories,
  briefingSummary,
  sourcesSummary,
  topicPulse,
}: {
  leads: StoryDetail[];
  momentum: StoryDetail[];
  feed: StoryDetail[];
  initialTopic: string;
  initialTopicStories: StoryDetail[];
  briefingSummary?: WireBriefingSummary | null;
  sourcesSummary?: WireSourcesSummary | null;
  topicPulse?: TopicPulseResponse | null;
}) {
  const [hero, ...rest] = leads;
  const tiles = rest.slice(0, 3);
  const shownSlugs = new Set([hero, ...tiles].filter(Boolean).map((s) => s.slug));

  const moving = momentum.filter((s) => (s.recent_outlets ?? 0) >= 2);

  // Confirmed stories not already pictured above.
  const seen = new Set(shownSlugs);
  const confirmed = [...leads, ...feed]
    .filter((s) => {
      if (s.independent_count < 2 || seen.has(s.slug)) return false;
      seen.add(s.slug);
      return true;
    })
    .slice(0, 5);
  const unconfirmed = feed.filter((s) => s.independent_count <= 1);

  const wirePool = new Map<string, StoryDetail>();
  for (const s of [...leads, ...feed]) {
    if (!wirePool.has(s.slug)) wirePool.set(s.slug, s);
  }
  const poolStories = [...wirePool.values()];
  const poolConfirmedCount = poolStories.filter(
    (s) => s.independent_count >= 2
  ).length;
  const poolTotalCount = Math.max(poolStories.length, 1);
  const confirmedShare = Math.round((poolConfirmedCount / poolTotalCount) * 100);

  return (
    <div className="space-y-12 sm:space-y-16">
      {/* ================================================= Opening svh Stage */}
      <div>
        <LiveTicker stories={[...leads, ...moving, ...confirmed]} />

        {hero && (
          <section
            aria-label="Lead story and fastest moving coverage"
            className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21.5rem] lg:items-stretch xl:gap-8"
          >
            <Reveal immediate className="min-w-0">
              <OverlayCard
                story={hero}
                size="hero"
                priority
                fillHeight
                className="h-[min(29rem,calc(100svh-var(--header-h)-10rem))] min-h-[23rem] lg:h-[min(39.5rem,calc(100svh-var(--header-h)-8.25rem))] lg:min-h-[26rem]"
              />
            </Reveal>

            <Reveal immediate index={1} as="aside" className="min-w-0">
              <div
                aria-labelledby="moving-heading"
                className="flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 lg:h-[min(39.5rem,calc(100svh-var(--header-h)-8.25rem))] lg:min-h-[26rem]"
              >
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] pb-3.5">
                  <h2
                    id="moving-heading"
                    className="font-display text-[26px] leading-none text-[var(--foreground)]"
                  >
                    Moving fastest
                  </h2>
                  <Link
                    href="/developing"
                    data-cursor="read"
                    className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--foreground-muted)] transition-colors duration-150 hover:text-[var(--foreground)]"
                  >
                    <span className="live-dot" aria-hidden="true" />
                    Live
                  </Link>
                </div>

                {moving.length > 0 ? (
                  <div className="scroll-slim min-h-0 flex-1 overflow-y-auto py-3">
                    <RankedList stories={moving} metric="momentum" limit={5} />
                  </div>
                ) : (
                  <p className="text-body-sm flex-1 py-4 text-[var(--foreground-subtle)]">
                    Nothing is accelerating right now. Stories appear here when
                    fresh outlets pick them up.
                  </p>
                )}

                <div className="shrink-0 border-t border-[var(--border)] pt-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
                      Joined in last 12h
                    </p>
                    <Link
                      href="/developing"
                      data-cursor="read"
                      className="group inline-flex shrink-0 items-center gap-1.5 text-[12.5px] font-medium text-[var(--foreground)] transition-colors duration-200 ease-[var(--ease-out)] hover:text-[var(--accent)]"
                    >
                      All developing
                      <ArrowRight className="nudge-arrow" />
                    </Link>
                  </div>
                </div>
              </div>
            </Reveal>
          </section>
        )}

        {/* ================================= Full-Width Confirmed Triptych */}
        {tiles.length > 0 && (
          <Reveal
            as="section"
            className="mt-8 border-t border-[var(--border)] pt-6 sm:mt-10 sm:pt-7"
          >
            <div className="mb-4 flex items-baseline justify-between gap-3">
              <h2 className="font-display text-[22px] leading-tight text-[var(--foreground)]">
                Also confirmed
              </h2>
              <Link
                href="/record"
                data-cursor="read"
                className="group inline-flex items-center gap-1.5 font-data text-[11px] font-medium text-[var(--foreground-muted)] transition-colors duration-200 ease-[var(--ease-out)] hover:text-[var(--foreground)]"
              >
                The Record
                <ArrowRight size={12} className="nudge-arrow" />
              </Link>
            </div>
            <div className="stagger grid gap-5 sm:grid-cols-3">
              {tiles.map((story) => (
                <OverlayCard key={story.slug} story={story} />
              ))}
            </div>
          </Reveal>
        )}
      </div>

      {/* Liquid Glass live telemetry + active storylines + instant claim verification ribbon */}
      <WirePulseStrip
        stories={[...leads, ...moving, ...feed, ...initialTopicStories]}
        briefing={briefingSummary}
        sources={sourcesSummary}
      />

      {/* ========================================= Confirmed, and not yet */}
      {(confirmed.length > 0 || unconfirmed.length >= 3) && (
        <Reveal
          as="section"
          className="border-t border-[var(--border)] pt-12"
        >
          <div aria-labelledby="gap-heading">
            <SectionHeader
              id="gap-heading"
              title="Confirmed, and not yet"
              description="The same hour of reporting, split by whether a second newsroom has stood it up."
              href="/track-record"
              linkLabel="Rolling track record"
            />

            {/* Proportional confirmation split meter */}
            {poolStories.length >= 4 && (
              <div className="mb-8 max-w-xl">
                <div className="font-data mb-1.5 flex items-center justify-between text-[11px] tabular-nums">
                  <span className="font-medium text-[var(--verified-teal)]">
                    {confirmedShare}% independently confirmed (
                    {poolConfirmedCount} of {poolStories.length} on current wire)
                  </span>
                  <span className="text-[var(--foreground-subtle)]">
                    {100 - confirmedShare}% single-origin
                  </span>
                </div>
                <div
                  className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                  aria-hidden="true"
                >
                  <div
                    style={{
                      width: `${confirmedShare}%`,
                      backgroundColor: 'var(--verified-teal)',
                    }}
                    className="h-full"
                  />
                  <div
                    style={{
                      width: `${100 - confirmedShare}%`,
                      backgroundColor: 'var(--border-strong)',
                    }}
                    className="h-full"
                  />
                </div>
              </div>
            )}

            <div className="grid gap-10 md:grid-cols-2 lg:gap-12">
              {confirmed.length > 0 && (
                <div className="flex flex-col">
                  <div className="mb-4">
                    <h3 className="mb-1 flex items-center gap-2 text-[13px] font-semibold text-[var(--verified-teal)]">
                      <span
                        className="h-2 w-2 rounded-full bg-[var(--verified-teal)]"
                        aria-hidden="true"
                      />
                      Independently confirmed
                    </h3>
                    <p className="text-body-sm text-[var(--foreground-subtle)]">
                      Most recent stories at least two newsrooms have filed on.
                    </p>
                  </div>
                  <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                    {confirmed.map((story) => {
                      const collapseLabel = wireCollapsePhrase(
                        story.independent_count,
                        story.original_reporting_count
                      );
                      const conflictK = story.epistemic?.conflict_k;
                      const disputed =
                        typeof conflictK === 'number' &&
                        Number.isFinite(conflictK) &&
                        conflictK >= 0.25;

                      return (
                        <li
                          key={story.slug}
                          data-cursor="read"
                          className="group relative flex gap-4 py-4 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.99] [@media(hover:hover)_and_(pointer:fine)]:-mx-2.5 [@media(hover:hover)_and_(pointer:fine)]:rounded-[10px] [@media(hover:hover)_and_(pointer:fine)]:px-2.5 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--surface-elevated)]"
                        >
                          <div className="media-frame h-[66px] w-[90px] shrink-0 overflow-hidden rounded-[8px]">
                            <NewsImage
                              src={story.image_url}
                              fallbackUrls={story.image_candidates}
                              alt=""
                              category={story.categories?.[0]}
                              fallbackSources={story.sources}
                              variant="compact"
                              showFallbackText={false}
                              className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <h4 className="text-[15px] font-medium leading-snug tracking-[-0.011em] text-[var(--foreground)]">
                              <Link
                                href={`/story/${story.slug}`}
                                className="headline-link after:absolute after:inset-0 after:content-['']"
                              >
                                {story.title}
                              </Link>
                            </h4>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--foreground-subtle)]">
                              <CorroborationMeter
                                outlets={story.independent_count}
                                size="sm"
                              />
                              {collapseLabel && (
                                <span
                                  className="font-data border-l border-[var(--border-strong)] pl-2 text-[10.5px] tabular-nums text-[var(--foreground-muted)]"
                                  title={`${collapseLabel} — syndicated wire reprints do not inflate independent corroboration`}
                                >
                                  {collapseLabel}
                                </span>
                              )}
                              {disputed && (
                                <span
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--wire-red)]"
                                  title={`Independent desks conflict on key details (K = ${conflictK.toFixed(2)})`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className="h-1.5 w-1.5 rounded-full bg-[var(--wire-red)]"
                                  />
                                  Disputed
                                </span>
                              )}
                              <span aria-hidden="true">·</span>
                              <time
                                className="font-data tabular-nums"
                                dateTime={story.first_seen_at}
                                suppressHydrationWarning
                              >
                                {relativeTime(new Date(story.first_seen_at))}
                              </time>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {unconfirmed.length >= 3 && (
                <UnconfirmedPanel stories={unconfirmed} />
              )}
            </div>
          </div>
        </Reveal>
      )}

      {/* 7-day SVG sparklines across all 9 beats */}
      <BeatActivityStrip pulse={topicPulse} />

      <TopicBrowser
        initialTopic={initialTopic}
        initialStories={initialTopicStories}
      />
    </div>
  );
}
