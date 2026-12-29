import Link from 'next/link';

import CorroborationMeter from '@/components/CorroborationMeter';
import CategoryPill from '@/components/CategoryPill';
import NewsImage from '@/components/NewsImage';
import VideoBadge from '@/components/VideoBadge';
import AskAboutStory from './AskAboutStory';
import { StoryAudioTrigger } from './StoryAudioPlayer';
import { describeCorroboration } from '@/lib/corroboration';
import { relativeTime } from '@/lib/time';
import type { StoryDetailFull } from '@/lib/types';

/**
 * StoryMasthead — the verification verdict, above everything else.
 *
 * A reader arriving at a story is asking one question first: can I trust this
 * yet? So the corroboration state is stated in plain words at the top, before
 * the headline's supporting detail, rather than being encoded in a coloured pill
 * whose meaning has to be learned.
 *
 * The old header led with a "VERIFIED" badge — a verdict the reader had to take
 * on faith. This states the evidence instead: which outlets, how many, who was
 * first, how long ago.
 */

interface StoryMastheadProps {
  story: StoryDetailFull;
  outletNames: string[];
  brokenBy?: { name: string; at: string } | null;
  /** The first outlet photograph in the cluster, credited to that outlet. */
  image?: { url: string; credit: string } | null;
}

const REGION_DISPLAY: Record<string, string> = {
  africa: 'Africa',
  nigeria: 'Africa',
  'west-africa': 'Africa',
  americas: 'Americas',
  'north-america': 'Americas',
  'south-america': 'Americas',
  us: 'Americas',
  usa: 'Americas',
  europe: 'Europe',
  uk: 'Europe',
  eu: 'Europe',
  'middle-east': 'Middle East',
  mena: 'Middle East',
  asia: 'Asia',
  'asia-pacific': 'Asia',
  india: 'Asia',
  oceania: 'Oceania',
  australia: 'Oceania',
  global: 'Global wire',
};

function normalizeRegionLabel(raw?: string | null): string {
  const key = (raw || '').trim().toLowerCase().replace(/\s+/g, '-');
  return REGION_DISPLAY[key] ?? 'Global wire';
}

function strengthMeta(level?: string) {
  switch (level) {
    case 'high':
      return { label: 'High', bars: 3, color: 'var(--verified-teal)' };
    case 'moderate':
      return { label: 'Moderate', bars: 2, color: 'var(--signal-amber)' };
    case 'limited':
      return { label: 'Limited', bars: 1, color: 'var(--foreground-muted)' };
    default:
      return { label: 'Developing', bars: 1, color: 'var(--foreground-subtle)' };
  }
}

function freshnessMeta(level?: string) {
  switch (level) {
    case 'breaking':
      return { label: 'Breaking', color: 'var(--wire-red)' };
    case 'recent':
      return { label: 'Active', color: 'var(--verified-teal)' };
    case 'aging':
      return { label: 'Settling', color: 'var(--signal-amber)' };
    case 'stale':
      return { label: 'Archived', color: 'var(--foreground-subtle)' };
    default:
      return { label: 'Live', color: 'var(--verified-teal)' };
  }
}

