"use client";

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk } from '@/components/AskProvider';
import { ArrowRight } from '@/components/icons';

/**
 * Questions this story's reporting can answer, written with the brief.
 *
 * Generated alongside the brief rather than on demand, so they cost nothing
 * extra and are specific to the story ("Who voted against the resolution?")
 * where a fixed list could only be generic. Each one opens Ask scoped to this
 * story and asks immediately.
 */
export default function SuggestedQuestions({
  questions,
  slug,
  title,
}: {
  questions: string[];
  slug: string;
  title: string;
}) {
  const { open } = useAsk();
  if (questions.length === 0) return null;

  return (
    <div className="mt-8">
      <p className="mb-3 flex items-center gap-2 text-[var(--accent)]">
        <AskSparkle />
        <span className="text-label">Ask the reporting</span>
      </p>
      <ul className="flex flex-col gap-2">
        {questions.map((q) => (
          <li key={q}>
            <button
              type="button"
              data-cursor="ask"
              onClick={() => open({ story: { slug, title }, query: q })}
              className="group flex w-full items-center gap-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3 text-left text-[14px] leading-snug text-[var(--foreground)] transition-[border-color,background-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] hover:border-[var(--border-strong)] hover:shadow-[var(--shadow-sm)] active:scale-[0.992]"
            >
              <span className="min-w-0 flex-1">{q}</span>
              <ArrowRight className="nudge-arrow shrink-0 text-[var(--foreground-subtle)]" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
