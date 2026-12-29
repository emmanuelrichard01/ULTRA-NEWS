"use client";

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAsk } from './AskProvider';
import { AskSparkle } from './AskTrigger';

const MCP_ENDPOINT = 'https://ultra-news-emc.koyeb.app/api/v1/mcp';

/**
 * Interactive darkroom command card in the footer masthead band.
 *
 * Isolates all client state (clipboard copy feedback, Wire Room modal trigger)
 * so Footer.tsx stays a pure, zero-JS Server Component.
 */
export function FooterCommandCard() {
  const { open: openAsk } = useAsk();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(MCP_ENDPOINT);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = MCP_ENDPOINT;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }

    if (ok) {
      setCopied(true);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 2000);
    }
  }, []);

  return (
    <div
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
        const rect = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty('--card-x', `${e.clientX - rect.left}px`);
        e.currentTarget.style.setProperty('--card-y', `${e.clientY - rect.top}px`);
        e.currentTarget.setAttribute('data-card-lit', 'true');
      }}
      onPointerLeave={(e) => {
        e.currentTarget.removeAttribute('data-card-lit');
      }}
      data-tone="darkroom"
      className="editorial-card-surface w-full min-w-0 rounded-2xl border border-white/12 bg-white/[0.03] p-4 shadow-[inset_0_1px_0_rgb(255_255_255/0.09),0_20px_48px_-20px_rgb(0_0_0/0.65)] backdrop-blur-md sm:p-5"
    >
      <div className="space-y-2">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="live-dot"
              style={{ background: 'var(--verified-teal)' }}
              aria-hidden="true"
            />
            <span className="font-data truncate text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#f4f1ec]/85">
              Agent &amp; Research Access · MCP 5.0.0
            </span>
          </div>
          <span className="font-data shrink-0 rounded-full border border-[#6aa8df]/30 bg-[#6aa8df]/10 px-2 py-0.5 text-[10px] text-[#8fc3ee]">
            Zero auth
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <span className="font-data text-[10.5px] text-[#f4f1ec]/58">
            13 read-only evidence tools · Streamable HTTP
          </span>
        </div>
      </div>

      <div className="mt-3 flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-black/45 p-1.5 pl-3 transition-colors hover:border-white/20 focus-within:border-white/28">
        <code
          title={MCP_ENDPOINT}
          className="font-data min-w-0 flex-1 truncate text-[12px] text-[#f4f1ec]/88 select-all"
        >
          {MCP_ENDPOINT}
        </code>
        <button
          type="button"
          onClick={handleCopy}
          data-cursor="copy"
          aria-label={copied ? 'MCP endpoint copied to clipboard' : 'Copy MCP endpoint URL'}
          className={`font-data inline-flex min-w-[82px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-[background-color,border-color,color,transform,scale] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
            copied
              ? 'border-[#6aa8df]/45 bg-[#6aa8df]/20 text-[#a5d2f7]'
              : 'border-white/15 bg-white/[0.07] text-[#f4f1ec] hover:border-white/30 hover:bg-white/[0.14]'
          }`}
        >
          {copied ? (
            <>
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="shrink-0"
              >
                <path d="M20 6 9 17l-5-5" />
              </svg>
              <span>Copied</span>
            </>
          ) : (
            <>
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="shrink-0 opacity-80"
              >
                <rect x="9" y="9" width="13" height="13" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? 'MCP endpoint URL copied to clipboard.' : ''}
      </span>

      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => openAsk()}
          data-cursor="ask"
          className="group inline-flex flex-1 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full bg-[#f4f1ec] px-3.5 py-2 text-[12.5px] font-medium text-[#0e0d0c] transition-[background-color,border-color,color,transform,scale] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.97]"
        >
          <AskSparkle className="h-3.5 w-3.5 shrink-0 text-[#17557f] transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
          <span>Open Wire Room</span>
          <kbd className="font-data hidden rounded border border-[#0e0d0c]/20 bg-[#0e0d0c]/[0.07] px-1.5 py-0.5 text-[10px] leading-none text-[#0e0d0c]/75 sm:inline-block">
            ⌘K
          </kbd>
        </button>
        <Link
          href="/verify"
          data-cursor="verify"
          className="group inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 bg-white/[0.04] px-3.5 py-2 text-[12.5px] font-medium text-[#f4f1ec]/90 transition-[background-color,border-color,color,transform,scale] duration-150 ease-[var(--ease-out)] hover:border-white/30 hover:bg-white/[0.1] hover:text-white active:scale-[0.97]"
        >
          <span>Verify a claim</span>
          <span className="nudge-arrow inline-block" aria-hidden="true">
            →
          </span>
        </Link>
      </div>
    </div>
  );
}

export function FooterReplayIntro() {
  const handleReplay = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new Event('ultranews:replay-intro'));
  }, []);

  return (
    <button
      type="button"
      onClick={handleReplay}
      aria-label="Replay animated brand intro"
      className="group font-data inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.025] px-3 py-1.5 text-[11px] text-[#f4f1ec]/65 transition-[background-color,border-color,color,transform,scale] duration-150 ease-[var(--ease-out)] hover:border-white/28 hover:bg-white/[0.08] hover:text-[#f4f1ec] active:scale-[0.97]"
    >
      <svg
        width="11"
        height="11"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="shrink-0 opacity-80 transition-transform duration-300 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:-rotate-45"
      >
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5" />
      </svg>
      <span>Replay intro</span>
    </button>
  );
}

/**
 * Subtle darkroom monospace control that smooth-scrolls back to the masthead.
 */
export function FooterBackToTop() {
  const handleScrollTop = useCallback(() => {
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({
      top: 0,
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, []);

  return (
    <button
      type="button"
      onClick={handleScrollTop}
      aria-label="Back to top"
      className="group font-data inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.035] px-3 py-1.5 text-[11px] text-[#f4f1ec]/75 transition-[background-color,border-color,color,transform,scale] duration-150 ease-[var(--ease-out)] hover:border-white/30 hover:bg-white/[0.09] hover:text-[#f4f1ec] active:scale-[0.97]"
    >
      <span>Back to top</span>
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="shrink-0 transition-transform duration-200 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:-translate-y-0.5"
      >
        <path d="M12 19V5" />
        <path d="m5 12 7-7 7 7" />
      </svg>
    </button>
  );
}
