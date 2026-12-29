"use client";

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { GlassSlidingLens, useGlassPointer } from './LiquidGlass';
import SourceLogo from './SourceLogo';
import { CATEGORY_MAP, type SourceInfo } from '@/lib/types';
import { ArrowDown, ArrowRight, CheckIcon, DownloadIcon } from '@/components/icons';

/**
 * The source registry, searchable, filterable, and mobile-native.
 *
 * Surfaces publisher identity, parent organisation, original-reporting share,
 * corroboration rate, and stories broken first while keeping technical
 * ingestion health strictly separated from journalistic reliability.
 *
 * Also exports lightweight client syndication helpers (clipboard copy,
 * dynamic OPML 2.0 export, topic RSS picker, and custom watchlist RSS builder)
 * shared by `/sources`, `/rss`, and `/subscribe`.
 */

const HEALTH: Record<SourceInfo['health'], { dot: string; label: string; title: string }> = {
  active: {
    dot: 'bg-[var(--verified-teal)]',
    label: 'Healthy',
    title: 'Fetched successfully within the last 6 hours.',
  },
  stale: {
    dot: 'bg-[var(--signal-amber)]',
    label: 'Stale',
    title: 'No successful fetch recently, or recovering from a failure.',
  },
  failing: {
    dot: 'bg-[var(--wire-red)]',
    label: 'Failing',
    title: 'Repeated failures, or no successful fetch in over 24 hours.',
  },
  pending: {
    dot: 'bg-[var(--foreground-subtle)]',
    label: 'Pending',
    title: 'Registered but not yet visited by an ingest cycle.',
  },
};

const TIER_NAMES: Record<number, string> = {
  0: 'Primary source',
  1: 'Wire services',
  2: 'Major global',
  3: 'Specialist',
  4: 'Regional',
};

type SortKey =
  | 'name'
  | 'article_count'
  | 'articles_broken_first'
  | 'original_reporting_rate'
  | 'corroboration_rate';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below.
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function CopyActionButton({
  value,
  label = 'Copy URL',
  copiedLabel = 'Copied',
  ariaLabel,
  variant = 'glass',
  className = '',
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  ariaLabel?: string;
  variant?: 'glass' | 'darkroom' | 'outline';
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const glassPointer = useGlassPointer<HTMLButtonElement>();

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = useCallback(async () => {
    const ok = await writeClipboard(value);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1800);
  }, [value]);

  const variantClasses =
    variant === 'darkroom'
      ? copied
        ? 'border-[#6aa8df]/45 bg-[#6aa8df]/20 text-[#a5d2f7]'
        : 'border-white/15 bg-white/[0.08] text-[#f4f1ec] hover:border-white/30 hover:bg-white/[0.15]'
      : variant === 'outline'
        ? copied
          ? 'border-[var(--verified-teal)]/50 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]'
          : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--foreground)] hover:border-[var(--foreground)]'
        : copied
          ? 'glass-control border-[var(--verified-teal)]/45 text-[var(--verified-teal)]'
          : 'glass-control text-[var(--foreground)]';

  return (
    <>
      <button
        type="button"
        onClick={() => void handleCopy()}
        data-cursor="copy"
        aria-label={ariaLabel ?? (copied ? `${label} copied` : label)}
        {...(variant === 'glass' ? glassPointer : {})}
        className={`font-data inline-flex min-w-[94px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border px-3 py-1.5 text-[11.5px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${variantClasses} ${className}`}
      >
        {copied ? (
          <>
            <CheckIcon size={12} />
            <span>{copiedLabel}</span>
          </>
        ) : (
          <>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 opacity-80"
            >
              <rect x="9" y="9" width="13" height="13" rx="2" />
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
            </svg>
            <span>{label}</span>
          </>
        )}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? `${label} copied to clipboard.` : ''}
      </span>
    </>
  );
}

