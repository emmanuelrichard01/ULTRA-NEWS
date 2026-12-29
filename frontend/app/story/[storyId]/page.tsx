import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Reveal } from '@/components/EditorialMotion';
import StoryMasthead from '@/components/story/StoryMasthead';
import StoryScrollProgress from '@/components/story/StoryScrollProgress';
import EvidenceConstellation from '@/components/story/EvidenceConstellation';
import CorroborationTimeline from '@/components/story/CorroborationTimeline';
import CoverageCadence from '@/components/story/CoverageCadence';
import FramingMatrix from '@/components/story/FramingMatrix';
import SourceLedger from '@/components/story/SourceLedger';
import ClaimLedger from '@/components/story/ClaimLedger';
import NewsroomComparison from '@/components/story/NewsroomComparison';
import CorrectionHistory from '@/components/story/CorrectionHistory';
import { StoryAudioProvider } from '@/components/story/StoryAudioPlayer';
import IntelligenceBrief from '@/components/IntelligenceBrief';
import StickyStoryNav from '@/components/StickyStoryNav';
import StoryRail, { type RailSection } from '@/components/story/StoryRail';
import StoryGlanceMobile from '@/components/story/StoryGlanceMobile';
import { StorylineBanner } from '@/components/story/StorylineBanner';
import { KeyFacts, StoryUnfolding } from '@/components/story/BriefSections';
import { groupByOutlet } from '@/lib/outlets';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import { cleanExcerpt } from '@/lib/text';
import { StoryTile } from '@/components/cards';
import { fetchStory, fetchRelatedStories, fetchStories } from '@/lib/api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';
import { CATEGORY_MAP, type StoryDetail, type StoryDetailFull } from '@/lib/types';

/**
 * Story dossier page.
 *
 * Designed for distracted, stressed, or rushed readers arriving with one
 * question — "can I trust this yet, and what's the core truth in 10 seconds?"
 *
 * Opening `svh` stage (`StoryMasthead`): verdict, headline, audio brief, actions.
 * Followed by 5 calm, scannable deep-evidence chapters:
 *   01  The Brief (IntelligenceBrief, KeyFacts, StoryUnfolding)
 *   02  Claims & Evidence Graph (ClaimLedger, EvidenceConstellation)
 *   03  Reporting Timeline & Cadence (CorroborationTimeline, CoverageCadence)
 *   04  How Newsrooms Framed It (NewsroomComparison, FramingMatrix)
 *   05  Source Ledger, Corrections & Related Coverage
 */

interface StoryPageProps {
  params: Promise<{ storyId: string }>;
}

export async function generateMetadata({ params }: StoryPageProps): Promise<Metadata> {
  const { storyId } = await params;
  const story = await fetchStory(storyId);
  if (!story) return { title: 'Story not found', robots: { index: false } };

  const outlets = story.independent_count;
  const names = [...new Set((story.articles ?? []).map((a) => a.source.name))];
  const body = cleanExcerpt(story.ai_summary?.consensus_lead || story.summary || '', story.title);

  const evidence =
    outlets >= 2
      ? `Corroborated by ${outlets} independent outlets${names.length ? `, including ${names.slice(0, 2).join(' and ')}` : ''}.`
      : `Reported by ${names[0] ?? 'one outlet'}; not yet independently confirmed.`;
  const description = truncate(`${evidence} ${body}`.trim(), 160);
  const categories = story.categories ?? [];

  return {
    title: story.title,
    description,
    keywords: [...categories, ...names.slice(0, 6), 'corroborated news'],
    alternates: { canonical: `/story/${storyId}` },
    openGraph: {
      title: story.title,
      description,
      type: 'article',
      url: absoluteUrl(`/story/${storyId}`),
      publishedTime: story.first_seen_at,
      modifiedTime: story.last_updated_at,
      section: categories[0] ? CATEGORY_MAP[categories[0]]?.displayName ?? categories[0] : 'News',
      tags: categories,
    },
    twitter: { card: 'summary_large_image', title: story.title, description },
  };
}

