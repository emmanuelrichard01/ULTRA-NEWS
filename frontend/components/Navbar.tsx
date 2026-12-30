"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

import BrandMark from './BrandMark';
import { ThemeToggle } from './ThemeToggle';
import { AskSparkle } from './AskTrigger';
import { useAsk } from './AskProvider';
import { GlassSlidingLens, useGlassPointer } from './LiquidGlass';
import { EDITIONS, editionHref } from '@/lib/editions';
import { CATEGORY_MAP, topicHue } from '@/lib/types';

/**
 * Unified single-row editorial navigation header.
 *
 * Designed for calm visual hierarchy on both desktop (60px) and mobile (56px):
 *   - Left:   Permanent BrandMark anchor (zero disappearing masthead jump).
 *   - Center: Quiet Liquid Glass segmented rail with five primary destinations
 *             (`The Wire`, `The Record`, `Briefing`, `Verify`, `Sections ▾`)
 *             and a gliding refractive lens. When viewing a beat or secondary
 *             surface, `Sections ▾` adapts its label and indicator dot for
 *             instant wayfinding without adding a second bar.
 *   - Right:  Compact `Ask ⌘K` Wire Room pill + `ThemeToggle` (+ minimal
 *             two-line menu trigger below `lg`).
 *
 * At rest (scrollY = 0) the bar sits flat on archival paper with a crisp
 * hairline; once scrolling begins it materializes smoothly into translucent
 * Apple Liquid Glass (`data-stuck="true"`).
 */

const PRIMARY_LINKS = [
  { name: 'The Wire', href: '/' },
  { name: 'The Record', href: '/record' },
  { name: 'Briefing', href: '/briefing' },
  { name: 'Verify', href: '/verify' },
] as const;

const TOPICS = Object.entries(CATEGORY_MAP).map(([slug, info]) => ({
  slug,
  name: info.displayName,
  href: `/${slug}`,
}));

const EVIDENCE_LINKS = [
  {
    name: 'Track Record',
    href: '/track-record',
    description: 'Rolling confirmation funnel & break-first ledger',
  },
  {
    name: 'Source Transparency',
    href: '/sources',
    description: '103 live feeds across 95 independent desks',
  },
  {
    name: 'Corrections Ledger',
    href: '/corrections',
    description: 'Tracked publisher edits & retractions',
  },
  {
    name: 'Methodology & Evals',
    href: '/methodology',
    description: 'Subjective logic, receipts & live evals',
  },
] as const;

const PROTOCOL_LINKS = [
  { name: 'RSS & OPML', href: '/rss' },
  { name: 'MCP 5.1.0', href: '/methodology#mcp' },
  { name: 'How it works', href: '/about' },
] as const;

