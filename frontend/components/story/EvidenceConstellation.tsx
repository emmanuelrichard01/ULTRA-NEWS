"use client";

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';

import { GlassSlidingLens } from '@/components/LiquidGlass';
import { groupByOutlet } from '@/lib/outlets';
import type {
  ClaimEvidenceLink,
  NewsroomComparison,
  StoryArticle,
  StoryClaimItem,
} from '@/lib/types';

/**
 * EvidenceConstellation — flagship interactive visual intelligence suite
 * for the Story Page (Blueprint §15.1A, §15.1D, §15.1E).
 *
 * Three pure-SVG, zero-dependency, 100%-evidence-grounded lenses:
 *   1. Coverage Lineage  — cubic-Bézier Origin → Publisher flow diagram exposing
 *                          how syndicated wire copies collapse to single origins.
 *   2. Global Reach      — stylized world-region coverage map highlighting which
 *                          geographies are reporting vs silent on the event.
 *   3. Stance Matrix     — atomic Claim × Newsroom heatmap where every glyph
 *                          opens the exact quoted evidence span and provenance.
 */

interface EvidenceConstellationProps {
  articles: StoryArticle[];
  claims?: StoryClaimItem[];
  comparison?: NewsroomComparison | null;
}

type LensTab = 'lineage' | 'geography' | 'matrix';

interface LineageOriginNode {
  id: string;
  label: string;
  kind: 'original' | 'wire' | 'primary';
  publishers: string[];
  y: number;
  h: number;
}

interface LineagePubNode {
  key: string;
  name: string;
  domain: string;
  region: string;
  parentOrg: string | null;
  originId: string;
  kind: 'original' | 'wire' | 'primary';
  wireCredit: string | null;
  articleCount: number;
  y: number;
  h: number;
}

const REGION_META: Record<
  string,
  {
    label: string;
    cx: number;
    cy: number;
    path: string;
  }
> = {
  americas: {
    label: 'Americas',
    cx: 155,
    cy: 118,
    path: 'M78 44 L176 34 L214 68 L188 106 L170 128 L206 164 L182 224 L156 232 L144 176 L124 140 L102 108 L68 78 Z',
  },
  europe: {
    label: 'Europe',
    cx: 356,
    cy: 64,
    path: 'M304 42 L386 30 L424 54 L410 84 L366 90 L330 88 L302 72 Z',
  },
  africa: {
    label: 'Africa',
    cx: 364,
    cy: 154,
    path: 'M312 104 L388 100 L422 136 L402 206 L366 226 L338 190 L306 144 Z',
  },
  'middle-east': {
    label: 'Middle East',
    cx: 446,
    cy: 108,
    path: 'M414 86 L478 86 L488 124 L448 134 L418 118 Z',
  },
  asia: {
    label: 'Asia',
    cx: 544,
    cy: 90,
    path: 'M430 34 L624 38 L646 88 L608 138 L546 142 L494 126 L482 84 L434 74 Z',
  },
  oceania: {
    label: 'Oceania',
    cx: 604,
    cy: 194,
    path: 'M556 168 L636 164 L652 204 L620 222 L566 210 Z',
  },
};

function normalizeRegion(raw?: string | null): string {
  const r = (raw || '').trim().toLowerCase().replace(/\s+/g, '-');
  if (r === 'nigeria' || r === 'west-africa' || r === 'africa') return 'africa';
  if (r === 'north-america' || r === 'south-america' || r === 'us' || r === 'usa' || r === 'americas') return 'americas';
  if (r === 'uk' || r === 'eu' || r === 'europe') return 'europe';
  if (r === 'middle-east' || r === 'mena') return 'middle-east';
  if (r === 'asia' || r === 'asia-pacific' || r === 'india') return 'asia';
  if (r === 'oceania' || r === 'australia') return 'oceania';
  return 'global';
}

