import type { Metadata } from 'next';
import Link from 'next/link';

import VerifyWorkbench from '@/components/VerifyWorkbench';
import { fetchBriefing } from '@/lib/api';

export const metadata: Metadata = {
  title: 'Verify a Claim',
  description:
    'Check any headline or compound claim against Ultra News’s independent reporting graph — wire reprints collapsed, primary assertions separated, absence never marked false.',
  alternates: { canonical: '/verify' },
};

export const revalidate = 300;

interface VerifyPageProps {
  searchParams?: Promise<{ q?: string }>;
}

export default async function VerifyPage({ searchParams }: VerifyPageProps) {
  const resolved = searchParams ? await searchParams : {};
  const initialQuery = typeof resolved.q === 'string' ? resolved.q.slice(0, 500) : '';

  const briefing = await fetchBriefing();
  const topStory = briefing?.items?.[0];

  const examples = [
    ...(topStory
      ? [{ label: 'Live lead story', claim: topStory.title }]
      : []),
    {
      label: 'Compound claim test',
      claim: topStory
        ? `${topStory.title} while global regulators announced an immediate emergency ban`
        : 'Central bank raised benchmark interest rates while unemployment fell to a record low',
    },
    {
      label: 'Unobserved claim (epistemic test)',
      claim: 'Antarctica ratified a bilateral customs union with Mars in 2026',
    },
  ];

  return (
    <div className="mx-auto max-w-4xl pb-20">
      <header className="border-b border-[var(--border)] pb-8">
        <p className="eyebrow mb-4">Evidence Workbench · Blueprint §4.4</p>
        <h1 className="text-display-2xl font-display animate-fade-in-up text-[var(--foreground)]">
          Verify a <span className="italic text-[var(--foreground-muted)]">claim.</span>
        </h1>
        <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
          Paste any headline or multi-part claim. Ultra News breaks compound statements into
          atomic propositions, checks independent reporting origins across our monitored wire,
          collapses wire reprints, and separates corroboration strength from freshness.
        </p>
        <p className="font-data mt-3 text-[11.5px] text-[var(--foreground-subtle)]">
          Absence from monitored feeds returns <code>not_seen_on_wire</code> — never “false”.{' '}
          <Link href="/methodology" className="text-[var(--accent)] hover:underline">
            Methodology →
          </Link>
        </p>
      </header>

      <VerifyWorkbench initialQuery={initialQuery} examples={examples} />
    </div>
  );
}
