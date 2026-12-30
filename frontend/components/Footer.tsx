import Link from 'next/link';

import { BROWSER_API_URL } from '@/lib/api';
import { EDITIONS_BY_SLUG, editionHref } from '@/lib/editions';
import { CATEGORY_MAP } from '@/lib/types';
import { BrandGlyph } from './BrandMark';
import { FooterBackToTop, FooterCommandCard } from './FooterActions';
import FooterWireGlobe from './FooterWireGlobe';

/**
 * Editorial darkroom footer and the live Wire Observatory.
 *
 * Three calm bands on matte darkroom ink (`#0d0e10`):
 *   1. Identity, Wire Room / MCP access, and the observatory: a sunlit ASCII
 *      Earth that replays today's corroborated stories desk by desk.
 *   2. Balanced 4-column directory (Editions, Beats, Transparency, Open Protocol).
 *   3. Inline corroboration scale and honest epistemic colophon.
 */

const LEGEND = [
  { filled: 1, color: 'rgb(244 241 236 / 0.58)', label: '1 outlet', meaning: 'Single report' },
  { filled: 2, color: 'var(--signal-amber)', label: '2 outlets', meaning: 'Developing' },
  { filled: 4, color: 'var(--verified-teal)', label: '3+ outlets', meaning: 'Corroborated' },
];

const EDITION_ORDER = ['', 'record', 'developing'] as const;
const ORDERED_EDITIONS = EDITION_ORDER.map((slug) => EDITIONS_BY_SLUG[slug]).filter(Boolean);

const TOPICS = Object.entries(CATEGORY_MAP).map(([slug, info]) => ({
  slug,
  name: info.displayName,
}));

const TRANSPARENCY_LINKS = [
  { name: 'Track Record', href: '/track-record' },
  { name: 'Source transparency', href: '/sources' },
  { name: 'Corrections ledger', href: '/corrections' },
  { name: 'Methodology & evals', href: '/methodology' },
  { name: 'How it works', href: '/about' },
  { name: 'RSS & OPML feeds', href: '/rss' },
];

function Column({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <nav aria-labelledby={id} className="min-w-0">
      <h2
        id={id}
        className="mb-3.5 text-[12px] font-semibold tracking-[0.04em] text-[#f4f5f7]/55"
      >
        {title}
      </h2>
      {children}
    </nav>
  );
}

const linkClass =
  'text-[13.5px] leading-snug text-[#f4f5f7]/76 transition-colors duration-150 hover:text-[#f4f5f7]';

export default function Footer() {
  return (
    <footer className="dark mt-24 border-t border-[var(--border)] bg-[#0d0e10] text-[#f4f5f7]">
      <div className="mx-auto max-w-[var(--page-max)] px-4 pb-10 pt-14 sm:px-6 sm:pt-16">
        {/* Band 1 — Identity, MCP Access & Floating 3D Global Wire Observatory */}
        <div className="grid gap-12 pb-12 lg:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)] lg:items-center lg:gap-16">
          <div className="flex min-w-0 flex-col gap-7">
            <div>
              <Link
                href="/"
                aria-label="Ultra News home"
                translate="no"
                className="group inline-flex items-center gap-3.5"
              >
                <BrandGlyph size={38} variant="interactive" className="shrink-0" />
                <span className="font-display block text-[clamp(2.2rem,4vw,3.15rem)] leading-[0.95] tracking-[-0.025em] text-[#f4f5f7]">
                  Ultra News
                </span>
              </Link>

              <p className="mt-4 max-w-md text-[14.5px] leading-relaxed text-[#f4f5f7]/70">
                Global news grouped by event and weighed by independent newsrooms. Wire reprints
                collapse to their original desk, and every claim links to its source.
              </p>
            </div>

            <FooterCommandCard />
          </div>

          <div className="w-full min-w-0">
            <FooterWireGlobe />
          </div>
        </div>

        {/* Band 2 — Clean Architectural Directory (2x2 on mobile, 4-column on desktop) */}
        <div className="grid grid-cols-2 gap-x-6 gap-y-9 border-t border-white/10 py-10 lg:grid-cols-4 lg:gap-10">
          <Column id="footer-editions" title="Editions">
            <ul className="space-y-2.5">
              <li>
                <Link href="/briefing" className={linkClass}>
                  The Briefing
                </Link>
              </li>
              {ORDERED_EDITIONS.map((edition) => (
                <li key={edition.slug || 'wire'}>
                  <Link href={editionHref(edition)} className={linkClass}>
                    {edition.name}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/verify" className={linkClass}>
                  Verify a claim
                </Link>
              </li>
            </ul>
          </Column>

          <Column id="footer-beats" title="Beats">
            <ul className="grid grid-cols-1 gap-y-2 sm:grid-cols-2 sm:gap-x-4 sm:gap-y-2.5">
              {TOPICS.map((topic) => (
                <li key={topic.slug} className="min-w-0">
                  <Link href={`/${topic.slug}`} className={`${linkClass} block truncate`}>
                    {topic.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Column>

          <Column id="footer-transparency" title="Transparency">
            <ul className="space-y-2.5">
              {TRANSPARENCY_LINKS.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className={linkClass}>
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </Column>

          <Column id="footer-protocol" title="Open Protocol">
            <ul className="space-y-2.5">
              <li>
                <Link href="/methodology#mcp" className={linkClass}>
                  Remote MCP 5.1.0
                </Link>
              </li>
              <li>
                <a
                  href={`${BROWSER_API_URL}/api/v1/methodology/evals`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={linkClass}
                >
                  Live evals JSON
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
                  Source code
                </a>
              </li>
              <li className="flex items-center gap-2 pt-0.5 text-[13px] text-[#f4f5f7]/55">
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

        {/* Band 3 — Inline Corroboration Scale & Honest Colophon */}
        <div className="space-y-5 border-t border-white/10 pt-7">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-[12.5px] text-[#f4f5f7]/65">
            {LEGEND.map((row) => (
              <span key={row.label} className="inline-flex items-center gap-2">
                <span className="flex shrink-0 items-end gap-[2px]" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <span
                      key={i}
                      className="w-[2.5px] rounded-[1px]"
                      style={{
                        height: `${5 + i * 2}px`,
                        backgroundColor:
                          i < row.filled ? row.color : 'rgb(255 255 255 / 0.14)',
                      }}
                    />
                  ))}
                </span>
                <span className="font-data text-[11.5px] text-[#f4f5f7]/88">{row.label}</span>
                <span>{row.meaning}</span>
              </span>
            ))}
            <span className="text-[#f4f5f7]/52">
              Syndicated wire reprints collapse to one origin.
            </span>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="max-w-2xl text-[12.5px] leading-relaxed text-[#f4f5f7]/55">
              Ultra News links to reporting; it does not republish it. Corroboration counts
              independent agreement, not absolute truth — original scoops always begin at one desk.
            </p>

            <div className="flex shrink-0 items-center gap-4 text-[12px] text-[#f4f5f7]/55">
              <span className="font-data text-[11px]">MIT Licensed</span>
              <FooterBackToTop />
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
