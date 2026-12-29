import type { Metadata } from 'next';
import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import { ArrowRight } from '@/components/icons';

/**
 * Terms.
 *
 * Deliberately short and specific. The clauses that matter here are the ones
 * about what a corroboration count is *not*, because that is the claim a reader
 * might otherwise over-rely on.
 */

export const metadata: Metadata = {
  title: 'Terms',
  description: 'The terms of use for Ultra News, and the limits of what it tells you.',
};

const SUMMARY_POINTS = [
  { label: 'Not a truth score', value: 'Outlet counts measure independent reporting, not guaranteed accuracy.' },
  { label: 'Publishers own journalism', value: 'Short excerpts only; every story links to the original newsroom.' },
  { label: 'Machine-written briefs', value: 'Story briefs and Ask answers are AI-generated and unedited.' },
  { label: 'MIT licensed · No warranty', value: 'Free to read and self-host, provided as-is. Use RSS instead of scraping.' },
] as const;

const SECTIONS = [
  { id: 'service', num: '01', title: 'What this service is' },
  { id: 'not-truth', num: '02', title: 'What a corroboration count is not' },
  { id: 'ai-summaries', num: '03', title: 'AI-generated summaries' },
  { id: 'acceptable-use', num: '04', title: 'Acceptable use' },
  { id: 'no-warranty', num: '05', title: 'No warranty' },
  { id: 'code', num: '06', title: 'The code' },
] as const;

function Section({
  id,
  num,
  title,
  children,
}: {
  id: string;
  num: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`heading-${id}`}
      className="scroll-mt-[calc(var(--header-h)+2rem)] border-t border-[var(--border)] py-10 sm:py-12"
    >
      <Reveal>
        <p className="font-data mb-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--foreground-subtle)]">
          {num}
        </p>
        <h2
          id={`heading-${id}`}
          className="text-display-md font-display mb-4 text-balance text-[var(--foreground)]"
        >
          {title}
        </h2>
        <div className="text-body-lg max-w-[65ch] space-y-4 text-[var(--foreground-muted)]">
          {children}
        </div>
      </Reveal>
    </section>
  );
}

const RELATED_DOCS = [
  {
    href: '/privacy',
    eyebrow: 'Data handling',
    title: 'Privacy',
    description: 'No accounts, no tracking cookies, and what leaves your browser on Ask.',
  },
  {
    href: '/methodology',
    eyebrow: 'Evidence policy',
    title: 'Methodology',
    description: 'Clustering thresholds, syndication collapse, and live benchmark metrics.',
  },
  {
    href: '/about',
    eyebrow: 'Overview',
    title: 'About',
    description: 'Plain-language guide to the four-stage pipeline and its known limits.',
  },
] as const;

