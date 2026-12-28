"use client";

import * as React from "react";
import { flushSync } from "react-dom";
import { useTheme } from "next-themes";

import { useGlassPointer } from "./LiquidGlass";
import { runThemeSweep } from "@/lib/themeSweep";

/**
 * Circular Liquid Glass theme toggle with sweeping optical View-Transition.
 *
 * Clicking triggers a top-to-bottom parabolic glass wave anchored horizontally
 * to this button (`lib/themeSweep.ts`), while the button itself stays elevated
 * above the sweep (`data-sweep-keep`) and morphs smoothly between Sun and Moon.
 */
export function ThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const glassPointer = useGlassPointer<HTMLButtonElement>();

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <button
        type="button"
        className="glass-control flex h-11 w-11 cursor-wait items-center justify-center rounded-full opacity-60"
        aria-label="Toggle theme"
      >
        <span className="h-4 w-4 rounded-full bg-[var(--foreground-muted)]/60" />
      </button>
    );
  }

  const isDark = resolvedTheme === "dark";
  const next = isDark ? "light" : "dark";

  const handleToggle = () => {
    runThemeSweep(
      next,
      () => {
        flushSync(() => {
          setTheme(next);
        });
      },
      buttonRef.current
    );
  };

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={handleToggle}
      {...glassPointer}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className="glass-control group flex h-11 w-11 items-center justify-center rounded-full text-[var(--foreground)]"
    >
      <span className="relative flex h-[18px] w-[18px] items-center justify-center">
        {/* Sun icon — rotates & contracts out in dark mode */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`theme-toggle-icon absolute inset-0 ${
            isDark
              ? "rotate-90 scale-50 opacity-0"
              : "rotate-0 scale-100 opacity-100"
          }`}
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </svg>

        {/* Moon icon — rotates & expands in dark mode */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`theme-toggle-icon absolute inset-0 ${
            isDark
              ? "rotate-0 scale-100 opacity-100"
              : "-rotate-90 scale-50 opacity-0"
          }`}
        >
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
      </span>
    </button>
  );
}
