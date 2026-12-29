import type { Metadata } from 'next';
import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import SourceDirectory, { OpmlDownloadButton } from '@/components/SourceDirectory';
import { ArrowRight } from '@/components/icons';
import { BROWSER_API_URL, fetchSources } from '@/lib/api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Source Transparency Registry',
  description:
    'Every monitored newsroom and primary institutional feed, with parent ownership, original reporting share, corroboration rates, and separated ingestion health.',
  alternates: { canonical: '/sources' },
};

export const revalidate = 300;

export default async function SourcesPage() {
  const sources = await fetchSources();
  const apiBase = BROWSER_API_URL.replace(/\/+$/, '');

  const publishers = new Set(sources.map((s) => s.publisher_domain || s.name)).size;
  const primaryPublishers = new Set(
    sources
      .filter((s) => s.source_type === 'primary')
      .map((s) => s.publisher_domain || s.name)
  ).size;
  const healthy = sources.filter((s) => s.health === 'active').length;
  const stale = sources.filter((s) => s.health === 'stale').length;
  const failing = sources.filter((s) => s.health === 'failing').length;
  const pending = sources.length - healthy - stale - failing;
  const regions = new Set(sources.map((s) => s.region_label).filter(Boolean)).size;
  const totalBrokenFirst = sources.reduce((sum, s) => sum + (s.articles_broken_first || 0), 0);

  const origRates = sources
    .filter((s) => s.article_count > 0 && typeof s.original_reporting_rate === 'number')
    .map((s) => s.original_reporting_rate as number);
  const avgOriginality =
    origRates.length > 0
      ? origRates.reduce((sum, v) => sum + v, 0) / origRates.length
      : null;

  const healthBar = [
    { label: 'Healthy', value: healthy, color: 'var(--verified-teal)' },
    { label: 'Stale', value: stale, color: 'var(--signal-amber)' },
    { label: 'Failing', value: failing, color: 'var(--wire-red)' },
    { label: 'Pending', value: pending, color: 'var(--border-strong)' },
  ].filter((h) => h.value > 0);

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': absoluteUrl('/sources#page'),
        url: absoluteUrl('/sources'),
        name: 'Source Transparency Registry',
        description: metadata.description,
        isPartOf: { '@id': absoluteUrl('/#website') },
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['Source Transparency', '/sources'],
      ]),
    ],
  };

  return (
    <div className="mx-auto max-w-6xl pb-20">
      {IS_INDEXABLE && <JsonLd data={structuredData} />}

      {/* Opening svh-calibrated Accountability Masthead */}
      <section className="flex flex-col justify-between gap-8 border-b border-[var(--border)] pb-10">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-end">
          <div className="min-w-0">
            <p className="eyebrow mb-4">Source Transparency · Public Ledger</p>
            <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
              <RevealLine immediate>
                Every source,{' '}
                <span className="italic text-[var(--foreground-muted)]">counted.</span>
              </RevealLine>
            </h1>
            <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
              A corroboration count is only as trustworthy as the list behind it. Multiple RSS feeds
              from one publisher domain share a single independence group so an outlet can never
              corroborate itself, and technical feed health never lowers editorial reliability.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Link href="/rss" className="pill pill-solid group">
                RSS feeds &amp; watchlists
                <ArrowRight size={13} className="nudge-arrow" />
              </Link>
              <OpmlDownloadButton sources={sources} apiBase={apiBase} />
              <Link href="/methodology" className="pill pill-outline">
                Methodology
              </Link>
            </div>
          </div>

          {/* 4 Calm Telemetry KPI Tiles */}
          <dl className="grid grid-cols-2 gap-3">
            <Reveal immediate index={0}>
              <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
                <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Independent Newsrooms
                </dt>
                <dd className="font-display mt-1.5 text-[36px] leading-none tabular-nums text-[var(--foreground)]">
                  {publishers.toLocaleString()}
                </dd>
                <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                  from {sources.length} monitored feeds · {regions} regions
                </dd>
              </EditorialCard>
            </Reveal>

            <Reveal immediate index={1}>
              <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
                <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Primary Institutional
                </dt>
                <dd className="font-display mt-1.5 text-[36px] leading-none tabular-nums text-[var(--foreground)]">
                  {primaryPublishers.toLocaleString()}
                </dd>
                <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                  central banks, regulators &amp; UN/WHO
                </dd>
              </EditorialCard>
            </Reveal>

            <Reveal immediate index={2}>
              <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
                <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Avg Originality
                </dt>
                <dd className="font-display mt-1.5 text-[36px] leading-none tabular-nums text-[var(--foreground)]">
                  {avgOriginality !== null ? `${avgOriginality.toFixed(0)}%` : '—'}
                </dd>
                <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                  {totalBrokenFirst.toLocaleString()} stories broken first
                </dd>
              </EditorialCard>
            </Reveal>

            <Reveal immediate index={3}>
              <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
                <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Ingest Reachability
                </dt>
                <dd className="font-display mt-1.5 text-[36px] leading-none tabular-nums text-[var(--foreground)]">
                  {healthy}
                  <span className="text-[20px] text-[var(--foreground-subtle)]">
                    /{sources.length}
                  </span>
                </dd>
                <dd
                  className="mt-2.5 flex h-1.5 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                  aria-hidden="true"
                >
                  {healthBar.map((h) => (
                    <span
                      key={h.label}
                      style={{
                        width: `${(h.value / Math.max(sources.length, 1)) * 100}%`,
                        backgroundColor: h.color,
                      }}
                    />
                  ))}
                </dd>
                <dd className="font-data mt-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                  {healthBar.map((h) => `${h.value} ${h.label.toLowerCase()}`).join(' · ') ||
                    'no active feeds'}
                </dd>
              </EditorialCard>
            </Reveal>
          </dl>
        </div>
      </section>

      {/* Searchable & Filterable Source Directory */}
      <section aria-labelledby="registry-heading" className="pt-10">
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="eyebrow mb-2">Publisher Dossiers</p>
            <h2 id="registry-heading" className="text-display-lg font-display text-[var(--foreground)]">
              Monitored newsrooms &amp; official sources
            </h2>
          </div>
          <p className="font-data text-[11.5px] text-[var(--foreground-subtle)]">
            Click any outlet to inspect its originality profile, beat footprint &amp; collapsed feeds.
          </p>
        </div>

        {sources.length === 0 ? (
          <EditorialCard tone="elevated" surfaceClassName="p-8 text-center">
            <p className="text-body-md text-[var(--foreground-muted)]">
              The source registry returned no active feeds.
            </p>
          </EditorialCard>
        ) : (
          <SourceDirectory sources={sources} />
        )}
      </section>
    </div>
  );
}
