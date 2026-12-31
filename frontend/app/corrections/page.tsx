import type { Metadata } from 'next';

import CorrectionsLedgerClient from '@/components/CorrectionsLedgerClient';
import { RevealLine } from '@/components/EditorialMotion';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import { fetchCorrections } from '@/lib/api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Corrections & Revisions Ledger',
  description:
    'Immutable public ledger of headline changes, material article edits, publisher corrections, and retractions captured across Ultra News’s monitored wire.',
  alternates: { canonical: '/corrections' },
};

/**
 * Pure Static ISR (`revalidate = 300`, zero `searchParams` dynamic bailout).
 * Reason filtering (`all | correction | retraction | material_edit | title_update`)
 * runs on the client inside `CorrectionsLedgerClient`.
 */
export const revalidate = 1800;

export default async function CorrectionsPage() {
  const data = await fetchCorrections({ limit: 80 });

  const corrections = data?.corrections ?? [];
  const totalCount = data?.count ?? corrections.length;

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

      {/* Accountability Header */}
      <header className="border-b border-[var(--border)] pb-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
              <RevealLine immediate>Corrections &amp; revisions.</RevealLine>
            </h1>
            <p className="text-body-lg measure mt-3 text-[var(--foreground-muted)]">
              When a monitored newsroom updates a headline, amends figures, or issues a retraction,
              Ultra News preserves the archived snapshot immutably rather than overwriting the
              record.
            </p>
          </div>
          <p className="font-data shrink-0 text-[12px] tabular-nums text-[var(--foreground-subtle)]">
            {totalCount.toLocaleString()} {totalCount === 1 ? 'snapshot' : 'snapshots'} logged
          </p>
        </div>
      </header>

      <CorrectionsLedgerClient corrections={corrections} />
    </div>
  );
}
