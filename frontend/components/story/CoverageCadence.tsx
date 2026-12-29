"use client";

import { useMemo, useState } from 'react';

import SourceLogo from '@/components/SourceLogo';
import { groupByOutlet } from '@/lib/outlets';
import type { StoryArticle } from '@/lib/types';

/**
 * CoverageCadence — how the corroboration count actually accrued.
 *
 * A step curve: time along the bottom, cumulative independent newsrooms up the
 * side. Each step is one newsroom publishing for the first time.
 *
 * **Why this replaced a strip plot.** The previous version laid one mark per
 * outlet along a single time axis, on the argument that clustering is the
 * signal — six outlets inside twenty minutes is consistent with one wire
 * feeding everyone, six over nine hours is not. That argument is right, and the
 * form could not carry it. Measured on a live story: eighty-four hours from
 * first to last, one mark at 0%, one at 54%, and thirteen of seventeen crammed
 * between 78% and 100%. The marks that mattered were an unreadable pile, and
 * the reader could not count them, let alone read a rhythm from them.
 *
 * A cumulative curve turns exactly that clustering into its most legible
 * feature: a flat stretch is a story nobody has followed yet, and a near
 * vertical rise is a pile-on. Overlapping events stack instead of colliding,
 * so the shape gets *clearer* as coverage gets denser, which is the opposite of
 * how the strip plot failed.
 *
 * It also plots the right quantity. The chart this product started with drew
 * cumulative ARTICLES, so one newsroom filing three updates looked identical to
 * three newsrooms confirming. The y-axis here is the corroboration count
 * itself — the number in the masthead, drawn over time — grouped by publisher
 * through lib/outlets.ts so a newsroom still cannot corroborate itself.
 *
 * And it can mark the thresholds. Because the y-axis IS the count, the moments
 * the story crossed into "confirmed" (2) and "corroborated" (3) are points on
 * the curve, so the page can say a story was confirmed forty minutes after it
 * broke. Nothing else in the product could state that.
 */

interface CoverageCadenceProps {
  articles: StoryArticle[];
}

interface Step {
  outlet: string;
  region: string;
  at: Date;
  lagMinutes: number;
  isWireOnly: boolean;
  wireCredit: string | null;
  /** Cumulative publishers (including wire reprints) after this outlet published. */
  count: number;
  /** Cumulative independent original reporting origins after this outlet published. */
  origCount: number;
  x: number;
  y: number;
  yOrig: number;
}

const W = 720;
const H = 252;
const PAD = { top: 20, right: 16, bottom: 34, left: 38 };
const HIST_BUCKETS = 12;

function formatSpan(minutes: number): string {
  if (minutes < 60) return `${Math.max(Math.round(minutes), 1)} minutes`;
  const hours = minutes / 60;
  if (hours < 48) return `${hours.toFixed(hours < 10 ? 1 : 0)} hours`;
  return `${Math.round(hours / 24)} days`;
}

function formatLagShort(minutes: number): string {
  if (minutes < 1) return 'broke story';
  if (minutes < 60) return `+${Math.round(minutes)}m after break`;
  const h = minutes / 60;
  if (h < 48) return `+${h.toFixed(h < 10 ? 1 : 0)}h after break`;
  return `+${Math.round(h / 24)}d after break`;
}

/**
 * Read the shape honestly.
 *
 * Deliberately hedged — "consistent with" rather than "is". Publish timestamps
 * cannot prove syndication, and a confident claim here would be exactly the
 * kind of unearned verdict this product exists to avoid.
 */
function interpret(outletCount: number, originalCount: number, spanMinutes: number): string {
  if (outletCount < 2) return 'Only one newsroom has published so far.';
  const wireNote =
    originalCount < outletCount
      ? ` ${originalCount} contributed original reporting; ${outletCount - originalCount} carried syndicated wire copy.`
      : '';
  if (spanMinutes < 30) {
    return `All ${outletCount} newsrooms published within ${formatSpan(spanMinutes)}. A burst this tight is consistent with shared wire copy rather than separate reporting.${wireNote}`;
  }
  if (spanMinutes < 180) {
    return `${outletCount} newsrooms published over ${formatSpan(spanMinutes)}, a fast pickup typical of a developing story on the wires.${wireNote}`;
  }
  return `${outletCount} newsrooms published over ${formatSpan(spanMinutes)}. A spread this wide suggests newsrooms picking the story up separately.${wireNote}`;
}

