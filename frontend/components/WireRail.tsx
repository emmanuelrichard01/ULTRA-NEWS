"use client";

import Link from 'next/link';

import { AskSparkle } from './AskTrigger';
import { useAsk } from './AskProvider';
import { EditorialCard } from './EditorialMotion';
import type { StoryDetail } from '@/lib/types';
import { ArrowRight } from '@/components/icons';

/**
 * The calm sticky rail beside The Wire's chronological feed.
 *
 * Gives a reader deep in the feed three quiet utilities:
 *   1. One-click jump into Today's Audio Briefing (`data-cursor="listen"`).
 *   2. Ask the Wire Room with live lead-grounded questions (`data-cursor="ask"`).
 *   3. A scannable key for reading the corroboration meter.
 */

const LEGEND = [
  {
    filled: 1,
    color: 'var(--foreground-subtle)',
    label: 'One outlet',
    meaning: 'Reported once. Early, not doubtful.',
  },
  {
    filled: 2,
    color: 'var(--signal-amber)',
    label: 'Two outlets',
    meaning: 'A second newsroom has confirmed it.',
  },
  {
    filled: 4,
    color: 'var(--verified-teal)',
    label: 'Three or more',
    meaning: 'Independently corroborated.',
  },
];

/** A question about a lead story, its headline trimmed to something a person would type. */
function questionFor(title: string): string {
  const short = title
    .replace(/\s*[|–—:-]\s.*$/, '')
    .split(/\s+/)
    .slice(0, 9)
    .join(' ')
    .replace(/[,.;:!?]+$/, '');
  return `What is confirmed so far on “${short}”?`;
}

export default function WireRail({ leads }: { leads: StoryDetail[] }) {
  const { open } = useAsk();
  const questions = leads.slice(0, 3).map((s) => questionFor(s.title));

  return (
    <div className="space-y-5">
      {/* 1. Briefing Audio Jump Card */}
      <EditorialCard
        cursor="listen"
        tone="glass"
        className="focus-ring-card rounded-[var(--radius-card)]"
        surfaceClassName="p-4"
      >
        <Link
          href="/briefing"
          className="flex items-center gap-3.5 after:absolute after:inset-0 after:content-['']"
        >
          <span
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--verified-teal)] text-[#fbfaf7] shadow-[inset_0_1px_0_rgb(255_255_255/0.25)] transition-transform duration-200 ease-[var(--ease-spring)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105"
            aria-hidden="true"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="currentColor"
              className="translate-x-[1px]"
            >
              <path d="M8 5.14v14l11-7-11-7z" />
            </svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="font-display block text-[21px] leading-tight text-[var(--foreground)]">
              The Briefing
            </span>
            <span className="block text-[12px] text-[var(--foreground-muted)]">
              Today&rsquo;s confirmed stories, in two minutes
            </span>
          </span>
          <ArrowRight className="nudge-arrow shrink-0 text-[var(--foreground-subtle)]" />
        </Link>
      </EditorialCard>

      {/* 2. Ask the Wire Room */}
      <section
        aria-labelledby="rail-ask"
        data-cursor="ask"
        className="ai-border overflow-hidden rounded-[var(--radius-card)] bg-[var(--surface-elevated)] p-5 shadow-[var(--shadow-sm)]"
      >
        <h2
          id="rail-ask"
          className="font-display flex items-start gap-2 text-[25px] leading-tight text-[var(--foreground)]"
        >
          <AskSparkle className="mt-1.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <span>Ask what the coverage actually says.</span>
        </h2>
        <p className="text-body-sm mt-2 text-[var(--foreground-muted)]">
          Answers cite stories on the wire by number and flag anything resting
          on a single outlet.
        </p>

        {questions.length > 0 && (
          <ul className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {questions.map((q) => (
              <li key={q}>
                <button
                  type="button"
                  onClick={() => open({ query: q })}
                  className="group flex w-full cursor-pointer items-start gap-2 py-2.5 text-left text-[12.5px] leading-snug text-[var(--foreground-muted)] transition-colors duration-150 ease-[var(--ease-out)] hover:text-[var(--foreground)]"
                >
                  <span className="min-w-0 flex-1">{q}</span>
                  <ArrowRight
                    size={13}
                    className="nudge-arrow mt-0.5 shrink-0 text-[var(--foreground-subtle)] group-hover:text-[var(--foreground)]"
                  />
                </button>
              </li>
            ))}
          </ul>
        )}

        <button
          type="button"
          onClick={() => open()}
          className="pill pill-solid mt-4 w-full cursor-pointer justify-center"
        >
          Ask your own question
          <kbd className="font-data rounded-[5px] bg-white/15 px-1.5 py-0.5 text-[10px]">
            ⌘K
          </kbd>
        </button>
      </section>

      {/* 3. Calm Corroboration Legend */}
      <section
        aria-labelledby="rail-legend"
        className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]/65 p-5"
      >
        <h2 id="rail-legend" className="eyebrow">
          Reading the count
        </h2>
        <ul className="mt-4 space-y-3">
          {LEGEND.map((row) => (
            <li key={row.label} className="flex items-start gap-3">
              <span className="mt-1 flex items-end gap-[2px]" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => (
                  <span
                    key={i}
                    className="w-[3px] rounded-[1px]"
                    style={{
                      height: `${6 + i * 2}px`,
                      backgroundColor:
                        i < row.filled ? row.color : 'var(--border)',
                    }}
                  />
                ))}
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-medium text-[var(--foreground)]">
                  {row.label}
                </span>
                <span className="block text-[11.5px] leading-snug text-[var(--foreground-muted)]">
                  {row.meaning}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-[var(--border)] pt-3 text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
          Newsrooms, not articles: wire reprints and multiple feeds from one
          publisher collapse to one origin. A high count measures agreement, not
          truth.{' '}
          <Link
            href="/track-record"
            className="text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-2 transition-colors hover:text-[var(--foreground)]"
          >
            Track record
          </Link>
          <span aria-hidden="true"> · </span>
          <Link
            href="/about"
            className="text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-2 transition-colors hover:text-[var(--foreground)]"
          >
            How it works
          </Link>
        </p>
      </section>
    </div>
  );
}
