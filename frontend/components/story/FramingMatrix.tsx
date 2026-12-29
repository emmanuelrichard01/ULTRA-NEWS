"use client";

import Link from 'next/link';
import { useMemo, useState } from 'react';

import SourceLogo from '@/components/SourceLogo';
import {
  bareWord,
  distinctiveWords,
  framingsByOutlet,
  isDistinctive,
  marksFor,
  tokenize,
} from '@/lib/framing';
import type { StoryArticle } from '@/lib/types';

/**
 * FramingMatrix — how differently outlets headlined the same event.
 *
 * The most quietly useful thing on the page. Two newsrooms reporting identical
 * facts will choose different subjects, different verbs and different omissions,
 * and laying those side by side shows editorial slant more honestly than any
 * bias score could — the reader draws their own conclusion from primary evidence
 * rather than trusting our label.
 *
 * Words unique to a single outlet's headline are marked, and clicking any
 * marked word or top vocabulary chip activates a Keyword Lens spotlighting
 * which newsroom introduced that framing while dimming the rest.
 */

interface FramingMatrixProps {
  articles: StoryArticle[];
}

export default function FramingMatrix({ articles }: FramingMatrixProps) {
  const [showAll, setShowAll] = useState(false);
  const [activeWord, setActiveWord] = useState<string | null>(null);

  const perOutlet = useMemo(
    () =>
      framingsByOutlet(
        articles.map((a) => ({
          source: a.source.name,
          title: a.title,
          publishedAt: a.published_date,
          article: a,
        }))
      ),
    [articles]
  );

  const distinctive = useMemo(() => distinctiveWords(perOutlet), [perOutlet]);

  // Top framing terms across all outlets (ranked by length for substantive terms)
  const topTerms = useMemo(() => {
    const terms: { word: string; outlet: string }[] = [];
    const seen = new Set<string>();
    for (const entry of perOutlet) {
      const m = marksFor(entry.title, distinctive, 2);
      for (const w of m) {
        if (!seen.has(w)) {
          seen.add(w);
          terms.push({ word: w, outlet: entry.source });
        }
      }
    }
    return terms.sort((a, b) => b.word.length - a.word.length).slice(0, 8);
  }, [perOutlet, distinctive]);

  if (perOutlet.length < 2) return null;

  const toggleWord = (w: string) => {
    const normalized = bareWord(w);
    if (!normalized) return;
    setActiveWord((prev) => (prev === normalized ? null : normalized));
    setShowAll(true);
  };

  const visible = showAll || activeWord ? perOutlet : perOutlet.slice(0, 5);
  const matchedOutlets = activeWord
    ? perOutlet.filter((entry) =>
        tokenize(entry.title).some((t) => bareWord(t) === activeWord)
      )
    : [];

  return (
    <section aria-labelledby="framing-heading" className="border-t border-[var(--border)] pt-9 pb-2">
      <p className="eyebrow mb-2.5">Word choice &amp; framing</p>
      <h2 id="framing-heading" className="text-display-lg font-display text-[var(--foreground)]">
        How outlets framed it
      </h2>
      <p className="mb-5 mt-1.5 max-w-[65ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
        The same event, as each newsroom chose to headline it. Highlighted words
        appear in only one outlet&rsquo;s framing — select any term to spotlight
        its source.
      </p>

      {/* Interactive Keyword Lens chips */}
      {topTerms.length >= 2 && (
        <div className="mb-5 flex flex-wrap items-center gap-1.5">
          <span className="font-data mr-1 text-[10.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
            Keyword lens:
          </span>
          {topTerms.map(({ word }) => {
            const isSelected = activeWord === word;
            return (
              <button
                key={word}
                type="button"
                data-cursor="compare"
                onClick={() => toggleWord(word)}
                aria-pressed={isSelected}
                className={`font-data rounded-full border px-2.5 py-0.5 text-[11px] transition-[color,border-color,background-color,transform] duration-150 active:scale-[0.97] ${
                  isSelected
                    ? 'border-[var(--signal-amber)] bg-[var(--signal-amber)]/20 font-semibold text-[var(--foreground)]'
                    : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                }`}
              >
                {word}
              </button>
            );
          })}
          {activeWord && (
            <button
              type="button"
              onClick={() => setActiveWord(null)}
              className="font-data ml-1 text-[11px] text-[var(--foreground-subtle)] underline underline-offset-2 hover:text-[var(--foreground)]"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {activeWord && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-card)] border border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/[0.07] px-3.5 py-2.5 text-[12.5px]">
          <p className="flex flex-wrap items-center gap-1.5 text-[var(--foreground-muted)]">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--signal-amber)]" aria-hidden="true" />
            <span>
              <span className="font-data font-semibold text-[var(--foreground)]">“{activeWord}”</span>{' '}
              appears in {matchedOutlets.length} of {perOutlet.length} headlines
              {matchedOutlets.length > 0 && (
                <> ({matchedOutlets.map((m) => m.source).join(', ')})</>
              )}
              .
            </span>
          </p>
          <button
            type="button"
            onClick={() => setActiveWord(null)}
            className="font-data text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
          >
            Reset lens
          </button>
        </div>
      )}

      <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
        {visible.map((entry) => {
          const marks = marksFor(entry.title, distinctive);
          const tokens = tokenize(entry.title);
          const matchesActive =
            !activeWord || tokens.some((t) => bareWord(t) === activeWord);
          const domain = entry.article.source.publisher;
          const region = entry.article.source.region;

          return (
            <li
              key={entry.source}
              className={`grid gap-1.5 py-4 transition-opacity duration-200 sm:grid-cols-[12.5rem_1fr] sm:items-baseline sm:gap-5 ${
                matchesActive ? 'opacity-100' : 'opacity-45'
              }`}
            >
              <div className="flex min-w-0 items-start gap-2">
                <SourceLogo
                  domain={domain}
                  name={entry.source}
                  size="sm"
                  className="mt-0.5"
                />
                <div className="min-w-0">
                  {domain ? (
                    <Link
                      href={`/sources/${encodeURIComponent(domain)}`}
                      data-cursor="inspect"
                      data-cursor-label="Publisher"
                      className="font-data block truncate text-[12px] font-semibold leading-snug text-[var(--foreground-muted)] transition-colors hover:text-[var(--verified-teal)] hover:underline"
                    >
                      {entry.source}
                    </Link>
                  ) : (
                    <span className="font-data block truncate text-[12px] font-semibold leading-snug text-[var(--foreground-muted)]">
                      {entry.source}
                    </span>
                  )}
                  {region && (
                    <span className="font-data mt-0.5 block text-[10px] capitalize text-[var(--foreground-subtle)]">
                      {region.replace(/-/g, ' ')}
                    </span>
                  )}
                </div>
              </div>
              <p className="text-body-md font-display leading-snug text-[var(--foreground)]">
                {tokens.map((word, i) => {
                  const bare = bareWord(word);
                  const isSpotlit = activeWord !== null && bare === activeWord;
                  const isUnique = isDistinctive(word, marks);
                  if (isSpotlit || isUnique) {
                    return (
                      <mark
                        key={i}
                        role="button"
                        tabIndex={0}
                        onClick={() => toggleWord(word)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            toggleWord(word);
                          }
                        }}
                        title="Spotlight this framing term"
                        className={`cursor-pointer rounded-[2px] px-[2px] text-[var(--foreground)] transition-colors ${
                          isSpotlit
                            ? 'bg-[var(--signal-amber)]/35 ring-1 ring-[var(--signal-amber)]'
                            : 'bg-[var(--accent-secondary)]/20 hover:bg-[var(--accent-secondary)]/35'
                        }`}
                      >
                        {word}
                      </mark>
                    );
                  }
                  return <span key={i}>{word}</span>;
                })}
              </p>
            </li>
          );
        })}
      </ul>

      {perOutlet.length > visible.length && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="text-label mt-4 rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2 text-[var(--foreground-muted)] transition-[color,border-color,transform] duration-150 hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.97]"
        >
          Show all {perOutlet.length} framings
        </button>
      )}
    </section>
  );
}
