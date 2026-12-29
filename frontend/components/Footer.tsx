import Link from 'next/link';

import { EDITIONS_BY_SLUG, editionHref } from '@/lib/editions';
import { CATEGORY_MAP, topicHue } from '@/lib/types';
import { BrandGlyph } from './BrandMark';
import { FooterBackToTop, FooterCommandCard, FooterReplayIntro } from './FooterActions';
import FooterWireGlobe from './FooterWireGlobe';

/**
 * The closing band — 2027 darkroom spatial observatory & editorial colophon.
 *
 * Set on the fixed inverse darkroom ground (`#0e0d0c`), bridged from daylight
 * archival paper via `.footer-bridge` and `.prism-hairline`, so every page ends
 * with unmistakable editorial weight. Keeps zero client JavaScript of its own:
 * interactive MCP/Wire Room controls live in `FooterActions`, and the 3D
 * sphere-projected ASCII Web Component lives in `FooterWireGlobe`.
 */

const PLATFORM_STATUS = [
  { label: 'Evidence Graph v5', href: '/methodology', live: true },
  { label: '13/13 Eval Gates', href: '/methodology#evals', live: false },
  { label: '56 Monitored Feeds', href: '/sources', live: false },
  { label: 'MCP 5.0.0 Live', href: '/methodology#mcp', live: false },
];

const LEGEND = [
  {
    filled: 1,
    color: 'rgb(244 241 236 / 0.62)',
    label: '1 outlet',
    meaning: 'Reported once. Not yet confirmed.',
  },
  {
    filled: 2,
    color: 'var(--signal-amber)',
    label: '2 outlets',
    meaning: 'A second newsroom has confirmed it.',
  },
  {
    filled: 4,
    color: 'var(--verified-teal)',
    label: '3+ outlets',
    meaning: 'Independently corroborated.',
  },
];

const EDITION_ORDER = ['', 'record', 'developing'] as const;

const ORDERED_EDITIONS = EDITION_ORDER.map((slug) => EDITIONS_BY_SLUG[slug]).filter(Boolean);

const TOPICS = Object.entries(CATEGORY_MAP).map(([slug, info]) => ({
  slug,
  name: info.displayName,
}));

const PLATFORM_LINKS = [
  { name: 'Verify a claim', href: '/verify' },
  { name: 'Source transparency', href: '/sources' },
  { name: 'Corrections ledger', href: '/corrections' },
  { name: 'Methodology & evals', href: '/methodology' },
  { name: 'RSS & OPML feeds', href: '/rss' },
];

function Column({
  id,
  title,
  badge,
  children,
}: {
  id: string;
  title: string;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <nav aria-labelledby={id} className="min-w-0">
      <h2
        id={id}
        className="font-display mb-4 flex items-baseline gap-2 text-[21px] leading-tight text-[#f4f1ec]"
      >
        <span>{title}</span>
        {badge ? (
          <span className="font-data text-[11px] font-normal tabular-nums text-[#f4f1ec]/55">{badge}</span>
        ) : null}
      </h2>
      {children}
    </nav>
  );
}

const linkClass =
  'text-[13.5px] leading-snug text-[#f4f1ec]/72 transition-colors hover:text-[#f4f1ec]';

