import SuggestedQuestions from './story/SuggestedQuestions';
import { formatModelName } from '@/lib/text';
import type { AISummary } from '@/lib/types';

/**
 * IntelligenceBrief — what the sources collectively say, and where they conflict.
 *
 * Set in a calm 65ch reading column (`mode-read`), disclosing machine synthesis
 * plainly and surfacing inter-newsroom discrepancies with quiet archival framing.
 */

interface IntelligenceBriefProps {
  aiSummary?: AISummary | null;
  synthesisStatus?: 'idle' | 'pending' | 'completed' | 'failed';
  sourceCount: number;
  independentCount: number;
  fallbackSummary?: string;
  /** For scoped suggested questions. */
  slug?: string;
  title?: string;
  /** Kept for backwards compatibility with callers. */
  listenText?: string;
}

export default function IntelligenceBrief({
  aiSummary,
  synthesisStatus,
  sourceCount,
  independentCount,
  fallbackSummary,
  slug,
  title,
}: IntelligenceBriefProps) {
  if (synthesisStatus === 'pending') {
    return (
      <section className="py-8">
        <p className="text-label mb-3 text-[var(--foreground-subtle)]">
          Synthesising brief…
        </p>
        <div className="max-w-[65ch] space-y-2.5">
          <div className="skeleton h-5 w-11/12 rounded" />
          <div className="skeleton h-5 w-3/4 rounded" />
        </div>
      </section>
    );
  }

  // No brief yet — show the lead excerpt rather than an empty region.
  if (!aiSummary?.consensus_lead) {
    if (!fallbackSummary) return null;
    return (
      <section className="py-8">
        <p className="text-label mb-3 text-[var(--foreground-subtle)]">Lead excerpt</p>
        <p className="max-w-[65ch] text-[17px] leading-[1.7] text-[var(--foreground)]">
          {fallbackSummary}
        </p>
      </section>
    );
  }

  const { consensus_lead, outlet_claims, discrepancies, primary_alignment, model } = aiSummary;
  const openQuestions = aiSummary.open_questions ?? [];
  const hasDiscrepancies = Boolean(discrepancies?.length);

  const isModelWritten =
    aiSummary.synthesis_type === 'llm' &&
    Boolean(model) &&
    model !== 'extractive-fallback' &&
    model !== 'system-fallback';

  return (
    <section
      aria-labelledby="brief-heading"
      className="py-6 transition-colors data-[story-audio-active=true]:rounded-[var(--radius-card)] data-[story-audio-active=true]:bg-[var(--accent)]/[0.03] data-[story-audio-active=true]:px-3"
    >
      <h2 id="brief-heading" className="eyebrow mb-4">
        {isModelWritten ? 'What the sources say' : 'Lead reporting'}
      </h2>

      <p
        className={`max-w-[65ch] font-display text-pretty text-[var(--foreground)] ${
          consensus_lead.length > 200
            ? 'text-[clamp(1.22rem,1.2vw+0.8rem,1.42rem)] leading-[1.42]'
            : 'text-[clamp(1.38rem,1.4vw+0.85rem,1.72rem)] leading-[1.32]'
        }`}
      >
        {consensus_lead}
      </p>

      <p className="font-data mt-4 max-w-[65ch] text-[11px] leading-relaxed text-[var(--foreground-subtle)]">
        {isModelWritten
          ? `Synthesised by ${formatModelName(model)} from ${sourceCount} ${sourceCount === 1 ? 'article' : 'articles'} across ${independentCount} independent ${independentCount === 1 ? 'outlet' : 'outlets'}. Not human-edited. Check against the sources below.`
          : 'Taken from the earliest report. No summary has been generated for this story yet.'}
      </p>

      <div className="mt-7 max-w-[65ch] space-y-4">
        {hasDiscrepancies && (
          <div
            id="discrepancies"
            className="scroll-mt-[calc(var(--header-h)+4rem)] rounded-[var(--radius-card)] border border-[var(--accent-secondary)]/30 bg-[var(--accent-secondary)]/[0.06] px-4 py-4 sm:px-5"
          >
            <h3 className="text-label mb-2.5 flex items-center gap-2 text-[var(--accent-secondary)]">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent-secondary)]"
                aria-hidden="true"
              />
              Where outlets disagree
            </h3>
            <ul className="space-y-2 text-[14.5px] leading-[1.6] text-[var(--foreground)]">
              {discrepancies!.map((item, i) => (
                <li key={i} className="flex gap-2.5">
                  <span aria-hidden="true" className="text-[var(--accent-secondary)]">
                    ·
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {openQuestions.length > 0 && (
          <div
            id="questions"
            className="scroll-mt-[calc(var(--header-h)+4rem)] rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-4 sm:px-5"
          >
            <h3 className="text-label mb-2.5 flex items-center gap-2 text-[var(--foreground-muted)]">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--foreground-subtle)]"
                aria-hidden="true"
              />
              Still unanswered
            </h3>
            <ul className="space-y-2 text-[14.5px] leading-[1.6] text-[var(--foreground)]">
              {openQuestions.map((item, i) => (
                <li key={i} className="flex gap-2.5">
                  <span aria-hidden="true" className="font-display text-[var(--foreground-subtle)]">
                    ?
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {primary_alignment && (
          <div
            id="primary"
            className="scroll-mt-[calc(var(--header-h)+4rem)] rounded-[var(--radius-card)] border border-[var(--accent)]/25 bg-[var(--accent)]/[0.05] px-4 py-4 sm:px-5"
          >
            <h3 className="text-label mb-1.5 flex items-center gap-2 text-[var(--accent)]">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
                aria-hidden="true"
              />
              Against primary sources
            </h3>
            <p className="text-[14.5px] leading-[1.62] text-[var(--foreground-muted)]">
              {primary_alignment}
            </p>
          </div>
        )}
      </div>

      {outlet_claims && outlet_claims.length > 0 && (
        <details className="group mt-6 max-w-[65ch]">
          <summary className="text-label cursor-pointer list-none text-[var(--foreground-muted)] transition-colors marker:content-[''] hover:text-[var(--foreground)]">
            <span className="inline-flex items-center gap-1.5">
              What each outlet emphasised
              <svg
                width="11"
                height="11"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                className="transition-transform duration-200 group-open:rotate-180"
                aria-hidden="true"
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </span>
          </summary>
          <ul className="mt-3.5 space-y-3 border-l border-[var(--border)] pl-4">
            {outlet_claims.map((claim, i) => (
              <li key={i}>
                <span className="font-data text-[12px] font-semibold text-[var(--foreground)]">
                  {claim.source}
                </span>
                <p className="mt-0.5 text-[14px] leading-[1.6] text-[var(--foreground-muted)]">
                  {claim.claim}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}

      {slug && title && (
        <div className="max-w-[65ch]">
          <SuggestedQuestions questions={aiSummary.suggested_questions ?? []} slug={slug} title={title} />
        </div>
      )}
    </section>
  );
}