export default function StoryMasthead({ story, outletNames, brokenBy, image }: StoryMastheadProps) {
  const outlets = story.independent_count;
  const descriptor = describeCorroboration(outlets);
  const firstSeen = new Date(story.first_seen_at);
  // Counted in publishers, like corroboration: two BBC feeds are one outlet.
  const videoOutlets = new Set(
    story.articles.filter((a) => a.video_url).map((a) => a.source.publisher ?? a.source.name)
  ).size;

  // Compute syndication counts directly from the ledger's articles so the
  // masthead statement never contradicts the badges rendered in Every source.
  const syndicatedArticles = story.articles.filter((a) => a.is_syndicated);
  const originalPublishers = new Set(
    story.articles
      .filter((a) => !a.is_syndicated)
      .map((a) => a.source.publisher ?? a.source.name)
  );
  const originalCount =
    story.articles.length > 0
      ? originalPublishers.size
      : (story.original_reporting_count ?? outlets);
  const reprintOnlyOutlets = Math.max(0, outlets - originalCount);
  const syndicatedCount = syndicatedArticles.length;
  const showSyndication = reprintOnlyOutlets > 0 || syndicatedCount > 0;

  // Distinct geographic regions reporting on this story
  const regions = [
    ...new Set(
      story.articles
        .map((a) => normalizeRegionLabel(a.source.region))
        .filter((r) => r !== 'Global wire')
    ),
  ];
  const hasGlobalWire = story.articles.some(
    (a) => normalizeRegionLabel(a.source.region) === 'Global wire'
  );
  const regionCount = regions.length;
  const regionSummary =
    regionCount > 0
      ? `${regions.slice(0, 2).join(', ')}${regionCount > 2 ? ` +${regionCount - 2}` : ''}`
      : hasGlobalWire
        ? 'International wires'
        : 'Regional feed';

  const strength = strengthMeta(story.evidence_strength);
  const fresh = freshnessMeta(story.freshness);
  const origDenominator = Math.max(originalCount + reprintOnlyOutlets, 1);
  const origPct = Math.round((originalCount / origDenominator) * 100);

  return (
    <header className="border-b border-[var(--border)] pb-10">
      {/* Back link sits above everything — an escape hatch you find before you
          need it, not one buried under the article you're trying to leave. */}
      <nav aria-label="Breadcrumb" className="mb-8">
        <ol className="flex items-center gap-2 text-[13px] text-[var(--foreground-subtle)]">
          <li>
            <Link
              href="/"
              className="group inline-flex items-center gap-1.5 text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="transition-transform duration-300 group-hover:-translate-x-0.5">
                <path d="m15 18-6-6 6-6" />
              </svg>
              The Wire
            </Link>
          </li>
          {story.categories[0] && (
            <>
              <li aria-hidden="true">/</li>
              <li>
                <Link
                  href={`/${story.categories[0]}`}
                  className="capitalize text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                >
                  {story.categories[0]}
                </Link>
              </li>
            </>
          )}
        </ol>
      </nav>

      <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
        {story.categories.map((cat) => (
          <CategoryPill key={cat} label={cat} href={`/${cat}`} size="xs" />
        ))}
        <time
          dateTime={firstSeen.toISOString()}
          className="font-data text-[12px] text-[var(--foreground-subtle)]"
        >
          {firstSeen.toLocaleDateString('en-GB', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
          })}
        </time>
      </div>

      <h1 className="text-display-2xl font-display animate-fade-in-up text-balance text-[var(--foreground)]">
        {story.title}
      </h1>

      {/*
        One verification statement, not a panel plus a stat grid saying the same
        thing twice. The meter carries the magnitude, the sentence carries the
        meaning, and the outlet names are the evidence — so there is nothing left
        for a separate "Outlets: 7" tile to add.
      */}
      <div className="mt-7 flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-5">
        <CorroborationMeter outlets={outlets} size="lg" showLabel={false} className="shrink-0 pt-1" />

        <div className="min-w-0">
          <p className="text-body-lg text-[var(--foreground)]">
            {descriptor.description(outlets)}
          </p>

          {outletNames.length > 0 && (
            <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
              {outletNames.slice(0, 6).join(' · ')}
              {outletNames.length > 6 && ` and ${outletNames.length - 6} more`}
            </p>
          )}

          {/* Article count stated only when it differs from the outlet count,
              so "9 articles" can never be misread as 9 confirmations. Original
              reporting vs wire reprints matches the SourceLedger badges below. */}
          <p className="font-data mt-3 text-[11px] text-[var(--foreground-subtle)]">
            {brokenBy && <>First reported by {brokenBy.name}</>}
            {showSyndication && (
              <>
                {brokenBy && ' · '}
                <span className="text-[var(--foreground-muted)]">
                  {`${originalCount} original ${originalCount === 1 ? 'newsroom' : 'newsrooms'}, ${
                    syndicatedCount > 0
                      ? `${syndicatedCount} wire ${syndicatedCount === 1 ? 'reprint' : 'reprints'}`
                      : `${reprintOnlyOutlets} wire ${reprintOnlyOutlets === 1 ? 'reprint' : 'reprints'}`
                  }`}
                </span>
              </>
            )}
            {story.source_count > outlets && (
              <>
                {(brokenBy || showSyndication) && ' · '}
                {story.source_count} articles in total
              </>
            )}
          </p>
          {videoOutlets > 0 && (
            <a href="#sources" className="mt-3 inline-flex transition-opacity hover:opacity-80">
              <VideoBadge outlets={videoOutlets} variant="count" />
            </a>
          )}
        </div>
      </div>

      {/* Broadsheet Evidence Telemetry Strip — four distinct audit dimensions
          (strength, originality mix, geographic spread, freshness) separated by
          crisp hairlines without nested card clutter. */}
      <dl
        aria-label="Evidence telemetry"
        className="mt-7 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-[var(--border)] py-3.5 sm:grid-cols-4"
      >
        <div>
          <dt className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Evidence strength
          </dt>
          <dd className="mt-1.5 flex items-center gap-2">
            <span className="font-data text-[13px] font-semibold text-[var(--foreground)]">
              {strength.label}
            </span>
            <span className="inline-flex items-center gap-0.5" aria-hidden="true">
              {[1, 2, 3].map((step) => (
                <span
                  key={step}
                  className="h-1.5 w-3 rounded-[1px]"
                  style={{
                    backgroundColor:
                      step <= strength.bars ? strength.color : 'var(--border-strong)',
                  }}
                />
              ))}
            </span>
          </dd>
        </div>

        <div>
          <dt className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Reporting mix
          </dt>
          <dd className="mt-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-data text-[13px] font-semibold tabular-nums text-[var(--foreground)]">
                {originalCount} orig
                {reprintOnlyOutlets > 0 ? ` · ${reprintOnlyOutlets} wire` : ''}
              </span>
              <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                {origPct}%
              </span>
            </div>
            <div
              className="mt-1.5 flex h-1 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
              aria-hidden="true"
            >
              <div
                style={{ width: `${origPct}%`, backgroundColor: 'var(--verified-teal)' }}
                className="h-full"
              />
              {reprintOnlyOutlets > 0 && (
                <div
                  style={{ width: `${100 - origPct}%`, backgroundColor: 'var(--signal-amber)' }}
                  className="h-full"
                />
              )}
            </div>
          </dd>
        </div>

        <div>
          <dt className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Geographic reach
          </dt>
          <dd className="mt-1.5">
            <span className="font-data block text-[13px] font-semibold tabular-nums text-[var(--foreground)]">
              {regionCount > 0
                ? `${regionCount} ${regionCount === 1 ? 'region' : 'regions'}`
                : 'Global wire'}
            </span>
            <span className="font-data block truncate text-[10.5px] text-[var(--foreground-subtle)]">
              {regionSummary}
            </span>
          </dd>
        </div>

        <div>
          <dt className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Freshness
          </dt>
          <dd className="mt-1.5">
            <span className="inline-flex items-center gap-1.5 font-data text-[13px] font-semibold text-[var(--foreground)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: fresh.color }}
                aria-hidden="true"
              />
              {fresh.label}
            </span>
            <span
              className="font-data block truncate text-[10.5px] text-[var(--foreground-subtle)]"
              suppressHydrationWarning
            >
              Updated {relativeTime(new Date(story.last_updated_at))}
            </span>
          </dd>
        </div>
      </dl>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StoryAudioTrigger label="Listen to brief" className="lg:hidden" />
          <AskAboutStory slug={story.slug} title={story.title} independentCount={story.independent_count} />
        </div>
        <Link
          href={`/verify?q=${encodeURIComponent(story.title)}`}
          className="font-data inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--verified-teal)]"
        >
          <span>Verify claim atomically</span>
          <span aria-hidden="true">→</span>
        </Link>
      </div>

      {image && (
        <figure className="mt-10">
          <div className="media-frame aspect-[16/9] w-full">
            <NewsImage
              src={image.url}
              alt=""
              priority
              showFallbackText={false}
              className="absolute inset-0 h-full w-full object-cover object-[50%_20%]"
            />
          </div>
          <figcaption className="font-data mt-2.5 text-[11px] text-[var(--foreground-subtle)]">
            Image via {image.credit}. Ultra News links to reporting; it does not republish it.
          </figcaption>
        </figure>
      )}
    </header>
  );
}
