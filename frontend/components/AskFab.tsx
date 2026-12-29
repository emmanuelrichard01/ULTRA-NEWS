"use client";

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { AskSparkle } from './AskTrigger';

/**
 * Ask, within thumb reach, on phones.
 *
 * Hidden on /story/* routes where StoryMasthead and StickyStoryNav already
 * provide scoped Ask buttons, preventing overlap with lead photography.
 * Framed in refractive glass with a luminous rim so it stays legible over both
 * the daylight archival paper and the darkroom footer.
 */
export default function AskFab({ onOpen, hidden }: { onOpen: () => void; hidden: boolean }) {
  const pathname = usePathname();
  const [tucked, setTucked] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    lastY.current = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY.current;
      // A small dead zone, so the jitter of a resting thumb does not flicker it.
      if (Math.abs(delta) < 8) return;
      setTucked(delta > 0 && y > 140);
      lastY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (pathname?.startsWith('/story/')) return null;

  const away = hidden || tucked;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Open The Wire Room — brief, fact-check, or compare coverage"
      tabIndex={away ? -1 : 0}
      aria-hidden={away}
      className={`fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] right-4 z-40 flex h-11 items-center gap-2 whitespace-nowrap rounded-[var(--radius-pill)] border border-white/25 bg-[color-mix(in_srgb,var(--inverse)_86%,transparent)] px-4 text-[13px] font-medium tracking-[-0.01em] text-[var(--inverse-foreground)] shadow-[0_14px_34px_-8px_rgb(0_0_0/0.55),inset_0_1px_0_rgb(255_255_255/0.28),inset_0_-1px_0_rgb(106_168_223/0.22)] backdrop-blur-2xl backdrop-saturate-150 transition-[opacity,transform,translate,scale,background-color,border-color,box-shadow] duration-300 ease-[var(--ease-spring)] active:scale-[0.97] dark:border-white/25 dark:bg-[color-mix(in_srgb,var(--inverse)_90%,transparent)] dark:shadow-[0_14px_34px_-8px_rgb(0_0_0/0.72),inset_0_1px_0_rgb(255_255_255/0.95),inset_0_-1px_0_rgb(23_85_127/0.18)] sm:hidden ${
        away ? 'pointer-events-none translate-y-24 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      <AskSparkle className="shrink-0 text-[#6aa8df] dark:text-[#17557f]" />
      <span>Wire Room</span>
    </button>
  );
}
