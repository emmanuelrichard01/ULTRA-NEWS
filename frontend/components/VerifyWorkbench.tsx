"use client";

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useGlassPointer } from '@/components/LiquidGlass';
import { verifyClaim } from '@/lib/api';
import { relativeTime } from '@/lib/time';
import type { ClaimVerificationResult, VerificationSubClaim } from '@/lib/types';

/**
 * Interactive Atomic Claim Verification Workbench (Blueprint §4.4).
 *
 * Splits compound headlines into atomic propositions, checks each against
 * independent reporting origins (collapsing wire reprints), separates
 * evidence strength from freshness and coverage completeness, and never
 * labels `not_seen_on_wire` as false.
 */

const STATUS_STYLE: Record<string, { label: string; badge: string }> = {
  corroborated: {
    label: 'Corroborated',
    badge: 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]',
  },
  developing: {
    label: 'Developing',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
  },
  partially_supported: {
    label: 'Partially supported',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
  },
  disputed: {
    label: 'Disputed',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
  },
  contradicted: {
    label: 'Contradicted',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
  },
  unsupported: {
    label: 'Attributed only',
    badge: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
  },
  single_source_unconfirmed: {
    label: 'Single source',
    badge: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
  },
  not_seen_on_wire: {
    label: 'Not seen on wire',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-subtle)]',
  },
};

const STANCE_COLOR: Record<string, string> = {
  supports: 'text-[var(--verified-teal)]',
  contradicts: 'text-[var(--wire-red)]',
  attributes: 'text-[var(--signal-amber)]',
  mentions: 'text-[var(--foreground-subtle)]',
};

function verificationToMarkdown(res: ClaimVerificationResult): string {
  const lines = [
    `# Claim Verification Dossier`,
    '',
    `- **Input claim:** ${res.claim}`,
    `- **Verdict (legacy):** ${res.verdict}`,
    `- **Expanded status:** ${res.expanded_status}`,
    `- **Evidence strength:** ${res.evidence_strength}`,
    `- **Freshness:** ${res.freshness}`,
    `- **Coverage completeness:** ${res.coverage_completeness}`,
    `- **Methodology:** ${res.methodology_version}`,
    `- **Checked at:** ${res.generated_at}`,
    '',
    `## Assessment`,
    res.note,
    '',
  ];

  if (res.syndication_warning) {
    lines.push(`> ${res.syndication_warning}`, '');
  }

  if (res.sub_claims.length > 0) {
    lines.push(`## Atomic Sub-Claims (${res.sub_claims.length})`);
    res.sub_claims.forEach((sc, i) => {
      lines.push(
        `${i + 1}. **[${sc.expanded_status}]** ${sc.text} (${sc.independence_group_count} independent reporting origin${sc.independence_group_count === 1 ? '' : 's'}, strength: ${sc.evidence_strength})`
      );
      for (const ev of sc.evidence_sample ?? []) {
        lines.push(`   - [${ev.stance}] **${ev.outlet}** (${ev.origin}) — ${ev.span_excerpt || ev.url}`);
      }
    });
    lines.push('');
  }

  if (res.related_matches.length > 0) {
    lines.push(`## Matched Wire Clusters`);
    for (const m of res.related_matches) {
      lines.push(
        `- **${m.title}** — ${m.independent_count} publishers (${m.original_reporting_count ?? m.independent_count} original) · /story/${m.slug}`
      );
    }
    lines.push('');
  }

  if (res.limitations.length > 0) {
    lines.push(`## Limitations`);
    for (const lim of res.limitations) lines.push(`- ${lim}`);
  }
  return lines.join('\n');
}

