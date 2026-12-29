"use client";

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';

import { GlassSlidingLens } from '@/components/LiquidGlass';
import SourceLogo from '@/components/SourceLogo';
import { groupByOutlet } from '@/lib/outlets';
import { resolveSourceLogo } from '@/lib/sourceLogos';
import type {
  ClaimEvidenceLink,
  NewsroomComparison,
  StoryArticle,
  StoryClaimItem,
} from '@/lib/types';

/**
 * EvidenceConstellation — flagship interactive visual audit workbench
 * for the Story Dossier.
 *
 * Pure-SVG, zero-dependency, 100% evidence-grounded visual intelligence across
 * three complementary forensic lenses + an executive audit telemetry bar:
 *   1. Coverage Lineage  — Proportional alluvial flow (Origin or Parent Org ->
 *                          Publisher) with filing-delay telemetry, filters, and
 *                          click-to-pin investigative drawer.
 *   2. Global Reach      — Algorithmic geodesic dot-matrix world atlas with
 *                          chronological propagation arcs from the breaking
 *                          region, dual-ring original/wire encoding, echo-
 *                          chamber spread gauge, and silent-region blindspots.
 *   3. Stance Matrix     — Forensic Claim x Newsroom heatmap with status
 *                          filtering, row consensus bars, row/column crosshair
 *                          alignment, semantic glyphs, and a steppable verbatim
 *                          provenance drawer.
 *
 * Every `[data-cursor="inspect"]` attribute is strictly scoped to genuine
 * interactive controls (clickable SVG nodes, buttons, links) — never dead
 * container whitespace. Zero hover blue glows.
 */

interface EvidenceConstellationProps {
  articles: StoryArticle[];
  claims?: StoryClaimItem[];
  comparison?: NewsroomComparison | null;
}

type LensTab = 'lineage' | 'geography' | 'matrix';
type LineageFilter = 'all' | 'original' | 'wire' | 'primary';
type LineageGroupBy = 'origin' | 'parent';
type MatrixFilter = 'all' | 'corroborated' | 'contested' | 'attributed' | 'single';

interface EnrichedPublisher {
  key: string;
  name: string;
  domain: string;
  region: string;
  parentOrg: string | null;
  originId: string;
  kind: 'original' | 'wire' | 'primary';
  wireCredit: string | null;
  articleCount: number;
  headline: string;
  articleUrl: string;
  author: string | null;
  publishedAt: string;
  publishedMs: number;
  delayMinutes: number;
  isFirst: boolean;
}

interface LineageGroupNode {
  id: string;
  label: string;
  sublabel: string;
  kind: 'original' | 'wire' | 'primary';
  publishers: string[];
  totalArticles: number;
  y: number;
  h: number;
}

interface LineagePubNode extends EnrichedPublisher {
  groupId: string;
  y: number;
  h: number;
}

interface RegionSpec {
  id: string;
  label: string;
  short: string;
  /** Equirectangular hub anchor in lon/lat degrees */
  lon: number;
  lat: number;
  /** Coarse landmass silhouettes in [lon, lat] for dot-matrix rasterisation */
  polygons: [number, number][][];
}

const REGION_SPECS: readonly RegionSpec[] = [
  {
    id: 'americas',
    label: 'Americas',
    short: 'AM',
    lon: -86,
    lat: 16,
    polygons: [
      // North & Central America
      [
        [-164, 65], [-134, 70], [-95, 70], [-60, 56], [-66, 44], [-78, 28],
        [-84, 18], [-82, 9], [-96, 15], [-112, 26], [-126, 40], [-142, 58],
      ],
      // Greenland
      [[-52, 62], [-42, 74], [-22, 76], [-24, 65], [-42, 59]],
      // South America
      [
        [-80, 10], [-64, 10], [-36, -6], [-40, -24], [-56, -38],
        [-68, -54], [-74, -46], [-74, -18], [-81, -4],
      ],
    ],
  },
  {
    id: 'europe',
    label: 'Europe',
    short: 'EU',
    lon: 14,
    lat: 51,
    polygons: [
      [
        [-10, 38], [-8, 56], [8, 69], [32, 70], [44, 62],
        [40, 44], [26, 38], [14, 40], [4, 43], [-6, 36],
      ],
    ],
  },
  {
    id: 'africa',
    label: 'Africa',
    short: 'AF',
    lon: 20,
    lat: 2,
    polygons: [
      [
        [-17, 16], [-12, 34], [10, 36], [33, 31], [42, 12], [51, 11],
        [41, -12], [33, -28], [20, -35], [14, -22], [9, -2], [-6, 5],
      ],
    ],
  },
  {
    id: 'middle-east',
    label: 'Middle East',
    short: 'MENA',
    lon: 46,
    lat: 27,
    polygons: [
      [
        [34, 36], [48, 39], [61, 35], [60, 22], [54, 16],
        [44, 13], [36, 22], [34, 31],
      ],
    ],
  },
  {
    id: 'asia',
    label: 'Asia',
    short: 'ASIA',
    lon: 102,
    lat: 36,
    polygons: [
      // Mainland Eurasia / East & South Asia
      [
        [45, 42], [48, 66], [90, 72], [142, 68], [164, 60], [142, 42],
        [130, 32], [122, 22], [108, 12], [100, 4], [96, 18], [86, 22],
        [78, 8], [68, 24], [61, 35], [52, 40],
      ],
      // Japan / Maritime SE Asia
      [[130, 31], [144, 44], [146, 39], [134, 30]],
      [[96, 5], [124, 5], [128, -8], [104, -8]],
    ],
  },
  {
    id: 'oceania',
    label: 'Oceania',
    short: 'OCE',
    lon: 138,
    lat: -26,
    polygons: [
      // Australia
      [
        [114, -22], [129, -12], [144, -14], [154, -26], [148, -38],
        [134, -35], [116, -34],
      ],
      // New Zealand
      [[166, -46], [178, -36], [178, -42], [168, -47]],
    ],
  },
];

const REGION_BY_ID = new Map(REGION_SPECS.map((r) => [r.id, r]));

const MAP_W = 720;
const MAP_H = 330;

function projectLonLat(lon: number, lat: number): [number, number] {
  const x = ((lon + 172) / 356) * (MAP_W - 28) + 14;
  const y = ((82 - lat) / 146) * (MAP_H - 28) + 14;
  return [x, y];
}

function pointInPolygon(lon: number, lat: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

interface AtlasDot {
  x: number;
  y: number;
  regionId: string;
}

// Precompute once at module load — zero runtime cost per render!
const ATLAS_DOTS: readonly AtlasDot[] = (() => {
  const dots: AtlasDot[] = [];
  for (let lat = 74; lat >= -56; lat -= 4.4) {
    for (let lon = -168; lon <= 178; lon += 4.6) {
      for (const region of REGION_SPECS) {
        if (region.polygons.some((poly) => pointInPolygon(lon, lat, poly))) {
          const [x, y] = projectLonLat(lon, lat);
          dots.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, regionId: region.id });
          break;
        }
      }
    }
  }
  return dots;
})();

function normalizeRegion(raw?: string | null): string {
  const r = (raw || '').trim().toLowerCase().replace(/\s+/g, '-');
  if (r === 'nigeria' || r === 'west-africa' || r === 'africa') return 'africa';
  if (
    r === 'north-america' ||
    r === 'south-america' ||
    r === 'us' ||
    r === 'usa' ||
    r === 'americas'
  ) {
    return 'americas';
  }
  if (r === 'uk' || r === 'eu' || r === 'europe') return 'europe';
  if (r === 'middle-east' || r === 'mena') return 'middle-east';
  if (r === 'asia' || r === 'asia-pacific' || r === 'india') return 'asia';
  if (r === 'oceania' || r === 'australia') return 'oceania';
  return 'global';
}

function formatDelay(minutes: number): string {
  if (minutes <= 1) return 'First';
  if (minutes < 60) return `+${Math.round(minutes)}m`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const remH = h % 24;
    return remH > 0 ? `+${d}d ${remH}h` : `+${d}d`;
  }
  return m > 0 ? `+${h}h ${m}m` : `+${h}h`;
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function classifyClaimBucket(claim: StoryClaimItem): Exclude<MatrixFilter, 'all'> {
  const s = claim.expanded_status || claim.status;
  if (s === 'disputed' || s === 'contradicted' || claim.evidence.some((e) => e.stance === 'contradicts')) {
    return 'contested';
  }
  if (claim.primary_source_only) return 'attributed';
  if (s === 'corroborated' || claim.independence_group_count >= 2) return 'corroborated';
  return 'single';
}

function stanceBadgeMeta(stance: ClaimEvidenceLink['stance']) {
  switch (stance) {
    case 'supports':
      return { symbol: '✓', label: 'Supports', color: 'var(--verified-teal)' };
    case 'contradicts':
      return { symbol: '✕', label: 'Contradicts', color: 'var(--wire-red)' };
    case 'attributes':
      return { symbol: '″', label: 'Attributes', color: 'var(--signal-amber)' };
    default:
      return { symbol: '○', label: stance === 'contextualises' ? 'Context' : 'Mentions', color: 'var(--foreground-subtle)' };
  }
}

