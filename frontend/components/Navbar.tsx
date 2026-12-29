"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

import BrandMark from './BrandMark';
import { ThemeToggle } from './ThemeToggle';
import { AskSparkle } from './AskTrigger';
import { useAsk } from './AskProvider';
import { GlassSlidingLens, useGlassPointer } from './LiquidGlass';
import { ArrowRight } from './icons';
import { EDITIONS, editionHref } from '@/lib/editions';
import { CATEGORY_MAP, topicHue } from '@/lib/types';

/**
 * Masthead + floating Liquid Glass section dock.
 *
 * Two bands with clear roles:
 *
 *   Masthead     the broadsheet dateline, live feed telemetry link, centred
 *                nameplate, sleek utility links, and The Wire Room trigger.
 *                Scrolls away cleanly so article pages spend zero vertical fold
 *                on repeat branding.
 *   Section bar  sticky Liquid Glass dock carrying editions, all 9 beats, and
 *                the Evidence Platform popover. Once the masthead leaves the
 *                viewport, a compact mark slides in on the left while Ask +
 *                ThemeToggle glide in on the right so readers can launch The
 *                Wire Room or switch polarity mid-article.
 */

const TOPICS = Object.entries(CATEGORY_MAP).map(([slug, info]) => ({
  slug,
  name: info.displayName,
  href: `/${slug}`,
}));

const MASTHEAD_LINKS = [
  { name: 'Sources', href: '/sources' },
  { name: 'Corrections', href: '/corrections' },
  { name: 'Methodology', href: '/methodology' },
];

type PlatformIconId = 'verify' | 'sources' | 'corrections' | 'methodology';

const PLATFORM_VERIFICATION: {
  id: PlatformIconId;
  name: string;
  href: string;
  description: string;
}[] = [
  {
    id: 'verify',
    name: 'Verify a Claim',
    href: '/verify',
    description: 'Split & audit claims across independent origins',
  },
  {
    id: 'sources',
    name: 'Source Transparency',
    href: '/sources',
    description: '56 feeds, ownership & originality profiles',
  },
  {
    id: 'corrections',
    name: 'Corrections Ledger',
    href: '/corrections',
    description: 'Tracked publisher edits & retractions',
  },
  {
    id: 'methodology',
    name: 'Methodology & Evals',
    href: '/methodology',
    description: 'Open epistemic rules & 13/13 live evals',
  },
];

const PLATFORM_PROTOCOL = [
  { name: 'RSS & OPML', href: '/rss' },
  { name: 'MCP 5.0.0', href: '/methodology#mcp' },
  { name: 'How it works', href: '/about' },
];

const MOBILE_PLATFORM = [
  { name: 'Source Transparency', href: '/sources' },
  { name: 'Corrections Ledger', href: '/corrections' },
  { name: 'Methodology & Evals', href: '/methodology' },
  { name: 'RSS & OPML', href: '/rss' },
  { name: 'How it works', href: '/about' },
];

const PLATFORM_ROUTES = new Set([
  '/sources',
  '/rss',
  '/corrections',
  '/methodology',
  '/about',
]);

