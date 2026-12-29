import type { Metadata } from 'next';
import Link from 'next/link';

import EditorialConsole from '@/components/EditorialConsole';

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
      <header className="mb-8 border-b border-[var(--border)] pb-7">
        <p className="eyebrow mb-4">Restricted Newsroom Desk · Internal Operations</p>
        <h1 className="text-display-xl font-display animate-fade-in-up text-[var(--foreground)]">
          Editorial Review <span className="italic text-[var(--foreground-muted)]">Console.</span>
        </h1>
        <p className="text-body-md measure mt-3 text-[var(--foreground-muted)]">
          Manually separate mis-clustered articles, merge duplicate events, correct publisher
          ownership and role metadata, trigger brief synthesis, and inspect the rolling override
          ledger.
        </p>

        <nav
          aria-label="Editorial reference links"
          className="mt-5 flex flex-wrap items-center gap-2"
        >
          <Link href="/methodology" className="pill pill-outline">
            Methodology &amp; evidence policy
          </Link>
          <Link href="/corrections" className="pill pill-outline">
            Public corrections ledger
          </Link>
          <Link href="/rss" className="pill pill-outline">
            Source directory
          </Link>
        </nav>
      </header>

      <EditorialConsole />
    </div>
  );
}
