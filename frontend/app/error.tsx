"use client";

import { useEffect } from 'react';
import Link from 'next/link';

import { BrandGlyph } from '@/components/BrandMark';
import { EditorialCard, RevealLine } from '@/components/EditorialMotion';
import { ArrowRight } from '@/components/icons';
import { attemptChunkRecovery, isChunkLoadError } from '@/lib/chunkRecovery';

/**
 * Route error boundary with one-shot deploy-crossing self-healing.
 *
 * Stale JS chunk errors automatically trigger a single guarded reload.
 * Transient backend cold starts present a calm, dignified editorial recovery card.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (isChunkLoadError(error) && attemptChunkRecovery()) {
      return;
    }
    console.error('[route error]', error);
  }, [error]);

  return (
    <div className="mx-auto flex min-h-[calc(100svh-var(--header-h)-6rem)] w-full max-w-2xl items-center justify-center py-8">
      <EditorialCard
        tone="elevated"
        className="w-full"
        surfaceClassName="p-7 text-center sm:p-12"
      >
        <div className="mx-auto mb-6 flex justify-center">
          <BrandGlyph size={44} variant="animated" />
        </div>

        <p className="eyebrow justify-center">The line went quiet</p>

        <h1 className="text-display-xl font-display mt-4 text-balance text-[var(--foreground)]">
          <RevealLine immediate>We couldn&rsquo;t load this page</RevealLine>
        </h1>

        <p className="text-body-lg mx-auto mt-4 max-w-md text-pretty text-[var(--foreground-muted)]">
          The wire room hit an unexpected interruption. Retrying usually works if the service was
          briefly waking up or updating.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="pill pill-solid group cursor-pointer"
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="transition-transform duration-500 ease-[var(--ease-out)] group-hover:-rotate-180"
            >
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </svg>
            Try again
          </button>
          <Link href="/" className="pill pill-outline group">
            Return to The Wire
            <ArrowRight className="nudge-arrow" size={13} />
          </Link>
        </div>

        {(error.digest || error.message) && (
          <details className="mx-auto mt-8 max-w-md text-left">
            <summary className="font-data cursor-pointer select-none text-center text-[11px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)] transition-colors duration-200 hover:text-[var(--foreground)]">
              Technical digest
            </summary>
            <div className="font-data mt-3 space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5 text-[11.5px] leading-relaxed text-[var(--foreground-muted)]">
              {error.digest && (
                <p className="break-all">
                  <span className="text-[var(--foreground-subtle)]">Digest: </span>
                  <span className="text-[var(--foreground)]">{error.digest}</span>
                </p>
              )}
              {error.message && (
                <p className="break-words">
                  <span className="text-[var(--foreground-subtle)]">Detail: </span>
                  <span>{error.message}</span>
                </p>
              )}
            </div>
          </details>
        )}
      </EditorialCard>
    </div>
  );
}
