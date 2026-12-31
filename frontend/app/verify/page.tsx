import type { Metadata } from 'next';
import Link from 'next/link';

import VerifyWorkbench from '@/components/VerifyWorkbench';
import { fetchBriefing } from '@/lib/api';

export const metadata: Metadata = {
  title: 'Verify a Claim',
  description:
    'Check any headline, factual claim, or news article URL against Ultra News and independent newsrooms worldwide — wire reprints collapsed, absence never marked false.',
  alternates: { canonical: '/verify' },
};

export const revalidate = 3600;

export default async function VerifyPage() {
  const briefing = await fetchBriefing();
  const topStory = briefing?.items?.[0];
  const secondStory = briefing?.items?.[1];

  const examples = [
    ...(topStory ? [{ label: 'Lead wire story', claim: topStory.title }] : []),
    ...(secondStory ? [{ label: 'Developing report', claim: secondStory.title }] : []),
    {
      label: 'Global check',
      claim: 'Nigeria inflation rate slows',
    },
    {
      label: 'Unobserved test',
      claim: 'Antarctica ratified a bilateral customs union with Mars in 2026',
    },
  ];

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <header className="pb-6">
        <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
          Verify a claim.
        </h1>
        <p className="mt-2.5 max-w-[60ch] text-[15.5px] leading-[1.55] text-[var(--foreground-muted)]">
          Paste any headline, claim, or article link. Ultra News checks its wire and sweeps
          independent newsrooms worldwide, collapsing wire reprints so copies never look like
          confirmation.{' '}
          <Link
            href="/methodology"
            className="text-[var(--foreground)] underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:text-[var(--accent)]"
          >
            How it works
          </Link>
        </p>
      </header>

      <VerifyWorkbench examples={examples} />
    </div>
  );
}
