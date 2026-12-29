"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { BrandGlyph } from './BrandMark';

/**
 * EditorialPreloader — session-gated kinetic SVG intro curtain.
 *
 * Designed strictly for busy readers and search engines alike:
 *   - Plays automatically ONCE per browser session (tracked in sessionStorage),
 *     gated pre-paint via a tiny inline script in `app/layout.tsx` setting
 *     `html[data-intro="pending"]` so first visits never flash raw content and
 *     repeat visits suffer 0ms delay.
 *   - Never blocks SSR HTML or crawlers; bypassed automatically under
 *     `prefers-reduced-motion: reduce`.
 *   - Total choreography is ~780ms: SVG U-conduit stroke-draw -> detached
 *     signal beacon lock-in -> masked wordmark rise -> curtain peel-up via
 *     `clip-path: inset(0 0 100% 0)` using `--ease-curtain`.
 *   - Immediately skippable on click or any key press.
 *   - Replayable on demand via `window.dispatchEvent(new Event('ultranews:replay-intro'))`.
 */

const SESSION_KEY = 'ultranews:intro:v1';
const HOLD_MS = 640;
const EXIT_MS = 460;

type Phase = 'idle' | 'playing' | 'exiting' | 'done';

export default function EditorialPreloader() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [runId, setRunId] = useState(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (holdTimer.current !== null) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (exitTimer.current !== null) {
      clearTimeout(exitTimer.current);
      exitTimer.current = null;
    }
  }, []);

  const finishImmediately = useCallback(() => {
    clearTimers();
    if (typeof document !== 'undefined') {
      delete document.documentElement.dataset.intro;
    }
    try {
      sessionStorage.setItem(SESSION_KEY, '1');
    } catch {
      // Private mode or restricted storage — safe to ignore.
    }
    setPhase('done');
  }, [clearTimers]);

  const startSequence = useCallback(
    (forceReplay = false) => {
      if (typeof window === 'undefined') return;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) {
        finishImmediately();
        return;
      }

      clearTimers();
      document.documentElement.dataset.intro = 'playing';
      setRunId((n) => n + 1);
      setPhase('playing');

      try {
        sessionStorage.setItem(SESSION_KEY, '1');
      } catch {
        // Ignore storage errors.
      }

      const holdDuration = forceReplay ? 740 : HOLD_MS;
      holdTimer.current = setTimeout(() => {
        document.documentElement.dataset.intro = 'exiting';
        setPhase('exiting');
        exitTimer.current = setTimeout(() => {
          delete document.documentElement.dataset.intro;
          setPhase('done');
        }, EXIT_MS);
      }, holdDuration);
    },
    [clearTimers, finishImmediately]
  );

  // Trigger on initial mount only if pre-paint script flagged a fresh session.
  useEffect(() => {
    const attr = document.documentElement.dataset.intro;
    if (attr === 'pending') {
      const raf = requestAnimationFrame(() => startSequence(false));
      return () => {
        cancelAnimationFrame(raf);
        clearTimers();
      };
    }
    return undefined;
  }, [startSequence, clearTimers]);

  // Listen for on-demand replay requests (e.g. from the footer colophon).
  useEffect(() => {
    const onReplay = () => startSequence(true);
    window.addEventListener('ultranews:replay-intro', onReplay);
    return () => window.removeEventListener('ultranews:replay-intro', onReplay);
  }, [startSequence]);

  // Allow instant dismissal via Escape / Space / Enter while visible.
  useEffect(() => {
    if (phase !== 'playing' && phase !== 'exiting') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        finishImmediately();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, finishImmediately]);

  // Clean up timers on unmount.
  useEffect(() => clearTimers, [clearTimers]);

  // Render the overlay in SSR/initial HTML hidden via CSS unless
  // `html[data-intro="pending"]` or active React phase makes it visible.
  // Once `phase === 'done'`, unmount completely so zero DOM overhead remains.
  if (phase === 'done') return null;

  return (
    <div
      key={runId}
      role="presentation"
      aria-hidden={phase === 'idle'}
      data-preloader-phase={phase}
      onClick={phase === 'playing' || phase === 'exiting' ? finishImmediately : undefined}
      className="editorial-preloader fixed inset-0 z-[120] flex flex-col items-center justify-center bg-[var(--background)] px-6 select-none"
    >
      {/* Subtle atmospheric darkroom/paper vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(62%_50%_at_50%_46%,color-mix(in_srgb,var(--verified-teal)_7%,transparent),transparent_72%)]"
      />

      <div className="relative flex flex-col items-center">
        {/* Kinetic SVG mark drawing its conduit and snapping its live signal beacon */}
        <BrandGlyph size={64} variant="animated" className="drop-shadow-[0_14px_30px_rgb(14_13_12/0.14)]" />

        {/* Masked display wordmark reveal */}
        <div className="mt-5 overflow-hidden">
          <p className="preloader-wordmark font-display text-[32px] leading-none tracking-[-0.025em] text-[var(--foreground)] sm:text-[38px]">
            Ultra <span className="italic text-[var(--foreground-muted)]">News</span>
          </p>
        </div>

        {/* Hairline wire calibration sweep */}
        <div className="mt-4 h-[1.5px] w-36 overflow-hidden rounded-full bg-[var(--border)]">
          <div className="preloader-line-sweep h-full w-full origin-left bg-gradient-to-r from-[var(--verified-teal)] via-[var(--signal-amber)] to-[var(--verified-teal)]" />
        </div>

        <p className="preloader-caption font-data mt-3 text-[10.5px] uppercase tracking-[0.16em] text-[var(--foreground-subtle)]">
          Corroborated Wire · Independent Origins
        </p>
      </div>
    </div>
  );
}
