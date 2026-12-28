"use client";

import { useMemo, useRef, useState } from 'react';

import { GlassSlidingLens } from './LiquidGlass';
import type { SourceInfo } from '@/lib/types';
import { ArrowDown } from '@/components/icons';

/**
 * The source registry, searchable and sortable.
 *
 * Forty-plus feeds in four tier tables was readable but not usable: "is the
 * Guardian in here?" meant scanning four tables, and "which feeds are
 * failing?" meant reading every row's dot. Search, a health filter and
 * column sorting answer both in one gesture. Everything is client-side over
 * data already on the page — the registry is small and changes slowly.
 */

const HEALTH: Record<SourceInfo['health'], { dot: string; label: string; title: string }> = {
  active: { dot: 'bg-[var(--verified-teal)]', label: 'Healthy', title: 'Fetched successfully within the last 6 hours.' },
  stale: { dot: 'bg-[var(--signal-amber)]', label: 'Stale', title: 'No successful fetch recently, or recovering from a failure.' },
  failing: { dot: 'bg-[var(--wire-red)]', label: 'Failing', title: 'Repeated failures, or no successful fetch in over 24 hours.' },
  pending: { dot: 'bg-[var(--foreground-subtle)]', label: 'Not yet fetched', title: 'Registered but not yet visited by an ingest cycle.' },
};

const TIER_NAMES: Record<number, string> = {
  0: 'Primary source',
  1: 'Wire services',
  2: 'Major global',
  3: 'Specialist',
  4: 'Regional',
};

type SortKey = 'name' | 'article_count' | 'articles_broken_first' | 'corroboration_rate';

