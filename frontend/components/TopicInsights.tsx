"use client";

import Link from 'next/link';
import { useState, type CSSProperties } from 'react';

import CorroborationMeter from '@/components/CorroborationMeter';
import { ArrowRight } from '@/components/icons';
import { BEAT_ORDER, formatRegionLabel } from '@/lib/beat-config';
import {
  CATEGORY_MAP,
  topicHue,
  type StoryDetail,
  type TopicPulse,
} from '@/lib/types';

interface TopicInsightsProps {
  category: string;
  stories: StoryDetail[];
  leads?: StoryDetail[];
  momentum?: StoryDetail[];
  totalCount: number;
  pulse?: TopicPulse | null;
  pulseGeneratedAt?: string | null;
}

const UTC_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const UTC_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

interface DayLabel {
  short: string;
  full: string;
  isToday: boolean;
}

/**
 * Deterministic UTC day labels derived solely from the server-provided
 * `pulseGeneratedAt` timestamp (never `Date.now()` or local `new Date()`),
 * preventing SSR/client hydration mismatches across time zones.
 */
function buildDayLabels(count: number, generatedAt?: string | null): DayLabel[] {
  const safeCount = Math.max(1, count);
  const parsedMs = generatedAt ? Date.parse(generatedAt) : Number.NaN;

  if (!Number.isFinite(parsedMs)) {
    return Array.from({ length: safeCount }, (_, i) => {
      const offset = safeCount - 1 - i;
      const label = offset === 0 ? 'Today' : `D-${offset}`;
      return { short: label, full: label, isToday: offset === 0 };
    });
  }

  const anchor = new Date(parsedMs);
  const y = anchor.getUTCFullYear();
  const m = anchor.getUTCMonth();
  const d = anchor.getUTCDate();

  return Array.from({ length: safeCount }, (_, i) => {
    const offset = safeCount - 1 - i;
    const dt = new Date(Date.UTC(y, m, d - offset));
    const wd = UTC_WEEKDAYS[dt.getUTCDay()];
    const mo = UTC_MONTHS[dt.getUTCMonth()];
    const dayNum = dt.getUTCDate();
    const isToday = offset === 0;
    return {
      short: isToday ? 'Today' : wd,
      full: isToday ? `Today (${mo} ${dayNum} UTC)` : `${wd}, ${mo} ${dayNum}`,
      isToday,
    };
  });
}

function dedupeStories(lists: StoryDetail[][]): StoryDetail[] {
  const seen = new Set<string>();
  const out: StoryDetail[] = [];
  for (const list of lists) {
    for (const story of list) {
      if (seen.has(story.slug)) continue;
      seen.add(story.slug);
      out.push(story);
    }
  }
  return out;
}

/**
 * TopicInsights — 2-row Reuters/Bloomberg Beat Intelligence Suite for `/[category]`.
 *
 * Row 1 (3-column unified telemetry panel):
 *   1. Interactive 7-day Beat Velocity SVG chart (bars + monotone Bezier trend
 *      curve + dotted rolling average reference line + exact day readout).
 *   2. Confirmation & Originality telemetry (confirmed/corroborated today,
 *      original-reporting hairline bar, and 7-day active regions).
 *   3. Leading the Beat + Accelerating Right Now (beat-scoped momentum stories).
 *
 * Row 2 (3 modular panels):
 *   1. Corroboration Mix computed over the deduplicated page pool (leads + feed).
 *   2. Leading Newsrooms on This Beat (links directly to `/sources/[domain]`).
 *   3. Where This Beat Intersects (co-occurrence network + beat briefing CTA).
 */