export default function Footer() {
  return (
    <div className="mt-24">
      {/* Atmospheric polarity crossing: softly dims the daylight paper ground
          into the darkroom footer with a restrained prismatic optical edge. */}
      <div className="footer-bridge" aria-hidden="true" />
      <div className="prism-hairline" aria-hidden="true" />

      {/* Fixed darkroom inks + scoped `.dark` token polarity so `--verified-teal`,
          `--signal-amber`, `--topic-*`, and focus rings render at calibrated
          darkroom luminance in both Light and Dark themes. */}
      <footer className="dark relative overflow-x-clip bg-[#0e0d0c] text-[#f4f1ec]">
        {/* Ambient spatial dome glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[28rem] bg-[radial-gradient(52%_82%_at_76%_24%,rgba(106,168,223,0.085),transparent_68%),radial-gradient(46%_70%_at_16%_8%,rgba(227,166,80,0.048),transparent_66%)]"
        />

        <div className="relative mx-auto max-w-[var(--page-max)] px-4 pb-12 pt-14 sm:px-6 sm:pt-16">
          {/* Band 1 — Spatial Observatory & Editorial Command Stage */}
          <div className="grid gap-10 border-b border-white/10 pb-12 lg:grid-cols-[minmax(0,0.96fr)_minmax(0,1.04fr)] lg:items-center lg:gap-12">
            {/* Left — Editorial Masthead, Live Status & MCP Command Deck */}
            <div className="flex min-w-0 flex-col justify-between gap-7">
              <div>
                <p className="font-data mb-4 flex items-center gap-2 text-[10.5px] uppercase tracking-[0.14em] text-[#f4f1ec]/50">
                  <span className="h-[1px] w-5 bg-[#6aa8df]/70" aria-hidden="true" />
                  <span>Open Evidence Wire · Global Corroboration</span>
                </p>

                <Link
                  href="/"
                  aria-label="Ultra News home"
                  translate="no"
                  className="group inline-flex items-center gap-4"
                >
                  <BrandGlyph size={44} variant="interactive" className="shrink-0" />
                  <span className="font-display block text-[clamp(2.85rem,6vw,5.25rem)] leading-[0.9] tracking-[-0.03em] text-[#f4f1ec]">
                    Ultra{' '}
                    <span className="italic text-[#f4f1ec]/58 transition-colors duration-300 group-hover:text-[#f4f1ec]/85">
                      News
                    </span>
                  </span>
                </Link>

                <p className="mt-4 max-w-lg text-[14.5px] leading-relaxed text-[#f4f1ec]/72">
                  Evidence-first news intelligence — grouping global coverage by independent
                  reporting origins, collapsing wire syndication, and auditing every claim openly.
                </p>

                {/* Live Platform Status Strip */}
                <div
                  aria-label="Platform capabilities"
                  className="mt-5 flex flex-wrap items-center gap-2"
                >
                  {PLATFORM_STATUS.map((item) => (
                    <Link
                      key={item.label}
                      href={item.href}
                      data-cursor="inspect"
                      className="font-data inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.035] px-3 py-1 text-[11px] text-[#f4f1ec]/78 transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-white/28 hover:bg-white/[0.08] hover:text-[#f4f1ec] active:scale-[0.97]"
                    >
                      {item.live ? (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--verified-teal)]"
                          aria-hidden="true"
                        />
                      ) : null}
                      <span>{item.label}</span>
                    </Link>
                  ))}
                </div>
              </div>

              <div className="w-full max-w-[460px] min-w-0">
                <FooterCommandCard />
              </div>
            </div>

            {/* Right — Interactive 3D Sphere-Projected ASCII Web Component Observatory */}
            <div className="w-full min-w-0">
              <FooterWireGlobe />
            </div>
          </div>

          {/* Band 2 — 5-Column Architectural Directory */}
          <div className="grid gap-10 py-12 sm:grid-cols-2 lg:grid-cols-[1.45fr_0.95fr_1.05fr_1fr_1fr] lg:gap-8 xl:gap-10">
            {/* Col 1 — Reading the Evidence */}
            <section
              aria-labelledby="footer-legend"
              className="min-w-0 sm:col-span-2 lg:col-span-1"
            >
              <h2
                id="footer-legend"
                className="font-display mb-4 text-[21px] leading-tight text-[#f4f1ec]"
              >
                Reading the Evidence
              </h2>
              <ul className="space-y-3">
                {LEGEND.map((row) => (
                  <li key={row.label} className="flex items-start gap-3">
                    <span className="mt-[3px] flex shrink-0 items-end gap-[2px]" aria-hidden="true">
                      {[0, 1, 2, 3].map((i) => (
                        <span
                          key={i}
                          className="w-[3px] rounded-[1px]"
                          style={{
                            height: `${6 + i * 2}px`,
                            backgroundColor:
                              i < row.filled ? row.color : 'rgb(255 255 255 / 0.14)',
                          }}
                        />
                      ))}
                    </span>
                    <span className="font-data w-[74px] shrink-0 text-[12px] tabular-nums text-[#f4f1ec]/90">
                      {row.label}
                    </span>
                    <span className="min-w-0 text-[12.5px] leading-snug text-[#f4f1ec]/65">
                      {row.meaning}
                    </span>
                  </li>
                ))}
              </ul>

              {/* Wire-Syndication Collapse Visual Legend */}
              <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.025] p-3.5">
                <p className="font-data text-[10px] font-semibold uppercase tracking-[0.1em] text-[#f4f1ec]/65">
                  Wire-syndication collapse
                </p>
                <div
                  className="mt-2.5 flex h-[5px] w-full items-stretch gap-[2px] overflow-hidden rounded-full"
                  aria-hidden="true"
                >
                  <span className="w-[62%] rounded-l-full bg-[var(--verified-teal)]" />
                  <span className="flex-1 rounded-r-full bg-[var(--signal-amber)]/85" />
                </div>
                <ul className="mt-2.5 space-y-1.5 text-[12px] leading-snug">
                  <li className="flex items-center gap-2 text-[#f4f1ec]/85">
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--verified-teal)]"
                      aria-hidden="true"
                    />
                    <span>Original newsroom</span>
                  </li>
                  <li className="flex items-start gap-2 text-[#f4f1ec]/65">
                    <span
                      className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--signal-amber)]"
                      aria-hidden="true"
                    />
                    <span>Wire reprint (collapsed to 1 origin)</span>
                  </li>
                </ul>
              </div>
            </section>

            {/* Col 2 — Editions */}
            <Column id="footer-editions" title="Editions">
              <ul className="space-y-3.5">
                <li>
                  <Link href="/briefing" className={`${linkClass} block font-medium text-[#f4f1ec]/88`}>
                    The Briefing
                  </Link>
                  <span className="mt-0.5 block text-[12px] leading-snug text-[#f4f1ec]/58">
                    Today, confirmed, in two minutes
                  </span>
                </li>
                {ORDERED_EDITIONS.map((edition) => (
                  <li key={edition.slug || 'wire'}>
                    <Link
                      href={editionHref(edition)}
                      className={`${linkClass} block font-medium text-[#f4f1ec]/88`}
                    >
                      {edition.name}
                    </Link>
                    <span className="mt-0.5 block text-[12px] leading-snug text-[#f4f1ec]/58">
                      {edition.rubric}
                    </span>
                  </li>
                ))}
              </ul>
            </Column>

            {/* Col 3 — All 9 Beats */}
            <Column id="footer-beats" title="Beats" badge={String(TOPICS.length)}>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                {TOPICS.map((topic) => (
                  <li key={topic.slug} className="min-w-0">
                    <Link
                      href={`/${topic.slug}`}
                      className={`${linkClass} group inline-flex max-w-full items-center gap-2`}
                    >
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full transition-transform duration-200 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-125"
                        style={{ backgroundColor: topicHue(topic.slug) }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{topic.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Column>

            {/* Col 4 — Evidence Platform */}
            <Column id="footer-platform" title="Evidence Platform">
              <ul className="space-y-2.5">
                {PLATFORM_LINKS.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} className={linkClass}>
                      {link.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </Column>

            {/* Col 5 — Developers & Open Source */}
            <Column id="footer-developers" title="Developers & Open Source">
              <ul className="space-y-2.5">
                <li>
                  <Link href="/methodology#mcp" className={linkClass}>
                    Remote MCP 5.0.0
                  </Link>
                </li>
                <li>
                  <a
                    href="https://ultra-news-emc.koyeb.app/api/v1/methodology/evals"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkClass}
                  >
                    Public eval JSON ↗
                  </a>
                </li>
                <li>
                  <a href="/llms.txt" className={`${linkClass} font-data text-[12.5px]`}>
                    llms.txt
                  </a>
                </li>
                <li>
                  <a href="/llms-full.txt" className={`${linkClass} font-data text-[12.5px]`}>
                    llms-full.txt
                  </a>
                </li>
                <li>
                  <a
                    href="https://github.com/emmanuelrichard01/ULTRA-NEWS"
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkClass}
                  >
                    Source code ↗
                  </a>
                </li>
                <li>
                  <Link href="/about" className={linkClass}>
                    How it works
                  </Link>
                </li>
                <li className="flex items-center gap-2 pt-0.5 text-[13px] text-[#f4f1ec]/58">
                  <Link href="/privacy" className={linkClass}>
                    Privacy
                  </Link>
                  <span aria-hidden="true">·</span>
                  <Link href="/terms" className={linkClass}>
                    Terms
                  </Link>
                </li>
              </ul>
            </Column>
          </div>

          {/* Band 3 — Epistemic Pledge & Colophon */}
          <div className="flex flex-col gap-5 border-t border-white/10 pt-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl space-y-2 text-[13px] leading-relaxed text-[#f4f1ec]/60">
              <p>
                Ultra News links to reporting; it does not republish it. All
                articles remain the work and property of the newsrooms that
                produced them.
              </p>
              {/* The limit of the method, stated where everyone passes it rather
                  than only on /about. */}
              <p>
                A high corroboration count measures agreement, not truth: outlets
                can repeat one mistaken report. A low count is not a red flag
                either, because original reporting always starts at a single newsroom.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 lg:shrink-0">
              <p className="font-data text-[11px] tracking-[0.02em] text-[#f4f1ec]/60">
                MIT Licensed · Open Journalism Infrastructure
              </p>
              <FooterReplayIntro />
              <FooterBackToTop />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
