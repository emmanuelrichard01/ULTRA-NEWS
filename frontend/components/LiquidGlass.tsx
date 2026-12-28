"use client";

import * as React from "react";

/**
 * Lightweight optical primitives inspired by liquidglass.onemorethink.dev:
 *
 *   - `useGlassPointer`: tracks pointer coordinates directly into CSS custom
 *     properties (`--glass-x`, `--glass-y`) on hover-capable fine pointers so
 *     specular rim highlights follow the cursor with ZERO React re-renders and
 *     ZERO background loops at rest ("free at rest").
 *   - `GlassSlidingLens`: measures the active item inside a horizontal pill
 *     track or navigation bar (`[data-glass-active="true"]` or
 *     `[aria-current="page"]` / `[aria-pressed="true"]`) and glides a
 *     refractive glass lens capsule behind it with spring physics.
 */

export function useGlassPointer<T extends HTMLElement>() {
  const onPointerMove = React.useCallback((e: React.PointerEvent<T>) => {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--glass-x", `${e.clientX - rect.left}px`);
    el.style.setProperty("--glass-y", `${e.clientY - rect.top}px`);
    el.setAttribute("data-glass-lit", "true");
  }, []);

  const onPointerLeave = React.useCallback((e: React.PointerEvent<T>) => {
    e.currentTarget.removeAttribute("data-glass-lit");
  }, []);

  return { onPointerMove, onPointerLeave };
}

interface GlassSlidingLensProps {
  /** Ref to the positioned container holding the tab/option elements. */
  containerRef: React.RefObject<HTMLElement | null>;
  /** Dependency key that triggers re-measurement (e.g. pathname or active value). */
  activeKey: string | number;
  /** CSS selector matching the currently active tab inside `containerRef`. */
  selector?: string;
  /** Optional variant: 'pill' for segmented tracks, 'nav' for sticky section bar. */
  variant?: "pill" | "nav";
  className?: string;
}

export function GlassSlidingLens({
  containerRef,
  activeKey,
  selector = '[aria-pressed="true"], [aria-current="page"], [data-glass-active="true"]',
  variant = "pill",
  className = "",
}: GlassSlidingLensProps) {
  const [geom, setGeom] = React.useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    ready: boolean;
    animated: boolean;
  }>({ left: 0, top: 0, width: 0, height: 0, ready: false, animated: false });

  React.useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>(selector);
      if (!target) {
        setGeom((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }

      // Compute relative offset inside `container` using offsetLeft/Top so
      // horizontal scroll containers (Navbar section bar) stay exact.
      const left = target.offsetLeft;
      const top = target.offsetTop;
      const width = target.offsetWidth;
      const height = target.offsetHeight;
      const valid = width > 0 && height > 0;

      setGeom((prev) => ({
        left,
        top,
        width,
        height,
        ready: valid,
        animated: prev.ready ? true : prev.animated,
      }));
    };

    measure();
    const raf = requestAnimationFrame(() => {
      setGeom((prev) => (prev.ready && !prev.animated ? { ...prev, animated: true } : prev));
    });

    const ro = new ResizeObserver(measure);
    ro.observe(container);
    const activeEl = container.querySelector<HTMLElement>(selector);
    if (activeEl) ro.observe(activeEl);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [containerRef, activeKey, selector]);

  if (!geom.ready) return null;

  const isNav = variant === "nav";
  const topOffset = isNav ? geom.top + Math.max(0, (geom.height - 32) / 2) : geom.top;
  const heightPx = isNav ? Math.min(32, geom.height) : geom.height;

  return (
    <span
      aria-hidden="true"
      className={`glass-lens pointer-events-none absolute left-0 top-0 ${
        geom.animated ? "glass-lens-animated" : ""
      } ${isNav ? "glass-lens-nav" : "glass-lens-pill"} ${className}`}
      style={{
        width: `${geom.width}px`,
        height: `${heightPx}px`,
        transform: `translate3d(${geom.left}px, ${topOffset}px, 0)`,
      }}
    />
  );
}
