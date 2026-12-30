import type { ReactNode } from 'react';
import Link from 'next/link';

import CorroborationMeter from '@/components/CorroborationMeter';
import VideoBadge from '@/components/VideoBadge';
import { RevealLine } from '@/components/EditorialMotion';
import ShareMenu from '@/components/ShareMenu';
import SourceLogo, { SourceLogoStack } from '@/components/SourceLogo';
import AskAboutStory from './AskAboutStory';
import DossierExport from './DossierExport';
import { StoryAudioTrigger } from './StoryAudioPlayer';
import StoryLeadVisual, { type StoryImageOption } from './StoryLeadVisual';
import { describeCorroboration } from '@/lib/corroboration';
import { storyEvidence } from '@/lib/share';
import { relativeTime } from '@/lib/time';
import type { StoryDetailFull } from '@/lib/types';

/**
 * StoryMasthead — the verification verdict, above everything else.
 */

interface StoryMastheadProps {
  story: StoryDetailFull;
  outletNames: string[];
  brokenBy?: { name: string; at: string } | null;
  /** The lead outlet photograph in the cluster, credited to that outlet. */
  image?: { url: string; credit: string } | null;
  /** Ranked multi-newsroom photo candidates for cascade & visual comparison. */
  imageGallery?: StoryImageOption[];
  /** Optional forensic strip mounted directly under the actions (e.g. CorroborationTrajectoryStrip). */
  afterTelemetry?: ReactNode;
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

export default function StoryMasthead({
  story,
  outletNames,
  brokenBy,
  image,
  imageGallery,
  afterTelemetry,
}: StoryMastheadProps) {
  const outlets = story.independent_count;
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
    story.original_reporting_count ??
    (story.articles.length > 0 ? originalPublishers.size : outlets);
  const wireReprintCount =
    story.cascade?.collapsed_wire_count ??
    story.wire_reprints ??
    Math.max(outlets - originalCount, syndicatedArticles.length, 0);
  const showSyndication = wireReprintCount > 0;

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

  const fresh = freshnessMeta(story.freshness);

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

      {/* Editorial headline with clip-up RevealLine */}
      <h1 className="font-display text-balance text-[clamp(2rem,3.4vw+0.8rem,3.45rem)] leading-[1.03] tracking-[-0.02em] text-[var(--foreground)]">
        <RevealLine immediate>{story.title}</RevealLine>
      </h1>

      {/* Primary corroboration verdict strip */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
        <CorroborationMeter
          outlets={originalCount > 0 ? originalCount : outlets}
          size="lg"
          showLabel={false}
          className="shrink-0 pt-1"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <p className="text-[16px] leading-snug text-[var(--foreground)] sm:text-[17px]">
              {originalCount <= 1 && outlets >= 2
                ? `Single original desk (${outlets} outlets total after collapsing secondary or wire citations).`
                : describeCorroboration(originalCount > 0 ? originalCount : outlets).description(
                    originalCount > 0 ? originalCount : outlets
                  )}
            </p>
            {outletNames.length > 0 && (
              <SourceLogoStack
                sources={outletNames}
                totalCount={outlets}
                max={6}
                size="sm"
                ringClassName="ring-2 ring-[var(--background)]"
              />
            )}
          </div>

          <p className="font-data mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] leading-relaxed text-[var(--foreground-muted)]">
            {outletNames.length > 0 && (
              <span>
                {outletNames.slice(0, 5).join(' · ')}
                {outletNames.length > 5 && ` +${outletNames.length - 5} more`}
              </span>
            )}
            {brokenBy && (
              <span className="inline-flex items-center gap-1.5 text-[var(--foreground-subtle)]">
                {outletNames.length > 0 ? '— ' : ''}
                First reported by
                <SourceLogo name={brokenBy.name} size="xs" />
                <strong className="font-medium text-[var(--foreground-muted)]">
                  {brokenBy.name}
                </strong>
              </span>
            )}
            {showSyndication && (
              <span className="tabular-nums text-[var(--foreground-subtle)]">
                {'· '}
                {originalCount} original · {wireReprintCount} wire{' '}
                {wireReprintCount === 1 ? 'reprint' : 'reprints'} collapsed
              </span>
            )}
            <span className="tabular-nums text-[var(--foreground-subtle)]" suppressHydrationWarning>
              {'· '}
              {fresh.label} · Updated {relativeTime(new Date(story.last_updated_at))}
            </span>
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

      {/* Primary Dossier Action Row — calm, single-priority controls */}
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
        <div className="flex flex-wrap items-center gap-3">
          <DossierExport story={story} className="hidden sm:inline-flex" />
          <Link
            href={`/verify?q=${encodeURIComponent(story.title)}`}
            data-cursor="verify"
            className="text-[12.5px] font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
          >
            Verify claim
          </Link>
        </div>
      </div>

      {/* Corroboration trajectory rail mounted cleanly beneath actions */}
      {afterTelemetry && <div className="mt-4 border-t border-[var(--border)] pt-3">{afterTelemetry}</div>}

      {/* Calibrated Lead Visual — multi-newsroom photograph cascade OR darkroom dossier plate */}
      <StoryLeadVisual
        gallery={
          imageGallery && imageGallery.length > 0
            ? imageGallery
            : image
            ? [image]
            : []
        }
        category={story.categories?.[0]}
        outlets={outlets}
        methodologyVersion={story.methodology_version}
        regionSummary={regionSummary}
      />
    </header>
  );
}
