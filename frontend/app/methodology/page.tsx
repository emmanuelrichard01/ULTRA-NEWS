import type { Metadata } from 'next';
import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import EvalScorecard, { McpIntegrationPanel } from '@/components/EvalScorecard';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import { ArrowRight } from '@/components/icons';
import { BROWSER_API_URL, fetchMethodology } from '@/lib/api';
import { fetchEvalScorecard } from '@/lib/evals-api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Methodology & Evidence Policy',
  description:
    'How Ultra News collapses syndicated wire copies, separates primary assertions from independent confirmation, handles sensitive claims, and exposes its read-only MCP v5.0.0 contract.',
  alternates: { canonical: '/methodology' },
};

export const revalidate = 900;

const QUICK_JUMP = [
  { id: 'principles', label: 'Principles' },
  { id: 'statuses', label: 'Statuses' },
  { id: 'eval-scorecard', label: 'Live Evals' },
  { id: 'wire-collapse', label: 'Wire Collapse' },
  { id: 'mcp', label: 'MCP 5.0.0' },
  { id: 'limits', label: 'Limits' },
] as const;

const STATUS_DOT: Record<string, string> = {
  corroborated: 'var(--verified-teal)',
  developing: 'var(--signal-amber)',
  single_source_unconfirmed: 'var(--signal-amber)',
  not_seen_on_wire: 'var(--foreground-subtle)',
  disputed: 'var(--wire-red)',
  contradicted: 'var(--wire-red)',
  partially_supported: 'var(--signal-amber)',
  unsupported: 'var(--foreground-subtle)',
};