export default function SourceDirectory({ sources }: { sources: SourceInfo[] }) {
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState<number | 'all'>('all');
  const [health, setHealth] = useState<SourceInfo['health'] | 'all'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'article_count', dir: -1 });

  const tiers = useMemo(() => [...new Set(sources.map((s) => s.tier ?? 4))].sort((a, b) => a - b), [sources]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sources
      .filter((s) => (tier === 'all' ? true : (s.tier ?? 4) === tier))
      .filter((s) => (health === 'all' ? true : s.health === health))
      .filter((s) =>
        q
          ? [s.name, s.region_label, s.publisher_domain].some((v) => v?.toLowerCase().includes(q))
          : true
      )
      .sort((a, b) => {
        const av = a[sort.key];
        const bv = b[sort.key];
        if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * sort.dir;
        return ((Number(av) || 0) - (Number(bv) || 0)) * sort.dir;
      });
  }, [sources, query, tier, health, sort]);

  const setSortKey = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 }));

  return (
    <div>
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <label className="glass-control flex w-full items-center gap-2.5 rounded-[var(--radius-pill)] px-4 py-2.5 focus-within:border-[var(--foreground)] lg:max-w-xs">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="shrink-0 text-[var(--foreground-subtle)]">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span className="sr-only">Search sources</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search outlets or regions"
            className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus-visible:outline-none sm:text-[14px]"
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <FilterGroup
            label="Tier"
            value={tier}
            onChange={setTier}
            options={[{ value: 'all' as const, label: 'All tiers' }, ...tiers.map((t) => ({ value: t, label: TIER_NAMES[t] ?? `Tier ${t}` }))]}
          />
          <FilterGroup
            label="Health"
            value={health}
            onChange={setHealth}
            options={[
              { value: 'all' as const, label: 'Any health' },
              ...(['active', 'stale', 'failing', 'pending'] as const)
                .filter((h) => sources.some((s) => s.health === h))
                .map((h) => ({ value: h, label: HEALTH[h].label })),
            ]}
          />
        </div>
      </div>

      <p className="font-data mb-2 text-[11px] text-[var(--foreground-subtle)] sm:hidden">
        Swipe table horizontally for all columns →
      </p>

      <div className="overflow-x-auto border-y border-[var(--border)]">
        <table className="w-full min-w-[40rem] border-collapse text-left">
          <caption className="sr-only">
            Sources: tier, articles ingested, stories broken first, corroboration rate and ingest health
          </caption>
          <thead className="bg-[var(--surface)]/75">
            <tr className="border-b border-[var(--border)]">
              <th scope="col" className="py-2.5 pl-2 sm:pl-3">
                <button type="button" onClick={() => setSortKey('name')} className="text-label text-[var(--foreground-subtle)] hover:text-[var(--foreground-muted)]">
                  Outlet
                </button>
              </th>
              <SortHeader label="Articles" k="article_count" sort={sort} onSort={setSortKey} />
              <SortHeader label="Broke first" k="articles_broken_first" sort={sort} onSort={setSortKey} />
              <SortHeader label="Corroborated" k="corroboration_rate" sort={sort} onSort={setSortKey} />
              <th scope="col" className="text-label py-2.5 pl-6 pr-2 text-[var(--foreground-subtle)] sm:pr-3">
                Ingest
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const h = HEALTH[s.health] ?? HEALTH.failing;
              const tierLabel = TIER_NAMES[s.tier ?? 4] ?? `Tier ${s.tier}`;
              return (
                <tr key={s.url} className="border-b border-[var(--border)] transition-colors last:border-0 hover:bg-[var(--surface)]/70">
                  <th scope="row" className="py-3 pl-2 pr-4 font-normal sm:pl-3">
                    <span className="text-[14px] font-medium text-[var(--foreground)]">{s.name}</span>
                    <span className="font-data mt-0.5 block text-[11px] text-[var(--foreground-subtle)]">
                      {tierLabel} · {s.region_label}
                    </span>
                  </th>
                  <td className="font-data py-3 text-right text-[12px] tabular-nums text-[var(--foreground-muted)]">
                    {s.article_count.toLocaleString()}
                  </td>
                  <td className="font-data py-3 text-right text-[12px] tabular-nums text-[var(--foreground-muted)]">
                    {s.articles_broken_first > 0 ? s.articles_broken_first.toLocaleString() : '—'}
                  </td>
                  <td className="py-3 text-right">
                    {s.corroboration_rate > 0 ? (
                      <span className="inline-flex items-center gap-2">
                        <span className="hidden h-[3px] w-14 overflow-hidden rounded-full bg-[var(--surface-sunken)] sm:inline-block" aria-hidden="true">
                          <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.min(s.corroboration_rate, 100)}%` }} />
                        </span>
                        <span className="font-data text-[12px] tabular-nums text-[var(--foreground-muted)]">
                          {s.corroboration_rate.toFixed(0)}%
                        </span>
                      </span>
                    ) : (
                      <span className="font-data text-[12px] text-[var(--foreground-subtle)]">—</span>
                    )}
                  </td>
                  <td className="py-3 pl-6 pr-2 sm:pr-3">
                    <span className="inline-flex items-center gap-1.5" title={h.title}>
                      <span className={`h-1.5 w-1.5 rounded-full ${h.dot}`} aria-hidden="true" />
                      <span className="font-data text-[11px] text-[var(--foreground-muted)]">{h.label}</span>
                    </span>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-[14px] text-[var(--foreground-muted)]">
                  No outlet matches. Try a different search or filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="font-data mt-3 text-[11px] text-[var(--foreground-subtle)]" aria-live="polite">
        Showing {rows.length} of {sources.length} feeds
      </p>
    </div>
  );
}

function FilterGroup<T extends string | number>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label={label}
      className="glass-track flex flex-wrap gap-1.5 rounded-[var(--radius-card)] p-1 sm:rounded-[var(--radius-pill)]"
    >
      <GlassSlidingLens containerRef={trackRef} activeKey={String(value)} variant="pill" />
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`relative z-[1] shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] px-3 py-1.5 text-[12px] transition-colors duration-200 ${
            o.value === value
              ? 'font-medium text-[var(--inverse-foreground)]'
              : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function SortHeader({
  label,
  k,
  sort,
  onSort,
}: {
  label: string;
  k: SortKey;
  sort: { key: SortKey; dir: 1 | -1 };
  onSort: (k: SortKey) => void;
}) {
  const active = sort.key === k;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
      className="py-2.5 text-right"
    >
      <button
        type="button"
        onClick={() => onSort(k)}
        className={`text-label inline-flex items-center gap-1 transition-colors ${
          active ? 'text-[var(--foreground)]' : 'text-[var(--foreground-subtle)] hover:text-[var(--foreground-muted)]'
        }`}
      >
        {label}
        <ArrowDown size={12} className={`transition-transform ${active ? 'opacity-100' : 'opacity-0'} ${sort.dir === 1 ? 'rotate-180' : ''}`} />
      </button>
    </th>
  );
}
