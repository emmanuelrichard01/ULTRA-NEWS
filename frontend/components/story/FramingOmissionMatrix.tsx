"use client";

import Link from 'next/link';
import { useId, useMemo, useRef, useState } from 'react';

import { useEvidenceLens } from '@/components/EvidenceLensProvider';
import { GlassSlidingLens } from '@/components/LiquidGlass';
import SourceLogo from '@/components/SourceLogo';
import {
  bareWord,
  distinctiveWords,
  framingsByOutlet,
  isDistinctive,
  marksFor,
  tokenize,
} from '@/lib/framing';
import type {
  FramingCellStatus,
  FramingDeskInfo,
  FramingEntityRow,
  FramingOmissionMatrixData,
  NewsroomComparison,
  StoryArticle,
} from '@/lib/types';

/**
 * FramingOmissionMatrix — unified cross-newsroom framing, omission, regional
 * divergence, and headline vocabulary instrument.
 *
 * Replaces stacked duplicate NewsroomComparison + FramingMatrix sections with
 * a single broadsheet surface behind three peer tabs:
 *   1. Omission & emphasis (entity/fact matrix with colorblind-safe geometric
 *      SVG glyphs, pinned verbatim snippet comparison on row click, numeric
 *      discrepancy & hedging-spread hairline callouts, AND explicit rendering
 *      of agreed_facts, differing_details, primary_alignment, and unknowns)
 *   2. Regional split (cross-region JSD divergence + local vs global wire view)
 *   3. Headline vocabulary (interactive Keyword Lens word-diff)
 */

export interface FramingOmissionMatrixProps {
  matrix?: FramingOmissionMatrixData | null;
  comparison?: NewsroomComparison | null;
  articles?: StoryArticle[];
}

type MatrixTab = 'omission' | 'regional' | 'vocabulary';

const REGION_LABELS: Record<string, string> = {
  africa: 'Africa',
  nigeria: 'Africa',
  'west-africa': 'Africa',
  americas: 'Americas',
  'north-america': 'Americas',
  'south-america': 'Americas',
  us: 'Americas',
  usa: 'Americas',
  europe: 'Europe',
  uk: 'Europe',
  eu: 'Europe',
  'middle-east': 'Middle East',
  mena: 'Middle East',
  asia: 'Asia',
  'asia-pacific': 'Asia',
  india: 'Asia',
  oceania: 'Oceania',
  australia: 'Oceania',
  global: 'Global wire',
};

function formatRegion(raw?: string | null): string {
  const key = (raw || '').trim().toLowerCase().replace(/\s+/g, '-');
  if (!key) return 'Global wire';
  return (
    REGION_LABELS[key] ??
    key
      .split('-')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ')
  );
}

