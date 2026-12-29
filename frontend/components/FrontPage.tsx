import Link from 'next/link';

import { OverlayCard, RankedList, SectionHeader } from './cards';
import BeatActivityStrip from './BeatActivityStrip';
import CorroborationMeter from './CorroborationMeter';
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
 * The Wire used to open on its own feed header, a filter row and a carousel:
 * three bands of controls before a photograph. The portals in /inspo open on
 * the news. So the order here is:
 *
 *   1. Ticker        a single line of what is moving, with outlet counts
 *   2. Lead bento    the newest CONFIRMED story large, three more confirmed
 *                    beneath it, and the fastest-spreading stories ranked
 *                    beside them. Every photograph on this block is of a
 *                    story at least two newsrooms stand behind — the loudest
 *                    slot on the page goes to the strongest evidence.
 *   3. Wire pulse    briefing audio jump, corroboration mix, registry health,
 *                    and instant atomic claim verification
 *   4. The gap       confirmed and not-yet-confirmed side by side. This pairing
 *                    is the product's argument; it survives the redesign
 *                    intact, just given room to be read.
 *   5. Beat pulse    7-day SVG sparklines across all nine beats
 *   6. Topics        a browser over every beat.
 *
 * The feed follows, under its own section header, with the filters that act
 * on it — filters belong beside the list they filter, not above the hero.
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

  // Confirmed stories not already pictured above. The leads query returns
  // spares beyond the four the bento shows, and they are exactly this list's
  // subject — the feed's own first page is mostly single-source, so on a quiet
  // hour it alone can leave this column empty.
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
  const poolConfirmedCount = poolStories.filter((s) => s.independent_count >= 2).length;
  const poolTotalCount = Math.max(poolStories.length, 1);
  const confirmedShare = Math.round((poolConfirmedCount / poolTotalCount) * 100);

  return (
    <div className="space-y-14 sm:space-y-18">
      <div>
        <LiveTicker stories={[...leads, ...moving, ...confirmed]} />

        {hero && (
          <section aria-label="Lead stories" className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_21rem] xl:gap-10">
            <div className="min-w-0 space-y-4">
              <div className="animate-fade-in-up">
                <OverlayCard story={hero} size="hero" priority />
              </div>
              {tiles.length > 0 && (
                <div className="stagger grid gap-4 sm:grid-cols-3">
                  {tiles.map((story) => (
                    <OverlayCard key={story.slug} story={story} />
                  ))}
                </div>
              )}
            </div>

            <aside
              aria-labelledby="moving-heading"
              className="flex flex-col border-t-2 border-[var(--foreground)] pt-5 lg:h-full lg:border-l lg:border-t-0 lg:border-[var(--border)] lg:pl-7 lg:pt-0"
            >
              <div className="mb-5 flex items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
                <h2 id="moving-heading" className="font-display text-[28px] leading-none text-[var(--foreground)]">
                  Moving fastest
                </h2>
                <Link
                  href="/developing"
                  className="flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]"
                >
                  <span className="live-dot" aria-hidden="true" />
                  Live
                </Link>
              </div>

              {moving.length > 0 ? (
                <div className="flex-1">
                  <RankedList stories={moving} metric="momentum" limit={6} />
                </div>
              ) : (
                <p className="text-body-sm flex-1 text-[var(--foreground-subtle)]">
                  Nothing is accelerating right now. Stories appear here when fresh
                  outlets pick them up.
                </p>
              )}

              <div className="mt-6 border-t border-[var(--border)] pt-4">
                <p className="text-[12px] leading-snug text-[var(--foreground-subtle)]">
                  Independent outlets that joined each story in the last 12 hours.
                </p>
                <Link
                  href="/developing"
                  className="group mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--foreground)]"
                >
                  All developing stories
                  <ArrowRight className="nudge-arrow" />
                </Link>
              </div>
            </aside>
          </section>
        )}
      </div>

      {/* Broadsheet live telemetry + instant claim verification */}
      <WirePulseStrip
        stories={[...leads, ...feed]}
        briefing={briefingSummary}
        sources={sourcesSummary}
      />

      {(confirmed.length > 0 || unconfirmed.length >= 3) && (
        <section aria-labelledby="gap-heading" className="reveal border-t border-[var(--border)] pt-12">
          <SectionHeader
            id="gap-heading"
            title="Confirmed, and not yet"
            description="The same hour of reporting, split by whether a second newsroom has stood it up."
          />

          {/* Proportional confirmation split meter */}
          {poolStories.length >= 4 && (
            <div className="mb-8 max-w-xl">
              <div className="font-data mb-1.5 flex items-center justify-between text-[11px] tabular-nums">
                <span className="text-[var(--verified-teal)]">
                  {confirmedShare}% independently confirmed ({poolConfirmedCount} of {poolStories.length} on current wire)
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
                  style={{ width: `${confirmedShare}%`, backgroundColor: 'var(--verified-teal)' }}
                  className="h-full"
                />
                <div
                  style={{ width: `${100 - confirmedShare}%`, backgroundColor: 'var(--border-strong)' }}
                  className="h-full"
                />
              </div>
            </div>
          )}

          <div className="grid gap-10 md:grid-cols-2 md:gap-12">
            {confirmed.length > 0 && (
              <div>
                <h3 className="mb-1 flex items-center gap-2 text-[13px] font-medium text-[var(--verified-teal)]">
                  <span className="h-2 w-2 rounded-full bg-[var(--verified-teal)]" aria-hidden="true" />
                  Independently confirmed
                </h3>
                <p className="text-body-sm mb-4 text-[var(--foreground-subtle)]">
                  Most recent stories at least two newsrooms have filed on.
                </p>
                <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                  {confirmed.map((story) => (
                    <li key={story.slug} className="group relative flex gap-4 py-4">
                      <div className="media-frame h-[68px] w-[92px] shrink-0">
                        <NewsImage
                          src={story.image_url}
                          alt=""
                          showFallbackText={false}
                          className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="text-[15px] font-medium leading-snug tracking-[-0.01em] text-[var(--foreground)]">
                          <Link
                            href={`/story/${story.slug}`}
                            className="headline-link after:absolute after:inset-0 after:content-['']"
                          >
                            {story.title}
                          </Link>
                        </h4>
                        <div className="mt-1.5 flex items-center gap-2 text-[11px] text-[var(--foreground-subtle)]">
                          <CorroborationMeter outlets={story.independent_count} size="sm" />
                          <span aria-hidden="true">·</span>
                          <time className="font-data" dateTime={story.first_seen_at} suppressHydrationWarning>
                            {relativeTime(new Date(story.first_seen_at))}
                          </time>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {unconfirmed.length >= 3 && <UnconfirmedPanel stories={unconfirmed} />}
          </div>
        </section>
      )}

      {/* 7-day SVG sparklines across all 9 beats */}
      <BeatActivityStrip pulse={topicPulse} />

      <TopicBrowser initialTopic={initialTopic} initialStories={initialTopicStories} />
    </div>
  );
}
