import type { ReactNode } from 'react';
import Link from 'next/link';

import CorroborationMeter from '@/components/CorroborationMeter';
import CategoryPill from '@/components/CategoryPill';
import VideoBadge from '@/components/VideoBadge';
import { RevealLine } from '@/components/EditorialMotion';
import ShareMenu from '@/components/ShareMenu';
import SourceLogo, { SourceLogoStack } from '@/components/SourceLogo';
import AskAboutStory from './AskAboutStory';
import DossierExport from './DossierExport';
import { EpistemicGauge } from './EpistemicGauge';
import { StoryAudioTrigger } from './StoryAudioPlayer';
import StoryLeadVisual, { type StoryImageOption } from './StoryLeadVisual';
import { VerificationReceiptTrigger } from './VerificationReceiptModal';
import { describeCorroboration } from '@/lib/corroboration';
import { storyEvidence } from '@/lib/share';
import { relativeTime } from '@/lib/time';
import type { StoryDetailFull } from '@/lib/types';

/**
 * StoryMasthead — the verification verdict, above everything else.
 *
 * Sculpted to fit cleanly inside the opening `svh` viewport on 1280×800 and
 * mobile: breadcrumb, corroboration verdict, RevealLine headline, primary
 * dossier actions (Listen to brief, Ask, Share, Proof receipt, .md, Export),
 * compact telemetry hairline (Subjective Logic EpistemicGauge, original vs wire
 * reporting mix, geographic reach, freshness), trajectory strip, and a
 * calibrated lead visual (or darkroom corroboration plate).
 */

interface StoryMastheadProps {
  story: StoryDetailFull;
  outletNames: string[];
  brokenBy?: { name: string; at: string } | null;
  /** The lead outlet photograph in the cluster, credited to that outlet. */
  image?: { url: string; credit: string } | null;
  /** Ranked multi-newsroom photo candidates for cascade & visual comparison. */
  imageGallery?: StoryImageOption[];
  /** Optional forensic strip mounted directly under the telemetry ledger (e.g. CorroborationTrajectoryStrip). */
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

function strengthFallbackLabel(level?: string): string {
  switch (level) {
    case 'high':
      return 'High corroboration';
    case 'moderate':
      return 'Moderate support';
    case 'limited':
      return 'Limited support';
    default:
      return 'Developing';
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

  const fallbackStrength = strengthFallbackLabel(story.evidence_strength);
  const fresh = freshnessMeta(story.freshness);
  const origDenominator = Math.max(originalCount + wireReprintCount, 1);
  const origPct = Math.round((originalCount / origDenominator) * 100);
  const wirePct = Math.max(0, 100 - origPct);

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
            {showSyndication ? (
              <span className="tabular-nums text-[var(--foreground-subtle)]">
                {'· '}
                {originalCount} original · {wireReprintCount} wire{' '}
                {wireReprintCount === 1 ? 'reprint' : 'reprints'} collapsed
              </span>
            ) : (
              outlets >= 2 && (
                <span className="tabular-nums text-[var(--foreground-subtle)]">
                  {'· '}
                  {originalCount} original {originalCount === 1 ? 'origin' : 'origins'} · 0 wire reprints
                </span>
              )
            )}
            {story.source_count > outlets && (
              <span className="tabular-nums text-[var(--foreground-subtle)]">
                {'· '}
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

      {/* Primary Dossier Action Row: Listen, Ask, Share, Cryptographic Proof, .md, Export */}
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
          <VerificationReceiptTrigger
            receipt={story.verification_receipt}
            slug={story.slug}
            title={story.title}
            compact
          />
          <a
            href={`/story/${story.slug}.md`}
            title={`Open citation-ready Markdown dossier (/story/${story.slug}.md)`}
            aria-label="Open Markdown dossier"
            className="font-data inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface-elevated)]/70 px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--foreground-muted)] transition-[color,border-color] duration-150 hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
          >
            .md
          </a>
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
            {story.epistemic ? 'Epistemic belief' : 'Evidence strength'}
          </dt>
          <dd className="mt-1.5">
            {story.epistemic ? (
              <EpistemicGauge
                opinion={story.epistemic}
                variant="compact"
                className="w-full max-w-[11rem]"
              />
            ) : (
              <div>
                <span className="font-data block text-[12.5px] font-semibold text-[var(--foreground)]">
                  {fallbackStrength}
                </span>
                <span className="font-data block text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                  {originalCount} independent {originalCount === 1 ? 'origin' : 'origins'}
                </span>
              </div>
            )}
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
                {wireReprintCount > 0 ? ` · ${wireReprintCount} wire` : ' · 0 wire'}
              </span>
              <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                {origPct}%
              </span>
            </div>
            <div
              className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-[1px] bg-[var(--surface-sunken)]"
              role="img"
              aria-label={`${originalCount} original reporting origins (${origPct}%), ${wireReprintCount} wire reprints (${wirePct}%)`}
            >
              <div
                style={{ width: `${origPct}%`, backgroundColor: 'var(--verified-teal)' }}
                className="h-full"
              />
              {wireReprintCount > 0 && (
                <div
                  style={{ width: `${wirePct}%`, backgroundColor: 'var(--signal-amber)' }}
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

      {/* Corroboration trajectory rail mounted directly under telemetry */}
      {afterTelemetry && <div className="mt-3">{afterTelemetry}</div>}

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
