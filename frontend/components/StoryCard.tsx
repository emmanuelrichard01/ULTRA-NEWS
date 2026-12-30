import Link from 'next/link';

import CorroborationMeter from './CorroborationMeter';
import { EditorialCard } from './EditorialMotion';
import VideoBadge from './VideoBadge';
import NewsImage from './NewsImage';
import SourceChain from './SourceChain';
import FramingCompare, { type Framing } from './FramingCompare';
import { wireCollapsePhrase } from './cards';
import { relativeTime } from '@/lib/time';
import { cleanExcerpt } from '@/lib/text';
import type { EpistemicOpinion } from '@/lib/types';

/**
 * StoryCard — the feed's primary unit.
 *
 * The corroboration meter leads the metadata line on every variant, and it is
 * the first thing in the row for a reason: the number of independent newsrooms
 * behind a story is the product's whole claim, so it is stated before the
 * headline rather than after it. Because it is always first, the meters line up
 * into a column down the feed and can be compared at a glance.
 *
 * Structural note: the card uses a "stretched link" — the whole surface is
 * clickable via an absolutely-positioned pseudo-element on the headline's <a>,
 * while controls sit as SIBLINGS lifted with z-10. Interactive content inside
 * an anchor is invalid HTML: it breaks keyboard navigation, confuses screen
 * readers, and forces `e.preventDefault()` calls throughout to stop the link
 * firing when a button is pressed.
 */

const CONFLICT_DISPUTE_THRESHOLD = 0.25;

export interface StoryCardProps {
  title: string;
  slug: string;
  imageUrl?: string | null;
  imageCandidates?: string[];
  excerpt?: string;
  /**
   * The time to show. Which timestamp this is comes from the edition — see
   * `timeField` in lib/editions.ts. A chronological edition means "first
   * reported"; a momentum edition means "last outlet joined".
   */
  timestamp: string | Date;
  /** Prefix that says which of those two this is, e.g. "updated". */
  timestampPrefix?: string;
  /** Total articles in the cluster. */
  sourceCount: number;
  /** Distinct publishers — the number corroboration is measured in. */
  independentCount?: number;
  /** Distinct publishers contributing non-syndicated original reporting. */
  originalReportingCount?: number | null;
  /** Subjective Logic opinion & conflict mass (surfaces Disputed hairline when conflict_k >= 0.25). */
  epistemic?: EpistemicOpinion | null;
  /** Direct Dempster conflict mass shortcut when full epistemic opinion is omitted. */
  conflictK?: number | null;
  /** Optional parent developing Storyline link. */
  storylineSlug?: string | null;
  storylineTitle?: string | null;
  sources?: string[];
  categories?: string[];
  framingPreview?: Framing[];
  variant?: 'standard' | 'compact';
  /** Outlets gained inside the momentum window — Developing edition only. */
  recentOutlets?: number | null;
  /** Position in a ranked edition. Omitted in chronological ones. */
  rank?: number;
  /** Thumbnails are noise in a ranked list of fast-moving stories. */
  showImage?: boolean;
  /** Distinct outlets with video of the story; badges the card when > 0. */
  videoOutlets?: number;
}

