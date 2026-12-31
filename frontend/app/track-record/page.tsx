import type { Metadata } from 'next';
import Link from 'next/link';

import { RevealLine } from '@/components/EditorialMotion';
import { ArrowRight, DownloadIcon } from '@/components/icons';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import TrackRecordBoard from '@/components/TrackRecordBoard';
import { fetchTrackRecord } from '@/lib/api';
import { IS_INDEXABLE, SITE_NAME, absoluteUrl } from '@/lib/site';

export const revalidate = 1800;

const DESCRIPTION =
  'Rolling corroboration funnel, confirmation latency quantiles, wire-reprint collapse rate, and Empirical-Bayes publisher break-first confirmation ledger across monitored independent newsrooms.';

export const metadata: Metadata = {
  title: 'Public Track Record',
  description: DESCRIPTION,
  alternates: {
    canonical: '/track-record',
    types: {
      'text/markdown': '/track-record.md',
    },
  },
  openGraph: {
    type: 'website',
    url: absoluteUrl('/track-record'),
    siteName: SITE_NAME,
    title: 'Public Track Record | Ultra News',
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Public Track Record | Ultra News',
    description: DESCRIPTION,
  },
};

export default async function TrackRecordPage() {
  const initialRecord = await fetchTrackRecord(30, 'global', 5);

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': absoluteUrl('/track-record#page'),
        url: absoluteUrl('/track-record'),
        name: 'Public Track Record — Ultra News',
        description: DESCRIPTION,
        isPartOf: { '@id': absoluteUrl('/#website') },
        encodingFormat: ['text/html', 'text/markdown'],
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['Public Track Record', '/track-record'],
      ]),
    ],
  };

  return (
    <div className="mx-auto max-w-6xl pb-20">
      {IS_INDEXABLE && <JsonLd data={structuredData} />}

      {/* Broadsheet Masthead — NO eyebrow kicker, NO italic-split headline */}
      <header className="border-b border-[var(--border)] pb-8">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:items-end">
          <div className="min-w-0">
            <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
              <RevealLine immediate>Public Track Record</RevealLine>
            </h1>
            <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
              Every corroboration count is audited in the open: how single-desk wire dispatches
              convert into multi-newsroom stories, how many minutes elapse before a second and third
              independent desk confirms a scoop, and how often each publisher’s break-first reports
              earn subsequent pickup once syndicated wire copies are collapsed.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Link href="/methodology" className="pill pill-solid group">
                Methodology &amp; formulas
                <ArrowRight size={13} className="nudge-arrow" />
              </Link>
              <a href="/track-record.md" className="pill pill-outline">
                <DownloadIcon size={13} />
                <span>Markdown (/track-record.md)</span>
              </a>
              <Link href="/sources" className="pill pill-outline">
                Source registry
              </Link>
              <Link href="/corrections" className="pill pill-outline">
                Corrections ledger
              </Link>
            </div>
          </div>

          {/* Unboxed Right-Column Scope Ledger (shared hairlines, zero card boxes) */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-t border-[var(--border)] pt-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
            <div>
              <dt className="font-data text-[10.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                Default Window
              </dt>
              <dd className="font-display mt-1 text-[30px] leading-none tabular-nums text-[var(--foreground)]">
                {initialRecord ? `${initialRecord.window_days} days` : '30 days'}
              </dd>
              <dd className="font-data mt-1 text-[11px] text-[var(--foreground-muted)]">
                switchable 7d · 30d · 90d
              </dd>
            </div>

            <div>
              <dt className="font-data text-[10.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                Sample Guard
              </dt>
              <dd className="font-display mt-1 text-[30px] leading-none tabular-nums text-[var(--foreground)]">
                n ≥ {initialRecord?.min_sample ?? 5}
              </dd>
              <dd className="font-data mt-1 text-[11px] text-[var(--foreground-muted)]">
                Empirical-Bayes τ = 15
              </dd>
            </div>
          </dl>
        </div>
      </header>

      <TrackRecordBoard initialRecord={initialRecord} />
    </div>
  );
}
