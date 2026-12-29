import type { Metadata } from 'next';
import Link from 'next/link';

import EditorialConsole from '@/components/EditorialConsole';
import { RevealLine } from '@/components/EditorialMotion';

export const metadata: Metadata = {
  title: 'Editorial Review Console',
  description:
    'Protected internal desk for story cluster splits, cluster merges, source registry overrides, and audit ledger inspection.',
  robots: {
    index: false,
    follow: false,
  },
};

export default function EditorialAdminPage() {
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 pb-20">
      <header className="mb-6 border-b border-[var(--border)] pb-6 pt-1 sm:mb-8 sm:pt-3">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <p className="eyebrow mb-3">Restricted Newsroom Desk · Internal Operations</p>
            <h1 className="text-display-xl font-display text-balance text-[var(--foreground)]">
              <RevealLine immediate>Editorial Review</RevealLine>{' '}
              <RevealLine immediate delayMs={80}>
                <span className="italic text-[var(--foreground-muted)]">Console.</span>
              </RevealLine>
            </h1>
            <p className="text-body-md mt-2.5 max-w-[62ch] text-pretty text-[var(--foreground-muted)]">
              Separate mis-clustered reporting, merge duplicate events, override publisher metadata,
              re-run brief synthesis, and inspect the audit ledger.
            </p>
          </div>

          <nav
            aria-label="Editorial reference links"
            className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 pb-0.5 text-[12.5px] font-medium text-[var(--foreground-muted)]"
          >
            <Link
              href="/methodology"
              className="transition-colors duration-200 hover:text-[var(--foreground)]"
            >
              Methodology
            </Link>
            <Link
              href="/corrections"
              className="transition-colors duration-200 hover:text-[var(--foreground)]"
            >
              Corrections
            </Link>
            <Link
              href="/sources"
              className="transition-colors duration-200 hover:text-[var(--foreground)]"
            >
              Sources
            </Link>
          </nav>
        </div>
      </header>

      <EditorialConsole />
    </div>
  );
}
