import { BRIEFING_REGIONS } from '@/lib/briefing-regions';
import { corroborationScale, describeCorroboration } from '@/lib/corroboration';
import { CATEGORY_MAP, topicHue, type Briefing } from '@/lib/types';

/**
 * BriefingVisualSummary — pure Server Component rendering an editorial
 * intelligence header strip for `/briefing`:
 *
 *   1. Originality & Corroboration Depth Bar (original reporting vs wire
 *      reprints aggregated directly across `briefing.items` + unique newsrooms).
 *   2. Regional & Beat Diversity Breakdown (distinct beats via `CATEGORY_MAP`
 *      and `topicHue`, plus distinct geographic regions represented).
 *   3. Interactive 1–N Chapter Jump Index linking directly to `#b-${item.n}`,
 *      each showing its corroboration depth mini-bar, truncated title, and
 *      beat identity dot.
 */

const REGION_LABEL_MAP: Record<string, string> = {
  ...Object.fromEntries(BRIEFING_REGIONS.map((r) => [r.id, r.label])),
  oceania: 'Oceania',
  'north-america': 'North America',
  'latin-america': 'Latin America',
  international: 'International',
};

function formatRegionLabel(slug: string): string {
  const norm = slug.trim().toLowerCase();
  if (REGION_LABEL_MAP[norm]) return REGION_LABEL_MAP[norm];
  return norm
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

interface BriefingVisualSummaryProps {
  briefing: Briefing;
}

export default function BriefingVisualSummary({ briefing }: BriefingVisualSummaryProps) {
  const items = briefing?.items ?? [];
  if (items.length === 0) return null;

  // 1. Originality & corroboration aggregates (strictly from live briefing items)
  const totalPublishers = items.reduce(
    (sum, item) => sum + Math.max(0, item.independent_count),
    0
  );
  const totalOriginal = items.reduce((sum, item) => {
    const ind = Math.max(0, item.independent_count);
    const orig = Math.min(Math.max(0, item.original_reporting_count ?? ind), ind);
    return sum + orig;
  }, 0);
  const totalReprints = Math.max(0, totalPublishers - totalOriginal);
  const origPct =
    totalPublishers > 0 ? Math.min(100, Math.round((totalOriginal / totalPublishers) * 100)) : 100;
  const reprintPct = Math.max(0, 100 - origPct);
  const uniqueNewsrooms = new Set(items.flatMap((item) => item.sources ?? [])).size;
  const avgOutlets = (totalPublishers / items.length).toFixed(1);

  // 2. Beat & regional diversity counts
  const beatCounts = new Map<string, number>();
  const regionCounts = new Map<string, number>();

  for (const item of items) {
    const primaryBeat = (item.categories ?? []).find((c) => Boolean(CATEGORY_MAP[c]));
    if (primaryBeat) {
      beatCounts.set(primaryBeat, (beatCounts.get(primaryBeat) ?? 0) + 1);
    }
    const itemRegions = new Set(
      (item.regions ?? [])
        .map((r) => r.trim().toLowerCase())
        .filter(Boolean)
    );
    for (const reg of itemRegions) {
      regionCounts.set(reg, (regionCounts.get(reg) ?? 0) + 1);
    }
  }

  const beats = [...beatCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([slug, count]) => ({
      slug,
      name: CATEGORY_MAP[slug].displayName,
      count,
    }));

  const regions = [...regionCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([slug, count]) => ({
      slug,
      label: formatRegionLabel(slug),
      count,
    }));

  const indexCols =
    items.length <= 2
      ? 'sm:grid-cols-2'
      : items.length === 3 || items.length === 5 || items.length === 6
        ? 'sm:grid-cols-2 lg:grid-cols-3'
        : 'sm:grid-cols-2 lg:grid-cols-4';

  return (
    <section
      aria-label="Briefing intelligence summary"
      className="mt-6 min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-strong)] bg-[var(--surface)]"
    >
      <div className="prism-hairline" aria-hidden="true" />

      <div className="p-4 sm:p-6">
        {/* Top analytical row: Originality bar + Diversity breakdown */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-8">
          {/* 1. Originality & Corroboration Depth Bar */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                Originality &amp; corroboration depth
              </span>
              <span className="font-data text-[13px] font-semibold tabular-nums text-[var(--verified-teal)]">
                {origPct}% original reporting
              </span>
            </div>

            <div
              className="mt-2.5 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
              role="img"
              aria-label={`${origPct}% original reporting: ${totalOriginal} original origins and ${totalReprints} wire reprints across ${totalPublishers} publisher appearances and ${uniqueNewsrooms} unique newsrooms`}
            >
              <svg
                viewBox="0 0 100 8"
                preserveAspectRatio="none"
                className="block h-2.5 w-full"
              >
                {origPct > 0 && (
                  <rect
                    x={0}
                    y={0}
                    width={reprintPct > 0 ? Math.max(0.5, origPct - 0.5) : 100}
                    height={8}
                    fill="var(--verified-teal)"
                  />
                )}
                {reprintPct > 0 && (
                  <rect
                    x={origPct}
                    y={0}
                    width={reprintPct}
                    height={8}
                    fill="var(--signal-amber)"
                  />
                )}
              </svg>
            </div>

            <div className="font-data mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] tabular-nums text-[var(--foreground-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--verified-teal)]"
                  aria-hidden="true"
                />
                <strong className="font-semibold text-[var(--foreground)]">
                  {totalOriginal}
                </strong>{' '}
                original {totalOriginal === 1 ? 'origin' : 'origins'}
              </span>

              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 shrink-0 rounded-full bg-[var(--signal-amber)]"
                  aria-hidden="true"
                />
                <strong className="font-semibold text-[var(--foreground)]">
                  {totalReprints}
                </strong>{' '}
                wire {totalReprints === 1 ? 'reprint' : 'reprints'}
              </span>

              <span className="text-[var(--foreground-subtle)]">
                · <strong className="font-semibold text-[var(--foreground)]">{uniqueNewsrooms}</strong>{' '}
                unique {uniqueNewsrooms === 1 ? 'newsroom' : 'newsrooms'} · avg {avgOutlets} outlets/story
              </span>
            </div>
          </div>

          {/* 2. Regional & Beat Diversity Breakdown */}
          <div className="min-w-0 border-t border-[var(--border)] pt-5 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                Editorial diversity
              </span>
              <span className="font-data text-[11px] tabular-nums text-[var(--foreground-muted)]">
                {beats.length} {beats.length === 1 ? 'beat' : 'beats'}
                {regions.length > 0
                  ? ` · ${regions.length} ${regions.length === 1 ? 'region' : 'regions'}`
                  : ''}
              </span>
            </div>

            {beats.length > 0 && (
              <ul className="mt-2.5 flex flex-wrap gap-1.5" aria-label="Beats covered">
                {beats.map((beat) => (
                  <li
                    key={beat.slug}
                    className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] tabular-nums text-[var(--foreground)]"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: topicHue(beat.slug) }}
                      aria-hidden="true"
                    />
                    <span>{beat.name}</span>
                    <span className="text-[var(--foreground-subtle)]">{beat.count}</span>
                  </li>
                ))}
              </ul>
            )}

            {regions.length > 0 && (
              <ul
                className="mt-2 flex flex-wrap gap-1.5"
                aria-label="Regions represented"
              >
                {regions.map((reg) => (
                  <li
                    key={reg.slug}
                    className="font-data inline-flex items-center gap-1 rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--surface-sunken)]/70 px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--foreground-muted)]"
                  >
                    <span>{reg.label}</span>
                    <span className="text-[var(--foreground-subtle)]">· {reg.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* 3. Interactive 1–N Chapter Jump Index */}
        <nav
          aria-label="Briefing chapter jump index"
          className="mt-5 border-t border-[var(--border)] pt-4"
        >
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              Chapter index · 01–{String(items.length).padStart(2, '0')}
            </span>
            <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
              Jump directly to any confirmed story
            </span>
          </div>

          <ol className={`grid grid-cols-1 gap-2 ${indexCols}`}>
            {items.map((item) => {
              const descriptor = describeCorroboration(item.independent_count);
              const primaryBeat = (item.categories ?? []).find((c) => Boolean(CATEGORY_MAP[c]));
              const beatColor = primaryBeat ? topicHue(primaryBeat) : 'var(--foreground-subtle)';
              const ind = Math.max(1, item.independent_count);
              const orig = Math.min(Math.max(0, item.original_reporting_count ?? ind), ind);
              const depthPct = Math.max(18, Math.round(corroborationScale(ind) * 100));
              const origSharePct = Math.round((orig / ind) * 100);

              return (
                <li key={item.slug} className="min-w-0">
                  <a
                    href={`#b-${item.n}`}
                    className="group card-lift flex h-full min-w-0 flex-col justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2.5 transition-colors hover:border-[var(--border-hover)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span className="font-data text-[11px] font-semibold tabular-nums text-[var(--foreground-subtle)] transition-colors group-hover:text-[var(--foreground)]">
                          {String(item.n).padStart(2, '0')}
                        </span>
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: beatColor }}
                          aria-hidden="true"
                        />
                        {primaryBeat && (
                          <span className="font-data truncate text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                            {CATEGORY_MAP[primaryBeat].displayName}
                          </span>
                        )}
                      </span>
                      <span
                        className="font-data shrink-0 text-[10.5px] font-semibold tabular-nums"
                        style={{ color: `var(${descriptor.colorVar})` }}
                      >
                        {item.independent_count}×
                      </span>
                    </div>

                    <span className="block truncate text-[12.5px] font-medium leading-snug text-[var(--foreground)] transition-colors group-hover:text-[var(--verified-teal)]">
                      {item.title}
                    </span>

                    {/* Corroboration depth mini-bar (log-scaled width, original vs reprint tint) */}
                    <div
                      className="h-1 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                      aria-hidden="true"
                    >
                      <div
                        className="flex h-full overflow-hidden rounded-full"
                        style={{ width: `${depthPct}%` }}
                      >
                        <span
                          className="h-full"
                          style={{
                            width: `${origSharePct}%`,
                            backgroundColor: `var(${descriptor.colorVar})`,
                          }}
                        />
                        {origSharePct < 100 && (
                          <span
                            className="h-full"
                            style={{
                              width: `${100 - origSharePct}%`,
                              backgroundColor: 'var(--signal-amber)',
                              opacity: 0.55,
                            }}
                          />
                        )}
                      </div>
                    </div>
                  </a>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    </section>
  );
}
