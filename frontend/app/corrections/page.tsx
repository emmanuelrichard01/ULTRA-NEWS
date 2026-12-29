import type { Metadata } from 'next';
import Link from 'next/link';

import { BrandGlyph } from '@/components/BrandMark';
import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import SourceLogo from '@/components/SourceLogo';
import { ArrowRight } from '@/components/icons';
import { fetchCorrections } from '@/lib/api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';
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

const REASON_STYLE: Record<string, { label: string; badge: string; dot: string }> = {
  correction: {
    label: 'Correction',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
    dot: 'bg-[var(--signal-amber)]',
  },
  retraction: {
    label: 'Retraction',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
    dot: 'bg-[var(--wire-red)]',
  },
  title_update: {
    label: 'Headline update',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
    dot: 'bg-[var(--foreground-subtle)]',
  },
  material_edit: {
    label: 'Material edit',
    badge: 'border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]',
    dot: 'bg-[var(--verified-teal)]',
  },
};

function formatUtcStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

interface CorrectionsPageProps {
  searchParams?: Promise<{ reason?: string; story?: string }>;
}

export default async function CorrectionsPage({ searchParams }: CorrectionsPageProps) {
  const resolved = searchParams ? await searchParams : {};
  const activeReason = REASONS.some((r) => r.id === (resolved.reason || ''))
    ? (resolved.reason || '')
    : '';
  const storyFilter = typeof resolved.story === 'string' && resolved.story.trim()
    ? resolved.story.trim()
    : undefined;

  const data = await fetchCorrections({
    limit: 40,
    reason: activeReason || undefined,
    story: storyFilter,
  });

  const corrections = data?.corrections ?? [];
  const totalCount = data?.count ?? corrections.length;

  const countsByReason = corrections.reduce<Record<string, number>>((acc, item) => {
    acc[item.version_reason] = (acc[item.version_reason] ?? 0) + 1;
    return acc;
  }, {});

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': absoluteUrl('/corrections#page'),
        url: absoluteUrl('/corrections'),
        name: 'Corrections & Revisions Ledger',
        description: metadata.description,
        isPartOf: { '@id': absoluteUrl('/#website') },
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['Corrections Ledger', '/corrections'],
      ]),
    ],
  };

  return (
    <div className="mx-auto max-w-5xl pb-20">
      {IS_INDEXABLE && <JsonLd data={structuredData} />}

      {/* svh-proportioned Accountability Header */}
      <header className="border-b border-[var(--border)] pb-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="eyebrow">Transparency Ledger · Immutable Revision Archive</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-data rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1 text-[11px] font-medium tabular-nums text-[var(--foreground)]">
              {totalCount.toLocaleString()} {totalCount === 1 ? 'entry' : 'entries'} logged
            </span>
            {data?.methodology_version && (
              <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[10.5px] text-[var(--foreground-subtle)]">
                {data.methodology_version}
              </span>
            )}
          </div>
        </div>

        <h1 className="text-display-2xl font-display mt-4 text-balance text-[var(--foreground)]">
          <RevealLine immediate>
            Corrections &amp;{' '}
            <span className="italic text-[var(--foreground-muted)]">revisions.</span>
          </RevealLine>
        </h1>

        <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
          When a monitored newsroom updates a headline, amends figures, or issues a retraction,
          Ultra News preserves the archived snapshot immutably rather than overwriting the record.
        </p>

        {/* Live Filter Rail + Ledger Breakdown */}
        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <nav
            aria-label="Filter revisions by type"
            className="glass-track flex max-w-full flex-wrap items-center gap-1 rounded-[var(--radius-card)] p-1 sm:rounded-[var(--radius-pill)]"
          >
            {REASONS.map((r) => {
              const active = r.id === activeReason;
              const params = new URLSearchParams();
              if (r.id) params.set('reason', r.id);
              if (storyFilter) params.set('story', storyFilter);
              const qs = params.toString();
              const href = qs ? `/corrections?${qs}` : '/corrections';

              return (
                <Link
                  key={r.id || 'all'}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={`font-data rounded-[var(--radius-pill)] px-3 py-1.5 text-[11.5px] transition-[background-color,color] duration-150 ${
                    active
                      ? 'bg-[var(--inverse)] font-medium text-[var(--inverse-foreground)]'
                      : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {r.label}
                </Link>
              );
            })}
          </nav>

          {storyFilter && (
            <div className="flex items-center gap-2">
              <span className="font-data truncate rounded-full border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-3 py-1 text-[11px] text-[var(--accent)]">
                Story: {storyFilter}
              </span>
              <Link
                href={activeReason ? `/corrections?reason=${activeReason}` : '/corrections'}
                className="font-data text-[11px] text-[var(--foreground-subtle)] underline underline-offset-2 hover:text-[var(--foreground)]"
              >
                Clear
              </Link>
            </div>
          )}
        </div>

        {corrections.length > 0 && (
          <dl className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {(['correction', 'retraction', 'title_update', 'material_edit'] as const).map((key) => {
              const style = REASON_STYLE[key];
              const count = countsByReason[key] ?? 0;
              return (
                <div
                  key={key}
                  className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5"
                >
                  <dt className="font-data flex items-center gap-1.5 text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                    <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
                    {style.label}s
                  </dt>
                  <dd className="font-display mt-1 text-[26px] leading-none tabular-nums text-[var(--foreground)]">
                    {count}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </header>

      {/* Empty State or Immutable Revision Ledger */}
      {corrections.length === 0 ? (
        <Reveal as="section" immediate index={0} className="pt-10">
          <EditorialCard
            tone="elevated"
            surfaceClassName="flex flex-col items-center px-6 py-14 text-center sm:px-10"
          >
            <BrandGlyph size={38} variant="static" className="mb-5 opacity-90" />
            <h2 className="text-display-md font-display text-balance text-[var(--foreground)]">
              {activeReason
                ? `No ${activeReason.replace(/_/g, ' ')}s logged for this view`
                : 'No pending retractions or revisions'}
            </h2>
            <p className="text-body-md measure mt-3 text-[var(--foreground-muted)]">
              Prior snapshots are archived automatically whenever a monitored newsroom republishes a
              modified headline, corrects figures, or issues a retraction. Zero matching entries are
              currently recorded.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {(activeReason || storyFilter) && (
                <Link href="/corrections" className="pill pill-solid">
                  View all revisions
                </Link>
              )}
              <Link href="/sources" className="pill pill-outline">
                Source transparency
              </Link>
              <Link href="/methodology" className="pill pill-outline">
                How revisions work
              </Link>
            </div>
          </EditorialCard>
        </Reveal>
      ) : (
        <ol className="mt-8 space-y-4">
          {corrections.map((item, idx) => {
            const style = REASON_STYLE[item.version_reason] ?? {
              label: item.version_reason.replace(/_/g, ' '),
              badge: 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-muted)]',
              dot: 'bg-[var(--foreground-subtle)]',
            };
            const hasDistinctClusterTitle =
              Boolean(item.story_title) &&
              item.story_title?.trim().toLowerCase() !== item.revised_title.trim().toLowerCase();

            return (
              <Reveal key={`${item.article_id}-v${item.version_number}`} as="div" index={Math.min(idx, 5)}>
                <li>
                  <EditorialCard
                    tone="elevated"
                    surfaceClassName="p-5 sm:p-6"
                  >
                    {/* Metadata Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${style.badge}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
                          {style.label}
                        </span>
                        <span className="font-data rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--foreground-muted)]">
                          v{item.version_number}
                        </span>
                        <Link
                          href={`/sources/${encodeURIComponent(item.publisher_domain)}`}
                          data-cursor="inspect"
                          data-cursor-label="Publisher"
                          className="font-data inline-flex items-center gap-1.5 truncate text-[12px] font-semibold text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                        >
                          <SourceLogo domain={item.publisher_domain} name={item.outlet} size="sm" />
                          <span className="truncate">{item.outlet}</span>
                        </Link>
                        <span className="font-data hidden text-[11px] text-[var(--foreground-subtle)] sm:inline">
                          ({item.publisher_domain})
                        </span>
                      </div>

                      <time
                        dateTime={item.captured_at}
                        title={formatUtcStamp(item.captured_at)}
                        suppressHydrationWarning
                        className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]"
                      >
                        captured {relativeTime(new Date(item.captured_at))} · {formatUtcStamp(item.captured_at)}
                      </time>
                    </div>

                    {/* Snapshot vs Story Cluster Comparison */}
                    {hasDistinctClusterTitle && item.story_slug ? (
                      <div className="mt-4 grid gap-3 md:grid-cols-2">
                        <div className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)]/75 p-4">
                          <span className="font-data block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                            Archived snapshot · v{item.version_number}
                          </span>
                          <h2 className="font-display mt-1.5 text-[21px] leading-snug text-[var(--foreground)]">
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-cursor="external"
                              className="headline-link transition-colors hover:text-[var(--accent)]"
                            >
                              {item.revised_title}
                            </a>
                          </h2>
                        </div>

                        <div className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--background)] p-4">
                          <span className="font-data block text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--verified-teal)]">
                            Story cluster record
                          </span>
                          <p className="font-display mt-1.5 text-[21px] leading-snug text-[var(--foreground)]">
                            <Link
                              href={`/story/${item.story_slug}`}
                              data-cursor="read"
                              className="headline-link transition-colors hover:text-[var(--accent)]"
                            >
                              {item.story_title}
                            </Link>
                          </p>
                        </div>
                      </div>
                    ) : (
                      <h2 className="font-display mt-4 text-[22px] leading-snug text-[var(--foreground)]">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-cursor="external"
                          className="headline-link transition-colors hover:text-[var(--accent)]"
                        >
                          {item.revised_title}
                        </a>
                      </h2>
                    )}

                    {/* Correction / Editor Note */}
                    {item.correction_note && (
                      <div className="mt-3.5 rounded-xl border border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/[0.06] px-4 py-3 text-[13.5px] leading-relaxed text-[var(--foreground-muted)]">
                        <span className="font-data mr-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--signal-amber)]">
                          Recorded note
                        </span>
                        {item.correction_note}
                      </div>
                    )}

                    {/* Footer Action Strip */}
                    <div className="font-data mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3 text-[11.5px] text-[var(--foreground-subtle)]">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                        {item.story_slug && (
                          <Link
                            href={`/story/${item.story_slug}`}
                            data-cursor="read"
                            className="group inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                          >
                            <span>Inspect story cluster</span>
                            <ArrowRight size={12} className="nudge-arrow" />
                          </Link>
                        )}
                        <Link
                          href={`/sources/${encodeURIComponent(item.publisher_domain)}`}
                          data-cursor="inspect"
                          className="hover:text-[var(--foreground)] hover:underline"
                        >
                          Source dossier
                        </Link>
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-cursor="external"
                          className="hover:text-[var(--foreground)] hover:underline"
                        >
                          Publisher article ↗
                        </a>
                      </div>

                      {item.source_updated_at && (
                        <span className="tabular-nums">
                          Publisher updated {formatUtcStamp(item.source_updated_at)}
                        </span>
                      )}
                    </div>
                  </EditorialCard>
                </li>
              </Reveal>
            );
          })}
        </ol>
      )}
    </div>
  );
}
