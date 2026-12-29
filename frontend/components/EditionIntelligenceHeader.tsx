"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { CATEGORY_MAP, topicHue, type StoryDetail } from '@/lib/types';

interface EditionIntelligenceHeaderProps {
  variant: 'record' | 'developing';
  stories: StoryDetail[];
  /**
   * `rail`: seated beside the opening hero (`/record`) or as a sticky velocity
   *         desk rail beside ranked stories (`/developing`) so the first story
   *         is immediately visible inside the opening `svh`.
   * `band`: compact full-width editorial card.
   */
  layout?: 'band' | 'rail';
}

/**
 * EditionIntelligenceHeader — bespoke editorial data visualizations for
 * The Record (`/record`) and Developing (`/developing`).
 *
 * - `record`: Corroboration Depth Distribution (interactive bar chart),
 *   aggregate Originality Index (original vs wire-reprint ratio), and Beat Share.
 * - `developing`: Momentum Scatter / Velocity Radar (log-scaled age vs 12h
 *   outlet pickup velocity, bubble size = total outlets) + Crossing Watch
 *   highlighting 2-outlet stories closest to entering The Record (`3+`).
 */
export default function EditionIntelligenceHeader({
  variant,
  stories,
  layout = 'band',
}: EditionIntelligenceHeaderProps) {
  if (stories.length < 3) return null;

  return variant === 'record' ? (
    <RecordIntelligence stories={stories} layout={layout} />
  ) : (
    <DevelopingRadar stories={stories} layout={layout} />
  );
}

/* ============================================================================
 * 1. THE RECORD — Corroboration Depth Distribution & Originality Index
 * ============================================================================ */

const DEPTH_BINS = [
  { id: '3-4', label: '3–4 outlets', short: '3–4', min: 3, max: 4 },
  { id: '5-7', label: '5–7 outlets', short: '5–7', min: 5, max: 7 },
  { id: '8-12', label: '8–12 outlets', short: '8–12', min: 8, max: 12 },
  { id: '13+', label: '13+ outlets', short: '13+', min: 13, max: Infinity },
] as const;

