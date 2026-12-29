"use client";

import { useMemo, useState } from 'react';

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
    spec: 'Divergent casualty counts across outlets trigger sensitive-claim restraint (casualties), limited evidence strength, and expanded status disputed.',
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
    label: 'MCP v5 strict schema validation rejects bad parameters',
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
    title: 'Security & MCP v5 Contract Gate',
    subtitle: 'SSRF blocks, URL safety & JSON-RPC strictness',
  },
];

export default function EvalScorecard({ scorecard, apiBase }: EvalScorecardProps) {
  const [selectedCategory, setSelectedCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
    if (!scorecard?.cases) return new Set();
    return new Set(scorecard.cases.filter((c) => !c.passed).map((c) => c.id));
  });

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
        className="border-b border-[var(--border)] py-10"
      >
        <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-4">
            <div>
              <p className="eyebrow">Automated Evaluation Suite</p>
              <h2
                id="eval-scorecard-heading"
                className="text-display-md font-display mt-1 text-[var(--foreground)]"
              >
                Live benchmark scorecard unavailable
              </h2>
            </div>
            <a
              href={liveJsonUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]"
            >
              Inspect endpoint JSON ↗
            </a>
          </div>
          <p className="mt-4 text-[14px] leading-relaxed text-[var(--foreground-muted)]">
            The backend evaluation endpoint did not return a scorecard for this build or render pass.
            No fallback numbers are substituted. You can inspect the live JSON endpoint directly or
            execute the deterministic suite locally with{' '}
            <code className="font-data rounded bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[12px] text-[var(--foreground)]">
              python manage.py run_evals --strict --json
            </code>
            .
          </p>
        </div>
      </section>
    );
  }

  const falseRatePct = toPercent(scorecard.metrics.false_corroboration_rate);
  const falseRateOptimal = falseRatePct === 0;
  const evaluatedStamp = formatUtcTimestamp(scorecard.generated_at);

  return (
    <section
      id="eval-scorecard"
      aria-labelledby="eval-scorecard-heading"
      className="border-b border-[var(--border)] py-10"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Live Verification Benchmarks</p>
          <h2
            id="eval-scorecard-heading"
            className="text-display-lg font-display mt-1 text-[var(--foreground)]"
          >
            Live deterministic benchmark scorecard
          </h2>
        </div>
        <a
          href={liveJsonUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-1.5 text-[11.5px] font-medium text-[var(--foreground)] transition-colors hover:border-[var(--foreground)]"
        >
          Live JSON ↗
        </a>
      </div>

      {/* 1. Hero Scorecard Banner */}
      <div className="mt-6 overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)]">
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
                className={`font-data inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold tracking-wider uppercase ${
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
                className="font-data text-[11px] text-[var(--foreground-subtle)]"
              >
                Evaluated {evaluatedStamp}
              </time>
            )}
          </div>

          <div className="mt-5 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <p className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Golden Suite &amp; Security Gates
              </p>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="font-display tabular-nums leading-none text-[var(--foreground)]">
                  <span className="text-[3.25rem] sm:text-[4rem]">{scorecard.passed_cases}</span>
                  <span className="mx-1 text-[2rem] text-[var(--foreground-subtle)] sm:text-[2.5rem]">
                    /
                  </span>
                  <span className="text-[2rem] text-[var(--foreground-muted)] sm:text-[2.5rem]">
                    {scorecard.total_cases}
                  </span>
                </p>
                <span className="font-data text-[12px] text-[var(--foreground-muted)]">
                  deterministic checks passing
                  {scorecard.failed_cases > 0 ? ` · ${scorecard.failed_cases} failed` : ''}
                </span>
              </div>
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <div
                className={`min-w-0 rounded-lg border px-3.5 py-2.5 ${
                  falseRateOptimal
                    ? 'border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/[0.07]'
                    : 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/[0.08]'
                }`}
              >
                <span className="font-data block text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  False Corroboration
                </span>
                <span
                  className={`font-data mt-0.5 block text-[14.5px] font-semibold tabular-nums ${
                    falseRateOptimal ? 'text-[var(--verified-teal)]' : 'text-[var(--wire-red)]'
                  }`}
                >
                  {falseRatePct.toFixed(1)}% False Corroboration Rate
                </span>
              </div>

              <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
                <span className="font-data block text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Dataset Version
                </span>
                <span className="font-data mt-0.5 block truncate text-[13px] font-medium text-[var(--foreground)]">
                  {scorecard.dataset_version}
                </span>
              </div>

              <div className="min-w-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
                <span className="font-data block text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Methodology
                </span>
                <span className="font-data mt-0.5 block truncate text-[13px] font-medium text-[var(--foreground)]">
                  {scorecard.methodology_version}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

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
            <div
              key={spec.key}
              className="flex min-w-0 flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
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
                  className={`font-data shrink-0 text-[16px] font-semibold tabular-nums ${valueColor}`}
                >
                  {pct.toFixed(1)}%
                </span>
              </div>

              <div className="mt-3.5">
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
                      <div className="h-full w-1.5 rounded-full bg-[var(--verified-teal)]" />
                    ) : (
                      <div
                        className="h-full rounded-full bg-[var(--wire-red)] transition-[width] duration-300 ease-[var(--ease-out)]"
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
                      className={`h-full rounded-full transition-[width] duration-300 ease-[var(--ease-out)] ${barColor}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}

                <div className="font-data mt-1.5 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                  <span>{isInverted ? 'Target 0.0%' : 'Target 100.0%'}</span>
                  <span className={valueColor}>
                    {isOptimal ? 'Optimal' : isWarn ? 'Review' : 'Gate fail'}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 3. Interactive Case-by-Case Ledger */}
      <div className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-[22px] leading-tight text-[var(--foreground)]">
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
              className="font-data rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1 text-[11px] font-medium text-[var(--foreground-muted)] transition-colors hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
            >
              {allFilteredExpanded ? 'Collapse all' : 'Expand all'}
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Filter benchmark cases by category"
          className="mt-4 flex flex-wrap gap-1.5"
        >
          {CATEGORIES.map((cat) => {
            const count = categoryCounts.get(cat) ?? 0;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => setSelectedCategory(cat)}
                className={`font-data inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11.5px] transition-colors ${
                  active
                    ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--surface-elevated)]'
                    : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]'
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

        <div className="mt-4 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]">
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
                      className="flex w-full min-w-0 flex-col gap-2 px-4 py-3.5 text-left transition-colors hover:bg-[var(--surface)]/70 md:grid md:grid-cols-[76px_minmax(0,1fr)_164px_88px] md:items-center md:gap-3"
                    >
                      <div className="flex items-center justify-between gap-2 md:contents">
                        <span
                          className={`font-data inline-flex w-fit shrink-0 items-center justify-center rounded border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${
                            item.passed
                              ? 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]'
                              : 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]'
                          }`}
                        >
                          {item.passed ? 'PASS' : 'FAIL'}
                        </span>

                        <span className="font-data text-[11px] text-[var(--foreground-subtle)] md:hidden">
                          {isOpen ? 'Hide ▴' : 'Inspect ▾'}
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

                      <div className="font-data hidden text-right text-[11px] text-[var(--foreground-subtle)] md:block">
                        {isOpen ? 'Hide ▴' : 'Inspect ▾'}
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
                            className={`${item.specText ? 'mt-3' : ''} rounded-lg border border-[var(--wire-red)]/40 bg-[var(--wire-red)]/[0.07] p-3`}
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
                            className={`${item.specText ? 'mt-2' : ''} font-data text-[11.5px] text-[var(--verified-teal)]`}
                          >
                            ✓ Assertion passed with 0 failures on dataset {scorecard.dataset_version}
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
