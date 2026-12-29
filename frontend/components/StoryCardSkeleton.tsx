/**
 * Loading placeholder, shaped like the card it stands in for so the feed does
 * not reflow when real content arrives.
 *
 * Geometry mirrors FrontPage (opening svh split + full-width confirmed triptych)
 * and StoryCard (elevated editorial card row) to prevent layout shift.
 */
export default function StoryCardSkeleton({
  variant = 'standard',
}: {
  variant?: 'lead' | 'standard' | 'compact';
}) {
  if (variant === 'lead') {
    return (
      <div className="mb-10 space-y-6" aria-hidden="true">
        {/* Opening svh stage: Lead Hero matched flush with Moving Fastest rail */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21.5rem] xl:gap-8">
          <div className="skeleton h-[min(29rem,calc(100svh-var(--header-h)-10rem))] min-h-[23rem] w-full rounded-[var(--radius-card)] lg:h-[min(39.5rem,calc(100svh-var(--header-h)-8.25rem))] lg:min-h-[26rem]" />
          <div className="hidden h-[min(39.5rem,calc(100svh-var(--header-h)-8.25rem))] min-h-[26rem] flex-col justify-between rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 lg:flex">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3.5">
              <div className="skeleton h-6 w-36 rounded" />
              <div className="skeleton h-5 w-14 rounded-[var(--radius-pill)]" />
            </div>
            <div className="my-4 space-y-4">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex gap-3.5">
                  <div className="skeleton h-6 w-7 shrink-0 rounded" />
                  <div className="flex-1 space-y-2">
                    <div className="skeleton h-3.5 w-full rounded" />
                    <div className="skeleton h-3.5 w-2/3 rounded" />
                  </div>
                </div>
              ))}
            </div>
            <div className="border-t border-[var(--border)] pt-3">
              <div className="skeleton h-3.5 w-32 rounded" />
            </div>
          </div>
        </div>

        {/* Confirmed Triptych row */}
        <div className="grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="skeleton hidden aspect-[16/11] rounded-[var(--radius-card)] sm:block"
            />
          ))}
        </div>
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div
        className="space-y-2 border-b border-[var(--border)] py-3.5"
        aria-hidden="true"
      >
        <div className="skeleton h-3 w-24 rounded" />
        <div className="skeleton h-4 w-10/12 rounded" />
      </div>
    );
  }

  return (
    <div
      className="mb-3 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4 sm:p-5"
      aria-hidden="true"
    >
      <div className="flex gap-4 sm:gap-5">
        <div className="skeleton order-last aspect-square w-20 shrink-0 rounded-[8px] sm:order-first sm:aspect-[4/3] sm:w-40 md:w-44" />
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="skeleton h-3.5 w-40 rounded" />
            <div className="skeleton h-3 w-12 rounded" />
          </div>
          <div className="skeleton h-5 w-11/12 rounded" />
          <div className="skeleton h-5 w-2/3 rounded" />
          <div className="skeleton h-3.5 w-full max-w-lg rounded" />
        </div>
      </div>
    </div>
  );
}
