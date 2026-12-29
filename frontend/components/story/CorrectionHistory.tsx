import SourceLogo from '@/components/SourceLogo';
import type { ArticleCorrection, CoverageHealth } from '@/lib/types';

/**
 * CorrectionHistory & Methodology Disclosure.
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
      className="scroll-mt-[calc(var(--header-h)+4rem)] border-t border-[var(--border)] pt-9 pb-2"
    >
      {hasCorrections && (
        <div className="mb-8 rounded-[var(--radius-card)] border border-[var(--accent-secondary)]/30 bg-[var(--accent-secondary)]/[0.06] p-4 sm:p-5">
          <h2 className="text-label mb-3 flex items-center gap-2 text-[var(--accent-secondary)]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-secondary)]"
              aria-hidden="true"
            />
            Corrections &amp; revision history ({corrections!.length})
          </h2>
          <ul className="space-y-3">
            {corrections!.map((c, idx) => {
              const meta = REASON_LABELS[c.version_reason] ?? REASON_LABELS.material_edit;
              return (
                <li key={`${c.article_id}-${c.version_number}-${idx}`} className="text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`font-data rounded-[var(--radius-chip)] border px-1.5 py-0.5 text-[10.5px] ${meta.accent}`}>
                      {meta.label} · v{c.version_number}
                    </span>
                    <a
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-cursor="external"
                      className="font-data inline-flex items-center gap-1.5 font-semibold text-[var(--foreground)] hover:text-[var(--accent)]"
                    >
                      <SourceLogo domain={c.url} name={c.outlet} size="xs" />
                      <span>{c.outlet}</span>
                    </a>
                    <time
                      dateTime={c.captured_at}
                      className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]"
                    >
                      {new Date(c.captured_at).toLocaleString('en-GB', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <p className="mt-1 leading-relaxed text-[var(--foreground-muted)]">
                    {c.correction_note || c.revised_title}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <h2 id="methodology-heading" className="eyebrow mb-3.5">
        Methodology &amp; coverage limitations
      </h2>
      <div className="grid divide-y divide-[var(--border)] rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]/65 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <p className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Methodology
          </p>
          <p className="font-data mt-1 text-[12.5px] font-medium text-[var(--foreground)]">
            {methodologyVersion || 'evidence-graph-v1'}
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--foreground-muted)]">
            Counts independent reporting origins, not syndicated reprints.
          </p>
        </div>

        <div className="p-4">
          <p className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Signal dimensions
          </p>
          <p className="font-data mt-1 text-[12.5px] font-medium text-[var(--foreground)]">
            Evidence: {evidenceStrength || 'moderate'} · Freshness: {freshness || 'recent'}
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--foreground-muted)]">
            Corroboration reflects independent agreement, never absolute certainty.
          </p>
        </div>

        <div className="p-4">
          <p className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
            Monitoring completeness
          </p>
          <p className="font-data mt-1 text-[12.5px] font-medium tabular-nums text-[var(--foreground)]">
            {coverageHealth
              ? `${coverageHealth.healthy_sources}/${coverageHealth.active_sources} active feeds healthy (${coverageHealth.coverage_completeness})`
              : 'Monitored English & regional feeds'}
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--foreground-muted)]">
            {coverageHealth?.sources_incomplete && coverageHealth.coverage_note
              ? coverageHealth.coverage_note
              : 'Paywalled outlets may be indexed from excerpts; absence on the wire is not proof of falsehood.'}
          </p>
        </div>
      </div>
    </section>
  );
}
