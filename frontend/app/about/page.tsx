import type { Metadata } from 'next';
import Link from 'next/link';

import { BrandGlyph } from '@/components/BrandMark';
import CorroborationMeter from '@/components/CorroborationMeter';
import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import { ArrowRight } from '@/components/icons';
import { fetchSources } from '@/lib/api';

/**
 * About — the method, stated plainly, including its limits.
 *
 * A product whose claim is "we tell you how well-supported a story is" has to be
 * legible about how it decides that, and candid about where it gets things
 * wrong.
 */

export const revalidate = 300;

export const metadata: Metadata = {
  title: 'About',
  description:
    'How Ultra News clusters coverage, collapses wire reprints, what a corroboration count does and does not mean, and where the method falls short.',
};

const SECTIONS = [
  { id: 'the-number', num: '01', title: 'What the number means' },
  { id: 'limits', num: '02', title: 'What it does not mean' },
  { id: 'clustering', num: '03', title: 'How stories are grouped' },
  { id: 'briefs', num: '04', title: 'The AI briefs' },
  { id: 'shortcomings', num: '05', title: 'Where it falls short' },
  { id: 'open-source', num: '06', title: 'Open source' },
] as const;

type SectionId = (typeof SECTIONS)[number]['id'];

function Section({
  id,
  num,
  title,
  children,
}: {
  id: SectionId;
  num: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`heading-${id}`}
      className="scroll-mt-[calc(var(--header-h)+2rem)] border-t border-[var(--border)] py-11 sm:py-13"
    >
      <Reveal>
        <p className="font-data mb-2.5 text-[11px] font-semibold tracking-[0.08em] text-[var(--foreground-subtle)]">
          {num}
        </p>
        <h2
          id={`heading-${id}`}
          className="text-display-lg font-display mb-5 text-balance text-[var(--foreground)]"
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

function PipelineDiagram({
  feedCount,
  healthyCount,
}: {
  feedCount: number;
  healthyCount: number;
}) {
  const stage1Title = feedCount > 0 ? `Ingest ${feedCount} Feeds` : 'Ingest Live Feeds';
  const stage1Meta =
    feedCount > 0 && healthyCount > 0
      ? `${healthyCount} active · every 15 min`
      : 'conditional poll · every 15 min';

  const stages = [
    {
      num: '01',
      title: stage1Title,
      cadence: stage1Meta,
      summary: 'Conditional RSS requests; only new items are fetched.',
      tag: 'Deterministic',
      accentVar: 'var(--foreground-muted)',
      dotVar: 'var(--foreground-subtle)',
    },
    {
      num: '02',
      title: 'Semantic Cluster',
      cadence: 'every 3 min',
      summary: 'Local embeddings group reports above a measured threshold.',
      tag: 'Local vector model',
      accentVar: 'var(--foreground-muted)',
      dotVar: 'var(--signal-amber)',
    },
    {
      num: '03',
      title: 'Collapse Reprints',
      cadence: 'on every join',
      summary: 'Same-publisher feeds and wire syndications count once.',
      tag: 'Graph deduplication',
      accentVar: 'var(--foreground-muted)',
      dotVar: 'var(--verified-teal)',
    },
    {
      num: '04',
      title: 'Corroborate & Verify',
      cadence: 'when outlets join',
      summary: 'Independent count + grounded brief citing listed outlets only.',
      tag: 'Evidence · optional LLM',
      accentVar: 'var(--accent)',
      dotVar: 'var(--accent)',
    },
  ] as const;

  const svgCenters = [148, 422, 696, 970] as const;

  return (
    <figure className="mt-8 w-full min-w-0 sm:mt-10">
      <figcaption className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <span className="eyebrow">How a story is made</span>
        <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
          Stages 01–03 run with no language model
        </span>
      </figcaption>

      {/* Desktop architectural vector schematic */}
      <div className="hidden overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] md:block">
        <svg
          viewBox="0 0 1120 228"
          className="block h-auto w-full"
          role="img"
          aria-labelledby="pipeline-svg-title pipeline-svg-desc"
          xmlns="http://www.w3.org/2000/svg"
        >
          <title id="pipeline-svg-title">Ultra News four-stage pipeline diagram</title>
          <desc id="pipeline-svg-desc">
            {`${stage1Title} flows into Semantic Cluster, then Collapse Wire Reprints, and finally Corroborate and Verify. Only the final stage optionally invokes a language model for source-grounded briefs.`}
          </desc>

          <defs>
            <marker
              id="pipeline-arrow"
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path
                d="M1 1.5L6.5 4L1 6.5"
                fill="none"
                stroke="var(--border-hover)"
                strokeWidth="1.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </marker>
            <pattern
              id="pipeline-grid"
              width="28"
              height="28"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="1" cy="1" r="0.8" fill="var(--border)" opacity="0.65" />
            </pattern>
          </defs>

          {/* Subtle archival dot matrix background */}
          <rect x="0" y="0" width="1120" height="228" fill="url(#pipeline-grid)" />

          {/* Architectural top/bottom baseline rules */}
          <line
            x1="28"
            y1="28"
            x2="1092"
            y2="28"
            stroke="var(--border)"
            strokeWidth="1"
          />
          <line
            x1="28"
            y1="200"
            x2="1092"
            y2="200"
            stroke="var(--border)"
            strokeWidth="1"
          />

          {/* Connector conduit paths between stages */}
          {[0, 1, 2].map((idx) => {
            const x1 = svgCenters[idx] + 114;
            const x2 = svgCenters[idx + 1] - 118;
            const mid = (x1 + x2) / 2;
            return (
              <g key={idx} aria-hidden="true">
                <line
                  x1={x1}
                  y1="114"
                  x2={x2}
                  y2="114"
                  stroke="var(--border-hover)"
                  strokeWidth="1.25"
                  markerEnd="url(#pipeline-arrow)"
                />
                <circle
                  cx={mid}
                  cy="114"
                  r="2.5"
                  fill="var(--surface-elevated)"
                  stroke={idx === 2 ? 'var(--accent)' : 'var(--border-strong)'}
                  strokeWidth="1.25"
                />
              </g>
            );
          })}

          {/* Subtle vertical spine indicator showing deterministic -> verification transition */}
          <line
            x1="833"
            y1="38"
            x2="833"
            y2="190"
            stroke="var(--accent)"
            strokeWidth="1"
            strokeDasharray="3 4"
            opacity="0.42"
            aria-hidden="true"
          />

          {/* 4 stage schematic nodes */}
          {stages.map((stage, i) => {
            const cx = svgCenters[i];
            const x = cx - 114;
            const isVerify = i === 3;
            const lines =
              i === 0
                ? ['Conditional RSS requests;', 'only new items are fetched.']
                : i === 1
                  ? ['Local embeddings group reports', 'above a measured threshold.']
                  : i === 2
                    ? ['Same-publisher feeds and', 'wire syndications count once.']
                    : ['Independent count + grounded', 'brief citing listed outlets only.'];

            return (
              <g key={stage.num}>
                {/* Hairline plate */}
                <rect
                  x={x}
                  y="44"
                  width="228"
                  height="140"
                  rx="8"
                  fill="var(--background)"
                  stroke={isVerify ? 'var(--accent)' : 'var(--border-strong)'}
                  strokeWidth={isVerify ? '1.35' : '1'}
                />

                {/* Top signal tick bar */}
                <rect
                  x={x + 16}
                  y="44"
                  width="36"
                  height="2.5"
                  rx="1"
                  fill={stage.dotVar}
                />

                {/* Stage index + cadence */}
                <text
                  x={x + 16}
                  y="68"
                  fill="var(--foreground-subtle)"
                  fontSize="10.5"
                  fontWeight="600"
                  letterSpacing="0.06em"
                  style={{ fontFamily: 'var(--font-ibm-plex-mono), ui-monospace, monospace' }}
                >
                  {stage.num}
                </text>
                <text
                  x={x + 212}
                  y="68"
                  textAnchor="end"
                  fill="var(--foreground-subtle)"
                  fontSize="10"
                  style={{ fontFamily: 'var(--font-ibm-plex-mono), ui-monospace, monospace' }}
                >
                  {stage.cadence.replace('active · ', '')}
                </text>

                {/* Stage title in condensed display serif */}
                <text
                  x={x + 16}
                  y="102"
                  fill="var(--foreground)"
                  fontSize="24"
                  style={{
                    fontFamily: 'var(--font-instrument), ui-serif, Georgia, serif',
                    letterSpacing: '-0.015em',
                  }}
                >
                  {stage.title}
                </text>

                {/* Summary lines */}
                <text
                  x={x + 16}
                  y="128"
                  fill="var(--foreground-muted)"
                  fontSize="11.75"
                  style={{ fontFamily: 'var(--font-geist), system-ui, sans-serif' }}
                >
                  {lines[0]}
                </text>
                <text
                  x={x + 16}
                  y="145"
                  fill="var(--foreground-muted)"
                  fontSize="11.75"
                  style={{ fontFamily: 'var(--font-geist), system-ui, sans-serif' }}
                >
                  {lines[1]}
                </text>

                {/* Footer provenance line */}
                <line
                  x1={x + 16}
                  y1="159"
                  x2={x + 212}
                  y2="159"
                  stroke="var(--border)"
                  strokeWidth="1"
                />
                <circle cx={x + 20} cy="172" r="2.75" fill={stage.dotVar} />
                <text
                  x={x + 29}
                  y="175.5"
                  fill={stage.accentVar}
                  fontSize="10.25"
                  fontWeight={isVerify ? '600' : '500'}
                  letterSpacing="0.02em"
                  style={{ fontFamily: 'var(--font-ibm-plex-mono), ui-monospace, monospace' }}
                >
                  {stage.tag}
                </text>
              </g>
            );
          })}

          {/* Corner registration marks */}
          <g stroke="var(--border-strong)" strokeWidth="1" opacity="0.7" aria-hidden="true">
            <path d="M16 14v8M12 18h8" />
            <path d="M1104 14v8M1100 18h8" />
            <path d="M16 206v8M12 210h8" />
            <path d="M1104 206v8M1100 210h8" />
          </g>
        </svg>
      </div>

      {/* Mobile vertical architectural flow (readable type, zero overflow at 375px) */}
      <ol className="relative space-y-0 rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-4 md:hidden">
        {stages.map((stage, i) => {
          const isLast = i === stages.length - 1;
          return (
            <li
              key={stage.num}
              className={`relative flex gap-3.5 ${isLast ? '' : 'pb-5'}`}
            >
              <div className="flex shrink-0 flex-col items-center">
                <span
                  aria-hidden="true"
                  className="font-data flex h-7 w-7 items-center justify-center rounded-full border bg-[var(--background)] text-[10.5px] font-semibold"
                  style={{
                    borderColor: isLast ? 'var(--accent)' : 'var(--border-strong)',
                    color: isLast ? 'var(--accent)' : 'var(--foreground)',
                  }}
                >
                  {stage.num}
                </span>
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className="mt-1.5 w-px flex-1 bg-[var(--border-strong)]"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="font-display text-[22px] leading-tight text-[var(--foreground)]">
                    {stage.title}
                  </span>
                  <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                    {stage.cadence}
                  </span>
                </div>
                <p className="text-body-sm mt-1 text-[var(--foreground-muted)]">
                  {stage.summary}
                </p>
                <p
                  className="font-data mt-1.5 inline-flex items-center gap-1.5 text-[10.5px]"
                  style={{ color: stage.accentVar }}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: stage.dotVar }}
                  />
                  {stage.tag}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

const NEXT_STEPS = [
  {
    href: '/briefing',
    eyebrow: 'Daily digest',
    title: 'The Briefing',
    description: 'Read today’s stories confirmed by at least two independent newsrooms.',
    cursor: 'read' as const,
  },
  {
    href: '/verify',
    eyebrow: 'Claim check',
    title: 'Verify a claim',
    description: 'Paste any headline or statement to check corroboration against the wire.',
    cursor: 'verify' as const,
  },
  {
    href: '/methodology',
    eyebrow: 'Evidence policy',
    title: 'Methodology',
    description: 'Thresholds, syndication collapse rules, and automated evaluation benchmarks.',
    cursor: 'inspect' as const,
  },
  {
    href: '/sources',
    eyebrow: 'Full registry',
    title: 'Sources',
    description: 'Every publisher tracked, regional balance, primary feeds, and live uptime.',
    cursor: 'inspect' as const,
  },
] as const;

export default async function AboutPage() {
  const sources = await fetchSources();
  const feedCount = sources.length;
  const healthyCount = sources.filter((s) => s.health === 'active').length;

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 pb-12">
      {/* Opening svh-fitted Editorial Manifesto Hero */}
      <header className="flex min-h-[min(42rem,calc(100svh-var(--header-h)-2.5rem))] flex-col justify-center border-b border-[var(--border)] py-8 sm:py-12">
        <div className="flex items-center gap-3.5">
          <BrandGlyph size={44} variant="animated" />
          <div className="min-w-0">
            <p className="eyebrow">About · Method &amp; Limits</p>
          </div>
        </div>

        <h1 className="text-display-3xl font-display mt-6 max-w-4xl text-balance text-[var(--foreground)]">
          <RevealLine immediate>One number,</RevealLine>{' '}
          <RevealLine immediate delayMs={90}>
            <span className="italic text-[var(--foreground-muted)]">explained honestly.</span>
          </RevealLine>
        </h1>

        <p className="text-body-lg mt-5 max-w-[58ch] text-pretty text-[var(--foreground-muted)]">
          Ultra News groups coverage of the same event from independent newsrooms and shows how
          many stand behind it. Because that count is the whole product, every step that builds
          it — and every place it can mislead — is laid out plainly below.
        </p>

        <PipelineDiagram feedCount={feedCount} healthyCount={healthyCount} />
      </header>

      {/* Sticky Table of Contents + 65ch reading column */}
      <div className="grid gap-8 lg:grid-cols-[14.5rem_minmax(0,1fr)] lg:gap-16">
        <nav
          aria-labelledby="contents-heading"
          className="pt-8 lg:sticky lg:top-[calc(var(--header-h)+2rem)] lg:self-start lg:pt-12"
        >
          <h2 id="contents-heading" className="eyebrow mb-4">
            Contents
          </h2>
          <ol className="pb-scrollbar flex gap-1.5 overflow-x-auto pb-2 lg:block lg:space-y-1 lg:overflow-visible lg:border-l lg:border-[var(--border)] lg:pb-0">
            {SECTIONS.map((section) => (
              <li key={section.id} className="shrink-0">
                <a
                  href={`#${section.id}`}
                  className="flex items-baseline gap-2.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-[12.5px] whitespace-nowrap text-[var(--foreground-muted)] transition-colors duration-200 hover:border-[var(--foreground)] hover:text-[var(--foreground)] lg:-ml-px lg:rounded-none lg:border-0 lg:border-l-2 lg:border-transparent lg:px-0 lg:pl-3.5 lg:text-[13px] lg:whitespace-normal"
                >
                  <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                    {section.num}
                  </span>
                  <span>{section.title}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0">
          <Section id="the-number" num="01" title="What the number means">
            <p>
              Every story carries a count of{' '}
              <strong className="font-medium text-[var(--foreground)]">
                independent publishers
              </strong>{' '}
              — not articles. If one newsroom files five updates, that is one outlet, not five.
              If two feeds come from the same publisher, they count once. A newsroom cannot
              corroborate itself.
            </p>

            <div className="mt-2 divide-y divide-[var(--border)] rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]">
              {[
                {
                  n: 1,
                  label: 'Single outlet',
                  text: 'One newsroom reporting. Nobody else has confirmed it yet.',
                },
                {
                  n: 2,
                  label: 'Developing',
                  text: 'A second newsroom independently reported the same event.',
                },
                {
                  n: 5,
                  label: 'Corroborated',
                  text: 'Widely corroborated across independent newsrooms.',
                },
              ].map((row) => (
                <div
                  key={row.n}
                  className="flex flex-col gap-2 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-5"
                >
                  <div className="flex w-28 shrink-0 items-center gap-3">
                    <CorroborationMeter outlets={row.n} size="sm" showLabel={false} />
                    <span className="font-data text-[11px] font-medium text-[var(--foreground)]">
                      {row.label}
                    </span>
                  </div>
                  <span className="text-body-sm text-[var(--foreground-muted)]">{row.text}</span>
                </div>
              ))}
            </div>
          </Section>

          <Section id="limits" num="02" title="What it does not mean">
            <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="font-data mb-2 inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--foreground)]">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-[var(--signal-amber)]"
                />
                Epistemic limit
              </p>
              <p className="text-body-md text-[var(--foreground)]">
                A high count is not a truth score. Ten outlets can repeat the same mistaken wire
                report, and that is exactly what a corroboration count looks like when it fails.
              </p>
            </div>
            <p>
              This is why every story shows a{' '}
              <strong className="font-medium text-[var(--foreground)]">pickup pattern</strong>: six
              outlets publishing within twenty minutes is consistent with one wire feeding
              everyone, while six over nine hours suggests newsrooms working separately. Both read
              as &ldquo;six outlets&rdquo; on the counter alone.
            </p>
            <p>
              A low count is not a red flag either. Original investigative reporting starts at one
              outlet by definition.
            </p>
          </Section>

          <Section id="clustering" num="03" title="How stories are grouped">
            <p>
              Headlines are converted into vectors by an embedding model running locally, and
              articles whose vectors are close enough are treated as covering the same event. The
              threshold is set by measurement rather than taste: it sits above every
              different-event pair in our labelled benchmark, which means the system prefers to
              leave two related stories separate rather than risk merging unrelated ones.
            </p>
            <p>
              That choice has a cost. Two reports of one event worded very differently —
              &ldquo;CBN holds rates&rdquo; and &ldquo;Apex Bank keeps policy unchanged&rdquo; —
              can fail to merge, and you will occasionally see the same event as two entries. We
              accept that, because inventing a corroboration that does not exist is the worse
              error for a product like this one.
            </p>
          </Section>

          <Section id="briefs" num="04" title="The AI briefs">
            <p>
              Where a story has several sources, a language model writes a short brief summarising
              what they collectively say and, more usefully, where they contradict each other.
              These are machine-written and not human-edited, which is stated on every brief.
              Treat them as a reading aid and check them against the sources listed underneath —
              all of which link out to the newsroom that did the work.
            </p>
            <p>
              Briefs are checked before they are shown: a fact or claim attributed to an outlet
              that is not actually covering the story is removed, and so is any comparison with
              official documents when none were in the reporting. The daily{' '}
              <Link
                href="/briefing"
                className="text-[var(--accent)] underline underline-offset-2 hover:text-[var(--foreground)]"
              >
                Briefing
              </Link>{' '}
              follows the same rules and includes only stories a second newsroom has confirmed.
            </p>
            <p>
              Ultra News does not republish anyone&rsquo;s article. Every story shows a short
              excerpt and sends you to the original.
            </p>
          </Section>

          <Section id="shortcomings" num="05" title="Where it falls short">
            <p>
              Topic classification is semantic rather than editorial, and misfiles things near
              category boundaries. Publisher independence is inferred from domains and mapped
              ownership groups, so two outlets under unmapped common ownership may still count
              separately. Coverage skews toward English-language feeds. Timestamps come from
              publishers and are sometimes wrong, which distorts who appears to have broken a
              story.
            </p>
            <p>
              The source registry, including which feeds are currently failing, is{' '}
              <Link
                href="/sources"
                className="text-[var(--accent)] underline underline-offset-2 hover:text-[var(--foreground)]"
              >
                published in full
              </Link>
              , and raw RSS feeds are listed on the{' '}
              <Link
                href="/rss"
                className="text-[var(--accent)] underline underline-offset-2 hover:text-[var(--foreground)]"
              >
                RSS directory
              </Link>
              .
            </p>
          </Section>

          <Section id="open-source" num="06" title="Open source">
            <p>
              The whole system is open source — ingestion, clustering, the thresholds and the
              benchmarks used to set them. If you think a threshold is wrong, the measurement is
              there to argue with.
            </p>
            <div className="pt-2">
              <a
                href="https://github.com/emmanuelrichard01/ULTRA-NEWS"
                target="_blank"
                rel="noopener noreferrer"
                data-cursor="external"
                className="pill pill-solid group"
              >
                View the source
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="hover-fine-lift"
                >
                  <path d="M7 17 17 7M9 7h8v8" />
                </svg>
              </a>
            </div>
          </Section>
        </div>
      </div>

      {/* Tactile EditorialCard next-step links */}
      <section aria-labelledby="next-steps-heading" className="mt-8 border-t border-[var(--border)] pt-12">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-3">Continue reading</p>
            <h2
              id="next-steps-heading"
              className="text-display-lg font-display text-[var(--foreground)]"
            >
              Inspect the wire yourself
            </h2>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {NEXT_STEPS.map((item, idx) => (
            <Reveal key={item.href} index={idx}>
              <EditorialCard
                cursor={item.cursor}
                tone="elevated"
                className="h-full"
                surfaceClassName="p-5"
              >
                <Link
                  href={item.href}
                  className="flex h-full flex-col justify-between gap-5 after:absolute after:inset-0 after:content-['']"
                >
                  <div>
                    <p className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                      {item.eyebrow}
                    </p>
                    <h3 className="font-display mt-2.5 text-[28px] leading-[1.08] text-[var(--foreground)]">
                      <span className="headline-link">{item.title}</span>
                    </h3>
                    <p className="text-body-sm mt-2.5 text-[var(--foreground-muted)]">
                      {item.description}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--foreground)]">
                    Open
                    <ArrowRight className="nudge-arrow" size={13} />
                  </span>
                </Link>
              </EditorialCard>
            </Reveal>
          ))}
        </div>
      </section>
    </div>
  );
}
