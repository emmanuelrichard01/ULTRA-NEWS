"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { EditorialCard } from '@/components/EditorialMotion';
import { GlassSlidingLens, useGlassPointer } from '@/components/LiquidGlass';
import { CheckIcon } from '@/components/icons';
import type { EvalCaseResult, EvalScorecardResponse } from '@/lib/evals-api';

interface EvalScorecardProps {
  scorecard: EvalScorecardResponse | null;
  apiBase: string;
}

const CATEGORIES = [
  'All',
  'Syndication',
  'Epistemic Honesty',
  'Contradiction',
  'Versioning',
  'Clustering',
  'Security & MCP',
] as const;

type CanonicalCategory = Exclude<(typeof CATEGORIES)[number], 'All'>;

const CASE_CATALOG: Record<string, { label: string; spec: string }> = {
  developing_breaking_event: {
    label: 'Independent local newsrooms classify as Developing',
    spec: 'Two distinct non-syndicated regional newsrooms reporting the same breaking incident classify as developing (2 origins), without prematurely claiming broad corroboration.',
  },
  genuine_independent_corroboration: {
    label: 'Three independent outlets verify central-bank rate move',
    spec: 'Three non-syndicated outlets with separate reporting origins corroborate the exact rate claim (3 origins -> corroborated).',
  },
  heavy_wire_syndication: {
    label: 'Four AP wire reprints collapse to 1 reporting origin',
    spec: 'Four publishers carrying identical Associated Press copy collapse into a single independence group (wire:ap), preventing false corroboration.',
  },
  one_original_report_many_copies: {
    label: 'Exclusive plus syndicated mirrors collapse to 1 origin',
    spec: 'One investigative exclusive echoed by two downstream syndicated mirrors collapses to 1 original reporting origin (single_source_unconfirmed).',
  },
  conflicting_casualty_figures: {
    label: 'Conflicting casualty figures flagged Disputed',
    spec: 'Divergent casualty counts across outlets trigger sensitive-claim restraint (casualties), high Dempster conflict mass K, and expanded status disputed.',
  },
  corrected_or_retracted_article: {
    label: 'Publisher correction captured as immutable revision',
    spec: 'Explicit editor corrections are classified as correction and preserved as immutable article versions instead of overwriting prior headlines.',
  },
  old_event_new_article: {
    label: 'Historical event coverage stays distinct from breaking wire',
    spec: 'Newly published reporting on a past-year inquiry stays bound to its single current origin without distorting live breaking timelines.',
  },
  similar_distinct_events_no_merge: {
    label: 'High-similarity distinct earthquakes blocked from merging',
    spec: 'Two distinct earthquakes (Japan 6.1 vs Chile 5.8) at 0.78 cosine similarity are rejected by Stage-2 verification and never merged.',
  },
  non_english_and_translated_reporting: {
    label: 'Non-Latin script guarded while accented Latin preserved',
    spec: 'Non-Latin scripts are guarded against English WordPiece [UNK] collapse while accented European and African Latin reporting remains active.',
  },
  primary_source_repeated_not_verified: {
    label: 'Repeated official ministry claim stays Unsupported',
    spec: 'An interested-party official statement repeated by three outlets without independent reporting stays primary_source_only and unsupported (0 independent origins).',
  },
  misinformation_unobserved_on_wire: {
    label: 'Unobserved claim returns not_seen_on_wire (never False)',
    spec: 'Claims absent from monitored feeds return not_seen_on_wire with an explicit disclosure that absence does not prove falsehood.',
  },
  ssrf_and_url_canonicalisation: {
    label: 'SSRF private-IP blocks & URL tracking canonicalization',
    spec: 'Loopback, link-local metadata, and private RFC-1918 URLs are rejected while public HTTPS URLs pass and tracking parameters are stripped.',
  },
  mcp_v5_strict_validation: {
    label: 'MCP 5.1.0 strict schema validation rejects bad parameters',
    spec: 'Unknown arguments and invalid region enums return JSON-RPC -32602 invalid params on Streamable HTTP /api/v1/mcp.',
  },
};

