"use client";

import { useEffect } from 'react';

/**
 * SmoothScroll — disciplined scroll physics & scroll-progress telemetry.
 *
 * Engineered to NEVER degrade native hardware feel:
 *   - Touch devices, coarse pointers, and `prefers-reduced-motion: reduce` use
 *     100% native browser scrolling.
 *   - On desktop fine-pointer mice, intercepts ONLY discrete mechanical wheel
 *     notches (`deltaMode === 1` line ticks or large integer wheel clicks) and
 *     smooths them via critically-damped rAF interpolation against the real
 *     document (`window.scrollTo`), preserving `position: sticky`, IntersectionObserver,
 *     and browser find-in-page. High-frequency smooth trackpad gestures pass
 *     straight through untouched so macOS/Precision trackpad momentum stays native.
 *   - Never hijacks nested scrollable containers (modals, drawers, overflow
 *     boxes, code blocks, or `[data-scroll-lock]`).
 *   - Passively updates `--scroll-progress` (0 → 1) on `:root` while scrolling,
 *     halting completely at rest (0% idle CPU).
 */

function hasScrollableAncestor(el: HTMLElement | null, deltaY: number): boolean {
  let node = el;
  while (node && node !== document.body && node !== document.documentElement) {
    if (node.hasAttribute('data-scroll-lock') || node.getAttribute('role') === 'dialog') {
      return true;
    }
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      node.scrollHeight > node.clientHeight + 2
    ) {
      const atTop = node.scrollTop <= 0;
      const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
      if ((deltaY < 0 && !atTop) || (deltaY > 0 && !atBottom)) {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

export default function SmoothScroll() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

    // 1. Passive document scroll-progress CSS custom property (`--scroll-progress`).
    let progressRaf = 0;
    const syncProgress = () => {
      progressRaf = 0;
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      const ratio = Math.min(1, Math.max(0, window.scrollY / max));
      doc.style.setProperty('--scroll-progress', ratio.toFixed(4));
    };
    const onScroll = () => {
      if (!progressRaf) {
        progressRaf = requestAnimationFrame(syncProgress);
      }
    };
    syncProgress();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    // 2. Smooth header-offset scrolling for same-page anchor links.
    const onAnchorClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
      }
      const target = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href^="#"]');
      if (!target) return;
      const hash = target.getAttribute('href');
      if (!hash || hash === '#') return;
      const dest = document.getElementById(hash.slice(1));
      if (!dest) return;
      e.preventDefault();
      const headerH =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) * 16 || 60;
      const top = dest.getBoundingClientRect().top + window.scrollY - headerH - 20;
      window.scrollTo({
        top: Math.max(0, top),
        behavior: reducedMotion.matches ? 'auto' : 'smooth',
      });
      if (window.history?.replaceState) {
        window.history.replaceState(null, '', hash);
      }
    };
    document.addEventListener('click', onAnchorClick);

    // 3. Discrete mouse-wheel damping (trackpad-safe, sticky-safe).
    let targetY = window.scrollY;
    let currentY = window.scrollY;
    let wheelRaf = 0;
    let lastWheelTime = 0;

    const stopWheel = () => {
      if (wheelRaf) {
        cancelAnimationFrame(wheelRaf);
        wheelRaf = 0;
      }
      currentY = window.scrollY;
      targetY = window.scrollY;
    };

    const tick = () => {
      const diff = targetY - currentY;
      if (Math.abs(diff) < 0.45) {
        window.scrollTo({ top: targetY, behavior: 'auto' });
        wheelRaf = 0;
        return;
      }
      // Smooth exponential decay (~14% per 60Hz frame — responsive, zero floaty lag)
      currentY += diff * 0.16;
      window.scrollTo({ top: currentY, behavior: 'auto' });
      wheelRaf = requestAnimationFrame(tick);
    };

    const onWheel = (e: WheelEvent) => {
      if (
        reducedMotion.matches ||
        !finePointer.matches ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        Math.abs(e.deltaX) > Math.abs(e.deltaY)
      ) {
        return;
      }

      // Skip when body scroll is locked (e.g. mobile menu or modal open) or inside a nested scroller.
      if (document.body.style.overflow === 'hidden') return;
      if (hasScrollableAncestor(e.target as HTMLElement | null, e.deltaY)) return;

      // Detect discrete stepped mouse wheel vs smooth trackpad:
      // Trackpads fire small fractional deltas rapidly; mechanical mice fire
      // deltaMode === 1 (lines) or clean >= 50px integer pixel steps.
      const now = performance.now();
      const dt = now - lastWheelTime;
      lastWheelTime = now;

      const absY = Math.abs(e.deltaY);
      const isLineWheel = e.deltaMode === 1;
      const isDiscretePixelWheel =
        e.deltaMode === 0 && Number.isInteger(e.deltaY) && absY >= 80 && absY % 10 === 0 && dt > 18;

      if (!isLineWheel && !isDiscretePixelWheel) {
        // Yield cleanly to native trackpad inertia.
        if (wheelRaf) stopWheel();
        return;
      }

      e.preventDefault();
      const step = isLineWheel ? e.deltaY * 32 : e.deltaY;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

      if (!wheelRaf) {
        currentY = window.scrollY;
        targetY = window.scrollY;
      }
      targetY = Math.min(maxScroll, Math.max(0, targetY + step));
      if (!wheelRaf) {
        wheelRaf = requestAnimationFrame(tick);
      }
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('pointerdown', stopWheel, { passive: true });
    window.addEventListener('keydown', stopWheel, { passive: true });

    return () => {
      if (progressRaf) cancelAnimationFrame(progressRaf);
      if (wheelRaf) cancelAnimationFrame(wheelRaf);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('click', onAnchorClick);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointerdown', stopWheel);
      window.removeEventListener('keydown', stopWheel);
    };
  }, []);

  return null;
}