export function OpmlDownloadButton({
  sources,
  apiBase,
  label = 'Download OPML 2.0',
  className = '',
}: {
  sources: SourceInfo[];
  apiBase: string;
  label?: string;
  className?: string;
}) {
  const [downloaded, setDownloaded] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const glassPointer = useGlassPointer<HTMLButtonElement>();

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const handleDownload = useCallback(() => {
    const cleanBase = apiBase.replace(/\/+$/, '');
    const nowUtc = new Date().toUTCString();
    const primaries = sources.filter((s) => s.source_type === 'primary');
    const outlets = sources.filter((s) => s.source_type !== 'primary');

    const outbound = [
      { name: 'Ultra News — The Wire', url: `${cleanBase}/api/v1/feeds/wire.xml` },
      { name: 'Ultra News — Developing (2+ outlets)', url: `${cleanBase}/api/v1/feeds/developing.xml` },
      { name: 'Ultra News — The Record (3+ outlets)', url: `${cleanBase}/api/v1/feeds/record.xml` },
      {
        name: 'Ultra News — The Daily Briefing (Podcast)',
        url: `${cleanBase}/api/v1/feeds/briefing-audio.xml`,
      },
    ];

    const renderGroup = (title: string, items: { name: string; url: string }[]) => {
      if (items.length === 0) return '';
      const lines = items
        .map(
          (item) =>
            `      <outline type="rss" text="${escapeXml(item.name)}" title="${escapeXml(item.name)}" xmlUrl="${escapeXml(item.url)}" />`
        )
        .join('\n');
      return `    <outline text="${escapeXml(title)}" title="${escapeXml(title)}">\n${lines}\n    </outline>`;
    };

    const groups = [
      renderGroup('Ultra News Outbound Feeds', outbound),
      renderGroup('Primary & Institutional Sources', primaries),
      renderGroup('Monitored Newsrooms', outlets),
    ]
      .filter(Boolean)
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head>\n    <title>Ultra News — Source Registry &amp; Edition Feeds</title>\n    <dateCreated>${escapeXml(nowUtc)}</dateCreated>\n  </head>\n  <body>\n${groups}\n  </body>\n</opml>\n`;

    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ultranews-feeds.opml';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    setDownloaded(true);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setDownloaded(false);
      timerRef.current = null;
    }, 2200);
  }, [apiBase, sources]);

  return (
    <button
      type="button"
      onClick={handleDownload}
      {...glassPointer}
      className={`glass-control inline-flex cursor-pointer items-center justify-center gap-2 rounded-[var(--radius-pill)] px-4 py-2 text-[12.5px] font-medium text-[var(--foreground)] active:scale-[0.97] ${className}`}
    >
      {downloaded ? <CheckIcon size={13} className="text-[var(--verified-teal)]" /> : <DownloadIcon size={13} />}
      <span>{downloaded ? 'OPML saved' : label}</span>
    </button>
  );
}

const BEAT_OPTIONS = Object.values(CATEGORY_MAP);

export function TopicRssPicker({ apiBase }: { apiBase: string }) {
  const [slug, setSlug] = useState<string>('world');
  const cleanBase = apiBase.replace(/\/+$/, '');
  const feedUrl = `${cleanBase}/api/v1/feeds/topic/${slug}.xml?min_sources=2`;
  const activeBeat = CATEGORY_MAP[slug] ?? BEAT_OPTIONS[0];

  return (
    <div className="flex h-full flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Edition 04 · Per-Beat
          </span>
          <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
            2+ outlets
          </span>
        </div>
        <h3 className="font-display mt-2 text-[25px] leading-tight text-[var(--foreground)]">
          Beat RSS Feeds
        </h3>
        <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
          Follow a single beat ({activeBeat.displayName}) filtered to stories confirmed by two or more newsrooms.
        </p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {BEAT_OPTIONS.map((beat) => {
            const active = beat.slug === slug;
            return (
              <button
                key={beat.slug}
                type="button"
                aria-pressed={active}
                onClick={() => setSlug(beat.slug)}
                className={`font-data inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] transition-[background-color,border-color,color] duration-150 ${
                  active
                    ? 'border-[var(--foreground)] bg-[var(--inverse)] text-[var(--inverse-foreground)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: `var(--topic-${beat.slug})` }}
                />
                <span>{beat.displayName}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
        <code
          title={feedUrl}
          className="font-data block w-full truncate rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-[11px] text-[var(--foreground-muted)] select-all"
        >
          {feedUrl}
        </code>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CopyActionButton value={feedUrl} label="Copy feed" className="!py-1" />
          <a
            href={feedUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-cursor="external"
            className="font-data group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
          >
            Open XML
            <ArrowRight size={12} className="nudge-arrow" />
          </a>
        </div>
      </div>
    </div>
  );
}

export function WatchlistBuilderCard({ apiBase }: { apiBase: string }) {
  const [query, setQuery] = useState('Nigeria');
  const [topic, setTopic] = useState('');
  const [minSources, setMinSources] = useState<number>(2);
  const [originalOnly, setOriginalOnly] = useState(true);
  const minTrackRef = useRef<HTMLDivElement>(null);

  const watchUrl = useMemo(() => {
    const cleanBase = apiBase.replace(/\/+$/, '');
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (topic) params.set('topic', topic);
    params.set('min_sources', String(minSources));
    if (originalOnly) params.set('original_only', '1');
    return `${cleanBase}/api/v1/feeds/watch.xml?${params.toString()}`;
  }, [apiBase, query, topic, minSources, originalOnly]);

  return (
    <div className="flex h-full flex-col justify-between rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 sm:p-6">
      <div>
        <p className="eyebrow">Personal Watchlist RSS</p>
        <h3 className="font-display mt-2 text-[26px] leading-tight text-[var(--foreground)]">
          Filter by keyword, beat, or original reporting
        </h3>
        <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
          Drop a live query feed into Feedly, NetNewsWire, Miniflux, Slack, or n8n with zero accounts.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_9.5rem]">
          <label className="block min-w-0">
            <span className="font-data mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
              Keywords / entity
            </span>
            <input
              type="text"
              name="watchlist-query"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Nigeria, central bank, AI"
              className="w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 focus-visible:outline-none"
            />
          </label>

          <label className="block min-w-0">
            <span className="font-data mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
              Beat (optional)
            </span>
            <select
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              className="w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-2.5 py-2 text-[13.5px] text-[var(--foreground)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 focus-visible:outline-none"
            >
              <option value="">All beats</option>
              {BEAT_OPTIONS.map((b) => (
                <option key={b.slug} value={b.slug}>
                  {b.displayName}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
              Floor
            </span>
            <div
              ref={minTrackRef}
              role="group"
              aria-label="Minimum independent outlets"
              className="glass-track relative inline-flex items-center gap-1 rounded-[var(--radius-pill)] p-1"
            >
              <GlassSlidingLens containerRef={minTrackRef} activeKey={String(minSources)} variant="pill" />
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={minSources === n}
                  onClick={() => setMinSources(n)}
                  className={`font-data relative z-[1] cursor-pointer rounded-[var(--radius-pill)] px-2.5 py-1 text-[11px] tabular-nums transition-colors ${
                    minSources === n
                      ? 'font-medium text-[var(--inverse-foreground)]'
                      : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {n}+
                </button>
              ))}
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--foreground-muted)] select-none">
            <input
              type="checkbox"
              checked={originalOnly}
              onChange={(e) => setOriginalOnly(e.target.checked)}
              className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
            />
            <span>Exclude wire reprints</span>
          </label>
        </div>
      </div>

      <div className="mt-5 space-y-2.5 border-t border-[var(--border)] pt-4">
        <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 pl-3">
          <code
            title={watchUrl}
            className="font-data min-w-0 flex-1 truncate text-[11.5px] text-[var(--foreground)] select-all"
          >
            {watchUrl}
          </code>
          <CopyActionButton value={watchUrl} label="Copy" variant="outline" className="!min-w-[80px] !py-1" />
        </div>
        <div className="flex items-center justify-between gap-2 text-[11.5px]">
          <span className="font-data text-[var(--foreground-subtle)]">
            Live XML · zero auth
          </span>
          <a
            href={watchUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-cursor="external"
            className="font-data group inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
          >
            Open Watchlist RSS
            <ArrowRight size={12} className="nudge-arrow" />
          </a>
        </div>
      </div>
    </div>
  );
}

export default function SourceDirectory({ sources }: { sources: SourceInfo[] }) {
  const [query, setQuery] = useState('');
  const [tier, setTier] = useState<number | 'all'>('all');
  const [region, setRegion] = useState<string>('all');
  const [health, setHealth] = useState<SourceInfo['health'] | 'all'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({
    key: 'article_count',
    dir: -1,
  });

  const tiers = useMemo(
    () => [...new Set(sources.map((s) => s.tier ?? 4))].sort((a, b) => a - b),
    [sources]
  );
  const regions = useMemo(
    () =>
      [...new Set(sources.map((s) => (s.region || '').toLowerCase()).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b)
      ),
    [sources]
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sources
      .filter((s) => (tier === 'all' ? true : (s.tier ?? 4) === tier))
      .filter((s) => (region === 'all' ? true : (s.region || '').toLowerCase() === region))
      .filter((s) => (health === 'all' ? true : s.health === health))
      .filter((s) =>
        q
          ? [
              s.name,
              s.region_label,
              s.publisher_domain,
              s.parent_organization,
              s.country,
              s.source_role,
            ].some((v) => v?.toLowerCase().includes(q))
          : true
      )
      .sort((a, b) => {
        const av = a[sort.key];
        const bv = b[sort.key];
        if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * sort.dir;
        return ((Number(av) || 0) - (Number(bv) || 0)) * sort.dir;
      });
  }, [sources, query, tier, region, health, sort]);

  const setSortKey = (key: SortKey) =>
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 }
    );

  const hasActiveFilter = query.trim() !== '' || tier !== 'all' || region !== 'all' || health !== 'all';

  const resetFilters = () => {
    setQuery('');
    setTier('all');
    setRegion('all');
    setHealth('all');
  };

  return (
    <div>
      {/* Liquid Glass Filter & Search Console */}
      <div className="mb-5 flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <label className="glass-control flex min-w-0 w-full items-center gap-2.5 rounded-[var(--radius-pill)] px-4 py-2 focus-within:border-[var(--foreground)] focus-within:ring-2 focus-within:ring-[var(--accent)]/25 lg:max-w-xs">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
              className="shrink-0 text-[var(--foreground-subtle)]"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <span className="sr-only">Search sources</span>
            <input
              type="search"
              name="source-search"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search outlets, domains, owners…"
              className="min-w-0 flex-1 bg-transparent text-[15px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus-visible:outline-none sm:text-[13.5px]"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <FilterGroup
              label="Tier"
              value={tier}
              onChange={setTier}
              options={[
                { value: 'all' as const, label: 'All tiers' },
                ...tiers.map((t) => ({ value: t, label: TIER_NAMES[t] ?? `Tier ${t}` })),
              ]}
            />
            <FilterGroup
              label="Health"
              value={health}
              onChange={setHealth}
              options={[
                { value: 'all' as const, label: 'Any health' },
                ...(['active', 'stale', 'failing', 'pending'] as const)
                  .filter((h) => sources.some((s) => s.health === h))
                  .map((h) => ({
                    value: h,
                    label: HEALTH[h].label,
                    dotClass: HEALTH[h].dot,
                  })),
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
          {regions.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-data mr-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Region:
              </span>
              <button
                type="button"
                onClick={() => setRegion('all')}
                aria-pressed={region === 'all'}
                className={`font-data cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition-[background-color,border-color,color] duration-150 ${
                  region === 'all'
                    ? 'border-[var(--foreground)] bg-[var(--inverse)] text-[var(--inverse-foreground)]'
                    : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                }`}
              >
                All
              </button>
              {regions.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRegion(r)}
                  aria-pressed={region === r}
                  className={`font-data cursor-pointer rounded-full border px-2.5 py-1 text-[11px] capitalize transition-[background-color,border-color,color] duration-150 ${
                    region === r
                      ? 'border-[var(--foreground)] bg-[var(--inverse)] text-[var(--inverse-foreground)]'
                      : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {r.replace('-', ' ')}
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}

          {/* Mobile sort selector */}
          <div className="flex items-center gap-2 md:hidden">
            <label className="font-data text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
              Sort:
              <select
                value={sort.key}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                className="ml-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] text-[var(--foreground)]"
              >
                <option value="article_count">Articles</option>
                <option value="original_reporting_rate">Original %</option>
                <option value="corroboration_rate">Corroborated %</option>
                <option value="articles_broken_first">Broke first</option>
                <option value="name">Name</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* Responsive Tactile Publisher Directory (0px mobile overflow) */}
      <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]">
        {/* Desktop Column Headers */}
        <div className="hidden border-b border-[var(--border)] bg-[var(--surface)]/80 px-4 py-2.5 md:grid md:grid-cols-[minmax(0,2.1fr)_5.5rem_6rem_6rem_7.5rem_6.5rem] md:items-center md:gap-3">
          <button
            type="button"
            onClick={() => setSortKey('name')}
            className="text-label inline-flex cursor-pointer items-center gap-1 text-left text-[var(--foreground-subtle)] hover:text-[var(--foreground)]"
          >
            <span>Outlet &amp; domain</span>
            <ArrowDown
              size={11}
              className={`transition-transform duration-150 ${sort.key === 'name' ? 'opacity-100' : 'opacity-0'} ${sort.dir === 1 ? 'rotate-180' : ''}`}
            />
          </button>
          <SortHeader label="Articles" k="article_count" sort={sort} onSort={setSortKey} />
          <SortHeader label="Broke 1st" k="articles_broken_first" sort={sort} onSort={setSortKey} />
          <SortHeader label="Original" k="original_reporting_rate" sort={sort} onSort={setSortKey} />
          <SortHeader label="Corroborated" k="corroboration_rate" sort={sort} onSort={setSortKey} />
          <span className="text-label pl-3 text-[var(--foreground-subtle)]">Feed uptime</span>
        </div>

        {rows.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-body-md text-[var(--foreground-muted)]">
              No outlet matches the current search or filter criteria.
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="pill pill-outline mt-4 cursor-pointer text-[12px]"
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {rows.map((s) => {
              const h = HEALTH[s.health] ?? HEALTH.failing;
              const tierLabel = TIER_NAMES[s.tier ?? 4] ?? `Tier ${s.tier}`;
              const profileDomain = s.publisher_domain || s.name;
              const origRate =
                typeof s.original_reporting_rate === 'number' ? s.original_reporting_rate : null;

              return (
                <li key={s.url} className="min-w-0">
                  <Link
                    href={`/sources/${encodeURIComponent(profileDomain)}`}
                    data-cursor="inspect"
                    className="group block px-4 py-3.5 transition-colors duration-150 hover:bg-[var(--surface)]/75 md:grid md:grid-cols-[minmax(0,2.1fr)_5.5rem_6rem_6rem_7.5rem_6.5rem] md:items-center md:gap-3"
                  >
                    {/* Identity */}
                    <div className="flex min-w-0 items-start gap-3">
                      <SourceLogo
                        domain={s.publisher_domain || s.url}
                        name={s.name}
                        size="lg"
                        className="mt-0.5 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2 md:block">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="truncate text-[14.5px] font-medium text-[var(--foreground)] transition-colors group-hover:text-[var(--accent)]">
                              {s.name}
                            </span>
                            {s.source_type === 'primary' && (
                              <span className="font-data shrink-0 rounded-full border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--verified-teal)]">
                                Primary
                              </span>
                            )}
                          </div>
                          {/* Mobile inline health pill */}
                          <span
                            className="inline-flex shrink-0 items-center gap-1.5 md:hidden"
                            title={h.title}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${h.dot}`} aria-hidden="true" />
                            <span className="font-data text-[11px] text-[var(--foreground-muted)]">
                              {h.label}
                            </span>
                          </span>
                        </div>

                        <div className="font-data mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--foreground-subtle)]">
                          {s.publisher_domain && (
                            <span className="truncate text-[var(--foreground-muted)]">
                              {s.publisher_domain}
                            </span>
                          )}
                          {s.publisher_domain && <span aria-hidden="true">·</span>}
                          <span>{tierLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span>{s.region_label}</span>
                          {s.parent_organization && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{s.parent_organization}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Mobile Compact KPI Strip */}
                    <div className="font-data mt-3 grid grid-cols-4 gap-2 border-t border-[var(--border)]/70 pt-2.5 text-[11px] tabular-nums md:hidden">
                      <div>
                        <span className="block text-[9.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                          Articles
                        </span>
                        <span className="font-medium text-[var(--foreground)]">
                          {s.article_count.toLocaleString()}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                          Broke 1st
                        </span>
                        <span className="font-medium text-[var(--foreground)]">
                          {s.articles_broken_first > 0
                            ? s.articles_broken_first.toLocaleString()
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                          Original
                        </span>
                        <span className="font-medium text-[var(--foreground)]">
                          {origRate !== null && s.article_count > 0 ? `${origRate.toFixed(0)}%` : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                          Corrob.
                        </span>
                        <span className="font-medium text-[var(--foreground)]">
                          {s.corroboration_rate > 0 ? `${s.corroboration_rate.toFixed(0)}%` : '—'}
                        </span>
                      </div>
                    </div>

                    {/* Desktop Columns */}
                    <div className="font-data hidden text-right text-[12px] tabular-nums text-[var(--foreground-muted)] md:block">
                      {s.article_count.toLocaleString()}
                    </div>

                    <div className="font-data hidden text-right text-[12px] tabular-nums text-[var(--foreground-muted)] md:block">
                      {s.articles_broken_first > 0
                        ? s.articles_broken_first.toLocaleString()
                        : '—'}
                    </div>

                    <div className="font-data hidden text-right text-[12px] tabular-nums text-[var(--foreground-muted)] md:block">
                      {origRate !== null && s.article_count > 0 ? (
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <span
                            className="h-[3px] w-8 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                            aria-hidden="true"
                          >
                            <span
                              className="block h-full rounded-full bg-[var(--verified-teal)]"
                              style={{ width: `${Math.min(Math.max(origRate, 0), 100)}%` }}
                            />
                          </span>
                          <span>{origRate.toFixed(0)}%</span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </div>

                    <div className="hidden text-right md:block">
                      {s.corroboration_rate > 0 ? (
                        <span className="inline-flex items-center justify-end gap-1.5">
                          <span
                            className="h-[3px] w-10 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                            aria-hidden="true"
                          >
                            <span
                              className="block h-full rounded-full bg-[var(--accent)]"
                              style={{ width: `${Math.min(s.corroboration_rate, 100)}%` }}
                            />
                          </span>
                          <span className="font-data text-[12px] tabular-nums text-[var(--foreground-muted)]">
                            {s.corroboration_rate.toFixed(0)}%
                          </span>
                        </span>
                      ) : (
                        <span className="font-data text-[12px] text-[var(--foreground-subtle)]">—</span>
                      )}
                    </div>

                    <div className="hidden pl-3 md:flex md:items-center md:justify-between">
                      <span className="inline-flex items-center gap-1.5" title={h.title}>
                        <span className={`h-1.5 w-1.5 rounded-full ${h.dot}`} aria-hidden="true" />
                        <span className="font-data text-[11px] text-[var(--foreground-muted)]">
                          {h.label}
                        </span>
                      </span>
                      <ArrowRight
                        size={12}
                        className="nudge-arrow text-[var(--foreground-subtle)] opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                      />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="font-data text-[11px] text-[var(--foreground-subtle)]" aria-live="polite">
          Showing {rows.length} of {sources.length} monitored feeds · Select any outlet for its full transparency dossier.
        </p>
        <p className="font-data text-[11px] text-[var(--foreground-subtle)]">
          Feed uptime reflects technical reachability only — never journalistic reliability.
        </p>
      </div>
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
  options: { value: T; label: string; dotClass?: string }[];
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label={label}
      className="glass-track relative flex max-w-full flex-wrap gap-1 rounded-[var(--radius-card)] p-1 sm:rounded-[var(--radius-pill)]"
    >
      <GlassSlidingLens containerRef={trackRef} activeKey={String(value)} variant="pill" />
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={`relative z-[1] inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] px-2.5 py-1 text-[11.5px] transition-colors duration-200 ${
              active
                ? 'font-medium text-[var(--inverse-foreground)]'
                : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            {o.dotClass && (
              <span className={`h-1.5 w-1.5 rounded-full ${o.dotClass}`} aria-hidden="true" />
            )}
            <span>{o.label}</span>
          </button>
        );
      })}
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
    <button
      type="button"
      onClick={() => onSort(k)}
      aria-label={`Sort by ${label}`}
      className={`text-label inline-flex cursor-pointer items-center justify-end gap-1 transition-colors ${
        active
          ? 'text-[var(--foreground)]'
          : 'text-[var(--foreground-subtle)] hover:text-[var(--foreground-muted)]'
      }`}
    >
      <span>{label}</span>
      <ArrowDown
        size={11}
        className={`transition-transform duration-150 ${active ? 'opacity-100' : 'opacity-0'} ${sort.dir === 1 ? 'rotate-180' : ''}`}
      />
    </button>
  );
}
