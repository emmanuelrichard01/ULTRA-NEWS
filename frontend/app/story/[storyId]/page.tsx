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
import StoryDeck, { type StoryDeckTabSpec } from '@/components/story/StoryDeck';
import StoryRail, { type RailDeckItem } from '@/components/story/StoryRail';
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

  const disputedClaimCount = claims.filter((c) => {
    const st = c.expanded_status || c.status;
    return st === 'disputed' || st === 'contradicted';
  }).length;

  const deckTabs: StoryDeckTabSpec[] = [
    {
      id: 'facts',
      label: 'Facts & Timeline',
      shortLabel: 'Timeline',
      badge: keyFacts.length > 0 ? `${keyFacts.length} facts` : `${articles.length}`,
      compactBadge: keyFacts.length > 0 ? `${keyFacts.length}` : `${articles.length}`,
      teaser:
        keyFacts.length > 0
          ? `Review ${keyFacts.length} key facts and how the timeline unfolded`
          : 'Trace how this story broke and spread across newsrooms',
      content: (
        <div className="space-y-8">
          <KeyFacts facts={keyFacts} independentCount={story.independent_count} />
          <StoryUnfolding timeline={unfolding} />
          <div id="corroboration" className="scroll-mt-[calc(var(--header-h)+7.5rem)]">
            <CorroborationTimeline articles={articles} eventTimeline={dualEventTimeline} />
          </div>
          {outletGroups.length >= 2 && (
            <details
              id="cadence"
              className="group scroll-mt-[calc(var(--header-h)+7.5rem)] rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-[13px] font-medium text-[var(--foreground)] select-none [&::-webkit-details-marker]:hidden">
                <span>View hourly pickup pattern</span>
                <span className="font-data text-[10.5px] text-[var(--foreground-subtle)] transition-colors group-hover:text-[var(--foreground)]">
                  <span className="group-open:hidden">Expand</span>
                  <span className="hidden group-open:inline">Hide</span>
                </span>
              </summary>
              <div className="mt-2">
                <CoverageCadence articles={articles} />
              </div>
            </details>
          )}
        </div>
      ),
    },
    ...(claims.length > 0 || showCascade
      ? [
          {
            id: 'claims' as const,
            label: 'Claims & Proof',
            shortLabel: 'Claims',
            badge:
              disputedClaimCount > 0
                ? `${disputedClaimCount} disputed`
                : claims.length > 0
                  ? `${claims.length}`
                  : 'Lineage',
            compactBadge:
              disputedClaimCount > 0
                ? `${disputedClaimCount}`
                : claims.length > 0
                  ? `${claims.length}`
                  : null,
            alertBadge: disputedClaimCount > 0,
            teaser:
              disputedClaimCount > 0
                ? `Inspect ${disputedClaimCount} disputed ${disputedClaimCount === 1 ? 'claim' : 'claims'} and trace original sources`
                : claims.length > 0
                  ? `Check ${claims.length} individual claims and see who broke this vs. who copied the wire`
                  : 'Trace who broke this story first vs. syndicated wire copies',
            content: (
              <div className="space-y-8">
                <ClaimLedger claims={claims} />
                {showCascade && (
                  <CascadeLineageGraph
                    cascade={story.cascade}
                    articles={articles}
                    storyTitle={story.title}
                  />
                )}
              </div>
            ),
          },
        ]
      : []),
    ...(showFraming || showConstellation
      ? [
          {
            id: 'framing' as const,
            label: 'How Outlets Differ',
            shortLabel: 'Framing',
            badge: outletGroups.length >= 2 ? `${outletGroups.length} desks` : null,
            compactBadge: outletGroups.length >= 2 ? `${outletGroups.length}` : null,
            teaser: `Compare headlines, wording, and omissions across ${Math.max(outletGroups.length, story.independent_count)} newsrooms`,
            content: (
              <div className="space-y-8">
                {showFraming && (
                  <FramingOmissionMatrix
                    matrix={story.framing_matrix}
                    comparison={comparison}
                    articles={articles}
                  />
                )}
                {showConstellation && (
                  <EvidenceConstellation
                    articles={articles}
                    claims={claims}
                    comparison={comparison}
                  />
                )}
              </div>
            ),
          },
        ]
      : []),
    {
      id: 'sources',
      label: 'All Sources',
      shortLabel: 'Sources',
      badge: `${articles.length}`,
      compactBadge: `${articles.length}`,
      teaser: `Read all ${articles.length} original ${articles.length === 1 ? 'article' : 'articles'} and audit methodology`,
      content: (
        <div className="space-y-8">
          <div id="sources" className="scroll-mt-[calc(var(--header-h)+7.5rem)]">
            <SourceLedger articles={articles} />
          </div>
          <CorrectionHistory
            corrections={story.corrections}
            methodologyVersion={story.methodology_version}
            coverageHealth={story.coverage_health}
            evidenceStrength={story.evidence_strength}
            freshness={story.freshness}
          />
        </div>
      ),
    },
  ];

  const deckItems: RailDeckItem[] = deckTabs.map((t) => ({
    id: t.id,
    label: t.label,
    badge: t.badge,
    alertBadge: t.alertBadge,
  }));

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

        <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_18rem] xl:gap-16">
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
              originalReportingCount={story.original_reporting_count}
              articleCount={story.source_count}
              firstSeenAt={story.first_seen_at}
              lastUpdatedAt={story.last_updated_at}
              brokenBy={brokenBy?.name}
              epistemic={story.epistemic}
            />
            {story.storyline && (
              <StorylineBanner
                storyline={story.storyline}
                siblings={story.storyline_stories ?? []}
              />
            )}

            {/* Fast 20-Second Payoff + Interactive 4-Tab Investigation Deck */}
            <div className="mt-8 space-y-8 sm:mt-10 sm:space-y-10">
              <Reveal immediate as="div" className="space-y-5">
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
                    className="scroll-mt-[calc(var(--header-h)+4rem)]"
                  >
                    <EpistemicGauge opinion={story.epistemic} variant="dossier" />
                  </div>
                )}
              </Reveal>

              <StoryDeck
                slug={story.slug}
                title={story.title}
                tabs={deckTabs}
                hasDiscrepancies={Boolean(brief?.discrepancies?.length)}
                hasOpenQuestions={Boolean(brief?.open_questions?.length)}
                outletCount={story.independent_count}
              />

              <div id="related" className="scroll-mt-[calc(var(--header-h)+4rem)]">
                <RelatedStories stories={related} />
              </div>
            </div>
          </article>

          <aside className="hidden lg:block">
            <div className="scroll-slim sticky top-[calc(var(--header-h)+3.125rem)] max-h-[calc(100vh-var(--header-h)-3.5rem)] overflow-y-auto pb-4">
              <StoryRail
                slug={story.slug}
                title={story.title}
                independentCount={story.independent_count}
                originalReportingCount={story.original_reporting_count}
                articleCount={story.source_count}
                firstSeenAt={story.first_seen_at}
                lastUpdatedAt={story.last_updated_at}
                brokenBy={brokenBy?.name}
                deckItems={deckItems}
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
