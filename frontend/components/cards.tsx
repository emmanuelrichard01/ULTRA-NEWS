import Link from 'next/link';

import CorroborationMeter from './CorroborationMeter';
import { EditorialCard, RevealLine } from './EditorialMotion';
import NewsImage from './NewsImage';
import { SourceLogoStack } from './SourceLogo';
import VideoBadge from './VideoBadge';
import { corroborationScale, outletPhrase } from '@/lib/corroboration';
import { relativeTime } from '@/lib/time';
import { cleanExcerpt } from '@/lib/text';
import { CATEGORY_MAP, topicHue, type StoryDetail } from '@/lib/types';
import { ArrowRight } from '@/components/icons';

/**
 * The editorial card set.
 *
 * Three shapes, each for one job, crafted with zero-flicker surface lift,
 * pointer-tracked optical sheen, contextual `data-cursor="read"` hints, and
 * 3-second scannability:
 *
 *   OverlayCard   headline set ON the photograph. For leads — the stories a
 *                 page is built around, where the image is the invitation.
 *   StoryTile     image above, structured trust-first text below. For grids.
 *   RankedList    numbered text rows with an italic serif numeral. For
 *                 rankings, where the order is the information.
 *
 * Every one carries the corroboration count. On a photograph that is a frosted
 * badge rather than the coloured meter, because the meter's amber and teal are
 * unreadable over an arbitrary image — but it is the same count, in the same
 * words, so a reader never has to learn two vocabularies.
 */

// ==========================================================================
// Shared pieces
// ==========================================================================

function Time({
  iso,
  prefix,
  className = '',
}: {
  iso: string;
  prefix?: string;
  className?: string;
}) {
  const date = new Date(iso);
  return (
    <time
      dateTime={date.toISOString()}
      title={date.toLocaleString()}
      suppressHydrationWarning
      className={`font-data tabular-nums ${className}`}
    >
      {`${prefix ? `${prefix} ` : ''}${relativeTime(date)}`}
    </time>
  );
}

const CONFLICT_DISPUTE_THRESHOLD = 0.25;

/** Format a calm monochrome wire-reprint collapse phrase when reprints were deduplicated. */
export function wireCollapsePhrase(
  independentCount: number,
  originalReportingCount?: number | null
): string | null {
  if (
    typeof originalReportingCount !== 'number' ||
    !Number.isFinite(originalReportingCount) ||
    originalReportingCount < 0
  ) {
    return null;
  }
  const original = Math.trunc(originalReportingCount);
  if (independentCount <= 1 || original >= independentCount) return null;
  const collapsed = independentCount - original;
  if (collapsed <= 0) return null;
  return original > 0
    ? `${original} original · ${collapsed} wire collapsed`
    : `${collapsed} wire collapsed`;
}

function isDisputedStory(story: StoryDetail): boolean {
  const k = story.epistemic?.conflict_k;
  return typeof k === 'number' && Number.isFinite(k) && k >= CONFLICT_DISPUTE_THRESHOLD;
}

/** Corroboration for use over photography: refractive glass pill, crisp bars. */
export function OutletBadge({
  outlets,
  originalCount,
  compact = false,
}: {
  outlets: number;
  originalCount?: number | null;
  compact?: boolean;
}) {
  const filled =
    outlets <= 0 ? 0 : Math.max(1, Math.round(corroborationScale(outlets) * 4));
  const strong = outlets >= 3;
  const collapseLabel = wireCollapsePhrase(outlets, originalCount);
  const compactCollapseLabel =
    collapseLabel && typeof originalCount === 'number'
      ? originalCount > 0
        ? `${Math.trunc(originalCount)} orig · ${outlets - Math.trunc(originalCount)} wire`
        : `${outlets} wire`
      : null;

  return (
    <span className="inline-flex shrink-0 flex-col items-end gap-1">
      <span
        className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[var(--radius-pill)] border border-white/22 bg-[rgb(14_13_12/0.62)] px-2.5 py-1 text-[11px] font-medium text-[#f4f1ec] shadow-[inset_0_1px_0_rgb(255_255_255/0.18),0_2px_10px_-2px_rgb(0_0_0/0.35)] backdrop-blur-md"
        title={collapseLabel ? `${outletPhrase(outlets)} (${collapseLabel})` : outletPhrase(outlets)}
      >
        <span className="flex items-end gap-[2px]" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className="w-[2.5px] rounded-[1px]"
              style={{
                height: `${5 + i * 2}px`,
                backgroundColor:
                  i < filled
                    ? strong
                      ? '#8ac4f4'
                      : '#f4f1ec'
                    : 'rgb(255 255 255 / 0.28)',
              }}
            />
          ))}
        </span>
        <span className="font-data tabular-nums">{outletPhrase(outlets)}</span>
      </span>
      {collapseLabel && (
        <span
          className="font-data whitespace-nowrap rounded-[var(--radius-chip)] border border-white/16 bg-[rgb(14_13_12/0.58)] px-2 py-[2px] text-[9.5px] tabular-nums tracking-[0.02em] text-[#f4f1ec]/82 backdrop-blur-md"
          title={`${collapseLabel} — syndicated wire reprints do not inflate independent corroboration`}
        >
          {compact ? compactCollapseLabel : collapseLabel}
        </span>
      )}
    </span>
  );
}

