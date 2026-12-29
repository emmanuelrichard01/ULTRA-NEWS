import Link from 'next/link';

import CorroborationMeter from '@/components/CorroborationMeter';
import CategoryPill from '@/components/CategoryPill';
import NewsImage from '@/components/NewsImage';
import VideoBadge from '@/components/VideoBadge';
import { RevealLine } from '@/components/EditorialMotion';
import { BrandGlyph } from '@/components/BrandMark';
import ShareMenu from '@/components/ShareMenu';
import AskAboutStory from './AskAboutStory';
import DossierExport from './DossierExport';
import { StoryAudioTrigger } from './StoryAudioPlayer';
import { describeCorroboration } from '@/lib/corroboration';
import { storyEvidence } from '@/lib/share';
import { relativeTime } from '@/lib/time';
import type { StoryDetailFull } from '@/lib/types';

/**
 * StoryMasthead — the verification verdict, above everything else.
 *
 * Sculpted to fit cleanly inside the opening `svh` viewport on 1280×800 and
 * mobile: breadcrumb, corroboration verdict, RevealLine headline, primary
 * dossier actions (Listen to brief, Ask, Share, Export), compact telemetry
 * hairline, and a calibrated lead visual (or darkroom corroboration plate).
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
  const videoOutlets = new Set(
    story.articles.filter((a) => a.video_url).map((a) => a.source.publisher ?? a.source.name)
  ).size;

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
    <header id="top" className="border-b border-[var(--border)] pb-8 sm:pb-10">
      {/* Slim single-line breadcrumb + categories + date */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <nav aria-label="Breadcrumb">
          <ol className="flex items-center gap-2 text-[12.5px] text-[var(--foreground-subtle)]">
            <li>
              <Link
                href="/"
                className="group inline-flex items-center gap-1.5 text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="transition-transform duration-300 [@media(hover:hover)_and_(pointer:fine)]:group-hover:-translate-x-0.5"
                >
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

        <div className="flex flex-wrap items-center gap-2">
          {story.categories.slice(0, 2).map((cat) => (
            <CategoryPill key={cat} label={cat} href={`/${cat}`} size="xs" />
          ))}
          <time
            dateTime={firstSeen.toISOString()}
            className="font-data text-[11.5px] text-[var(--foreground-subtle)]"
          >
            {firstSeen.toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })}
          </time>
        </div>
      </div>

      {/* Editorial headline with clip-up RevealLine */}
      <h1 className="font-display text-balance text-[clamp(2rem,3.4vw+0.8rem,3.45rem)] leading-[1.03] tracking-[-0.02em] text-[var(--foreground)]">
        <RevealLine immediate>{story.title}</RevealLine>
      </h1>

      {/* Primary corroboration verdict strip */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
        <CorroborationMeter outlets={outlets} size="lg" showLabel={false} className="shrink-0 pt-1" />

        <div className="min-w-0 flex-1">
          <p className="text-[16px] leading-snug text-[var(--foreground)] sm:text-[17px]">
            {descriptor.description(outlets)}
          </p>

          <p className="font-data mt-1.5 text-[11.5px] leading-relaxed text-[var(--foreground-muted)]">
            {outletNames.length > 0 && (
              <>
                {outletNames.slice(0, 5).join(' · ')}
                {outletNames.length > 5 && ` +${outletNames.length - 5} more`}
              </>
            )}
            {brokenBy && (
              <span className="text-[var(--foreground-subtle)]">
                {outletNames.length > 0 ? ' — ' : ''}
                First reported by {brokenBy.name}
              </span>
            )}
            {showSyndication && (
              <span className="text-[var(--foreground-subtle)]">
                {' · '}
                {`${originalCount} original, ${
                  syndicatedCount > 0
                    ? `${syndicatedCount} wire ${syndicatedCount === 1 ? 'reprint' : 'reprints'}`
                    : `${reprintOnlyOutlets} wire ${reprintOnlyOutlets === 1 ? 'reprint' : 'reprints'}`
                }`}
              </span>
            )}
            {story.source_count > outlets && (
              <span className="text-[var(--foreground-subtle)]">
                {' · '}
                {story.source_count} articles
              </span>
            )}
          </p>

          {videoOutlets > 0 && (
            <a
              href="#sources"
              data-cursor="inspect"
              className="mt-2.5 inline-flex transition-opacity hover:opacity-80"
            >
              <VideoBadge outlets={videoOutlets} variant="count" />
            </a>
          )}
        </div>
      </div>

      {/* Primary Dossier Action Row: Listen, Ask, Share, Export — immediately reachable above the fold */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <StoryAudioTrigger label="Listen to brief" />
          <AskAboutStory
            slug={story.slug}
            title={story.title}
            independentCount={story.independent_count}
            showDesktopPrimary
            showShare={false}
          />
          <ShareMenu
            path={`/story/${story.slug}`}
            title={story.title}
            evidence={storyEvidence(story.independent_count)}
            cardPath={`/story/${story.slug}/opengraph-image`}
            align="left"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DossierExport story={story} className="hidden sm:inline-flex" />
          <Link
            href={`/verify?q=${encodeURIComponent(story.title)}`}
            data-cursor="verify"
            className="font-data inline-flex items-center gap-1 text-[11px] font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--verified-teal)]"
          >
            <span>Verify claim</span>
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>

      {/* Broadsheet Evidence Telemetry Strip — four hairline-separated audit signals */}
      <dl
        aria-label="Evidence telemetry"
        className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3.5 border-y border-[var(--border)] py-3 sm:grid-cols-4"
      >
        <div>
          <dt className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Evidence strength
          </dt>
          <dd className="mt-1 flex items-center gap-2">
            <span className="font-data text-[12.5px] font-semibold text-[var(--foreground)]">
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
          <dd className="mt-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-data text-[12.5px] font-semibold tabular-nums text-[var(--foreground)]">
                {originalCount} orig
                {reprintOnlyOutlets > 0 ? ` · ${reprintOnlyOutlets} wire` : ''}
              </span>
              <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                {origPct}%
              </span>
            </div>
            <div
              className="mt-1 flex h-1 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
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
          <dd className="mt-1">
            <span className="font-data block text-[12.5px] font-semibold tabular-nums text-[var(--foreground)]">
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
          <dd className="mt-1">
            <span className="font-data inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--foreground)]">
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

      {/* Calibrated Lead Visual — photograph OR darkroom typographic dossier plate */}
      {image ? (
        <figure className="mt-6">
          <div className="media-frame aspect-[16/9] max-h-[min(19.5rem,35svh)] w-full sm:aspect-[21/9]">
            <NewsImage
              src={image.url}
              alt=""
              priority
              showFallbackText={false}
              className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
            />
          </div>
          <figcaption className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
            Image via {image.credit}. Ultra News links to original reporting; it does not republish it.
          </figcaption>
        </figure>
      ) : (
        <div
          aria-hidden="true"
          className="relative mt-6 flex min-h-[7.5rem] items-end justify-between overflow-hidden bg-[radial-gradient(120%_95%_at_0%_0%,color-mix(in_srgb,var(--verified-teal)_42%,#0e0d0c)_0%,#0e0d0c_66%)] px-5 py-5 text-[#f4f1ec] sm:min-h-[8.5rem] sm:px-7"
        >
          <div className="relative z-10 min-w-0">
            <p className="font-data text-[10px] uppercase tracking-[0.14em] text-[#a39e96]">
              Corroborated Dossier · {story.methodology_version || 'evidence-graph-v1'}
            </p>
            <p className="font-display mt-1 text-[clamp(1.65rem,2.6vw,2.4rem)] leading-[1.05] text-[#f4f1ec]">
              {outlets} independent {outlets === 1 ? 'newsroom' : 'newsrooms'} on record
            </p>
          </div>
          <div className="relative z-10 hidden shrink-0 items-center gap-3 sm:flex">
            <span className="font-data text-[10.5px] uppercase tracking-[0.1em] text-[#a39e96]">
              {regionSummary}
            </span>
            <BrandGlyph size={28} variant="static" />
          </div>
        </div>
      )}
    </header>
  );
}