function inferCategory(item: EvalCaseResult): CanonicalCategory {
  const rawCat = (item.category || '').trim().toLowerCase();
  if (rawCat === 'syndication') return 'Syndication';
  if (rawCat === 'epistemic honesty' || rawCat === 'epistemic_honesty') return 'Epistemic Honesty';
  if (rawCat === 'contradiction') return 'Contradiction';
  if (rawCat === 'versioning') return 'Versioning';
  if (rawCat === 'clustering') return 'Clustering';
  if (rawCat === 'security & mcp' || rawCat === 'security_and_mcp') return 'Security & MCP';

  const haystack = `${item.category ?? ''} ${item.id}`.toLowerCase();
  if (
    haystack.includes('ssrf') ||
    haystack.includes('mcp') ||
    haystack.includes('security') ||
    haystack.includes('canonical')
  ) {
    return 'Security & MCP';
  }
  if (
    haystack.includes('contradict') ||
    haystack.includes('casualt') ||
    haystack.includes('disput')
  ) {
    return 'Contradiction';
  }
  if (
    haystack.includes('correct') ||
    haystack.includes('retract') ||
    haystack.includes('version') ||
    haystack.includes('old_event') ||
    haystack.includes('historical')
  ) {
    return 'Versioning';
  }
  if (
    haystack.includes('syndicat') ||
    haystack.includes('many_copies') ||
    haystack.includes('original_report') ||
    haystack.includes('corroborat')
  ) {
    return 'Syndication';
  }
  if (
    haystack.includes('distinct_events') ||
    haystack.includes('merge') ||
    haystack.includes('cluster') ||
    haystack.includes('non_english') ||
    haystack.includes('non_latin') ||
    haystack.includes('translated')
  ) {
    return 'Clustering';
  }
  return 'Epistemic Honesty';
}

function humanizeCaseId(id: string): string {
  const known = CASE_CATALOG[id];
  if (known) return known.label;
  const spaced = id.replace(/_/g, ' ').trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : id;
}