function outletLine(story: StoryDetail): string | null {
  const sources = story.sources ?? [];
  if (sources.length === 0) return null;
  const extra = Math.max(story.independent_count, sources.length) - 1;
  return extra > 0 ? `${sources[0]} + ${extra} more` : sources[0];
}

/**
 * Section header: a large serif title with clip-up reveal, and either a
 * standfirst or a "see all" link on the right. The heading carries itself
 * without a decorative eyebrow kicker above it.
 */
export function SectionHeader({
  eyebrow: _eyebrow,
  title,
  description,
  href,
  linkLabel = 'See all',
  id,
  className = '',
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  href?: string;
  linkLabel?: string;
  id?: string;
  className?: string;
}) {
  void _eyebrow;
  return (
    <header
      className={`mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between ${className}`}
    >
      <div className="min-w-0">
        <h2
          id={id}
          className="text-display-xl font-display text-balance text-[var(--foreground)]"
        >
          <RevealLine immediate={false}>{title}</RevealLine>
        </h2>
      </div>
      {(description || href) && (
        <div className="flex max-w-md shrink-0 flex-col gap-3 sm:items-end sm:text-right">
          {description && (
            <p className="text-body-sm text-pretty text-[var(--foreground-muted)]">
              {description}
            </p>
          )}
          {href && (
            <Link
              href={href}
              className="group inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--foreground)] transition-colors duration-200 ease-[var(--ease-out)] hover:text-[var(--accent)]"
            >
              {linkLabel}
              <ArrowRight className="nudge-arrow" />
            </Link>
          )}
        </div>
      )}
    </header>
  );
}

// ==========================================================================
// OverlayCard
// ==========================================================================

