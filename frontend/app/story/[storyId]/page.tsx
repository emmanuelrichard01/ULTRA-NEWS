import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Reveal } from '@/components/EditorialMotion';
import StoryMasthead from '@/components/story/StoryMasthead';
import StoryScrollProgress from '@/components/story/StoryScrollProgress';
import { CascadeLineageGraph } from '@/components/story/CascadeLineageGraph';
import { CorroborationTrajectoryStrip } from '@/components/story/CorroborationTrajectoryStrip';
import { EpistemicGauge } from '@/components/story/EpistemicGauge';
import { FramingOmissionMatrix } from '@/components/story/FramingOmissionMatrix';
import EvidenceConstellation from '@/components/story/EvidenceConstellation';
import CorroborationTimeline from '@/components/story/CorroborationTimeline';
import CoverageCadence from '@/components/story/CoverageCadence';
import SourceLedger from '@/components/story/SourceLedger';
import ClaimLedger from '@/components/story/ClaimLedger';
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
import {
  fetchRelatedStories,
  fetchStories,
  fetchStory,
  fetchStoryTrajectory,
} from '@/lib/api';
import { IS_INDEXABLE, SITE_NAME, absoluteUrl } from '@/lib/site';
import { CATEGORY_MAP, type StoryDetail, type StoryDetailFull } from '@/lib/types';

/**
 * Story dossier page.
 *
 * Designed for distracted, stressed, or rushed readers arriving with one
 * question — "can I trust this yet, and what's the core truth in 10 seconds?"
 *
 * Opening `svh` stage (`StoryMasthead`): verdict, headline, audio brief,
 * cryptographic receipt trigger, `.md` link, Subjective Logic telemetry, and
 * `CorroborationTrajectoryStrip` directly beneath telemetry.
 *
 * Followed by calm, scannable deep-evidence sections:
 *   - The Brief & Epistemic Consensus (`IntelligenceBrief`, `EpistemicGauge`, `KeyFacts`, `StoryUnfolding`)
 *   - Reporting Provenance, Claims & Global Reach (`CascadeLineageGraph`, `ClaimLedger`, `EvidenceConstellation`)
 *   - Reporting Timeline & Cadence (`CorroborationTimeline`, `CoverageCadence`)
 *   - Unified Cross-Newsroom Framing & Omissions (`FramingOmissionMatrix`)
 *   - Source Ledger, Corrections & Related Coverage
 */

interface StoryPageProps {
  params: Promise<{ storyId: string }>;
}

