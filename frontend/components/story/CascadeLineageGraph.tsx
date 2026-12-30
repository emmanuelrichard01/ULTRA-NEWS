"use client";

import Link from 'next/link';
import { useCallback, useId, useMemo, useState } from 'react';

import SourceLogo from '@/components/SourceLogo';
import { getSourceInitials, resolveSourceLogo } from '@/lib/sourceLogos';
import type {
  CascadeEdge,
  CascadeExternalOrigin,
  CascadeNode,
  CascadeRole,
  StoryArticle,
  StoryCascade,
} from '@/lib/types';

/**
 * CascadeLineageGraph — pure-SVG chronological causal DAG on a log-compressed
 * lag axis `ln(1 + Δt/15)`.
 *
 * Visually distinguishes five provenance encodings:
 *   1. True / Primary Origin (`true_origin` / `primary_origin`, t=0)
 *   2. Independent Corroborator (separate swimlane, NO upstream edge, vertical
 *      axis drop line + teal `+Δm` pill)
 *   3. Attributed Secondary Pickup (`secondary_citation`, solid Bezier arrow +
 *      cue label with `paint-order: stroke` knockout text)
 *   4. External Scoop Root (`external_origins`, dashed chip at t<0)
 *   5. Collapsed Syndicated Wire Pool (`syndicated_wire_copy`, dashed amber
 *      edge to clickable cluster chip expanding individual reprints inline with
 *      lag and shingle containment %)
 *
 * Desktop renders the full dimensional SVG; `< sm` renders a crisp indented
 * chronological tree. Keyboard `ArrowLeft`/`ArrowRight`/`Escape` steps through
 * nodes and pins a flat single-elevation inspector strip below.
 */

export interface CascadeLineageGraphProps {
  cascade?: StoryCascade | null;
  articles?: StoryArticle[];
  storyTitle?: string;
}

const SVG_W = 920;
const RULER_Y = 30;
const FIRST_LANE_Y = 74;
const LANE_STEP = 58;
const WIRE_SUB_STEP = 42;
const NODE_R = 12;

interface WirePool {
  id: string;
  parentKey: string | null;
  parentArticleId: number | null;
  externalParentId: string | null;
  wireLabel: string;
  nodes: CascadeNode[];
  minLagSeconds: number;
  maxLagSeconds: number;
}

interface PlacedNode {
  key: string;
  kind: 'node' | 'external' | 'wire_pool' | 'wire_child';
  x: number;
  y: number;
  node?: CascadeNode;
  external?: CascadeExternalOrigin;
  pool?: WirePool;
  flipLabelLeft: boolean;
}

