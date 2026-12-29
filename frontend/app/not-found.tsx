import Link from 'next/link';

import { BrandGlyph } from '@/components/BrandMark';
import { StoryTile } from '@/components/cards';
import { Reveal, RevealLine } from '@/components/EditorialMotion';
import { ArrowRight } from '@/components/icons';
import { fetchStories } from '@/lib/api';

export const metadata = { title: 'Not found' };

/**
 * 404.
 *
 * The usual cause here is not a typo: stories are clusters, and clusters merge
 * as coverage accumulates, so a slug that was valid this morning can be
 * absorbed into another story by the afternoon. Say that plainly, and hand the
 * reader straight back to the best-corroborated reporting right now.
 */
export default async function NotFound() {
  const record = await fetchStories({ sort: 'significance', minSources: 3, limit: 3 });

  return (
    <div className="mx-auto w-full max-w-5xl min-w-0 pb-12">
      {/* Bespoke svh-proportioned 404 editorial spread */}
      <section
        aria-labelledby="not-found-heading"
        className="flex min-h-[min(36rem,calc(100svh-var(--header-h)-5rem))] flex-col justify-center border-b border-[var(--border)] py-10 sm:py-14"
      >
        <div className="grid items-center gap-8 lg:grid-cols-[auto_minmax(0,1fr)] lg:gap-14">
          <div className="flex flex-col items-start gap-4">
            <BrandGlyph size={40} variant="interactive" />
            <p
              aria-hidden="true"
              className="font-display select-none text-[clamp(6.5rem,20vw,12.5rem)] leading-[0.78] tracking-[-0.045em] text-[var(--foreground)]"
            >
              4<span className="italic text-[var(--foreground-subtle)]">0</span>4
            </p>
          </div>

          <div className="max-w-xl">
            <p className="eyebrow mb-4">Not on the wire</p>
            <h1
              id="not-found-heading"
              className="text-display-xl font-display text-balance text-[var(--foreground)]"
            >
              <RevealLine immediate>This story may have merged into another</RevealLine>
            </h1>
            <p className="text-body-lg mt-4 text-pretty text-[var(--foreground-muted)]">
              Stories are clustered as coverage accumulates, so a link can shift when two entries
              turn out to be one event — or the address may have been mistyped.
            </p>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/" className="pill pill-solid group">
                The Wire
                <ArrowRight className="nudge-arrow" size={13} />
              </Link>
              <Link href="/briefing" className="pill pill-outline">
                The Briefing
              </Link>
              <Link href="/verify" className="pill pill-outline">
                Verify a claim
              </Link>
            </div>
          </div>
        </div>
      </section>

      {record.items.length > 0 && (
        <section aria-labelledby="nf-heading" className="pt-12">
          <Reveal>
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="eyebrow mb-3">Best corroborated right now</p>
                <h2
                  id="nf-heading"
                  className="text-display-lg font-display text-balance text-[var(--foreground)]"
                >
                  Perhaps you were looking for one of these
                </h2>
              </div>
              <Link
                href="/record"
                className="group inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--foreground)]"
              >
                Browse The Record
                <ArrowRight className="nudge-arrow" size={13} />
              </Link>
            </div>

            <div className="stagger grid gap-x-6 gap-y-10 sm:grid-cols-3">
              {record.items.map((story) => (
                <StoryTile key={story.slug} story={story} showExcerpt={false} />
              ))}
            </div>
          </Reveal>
        </section>
      )}
    </div>
  );
}