export default function CoverageCadence({ articles }: CoverageCadenceProps) {
  const [hovered, setHovered] = useState<number | null>(null);

  const {
    steps,
    totalPath,
    origPath,
    hasWireGap,
    spanMinutes,
    firstAt,
    lastAt,
    maxCount,
    origMaxCount,
    crossings,
    burstBuckets,
  } = useMemo(() => {
    const outlets = groupByOutlet(articles);
    if (outlets.length < 2) {
      return {
        steps: [] as Step[],
        totalPath: '',
        origPath: '',
        hasWireGap: false,
        spanMinutes: 0,
        firstAt: null as Date | null,
        lastAt: null as Date | null,
        maxCount: 0,
        origMaxCount: 0,
        crossings: [] as { level: number; minutes: number }[],
        burstBuckets: [] as { x: number; w: number; h: number; count: number }[],
      };
    }

    const start = outlets[0].firstPublishedAt.getTime();
    const end = outlets[outlets.length - 1].firstPublishedAt.getTime();
    const span = Math.max(end - start, 1);
    const total = outlets.length;
    const plotW = W - PAD.left - PAD.right;
    const plotH = H - PAD.top - PAD.bottom;

    const xOf = (t: number) => PAD.left + ((t - start) / span) * plotW;
    const yOf = (n: number) => H - PAD.bottom - (n / total) * plotH;

    let runningOrig = 0;
    const built: Step[] = outlets.map((o, i) => {
      const hasOriginal = o.articles.some((a) => !a.is_syndicated);
      const isWireOnly = !hasOriginal;
      if (!isWireOnly) runningOrig += 1;
      const wireCredit =
        o.articles.find((a) => a.wire_credit)?.wire_credit ?? null;
      const regionRaw = o.first.source.region || 'Global';
      const region = regionRaw
        .replace(/-/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());

      return {
        outlet: o.name,
        region,
        at: o.firstPublishedAt,
        lagMinutes: (o.firstPublishedAt.getTime() - start) / 60000,
        isWireOnly,
        wireCredit,
        count: i + 1,
        origCount: runningOrig,
        x: xOf(o.firstPublishedAt.getTime()),
        y: yOf(i + 1),
        yOrig: yOf(runningOrig),
      };
    });

    const buildStepPath = (pts: { x: number; y: number }[]) => {
      const d: string[] = [`M ${pts[0].x.toFixed(1)} ${yOf(0).toFixed(1)}`];
      pts.forEach((p, i) => {
        if (i > 0) d.push(`L ${p.x.toFixed(1)} ${pts[i - 1].y.toFixed(1)}`);
        d.push(`L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
      });
      d.push(`L ${(W - PAD.right).toFixed(1)} ${pts[pts.length - 1].y.toFixed(1)}`);
      return d.join(' ');
    };

    const totalPath = buildStepPath(built.map((s) => ({ x: s.x, y: s.y })));
    const origPath = buildStepPath(built.map((s) => ({ x: s.x, y: s.yOrig })));
    const hasWireGap = runningOrig < total && runningOrig > 0;

    // 12-bucket baseline pickup burst histogram to make surge windows obvious at a glance
    const counts = new Array<number>(HIST_BUCKETS).fill(0);
    outlets.forEach((o) => {
      const ratio = (o.firstPublishedAt.getTime() - start) / span;
      const idx = Math.min(HIST_BUCKETS - 1, Math.floor(ratio * HIST_BUCKETS));
      counts[idx] += 1;
    });
    const maxBucket = Math.max(...counts, 1);
    const bucketW = plotW / HIST_BUCKETS;
    const maxBarH = Math.min(plotH * 0.24, 40);
    const burstBuckets = counts.map((c, idx) => ({
      x: PAD.left + idx * bucketW + 2,
      w: Math.max(bucketW - 4, 2),
      h: c > 0 ? Math.max((c / maxBucket) * maxBarH, 4) : 0,
      count: c,
    }));

    // When the story crossed into confirmed (2) and corroborated (3).
    const marks = [2, 3]
      .filter((level) => total >= level)
      .map((level) => ({
        level,
        minutes: (outlets[level - 1].firstPublishedAt.getTime() - start) / 60000,
      }));

    return {
      steps: built,
      totalPath,
      origPath,
      hasWireGap,
      spanMinutes: span / 60000,
      firstAt: outlets[0].firstPublishedAt,
      lastAt: outlets[outlets.length - 1].firstPublishedAt,
      maxCount: total,
      origMaxCount: runningOrig,
      crossings: marks,
      burstBuckets,
    };
  }, [articles]);

  if (steps.length < 2) return null;

  const timeFmt: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };
  const dateFmt: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  const yOf = (n: number) =>
    H - PAD.bottom - (n / maxCount) * (H - PAD.top - PAD.bottom);

  const yTicks = [...new Set([1, Math.round(maxCount / 2), maxCount])]
    .filter((n) => n >= 1)
    .sort((a, b) => a - b);

  const active = hovered !== null ? steps[hovered] : null;
  const primarySeriesPath = hasWireGap ? origPath : totalPath;

  return (
    <section aria-labelledby="cadence-heading" className="border-t border-[var(--border)] pt-9 pb-2">
      <p className="eyebrow mb-2.5">Pickup pattern</p>
      <h2 id="cadence-heading" className="text-display-lg font-display text-[var(--foreground)]">
        How corroboration built up
      </h2>
      <p className="mb-5 mt-1.5 max-w-[65ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
        {interpret(maxCount, origMaxCount, spanMinutes)}
      </p>

      {/* Threshold crossings + dual-series legend */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
        {crossings.length > 0 && (
          <div className="flex flex-wrap gap-x-5 gap-y-1.5">
            {crossings.map(({ level, minutes }) => (
              <p key={level} className="text-body-sm text-[var(--foreground-muted)]">
                <span
                  className="font-data font-semibold"
                  style={{
                    color: level >= 3 ? 'var(--verified-teal)' : 'var(--signal-amber)',
                  }}
                >
                  {level >= 3 ? 'Corroborated' : 'Confirmed'}
                </span>{' '}
                {minutes < 1 ? 'immediately' : `after ${formatSpan(minutes)}`}
              </p>
            ))}
          </div>
        )}

        <div className="font-data flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--foreground-subtle)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-[2px] w-4 rounded-full bg-[var(--verified-teal)]" aria-hidden="true" />
            {hasWireGap ? `Original origins (${origMaxCount})` : `Independent newsrooms (${maxCount})`}
          </span>
          {hasWireGap && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-0 w-4 border-t-2 border-dashed border-[var(--signal-amber)]"
                aria-hidden="true"
              />
              All publishers incl. wire ({maxCount})
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[1px] bg-[var(--foreground)]/15" aria-hidden="true" />
            Pickup bursts
          </span>
        </div>
      </div>

      <figure className="m-0 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-6">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full overflow-visible"
          role="img"
          aria-label={`Cumulative newsrooms over time: ${maxCount} publishers (${origMaxCount} original) across ${formatSpan(spanMinutes)}. The table below lists every value.`}
        >
          {/* Gridlines and y labels */}
          {yTicks.map((n) => (
            <g key={n}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={yOf(n)}
                y2={yOf(n)}
                stroke="var(--border)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={PAD.left - 8}
                y={yOf(n) + 4}
                textAnchor="end"
                className="font-data"
                fontSize="11"
                fill="var(--foreground-subtle)"
              >
                {n}
              </text>
            </g>
          ))}

          {/* Baseline pickup burst histogram */}
          {burstBuckets.map((b, idx) =>
            b.h > 0 ? (
              <rect
                key={`b-${idx}`}
                x={b.x}
                y={H - PAD.bottom - b.h}
                width={b.w}
                height={b.h}
                rx={1.5}
                fill="var(--foreground)"
                opacity="0.08"
              />
            ) : null
          )}

          {/* Threshold bands */}
          {crossings.map(({ level }) => (
            <line
              key={`t-${level}`}
              x1={PAD.left}
              x2={W - PAD.right}
              y1={yOf(level)}
              y2={yOf(level)}
              stroke={level >= 3 ? 'var(--verified-teal)' : 'var(--signal-amber)'}
              strokeWidth="1"
              strokeDasharray="3 3"
              opacity="0.45"
              vectorEffect="non-scaling-stroke"
            />
          ))}

          {/* Secondary dashed curve for all publishers when wire reprints inflate count */}
          {hasWireGap && (
            <>
              <path
                d={`${totalPath} L ${(W - PAD.right).toFixed(1)} ${yOf(0).toFixed(1)} L ${steps[0].x.toFixed(1)} ${yOf(0).toFixed(1)} Z`}
                fill="var(--signal-amber)"
                opacity="0.06"
              />
              <path
                d={totalPath}
                fill="none"
                stroke="var(--signal-amber)"
                strokeWidth="1.75"
                strokeDasharray="4 3"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}

          {/* Primary solid area + curve (original reporting origins) */}
          <path
            d={`${primarySeriesPath} L ${(W - PAD.right).toFixed(1)} ${yOf(0).toFixed(1)} L ${steps[0].x.toFixed(1)} ${yOf(0).toFixed(1)} Z`}
            fill="var(--verified-teal)"
            opacity="0.09"
          />
          <path
            d={primarySeriesPath}
            fill="none"
            stroke="var(--verified-teal)"
            strokeWidth="2.25"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />

          {/* Interactive crosshair guide */}
          {active && (
            <line
              x1={active.x}
              x2={active.x}
              y1={PAD.top}
              y2={H - PAD.bottom}
              stroke="var(--foreground)"
              strokeWidth="1"
              strokeDasharray="2 2"
              opacity="0.35"
              vectorEffect="non-scaling-stroke"
            />
          )}

          {/* One target per newsroom */}
          {steps.map((s, i) => {
            const isActive = hovered === i;
            const dotY = hasWireGap && !s.isWireOnly ? s.yOrig : s.y;
            const dotStroke =
              hasWireGap && s.isWireOnly ? 'var(--signal-amber)' : 'var(--verified-teal)';
            return (
              <g key={s.outlet}>
                {isActive && (
                  <circle
                    cx={s.x}
                    cy={dotY}
                    r={8}
                    fill={dotStroke}
                    opacity="0.18"
                  />
                )}
                <circle
                  cx={s.x}
                  cy={dotY}
                  r={isActive ? 5 : i === 0 ? 4.5 : 3.5}
                  fill={i === 0 || isActive ? dotStroke : 'var(--background)'}
                  stroke={dotStroke}
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
                <circle
                  cx={s.x}
                  cy={dotY}
                  r="14"
                  fill="transparent"
                  tabIndex={0}
                  role="button"
                  data-cursor="inspect"
                  data-cursor-label={s.outlet}
                  aria-label={`${s.outlet}, ${s.isWireOnly ? 'wire reprint' : 'original reporting'}, newsroom ${s.count} of ${maxCount}, published ${s.at.toLocaleString('en-GB', { ...dateFmt, ...timeFmt })}`}
                  onClick={() => setHovered((curr) => (curr === i ? null : i))}
                  onMouseEnter={() => setHovered(i)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(i)}
                  onBlur={() => setHovered(null)}
                  className="cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                />
              </g>
            );
          })}

          {/* x axis ends */}
          <text
            x={PAD.left}
            y={H - 8}
            className="font-data"
            fontSize="11"
            fill="var(--foreground-subtle)"
          >
            {firstAt?.toLocaleDateString('en-GB', dateFmt)}{' '}
            {firstAt?.toLocaleTimeString('en-GB', timeFmt)}
          </text>
          <text
            x={W - PAD.right}
            y={H - 8}
            textAnchor="end"
            className="font-data"
            fontSize="11"
            fill="var(--foreground-subtle)"
          >
            {lastAt?.toLocaleDateString('en-GB', dateFmt)}{' '}
            {lastAt?.toLocaleTimeString('en-GB', timeFmt)}
          </text>
        </svg>

        {/* Reserved height readout so the figure never jumps */}
        <figcaption className="mt-2.5 flex min-h-[2.75rem] items-start border-t border-[var(--border)] pt-2.5">
          {active ? (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px]">
              <span className="font-data inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)]">
                <SourceLogo name={active.outlet} size="sm" />
                <span>{active.outlet}</span>
              </span>
              <span
                className="font-data rounded-[var(--radius-chip)] px-1.5 py-[1px] text-[10px] font-medium"
                style={{
                  backgroundColor: active.isWireOnly
                    ? 'color-mix(in srgb, var(--signal-amber) 14%, transparent)'
                    : 'color-mix(in srgb, var(--verified-teal) 14%, transparent)',
                  color: active.isWireOnly ? 'var(--signal-amber)' : 'var(--verified-teal)',
                }}
              >
                {active.isWireOnly
                  ? active.wireCredit
                    ? `${active.wireCredit} wire`
                    : 'Wire reprint'
                  : 'Original reporting'}
              </span>
              <span className="font-data text-[11.5px] text-[var(--foreground-muted)]">
                {active.region}
              </span>
              <span className="font-data text-[11.5px] text-[var(--foreground-subtle)]">
                · #{active.count}/{maxCount} · {formatLagShort(active.lagMinutes)} ·{' '}
                {active.at.toLocaleString('en-GB', { ...dateFmt, ...timeFmt })}
              </span>
            </div>
          ) : (
            <span className="text-body-sm text-[var(--foreground-subtle)]">
              Each step marks one newsroom publishing for the first time. Hover or tap any point to inspect timing, lag, and reporting origin.
            </span>
          )}
        </figcaption>
      </figure>

      {/* Accessible tabular view */}
      <details className="group mt-5">
        <summary className="text-label cursor-pointer list-none text-[var(--foreground-muted)] transition-colors marker:content-[''] hover:text-[var(--foreground)]">
          <span className="inline-flex items-center gap-1.5">
            View as table
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="transition-transform group-open:rotate-180" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
        </summary>
        <table className="mt-3 w-full text-left">
          <caption className="sr-only">
            Each newsroom&rsquo;s first publication, origin classification, and running count
          </caption>
          <thead>
            <tr className="border-b border-[var(--border)]">
              <th scope="col" className="text-label py-1.5 text-[var(--foreground-subtle)]">#</th>
              <th scope="col" className="text-label py-1.5 text-[var(--foreground-subtle)]">Newsroom</th>
              <th scope="col" className="text-label py-1.5 text-[var(--foreground-subtle)]">Origin</th>
              <th scope="col" className="text-label py-1.5 text-[var(--foreground-subtle)]">First published</th>
            </tr>
          </thead>
          <tbody>
            {steps.map((s, i) => (
              <tr key={s.outlet} className="border-b border-[var(--border)] last:border-0">
                <td className="font-data py-1.5 text-[12px] tabular-nums text-[var(--foreground-subtle)]">
                  {s.count}
                </td>
                <td className="text-body-sm py-1.5 text-[var(--foreground)]">
                  <span className="inline-flex items-center gap-1.5">
                    <SourceLogo name={s.outlet} size="xs" />
                    <span>{s.outlet}</span>
                  </span>
                  {i === 0 && (
                    <span className="font-data ml-2 text-[11px] text-[var(--accent)]">broke it</span>
                  )}
                </td>
                <td className="font-data py-1.5 text-[11px] text-[var(--foreground-muted)]">
                  {s.isWireOnly ? (s.wireCredit ? `${s.wireCredit} wire` : 'Wire reprint') : 'Original'}
                </td>
                <td className="font-data py-1.5 text-[12px] tabular-nums text-[var(--foreground-muted)]">
                  {s.at.toLocaleString('en-GB', { ...dateFmt, ...timeFmt })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