function RecordIntelligence({
  stories,
  layout,
}: {
  stories: StoryDetail[];
  layout: 'band' | 'rail';
}) {
  const [selectedBin, setSelectedBin] = useState<string | null>(null);
  const isRail = layout === 'rail';

  const metrics = useMemo(() => {
    const bins = DEPTH_BINS.map((b) => {
      const items = stories.filter(
        (s) => s.independent_count >= b.min && s.independent_count <= b.max
      );
      return { ...b, items, count: items.length };
    });
    const maxBin = Math.max(...bins.map((b) => b.count), 1);

    const totalPublishers = stories.reduce(
      (sum, s) => sum + s.independent_count,
      0
    );
    const totalOriginal = stories.reduce(
      (sum, s) => sum + (s.original_reporting_count ?? s.independent_count),
      0
    );
    const origPct =
      totalPublishers > 0
        ? Math.min(100, Math.round((totalOriginal / totalPublishers) * 100))
        : 100;
    const medianOutlets = (() => {
      const sorted = stories
        .map((s) => s.independent_count)
        .sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0
        ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
        : sorted[mid];
    })();
    const deepest = Math.max(...stories.map((s) => s.independent_count), 0);

    const beatCounts = new Map<string, number>();
    for (const s of stories) {
      const primary = s.categories?.[0];
      if (primary && CATEGORY_MAP[primary]) {
        beatCounts.set(primary, (beatCounts.get(primary) ?? 0) + 1);
      }
    }
    const topBeats = [...beatCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([slug, count]) => ({
        slug,
        name: CATEGORY_MAP[slug].displayName,
        count,
        pct: Math.round((count / stories.length) * 100),
      }));

    return {
      bins,
      maxBin,
      totalPublishers,
      totalOriginal,
      origPct,
      medianOutlets,
      deepest,
      topBeats,
    };
  }, [stories]);

  const activeBin = selectedBin
    ? metrics.bins.find((b) => b.id === selectedBin) ?? null
    : null;

  return (
    <section
      aria-label="The Record corroboration analytics"
      className={`relative overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] shadow-[var(--shadow-sm)] ${
        isRail
          ? 'flex h-full flex-col justify-between p-5'
          : 'mb-7 p-5 sm:p-6'
      }`}
    >
      <div
        className="prism-hairline absolute inset-x-0 top-0 opacity-75"
        aria-hidden="true"
      />

      <div
        className={
          isRail
            ? 'scroll-slim flex min-h-0 flex-1 flex-col justify-between gap-4 overflow-y-auto'
            : 'grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-10'
        }
      >
        {/* Corroboration Depth Histogram */}
        <div className="min-w-0">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="font-data text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Corroboration depth
              </p>
              <p className="font-data mt-0.5 text-[11.5px] tabular-nums text-[var(--foreground-muted)]">
                Median{' '}
                <strong className="text-[var(--foreground)]">
                  {metrics.medianOutlets}
                </strong>{' '}
                outlets · Deepest{' '}
                <strong className="text-[var(--verified-teal)]">
                  {metrics.deepest}
                </strong>
              </p>
            </div>
            {activeBin && (
              <button
                type="button"
                onClick={() => setSelectedBin(null)}
                className="font-data cursor-pointer text-[10.5px] text-[var(--foreground-subtle)] underline underline-offset-2 transition-colors hover:text-[var(--foreground)]"
              >
                Clear
              </button>
            )}
          </div>

          <div className="grid grid-cols-4 gap-2">
            {metrics.bins.map((bin) => {
              const heightPct =
                bin.count > 0
                  ? Math.max(14, Math.round((bin.count / metrics.maxBin) * 100))
                  : 4;
              const isSelected = selectedBin === bin.id;
              const share = Math.round((bin.count / stories.length) * 100);
              return (
                <button
                  key={bin.id}
                  type="button"
                  data-cursor="inspect"
                  onClick={() =>
                    setSelectedBin((prev) => (prev === bin.id ? null : bin.id))
                  }
                  disabled={bin.count === 0}
                  aria-pressed={isSelected}
                  className={`group flex cursor-pointer flex-col items-stretch rounded-[8px] border p-2 text-left transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:cursor-default disabled:opacity-40 ${
                    isSelected
                      ? 'border-[var(--verified-teal)] bg-[var(--verified-teal)]/10'
                      : 'border-[var(--border)] bg-[var(--background)]/75 hover:border-[var(--border-hover)] hover:bg-[var(--background)]'
                  }`}
                >
                  <div className="mb-1.5 flex h-12 items-end">
                    <div
                      className="w-full rounded-[2px] transition-[height,opacity,background-color] duration-300 ease-[var(--ease-out)]"
                      style={{
                        height: `${heightPct}%`,
                        backgroundColor:
                          bin.id === '13+' || bin.id === '8-12' || isSelected
                            ? 'var(--verified-teal)'
                            : 'color-mix(in srgb, var(--verified-teal) 56%, transparent)',
                      }}
                    />
                  </div>
                  <span className="font-data text-[13.5px] font-semibold leading-none tabular-nums text-[var(--foreground)]">
                    {bin.count}
                  </span>
                  <span className="font-data mt-1 text-[9.5px] tabular-nums text-[var(--foreground-subtle)]">
                    {bin.short} · {share}%
                  </span>
                </button>
              );
            })}
          </div>

          {activeBin && activeBin.items.length > 0 && (
            <div className="scroll-slim mt-3 max-h-28 overflow-y-auto border-l-2 border-[var(--verified-teal)] pl-3">
              <p className="font-data mb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--verified-teal)]">
                {activeBin.label} ({activeBin.count})
              </p>
              <ul className="space-y-1">
                {activeBin.items.slice(0, 3).map((s) => (
                  <li key={s.slug} className="truncate text-[12px]">
                    <Link
                      href={`/story/${s.slug}`}
                      data-cursor="read"
                      className="text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] hover:underline"
                    >
                      <span className="font-data mr-1.5 text-[10.5px] font-semibold tabular-nums text-[var(--verified-teal)]">
                        {s.independent_count}×
                      </span>
                      {s.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Originality Index + Top Beats */}
        <div
          className={`flex flex-col justify-between gap-4 border-t border-[var(--border)] pt-4 ${
            isRail ? '' : 'lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0'
          }`}
        >
          <div>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <span className="font-data text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Originality index
              </span>
              <span className="font-data text-[12.5px] font-semibold tabular-nums text-[var(--verified-teal)]">
                {metrics.origPct}% original
              </span>
            </div>
            <div
              className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
              role="img"
              aria-label={`${metrics.origPct}% original reporting (${metrics.totalOriginal} of ${metrics.totalPublishers} publisher appearances)`}
            >
              <div
                style={{
                  width: `${metrics.origPct}%`,
                  backgroundColor: 'var(--verified-teal)',
                }}
                className="h-full"
              />
              {metrics.origPct < 100 && (
                <div
                  style={{
                    width: `${100 - metrics.origPct}%`,
                    backgroundColor: 'var(--signal-amber)',
                  }}
                  className="h-full"
                />
              )}
            </div>
            <p className="font-data mt-1.5 text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
              {metrics.totalOriginal.toLocaleString()} original reports of{' '}
              {metrics.totalPublishers.toLocaleString()} total appearances.
            </p>
          </div>

          {metrics.topBeats.length > 0 && (
            <div className="border-t border-[var(--border)] pt-3.5">
              <p className="font-data mb-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Leading beats
              </p>
              <div className="flex flex-wrap gap-1.5">
                {metrics.topBeats.map((b) => (
                  <Link
                    key={b.slug}
                    href={`/${b.slug}`}
                    data-cursor="inspect"
                    className="font-data inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)]/80 px-2.5 py-1 text-[10.5px] text-[var(--foreground-muted)] transition-colors duration-150 ease-[var(--ease-out)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: topicHue(b.slug) }}
                      aria-hidden="true"
                    />
                    {b.name}
                    <span className="tabular-nums text-[var(--foreground-subtle)]">
                      {b.count}
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ============================================================================
 * 2. DEVELOPING — Live Momentum Velocity Scatter Radar & Crossing Watch
 * ============================================================================ */

interface RadarDot {
  story: StoryDetail;
  ageHours: number;
  recent: number;
  x: number;
  y: number;
  r: number;
  isCrossingWatch: boolean;
}

function formatAgeHours(hours: number): string {
  if (hours < 1) return `${Math.max(Math.round(hours * 60), 1)}m old`;
  if (hours < 48) return `${hours.toFixed(hours < 10 ? 1 : 0)}h old`;
  return `${Math.round(hours / 24)}d old`;
}

function DevelopingRadar({
  stories,
  layout,
}: {
  stories: StoryDetail[];
  layout: 'band' | 'rail';
}) {
  const router = useRouter();
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const isRail = layout === 'rail';

  const radarW = isRail ? 380 : 540;
  const radarH = isRail ? 176 : 196;
  const rpad = isRail
    ? { top: 14, right: 14, bottom: 26, left: 34 }
    : { top: 18, right: 20, bottom: 30, left: 42 };

  const { dots, maxRecent, crossingWatch } = useMemo(() => {
    const anchorMs = Math.max(
      ...stories.map((s) =>
        new Date(s.last_updated_at || s.first_seen_at).getTime()
      ),
      0
    );

    const sample = stories.slice(0, 24);
    const recents = sample.map((s) => Math.max(s.recent_outlets ?? 1, 1));
    const maxRecentVal = Math.max(...recents, 4);
    const maxOutlets = Math.max(...sample.map((s) => s.independent_count), 3);

    const plotW = radarW - rpad.left - rpad.right;
    const plotH = radarH - rpad.top - rpad.bottom;

    const minLog = Math.log10(0.25);
    const maxLog = Math.log10(96);

    const built: RadarDot[] = sample.map((story) => {
      const seenMs = new Date(story.first_seen_at).getTime();
      const rawHours = Math.max((anchorMs - seenMs) / 3_600_000, 0.25);
      const clampedLog = Math.min(maxLog, Math.max(minLog, Math.log10(rawHours)));
      const xRatio = (clampedLog - minLog) / (maxLog - minLog);
      const recent = Math.max(story.recent_outlets ?? 1, 1);
      const yRatio = recent / maxRecentVal;
      const r =
        4.2 +
        Math.min(1, (story.independent_count - 1) / Math.max(maxOutlets - 1, 1)) *
          5.8;

      return {
        story,
        ageHours: rawHours,
        recent,
        x: rpad.left + xRatio * plotW,
        y: radarH - rpad.bottom - yRatio * plotH,
        r,
        isCrossingWatch: story.independent_count === 2,
      };
    });

    const watch = stories.filter((s) => s.independent_count === 2).slice(0, 4);

    return {
      dots: built,
      maxRecent: maxRecentVal,
      crossingWatch: watch,
    };
  }, [stories, radarW, radarH, rpad.left, rpad.right, rpad.top, rpad.bottom]);

  const active = hoveredIdx !== null ? dots[hoveredIdx] : dots[0] ?? null;
  const xTicks = [
    { label: '<1h', hours: 0.5 },
    { label: '4h', hours: 4 },
    { label: '12h', hours: 12 },
    { label: '24h', hours: 24 },
    { label: '72h+', hours: 72 },
  ];
  const minLog = Math.log10(0.25);
  const maxLog = Math.log10(96);
  const plotW = radarW - rpad.left - rpad.right;
  const plotH = radarH - rpad.top - rpad.bottom;
  const xOfHour = (h: number) =>
    rpad.left + ((Math.log10(h) - minLog) / (maxLog - minLog)) * plotW;
  const yOfRecent = (v: number) =>
    radarH - rpad.bottom - (v / maxRecent) * plotH;
  const yTicks = [...new Set([1, Math.round(maxRecent / 2), maxRecent])].sort(
    (a, b) => a - b
  );

  const radarCard = (
    <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 shadow-[var(--shadow-sm)] sm:p-5">
      <div
        className="prism-hairline absolute inset-x-0 top-0 opacity-75"
        aria-hidden="true"
      />
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <p className="font-data text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
          Momentum radar · 12h pickup vs age
        </p>
        <div className="font-data flex items-center gap-2.5 text-[10px] text-[var(--foreground-subtle)]">
          <span className="inline-flex items-center gap-1">
            <span
              className="h-2 w-2 rounded-full bg-[var(--signal-amber)]"
              aria-hidden="true"
            />
            2 outlets
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className="h-2 w-2 rounded-full bg-[var(--verified-teal)]"
              aria-hidden="true"
            />
            3+ outlets
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${radarW} ${radarH}`}
        data-cursor="inspect"
        className="h-auto w-full overflow-visible"
        role="img"
        aria-label={`Scatter plot of ${dots.length} developing stories by age and 12-hour outlet pickup velocity`}
      >
        {/* Horizontal gridlines */}
        {yTicks.map((v) => (
          <g key={`ry-${v}`}>
            <line
              x1={rpad.left}
              x2={radarW - rpad.right}
              y1={yOfRecent(v)}
              y2={yOfRecent(v)}
              stroke="var(--border)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={rpad.left - 7}
              y={yOfRecent(v) + 3.5}
              textAnchor="end"
              className="font-data"
              fontSize="9.5"
              fill="var(--foreground-subtle)"
            >
              +{v}
            </text>
          </g>
        ))}

        {/* Vertical age ticks */}
        {xTicks.map((t) => (
          <g key={`rx-${t.label}`}>
            <line
              x1={xOfHour(t.hours)}
              x2={xOfHour(t.hours)}
              y1={rpad.top}
              y2={radarH - rpad.bottom}
              stroke="var(--border)"
              strokeWidth="1"
              strokeDasharray="2 3"
              opacity="0.6"
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={xOfHour(t.hours)}
              y={radarH - 7}
              textAnchor="middle"
              className="font-data"
              fontSize="9.5"
              fill="var(--foreground-subtle)"
            >
              {t.label}
            </text>
          </g>
        ))}

        {/* Crosshair for active dot */}
        {active && (
          <>
            <line
              x1={active.x}
              x2={active.x}
              y1={rpad.top}
              y2={radarH - rpad.bottom}
              stroke="var(--foreground)"
              strokeWidth="1"
              strokeDasharray="2 2"
              opacity="0.22"
              vectorEffect="non-scaling-stroke"
            />
            <line
              x1={rpad.left}
              x2={radarW - rpad.right}
              y1={active.y}
              y2={active.y}
              stroke="var(--foreground)"
              strokeWidth="1"
              strokeDasharray="2 2"
              opacity="0.22"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}

        {/* Story bubbles */}
        {dots.map((d, i) => {
          const isSelected = active?.story.slug === d.story.slug;
          const fill = d.isCrossingWatch
            ? 'var(--signal-amber)'
            : 'var(--verified-teal)';
          return (
            <g key={d.story.slug}>
              {isSelected && (
                <circle
                  cx={d.x}
                  cy={d.y}
                  r={d.r + 4}
                  fill={fill}
                  opacity="0.2"
                />
              )}
              <circle
                cx={d.x}
                cy={d.y}
                r={d.r}
                fill={fill}
                fillOpacity={isSelected ? 0.96 : 0.62}
                stroke={isSelected ? 'var(--foreground)' : fill}
                strokeWidth={isSelected ? 1.6 : 1}
                tabIndex={0}
                role="button"
                aria-label={`${d.story.title}: +${d.recent} outlets in 12h, ${d.story.independent_count} total`}
                onMouseEnter={() => setHoveredIdx(i)}
                onFocus={() => setHoveredIdx(i)}
                onClick={() => router.push(`/story/${d.story.slug}`)}
                className="cursor-pointer transition-opacity duration-150 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              />
            </g>
          );
        })}
      </svg>

      {active && (
        <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-[var(--border)] pt-2.5">
          <div className="min-w-0">
            <Link
              href={`/story/${active.story.slug}`}
              data-cursor="read"
              className="block truncate text-[12.5px] font-medium text-[var(--foreground)] transition-colors hover:text-[var(--verified-teal)] hover:underline"
            >
              {active.story.title}
            </Link>
            <p className="font-data mt-0.5 text-[10px] tabular-nums text-[var(--foreground-subtle)]">
              <strong
                style={{
                  color: active.isCrossingWatch
                    ? 'var(--signal-amber)'
                    : 'var(--verified-teal)',
                }}
              >
                +{active.recent} / 12h
              </strong>{' '}
              · {active.story.independent_count} total ·{' '}
              {formatAgeHours(active.ageHours)}
            </p>
          </div>
          <Link
            href={`/story/${active.story.slug}`}
            data-cursor="read"
            className="font-data shrink-0 text-[10.5px] font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
          >
            Inspect →
          </Link>
        </div>
      )}
    </div>
  );

  const crossingWatchCard = (
    <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 shadow-[var(--shadow-sm)] sm:p-5">
      <p className="font-data text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--signal-amber)]">
        Crossing watch · 1 outlet from Record
      </p>
      <p className="mt-1 text-[12px] leading-snug text-[var(--foreground-muted)]">
        At 2 independent newsrooms — one more pickup promotes them to The Record.
      </p>

      {crossingWatch.length > 0 ? (
        <ul className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
          {crossingWatch.map((s) => (
            <li
              key={s.slug}
              data-cursor="read"
              className="py-2.5 transition-[background-color] duration-150 ease-[var(--ease-out)] first:pt-2.5 last:pb-0 [@media(hover:hover)_and_(pointer:fine)]:-mx-2 [@media(hover:hover)_and_(pointer:fine)]:rounded-[8px] [@media(hover:hover)_and_(pointer:fine)]:px-2 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--surface)]/75"
            >
              <Link href={`/story/${s.slug}`} className="group block">
                <span className="line-clamp-2 block text-[12.5px] font-medium leading-snug text-[var(--foreground)] transition-colors duration-150 ease-[var(--ease-out)] group-hover:text-[var(--verified-teal)]">
                  {s.title}
                </span>
                <span className="font-data mt-1 flex items-center justify-between text-[10px] text-[var(--foreground-subtle)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="inline-flex items-center gap-0.5"
                      aria-hidden="true"
                    >
                      <span className="h-1.5 w-2.5 rounded-[1px] bg-[var(--signal-amber)]" />
                      <span className="h-1.5 w-2.5 rounded-[1px] bg-[var(--signal-amber)]" />
                      <span className="h-1.5 w-2.5 rounded-[1px] bg-[var(--border-strong)]" />
                    </span>
                    2 / 3 to Record
                  </span>
                  {s.recent_outlets ? (
                    <span className="font-semibold tabular-nums text-[var(--signal-amber)]">
                      +{s.recent_outlets} / 12h
                    </span>
                  ) : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="font-data mt-3 text-[11px] text-[var(--foreground-subtle)]">
          All currently accelerating stories have cleared 3+ independent outlets.
        </p>
      )}
    </div>
  );

  if (isRail) {
    return (
      <section aria-label="Developing momentum radar" className="space-y-4">
        {radarCard}
        {crossingWatchCard}
      </section>
    );
  }

  return (
    <section
      aria-label="Developing momentum radar"
      className="mb-7 grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.85fr)]"
    >
      {radarCard}
      {crossingWatchCard}
    </section>
  );
}