export async function generateMetadata({ params }: StoryPageProps): Promise<Metadata> {
  const { storyId } = await params;
  const story = await fetchStory(storyId);
  if (!story) return { title: 'Story not found', robots: { index: false } };

  const slug = story.slug || storyId;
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
    alternates: {
      canonical: `/story/${slug}`,
      types: {
        'text/markdown': `/story/${slug}.md`,
      },
    },
    openGraph: {
      title: story.title,
      description,
      type: 'article',
      url: absoluteUrl(`/story/${slug}`),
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
  const slug = story.slug || storyId;
  const url = absoluteUrl(`/story/${slug}`);
  const category = story.categories?.[0];
  const articles = (story.articles ?? []).slice(0, 20);
  const description = cleanExcerpt(
    story.ai_summary?.consensus_lead || story.summary || '',
    story.title
  );
  const heroImages = [
    ...(story.image_url ? [story.image_url] : []),
    ...(story.image_gallery ?? []).map((img) => img.url),
  ].filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'NewsArticle',
        '@id': `${url}#article`,
        url,
        mainEntityOfPage: { '@type': 'WebPage', '@id': url },
        headline: story.title,
        description,
        datePublished: story.first_seen_at,
        dateModified: story.last_updated_at,
        inLanguage: 'en',
        articleSection: category ? CATEGORY_MAP[category]?.displayName ?? category : 'News',
        keywords: (story.categories ?? []).map((c) => CATEGORY_MAP[c]?.displayName ?? c),
        ...(heroImages.length > 0 ? { image: heroImages.slice(0, 3) } : {}),
        author: {
          '@type': 'Organization',
          name: SITE_NAME,
          url: absoluteUrl('/'),
        },
        publisher: {
          '@type': 'Organization',
          '@id': absoluteUrl('/#organization'),
          name: SITE_NAME,
          url: absoluteUrl('/'),
        },
        isPartOf: { '@id': absoluteUrl('/#website') },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        encodingFormat: ['text/html', 'text/markdown'],
        citation: articles.map((article) => ({
          '@type': 'NewsArticle',
          headline: article.title,
          url: article.url,
          datePublished: article.published_date,
          publisher: { '@type': 'Organization', name: article.source.name },
        })),
      },
      {
        ...breadcrumbList([
          ['The Wire', '/'],
          ...(category
            ? ([[CATEGORY_MAP[category]?.displayName ?? category, `/${category}`]] as [string, string][])
            : []),
          [story.title, `/story/${slug}`],
        ]),
        '@id': `${url}#breadcrumb`,
      },
    ],
  };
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

  const story = await fetchStory(storyId);
  if (!story) notFound();

  const [related, trajectory] = await Promise.all([
    fetchRelatedStories(storyId),
    story.trajectory ? Promise.resolve(story.trajectory) : fetchStoryTrajectory(storyId),
  ]);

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

  const showCascade = Boolean(story.cascade?.nodes?.length || articles.length > 0);
  const hasMatrix = claims.length > 0 && claims.some((c) => c.evidence.length > 0);
  const showConstellation = outletGroups.length >= 2 || hasMatrix;

  const hasFramingMatrix = Boolean(
    story.framing_matrix &&
      (story.framing_matrix.desks?.length ?? 0) >= 2 &&
      (story.framing_matrix.entities?.length ?? 0) > 0
  );
  const hasComparisonContent = Boolean(
    comparison &&
      (comparison.agreed_facts.length > 0 ||
        comparison.differing_details.length > 0 ||
        Boolean(comparison.primary_alignment?.trim()) ||
        comparison.primary_sources.length > 0 ||
        comparison.unknowns.length > 0 ||
        comparison.newsrooms.length >= 2)
  );
  const showFraming = hasFramingMatrix || hasComparisonContent || outletGroups.length >= 2;

  const sections: RailSection[] = [
    { id: 'brief', label: brief?.synthesis_type === 'llm' ? 'The Brief' : 'Lead reporting' },
    ...(story.epistemic ? [{ id: 'epistemic', label: 'Epistemic consensus' }] : []),
    ...(keyFacts.length > 0 ? [{ id: 'facts', label: 'Key facts' }] : []),
    ...(unfolding.length >= 2 ? [{ id: 'unfolding', label: 'How it unfolded' }] : []),
    ...(showCascade ? [{ id: 'cascade', label: 'Information cascade' }] : []),
    ...(claims.length > 0 ? [{ id: 'claims', label: 'Claim ledger' }] : []),
    ...(showConstellation
      ? [
          {
            id: 'constellation',
            label: hasMatrix ? 'Global reach & stance' : 'Global reach',
          },
        ]
      : []),
    { id: 'corroboration', label: 'Corroboration timeline' },
    ...(outletGroups.length >= 2 ? [{ id: 'cadence', label: 'Pickup pattern' }] : []),
    ...(showFraming ? [{ id: 'framing', label: 'Framing & omissions' }] : []),
    { id: 'sources', label: 'Every source' },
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

  const enrichedStory: StoryDetailFull = trajectory ? { ...story, trajectory } : story;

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
              story={enrichedStory}
              outletNames={outletNames}
              brokenBy={brokenBy}
              image={image}
              imageGallery={imageGallery}
              afterTelemetry={
                <CorroborationTrajectoryStrip
                  trajectory={trajectory}
                  status={story.status}
                />
              }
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

            {/* Calm, Scannable Forensic Dossier Flow */}
            <div className="mt-10 space-y-12 sm:mt-12 sm:space-y-14">
              {/* The Brief & Subjective Logic Epistemic Briefing */}
              <Reveal immediate as="div" className="space-y-4">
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
                {story.epistemic && (
                  <div
                    id="epistemic"
                    className="scroll-mt-[calc(var(--header-h)+4rem)] pt-2"
                  >
                    <EpistemicGauge opinion={story.epistemic} variant="dossier" />
                  </div>
                )}
                <KeyFacts facts={keyFacts} independentCount={story.independent_count} />
                <StoryUnfolding timeline={unfolding} />
              </Reveal>

              {/* Primary Reporting Provenance & Lineage, Claim Ledger, and Global Reach / Stance Matrix */}
              {(showCascade || claims.length > 0 || showConstellation) && (
                <Reveal as="div" className="space-y-6">
                  {showCascade && (
                    <CascadeLineageGraph
                      cascade={story.cascade}
                      articles={articles}
                      storyTitle={story.title}
                    />
                  )}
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

              {/* Reporting Timeline & Cadence */}
              <Reveal as="div" className="space-y-4">
                <div id="corroboration" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                  <CorroborationTimeline articles={articles} eventTimeline={dualEventTimeline} />
                </div>
                <div id="cadence" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                  <CoverageCadence articles={articles} />
                </div>
              </Reveal>

              {/* Unified Cross-Newsroom Framing, Omission & Regional Split Matrix */}
              {showFraming && (
                <Reveal as="div">
                  <FramingOmissionMatrix
                    matrix={story.framing_matrix}
                    comparison={comparison}
                    articles={articles}
                  />
                </Reveal>
              )}

              {/* Source Ledger, Corrections & Related Coverage */}
              <Reveal as="div" className="space-y-4">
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
            <div className="scroll-slim sticky top-[calc(var(--header-h)+2.25rem)] max-h-[calc(100vh-var(--header-h)-3rem)] overflow-y-auto pb-8">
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
                story={enrichedStory}
              />
            </div>
          </aside>
        </div>
      </div>
    </StoryAudioProvider>
  );
}
