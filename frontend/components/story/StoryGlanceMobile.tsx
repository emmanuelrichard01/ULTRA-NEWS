import CorroborationMeter from '@/components/CorroborationMeter';
import SourceLogo from '@/components/SourceLogo';
import { describeCorroboration } from '@/lib/corroboration';
import { coverageSpread } from '@/lib/spread';
import { relativeTime } from '@/lib/time';

/**
 * The story's evidence at a glance, for phones.
 *
 * On wide screens this lives in the sticky rail beside the story. Below lg the
 * rail is hidden, and with it went the four numbers that decide how much
 * weight a story can bear — so a phone reader, the majority, never saw the
 * pickup span or who broke it. Here they are a row of tiles under the
 * headline that scrolls sideways, costing one line of height.
 */
export default function StoryGlanceMobile({
  independentCount,
  articleCount,
  firstSeenAt,
  lastUpdatedAt,
  brokenBy,
}: {
  independentCount: number;
  articleCount: number;
  firstSeenAt: string;
  lastUpdatedAt: string;
  brokenBy?: string | null;
}) {
  const descriptor = describeCorroboration(independentCount);
  const spread = coverageSpread(firstSeenAt, lastUpdatedAt, independentCount);

  const tiles: { label: string; value: string; logoName?: string }[] = [
    { label: 'Articles', value: articleCount.toLocaleString() },
    ...(spread.hours > 0 ? [{ label: 'Pickup span', value: spread.label }] : []),
    ...(brokenBy ? [{ label: 'Broke it', value: brokenBy, logoName: brokenBy }] : []),
    { label: 'Updated', value: relativeTime(new Date(lastUpdatedAt)) },
  ];

  return (
    <section aria-label="Evidence at a glance" className="mt-6 lg:hidden">
      <div className="pb-scrollbar flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-1">
        <div className="flex shrink-0 snap-start items-center gap-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5">
          <span
            className="font-display text-[36px] leading-none tabular-nums"
            style={{ color: `var(${descriptor.colorVar})` }}
          >
            {independentCount}
          </span>
          <span className="leading-tight">
            <span className="block text-[12px] font-medium text-[var(--foreground)]">
              independent {independentCount === 1 ? 'newsroom' : 'newsrooms'}
            </span>
            <CorroborationMeter outlets={independentCount} size="sm" showLabel={false} className="mt-1" />
          </span>
        </div>
        {tiles.map((t) => (
          <div
            key={t.label}
            className="flex min-w-[7rem] shrink-0 snap-start flex-col justify-center rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]/60 px-3.5 py-2.5"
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
            ? 'Coverage arrived in a tight window — consistent with outlets running one wire report.'
            : 'Coverage accumulated over a long span — more consistent with newsrooms working separately.'}
        </p>
      )}
    </section>
  );
}