export function OverlayCard({
  story,
  size = 'tile',
  priority = false,
  timeField = 'first_seen_at',
  timePrefix,
  className = '',
  fillHeight = false,
}: {
  story: StoryDetail;
  size?: 'hero' | 'tile';
  priority?: boolean;
  timeField?: 'first_seen_at' | 'last_updated_at';
  timePrefix?: string;
  className?: string;
  /** When true, omits default aspect ratio so explicit svh/grid heights govern the frame. */
  fillHeight?: boolean;
}) {
  const hero = size === 'hero';
  const category = story.categories?.[0];
  const summary = hero ? cleanExcerpt(story.summary, story.title) : '';
  const byline = outletLine(story);
  const disputed = isDisputedStory(story);
  const conflictK = story.epistemic?.conflict_k;
  const aspectClass = fillHeight
    ? ''
    : hero
    ? 'aspect-[4/5] sm:aspect-[16/10]'
    : 'aspect-[16/11]';

  return (
    <article className={`min-w-0 ${aspectClass} ${className}`}>
      <EditorialCard
        cursor="read"
        tone="darkroom"
        className="focus-ring-card h-full w-full rounded-[var(--radius-card)]"
        surfaceClassName="h-full w-full"
      >
        <div className="media-frame absolute inset-0 !rounded-none">
          <NewsImage
            src={story.image_url}
            fallbackUrls={story.image_candidates}
            alt=""
            priority={priority}
            category={category}
            variant="overlay"
            showFallbackText={false}
            className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
          />
        </div>
        <div className="media-scrim" aria-hidden="true" />

        {/* Top optical metadata strip */}
        <div
          className={`absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 ${
            hero ? 'p-4 sm:p-6' : 'p-3.5 sm:p-4'
          }`}
        >
          <span className="flex flex-wrap items-center gap-1.5">
            {category && (
              <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-white/22 bg-[rgb(14_13_12/0.56)] px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-[#f4f1ec]/95 shadow-[inset_0_1px_0_rgb(255_255_255/0.14)] backdrop-blur-md">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: topicHue(category) }}
                />
                {CATEGORY_MAP[category]?.displayName ?? category}
              </span>
            )}
            <VideoBadge outlets={story.video_outlets ?? 0} variant="overlay" />
            {disputed && (
              <span
                className="font-data inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-pill)] border border-[#ec7560]/60 bg-[rgb(14_13_12/0.72)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#f8c1b6] backdrop-blur-md"
                title={
                  typeof conflictK === 'number'
                    ? `Independent desks conflict on key details (Dempster conflict K = ${conflictK.toFixed(2)})`
                    : 'Independent desks conflict on key details'
                }
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ec7560]"
                />
                Disputed
              </span>
            )}
          </span>
          <OutletBadge
            outlets={story.independent_count}
            originalCount={story.original_reporting_count}
            compact={!hero}
          />
        </div>

        {/* Bottom headline & outlet attribution */}
        <div
          className={`absolute inset-x-0 bottom-0 z-10 ${
            hero ? 'p-5 sm:p-7 lg:p-8' : 'p-4 sm:p-5'
          }`}
        >
          <h3
            className={`font-display text-balance text-[#f4f1ec] ${
              hero
                ? 'text-[clamp(1.75rem,3vw+0.6rem,3rem)] leading-[1.03] tracking-[-0.02em] max-w-3xl'
                : 'text-[1.35rem] leading-[1.1] tracking-[-0.012em] sm:text-[1.45rem]'
            }`}
          >
            <Link
              href={`/story/${story.slug}`}
              className="headline-link headline-link-inverse after:absolute after:inset-0 after:content-['']"
            >
              {story.title}
            </Link>
          </h3>
          {summary && (
            <p className="text-body-md mt-2.5 line-clamp-2 max-w-2xl text-[#f4f1ec]/82">
              {summary}
            </p>
          )}
          <div
            className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-[#f4f1ec]/74 ${
              hero ? 'mt-3.5 text-[12.5px]' : 'mt-2 text-[11.5px]'
            }`}
          >
            {story.sources && story.sources.length > 0 && (
              <SourceLogoStack
                sources={story.sources}
                totalCount={story.independent_count}
                max={hero ? 5 : 4}
                size={hero ? 'sm' : 'xs'}
                showOverflow={false}
                ringClassName="ring-[1.5px] ring-black/70"
              />
            )}
            {byline && <span className="truncate font-medium text-[#f4f1ec]/90">{byline}</span>}
            {byline && <span aria-hidden="true">·</span>}
            <Time
              iso={
                timeField === 'last_updated_at'
                  ? story.last_updated_at
                  : story.first_seen_at
              }
              prefix={timePrefix}
              className="text-[11px]"
            />
          </div>
        </div>
      </EditorialCard>
    </article>
  );
}

// ==========================================================================
// StoryTile
// ==========================================================================

export function StoryTile({
  story,
  priority = false,
  showExcerpt = true,
  aspect = 'aspect-[16/10]',
  className = '',
}: {
  story: StoryDetail;
  priority?: boolean;
  showExcerpt?: boolean;
  aspect?: string;
  className?: string;
}) {
  const summary = showExcerpt ? cleanExcerpt(story.summary, story.title) : '';
  const byline = outletLine(story);
  const category = story.categories?.[0];
  const collapseLabel = wireCollapsePhrase(
    story.independent_count,
    story.original_reporting_count
  );
  const disputed = isDisputedStory(story);
  const conflictK = story.epistemic?.conflict_k;

  return (
    <article className={`min-w-0 ${className}`}>
      <EditorialCard
        cursor="read"
        tone="elevated"
        className="focus-ring-card h-full w-full rounded-[var(--radius-card)]"
        surfaceClassName="flex flex-col"
      >
        <div className={`media-frame !rounded-none border-b border-[var(--border)]/60 ${aspect}`}>
          <NewsImage
            src={story.image_url}
            fallbackUrls={story.image_candidates}
            alt=""
            priority={priority}
            category={category}
            fallbackSources={story.sources}
            className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
          />
        </div>

        <div className="flex flex-1 flex-col p-4 sm:p-5">
          {/* 3-second scan: Corroboration -> dispute / time */}
          <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-[11.5px] text-[var(--foreground-subtle)]">
            <span className="inline-flex flex-wrap items-center gap-2">
              <CorroborationMeter outlets={story.independent_count} size="sm" />
              {disputed && (
                <span
                  className="font-data border-l-[1.5px] border-[var(--wire-red)] pl-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--wire-red)]"
                  title={
                    typeof conflictK === 'number'
                      ? `Independent desks conflict on key details (K = ${conflictK.toFixed(2)})`
                      : 'Independent desks conflict on key details'
                  }
                >
                  Disputed
                </span>
              )}
            </span>
            <span className="inline-flex items-center gap-2">
              {(story.video_outlets ?? 0) > 0 && (
                <VideoBadge outlets={story.video_outlets} />
              )}
              <Time iso={story.first_seen_at} className="text-[11px]" />
            </span>
          </div>

          <h3 className="text-display-sm font-display mt-2.5 text-balance text-[var(--foreground)]">
            <Link
              href={`/story/${story.slug}`}
              className="headline-link after:absolute after:inset-0 after:content-['']"
            >
              {story.title}
            </Link>
          </h3>

          {summary && (
            <p className="text-body-sm mt-2 line-clamp-2 text-[var(--foreground-muted)]">
              {summary}
            </p>
          )}

          {(byline || collapseLabel) && (
            <div className="mt-auto space-y-1.5 pt-3">
              {collapseLabel && (
                <p
                  className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]"
                  title={`${collapseLabel} — syndicated wire reprints do not inflate independent corroboration`}
                >
                  {collapseLabel}
                </p>
              )}
              {byline && (
                <div className="flex min-w-0 items-center gap-2">
                  {story.sources && story.sources.length > 0 && (
                    <SourceLogoStack
                      sources={story.sources}
                      totalCount={story.independent_count}
                      max={4}
                      size="xs"
                      showOverflow={false}
                    />
                  )}
                  <p className="font-data min-w-0 truncate text-[11px] text-[var(--foreground-subtle)]">
                    {byline}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </EditorialCard>
    </article>
  );
}

// ==========================================================================
// RankedList
// ==========================================================================

/**
 * Numbered rows, the "Most Read" pattern — here ranking what is being picked
 * up fastest. Each row states its gain in words as well as a split bar:
 * solid for outlets that joined inside the window, faint for those already
 * there. The bar is a second channel for the number, never the only one.
 */
export function RankedList({
  stories,
  metric = 'momentum',
  limit = 5,
}: {
  stories: StoryDetail[];
  metric?: 'momentum' | 'outlets';
  limit?: number;
}) {
  const rows = stories.slice(0, limit);

  return (
    <ol className="divide-y divide-[var(--border)]">
      {rows.map((story, i) => {
        const gained = story.recent_outlets ?? 0;
        const total = Math.max(story.independent_count, gained, 1);
        const disputed = isDisputedStory(story);
        return (
          <li
            key={story.slug}
            data-cursor="read"
            className="group relative flex gap-3.5 py-3 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] first:pt-0.5 last:pb-0.5 active:scale-[0.99] [@media(hover:hover)_and_(pointer:fine)]:-mx-2.5 [@media(hover:hover)_and_(pointer:fine)]:rounded-[10px] [@media(hover:hover)_and_(pointer:fine)]:px-2.5 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--surface)]/80"
          >
            <span
              className="rank-numeral w-8 shrink-0 pt-0.5 !text-[1.5rem]"
              aria-hidden="true"
            >
              {String(i + 1).padStart(2, '0')}
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="line-clamp-2 text-[14.5px] font-medium leading-snug tracking-[-0.011em] text-[var(--foreground)]">
                <Link
                  href={`/story/${story.slug}`}
                  className="headline-link after:absolute after:inset-0 after:content-['']"
                >
                  {story.title}
                </Link>
              </h3>
              {metric === 'momentum' && gained > 0 ? (
                <>
                  <div
                    className="mt-2 flex h-[3px] w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                    aria-hidden="true"
                  >
                    <span
                      className="h-full bg-[var(--accent)]"
                      style={{ width: `${(gained / total) * 100}%` }}
                    />
                    <span
                      className="h-full bg-[var(--accent)] opacity-25"
                      style={{ width: `${((total - gained) / total) * 100}%` }}
                    />
                  </div>
                  <p className="font-data mt-1.5 flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                    <span className="inline-flex items-center gap-2">
                      <span className="font-semibold text-[var(--accent)]">
                        +{gained} in 12h
                      </span>
                      {disputed && (
                        <span className="border-l-[1.5px] border-[var(--wire-red)] pl-1.5 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--wire-red)]">
                          Disputed
                        </span>
                      )}
                    </span>
                    <span>{total} outlets total</span>
                  </p>
                </>
              ) : (
                <div className="font-data mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--foreground-subtle)]">
                  <span className="inline-flex items-center gap-2">
                    <CorroborationMeter outlets={story.independent_count} size="sm" />
                    {disputed && (
                      <span className="border-l-[1.5px] border-[var(--wire-red)] pl-1.5 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--wire-red)]">
                        Disputed
                      </span>
                    )}
                  </span>
                  <Time iso={story.first_seen_at} />
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