export default function TopicInsights({
  category,
  stories,
  leads = [],
  momentum = [],
  totalCount,
  pulse = null,
  pulseGeneratedAt = null,
}: TopicInsightsProps) {
  const topic = CATEGORY_MAP[category];
  if (!topic || (stories.length === 0 && leads.length === 0 && !pulse)) {
    return null;
  }

  const hue = topicHue(category);
  const name = topic.displayName;
  const lower = name.toLowerCase();

  // Deduplicate hero leads + page-1 feed so Corroboration Mix never contradicts
  // the hero stories rendered immediately below this suite.
  const pool = dedupeStories([leads, stories]);
  const n = pool.length;
  const single = pool.filter((s) => s.independent_count <= 1).length;
  const confirmed = pool.filter((s) => s.independent_count === 2).length;
  const corroborated = pool.filter((s) => s.independent_count >= 3).length;
  const confirmedPctPage = n > 0 ? Math.round(((confirmed + corroborated) / n) * 100) : 0;

  const mix = [
    { label: '3+ Corroborated', value: corroborated, color: 'var(--verified-teal)' },
    { label: '2 Confirmed', value: confirmed, color: 'var(--signal-amber)' },
    { label: '1 Single-origin', value: single, color: 'var(--border-strong)' },
  ];

  // Originality ratio: prefer backend 7-day aggregate, fall back to deduplicated page pool.
  let originalityRatio: number | null = null;
  let originalitySource = '';
  if (typeof pulse?.original_ratio === 'number' && Number.isFinite(pulse.original_ratio)) {
    originalityRatio = Math.min(1, Math.max(0, pulse.original_ratio));
    originalitySource = '7-day beat share';
  } else if (n > 0) {
    const totalOutlets = pool.reduce((sum, s) => sum + Math.max(0, s.independent_count), 0);
    if (totalOutlets > 0) {
      const totalOriginal = pool.reduce(
        (sum, s) =>
          sum +
          Math.min(
            Math.max(0, s.independent_count),
            Math.max(0, s.original_reporting_count ?? s.independent_count)
          ),
        0
      );
      originalityRatio = Math.min(1, Math.max(0, totalOriginal / totalOutlets));
      originalitySource = `across ${n} stories on page`;
    }
  }
  const originalityPct = originalityRatio !== null ? Math.round(originalityRatio * 100) : null;

  // Leading publishers: prefer backend 7-day domain-grouped list, fall back to page sources.
  const backendPublishers = (pulse?.top_publishers ?? []).filter(
    (p) => p && typeof p.name === 'string' && p.count > 0
  );
  const usingBackendPublishers = backendPublishers.length > 0;
  const publishers: { name: string; domain: string; count: number }[] = usingBackendPublishers
    ? backendPublishers.slice(0, 5)
    : (() => {
        const counts = new Map<string, number>();
        for (const s of pool) {
          const uniqueInStory = new Set(s.sources ?? []);
          for (const outlet of uniqueInStory) {
            counts.set(outlet, (counts.get(outlet) ?? 0) + 1);
          }
        }
        return [...counts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([pubName, count]) => ({ name: pubName, domain: '', count }));
      })();
  const maxPublisherCount = publishers[0]?.count ?? 1;

  // Active geographic footprint from backend telemetry.
  const activeRegions = (pulse?.active_regions ?? [])
    .map((r) => r.trim())
    .filter(Boolean);

  // Beat-scoped accelerating stories (avoid repeating the exact pulse.leading story).
  const withoutLead = momentum.filter((s) => s.slug !== pulse?.leading?.slug);
  const accelerating = (withoutLead.length > 0 ? withoutLead : momentum).slice(0, 3);

  // Related beats for co-occurrence intersections.
  const related = (pulse?.related ?? []).filter(
    (slug) => slug !== category && Boolean(CATEGORY_MAP[slug])
  );
  const peerBeats = BEAT_ORDER.filter(
    (slug) => slug !== category && !related.includes(slug)
  );

  const confirmedTodayPct =
    pulse && pulse.today > 0
      ? Math.min(100, Math.round((pulse.confirmed_today / pulse.today) * 100))
      : 0;

  return (
    <section
      aria-label={`${name} beat intelligence`}
      className="mb-10 min-w-0 space-y-4"
      style={{ '--beat': hue } as CSSProperties}
    >
      {/* ----------------------------------------- Row 1: Unified Telemetry Suite */}
      {pulse ? (
        <div className="grid min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] lg:grid-cols-[minmax(0,1.22fr)_minmax(0,0.96fr)_minmax(0,1.18fr)]">
          {/* Col 1: 7-Day Interactive Beat Velocity SVG Chart */}
          <div className="min-w-0 p-5 sm:p-6">
            <div className="flex items-center justify-between gap-2">
              <p className="eyebrow inline-flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: 'var(--beat)' }}
                />
                7-day beat velocity
              </p>
              <span className="font-data text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                UTC daily
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-1">
              <p className="font-display text-[48px] leading-[0.86] tabular-nums text-[var(--foreground)] sm:text-[54px]">
                {pulse.today}
              </p>
              <Pace change={pulse.change} average={pulse.daily_average} />
            </div>
            <VelocityChart
              days={pulse.days}
              average={pulse.daily_average}
              generatedAt={pulseGeneratedAt}
              beatName={name}
            />
          </div>

          {/* Col 2: Confirmation & Originality Telemetry */}
          <div className="flex min-w-0 flex-col justify-between border-t border-[var(--border)] p-5 sm:p-6 lg:border-l lg:border-t-0">
            <div>
              <p className="eyebrow">Confirmation &amp; originality</p>
              <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-display text-[40px] leading-none tabular-nums text-[var(--verified-teal)]">
                  {pulse.confirmed_today}
                </span>
                <span className="text-[13px] text-[var(--foreground-muted)]">
                  of {pulse.today}
                </span>
                {pulse.today > 0 && (
                  <span className="font-data rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--verified-teal)]">
                    {confirmedTodayPct}%
                  </span>
                )}
              </div>
              <p className="mt-2 text-[12.5px] leading-snug text-[var(--foreground-muted)]">
                {pulse.today === 0
                  ? `No new ${lower} stories in the last 24 hours.`
                  : pulse.confirmed_today === 0
                  ? 'No story here is confirmed by a second newsroom yet.'
                  : 'confirmed by two or more independent newsrooms.'}
              </p>

              {typeof pulse.corroborated_today === 'number' && (
                <div className="mt-2.5 flex items-center gap-2">
                  <span className="font-data inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--border)] bg-[var(--background)] px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--foreground-muted)]">
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]"
                    />
                    <strong className="font-semibold text-[var(--foreground)]">
                      {pulse.corroborated_today}
                    </strong>{' '}
                    corroborated (3+)
                  </span>
                </div>
              )}
            </div>

            <div className="mt-5 space-y-4">
              {originalityPct !== null && (
                <div className="border-t border-[var(--border)] pt-3.5">
                  <div className="mb-1.5 flex items-baseline justify-between gap-2">
                    <span className="font-data text-[10px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                      Originality index
                    </span>
                    <span className="font-data text-[11.5px] font-semibold tabular-nums text-[var(--verified-teal)]">
                      {originalityPct}% original
                    </span>
                  </div>
                  <div
                    className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                    role="img"
                    aria-label={`${originalityPct}% original reporting (${originalitySource})`}
                  >
                    <span
                      className="h-full bg-[var(--verified-teal)] transition-[width] duration-700"
                      style={{ width: `${originalityPct}%` }}
                    />
                    {originalityPct < 100 && (
                      <span
                        className="h-full bg-[var(--signal-amber)] transition-[width] duration-700"
                        style={{ width: `${100 - originalityPct}%` }}
                      />
                    )}
                  </div>
                  <p className="font-data mt-1 text-[10.5px] text-[var(--foreground-subtle)]">
                    {originalityPct}% original reporting · {originalitySource}
                  </p>
                </div>
              )}

              {activeRegions.length > 0 && (
                <div className="border-t border-[var(--border)] pt-3">
                  <p className="font-data mb-1.5 text-[10px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                    Active regions · 7d
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {activeRegions.slice(0, 6).map((region) => (
                      <span
                        key={region}
                        className="font-data rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)] px-2 py-0.5 text-[10px] text-[var(--foreground-muted)]"
                      >
                        {formatRegionLabel(region)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Col 3: Leading the Beat + Accelerating Right Now */}
          <div className="flex min-w-0 flex-col border-t border-[var(--border)] p-5 sm:p-6 lg:border-l lg:border-t-0">
            <div>
              <p className="eyebrow">Leading the beat</p>
              {pulse.leading ? (
                <Link href={`/story/${pulse.leading.slug}`} className="group mt-3 block">
                  <CorroborationMeter outlets={pulse.leading.independent_count} size="sm" />
                  <span className="font-display mt-2 line-clamp-2 block text-[21px] leading-[1.14] text-balance text-[var(--foreground)] transition-colors group-hover:text-[var(--accent)]">
                    {pulse.leading.title}
                  </span>
                  <span className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-[var(--foreground-muted)] group-hover:text-[var(--foreground)]">
                    Read the evidence <ArrowRight size={12} className="nudge-arrow" />
                  </span>
                </Link>
              ) : (
                <p className="mt-3 text-[13px] text-[var(--foreground-muted)]">
                  Quiet today — the latest corroborated coverage is below.
                </p>
              )}
            </div>

            <div className="mt-4 border-t border-[var(--border)] pt-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="font-data text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                  Accelerating right now
                </p>
                <span className="font-data text-[10px] text-[var(--foreground-subtle)]">
                  12h pickup
                </span>
              </div>
              {accelerating.length > 0 ? (
                <ul className="divide-y divide-[var(--border)]">
                  {accelerating.map((story) => (
                    <li key={story.slug} className="py-2 first:pt-0 last:pb-0">
                      <Link
                        href={`/story/${story.slug}`}
                        className="group flex items-start justify-between gap-2.5"
                      >
                        <span className="line-clamp-2 min-w-0 flex-1 text-[12.5px] leading-snug text-[var(--foreground-muted)] transition-colors group-hover:text-[var(--foreground)]">
                          {story.title}
                        </span>
                        <span className="font-data shrink-0 whitespace-nowrap pt-0.5 text-right text-[10.5px] tabular-nums">
                          {story.recent_outlets && story.recent_outlets > 0 ? (
                            <span
                              className="inline-flex items-center rounded-[4px] border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 font-semibold"
                              style={{
                                color:
                                  story.independent_count >= 3
                                    ? 'var(--verified-teal)'
                                    : 'var(--signal-amber)',
                              }}
                            >
                              +{story.recent_outlets} / 12h
                            </span>
                          ) : (
                            <span className="text-[var(--foreground-subtle)]">
                              {story.independent_count}×
                            </span>
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="font-data text-[11px] text-[var(--foreground-subtle)]">
                  No beat stories accelerating inside the 12-hour window.
                </p>
              )}
            </div>
          </div>
        </div>
      ) : (
        accelerating.length > 0 && (
          <div className="min-w-0 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="eyebrow">Accelerating right now</p>
              <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                12h pickup
              </span>
            </div>
            <ul className="grid gap-3 md:grid-cols-3">
              {accelerating.map((story) => (
                <li key={story.slug} className="min-w-0">
                  <Link
                    href={`/story/${story.slug}`}
                    className="group flex h-full flex-col justify-between gap-2 rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--background)] p-3 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <span className="line-clamp-2 text-[13px] leading-snug text-[var(--foreground)] group-hover:text-[var(--accent)]">
                      {story.title}
                    </span>
                    <span className="font-data flex items-center justify-between text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      <span>{story.independent_count} independent</span>
                      {story.recent_outlets && story.recent_outlets > 0 ? (
                        <span
                          className="font-semibold"
                          style={{
                            color:
                              story.independent_count >= 3
                                ? 'var(--verified-teal)'
                                : 'var(--signal-amber)',
                          }}
                        >
                          +{story.recent_outlets} / 12h
                        </span>
                      ) : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )
      )}

      {/* -------------------------------------- Row 2: 3 Modular Intelligence Panels */}
      <div className="grid min-w-0 gap-4 md:grid-cols-3">
        {/* Panel 1: Corroboration Mix */}
        <div className="flex min-w-0 flex-col rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--background)] p-5">
          <p className="eyebrow">Corroboration mix</p>
          {n > 0 ? (
            <>
              <p className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-display text-[38px] leading-none tabular-nums text-[var(--foreground)]">
                  {confirmedPctPage}%
                </span>
                <span className="text-[12.5px] text-[var(--foreground-muted)]">
                  of {n} deduplicated {n === 1 ? 'story' : 'stories'} confirmed
                </span>
              </p>

              <div
                className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                role="img"
                aria-label={`Corroboration breakdown: ${corroborated} corroborated, ${confirmed} confirmed, ${single} single-origin`}
              >
                {mix.map((m) =>
                  m.value > 0 ? (
                    <span
                      key={m.label}
                      className="h-full transition-[width] duration-700"
                      style={{
                        width: `${(m.value / n) * 100}%`,
                        backgroundColor: m.color,
                      }}
                    />
                  ) : null
                )}
              </div>

              <ul className="mt-3.5 space-y-1.5">
                {mix.map((m) => (
                  <li
                    key={m.label}
                    className="flex items-center justify-between gap-2 text-[12px]"
                  >
                    <span className="flex items-center gap-2 text-[var(--foreground-muted)]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: m.color }}
                        aria-hidden="true"
                      />
                      {m.label}
                    </span>
                    <span className="font-data tabular-nums text-[var(--foreground)]">
                      {m.value}
                      <span className="ml-1 text-[var(--foreground-subtle)]">
                        ({Math.round((m.value / n) * 100)}%)
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-3 text-[13px] text-[var(--foreground-muted)]">
              No stories loaded on this beat yet.
            </p>
          )}
          <p className="font-data mt-auto border-t border-[var(--border)] pt-3 text-[11px] text-[var(--foreground-subtle)]">
            {totalCount.toLocaleString('en-US')} {lower} stories on the wire in total
          </p>
        </div>

        {/* Panel 2: Leading Newsrooms on This Beat */}
        <div className="flex min-w-0 flex-col rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--background)] p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="eyebrow">Leading newsrooms</p>
            <span className="font-data text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
              {usingBackendPublishers ? '7d share' : 'this page'}
            </span>
          </div>

          {publishers.length > 0 ? (
            <ul className="mt-4 space-y-3">
              {publishers.map((pub) => {
                const widthPct = Math.max(4, Math.round((pub.count / maxPublisherCount) * 100));
                const nameClass =
                  'truncate text-[13px] font-medium text-[var(--foreground)] transition-colors';
                return (
                  <li key={`${pub.domain || pub.name}`} className="min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      {pub.domain ? (
                        <Link
                          href={`/sources/${encodeURIComponent(pub.domain)}`}
                          className={`${nameClass} group inline-flex min-w-0 items-center gap-1 hover:text-[var(--accent)] hover:underline`}
                          title={`Open ${pub.name} source profile`}
                        >
                          <span className="truncate">{pub.name}</span>
                        </Link>
                      ) : (
                        <span className={`${nameClass} min-w-0`}>{pub.name}</span>
                      )}
                      <span className="font-data shrink-0 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                        {pub.count} {pub.count === 1 ? 'story' : 'stories'}
                      </span>
                    </div>
                    <div
                      className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                      aria-hidden="true"
                    >
                      <span
                        className="block h-full rounded-full transition-[width] duration-700"
                        style={{ width: `${widthPct}%`, backgroundColor: 'var(--beat)' }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-4 text-[13px] text-[var(--foreground-muted)]">
              Publisher attribution appears as stories enter this beat.
            </p>
          )}
        </div>

        {/* Panel 3: Where This Beat Intersects */}
        <div className="flex min-w-0 flex-col rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5">
          <p className="eyebrow">Where this beat intersects</p>

          {related.length > 0 ? (
            <>
              <p className="mt-2.5 text-[12px] leading-snug text-[var(--foreground-muted)]">
                Co-occurrence across stories tagged on both desks this week.
              </p>
              <ul className="mt-3.5 space-y-2">
                {related.map((relSlug) => {
                  const relName = CATEGORY_MAP[relSlug]?.displayName ?? relSlug;
                  const relHue = topicHue(relSlug);
                  return (
                    <li key={relSlug}>
                      <Link
                        href={`/${relSlug}`}
                        className="group flex items-center justify-between gap-2 rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-[12.5px] transition-colors hover:border-[var(--border-strong)]"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="inline-flex shrink-0 items-center" aria-hidden="true">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: 'var(--beat)' }}
                            />
                            <span className="h-px w-2.5 bg-[var(--border-strong)]" />
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: relHue }}
                            />
                          </span>
                          <span className="truncate text-[var(--foreground-muted)] transition-colors group-hover:text-[var(--foreground)]">
                            <strong className="font-medium text-[var(--foreground)]">{name}</strong>
                            <span className="mx-1.5 text-[var(--foreground-subtle)]" aria-hidden="true">
                              ↔
                            </span>
                            <strong className="font-medium text-[var(--foreground)]">{relName}</strong>
                          </span>
                        </span>
                        <ArrowRight
                          size={12}
                          className="nudge-arrow shrink-0 text-[var(--foreground-subtle)] group-hover:text-[var(--foreground)]"
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <div className="mt-3">
              <p className="mb-2.5 text-[12px] text-[var(--foreground-muted)]">
                Explore adjacent desks across the wire.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {peerBeats.slice(0, 5).map((slug) => (
                  <Link
                    key={slug}
                    href={`/${slug}`}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)] px-2.5 py-1 text-[12px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: topicHue(slug) }}
                    />
                    {CATEGORY_MAP[slug]?.displayName ?? slug}
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="mt-auto pt-4">
            <Link
              href={`/briefing?topic=${encodeURIComponent(category)}`}
              className="group flex items-center justify-between gap-2 border-t border-[var(--border)] pt-3.5 text-[13px] font-medium text-[var(--foreground)] transition-colors hover:text-[var(--accent)]"
            >
              <span>Read {name} briefing</span>
              <ArrowRight size={14} className="nudge-arrow shrink-0" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Today's volume against the beat's 6-day baseline, in words. */
function Pace({ change, average }: { change: number | null; average: number }) {
  if (change === null || !Number.isFinite(change)) {
    return (
      <p className="pb-1 text-[12.5px] text-[var(--foreground-muted)]">
        stories in the last 24 hours
      </p>
    );
  }
  const ratio = change + 1;
  const [label, tone] =
    ratio >= 1.5
      ? [`${ratio.toFixed(1)}× usual pace`, 'var(--beat)']
      : ratio >= 1.15
      ? [`+${Math.round(change * 100)}% vs usual pace`, 'var(--beat)']
      : ratio > 0.85
      ? ['About usual pace', 'var(--foreground-muted)']
      : [`${Math.round(change * 100)}% vs usual pace`, 'var(--foreground-subtle)'];
  return (
    <div className="pb-1">
      <p className="text-[13.5px] font-medium" style={{ color: tone }}>
        {label}
      </p>
      <p className="font-data mt-0.5 text-[11px] text-[var(--foreground-subtle)]">
        norm {average.toLocaleString('en-US', { maximumFractionDigits: 1 })} / day
      </p>
    </div>
  );
}

const CHART_W = 280;
const CHART_H = 114;
const CPAD = { top: 20, right: 8, bottom: 22, left: 8 };

/**
 * Interactive 7-day SVG velocity chart: bars + non-overshooting horizontal-
 * tangent Bezier trend curve + dotted rolling average reference line + exact
 * hover/focus/tap readout bar directly beneath (never clipped on mobile).
 */
function VelocityChart({
  days,
  average,
  generatedAt,
  beatName,
}: {
  days: number[];
  average: number;
  generatedAt?: string | null;
  beatName: string;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const series = days.length > 0 ? days : [0];
  const labels = buildDayLabels(series.length, generatedAt);

  const plotW = CHART_W - CPAD.left - CPAD.right;
  const plotH = CHART_H - CPAD.top - CPAD.bottom;
  const baselineY = CPAD.top + plotH;

  const peak = Math.max(0, ...series);
  const maxVal = Math.max(1, peak, average > 0 ? average * 1.15 : 0);
  const slotW = plotW / series.length;
  const barW = Math.min(26, slotW * 0.56);

  const points = series.map((value, i) => {
    const cx = CPAD.left + slotW * i + slotW / 2;
    const rawH = (value / maxVal) * plotH;
    const barH = value > 0 ? Math.max(3, rawH) : 1.5;
    const cy = baselineY - rawH;
    return {
      i,
      value,
      cx,
      cy,
      barX: cx - barW / 2,
      barY: baselineY - barH,
      barH,
      label: labels[i],
    };
  });

  // Smooth horizontal-tangent cubic Bezier curve — zero overshoot past peaks or 0.
  const trendPath = points
    .map((pt, i) => {
      if (i === 0) return `M ${pt.cx.toFixed(1)} ${pt.cy.toFixed(1)}`;
      const prev = points[i - 1];
      const midX = ((prev.cx + pt.cx) / 2).toFixed(1);
      return `C ${midX} ${prev.cy.toFixed(1)}, ${midX} ${pt.cy.toFixed(1)}, ${pt.cx.toFixed(1)} ${pt.cy.toFixed(1)}`;
    })
    .join(' ');

  const avgY =
    average > 0 ? Math.max(CPAD.top, Math.min(baselineY, baselineY - (average / maxVal) * plotH)) : null;

  const activePoint = activeIndex !== null ? points[activeIndex] ?? null : null;
  const deltaVsAvg =
    activePoint && average > 0 ? activePoint.value - average : null;

  return (
    <figure
      className="mt-4 min-w-0"
      aria-label={`${beatName} 7-day story counts: ${series.join(', ')}`}
      onMouseLeave={() => setActiveIndex(null)}
    >
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="h-auto w-full overflow-visible"
        role="group"
        aria-label={`Interactive ${series.length}-day beat velocity chart`}
      >
        {/* Plot baseline */}
        <line
          x1={CPAD.left}
          x2={CHART_W - CPAD.right}
          y1={baselineY}
          y2={baselineY}
          stroke="var(--border)"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />

        {/* Dotted 7-day rolling average reference line */}
        {avgY !== null && (
          <g aria-hidden="true">
            <line
              x1={CPAD.left}
              x2={CHART_W - CPAD.right}
              y1={avgY}
              y2={avgY}
              stroke="var(--foreground-subtle)"
              strokeWidth="1"
              strokeDasharray="3 3"
              opacity="0.7"
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={CHART_W - CPAD.right}
              y={avgY < CPAD.top + 10 ? avgY + 10 : avgY - 4}
              textAnchor="end"
              className="font-data"
              fontSize="8.5"
              fill="var(--foreground-subtle)"
            >
              avg {average.toFixed(1)}
            </text>
          </g>
        )}

        {/* Daily volume bars */}
        {points.map((pt) => {
          const isHovered = activeIndex === pt.i;
          const isToday = pt.label.isToday;
          return (
            <rect
              key={`bar-${pt.i}`}
              x={pt.barX}
              y={pt.barY}
              width={barW}
              height={pt.barH}
              rx="3"
              fill={isToday || isHovered ? 'var(--beat)' : 'var(--border-strong)'}
              fillOpacity={
                isHovered
                  ? 0.96
                  : isToday
                  ? 0.85
                  : 0.36 + (pt.i / Math.max(1, points.length - 1)) * 0.3
              }
              className="transition-opacity duration-150"
            />
          );
        })}

        {/* Smooth trend curve */}
        {points.length > 1 && (
          <path
            d={trendPath}
            fill="none"
            stroke="var(--beat)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.92"
            pointerEvents="none"
          />
        )}

        {/* Curve nodes + active value badge */}
        {points.map((pt) => {
          const isHovered = activeIndex === pt.i;
          const isToday = pt.label.isToday;
          return (
            <g key={`node-${pt.i}`} pointerEvents="none">
              {isHovered && (
                <circle
                  cx={pt.cx}
                  cy={pt.cy}
                  r="6"
                  fill="var(--beat)"
                  opacity="0.2"
                />
              )}
              <circle
                cx={pt.cx}
                cy={pt.cy}
                r={isHovered ? 3.5 : isToday ? 2.8 : 1.9}
                fill={isToday || isHovered ? 'var(--beat)' : 'var(--surface-elevated)'}
                stroke="var(--beat)"
                strokeWidth="1.5"
              />
              {isHovered && (
                <text
                  x={pt.cx}
                  y={Math.max(10, pt.cy - 9)}
                  textAnchor="middle"
                  className="font-data"
                  fontSize="9.5"
                  fontWeight="600"
                  fill="var(--foreground)"
                >
                  {pt.value}
                </text>
              )}
            </g>
          );
        })}

        {/* Day labels */}
        {points.map((pt) => (
          <text
            key={`lbl-${pt.i}`}
            x={pt.cx}
            y={CHART_H - 5}
            textAnchor="middle"
            className="font-data"
            fontSize="9"
            fontWeight={pt.label.isToday || activeIndex === pt.i ? '600' : '400'}
            fill={
              pt.label.isToday || activeIndex === pt.i
                ? 'var(--foreground)'
                : 'var(--foreground-subtle)'
            }
          >
            {pt.label.short}
          </text>
        ))}

        {/* Full-column accessible hover/focus/tap targets */}
        {points.map((pt) => (
          <rect
            key={`hit-${pt.i}`}
            x={CPAD.left + slotW * pt.i}
            y={0}
            width={slotW}
            height={CHART_H}
            fill="transparent"
            tabIndex={0}
            role="button"
            aria-label={`${pt.label.full}: ${pt.value} ${pt.value === 1 ? 'story' : 'stories'}`}
            onMouseEnter={() => setActiveIndex(pt.i)}
            onFocus={() => setActiveIndex(pt.i)}
            onBlur={() => setActiveIndex(null)}
            onClick={() =>
              setActiveIndex((prev) => (prev === pt.i ? null : pt.i))
            }
            className="cursor-pointer focus:outline-none focus-visible:stroke-[var(--accent)] focus-visible:stroke-[1.5]"
          />
        ))}
      </svg>

      {/* Fixed-height inline readout strip (zero layout shift, zero mobile clip) */}
      <figcaption className="font-data mt-1 flex min-h-[1.25rem] items-center justify-between gap-2 text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
        {activePoint ? (
          <>
            <span className="truncate text-[var(--foreground)]">
              {activePoint.label.full} ·{' '}
              <strong>
                {activePoint.value} {activePoint.value === 1 ? 'story' : 'stories'}
              </strong>
            </span>
            {deltaVsAvg !== null && (
              <span
                className="shrink-0 font-medium"
                style={{
                  color:
                    deltaVsAvg >= 0.5
                      ? 'var(--beat)'
                      : 'var(--foreground-muted)',
                }}
              >
                {deltaVsAvg >= 0 ? '+' : ''}
                {deltaVsAvg.toFixed(1)} vs norm
              </span>
            )}
          </>
        ) : (
          <>
            <span>Hover or tap a day for counts</span>
            <span>peak {peak}</span>
          </>
        )}
      </figcaption>
    </figure>
  );
}