function downloadText(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SubClaimRow({ sub, index }: { sub: VerificationSubClaim; index: number }) {
  const [open, setOpen] = useState(index === 0);
  const style = STATUS_STYLE[sub.expanded_status] ?? STATUS_STYLE[sub.status] ?? STATUS_STYLE.not_seen_on_wire;
  const evidence = sub.evidence_sample ?? [];

  return (
    <li className="border-b border-[var(--border)] py-5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
          #{index + 1}
        </span>
        <span className={`font-data rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${style.badge}`}>
          {style.label}
        </span>
        <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
          Strength: <strong className="text-[var(--foreground)]">{sub.evidence_strength}</strong>
        </span>
        <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
          · {sub.independence_group_count} independent {sub.independence_group_count === 1 ? 'origin' : 'origins'}
        </span>
        {sub.primary_source_only && (
          <span className="font-data rounded bg-[var(--signal-amber)]/12 px-1.5 py-0.5 text-[10.5px] text-[var(--signal-amber)]">
            Official / attributed only
          </span>
        )}
      </div>

      <p className="mt-2.5 text-[15px] leading-relaxed text-[var(--foreground)]">{sub.text}</p>

      {evidence.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="font-data text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
          >
            {open ? `Hide ${evidence.length} evidence link${evidence.length === 1 ? '' : 's'} ▴` : `Inspect ${evidence.length} evidence link${evidence.length === 1 ? '' : 's'} ▾`}
          </button>

          {open && (
            <ul className="mt-3 space-y-2.5 border-l border-[var(--border)] pl-4">
              {evidence.map((ev, i) => (
                <li key={`${ev.url}-${i}`} className="text-[13px]">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className={`font-data text-[11px] font-semibold uppercase ${STANCE_COLOR[ev.stance] ?? 'text-[var(--foreground-muted)]'}`}>
                      {ev.stance}
                    </span>
                    <Link
                      href={`/sources/${encodeURIComponent(ev.publisher_domain)}`}
                      className="font-medium text-[var(--foreground)] hover:underline"
                    >
                      {ev.outlet}
                    </Link>
                    <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                      {ev.is_syndicated
                        ? `wire reprint${ev.wire_credit ? ` (${ev.wire_credit})` : ''}`
                        : ev.origin === 'primary_source'
                          ? 'primary source'
                          : 'original reporting'}
                    </span>
                    <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                      · {ev.independence_group_id}
                    </span>
                  </div>
                  {ev.span_excerpt && (
                    <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
                      “{ev.span_excerpt}”
                    </p>
                  )}
                  <a
                    href={ev.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-data mt-0.5 inline-block text-[11px] text-[var(--accent)] hover:underline"
                  >
                    Read source article ↗
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

interface VerifyWorkbenchProps {
  initialQuery?: string;
  examples: { label: string; claim: string }[];
}

export default function VerifyWorkbench({ initialQuery = '', examples }: VerifyWorkbenchProps) {
  const [claim, setClaim] = useState(initialQuery);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClaimVerificationResult | null>(null);
  const [copied, setCopied] = useState(false);
  const buttonPointer = useGlassPointer<HTMLButtonElement>();

  const runCheck = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setError('Enter a headline or factual claim (at least 3 characters).');
      return;
    }
    setClaim(trimmed);
    setLoading(true);
    setError(null);
    try {
      const data = await verifyClaim(trimmed, 5);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify claim right now.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialQuery.trim().length >= 3) {
      void runCheck(initialQuery);
    }
    // Only auto-run once when arriving via `/verify?q=...`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runCheck(claim);
  };

  const handleCopyMd = async () => {
    if (!result) return;
    const md = verificationToMarkdown(result);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      downloadText('ultra-news-verification.md', md, 'text/markdown;charset=utf-8');
    }
  };

  const overallStyle = result
    ? STATUS_STYLE[result.expanded_status] ?? STATUS_STYLE[result.verdict] ?? STATUS_STYLE.not_seen_on_wire
    : null;

  return (
    <div className="mt-8">
      <form onSubmit={handleSubmit} className="glass-panel rounded-2xl border border-[var(--border-strong)] p-4 sm:p-5">
        <label htmlFor="claim-input" className="eyebrow mb-2.5 block">
          Paste a headline, quote, or compound claim
        </label>
        <textarea
          id="claim-input"
          rows={3}
          maxLength={500}
          value={claim}
          onChange={(e) => setClaim(e.target.value)}
          placeholder="e.g. Central bank held benchmark rates steady while inflation slowed for a third consecutive month"
          className="w-full resize-y rounded-xl border border-[var(--border)] bg-[var(--background)] px-3.5 py-2.5 text-[15px] leading-relaxed text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:border-[var(--foreground)] focus:outline-none"
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
            {claim.length}/500 chars · Splits compound claims atomically
          </span>
          <button
            {...buttonPointer}
            type="submit"
            disabled={loading}
            className="pill pill-solid disabled:opacity-60"
          >
            {loading ? 'Checking wire evidence…' : 'Verify against wire'}
          </button>
        </div>

        {/* One-click curated examples */}
        {examples.length > 0 && (
          <div className="mt-4 border-t border-[var(--border)] pt-3.5">
            <p className="font-data mb-2 text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
              Try an example
            </p>
            <div className="flex flex-wrap gap-2">
              {examples.map((ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => void runCheck(ex.claim)}
                  className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-left text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                >
                  {ex.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </form>

      {error && (
        <div
          role="alert"
          className="mt-5 border-l-2 border-[var(--wire-red)] bg-[var(--wire-red)]/8 px-4 py-3 text-[13.5px] text-[var(--foreground)]"
        >
          {error}
        </div>
      )}

      {result && overallStyle && (
        <section aria-label="Verification results" className="mt-8 space-y-8">
          {/* Overall Assessment Banner */}
          <div className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`font-data rounded-full border px-3 py-1 text-[12px] font-semibold ${overallStyle.badge}`}>
                    {overallStyle.label}
                  </span>
                  {result.expanded_status !== result.verdict && (
                    <span className="font-data rounded-full border border-[var(--border)] px-2.5 py-0.5 text-[11px] text-[var(--foreground-subtle)]">
                      Legacy tier: {result.verdict}
                    </span>
                  )}
                  {result.sensitive_category && (
                    <span className="font-data rounded-full border border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 px-2.5 py-0.5 text-[11px] text-[var(--signal-amber)]">
                      Sensitive: {result.sensitive_category.replace(/_/g, ' ')}
                    </span>
                  )}
                </div>

                {/* Separated dimensions (Blueprint §7.1) */}
                <dl className="font-data flex flex-wrap gap-x-5 gap-y-1 pt-1 text-[11.5px] text-[var(--foreground-muted)]">
                  <div>
                    <dt className="inline text-[var(--foreground-subtle)]">Evidence strength: </dt>
                    <dd className="inline font-semibold text-[var(--foreground)]">{result.evidence_strength}</dd>
                  </div>
                  <div>
                    <dt className="inline text-[var(--foreground-subtle)]">Freshness: </dt>
                    <dd className="inline font-semibold text-[var(--foreground)]">{result.freshness}</dd>
                  </div>
                  <div>
                    <dt className="inline text-[var(--foreground-subtle)]">Coverage: </dt>
                    <dd className="inline font-semibold text-[var(--foreground)]">{result.coverage_completeness}</dd>
                  </div>
                  <div>
                    <dt className="inline text-[var(--foreground-subtle)]">Method: </dt>
                    <dd className="inline text-[var(--foreground)]">{result.methodology_version}</dd>
                  </div>
                </dl>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyMd()}
                  className="font-data rounded-full border border-[var(--border)] px-3 py-1 text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                >
                  {copied ? '✓ Copied MD' : 'Copy MD'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadText(
                      'ultra-news-verification.json',
                      JSON.stringify(result, null, 2),
                      'application/json;charset=utf-8'
                    )
                  }
                  className="font-data rounded-full border border-[var(--border)] px-3 py-1 text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                >
                  Export JSON
                </button>
              </div>
            </div>

            <p className="text-body-md mt-4 text-[var(--foreground)]">{result.note}</p>

            {result.syndication_warning && (
              <p className="mt-3 border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/8 px-3.5 py-2 text-[12.5px] text-[var(--foreground-muted)]">
                {result.syndication_warning}
              </p>
            )}
          </div>

          {/* Atomic Sub-Claims Breakdown */}
          {result.sub_claims.length > 0 && (
            <div className="border-t border-[var(--border)] pt-6">
              <div className="flex items-baseline justify-between gap-4">
                <div>
                  <p className="eyebrow">Atomic proposition breakdown</p>
                  <h2 className="text-display-md font-display mt-1 text-[var(--foreground)]">
                    Each claim, evaluated separately
                  </h2>
                </div>
                <span className="font-data text-[12px] text-[var(--foreground-subtle)]">
                  {result.sub_claims.length} {result.sub_claims.length === 1 ? 'proposition' : 'propositions'}
                </span>
              </div>
              <ol className="mt-4 divide-y divide-[var(--border)]">
                {result.sub_claims.map((sc, idx) => (
                  <SubClaimRow key={`${sc.text}-${idx}`} sub={sc} index={idx} />
                ))}
              </ol>
            </div>
          )}

          {/* Matched Wire Room Story Clusters */}
          {result.related_matches.length > 0 && (
            <div className="border-t border-[var(--border)] pt-6">
              <p className="eyebrow">Matched Wire Room clusters</p>
              <h2 className="text-display-md font-display mt-1 text-[var(--foreground)]">
                Underlying stories in the archive
              </h2>
              <ul className="mt-4 grid gap-4 sm:grid-cols-2">
                {result.related_matches.map((m) => {
                  const orig = m.original_reporting_count ?? m.independent_count;
                  return (
                    <li
                      key={m.slug}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--border-hover)]"
                    >
                      <div className="font-data flex flex-wrap items-center gap-2 text-[11px] text-[var(--foreground-subtle)]">
                        <span className="uppercase">{m.status}</span>
                        <span>· {m.independent_count} publishers ({orig} original)</span>
                        {m.verified_event_match && (
                          <span className="text-[var(--verified-teal)]">· Event verified</span>
                        )}
                      </div>
                      <Link
                        href={`/story/${m.slug}`}
                        className="font-display mt-1.5 block text-[19px] leading-snug text-[var(--foreground)] hover:underline"
                      >
                        {m.title}
                      </Link>
                      {m.outlets && m.outlets.length > 0 && (
                        <p className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                          {m.outlets.join(' · ')}
                        </p>
                      )}
                      {m.last_updated_at && (
                        <p className="font-data mt-1 text-[10.5px] text-[var(--foreground-subtle)]">
                          Updated {relativeTime(new Date(m.last_updated_at))}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Epistemic Limitations & Caveats */}
          {result.limitations.length > 0 && (
            <div className="border-t border-[var(--border)] pt-6">
              <p className="eyebrow mb-2">Limitations & epistemic boundaries</p>
              <ul className="space-y-1.5 text-[13px] text-[var(--foreground-muted)]">
                {result.limitations.map((lim, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-[var(--foreground-subtle)]" aria-hidden="true">·</span>
                    <span>{lim}</span>
                  </li>
                ))}
              </ul>
              <p className="font-data mt-4 text-[11px] text-[var(--foreground-subtle)]">
                Full scoring definitions and syndication rules:{' '}
                <Link href="/methodology" className="text-[var(--accent)] hover:underline">
                  Read Methodology ↗
                </Link>
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
