"use client";

import CorroborationMeter from '@/components/CorroborationMeter';
import SourceLogo from '@/components/SourceLogo';
import { EpistemicGauge } from './EpistemicGauge';
import { describeCorroboration } from '@/lib/corroboration';
import { coverageSpread } from '@/lib/spread';
import { relativeTime } from '@/lib/time';
import type { EpistemicOpinion } from '@/lib/types';

/**
 * StoryGlanceMobile — The story's evidence at a glance on phones and tablets.
 *
 * Horizontal snap cards keep every vital trust signal scannable in one thumb
 * swipe: independent newsrooms, plain-English agreement meter, original vs wire
 * mix, who broke it first, reporting span, and recency.
 */
export default function StoryGlanceMobile({
  independentCount,
  originalReportingCount,
  articleCount,
  firstSeenAt,
  lastUpdatedAt,
  brokenBy,
  epistemic,
}: {
  independentCount: number;
  originalReportingCount?: number | null;
  articleCount: number;
  firstSeenAt: string;
  lastUpdatedAt: string;
  brokenBy?: string | null;
  epistemic?: EpistemicOpinion | null;
}) {
  const descriptor = describeCorroboration(independentCount);
  const spread = coverageSpread(firstSeenAt, lastUpdatedAt, independentCount);
  const orig = originalReportingCount ?? independentCount;
  const wireCopies = Math.max(0, independentCount - orig);

  const tiles: { label: string; value: string; logoName?: string }[] = [
    ...(independentCount >= 2
      ? [
          {
            label: 'Original vs. wire',
            value: wireCopies > 0 ? `${orig} orig · ${wireCopies} wire` : `${orig} original`,
          },
        ]
      : []),
    ...(brokenBy ? [{ label: 'First reported by', value: brokenBy, logoName: brokenBy }] : []),
    ...(spread.hours > 0 ? [{ label: 'Reporting span', value: spread.label }] : []),
    { label: 'Articles', value: articleCount.toLocaleString() },
    { label: 'Updated', value: relativeTime(new Date(lastUpdatedAt)) },
  ];

  return (
    <section aria-label="Evidence at a glance" className="mt-6 lg:hidden">
      <div className="pb-scrollbar flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-1">
        <div className="flex shrink-0 snap-start items-center gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5">
          <span
            className="font-display text-[34px] font-semibold leading-none tabular-nums"
            style={{ color: `var(${descriptor.colorVar})` }}
          >
            {independentCount}
          </span>
          <span className="leading-tight">
            <span className="block text-[12px] font-medium text-[var(--foreground)]">
              independent {independentCount === 1 ? 'newsroom' : 'newsrooms'}
            </span>
            <CorroborationMeter
              outlets={independentCount}
              size="sm"
              showLabel={false}
              className="mt-1"
            />
          </span>
        </div>

        {epistemic && (
          <div className="flex min-w-[10.5rem] shrink-0 snap-start flex-col justify-center rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5">
            <span className="font-data mb-1 text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
              Agreement
            </span>
            <EpistemicGauge opinion={epistemic} variant="compact" className="w-full" />
          </div>
        )}

        {tiles.map((t) => (
          <div
            key={t.label}
            className="flex min-w-[7.5rem] shrink-0 snap-start flex-col justify-center rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5"
          >
            <span className="font-data text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
              {t.label}
            </span>
            <span
              className="font-data mt-0.5 flex max-w-[11.5rem] items-center gap-1.5 text-[12.5px] font-medium text-[var(--foreground)]"
              suppressHydrationWarning
            >
              {t.logoName && <SourceLogo name={t.logoName} size="xs" />}
              <span className="truncate">{t.value}</span>
            </span>
          </div>
        ))}
      </div>

      {spread.note && (
        <p className="mt-2.5 text-[12px] leading-snug text-[var(--foreground-muted)]">
          {spread.note === 'tight'
            ? 'Published in a tight burst — typical of outlets picking up one shared wire dispatch.'
            : 'Newsrooms joined steadily over time — strong sign of separate independent reporting.'}
        </p>
      )}
    </section>
  );
}
