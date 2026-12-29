"use client";

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

/**
 * RouteTransition — contextual page handoff & instant top prism hairline.
 *
 * Gives distracted/rushed users immediate frame-0 feedback on every internal
 * link click (a crisp 2px chromatic hairline glides along the top viewport edge)
 * and choreographs a subtle, fast (220ms) contextual reveal when the new route
 * commits — without ever hiding content, blocking clicks, or conflicting with
 * `lib/themeSweep.ts` View Transitions.
 */

export default function RouteTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [navState, setNavState] = useState<'idle' | 'loading' | 'finishing'>('idle');
  const prevPathRef = useRef(pathname);
  const finishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Start the prism hairline immediately on internal anchor click.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const anchor = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]');
      if (!anchor) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
        return;
      }

      try {
        const dest = new URL(anchor.href, window.location.href);
        if (dest.origin !== window.location.origin) return;
        if (dest.pathname === window.location.pathname && dest.search === window.location.search) {
          return;
        }
      } catch {
        return;
      }

      if (finishTimerRef.current !== null) clearTimeout(finishTimerRef.current);
      if (safetyTimerRef.current !== null) clearTimeout(safetyTimerRef.current);

      setNavState('loading');
      // Safety ceiling in case Next.js aborts or intercepts navigation.
      safetyTimerRef.current = setTimeout(() => {
        setNavState('idle');
      }, 6000);
    };

    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  // Complete the progress bar cleanly when the route commits.
  useEffect(() => {
    if (prevPathRef.current === pathname) return;
    prevPathRef.current = pathname;

    if (safetyTimerRef.current !== null) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }

    const startFinish = requestAnimationFrame(() => {
      setNavState('finishing');
      finishTimerRef.current = setTimeout(() => {
        setNavState('idle');
        finishTimerRef.current = null;
      }, 280);
    });

    return () => {
      cancelAnimationFrame(startFinish);
      if (finishTimerRef.current !== null) {
        clearTimeout(finishTimerRef.current);
      }
    };
  }, [pathname]);

  return (
    <>
      {/* 2px chromatic progress hairline pinned at viewport top */}
      <div
        aria-hidden="true"
        data-state={navState}
        className="route-progress-bar pointer-events-none fixed inset-x-0 top-0 z-[105] h-[2px]"
      />

      {/* Contextual page stage — crisp 220ms arrival on route change */}
      <div key={pathname} className="route-stage-enter min-w-0">
        {children}
      </div>
    </>
  );
}
