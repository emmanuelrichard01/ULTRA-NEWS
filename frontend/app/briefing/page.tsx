import type { Metadata } from 'next';
import Link from 'next/link';

import CitedText from '@/components/CitedText';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import CorroborationMeter from '@/components/CorroborationMeter';
import NewsImage from '@/components/NewsImage';
import { SourceLogoStack } from '@/components/SourceLogo';
import {
  BriefingAudioDeck,
  BriefingAudioProvider,
  BriefingChapterButton,
} from '@/components/BriefingAudioPlayer';
import {
  BriefingExportButtons,
  BriefingRegionBar,
} from '@/components/BriefingControls';
import BriefingVisualSummary from '@/components/BriefingVisualSummary';
import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import { BRIEFING_REGIONS } from '@/lib/briefing-regions';
import ShareMenu from '@/components/ShareMenu';
import { RankedList } from '@/components/cards';
import { fetchBriefing } from '@/lib/api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';
import { formatModelName } from '@/lib/text';
import { relativeTime } from '@/lib/time';
import { CATEGORY_MAP, type BriefingItem, type StoryDetail } from '@/lib/types';
import { ArrowRight } from '@/components/icons';

export const metadata: Metadata = {
  title: 'The Briefing',
  description:
    'Today’s stories confirmed by at least two independent newsrooms, summarised in two minutes — every line cited.',
  alternates: { canonical: '/briefing' },
};

export const revalidate = 300;

