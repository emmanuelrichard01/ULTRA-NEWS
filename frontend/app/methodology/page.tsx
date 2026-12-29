import type { Metadata } from 'next';
import Link from 'next/link';

import EvalScorecard from '@/components/EvalScorecard';
import { fetchMethodology } from '@/lib/api';
import { fetchEvalScorecard } from '@/lib/evals-api';

export const metadata: Metadata = {
  title: 'Methodology & Evidence Policy',
  description:
    'How Ultra News collapses syndicated wire copies, separates primary assertions from independent confirmation, handles sensitive claims, and exposes its read-only MCP v5.0.0 contract.',
  alternates: { canonical: '/methodology' },
};

export const revalidate = 900;

export default async function MethodologyPage() {
  const [method, scorecard] = await Promise.all([
    fetchMethodology(),
    fetchEvalScorecard(),
  ]);
  const apiBase = (process.env.NEXT_PUBLIC_API_URL || 'https://ultra-news-emc.koyeb.app').replace(/\/+$/, '');
  const mcpUrl = `${apiBase}/api/v1/mcp`;

  return (
    <div className="mx-auto max-w-5xl pb-20">
      <header className="border-b border-[var(--border)] pb-8">
        <p className="eyebrow mb-4">
          Editorial &amp; Technical Specification · {method?.methodology_version ?? 'evidence-graph-v1'}
        </p>
        <h1 className="text-display-2xl font-display animate-fade-in-up text-[var(--foreground)]">
          How evidence is <span className="italic text-[var(--foreground-muted)]">weighed.</span>
        </h1>
        <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
          Ultra News does not assign opaque truth percentages. Every status badge, corroboration
          count, and briefing line follows deterministic, inspectable rules published openly below.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href="/verify" className="pill pill-solid">
            Verify a claim →
          </Link>
          <Link href="/rss" className="pill pill-outline">
            Explore source registry
          </Link>
          <Link href="/corrections" className="pill pill-outline">
            Corrections ledger
          </Link>
        </div>
      </header>

      {/* 0. Live Continuous Evaluation Scorecard */}
      <EvalScorecard scorecard={scorecard} apiBase={apiBase} />

      {/* 1. Core Principles */}
      {method?.editorial_principles && (
        <section aria-labelledby="principles-heading" className="border-b border-[var(--border)] py-10">
          <p className="eyebrow">Non-negotiable rules</p>
          <h2 id="principles-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Five epistemic commitments
          </h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2">
            {method.editorial_principles.map((rule, idx) => (
              <li
                key={idx}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
              >
                <span className="font-data text-[11px] font-semibold text-[var(--accent)]">
                  0{idx + 1}
                </span>
                <p className="mt-1.5 text-[14.5px] leading-relaxed text-[var(--foreground)]">
                  {rule}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* 2. Status Taxonomy */}
      {method && (
        <section aria-labelledby="statuses-heading" className="border-b border-[var(--border)] py-10">
          <p className="eyebrow">Claim status model</p>
          <h2 id="statuses-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Legacy tiers &amp; expanded evidence statuses
          </h2>

          <div className="mt-6 grid gap-8 lg:grid-cols-2">
            <div>
              <h3 className="font-data mb-3 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Core Wire Tiers (v4/v5 compatible)
              </h3>
              <dl className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {Object.entries(method.legacy_claim_statuses).map(([key, desc]) => (
                  <div key={key} className="py-3.5">
                    <dt className="font-data text-[12.5px] font-semibold text-[var(--foreground)]">
                      {key}
                    </dt>
                    <dd className="mt-1 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                      {desc}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <div>
              <h3 className="font-data mb-3 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Expanded Evidence Statuses (v5)
              </h3>
              <dl className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {Object.entries(method.expanded_claim_statuses).map(([key, desc]) => (
                  <div key={key} className="py-3.5">
                    <dt className="font-data text-[12.5px] font-semibold text-[var(--foreground)]">
                      {key}
                    </dt>
                    <dd className="mt-1 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                      {desc}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>
      )}

      {/* 3. Separated Dimensions */}
      {method?.evaluation_dimensions && (
        <section aria-labelledby="dimensions-heading" className="border-b border-[var(--border)] py-10">
          <p className="eyebrow">No single opaque score</p>
          <h2 id="dimensions-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Three separate evaluation dimensions
          </h2>
          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            {(
              [
                ['Evidence strength', method.evaluation_dimensions.evidence_strength],
                ['Coverage completeness', method.evaluation_dimensions.coverage_completeness],
                ['Freshness', method.evaluation_dimensions.freshness],
              ] as const
            ).map(([title, entries]) => (
              <div
                key={title}
                className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
              >
                <h3 className="font-display text-[20px] text-[var(--foreground)]">{title}</h3>
                <dl className="mt-3 space-y-2.5">
                  {Object.entries(entries).map(([k, v]) => (
                    <div key={k}>
                      <dt className="font-data text-[11.5px] font-semibold uppercase text-[var(--accent)]">
                        {k}
                      </dt>
                      <dd className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                        {v}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. Independence & Sensitive Claims */}
      {method && (
        <section aria-labelledby="independence-heading" className="border-b border-[var(--border)] py-10">
          <p className="eyebrow">Independence &amp; restraint</p>
          <h2 id="independence-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
            Wire syndication collapse &amp; sensitive claims
          </h2>
          <dl className="mt-6 grid gap-5 sm:grid-cols-2">
            {Object.entries(method.independence_policy).map(([k, v]) => (
              <div key={k} className="border-l-2 border-[var(--border-strong)] pl-4">
                <dt className="font-data text-[11.5px] font-semibold uppercase tracking-wider text-[var(--foreground)]">
                  {k.replace(/_/g, ' ')}
                </dt>
                <dd className="mt-1 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                  {v}
                </dd>
              </div>
            ))}
          </dl>

          <div className="mt-8 rounded-xl border border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/[0.06] p-5">
            <p className="font-data text-[11px] font-semibold uppercase tracking-wider text-[var(--signal-amber)]">
              Sensitive-claim policy ({method.sensitive_claim_policy.categories.length} categories)
            </p>
            <p className="mt-2 text-[14px] leading-relaxed text-[var(--foreground)]">
              {method.sensitive_claim_policy.rule}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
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
      <section aria-labelledby="mcp-heading" className="border-b border-[var(--border)] py-10">
        <p className="eyebrow">AI Agent Integration · Model Context Protocol</p>
        <h2 id="mcp-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
          Connect Ultra News MCP v5.0.0
        </h2>
        <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
          Expose all 13 read-only evidence tools (atomic claim verification, newsroom comparison,
          dual event/publication timelines, regional briefings, source profiles, and corrections)
          to Claude Desktop, Cursor, Windsurf, or any MCP-compatible agent with zero API keys.
        </p>
        <pre className="font-data mt-4 overflow-x-auto rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 text-[12px] leading-relaxed text-[var(--foreground)]">
{JSON.stringify(
  {
    mcpServers: {
      'ultra-news': {
        url: mcpUrl,
      },
    },
  },
  null,
  2
)}
        </pre>
      </section>

      {/* 6. Known Limitations */}
      {method?.known_limitations && (
        <section aria-labelledby="limits-heading" className="pt-10">
          <p className="eyebrow">Honest boundaries</p>
          <h2 id="limits-heading" className="text-display-md font-display mt-1 text-[var(--foreground)]">
            Known limitations
          </h2>
          <ul className="mt-4 space-y-2.5 text-[14px] leading-relaxed text-[var(--foreground-muted)]">
            {method.known_limitations.map((item, idx) => (
              <li key={idx} className="flex gap-2.5">
                <span className="font-data text-[var(--foreground-subtle)]">·</span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