const SECONDARY_LABELS: Record<string, string> = {
  '/developing': 'Developing',
  '/track-record': 'Track Record',
  '/sources': 'Sources',
  '/corrections': 'Corrections',
  '/methodology': 'Methodology',
  '/rss': 'RSS & OPML',
  '/about': 'About',
};

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [sectionsOpen, setSectionsOpen] = useState(false);
  const [stuck, setStuck] = useState(false);

  const rawPathname = usePathname();
  // Next.js 16 ISR revalidation on Vercel can serialize the root route's
  // canonical path as "/index" in the Flight payload.
  const pathname = !rawPathname || rawPathname === '/index' ? '/' : rawPathname;

  const { open: openAsk } = useAsk();
  const railRef = useRef<HTMLDivElement>(null);
  const sectionsWrapRef = useRef<HTMLDivElement>(null);
  const sectionsButtonRef = useRef<HTMLButtonElement>(null);
  const glassPointer = useGlassPointer<HTMLButtonElement>();

  // Close menus on navigation during render so incoming routes never flash stale chrome.
  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setMenuOpen(false);
    setSectionsOpen(false);
  }

  // Flip `data-stuck` only when crossing the 12px threshold — zero per-frame renders.
  useEffect(() => {
    const sync = () => {
      const next = window.scrollY > 12;
      setStuck((prev) => (prev === next ? prev : next));
    };
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, []);

  // Lock background scroll while the mobile navigation sheet is open.
  useEffect(() => {
    if (!menuOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Dismiss desktop Sections popover on Escape or outside pointer press.
  useEffect(() => {
    if (!sectionsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (sectionsWrapRef.current && target && !sectionsWrapRef.current.contains(target)) {
        setSectionsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSectionsOpen(false);
        sectionsButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [sectionsOpen]);

  // Resolve active section metadata for calm wayfinding on `Sections ▾`.
  const activeTopic = TOPICS.find((t) => pathname === t.href) ?? null;
  const secondaryLabel =
    SECONDARY_LABELS[pathname] ??
    (pathname.startsWith('/sources/') ? 'Sources' : null);
  const isSectionsActive = Boolean(activeTopic || secondaryLabel);
  const sectionsTriggerLabel = activeTopic?.name ?? secondaryLabel ?? 'Sections';
  const sectionsDotColor = activeTopic
    ? topicHue(activeTopic.slug)
    : secondaryLabel
      ? 'var(--verified-teal)'
      : null;

  // Dependency key for GlassSlidingLens so the capsule glides cleanly on route changes.
  const activeNavKey = isSectionsActive ? `sections:${sectionsTriggerLabel}` : pathname;

  return (
    <header
      data-stuck={stuck}
      className="glass-header group/bar sticky top-0 z-50 w-full"
    >
      <div className="mx-auto grid h-[var(--header-h)] max-w-[var(--page-max)] grid-cols-[1fr_auto] items-center gap-3 px-4 sm:px-6 lg:grid-cols-[1fr_auto_1fr] lg:gap-4">
        {/* -------------------------------------------------------- Brand */}
        <div className="flex min-w-0 items-center justify-self-start">
          <Link
            href="/"
            translate="no"
            aria-label="Ultra News — home"
            className="group inline-flex items-center rounded-lg py-1 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--accent)]"
          >
            <span className="hidden sm:block">
              <BrandMark size={20} variant="interactive" />
            </span>
            <span className="sm:hidden">
              <BrandMark size={18} variant="interactive" />
            </span>
          </Link>
        </div>

        {/* ------------------------------- Desktop Primary Pill Navigation */}
        <nav
          aria-label="Primary"
          className="relative hidden items-center justify-self-center lg:flex"
        >
          <div ref={sectionsWrapRef} className="relative">
            <div
              ref={railRef}
              className="glass-track relative inline-flex items-center gap-0.5 rounded-[var(--radius-pill)] p-1"
            >
              <GlassSlidingLens
                containerRef={railRef}
                activeKey={activeNavKey}
                variant="nav"
              />

              {PRIMARY_LINKS.map((item) => {
                const active =
                  item.href === '/briefing'
                    ? pathname === '/briefing' || pathname.startsWith('/briefing/')
                    : pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={`relative z-[1] inline-flex h-8 items-center whitespace-nowrap rounded-[var(--radius-pill)] px-3.5 text-[13px] tracking-[-0.01em] transition-colors ${
                      active
                        ? 'font-medium text-[var(--foreground)]'
                        : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {item.name}
                  </Link>
                );
              })}

              <button
                ref={sectionsButtonRef}
                type="button"
                onClick={() => setSectionsOpen((prev) => !prev)}
                aria-expanded={sectionsOpen}
                aria-controls="sections-popover"
                aria-haspopup="true"
                data-glass-active={isSectionsActive ? 'true' : undefined}
                className={`relative z-[1] inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] px-3.5 text-[13px] tracking-[-0.01em] transition-colors ${
                  isSectionsActive || sectionsOpen
                    ? 'font-medium text-[var(--foreground)]'
                    : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                {sectionsDotColor && (
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: sectionsDotColor }}
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                  />
                )}
                <span>{sectionsTriggerLabel}</span>
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className={`shrink-0 opacity-70 transition-transform duration-200 ease-[var(--ease-out)] ${
                    sectionsOpen ? 'rotate-180 opacity-100' : ''
                  }`}
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>
            </div>

            {/* -------------------- Airy 2-Column Liquid Glass Sections Menu */}
            {sectionsOpen && (
              <div
                id="sections-popover"
                role="region"
                aria-label="Beats and platform directory"
                className="glass-dialog animate-popover-in absolute left-1/2 top-[calc(100%+10px)] z-50 w-[540px] -translate-x-1/2 origin-top rounded-2xl border border-[var(--glass-border-strong)] p-5"
              >
                <div className="grid grid-cols-[1.15fr_1fr] gap-6">
                  {/* Left column — All 9 Beats + Developing */}
                  <div className="min-w-0">
                    <div className="mb-2.5 flex items-center justify-between px-2">
                      <span className="font-data text-[10.5px] font-medium uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                        Beats
                      </span>
                      <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                        {TOPICS.length}
                      </span>
                    </div>

                    <ul className="grid grid-cols-2 gap-0.5">
                      {TOPICS.map((topic) => {
                        const active = pathname === topic.href;
                        return (
                          <li key={topic.slug}>
                            <Link
                              href={topic.href}
                              onClick={() => setSectionsOpen(false)}
                              aria-current={active ? 'page' : undefined}
                              className={`group/beat flex items-center gap-2 rounded-xl px-2 py-1.5 text-[13px] transition-colors ${
                                active
                                  ? 'bg-[var(--surface-elevated)] font-medium text-[var(--foreground)]'
                                  : 'text-[var(--foreground-muted)] hover:bg-[var(--surface)]/80 hover:text-[var(--foreground)]'
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                style={{ backgroundColor: topicHue(topic.slug) }}
                                className="h-1.5 w-1.5 shrink-0 rounded-full transition-transform duration-200 [@media(hover:hover)_and_(pointer:fine)]:group-hover/beat:scale-125"
                              />
                              <span className="truncate">{topic.name}</span>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>

                    <div className="mt-3 border-t border-[var(--border)] pt-2.5">
                      <Link
                        href="/developing"
                        onClick={() => setSectionsOpen(false)}
                        aria-current={pathname === '/developing' ? 'page' : undefined}
                        className={`flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition-colors ${
                          pathname === '/developing'
                            ? 'bg-[var(--surface-elevated)] text-[var(--foreground)]'
                            : 'hover:bg-[var(--surface)]/80'
                        }`}
                      >
                        <span>
                          <span className="block text-[13px] font-medium leading-tight text-[var(--foreground)]">
                            Developing
                          </span>
                          <span className="mt-0.5 block text-[11.5px] text-[var(--foreground-subtle)]">
                            Breaking &amp; moving coverage
                          </span>
                        </span>
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--signal-amber)]"
                        />
                      </Link>
                    </div>
                  </div>

                  {/* Right column — Evidence & Protocol */}
                  <div className="flex min-w-0 flex-col justify-between border-l border-[var(--border)] pl-5">
                    <div>
                      <span className="font-data mb-2.5 block px-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                        Evidence
                      </span>
                      <ul className="space-y-0.5">
                        {EVIDENCE_LINKS.map((item) => {
                          const active =
                            pathname === item.href ||
                            (item.href === '/sources' && pathname.startsWith('/sources/'));
                          return (
                            <li key={item.href}>
                              <Link
                                href={item.href}
                                onClick={() => setSectionsOpen(false)}
                                aria-current={active ? 'page' : undefined}
                                className={`block rounded-xl px-2 py-1.5 transition-colors ${
                                  active
                                    ? 'bg-[var(--surface-elevated)] text-[var(--foreground)]'
                                    : 'hover:bg-[var(--surface)]/80'
                                }`}
                              >
                                <span className="block text-[13px] font-medium leading-tight text-[var(--foreground)]">
                                  {item.name}
                                </span>
                                <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--foreground-subtle)]">
                                  {item.description}
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border)] px-2 pt-2.5">
                      {PROTOCOL_LINKS.map((item) => (
                        <Link
                          key={item.href}
                          href={item.href}
                          onClick={() => setSectionsOpen(false)}
                          className="inline-flex items-center gap-1.5 text-[12px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                        >
                          {item.href === '/methodology#mcp' && (
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]"
                            />
                          )}
                          <span>{item.name}</span>
                        </Link>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </nav>

        {/* ----------------------------------------------- Utility Controls */}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => openAsk()}
            {...glassPointer}
            aria-label="Open The Wire Room"
            title="The Wire Room (⌘K)"
            className="glass-control ai-border group inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] px-3 text-[13px] font-medium tracking-[-0.01em] text-[var(--foreground)]"
          >
            <AskSparkle className="h-3.5 w-3.5 shrink-0 text-[var(--accent)] transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
            <span className="whitespace-nowrap">Ask</span>
            <kbd className="font-data hidden rounded-[5px] border border-[var(--glass-border)] bg-[var(--surface)]/75 px-1.5 py-0.5 text-[10px] leading-none text-[var(--foreground-subtle)] lg:inline-block">
              ⌘K
            </kbd>
          </button>

          <div className="shrink-0 [&_button]:h-9 [&_button]:w-9">
            <ThemeToggle />
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            {...glassPointer}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="glass-control flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--foreground)] lg:hidden"
          >
            <span className="relative flex h-3 w-4 items-center justify-center" aria-hidden="true">
              <span
                className={`absolute h-[1.5px] w-4 rounded-full bg-current transition-transform duration-200 ease-[var(--ease-out)] ${
                  menuOpen ? 'rotate-45' : '-translate-y-[3.5px]'
                }`}
              />
              <span
                className={`absolute h-[1.5px] w-4 rounded-full bg-current transition-transform duration-200 ease-[var(--ease-out)] ${
                  menuOpen ? '-rotate-45' : 'translate-y-[3.5px]'
                }`}
              />
            </span>
          </button>
        </div>
      </div>

      {/* ----------------------------------------------------- Mobile Sheet */}
      <div
        id="mobile-menu"
        hidden={!menuOpen}
        className="pb-safe overscroll-contain absolute inset-x-0 top-full h-[calc(100dvh-var(--header-h))] overflow-y-auto border-t border-[var(--border)] bg-[var(--background)] px-5 pb-16 pt-5 sm:px-6 lg:hidden"
      >
        <div className="mx-auto max-w-lg space-y-6">
          {/* Quick Actions */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                openAsk();
              }}
              className="glass-control ai-border flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-[13.5px] font-medium text-[var(--foreground)]"
            >
              <AskSparkle className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <span>Wire Room</span>
            </button>
            <Link
              href="/verify"
              onClick={() => setMenuOpen(false)}
              aria-current={pathname === '/verify' ? 'page' : undefined}
              className={`flex h-11 items-center justify-center gap-2 rounded-xl border px-3 text-[13.5px] font-medium transition-colors ${
                pathname === '/verify'
                  ? 'border-[var(--foreground)] bg-[var(--inverse)] text-[var(--inverse-foreground)]'
                  : 'border-[var(--border)] bg-[var(--surface)]/65 text-[var(--foreground)] hover:border-[var(--border-strong)]'
              }`}
            >
              <span>Verify a claim</span>
            </Link>
          </div>

          {/* Editions */}
          <div>
            <p className="font-data mb-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Editions
            </p>
            <ul className="divide-y divide-[var(--border)]/70">
              {EDITIONS.map((edition) => {
                const href = editionHref(edition);
                const active = pathname === href;
                return (
                  <li key={edition.slug || 'wire'}>
                    <Link
                      href={href}
                      onClick={() => setMenuOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className="flex items-center justify-between gap-3 py-3 transition-colors"
                    >
                      <span className="min-w-0">
                        <span
                          className={`block text-[15px] leading-snug ${
                            active
                              ? 'font-medium text-[var(--foreground)]'
                              : 'text-[var(--foreground)]/90'
                          }`}
                        >
                          {edition.name}
                        </span>
                        <span className="mt-0.5 block text-[12px] text-[var(--foreground-subtle)]">
                          {edition.rubric}
                        </span>
                      </span>
                      {active && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--verified-teal)]"
                        />
                      )}
                    </Link>
                  </li>
                );
              })}
              <li>
                <Link
                  href="/briefing"
                  onClick={() => setMenuOpen(false)}
                  aria-current={
                    pathname === '/briefing' || pathname.startsWith('/briefing/')
                      ? 'page'
                      : undefined
                  }
                  className="flex items-center justify-between gap-3 py-3 transition-colors"
                >
                  <span className="min-w-0">
                    <span
                      className={`block text-[15px] leading-snug ${
                        pathname === '/briefing' || pathname.startsWith('/briefing/')
                          ? 'font-medium text-[var(--foreground)]'
                          : 'text-[var(--foreground)]/90'
                      }`}
                    >
                      The Briefing
                    </span>
                    <span className="mt-0.5 block text-[12px] text-[var(--foreground-subtle)]">
                      Today&rsquo;s confirmed stories &amp; studio audio
                    </span>
                  </span>
                  {(pathname === '/briefing' || pathname.startsWith('/briefing/')) && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--verified-teal)]"
                    />
                  )}
                </Link>
              </li>
            </ul>
          </div>

          {/* All 9 Beats */}
          <div className="border-t border-[var(--border)] pt-5">
            <p className="font-data mb-3 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Beats
            </p>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {TOPICS.map((topic) => {
                const active = pathname === topic.href;
                return (
                  <Link
                    key={topic.slug}
                    href={topic.href}
                    onClick={() => setMenuOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-[13.5px] transition-colors ${
                      active
                        ? 'bg-[var(--surface-elevated)] font-medium text-[var(--foreground)] ring-1 ring-[var(--border-strong)]'
                        : 'text-[var(--foreground-muted)] hover:bg-[var(--surface)]/70 hover:text-[var(--foreground)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: topicHue(topic.slug) }}
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                    />
                    <span className="truncate">{topic.name}</span>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Evidence & Protocol */}
          <div className="border-t border-[var(--border)] pt-5">
            <p className="font-data mb-3 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Evidence &amp; Protocol
            </p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              {[...EVIDENCE_LINKS, ...PROTOCOL_LINKS].map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href === '/sources' && pathname.startsWith('/sources/'));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMenuOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className={`text-[13px] transition-colors ${
                      active
                        ? 'font-medium text-[var(--foreground)]'
                        : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {item.name}
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Quiet Editorial Dateline Footer */}
          <MobileDateline />
        </div>
      </div>
    </header>
  );
}

/**
 * Quiet editorial dateline rendered at the foot of the mobile menu drawer so
 * the primary header bar stays uncluttered while preserving broadsheet context.
 */
function MobileDateline() {
  const [dateLabel, setDateLabel] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDateLabel(
        new Date().toLocaleDateString('en-GB', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })
      );
    }, 0);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] pt-4 text-[11.5px] text-[var(--foreground-subtle)]">
      <span suppressHydrationWarning>{dateLabel ?? '\u00A0'}</span>
      <span className="font-data inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]" />
        103 live feeds · 95 desks
      </span>
    </div>
  );
}
