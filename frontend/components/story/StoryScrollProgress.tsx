"use client";

import { useEffect, useState } from 'react';

/**
 * StoryScrollProgress — hairline 2px editorial reading progress indicator.
 *
 * Pinned directly beneath the sticky header bar, GPU-composited via `scaleX`,
 * passive scroll listener via rAF throttling, zero layout shift.
 */
export default function StoryScrollProgress() {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      setProgress(Math.min(1, Math.max(0, window.scrollY / max)));
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 top-[var(--header-h)] z-[41] h-[2px] bg-transparent"
    >
      <div
        className="h-full origin-left bg-[linear-gradient(90deg,var(--verified-teal)_0%,var(--accent)_65%,var(--signal-amber)_100%)] will-change-transform transition-opacity duration-300 ease-[var(--ease-out)]"
        style={{
          transform: `scaleX(${progress})`,
          opacity: progress > 0.015 ? 0.92 : 0,
        }}
      />
    </div>
  );
}