/** Cut at a word boundary with an ellipsis, never mid-word. */
function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1).replace(/\s+\S*$/, '').replace(/[,;:.]$/, '') + '…';
}

function storyStructuredData(story: StoryDetailFull, storyId: string) {
  const url = absoluteUrl(`/story/${storyId}`);
  const category = story.categories?.[0];
  const articles = (story.articles ?? []).slice(0, 20);

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${url}#page`,
        url,
        name: story.title,
        description: story.ai_summary?.consensus_lead || story.summary,
        datePublished: story.first_seen_at,
        dateModified: story.last_updated_at,
        inLanguage: 'en',
        isPartOf: { '@id': absoluteUrl('/#website') },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        about: (story.categories ?? []).map((c) => ({ '@type': 'Thing', name: CATEGORY_MAP[c]?.displayName ?? c })),
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: articles.length,
          itemListOrder: 'https://schema.org/ItemListOrderAscending',
          itemListElement: articles.map((article, i) => ({
            '@type': 'ListItem',
            position: i + 1,
            item: {
              '@type': 'NewsArticle',
              headline: article.title,
              url: article.url,
              datePublished: article.published_date,
              publisher: { '@type': 'Organization', name: article.source.name },
            },
          })),
        },
      },
      {
        ...breadcrumbList([
          ['The Wire', '/'],
          ...(category ? ([[CATEGORY_MAP[category]?.displayName ?? category, `/${category}`]] as [string, string][]) : []),
          [story.title, `/story/${storyId}`],
        ]),
        '@id': `${url}#breadcrumb`,
      },
    ],
  };
}

function ChapterHeading({
  number,
  label,
  id,
}: {
  number: string;
  label: string;
  id: string;
}) {
  return (
    <div
      id={id}
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t-2 border-[var(--foreground)] pt-3"
    >
      <div className="flex items-center gap-2.5">
        <span className="font-data text-[11px] font-semibold tabular-nums text-[var(--accent)]">
          {number}
        </span>
        <span className="font-data text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--foreground-muted)]">
          {label}
        </span>
      </div>
    </div>
  );
}

function RelatedStories({ stories }: { stories: StoryDetail[] }) {
  if (stories.length === 0) return null;

  return (
    <section
      aria-labelledby="related-heading"
      className="border-t border-[var(--border)] pt-9 pb-2"
    >
      <h2 id="related-heading" className="text-display-lg font-display mb-6 text-[var(--foreground)]">
        Related coverage
      </h2>
      <div className="grid gap-5 sm:grid-cols-2">
        {stories.slice(0, 4).map((story) => (
          <StoryTile key={story.slug} story={story} showExcerpt={false} />
        ))}
      </div>
    </section>
  );
}

export const revalidate = 300;

export async function generateStaticParams() {
  try {
    const [wire, record] = await Promise.all([
      fetchStories({ limit: 40 }),
      fetchStories({ limit: 20, sort: 'significance' }),
    ]);
    const slugs = new Set(
      [...wire.items, ...record.items].map((s) => s.slug).filter(Boolean)
    );
    return [...slugs].map((storyId) => ({ storyId }));
  } catch {
    return [];
  }
}