export default function TermsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl min-w-0 pb-12">
      {/* Opening svh-framed header with 30-second plain-English TL;DR */}
      <header className="flex min-h-[min(36rem,calc(100svh-var(--header-h)-3rem))] flex-col justify-center pb-10 pt-4 sm:pt-8">
        <p className="eyebrow mb-4">Terms · Scope &amp; Caveats</p>
        <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
          <RevealLine immediate>Terms</RevealLine>
        </h1>
        <p className="text-body-lg mt-4 max-w-[60ch] text-pretty text-[var(--foreground-muted)]">
          Ultra News is an open-source news aggregator, provided free and without warranty. Using
          it means accepting the terms below.
        </p>

        {/* 30-second reader summary card */}
        <EditorialCard
          tone="elevated"
          className="mt-8"
          surfaceClassName="p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3.5">
            <h2 className="font-data text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground)]">
              In 30 seconds
            </h2>
            <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
              Free · Open source · As-is
            </span>
          </div>
          <dl className="mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {SUMMARY_POINTS.map((item) => (
              <div key={item.label}>
                <dt className="font-data text-[11px] font-semibold text-[var(--accent)]">
                  {item.label}
                </dt>
                <dd className="text-body-sm mt-1 text-[var(--foreground-muted)]">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </EditorialCard>

        {/* Compact section jump rail */}
        <nav aria-label="Terms sections" className="mt-6">
          <ol className="flex flex-wrap gap-x-4 gap-y-2">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="font-data inline-flex items-baseline gap-1.5 text-[11.5px] text-[var(--foreground-muted)] transition-colors duration-200 hover:text-[var(--foreground)]"
                >
                  <span className="text-[var(--foreground-subtle)]">{s.num}</span>
                  <span className="underline decoration-[var(--border-strong)] underline-offset-4 hover:decoration-[var(--foreground)]">
                    {s.title}
                  </span>
                </a>
              </li>
            ))}
          </ol>
        </nav>
      </header>

      <div className="min-w-0">
        <Section id="service" num="01" title="What this service is">
          <p>
            Ultra News groups reporting from independent newsrooms and shows how many of them
            covered the same event. It displays short excerpts and links to the original article.
            It does not republish, host, or claim ownership of anyone&rsquo;s journalism.
          </p>
          <p>
            All articles remain the property of the newsrooms that produced them. If you publish
            here and want your feed removed, open an issue on the repository and it will be taken
            out of the registry.
          </p>
        </Section>

        <Section id="not-truth" num="02" title="What a corroboration count is not">
          <p>
            The number of outlets on a story measures how many independent publishers reported it.
            It is <strong className="font-medium text-[var(--foreground)]">not</strong> a truth
            score, a fact check, or an editorial endorsement. Multiple outlets can and do repeat
            the same mistaken report — that is exactly what a corroboration count looks like when
            it is wrong.
          </p>
          <p>
            Don&rsquo;t rely on Ultra News as the sole basis for any decision that matters. Follow
            the links, read the reporting, and judge for yourself. The{' '}
            <Link
              href="/about"
              className="text-[var(--accent)] underline underline-offset-2 hover:text-[var(--foreground)]"
            >
              method and its limits
            </Link>{' '}
            are documented in full.
          </p>
        </Section>

        <Section id="ai-summaries" num="03" title="AI-generated summaries">
          <p>
            Story briefs and Ask the Wire Room answers are generated by a language model from the
            retrieved reporting. They are not written or reviewed by a person, and they can be
            wrong, incomplete or misleading even when the underlying sources are sound. Every
            brief is labelled as machine-written; check it against the sources listed beneath it.
          </p>
        </Section>

        <Section id="acceptable-use" num="04" title="Acceptable use">
          <p>
            Don&rsquo;t attempt to overwhelm the service, circumvent its rate limits, or scrape it
            in bulk — the{' '}
            <Link
              href="/subscribe"
              className="text-[var(--accent)] underline underline-offset-2 hover:text-[var(--foreground)]"
            >
              RSS feeds
            </Link>{' '}
            exist so you don&rsquo;t have to. Don&rsquo;t use it to build anything that
            misrepresents what a source actually reported.
          </p>
        </Section>

        <Section id="no-warranty" num="05" title="No warranty">
          <p>
            The service is provided &ldquo;as is&rdquo;, without warranty of any kind. Feeds go
            down, clustering makes mistakes, and summaries can be wrong. Nobody running this
            accepts liability for decisions taken on the basis of it.
          </p>
        </Section>

        <Section id="code" num="06" title="The code">
          <p>
            Ultra News is MIT licensed — you are free to run, modify and deploy it. These terms
            cover this deployment; anyone hosting their own sets their own.
          </p>
        </Section>
      </div>

      {/* Cross-links */}
      <nav aria-label="Related documents" className="mt-6 border-t border-[var(--border)] pt-10">
        <p className="eyebrow mb-5">Related policies &amp; method</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {RELATED_DOCS.map((doc) => (
            <EditorialCard
              key={doc.href}
              cursor="read"
              tone="elevated"
              surfaceClassName="p-4"
            >
              <Link
                href={doc.href}
                className="flex h-full flex-col justify-between gap-4 after:absolute after:inset-0 after:content-['']"
              >
                <div>
                  <p className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                    {doc.eyebrow}
                  </p>
                  <h3 className="font-display mt-1.5 text-[24px] leading-tight text-[var(--foreground)]">
                    <span className="headline-link">{doc.title}</span>
                  </h3>
                  <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
                    {doc.description}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--foreground)]">
                  Read
                  <ArrowRight className="nudge-arrow" size={12} />
                </span>
              </Link>
            </EditorialCard>
          ))}
        </div>
      </nav>
    </div>
  );
}
