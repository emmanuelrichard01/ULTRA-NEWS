import type { Metadata } from 'next';
import Link from 'next/link';

import { RevealLine } from '@/components/EditorialMotion';
import { ArrowRight } from '@/components/icons';
import VerifyWorkbench from '@/components/VerifyWorkbench';
import { fetchBriefing } from '@/lib/api';
import { CATEGORY_MAP } from '@/lib/types';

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
  const secondStory = briefing?.items?.[1];
  const secondBeat = secondStory?.categories?.[0]
    ? CATEGORY_MAP[secondStory.categories[0]]?.displayName
    : null;

  const examples = [
    ...(topStory
      ? [{ label: 'Live lead story', claim: topStory.title }]
      : []),
    ...(secondStory
      ? [
          {
            label: secondBeat ? `Live · ${secondBeat}` : 'Live wire dispatch',
            claim: secondStory.title,
          },
        ]
      : []),
    {
      label: 'Compound claim test',
      claim: topStory
        ? `${topStory.title} while global regulators announced an immediate emergency ban`
        : 'Central bank raised benchmark interest rates while unemployment fell to a record low',
    },
    {
      label: 'Epistemic test (unobserved)',
      claim: 'Antarctica ratified a bilateral customs union with Mars in 2026',
    },
  ];

  return (
    <div className="svh-stage mx-auto flex max-w-5xl flex-col pb-20">
      <header className="border-b border-[var(--border)] pb-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <p className="eyebrow">Forensic Claim Verification</p>
          <p className="font-data text-[11px] text-[var(--foreground-subtle)]">
            Absence returns <code className="text-[var(--foreground-muted)]">not_seen_on_wire</code> — never “false”.{' '}
            <Link
              href="/methodology"
              className="group inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
            >
              Methodology
              <ArrowRight size={11} className="nudge-arrow" />
            </Link>
          </p>
        </div>

        <div className="mt-3.5 flex flex-col gap-2.5 lg:flex-row lg:items-end lg:justify-between">
          <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
            <RevealLine immediate>
              Verify a <span className="italic text-[var(--foreground-muted)]">claim.</span>
            </RevealLine>
          </h1>
          <p className="text-body-md max-w-xl text-[var(--foreground-muted)] lg:text-right">
            Splits compound headlines into atomic propositions, collapses wire reprints, and
            separates corroboration strength from freshness.
          </p>
        </div>
      </header>

      <VerifyWorkbench initialQuery={initialQuery} examples={examples} />
    </div>
  );
}

