import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';

import CorroborationMeter from '@/components/CorroborationMeter';
import CategoryPill from '@/components/CategoryPill';
import NewsImage from '@/components/NewsImage';
import SourceLogo from '@/components/SourceLogo';
import { EditorialCard, RevealLine } from '@/components/EditorialMotion';
import { BrandGlyph } from '@/components/BrandMark';
import { fetchArticle } from '@/lib/api';

/**
 * Article page — a single report, pointed at its story.
 *
 * Ultra News shows excerpts and links out; it does not republish publisher copy.
 * Built as a calm, svh-proportioned publisher dispatch card with a prominent
 * outbound CTA and a tactile bridge card into the corroborated story dossier.
 */

interface ArticlePageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: ArticlePageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await fetchArticle(slug);
  if (!article) return { title: 'Article not found' };

  return {
    title: article.title,
    description: article.excerpt || `Coverage from ${article.source.name}.`,
    openGraph: {
      title: article.title,
      description: article.excerpt,
      type: 'article',
      publishedTime: article.published_date,
      images: article.image_url ? [{ url: article.image_url, width: 1200, height: 630 }] : [],
    },
  };
}

export default async function ArticlePage({ params }: ArticlePageProps) {
  const { slug } = await params;
  const article = await fetchArticle(slug);
  if (!article) notFound();

  const published = new Date(article.published_date);
  const outlets = article.story_source_count ?? 1;

  return (
    <article className="svh-stage mx-auto flex max-w-3xl flex-col justify-start pb-12">
      {/* Slim escape breadcrumb */}
      <nav aria-label="Breadcrumb" className="mb-5">
        <Link
          href="/"
          className="group inline-flex items-center gap-1.5 text-[12.5px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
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
          Back to the wire
        </Link>
      </nav>

      {/* Primary Publisher Attribution Dispatch Card */}
      <section className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 shadow-[var(--shadow-sm)] sm:p-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-data inline-flex items-center gap-2 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--foreground)]">
              <SourceLogo
                domain={article.url}
                name={article.source.name}
                size="sm"
              />
              <span>{article.source.name}</span>
            </span>
            <time
              dateTime={published.toISOString()}
              className="font-data text-[11.5px] tabular-nums text-[var(--foreground-subtle)]"
            >
              {published.toLocaleDateString('en-GB', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              })}
            </time>
          </div>
          {article.categories && article.categories.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {article.categories.slice(0, 2).map((cat) => (
                <CategoryPill key={cat} label={cat} href={`/${cat}`} size="xs" />
              ))}
            </div>
          )}
        </div>

        <h1 className="font-display text-balance text-[clamp(1.95rem,3.4vw+0.75rem,3.2rem)] leading-[1.04] tracking-[-0.02em] text-[var(--foreground)]">
          <RevealLine immediate>{article.title}</RevealLine>
        </h1>

        {article.image_url ? (
          <div className="media-frame mt-5 aspect-[16/9] max-h-[min(18rem,33svh)] w-full sm:aspect-[21/9]">
            <NewsImage
              src={article.image_url}
              alt=""
              priority
              category={article.categories?.[0]}
              fallbackSources={[article.source.name]}
              variant="overlay"
              showFallbackText={false}
              className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
            />
          </div>
        ) : (
          <div
            aria-hidden="true"
            className="mt-5 flex items-center justify-between bg-[radial-gradient(120%_95%_at_0%_0%,color-mix(in_srgb,var(--verified-teal)_38%,#0e0d0c)_0%,#0e0d0c_68%)] px-5 py-4 text-[#f4f1ec]"
          >
            <div>
              <p className="font-data text-[10px] uppercase tracking-[0.12em] text-[#a39e96]">
                Publisher Dispatch
              </p>
              <p className="font-display mt-0.5 text-[1.45rem] leading-tight text-[#f4f1ec]">
                Original reporting at {article.source.name}
              </p>
            </div>
            <BrandGlyph size={24} variant="static" className="hidden sm:inline-flex" />
          </div>
        )}

        {article.excerpt && (
          <p className="mt-5 max-w-[65ch] text-[16px] leading-[1.68] text-[var(--foreground-muted)]">
            {article.excerpt}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-5">
          <a
            href={article.url}
            target="_blank"
            rel="noopener noreferrer"
            data-cursor="external"
            className="pill pill-solid group"
          >
            <span>Read full reporting at {article.source.name}</span>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="transition-transform duration-150 [@media(hover:hover)_and_(pointer:fine)]:group-hover:translate-x-[2px] [@media(hover:hover)_and_(pointer:fine)]:group-hover:-translate-y-[2px]"
            >
              <path d="M7 17 17 7M9 7h8v8" />
            </svg>
          </a>
          <p className="font-data text-[11px] text-[var(--foreground-subtle)]">
            Excerpt only — full journalism lives with the publisher.
          </p>
        </div>
      </section>

      {/* Tactile Bridge into the Parent Corroborated Story Dossier */}
      {article.story_slug ? (
        <EditorialCard
          tone="elevated"
          cursor="read"
          className="mt-5"
          surfaceClassName="p-5 sm:p-6"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="eyebrow mb-2.5">Parent dossier</p>
              <div className="mb-2">
                <CorroborationMeter outlets={outlets} size="md" />
              </div>
              <p className="max-w-[54ch] text-[14.5px] leading-[1.58] text-[var(--foreground-muted)]">
                {outlets >= 3
                  ? `${outlets} independent outlets have corroborated this event. Open the dossier to inspect who broke it, claim evidence, and headline framing.`
                  : outlets === 2
                    ? 'A second independent outlet has reported this event. Open the dossier to compare both accounts side by side.'
                    : 'No other outlet has independently confirmed this report yet. Open the dossier to monitor updates.'}
              </p>
            </div>
            <Link
              href={`/story/${article.story_slug}`}
              className="pill pill-outline shrink-0 self-start after:absolute after:inset-0 after:content-[''] sm:self-center"
            >
              Open dossier
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="nudge-arrow"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </Link>
          </div>
        </EditorialCard>
      ) : (
        <p className="mt-5 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]/70 px-5 py-4 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
          This report hasn&rsquo;t been matched to a story cluster yet. Clustering runs every few minutes.
        </p>
      )}
    </article>
  );
}
