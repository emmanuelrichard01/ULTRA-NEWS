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
      aria-label="Ask the wire room"
      tabIndex={away ? -1 : 0}
      aria-hidden={away}
      className={`fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] right-4 z-40 flex h-11 items-center gap-2 rounded-[var(--radius-pill)] border border-white/25 bg-[rgb(14_13_12/0.86)] px-4 text-[13px] font-medium text-[#f4f1ec] shadow-[0_12px_32px_-8px_rgb(0_0_0/0.55),inset_0_1px_0_rgb(255_255_255/0.2)] backdrop-blur-xl transition-all duration-300 ease-[var(--ease-out)] active:scale-95 dark:border-black/15 dark:bg-[rgb(244_241_236/0.92)] dark:text-[#0e0d0c] sm:hidden ${
        away ? 'pointer-events-none translate-y-24 opacity-0' : 'translate-y-0 opacity-100'
      }`}
    >
      <AskSparkle className="text-[#6aa8df] dark:text-[#17557f]" />
      Ask
    </button>
  );
}
