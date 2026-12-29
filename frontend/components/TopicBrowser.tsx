"use client";

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Reveal, RevealLine } from './EditorialMotion';
import { StoryTile } from './cards';
import { fetchStories } from '@/lib/api';
import { CATEGORY_MAP, topicHue, type StoryDetail } from '@/lib/types';
import { ArrowRight } from '@/components/icons';

/**
 * Browse by topic — a list of beats on the left, set large in the serif, with
 * the selected one marked; four stories from that beat on the right.
 *
 * Hovering or focusing a topic prefetches it so switching feels instantaneous,
 * while placeholderData keeps the previous stories on screen without collapsing
 * to a skeleton.
 */

const TOPICS = Object.values(CATEGORY_MAP);
const PER_TOPIC = 4;

function topicQuery(slug: string) {
  return {
    queryKey: ['topic-browser', slug],
    queryFn: () =>
      fetchStories({ category: slug, limit: PER_TOPIC, sort: 'latest' as const }),
    staleTime: 60_000,
  };
}

export default function TopicBrowser({
  initialTopic,
  initialStories,
}: {
  initialTopic: string;
  initialStories: StoryDetail[];
}) {
  const [active, setActive] = useState(initialTopic);
  const queryClient = useQueryClient();

  const { data, isPlaceholderData } = useQuery({
    ...topicQuery(active),
    initialData:
      active === initialTopic && initialStories.length > 0
        ? { items: initialStories, count: initialStories.length }
        : undefined,
    placeholderData: (previous) => previous,
  });

  const stories = data?.items ?? [];
  const topic = CATEGORY_MAP[active];

  const prefetch = (slug: string) =>
    queryClient.prefetchQuery(topicQuery(slug));

  return (
    <Reveal
      as="section"
      className="border-t border-[var(--border)] pt-12"
    >
      <div
        aria-labelledby="topics-heading"
        className="grid gap-10 lg:grid-cols-[17.5rem_minmax(0,1fr)] lg:gap-12"
      >
        {/* min-w-0 on both grid items prevents horizontal overflow on 375px mobile */}
        <div className="min-w-0 lg:sticky lg:top-[calc(var(--header-h)+1.75rem)] lg:self-start">
          <p className="eyebrow mb-2.5">Browse by topic</p>
          <h2
            id="topics-heading"
            className="text-display-xl font-display text-[var(--foreground)]"
          >
            <RevealLine immediate={false}>Every beat, counted</RevealLine>
          </h2>

          <div
            role="tablist"
            aria-label="Topics"
            aria-orientation="vertical"
            className="pb-scrollbar -mx-4 mt-6 flex gap-1.5 overflow-x-auto px-4 pr-10 [mask-image:linear-gradient(to_right,#000_86%,transparent)] lg:mx-0 lg:mt-7 lg:block lg:overflow-visible lg:px-0 lg:[mask-image:none]"
          >
            {TOPICS.map((t) => {
              const selected = t.slug === active;
              return (
                <button
                  key={t.slug}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls="topic-panel"
                  onClick={() => setActive(t.slug)}
                  onMouseEnter={() => prefetch(t.slug)}
                  onFocus={() => prefetch(t.slug)}
                  className={`topic-row font-display inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-[var(--radius-pill)] border px-3.5 py-1.5 text-[18px] leading-tight lg:flex lg:w-full lg:items-center lg:justify-between lg:rounded-none lg:border-0 lg:border-b lg:border-[var(--border)] lg:py-2.5 lg:pr-0 lg:text-left lg:text-[25px] ${
                    selected
                      ? 'border-[var(--foreground)] bg-[var(--surface-elevated)] text-[var(--foreground)] lg:bg-transparent lg:pl-[1.55em]'
                      : 'border-[var(--border)] text-[var(--foreground-subtle)] hover:text-[var(--foreground-muted)] lg:pl-0'
                  }`}
                >
                  <span>{t.displayName}</span>
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 shrink-0 rounded-full transition-opacity duration-200 ease-[var(--ease-out)] ${
                      selected ? 'opacity-100' : 'opacity-45'
                    }`}
                    style={{ backgroundColor: topicHue(t.slug) }}
                  />
                </button>
              );
            })}
          </div>

          <Link
            href={`/${active}`}
            data-cursor="inspect"
            className="pill pill-solid group mt-7 hidden lg:inline-flex"
          >
            Open {topic?.displayName ?? 'beat'} desk
            <ArrowRight className="nudge-arrow" />
          </Link>
        </div>

        <div
          id="topic-panel"
          role="tabpanel"
          aria-label={topic?.displayName}
          className={`min-w-0 transition-opacity duration-300 ease-[var(--ease-out)] ${
            isPlaceholderData ? 'opacity-60' : 'opacity-100'
          }`}
        >
          {topic && (
            <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
              <p className="text-body-md max-w-xl text-[var(--foreground-muted)]">
                {topic.description}
              </p>
              <Link
                href={`/${active}`}
                data-cursor="inspect"
                className="font-data hidden shrink-0 items-center gap-1 text-[11.5px] font-medium text-[var(--foreground-subtle)] transition-colors duration-200 ease-[var(--ease-out)] hover:text-[var(--foreground)] sm:inline-flex"
              >
                Full {topic.displayName} desk →
              </Link>
            </div>
          )}

          {stories.length > 0 ? (
            <div
              key={active}
              className="stagger grid gap-5 sm:grid-cols-2"
            >
              {stories.map((story, i) => (
                <StoryTile
                  key={story.slug}
                  story={story}
                  aspect="aspect-[16/10]"
                  showExcerpt={i < 2}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-[var(--radius-card)] border border-dashed border-[var(--border-strong)] bg-[var(--surface-elevated)]/60 px-6 py-14 text-center">
              <p className="font-display text-[26px] text-[var(--foreground)]">
                Quiet on this beat
              </p>
              <p className="text-body-sm mt-2 text-[var(--foreground-muted)]">
                Nothing new in {topic?.displayName ?? 'this topic'} yet. Stories
                appear as outlets file them.
              </p>
            </div>
          )}

          <Link
            href={`/${active}`}
            className="pill pill-outline group mt-7 lg:hidden"
          >
            Open {topic?.displayName ?? 'beat'} desk
            <ArrowRight className="nudge-arrow" />
          </Link>
        </div>
      </div>
    </Reveal>
  );
}
