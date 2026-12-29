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
 *     track or navigation bar (`[aria-pressed="true"]`, `[aria-current="page"]`,
 *     or `[data-glass-active="true"]`) and glides a refractive glass lens
 *     capsule behind it with spring physics.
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
  /** Element tag to render (`"li"` keeps HTML5 list structure valid inside `<ul>`). */
  as?: "span" | "li";
  className?: string;
}

export function GlassSlidingLens({
  containerRef,
  activeKey,
  selector = '[aria-pressed="true"], [aria-selected="true"], [aria-current="page"], [data-glass-active="true"]',
  variant = "pill",
  as = "span",
  className = "",
}: GlassSlidingLensProps) {
  const anchorRef = React.useRef<HTMLElement | null>(null);
  const [geom, setGeom] = React.useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    ready: boolean;
    animated: boolean;
  }>({ left: 0, top: 0, width: 0, height: 0, ready: false, animated: false });

  // Run in useEffect (after React commits parent refs!) and fall back to
  // `anchorRef.current?.parentElement` so initial mount ALWAYS finds the track.
  React.useEffect(() => {
    const container = containerRef.current ?? anchorRef.current?.parentElement;
    if (!container) return;

    const measure = () => {
      const target = container.querySelector<HTMLElement>(selector);
      if (!target) {
        container.removeAttribute("data-lens-ready");
        setGeom((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }

      // Measure via getBoundingClientRect() + scroll offsets so intermediate
      // `position: relative` wrappers (like <li> inside Navbar's <ul>) never
      // zero out the active item's horizontal offset.
      const cRect = container.getBoundingClientRect();
      const tRect = target.getBoundingClientRect();
      const left = tRect.left - cRect.left - container.clientLeft + container.scrollLeft;
      const top = tRect.top - cRect.top - container.clientTop + container.scrollTop;
      const width = tRect.width;
      const height = tRect.height;
      const valid = width > 0 && height > 0;

      if (valid) {
        container.setAttribute("data-lens-ready", "true");
      } else {
        container.removeAttribute("data-lens-ready");
      }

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
      measure();
      setGeom((prev) => (prev.ready && !prev.animated ? { ...prev, animated: true } : prev));
    });

    // Re-measure once webfonts finish loading so pill width stays tight to text.
    let fontsCanceled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!fontsCanceled) measure();
      });
    }

    const ro = new ResizeObserver(measure);
    ro.observe(container);
    const activeEl = container.querySelector<HTMLElement>(selector);
    if (activeEl) ro.observe(activeEl);

    return () => {
      fontsCanceled = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [containerRef, activeKey, selector]);

  const isNav = variant === "nav";
  const topOffset = isNav ? geom.top + Math.max(0, (geom.height - 32) / 2) : geom.top;
  const heightPx = isNav ? Math.min(32, geom.height) : geom.height;

  const sharedProps = {
    "aria-hidden": true as const,
    className: `glass-lens pointer-events-none absolute left-0 top-0 ${
      as === "li" ? "list-none" : ""
    } ${geom.animated ? "glass-lens-animated" : ""} ${
      isNav ? "glass-lens-nav" : "glass-lens-pill"
    } ${geom.ready ? "opacity-100" : "opacity-0"} ${className}`,
    style: {
      width: `${geom.width}px`,
      height: `${heightPx}px`,
      transform: `translate3d(${geom.left}px, ${topOffset}px, 0)`,
    },
  };

  if (as === "li") {
    return (
      <li
        ref={(node) => {
          anchorRef.current = node;
        }}
        {...sharedProps}
      />
    );
  }

  return (
    <span
      ref={(node) => {
        anchorRef.current = node;
      }}
      {...sharedProps}
    />
  );
}
