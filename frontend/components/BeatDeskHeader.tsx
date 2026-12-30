"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk } from '@/components/AskProvider';
import { RevealLine } from '@/components/EditorialMotion';
import { BEAT_ORDER, formatRegionLabel, getBeatConfig } from '@/lib/beat-config';
import { CATEGORY_MAP, topicHue, type TopicPulse } from '@/lib/types';

interface BeatDeskHeaderProps {
  category: string;
  pulse?: TopicPulse | null;
  allPulses?: Record<string, TopicPulse> | null;
  status?: ReactNode;
  totalCount?: number;
  filterHint?: string | null;
}

/**
 * BeatDeskHeader — calm, unboxed editorial masthead for `/[category]`.
 *
 * Replaces stacked pill rows, eyebrow kickers, and nested prompt cards with
 * a clean beat tab strip, direct typography, inline telemetry, and single-row
 * Desk AI + Claim Verify actions so the Beat Lead Story leads immediately.
 */
export default function BeatDeskHeader({
  category,
  pulse = null,
  allPulses = null,
  status = null,
  totalCount = 0,
  filterHint = null,
}: BeatDeskHeaderProps) {
  const router = useRouter();
  const { open } = useAsk();
  const [claimQuery, setClaimQuery] = useState('');

  const info = CATEGORY_MAP[category];
  const config = getBeatConfig(category);
  if (!info || !config) return null;

  const hue = topicHue(category);
  const name = info.displayName;
  const lower = name.toLowerCase();

  const regions = (pulse?.active_regions ?? []).map((r) => r.trim()).filter(Boolean);
  const visibleRegions = regions.slice(0, 3).map(formatRegionLabel);

  const handleVerifySubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = claimQuery.trim();
    if (!trimmed) {
      router.push('/verify');
      return;
    }
    router.push(`/verify?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <header
      className="mb-6 w-full min-w-0 max-w-full border-b border-[var(--border)] pb-5"
      style={{ '--beat': hue } as CSSProperties}
    >
      {/* Clean horizontal beat navigation (no stacked pill clouds or triangles) */}
      <nav
        aria-label="Switch beat desk"
        className="mb-4 w-full min-w-0 max-w-full overflow-hidden border-b border-[var(--border)]"
      >
        <div className="pb-scrollbar flex w-full max-w-full items-center gap-5 overflow-x-auto">
          {BEAT_ORDER.map((slug) => {
            const beatInfo = CATEGORY_MAP[slug];
            if (!beatInfo) return null;
            const isActive = slug === category;
            const beatPulse = allPulses?.[slug];

            return (
              <Link
                key={slug}
                href={`/${slug}`}
                aria-current={isActive ? 'page' : undefined}
                className={`relative shrink-0 whitespace-nowrap pb-2.5 text-[13.5px] transition-colors ${
                  isActive
                    ? 'font-semibold text-[var(--foreground)]'
                    : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <span>{beatInfo.displayName}</span>
                {typeof beatPulse?.today === 'number' && beatPulse.today > 0 && (
                  <span className="font-data ml-1.5 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                    {beatPulse.today}
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] rounded-full"
                    style={{ backgroundColor: 'var(--beat)' }}
                  />
                )}
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Unboxed editorial title + concise inline facts + clean right actions */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
            <h1 className="font-display shrink-0 text-[clamp(2rem,3.4vw,2.85rem)] leading-[0.98] tracking-[-0.024em] text-[var(--foreground)]">
              <RevealLine immediate>{name}</RevealLine>
            </h1>
            <p className="font-data text-[12px] tabular-nums text-[var(--foreground-subtle)]">
              {pulse ? (
                <>
                  <strong className="font-semibold text-[var(--foreground)]">{pulse.today}</strong> today
                  {pulse.confirmed_today > 0 && (
                    <>
                      {' · '}
                      <span className="font-medium text-[var(--verified-teal)]">
                        {pulse.confirmed_today} confirmed
                      </span>
                    </>
                  )}
                </>
              ) : totalCount > 0 ? (
                `${totalCount.toLocaleString('en-US')} stories`
              ) : null}
              {visibleRegions.length > 0 && ` · ${visibleRegions.join(', ')}`}
            </p>
          </div>

          <p className="mt-1.5 max-w-[62ch] text-[14.5px] leading-[1.5] text-[var(--foreground-muted)]">
            {config.coverageFocus}
          </p>

          {(status || filterHint) && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              {status}
              {filterHint && (
                <p aria-live="polite" className="font-data text-[11px] font-medium text-[var(--verified-teal)]">
                  {filterHint}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Right: Single clean row with Ask Desk + inline Verify */}
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap lg:w-[24rem]">
          <form
            onSubmit={handleVerifySubmit}
            role="search"
            aria-label={`Verify a ${name} claim`}
            className="flex min-w-0 flex-1 items-center gap-1 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1 pl-3 pr-1 transition-colors focus-within:border-[var(--foreground)]"
          >
            <input
              type="search"
              name="claim"
              autoComplete="off"
              value={claimQuery}
              onChange={(e) => setClaimQuery(e.target.value)}
              placeholder={`Verify a ${lower} headline…`}
              aria-label={`Verify a ${lower} claim`}
              className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none"
            />
            <button
              type="submit"
              data-cursor="verify"
              className="shrink-0 cursor-pointer rounded-[7px] bg-[var(--surface-sunken)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--inverse)] hover:text-[var(--inverse-foreground)]"
            >
              Check
            </button>
          </form>

          <button
            type="button"
            data-cursor="ask"
            onClick={() => open({ mode: 'synthesize', minOutlets: 2 })}
            className="pill pill-solid shrink-0 !py-2 text-[12.5px]"
          >
            <AskSparkle />
            <span>Ask {name}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