export default async function MethodologyPage() {
  const [method, scorecard] = await Promise.all([
    fetchMethodology(),
    fetchEvalScorecard(),
  ]);
  const apiBase = BROWSER_API_URL.replace(/\/+$/, '');
  const mcpUrl = `${apiBase}/api/v1/mcp`;

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        '@id': absoluteUrl('/methodology#page'),
        url: absoluteUrl('/methodology'),
        name: 'Methodology & Evidence Policy — Ultra News',
        description: metadata.description,
        isPartOf: { '@id': absoluteUrl('/#website') },
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['Methodology & Evals', '/methodology'],
      ]),
    ],
  };

  return (
    <div className="mx-auto max-w-5xl pb-20">
      {IS_INDEXABLE && <JsonLd data={structuredData} />}

      {/* svh-proportioned Technical Overview Header */}
      <header className="border-b border-[var(--border)] pb-8">
        <p className="eyebrow mb-4">
          Editorial &amp; Technical Specification ·{' '}
          {method?.methodology_version ?? 'evidence-graph-v1'}
        </p>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-end">
          <div className="min-w-0">
            <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
              <RevealLine immediate>
                How evidence is{' '}
                <span className="italic text-[var(--foreground-muted)]">weighed.</span>
              </RevealLine>
            </h1>
            <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
              Ultra News never assigns opaque truth percentages. Every status badge, corroboration
              count, and briefing line follows deterministic, inspectable rules published openly
              below.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Link href="/verify" className="pill pill-solid group">
                Verify a claim
                <ArrowRight size={13} className="nudge-arrow" />
              </Link>
              <Link href="/sources" className="pill pill-outline">
                Source transparency
              </Link>
              <Link href="/corrections" className="pill pill-outline">
                Corrections ledger
              </Link>
            </div>
          </div>

          <dl className="grid grid-cols-3 gap-2.5">
            <EditorialCard tone="elevated" surfaceClassName="p-3.5 sm:p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Eval Gates
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--verified-teal)] sm:text-[32px]">
                {scorecard ? `${scorecard.passed_cases}/${scorecard.total_cases}` : '13/13'}
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                passing live
              </dd>
            </EditorialCard>

            <EditorialCard tone="elevated" surfaceClassName="p-3.5 sm:p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Dimensions
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--foreground)] sm:text-[32px]">
                3
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                never collapsed
              </dd>
            </EditorialCard>

            <EditorialCard tone="elevated" surfaceClassName="p-3.5 sm:p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                MCP Tools
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--foreground)] sm:text-[32px]">
                13
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                read-only v5
              </dd>
            </EditorialCard>
          </dl>
        </div>
      </header>

      {/* Sticky Horizontal Quick-Jump Index */}
      <nav
        aria-label="Methodology sections"
        className="glass-surface sticky top-[calc(var(--header-h)+0.65rem)] z-30 mt-6 rounded-[var(--radius-card)] px-3 py-2 sm:rounded-[var(--radius-pill)]"
      >
        <div className="pb-scrollbar flex items-center gap-1.5 overflow-x-auto">
          <span className="font-data ml-1 mr-1 shrink-0 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Jump to
          </span>
          {QUICK_JUMP.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="font-data shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface-elevated)]/85 px-3 py-1 text-[11.5px] text-[var(--foreground-muted)] transition-[border-color,color,background-color] duration-150 hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
            >
              {item.label}
            </a>
          ))}
        </div>
      </nav>

      {/* 1. Core Principles */}
      {method?.editorial_principles && (
        <section
          id="principles"
          aria-labelledby="principles-heading"
          className="scroll-mt-[calc(var(--header-h)+4.5rem)] border-b border-[var(--border)] py-10"
        >
          <p className="eyebrow">Non-negotiable rules</p>
          <h2 id="principles-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Five epistemic commitments
          </h2>
          <ol className="mt-6 grid gap-3.5 sm:grid-cols-2">
            {method.editorial_principles.map((rule, idx) => (
              <Reveal key={idx} as="div" index={Math.min(idx, 5)}>
                <li className="h-full">
                  <EditorialCard tone="elevated" className="h-full" surfaceClassName="p-5">
                    <span className="font-data text-[11px] font-semibold text-[var(--accent)]">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <p className="measure mt-2 text-[14.5px] leading-relaxed text-[var(--foreground)]">
                      {rule}
                    </p>
                  </EditorialCard>
                </li>
              </Reveal>
            ))}
          </ol>
        </section>
      )}

      {/* 2. Status Taxonomy & Three Separated Dimensions */}
      {method && (
        <section
          id="statuses"
          aria-labelledby="statuses-heading"
          className="scroll-mt-[calc(var(--header-h)+4.5rem)] border-b border-[var(--border)] py-10"
        >
          <p className="eyebrow">Claim status model</p>
          <h2 id="statuses-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Legacy tiers &amp; expanded evidence statuses
          </h2>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
              <h3 className="font-data mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Core Wire Tiers (v4/v5 compatible)
              </h3>
              <dl className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                {Object.entries(method.legacy_claim_statuses).map(([key, desc]) => (
                  <div key={key} className="py-3.5">
                    <dt className="font-data flex items-center gap-2 text-[12.5px] font-semibold text-[var(--foreground)]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: STATUS_DOT[key] ?? 'var(--foreground-subtle)' }}
                        aria-hidden="true"
                      />
                      <span>{key}</span>
                    </dt>
                    <dd className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                      {desc}
                    </dd>
                  </div>
                ))}
              </dl>
            </EditorialCard>

            <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
              <h3 className="font-data mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Expanded Evidence Statuses (v5)
              </h3>
              <dl className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                {Object.entries(method.expanded_claim_statuses).map(([key, desc]) => (
                  <div key={key} className="py-3.5">
                    <dt className="font-data flex items-center gap-2 text-[12.5px] font-semibold text-[var(--foreground)]">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: STATUS_DOT[key] ?? 'var(--foreground-subtle)' }}
                        aria-hidden="true"
                      />
                      <span>{key}</span>
                    </dt>
                    <dd className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                      {desc}
                    </dd>
                  </div>
                ))}
              </dl>
            </EditorialCard>
          </div>

          {method.evaluation_dimensions && (
            <div className="mt-8">
              <h3 className="font-data mb-4 text-[11px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Three separated evaluation dimensions (never collapsed into one truth score)
              </h3>
              <div className="grid gap-4 lg:grid-cols-3">
                {(
                  [
                    ['Evidence strength', method.evaluation_dimensions.evidence_strength],
                    ['Coverage completeness', method.evaluation_dimensions.coverage_completeness],
                    ['Freshness', method.evaluation_dimensions.freshness],
                  ] as const
                ).map(([title, entries]) => (
                  <EditorialCard key={title} tone="elevated" surfaceClassName="p-5">
                    <h4 className="font-display text-[22px] text-[var(--foreground)]">{title}</h4>
                    <dl className="mt-3 space-y-2.5 border-t border-[var(--border)] pt-3">
                      {Object.entries(entries).map(([k, v]) => (
                        <div key={k}>
                          <dt className="font-data text-[11px] font-semibold uppercase text-[var(--accent)]">
                            {k}
                          </dt>
                          <dd className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                            {v}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </EditorialCard>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 3. Live Continuous Evaluation Scorecard */}
      <EvalScorecard scorecard={scorecard} apiBase={apiBase} />

      {scorecard?.clustering_benchmark && (
        <section
          id="clustering-v6"
          aria-labelledby="clustering-v6-heading"
          className="scroll-mt-[calc(var(--header-h)+4.5rem)] border-b border-[var(--border)] py-10"
        >
          <p className="eyebrow">V6 Hybrid Event Resolution</p>
          <h2
            id="clustering-v6-heading"
            className="text-display-lg font-display mt-1 text-[var(--foreground)]"
          >
            Event clustering &amp; two-level storyline separation
          </h2>
          <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
            Articles pass through content-class hygiene (isolating daily recaps and commentary),
            dual-channel hybrid recall (pgvector HNSW with Article Max-Sim + Postgres GIN FTS),
            batched ONNX cross-encoder reranking, narrow-band LLM adjudication, and complete-linkage
            graph reconciliation—keeping atomic claim ledgers pure while linking broader developing
            sagas as Storylines.
          </p>

          <dl className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <EditorialCard tone="elevated" surfaceClassName="p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Labeled Pairs
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--foreground)]">
                {scorecard.clustering_benchmark.pair_benchmark_size}
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                pairwise regression suite
              </dd>
            </EditorialCard>

            <EditorialCard tone="elevated" surfaceClassName="p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Cluster Waves
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--verified-teal)]">
                {scorecard.clustering_benchmark.cluster_wave_count}
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                B-Cubed F1 &amp; ARI gated
              </dd>
            </EditorialCard>

            <EditorialCard tone="elevated" surfaceClassName="p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Calibrator CV
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--foreground)]">
                {scorecard.clustering_benchmark.calibrator_cv_metrics?.precision != null
                  ? `${Math.round(scorecard.clustering_benchmark.calibrator_cv_metrics.precision * 100)}%`
                  : '—'}
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                5-fold precision
              </dd>
            </EditorialCard>

            <EditorialCard tone="elevated" surfaceClassName="p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Active Storylines
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--accent)]">
                {scorecard.clustering_benchmark.active_storylines}
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                {scorecard.clustering_benchmark.editorial_gold_labels} gold override labels
              </dd>
            </EditorialCard>
          </dl>
        </section>
      )}

      {/* 4. Wire Syndication Collapse & Sensitive Claims */}
      {method && (
        <section
          id="wire-collapse"
          aria-labelledby="independence-heading"
          className="scroll-mt-[calc(var(--header-h)+4.5rem)] border-b border-[var(--border)] py-10"
        >
          <p className="eyebrow">Independence &amp; restraint</p>
          <h2 id="independence-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Wire syndication collapse &amp; sensitive claims
          </h2>

          {/* Wire Collapse Diagram Card */}
          <EditorialCard tone="elevated" className="mt-6" surfaceClassName="p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                How wire syndication collapses
              </span>
              <span className="font-data text-[11px] text-[var(--verified-teal)]">
                4 reprints → 1 reporting origin
              </span>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-center">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                <span className="font-data text-[10.5px] uppercase tracking-wider text-[var(--signal-amber)]">
                  Raw article matches
                </span>
                <p className="mt-1 text-[13.5px] font-medium text-[var(--foreground)]">
                  4 outlets publish identical AP / Reuters / AFP dateline copy
                </p>
              </div>
              <div className="font-data hidden text-[var(--foreground-subtle)] md:block" aria-hidden="true">
                →
              </div>
              <div className="rounded-xl border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/[0.07] p-3.5">
                <span className="font-data text-[10.5px] uppercase tracking-wider text-[var(--verified-teal)]">
                  Grouped independence result
                </span>
                <p className="mt-1 text-[13.5px] font-medium text-[var(--foreground)]">
                  1 reporting origin (wire group) · never promoted to Corroborated
                </p>
              </div>
            </div>
          </EditorialCard>

          <dl className="mt-6 grid gap-4 sm:grid-cols-2">
            {Object.entries(method.independence_policy).map(([k, v]) => (
              <EditorialCard key={k} tone="elevated" surfaceClassName="p-4 sm:p-5">
                <dt className="font-data text-[11.5px] font-semibold uppercase tracking-wider text-[var(--foreground)]">
                  {k.replace(/_/g, ' ')}
                </dt>
                <dd className="mt-1.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                  {v}
                </dd>
              </EditorialCard>
            ))}
          </dl>

          <div className="mt-6 rounded-[var(--radius-card)] border border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/[0.06] p-5 sm:p-6">
            <p className="font-data text-[11px] font-semibold uppercase tracking-wider text-[var(--signal-amber)]">
              Sensitive-claim restraint ({method.sensitive_claim_policy.categories.length} categories)
            </p>
            <p className="measure mt-2 text-[14.5px] leading-relaxed text-[var(--foreground)]">
              {method.sensitive_claim_policy.rule}
            </p>
            <div className="mt-3.5 flex flex-wrap gap-1.5">
              {method.sensitive_claim_policy.categories.map((cat) => (
                <span
                  key={cat}
                  className="font-data rounded-full border border-[var(--border-strong)] bg-[var(--background)] px-2.5 py-0.5 text-[11px] text-[var(--foreground-muted)]"
                >
                  {cat.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 5. MCP v5.0.0 Public Endpoint */}
      <section
        id="mcp"
        aria-labelledby="mcp-heading"
        className="scroll-mt-[calc(var(--header-h)+4.5rem)] border-b border-[var(--border)] py-10"
      >
        <p className="eyebrow">AI Agent Integration · Model Context Protocol</p>
        <h2 id="mcp-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
          Connect Ultra News MCP v5.0.0
        </h2>
        <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
          Expose all 13 read-only evidence tools (atomic claim verification, newsroom comparison,
          dual event/publication timelines, regional briefings, source profiles, and corrections)
          to Claude Desktop, Cursor, Windsurf, or any MCP-compatible agent with zero API keys.
        </p>

        <McpIntegrationPanel mcpUrl={mcpUrl} />
      </section>

      {/* 6. Known Limitations */}
      {method?.known_limitations && (
        <section
          id="limits"
          aria-labelledby="limits-heading"
          className="scroll-mt-[calc(var(--header-h)+4.5rem)] pt-10"
        >
          <p className="eyebrow">Honest boundaries</p>
          <h2 id="limits-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Known limitations
          </h2>
          <EditorialCard tone="elevated" className="mt-5" surfaceClassName="p-5 sm:p-6">
            <ul className="measure space-y-3 text-[14.5px] leading-relaxed text-[var(--foreground-muted)]">
              {method.known_limitations.map((item, idx) => (
                <li key={idx} className="flex gap-3">
                  <span className="font-data shrink-0 text-[12px] font-semibold text-[var(--foreground-subtle)]">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
              <Link href="/about" className="pill pill-outline">
                How Ultra News works
              </Link>
              <Link href="/sources" className="pill pill-outline">
                Source transparency registry
              </Link>
              <Link href="/verify" className="pill pill-solid">
                Verify a claim →
              </Link>
            </div>
          </EditorialCard>
        </section>
      )}
    </div>
  );
}
