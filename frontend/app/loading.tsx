import { BrandGlyph } from '@/components/BrandMark';
import StoryCardSkeleton from '@/components/StoryCardSkeleton';

/**
 * Route-level loading state.
 *
 * Pairs a calm, centered editorial calibration header (animated BrandGlyph +
 * subtle hairline sweep) with geometry that mirrors the front page so content
 * settles in place without a jarring horizontal or vertical jump.
 */
export default function Loading() {
  return (
    <div
      className="mx-auto w-full max-w-[var(--page-max)] min-w-0"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading stories…</span>

      {/* Calm editorial calibration indicator */}
      <div className="mb-6 flex flex-col items-center justify-center gap-3 border-b border-[var(--border)] pb-5 pt-1 text-center">
        <BrandGlyph size={36} variant="animated" />
        <div className="w-40 max-w-full">
          <div className="progress-hairline" aria-hidden="true" />
        </div>
        <p className="font-data text-[11px] uppercase tracking-[0.12em] text-[var(--foreground-subtle)]">
          Loading the wire
        </p>
      </div>

      {/* Lead hero + ranked rail skeleton matching FrontPage proportions */}
      <StoryCardSkeleton variant="lead" />

      {/* Feed list skeleton */}
      <div className="mx-auto mt-10 max-w-5xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
          <div className="skeleton h-6 w-48 rounded" />
          <div className="skeleton h-8 w-56 rounded-[var(--radius-pill)]" />
        </div>
        {Array.from({ length: 4 }).map((_, i) => (
          <StoryCardSkeleton key={i} variant="standard" />
        ))}
      </div>
    </div>
  );
}
