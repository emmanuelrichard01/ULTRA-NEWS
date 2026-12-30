"use client";

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ArrowRight } from '@/components/icons';
import { BROWSER_API_URL } from '@/lib/api';
import { useAsk } from './AskProvider';
import { AskSparkle } from './AskTrigger';

const MCP_ENDPOINT = `${BROWSER_API_URL}/api/v1/mcp`;

/**
 * Compact darkroom MCP endpoint copy strip and primary Wire Room actions.
 *
 * Single elevation (hairline border only — no drop shadow, no nested cards),
 * keeping Footer.tsx a zero-JS Server Component.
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
    <div className="w-full max-w-[440px] min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => openAsk()}
          data-cursor="ask"
          className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-full bg-[#f4f5f7] px-4 py-2 text-[13px] font-medium text-[#0d0e10] transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-white active:scale-[0.98]"
        >
          <AskSparkle className="h-3.5 w-3.5 shrink-0 text-[#17557f]" />
          <span>Ask the Wire</span>
          <kbd className="font-data hidden rounded border border-[#0d0e10]/20 px-1.5 py-0.5 text-[10px] leading-none text-[#0d0e10]/70 sm:inline-block">
            ⌘K
          </kbd>
        </button>

        <Link
          href="/verify"
          data-cursor="verify"
          className="group inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/16 px-4 py-2 text-[13px] font-medium text-[#f4f5f7]/88 transition-[border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-white/36 hover:text-white active:scale-[0.98]"
        >
          <span>Verify a claim</span>
          <ArrowRight size={13} className="nudge-arrow" />
        </Link>
      </div>

      {/* Flat single-elevation MCP 5.1.0 endpoint strip */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11.5px] text-[#f4f5f7]/55">
          <span>Public MCP 5.1.0 endpoint</span>
          <span className="font-data text-[10.5px]">17 tools · 7 resources · 5 prompts</span>
        </div>
        <div className="flex min-w-0 items-center gap-2 rounded-xl border border-white/12 bg-white/[0.03] p-1.5 pl-3 transition-colors hover:border-white/24 focus-within:border-white/32">
          <code
            title={MCP_ENDPOINT}
            className="font-data min-w-0 flex-1 truncate text-[12px] text-[#f4f5f7]/84 select-all"
          >
            {MCP_ENDPOINT}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            data-cursor="copy"
            aria-label={copied ? 'MCP endpoint copied to clipboard' : 'Copy MCP endpoint URL'}
            className={`font-data inline-flex min-w-[74px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-[background-color,border-color,color] duration-150 ${
              copied
                ? 'border-white/30 bg-white/14 text-[#f4f5f7]'
                : 'border-white/12 bg-white/[0.05] text-[#f4f5f7]/88 hover:border-white/28 hover:bg-white/[0.1] hover:text-white'
            }`}
          >
            {copied ? (
              <>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
                <span>Copied</span>
              </>
            ) : (
              <>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="opacity-80">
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
      </div>
    </div>
  );
}

/**
 * Quiet darkroom back-to-top control.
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
      className="group inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[#f4f5f7]/68 transition-colors duration-150 hover:text-[#f4f5f7]"
    >
      <span>Back to top</span>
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
        className="shrink-0 transition-transform duration-200 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:-translate-y-0.5"
      >
        <path d="M12 19V5" />
        <path d="m5 12 7-7 7 7" />
      </svg>
    </button>
  );
}