export default function Navbar() {
  const [isOpen, setIsOpen] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [stuck, setStuck] = useState(false);
  const rawPathname = usePathname();
  // Next.js 16 ISR revalidation on Vercel can serialize the root route's
  // canonical path as "/index" in the Flight payload (`"c":["","index"]`).
  const pathname = !rawPathname || rawPathname === '/index' ? '/' : rawPathname;
  const { open: openAsk } = useAsk();
  const mastheadRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLUListElement>(null);
  const platformWrapRef = useRef<HTMLDivElement>(null);
  const platformButtonRef = useRef<HTMLButtonElement>(null);
  const glassPointer = useGlassPointer<HTMLButtonElement>();
  const linkGlassPointer = useGlassPointer<HTMLAnchorElement>();

  // On narrow viewports the section bar is wider than the screen, so the
  // active item can start off to the right. Auto-centre it smoothly without
  // scrolling the document itself.
  useEffect(() => {
    const bar = barRef.current;
    const active = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !active) return;
    const item = active.closest<HTMLElement>('li') ?? active;
    bar.scrollTo({
      left: Math.max(0, item.offsetLeft - bar.clientWidth / 2 + item.clientWidth / 2),
      behavior: 'smooth',
    });
  }, [pathname]);

  // Close drawers & popovers on navigation during render rather than in an
  // effect so the incoming route never paints with stale chrome open.
  const [lastPathname, setLastPathname] = useState(pathname);
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setIsOpen(false);
    setPlatformOpen(false);
  }

  // Track masthead visibility with IntersectionObserver (fires only on threshold crossings).
  useEffect(() => {
    const el = mastheadRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting), {
      threshold: 0,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Lock background scroll while the mobile navigation sheet is open.
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  // Dismiss desktop Platform popover on Escape or outside pointer press.
  useEffect(() => {
    if (!platformOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (platformWrapRef.current && target && !platformWrapRef.current.contains(target)) {
        setPlatformOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPlatformOpen(false);
        platformButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [platformOpen]);

  const isPlatformRoute =
    PLATFORM_ROUTES.has(pathname) || pathname.startsWith('/sources/');

  return (
    <>
      {/* ------------------------------------------------------ masthead */}
      <div ref={mastheadRef} className="border-b border-[var(--border)]">
        <div className="mx-auto grid h-14 max-w-[var(--page-max)] grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 sm:h-[76px] sm:gap-4 sm:px-6">
          <div className="min-w-0">
            <TodayLine />
          </div>

          <Link
            href="/"
            aria-label="Ultra News — home"
            translate="no"
            className="flex items-center justify-self-center transition-opacity hover:opacity-80"
          >
            {/* Visibility on wrappers: BrandMark sets its own display, and two
                display utilities on one element resolve by stylesheet order. */}
            <span className="hidden sm:block">
              <BrandMark size={26} />
            </span>
            <span className="sm:hidden">
              <BrandMark size={20} />
            </span>
          </Link>

          <div className="flex items-center justify-end gap-2 sm:gap-3">
            <div className="hidden items-center gap-4 pr-1 xl:flex">
              {MASTHEAD_LINKS.map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href === '/sources' &&
                    (pathname.startsWith('/sources/') || pathname === '/rss'));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`whitespace-nowrap text-[12.5px] tracking-[-0.005em] transition-colors ${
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

            <button
              type="button"
              onClick={() => openAsk()}
              {...glassPointer}
              aria-label="Open The Wire Room"
              title="The Wire Room — Brief, Fact-Check, Framing & Timeline (⌘K)"
              className="glass-control ai-border group hidden h-9 shrink-0 items-center gap-2 rounded-[var(--radius-pill)] px-3.5 text-[13px] font-medium tracking-[-0.01em] text-[var(--foreground)] sm:inline-flex"
            >
              <AskSparkle className="h-3.5 w-3.5 shrink-0 text-[var(--accent)] transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
              <span className="whitespace-nowrap">Wire Room</span>
              <kbd className="font-data hidden rounded-[5px] border border-[var(--glass-border)] bg-[var(--surface)]/75 px-1.5 py-0.5 text-[10px] leading-none tracking-wide text-[var(--foreground-subtle)] transition-colors group-hover:border-[var(--glass-border-strong)] group-hover:text-[var(--foreground-muted)] md:inline-block">
                ⌘K
              </kbd>
            </button>
            <ThemeToggle />
          </div>
        </div>
      </div>

      {/* --------------------------------------------------- section bar */}
      <nav
        aria-label="Sections"
        data-stuck={stuck}
        className="glass-dock group/bar sticky top-0 z-50"
      >
        <div className="mx-auto flex h-[var(--header-h)] max-w-[var(--page-max)] items-center gap-1 px-4 sm:gap-1.5 sm:px-6">
          {/* Compact mark: collapsed to zero width while the masthead is in
              view, then slides smoothly in as the dock locks to the top edge. */}
          <Link
            href="/"
            aria-label="Ultra News home"
            tabIndex={stuck ? 0 : -1}
            aria-hidden={!stuck}
            className="flex w-0 shrink-0 -translate-x-2 items-center overflow-hidden opacity-0 transition-[width,opacity,transform,translate,margin] duration-300 ease-[var(--ease-out)] group-data-[stuck=true]/bar:mr-1 group-data-[stuck=true]/bar:w-6 group-data-[stuck=true]/bar:translate-x-0 group-data-[stuck=true]/bar:opacity-100"
          >
            <BrandMark size={15} markOnly />
          </Link>

          {/* Generous right fade on mobile so horizontal links dissolve smoothly
              well before the menu button instead of clipping mid-letter. */}
          <ul
            ref={barRef}
            className="pb-scrollbar relative flex min-w-0 flex-1 items-center gap-0 overflow-x-auto pr-8 [mask-image:linear-gradient(to_right,#000_74%,transparent_98%)] sm:pr-0 sm:[mask-image:none]"
          >
            <GlassSlidingLens containerRef={barRef} activeKey={pathname} variant="nav" as="li" />
            {EDITIONS.map((edition) => (
              <BarLink
                key={edition.slug || 'wire'}
                href={editionHref(edition)}
                active={pathname === editionHref(edition)}
                strong
              >
                {edition.name}
              </BarLink>
            ))}
            <BarLink href="/briefing" active={pathname === '/briefing'} strong>
              <span className="flex items-center gap-1">
                <AskSparkle className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <span>Briefing</span>
              </span>
            </BarLink>
            <BarLink href="/verify" active={pathname === '/verify'} strong>
              Verify
            </BarLink>
            <li aria-hidden="true" className="mx-1.5 h-3.5 w-px shrink-0 bg-[var(--border-strong)]" />
            {TOPICS.map((topic) => (
              <BarLink
                key={topic.slug}
                href={topic.href}
                active={pathname === topic.href}
                hue={topicHue(topic.slug)}
              >
                <span
                  aria-hidden="true"
                  style={
                    {
                      backgroundColor: topicHue(topic.slug),
                      boxShadow:
                        pathname === topic.href
                          ? `0 0 0 2px color-mix(in srgb, ${topicHue(topic.slug)} 22%, transparent)`
                          : undefined,
                    } as React.CSSProperties
                  }
                  className={`h-[5px] w-[5px] shrink-0 rounded-full transition-[transform,scale,opacity] duration-200 ${
                    pathname === topic.href
                      ? 'scale-110 opacity-100'
                      : 'scale-95 opacity-60 [@media(hover:hover)_and_(pointer:fine)]:group-hover/link:scale-110 [@media(hover:hover)_and_(pointer:fine)]:group-hover/link:opacity-100'
                  }`}
                />
                <span>{topic.name}</span>
              </BarLink>
            ))}
          </ul>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Desktop Liquid Glass "Platform ▾" Popover Menu */}
            <div ref={platformWrapRef} className="hidden lg:relative lg:block">
              <button
                ref={platformButtonRef}
                type="button"
                onClick={() => setPlatformOpen((prev) => !prev)}
                {...glassPointer}
                aria-expanded={platformOpen}
                aria-controls="platform-popover"
                aria-haspopup="true"
                className={`glass-control flex h-8 items-center gap-1 rounded-[var(--radius-pill)] px-2.5 text-[12.5px] font-medium whitespace-nowrap ${
                  platformOpen || isPlatformRoute
                    ? 'border-[var(--glass-border-strong)] text-[var(--foreground)]'
                    : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                {isPlatformRoute && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]"
                  />
                )}
                <span>Platform</span>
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
                  className={`shrink-0 transition-transform duration-200 ease-[var(--ease-out)] ${
                    platformOpen ? 'rotate-180' : ''
                  }`}
                >
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </button>

              {platformOpen && (
                <div
                  id="platform-popover"
                  role="region"
                  aria-label="Evidence Platform navigation"
                  className="glass-dialog animate-popover-in absolute right-0 top-[calc(100%+10px)] z-50 w-[360px] origin-top-right rounded-2xl border border-[var(--glass-border-strong)] p-3 shadow-2xl"
                >
                  <div className="mb-1.5 flex items-center justify-between px-1.5">
                    <span className="font-data text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                      Verification &amp; Transparency
                    </span>
                    <span className="font-data text-[10px] text-[var(--verified-teal)]">
                      Evidence v5
                    </span>
                  </div>

                  <ul className="space-y-0.5">
                    {PLATFORM_VERIFICATION.map((item) => {
                      const active =
                        pathname === item.href ||
                        (item.href === '/sources' && pathname.startsWith('/sources/'));
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            onClick={() => setPlatformOpen(false)}
                            aria-current={active ? 'page' : undefined}
                            className={`group/item flex items-start gap-2.5 rounded-xl px-2 py-2 transition-colors ${
                              active
                                ? 'bg-[var(--surface-elevated)] text-[var(--foreground)]'
                                : 'hover:bg-[var(--surface)]/80'
                            }`}
                          >
                            <span
                              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                                active
                                  ? 'border-[var(--border-strong)] bg-[var(--background)] text-[var(--verified-teal)]'
                                  : 'border-[var(--border)] bg-[var(--surface)]/70 text-[var(--foreground-muted)] group-hover/item:border-[var(--border-strong)] group-hover/item:text-[var(--foreground)]'
                              }`}
                            >
                              <PlatformIcon id={item.id} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <span className="text-[13px] font-medium leading-tight text-[var(--foreground)]">
                                  {item.name}
                                </span>
                                <ArrowRight
                                  size={12}
                                  className="nudge-arrow text-[var(--foreground-subtle)] opacity-0 transition-opacity group-hover/item:opacity-100"
                                />
                              </span>
                              <span className="mt-0.5 block text-[11.5px] leading-snug text-[var(--foreground-muted)]">
                                {item.description}
                              </span>
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-2.5 border-t border-[var(--border)] pt-2.5">
                    <span className="font-data mb-1.5 block px-1.5 text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
                      Feeds &amp; Protocol
                    </span>
                    <div className="flex items-center justify-between gap-1">
                      {PLATFORM_PROTOCOL.map((item) => {
                        const active = pathname === item.href;
                        const isMcp = item.href === '/methodology#mcp';
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={() => setPlatformOpen(false)}
                            className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap transition-colors ${
                              active
                                ? 'bg-[var(--surface-elevated)] font-medium text-[var(--foreground)]'
                                : 'text-[var(--foreground-muted)] hover:bg-[var(--surface)]/80 hover:text-[var(--foreground)]'
                            }`}
                          >
                            {isMcp && (
                              <span
                                aria-hidden="true"
                                className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]"
                              />
                            )}
                            <span>{item.name}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Sticky-only handoff controls: glide in smoothly once the
                masthead scrolls out of view so Wire Room & ThemeToggle stay
                within reach mid-article. */}
            <div
              aria-hidden={!stuck}
              className="hidden sm:invisible sm:pointer-events-none sm:grid sm:translate-x-2 sm:grid-cols-[0fr] sm:opacity-0 sm:transition-[grid-template-columns,opacity,transform,translate,visibility] sm:duration-300 sm:ease-[var(--ease-out)] sm:group-data-[stuck=true]/bar:visible sm:group-data-[stuck=true]/bar:pointer-events-auto sm:group-data-[stuck=true]/bar:translate-x-0 sm:group-data-[stuck=true]/bar:grid-cols-[1fr] sm:group-data-[stuck=true]/bar:opacity-100"
            >
              <div className="-my-1.5 -mx-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden px-0.5 py-1.5 group-data-[stuck=true]/bar:overflow-visible">
                <button
                  type="button"
                  onClick={() => openAsk()}
                  {...glassPointer}
                  aria-label="Ask the wire room"
                  tabIndex={stuck ? 0 : -1}
                  className="glass-control ai-border group flex h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-pill)] px-2.5 text-[var(--foreground)]"
                >
                  <AskSparkle className="h-3.5 w-3.5 shrink-0 text-[var(--accent)] transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
                  <span className="whitespace-nowrap text-[12.5px] font-medium">Ask</span>
                  <kbd className="font-data hidden rounded-[4px] border border-[var(--glass-border)] bg-[var(--surface)]/75 px-1 py-0.5 text-[9.5px] leading-none text-[var(--foreground-subtle)] xl:inline-block">
                    ⌘K
                  </kbd>
                </button>
                <div className="shrink-0 [&_button]:h-8 [&_button]:w-8">
                  <ThemeToggle />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsOpen((prev) => !prev)}
              {...glassPointer}
              aria-expanded={isOpen}
              aria-controls="mobile-menu"
              aria-label={isOpen ? 'Close menu' : 'Open menu'}
              className="glass-control -mr-1 flex h-11 w-11 items-center justify-center rounded-full text-[var(--foreground)] lg:hidden"
            >
              <div className="flex h-[13px] w-[18px] flex-col justify-between">
                <span
                  className={`h-[1.5px] w-full origin-left bg-current transition-transform duration-300 ${
                    isOpen ? 'translate-x-px rotate-45' : ''
                  }`}
                />
                <span
                  className={`h-[1.5px] w-full bg-current transition-opacity duration-200 ${
                    isOpen ? 'opacity-0' : ''
                  }`}
                />
                <span
                  className={`h-[1.5px] w-full origin-left bg-current transition-transform duration-300 ${
                    isOpen ? 'translate-x-px -rotate-45' : ''
                  }`}
                />
              </div>
            </button>
          </div>
        </div>
        <div
          aria-hidden="true"
          className="prism-hairline absolute inset-x-0 -bottom-px opacity-0 transition-opacity duration-500 group-data-[stuck=true]/bar:opacity-100"
        />

        {/* --------------------------------------------------- mobile sheet */}
        <div
          id="mobile-menu"
          hidden={!isOpen}
          className="animate-fade-in pb-safe overscroll-contain absolute inset-x-0 top-full h-[calc(100dvh-var(--header-h))] overflow-y-auto border-t border-[var(--glass-border)] bg-[var(--background)] px-4 pb-20 pt-5 sm:px-6 lg:hidden"
        >
          {/* Top Quick-Actions Row */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                openAsk();
              }}
              {...glassPointer}
              className="glass-card ai-border group flex flex-col justify-between rounded-2xl p-3.5 text-left"
            >
              <div className="flex items-center justify-between gap-2">
                <AskSparkle className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <span className="font-data rounded-[5px] border border-[var(--glass-border)] bg-[var(--surface)]/75 px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)]">
                  ⌘K
                </span>
              </div>
              <div className="mt-2.5">
                <span className="block text-[13.5px] font-medium leading-tight text-[var(--foreground)]">
                  Wire Room
                </span>
                <span className="mt-0.5 block text-[11.5px] text-[var(--foreground-subtle)]">
                  Brief &amp; fact-check
                </span>
              </div>
            </button>

            <Link
              href="/verify"
              onClick={() => setIsOpen(false)}
              {...linkGlassPointer}
              aria-current={pathname === '/verify' ? 'page' : undefined}
              className={`glass-card group flex flex-col justify-between rounded-2xl p-3.5 text-left ${
                pathname === '/verify'
                  ? 'border-[var(--glass-border-strong)] bg-[var(--surface-elevated)]'
                  : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--verified-teal)]">
                  <PlatformIcon id="verify" />
                </span>
                <ArrowRight size={13} className="nudge-arrow text-[var(--foreground-subtle)]" />
              </div>
              <div className="mt-2.5">
                <span className="block text-[13.5px] font-medium leading-tight text-[var(--foreground)]">
                  Verify a claim
                </span>
                <span className="mt-0.5 block text-[11.5px] text-[var(--foreground-subtle)]">
                  Audit across origins
                </span>
              </div>
            </Link>
          </div>

          {/* Editions */}
          <div className="mt-6">
            <p className="eyebrow mb-2.5">Editions</p>
            <ul className="space-y-1.5">
              {EDITIONS.map((edition) => {
                const href = editionHref(edition);
                const active = pathname === href;
                return (
                  <li key={edition.slug || 'wire'}>
                    <Link
                      href={href}
                      onClick={() => setIsOpen(false)}
                      aria-current={active ? 'page' : undefined}
                      className={`group/ed flex items-baseline justify-between gap-3 py-0.5 transition-colors ${
                        active
                          ? 'text-[var(--foreground)]'
                          : 'text-[var(--foreground-subtle)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      <span className="font-display text-[32px] leading-tight">
                        {edition.name}
                      </span>
                      {active && (
                        <span className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--verified-teal)]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]" />
                          Active
                        </span>
                      )}
                    </Link>
                    <p className="text-body-sm mb-1.5 text-[var(--foreground-subtle)]">
                      {edition.rubric}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* The Briefing Featured Glass Card */}
          <Link
            href="/briefing"
            onClick={() => setIsOpen(false)}
            {...linkGlassPointer}
            aria-current={pathname === '/briefing' ? 'page' : undefined}
            className={`glass-card mt-5 flex items-center justify-between gap-3 rounded-[20px] p-4 ${
              pathname === '/briefing'
                ? 'border-[var(--glass-border-strong)] bg-[var(--surface-elevated)]'
                : ''
            }`}
          >
            <span className="min-w-0">
              <span className="font-display block text-[26px] leading-tight text-[var(--foreground)]">
                The Briefing
              </span>
              <span className="text-body-sm block text-[var(--foreground-subtle)]">
                Today&rsquo;s confirmed stories + studio audio
              </span>
            </span>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--glass-border)] bg-[var(--surface)]/75 text-[var(--accent)]">
              <AskSparkle className="h-4 w-4" />
            </span>
          </Link>

          {/* All 9 Beats */}
          <div className="mt-6 border-t border-[var(--border)] pt-5">
            <p className="eyebrow mb-3">Beats</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TOPICS.map((topic) => {
                const active = pathname === topic.href;
                const hue = topicHue(topic.slug);
                return (
                  <Link
                    key={topic.slug}
                    href={topic.href}
                    onClick={() => setIsOpen(false)}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-[13.5px] transition-colors ${
                      active
                        ? 'border-[var(--glass-border-strong)] bg-[var(--surface-elevated)] font-medium text-[var(--foreground)] shadow-[var(--shadow-sm)]'
                        : 'border-[var(--border)]/75 bg-[var(--surface)]/45 text-[var(--foreground-muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: hue }}
                      className={`h-1.5 w-1.5 shrink-0 rounded-full transition-transform ${
                        active ? 'scale-110' : 'opacity-80'
                      }`}
                    />
                    <span className="truncate">{topic.name}</span>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Evidence Platform */}
          <div className="mt-6 border-t border-[var(--border)] pt-5">
            <p className="eyebrow mb-3">Evidence Platform</p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              {MOBILE_PLATFORM.map((item) => {
                const active =
                  pathname === item.href ||
                  (item.href === '/sources' && pathname.startsWith('/sources/'));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setIsOpen(false)}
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
        </div>
      </nav>
    </>
  );
}

function BarLink({
  href,
  active,
  strong = false,
  hue,
  children,
}: {
  href: string;
  active: boolean;
  strong?: boolean;
  /** A beat's identity hue, for its accent underline & indicator. */
  hue?: string;
  children: React.ReactNode;
}) {
  return (
    <li className="relative z-[1] shrink-0">
      <Link
        href={href}
        aria-current={active ? 'page' : undefined}
        style={hue ? ({ '--bar-hue': hue } as React.CSSProperties) : undefined}
        className={`group/link relative flex h-[var(--header-h)] items-center gap-1.5 whitespace-nowrap px-1.5 text-[12.5px] transition-colors after:absolute after:inset-x-1.5 after:bottom-[3px] after:h-[2px] after:origin-center after:rounded-full after:bg-[var(--bar-hue,var(--foreground))] after:transition-transform after:duration-300 after:ease-[var(--ease-out)] ${
          active
            ? 'text-[var(--foreground)] after:scale-x-100'
            : 'text-[var(--foreground-muted)] after:scale-x-0 hover:text-[var(--foreground)] [@media(hover:hover)_and_(pointer:fine)]:hover:after:scale-x-50'
        } ${strong ? 'font-medium' : ''}`}
      >
        {children}
      </Link>
    </li>
  );
}

function PlatformIcon({ id }: { id: PlatformIconId }) {
  const shared = {
    width: 15,
    height: 15,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  switch (id) {
    case 'verify':
      return (
        <svg {...shared}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
          <path d="m9 12 2 2 4-4" />
        </svg>
      );
    case 'sources':
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      );
    case 'corrections':
      return (
        <svg {...shared}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
          <path d="M14 2v6h6M9 13h6M9 17h4" />
        </svg>
      );
    case 'methodology':
      return (
        <svg {...shared}>
          <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4" />
        </svg>
      );
  }
}

/**
 * Today's date as a broadsheet dateline + live feed telemetry link.
 *
 * Rendered after mount: the page is statically generated and cached, so a
 * server-rendered date would show the build's date rather than the reader's.
 */
function TodayLine() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setNow(new Date()), 0);
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, []);

  return (
    <div className="hidden leading-tight sm:block" aria-hidden={now === null}>
      <p
        className="truncate text-[13px] font-medium text-[var(--foreground)]"
        suppressHydrationWarning
      >
        {now
          ? now.toLocaleDateString('en-GB', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            })
          : '\u00A0'}
      </p>
      <Link
        href="/sources"
        className="group/telemetry mt-0.5 inline-flex items-center gap-1.5 text-[12px] text-[var(--foreground-subtle)] transition-colors hover:text-[var(--foreground)]"
      >
        <span
          aria-hidden="true"
          className="live-dot h-1.5 w-1.5 bg-[var(--verified-teal)]"
        />
        <span className="truncate group-hover/telemetry:underline group-hover/telemetry:decoration-[var(--border-strong)] group-hover/telemetry:underline-offset-4">
          Live wire · 56 feeds
        </span>
      </Link>
    </div>
  );
}

