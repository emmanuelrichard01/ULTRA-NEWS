import type { Metadata } from 'next';
import Link from 'next/link';

import CitedText from '@/components/CitedText';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import CorroborationMeter from '@/components/CorroborationMeter';
import NewsImage from '@/components/NewsImage';
import {
  BriefingAudioProvider,
  BriefingAudioTrigger,
  BriefingChapterButton,
} from '@/components/BriefingAudioPlayer';
import {
  BriefingExportButtons,
  BriefingRegionBar,
} from '@/components/BriefingControls';
import BriefingVisualSummary from '@/components/BriefingVisualSummary';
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
      <div className="mx-auto max-w-2xl py-20 text-center">
        <p className="eyebrow mb-4 justify-center">The Briefing · {regionLabel}</p>
        <h1 className="text-display-xl font-display text-[var(--foreground)]">Nothing confirmed yet</h1>
        <p className="text-body-lg mx-auto mt-4 max-w-md text-[var(--foreground-muted)]">
          {validRegion === 'global'
            ? 'The Briefing only includes stories a second independent newsroom has filed on. Check The Wire for everything as it lands.'
            : `No stories reached two independent reporting outlets for the ${regionLabel} edition in the current window.`}
        </p>
        <BriefingRegionBar activeRegion={validRegion} />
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
      <div className="mx-auto max-w-5xl pb-24">
        {IS_INDEXABLE && <JsonLd data={structuredData} />}
        {/* ------------------------------------------------------ masthead */}
        <header className="border-b border-[var(--border)] pb-10 text-center">
          <p className="eyebrow mb-5 flex-wrap justify-center gap-y-1">
            <span className="whitespace-nowrap">The Briefing · {regionLabel}</span>
            <time
              dateTime={generated.toISOString()}
              className="whitespace-nowrap text-[var(--foreground-subtle)]"
              suppressHydrationWarning
            >
              {generated.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
            </time>
          </p>
          <h1 className="text-display-3xl font-display animate-fade-in-up text-balance text-[var(--foreground)]">
            Today, <span className="italic text-[var(--foreground-muted)]">confirmed.</span>
          </h1>
          <p className="text-body-lg mx-auto mt-5 max-w-xl text-[var(--foreground-muted)]">
            {briefing.items.length} stories at least two independent newsrooms have
            filed on in the last {briefing.window_hours} hours. Every line links to
            the story behind it.
          </p>
          <BriefingRegionBar activeRegion={validRegion} />
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <BriefingAudioTrigger />
            <ShareMenu
              path={validRegion === 'global' ? '/briefing' : `/briefing?region=${validRegion}`}
              title={`The Briefing (${regionLabel}) — today, confirmed`}
              evidence={`${briefing.items.length} stories confirmed by independent newsrooms`}
              cardPath="/briefing/opengraph-image"
              align="left"
            />
            <BriefingExportButtons briefing={briefing} />
            <span className="font-data text-[12px] text-[var(--foreground-subtle)]">
              {minutes} min read · {outlets} newsrooms
            </span>
          </div>
        </header>

        {/* Incomplete-source disclosure banner (Blueprint §12.4 gate #6) */}
        {health?.sources_incomplete && health.coverage_note && (
          <div
            role="status"
            className="mt-6 border-l-2 border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/[0.07] px-4 py-3 text-[12.5px] text-[var(--foreground-muted)]"
          >
            <span className="font-data mr-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-secondary)]">
              Coverage notice
            </span>
            {health.coverage_note}
          </div>
        )}

        {/* "What changed since previous briefing" strip (Blueprint §15) */}
        {diff?.has_previous &&
          ((diff.new_stories?.length ?? 0) > 0 ||
            (diff.escalated_stories?.length ?? 0) > 0 ||
            (diff.dropped_stories?.length ?? 0) > 0) && (
            <section
              aria-label="What changed since the previous briefing"
              className="mt-6 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 sm:px-5"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="eyebrow">What changed since the previous briefing</p>
                <div className="font-data flex flex-wrap items-center gap-2 text-[10.5px] tabular-nums">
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
                      className="font-data inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/8 px-3 py-1 text-[11px] text-[var(--foreground)] transition-colors hover:border-[var(--verified-teal)]"
                    >
                      <span className="shrink-0 font-semibold text-[var(--verified-teal)]">
                        + NEW
                      </span>
                      <span className="min-w-0 max-w-[200px] truncate sm:max-w-[250px]">
                        {s.title}
                      </span>
                    </Link>
                  </li>
                ))}
                {(diff.escalated_stories ?? []).slice(0, 3).map((s) => (
                  <li key={s.slug} className="max-w-full min-w-0">
                    <Link
                      href={`/story/${s.slug}`}
                      className="font-data inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/8 px-3 py-1 text-[11px] text-[var(--foreground)] transition-colors hover:border-[var(--signal-amber)]"
                    >
                      <span className="shrink-0 font-semibold tabular-nums text-[var(--signal-amber)]">
                        ▲ +{s.delta} {s.delta === 1 ? 'outlet' : 'outlets'}
                      </span>
                      <span className="min-w-0 max-w-[190px] truncate sm:max-w-[240px]">
                        {s.title}
                      </span>
                    </Link>
                  </li>
                ))}
                {(diff.dropped_stories ?? []).slice(0, 3).map((s) => (
                  <li key={s.slug} className="max-w-full min-w-0">
                    <Link
                      href={`/story/${s.slug}`}
                      className="font-data inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-sunken)] px-3 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                    >
                      <span className="shrink-0 font-semibold text-[var(--foreground-subtle)]">
                        − rotated out
                      </span>
                      <span className="min-w-0 max-w-[190px] truncate sm:max-w-[230px]">
                        {s.title}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

        {/* Editorial intelligence strip: originality, diversity & 1-N chapter index */}
        <BriefingVisualSummary briefing={briefing} />

        {/* ------------------------------------------------------ overview */}
        <section aria-label="Overview" className="mx-auto max-w-3xl border-b border-[var(--border)] py-12">
          <p className="font-display text-[clamp(1.5rem,2vw+0.9rem,2.1rem)] leading-[1.25] text-[var(--foreground)] first-letter:float-left first-letter:mr-3 first-letter:text-[4.2em] first-letter:leading-[0.8]">
            <CitedText text={briefing.overview} hrefFor={hrefFor} titleFor={titleFor} />
          </p>
          <p className="font-data mt-6 text-[11px] text-[var(--foreground-subtle)]">
            {briefing.synthesis_type === 'llm'
              ? `Synthesised by ${formatModelName(briefing.model)} from the stories below. Not human-edited. Check against the original reporting.`
              : 'Assembled directly from the stories below without a language model.'}{' '}
            Updated{' '}
            <span suppressHydrationWarning>{relativeTime(generated)}</span>
            {briefing.methodology_version ? ` · ${briefing.methodology_version}` : ''}.
          </p>
        </section>

        {/* ------------------------------------------------------ the stories */}
        <ol className="divide-y divide-[var(--border)]">
          {[lead, ...rest].map((item, idx) => (
            <li
              key={item.slug}
              id={`b-${item.n}`}
              className={`group relative grid scroll-mt-[calc(var(--header-h)+2rem)] gap-5 py-10 transition-colors duration-300 target:bg-[var(--accent)]/[0.04] data-[audio-active=true]:bg-[var(--accent)]/[0.045] data-[audio-active=true]:px-4 sm:gap-8 sm:data-[audio-active=true]:-mx-4 sm:data-[audio-active=true]:rounded-[14px] ${
                idx === 0 ? 'md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]' : 'sm:grid-cols-[4rem_minmax(0,1fr)_12rem]'
              }`}
            >
              {idx !== 0 && (
                <span className="rank-numeral hidden !text-[2.6rem] sm:block" aria-hidden="true">
                  {String(idx + 1).padStart(2, '0')}
                </span>
              )}

              {idx === 0 && (
                <div className="media-frame aspect-[16/10]">
                  <NewsImage src={item.image_url} alt="" priority fallbackSources={item.sources} className="absolute inset-0 h-full w-full object-cover object-[50%_22%]" />
                </div>
              )}

              <div className="min-w-0">
                <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  {idx === 0 && <span className="text-label text-[var(--wire-red)]">Lead</span>}
                  {item.categories[0] && (
                    <span className="text-label text-[var(--foreground-subtle)]">
                      {CATEGORY_MAP[item.categories[0]]?.displayName ?? item.categories[0]}
                    </span>
                  )}
                  <CorroborationMeter outlets={item.independent_count} size="sm" />
                  <BriefingChapterButton storyNumber={item.n} />
                </div>
                <h2 className={`font-display text-balance text-[var(--foreground)] ${idx === 0 ? 'text-display-lg' : 'text-display-md'}`}>
                  <Link href={`/story/${item.slug}`} className="headline-link after:absolute after:inset-0 after:content-['']">
                    {item.title}
                  </Link>
                </h2>
                {item.line && (
                  <p className="text-body-lg measure mt-3 text-[var(--foreground-muted)]">
                    <CitedText text={item.line} hrefFor={hrefFor} titleFor={titleFor} />
                  </p>
                )}
                <p className="mt-3 truncate text-[12px] text-[var(--foreground-subtle)]">
                  {item.sources.slice(0, 4).join(' · ')}
                  {item.independent_count > 4 && ` · +${item.independent_count - 4} more`}
                </p>
              </div>

              {idx !== 0 && (
                <div className="media-frame hidden aspect-[4/3] self-start sm:block">
                  <NewsImage src={item.image_url} alt="" fallbackSources={item.sources} showFallbackText={false} className="absolute inset-0 h-full w-full object-cover object-[50%_22%]" />
                </div>
              )}
            </li>
          ))}
        </ol>

        {/* ------------------------------------------------------ watch list */}
        {briefing.watch.length > 0 && (
          <section aria-labelledby="watch-heading" className="mt-8 grid gap-8 border-t-2 border-[var(--foreground)] bg-[var(--surface)] p-6 sm:p-8 md:grid-cols-[16rem_minmax(0,1fr)]">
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
          </section>
        )}

        <p className="mx-auto mt-12 max-w-2xl text-center text-[13px] leading-relaxed text-[var(--foreground-subtle)]">
          The Briefing counts agreement, not truth: a story many outlets carry can
          still be wrong. It includes only stories at least two independent
          newsrooms have filed on, ordered by how many.{' '}
          <Link href="/about" className="underline decoration-[var(--border-strong)] underline-offset-2 hover:text-[var(--foreground)]">
            How it works
          </Link>
        </p>
      </div>
    </BriefingAudioProvider>
  );
}
