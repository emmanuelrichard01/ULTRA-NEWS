"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Reveal } from './EditorialMotion';
import { topicHue, type StoryDetail } from '@/lib/types';

export interface WireBriefingSummary {
  itemCount: number;
  audioDurationSec: number | null;
  audioProvider: string | null;
  generatedAt: string | null;
}

export interface WireSourcesSummary {
  activeFeeds: number;
  totalFeeds: number;
  publisherCount: number;
}

interface WirePulseStripProps {
  stories: StoryDetail[];
  briefing?: WireBriefingSummary | null;
  sources?: WireSourcesSummary | null;
}

interface ActiveStorylineChip {
  slug: string;
  title: string;
  storyCount: number;
  maxOutlets: number;
  latestAt: number;
  category?: string;
}

const CONFLICT_DISPUTE_THRESHOLD = 0.25;

function formatDuration(sec?: number | null): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null;
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function extractActiveStorylines(stories: StoryDetail[]): ActiveStorylineChip[] {
  const bySlug = new Map<string, ActiveStorylineChip>();
  for (const story of stories) {
    const slug = story.storyline_slug?.trim();
    const title = story.storyline_title?.trim();
    if (!slug || !title) continue;

    const ts = new Date(story.last_updated_at || story.first_seen_at).getTime();
    const safeTs = Number.isFinite(ts) ? ts : 0;
    const existing = bySlug.get(slug);
    if (existing) {
      existing.storyCount += 1;
      existing.maxOutlets = Math.max(existing.maxOutlets, story.independent_count);
      if (safeTs > existing.latestAt) existing.latestAt = safeTs;
      if (!existing.category && story.categories?.[0]) existing.category = story.categories[0];
    } else {
      bySlug.set(slug, {
        slug,
        title,
        storyCount: 1,
        maxOutlets: story.independent_count,
        latestAt: safeTs,
        category: story.categories?.[0],
      });
    }
  }

  return [...bySlug.values()]
    .sort((a, b) => {
      if (b.storyCount !== a.storyCount) return b.storyCount - a.storyCount;
      if (b.maxOutlets !== a.maxOutlets) return b.maxOutlets - a.maxOutlets;
      return b.latestAt - a.latestAt;
    })
    .slice(0, 4);
}

/**
 * WirePulseStrip — calm, single-surface utility bar for the front page:
 * Today's audio briefing, live corroboration mix, and direct headline/URL verification.
 */