export default async function StoryPage({ params }: StoryPageProps) {
  const { storyId } = await params;

  const [story, related] = await Promise.all([
    fetchStory(storyId),
    fetchRelatedStories(storyId),
  ]);

  if (!story) notFound();

  const articles = story.articles ?? [];
  const chronological = [...articles].sort(
    (a, b) => new Date(a.published_date).getTime() - new Date(b.published_date).getTime()
  );

  const outletNames = [...new Set(chronological.map((a) => a.source.name))];
  const first = chronological[0];
  const brokenBy = first ? { name: first.source.name, at: first.published_date } : null;
  const imageGallery =
    story.image_gallery && story.image_gallery.length > 0
      ? story.image_gallery
      : chronological
          .filter((a) => Boolean(a.image_url))
          .map((a) => ({ url: a.image_url as string, credit: a.source.name }));
  const image = imageGallery[0] ?? null;

  const brief = story.ai_summary;
  const keyFacts = brief?.key_facts ?? [];
  const unfolding = brief?.timeline ?? [];
  const outletGroups = groupByOutlet(articles);

  const claims = story.claims ?? [];
  const comparison = story.newsroom_comparison ?? null;
  const dualEventTimeline = story.dual_timeline?.event_timeline ?? unfolding;

  const showConstellation = outletGroups.length >= 2 || claims.length > 0;
  const showComparison = Boolean(comparison && (comparison.newsrooms.length + comparison.primary_sources.length) >= 2);
  const showChapter02 = claims.length > 0 || showConstellation;
  const showChapter04 = showComparison || outletGroups.length >= 2;

  // Ordered strictly to match the 5 visual chapters on screen.
  const sections: RailSection[] = [
    { id: 'brief', label: brief?.synthesis_type === 'llm' ? 'The Brief' : 'Lead reporting', chapter: '01' },
    ...(keyFacts.length > 0 ? [{ id: 'facts', label: 'Key facts' }] : []),
    ...(unfolding.length >= 2 ? [{ id: 'unfolding', label: 'How it unfolded' }] : []),
    ...(showChapter02
      ? [
          ...(claims.length > 0 ? [{ id: 'claims', label: 'Claim ledger', chapter: '02' }] : []),
          ...(showConstellation
            ? [{ id: 'constellation', label: 'Evidence graph', ...(claims.length === 0 ? { chapter: '02' } : {}) }]
            : []),
        ]
      : []),
    { id: 'corroboration', label: 'Corroboration timeline', chapter: '03' },
    ...(outletGroups.length >= 2 ? [{ id: 'cadence', label: 'Pickup pattern' }] : []),
    ...(showChapter04
      ? [
          ...(showComparison ? [{ id: 'comparison', label: 'Newsroom comparison', chapter: '04' }] : []),
          ...(outletGroups.length >= 2
            ? [{ id: 'framing', label: 'Headline framing', ...(!showComparison ? { chapter: '04' } : {}) }]
            : []),
        ]
      : []),
    { id: 'sources', label: 'Every source', chapter: '05' },
    { id: 'methodology', label: story.corrections?.length ? 'Corrections & method' : 'Methodology' },
    ...(related.length > 0 ? [{ id: 'related', label: 'Related coverage' }] : []),
  ];

  const listenText = [
    story.title + '.',
    brief?.consensus_lead || story.summary || '',
    keyFacts.length > 0 ? 'Key facts. ' + keyFacts.map((f) => f.fact).join(' ') : '',
    brief?.discrepancies?.length ? 'Where outlets disagree. ' + brief.discrepancies.join(' ') : '',
    brief?.open_questions?.length ? 'Still unanswered. ' + brief.open_questions.join(' ') : '',
    `This story is covered by ${story.independent_count} independent ${story.independent_count === 1 ? 'outlet' : 'outlets'}.`,
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/[\[\u3010\uff3b]\s*\d+\s*[\]\u3011\uff3d]/g, '');

  return (
    <StoryAudioProvider
      slug={story.slug}
      storyTitle={story.title}
      initialAudio={story.audio ?? story.ai_summary?.audio ?? null}
      initialSegments={story.spoken_segments ?? []}
      fallbackText={listenText}
    >
      <StoryScrollProgress />
      <div className="mx-auto max-w-6xl pb-24">
        {IS_INDEXABLE && (
          <JsonLd data={storyStructuredData(story, storyId)} />
        )}
        <StickyStoryNav title={story.title} sourceCount={story.independent_count} slug={story.slug} />

        <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_17.5rem] xl:gap-16">
          <article className="min-w-0 max-w-3xl">
            <StoryMasthead
              story={story}
              outletNames={outletNames}
              brokenBy={brokenBy}
              image={image}
              imageGallery={imageGallery}
            />
            <StoryGlanceMobile
              independentCount={story.independent_count}
              articleCount={story.source_count}
              firstSeenAt={story.first_seen_at}
              lastUpdatedAt={story.last_updated_at}
              brokenBy={brokenBy?.name}
            />
            {story.storyline && (
              <StorylineBanner
                storyline={story.storyline}
                siblings={story.storyline_stories ?? []}
              />
            )}

            {/* 5 Distinct, Calm, Scannable Dossier Chapters */}
            <div className="mt-10 space-y-12 sm:mt-12 sm:space-y-16">
              {/* Chapter 01 — The Brief */}
              <Reveal immediate as="div" className="space-y-2">
                <ChapterHeading id="chapter-brief" number="01" label="The Brief" />
                <div id="brief" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                  <IntelligenceBrief
                    aiSummary={story.ai_summary}
                    synthesisStatus={story.synthesis_status}
                    sourceCount={story.source_count}
                    independentCount={story.independent_count}
                    fallbackSummary={story.summary}
                    slug={story.slug}
                    title={story.title}
                    listenText={listenText}
                  />
                </div>
                <KeyFacts facts={keyFacts} independentCount={story.independent_count} />
                <StoryUnfolding timeline={unfolding} />
              </Reveal>

              {/* Chapter 02 — Claims & Evidence Graph */}
              {showChapter02 && (
                <Reveal as="div" className="space-y-4">
                  <ChapterHeading id="chapter-evidence" number="02" label="Claims & Evidence Graph" />
                  <ClaimLedger claims={claims} />
                  {showConstellation && (
                    <EvidenceConstellation
                      articles={articles}
                      claims={claims}
                      comparison={comparison}
                    />
                  )}
                </Reveal>
              )}

              {/* Chapter 03 — Reporting Timeline & Cadence */}
              <Reveal as="div" className="space-y-4">
                <ChapterHeading id="chapter-timeline" number="03" label="Reporting Timeline & Cadence" />
                <div id="corroboration" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                  <CorroborationTimeline articles={articles} eventTimeline={dualEventTimeline} />
                </div>
                <div id="cadence" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                  <CoverageCadence articles={articles} />
                </div>
              </Reveal>

              {/* Chapter 04 — How Newsrooms Framed It */}
              {showChapter04 && (
                <Reveal as="div" className="space-y-4">
                  <ChapterHeading id="chapter-framing" number="04" label="How Newsrooms Framed It" />
                  <NewsroomComparison comparison={comparison} />
                  <div id="framing" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                    <FramingMatrix articles={articles} />
                  </div>
                </Reveal>
              )}

              {/* Chapter 05 — Source Ledger, Corrections & Related Coverage */}
              <Reveal as="div" className="space-y-4">
                <ChapterHeading
                  id="chapter-ledger"
                  number="05"
                  label="Source Ledger, Corrections & Related Coverage"
                />
                <div id="sources" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                  <SourceLedger articles={articles} />
                </div>
                <CorrectionHistory
                  corrections={story.corrections}
                  methodologyVersion={story.methodology_version}
                  coverageHealth={story.coverage_health}
                  evidenceStrength={story.evidence_strength}
                  freshness={story.freshness}
                />
                <div id="related" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                  <RelatedStories stories={related} />
                </div>
              </Reveal>
            </div>
          </article>

          <aside className="hidden lg:block">
            <div className="scroll-slim sticky top-[calc(var(--header-h)+4.25rem)] max-h-[calc(100vh-var(--header-h)-6rem)] overflow-y-auto pb-8">
              <StoryRail
                slug={story.slug}
                title={story.title}
                independentCount={story.independent_count}
                originalReportingCount={story.original_reporting_count}
                articleCount={story.source_count}
                firstSeenAt={story.first_seen_at}
                lastUpdatedAt={story.last_updated_at}
                brokenBy={brokenBy?.name}
                sections={sections}
                listenText={listenText}
                story={story}
              />
            </div>
          </aside>
        </div>
      </div>
    </StoryAudioProvider>
  );
}
