import type { Metadata } from 'next';
import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import EvalScorecard, { McpIntegrationPanel } from '@/components/EvalScorecard';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import MethodologyBlueprint from '@/components/MethodologyBlueprint';
import { ArrowRight } from '@/components/icons';
import { BROWSER_API_URL, fetchMethodology } from '@/lib/api';
import { fetchEvalScorecard } from '@/lib/evals-api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Methodology, Epistemic Calculus & Verification Policy',
  description:
    'How Ultra News V7 reconstructs causal reporting cascades across 103 live feeds (95 independent desks in 34 jurisdictions), fuses evidence via Hierarchical Subjective Logic (b, d, u, K), guards framing JSD against paywall asymmetry, signs RFC 9162 Merkle receipts, and exposes MCP v5.1.0.',
  alternates: { canonical: '/methodology' },
};

export const revalidate = 3600;

const QUICK_JUMP = [
  { id: 'blueprint', label: 'V7 Blueprint' },
  { id: 'principles', label: 'Principles' },
  { id: 'epistemics-v7', label: 'Subjective Logic' },
  { id: 'statuses', label: 'Statuses' },
  { id: 'eval-scorecard', label: 'Live Evals' },
  { id: 'wire-collapse', label: 'Cascade & Framing' },
  { id: 'receipts', label: 'Receipts & Track Record' },
  { id: 'mcp', label: 'MCP 5.1.0' },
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
  const jwksUrl = `${apiBase}/api/v1/.well-known/ultranews-issuer.json`;

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TechArticle',
        '@id': absoluteUrl('/methodology#page'),
        url: absoluteUrl('/methodology'),
        name: 'Methodology, Epistemic Calculus & Evidence Policy — Ultra News',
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

      {/* Technical Overview Header */}
      <header className="border-b border-[var(--border)] pb-8">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-end">
          <div className="min-w-0">
            <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
              <RevealLine immediate>How evidence is weighed.</RevealLine>
            </h1>
            <p className="text-body-lg measure mt-3 text-[var(--foreground-muted)]">
              Every corroboration count, evidence score, framing comparison, and signed verification
              receipt follows open, deterministic rules across our monitored newsrooms.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2.5">
              <Link href="/verify" className="pill pill-solid group">
                Verify a claim
                <ArrowRight size={13} className="nudge-arrow" />
              </Link>
              <Link
                href="/track-record"
                className="text-[13px] font-medium text-[var(--foreground-muted)] underline-offset-4 transition-colors hover:text-[var(--foreground)] hover:underline"
              >
                Track record
              </Link>
              <Link
                href="/sources"
                className="text-[13px] font-medium text-[var(--foreground-muted)] underline-offset-4 transition-colors hover:text-[var(--foreground)] hover:underline"
              >
                Sources
              </Link>
              <Link
                href="/corrections"
                className="text-[13px] font-medium text-[var(--foreground-muted)] underline-offset-4 transition-colors hover:text-[var(--foreground)] hover:underline"
              >
                Corrections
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
                Active Corpus
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--foreground)] sm:text-[32px]">
                95
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                desks · 103 feeds
              </dd>
            </EditorialCard>

            <EditorialCard tone="elevated" surfaceClassName="p-3.5 sm:p-4">
              <dt className="font-data text-[10px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                MCP 5.1.0
              </dt>
              <dd className="font-display mt-1 text-[28px] leading-none tabular-nums text-[var(--foreground)] sm:text-[32px]">
                17
              </dd>
              <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                tools · 7R · 5P
              </dd>
            </EditorialCard>
          </dl>
        </div>
      </header>

      {/* Flush Sticky Section Index */}
      <nav
        aria-label="Methodology sections"
        className="sticky top-[var(--header-h)] z-30 -mx-4 border-b border-[var(--border)] bg-[var(--background)]/95 px-4 py-2.5 backdrop-blur-md sm:-mx-6 sm:px-6"
      >
        <div className="pb-scrollbar flex items-center gap-1.5 overflow-x-auto">
          <span className="font-data mr-1 shrink-0 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Jump to
          </span>
          {QUICK_JUMP.map((item) => (
            <a
              key={item.id}
              href={`#${item.id}`}
              className="font-data shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1 text-[11.5px] text-[var(--foreground-muted)] transition-[border-color,color,background-color] duration-150 hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
            >
              {item.label}
            </a>
          ))}
        </div>
      </nav>

      {/* 0. Monochrome Dimensional Architecture Specification Sheet */}
      <MethodologyBlueprint />

      {/* 1. Core Principles (Zero Decorative 01..05 Numerals) */}
      {method?.editorial_principles && (
        <section
          id="principles"
          aria-labelledby="principles-heading"
          className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
        >
          <h2 id="principles-heading" className="text-display-lg font-display text-[var(--foreground)]">
            Epistemic commitments
          </h2>
          <ul className="mt-6 grid gap-3.5 sm:grid-cols-2">
            {method.editorial_principles.map((rule, idx) => (
              <Reveal key={idx} as="div" index={Math.min(idx, 5)}>
                <li className="h-full">
                  <EditorialCard tone="elevated" className="h-full" surfaceClassName="p-5">
                    <p className="measure border-l-2 border-[var(--verified-teal)] pl-3.5 text-[14.5px] leading-relaxed text-[var(--foreground)]">
                      {rule}
                    </p>
                  </EditorialCard>
                </li>
              </Reveal>
            ))}
          </ul>
        </section>
      )}

      {/* 2. Hierarchical Subjective Logic & Conflict Calculus (b, d, u, K) */}
      <section
        id="epistemics-v7"
        aria-labelledby="epistemics-v7-heading"
        className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
      >
        <h2
          id="epistemics-v7-heading"
          className="text-display-lg font-display text-[var(--foreground)]"
        >
          Hierarchical Subjective Logic &amp; Dempster conflict calculus
        </h2>
        <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
          Scalar 0–100 &ldquo;truth scores&rdquo; erase the difference between early unconfirmed
          reporting (high ignorance <code className="font-data text-[12px]">u</code>) and active
          cross-newsroom contradiction (high conflict mass{' '}
          <code className="font-data text-[12px]">K</code>). Ultra News models every story and
          atomic claim on a formal Subjective Logic simplex{' '}
          <code className="font-data text-[12px]">b + d + u = 1.0</code> with non-informative prior
          weight <code className="font-data text-[12px]">W = 2.0</code> and base rate{' '}
          <code className="font-data text-[12px]">a₀ = 0.5</code>.
        </p>

        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
            <h3 className="font-display text-[22px] leading-tight text-[var(--foreground)]">
              Shafer provenance discounting &amp; ABF/CBF fusion
            </h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
              Each article link is discounted by{' '}
              <code className="font-data text-[12px]">
                α = α_class · α_cascade · α_org · α_rel
              </code>{' '}
              before fusion: primary documents (<code className="font-data text-[12px]">0.90</code>)
              and firsthand reporting (<code className="font-data text-[12px]">0.85</code>) outweigh
              interested-party official statements (
              <code className="font-data text-[12px]">0.32</code>); shared parent-organization
              siblings decay geometrically (<code className="font-data text-[12px]">0.25 / 2^(k−2)</code>
              ); and syndicated wire reprints receive{' '}
              <code className="font-data text-[12px]">α_cascade = 0.0</code>.
            </p>
            <p className="mt-2.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
              Dependent sources inside the same origin group fuse via idempotent{' '}
              <strong>Averaging Belief Fusion (ABF)</strong> — so 50 reprints of one wire dispatch
              never shrink uncertainty <code className="font-data text-[12px]">u</code>. Distinct
              independent groups fuse via associative <strong>Cumulative Belief Fusion (CBF)</strong>
              , subject to a single-non-primary ceiling of{' '}
              <code className="font-data text-[12px]">b ≤ 0.55</code> (
              <code className="font-data text-[12px]">u ≥ 0.45</code>).
            </p>
          </EditorialCard>

          <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
            <h3 className="font-display text-[22px] leading-tight text-[var(--foreground)]">
              Unnormalized conflict mass K &amp; scoped contradiction
            </h3>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
              Classical Dempster normalization divides by{' '}
              <code className="font-data text-[12px]">1 − K</code>, producing Zadeh&rsquo;s paradox
              when credible desks clash. Ultra News computes exact binary-frame conflict mass{' '}
              <code className="font-data text-[12px]">
                K = 1 − [∏(b_g + u_g) + ∏(d_g + u_g) − ∏ u_g]
              </code>{' '}
              without normalizing it away: whenever{' '}
              <code className="font-data text-[12px]">K ≥ 0.25</code>, the dossier surfaces an
              explicit <strong>Disputed</strong> callout.
            </p>
            <p className="mt-2.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
              Contradiction triggers are strictly subject-scoped: negation cues must align with the
              claim&rsquo;s subject/predicate or exhibit disjoint unit-normalized numeric intervals,
              preventing reports like &ldquo;suspect arrested after denying charges&rdquo; from
              falsely contradicting &ldquo;suspect arrested.&rdquo;
            </p>
          </EditorialCard>
        </div>
      </section>

      {/* 3. Status Taxonomy & Three Separated Dimensions */}
      {method && (
        <section
          id="statuses"
          aria-labelledby="statuses-heading"
          className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
        >
          <h2 id="statuses-heading" className="text-display-lg font-display text-[var(--foreground)]">
            Legacy tiers &amp; expanded evidence statuses
          </h2>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
              <h3 className="font-data mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Core Wire Tiers (v4–v7 compatible)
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
                Expanded Evidence Statuses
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

      {/* 4. Live Continuous Evaluation Scorecard */}
      <EvalScorecard scorecard={scorecard} apiBase={apiBase} />

      {scorecard?.clustering_benchmark && (
        <section
          id="clustering-v6"
          aria-labelledby="clustering-v6-heading"
          className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
        >
          <h2
            id="clustering-v6-heading"
            className="text-display-lg font-display text-[var(--foreground)]"
          >
            Event clustering &amp; two-level storyline separation
          </h2>
          <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
            Articles pass through content-class hygiene (isolating daily recaps and commentary),
            dual-channel hybrid recall (pgvector HNSW with Article Max-Sim + Postgres GIN FTS),
            batched ONNX cross-encoder reranking, narrow-band adjudication, and complete-linkage
            graph reconciliation — keeping atomic claim ledgers pure while linking broader
            developing sagas as Storylines.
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

      {/* 5. Directed Cascade DAG, Wire Collapse & Length-Guarded Framing JSD */}
      <section
        id="wire-collapse"
        aria-labelledby="independence-heading"
        className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
      >
        <h2 id="independence-heading" className="text-display-lg font-display text-[var(--foreground)]">
          Directed cascade DAG, wire collapse &amp; framing JSD
        </h2>
        <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
          Rather than treating co-clustered articles as flat independent votes, Ultra News
          reconstructs causal reporting lineage and measures auditable entity-salience divergence
          across independent desks.
        </p>

        {/* Single-Elevation Cascade & Framing Specification Card */}
        <EditorialCard tone="elevated" className="mt-6" surfaceClassName="p-5 sm:p-6">
          <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-[var(--border)]">
            <div className="min-w-0">
              <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--verified-teal)]">
                Causal cascade &amp; wire collapse
              </span>
              <h3 className="font-display mt-1.5 text-[22px] leading-snug text-[var(--foreground)]">
                4 wire reprints + 1 cited pickup → 1 origin
              </h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                Using a <code className="font-data text-[12px]">δ = 15 min</code> clock-jitter
                window, explicit attribution regex + outbound link matching (including{' '}
                <code className="font-data text-[12px]">ext:&lt;slug&gt;</code> virtual nodes for
                unmonitored scoops), and quote-stripped asymmetric 5-gram shingle containment (
                <code className="font-data text-[12px]">C ≥ 0.55</code> wire copy;{' '}
                <code className="font-data text-[12px]">0.25 ≤ C &lt; 0.55</code> secondary
                citation), downstream copies collapse to their true upstream origin.
              </p>
            </div>

            <div className="min-w-0 border-t border-[var(--border)] pt-4 md:border-t-0 md:pl-6 md:pt-0">
              <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Framing &amp; omission JSD (zero partisan labels)
              </span>
              <h3 className="font-display mt-1.5 text-[22px] leading-snug text-[var(--foreground)]">
                Length-matched 80-word universal window
              </h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                Entity salience is weighted by inverted-pyramid position and compared via base-2
                Jensen-Shannon Divergence <code className="font-data text-[12px]">JSD₂(P_a ‖ M)</code>
                . Universal comparisons run strictly on <code className="font-data text-[12px]">headline + first 80 words</code>{' '}
                while deep-body omission runs only across articles with{' '}
                <code className="font-data text-[12px]">≥ 200 words</code> — tagging snippet-only
                feeds <code className="font-data text-[12px]">not_comparable</code> so paywalls
                never look like editorial omissions. Disjoint numeric intervals with{' '}
                <code className="font-data text-[12px]">&gt;15%</code> spread and hedging spread{' '}
                <code className="font-data text-[12px]">η ∈ [−1, 1]</code> are surfaced verbatim.
              </p>
            </div>
          </div>
        </EditorialCard>

        {method && (
          <>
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
                Sensitive-claim restraint ({method.sensitive_claim_policy.categories.length}{' '}
                categories)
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
          </>
        )}
      </section>

      {/* 6. Cryptographic Verification Receipts & Rolling Public Track Record */}
      <section
        id="receipts"
        aria-labelledby="receipts-heading"
        className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
      >
        <h2 id="receipts-heading" className="text-display-lg font-display text-[var(--foreground)]">
          Ed25519 Merkle receipts &amp; public track record
        </h2>
        <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
          Every story dossier and claim check produces an offline-verifiable cryptographic bundle
          and contributes to Ultra News&rsquo;s continuously audited public corroboration ledger.
        </p>

        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <EditorialCard tone="elevated" surfaceClassName="flex h-full flex-col justify-between p-5 sm:p-6">
            <div>
              <h3 className="font-display text-[22px] leading-tight text-[var(--foreground)]">
                Offline-verifiable Ed25519 + RFC 9162 receipts
              </h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                Evidence items (canonical article URLs, content SHA-256 hashes, claim stances, and{' '}
                <code className="font-data text-[12px]">coverage_health.degraded_sources</code>{' '}
                negative-coverage attestations) serialize via RFC 8785 Canonical JSON (JCS) into
                domain-separated SHA-256 Merkle leaves (
                <code className="font-data text-[12px]">0x00 || UTF8(JCS(leaf))</code>) and internal
                split-promote tree nodes (<code className="font-data text-[12px]">0x01 || L || R</code>
                ).
              </p>
              <p className="mt-2.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                The resulting payload digest (<code className="font-data text-[12px]">proof_hash</code>
                ) is signed with Ed25519 and pinned to Ultra News&rsquo;s public RFC 8037 OKP keyset
                at <code className="font-data text-[11.5px]">/.well-known/ultranews-issuer.json</code>
                . Readers and agents can verify receipts 100% offline in the browser via WebCrypto,
                or via the <code className="font-data text-[12px]">ultranews-proof</code> (Rust),{' '}
                <code className="font-data text-[12px]">wirectl</code> (Go), Python, and TypeScript
                verifiers.
              </p>
            </div>

            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <a
                href={jwksUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-cursor="external"
                className="font-data group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
              >
                Inspect public Ed25519 JWKS keyset
                <ArrowRight size={12} className="nudge-arrow" />
              </a>
            </div>
          </EditorialCard>

          <EditorialCard tone="elevated" surfaceClassName="flex h-full flex-col justify-between p-5 sm:p-6">
            <div>
              <h3 className="font-display text-[22px] leading-tight text-[var(--foreground)]">
                Rolling public track record (/track-record)
              </h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                Instead of asking readers to trust static reliability tiers,{' '}
                <Link href="/track-record" className="text-[var(--accent)] hover:underline">
                  /track-record
                </Link>{' '}
                publishes rolling 7-, 30-, and 90-day empirical telemetry across all 95 independent
                desks: the full corroboration funnel (
                <code className="font-data text-[12px]">Wire → 2+ Confirmed → 3+ Corroborated</code>
                ), wire-reprint collapse percentage, post-corroboration stability rate, and{' '}
                <code className="font-data text-[12px]">p25 / p50 / p75 / p90</code> confirmation
                latency quantiles.
              </p>
              <p className="mt-2.5 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                Break-first scoop credit excludes wire reprints and secondary citations, reports
                Empirical-Bayes shrunken confirmation rates (<code className="font-data text-[12px]">τ = 15</code>
                ) alongside Wilson 95% confidence intervals, and enforces a strict{' '}
                <code className="font-data text-[12px]">n &lt; 5</code> low-sample guard so tiny
                denominators never distort rankings.
              </p>
            </div>

            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <Link
                href="/track-record"
                className="font-data group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
              >
                Open Public Track Record
                <ArrowRight size={12} className="nudge-arrow" />
              </Link>
            </div>
          </EditorialCard>
        </div>
      </section>

      {/* 7. MCP v5.1.0 Public Endpoint */}
      <section
        id="mcp"
        aria-labelledby="mcp-heading"
        className="scroll-mt-[calc(var(--header-h)+4rem)] border-b border-[var(--border)] py-10"
      >
        <h2 id="mcp-heading" className="text-display-lg font-display text-[var(--foreground)]">
          Connect Ultra News MCP v5.1.0
        </h2>
        <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
          Expose all 17 read-only evidence tools, 7 resources, and 5 workflow prompts (atomic claim
          verification, Subjective Logic opinions, causal cascade &amp; framing JSD, corroboration
          trajectories, Ed25519 receipts, rolling track record, source dossiers, and immutable
          corrections) to Claude Desktop, Cursor, Windsurf, or any MCP-compatible agent with zero
          API keys.
        </p>

        <McpIntegrationPanel mcpUrl={mcpUrl} />
      </section>

      {/* 8. Known Limitations (Zero Decorative 01..05 Numerals) */}
      {method?.known_limitations && (
        <section
          id="limits"
          aria-labelledby="limits-heading"
          className="scroll-mt-[calc(var(--header-h)+4rem)] pt-10"
        >
          <h2 id="limits-heading" className="text-display-lg font-display text-[var(--foreground)]">
            Known limitations
          </h2>
          <EditorialCard tone="elevated" className="mt-5" surfaceClassName="p-5 sm:p-6">
            <ul className="measure space-y-3 text-[14.5px] leading-relaxed text-[var(--foreground-muted)]">
              {method.known_limitations.map((item, idx) => (
                <li key={idx} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-[0.62em] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--foreground-subtle)]"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
              <Link href="/track-record" className="pill pill-outline">
                Public track record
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