export default function StoryCard({
  title,
  slug,
  imageUrl,
  imageCandidates,
  excerpt,
  timestamp,
  timestampPrefix,
  sourceCount,
  independentCount,
  originalReportingCount = null,
  epistemic = null,
  conflictK = null,
  storylineSlug = null,
  storylineTitle = null,
  sources = [],
  categories = [],
  framingPreview = [],
  variant = 'standard',
  recentOutlets = null,
  rank,
  showImage = true,
  videoOutlets = 0,
}: StoryCardProps) {
  const dateObj = typeof timestamp === 'string' ? new Date(timestamp) : timestamp;
  const outlets = independentCount ?? sources.length ?? 1;
  const href = `/story/${slug}`;

  const collapseLabel = wireCollapsePhrase(outlets, originalReportingCount);
  const resolvedConflictK =
    typeof conflictK === 'number' && Number.isFinite(conflictK)
      ? conflictK
      : typeof epistemic?.conflict_k === 'number' &&
          Number.isFinite(epistemic.conflict_k)
        ? epistemic.conflict_k
        : null;
  const disputed =
    resolvedConflictK !== null && resolvedConflictK >= CONFLICT_DISPUTE_THRESHOLD;

  const time = (
    <time
      dateTime={dateObj.toISOString()}
      title={dateObj.toLocaleString()}
      suppressHydrationWarning
      className="font-data shrink-0 text-[11px] tabular-nums text-[var(--foreground-subtle)]"
    >
      {`${timestampPrefix ? `${timestampPrefix} ` : ''}${relativeTime(dateObj)}`}
    </time>
  );

  // Sources arrive oldest-first, so their order says who broke the story and
  // who followed. SourceChain renders that cleanly.
  const attribution = (chainVariant: 'lead' | 'inline') =>
    sources.length > 0 ? (
      <SourceChain
        sources={sources}
        independentCount={outlets}
        variant={chainVariant}
      />
    ) : null;

  const summary = cleanExcerpt(excerpt, title);

  /**
   * Momentum badge — states the evidence, not a score.
   * "+4 in 12h" is checkable; when every outlet arrived inside the window it
   * reads "all coverage in 12h" so the same number isn't printed twice.
   */
  const momentum =
    recentOutlets && recentOutlets > 0 ? (
      <span className="font-data inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-chip)] border border-[var(--accent)]/25 bg-[var(--accent)]/8 px-2 py-[3px] text-[10.5px] font-medium text-[var(--accent)]">
        <svg
          width="10"
          height="10"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M7 17 17 7M17 7H9M17 7v8" />
        </svg>
        {recentOutlets >= outlets
          ? 'all coverage in 12h'
          : `+${recentOutlets} in 12h`}
      </span>
    ) : null;

  // ------------------------------------------------------------- compact
  if (variant === 'compact') {
    return (
      <article
        data-cursor="read"
        className="group relative border-b border-[var(--border)] py-3.5 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] last:border-0 active:scale-[0.99] [@media(hover:hover)_and_(pointer:fine)]:-mx-2.5 [@media(hover:hover)_and_(pointer:fine)]:rounded-[10px] [@media(hover:hover)_and_(pointer:fine)]:px-2.5 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--surface)]/75"
      >
        <div className="mb-1.5 flex items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <CorroborationMeter outlets={outlets} size="sm" showLabel={false} />
            {collapseLabel && (
              <span className="font-data text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                {collapseLabel}
              </span>
            )}
            {disputed && (
              <span
                className="font-data inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--wire-red)]"
                title={`Independent desks conflict on key details (conflict K = ${resolvedConflictK.toFixed(2)})`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--wire-red)]" aria-hidden="true" />
                Disputed
              </span>
            )}
            <VideoBadge outlets={videoOutlets} />
          </div>
          {time}
        </div>
        <h3 className="text-body-md font-display leading-snug text-[var(--foreground)]">
          <Link
            href={href}
            className="headline-link after:absolute after:inset-0 after:content-['']"
          >
            {title}
          </Link>
        </h3>
      </article>
    );
  }

  // ------------------------------------------------------------ standard
  // 3-second scan sequence:
  //   1. Corroboration badge + wire-collapse / dispute / momentum + beat + time
  //   2. Display serif headline
  //   3. Concise 2-line excerpt
  //   4. Outlet chain (who broke it & who followed) + optional framing compare
  return (
    <article className="mb-3 last:mb-0">
      <EditorialCard
        cursor="read"
        tone="elevated"
        className="focus-ring-card rounded-[var(--radius-card)]"
        surfaceClassName="p-4 sm:p-5"
      >
        <div className="flex min-w-0 gap-4 sm:gap-5">
          {/* Rank as an italic serif numeral in its own gutter for ranked editions */}
          {rank !== undefined && (
            <span
              className="rank-numeral hidden w-9 shrink-0 pt-0.5 sm:block"
              aria-hidden="true"
            >
              {String(rank).padStart(2, '0')}
            </span>
          )}

          {/* Concentric 8px thumbnail leads on wide screens; drops right on mobile
              so the headline starts flush on the left reading margin. */}
          {showImage && (imageUrl || (imageCandidates && imageCandidates.length > 0)) && (
            <div className="media-frame order-last aspect-square w-20 shrink-0 self-start overflow-hidden rounded-[8px] sm:order-first sm:aspect-[4/3] sm:w-40 md:w-44">
              <NewsImage
                src={imageUrl}
                fallbackUrls={imageCandidates}
                alt=""
                category={categories[0]}
                fallbackSources={sources}
                variant="compact"
                showFallbackText={false}
                className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
              />
            </div>
          )}

          <div className="min-w-0 flex-1">
            {/* Step 1: Trust signal + wire collapse + dispute + momentum + beat + recency */}
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                {rank !== undefined && (
                  <span
                    className="font-data text-[11px] font-semibold tabular-nums text-[var(--foreground-subtle)] sm:hidden"
                    aria-hidden="true"
                  >
                    {String(rank).padStart(2, '0')}
                  </span>
                )}
                <CorroborationMeter outlets={outlets} size="sm" />
                {collapseLabel && (
                  <span
                    className="font-data inline-flex shrink-0 items-center text-[11px] tabular-nums text-[var(--foreground-subtle)]"
                    title={`${collapseLabel} — syndicated wire reprints do not inflate independent corroboration`}
                  >
                    · {collapseLabel}
                  </span>
                )}
                {disputed && (
                  <span
                    className="font-data inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--wire-red)]"
                    title={`Independent desks conflict on key details (conflict K = ${resolvedConflictK.toFixed(2)})`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--wire-red)]" aria-hidden="true" />
                    Disputed
                  </span>
                )}
                {momentum}
                {categories.slice(0, 1).map((cat) => (
                  <span
                    key={cat}
                    className="text-[11.5px] capitalize text-[var(--foreground-subtle)]"
                  >
                    · {cat}
                  </span>
                ))}
                <VideoBadge outlets={videoOutlets} />
              </div>
              {time}
            </div>

            {/* Step 2: Headline */}
            <h3 className="text-display-md text-balance font-display text-[var(--foreground)]">
              <Link
                href={href}
                className="headline-link after:absolute after:inset-0 after:content-['']"
              >
                {title}
              </Link>
            </h3>

            {/* Step 3: Quiet standfirst */}
            {summary && (
              <p className="text-body-sm measure mt-2 line-clamp-2 text-[var(--foreground-muted)]">
                {summary}
              </p>
            )}

            {/* Step 4: Outlet sequence + optional storyline / framing comparison */}
            <div className="mt-3 flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                {attribution('inline')}
                {storylineSlug && storylineTitle && (
                  <Link
                    href={`/storyline/${storylineSlug}`}
                    className="font-data relative z-10 inline-flex max-w-full shrink-0 items-center gap-1.5 truncate text-[10.5px] text-[var(--foreground-subtle)] transition-colors duration-150 ease-[var(--ease-out)] hover:text-[var(--foreground)]"
                    title={`Part of ongoing storyline: ${storylineTitle}`}
                  >
                    <span className="uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                      Storyline:
                    </span>
                    <span className="truncate font-medium text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-2">
                      {storylineTitle}
                    </span>
                  </Link>
                )}
              </div>
              {framingPreview.length > 0 && (
                <FramingCompare framings={framingPreview} />
              )}
            </div>
          </div>
        </div>

        {/* sourceCount is reported separately from the publisher count so "12
            articles from 5 outlets" never reads as 12 independent confirmations. */}
        {sourceCount > outlets && (
          <p className="sr-only">
            {sourceCount} articles from {outlets} independent outlets.
          </p>
        )}
      </EditorialCard>
    </article>
  );
}
