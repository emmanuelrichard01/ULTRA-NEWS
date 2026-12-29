import type { Metadata } from 'next';
import Link from 'next/link';

import { fetchCorrections } from '@/lib/api';
import { relativeTime } from '@/lib/time';

export const metadata: Metadata = {
  title: 'Corrections & Revisions Ledger',
  description:
    'Immutable public ledger of headline changes, material article edits, publisher corrections, and retractions captured across Ultra News’s monitored wire.',
  alternates: { canonical: '/corrections' },
};

export const revalidate = 120;

const REASONS = [
  { id: '', label: 'All revisions' },
  { id: 'correction', label: 'Corrections' },
  { id: 'retraction', label: 'Retractions' },
  { id: 'title_update', label: 'Headline updates' },
  { id: 'material_edit', label: 'Material edits' },
] as const;

const REASON_BADGE: Record<string, string> = {
  correction: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
  retraction: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
  title_update: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
  material_edit: 'border-[var(--accent)]/35 bg-[var(--accent)]/10 text-[var(--accent)]',
};

interface CorrectionsPageProps {
  searchParams?: Promise<{ reason?: string; story?: string }>;
}

export default async function CorrectionsPage({ searchParams }: CorrectionsPageProps) {
  const resolved = searchParams ? await searchParams : {};
  const activeReason = REASONS.some((r) => r.id === (resolved.reason || ''))
    ? (resolved.reason || '')
    : '';
  const storyFilter = typeof resolved.story === 'string' ? resolved.story : undefined;

  const data = await fetchCorrections({
    limit: 40,
    reason: activeReason || undefined,
    story: storyFilter,
  });

  const corrections = data?.corrections ?? [];

  return (
    <div className="mx-auto max-w-5xl pb-20">
      <header className="border-b border-[var(--border)] pb-8">
        <p className="eyebrow mb-4">Transparency Ledger · Immutable Revision Archive</p>
        <h1 className="text-display-2xl font-display animate-fade-in-up text-[var(--foreground)]">
          Corrections &amp; <span className="italic text-[var(--foreground-muted)]">revisions.</span>
        </h1>
        <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
          When a monitored newsroom updates a headline, corrects figures, or issues a retraction,
          Ultra News preserves the prior version immutably rather than silently overwriting the
          record.
        </p>

        <nav aria-label="Filter revisions by type" className="mt-6 flex flex-wrap gap-1.5">
          {REASONS.map((r) => {
            const active = r.id === activeReason;
            const href = r.id ? `/corrections?reason=${r.id}` : '/corrections';
            return (
              <Link
                key={r.id || 'all'}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`font-data rounded-full border px-3 py-1.5 text-[11.5px] transition-colors ${
                  active
                    ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                    : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                }`}
              >
                {r.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {corrections.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-body-lg text-[var(--foreground-muted)]">
            No {activeReason ? activeReason.replace('_', ' ') + 's' : 'revisions'} logged for this filter yet.
          </p>
          <p className="font-data mt-2 text-[12px] text-[var(--foreground-subtle)]">
            Prior snapshots are archived lazily whenever a monitored feed republishes a modified headline or body.
          </p>
        </div>
      ) : (
        <ol className="divide-y divide-[var(--border)]">
          {corrections.map((item) => {
            const badgeStyle =
              REASON_BADGE[item.version_reason] ??
              'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)]';
            return (
              <li key={`${item.article_id}-v${item.version_number}`} className="py-6">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`font-data rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${badgeStyle}`}>
                    {item.version_reason.replace(/_/g, ' ')}
                  </span>
                  <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                    v{item.version_number}
                  </span>
                  <Link
                    href={`/sources/${encodeURIComponent(item.publisher_domain)}`}
                    className="font-data text-[12px] font-semibold text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                  >
                    {item.outlet}
                  </Link>
                  <time
                    dateTime={item.captured_at}
                    suppressHydrationWarning
                    className="font-data text-[11px] text-[var(--foreground-subtle)]"
                  >
                    · captured {relativeTime(new Date(item.captured_at))}
                  </time>
                </div>

                <h2 className="font-display mt-2 text-[20px] leading-snug text-[var(--foreground)]">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="transition-colors hover:text-[var(--accent)]"
                  >
                    {item.revised_title}
                  </a>
                </h2>

                {item.correction_note && (
                  <p className="mt-2 border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/6 px-3 py-1.5 text-[13px] text-[var(--foreground-muted)]">
                    {item.correction_note}
                  </p>
                )}

                <div className="font-data mt-3 flex flex-wrap items-center gap-4 text-[11.5px] text-[var(--foreground-subtle)]">
                  {item.story_slug && (
                    <Link
                      href={`/story/${item.story_slug}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      Inspect story cluster: {item.story_title?.slice(0, 72) ?? item.story_slug} →
                    </Link>
                  )}
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[var(--foreground)] hover:underline"
                  >
                    Publisher article ↗
                  </a>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