export default function EvidenceConstellation({
  articles,
  claims = [],
  comparison,
}: EvidenceConstellationProps) {
  const hasMatrix = claims.length > 0 && claims.some((c) => c.evidence.length > 0);
  const [tab, setTab] = useState<LensTab>('lineage');

  // Tab 1 — Coverage Lineage state (hover preview + click-to-pin!)
  const [lineageFilter, setLineageFilter] = useState<LineageFilter>('all');
  const [lineageGroupBy, setLineageGroupBy] = useState<LineageGroupBy>('origin');
  const [showAllPubs, setShowAllPubs] = useState(false);
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  const [hoveredPub, setHoveredPub] = useState<string | null>(null);
  const [pinnedTarget, setPinnedTarget] = useState<
    { type: 'group'; id: string } | { type: 'pub'; key: string } | null
  >(null);

  // Tab 2 — Global Reach state
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null);
  const [hoveredRegion, setHoveredRegion] = useState<string | null>(null);

  // Tab 3 — Stance Matrix state
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>('all');
  const [showAllClaims, setShowAllClaims] = useState(false);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const [hoveredCol, setHoveredCol] = useState<number | null>(null);
  const [selectedMatrixCell, setSelectedMatrixCell] = useState<{
    claimId: string;
    evidenceIndex: number;
  } | null>(null);

  const tabRef = useRef<HTMLDivElement>(null);
  const outlets = useMemo(() => groupByOutlet(articles), [articles]);

  // Enrich outlets with comparison metadata, parent org, and exact filing delay
  const enrichedPublishers = useMemo<EnrichedPublisher[]>(() => {
    const compMap = new Map<
      string,
      {
        region: string;
        parentOrg: string | null;
        domain: string;
        wireCredit: string | null;
        originId: string;
        isSyndicated: boolean;
        sourceType: string;
        author: string | null;
      }
    >();
    const allEntries = [
      ...(comparison?.newsrooms ?? []),
      ...(comparison?.primary_sources ?? []),
    ];
    for (const e of allEntries) {
      compMap.set(e.publisher_domain.toLowerCase(), {
        region: e.region || 'global',
        parentOrg: e.parent_organization ?? null,
        domain: e.publisher_domain,
        wireCredit: e.wire_credit ?? null,
        originId: e.independence_group_id,
        isSyndicated: e.is_syndicated,
        sourceType: e.source_type,
        author: e.author ?? null,
      });
    }

    const withTimes = outlets.map((o) => {
      const first = o.first;
      const domain = (first.source.publisher || o.publisher || o.name).toLowerCase();
      const meta = compMap.get(domain);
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
      const ms = new Date(first.published_date).getTime();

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
        headline: first.title,
        articleUrl: first.url,
        author: meta?.author ?? first.author ?? null,
        publishedAt: first.published_date,
        publishedMs: Number.isNaN(ms) ? 0 : ms,
      };
    });

    const validTimes = withTimes.map((p) => p.publishedMs).filter((ms) => ms > 0);
    const earliestMs = validTimes.length > 0 ? Math.min(...validTimes) : 0;

    return withTimes
      .map((p) => {
        const delayMinutes =
          p.publishedMs > 0 && earliestMs > 0 ? Math.max(0, (p.publishedMs - earliestMs) / 60000) : 0;
        return {
          ...p,
          delayMinutes,
          isFirst: earliestMs > 0 && p.publishedMs === earliestMs,
        };
      })
      .sort((a, b) => a.delayMinutes - b.delayMinutes);
  }, [outlets, comparison]);

  // -------------------------------------------------------------------------
  // Executive Audit Telemetry (Cross-Lens KPI Strip)
  // -------------------------------------------------------------------------
  const auditStats = useMemo(() => {
    const totalPublishers =
      comparison?.syndication_summary?.total_publishers ?? enrichedPublishers.length;
    const totalOrigins =
      comparison?.syndication_summary?.independent_reporting_origins ??
      new Set(enrichedPublishers.map((p) => p.originId)).size;
    const wireReprints =
      comparison?.syndication_summary?.wire_reprint_count ??
      enrichedPublishers.filter((p) => p.kind === 'wire').length;
    const primaryCount = enrichedPublishers.filter((p) => p.kind === 'primary').length;
    const originalCount = enrichedPublishers.filter((p) => p.kind === 'original').length;
    const independencePct = Math.round(
      (Math.min(totalOrigins, totalPublishers) / Math.max(totalPublishers, 1)) * 100
    );

    // Ownership concentration audit
    const parentGroups = new Map<string, string[]>();
    for (const p of enrichedPublishers) {
      const owner = p.parentOrg || p.name;
      const list = parentGroups.get(owner) ?? [];
      list.push(p.name);
      parentGroups.set(owner, list);
    }
    const sharedOwners = [...parentGroups.entries()].filter(([, list]) => list.length > 1);

    // Claim consensus counts
    const contestedClaims = claims.filter((c) => classifyClaimBucket(c) === 'contested').length;
    const corroboratedClaims = claims.filter((c) => classifyClaimBucket(c) === 'corroborated').length;

    return {
      totalPublishers,
      totalOrigins,
      wireReprints,
      primaryCount,
      originalCount,
      independencePct,
      distinctOwners: parentGroups.size,
      sharedOwners,
      contestedClaims,
      corroboratedClaims,
    };
  }, [enrichedPublishers, comparison, claims]);

  // -------------------------------------------------------------------------
  // 1. Coverage Lineage Geometry (Proportional Alluvial Ribbons)
  // -------------------------------------------------------------------------
  const lineage = useMemo(() => {
    const filtered = enrichedPublishers.filter((p) =>
      lineageFilter === 'all' ? true : p.kind === lineageFilter
    );
    const limit = showAllPubs ? filtered.length : 12;
    const shown = filtered.slice(0, limit);

    const groupMap = new Map<
      string,
      { id: string; label: string; sublabel: string; kind: 'original' | 'wire' | 'primary'; publishers: string[]; totalArticles: number }
    >();

    for (const p of shown) {
      const gid =
        lineageGroupBy === 'parent'
          ? `owner:${(p.parentOrg || p.name).toLowerCase()}`
          : p.originId;

      const existing = groupMap.get(gid);
      if (existing) {
        existing.publishers.push(p.key);
        existing.totalArticles += p.articleCount;
        if (lineageGroupBy === 'origin' && p.kind === 'wire') {
          existing.kind = 'wire';
          existing.sublabel = 'Shared wire pool';
          if (p.wireCredit && !existing.label.toLowerCase().includes('wire')) {
            existing.label = `${p.wireCredit.toUpperCase()} Wire Pool`;
          }
        }
      } else {
        const isWireOrigin = p.originId.startsWith('wire:') || p.kind === 'wire';
        const label =
          lineageGroupBy === 'parent'
            ? p.parentOrg || p.name
            : isWireOrigin && p.wireCredit
              ? `${p.wireCredit.toUpperCase()} Wire Pool`
              : p.originId.startsWith('wire:')
                ? `${p.originId.slice(5).toUpperCase()} Wire Pool`
                : p.name;
        const sublabel =
          lineageGroupBy === 'parent'
            ? p.parentOrg
              ? 'Parent group'
              : 'Independent'
            : isWireOrigin
              ? 'Syndicated origin'
              : p.kind === 'primary'
                ? 'Primary source'
                : 'Original desk';
        groupMap.set(gid, {
          id: gid,
          label,
          sublabel,
          kind: p.kind,
          publishers: [p.key],
          totalArticles: p.articleCount,
        });
      }
    }

    // Multi-publisher pools/conglomerates rise to the top so collapse is instantly legible
    const orderedGroups = [...groupMap.values()].sort(
      (a, b) => b.publishers.length - a.publishers.length || b.totalArticles - a.totalArticles
    );

    const pubByKey = new Map(shown.map((p) => [p.key, p]));
    const orderedPubs = orderedGroups.flatMap((g) =>
      g.publishers.map((k) => ({ ...pubByKey.get(k)!, groupId: g.id })).filter(Boolean)
    );

    const rowH = 30;
    const rowGap = 7;
    const topPad = 26;
    const bottomPad = 18;
    const svgH = Math.max(168, topPad + orderedPubs.length * (rowH + rowGap) + bottomPad);

    const pubNodes: LineagePubNode[] = orderedPubs.map((p, idx) => ({
      ...p,
      y: topPad + idx * (rowH + rowGap),
      h: rowH,
    }));

    const pubNodeMap = new Map(pubNodes.map((p) => [p.key, p]));

    const groupNodes: LineageGroupNode[] = orderedGroups.map((g) => {
      const children = g.publishers.map((k) => pubNodeMap.get(k)!).filter(Boolean);
      const minY = Math.min(...children.map((c) => c.y));
      const maxY = Math.max(...children.map((c) => c.y + c.h));
      return {
        ...g,
        y: minY,
        h: Math.max(rowH, maxY - minY),
      };
    });

    return {
      groupNodes,
      pubNodes,
      svgH,
      filteredTotal: filtered.length,
      truncatedCount: Math.max(0, filtered.length - shown.length),
    };
  }, [enrichedPublishers, lineageFilter, lineageGroupBy, showAllPubs]);

  // -------------------------------------------------------------------------
  // 2. Geographic Reach + Propagation Waves
  // -------------------------------------------------------------------------
  const geo = useMemo(() => {
    const byRegion = new Map<string, EnrichedPublisher[]>();
    for (const p of enrichedPublishers) {
      const list = byRegion.get(p.region) ?? [];
      list.push(p);
      byRegion.set(p.region, list);
    }

    const represented = REGION_SPECS.filter((r) => (byRegion.get(r.id)?.length ?? 0) > 0).map(
      (r) => r.id
    );
    const silent = REGION_SPECS.filter((r) => (byRegion.get(r.id)?.length ?? 0) === 0).map(
      (r) => r.id
    );
    const globalWires = byRegion.get('global') ?? [];
    const maxCount = Math.max(1, ...represented.map((id) => byRegion.get(id)?.length ?? 0));

    // Determine which geographic region broke the story first to draw propagation waves
    let breakingRegionId: string | null = null;
    let earliestDelay = Infinity;
    for (const id of represented) {
      const firstInRegion = byRegion.get(id)?.[0];
      if (firstInRegion && firstInRegion.delayMinutes < earliestDelay) {
        earliestDelay = firstInRegion.delayMinutes;
        breakingRegionId = id;
      }
    }

    // Echo-chamber / geographic concentration metric
    const topRegionCount = Math.max(
      0,
      ...represented.map((id) => byRegion.get(id)?.length ?? 0)
    );
    const regionalTotal = represented.reduce(
      (sum, id) => sum + (byRegion.get(id)?.length ?? 0),
      0
    );
    const topShare = regionalTotal > 0 ? Math.round((topRegionCount / regionalTotal) * 100) : 0;
    const spreadVerdict =
      represented.length >= 4
        ? 'Broad international corroboration'
        : represented.length >= 2
          ? 'Multi-region coverage'
          : 'Single-region concentration';

    return {
      byRegion,
      represented,
      silent,
      globalWires,
      maxCount,
      breakingRegionId,
      topShare,
      spreadVerdict,
    };
  }, [enrichedPublishers]);

  // -------------------------------------------------------------------------
  // 3. Forensic Stance Matrix
  // -------------------------------------------------------------------------
  const matrix = useMemo(() => {
    if (!hasMatrix) return null;

    const counts: Record<MatrixFilter, number> = {
      all: claims.length,
      corroborated: 0,
      contested: 0,
      attributed: 0,
      single: 0,
    };
    for (const c of claims) {
      counts[classifyClaimBucket(c)] += 1;
    }

    const filteredClaims =
      matrixFilter === 'all'
        ? claims
        : claims.filter((c) => classifyClaimBucket(c) === matrixFilter);

    const visibleClaims = showAllClaims ? filteredClaims : filteredClaims.slice(0, 8);

    const pubCounts = new Map<string, { name: string; domain: string; count: number }>();
    for (const c of visibleClaims) {
      for (const ev of c.evidence) {
        const key = (ev.publisher_domain || ev.outlet).toLowerCase();
        const cur = pubCounts.get(key);
        if (cur) cur.count += 1;
        else pubCounts.set(key, { name: ev.outlet, domain: ev.publisher_domain || ev.outlet, count: 1 });
      }
    }
    const cols = [...pubCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const rows = visibleClaims.map((c) => {
      const cells = cols.map((col) => {
        const match = c.evidence.find(
          (ev) => (ev.publisher_domain || ev.outlet).toLowerCase() === col.domain.toLowerCase()
        );
        return match ?? null;
      });
      let supports = 0;
      let attributes = 0;
      let contradicts = 0;
      for (const ev of c.evidence) {
        if (ev.stance === 'supports') supports += 1;
        else if (ev.stance === 'attributes') attributes += 1;
        else if (ev.stance === 'contradicts') contradicts += 1;
      }
      return { claim: c, cells, supports, attributes, contradicts };
    });

    return {
      cols,
      rows,
      counts,
      filteredTotal: filteredClaims.length,
      hiddenCount: Math.max(0, filteredClaims.length - visibleClaims.length),
    };
  }, [claims, hasMatrix, matrixFilter, showAllClaims]);

  // Press Escape to unpin Lineage node or close Matrix drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedTarget(null);
        setSelectedMatrixCell(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (outlets.length < 2) return null;

  // Resolve active Lineage node (pinned takes precedence over hover!)
  const focusedPubKey =
    pinnedTarget?.type === 'pub'
      ? pinnedTarget.key
      : pinnedTarget === null
        ? hoveredPub
        : null;
  const focusedGroupId =
    pinnedTarget?.type === 'group'
      ? pinnedTarget.id
      : pinnedTarget === null
        ? hoveredGroup
        : null;

  const activePubObj = focusedPubKey
    ? lineage.pubNodes.find((p) => p.key === focusedPubKey) ?? null
    : null;
  const activeGroupObj = focusedGroupId
    ? lineage.groupNodes.find((g) => g.id === focusedGroupId) ?? null
    : null;

  const activeRegionKey =
    selectedRegion && geo.byRegion.has(selectedRegion)
      ? selectedRegion
      : geo.breakingRegionId ?? geo.represented[0] ?? 'global';
  const activeRegionOutlets = geo.byRegion.get(activeRegionKey) ?? [];
  const activeRegionLabel = REGION_BY_ID.get(activeRegionKey)?.label ?? 'Global wire';

  // Resolve active Matrix evidence drawer entry
  const activeClaimObj = selectedMatrixCell
    ? claims.find((c) => c.claim_id === selectedMatrixCell.claimId) ?? null
    : null;
  const activeEvidence =
    activeClaimObj && activeClaimObj.evidence[selectedMatrixCell?.evidenceIndex ?? 0]
      ? activeClaimObj.evidence[selectedMatrixCell!.evidenceIndex]
      : null;

  const tabs: { id: LensTab; label: string }[] = [
    { id: 'lineage', label: 'Coverage lineage' },
    { id: 'geography', label: `Global reach (${geo.represented.length}/${REGION_SPECS.length})` },
    ...(hasMatrix ? [{ id: 'matrix' as const, label: `Stance matrix (${claims.length})` }] : []),
  ];

  const colorForKind = (kind: 'original' | 'wire' | 'primary') =>
    kind === 'wire'
      ? 'var(--signal-amber)'
      : kind === 'primary'
        ? 'var(--foreground)'
        : 'var(--verified-teal)';

  const breakingSpec = geo.breakingRegionId ? REGION_BY_ID.get(geo.breakingRegionId) : null;

  return (
    <section
      id="constellation"
      aria-labelledby="constellation-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t border-[var(--border)] pt-9 pb-2"
    >
      {/* Header + Lens Switcher */}
      <div className="mb-5 flex flex-col gap-3.5">
        <div>
          <p className="eyebrow mb-2">Evidence intelligence · visual audit</p>
          <h2
            id="constellation-heading"
            className="text-display-lg font-display text-[var(--foreground)]"
          >
            {tab === 'lineage'
              ? 'Reporting lineage & ownership'
              : tab === 'geography'
                ? 'Global footprint & propagation'
                : 'Forensic stance matrix'}
          </h2>
        </div>

        <div
          ref={tabRef}
          role="tablist"
          aria-label="Evidence visualization lens"
          className="glass-track inline-flex max-w-full flex-nowrap items-center gap-1 self-start overflow-x-auto rounded-[var(--radius-pill)] p-1"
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
              className={`font-data relative z-[1] shrink-0 cursor-pointer whitespace-nowrap rounded-[var(--radius-pill)] px-3 py-1.5 text-[11px] transition-colors ${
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

      {/* Executive Audit Telemetry Strip — 4 clickable KPI buttons that focus each lens */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <button
          type="button"
          data-cursor="inspect"
          data-cursor-label="View lineage"
          onClick={() => {
            setTab('lineage');
            setLineageGroupBy('origin');
          }}
          className={`group cursor-pointer rounded-[var(--radius-card)] border px-3.5 py-2.5 text-left transition-colors ${
            tab === 'lineage' && lineageGroupBy === 'origin'
              ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)]'
              : 'border-[var(--border)] bg-[var(--surface)]/55 hover:border-[var(--border-hover)] hover:bg-[var(--surface-elevated)]'
          }`}
        >
          <span className="font-data block text-[9.5px] uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
            Independence
          </span>
          <span className="font-data mt-1 flex items-baseline gap-1.5 text-[14px] font-semibold tabular-nums text-[var(--foreground)]">
            {auditStats.totalOrigins}/{auditStats.totalPublishers}
            <span className="text-[11px] font-normal text-[var(--verified-teal)]">
              {auditStats.independencePct}%
            </span>
          </span>
          <span className="mt-1.5 flex h-[3px] w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]">
            <span
              className="h-full bg-[var(--verified-teal)]"
              style={{ width: `${auditStats.independencePct}%` }}
            />
            {auditStats.wireReprints > 0 && (
              <span
                className="h-full bg-[var(--signal-amber)]"
                style={{ width: `${Math.max(4, 100 - auditStats.independencePct)}%` }}
              />
            )}
          </span>
        </button>

        <button
          type="button"
          data-cursor="inspect"
          data-cursor-label="Group by owner"
          onClick={() => {
            setTab('lineage');
            setLineageGroupBy('parent');
          }}
          className={`group cursor-pointer rounded-[var(--radius-card)] border px-3.5 py-2.5 text-left transition-colors ${
            tab === 'lineage' && lineageGroupBy === 'parent'
              ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)]'
              : 'border-[var(--border)] bg-[var(--surface)]/55 hover:border-[var(--border-hover)] hover:bg-[var(--surface-elevated)]'
          }`}
        >
          <span className="font-data block text-[9.5px] uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
            Ownership
          </span>
          <span className="font-data mt-1 block text-[14px] font-semibold tabular-nums text-[var(--foreground)]">
            {auditStats.distinctOwners}{' '}
            <span className="text-[11px] font-normal text-[var(--foreground-muted)]">
              {auditStats.distinctOwners === 1 ? 'group' : 'groups'}
            </span>
          </span>
          <span className="font-data mt-0.5 block truncate text-[10px] text-[var(--foreground-subtle)]">
            {auditStats.sharedOwners.length > 0
              ? `${auditStats.sharedOwners.length} shared parent ${auditStats.sharedOwners.length === 1 ? 'owner' : 'owners'}`
              : 'All distinct owners'}
          </span>
        </button>

        <button
          type="button"
          data-cursor="inspect"
          data-cursor-label="Open world atlas"
          onClick={() => setTab('geography')}
          className={`group cursor-pointer rounded-[var(--radius-card)] border px-3.5 py-2.5 text-left transition-colors ${
            tab === 'geography'
              ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)]'
              : 'border-[var(--border)] bg-[var(--surface)]/55 hover:border-[var(--border-hover)] hover:bg-[var(--surface-elevated)]'
          }`}
        >
          <span className="font-data block text-[9.5px] uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
            Global reach
          </span>
          <span className="font-data mt-1 block text-[14px] font-semibold tabular-nums text-[var(--foreground)]">
            {geo.represented.length}/{REGION_SPECS.length}{' '}
            <span className="text-[11px] font-normal text-[var(--foreground-muted)]">
              regions
            </span>
          </span>
          <span className="mt-1.5 flex items-center gap-1" aria-hidden="true">
            {REGION_SPECS.map((r) => {
              const lit = (geo.byRegion.get(r.id)?.length ?? 0) > 0;
              return (
                <span
                  key={r.id}
                  className="h-[3px] flex-1 rounded-full"
                  style={{
                    backgroundColor: lit ? 'var(--verified-teal)' : 'var(--border-strong)',
                    opacity: lit ? 0.9 : 0.45,
                  }}
                />
              );
            })}
          </span>
        </button>

        {hasMatrix ? (
          <button
            type="button"
            data-cursor="inspect"
            data-cursor-label="Audit claims"
            onClick={() => setTab('matrix')}
            className={`group cursor-pointer rounded-[var(--radius-card)] border px-3.5 py-2.5 text-left transition-colors ${
              tab === 'matrix'
                ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)]'
                : 'border-[var(--border)] bg-[var(--surface)]/55 hover:border-[var(--border-hover)] hover:bg-[var(--surface-elevated)]'
            }`}
          >
            <span className="font-data block text-[9.5px] uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              Claim audit
            </span>
            <span className="font-data mt-1 block text-[14px] font-semibold tabular-nums text-[var(--foreground)]">
              {claims.length}{' '}
              <span className="text-[11px] font-normal text-[var(--foreground-muted)]">
                claims
              </span>
            </span>
            <span className="font-data mt-0.5 block truncate text-[10px] text-[var(--foreground-subtle)]">
              {auditStats.contestedClaims > 0 ? (
                <span className="text-[var(--wire-red)]">
                  {auditStats.contestedClaims} contested
                </span>
              ) : (
                `${auditStats.corroboratedClaims} verified · 0 disputed`
              )}
            </span>
          </button>
        ) : (
          <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)]/40 px-3.5 py-2.5">
            <span className="font-data block text-[9.5px] uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              Wire reprints
            </span>
            <span className="font-data mt-1 block text-[14px] font-semibold tabular-nums text-[var(--foreground)]">
              {auditStats.wireReprints}
            </span>
            <span className="font-data mt-0.5 block truncate text-[10px] text-[var(--foreground-subtle)]">
              {auditStats.wireReprints > 0 ? 'Collapsed to 1 origin' : 'No wire inflation'}
            </span>
          </div>
        )}
      </div>

      {/* ============================================================ TAB 1: COVERAGE LINEAGE */}
      {tab === 'lineage' && (
        <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-6">
          {/* Controls bar: Group-by switcher + Type filters + Legend */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Group left column by"
                className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5"
              >
                {(
                  [
                    { id: 'origin', label: 'Reporting origin' },
                    { id: 'parent', label: 'Parent owner' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setLineageGroupBy(opt.id);
                      setPinnedTarget(null);
                    }}
                    className={`font-data cursor-pointer rounded-full px-2.5 py-1 text-[10.5px] transition-colors ${
                      lineageGroupBy === opt.id
                        ? 'bg-[var(--foreground)] font-medium text-[var(--background)]'
                        : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <span className="mx-0.5 hidden h-3.5 w-[1px] bg-[var(--border)] sm:inline-block" aria-hidden="true" />

              {(
                [
                  { id: 'all', label: `All (${enrichedPublishers.length})`, show: true },
                  { id: 'original', label: `Original (${auditStats.originalCount})`, show: auditStats.originalCount > 0 },
                  { id: 'wire', label: `Wire (${auditStats.wireReprints})`, show: auditStats.wireReprints > 0 },
                  { id: 'primary', label: `Primary (${auditStats.primaryCount})`, show: auditStats.primaryCount > 0 },
                ] as const
              )
                .filter((f) => f.show)
                .map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setLineageFilter(f.id);
                      setPinnedTarget(null);
                    }}
                    className={`font-data cursor-pointer rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                      lineageFilter === f.id
                        ? 'border-[var(--foreground)] bg-[var(--surface)] font-medium text-[var(--foreground)]'
                        : 'border-[var(--border)] text-[var(--foreground-subtle)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
            </div>

            <div className="font-data flex flex-wrap items-center gap-3 text-[10.5px] text-[var(--foreground-subtle)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--verified-teal)]" />
                Original
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--signal-amber)]" />
                Wire copy
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--foreground)]" />
                Primary doc
              </span>
            </div>
          </div>

          {/* Alluvial Flow SVG */}
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 700 ${lineage.svgH}`}
              className="h-auto w-full min-w-[540px]"
              role="img"
              aria-label={`Coverage lineage diagram mapping ${lineage.pubNodes.length} publishers to ${lineage.groupNodes.length} ${lineageGroupBy === 'parent' ? 'parent ownership groups' : 'independent reporting origins'}.`}
            >
              {/* Column headers */}
              <text x="10" y="14" className="font-data" fontSize="10" fill="var(--foreground-subtle)" letterSpacing="0.09em">
                {lineageGroupBy === 'parent'
                  ? `PARENT OWNERSHIP (${lineage.groupNodes.length})`
                  : `REPORTING ORIGINS (${lineage.groupNodes.length})`}
              </text>
              <text x="350" y="14" textAnchor="middle" className="font-data" fontSize="9.5" fill="var(--foreground-subtle)" letterSpacing="0.08em">
                PROVENANCE FLOW
              </text>
              <text x="690" y="14" textAnchor="end" className="font-data" fontSize="10" fill="var(--foreground-subtle)" letterSpacing="0.09em">
                PUBLISHERS &amp; FILING DELAY ({lineage.pubNodes.length}
                {lineage.truncatedCount > 0 ? `+${lineage.truncatedCount}` : ''})
              </text>

              {/* Proportional Cubic-Bézier Alluvial Ribbons */}
              {lineage.pubNodes.map((pub) => {
                const grp = lineage.groupNodes.find((g) => g.id === pub.groupId);
                if (!grp) return null;
                const x1 = 228;
                const x2 = 456;
                const midX = (x1 + x2) / 2;

                // Spread attachment points evenly along multi-publisher group edges
                const siblings = grp.publishers;
                const sibIdx = Math.max(0, siblings.indexOf(pub.key));
                const slotH = grp.h / Math.max(siblings.length, 1);
                const y1 = grp.y + slotH * (sibIdx + 0.5);
                const y2 = pub.y + pub.h / 2;
                const halfBand = Math.min(5.5, Math.max(2.2, 2 + pub.articleCount * 0.9));

                const isHighlighted =
                  (!focusedGroupId && !focusedPubKey) ||
                  focusedGroupId === grp.id ||
                  focusedPubKey === pub.key;
                const isFocused = focusedGroupId === grp.id || focusedPubKey === pub.key;
                const accent = colorForKind(pub.kind);

                const ribbonD = [
                  `M ${x1} ${(y1 - halfBand).toFixed(1)}`,
                  `C ${midX} ${(y1 - halfBand).toFixed(1)}, ${midX} ${(y2 - halfBand).toFixed(1)}, ${x2} ${(y2 - halfBand).toFixed(1)}`,
                  `L ${x2} ${(y2 + halfBand).toFixed(1)}`,
                  `C ${midX} ${(y2 + halfBand).toFixed(1)}, ${midX} ${(y1 + halfBand).toFixed(1)}, ${x1} ${(y1 + halfBand).toFixed(1)}`,
                  'Z',
                ].join(' ');

                const centerD = `M ${x1} ${y1.toFixed(1)} C ${midX} ${y1.toFixed(1)}, ${midX} ${y2.toFixed(1)}, ${x2} ${y2.toFixed(1)}`;

                return (
                  <g key={`${grp.id}->${pub.key}`} className="pointer-events-none">
                    <path
                      d={ribbonD}
                      fill={accent}
                      fillOpacity={isFocused ? 0.24 : isHighlighted ? 0.1 : 0.025}
                      className="transition-[fill-opacity] duration-200"
                    />
                    <path
                      d={centerD}
                      fill="none"
                      stroke={accent}
                      strokeWidth={isFocused ? 2 : 1.15}
                      strokeDasharray={pub.kind === 'wire' ? '4 3' : undefined}
                      strokeOpacity={isFocused ? 0.9 : isHighlighted ? 0.45 : 0.1}
                      className="transition-[stroke-opacity] duration-200"
                    />
                  </g>
                );
              })}

              {/* Left column: Origin / Parent Owner nodes (click-to-pin!) */}
              {lineage.groupNodes.map((grp) => {
                const isPinned = pinnedTarget?.type === 'group' && pinnedTarget.id === grp.id;
                const isHighlighted =
                  (!focusedGroupId && !focusedPubKey) ||
                  focusedGroupId === grp.id ||
                  (activePubObj && activePubObj.groupId === grp.id);
                const isDirect = focusedGroupId === grp.id;
                const accent = colorForKind(grp.kind);
                const repPub = lineage.pubNodes.find((p) => p.key === grp.publishers[0]);
                const grpLogo =
                  resolveSourceLogo(grp.label) ??
                  (repPub ? resolveSourceLogo(repPub.domain, repPub.name) : null);
                const logoY = grp.y + grp.h / 2 - 8;

                return (
                  <g
                    key={grp.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isPinned}
                    aria-label={`${grp.label}: ${grp.publishers.length} ${grp.publishers.length === 1 ? 'publisher' : 'publishers'}. Click to pin details.`}
                    data-cursor="inspect"
                    data-cursor-label={isPinned ? 'Unpin' : 'Pin origin'}
                    onMouseEnter={() => {
                      if (!pinnedTarget) {
                        setHoveredGroup(grp.id);
                        setHoveredPub(null);
                      }
                    }}
                    onMouseLeave={() => {
                      if (!pinnedTarget) setHoveredGroup(null);
                    }}
                    onClick={() =>
                      setPinnedTarget((prev) =>
                        prev?.type === 'group' && prev.id === grp.id
                          ? null
                          : { type: 'group', id: grp.id }
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPinnedTarget((prev) =>
                          prev?.type === 'group' && prev.id === grp.id
                            ? null
                            : { type: 'group', id: grp.id }
                        );
                      }
                    }}
                    className="cursor-pointer focus-visible:outline-none"
                    opacity={isHighlighted ? 1 : 0.34}
                  >
                    <rect
                      x="8"
                      y={grp.y}
                      width="220"
                      height={grp.h}
                      rx="7"
                      fill={isDirect ? 'var(--background)' : 'var(--surface)'}
                      stroke={isPinned ? 'var(--foreground)' : isDirect ? accent : 'var(--border)'}
                      strokeWidth={isPinned ? 1.75 : isDirect ? 1.4 : 1}
                    />
                    <rect
                      x="8"
                      y={grp.y}
                      width="4"
                      height={grp.h}
                      rx="2"
                      fill={accent}
                    />
                    {grpLogo && (
                      <g aria-hidden="true">
                        {grpLogo.frame === 'card' && (
                          <rect
                            x="19"
                            y={logoY}
                            width="16"
                            height="16"
                            rx="3.5"
                            fill="#ffffff"
                            stroke="var(--border)"
                            strokeWidth="0.6"
                          />
                        )}
                        <image
                          href={grpLogo.src}
                          x={grpLogo.padded ? 20.5 : 19}
                          y={grpLogo.padded ? logoY + 1.5 : logoY}
                          width={grpLogo.padded ? 13 : 16}
                          height={grpLogo.padded ? 13 : 16}
                          preserveAspectRatio="xMidYMid meet"
                        />
                      </g>
                    )}
                    <text
                      x={grpLogo ? 41 : 22}
                      y={grp.y + grp.h / 2 + (grp.h > 40 ? -2 : 4)}
                      fontSize="11.5"
                      fontWeight="500"
                      fill="var(--foreground)"
                    >
                      {grp.label.length > (grp.publishers.length > 1 ? 18 : 21)
                        ? grp.label.slice(0, grp.publishers.length > 1 ? 17 : 20) + '…'
                        : grp.label}
                    </text>
                    {grp.h > 40 && (
                      <text
                        x={grpLogo ? 41 : 22}
                        y={grp.y + grp.h / 2 + 12}
                        className="font-data"
                        fontSize="9.5"
                        fill="var(--foreground-subtle)"
                      >
                        {grp.sublabel} · {grp.publishers.length} outlets
                      </text>
                    )}
                    {grp.publishers.length > 1 && (
                      <g>
                        <rect
                          x="194"
                          y={grp.y + grp.h / 2 - 9}
                          width="26"
                          height="18"
                          rx="9"
                          fill={accent}
                          fillOpacity="0.16"
                        />
                        <text
                          x="207"
                          y={grp.y + grp.h / 2 + 3.5}
                          textAnchor="middle"
                          className="font-data"
                          fontSize="9.5"
                          fontWeight="600"
                          fill={accent}
                        >
                          ×{grp.publishers.length}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Right column: Publisher nodes with real brand logo + filing-delay telemetry */}
              {lineage.pubNodes.map((pub) => {
                const isPinned = pinnedTarget?.type === 'pub' && pinnedTarget.key === pub.key;
                const isHighlighted =
                  (!focusedGroupId && !focusedPubKey) ||
                  focusedPubKey === pub.key ||
                  focusedGroupId === pub.groupId;
                const isDirect = focusedPubKey === pub.key;
                const accent = colorForKind(pub.kind);
                const delayTag = formatDelay(pub.delayMinutes);
                const pubLogo = resolveSourceLogo(pub.domain, pub.name);
                const logoY = pub.y + pub.h / 2 - 8;

                return (
                  <g
                    key={pub.key}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isPinned}
                    aria-label={`${pub.name}, ${delayTag}, ${pub.kind}. Click to pin dispatch details.`}
                    data-cursor="inspect"
                    data-cursor-label={isPinned ? 'Unpin' : 'Pin newsroom'}
                    onMouseEnter={() => {
                      if (!pinnedTarget) {
                        setHoveredPub(pub.key);
                        setHoveredGroup(null);
                      }
                    }}
                    onMouseLeave={() => {
                      if (!pinnedTarget) setHoveredPub(null);
                    }}
                    onClick={() =>
                      setPinnedTarget((prev) =>
                        prev?.type === 'pub' && prev.key === pub.key
                          ? null
                          : { type: 'pub', key: pub.key }
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPinnedTarget((prev) =>
                          prev?.type === 'pub' && prev.key === pub.key
                            ? null
                            : { type: 'pub', key: pub.key }
                        );
                      }
                    }}
                    className="cursor-pointer focus-visible:outline-none"
                    opacity={isHighlighted ? 1 : 0.34}
                  >
                    <rect
                      x="456"
                      y={pub.y}
                      width="236"
                      height={pub.h}
                      rx="7"
                      fill={isDirect ? 'var(--background)' : 'var(--surface)'}
                      stroke={isPinned ? 'var(--foreground)' : isDirect ? accent : 'var(--border)'}
                      strokeWidth={isPinned ? 1.75 : isDirect ? 1.4 : 1}
                    />
                    <rect
                      x="456"
                      y={pub.y}
                      width="3.5"
                      height={pub.h}
                      rx="1.75"
                      fill={accent}
                    />
                    {pubLogo ? (
                      <g aria-hidden="true">
                        {pubLogo.frame === 'card' && (
                          <rect
                            x="466"
                            y={logoY}
                            width="16"
                            height="16"
                            rx="3.5"
                            fill="#ffffff"
                            stroke="var(--border)"
                            strokeWidth="0.6"
                          />
                        )}
                        <image
                          href={pubLogo.src}
                          x={pubLogo.padded ? 467.5 : 466}
                          y={pubLogo.padded ? logoY + 1.5 : logoY}
                          width={pubLogo.padded ? 13 : 16}
                          height={pubLogo.padded ? 13 : 16}
                          preserveAspectRatio="xMidYMid meet"
                        />
                      </g>
                    ) : (
                      <circle cx="472" cy={pub.y + pub.h / 2} r="3.2" fill={accent} />
                    )}
                    <text
                      x="488"
                      y={pub.y + pub.h / 2 + 4}
                      fontSize="11.5"
                      fontWeight={pub.isFirst ? '600' : '400'}
                      fill="var(--foreground)"
                    >
                      {pub.name.length > 18 ? pub.name.slice(0, 17) + '…' : pub.name}
                    </text>
                    <text
                      x="682"
                      y={pub.y + pub.h / 2 + 3.5}
                      textAnchor="end"
                      className="font-data"
                      fontSize="9.5"
                      fill={pub.isFirst ? 'var(--verified-teal)' : 'var(--foreground-subtle)'}
                    >
                      {pub.kind === 'wire' ? `${pub.wireCredit || 'WIRE'} · ` : ''}
                      {delayTag}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {(lineage.truncatedCount > 0 || (showAllPubs && lineage.filteredTotal > 12)) && (
            <div className="mt-2.5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAllPubs((v) => !v)}
                className="font-data cursor-pointer text-[11px] text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--foreground)]"
              >
                {lineage.truncatedCount > 0
                  ? `Show all ${lineage.filteredTotal} publishers (+${lineage.truncatedCount} more)`
                  : 'Collapse to top 12 publishers'}
              </button>
            </div>
          )}

          {/* Click-to-Pin Investigative Inspector Drawer */}
          <div className="mt-4 rounded-[10px] border border-[var(--border)] bg-[var(--background)] px-4 py-3.5">
            {activePubObj ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <SourceLogo
                      domain={activePubObj.domain}
                      name={activePubObj.name}
                      size="md"
                    />
                    <strong className="font-data text-[12.5px] font-semibold text-[var(--foreground)]">
                      {activePubObj.name}
                    </strong>
                    {activePubObj.parentOrg && (
                      <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                        · {activePubObj.parentOrg}
                      </span>
                    )}
                    <span className="font-data rounded-full border border-[var(--border)] px-2 py-0.5 text-[10px] text-[var(--foreground-muted)]">
                      {activePubObj.kind === 'wire'
                        ? `Wire copy${activePubObj.wireCredit ? ` (${activePubObj.wireCredit})` : ''}`
                        : activePubObj.kind === 'primary'
                          ? 'Primary document'
                          : 'Original reporting'}
                    </span>
                    <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      {formatShortTime(activePubObj.publishedAt)} ({formatDelay(activePubObj.delayMinutes)})
                    </span>
                  </div>
                  {pinnedTarget && (
                    <button
                      type="button"
                      onClick={() => setPinnedTarget(null)}
                      className="font-data cursor-pointer text-[10.5px] text-[var(--foreground-subtle)] hover:text-[var(--foreground)]"
                    >
                      Pinned · Unpin ✕
                    </button>
                  )}
                </div>

                <p className="font-display text-[15.5px] leading-snug text-[var(--foreground)]">
                  “{activePubObj.headline}”
                </p>

                <div className="font-data flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-[11px]">
                  <Link
                    href={`/sources/${encodeURIComponent(activePubObj.domain)}`}
                    data-cursor="inspect"
                    data-cursor-label="Publisher"
                    className="text-[var(--accent)] hover:underline"
                  >
                    Publisher trust profile →
                  </Link>
                  <a
                    href={activePubObj.articleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-cursor="external"
                    className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:underline"
                  >
                    Read original dispatch ↗
                  </a>
                  <span className="text-[var(--foreground-subtle)]">
                    Region: {REGION_BY_ID.get(activePubObj.region)?.label ?? 'Global wire'}
                    {activePubObj.articleCount > 1 ? ` · ${activePubObj.articleCount} articles` : ''}
                  </span>
                </div>
              </div>
            ) : activeGroupObj ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <SourceLogo name={activeGroupObj.label} size="sm" />
                    <strong className="font-data text-[var(--foreground)]">
                      {activeGroupObj.label}
                    </strong>
                    <span className="text-[var(--foreground-muted)]">
                      — {activeGroupObj.publishers.length}{' '}
                      {activeGroupObj.publishers.length === 1 ? 'publisher' : 'publishers'}
                      {lineageGroupBy === 'origin'
                        ? ' counted as 1 independent reporting origin.'
                        : ' sharing this parent organization.'}
                    </span>
                  </div>
                  {pinnedTarget && (
                    <button
                      type="button"
                      onClick={() => setPinnedTarget(null)}
                      className="font-data cursor-pointer text-[10.5px] text-[var(--foreground-subtle)] hover:text-[var(--foreground)]"
                    >
                      Pinned · Unpin ✕
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeGroupObj.publishers.map((pubKey) => {
                    const p = lineage.pubNodes.find((n) => n.key === pubKey);
                    if (!p) return null;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        data-cursor="inspect"
                        data-cursor-label="Inspect outlet"
                        onClick={() => setPinnedTarget({ type: 'pub', key: p.key })}
                        className="font-data inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-0.5 text-[10.5px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                      >
                        <SourceLogo domain={p.domain} name={p.name} size="xs" />
                        <span>
                          {p.name} · {formatDelay(p.delayMinutes)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <span className="font-data text-[var(--foreground-subtle)]">
                  Click any reporting origin or newsroom node to pin its headline, filing timestamp, parent owner, and source links.
                </span>
                {auditStats.wireReprints > 0 && (
                  <span className="font-data text-[10.5px] text-[var(--signal-amber)]">
                    {auditStats.wireReprints} wire {auditStats.wireReprints === 1 ? 'reprint' : 'reprints'} collapsed
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================ TAB 2: GLOBAL REACH ATLAS */}
      {tab === 'geography' && (
        <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-6">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:items-start">
            {/* Algorithmic Geodesic Dot-Matrix World Atlas */}
            <div className="overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--background)] p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                <span className="font-data text-[10px] uppercase tracking-[0.1em] text-[var(--foreground-subtle)]">
                  Coverage propagation atlas · {geo.spreadVerdict}
                </span>
                <div className="font-data flex items-center gap-3 text-[10px] text-[var(--foreground-subtle)]">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--verified-teal)]" />
                    Original
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[var(--signal-amber)]" />
                    Wire mix
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" />
                    Silent
                  </span>
                </div>
              </div>

              <svg
                viewBox={`0 0 ${MAP_W} ${MAP_H}`}
                className="h-auto w-full"
                role="img"
                aria-label={`World coverage atlas showing active reporting in ${geo.represented.length} of ${REGION_SPECS.length} regions.`}
              >
                {/* Faint graticule latitude & meridian hairlines */}
                {[78, 165, 252].map((y) => (
                  <line
                    key={`lat-${y}`}
                    x1="14"
                    x2={MAP_W - 14}
                    y1={y}
                    y2={y}
                    stroke="var(--border)"
                    strokeWidth="0.7"
                    strokeDasharray="2 5"
                  />
                ))}
                {[180, 360, 540].map((x) => (
                  <line
                    key={`lon-${x}`}
                    x1={x}
                    x2={x}
                    y1="14"
                    y2={MAP_H - 14}
                    stroke="var(--border)"
                    strokeWidth="0.6"
                    strokeDasharray="2 6"
                    opacity="0.65"
                  />
                ))}

                {/* Geodesic micro-dot continent relief */}
                {ATLAS_DOTS.map((dot, idx) => {
                  const count = geo.byRegion.get(dot.regionId)?.length ?? 0;
                  const active = count > 0;
                  const isFocused =
                    activeRegionKey === dot.regionId || hoveredRegion === dot.regionId;
                  return (
                    <circle
                      key={idx}
                      cx={dot.x}
                      cy={dot.y}
                      r={isFocused && active ? 2.2 : active ? 1.85 : 1.35}
                      fill={
                        active
                          ? isFocused
                            ? 'var(--verified-teal)'
                            : 'var(--foreground)'
                          : 'var(--border-strong)'
                      }
                      fillOpacity={active ? (isFocused ? 0.62 : 0.28) : 0.42}
                    />
                  );
                })}

                {/* Propagation arcs radiating from the first-to-report region */}
                {breakingSpec &&
                  geo.represented
                    .filter((id) => id !== breakingSpec.id)
                    .map((targetId) => {
                      const target = REGION_BY_ID.get(targetId);
                      if (!target) return null;
                      const [x1, y1] = projectLonLat(breakingSpec.lon, breakingSpec.lat);
                      const [x2, y2] = projectLonLat(target.lon, target.lat);
                      const mx = (x1 + x2) / 2;
                      const lift = Math.min(64, Math.hypot(x2 - x1, y2 - y1) * 0.24);
                      const my = Math.min(y1, y2) - lift;
                      const focused =
                        activeRegionKey === targetId || activeRegionKey === breakingSpec.id;
                      return (
                        <path
                          key={`arc-${breakingSpec.id}-${targetId}`}
                          d={`M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`}
                          fill="none"
                          stroke="var(--verified-teal)"
                          strokeWidth={focused ? 1.5 : 1}
                          strokeDasharray="4 4"
                          strokeOpacity={focused ? 0.65 : 0.25}
                          className="pointer-events-none transition-[stroke-opacity] duration-200"
                        />
                      );
                    })}

                {/* Dual-ring regional hubs (click-to-filter!) */}
                {REGION_SPECS.map((reg) => {
                  const list = geo.byRegion.get(reg.id) ?? [];
                  const count = list.length;
                  const active = count > 0;
                  const selected = activeRegionKey === reg.id;
                  const isBreaking = geo.breakingRegionId === reg.id;
                  const [cx, cy] = projectLonLat(reg.lon, reg.lat);
                  const r = active ? 10 + Math.round((count / geo.maxCount) * 11) : 4.5;
                  const origCount = list.filter((o) => o.kind !== 'wire').length;
                  const origShare = count > 0 ? origCount / count : 0;
                  const ringR = r + 4;
                  const circ = 2 * Math.PI * ringR;
                  const origDash = circ * origShare;

                  return (
                    <g
                      key={reg.id}
                      role={active ? 'button' : undefined}
                      tabIndex={active ? 0 : undefined}
                      aria-pressed={active ? selected : undefined}
                      aria-label={
                        active
                          ? `${reg.label}: ${count} ${count === 1 ? 'outlet' : 'outlets'} (${origCount} original). Click to inspect.`
                          : `${reg.label}: no monitored outlets reporting yet`
                      }
                      data-cursor={active ? 'inspect' : undefined}
                      data-cursor-label={active ? `Inspect ${reg.label}` : undefined}
                      onClick={() => active && setSelectedRegion(reg.id)}
                      onMouseEnter={() => active && setHoveredRegion(reg.id)}
                      onMouseLeave={() => setHoveredRegion(null)}
                      onKeyDown={(e) => {
                        if (active && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          setSelectedRegion(reg.id);
                        }
                      }}
                      className={active ? 'cursor-pointer focus-visible:outline-none' : 'cursor-default'}
                    >
                      {/* Outer dual-ring encoding Original (teal) vs Wire (amber) share */}
                      {active && (
                        <>
                          <circle
                            cx={cx}
                            cy={cy}
                            r={ringR}
                            fill="none"
                            stroke="var(--signal-amber)"
                            strokeWidth={selected ? 2.5 : 1.75}
                            strokeOpacity={origShare < 1 ? 0.8 : 0.12}
                          />
                          <circle
                            cx={cx}
                            cy={cy}
                            r={ringR}
                            fill="none"
                            stroke="var(--verified-teal)"
                            strokeWidth={selected ? 2.5 : 1.75}
                            strokeDasharray={`${origDash.toFixed(1)} ${circ.toFixed(1)}`}
                            transform={`rotate(-90 ${cx} ${cy})`}
                          />
                        </>
                      )}

                      <circle
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill={
                          active
                            ? selected
                              ? 'var(--foreground)'
                              : 'var(--verified-teal)'
                            : 'var(--surface-elevated)'
                        }
                        stroke={active ? 'var(--background)' : 'var(--border-strong)'}
                        strokeWidth={active ? 1.8 : 1.2}
                      />

                      {active && (
                        <text
                          x={cx}
                          y={cy + 4}
                          textAnchor="middle"
                          className="font-data"
                          fontSize="11"
                          fontWeight="600"
                          fill={selected ? 'var(--background)' : '#ffffff'}
                        >
                          {count}
                        </text>
                      )}

                      <text
                        x={cx}
                        y={reg.id === 'europe' ? cy - ringR - 7 : cy + ringR + 13}
                        textAnchor="middle"
                        className="font-data"
                        fontSize="10"
                        fontWeight={selected ? '600' : '500'}
                        fill={active ? 'var(--foreground)' : 'var(--foreground-subtle)'}
                        stroke="var(--background)"
                        strokeWidth="3.5"
                        strokeLinejoin="round"
                        style={{ paintOrder: 'stroke' }}
                      >
                        {reg.label}
                        {isBreaking ? ' · 1st' : ''}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Regional Dossier Breakdown Panel */}
            <div className="flex flex-col">
              {/* Region filter pills */}
              <div className="flex flex-wrap gap-1.5">
                {geo.represented.map((id) => {
                  const spec = REGION_BY_ID.get(id)!;
                  const count = geo.byRegion.get(id)?.length ?? 0;
                  const isSel = activeRegionKey === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-cursor="inspect"
                      data-cursor-label={spec.label}
                      onClick={() => setSelectedRegion(id)}
                      className={`font-data cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                        isSel
                          ? 'border-[var(--foreground)] bg-[var(--foreground)] font-medium text-[var(--background)]'
                          : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {spec.label} ({count})
                      {geo.breakingRegionId === id ? ' · 1st' : ''}
                    </button>
                  );
                })}
                {geo.globalWires.length > 0 && (
                  <button
                    type="button"
                    data-cursor="inspect"
                    data-cursor-label="Global wire"
                    onClick={() => setSelectedRegion('global')}
                    className={`font-data cursor-pointer rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                      activeRegionKey === 'global'
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] font-medium text-[var(--background)]'
                        : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    Global wire ({geo.globalWires.length})
                  </button>
                )}
              </div>

              {/* Selected region outlet list with brand logos + headlines + filing delay */}
              <div className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-data text-[10px] uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                    Reporting from {activeRegionLabel}
                  </p>
                  <span className="font-data text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                    {activeRegionOutlets.filter((o) => o.kind !== 'wire').length} orig ·{' '}
                    {activeRegionOutlets.filter((o) => o.kind === 'wire').length} wire
                  </span>
                </div>

                <ul className="mt-2 max-h-[15.5rem] divide-y divide-[var(--border)] overflow-y-auto pr-1 scroll-slim">
                  {activeRegionOutlets.map((o) => (
                    <li key={o.key} className="py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          href={`/sources/${encodeURIComponent(o.domain)}`}
                          data-cursor="inspect"
                          data-cursor-label="Publisher"
                          className="font-data inline-flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                        >
                          <SourceLogo domain={o.domain} name={o.name} size="sm" />
                          <span className="truncate">{o.name}</span>
                        </Link>
                        <div className="font-data flex shrink-0 items-center gap-1.5 text-[10px]">
                          <span
                            className="rounded px-1.5 py-0.5"
                            style={{
                              color: colorForKind(o.kind),
                              backgroundColor: 'var(--surface)',
                            }}
                          >
                            {o.kind === 'primary'
                              ? 'Primary'
                              : o.kind === 'wire'
                                ? o.wireCredit || 'Wire'
                                : 'Original'}
                          </span>
                          <span className="tabular-nums text-[var(--foreground-subtle)]">
                            {formatDelay(o.delayMinutes)}
                          </span>
                        </div>
                      </div>
                      <a
                        href={o.articleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-cursor="external"
                        className="mt-1 line-clamp-1 block text-[12.5px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] hover:underline"
                      >
                        {o.headline}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Explicit blindspot ledger */}
              <div className="mt-4 border-t border-[var(--border)] pt-3">
                <p className="font-data text-[10px] uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                  Coverage blindspots
                </p>
                {geo.silent.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {geo.silent.map((id) => (
                      <span
                        key={id}
                        className="font-data rounded-full border border-dashed border-[var(--border-strong)] px-2 py-0.5 text-[10.5px] text-[var(--foreground-subtle)]"
                      >
                        {REGION_BY_ID.get(id)?.label ?? id} · 0
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="font-data mt-1 text-[11px] text-[var(--verified-teal)]">
                    All 6 monitored world regions have active coverage on record.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ TAB 3: FORENSIC STANCE MATRIX */}
      {tab === 'matrix' && matrix && (
        <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-6">
          {/* Filter chips + semantic glyph legend */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${matrix.counts.all})`, show: true },
                  { id: 'contested', label: `Contested (${matrix.counts.contested})`, show: matrix.counts.contested > 0 },
                  { id: 'corroborated', label: `Corroborated (${matrix.counts.corroborated})`, show: matrix.counts.corroborated > 0 },
                  { id: 'attributed', label: `Official / Attributed (${matrix.counts.attributed})`, show: matrix.counts.attributed > 0 },
                  { id: 'single', label: `Single-source (${matrix.counts.single})`, show: matrix.counts.single > 0 },
                ] as const
              )
                .filter((f) => f.show)
                .map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setMatrixFilter(f.id);
                      setSelectedMatrixCell(null);
                    }}
                    className={`font-data cursor-pointer rounded-full border px-2.5 py-1 text-[10.5px] transition-colors ${
                      matrixFilter === f.id
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] font-medium text-[var(--background)]'
                        : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
            </div>

            <div className="font-data flex flex-wrap items-center gap-3 text-[10.5px] text-[var(--foreground-subtle)]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--verified-teal)] text-[9.5px] font-bold text-white">
                  ✓
                </span>
                Supports
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--signal-amber)] text-[10px] font-bold text-[var(--signal-amber)]">
                  ″
                </span>
                Attributes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-[4px] bg-[var(--wire-red)] text-[9.5px] font-bold text-white">
                  ✕
                </span>
                Contradicts
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--border-strong)] text-[9px] text-[var(--foreground-subtle)]">
                  ○
                </span>
                Mentions
              </span>
            </div>
          </div>

          {/* Forensic Heatmap Table with Row + Column Crosshair Alignment */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[38rem] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--border)]">
                  <th className="text-label sticky left-0 z-10 border-r border-[var(--border)]/60 bg-[var(--surface-elevated)] py-2.5 pr-4 text-[var(--foreground-subtle)]">
                    Atomic claim &amp; consensus
                  </th>
                  {matrix.cols.map((col, colIdx) => (
                    <th
                      key={col.domain}
                      className={`font-data px-2 py-2.5 text-center text-[10.5px] font-medium transition-colors ${
                        hoveredCol === colIdx
                          ? 'bg-[var(--surface)] text-[var(--foreground)]'
                          : 'text-[var(--foreground-muted)]'
                      }`}
                    >
                      <Link
                        href={`/sources/${encodeURIComponent(col.domain)}`}
                        data-cursor="inspect"
                        data-cursor-label="Publisher"
                        className="inline-flex flex-col items-center gap-1 hover:text-[var(--accent)] hover:underline"
                        title={col.name}
                      >
                        <SourceLogo domain={col.domain} name={col.name} size="md" />
                        <span className="max-w-[4.5rem] truncate text-[10px]">
                          {col.name.length > 11 ? col.name.slice(0, 10) + '…' : col.name}
                        </span>
                      </Link>
                      <span className="mt-0.5 block whitespace-nowrap text-[9px] tabular-nums text-[var(--foreground-subtle)]">
                        {col.count} {col.count === 1 ? 'link' : 'links'}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {matrix.rows.map(({ claim, cells, supports, attributes, contradicts }) => {
                  const totalRated = Math.max(1, supports + attributes + contradicts);
                  const isRowFocused =
                    hoveredRow === claim.claim_id ||
                    selectedMatrixCell?.claimId === claim.claim_id;

                  return (
                    <tr
                      key={claim.claim_id}
                      onMouseEnter={() => setHoveredRow(claim.claim_id)}
                      onMouseLeave={() => {
                        setHoveredRow(null);
                        setHoveredCol(null);
                      }}
                      className={isRowFocused ? 'bg-[var(--surface)]/75' : ''}
                    >
                      <td
                        className={`sticky left-0 z-10 min-w-[16rem] max-w-[22rem] border-r border-[var(--border)]/60 py-3 pr-4 align-top transition-colors ${
                          isRowFocused ? 'bg-[var(--surface)]' : 'bg-[var(--surface-elevated)]'
                        }`}
                      >
                        <p className="line-clamp-2 text-[12.5px] leading-snug text-[var(--foreground)]">
                          {claim.claim_text}
                        </p>
                        <div className="mt-1.5 flex items-center gap-2">
                          <span className="flex h-[3px] w-14 overflow-hidden rounded-full bg-[var(--surface-sunken)]">
                            {supports > 0 && (
                              <span
                                className="h-full bg-[var(--verified-teal)]"
                                style={{ width: `${(supports / totalRated) * 100}%` }}
                              />
                            )}
                            {attributes > 0 && (
                              <span
                                className="h-full bg-[var(--signal-amber)]"
                                style={{ width: `${(attributes / totalRated) * 100}%` }}
                              />
                            )}
                            {contradicts > 0 && (
                              <span
                                className="h-full bg-[var(--wire-red)]"
                                style={{ width: `${(contradicts / totalRated) * 100}%` }}
                              />
                            )}
                          </span>
                          <span className="font-data text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                            {claim.independence_group_count}{' '}
                            {claim.independence_group_count === 1 ? 'origin' : 'origins'}
                            {contradicts > 0 ? ` · ${contradicts} disputed` : ''}
                          </span>
                        </div>
                      </td>

                      {cells.map((ev, cIdx) => {
                        const evIdx = ev ? claim.evidence.indexOf(ev) : -1;
                        const isSelected =
                          selectedMatrixCell?.claimId === claim.claim_id &&
                          selectedMatrixCell?.evidenceIndex === evIdx;
                        const isColFocused = hoveredCol === cIdx;

                        return (
                          <td
                            key={cIdx}
                            onMouseEnter={() => setHoveredCol(cIdx)}
                            className={`px-2 py-3 text-center align-middle transition-colors ${
                              isColFocused ? 'bg-[var(--surface)]/75' : ''
                            }`}
                          >
                            {ev ? (
                              <button
                                type="button"
                                data-cursor="inspect"
                                data-cursor-label="Inspect quote"
                                onClick={() =>
                                  setSelectedMatrixCell((prev) =>
                                    prev?.claimId === claim.claim_id && prev.evidenceIndex === evIdx
                                      ? null
                                      : { claimId: claim.claim_id, evidenceIndex: evIdx }
                                  )
                                }
                                aria-pressed={isSelected}
                                aria-label={`${ev.outlet}: ${stanceBadgeMeta(ev.stance).label} — click to inspect verbatim evidence`}
                                className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-transform [@media(hover:hover)_and_(pointer:fine)]:hover:scale-110 ${
                                  isSelected
                                    ? 'ring-2 ring-[var(--foreground)] ring-offset-2 ring-offset-[var(--surface-elevated)]'
                                    : ''
                                }`}
                              >
                                {ev.stance === 'supports' ? (
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--verified-teal)] text-[10px] font-bold text-white">
                                    ✓
                                  </span>
                                ) : ev.stance === 'contradicts' ? (
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-[5px] bg-[var(--wire-red)] text-[10px] font-bold text-white">
                                    ✕
                                  </span>
                                ) : ev.stance === 'attributes' ? (
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full border-2 border-[var(--signal-amber)] text-[11px] font-bold text-[var(--signal-amber)]">
                                    ″
                                  </span>
                                ) : (
                                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--border-strong)] text-[9px] text-[var(--foreground-subtle)]">
                                    ○
                                  </span>
                                )}
                              </button>
                            ) : (
                              <span
                                className="inline-block h-1 w-1 rounded-full bg-[var(--border-strong)]/70"
                                aria-hidden="true"
                              />
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {(matrix.hiddenCount > 0 || (showAllClaims && matrix.filteredTotal > 8)) && (
            <div className="mt-2.5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAllClaims((v) => !v)}
                className="font-data cursor-pointer text-[11px] text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--foreground)]"
              >
                {matrix.hiddenCount > 0
                  ? `Show all ${matrix.filteredTotal} atomic claims (+${matrix.hiddenCount} more)`
                  : 'Collapse to top 8 claims'}
              </button>
            </div>
          )}

          {/* Steppable Verbatim Evidence Provenance Drawer */}
          {activeClaimObj && activeEvidence ? (
            <div className="mt-4 rounded-[10px] border border-[var(--border-strong)] bg-[var(--background)] p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-data flex flex-wrap items-center gap-2 text-[11px]">
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]"
                      style={{
                        color: stanceBadgeMeta(activeEvidence.stance).color,
                        backgroundColor: 'var(--surface-elevated)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {stanceBadgeMeta(activeEvidence.stance).symbol}{' '}
                      {stanceBadgeMeta(activeEvidence.stance).label}
                    </span>
                    <Link
                      href={`/sources/${encodeURIComponent(activeEvidence.publisher_domain)}`}
                      data-cursor="inspect"
                      data-cursor-label="Publisher"
                      className="inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                    >
                      <SourceLogo
                        domain={activeEvidence.publisher_domain || activeEvidence.url}
                        name={activeEvidence.outlet}
                        size="sm"
                      />
                      <span>{activeEvidence.outlet}</span>
                    </Link>
                    <span className="text-[var(--foreground-subtle)]">
                      · {activeEvidence.evidence_class.replace(/_/g, ' ')}
                      {activeEvidence.directness ? ` · ${activeEvidence.directness}` : ''}
                    </span>
                    {activeEvidence.is_syndicated && (
                      <span className="rounded-full border border-[var(--signal-amber)]/40 px-2 py-0.5 text-[10px] text-[var(--signal-amber)]">
                        Wire reprint{activeEvidence.wire_credit ? ` · ${activeEvidence.wire_credit}` : ''}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-[12.5px] text-[var(--foreground-subtle)]">
                    Claim: <span className="text-[var(--foreground)]">{activeClaimObj.claim_text}</span>
                  </p>
                </div>

                {/* Prev / Next evidence stepper */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {activeClaimObj.evidence.length > 1 && (
                    <div className="font-data inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10.5px]">
                      <button
                        type="button"
                        aria-label="Previous evidence link"
                        onClick={() =>
                          setSelectedMatrixCell((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  evidenceIndex:
                                    (prev.evidenceIndex - 1 + activeClaimObj.evidence.length) %
                                    activeClaimObj.evidence.length,
                                }
                              : null
                          )
                        }
                        className="cursor-pointer px-1 text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                      >
                        ←
                      </button>
                      <span className="tabular-nums text-[var(--foreground-subtle)]">
                        {(selectedMatrixCell?.evidenceIndex ?? 0) + 1}/{activeClaimObj.evidence.length}
                      </span>
                      <button
                        type="button"
                        aria-label="Next evidence link"
                        onClick={() =>
                          setSelectedMatrixCell((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  evidenceIndex:
                                    (prev.evidenceIndex + 1) % activeClaimObj.evidence.length,
                                }
                              : null
                          )
                        }
                        className="cursor-pointer px-1 text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                      >
                        →
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedMatrixCell(null)}
                    className="font-data cursor-pointer rounded-full border border-[var(--border)] px-2.5 py-1 text-[10.5px] text-[var(--foreground-subtle)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                  >
                    Close ✕
                  </button>
                </div>
              </div>

              {activeEvidence.span_excerpt && (
                <blockquote className="font-display mt-3 border-l-2 border-[var(--border-strong)] pl-3.5 text-[16px] leading-relaxed text-[var(--foreground)]">
                  “{activeEvidence.span_excerpt}”
                </blockquote>
              )}

              {activeEvidence.rationale && (
                <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                  {activeEvidence.rationale}
                </p>
              )}

              <div className="font-data mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-[11px]">
                <span className="text-[var(--foreground-subtle)]">
                  Origin ID: <span className="text-[var(--foreground-muted)]">{activeEvidence.independence_group_id}</span>
                  {activeEvidence.published_at ? ` · ${formatShortTime(activeEvidence.published_at)}` : ''}
                </span>
                <a
                  href={activeEvidence.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-cursor="external"
                  className="text-[var(--accent)] hover:underline"
                >
                  Open source article ↗
                </a>
              </div>
            </div>
          ) : (
            <p className="font-data mt-3.5 border-t border-[var(--border)] pt-3 text-[11px] text-[var(--foreground-subtle)]">
              Select any stance marker (✓, ″, ✕, ○) to inspect the verbatim quoted evidence span and step through every newsroom on that claim.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
