import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import CorroborationMeter from '@/components/CorroborationMeter';
import { EditorialCard, Reveal } from '@/components/EditorialMotion';
import { SourceLogoStack } from '@/components/SourceLogo';
import { fetchStoryline } from '@/lib/api';
import { relativeTime } from '@/lib/time';
import { CATEGORY_MAP } from '@/lib/types';

export const revalidate = 1800;

interface StorylinePageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: StorylinePageProps): Promise<Metadata> {
  const { slug } = await params;
  const storyline = await fetchStoryline(slug);
  if (!storyline) {
    return { title: 'Storyline not found · Ultra News' };
  }
  return {
    title: `${storyline.title} · Developing Storyline · Ultra News`,
    description: storyline.summary,
  };
}

export default async function StorylinePage({ params }: StorylinePageProps) {
  const { slug } = await params;
  const storyline = await fetchStoryline(slug);
  if (!storyline) notFound();

  const catInfo = storyline.primary_category
    ? CATEGORY_MAP[storyline.primary_category]
    : null;

  return (
    <div className="mx-auto max-w-5xl pb-24">
      <header className="border-b border-[var(--border)] pb-8 pt-6">
        <div className="flex flex-wrap items-center gap-2 font-data text-[11px] text-[var(--foreground-subtle)]">
          <Link href="/" className="transition-colors duration-150 hover:text-[var(--foreground)]">
            The Wire
          </Link>
          <span aria-hidden="true">/</span>
          {catInfo && (
            <>
              <Link
                href={`/${catInfo.slug}`}
                className="transition-colors duration-150 hover:text-[var(--foreground)]"
              >
                {catInfo.displayName}
              </Link>
              <span aria-hidden="true">/</span>
            </>
          )}
          <span className="uppercase tracking-[0.1em] text-[var(--accent)]">
            Developing Storyline
          </span>
        </div>

        <h1 className="text-display-2xl font-display mt-3 text-[var(--foreground)]">
          {storyline.title}
        </h1>
        <p className="measure mt-3 text-[16px] leading-relaxed text-[var(--foreground-muted)]">
          {storyline.summary}
        </p>

        <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <EditorialCard tone="elevated" surfaceClassName="p-4">
            <dt className="font-data text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--foreground-subtle)]">
              Atomic Events
            </dt>
            <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--foreground)]">
              {storyline.story_count}
            </dd>
          </EditorialCard>
          <EditorialCard tone="elevated" surfaceClassName="p-4">
            <dt className="font-data text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--foreground-subtle)]">
              Newsrooms
            </dt>
            <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--accent)]">
              {storyline.independent_outlet_count}
            </dd>
          </EditorialCard>
          <EditorialCard tone="elevated" surfaceClassName="p-4">
            <dt className="font-data text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--foreground-subtle)]">
              First Tracked
            </dt>
            <dd className="font-data mt-2 text-[13px] font-medium tabular-nums text-[var(--foreground)]">
              {relativeTime(new Date(storyline.first_seen_at))}
            </dd>
          </EditorialCard>
          <EditorialCard tone="elevated" surfaceClassName="p-4">
            <dt className="font-data text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--foreground-subtle)]">
              Last Updated
            </dt>
            <dd className="font-data mt-2 text-[13px] font-medium tabular-nums text-[var(--foreground)]">
              {relativeTime(new Date(storyline.last_updated_at))}
            </dd>
          </EditorialCard>
        </dl>

        <p className="font-data mt-4 text-[11.5px] text-[var(--foreground-subtle)]">
          V6 Two-Level Ontology · Related developments are linked here as one saga while each
          story preserves its own independent claim-level verification and syndication audit.
        </p>
      </header>

      <section aria-label="Tracked atomic developments" className="mt-8 space-y-4">
        {storyline.stories.map((story, idx) => (
          <Reveal key={story.slug} as="div" index={Math.min(idx, 5)}>
            <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <CorroborationMeter outlets={story.independent_count} />
                  {story.original_reporting_count != null &&
                    story.original_reporting_count < story.independent_count && (
                      <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                        · {story.original_reporting_count} original
                      </span>
                    )}
                </div>
                <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                  {relativeTime(new Date(story.first_seen_at))}
                </span>
              </div>

              <h2 className="font-display mt-2.5 text-[22px] leading-snug text-[var(--foreground)] sm:text-[26px]">
                <Link
                  href={`/story/${story.slug}`}
                  className="transition-colors duration-150 hover:text-[var(--accent)]"
                >
                  {story.title}
                </Link>
              </h2>

              {story.summary && (
                <p className="measure mt-2 text-[14.5px] leading-relaxed text-[var(--foreground-muted)]">
                  {story.summary}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3.5">
                <div className="flex items-center gap-2.5">
                  {story.sources.length > 0 && (
                    <SourceLogoStack
                      sources={story.sources}
                      totalCount={story.independent_count}
                      max={5}
                      size="sm"
                      showOverflow={false}
                    />
                  )}
                  <span className="font-data text-[11.5px] text-[var(--foreground-muted)]">
                    {story.sources.slice(0, 3).join(' · ')}
                    {story.sources.length > 3 ? ` +${story.sources.length - 3}` : ''}
                  </span>
                </div>

                <Link
                  href={`/story/${story.slug}`}
                  className="font-data text-[11.5px] font-medium text-[var(--accent)] transition-opacity duration-150 hover:opacity-80"
                >
                  Open evidence dossier →
                </Link>
              </div>
            </EditorialCard>
          </Reveal>
        ))}
      </section>
    </div>
  );
}