function CellStatusGlyph({
  status,
  clipPrefix,
}: {
  status: FramingCellStatus;
  clipPrefix: string;
}) {
  switch (status) {
    case 'foregrounded':
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          aria-hidden="true"
          className="inline-block shrink-0"
        >
          <circle cx="7" cy="7" r="4.8" fill="var(--verified-teal)" />
        </svg>
      );
    case 'mentioned':
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          aria-hidden="true"
          className="inline-block shrink-0"
        >
          <defs>
            <clipPath id={`${clipPrefix}-half`}>
              <rect x="0" y="0" width="7" height="14" />
            </clipPath>
          </defs>
          <circle
            cx="7"
            cy="7"
            r="4.5"
            fill="none"
            stroke="var(--foreground-muted)"
            strokeWidth="1.2"
          />
          <circle
            cx="7"
            cy="7"
            r="4.5"
            fill="var(--foreground-muted)"
            clipPath={`url(#${clipPrefix}-half)`}
          />
        </svg>
      );
    case 'hedged':
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          aria-hidden="true"
          className="inline-block shrink-0"
        >
          <polygon
            points="7,2 12.2,11.2 1.8,11.2"
            stroke="var(--signal-amber)"
            strokeWidth="1.25"
            fill="color-mix(in srgb, var(--signal-amber) 18%, transparent)"
          />
        </svg>
      );
    case 'not_comparable':
      return (
        <span
          className="font-data text-[10px] tracking-tight text-[var(--foreground-subtle)]"
          title="Paywalled or excerpt-only feed — not comparable on deep-body entities"
        >
          n/a
        </span>
      );
    case 'omitted':
    default:
      return (
        <svg
          width="14"
          height="14"
          viewBox="0 0 14 14"
          aria-hidden="true"
          className="inline-block shrink-0"
        >
          <line
            x1="3"
            y1="7"
            x2="11"
            y2="7"
            stroke="var(--border-strong)"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

function statusHumanLabel(status: FramingCellStatus): string {
  switch (status) {
    case 'foregrounded':
      return 'Foregrounded';
    case 'mentioned':
      return 'Mentioned';
    case 'hedged':
      return 'Hedged / attributed';
    case 'not_comparable':
      return 'Not comparable (excerpt-only)';
    case 'omitted':
    default:
      return 'Omitted';
  }
}

function plainJsdLabel(jsd: number): string {
  if (jsd < 0.15) return 'Close alignment';
  if (jsd < 0.3) return 'Moderate framing shift';
  return 'Wide framing split';
}

function plainToneLabel(hedging: number): string {
  if (hedging <= -0.25) return 'Direct';
  if (hedging >= 0.25) return 'Cautious';
  return 'Balanced';
}

export function FramingOmissionMatrix({
  matrix,
  comparison,
  articles = [],
}: FramingOmissionMatrixProps) {
  const uid = useId().replace(/:/g, '');
  const { isMath } = useEvidenceLens();
  const tablistRef = useRef<HTMLDivElement>(null);

  const [activeTab, setActiveTab] = useState<MatrixTab>('omission');
  const [pinnedEntity, setPinnedEntity] = useState<string | null>(null);
  const [activeWord, setActiveWord] = useState<string | null>(null);
  const [showAllHeadlines, setShowAllHeadlines] = useState(false);

  // Build visible desks (max 8 independent desks)
  const desks: FramingDeskInfo[] = useMemo(
    () => (matrix?.desks ?? []).slice(0, 8),
    [matrix?.desks]
  );

  const entities: FramingEntityRow[] = useMemo(
    () => matrix?.entities ?? [],
    [matrix?.entities]
  );

  const selectiveOmissions = useMemo(
    () => entities.filter((e) => e.omission_flagged),
    [entities]
  );
  const sharedBaseline = useMemo(
    () => entities.filter((e) => !e.omission_flagged),
    [entities]
  );

  const numericDiscrepancies = useMemo(
    () => matrix?.numeric_discrepancies ?? [],
    [matrix?.numeric_discrepancies]
  );

  const regionalSplits = useMemo(
    () => matrix?.regional_divergence ?? [],
    [matrix?.regional_divergence]
  );

  // Hedging spread telemetry across desks: hedging_index ∈ [-1, 1]
  // where negative = assertive/direct and positive = hedged/qualified
  const hedgingSpread = useMemo(() => {
    if (desks.length < 2) return null;
    const valid = desks.filter((d) => Number.isFinite(d.hedging_index));
    if (valid.length < 2) return null;
    const sorted = [...valid].sort((a, b) => a.hedging_index - b.hedging_index);
    const low = sorted[0];
    const high = sorted[sorted.length - 1];
    const spread = high.hedging_index - low.hedging_index;
    if (spread < 0.08 && Math.abs(high.hedging_index) < 0.08 && Math.abs(low.hedging_index) < 0.08) {
      return null;
    }
    return { low, high, spread, sorted };
  }, [desks]);

  // Headline vocabulary entries (prefers articles[], falls back to comparison.newsrooms)
  const vocabEntries = useMemo(() => {
    if (articles.length > 0) {
      return framingsByOutlet(
        articles.map((a) => ({
          source: a.source.name,
          title: a.title,
          publishedAt: a.published_date,
          domain: a.source.publisher ?? null,
          region: a.source.region ?? null,
          url: a.url,
        }))
      );
    }
    if (comparison && comparison.newsrooms.length > 0) {
      return framingsByOutlet(
        comparison.newsrooms.map((n) => ({
          source: n.outlet,
          title: n.headline,
          publishedAt: n.published_at,
          domain: n.publisher_domain,
          region: n.region,
          url: n.url,
        }))
      );
    }
    return [];
  }, [articles, comparison]);

  const distinctive = useMemo(
    () => distinctiveWords(vocabEntries),
    [vocabEntries]
  );

  const topTerms = useMemo(() => {
    const terms: { word: string; outlet: string }[] = [];
    const seen = new Set<string>();
    for (const entry of vocabEntries) {
      const m = marksFor(entry.title, distinctive, 2);
      for (const w of m) {
        if (!seen.has(w)) {
          seen.add(w);
          terms.push({ word: w, outlet: entry.source });
        }
      }
    }
    return terms.sort((a, b) => b.word.length - a.word.length).slice(0, 8);
  }, [vocabEntries, distinctive]);

  // Group desks/outlets by region for Tab 2
  const desksByRegion = useMemo(() => {
    const groups = new Map<
      string,
      {
        regionLabel: string;
        items: {
          domain: string;
          outlet: string;
          headline?: string;
          url?: string;
          emphasis?: string;
          hedging?: number;
          jsd?: number;
          isSyndicated?: boolean;
        }[];
      }
    >();

    const add = (
      rawRegion: string | null | undefined,
      item: {
        domain: string;
        outlet: string;
        headline?: string;
        url?: string;
        emphasis?: string;
        hedging?: number;
        jsd?: number;
        isSyndicated?: boolean;
      }
    ) => {
      const regionLabel = formatRegion(rawRegion);
      const existing = groups.get(regionLabel);
      if (existing) {
        if (!existing.items.some((x) => x.domain === item.domain)) {
          existing.items.push(item);
        }
      } else {
        groups.set(regionLabel, { regionLabel, items: [item] });
      }
    };

    const newsroomMap = new Map(
      (comparison?.newsrooms ?? []).map((n) => [n.publisher_domain.toLowerCase(), n])
    );

    if (desks.length > 0) {
      for (const d of desks) {
        const nr = newsroomMap.get(d.domain.toLowerCase());
        add(d.region || nr?.region, {
          domain: d.domain,
          outlet: d.outlet_name,
          headline: nr?.headline,
          url: nr?.url,
          emphasis: nr?.editorial_emphasis,
          hedging: d.hedging_index,
          jsd: d.jsd_from_mean,
          isSyndicated: nr?.is_syndicated,
        });
      }
    } else if (comparison && comparison.newsrooms.length > 0) {
      for (const n of comparison.newsrooms) {
        add(n.region, {
          domain: n.publisher_domain,
          outlet: n.outlet,
          headline: n.headline,
          url: n.url,
          emphasis: n.editorial_emphasis,
          isSyndicated: n.is_syndicated,
        });
      }
    } else {
      for (const e of vocabEntries) {
        add(e.region, {
          domain: e.domain || e.source,
          outlet: e.source,
          headline: e.title,
          url: e.url,
        });
      }
    }

    return [...groups.values()].sort((a, b) => {
      // Put regional local desks before Global wire
      if (a.regionLabel === 'Global wire' && b.regionLabel !== 'Global wire') return 1;
      if (b.regionLabel === 'Global wire' && a.regionLabel !== 'Global wire') return -1;
      return b.items.length - a.items.length;
    });
  }, [desks, comparison, vocabEntries]);

  const hasComparisonContent = Boolean(
    comparison &&
      (comparison.agreed_facts.length > 0 ||
        comparison.differing_details.length > 0 ||
        Boolean(comparison.primary_alignment?.trim()) ||
        comparison.primary_sources.length > 0 ||
        comparison.unknowns.length > 0 ||
        comparison.newsrooms.length >= 2)
  );
  const hasMatrixContent = desks.length >= 2 && entities.length > 0;
  const hasVocabContent = vocabEntries.length >= 2;

  if (!hasMatrixContent && !hasComparisonContent && !hasVocabContent) {
    return null;
  }

  const pinnedRow = pinnedEntity
    ? entities.find((e) => e.entity === pinnedEntity) ?? null
    : null;

  const hasExcerptOnlyDesks =
    matrix?.comparison_scope === 'headline_and_lead' ||
    matrix?.comparison_scope === 'mixed' ||
    desks.some((d) => d.scope === 'headline_and_lead');

  const toggleWord = (w: string) => {
    const normalized = bareWord(w);
    if (!normalized) return;
    setActiveWord((prev) => (prev === normalized ? null : normalized));
    setShowAllHeadlines(true);
  };

  const visibleVocab =
    showAllHeadlines || activeWord ? vocabEntries : vocabEntries.slice(0, 6);
  const matchedVocabOutlets = activeWord
    ? vocabEntries.filter((entry) =>
        tokenize(entry.title).some((t) => bareWord(t) === activeWord)
      )
    : [];

  const agreedFacts = comparison?.agreed_facts ?? [];
  const differingDetails = comparison?.differing_details ?? [];
  const primaryAlignment = (comparison?.primary_alignment || '').trim();
  const primarySources = comparison?.primary_sources ?? [];
  const unknowns = comparison?.unknowns ?? [];

  const deskCountLabel =
    desks.length > 0
      ? `${desks.length} independent ${desks.length === 1 ? 'desk' : 'desks'}`
      : comparison
        ? `${comparison.syndication_summary.independent_reporting_origins} reporting ${
            comparison.syndication_summary.independent_reporting_origins === 1
              ? 'origin'
              : 'origins'
          }`
        : `${vocabEntries.length} outlets`;

  return (
    <section
      id="framing"
      aria-labelledby="framing-matrix-heading"
      className="scroll-mt-[calc(var(--header-h)+7.5rem)] border-t border-[var(--border)] pt-7 pb-2"
    >
      {/* Header row — zero eyebrow kicker above H2 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2
            id="framing-matrix-heading"
            className="text-display-lg font-display text-[var(--foreground)]"
          >
            Framing, omissions &amp; newsroom split
          </h2>
          <span className="font-data text-[11.5px] tabular-nums text-[var(--foreground-subtle)]">
            {deskCountLabel}
            {matrix && Number.isFinite(matrix.cluster_jsd_mean) && matrix.cluster_jsd_mean > 0
              ? isMath
                ? ` · JSD ${matrix.cluster_jsd_mean.toFixed(2)}`
                : ` · ${plainJsdLabel(matrix.cluster_jsd_mean)}`
              : ''}
          </span>
        </div>

        {/* 3-tab peer switcher with GlassSlidingLens (instant content swap) */}
        <div
          ref={tablistRef}
          role="tablist"
          aria-label="Framing analysis views"
          className="glass-track inline-flex max-w-full overflow-x-auto rounded-[var(--radius-pill)] p-0.5 pb-scrollbar"
        >
          <GlassSlidingLens
            containerRef={tablistRef}
            activeKey={activeTab}
            selector='[aria-selected="true"]'
            variant="pill"
          />
          {(
            [
              { id: 'omission', label: 'Omission & emphasis' },
              { id: 'regional', label: 'Regional split' },
              { id: 'vocabulary', label: 'Headline vocabulary' },
            ] as const
          ).map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`tab-${uid}-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`panel-${uid}-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`font-data relative z-[1] whitespace-nowrap rounded-[var(--radius-pill)] px-3 py-1 text-[11px] transition-colors duration-150 ${
                  selected
                    ? 'font-medium text-[var(--inverse-foreground)]'
                    : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <p className="mt-1.5 max-w-[68ch] text-[14.5px] leading-[1.6] text-[var(--foreground-muted)]">
        Corpus-comparative comparison of what independent newsrooms foregrounded,
        hedged, or omitted — separating editorial emphasis from factual
        contradiction without opaque left/right labels.
      </p>

      {/* ====================================================================
          TAB 1: OMISSION & EMPHASIS
         ==================================================================== */}
      {activeTab === 'omission' && (
        <div
          id={`panel-${uid}-omission`}
          role="tabpanel"
          aria-labelledby={`tab-${uid}-omission`}
          className="mt-5 space-y-6"
        >
          {/* Explicit Primary Alignment & Primary Sources (fixes dropped NewsroomComparison prop) */}
          {(primaryAlignment || primarySources.length > 0) && (
            <div className="border-l-2 border-[var(--verified-teal)] bg-[var(--verified-teal)]/[0.05] py-3 pl-4 pr-3">
              <div className="font-data text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--verified-teal)]">
                Primary &amp; official source alignment
              </div>
              {primaryAlignment && (
                <p className="mt-1 text-[13.5px] leading-[1.58] text-[var(--foreground)]">
                  {primaryAlignment}
                </p>
              )}
              {primarySources.length > 0 && (
                <ul className="mt-2.5 space-y-1.5 border-t border-[var(--border)] pt-2">
                  {primarySources.map((src) => (
                    <li
                      key={src.publisher_domain}
                      className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[12.5px]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <SourceLogo
                          domain={src.publisher_domain}
                          name={src.outlet}
                          size="xs"
                        />
                        <span className="font-data font-semibold text-[var(--foreground)]">
                          {src.outlet}
                        </span>
                      </span>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="headline-link text-[var(--foreground-muted)] hover:text-[var(--verified-teal)]"
                      >
                        {src.headline}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Hairline Callouts: Numeric Discrepancies & Hedging Spread */}
          {(numericDiscrepancies.length > 0 || hedgingSpread) && (
            <div className="space-y-3">
              {numericDiscrepancies.length > 0 && (
                <div className="border-l-2 border-[var(--wire-red)] bg-[var(--wire-red)]/[0.05] py-3 pl-4 pr-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--wire-red)]">
                      Numeric discrepancies ({numericDiscrepancies.length})
                    </span>
                    <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                      Unit-normalized figure spread across desks
                    </span>
                  </div>
                  <ul className="mt-2 divide-y divide-[var(--border)]">
                    {numericDiscrepancies.map((disc, idx) => (
                      <li key={`${disc.anchor}-${disc.unit_class}-${idx}`} className="py-2 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-[13px] font-medium text-[var(--foreground)]">
                            {disc.anchor}{' '}
                            <span className="font-data text-[10.5px] font-normal text-[var(--foreground-subtle)]">
                              ({disc.unit_class.replace(/_/g, ' ')})
                            </span>
                          </span>
                          <span className="font-data text-[10.5px] font-semibold tabular-nums text-[var(--wire-red)]">
                            {Math.round(disc.relative_spread * 100)}% spread
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-2">
                          {disc.values.map((val, vi) => (
                            <span
                              key={`${val.domain}-${vi}`}
                              title={val.snippet || undefined}
                              className="font-data inline-flex items-center gap-1.5 border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--foreground)]"
                            >
                              <SourceLogo
                                domain={val.domain}
                                name={val.outlet_name}
                                size="xs"
                              />
                              <span className="text-[var(--foreground-muted)]">
                                {val.outlet_name}:
                              </span>
                              <strong className="font-semibold text-[var(--foreground)]">
                                {val.raw}
                              </strong>
                            </span>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {hedgingSpread && (() => {
                const fmtSigned = (v: number) =>
                  `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
                const toPct = (v: number) =>
                  Math.max(0, Math.min(100, ((v + 1) / 2) * 100));
                const lowPct = toPct(hedgingSpread.low.hedging_index);
                const highPct = toPct(hedgingSpread.high.hedging_index);
                return (
                  <div className="border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.06] py-2.5 pl-4 pr-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--signal-amber)] tabular-nums">
                        {isMath
                          ? `Hedging spread · Δ ${hedgingSpread.spread.toFixed(2)}`
                          : 'Tone spread across desks'}
                      </span>
                      <span className="font-data text-[11px] tabular-nums text-[var(--foreground-muted)]">
                        Most direct:{' '}
                        <strong className="text-[var(--foreground)]">
                          {hedgingSpread.low.outlet_name}
                        </strong>
                        {isMath ? ` (${fmtSigned(hedgingSpread.low.hedging_index)})` : ''}
                        {' · '}
                        {isMath ? 'Most hedged' : 'Most cautious'}:{' '}
                        <strong className="text-[var(--foreground)]">
                          {hedgingSpread.high.outlet_name}
                        </strong>
                        {isMath ? ` (${fmtSigned(hedgingSpread.high.hedging_index)})` : ''}
                      </span>
                    </div>

                    {/* Dimensional [-1.0 .. 0.0 .. +1.0] range bar */}
                    <svg
                      width="100%"
                      height="24"
                      role="img"
                      aria-label={`Reporting tone range from ${hedgingSpread.low.outlet_name} (most direct) to ${hedgingSpread.high.outlet_name} (most cautious).`}
                      className="mt-2 block w-full overflow-visible"
                    >
                      <line
                        x1="0%"
                        y1="8"
                        x2="100%"
                        y2="8"
                        stroke="var(--border-strong)"
                        strokeWidth="0.7"
                      />
                      <line
                        x1="50%"
                        y1="3"
                        x2="50%"
                        y2="13"
                        stroke="var(--border-strong)"
                        strokeWidth="0.7"
                      />
                      <line
                        x1={`${lowPct}%`}
                        y1="8"
                        x2={`${highPct}%`}
                        y2="8"
                        stroke="var(--signal-amber)"
                        strokeWidth="2.4"
                      />
                      <circle
                        cx={`${lowPct}%`}
                        cy="8"
                        r="3"
                        fill="var(--verified-teal)"
                      />
                      <circle
                        cx={`${highPct}%`}
                        cy="8"
                        r="3"
                        fill="var(--signal-amber)"
                      />
                      <text
                        x="0%"
                        y="22"
                        textAnchor="start"
                        fill="var(--foreground-subtle)"
                        fontSize="9"
                        fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                      >
                        {isMath ? '-1.0 assertive' : 'Direct'}
                      </text>
                      <text
                        x="50%"
                        y="22"
                        textAnchor="middle"
                        fill="var(--foreground-subtle)"
                        fontSize="9"
                        fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                      >
                        {isMath ? '0.0 neutral' : 'Balanced'}
                      </text>
                      <text
                        x="100%"
                        y="22"
                        textAnchor="end"
                        fill="var(--foreground-subtle)"
                        fontSize="9"
                        fontFamily="var(--font-ibm-plex-mono), ui-monospace, monospace"
                      >
                        {isMath ? '+1.0 hedged' : 'Cautious'}
                      </text>
                    </svg>

                    <p className="mt-1 text-[12px] leading-snug text-[var(--foreground-muted)]">
                      {isMath
                        ? 'Index (H − A) / (H + A + 1) measures how often each desk qualifies claims (“allegedly”, “officials say”) versus stating them directly.'
                        : 'Shows how often each newsroom uses cautious phrasing (“allegedly”, “officials say”) versus stating facts directly.'}
                    </p>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Colorblind-safe Omission & Emphasis Grid */}
          {hasMatrixContent ? (
            <div>
              {/* Geometric SVG Legend + Scope Attestation */}
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="font-data flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-[var(--foreground-muted)]">
                  {(
                    [
                      ['foregrounded', 'Foregrounded'],
                      ['mentioned', 'Mentioned'],
                      ['hedged', 'Hedged'],
                      ['omitted', 'Omitted'],
                      ['not_comparable', 'Excerpt-only (n/a)'],
                    ] as const
                  ).map(([st, lbl]) => (
                    <span key={st} className="inline-flex items-center gap-1.5">
                      <CellStatusGlyph status={st} clipPrefix={`${uid}-leg-${st}`} />
                      <span>{lbl}</span>
                    </span>
                  ))}
                </div>
                <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                  Click any row to compare verbatim snippets
                </span>
              </div>

              {hasExcerptOnlyDesks && (
                <p className="font-data mb-2.5 text-[11px] text-[var(--foreground-subtle)]">
                  Paywalled or headline/excerpt-only desks are marked{' '}
                  <strong className="font-semibold text-[var(--foreground-muted)]">
                    n/a
                  </strong>{' '}
                  on deep-body-only entities so they are never falsely flagged for
                  omission.
                </p>
              )}

              <div className="overflow-x-auto border border-[var(--border)] bg-[var(--surface-elevated)]">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[var(--border-strong)] bg-[var(--surface)]/55">
                      <th
                        scope="col"
                        className="font-data sticky left-0 z-[1] min-w-[11rem] bg-[var(--surface)] px-3 py-2.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--foreground-subtle)]"
                      >
                        Entity / Fact
                      </th>
                      {desks.map((desk) => (
                        <th
                          key={desk.domain}
                          scope="col"
                          className="min-w-[5.25rem] px-2 py-2.5 text-center align-bottom"
                        >
                          <div className="flex flex-col items-center gap-1">
                            <SourceLogo
                              domain={desk.domain}
                              name={desk.outlet_name}
                              size="sm"
                            />
                            <Link
                              href={`/sources/${encodeURIComponent(desk.domain)}`}
                              className="font-data max-w-[6.2rem] truncate text-[10.5px] font-semibold text-[var(--foreground)] transition-colors duration-150 hover:text-[var(--verified-teal)] hover:underline"
                              title={desk.outlet_name}
                            >
                              {desk.outlet_name}
                            </Link>
                            <span className="font-data text-[9px] text-[var(--foreground-subtle)]">
                              {formatRegion(desk.region)}
                              {desk.scope === 'headline_and_lead' ? ' · lead' : ''}
                            </span>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {[
                      {
                        groupTitle: 'Selective omissions & asymmetric emphasis',
                        rows: selectiveOmissions,
                      },
                      {
                        groupTitle: 'Shared baseline coverage',
                        rows: sharedBaseline,
                      },
                    ]
                      .filter((g) => g.rows.length > 0)
                      .map((grp) => (
                        <MatrixRowGroup
                          key={grp.groupTitle}
                          title={grp.groupTitle}
                          rows={grp.rows}
                          desks={desks}
                          pinnedEntity={pinnedEntity}
                          onToggleEntity={(entity) =>
                            setPinnedEntity((prev) =>
                              prev === entity ? null : entity
                            )
                          }
                          uid={uid}
                        />
                      ))}
                  </tbody>
                </table>
              </div>

              {/* Flat Single-Elevation Pinned Verbatim Snippet Inspector */}
              {pinnedRow && (
                <div
                  role="region"
                  aria-label={`Verbatim coverage snippets for ${pinnedRow.entity}`}
                  className="border-x border-b border-[var(--border)] bg-[var(--surface)]/65 px-4 py-4 sm:px-5"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                    <div>
                      <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                        Verbatim snippet comparison
                      </span>
                      <p className="font-display mt-0.5 text-[19px] leading-snug text-[var(--foreground)]">
                        {pinnedRow.entity}
                      </p>
                    </div>
                    <div className="font-data flex items-center gap-3 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                      <span>
                        Present in {pinnedRow.desk_count}/{desks.length} desks
                      </span>
                      <button
                        type="button"
                        onClick={() => setPinnedEntity(null)}
                        className="text-[var(--foreground-muted)] underline underline-offset-2 hover:text-[var(--foreground)]"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    {/* Desks covering / hedging */}
                    <div className="space-y-2.5">
                      <p className="font-data text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--verified-teal)]">
                        Foregrounded, mentioned &amp; hedged
                      </p>
                      <ul className="divide-y divide-[var(--border)]">
                        {desks
                          .map((d) => ({ desk: d, cell: pinnedRow.cells[d.domain] }))
                          .filter(
                            ({ cell }) =>
                              cell &&
                              cell.status !== 'omitted' &&
                              cell.status !== 'not_comparable'
                          )
                          .map(({ desk, cell }) => (
                            <li key={desk.domain} className="py-2 first:pt-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1.5">
                                  <CellStatusGlyph
                                    status={cell.status}
                                    clipPrefix={`${uid}-pin-${desk.domain}`}
                                  />
                                  <SourceLogo
                                    domain={desk.domain}
                                    name={desk.outlet_name}
                                    size="xs"
                                  />
                                  <span className="font-data text-[11.5px] font-semibold text-[var(--foreground)]">
                                    {desk.outlet_name}
                                  </span>
                                </span>
                                <span className="font-data text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                                  {statusHumanLabel(cell.status)}
                                  {cell.salience > 0
                                    ? ` · ${Math.round(cell.salience * 100)}% salience`
                                    : ''}
                                </span>
                              </div>
                              {cell.snippet ? (
                                <blockquote className="mt-1 border-l border-[var(--border-strong)] pl-2.5 text-[12.5px] leading-[1.52] text-[var(--foreground-muted)]">
                                  &ldquo;{cell.snippet}&rdquo;
                                </blockquote>
                              ) : (
                                <p className="font-data mt-1 text-[11px] text-[var(--foreground-subtle)]">
                                  Matched in headline/lead index without extended snippet.
                                </p>
                              )}
                            </li>
                          ))}
                      </ul>
                    </div>

                    {/* Desks omitting or not comparable */}
                    <div className="space-y-2.5 md:border-l md:border-[var(--border)] md:pl-4">
                      <p className="font-data text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                        Omitted or not comparable
                      </p>
                      {(() => {
                        const omitted = desks.filter(
                          (d) =>
                            !pinnedRow.cells[d.domain] ||
                            pinnedRow.cells[d.domain].status === 'omitted'
                        );
                        const naDesks = desks.filter(
                          (d) =>
                            pinnedRow.cells[d.domain]?.status === 'not_comparable'
                        );
                        if (omitted.length === 0 && naDesks.length === 0) {
                          return (
                            <p className="text-[12.5px] text-[var(--foreground-muted)]">
                              Every compared desk included this entity.
                            </p>
                          );
                        }
                        return (
                          <div className="space-y-3">
                            {omitted.length > 0 && (
                              <div>
                                <p className="font-data mb-1.5 text-[10.5px] text-[var(--foreground-muted)]">
                                  Absent from comparable text ({omitted.length})
                                </p>
                                <div className="flex flex-wrap gap-1.5">
                                  {omitted.map((d) => (
                                    <span
                                      key={d.domain}
                                      className="font-data inline-flex items-center gap-1.5 border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[11px] text-[var(--foreground-muted)]"
                                    >
                                      <SourceLogo
                                        domain={d.domain}
                                        name={d.outlet_name}
                                        size="xs"
                                      />
                                      {d.outlet_name}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                            {naDesks.length > 0 && (
                              <div>
                                <p className="font-data mb-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                                  Excerpt / paywall only — not comparable (
                                  {naDesks.length})
                                </p>
                                <div className="flex flex-wrap gap-1.5">
                                  {naDesks.map((d) => (
                                    <span
                                      key={d.domain}
                                      className="font-data inline-flex items-center gap-1.5 border border-dashed border-[var(--border-strong)] px-2 py-1 text-[11px] text-[var(--foreground-subtle)]"
                                    >
                                      <SourceLogo
                                        domain={d.domain}
                                        name={d.outlet_name}
                                        size="xs"
                                      />
                                      {d.outlet_name}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            comparison &&
            comparison.newsrooms.length > 0 && (
              /* Fallback desk emphasis ledger when full framing_matrix isn't computed yet */
              <div className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {comparison.newsrooms.slice(0, 8).map((n) => (
                  <div
                    key={n.publisher_domain}
                    className="grid gap-2 py-3.5 sm:grid-cols-[12.5rem_1fr] sm:gap-5"
                  >
                    <div className="flex items-start gap-2">
                      <SourceLogo
                        domain={n.publisher_domain}
                        name={n.outlet}
                        size="sm"
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <Link
                          href={`/sources/${encodeURIComponent(n.publisher_domain)}`}
                          className="font-data block truncate text-[12px] font-semibold text-[var(--foreground)] hover:text-[var(--verified-teal)] hover:underline"
                        >
                          {n.outlet}
                        </Link>
                        <span className="font-data text-[10px] text-[var(--foreground-subtle)]">
                          {formatRegion(n.region)} ·{' '}
                          {n.is_syndicated
                            ? `Wire${n.wire_credit ? ` (${n.wire_credit})` : ''}`
                            : 'Original'}
                        </span>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <a
                        href={n.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-display headline-link text-[16.5px] leading-snug text-[var(--foreground)] hover:text-[var(--verified-teal)]"
                      >
                        {n.headline}
                      </a>
                      {n.editorial_emphasis &&
                        n.editorial_emphasis !== n.headline && (
                          <p className="mt-1 text-[13px] leading-[1.55] text-[var(--foreground-muted)]">
                            {n.editorial_emphasis}
                          </p>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}

          {/* Explicitly rendered Agreed Facts, Differing Details, and Unknowns
              (fixes the dropped-props bug from old NewsroomComparison!) */}
          {(agreedFacts.length > 0 || differingDetails.length > 0) && (
            <div className="grid gap-6 border-t border-[var(--border)] pt-5 md:grid-cols-2 md:gap-0 md:divide-x md:divide-[var(--border)]">
              {/* Agreed Facts */}
              <div className="md:pr-6">
                <div className="font-data mb-2.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--verified-teal)]">
                  <span>Agreed facts ({agreedFacts.length})</span>
                  <span className="font-normal normal-case tracking-normal text-[var(--foreground-subtle)]">
                    Cross-desk baseline
                  </span>
                </div>
                {agreedFacts.length > 0 ? (
                  <ul className="divide-y divide-[var(--border)]">
                    {agreedFacts.map((item, idx) => (
                      <li key={idx} className="py-2.5 first:pt-0">
                        <p className="text-[13.5px] leading-[1.55] text-[var(--foreground)]">
                          {item.fact}
                        </p>
                        <p className="font-data mt-1 text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                          {item.outlet_count}{' '}
                          {item.outlet_count === 1 ? 'desk' : 'desks'}
                          {item.sources.length > 0
                            ? ` · ${item.sources.slice(0, 5).join(', ')}${
                                item.sources.length > 5
                                  ? ` +${item.sources.length - 5}`
                                  : ''
                              }`
                            : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13px] text-[var(--foreground-subtle)]">
                    No multi-desk shared facts extracted yet.
                  </p>
                )}
              </div>

              {/* Differing Details */}
              <div className="md:pl-6">
                <div className="font-data mb-2.5 flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--signal-amber)]">
                  <span>Differing details ({differingDetails.length})</span>
                  <span className="font-normal normal-case tracking-normal text-[var(--foreground-subtle)]">
                    Angle &amp; scope divergence
                  </span>
                </div>
                {differingDetails.length > 0 ? (
                  <ul className="divide-y divide-[var(--border)]">
                    {differingDetails.map((item, idx) => (
                      <li key={idx} className="py-2.5 first:pt-0">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-[13.5px] font-medium leading-[1.5] text-[var(--foreground)]">
                            {item.detail}
                          </span>
                          {item.kind && (
                            <span className="font-data rounded-[var(--radius-chip)] border border-[var(--border-strong)] px-1.5 py-0.5 text-[9.5px] uppercase tracking-[0.05em] text-[var(--foreground-subtle)]">
                              {item.kind.replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>
                        {item.note && (
                          <p className="mt-1 text-[12.5px] leading-[1.52] text-[var(--foreground-muted)]">
                            {item.note}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13px] text-[var(--foreground-subtle)]">
                    No material framing divergences flagged between current desks.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Explicit Open Unknowns */}
          {unknowns.length > 0 && (
            <div className="border-t border-[var(--border)] pt-4">
              <p className="font-data mb-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                Open unknowns ({unknowns.length})
              </p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {unknowns.map((q, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2 border-l border-[var(--border-strong)] pl-3 text-[13px] leading-[1.52] text-[var(--foreground-muted)]"
                  >
                    <span>{q}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Quiet disclaimer & syndication transparency footer */}
          {comparison && (
            <p className="font-data border-t border-[var(--border)] pt-3 text-[11px] leading-[1.55] text-[var(--foreground-subtle)]">
              {comparison.syndication_summary.explanation}{' '}
              {comparison.emphasis_disclaimer}
            </p>
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 2: REGIONAL SPLIT
         ==================================================================== */}
      {activeTab === 'regional' && (
        <div
          id={`panel-${uid}-regional`}
          role="tabpanel"
          aria-labelledby={`tab-${uid}-regional`}
          className="mt-5 space-y-6"
        >
          {regionalSplits.length > 0 && (
            <div className="space-y-4">
              {regionalSplits.map((split, idx) => {
                const jsdPct = Math.min(100, Math.max(2, Math.round(split.jsd * 100)));
                return (
                  <div
                    key={`${split.region_a}-${split.region_b}-${idx}`}
                    className="border border-[var(--border)] bg-[var(--surface-elevated)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
                      <span className="font-data text-[12px] font-semibold text-[var(--foreground)]">
                        {formatRegion(split.region_a)} vs {formatRegion(split.region_b)}
                      </span>
                      <div className="flex items-center gap-2.5">
                        <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                          {isMath ? 'Jensen-Shannon divergence' : 'Framing gap'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <svg
                            width="68"
                            height="8"
                            viewBox="0 0 68 8"
                            aria-hidden="true"
                            className="shrink-0"
                          >
                            <rect
                              x="0"
                              y="1.5"
                              width="68"
                              height="5"
                              rx="1"
                              fill="var(--surface)"
                              stroke="var(--border-strong)"
                              strokeWidth="0.7"
                            />
                            <rect
                              x="0"
                              y="1.5"
                              width={(68 * jsdPct) / 100}
                              height="5"
                              rx="1"
                              fill={
                                split.jsd >= 0.35
                                  ? 'var(--signal-amber)'
                                  : 'var(--verified-teal)'
                              }
                            />
                          </svg>
                          <span className="font-data text-[11px] font-semibold tabular-nums text-[var(--foreground)]">
                            {isMath ? split.jsd.toFixed(2) : plainJsdLabel(split.jsd)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid gap-4 sm:grid-cols-2 sm:divide-x sm:divide-[var(--border)]">
                      <div>
                        <p className="font-data mb-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--verified-teal)]">
                          Foregrounded in {formatRegion(split.region_a)} only
                        </p>
                        {split.only_in_a.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {split.only_in_a.map((term) => (
                              <span
                                key={term}
                                className="font-data rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--foreground)]"
                              >
                                {term}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[12.5px] text-[var(--foreground-subtle)]">
                            No region-exclusive entities detected.
                          </p>
                        )}
                      </div>

                      <div className="sm:pl-4">
                        <p className="font-data mb-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--signal-amber)]">
                          Foregrounded in {formatRegion(split.region_b)} only
                        </p>
                        {split.only_in_b.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {split.only_in_b.map((term) => (
                              <span
                                key={term}
                                className="font-data rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] text-[var(--foreground)]"
                              >
                                {term}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[12.5px] text-[var(--foreground-subtle)]">
                            No region-exclusive entities detected.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Regional Desk Directory Breakdown */}
          {desksByRegion.length > 0 ? (
            <div className="grid gap-5 border-t border-[var(--border)] pt-5 sm:grid-cols-2 lg:grid-cols-3">
              {desksByRegion.map((group) => (
                <div
                  key={group.regionLabel}
                  className="border-t-2 border-[var(--border-strong)] pt-3"
                >
                  <div className="mb-2.5 flex items-baseline justify-between gap-2">
                    <h3 className="font-data text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground)]">
                      {group.regionLabel}
                    </h3>
                    <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      {group.items.length}{' '}
                      {group.items.length === 1 ? 'desk' : 'desks'}
                    </span>
                  </div>
                  <ul className="divide-y divide-[var(--border)]">
                    {group.items.map((item) => (
                      <li key={item.domain} className="py-2.5 first:pt-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <SourceLogo
                              domain={item.domain}
                              name={item.outlet}
                              size="xs"
                            />
                            <Link
                              href={`/sources/${encodeURIComponent(item.domain)}`}
                              className="font-data truncate text-[11.5px] font-semibold text-[var(--foreground)] hover:text-[var(--verified-teal)] hover:underline"
                            >
                              {item.outlet}
                            </Link>
                          </span>
                          {item.hedging !== undefined && (
                            <span
                              className="font-data shrink-0 text-[10px] tabular-nums text-[var(--foreground-subtle)]"
                              title={
                                isMath
                                  ? 'Epistemic hedging index (-1 assertive to +1 hedged)'
                                  : 'Reporting tone (direct vs. cautious wording)'
                              }
                            >
                              {isMath
                                ? `H ${item.hedging > 0 ? '+' : ''}${item.hedging.toFixed(2)}`
                                : plainToneLabel(item.hedging)}
                            </span>
                          )}
                        </div>
                        {item.headline && (
                          <p className="mt-1 text-[12.5px] leading-snug text-[var(--foreground-muted)]">
                            {item.url ? (
                              <a
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="headline-link hover:text-[var(--foreground)]"
                              >
                                {item.headline}
                              </a>
                            ) : (
                              item.headline
                            )}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p className="font-data border-y border-[var(--border)] py-5 text-[12px] text-[var(--foreground-subtle)]">
              Coverage currently originates from a single region; cross-regional
              divergence will appear once desks in additional jurisdictions report.
            </p>
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 3: HEADLINE VOCABULARY (KEYWORD LENS)
         ==================================================================== */}
      {activeTab === 'vocabulary' && (
        <div
          id={`panel-${uid}-vocabulary`}
          role="tabpanel"
          aria-labelledby={`tab-${uid}-vocabulary`}
          className="mt-5"
        >
          {vocabEntries.length < 2 ? (
            <p className="font-data border-y border-[var(--border)] py-5 text-[12px] text-[var(--foreground-subtle)]">
              At least two distinct newsroom headlines are required to highlight
              unique vocabulary.
            </p>
          ) : (
            <>
              {/* Interactive Keyword Lens chips */}
              {topTerms.length >= 2 && (
                <div className="mb-4 flex flex-wrap items-center gap-1.5">
                  <span className="font-data mr-1 text-[10.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                    Keyword lens:
                  </span>
                  {topTerms.map(({ word }) => {
                    const isSelected = activeWord === word;
                    return (
                      <button
                        key={word}
                        type="button"
                        onClick={() => toggleWord(word)}
                        aria-pressed={isSelected}
                        className={`font-data rounded-full border px-2.5 py-0.5 text-[11px] transition-[color,border-color,background-color] duration-150 ${
                          isSelected
                            ? 'border-[var(--signal-amber)] bg-[var(--signal-amber)]/20 font-semibold text-[var(--foreground)]'
                            : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        {word}
                      </button>
                    );
                  })}
                  {activeWord && (
                    <button
                      type="button"
                      onClick={() => setActiveWord(null)}
                      className="font-data ml-1 text-[11px] text-[var(--foreground-subtle)] underline underline-offset-2 hover:text-[var(--foreground)]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}

              {activeWord && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.07] py-2 pl-3.5 pr-3 text-[12.5px]">
                  <p className="text-[var(--foreground-muted)]">
                    <span className="font-data font-semibold text-[var(--foreground)]">
                      &ldquo;{activeWord}&rdquo;
                    </span>{' '}
                    appears in {matchedVocabOutlets.length} of {vocabEntries.length}{' '}
                    headlines
                    {matchedVocabOutlets.length > 0 && (
                      <>
                        {' '}
                        ({matchedVocabOutlets.map((m) => m.source).join(', ')})
                      </>
                    )}
                    .
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveWord(null)}
                    className="font-data text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                  >
                    Reset lens
                  </button>
                </div>
              )}

              <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {visibleVocab.map((entry) => {
                  const marks = marksFor(entry.title, distinctive);
                  const tokens = tokenize(entry.title);
                  const matchesActive =
                    !activeWord ||
                    tokens.some((t) => bareWord(t) === activeWord);

                  return (
                    <li
                      key={entry.source}
                      className={`grid gap-1.5 py-3.5 transition-opacity duration-200 sm:grid-cols-[12.5rem_1fr] sm:items-baseline sm:gap-5 ${
                        matchesActive ? 'opacity-100' : 'opacity-40'
                      }`}
                    >
                      <div className="flex min-w-0 items-start gap-2">
                        <SourceLogo
                          domain={entry.domain}
                          name={entry.source}
                          size="sm"
                          className="mt-0.5"
                        />
                        <div className="min-w-0">
                          {entry.domain ? (
                            <Link
                              href={`/sources/${encodeURIComponent(entry.domain)}`}
                              className="font-data block truncate text-[12px] font-semibold leading-snug text-[var(--foreground-muted)] transition-colors duration-150 hover:text-[var(--verified-teal)] hover:underline"
                            >
                              {entry.source}
                            </Link>
                          ) : (
                            <span className="font-data block truncate text-[12px] font-semibold leading-snug text-[var(--foreground-muted)]">
                              {entry.source}
                            </span>
                          )}
                          {entry.region && (
                            <span className="font-data mt-0.5 block text-[10px] text-[var(--foreground-subtle)]">
                              {formatRegion(entry.region)}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-body-md font-display leading-snug text-[var(--foreground)]">
                        {tokens.map((word, i) => {
                          const bare = bareWord(word);
                          const isSpotlit =
                            activeWord !== null && bare === activeWord;
                          const isUnique = isDistinctive(word, marks);
                          if (isSpotlit || isUnique) {
                            return (
                              <mark
                                key={i}
                                role="button"
                                tabIndex={0}
                                onClick={() => toggleWord(word)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    toggleWord(word);
                                  }
                                }}
                                title="Spotlight this framing term"
                                className={`cursor-pointer rounded-[2px] px-[2px] text-[var(--foreground)] transition-colors duration-150 ${
                                  isSpotlit
                                    ? 'bg-[var(--signal-amber)]/35 ring-1 ring-[var(--signal-amber)]'
                                    : 'bg-[var(--signal-amber)]/18 hover:bg-[var(--signal-amber)]/30'
                                }`}
                              >
                                {word}
                              </mark>
                            );
                          }
                          return <span key={i}>{word}</span>;
                        })}
                      </p>
                    </li>
                  );
                })}
              </ul>

              {vocabEntries.length > visibleVocab.length && (
                <button
                  type="button"
                  onClick={() => setShowAllHeadlines(true)}
                  className="text-label mt-4 rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2 text-[var(--foreground-muted)] transition-[color,border-color] duration-150 hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                >
                  Show all {vocabEntries.length} headlines
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function MatrixRowGroup({
  title,
  rows,
  desks,
  pinnedEntity,
  onToggleEntity,
  uid,
}: {
  title: string;
  rows: FramingEntityRow[];
  desks: FramingDeskInfo[];
  pinnedEntity: string | null;
  onToggleEntity: (entity: string) => void;
  uid: string;
}) {
  return (
    <>
      <tr className="bg-[var(--surface)]/45">
        <td
          colSpan={desks.length + 1}
          className="font-data px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-subtle)]"
        >
          {title} ({rows.length})
        </td>
      </tr>
      {rows.map((row, ri) => {
        const isPinned = pinnedEntity === row.entity;
        return (
          <tr
            key={row.entity}
            onClick={() => onToggleEntity(row.entity)}
            className={`cursor-pointer transition-colors duration-150 ${
              isPinned
                ? 'bg-[var(--verified-teal)]/[0.08]'
                : 'hover:bg-[var(--surface)]/65'
            }`}
          >
            <th
              scope="row"
              className={`sticky left-0 z-[1] px-3 py-2.5 text-left font-normal ${
                isPinned
                  ? 'bg-[color-mix(in_srgb,var(--verified-teal)_8%,var(--surface-elevated))]'
                  : 'bg-[var(--surface-elevated)]'
              }`}
            >
              <button
                type="button"
                aria-expanded={isPinned}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleEntity(row.entity);
                }}
                className="flex w-full items-center justify-between gap-2 text-left"
              >
                <span className="truncate text-[12.5px] font-medium text-[var(--foreground)]">
                  {row.entity}
                </span>
                <span className="font-data shrink-0 text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                  {row.desk_count}/{desks.length}
                </span>
              </button>
            </th>
            {desks.map((desk, di) => {
              const cell = row.cells[desk.domain];
              const status: FramingCellStatus = cell?.status ?? 'omitted';
              return (
                <td
                  key={desk.domain}
                  className="px-2 py-2.5 text-center align-middle"
                  title={`${desk.outlet_name}: ${statusHumanLabel(status)}${
                    cell?.snippet ? ` — "${cell.snippet}"` : ''
                  }`}
                >
                  <span className="sr-only">
                    {desk.outlet_name}: {statusHumanLabel(status)}
                  </span>
                  <CellStatusGlyph
                    status={status}
                    clipPrefix={`${uid}-c-${ri}-${di}`}
                  />
                </td>
              );
            })}
          </tr>
        );
      })}
    </>
  );
}

export default FramingOmissionMatrix;