function readingMinutes(texts: string[]): number {
  const words = texts.join(' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 230));
}

function asStory(item: BriefingItem): StoryDetail {
  return {
    id: item.n,
    title: item.title,
    slug: item.slug,
    summary: item.summary,
    first_seen_at: item.first_seen_at,
    last_updated_at: item.last_updated_at,
    source_count: item.independent_count,
    independent_count: item.independent_count,
    original_reporting_count: item.original_reporting_count,
    velocity_score: 0,
    status: 'developing',
    image_url: item.image_url,
    image_credit: item.image_credit,
    image_candidates: item.image_candidates,
    categories: item.categories,
    sources: item.sources,
    recent_outlets: item.recent_outlets,
  };
}

interface BriefingPageProps {
  searchParams?: Promise<{ region?: string; topic?: string }>;
}

export default async function BriefingPage({ searchParams }: BriefingPageProps) {
  const resolved = searchParams ? await searchParams : {};
  const rawRegion = (resolved.region || 'global').toLowerCase();
  const validRegion = BRIEFING_REGIONS.some((r) => r.id === rawRegion) ? rawRegion : 'global';
  const regionLabel = BRIEFING_REGIONS.find((r) => r.id === validRegion)?.label ?? 'Global';

  const briefing = await fetchBriefing({
    region: validRegion,
    topic: resolved.topic || undefined,
  });

  if (!briefing || briefing.items.length === 0) {
    return (
      <div className="svh-stage mx-auto flex max-w-2xl flex-col items-center justify-center py-16 text-center">
        <p className="eyebrow mb-4 justify-center">The Briefing · {regionLabel}</p>
        <h1 className="text-display-xl font-display text-[var(--foreground)]">
          <RevealLine immediate>Nothing confirmed yet</RevealLine>
        </h1>
        <p className="text-body-lg mx-auto mt-4 max-w-md text-[var(--foreground-muted)]">
          {validRegion === 'global'
            ? 'The Briefing only includes stories a second independent newsroom has filed on. Check The Wire for everything as it lands.'
            : `No stories reached two independent reporting outlets for the ${regionLabel} edition in the current window.`}
        </p>
        <BriefingRegionBar activeRegion={validRegion} align="center" className="mt-6" />
        <Link href="/" className="pill pill-solid group mt-8">
          Go to The Wire <ArrowRight className="nudge-arrow" />
        </Link>
      </div>
    );
  }

  const bySlugN = new Map(briefing.items.map((item) => [item.n, item]));
  const hrefFor = (n: number) => (bySlugN.has(n) ? `#b-${n}` : null);
  const titleFor = (n: number) => bySlugN.get(n)?.title;
  const strip = (t: string) =>
    t.replace(/[\[\u3010\uff3b]\s*\d+(?:\s*,\s*\d+)*\s*[\]\u3011\uff3d]/g, '').replace(/\*\*/g, '');

  const generated = new Date(briefing.generated_at);
  const minutes = readingMinutes([briefing.overview, ...briefing.items.map((i) => i.line ?? '')]);
  const listenText = [
    `The Briefing. ${strip(briefing.overview)}`,
    ...briefing.items.map((i, idx) =>
      i.spoken ? strip(i.spoken) : `Story ${idx + 1}. ${i.title}. ${strip(i.line ?? '')}`
    ),
  ].join(' ');
  const outlets = new Set(briefing.items.flatMap((i) => i.sources)).size;
  const [lead, ...rest] = briefing.items;
  const diff = briefing.changes_since_previous;
  const health = briefing.coverage_health;
  const hasDiffChanges = Boolean(
    diff?.has_previous &&
      ((diff.new_stories?.length ?? 0) > 0 ||
        (diff.escalated_stories?.length ?? 0) > 0 ||
        (diff.dropped_stories?.length ?? 0) > 0)
  );

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': absoluteUrl('/briefing#page'),
        url: absoluteUrl('/briefing'),
        name: 'The Briefing — today, confirmed',
        description: strip(briefing.overview),
        dateModified: briefing.generated_at,
        isPartOf: { '@id': absoluteUrl('/#website') },
        mainEntity: {
          '@type': 'ItemList',
          itemListOrder: 'https://schema.org/ItemListOrderDescending',
          numberOfItems: briefing.items.length,
          itemListElement: briefing.items.map((item) => ({
            '@type': 'ListItem',
            position: item.n,
            url: absoluteUrl(`/story/${item.slug}`),
            name: item.title,
          })),
        },
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['The Briefing', '/briefing'],
      ]),
    ],
  };

  return (
    <BriefingAudioProvider initialAudio={briefing.audio ?? null} fallbackText={listenText}>
      <div className="mx-auto max-w-6xl pb-24">
        {IS_INDEXABLE && <JsonLd data={structuredData} />}

        {/* ========================================= Opening svh Broadcast Stage */}
        <div className="svh-stage flex flex-col">
          {/* Asymmetric Executive Top Row: dateline + region lens + headline + actions */}
          <header className="border-b border-[var(--border)] pb-5">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="eyebrow">The Briefing · {regionLabel}</p>
                <time
                  dateTime={generated.toISOString()}
                  className="font-data whitespace-nowrap text-[11px] text-[var(--foreground-subtle)]"
                  suppressHydrationWarning
                >
                  {generated.toLocaleDateString('en-GB', {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                  })}
                </time>
                <span className="font-data hidden text-[11px] tabular-nums text-[var(--foreground-subtle)] sm:inline">
                  · {minutes} min · {outlets} newsrooms
                </span>
              </div>

              <BriefingRegionBar activeRegion={validRegion} />
            </div>

            <div className="mt-4 flex flex-col gap-3.5 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0">
                <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
                  <RevealLine immediate>
                    Today, <span className="italic text-[var(--foreground-muted)]">confirmed.</span>
                  </RevealLine>
                </h1>
                <p className="text-body-md mt-2 max-w-2xl text-[var(--foreground-muted)]">
                  {briefing.items.length} stories confirmed by at least two independent newsrooms
                  in the last {briefing.window_hours} hours — every line cited.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
                <ShareMenu
                  path={validRegion === 'global' ? '/briefing' : `/briefing?region=${validRegion}`}
                  title={`The Briefing (${regionLabel}) — today, confirmed`}
                  evidence={`${briefing.items.length} stories confirmed by independent newsrooms`}
                  cardPath="/briefing/opengraph-image"
                  variant="compact"
                  align="right"
                />
                <BriefingExportButtons briefing={briefing} />
              </div>
            </div>
          </header>

          {/* Incomplete-source disclosure banner (Blueprint §12.4 gate #6) */}
          {health?.sources_incomplete && health.coverage_note && (
            <div
              role="status"
              className="mt-4 border-l-2 border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/[0.07] px-4 py-2.5 text-[12.5px] text-[var(--foreground-muted)]"
            >
              <span className="font-data mr-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-secondary)]">
                Coverage notice
              </span>
              {health.coverage_note}
            </div>
          )}

          {/* Immediately above the fold: Liquid Glass Studio Audio Deck + 2-Min Overview | Lead #01 */}
          <div className="mt-6 grid flex-1 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.08fr)] lg:items-start lg:gap-8">
            {/* Left column: Studio Broadcast Audio Deck + 2-Minute Executive Overview */}
            <div className="min-w-0 space-y-6">
              <Reveal immediate>
                <BriefingAudioDeck storyCount={briefing.items.length} />
              </Reveal>

              <Reveal immediate delayMs={55} as="section" className="border-t border-[var(--border)] pt-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="eyebrow">2-Minute Overview</p>
                  <span
                    className="font-data text-[11px] text-[var(--foreground-subtle)]"
                    suppressHydrationWarning
                  >
                    Updated {relativeTime(generated)}
                  </span>
                </div>
                <p className="font-display mt-3 text-[clamp(1.28rem,1.45vw+0.78rem,1.68rem)] leading-[1.3] text-[var(--foreground)] first-letter:float-left first-letter:mr-2.5 first-letter:text-[3.4em] first-letter:leading-[0.82]">
                  <CitedText text={briefing.overview} hrefFor={hrefFor} titleFor={titleFor} />
                </p>
                <p className="font-data mt-4 text-[11px] leading-relaxed text-[var(--foreground-subtle)]">
                  {briefing.synthesis_type === 'llm'
                    ? `Synthesised by ${formatModelName(briefing.model)} from the dispatches below. Check original reporting.`
                    : 'Assembled directly from the dispatches below without a language model.'}
                  {briefing.methodology_version ? ` · ${briefing.methodology_version}` : ''}
                </p>
              </Reveal>
            </div>

            {/* Right column: Lead Dispatch #01 inside the opening viewport */}
            <Reveal immediate delayMs={75} as="article" className="min-w-0">
              <div
                id={`b-${lead.n}`}
                className="scroll-mt-[calc(var(--header-h)+2rem)] rounded-[var(--radius-card)] transition-[box-shadow,background-color] duration-300 ease-[var(--ease-out)] target:ring-2 target:ring-[var(--accent)]/40 data-[audio-active=true]:ring-2 data-[audio-active=true]:ring-[var(--accent)]/60"
              >
                <EditorialCard
                  cursor="read"
                  tone="elevated"
                  surfaceClassName="overflow-hidden"
                >
                  <div className="media-frame aspect-[16/10]">
                    <NewsImage
                      src={lead.image_url}
                      fallbackUrls={lead.image_candidates}
                      alt=""
                      priority
                      category={lead.categories[0]}
                      fallbackSources={lead.sources}
                      className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
                    />
                  </div>

                  <div className="p-5 sm:p-6">
                    <div className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="rank-numeral !text-[1.45rem]" aria-hidden="true">
                        01
                      </span>
                      <span className="text-label text-[var(--wire-red)]">Lead dispatch</span>
                      {lead.categories[0] && (
                        <span className="text-label text-[var(--foreground-subtle)]">
                          {CATEGORY_MAP[lead.categories[0]]?.displayName ?? lead.categories[0]}
                        </span>
                      )}
                      <CorroborationMeter outlets={lead.independent_count} size="sm" />
                      <BriefingChapterButton storyNumber={lead.n} />
                    </div>

                    <h2 className="font-display text-display-lg text-balance text-[var(--foreground)]">
                      <Link
                        href={`/story/${lead.slug}`}
                        className="headline-link after:absolute after:inset-0 after:content-['']"
                      >
                        {lead.title}
                      </Link>
                    </h2>

                    {lead.line && (
                      <p className="text-body-md mt-2.5 text-[var(--foreground-muted)]">
                        <CitedText text={lead.line} hrefFor={hrefFor} titleFor={titleFor} />
                      </p>
                    )}

                    <div className="mt-3.5 flex min-w-0 items-center gap-2">
                      {lead.sources.length > 0 && (
                        <SourceLogoStack
                          sources={lead.sources}
                          totalCount={lead.independent_count}
                          max={4}
                          size="xs"
                          showOverflow={false}
                        />
                      )}
                      <p className="font-data min-w-0 truncate text-[11.5px] text-[var(--foreground-subtle)]">
                        {lead.sources.slice(0, 4).join(' · ')}
                        {lead.independent_count > 4 && ` · +${lead.independent_count - 4} more`}
                      </p>
                    </div>
                  </div>
                </EditorialCard>
              </div>
            </Reveal>
          </div>
        </div>

        {/* ========================================= Below the fold: Dispatches 02..N */}
        {rest.length > 0 && (
          <section aria-labelledby="dispatches-heading" className="mt-12 border-t border-[var(--border)] pt-8">
            <div className="section-rule mb-6">
              <h2 id="dispatches-heading" className="eyebrow">
                Confirmed dispatches · 02–{String(briefing.items.length).padStart(2, '0')}
              </h2>
            </div>

            <ol className="space-y-3.5">
              {rest.map((item, idx) => {
                const dispatchNum = String(idx + 2).padStart(2, '0');
                return (
                  <li
                    key={item.slug}
                    id={`b-${item.n}`}
                    className="scroll-mt-[calc(var(--header-h)+2rem)] rounded-[var(--radius-card)] transition-[box-shadow,background-color] duration-300 ease-[var(--ease-out)] target:ring-2 target:ring-[var(--accent)]/40 data-[audio-active=true]:ring-2 data-[audio-active=true]:ring-[var(--accent)]/60"
                  >
                    <Reveal index={idx % 6}>
                      <EditorialCard
                        cursor="read"
                        tone="elevated"
                        surfaceClassName="p-4 sm:p-6"
                      >
                        <div className="grid gap-4 sm:grid-cols-[3.25rem_minmax(0,1fr)_12rem] sm:gap-6">
                          <span
                            className="rank-numeral hidden !text-[2.45rem] sm:block"
                            aria-hidden="true"
                          >
                            {dispatchNum}
                          </span>

                          <div className="min-w-0">
                            <div className="mb-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                              <span
                                className="rank-numeral !text-[1.25rem] sm:hidden"
                                aria-hidden="true"
                              >
                                {dispatchNum}
                              </span>
                              {item.categories[0] && (
                                <span className="text-label text-[var(--foreground-subtle)]">
                                  {CATEGORY_MAP[item.categories[0]]?.displayName ?? item.categories[0]}
                                </span>
                              )}
                              <CorroborationMeter outlets={item.independent_count} size="sm" />
                              <BriefingChapterButton storyNumber={item.n} />
                            </div>

                            <h3 className="font-display text-display-md text-balance text-[var(--foreground)]">
                              <Link
                                href={`/story/${item.slug}`}
                                className="headline-link after:absolute after:inset-0 after:content-['']"
                              >
                                {item.title}
                              </Link>
                            </h3>

                            {item.line && (
                              <p className="text-body-md measure mt-2.5 text-[var(--foreground-muted)]">
                                <CitedText text={item.line} hrefFor={hrefFor} titleFor={titleFor} />
                              </p>
                            )}

                            <div className="mt-3 flex min-w-0 items-center gap-2">
                              {item.sources.length > 0 && (
                                <SourceLogoStack
                                  sources={item.sources}
                                  totalCount={item.independent_count}
                                  max={4}
                                  size="xs"
                                  showOverflow={false}
                                />
                              )}
                              <p className="font-data min-w-0 truncate text-[11.5px] text-[var(--foreground-subtle)]">
                                {item.sources.slice(0, 4).join(' · ')}
                                {item.independent_count > 4 &&
                                  ` · +${item.independent_count - 4} more`}
                              </p>
                            </div>
                          </div>

                          <div className="media-frame hidden aspect-[4/3] self-start sm:block">
                            <NewsImage
                              src={item.image_url}
                              fallbackUrls={item.image_candidates}
                              alt=""
                              category={item.categories[0]}
                              fallbackSources={item.sources}
                              variant="compact"
                              showFallbackText={false}
                              className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
                            />
                          </div>
                        </div>
                      </EditorialCard>
                    </Reveal>
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {/* "What changed since previous briefing" delta strip (Blueprint §15) */}
        {hasDiffChanges && diff && (
          <Reveal as="section" className="mt-10">
            <div
              aria-label="What changed since the previous briefing"
              className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]/65 px-4 py-4 sm:px-6 sm:py-5"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="eyebrow">What changed since previous briefing</p>
                <div className="font-data flex flex-wrap items-center gap-1.5 text-[10.5px] tabular-nums">
                  {(diff.new_stories?.length ?? 0) > 0 && (
                    <span className="rounded-full border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 px-2 py-0.5 font-semibold text-[var(--verified-teal)]">
                      + {diff.new_stories.length} new
                    </span>
                  )}
                  {(diff.escalated_stories?.length ?? 0) > 0 && (
                    <span className="rounded-full border border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/10 px-2 py-0.5 font-semibold text-[var(--signal-amber)]">
                      ▲ {diff.escalated_stories.length} escalated
                    </span>
                  )}
                  {(diff.dropped_stories?.length ?? 0) > 0 && (
                    <span className="rounded-full border border-[var(--border-strong)] bg-[var(--surface-sunken)] px-2 py-0.5 text-[var(--foreground-subtle)]">
                      − {diff.dropped_stories.length} rotated out
                    </span>
                  )}
                </div>
              </div>
              <p className="text-body-sm text-[var(--foreground-muted)]">{diff.summary}</p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {(diff.new_stories ?? []).slice(0, 3).map((s) => (
                  <li key={s.slug} className="max-w-full min-w-0">
                    <Link
                      href={`/story/${s.slug}`}
                      data-cursor="read"
                      className="font-data inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/8 px-3 py-1 text-[11px] text-[var(--foreground)] transition-colors duration-[160ms] ease-[var(--ease-out)] hover:border-[var(--verified-teal)]"
                    >
                      <span className="shrink-0 font-semibold text-[var(--verified-teal)]">
                        + NEW
                      </span>
                      <span className="min-w-0 max-w-[190px] truncate sm:max-w-[250px]">
                        {s.title}
                      </span>
                    </Link>
                  </li>
                ))}
                {(diff.escalated_stories ?? []).slice(0, 3).map((s) => (
                  <li key={s.slug} className="max-w-full min-w-0">
                    <Link
                      href={`/story/${s.slug}`}
                      data-cursor="read"
                      className="font-data inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/8 px-3 py-1 text-[11px] text-[var(--foreground)] transition-colors duration-[160ms] ease-[var(--ease-out)] hover:border-[var(--signal-amber)]"
                    >
                      <span className="shrink-0 font-semibold tabular-nums text-[var(--signal-amber)]">
                        ▲ +{s.delta} {s.delta === 1 ? 'outlet' : 'outlets'}
                      </span>
                      <span className="min-w-0 max-w-[180px] truncate sm:max-w-[240px]">
                        {s.title}
                      </span>
                    </Link>
                  </li>
                ))}
                {(diff.dropped_stories ?? []).slice(0, 3).map((s) => (
                  <li key={s.slug} className="max-w-full min-w-0">
                    <Link
                      href={`/story/${s.slug}`}
                      data-cursor="read"
                      className="font-data inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-sunken)] px-3 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors duration-[160ms] ease-[var(--ease-out)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                    >
                      <span className="shrink-0 font-semibold text-[var(--foreground-subtle)]">
                        − rotated out
                      </span>
                      <span className="min-w-0 max-w-[180px] truncate sm:max-w-[230px]">
                        {s.title}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        )}

        {/* Editorial intelligence ledger: beat & corroboration breakdown + chapter index */}
        <BriefingVisualSummary briefing={briefing} />

        {/* Watch list */}
        {briefing.watch.length > 0 && (
          <Reveal as="section" className="mt-10">
            <div
              aria-labelledby="watch-heading"
              className="grid gap-8 border-t-2 border-[var(--foreground)] bg-[var(--surface)]/75 p-6 sm:p-8 md:grid-cols-[16rem_minmax(0,1fr)]"
            >
              <div>
                <p className="eyebrow mb-3">
                  <span className="live-dot" aria-hidden="true" />
                  What to watch
                </p>
                <h2 id="watch-heading" className="text-display-md font-display text-[var(--foreground)]">
                  Gaining outlets right now
                </h2>
                <p className="text-body-sm mt-2 text-[var(--foreground-muted)]">
                  Not yet in the briefing. Ranked by independent newsrooms that
                  joined in the last 12 hours.
                </p>
              </div>
              <RankedList stories={briefing.watch.map(asStory)} metric="momentum" limit={3} />
            </div>
          </Reveal>
        )}

        <p className="mx-auto mt-12 max-w-2xl text-center text-[13px] leading-relaxed text-[var(--foreground-subtle)]">
          The Briefing counts agreement, not truth: a story many outlets carry can
          still be wrong. It includes only stories at least two independent
          newsrooms have filed on, ordered by how many.{' '}
          <Link
            href="/about"
            className="underline decoration-[var(--border-strong)] underline-offset-2 transition-colors hover:text-[var(--foreground)]"
          >
            How it works
          </Link>
        </p>
      </div>
    </BriefingAudioProvider>
  );
}

