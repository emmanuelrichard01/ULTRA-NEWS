import type { Metadata } from 'next';
import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import { ArrowRight } from '@/components/icons';

/**
 * Privacy.
 *
 * Written to describe what the code actually does, not adapted from a template.
 * Where a claim depends on how an operator deploys it, that is said plainly
 * rather than asserted on their behalf — this is open source, and most people
 * running it are not us.
 */

export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What Ultra News collects, what it does not, and what leaves your browser.',
};

const SUMMARY_POINTS = [
  { label: 'Accounts', value: 'None — no sign-up, no login, no reading profile.' },
  { label: 'Tracking cookies', value: 'None — theme preference stays strictly in your browser.' },
  { label: 'Ask & Verify inputs', value: 'Sent to the API and configured AI provider; keep secrets out.' },
  { label: 'Analytics', value: 'Cookieless Vercel Web Analytics (removable when self-hosting).' },
] as const;

const SECTIONS = [
  { id: 'no-accounts', num: '01', title: 'No accounts, no profile' },
  { id: 'ask-questions', num: '02', title: 'What happens when you ask a question' },
  { id: 'rate-limiting', num: '03', title: 'Rate limiting' },
  { id: 'links-out', num: '04', title: 'Links out' },
  { id: 'analytics', num: '05', title: 'Analytics' },
  { id: 'self-hosting', num: '06', title: 'If you are self-hosting' },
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
    href: '/terms',
    eyebrow: 'Terms of use',
    title: 'Terms',
    description: 'What a corroboration count is not, AI brief caveats, and MIT licensing.',
  },
  {
    href: '/methodology',
    eyebrow: 'Evidence policy',
    title: 'Methodology',
    description: 'How clustering, reprint collapse, and source verification actually run.',
  },
  {
    href: '/about',
    eyebrow: 'Overview',
    title: 'About',
    description: 'Plain-language guide to the four-stage pipeline and its known limits.',
  },
] as const;

export default function PrivacyPage() {
  return (
    <div className="mx-auto w-full max-w-3xl min-w-0 pb-12">
      {/* Opening svh-framed header with 30-second plain-English TL;DR */}
      <header className="flex min-h-[min(36rem,calc(100svh-var(--header-h)-3rem))] flex-col justify-center pb-10 pt-4 sm:pt-8">
        <p className="eyebrow mb-4">Privacy · Plain-Code Disclosure</p>
        <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
          <RevealLine immediate>Privacy</RevealLine>
        </h1>
        <p className="text-body-lg mt-4 max-w-[60ch] text-pretty text-[var(--foreground-muted)]">
          Described directly from the published codebase — including the parts that depend on who
          is hosting a given deployment.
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
              No accounts · No tracking cookies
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
        <nav aria-label="Privacy sections" className="mt-6">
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
        <Section id="no-accounts" num="01" title="No accounts, no profile">
          <p>
            Ultra News has no sign-up, no login and no user records. Nothing you read is tied to
            an identity, because there is no identity to tie it to. Your theme preference is kept
            in your own browser and never sent anywhere.
          </p>
        </Section>

        <Section id="ask-questions" num="02" title="What happens when you ask a question">
          <p>
            Questions typed into Ask the Wire Room are sent to the server, turned into a vector to
            find relevant stories, and — if the operator has configured an AI provider — forwarded
            to that provider along with the retrieved reporting. Answers are cached briefly so
            repeated questions are served without another call.
          </p>
          <p>
            Questions are not linked to you. They are, however, sent to a third party whenever an
            AI provider is configured, so treat the box as public and keep anything sensitive out
            of it.
          </p>
        </Section>

        <Section id="rate-limiting" num="03" title="Rate limiting">
          <p>
            IP addresses are used transiently to enforce rate limits and are held only for the
            length of the limiting window. They are not stored alongside your questions or your
            reading.
          </p>
        </Section>

        <Section id="links-out" num="04" title="Links out">
          <p>
            Ultra News does not republish articles — every story links to the newsroom that wrote
            it. Once you follow a link you are on their site, under their privacy policy rather
            than this one.
          </p>
          <p>
            Article images load directly from publisher servers, so those servers see a request
            from your browser whenever a story with an image is displayed.
          </p>
        </Section>

        <Section id="analytics" num="05" title="Analytics">
          <p>
            This deployment includes Vercel Web Analytics, which records aggregate page views
            without cookies and without cross-site identifiers. Anyone self-hosting can remove it
            by deleting the{' '}
            <code className="font-data rounded bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[13px] text-[var(--foreground)]">
              Analytics
            </code>{' '}
            component from the root layout.
          </p>
        </Section>

        <Section id="self-hosting" num="06" title="If you are self-hosting">
          <p>
            This is open source, and the operator of any given deployment controls what it does.
            The statements above describe the code as published; a modified deployment can behave
            differently. If you run it yourself you are the data controller for it, and the code —
            along with the{' '}
            <Link
              href="/sources"
              className="text-[var(--accent)] underline underline-offset-2 hover:text-[var(--foreground)]"
            >
              source registry
            </Link>{' '}
            — is the authoritative description of behaviour.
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