export default function WirePulseStrip({
  stories,
  briefing,
  sources,
}: WirePulseStripProps) {
  const router = useRouter();
  const [claim, setClaim] = useState('');

  const uniqueMap = new Map<string, StoryDetail>();
  for (const s of stories) {
    if (!uniqueMap.has(s.slug)) uniqueMap.set(s.slug, s);
  }
  const unique = [...uniqueMap.values()];
  const total = Math.max(unique.length, 1);
  const corroborated = unique.filter((s) => s.independent_count >= 3).length;
  const developing = unique.filter((s) => s.independent_count === 2).length;
  const single = unique.filter((s) => s.independent_count <= 1).length;

  const disputedCount = unique.filter(
    (s) =>
      typeof s.epistemic?.conflict_k === 'number' &&
      Number.isFinite(s.epistemic.conflict_k) &&
      s.epistemic.conflict_k >= CONFLICT_DISPUTE_THRESHOLD
  ).length;

  const activeStorylines = extractActiveStorylines(unique);

  const corrPct = (corroborated / total) * 100;
  const devPct = (developing / total) * 100;
  const singlePct = (single / total) * 100;
  const duration = formatDuration(briefing?.audioDurationSec);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = claim.trim();
    if (!trimmed) {
      router.push('/verify');
      return;
    }
    router.push(`/verify?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <Reveal as="section" className="min-w-0">
      <div
        aria-label="Daily briefing, wire corroboration mix, and claim verification"
        className="rounded-[14px] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-4 sm:px-6 sm:py-5"
      >
        <div className="grid gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1fr)_minmax(0,1.2fr)] lg:items-center lg:gap-7">
          {/* 1. Today's Briefing + Feed Uptime */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5">
            <Link
              href="/briefing"
              data-cursor="listen"
              className="group inline-flex items-center gap-3 text-left"
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--inverse)] text-[var(--inverse-foreground)] transition-opacity duration-150 group-hover:opacity-85"
                aria-hidden="true"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" className="translate-x-[1px]">
                  <path d="M8 5.14v14l11-7-11-7z" />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold leading-tight text-[var(--foreground)] transition-colors group-hover:text-[var(--accent)]">
                  Today&rsquo;s Briefing
                </span>
                <span className="font-data mt-0.5 block text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                  {briefing && briefing.itemCount > 0 ? `${briefing.itemCount} stories` : 'Daily digest'}
                  {duration ? ` · ${duration}` : ''}
                </span>
              </span>
            </Link>

            {sources && sources.totalFeeds > 0 && (
              <Link
                href="/sources"
                data-cursor="inspect"
                className="font-data inline-flex items-center gap-1.5 text-[11.5px] tabular-nums text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor:
                      sources.activeFeeds >= Math.floor(sources.totalFeeds * 0.85)
                        ? 'var(--verified-teal)'
                        : 'var(--signal-amber)',
                  }}
                  aria-hidden="true"
                />
                <span>{sources.activeFeeds}/{sources.totalFeeds} feeds</span>
              </Link>
            )}
          </div>

          {/* 2. Proportional Corroboration Mix */}
          <div className="min-w-0 border-t border-[var(--border)] pt-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
            <div
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
              role="img"
              aria-label={`Wire mix: ${corroborated} corroborated, ${developing} developing, ${single} single-origin`}
            >
              {corrPct > 0 && (
                <div
                  style={{ width: `${corrPct}%`, backgroundColor: 'var(--verified-teal)' }}
                  className="h-full border-r border-[var(--surface-elevated)] last:border-r-0"
                />
              )}
              {devPct > 0 && (
                <div
                  style={{ width: `${devPct}%`, backgroundColor: 'var(--signal-amber)' }}
                  className="h-full border-r border-[var(--surface-elevated)] last:border-r-0"
                />
              )}
              {singlePct > 0 && (
                <div
                  style={{ width: `${singlePct}%`, backgroundColor: 'var(--border-strong)' }}
                  className="h-full"
                />
              )}
            </div>
            <div className="font-data mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--foreground-muted)]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span>
                  <strong className="font-semibold text-[var(--foreground)]">{corroborated}</strong> confirmed
                </span>
                <span>
                  <strong className="font-semibold text-[var(--foreground)]">{developing}</strong> developing
                </span>
                <span>
                  <strong className="font-semibold text-[var(--foreground)]">{single}</strong> single
                </span>
                {disputedCount > 0 && (
                  <span className="font-medium text-[var(--wire-red)]">
                    · {disputedCount} disputed
                  </span>
                )}
              </div>
              <Link
                href="/track-record"
                className="text-[var(--foreground-subtle)] transition-colors hover:text-[var(--foreground)]"
              >
                Track record
              </Link>
            </div>
          </div>

          {/* 3. Instant Headline / URL Verification Input */}
          <form
            onSubmit={onSubmit}
            className="min-w-0 border-t border-[var(--border)] pt-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0"
          >
            <label htmlFor="frontpage-verify-input" className="sr-only">
              Verify a headline, claim, or article link
            </label>
            <div className="flex items-center gap-1.5 rounded-[10px] border border-[var(--border-strong)] bg-[var(--background)] p-1 pl-3 transition-colors focus-within:border-[var(--foreground)]">
              <input
                id="frontpage-verify-input"
                name="claim"
                type="text"
                autoComplete="off"
                value={claim}
                onChange={(e) => setClaim(e.target.value)}
                placeholder="Verify any headline, claim, or URL…"
                className="min-w-0 flex-1 bg-transparent py-1 text-[13px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none"
              />
              <button
                type="submit"
                data-cursor="verify"
                className="shrink-0 cursor-pointer rounded-[7px] bg-[var(--inverse)] px-3 py-1.5 text-[12px] font-medium text-[var(--inverse-foreground)] transition-opacity hover:opacity-85"
              >
                Verify
              </button>
            </div>
          </form>
        </div>

        {/* Active multi-day Storylines — rendered only when present */}
        {activeStorylines.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[var(--border)] pt-3.5 text-[12.5px]">
            <span className="shrink-0 text-[var(--foreground-subtle)]">Following:</span>
            <ul className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
              {activeStorylines.map((storyline) => (
                <li key={storyline.slug} className="min-w-0">
                  <Link
                    href={`/storyline/${storyline.slug}`}
                    data-cursor="read"
                    className="group inline-flex max-w-[16rem] items-center gap-1.5 text-[var(--foreground)] transition-colors hover:text-[var(--accent)]"
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor: storyline.category
                          ? topicHue(storyline.category)
                          : 'var(--verified-teal)',
                      }}
                    />
                    <span className="truncate font-medium group-hover:underline group-hover:underline-offset-2">
                      {storyline.title}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Reveal>
  );
}