export default function EvidenceConstellation({
  articles,
  claims = [],
  comparison,
}: EvidenceConstellationProps) {
  const hasMatrix = claims.length > 0 && claims.some((c) => c.evidence.length > 0);
  const [tab, setTab] = useState<LensTab>('lineage');
  const [hoveredOrigin, setHoveredOrigin] = useState<string | null>(null);
  const [hoveredPub, setHoveredPub] = useState<string | null>(null);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const [selectedCell, setSelectedCell] = useState<{
    claimText: string;
    claimStatus: string;
    evidence: ClaimEvidenceLink;
  } | null>(null);
  const tabRef = useRef<HTMLDivElement>(null);

  const outlets = useMemo(() => groupByOutlet(articles), [articles]);

  // Build lookup of enriched comparison metadata per publisher domain
  const compByDomain = useMemo(() => {
    const map = new Map<
      string,
      { region: string; parentOrg: string | null; domain: string; wireCredit: string | null; originId: string; isSyndicated: boolean; sourceType: string }
    >();
    const allEntries = [
      ...(comparison?.newsrooms ?? []),
      ...(comparison?.primary_sources ?? []),
    ];
    for (const e of allEntries) {
      map.set(e.publisher_domain.toLowerCase(), {
        region: e.region || 'global',
        parentOrg: e.parent_organization ?? null,
        domain: e.publisher_domain,
        wireCredit: e.wire_credit ?? null,
        originId: e.independence_group_id,
        isSyndicated: e.is_syndicated,
        sourceType: e.source_type,
      });
    }
    return map;
  }, [comparison]);

  // -------------------------------------------------------------------------
  // 1. Lineage Flow geometry (capped cleanly to 12 publishers for crisp reading)
  // -------------------------------------------------------------------------
  const lineage = useMemo(() => {
    const shown = outlets.slice(0, 12);
    const totalCount = outlets.length;

    const rawPubs = shown.map((o) => {
      const first = o.first;
      const domain = (first.source.publisher || o.publisher || o.name).toLowerCase();
      const meta = compByDomain.get(domain);
      const isPrimary = (meta?.sourceType || first.source.source_type) === 'primary';
      const isWire = Boolean(meta?.isSyndicated ?? first.is_syndicated);
      const wireCredit = meta?.wireCredit ?? first.wire_credit ?? null;
      const originId =
        meta?.originId ||
        first.independence_group_id ||
        (isWire && wireCredit ? `wire:${wireCredit.toLowerCase()}` : `pub:${domain}`);
      const kind: 'original' | 'wire' | 'primary' = isPrimary
        ? 'primary'
        : isWire || originId.startsWith('wire:')
          ? 'wire'
          : 'original';

      return {
        key: domain,
        name: o.name,
        domain: meta?.domain || first.source.publisher || o.name,
        region: normalizeRegion(meta?.region || first.source.region),
        parentOrg: meta?.parentOrg ?? first.source.parent_organization ?? null,
        originId,
        kind,
        wireCredit,
        articleCount: o.articles.length,
      };
    });

    // Group left-side origins
    const originMap = new Map<
      string,
      { id: string; label: string; kind: 'original' | 'wire' | 'primary'; publishers: string[] }
    >();
    for (const p of rawPubs) {
      const existing = originMap.get(p.originId);
      if (existing) {
        existing.publishers.push(p.key);
        if (p.kind === 'wire') existing.kind = 'wire';
      } else {
        const prettyLabel = p.originId.startsWith('wire:')
          ? `${(p.wireCredit || p.originId.slice(5)).toUpperCase()} Wire Pool`
          : p.kind === 'primary'
            ? `${p.name} (Primary)`
            : p.name;
        originMap.set(p.originId, {
          id: p.originId,
          label: prettyLabel,
          kind: p.kind,
          publishers: [p.key],
        });
      }
    }

    // Order origins: multi-publisher wire pools first so the collapse jumps off the page!
    const orderedOrigins = [...originMap.values()].sort(
      (a, b) => b.publishers.length - a.publishers.length
    );

    // Order publishers grouped by their origin so ribbons never cross chaotically
    const pubByKey = new Map(rawPubs.map((p) => [p.key, p]));
    const orderedPubs = orderedOrigins.flatMap((orig) =>
      orig.publishers.map((k) => pubByKey.get(k)!).filter(Boolean)
    );

    const rowH = 26;
    const rowGap = 7;
    const topPad = 24;
    const bottomPad = 18;
    const svgH = Math.max(180, topPad + orderedPubs.length * (rowH + rowGap) + bottomPad);

    const pubNodes: LineagePubNode[] = orderedPubs.map((p, idx) => ({
      ...p,
      y: topPad + idx * (rowH + rowGap),
      h: rowH,
    }));

    const pubNodeMap = new Map(pubNodes.map((p) => [p.key, p]));

    const originNodes: LineageOriginNode[] = orderedOrigins.map((orig) => {
      const children = orig.publishers.map((k) => pubNodeMap.get(k)!).filter(Boolean);
      const minY = Math.min(...children.map((c) => c.y));
      const maxY = Math.max(...children.map((c) => c.y + c.h));
      return {
        ...orig,
        y: minY,
        h: Math.max(rowH, maxY - minY),
      };
    });

    const totalOrigins =
      comparison?.syndication_summary?.independent_reporting_origins ?? originNodes.length;
    const wireReprints =
      comparison?.syndication_summary?.wire_reprint_count ??
      rawPubs.filter((p) => p.kind === 'wire').length;

    return {
      originNodes,
      pubNodes,
      svgH,
      totalPublishers: comparison?.syndication_summary?.total_publishers ?? totalCount,
      totalOrigins,
      wireReprints,
      truncated: totalCount > shown.length,
    };
  }, [outlets, compByDomain, comparison]);

  // -------------------------------------------------------------------------
  // 2. Geographic Reach aggregation
  // -------------------------------------------------------------------------
  const geo = useMemo(() => {
    const byRegion = new Map<
      string,
      { name: string; domain: string; isSyndicated: boolean; isPrimary: boolean }[]
    >();
    for (const o of outlets) {
      const domain = (o.first.source.publisher || o.publisher || o.name).toLowerCase();
      const meta = compByDomain.get(domain);
      const reg = normalizeRegion(meta?.region || o.first.source.region);
      const list = byRegion.get(reg) ?? [];
      list.push({
        name: o.name,
        domain: meta?.domain || o.first.source.publisher || o.name,
        isSyndicated: Boolean(meta?.isSyndicated ?? o.first.is_syndicated),
        isPrimary: (meta?.sourceType || o.first.source.source_type) === 'primary',
      });
      byRegion.set(reg, list);
    }
    const maxCount = Math.max(1, ...[...byRegion.values()].map((l) => l.length));
    const represented = Object.keys(REGION_META).filter((r) => (byRegion.get(r)?.length ?? 0) > 0);
    const silent = Object.keys(REGION_META).filter((r) => (byRegion.get(r)?.length ?? 0) === 0);
    const globalWires = byRegion.get('global') ?? [];
    return { byRegion, maxCount, represented, silent, globalWires };
  }, [outlets, compByDomain]);

  // -------------------------------------------------------------------------
  // 3. Atomic Claim × Newsroom Stance Matrix
  // -------------------------------------------------------------------------
  const matrix = useMemo(() => {
    if (!hasMatrix) return null;
    const topClaims = claims.slice(0, 8);
    // Collect top 7 publishers with the most evidence links across these claims
    const pubCounts = new Map<string, { name: string; domain: string; count: number }>();
    for (const c of topClaims) {
      for (const ev of c.evidence) {
        const key = (ev.publisher_domain || ev.outlet).toLowerCase();
        const cur = pubCounts.get(key);
        if (cur) cur.count += 1;
        else pubCounts.set(key, { name: ev.outlet, domain: ev.publisher_domain || ev.outlet, count: 1 });
      }
    }
    const cols = [...pubCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 7);

    const rows = topClaims.map((c) => {
      const cells = cols.map((col) => {
        const match = c.evidence.find(
          (ev) => (ev.publisher_domain || ev.outlet).toLowerCase() === col.domain.toLowerCase()
        );
        return match ?? null;
      });
      return { claim: c, cells };
    });

    return { cols, rows };
  }, [claims, hasMatrix]);

  if (outlets.length < 2) return null;

  const activePubObj = hoveredPub
    ? lineage.pubNodes.find((p) => p.key === hoveredPub) ?? null
    : null;
  const activeOriginObj = hoveredOrigin
    ? lineage.originNodes.find((o) => o.id === hoveredOrigin) ?? null
    : null;

  const activeRegionKey =
    selectedRegion && geo.byRegion.has(selectedRegion)
      ? selectedRegion
      : geo.represented[0] ?? 'global';
  const activeRegionOutlets = geo.byRegion.get(activeRegionKey) ?? [];

  const tabs: { id: LensTab; label: string }[] = [
    { id: 'lineage', label: 'Coverage lineage' },
    { id: 'geography', label: `Global reach (${geo.represented.length})` },
    ...(hasMatrix ? [{ id: 'matrix' as const, label: `Stance matrix (${claims.length})` }] : []),
  ];

  const colorForKind = (kind: 'original' | 'wire' | 'primary') =>
    kind === 'wire'
      ? 'var(--signal-amber)'
      : kind === 'primary'
        ? 'var(--foreground)'
        : 'var(--verified-teal)';

  return (
    <section
      id="constellation"
      aria-labelledby="constellation-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t border-[var(--border)] pt-9 pb-2"
    >
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow mb-2">Evidence intelligence · visual audit</p>
          <h2
            id="constellation-heading"
            className="text-display-lg font-display text-[var(--foreground)]"
          >
            {tab === 'lineage'
              ? 'Reporting lineage & independence'
              : tab === 'geography'
                ? 'Where this story is reported'
                : 'Claim stance across newsrooms'}
          </h2>
        </div>

        <div
          ref={tabRef}
          role="tablist"
          aria-label="Evidence visualization lens"
          className="glass-track inline-flex max-w-full flex-nowrap items-center gap-1 self-start overflow-x-auto rounded-[var(--radius-pill)] p-1 sm:self-auto"
        >
          <GlassSlidingLens
            containerRef={tabRef}
            activeKey={tab}
            selector='[aria-selected="true"]'
            variant="pill"
          />
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              data-glass-active={tab === t.id ? 'true' : undefined}
              onClick={() => setTab(t.id)}
              className={`font-data relative z-[1] shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] px-3 py-1.5 text-[11px] transition-colors ${
                tab === t.id
                  ? 'font-medium text-[var(--inverse-foreground)]'
                  : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ============================================================ TAB 1: LINEAGE FLOW */}
      {tab === 'lineage' && (
        <div
          data-cursor="inspect"
          className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3.5">
            <p className="text-body-sm text-[var(--foreground-muted)]">
              <strong className="font-semibold text-[var(--foreground)]">
                {lineage.totalPublishers} {lineage.totalPublishers === 1 ? 'publisher' : 'publishers'}
              </strong>{' '}
              resolve to{' '}
              <strong className="font-semibold text-[var(--verified-teal)]">
                {lineage.totalOrigins} independent reporting {lineage.totalOrigins === 1 ? 'origin' : 'origins'}
              </strong>
              {lineage.wireReprints > 0
                ? ` · ${lineage.wireReprints} syndicated wire ${lineage.wireReprints === 1 ? 'reprint collapsed' : 'reprints collapsed'}.`
                : ' · zero wire-reprint inflation detected.'}
            </p>
            <div className="font-data flex flex-wrap items-center gap-3 text-[10.5px] text-[var(--foreground-subtle)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--verified-teal)]" />
                Original
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--signal-amber)]" />
                Wire origin
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--foreground)]" />
                Primary doc
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 680 ${lineage.svgH}`}
              className="h-auto w-full min-w-[520px]"
              role="img"
              aria-label={`Coverage lineage diagram: ${lineage.totalPublishers} publishers mapped from ${lineage.totalOrigins} independent reporting origins.`}
            >
              {/* Column Headers */}
              <text x="12" y="13" className="font-data" fontSize="10" fill="var(--foreground-subtle)" letterSpacing="0.08em">
                REPORTING ORIGINS ({lineage.originNodes.length})
              </text>
              <text x="668" y="13" textAnchor="end" className="font-data" fontSize="10" fill="var(--foreground-subtle)" letterSpacing="0.08em">
                PUBLISHERS ({lineage.pubNodes.length}{lineage.truncated ? '+' : ''})
              </text>

              {/* Cubic Bézier lineage ribbons */}
              {lineage.pubNodes.map((pub) => {
                const orig = lineage.originNodes.find((o) => o.id === pub.originId);
                if (!orig) return null;
                const x1 = 216;
                const y1 = orig.y + orig.h / 2;
                const x2 = 464;
                const y2 = pub.y + pub.h / 2;
                const midX = (x1 + x2) / 2;
                const isHighlighted =
                  (!hoveredOrigin && !hoveredPub) ||
                  hoveredOrigin === orig.id ||
                  hoveredPub === pub.key;
                const isFocused = hoveredOrigin === orig.id || hoveredPub === pub.key;

                return (
                  <path
                    key={`${orig.id}->${pub.key}`}
                    d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={colorForKind(pub.kind)}
                    strokeWidth={isFocused ? 2.6 : 1.5}
                    strokeOpacity={isFocused ? 0.92 : isHighlighted ? 0.42 : 0.1}
                    className="transition-[opacity,transform,fill,stroke] duration-200"
                  />
                );
              })}

              {/* Left column: Origin nodes */}
              {lineage.originNodes.map((orig) => {
                const active =
                  (!hoveredOrigin && !hoveredPub) ||
                  hoveredOrigin === orig.id ||
                  (activePubObj && activePubObj.originId === orig.id);
                const accent = colorForKind(orig.kind);
                return (
                  <g
                    key={orig.id}
                    onMouseEnter={() => {
                      setHoveredOrigin(orig.id);
                      setHoveredPub(null);
                    }}
                    onMouseLeave={() => setHoveredOrigin(null)}
                    className="cursor-pointer"
                    opacity={active ? 1 : 0.35}
                  >
                    <rect
                      x="10"
                      y={orig.y}
                      width="206"
                      height={orig.h}
                      rx="6"
                      fill="var(--surface)"
                      stroke={hoveredOrigin === orig.id ? accent : 'var(--border)'}
                      strokeWidth={hoveredOrigin === orig.id ? 1.5 : 1}
                    />
                    <rect
                      x="10"
                      y={orig.y}
                      width="4"
                      height={orig.h}
                      rx="2"
                      fill={accent}
                    />
                    <text
                      x="22"
                      y={orig.y + orig.h / 2 + 4}
                      fontSize="11.5"
                      fontWeight="500"
                      fill="var(--foreground)"
                    >
                      {orig.label.length > 22 ? orig.label.slice(0, 21) + '…' : orig.label}
                    </text>
                    {orig.publishers.length > 1 && (
                      <text
                        x="208"
                        y={orig.y + orig.h / 2 + 3.5}
                        textAnchor="end"
                        className="font-data"
                        fontSize="10"
                        fill={accent}
                      >
                        ×{orig.publishers.length}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Right column: Publisher nodes */}
              {lineage.pubNodes.map((pub) => {
                const active =
                  (!hoveredOrigin && !hoveredPub) ||
                  hoveredPub === pub.key ||
                  hoveredOrigin === pub.originId;
                const accent = colorForKind(pub.kind);
                return (
                  <g
                    key={pub.key}
                    onMouseEnter={() => {
                      setHoveredPub(pub.key);
                      setHoveredOrigin(null);
                    }}
                    onMouseLeave={() => setHoveredPub(null)}
                    className="cursor-pointer"
                    opacity={active ? 1 : 0.35}
                  >
                    <rect
                      x="464"
                      y={pub.y}
                      width="206"
                      height={pub.h}
                      rx="6"
                      fill="var(--surface)"
                      stroke={hoveredPub === pub.key ? accent : 'var(--border)'}
                      strokeWidth={hoveredPub === pub.key ? 1.5 : 1}
                    />
                    <circle
                      cx="476"
                      cy={pub.y + pub.h / 2}
                      r="3.2"
                      fill={accent}
                    />
                    <text
                      x="486"
                      y={pub.y + pub.h / 2 + 4}
                      fontSize="11.5"
                      fill="var(--foreground)"
                    >
                      {pub.name.length > 20 ? pub.name.slice(0, 19) + '…' : pub.name}
                    </text>
                    <text
                      x="662"
                      y={pub.y + pub.h / 2 + 3.5}
                      textAnchor="end"
                      className="font-data"
                      fontSize="9.5"
                      fill="var(--foreground-subtle)"
                    >
                      {pub.kind === 'wire'
                        ? pub.wireCredit || 'WIRE'
                        : pub.region === 'americas'
                          ? 'AM'
                          : pub.region === 'europe'
                            ? 'EU'
                            : pub.region === 'africa'
                              ? 'AF'
                              : pub.region === 'middle-east'
                                ? 'MENA'
                                : pub.region === 'asia'
                                  ? 'ASIA'
                                  : pub.region === 'oceania'
                                    ? 'OCE'
                                    : 'INTL'}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Interactive focus inspector bar */}
          <div className="mt-3 flex min-h-[2.25rem] flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-[12px]">
            {activePubObj ? (
              <>
                <span className="text-[var(--foreground-muted)]">
                  <strong className="text-[var(--foreground)]">{activePubObj.name}</strong>
                  {activePubObj.parentOrg ? ` (${activePubObj.parentOrg})` : ''} ·{' '}
                  <span className="capitalize">{activePubObj.region.replace('-', ' ')}</span> ·{' '}
                  {activePubObj.kind === 'wire'
                    ? `Syndicated wire copy${activePubObj.wireCredit ? ` (${activePubObj.wireCredit})` : ''}`
                    : activePubObj.kind === 'primary'
                      ? 'Primary institutional document'
                      : 'Independent original reporting'}
                </span>
                <Link
                  href={`/sources/${encodeURIComponent(activePubObj.domain)}`}
                  className="font-data text-[11px] text-[var(--accent)] hover:underline"
                >
                  Open publisher profile →
                </Link>
              </>
            ) : activeOriginObj ? (
              <span className="text-[var(--foreground-muted)]">
                Origin <strong className="text-[var(--foreground)]">{activeOriginObj.label}</strong>{' '}
                accounts for {activeOriginObj.publishers.length}{' '}
                {activeOriginObj.publishers.length === 1 ? 'publisher' : 'publishers'} in this cluster (counted once toward corroboration).
              </span>
            ) : (
              <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                Hover any reporting origin or newsroom node to trace syndication &amp; ownership lineage.
              </span>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ TAB 2: GLOBAL REACH */}
      {tab === 'geography' && (
        <div
          data-cursor="inspect"
          className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-6"
        >
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-center">
            <div className="overflow-hidden">
              <svg
                viewBox="0 0 700 260"
                className="h-auto w-full"
                role="img"
                aria-label={`Geographic reporting footprint across ${geo.represented.length} world regions.`}
              >
                {/* Faint broadsheet latitude hairlines */}
                {[65, 130, 195].map((y) => (
                  <line
                    key={y}
                    x1="20"
                    x2="680"
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeWidth="0.75"
                    strokeDasharray="2 4"
                  />
                ))}

                {Object.entries(REGION_META).map(([key, meta]) => {
                  const count = geo.byRegion.get(key)?.length ?? 0;
                  const active = count > 0;
                  const selected = activeRegionKey === key;
                  const radius = active ? 8 + Math.round((count / geo.maxCount) * 14) : 4;
                  const labelY = key === 'europe' ? meta.cy - radius - 7 : meta.cy + radius + 13;

                  return (
                    <g
                      key={key}
                      onClick={() => active && setSelectedRegion(key)}
                      className={active ? 'cursor-pointer' : 'cursor-default'}
                    >
                      <path
                        d={meta.path}
                        fill={
                          active
                            ? selected
                              ? 'var(--verified-teal)'
                              : 'var(--accent)'
                            : 'var(--surface-sunken)'
                        }
                        fillOpacity={active ? (selected ? 0.24 : 0.13) : 0.55}
                        stroke={
                          selected
                            ? 'var(--verified-teal)'
                            : active
                              ? 'var(--accent)'
                              : 'var(--border-strong)'
                        }
                        strokeWidth={selected ? 1.6 : 1}
                        className="transition-[opacity,transform,fill,stroke] duration-200"
                      />

                      {active && (
                        <circle
                          cx={meta.cx}
                          cy={meta.cy}
                          r={radius + 5}
                          fill="var(--verified-teal)"
                          fillOpacity={selected ? 0.22 : 0.1}
                        />
                      )}
                      <circle
                        cx={meta.cx}
                        cy={meta.cy}
                        r={radius}
                        fill={active ? 'var(--verified-teal)' : 'var(--border-strong)'}
                        stroke="var(--surface-elevated)"
                        strokeWidth="1.5"
                      />
                      {active && (
                        <text
                          x={meta.cx}
                          y={meta.cy + 4}
                          textAnchor="middle"
                          className="font-data"
                          fontSize="11"
                          fontWeight="600"
                          fill="#ffffff"
                        >
                          {count}
                        </text>
                      )}
                      <text
                        x={meta.cx}
                        y={labelY}
                        textAnchor="middle"
                        className="font-data"
                        fontSize="10"
                        fill={active ? 'var(--foreground)' : 'var(--foreground-subtle)'}
                      >
                        {meta.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Region Breakdown Inspector */}
            <div className="border-t border-[var(--border)] pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              <div className="flex flex-wrap gap-1.5">
                {geo.represented.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSelectedRegion(r)}
                    className={`font-data rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                      activeRegionKey === r
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                        : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)]'
                    }`}
                  >
                    {REGION_META[r]?.label ?? r} ({geo.byRegion.get(r)?.length ?? 0})
                  </button>
                ))}
                {geo.globalWires.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedRegion('global')}
                    className={`font-data rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                      activeRegionKey === 'global'
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                        : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)]'
                    }`}
                  >
                    Global wire ({geo.globalWires.length})
                  </button>
                )}
              </div>

              <div className="mt-4">
                <p className="font-data text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Outlets reporting from{' '}
                  {REGION_META[activeRegionKey]?.label ?? 'Global wire'}
                </p>
                <ul className="mt-2.5 divide-y divide-[var(--border)]">
                  {activeRegionOutlets.map((o) => (
                    <li
                      key={o.domain + o.name}
                      className="flex items-center justify-between gap-2 py-2 text-[13px]"
                    >
                      <Link
                        href={`/sources/${encodeURIComponent(o.domain)}`}
                        className="font-medium text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                      >
                        {o.name}
                      </Link>
                      <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                        {o.isPrimary ? 'Primary' : o.isSyndicated ? 'Wire copy' : 'Original'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {geo.silent.length > 0 && (
                <p className="font-data mt-4 border-t border-[var(--border)] pt-3 text-[11px] leading-relaxed text-[var(--foreground-subtle)]">
                  No monitored coverage yet from:{' '}
                  {geo.silent.map((r) => REGION_META[r]?.label ?? r).join(', ')}.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ TAB 3: STANCE MATRIX */}
      {tab === 'matrix' && matrix && (
        <div
          data-cursor="inspect"
          className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-sm text-[var(--foreground-muted)]">
              Click any stance marker to inspect the exact quoted evidence excerpt from that newsroom.
            </p>
            <div className="font-data flex flex-wrap items-center gap-3 text-[10.5px] text-[var(--foreground-subtle)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--verified-teal)]" />
                Supports
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[var(--signal-amber)]" />
                Attributes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rotate-45 bg-[var(--wire-red)]" />
                Contradicts
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border)]">
                  <th className="text-label py-2 pr-4 text-[var(--foreground-subtle)]">
                    Atomic claim
                  </th>
                  {matrix.cols.map((col) => (
                    <th
                      key={col.domain}
                      className="font-data px-2 py-2 text-center text-[10.5px] font-medium text-[var(--foreground-muted)]"
                    >
                      <Link
                        href={`/sources/${encodeURIComponent(col.domain)}`}
                        className="hover:text-[var(--accent)] hover:underline"
                      >
                        {col.name.length > 12 ? col.name.slice(0, 11) + '…' : col.name}
                      </Link>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {matrix.rows.map(({ claim, cells }) => (
                  <tr key={claim.claim_id} className="hover:bg-[var(--surface)]/50">
                    <td className="py-3 pr-4 text-[12.5px] leading-snug text-[var(--foreground)]">
                      <span className="line-clamp-2">{claim.claim_text}</span>
                    </td>
                    {cells.map((ev, cIdx) => {
                      const isSelected =
                        selectedCell?.evidence === ev && selectedCell?.claimText === claim.claim_text;
                      return (
                        <td key={cIdx} className="px-2 py-3 text-center">
                          {ev ? (
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedCell({
                                  claimText: claim.claim_text,
                                  claimStatus: claim.expanded_status,
                                  evidence: ev,
                                })
                              }
                              aria-label={`${ev.outlet}: ${ev.stance} — inspect evidence`}
                              className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-transform [@media(hover:hover)_and_(pointer:fine)]:hover:scale-110 ${
                                isSelected ? 'ring-2 ring-[var(--foreground)] ring-offset-1 ring-offset-[var(--surface-elevated)]' : ''
                              }`}
                            >
                              {ev.stance === 'supports' ? (
                                <span className="h-3 w-3 rounded-full bg-[var(--verified-teal)]" />
                              ) : ev.stance === 'contradicts' ? (
                                <span className="h-3 w-3 rotate-45 bg-[var(--wire-red)]" />
                              ) : ev.stance === 'attributes' ? (
                                <span className="h-3 w-3 rounded-full border-2 border-[var(--signal-amber)]" />
                              ) : (
                                <span className="h-2 w-2 rounded-full bg-[var(--foreground-subtle)]/50" />
                              )}
                            </button>
                          ) : (
                            <span
                              className="inline-block h-1 w-1 rounded-full bg-[var(--border-strong)]"
                              aria-hidden="true"
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selectedCell && (
            <div className="mt-4 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-data flex flex-wrap items-center gap-2 text-[11px]">
                  <Link
                    href={`/sources/${encodeURIComponent(selectedCell.evidence.publisher_domain)}`}
                    className="font-semibold text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                  >
                    {selectedCell.evidence.outlet}
                  </Link>
                  <span className="uppercase text-[var(--accent)]">
                    {selectedCell.evidence.stance}
                  </span>
                  <span className="text-[var(--foreground-subtle)]">
                    · {selectedCell.evidence.evidence_class.replace(/_/g, ' ')} ·{' '}
                    {selectedCell.evidence.independence_group_id}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedCell(null)}
                  className="font-data text-[11px] text-[var(--foreground-subtle)] hover:text-[var(--foreground)]"
                >
                  Close ✕
                </button>
              </div>
              {selectedCell.evidence.span_excerpt && (
                <p className="mt-2 text-[13px] leading-relaxed text-[var(--foreground-muted)]">
                  “{selectedCell.evidence.span_excerpt}”
                </p>
              )}
              <a
                href={selectedCell.evidence.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-data mt-2 inline-block text-[11px] text-[var(--accent)] hover:underline"
              >
                Open source article ↗
              </a>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
