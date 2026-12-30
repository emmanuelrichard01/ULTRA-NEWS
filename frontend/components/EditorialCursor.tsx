"use client";

import { useEffect, useRef } from 'react';

/**
 * EditorialCursor — fine-pointer-only optical lens & contextual micro-pill cursor.
 *
 * Craft rules enforced:
 *   - Strictly mounted on fine-pointer desktop (`(hover: hover) and (pointer: fine)`)
 *     and completely disabled under `prefers-reduced-motion: reduce`.
 *   - Never hides the native OS cursor (keeps familiarity, precision, and zero
 *     latency), instead floating an ultra-subtle optical halo and contextual
 *     Liquid Glass micro-pill (`Read →`, `Listen`, `Verify`, `Inspect`, `Ask ⌘K`,
 *     `Source ↗`) driven by `[data-cursor]` attributes on cards and controls.
 *   - Automatically fades out over `<input>`, `<textarea>`, `<select>`, and
 *     `[contenteditable]` so typing and text selection remain 100% unobstructed.
 *   - Zero React re-renders on `pointermove`; rAF loop automatically sleeps the
 *     instant the lens settles (0% idle CPU).
 */

const CURSOR_LABELS: Record<string, string> = {
  read: 'Read →',
  listen: 'Listen',
  verify: 'Verify',
  inspect: 'Inspect',
  ask: 'Ask ⌘K',
  external: 'Source ↗',
  compare: 'Compare',
  copy: 'Copy',
};

export default function EditorialCursor() {
  const ringRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const pillTextRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!finePointer.matches || reducedMotion.matches) return;

    const ring = ringRef.current;
    const pill = pillRef.current;
    const pillText = pillTextRef.current;
    if (!ring || !pill || !pillText) return;

    let mouseX = -100;
    let mouseY = -100;
    let ringX = -100;
    let ringY = -100;
    let pillX = -100;
    let pillY = -100;
    let visible = false;
    let pressed = false;
    let mode: 'idle' | 'interactive' | 'pill' | 'hidden' = 'idle';
    let currentLabel = '';
    let rafId = 0;

    const applyVisualState = () => {
      const showRing = visible && (mode === 'idle' || mode === 'interactive');
      const showPill = visible && mode === 'pill' && Boolean(currentLabel);

      ring.dataset.state = showRing ? (mode === 'interactive' ? 'active' : 'idle') : 'hidden';
      ring.dataset.pressed = pressed ? 'true' : 'false';

      pill.dataset.visible = showPill ? 'true' : 'false';
      pill.dataset.pressed = pressed ? 'true' : 'false';
    };

    const tick = () => {
      // Smooth spring-like interpolation (fast enough to feel crisp, soft enough to feel optical)
      ringX += (mouseX - ringX) * 0.24;
      ringY += (mouseY - ringY) * 0.24;
      pillX += (mouseX - pillX) * 0.2;
      pillY += (mouseY - pillY) * 0.2;

      ring.style.transform = `translate3d(${ringX}px, ${ringY}px, 0)`;
      pill.style.transform = `translate3d(${pillX + 16}px, ${pillY + 18}px, 0)`;

      const settled =
        Math.abs(mouseX - ringX) < 0.15 &&
        Math.abs(mouseY - ringY) < 0.15 &&
        Math.abs(mouseX - pillX) < 0.15 &&
        Math.abs(mouseY - pillY) < 0.15;

      if (!settled) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const ensureLoop = () => {
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const inspectTarget = (el: Element | null) => {
      if (!el) {
        mode = 'idle';
        currentLabel = '';
        applyVisualState();
        return;
      }

      // Immediately hide over editable fields or footer so reading and footer links stay unobstructed.
      if (
        el.closest(
          'input, textarea, select, [contenteditable="true"], [data-cursor="none"], footer, [role="contentinfo"]'
        )
      ) {
        mode = 'hidden';
        currentLabel = '';
        applyVisualState();
        return;
      }

      const cursorEl = el.closest('[data-cursor]');
      const cursorKey = cursorEl?.getAttribute('data-cursor') ?? null;
      const isActionableCursorEl = Boolean(
        cursorEl &&
          (cursorEl.matches(
            'a, button, summary, [role="button"], [role="tab"], [tabindex="0"], [data-cursor-interactive="true"]'
          ) ||
            Boolean(cursorEl.querySelector(':scope .headline-link, :scope > a[href]')))
      );
      if (cursorKey && CURSOR_LABELS[cursorKey] && isActionableCursorEl) {
        mode = 'pill';
        const nextLabel =
          cursorEl?.getAttribute('data-cursor-label') || CURSOR_LABELS[cursorKey];
        if (nextLabel !== currentLabel) {
          currentLabel = nextLabel;
          pillText.textContent = nextLabel;
        }
        applyVisualState();
        return;
      }

      const interactiveEl = el.closest('a, button, summary, [role="button"], [role="tab"]');
      if (interactiveEl) {
        mode = 'interactive';
        currentLabel = '';
        applyVisualState();
        return;
      }

      mode = 'idle';
      currentLabel = '';
      applyVisualState();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      mouseX = e.clientX;
      mouseY = e.clientY;
      if (!visible) {
        ringX = mouseX;
        ringY = mouseY;
        pillX = mouseX;
        pillY = mouseY;
        visible = true;
      }
      inspectTarget(e.target instanceof Element ? e.target : null);
      ensureLoop();
    };

    const onScroll = () => {
      if (!visible) return;
      mode = 'idle';
      currentLabel = '';
      applyVisualState();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      pressed = true;
      applyVisualState();
    };

    const onPointerUp = () => {
      pressed = false;
      applyVisualState();
    };

    const onLeaveWindow = () => {
      visible = false;
      pressed = false;
      applyVisualState();
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    document.addEventListener('mouseleave', onLeaveWindow);
    window.addEventListener('blur', onLeaveWindow);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('mouseleave', onLeaveWindow);
      window.removeEventListener('blur', onLeaveWindow);
    };
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[110] hidden [@media(hover:hover)_and_(pointer:fine)]:block">
      {/* Soft optical ring that follows pointer and expands around interactive controls */}
      <div
        ref={ringRef}
        data-state="hidden"
        data-pressed="false"
        className="editorial-cursor-ring fixed left-0 top-0 -ml-3.5 -mt-3.5 h-7 w-7 rounded-full"
      />
      {/* Contextual Liquid Glass action pill (`Read →`, `Listen`, `Verify`, ...) */}
      <div
        ref={pillRef}
        data-visible="false"
        data-pressed="false"
        className="editorial-cursor-pill fixed left-0 top-0"
      >
        <span ref={pillTextRef} className="font-data text-[10.5px] font-medium tracking-[0.04em]" />
      </div>
    </div>
  );
}