function formatLagShort(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) return safe === 0 ? 't=0' : `+${safe}s`;
  const mins = Math.round(safe / 60);
  if (mins < 60) return `+${mins}m`;
  const hours = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hours < 24) return remM > 0 ? `+${hours}h ${remM}m` : `+${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `+${days}d ${remH}h` : `+${days}d`;
}

function formatUtcClock(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(11, 16) + ' UTC';
}

function formatUtcFull(iso?: string | null): string {
  if (!iso) return 'Timestamp unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function roleLabel(role: CascadeRole): string {
  switch ((role || '').toLowerCase()) {
    case 'primary_origin':
      return 'Primary origin';
    case 'true_origin':
      return 'True origin';
    case 'independent_corroborator':
      return 'Independent corroborator';
    case 'secondary_citation':
      return 'Attributed pickup';
    case 'syndicated_wire_copy':
      return 'Syndicated wire copy';
    case 'retracted':
      return 'Retracted';
    default:
      return role ? role.replace(/_/g, ' ') : 'Report';
  }
}

function shortCueLabel(cue: string | undefined, wireCredit?: string | null): string {
  const cleaned = (cue || '').trim();
  if (wireCredit && wireCredit.trim()) {
    return `via ${wireCredit.trim()}`;
  }
  if (!cleaned) return 'cited';
  const lower = cleaned.toLowerCase();
  if (lower.startsWith('citation_phrase:')) {
    const rest = cleaned.slice('citation_phrase:'.length).trim();
    return rest.length > 22 ? `${rest.slice(0, 21)}…` : rest || 'cited';
  }
  if (lower.startsWith('wire_credit:')) {
    return `via ${cleaned.slice('wire_credit:'.length).trim()}`;
  }
  if (lower.startsWith('hyperlink:')) {
    return 'linked source';
  }
  if (lower.startsWith('shingle_containment')) {
    return 'text overlap';
  }
  if (lower === 'earliest_original' || lower === 'independent_reporting') {
    return 'independent';
  }
  return cleaned.length > 22 ? `${cleaned.slice(0, 21)}…` : cleaned;
}

function truncateText(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

/**
 * Fallback synthesizer: builds a clean StoryCascade from raw `articles[]` when
 * the backend has not yet attached a precomputed `cascade` payload.
 */
function synthesizeCascadeFromArticles(articles: StoryArticle[]): StoryCascade | null {
  if (!articles || articles.length === 0) return null;

  const sorted = [...articles].sort((a, b) => {
    const ta = new Date(a.published_date).getTime();
    const tb = new Date(b.published_date).getTime();
    if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
    return a.id - b.id;
  });

  // Deduplicate repeated feeds from the same publisher domain, keeping earliest
  const byPublisher = new Map<string, StoryArticle>();
  for (const art of sorted) {
    const key = (art.source.publisher || art.source.name).toLowerCase();
    if (!byPublisher.has(key)) {
      byPublisher.set(key, art);
    }
  }
  const unique = [...byPublisher.values()];
  if (unique.length === 0) return null;

  const firstNonSyndicated = unique.find((a) => !a.is_syndicated) ?? unique[0];
  const anchorMs = new Date(firstNonSyndicated.published_date).getTime();

  const nodes: CascadeNode[] = [];
  const edges: CascadeEdge[] = [];
  const wireOriginByName = new Map<string, number>();

  for (const art of unique) {
    const pub = (art.source.publisher || '').toLowerCase();
    const nameLower = art.source.name.toLowerCase();
    if (!art.is_syndicated) {
      if (nameLower.includes('reuters') || pub.includes('reuters')) {
        wireOriginByName.set('reuters', art.id);
      } else if (nameLower.includes('associated press') || nameLower === 'ap' || pub.includes('apnews')) {
        wireOriginByName.set('ap', art.id);
      } else if (nameLower.includes('afp') || pub.includes('afp')) {
        wireOriginByName.set('afp', art.id);
      } else if (nameLower.includes('nan') || pub.includes('nannews')) {
        wireOriginByName.set('nan', art.id);
      }
    }
  }

  let trueOriginId: number | null = firstNonSyndicated.id;

  for (const art of unique) {
    const ts = new Date(art.published_date).getTime();
    const lagSeconds =
      Number.isFinite(anchorMs) && Number.isFinite(ts)
        ? Math.max(0, Math.round((ts - anchorMs) / 1000))
        : 0;

    let role: CascadeRole = art.cascade_role || 'independent_corroborator';
    let parentId: number | null = art.cascade_parent_id ?? null;
    let cue = 'independent_reporting';

    if (art.id === firstNonSyndicated.id) {
      role =
        art.cascade_role ||
        (art.source.source_type === 'primary' ? 'primary_origin' : 'true_origin');
      cue =
        art.source.source_type === 'primary'
          ? 'primary_institution'
          : 'earliest_original';
      trueOriginId = art.id;
    } else if (art.is_syndicated || role === 'syndicated_wire_copy') {
      role = 'syndicated_wire_copy';
      const creditKey = (art.wire_credit || '').trim().toLowerCase();
      parentId =
        parentId ??
        (creditKey ? wireOriginByName.get(creditKey) ?? null : null) ??
        trueOriginId;
      cue = art.wire_credit ? `wire_credit:${art.wire_credit}` : 'syndicated_wire_copy';
      if (parentId !== null && parentId !== art.id) {
        edges.push({
          from_id: parentId,
          to_id: art.id,
          relation: 'syndicated_wire_copy',
          weight: 0.85,
          cue,
        });
      }
    } else if (role === 'secondary_citation' && parentId !== null && parentId !== art.id) {
      cue = 'secondary_citation';
      edges.push({
        from_id: parentId,
        to_id: art.id,
        relation: 'secondary_citation',
        weight: 0.7,
        cue,
      });
    }

    nodes.push({
      article_id: art.id,
      domain: art.source.publisher || art.source.name,
      outlet_name: art.source.name,
      parent_organization: art.source.parent_organization ?? null,
      title: art.title,
      url: art.url,
      published_at: art.published_date || null,
      lag_seconds: lagSeconds,
      cascade_role: role,
      parent_article_id: parentId,
      external_parent_id: null,
      wire_credit: art.wire_credit ?? null,
      containment_score: art.is_syndicated ? 0.78 : 0,
      evidence_cue: cue,
    });
  }

  const collapsedWireCount = nodes.filter(
    (n) => n.cascade_role === 'syndicated_wire_copy'
  ).length;
  const independentOriginCount = nodes.filter(
    (n) =>
      n.cascade_role === 'primary_origin' ||
      n.cascade_role === 'true_origin' ||
      n.cascade_role === 'independent_corroborator'
  ).length;

  return {
    schema_version: 'cascade-fallback-v1',
    true_origin_article_id: trueOriginId,
    external_origins: [],
    nodes,
    edges,
    collapsed_wire_count: collapsedWireCount,
    independent_origin_count: independentOriginCount,
  };
}

function logPosition(
  lagMinutes: number,
  maxMinutes: number,
  x0: number,
  axisWidth: number
): number {
  const safeLag = Math.max(0, lagMinutes);
  const safeMax = Math.max(15, maxMinutes);
  const denom = Math.log(1 + safeMax / 15);
  if (denom <= 0) return x0;
  return x0 + axisWidth * (Math.log(1 + safeLag / 15) / denom);
}

function buildLogTicks(
  maxMinutes: number,
  x0: number,
  axisWidth: number
): { minutes: number; x: number; label: string }[] {
  const candidates = [0, 5, 15, 30, 60, 120, 240, 480, 720, 1440, 2880, 4320];
  const ticks: { minutes: number; x: number; label: string }[] = [];
  let lastX = -Infinity;

  for (const m of candidates) {
    if (m > maxMinutes * 1.02 && m > 15) break;
    const x = logPosition(m, maxMinutes, x0, axisWidth);
    if (x - lastX < 58 && m !== 0) continue;
    ticks.push({
      minutes: m,
      x,
      label: m === 0 ? 't=0' : formatLagShort(m * 60),
    });
    lastX = x;
  }

  // Ensure end tick is represented if far from last tick
  const endX = x0 + axisWidth;
  if (endX - lastX >= 64) {
    ticks.push({
      minutes: maxMinutes,
      x: endX,
      label: formatLagShort(maxMinutes * 60),
    });
  }

  return ticks;
}

export function CascadeLineageGraph({
  cascade,
  articles,
  storyTitle,
}: CascadeLineageGraphProps) {
  const uid = useId().replace(/:/g, '');
  const arrowId = `cascade-arrow-${uid}`;
  const arrowAmberId = `cascade-arrow-amber-${uid}`;

  const [highlightSharedOwners, setHighlightSharedOwners] = useState(false);
  const [expandedPools, setExpandedPools] = useState<Record<string, boolean>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const resolvedCascade = useMemo(() => {
    if (cascade && Array.isArray(cascade.nodes) && cascade.nodes.length > 0) {
      return cascade;
    }
    if (articles && articles.length > 0) {
      return synthesizeCascadeFromArticles(articles);
    }
    return null;
  }, [cascade, articles]);

  const togglePool = useCallback((poolId: string) => {
    setExpandedPools((prev) => ({ ...prev, [poolId]: !prev[poolId] }));
  }, []);

  // Build graph geometry deterministically
  const layout = useMemo(() => {
    if (!resolvedCascade || resolvedCascade.nodes.length === 0) return null;

    const nodesSorted = [...resolvedCascade.nodes].sort((a, b) => {
      if (a.lag_seconds !== b.lag_seconds) return a.lag_seconds - b.lag_seconds;
      return a.article_id - b.article_id;
    });

    const nodeById = new Map<number, CascadeNode>();
    for (const n of nodesSorted) {
      nodeById.set(n.article_id, n);
    }

    const externalOrigins = resolvedCascade.external_origins ?? [];
    const hasExternal = externalOrigins.length > 0;
    const axisX0 = hasExternal ? 186 : 44;
    const axisX1 = SVG_W - 44;
    const axisW = axisX1 - axisX0;

    const maxMinutes = Math.max(
      15,
      ...nodesSorted.map((n) => Math.max(0, n.lag_seconds / 60))
    );
    const ticks = buildLogTicks(maxMinutes, axisX0, axisW);

    // Partition wire reprints into collapsible pools grouped by upstream parent
    const primaryNodes: CascadeNode[] = [];
    const wirePoolMap = new Map<string, WirePool>();

    for (const n of nodesSorted) {
      if (n.cascade_role === 'syndicated_wire_copy') {
        const parentKey =
          n.parent_article_id !== null
            ? `art:${n.parent_article_id}`
            : n.external_parent_id
              ? `ext:${n.external_parent_id}`
              : n.wire_credit
                ? `wire:${n.wire_credit.toLowerCase()}`
                : 'wire:syndicated';
        const existing = wirePoolMap.get(parentKey);
        if (existing) {
          existing.nodes.push(n);
          existing.minLagSeconds = Math.min(existing.minLagSeconds, n.lag_seconds);
          existing.maxLagSeconds = Math.max(existing.maxLagSeconds, n.lag_seconds);
        } else {
          const parentNode =
            n.parent_article_id !== null ? nodeById.get(n.parent_article_id) : undefined;
          const wireLabel =
            (n.wire_credit || '').trim() ||
            parentNode?.outlet_name ||
            'Wire';
          wirePoolMap.set(parentKey, {
            id: `pool:${parentKey}`,
            parentKey:
              n.parent_article_id !== null
                ? `art:${n.parent_article_id}`
                : n.external_parent_id
                  ? `ext:${n.external_parent_id}`
                  : null,
            parentArticleId: n.parent_article_id,
            externalParentId: n.external_parent_id,
            wireLabel,
            nodes: [n],
            minLagSeconds: n.lag_seconds,
            maxLagSeconds: n.lag_seconds,
          });
        }
      } else {
        primaryNodes.push(n);
      }
    }

    const wirePools = [...wirePoolMap.values()].sort(
      (a, b) => a.minLagSeconds - b.minLagSeconds
    );

    // Order primary swimlanes:
    // 1. True / Primary origins first
    // 2. Secondary citations directly below their parent where possible
    // 3. Independent corroborators on separate swimlanes
    const origins = primaryNodes.filter(
      (n) =>
        n.cascade_role === 'primary_origin' ||
        n.cascade_role === 'true_origin' ||
        n.article_id === resolvedCascade.true_origin_article_id
    );
    const originIdSet = new Set(origins.map((n) => n.article_id));

    const independents = primaryNodes.filter(
      (n) =>
        !originIdSet.has(n.article_id) &&
        n.cascade_role !== 'secondary_citation'
    );
    const citations = primaryNodes.filter(
      (n) =>
        !originIdSet.has(n.article_id) &&
        n.cascade_role === 'secondary_citation'
    );

    const citationsByParent = new Map<string, CascadeNode[]>();
    const unanchoredCitations: CascadeNode[] = [];
    for (const c of citations) {
      const pKey =
        c.parent_article_id !== null
          ? `art:${c.parent_article_id}`
          : c.external_parent_id
            ? `ext:${c.external_parent_id}`
            : null;
      if (pKey) {
        const list = citationsByParent.get(pKey) ?? [];
        list.push(c);
        citationsByParent.set(pKey, list);
      } else {
        unanchoredCitations.push(c);
      }
    }

    const placedMap = new Map<string, PlacedNode>();
    const placedList: PlacedNode[] = [];
    let currentY = FIRST_LANE_Y;

    // External scoop roots sit cleanly at left x=80
    externalOrigins.forEach((ext, i) => {
      const placed: PlacedNode = {
        key: `ext:${ext.id}`,
        kind: 'external',
        x: 84,
        y: FIRST_LANE_Y + i * LANE_STEP,
        external: ext,
        flipLabelLeft: false,
      };
      placedMap.set(placed.key, placed);
      placedList.push(placed);
    });

    const placeNode = (n: CascadeNode, y: number) => {
      const x = logPosition(n.lag_seconds / 60, maxMinutes, axisX0, axisW);
      const placed: PlacedNode = {
        key: `art:${n.article_id}`,
        kind: 'node',
        x,
        y,
        node: n,
        flipLabelLeft: x > axisX1 - 155,
      };
      placedMap.set(placed.key, placed);
      placedList.push(placed);
    };

    const placePoolAndChildren = (pool: WirePool) => {
      const rawX = logPosition(pool.minLagSeconds / 60, maxMinutes, axisX0, axisW);
      const chipX = Math.max(axisX0 + 8, Math.min(rawX, axisX1 - 210));
      const poolPlaced: PlacedNode = {
        key: pool.id,
        kind: 'wire_pool',
        x: chipX,
        y: currentY,
        pool,
        flipLabelLeft: false,
      };
      placedMap.set(poolPlaced.key, poolPlaced);
      placedList.push(poolPlaced);
      currentY += LANE_STEP;

      if (expandedPools[pool.id]) {
        for (const child of pool.nodes) {
          const cx = logPosition(child.lag_seconds / 60, maxMinutes, axisX0, axisW);
          const childPlaced: PlacedNode = {
            key: `art:${child.article_id}`,
            kind: 'wire_child',
            x: cx,
            y: currentY,
            node: child,
            pool,
            flipLabelLeft: cx > axisX1 - 165,
          };
          placedMap.set(childPlaced.key, childPlaced);
          placedList.push(childPlaced);
          currentY += WIRE_SUB_STEP;
        }
      }
    };

    const placedPoolIds = new Set<string>();

    const placeAttachedFor = (parentKey: string) => {
      const childCitations = citationsByParent.get(parentKey) ?? [];
      for (const c of childCitations) {
        placeNode(c, currentY);
        currentY += LANE_STEP;
        placeAttachedFor(`art:${c.article_id}`);
      }
      for (const pool of wirePools) {
        if (pool.parentKey === parentKey && !placedPoolIds.has(pool.id)) {
          placedPoolIds.add(pool.id);
          placePoolAndChildren(pool);
        }
      }
    };

    // Place origins + their attached citations & wire pools
    for (const orig of origins) {
      placeNode(orig, currentY);
      currentY += LANE_STEP;
      placeAttachedFor(`art:${orig.article_id}`);
    }

    // Any citations attached directly to external roots
    for (const ext of externalOrigins) {
      placeAttachedFor(`ext:${ext.id}`);
    }

    // Place independent corroborators (each on its own clean swimlane!)
    for (const ind of independents) {
      placeNode(ind, currentY);
      currentY += LANE_STEP;
      placeAttachedFor(`art:${ind.article_id}`);
    }

    // Place any unanchored citations
    for (const c of unanchoredCitations) {
      if (!placedMap.has(`art:${c.article_id}`)) {
        placeNode(c, currentY);
        currentY += LANE_STEP;
        placeAttachedFor(`art:${c.article_id}`);
      }
    }

    // Place any remaining wire pools
    for (const pool of wirePools) {
      if (!placedPoolIds.has(pool.id)) {
        placedPoolIds.add(pool.id);
        placePoolAndChildren(pool);
      }
    }

    const svgH = Math.max(
      148,
      currentY + 14,
      externalOrigins.length > 0
        ? FIRST_LANE_Y + externalOrigins.length * LANE_STEP + 14
        : 0
    );

    // Build causal edges (excluding raw syndicated copies unless pool edge)
    const edgeLookup = new Map<string, CascadeEdge>();
    for (const e of resolvedCascade.edges ?? []) {
      const fromKey =
        typeof e.from_id === 'number'
          ? `art:${e.from_id}`
          : String(e.from_id).startsWith('ext:')
            ? String(e.from_id)
            : `ext:${e.from_id}`;
      const toKey =
        typeof e.to_id === 'number' ? `art:${e.to_id}` : String(e.to_id);
      edgeLookup.set(`${fromKey}->${toKey}`, e);
    }

    const causalEdges: {
      id: string;
      from: PlacedNode;
      to: PlacedNode;
      kind: 'citation' | 'external' | 'wire_pool' | 'wire_child';
      label: string;
    }[] = [];

    for (const p of placedList) {
      if (p.kind === 'node' && p.node) {
        const n = p.node;
        if (n.cascade_role === 'secondary_citation') {
          const parentKey =
            n.parent_article_id !== null
              ? `art:${n.parent_article_id}`
              : n.external_parent_id
                ? `ext:${n.external_parent_id}`
                : null;
          if (parentKey) {
            const parent = placedMap.get(parentKey);
            if (parent && parent.key !== p.key) {
              const rawEdge = edgeLookup.get(`${parentKey}->${p.key}`);
              causalEdges.push({
                id: `e:${parentKey}->${p.key}`,
                from: parent,
                to: p,
                kind: parent.kind === 'external' ? 'external' : 'citation',
                label: shortCueLabel(rawEdge?.cue || n.evidence_cue, n.wire_credit),
              });
            }
          }
        } else if (n.external_parent_id) {
          const extKey = `ext:${n.external_parent_id}`;
          const parent = placedMap.get(extKey);
          if (parent) {
            const rawEdge = edgeLookup.get(`${extKey}->${p.key}`);
            causalEdges.push({
              id: `e:${extKey}->${p.key}`,
              from: parent,
              to: p,
              kind: 'external',
              label: shortCueLabel(rawEdge?.cue || n.evidence_cue, null),
            });
          }
        }
      } else if (p.kind === 'wire_pool' && p.pool) {
        const parent = p.pool.parentKey ? placedMap.get(p.pool.parentKey) : undefined;
        if (parent) {
          causalEdges.push({
            id: `e:${parent.key}->${p.key}`,
            from: parent,
            to: p,
            kind: 'wire_pool',
            label: `via ${p.pool.wireLabel}`,
          });
        }
      } else if (p.kind === 'wire_child' && p.pool) {
        const poolNode = placedMap.get(p.pool.id);
        if (poolNode) {
          causalEdges.push({
            id: `e:${poolNode.key}->${p.key}`,
            from: poolNode,
            to: p,
            kind: 'wire_child',
            label: '',
          });
        }
      }
    }

    // Shared parent_organization groups across visible article nodes
    const orgGroupsMap = new Map<string, { label: string; items: PlacedNode[] }>();
    for (const p of placedList) {
      if ((p.kind === 'node' || p.kind === 'wire_child') && p.node?.parent_organization) {
        const clean = p.node.parent_organization.trim();
        if (!clean) continue;
        const norm = clean.toLowerCase();
        const existing = orgGroupsMap.get(norm);
        if (existing) {
          existing.items.push(p);
        } else {
          orgGroupsMap.set(norm, { label: clean, items: [p] });
        }
      }
    }
    const sharedOwnerGroups = [...orgGroupsMap.values()].filter(
      (g) => g.items.length >= 2
    );

    // Flat chronological list for ArrowLeft/ArrowRight keyboard stepping
    const selectableOrder = placedList
      .filter((p) => p.kind === 'external' || p.kind === 'node' || p.kind === 'wire_child')
      .sort((a, b) => {
        if (a.kind === 'external' && b.kind !== 'external') return -1;
        if (b.kind === 'external' && a.kind !== 'external') return 1;
        const la = a.node?.lag_seconds ?? -1;
        const lb = b.node?.lag_seconds ?? -1;
        if (la !== lb) return la - lb;
        return a.y - b.y;
      });

    return {
      axisX0,
      axisX1,
      axisW,
      svgH,
      maxMinutes,
      ticks,
      placedList,
      placedMap,
      causalEdges,
      wirePools,
      sharedOwnerGroups,
      selectableOrder,
      nodeById,
      nodesSorted,
      externalOrigins,
    };
  }, [resolvedCascade, expandedPools]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!layout) return;
      if (e.key === 'Escape') {
        if (selectedKey !== null) {
          e.preventDefault();
          setSelectedKey(null);
        }
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const order = layout.selectableOrder;
        if (order.length === 0) return;
        e.preventDefault();
        const idx = selectedKey
          ? order.findIndex((p) => p.key === selectedKey)
          : -1;
        if (e.key === 'ArrowRight') {
          const next = idx < 0 || idx >= order.length - 1 ? 0 : idx + 1;
          setSelectedKey(order[next].key);
        } else {
          const prev = idx <= 0 ? order.length - 1 : idx - 1;
          setSelectedKey(order[prev].key);
        }
      }
    },
    [layout, selectedKey]
  );

  if (!resolvedCascade || !layout) return null;

  const selectedPlaced = selectedKey ? layout.placedMap.get(selectedKey) ?? null : null;
  const totalCollapsedWire = resolvedCascade.collapsed_wire_count;
  const independentCount = resolvedCascade.independent_origin_count;
  const sharedOwnerCount = layout.sharedOwnerGroups.length;

  return (
    <section
      id="cascade"
      aria-labelledby="cascade-heading"
      onKeyDown={handleKeyDown}
      tabIndex={-1}
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t border-[var(--border)] pt-9 pb-2 outline-none"
    >
      {/* Broadsheet header — zero eyebrow kickers above H2 */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2
          id="cascade-heading"
          className="text-display-lg font-display text-[var(--foreground)]"
        >
          Information cascade
        </h2>
        <div className="font-data flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] tabular-nums text-[var(--foreground-subtle)]">
          <span>
            <strong className="font-semibold text-[var(--verified-teal)]">
              {independentCount}
            </strong>{' '}
            independent {independentCount === 1 ? 'origin' : 'origins'}
          </span>
          {totalCollapsedWire > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-semibold text-[var(--signal-amber)]">
                  {totalCollapsedWire}
                </strong>{' '}
                syndicated wire {totalCollapsedWire === 1 ? 'reprint' : 'reprints'}
              </span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>Log lag axis</span>
        </div>
      </div>

      <p className="mt-1.5 max-w-[68ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
        Who broke the story, which desks corroborated independently without citing
        an upstream outlet, and which articles traced back to a shared wire feed.
        Select any node or use arrow keys to inspect provenance.
      </p>

      {/* Toolbar: Legend + Shared Owners Toggle */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-y border-[var(--border)] py-2.5">
        <div className="font-data flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10.5px] text-[var(--foreground-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <circle
                cx="6"
                cy="6"
                r="4.5"
                fill="none"
                stroke="var(--verified-teal)"
                strokeWidth="1.8"
              />
            </svg>
            True origin
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              <line
                x1="6"
                y1="0.5"
                x2="6"
                y2="4"
                stroke="var(--border-strong)"
                strokeWidth="0.9"
              />
              <circle
                cx="6"
                cy="7.5"
                r="3.2"
                fill="var(--surface-elevated)"
                stroke="var(--verified-teal)"
                strokeWidth="1.2"
              />
            </svg>
            Independent desk (no upstream edge)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true">
              <line
                x1="1"
                y1="5"
                x2="11"
                y2="5"
                stroke="var(--foreground-muted)"
                strokeWidth="1.1"
              />
              <polygon points="10.5,2.5 15,5 10.5,7.5" fill="var(--foreground-muted)" />
            </svg>
            Cited pickup
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true">
              <line
                x1="1"
                y1="5"
                x2="15"
                y2="5"
                stroke="var(--signal-amber)"
                strokeWidth="1.1"
                strokeDasharray="3 2"
              />
            </svg>
            Syndicated wire pool
          </span>
        </div>

        <button
          type="button"
          onClick={() => setHighlightSharedOwners((v) => !v)}
          aria-pressed={highlightSharedOwners}
          disabled={sharedOwnerCount === 0}
          className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] transition-[border-color,background-color,color] duration-150 ${
            sharedOwnerCount === 0
              ? 'cursor-not-allowed border-[var(--border)] text-[var(--foreground-subtle)] opacity-60'
              : highlightSharedOwners
                ? 'border-[var(--signal-amber)] bg-[var(--signal-amber)]/15 font-medium text-[var(--foreground)]'
                : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
          }`}
          title={
            sharedOwnerCount > 0
              ? `Bracket ${sharedOwnerCount} shared corporate ownership ${sharedOwnerCount === 1 ? 'group' : 'groups'}`
              : 'All visible desks have distinct parent organizations'
          }
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect
              x="1.2"
              y="1.2"
              width="9.6"
              height="9.6"
              rx="2"
              stroke="currentColor"
              strokeWidth="1"
              strokeDasharray="2.2 1.6"
            />
          </svg>
          <span>
            Highlight shared owners
            {sharedOwnerCount > 0 ? ` (${sharedOwnerCount})` : ' (0)'}
          </span>
        </button>
      </div>

      {/* Desktop Pure-SVG Log-Compressed Causal DAG */}
      <div className="mt-4 hidden overflow-x-auto border border-[var(--border)] bg-[var(--surface-elevated)] sm:block">
        <svg
          viewBox={`0 0 ${SVG_W} ${layout.svgH}`}
          role="img"
          aria-label={`Information cascade graph${storyTitle ? ` for ${storyTitle}` : ''}: ${independentCount} independent origins and ${totalCollapsedWire} syndicated wire reprints.`}
          className="block w-full min-w-[680px] select-none"
        >
          <defs>
            <marker
              id={arrowId}
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0.5 1 L 7 4 L 0.5 7 z" fill="var(--foreground-muted)" />
            </marker>
            <marker
              id={arrowAmberId}
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="6.5"
              markerHeight="6.5"
              orient="auto-start-reverse"
            >
              <path d="M 0.5 1 L 7 4 L 0.5 7 z" fill="var(--signal-amber)" />
            </marker>

            {/* Circular clipPaths for publisher logos inside SVG nodes & wire pools */}
            {layout.placedList.map((p) => {
              if (p.node) {
                return (
                  <clipPath key={`clip-${p.key}`} id={`clip-${uid}-${p.node.article_id}`}>
                    <circle cx={p.x} cy={p.y} r="9" />
                  </clipPath>
                );
              }
              if (p.kind === 'wire_pool' && p.pool) {
                return p.pool.nodes.slice(0, 3).map((wn, wi) => (
                  <clipPath
                    key={`clip-pool-${p.key}-${wi}`}
                    id={`clip-pool-${uid}-${wn.article_id}`}
                  >
                    <circle cx={p.x + 30 + wi * 11} cy={p.y} r="5.5" />
                  </clipPath>
                ));
              }
              return null;
            })}
          </defs>

          {/* Top dimensional lag ruler (0.7px drafting hairlines) */}
          <line
            x1={layout.axisX0}
            y1={RULER_Y}
            x2={layout.axisX1}
            y2={RULER_Y}
            stroke="var(--border-strong)"
            strokeWidth="0.7"
          />
          {layout.ticks.map((tick, idx) => (
            <g key={`tick-${idx}`}>
              <line
                x1={tick.x}
                y1={RULER_Y - 5}
                x2={tick.x}
                y2={RULER_Y + 3}
                stroke="var(--border-strong)"
                strokeWidth="0.7"
              />
              <line
                x1={tick.x}
                y1={RULER_Y + 3}
                x2={tick.x}
                y2={layout.svgH - 12}
                stroke="var(--border)"
                strokeWidth="0.55"
                strokeDasharray="2 4"
              />
              <text
                x={tick.x}
                y={RULER_Y - 10}
                textAnchor={
                  idx === 0
                    ? 'start'
                    : idx === layout.ticks.length - 1
                      ? 'end'
                      : 'middle'
                }
                fill="var(--foreground-subtle)"
                fontSize="9.5"
                fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {tick.label}
              </text>
            </g>
          ))}

          {/* External origin left divider if present */}
          {layout.externalOrigins.length > 0 && (
            <g>
              <line
                x1={layout.axisX0 - 16}
                y1={RULER_Y - 6}
                x2={layout.axisX0 - 16}
                y2={layout.svgH - 12}
                stroke="var(--border)"
                strokeWidth="0.7"
                strokeDasharray="3 3"
              />
              <text
                x={84}
                y={RULER_Y - 10}
                textAnchor="middle"
                fill="var(--foreground-subtle)"
                fontSize="9"
                letterSpacing="0.06em"
                fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
              >
                EXTERNAL SCOOP
              </text>
            </g>
          )}

          {/* Optional Shared Parent Organization Hairline Brackets */}
          {highlightSharedOwners &&
            layout.sharedOwnerGroups.map((grp, gi) => {
              const xs = grp.items.map((it) => it.x);
              const ys = grp.items.map((it) => it.y);
              const minX = Math.max(12, Math.min(...xs) - 24);
              const maxX = Math.min(SVG_W - 12, Math.max(...xs) + 128);
              const minY = Math.min(...ys) - 22;
              const maxY = Math.max(...ys) + 22;
              return (
                <g key={`org-${gi}`}>
                  <rect
                    x={minX}
                    y={minY}
                    width={Math.max(60, maxX - minX)}
                    height={Math.max(44, maxY - minY)}
                    rx="6"
                    fill="color-mix(in srgb, var(--signal-amber) 5%, transparent)"
                    stroke="var(--signal-amber)"
                    strokeWidth="0.9"
                    strokeDasharray="4 3"
                  />
                  <text
                    x={maxX - 6}
                    y={minY - 4}
                    textAnchor="end"
                    fill="var(--signal-amber)"
                    fontSize="9"
                    fontWeight="600"
                    fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                    style={{
                      paintOrder: 'stroke',
                      stroke: 'var(--surface-elevated)',
                      strokeWidth: 3.5,
                      strokeLinejoin: 'round',
                    }}
                  >
                    Shared owner · {truncateText(grp.label, 24)}
                  </text>
                </g>
              );
            })}

          {/* Independent Corroborator Vertical Axis Drop Lines (proving zero upstream edge!) */}
          {layout.placedList.map((p) => {
            if (
              p.kind === 'node' &&
              p.node?.cascade_role === 'independent_corroborator'
            ) {
              return (
                <g key={`drop-${p.key}`}>
                  <line
                    x1={p.x}
                    y1={RULER_Y}
                    x2={p.x}
                    y2={p.y - NODE_R - 2}
                    stroke="var(--verified-teal)"
                    strokeOpacity="0.38"
                    strokeWidth="0.7"
                    strokeDasharray="2 2.5"
                  />
                  <circle
                    cx={p.x}
                    cy={RULER_Y}
                    r="2"
                    fill="var(--verified-teal)"
                  />
                </g>
              );
            }
            return null;
          })}

          {/* Causal Cubic Bezier Edges (Attributed pickups & Syndicated Wire Pools) */}
          {layout.causalEdges.map((edge) => {
            const startX =
              edge.from.kind === 'external'
                ? edge.from.x + 68
                : edge.from.kind === 'wire_pool'
                  ? edge.from.x + 14
                  : edge.from.x + NODE_R + 2;
            const startY =
              edge.from.kind === 'wire_pool' ? edge.from.y + 13 : edge.from.y;
            const endX =
              edge.to.kind === 'wire_pool'
                ? edge.to.x - 4
                : edge.to.x - NODE_R - 3;
            const endY = edge.to.y;

            const isWire = edge.kind === 'wire_pool' || edge.kind === 'wire_child';
            const dx = Math.max(24, (endX - startX) * 0.48);

            const pathD =
              edge.kind === 'wire_child'
                ? `M ${startX} ${startY} L ${startX} ${endY} L ${endX} ${endY}`
                : `M ${startX} ${startY} C ${startX + dx} ${startY}, ${endX - dx} ${endY}, ${endX} ${endY}`;

            const midX = (startX + endX) / 2;
            const midY = (startY + endY) / 2 - 4;

            return (
              <g key={edge.id}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={isWire ? 'var(--signal-amber)' : 'var(--foreground-muted)'}
                  strokeWidth={edge.kind === 'wire_child' ? '0.85' : '1.1'}
                  strokeDasharray={
                    isWire ? '4 3' : edge.kind === 'external' ? '5 2.5' : undefined
                  }
                  markerEnd={
                    edge.kind === 'wire_child'
                      ? undefined
                      : isWire
                        ? `url(#${arrowAmberId})`
                        : `url(#${arrowId})`
                  }
                />
                {edge.label && Math.abs(endX - startX) > 46 && (
                  <text
                    x={midX}
                    y={midY}
                    textAnchor="middle"
                    fill={isWire ? 'var(--signal-amber)' : 'var(--foreground-subtle)'}
                    fontSize="9"
                    fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                    style={{
                      paintOrder: 'stroke',
                      stroke: 'var(--surface-elevated)',
                      strokeWidth: 3.5,
                      strokeLinejoin: 'round',
                    }}
                  >
                    {edge.label}
                  </text>
                )}
              </g>
            );
          })}

          {/* Placed Nodes */}
          {layout.placedList.map((p) => {
            const isSelected = selectedKey === p.key;

            // 1. External Scoop Root Chip (dashed origin chip)
            if (p.kind === 'external' && p.external) {
              return (
                <g
                  key={p.key}
                  role="button"
                  tabIndex={0}
                  aria-label={`External scoop origin: ${p.external.name}`}
                  onClick={() =>
                    setSelectedKey((prev) => (prev === p.key ? null : p.key))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedKey((prev) => (prev === p.key ? null : p.key));
                    }
                  }}
                  className="cursor-pointer outline-none"
                >
                  <rect
                    x={p.x - 68}
                    y={p.y - 14}
                    width="136"
                    height="28"
                    rx="5"
                    fill={
                      isSelected
                        ? 'color-mix(in srgb, var(--verified-teal) 12%, var(--surface-elevated))'
                        : 'var(--surface)'
                    }
                    stroke={
                      isSelected ? 'var(--verified-teal)' : 'var(--border-strong)'
                    }
                    strokeWidth={isSelected ? '1.4' : '0.9'}
                    strokeDasharray="4 2.5"
                  />
                  <text
                    x={p.x}
                    y={p.y - 2}
                    textAnchor="middle"
                    fill="var(--foreground-subtle)"
                    fontSize="8.5"
                    fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                  >
                    External origin
                  </text>
                  <text
                    x={p.x}
                    y={p.y + 9}
                    textAnchor="middle"
                    fill="var(--foreground)"
                    fontSize="10.5"
                    fontWeight="600"
                    fontFamily="var(--font-satoshi), system-ui, sans-serif"
                  >
                    {truncateText(p.external.name, 18)}
                  </text>
                </g>
              );
            }

            // 2. Collapsed / Expandable Syndicated Wire Pool Chip
            if (p.kind === 'wire_pool' && p.pool) {
              const pool = p.pool;
              const isExpanded = Boolean(expandedPools[pool.id]);
              const lagRange =
                pool.nodes.length === 1
                  ? formatLagShort(pool.minLagSeconds)
                  : `${formatLagShort(pool.minLagSeconds)}–${formatLagShort(pool.maxLagSeconds)}`;
              const label = `${pool.nodes.length} ${truncateText(pool.wireLabel, 12)} ${
                pool.nodes.length === 1 ? 'reprint' : 'reprints'
              } · ${lagRange}`;
              const stackPreview = pool.nodes.slice(0, 3);
              const stackWidth = stackPreview.length > 0 ? stackPreview.length * 11 + 8 : 0;
              const textOffsetX = 24 + stackWidth;
              const chipW = Math.min(
                286,
                Math.max(178, label.length * 6.3 + textOffsetX + 14)
              );

              return (
                <g
                  key={p.key}
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  aria-label={`${label}. Press Enter to ${isExpanded ? 'collapse' : 'expand'} individual wire copies.`}
                  onClick={() => togglePool(pool.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      togglePool(pool.id);
                    }
                  }}
                  className="cursor-pointer outline-none"
                >
                  {/* Stacked back-plate hinting collapsed multiplicity */}
                  {pool.nodes.length > 1 && !isExpanded && (
                    <rect
                      x={p.x + 3}
                      y={p.y - 10}
                      width={chipW}
                      height="26"
                      rx="13"
                      fill="var(--surface)"
                      stroke="var(--signal-amber)"
                      strokeOpacity="0.45"
                      strokeWidth="0.7"
                      strokeDasharray="3 2"
                    />
                  )}
                  <rect
                    x={p.x}
                    y={p.y - 13}
                    width={chipW}
                    height="26"
                    rx="13"
                    fill={
                      isExpanded
                        ? 'color-mix(in srgb, var(--signal-amber) 14%, var(--surface-elevated))'
                        : 'var(--surface-elevated)'
                    }
                    stroke="var(--signal-amber)"
                    strokeWidth={isExpanded ? '1.2' : '0.9'}
                    strokeDasharray={isExpanded ? undefined : '4 2.5'}
                  />
                  {/* Expand/collapse chevron */}
                  <path
                    d={
                      isExpanded
                        ? `M ${p.x + 10} ${p.y - 2} L ${p.x + 14} ${p.y + 2} L ${p.x + 18} ${p.y - 2}`
                        : `M ${p.x + 12} ${p.y - 4} L ${p.x + 16} ${p.y} L ${p.x + 12} ${p.y + 4}`
                    }
                    fill="none"
                    stroke="var(--signal-amber)"
                    strokeWidth="1.3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Overlapping mini-logo stack inside collapsed wire pill */}
                  {stackPreview.map((wn, wi) => {
                    const cx = p.x + 30 + wi * 11;
                    const logoMeta = resolveSourceLogo(wn.domain, wn.outlet_name);
                    return (
                      <g key={`pool-logo-${wn.article_id}`}>
                        <circle
                          cx={cx}
                          cy={p.y}
                          r="6.2"
                          fill={
                            logoMeta?.frame === 'card'
                              ? 'white'
                              : 'var(--surface-elevated)'
                          }
                          stroke="var(--surface-elevated)"
                          strokeWidth="1.2"
                        />
                        {logoMeta ? (
                          <image
                            href={logoMeta.src}
                            x={cx - 5.5}
                            y={p.y - 5.5}
                            width="11"
                            height="11"
                            clipPath={`url(#clip-pool-${uid}-${wn.article_id})`}
                            preserveAspectRatio="xMidYMid slice"
                          />
                        ) : (
                          <text
                            x={cx}
                            y={p.y + 2.5}
                            textAnchor="middle"
                            fill="var(--foreground-muted)"
                            fontSize="6.5"
                            fontWeight="600"
                            fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                          >
                            {getSourceInitials(wn.outlet_name || wn.domain).slice(0, 1)}
                          </text>
                        )}
                      </g>
                    );
                  })}
                  <text
                    x={p.x + textOffsetX}
                    y={p.y + 3.5}
                    fill="var(--foreground)"
                    fontSize="10.5"
                    fontWeight="500"
                    fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {label}
                  </text>
                </g>
              );
            }

            // 3. Article Nodes (True Origin, Independent Corroborator, Cited Pickup, Expanded Wire Copy)
            if (p.node) {
              const n = p.node;
              const isOrigin =
                n.cascade_role === 'true_origin' ||
                n.cascade_role === 'primary_origin';
              const isIndependent = n.cascade_role === 'independent_corroborator';
              const isWireChild = p.kind === 'wire_child';
              const isRetracted = n.cascade_role === 'retracted';

              const ringColor = isRetracted
                ? 'var(--wire-red)'
                : isWireChild
                  ? 'var(--signal-amber)'
                  : isOrigin || isIndependent
                    ? 'var(--verified-teal)'
                    : 'var(--foreground-muted)';

              const logoMeta = resolveSourceLogo(n.domain, n.outlet_name);
              const logoSize = logoMeta?.padded ? 14 : 18;
              const logoHalf = logoSize / 2;
              const initials = getSourceInitials(n.outlet_name || n.domain);
              const textAnchor = p.flipLabelLeft ? 'end' : 'start';
              const labelX = p.flipLabelLeft ? p.x - NODE_R - 7 : p.x + NODE_R + 7;

              const lagPillText = formatLagShort(n.lag_seconds);
              const lagPillW = Math.max(34, lagPillText.length * 6.2 + 10);
              const lagPillX = p.flipLabelLeft ? labelX - lagPillW : labelX;

              const subLine = isOrigin
                ? `${n.cascade_role === 'primary_origin' ? 'Primary' : 'Origin'}${
                    formatUtcClock(n.published_at)
                      ? ` · ${formatUtcClock(n.published_at).replace(' UTC', '')}`
                      : ''
                  }`
                : isWireChild
                  ? `${lagPillText} · ${Math.round(n.containment_score * 100)}% match`
                  : lagPillText;

              return (
                <g
                  key={p.key}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={`${n.outlet_name}, ${roleLabel(n.cascade_role)}, ${lagPillText}`}
                  onClick={() =>
                    setSelectedKey((prev) => (prev === p.key ? null : p.key))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedKey((prev) => (prev === p.key ? null : p.key));
                    }
                  }}
                  className="cursor-pointer outline-none"
                >
                  {/* Selection halo (crisp hairline ring, zero blur glow) */}
                  {isSelected && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={NODE_R + 4.5}
                      fill="none"
                      stroke="var(--foreground)"
                      strokeWidth="1"
                      strokeDasharray="2 2"
                    />
                  )}

                  {/* Outer provenance ring */}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isWireChild ? NODE_R - 1.5 : NODE_R}
                    fill="var(--surface-elevated)"
                    stroke={ringColor}
                    strokeWidth={isOrigin ? '2' : isSelected ? '1.8' : '1.25'}
                    strokeDasharray={
                      isRetracted || isWireChild ? '3 2' : undefined
                    }
                  />

                  {/* Clipped 18px publisher logo or crisp monogram */}
                  {logoMeta ? (
                    <>
                      {logoMeta.frame === 'card' && (
                        <circle cx={p.x} cy={p.y} r="9" fill="white" />
                      )}
                      <image
                        href={logoMeta.src}
                        x={p.x - logoHalf}
                        y={p.y - logoHalf}
                        width={logoSize}
                        height={logoSize}
                        clipPath={`url(#clip-${uid}-${n.article_id})`}
                        preserveAspectRatio={
                          logoMeta.frame === 'bleed'
                            ? 'xMidYMid slice'
                            : 'xMidYMid meet'
                        }
                      />
                    </>
                  ) : (
                    <text
                      x={p.x}
                      y={p.y + 3}
                      textAnchor="middle"
                      fill="var(--foreground)"
                      fontSize="8"
                      fontWeight="600"
                      fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                    >
                      {initials}
                    </text>
                  )}

                  {/* Publisher name with paint-order knockout */}
                  <text
                    x={labelX}
                    y={p.y - 2}
                    textAnchor={textAnchor}
                    fill="var(--foreground)"
                    fontSize="11.5"
                    fontWeight={isOrigin || isSelected ? '600' : '500'}
                    fontFamily="var(--font-satoshi), system-ui, sans-serif"
                    style={{
                      paintOrder: 'stroke',
                      stroke: 'var(--surface-elevated)',
                      strokeWidth: 4,
                      strokeLinejoin: 'round',
                    }}
                  >
                    {truncateText(n.outlet_name, 22)}
                  </text>

                  {/* Independent Corroborator teal +Δm pill vs standard lag sub-label */}
                  {isIndependent ? (
                    <g>
                      <rect
                        x={lagPillX}
                        y={p.y + 2}
                        width={lagPillW}
                        height="13.5"
                        rx="6.75"
                        fill="color-mix(in srgb, var(--verified-teal) 12%, var(--surface-elevated))"
                        stroke="var(--verified-teal)"
                        strokeOpacity="0.45"
                        strokeWidth="0.7"
                      />
                      <text
                        x={lagPillX + lagPillW / 2}
                        y={p.y + 11.4}
                        textAnchor="middle"
                        fill="var(--verified-teal)"
                        fontSize="8.8"
                        fontWeight="600"
                        fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {lagPillText}
                      </text>
                    </g>
                  ) : (
                    <text
                      x={labelX}
                      y={p.y + 10.5}
                      textAnchor={textAnchor}
                      fill={
                        isOrigin
                          ? 'var(--verified-teal)'
                          : isWireChild
                            ? 'var(--signal-amber)'
                            : 'var(--foreground-subtle)'
                      }
                      fontSize="9.5"
                      fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                      style={{
                        fontVariantNumeric: 'tabular-nums',
                        paintOrder: 'stroke',
                        stroke: 'var(--surface-elevated)',
                        strokeWidth: 4,
                        strokeLinejoin: 'round',
                      }}
                    >
                      {subLine}
                    </text>
                  )}
                </g>
              );
            }

            return null;
          })}
        </svg>
      </div>

      {/* Mobile < sm Indented Chronological Tree */}
      <div className="mt-4 border-y border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-3 sm:hidden">
        <ul className="space-y-2.5">
          {layout.externalOrigins.map((ext) => {
            const key = `ext:${ext.id}`;
            const active = selectedKey === key;
            return (
              <li key={key}>
                <button
                  type="button"
                  onClick={() => setSelectedKey((p) => (p === key ? null : key))}
                  className={`flex w-full items-center justify-between gap-2 rounded-[var(--radius-chip)] border border-dashed px-2.5 py-2 text-left text-[12px] ${
                    active
                      ? 'border-[var(--verified-teal)] bg-[var(--verified-teal)]/8'
                      : 'border-[var(--border-strong)] bg-[var(--surface)]'
                  }`}
                >
                  <span className="font-medium text-[var(--foreground)]">
                    External origin · {ext.name}
                  </span>
                  <span className="font-data text-[10px] text-[var(--foreground-subtle)]">
                    t&lt;0
                  </span>
                </button>
              </li>
            );
          })}

          {layout.placedList
            .filter((p) => p.kind === 'node' || p.kind === 'wire_pool')
            .map((p) => {
              if (p.kind === 'wire_pool' && p.pool) {
                const pool = p.pool;
                const isExpanded = Boolean(expandedPools[pool.id]);
                const lagRange =
                  pool.nodes.length === 1
                    ? formatLagShort(pool.minLagSeconds)
                    : `${formatLagShort(pool.minLagSeconds)}–${formatLagShort(pool.maxLagSeconds)}`;
                return (
                  <li
                    key={pool.id}
                    className="ml-4 border-l border-dashed border-[var(--signal-amber)] pl-3"
                  >
                    <button
                      type="button"
                      onClick={() => togglePool(pool.id)}
                      aria-expanded={isExpanded}
                      className="font-data flex w-full items-center justify-between gap-2 rounded-[var(--radius-chip)] border border-dashed border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.06] px-2.5 py-1.5 text-left text-[11px] text-[var(--foreground)]"
                    >
                      <span>
                        {pool.nodes.length} {pool.wireLabel}{' '}
                        {pool.nodes.length === 1 ? 'reprint' : 'reprints'} · {lagRange}
                      </span>
                      <span className="text-[10px] text-[var(--signal-amber)]">
                        {isExpanded ? 'Hide' : 'Expand'}
                      </span>
                    </button>

                    {isExpanded && (
                      <ul className="mt-2 space-y-1.5 border-l border-[var(--border)] pl-3">
                        {pool.nodes.map((child) => {
                          const cKey = `art:${child.article_id}`;
                          const active = selectedKey === cKey;
                          return (
                            <li key={cKey}>
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedKey((prev) =>
                                    prev === cKey ? null : cKey
                                  )
                                }
                                className={`flex w-full items-center justify-between gap-2 rounded-[var(--radius-chip)] border px-2 py-1.5 text-left ${
                                  active
                                    ? 'border-[var(--foreground)] bg-[var(--surface)]'
                                    : 'border-[var(--border)] bg-[var(--surface-elevated)]'
                                }`}
                              >
                                <span className="flex min-w-0 items-center gap-1.5">
                                  <SourceLogo
                                    domain={child.domain}
                                    name={child.outlet_name}
                                    size="xs"
                                  />
                                  <span className="truncate text-[12px] font-medium text-[var(--foreground)]">
                                    {child.outlet_name}
                                  </span>
                                </span>
                                <span className="font-data shrink-0 text-[10px] tabular-nums text-[var(--signal-amber)]">
                                  {formatLagShort(child.lag_seconds)} ·{' '}
                                  {Math.round(child.containment_score * 100)}%
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              }

              if (!p.node) return null;
              const n = p.node;
              const active = selectedKey === p.key;
              const isIndented = n.cascade_role === 'secondary_citation';
              const isOrigin =
                n.cascade_role === 'true_origin' ||
                n.cascade_role === 'primary_origin';
              const isIndependent =
                n.cascade_role === 'independent_corroborator';

              return (
                <li
                  key={p.key}
                  className={
                    isIndented
                      ? 'ml-4 border-l border-[var(--border-strong)] pl-3'
                      : ''
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedKey((prev) => (prev === p.key ? null : p.key))
                    }
                    className={`flex w-full items-start justify-between gap-2 rounded-[var(--radius-chip)] border px-2.5 py-2 text-left transition-colors duration-150 ${
                      active
                        ? 'border-[var(--foreground)] bg-[var(--surface)]'
                        : 'border-[var(--border)] bg-[var(--surface-elevated)]'
                    }`}
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <SourceLogo
                        domain={n.domain}
                        name={n.outlet_name}
                        size="sm"
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-[12.5px] font-medium text-[var(--foreground)]">
                          {n.outlet_name}
                        </p>
                        <p className="font-data text-[10px] text-[var(--foreground-subtle)]">
                          {isIndented
                            ? `Cited · ${shortCueLabel(n.evidence_cue, n.wire_credit)}`
                            : roleLabel(n.cascade_role)}
                          {highlightSharedOwners && n.parent_organization
                            ? ` · ${n.parent_organization}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`font-data shrink-0 text-[10.5px] tabular-nums ${
                        isOrigin || isIndependent
                          ? 'font-semibold text-[var(--verified-teal)]'
                          : 'text-[var(--foreground-subtle)]'
                      }`}
                    >
                      {formatLagShort(n.lag_seconds)}
                    </span>
                  </button>
                </li>
              );
            })}
        </ul>
      </div>

      {/* Flat Single-Elevation Pinned Inspector Strip */}
      {selectedPlaced ? (
        <div
          role="region"
          aria-label="Selected cascade node details"
          className="border-x border-b border-[var(--border)] bg-[var(--surface)]/65 px-4 py-3.5 sm:px-5"
        >
          {selectedPlaced.kind === 'external' && selectedPlaced.external ? (
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                    External scoop root
                  </span>
                  <span className="text-[var(--border-strong)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[14px] font-semibold text-[var(--foreground)]">
                    {selectedPlaced.external.name}
                  </span>
                  {selectedPlaced.external.domain && (
                    <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                      ({selectedPlaced.external.domain})
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[13px] text-[var(--foreground-muted)]">
                  Cited as an upstream external reporting origin by{' '}
                  <span className="font-data font-medium text-[var(--foreground)]">
                    {selectedPlaced.external.cited_by_article_ids.length}
                  </span>{' '}
                  monitored{' '}
                  {selectedPlaced.external.cited_by_article_ids.length === 1
                    ? 'article'
                    : 'articles'}{' '}
                  outside our active feed registry.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedKey(null)}
                className="font-data text-[11px] text-[var(--foreground-subtle)] underline underline-offset-2 hover:text-[var(--foreground)]"
              >
                Close (Esc)
              </button>
            </div>
          ) : selectedPlaced.node ? (
            (() => {
              const n = selectedPlaced.node;
              const parentNode =
                n.parent_article_id !== null
                  ? layout.nodeById.get(n.parent_article_id)
                  : undefined;
              return (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <SourceLogo
                        domain={n.domain}
                        name={n.outlet_name}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <Link
                            href={`/sources/${encodeURIComponent(n.domain)}`}
                            className="font-data text-[13px] font-semibold text-[var(--foreground)] transition-colors duration-150 hover:text-[var(--verified-teal)] hover:underline"
                          >
                            {n.outlet_name}
                          </Link>
                          <span className="font-data rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-muted)]">
                            {roleLabel(n.cascade_role)}
                          </span>
                          {n.parent_organization && (
                            <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                              Owner: {n.parent_organization}
                            </span>
                          )}
                        </div>
                        <p className="font-data mt-0.5 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                          {formatUtcFull(n.published_at)} ·{' '}
                          {n.lag_seconds === 0
                            ? 'Earliest in cluster (t=0)'
                            : `${formatLagShort(n.lag_seconds)} after origin`}
                        </p>
                      </div>
                    </div>

                    <div className="font-data flex items-center gap-3 text-[11px]">
                      <span className="hidden text-[var(--foreground-subtle)] sm:inline">
                        ← / → step
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedKey(null)}
                        className="text-[var(--foreground-subtle)] underline underline-offset-2 hover:text-[var(--foreground)]"
                      >
                        Clear (Esc)
                      </button>
                    </div>
                  </div>

                  <p className="font-display text-[17px] leading-snug text-[var(--foreground)]">
                    <a
                      href={n.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="headline-link transition-colors duration-150 hover:text-[var(--verified-teal)]"
                    >
                      {n.title}
                    </a>
                  </p>

                  <div className="font-data flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--border)] pt-2 text-[11px] tabular-nums text-[var(--foreground-muted)]">
                    <span>
                      Rationale:{' '}
                      <strong className="font-medium text-[var(--foreground)]">
                        {n.evidence_cue || 'independent_reporting'}
                      </strong>
                    </span>
                    {parentNode && (
                      <span>
                        Upstream:{' '}
                        <strong className="font-medium text-[var(--foreground)]">
                          {parentNode.outlet_name}
                        </strong>
                      </span>
                    )}
                    {n.wire_credit && (
                      <span>
                        Wire credit:{' '}
                        <strong className="font-medium text-[var(--signal-amber)]">
                          {n.wire_credit}
                        </strong>
                      </span>
                    )}
                    {n.containment_score > 0 && (
                      <span>
                        Shingle containment:{' '}
                        <strong className="font-medium text-[var(--foreground)]">
                          {Math.round(n.containment_score * 100)}%
                        </strong>
                      </span>
                    )}
                    <Link
                      href={`/sources/${encodeURIComponent(n.domain)}`}
                      className="ml-auto text-[var(--verified-teal)] hover:underline"
                    >
                      Source profile
                    </Link>
                  </div>
                </div>
              );
            })()
          ) : null}
        </div>
      ) : (
        <div className="font-data flex flex-wrap items-center justify-between gap-2 border-x border-b border-[var(--border)] bg-[var(--surface)]/40 px-4 py-2 text-[11px] text-[var(--foreground-subtle)]">
          <span>
            Select any publisher node to inspect its attribution cue, lag, and source
            link.
          </span>
          <span className="hidden sm:inline">Keyboard: ← / → step · Esc clear</span>
        </div>
      )}

      {/* Accessible tabular fallback */}
      <details className="group mt-3">
        <summary className="font-data inline-flex cursor-pointer list-none items-center gap-1.5 text-[11px] text-[var(--foreground-subtle)] transition-colors duration-150 hover:text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
          <svg
            width="11"
            height="11"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="shrink-0 transition-transform duration-150 ease-[var(--ease-out)] group-open:rotate-90 motion-reduce:transition-none"
          >
            <path d="M4.2 2.4 7.8 6l-3.6 3.6" />
          </svg>
          <span>Tabular cascade ledger ({layout.nodesSorted.length} articles)</span>
        </summary>
        <div className="mt-2.5 overflow-x-auto border-t border-[var(--border)] pt-2">
          <table className="font-data w-full border-collapse text-left text-[11px] tabular-nums">
            <thead>
              <tr className="border-b border-[var(--border-strong)] text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                <th className="py-1.5 pr-3 font-semibold">Lag</th>
                <th className="py-1.5 pr-3 font-semibold">Publisher</th>
                <th className="py-1.5 pr-3 font-semibold">Role</th>
                <th className="py-1.5 pr-3 font-semibold">Upstream / Cue</th>
                <th className="py-1.5 text-right font-semibold">Overlap</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)] text-[var(--foreground-muted)]">
              {layout.nodesSorted.map((n) => {
                const parent =
                  n.parent_article_id !== null
                    ? layout.nodeById.get(n.parent_article_id)
                    : undefined;
                return (
                  <tr key={`row-${n.article_id}`}>
                    <td className="py-1.5 pr-3 whitespace-nowrap text-[var(--foreground)]">
                      {formatLagShort(n.lag_seconds)}
                    </td>
                    <td className="py-1.5 pr-3">
                      <a
                        href={n.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-[var(--foreground)] hover:text-[var(--verified-teal)] hover:underline"
                      >
                        {n.outlet_name}
                      </a>
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {roleLabel(n.cascade_role)}
                    </td>
                    <td className="py-1.5 pr-3">
                      {parent ? `from ${parent.outlet_name} · ` : ''}
                      {n.evidence_cue || '—'}
                    </td>
                    <td className="py-1.5 text-right">
                      {n.containment_score > 0
                        ? `${Math.round(n.containment_score * 100)}%`
                        : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

export default CascadeLineageGraph;
