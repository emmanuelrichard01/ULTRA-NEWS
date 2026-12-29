"use client";

import * as React from 'react';
import { useInView } from 'react-intersection-observer';

/**
 * EditorialMotion — reusable, SSR-safe reveal and tactile card primitives.
 *
 * Designed from Emil Kowalski's `choreograph` + `apple-design` + `impeccable`:
 *   - Content is ALWAYS readable on SSR (never trapped at `opacity: 0` if JS
 *     delays or fails); progressive reveal adds crisp optical motion only once
 *     observed or mounted.
 *   - Non-uniform organic wave delays (`WAVE_DELAYS`: 0, 55, 98, 132, 160, 182ms)
 *     so groups feel fluid rather than metronomic, capped under 200ms.
 *   - `EditorialCard` keeps its outer hit-box stationary and lifts its inner
 *     `.editorial-card-surface` (`translateY(-2px)`), preventing pointer edge
 *     flicker while tracking subtle pointer-reactive specular rim light (`--card-x`,
 *     `--card-y`) with zero React re-renders.
 */

export const WAVE_DELAYS = [0, 55, 98, 132, 160, 182] as const;

export function waveDelay(index: number): number {
  return WAVE_DELAYS[Math.min(index, WAVE_DELAYS.length - 1)] ?? 182;
}

interface RevealProps {
  children: React.ReactNode;
  className?: string;
  /** Organic wave index (0–5) or explicit ms delay. */
  index?: number;
  delayMs?: number;
  /** Above-the-fold elements reveal immediately without waiting for scroll intersection. */
  immediate?: boolean;
  as?: 'div' | 'section' | 'article' | 'header' | 'aside';
}

export function Reveal({
  children,
  className = '',
  index = 0,
  delayMs,
  immediate = false,
  as = 'div',
}: RevealProps) {
  const { ref, inView } = useInView({
    triggerOnce: true,
    rootMargin: '0px 0px -6% 0px',
    threshold: 0.02,
    skip: immediate,
  });

  const resolvedDelay = delayMs ?? (index > 0 ? waveDelay(index) : 0);
  const visible = immediate || inView;
  const Comp = as;

  return (
    <Comp
      ref={immediate ? undefined : ref}
      data-editorial-reveal={visible ? 'visible' : 'pending'}
      style={
        resolvedDelay > 0
          ? ({ '--reveal-delay': `${resolvedDelay}ms` } as React.CSSProperties)
          : undefined
      }
      className={`editorial-reveal ${className}`}
    >
      {children}
    </Comp>
  );
}

interface RevealLineProps {
  children: React.ReactNode;
  className?: string;
  delayMs?: number;
  immediate?: boolean;
}

/**
 * Editorial display-line clip-up reveal (`overflow-hidden` upward mask).
 * Reserve strictly for Lead page titles / section headers — never body prose.
 */
export function RevealLine({
  children,
  className = '',
  delayMs = 0,
  immediate = true,
}: RevealLineProps) {
  const { ref, inView } = useInView({
    triggerOnce: true,
    rootMargin: '0px 0px -4% 0px',
    threshold: 0.05,
    skip: immediate,
  });

  const visible = immediate || inView;

  return (
    <span ref={immediate ? undefined : ref} className={`reveal-line-clip inline-block align-bottom ${className}`}>
      <span
        data-line-visible={visible ? 'true' : 'false'}
        style={
          delayMs > 0
            ? ({ '--reveal-delay': `${delayMs}ms` } as React.CSSProperties)
            : undefined
        }
        className="reveal-line-inner inline-block"
      >
        {children}
      </span>
    </span>
  );
}

export type CursorKind =
  | 'read'
  | 'listen'
  | 'verify'
  | 'inspect'
  | 'ask'
  | 'external'
  | 'compare'
  | 'copy';

interface EditorialCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  /** Optional contextual micro-pill shown in EditorialCursor on fine-pointer desktop. */
  cursor?: CursorKind;
  cursorLabel?: string;
  /** Outer wrapper className (kept stationary to avoid hover edge flicker). */
  className?: string;
  /** Inner surface className (lifts, tracks specular sheen, and presses cleanly). */
  surfaceClassName?: string;
  /** Elevated bordered surface vs quiet hairline surface. */
  tone?: 'elevated' | 'glass' | 'darkroom' | 'plain';
}

export function EditorialCard({
  children,
  cursor,
  cursorLabel,
  className = '',
  surfaceClassName = '',
  tone = 'elevated',
  onPointerMove,
  onPointerLeave,
  ...rest
}: EditorialCardProps) {
  const handleMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
        const surface = e.currentTarget.firstElementChild as HTMLElement | null;
        if (surface) {
          const rect = surface.getBoundingClientRect();
          surface.style.setProperty('--card-x', `${e.clientX - rect.left}px`);
          surface.style.setProperty('--card-y', `${e.clientY - rect.top}px`);
          surface.setAttribute('data-card-lit', 'true');
        }
      }
      onPointerMove?.(e);
    },
    [onPointerMove]
  );

  const handleLeave = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const surface = e.currentTarget.firstElementChild as HTMLElement | null;
      surface?.removeAttribute('data-card-lit');
      onPointerLeave?.(e);
    },
    [onPointerLeave]
  );

  return (
    <div
      data-cursor={cursor}
      data-cursor-label={cursorLabel}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`editorial-card group relative ${className}`}
      {...rest}
    >
      <div
        data-tone={tone}
        className={`editorial-card-surface h-full w-full ${surfaceClassName}`}
      >
        {children}
      </div>
    </div>
  );
}
