import Link from 'next/link';

import { SourceLogoStack } from '@/components/SourceLogo';
import { relativeTime } from '@/lib/time';
import type { StorylineSiblingStory, StorylineSummary } from '@/lib/types';

interface StorylineBannerProps {
  storyline: StorylineSummary;
  siblings: StorylineSiblingStory[];
}

/**
 * Calm editorial context module connecting an atomic verified Story to its
 * broader developing Storyline without merging their separate claim ledgers.
 */
export function StorylineBanner({ storyline, siblings }: StorylineBannerProps) {
  const shown = siblings.slice(0, 4);

  return (
    <section
      aria-labelledby="storyline-heading"
      className="mt-8 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div className="min-w-0">
          <h2
            id="storyline-heading"
            className="font-display text-[22px] leading-snug text-[var(--foreground)] sm:text-[25px]"
          >
            <Link
              href={`/storyline/${storyline.slug}`}
              className="transition-colors duration-150 hover:text-[var(--accent)]"
            >
              {storyline.title}
            </Link>
          </h2>
          <p className="font-data mt-1 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
            Developing storyline · {storyline.story_count} separate{' '}
            {storyline.story_count === 1 ? 'development' : 'developments'} ·{' '}
            {storyline.independent_outlet_count}{' '}
            {storyline.independent_outlet_count === 1 ? 'outlet' : 'outlets'}
          </p>
          <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--foreground-muted)]">
            Each development below keeps its own independent claim ledger and corroboration count.
          </p>
        </div>

        <Link
          href={`/storyline/${storyline.slug}`}
          className="font-data shrink-0 rounded-full border border-[var(--border-strong)] bg-[var(--background)] px-3.5 py-1.5 text-[11.5px] font-medium text-[var(--foreground)] transition-[border-color,color] duration-150 hover:border-[var(--foreground)]"
        >
          Full thread →
        </Link>
      </div>

      {shown.length > 0 && (
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {shown.map((sib) => (
            <li key={sib.slug} className="py-3 first:pt-1 last:pb-0">
              <Link
                href={`/story/${sib.slug}`}
                className="group flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <span className="min-w-0 text-[14px] font-medium leading-snug text-[var(--foreground)] transition-colors duration-150 group-hover:text-[var(--accent)]">
                  {sib.title}
                </span>
                <span className="flex shrink-0 items-center gap-2.5">
                  {sib.sources.length > 0 && (
                    <SourceLogoStack
                      sources={sib.sources}
                      max={3}
                      size="xs"
                      showOverflow={false}
                    />
                  )}
                  <span className="font-data text-[11px] font-semibold tabular-nums text-[var(--foreground-muted)]">
                    {sib.independent_count} {sib.independent_count === 1 ? 'outlet' : 'outlets'}
                  </span>
                  <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                    {relativeTime(new Date(sib.first_seen_at))}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
