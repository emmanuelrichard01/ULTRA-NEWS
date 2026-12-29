"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';

import SourceLogo from '@/components/SourceLogo';
import { durationLabel } from '@/lib/spread';
import type { StoryDetail } from '@/lib/types';

/**
 * Not yet confirmed — the other half of the wire.
 *
 * This sits beside independently confirmed coverage deliberately, and the
 * pairing is the point: same wire, same hour, split by the one question the
 * product exists to answer. Each row states how long it has stood on one
 * newsroom alone and draws that as an amber filling track, ordered longest
 * standing first.
 *
 * Framing is careful: a single-source story is not a false story — original
 * investigative reporting begins at one outlet by definition. Early, not
 * doubtful.
 */

interface UnconfirmedPanelProps {
  stories: StoryDetail[];
  limit?: number;
}

/** Where the track reads as full. Beyond half a day, alone is the story. */
const WATCH_HOURS = 12;

export default function UnconfirmedPanel({
  stories,
  limit = 5,
}: UnconfirmedPanelProps) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    const initial = setTimeout(() => setNow(Date.now()), 0);
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      clearTimeout(initial);
      clearInterval(id);
    };
  }, []);

  const unconfirmed = stories
    .filter((s) => s.independent_count <= 1)
    .sort(
      (a, b) =>
        new Date(a.first_seen_at).getTime() - new Date(b.first_seen_at).getTime()
    )
    .slice(0, limit)
    .map((story) => ({
      story,
      alone:
        now === null
          ? 0
          : Math.max(0, (now - new Date(story.first_seen_at).getTime()) / 3_600_000),
    }));

  if (unconfirmed.length === 0) return null;

  return (
    <section aria-labelledby="unconfirmed-heading" className="flex flex-col">
      <div className="mb-4">
        <h3
          id="unconfirmed-heading"
          className="mb-1 flex items-center gap-2 text-[13px] font-semibold text-[var(--accent-secondary)]"
        >
          <span
            className="h-2 w-2 rounded-full border-[1.5px] border-[var(--accent-secondary)]"
            aria-hidden="true"
          />
          Not yet confirmed
        </h3>
        <p className="text-body-sm text-[var(--foreground-subtle)]">
          Longest standing on one newsroom alone. Early, not doubtful.
        </p>
      </div>

      <ol className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
        {unconfirmed.map(({ story, alone }) => {
          const fill = now === null ? 0 : Math.min(alone / WATCH_HOURS, 1);
          return (
            <li
              key={story.slug}
              data-cursor="read"
              className="group relative py-4 transition-[background-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.99] [@media(hover:hover)_and_(pointer:fine)]:-mx-2.5 [@media(hover:hover)_and_(pointer:fine)]:rounded-[10px] [@media(hover:hover)_and_(pointer:fine)]:px-2.5 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--surface-elevated)]"
            >
              <h4 className="text-[15px] font-medium leading-snug tracking-[-0.011em] text-[var(--foreground)]">
                <Link
                  href={`/story/${story.slug}`}
                  className="headline-link after:absolute after:inset-0 after:content-['']"
                >
                  {story.title}
                </Link>
              </h4>
              <div className="mt-2.5 flex items-center gap-3">
                <span className="font-data inline-flex min-w-0 shrink items-center gap-1.5 text-[11px] font-medium text-[var(--foreground-muted)]">
                  <SourceLogo name={story.sources?.[0]} size="xs" />
                  <span className="truncate">{story.sources?.[0] ?? 'One outlet'}</span>
                </span>
                <span
                  className="h-[3px] min-w-12 flex-1 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                  aria-hidden="true"
                >
                  <span
                    className="block h-full rounded-full bg-[var(--accent-secondary)] transition-[width] duration-700 ease-[var(--ease-out)]"
                    style={{
                      width: `${Math.max(fill * 100, 4)}%`,
                      opacity: 0.35 + fill * 0.55,
                    }}
                  />
                </span>
                <span
                  className="font-data shrink-0 text-[11px] tabular-nums text-[var(--foreground-subtle)]"
                  suppressHydrationWarning
                >
                  {now === null ? '—' : `${durationLabel(alone)} alone`}
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="text-caption mt-auto border-t border-[var(--border)] pt-3 text-[var(--foreground-subtle)]">
        A story leaves this list the moment a second independent newsroom files on it.
      </p>
    </section>
  );
}
