"use client";

import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from './EditorialMotion';
import {
  CATEGORY_MAP,
  topicHue,
  type TopicPulse,
  type TopicPulseResponse,
} from '@/lib/types';

interface BeatActivityStripProps {
  pulse?: TopicPulseResponse | null;
}

const BEAT_ORDER = [
  'world',
  'politics',
  'business',
  'tech',
  'science',
  'climate',
  'health',
  'culture',
  'sports',
];

function buildSparkline(
  days: number[],
  w: number,
  h: number
): { line: string; area: string; lastX: number; lastY: number } {
  const pts = days.length >= 2 ? days : [0, ...(days.length ? days : [0])];
  const max = Math.max(...pts, 1);
  const padX = 2;
  const padY = 4;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;

  const coords = pts.map((v, i) => ({
    x: padX + (i / (pts.length - 1)) * innerW,
    y: padY + innerH - (v / max) * innerH,
  }));

  const line = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const last = coords[coords.length - 1];
  const area = `${line} L ${last.x.toFixed(1)} ${(h - 1).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(h - 1).toFixed(1)} Z`;

  return { line, area, lastX: last.x, lastY: last.y };
}

function formatDelta(change: number | null): { text: string; tone: string } {
  if (change === null || !Number.isFinite(change)) {
    return { text: '7d baseline', tone: 'text-[var(--foreground-subtle)]' };
  }
  const pct = Math.round(change * 100);
  if (pct >= 15) {
    return { text: `+${pct}% vs avg`, tone: 'text-[var(--verified-teal)]' };
  }
  if (pct <= -15) {
    return { text: `${pct}% vs avg`, tone: 'text-[var(--foreground-subtle)]' };
  }
  return {
    text: `${pct >= 0 ? '+' : ''}${pct}% vs avg`,
    tone: 'text-[var(--foreground-muted)]',
  };
}

/**
 * BeatActivityStrip — 7-day SVG sparkline telemetry across all 9 beats.
 *
 * Uses live `GET /api/v1/topics` pulse data rendered as calm, pointer-lit
 * EditorialCard telemetry tiles (`data-cursor="inspect"`), with direct
 * corroborated lead jumps (`data-cursor="read"`).
 */
export default function BeatActivityStrip({ pulse }: BeatActivityStripProps) {
  if (!pulse || !pulse.topics) return null;

  const entries: { slug: string; data: TopicPulse }[] = BEAT_ORDER.map((slug) => ({
    slug,
    data: pulse.topics[slug],
  })).filter((e): e is { slug: string; data: TopicPulse } => Boolean(e.data));

  if (entries.length === 0) return null;

  const totalToday = entries.reduce((sum, e) => sum + (e.data.today ?? 0), 0);
  const totalConfirmed = entries.reduce(
    (sum, e) => sum + (e.data.confirmed_today ?? 0),
    0
  );

  return (
    <Reveal
      as="section"
      className="border-t border-[var(--border)] pt-12"
    >
      <div
        aria-labelledby="beat-pulse-heading"
        className="mb-6 flex flex-wrap items-end justify-between gap-4"
      >
        <div>
          <p className="eyebrow mb-2.5">Wire telemetry · 7-day beat pulse</p>
          <h2
            id="beat-pulse-heading"
            className="text-display-lg font-display text-[var(--foreground)]"
          >
            <RevealLine immediate={false}>Where coverage is moving</RevealLine>
          </h2>
        </div>
        <p className="font-data text-[12px] tabular-nums text-[var(--foreground-muted)]">
          <strong className="font-semibold text-[var(--foreground)]">
            {totalToday}
          </strong>{' '}
          stories today ·{' '}
          <strong className="font-semibold text-[var(--verified-teal)]">
            {totalConfirmed}
          </strong>{' '}
          independently confirmed
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map(({ slug, data }) => {
          const info = CATEGORY_MAP[slug];
          if (!info) return null;
          const hue = topicHue(slug);
          const spark = buildSparkline(data.days ?? [], 104, 34);
          const delta = formatDelta(data.change);
          const confirmedRatio =
            data.today > 0
              ? Math.min(100, Math.round((data.confirmed_today / data.today) * 100))
              : 0;
          const gradId = `spark-${slug}`;

          return (
            <EditorialCard
              key={slug}
              cursor="inspect"
              tone="elevated"
              className="focus-ring-card rounded-[var(--radius-card)]"
              surfaceClassName="flex flex-col justify-between p-4"
            >
              {/* Subtle top beat-identity hairline */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[2px] opacity-85"
                style={{ backgroundColor: hue }}
              />

              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link
                    href={`/${slug}`}
                    className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--foreground)] transition-colors duration-200 ease-[var(--ease-out)] after:absolute after:inset-0 after:content-[''] group-hover:text-[var(--verified-teal)]"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: hue }}
                      aria-hidden="true"
                    />
                    {info.displayName}
                  </Link>
                  <div className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-display text-[28px] leading-none tabular-nums text-[var(--foreground)]">
                      {data.today}
                    </span>
                    <span
                      className={`font-data text-[10.5px] tabular-nums ${delta.tone}`}
                    >
                      {delta.text}
                    </span>
                  </div>
                </div>

                {/* 7-day SVG sparkline */}
                <svg
                  viewBox="0 0 104 34"
                  className="h-[34px] w-[104px] shrink-0 overflow-visible"
                  role="img"
                  aria-label={`${info.displayName} 7-day story counts: ${(data.days ?? []).join(', ')}`}
                >
                  <defs>
                    <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={hue} stopOpacity="0.24" />
                      <stop offset="100%" stopColor={hue} stopOpacity="0.01" />
                    </linearGradient>
                  </defs>
                  <path d={spark.area} fill={`url(#${gradId})`} />
                  <path
                    d={spark.line}
                    fill="none"
                    stroke={hue}
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx={spark.lastX}
                    cy={spark.lastY}
                    r="5"
                    fill={hue}
                    opacity="0.16"
                  />
                  <circle cx={spark.lastX} cy={spark.lastY} r="2.4" fill={hue} />
                </svg>
              </div>

              {/* Confirmed share hairline + leading story */}
              <div className="mt-3.5 border-t border-[var(--border)] pt-2.5">
                <div className="font-data mb-1 flex items-center justify-between text-[10px] text-[var(--foreground-subtle)]">
                  <span>{data.confirmed_today} confirmed today</span>
                  <span className="tabular-nums">{confirmedRatio}%</span>
                </div>
                <div
                  className="mb-2.5 h-1 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                  aria-hidden="true"
                >
                  <div
                    style={{ width: `${confirmedRatio}%`, backgroundColor: hue }}
                    className="h-full"
                  />
                </div>
                {data.leading ? (
                  <Link
                    href={`/story/${data.leading.slug}`}
                    data-cursor="read"
                    className="relative z-10 block truncate text-[12px] text-[var(--foreground-muted)] transition-colors duration-200 ease-[var(--ease-out)] hover:text-[var(--foreground)]"
                    title={data.leading.title}
                  >
                    <span className="font-data mr-1.5 text-[10.5px] font-semibold tabular-nums text-[var(--verified-teal)]">
                      {data.leading.independent_count}×
                    </span>
                    {data.leading.title}
                  </Link>
                ) : (
                  <span className="font-data block text-[11px] text-[var(--foreground-subtle)]">
                    No multi-outlet lead yet today
                  </span>
                )}
              </div>
            </EditorialCard>
          );
        })}
      </div>
    </Reveal>
  );
}