function formatUtcTimestamp(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function toPercent(rate: number): number {
  if (!Number.isFinite(rate)) return 0;
  return Math.max(0, Math.min(100, rate * 100));
}

interface GaugeSpec {
  key: keyof EvalScorecardResponse['metrics'];
  title: string;
  subtitle: string;
  inverted?: boolean;
}

const GAUGE_SPECS: GaugeSpec[] = [
  {
    key: 'overall_pass_rate',
    title: 'Overall Pass Rate',
    subtitle: 'All golden editorial & contract cases passing',
  },
  {
    key: 'false_corroboration_rate',
    title: 'False Corroboration Rate',
    subtitle: 'Inverted target: 0.0% unverified promotion',
    inverted: true,
  },
  {
    key: 'syndication_collapse_accuracy',
    title: 'Syndication Collapse Accuracy',
    subtitle: 'Wire reprints collapsed to original origin',
  },
  {
    key: 'epistemic_honesty_rate',
    title: 'Epistemic Honesty Rate',
    subtitle: 'Absence never false; official claims separated',
  },
  {
    key: 'contradiction_detection_rate',
    title: 'Contradiction Detection Rate',
    subtitle: 'Conflicting figures flagged Disputed',
  },
  {
    key: 'security_and_contract_rate',
    title: 'Security & MCP 5.1.0 Contract Gate',
    subtitle: 'SSRF blocks, URL safety & JSON-RPC strictness',
  },
];

export default function EvalScorecard({ scorecard, apiBase }: EvalScorecardProps) {
  const [selectedCategory, setSelectedCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
    if (!scorecard?.cases) return new Set();
    return new Set(scorecard.cases.filter((c) => !c.passed).map((c) => c.id));
  });
  const catTrackRef = useRef<HTMLDivElement>(null);

  const cleanApiBase = apiBase.replace(/\/+$/, '');
  const liveJsonUrl = `${cleanApiBase}/api/v1/methodology/evals`;

  const enrichedCases = useMemo(() => {
    if (!scorecard?.cases) return [];
    return scorecard.cases.map((c) => ({
      ...c,
      failures: Array.isArray(c.failures) ? c.failures : [],
      resolvedCategory: inferCategory(c),
      displayLabel: c.label?.trim() || humanizeCaseId(c.id),
      specText: CASE_CATALOG[c.id]?.spec ?? null,
    }));
  }, [scorecard]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    counts.set('All', enrichedCases.length);
    for (const cat of CATEGORIES) {
      if (cat !== 'All') counts.set(cat, 0);
    }
    for (const c of enrichedCases) {
      counts.set(c.resolvedCategory, (counts.get(c.resolvedCategory) ?? 0) + 1);
    }
    return counts;
  }, [enrichedCases]);

  const filteredCases = useMemo(() => {
    if (selectedCategory === 'All') return enrichedCases;
    return enrichedCases.filter((c) => c.resolvedCategory === selectedCategory);
  }, [enrichedCases, selectedCategory]);

  const allFilteredExpanded =
    filteredCases.length > 0 && filteredCases.every((c) => expandedIds.has(c.id));

  const toggleRow = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpandAll = () => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredExpanded) {
        for (const c of filteredCases) next.delete(c.id);
      } else {
        for (const c of filteredCases) next.add(c.id);
      }
      return next;
    });
  };

  if (!scorecard) {
    return (
      <section
        id="eval-scorecard"
        aria-labelledby="eval-scorecard-heading"
        className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
      >
        <EditorialCard tone="elevated" surfaceClassName="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
            <h2
              id="eval-scorecard-heading"
              className="text-display-md font-display text-[var(--foreground)]"
            >
              Live benchmark scorecard unavailable
            </h2>
            <a
              href={liveJsonUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-cursor="external"
              className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]"
            >
              Inspect endpoint JSON ↗
            </a>
          </div>
          <p className="mt-4 text-[14px] leading-relaxed text-[var(--foreground-muted)]">
            The backend evaluation endpoint did not return a scorecard for this render pass. No
            fallback numbers are substituted. Inspect the live JSON endpoint directly or execute the
            deterministic suite locally with{' '}
            <code className="font-data rounded bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[12px] text-[var(--foreground)]">
              python manage.py run_evals --strict --json
            </code>
            .
          </p>
        </EditorialCard>
      </section>
    );
  }

  const falseRatePct = toPercent(scorecard.metrics.false_corroboration_rate);
  const falseRateOptimal = falseRatePct === 0;
  const evaluatedStamp = formatUtcTimestamp(scorecard.generated_at);
  const overallPct = Math.round(
    (scorecard.passed_cases / Math.max(scorecard.total_cases, 1)) * 100
  );
  const ringR = 34;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - overallPct / 100);

  return (
    <section
      id="eval-scorecard"
      aria-labelledby="eval-scorecard-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2
          id="eval-scorecard-heading"
          className="text-display-lg font-display text-[var(--foreground)]"
        >
          Live deterministic benchmark scorecard
        </h2>
        <a
          href={liveJsonUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-cursor="external"
          className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-1.5 text-[11.5px] font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]"
        >
          Live JSON ↗
        </a>
      </div>

      {/* 1. Hero Benchmark Board (Single Elevation — Flat Hairline Metadata Columns) */}
      <EditorialCard tone="elevated" className="mt-6" surfaceClassName="overflow-hidden">
        <div
          aria-hidden="true"
          className={`h-[2px] w-full ${
            scorecard.all_gates_passed ? 'bg-[var(--verified-teal)]' : 'bg-[var(--wire-red)]'
          }`}
        />

        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-data inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase tracking-wider ${
                  scorecard.all_gates_passed
                    ? 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]'
                    : 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]'
                }`}
              >
                {scorecard.all_gates_passed ? (
                  <>
                    <CheckIcon size={12} />
                    ALL LAUNCH GATES PASSING
                  </>
                ) : (
                  <>
                    <span
                      aria-hidden="true"
                      className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--wire-red)]"
                    />
                    {scorecard.failed_cases} LAUNCH GATE
                    {scorecard.failed_cases === 1 ? '' : 'S'} FAILING
                  </>
                )}
              </span>

              {typeof scorecard.cached === 'boolean' && (
                <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-[10.5px] text-[var(--foreground-subtle)]">
                  {scorecard.cached ? 'cached 15m' : 'fresh run'}
                </span>
              )}
            </div>

            {evaluatedStamp && (
              <time
                dateTime={scorecard.generated_at}
                className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]"
              >
                Evaluated {evaluatedStamp}
              </time>
            )}
          </div>

          <div className="mt-5 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 items-center gap-4">
              {/* SVG Gate Pass Ring */}
              <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
                <svg
                  viewBox="0 0 84 84"
                  className="h-full w-full"
                  role="img"
                  aria-label={`${scorecard.passed_cases} of ${scorecard.total_cases} gates passing (${overallPct}%)`}
                >
                  <circle
                    cx="42"
                    cy="42"
                    r={ringR}
                    fill="none"
                    stroke="var(--surface-sunken)"
                    strokeWidth="6"
                  />
                  <circle
                    cx="42"
                    cy="42"
                    r={ringR}
                    fill="none"
                    stroke={scorecard.all_gates_passed ? 'var(--verified-teal)' : 'var(--wire-red)'}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                    transform="rotate(-90 42 42)"
                  />
                </svg>
                <span className="font-data pointer-events-none absolute text-[13px] font-semibold tabular-nums text-[var(--foreground)]">
                  {overallPct}%
                </span>
              </div>

              <div className="min-w-0">
                <p className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                  Golden Suite &amp; Security Gates
                </p>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <p className="font-display leading-none tabular-nums text-[var(--foreground)]">
                    <span className="text-[3rem] sm:text-[3.75rem]">{scorecard.passed_cases}</span>
                    <span className="mx-1 text-[1.9rem] text-[var(--foreground-subtle)] sm:text-[2.25rem]">
                      /
                    </span>
                    <span className="text-[1.9rem] text-[var(--foreground-muted)] sm:text-[2.25rem]">
                      {scorecard.total_cases}
                    </span>
                  </p>
                  <span className="font-data text-[12px] text-[var(--foreground-muted)]">
                    deterministic checks passing
                    {scorecard.failed_cases > 0 ? ` · ${scorecard.failed_cases} failed` : ''}
                  </span>
                </div>
              </div>
            </div>

            {/* Flat Hairline Readout Strip (Zero Double Elevation) */}
            <dl className="grid min-w-0 grid-cols-1 gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-3 sm:divide-x sm:divide-[var(--border)] lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
              <div className="min-w-0 sm:pr-4">
                <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  False Corroboration
                </dt>
                <dd
                  className={`font-data mt-1 text-[14px] font-semibold tabular-nums ${
                    falseRateOptimal ? 'text-[var(--verified-teal)]' : 'text-[var(--wire-red)]'
                  }`}
                >
                  {falseRatePct.toFixed(1)}% rate
                </dd>
              </div>

              <div className="min-w-0 sm:px-4">
                <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Dataset Version
                </dt>
                <dd className="font-data mt-1 truncate text-[13px] font-medium text-[var(--foreground)]">
                  {scorecard.dataset_version}
                </dd>
              </div>

              <div className="min-w-0 sm:pl-4">
                <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Methodology
                </dt>
                <dd className="font-data mt-1 truncate text-[13px] font-medium text-[var(--foreground)]">
                  {scorecard.methodology_version}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </EditorialCard>

      {/* 2. Six Visual Benchmark Progress Gauges */}
      <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {GAUGE_SPECS.map((spec) => {
          const pct = toPercent(scorecard.metrics[spec.key]);
          const isInverted = Boolean(spec.inverted);

          const isOptimal = isInverted ? pct === 0 : pct >= 99.9;
          const isWarn = !isInverted && pct >= 80 && pct < 99.9;

          const valueColor = isOptimal
            ? 'text-[var(--verified-teal)]'
            : isWarn
              ? 'text-[var(--signal-amber)]'
              : 'text-[var(--wire-red)]';

          const barColor = isOptimal
            ? 'bg-[var(--verified-teal)]'
            : isWarn
              ? 'bg-[var(--signal-amber)]'
              : 'bg-[var(--wire-red)]';

          return (
            <EditorialCard
              key={spec.key}
              tone="elevated"
              surfaceClassName="flex min-w-0 flex-col justify-between p-4 sm:p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-[13.5px] font-semibold leading-snug text-[var(--foreground)]">
                    {spec.title}
                  </h3>
                  <p className="mt-0.5 text-[12px] leading-snug text-[var(--foreground-muted)]">
                    {spec.subtitle}
                  </p>
                </div>
                <span
                  className={`font-data shrink-0 text-[18px] font-semibold tabular-nums ${valueColor}`}
                >
                  {pct.toFixed(1)}%
                </span>
              </div>

              <div className="mt-4">
                {isInverted ? (
                  <div
                    role="progressbar"
                    aria-label={`${spec.title} (0.0% optimal)`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Number(pct.toFixed(1))}
                    className={`relative h-2 w-full overflow-hidden rounded-full ${
                      isOptimal
                        ? 'border border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/15'
                        : 'bg-[var(--surface-sunken)]'
                    }`}
                  >
                    {isOptimal ? (
                      <div className="h-full w-2 rounded-full bg-[var(--verified-teal)]" />
                    ) : (
                      <div
                        className="h-full rounded-full bg-[var(--wire-red)] transition-[width] duration-500 ease-[var(--ease-out)]"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    )}
                  </div>
                ) : (
                  <div
                    role="progressbar"
                    aria-label={spec.title}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Number(pct.toFixed(1))}
                    className="h-2 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-500 ease-[var(--ease-out)] ${barColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}

                <div className="font-data mt-2 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                  <span>{isInverted ? 'Target 0.0%' : 'Target 100.0%'}</span>
                  <span className={valueColor}>
                    {isOptimal ? 'Optimal' : isWarn ? 'Review' : 'Gate fail'}
                  </span>
                </div>
              </div>
            </EditorialCard>
          );
        })}
      </div>

      {/* 3. Interactive Case-by-Case Ledger */}
      <div className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-[24px] leading-tight text-[var(--foreground)]">
              Case-by-case gate ledger
            </h3>
            <p className="font-data mt-0.5 text-[11.5px] text-[var(--foreground-subtle)]">
              Showing {filteredCases.length} of {enrichedCases.length} deterministic checks · Select
              any row to inspect invariant details
            </p>
          </div>

          {filteredCases.length > 0 && (
            <button
              type="button"
              onClick={toggleExpandAll}
              className="font-data cursor-pointer rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-1.5 text-[11px] font-medium text-[var(--foreground-muted)] transition-colors hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
            >
              {allFilteredExpanded ? 'Collapse all' : 'Expand all'}
            </button>
          )}
        </div>

        {/* Liquid Glass Category Filter Rail */}
        <div
          ref={catTrackRef}
          role="group"
          aria-label="Filter benchmark cases by category"
          className="glass-track relative mt-4 inline-flex max-w-full flex-wrap gap-1 rounded-[var(--radius-card)] p-1 sm:rounded-[var(--radius-pill)]"
        >
          <GlassSlidingLens containerRef={catTrackRef} activeKey={selectedCategory} variant="pill" />
          {CATEGORIES.map((cat) => {
            const count = categoryCounts.get(cat) ?? 0;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedCategory(cat)}
                className={`font-data relative z-[1] inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] px-3 py-1 text-[11.5px] transition-colors duration-150 ${
                  active
                    ? 'font-medium text-[var(--inverse-foreground)]'
                    : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <span>{cat}</span>
                <span
                  className={`tabular-nums text-[10.5px] ${
                    active ? 'opacity-80' : 'text-[var(--foreground-subtle)]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]">
          <div className="font-data hidden border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)] md:grid md:grid-cols-[76px_minmax(0,1fr)_164px_88px] md:items-center md:gap-3">
            <span>Status</span>
            <span>Check &amp; assertion</span>
            <span>Category</span>
            <span className="text-right">Detail</span>
          </div>

          {filteredCases.length === 0 ? (
            <div className="px-4 py-8 text-center text-[13.5px] text-[var(--foreground-muted)]">
              No evaluation cases recorded under {selectedCategory}.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {filteredCases.map((item) => {
                const isOpen = expandedIds.has(item.id);
                const hasFailures = item.failures.length > 0;
                return (
                  <li key={item.id} className="min-w-0">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => toggleRow(item.id)}
                      className="flex w-full min-w-0 cursor-pointer flex-col gap-2 px-4 py-3.5 text-left transition-colors hover:bg-[var(--surface)]/70 md:grid md:grid-cols-[76px_minmax(0,1fr)_164px_88px] md:items-center md:gap-3"
                    >
                      <div className="flex items-center justify-between gap-2 md:contents">
                        <span
                          className={`font-data inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${
                            item.passed
                              ? 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]'
                              : 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]'
                          }`}
                        >
                          {item.passed ? 'PASS' : 'FAIL'}
                        </span>

                        <span className="font-data inline-flex items-center gap-1 text-[11px] text-[var(--foreground-subtle)] md:hidden">
                          <span>{isOpen ? 'Hide' : 'Inspect'}</span>
                          <ChevronIcon open={isOpen} />
                        </span>
                      </div>

                      <div className="min-w-0">
                        <span className="block break-words text-[14px] font-medium leading-snug text-[var(--foreground)]">
                          {item.displayLabel}
                        </span>
                        <span className="font-data mt-0.5 block break-all text-[11px] text-[var(--foreground-subtle)]">
                          {item.id}
                          {hasFailures
                            ? ` · ${item.failures.length} failure${item.failures.length === 1 ? '' : 's'}`
                            : ''}
                        </span>
                      </div>

                      <div className="min-w-0">
                        <span className="font-data inline-block rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] text-[var(--foreground-muted)]">
                          {item.resolvedCategory}
                        </span>
                      </div>

                      <div className="font-data hidden items-center justify-end gap-1 text-[11px] text-[var(--foreground-subtle)] md:flex">
                        <span>{isOpen ? 'Hide' : 'Inspect'}</span>
                        <ChevronIcon open={isOpen} />
                      </div>
                    </button>

                    {isOpen && (
                      <div className="border-t border-[var(--border)] bg-[var(--surface)]/65 px-4 py-3.5 md:pl-[calc(76px+1rem+0.75rem)]">
                        {item.specText && (
                          <p className="text-[13px] leading-relaxed text-[var(--foreground-muted)]">
                            {item.specText}
                          </p>
                        )}

                        {hasFailures ? (
                          <div
                            className={`${item.specText ? 'mt-3' : ''} border-l-2 border-[var(--wire-red)] pl-3`}
                          >
                            <p className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--wire-red)]">
                              Recorded failure details
                            </p>
                            <ul className="font-data mt-1.5 space-y-1 text-[12px] text-[var(--foreground)]">
                              {item.failures.map((msg, idx) => (
                                <li key={`${item.id}-fail-${idx}`} className="break-words">
                                  · {msg}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <p
                            className={`${item.specText ? 'mt-2.5' : ''} font-data inline-flex items-center gap-1.5 text-[11.5px] text-[var(--verified-teal)]`}
                          >
                            <CheckIcon size={12} />
                            <span>
                              Assertion passed with 0 failures on dataset {scorecard.dataset_version}
                            </span>
                          </p>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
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
      className={`shrink-0 transition-transform duration-200 ease-[var(--ease-out)] ${
        open ? 'rotate-180' : ''
      }`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

const MCP_TOOL_GROUPS = [
  {
    group: 'Briefings & Search (3)',
    tools: [
      { name: 'get_wire_briefing', desc: 'Daily corroborated briefing with citations & deltas' },
      { name: 'get_regional_briefing', desc: 'Regional lens (Africa, Nigeria, Europe, Oceania…)' },
      { name: 'search_verified_stories', desc: 'Hybrid vector + lexical corroborated story search' },
    ],
  },
  {
    group: 'Claims, Dossiers & Trajectory (4)',
    tools: [
      { name: 'check_claim_corroboration', desc: 'Atomic claim verification & Subjective Logic (b,d,u,K)' },
      { name: 'get_story_dossier', desc: 'Full dossier, claims, framing, cascade & proof_hash' },
      { name: 'get_claim_evidence', desc: 'Article-level stance, directness & evidence span ledger' },
      { name: 'get_story_trajectory', desc: 'Longitudinal corroboration milestones & confirmation lag' },
    ],
  },
  {
    group: 'Cascade, Framing & Timelines (4)',
    tools: [
      { name: 'compare_newsroom_coverage', desc: 'Agreed facts, omissions & syndication lineage' },
      { name: 'get_story_cascade_and_framing', desc: 'Directed scoop-origin DAG & length-guarded JSD' },
      { name: 'get_event_timeline', desc: 'Separated real-world event vs publication timelines' },
      { name: 'get_story_updates', desc: 'Material changes since an ISO-8601 timestamp' },
    ],
  },
  {
    group: 'Receipts, Track Record & Trust (6)',
    tools: [
      { name: 'get_verification_receipt', desc: 'Ed25519-signed RFC 9162 Merkle receipt bundle' },
      { name: 'get_wire_track_record', desc: 'Rolling corroboration funnel & break-first ledger' },
      { name: 'list_source_trust', desc: 'All 103 feeds across 95 desks with originality & uptime' },
      { name: 'get_source_profile', desc: 'Publisher dossier, parent group & empirical-Bayes record' },
      { name: 'get_corrections_and_retractions', desc: 'Immutable revision & retraction ledger' },
      { name: 'get_methodology', desc: 'Live machine-readable verification policy' },
    ],
  },
] as const;

export function McpIntegrationPanel({ mcpUrl }: { mcpUrl: string }) {
  const [mode, setMode] = useState<'http' | 'stdio'>('http');
  const [copiedTarget, setCopiedTarget] = useState<'url' | 'snippet' | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modeTrackRef = useRef<HTMLDivElement>(null);
  const glassPointer = useGlassPointer<HTMLButtonElement>();

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const snippet = useMemo(() => {
    if (mode === 'http') {
      return JSON.stringify(
        {
          mcpServers: {
            'ultra-news': {
              url: mcpUrl,
            },
          },
        },
        null,
        2
      );
    }
    return JSON.stringify(
      {
        mcpServers: {
          'ultra-news': {
            command: 'wirectl',
            args: ['mcp-stdio', '--endpoint', mcpUrl],
          },
        },
      },
      null,
      2
    );
  }, [mcpUrl, mode]);

  const handleCopy = useCallback(async (text: string, target: 'url' | 'snippet') => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopiedTarget(target);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCopiedTarget(null);
      timerRef.current = null;
    }, 1800);
  }, []);

  return (
    <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      {/* Darkroom Integration Card */}
      <EditorialCard
        tone="darkroom"
        className="min-w-0"
        surfaceClassName="dark flex flex-col justify-between p-5 text-[#f4f1ec] sm:p-6"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-data inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#f4f1ec]/80">
              <span
                className="live-dot"
                style={{ background: 'var(--verified-teal)' }}
                aria-hidden="true"
              />
              Streamable HTTP · Read-only · Zero Auth
            </span>
            <span className="font-data rounded-full border border-[#6aa8df]/35 bg-[#6aa8df]/12 px-2.5 py-0.5 text-[10.5px] text-[#8fc3ee]">
              MCP 5.1.0 · 17T · 7R · 5P
            </span>
          </div>

          {/* Endpoint Bar */}
          <div className="mt-4 flex min-w-0 items-center gap-2 rounded-xl border border-white/12 bg-black/50 p-1.5 pl-3">
            <code
              title={mcpUrl}
              className="font-data min-w-0 flex-1 truncate text-[12px] text-[#f4f1ec]/90 select-all"
            >
              {mcpUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopy(mcpUrl, 'url')}
              data-cursor="copy"
              className={`font-data inline-flex min-w-[82px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] ${
                copiedTarget === 'url'
                  ? 'border-[#6aa8df]/45 bg-[#6aa8df]/20 text-[#a5d2f7]'
                  : 'border-white/15 bg-white/[0.08] text-[#f4f1ec] hover:border-white/30 hover:bg-white/[0.15]'
              }`}
            >
              {copiedTarget === 'url' ? (
                <>
                  <CheckIcon size={12} />
                  <span>Copied</span>
                </>
              ) : (
                <span>Copy URL</span>
              )}
            </button>
          </div>

          {/* Mode Toggle + Config Snippet */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div
              ref={modeTrackRef}
              role="group"
              aria-label="MCP transport configuration"
              className="glass-track relative inline-flex gap-1 rounded-[var(--radius-pill)] border-white/12 bg-white/[0.05] p-1"
            >
              <GlassSlidingLens containerRef={modeTrackRef} activeKey={mode} variant="pill" />
              <button
                type="button"
                aria-pressed={mode === 'http'}
                onClick={() => setMode('http')}
                className={`font-data relative z-[1] cursor-pointer rounded-[var(--radius-pill)] px-3 py-1 text-[11px] transition-colors ${
                  mode === 'http'
                    ? 'font-medium text-[#0e0d0c]'
                    : 'text-[#f4f1ec]/70 hover:text-[#f4f1ec]'
                }`}
              >
                Remote HTTP
              </button>
              <button
                type="button"
                aria-pressed={mode === 'stdio'}
                onClick={() => setMode('stdio')}
                className={`font-data relative z-[1] cursor-pointer rounded-[var(--radius-pill)] px-3 py-1 text-[11px] transition-colors ${
                  mode === 'stdio'
                    ? 'font-medium text-[#0e0d0c]'
                    : 'text-[#f4f1ec]/70 hover:text-[#f4f1ec]'
                }`}
              >
                wirectl stdio
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy(snippet, 'snippet')}
              {...glassPointer}
              className={`font-data inline-flex min-w-[104px] cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] ${
                copiedTarget === 'snippet'
                  ? 'border-[#6aa8df]/45 bg-[#6aa8df]/20 text-[#a5d2f7]'
                  : 'border-white/15 bg-white/[0.06] text-[#f4f1ec]/85 hover:border-white/30 hover:text-[#f4f1ec]'
              }`}
            >
              {copiedTarget === 'snippet' ? (
                <>
                  <CheckIcon size={12} />
                  <span>Copied JSON</span>
                </>
              ) : (
                <span>Copy JSON</span>
              )}
            </button>
          </div>

          <pre className="font-data mt-3 max-w-full overflow-x-auto rounded-xl border border-white/12 bg-black/55 p-4 text-[12px] leading-relaxed text-[#f4f1ec]/90">
            <code>{snippet}</code>
          </pre>

          {/* 7 Resources & 5 Prompts Summary */}
          <div className="font-data mt-4 space-y-1.5 border-t border-white/12 pt-3 text-[11px] text-[#f4f1ec]/72">
            <p>
              <span className="font-semibold text-[#f4f1ec]">7 Resources:</span>{' '}
              briefing/latest · sources/trust · methodology/current · track-record/current ·
              issuer/keys + story &amp; publisher templates
            </p>
            <p>
              <span className="font-semibold text-[#f4f1ec]">5 Prompts:</span>{' '}
              global_wire_briefing · compare_newsrooms · investigate_claim ·
              nigeria_west_africa_briefing · story_changes_since_yesterday
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/12 pt-3 text-[11.5px]">
          <span className="font-data text-[#f4f1ec]/65">
            Protocol 2026-07-28 · 2025-11-25 · 2025-03-26 · 2024-11-05
          </span>
          <a href="/llms-full.txt" className="font-data text-[#8fc3ee] hover:underline">
            Full schemas (/llms-full.txt) →
          </a>
        </div>
      </EditorialCard>

      {/* 17 Read-Only Tools Matrix */}
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {MCP_TOOL_GROUPS.map((grp) => (
          <EditorialCard key={grp.group} tone="elevated" surfaceClassName="p-4">
            <h3 className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--accent)]">
              {grp.group}
            </h3>
            <ul className="mt-2.5 space-y-2.5">
              {grp.tools.map((t) => (
                <li key={t.name} className="min-w-0">
                  <code className="font-data block break-all text-[12px] font-medium text-[var(--foreground)]">
                    {t.name}
                  </code>
                  <p className="mt-0.5 text-[12px] leading-snug text-[var(--foreground-muted)]">
                    {t.desc}
                  </p>
                </li>
              ))}
            </ul>
          </EditorialCard>
        ))}
      </div>
    </div>
  );
}
