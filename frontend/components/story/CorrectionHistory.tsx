import type { ArticleCorrection, CoverageHealth } from '@/lib/types';

/**
 * CorrectionHistory & Methodology Disclosure (Blueprint §10.1 items 9–10).
 *
 * Surfaces captured publisher corrections, retractions, and headline updates
 * alongside explicit methodology version and monitoring-completeness disclosures.
 */

const REASON_LABELS: Record<string, { label: string; accent: string }> = {
  retraction: { label: 'Retraction', accent: 'text-[var(--wire-red)] border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10' },
  correction: { label: 'Correction', accent: 'text-[var(--accent-secondary)] border-[var(--accent-secondary)]/40 bg-[var(--accent-secondary)]/10' },
  title_update: { label: 'Headline revised', accent: 'text-[var(--foreground-muted)] border-[var(--border-strong)] bg-[var(--surface)]' },
  material_edit: { label: 'Updated copy', accent: 'text-[var(--foreground-muted)] border-[var(--border-strong)] bg-[var(--surface)]' },
};

export default function CorrectionHistory({
  corrections,
  methodologyVersion,
  coverageHealth,
  evidenceStrength,
  freshness,
}: {
  corrections?: ArticleCorrection[];
  methodologyVersion?: string;
  coverageHealth?: CoverageHealth;
  evidenceStrength?: string;
  freshness?: string;
}) {
  const hasCorrections = Boolean(corrections && corrections.length > 0);

  return (
    <section
      id="methodology"
      aria-labelledby="methodology-heading"
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t border-[var(--border)] py-10"
    >
      {hasCorrections && (
        <div className="mb-8 border-l-2 border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/[0.06] p-4">
          <h2 className="text-label mb-3 text-[var(--accent-secondary)]">
            Corrections & revision history ({corrections!.length})
          </h2>
          <ul className="space-y-3">
            {corrections!.map((c, idx) => {
              const meta = REASON_LABELS[c.version_reason] ?? REASON_LABELS.material_edit;
              return (
                <li key={`${c.article_id}-${c.version_number}-${idx}`} className="text-[12.5px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`font-data rounded border px-1.5 py-0.5 text-[10.5px] ${meta.accent}`}>
                      {meta.label} · v{c.version_number}
                    </span>
                    <a
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-data font-semibold text-[var(--foreground)] hover:text-[var(--accent)]"
                    >
                      {c.outlet}
                    </a>
                    <time
                      dateTime={c.captured_at}
                      className="font-data text-[11px] text-[var(--foreground-subtle)]"
                    >
                      {new Date(c.captured_at).toLocaleString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <p className="mt-1 text-[var(--foreground-muted)]">
                    {c.correction_note || c.revised_title}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <h2 id="methodology-heading" className="eyebrow mb-3">
        Methodology & coverage limitations
      </h2>
      <div className="grid gap-4 border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-3">
        <div>
          <p className="font-data text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
            Methodology
          </p>
          <p className="font-data mt-1 text-[12.5px] text-[var(--foreground)]">
            {methodologyVersion || 'evidence-graph-v1'}
          </p>
          <p className="mt-1 text-[11.5px] text-[var(--foreground-muted)]">
            Counts independent reporting origins, not syndicated reprints.
          </p>
        </div>

        <div>
          <p className="font-data text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
            Signal dimensions
          </p>
          <p className="font-data mt-1 text-[12.5px] text-[var(--foreground)]">
            Evidence: {evidenceStrength || 'moderate'} · Freshness: {freshness || 'recent'}
          </p>
          <p className="mt-1 text-[11.5px] text-[var(--foreground-muted)]">
            Corroboration reflects independent agreement, never absolute certainty.
          </p>
        </div>

        <div>
          <p className="font-data text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
            Monitoring completeness
          </p>
          <p className="font-data mt-1 text-[12.5px] text-[var(--foreground)]">
            {coverageHealth
              ? `${coverageHealth.healthy_sources}/${coverageHealth.active_sources} active feeds healthy (${coverageHealth.coverage_completeness})`
              : 'Monitored English & regional feeds'}
          </p>
          <p className="mt-1 text-[11.5px] text-[var(--foreground-muted)]">
            {coverageHealth?.sources_incomplete && coverageHealth.coverage_note
              ? coverageHealth.coverage_note
              : 'Paywalled outlets may be indexed from excerpts; absence on the wire is not proof of falsehood.'}
          </p>
        </div>
      </div>
    </section>
  );
}
