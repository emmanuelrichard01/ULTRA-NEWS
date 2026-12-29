"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk } from '@/components/AskProvider';
import { useGlassPointer } from '@/components/LiquidGlass';
import { ArrowRight } from '@/components/icons';
import {
  ASK_MODE_META,
  BEAT_ORDER,
  formatRegionLabel,
  getBeatConfig,
} from '@/lib/beat-config';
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
 * BeatDeskHeader — bespoke editorial masthead for `/[category]` beat desks.
 *
 * Replaces the generic EditionBar on topic routes with:
 *   1. A scrollable 9-beat live switcher strip showing each beat's hue,
 *      rolling 24h count, and surge cue when running >= 25% above its norm.
 *   2. A lightly tinted beat identity band with an inline claim-verification
 *      bar and direct Wire Room v2 desk trigger.
 *   3. Three beat-specific Wire Room v2 mode launchers (`Brief`, `Framing`,
 *      `Fact-Check`, `Timeline`) scoped to 2+ independent outlets.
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
  const askPointer = useGlassPointer<HTMLButtonElement>();
  const [claimQuery, setClaimQuery] = useState('');

  const info = CATEGORY_MAP[category];
  const config = getBeatConfig(category);
  if (!info || !config) return null;

  const hue = topicHue(category);
  const name = info.displayName;
  const lower = name.toLowerCase();

  const regions = (pulse?.active_regions ?? [])
    .map((r) => r.trim())
    .filter(Boolean);
  const visibleRegions = regions.slice(0, 3).map(formatRegionLabel);
  const extraRegions = Math.max(0, regions.length - visibleRegions.length);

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
      className="mb-8 w-full min-w-0 max-w-full"
      style={{ '--beat': hue } as CSSProperties}
    >
      {/* -------------------------------------- Top 9-Beat Live Switcher Strip */}
      <nav aria-label="Switch beat desk" className="relative mb-4 w-full min-w-0 max-w-full overflow-hidden">
        <div className="pb-scrollbar flex w-full max-w-full items-center gap-1.5 overflow-x-auto py-1">
          {BEAT_ORDER.map((slug) => {
            const beatInfo = CATEGORY_MAP[slug];
            if (!beatInfo) return null;
            const isActive = slug === category;
            const beatPulse = allPulses?.[slug];
            const isSurging =
              typeof beatPulse?.change === 'number' &&
              Number.isFinite(beatPulse.change) &&
              beatPulse.change >= 0.25;
            const beatHue = topicHue(slug);

            return (
              <Link
                key={slug}
                href={`/${slug}`}
                aria-current={isActive ? 'page' : undefined}
                title={
                  beatPulse
                    ? `${beatInfo.displayName}: ${beatPulse.today} stories in the last 24h${
                        isSurging
                          ? ` (+${Math.round((beatPulse.change ?? 0) * 100)}% vs usual pace)`
                          : ''
                      }`
                    : beatInfo.displayName
                }
                className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] border px-2.5 py-1.5 text-[12px] transition-colors ${
                  isActive
                    ? 'border-[var(--foreground)] bg-[var(--inverse)] font-medium text-[var(--inverse-foreground)]'
                    : 'border-[var(--border)] bg-[var(--glass-control-bg)] text-[var(--foreground-muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{
                    backgroundColor: beatHue,
                    boxShadow: isActive
                      ? '0 0 0 1px color-mix(in srgb, var(--inverse-foreground) 32%, transparent)'
                      : undefined,
                  }}
                />
                <span>{beatInfo.displayName}</span>
                {typeof beatPulse?.today === 'number' && (
                  <span
                    className={`font-data text-[10.5px] tabular-nums ${
                      isActive
                        ? 'text-[var(--inverse-foreground)]/80'
                        : 'text-[var(--foreground-subtle)]'
                    }`}
                  >
                    {beatPulse.today}
                  </span>
                )}
                {isSurging && (
                  <svg
                    width="8"
                    height="8"
                    viewBox="0 0 10 10"
                    fill="currentColor"
                    aria-hidden="true"
                    className="shrink-0"
                    style={{
                      color: isActive ? 'currentColor' : beatHue,
                    }}
                  >
                    <path d="M5 1.5 9 8H1Z" />
                  </svg>
                )}
                {isSurging && <span className="sr-only">above usual pace</span>}
              </Link>
            );
          })}
        </div>
      </nav>

      {/* -------------------------------- Subtle Tinted Beat Identity Hero Band */}
      <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
          style={{ backgroundColor: 'var(--beat)' }}
        />
        <div
          className="px-5 py-6 sm:px-7 sm:py-7"
          style={{
            backgroundImage:
              'linear-gradient(135deg, color-mix(in srgb, var(--beat) 6%, transparent) 0%, color-mix(in srgb, var(--beat) 2%, transparent) 42%, transparent 74%)',
          }}
        >
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(290px,360px)] lg:items-end">
            {/* Left: Desk eyebrow, serif masthead, coverage focus */}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <span className="inline-flex items-center gap-2 font-data text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-muted)]">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: 'var(--beat)' }}
                  />
                  Beat Desk · {config.deskLabel}
                </span>

                {pulse ? (
                  <span className="font-data inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)]/75 px-2.5 py-0.5 text-[10.5px] tabular-nums text-[var(--foreground-muted)]">
                    <strong className="font-semibold text-[var(--foreground)]">
                      {pulse.today}
                    </strong>{' '}
                    today
                    {pulse.confirmed_today > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[var(--border-strong)]">
                          ·
                        </span>
                        <span className="font-semibold text-[var(--verified-teal)]">
                          {pulse.confirmed_today} confirmed
                        </span>
                      </>
                    )}
                  </span>
                ) : totalCount > 0 ? (
                  <span className="font-data inline-flex items-center rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)]/75 px-2.5 py-0.5 text-[10.5px] tabular-nums text-[var(--foreground-muted)]">
                    {totalCount.toLocaleString('en-US')} archived
                  </span>
                ) : null}

                {visibleRegions.length > 0 && (
                  <span className="font-data inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)]/60 px-2.5 py-0.5 text-[10.5px] text-[var(--foreground-subtle)]">
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="shrink-0"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3.6 9h16.8M3.6 15h16.8" />
                      <path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18" />
                    </svg>
                    <span>
                      {visibleRegions.join(' · ')}
                      {extraRegions > 0 ? ` +${extraRegions}` : ''}
                    </span>
                  </span>
                )}
              </div>

              <h1 className="font-display animate-fade-in-up mt-3 text-balance text-[clamp(2.65rem,5.2vw,4.5rem)] leading-[0.95] tracking-[-0.024em] text-[var(--foreground)]">
                {name}
              </h1>

              <p className="text-body-md measure mt-3 text-[var(--foreground-muted)]">
                {config.coverageFocus}
              </p>

              {(status || filterHint) && (
                <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  {status}
                  {filterHint && (
                    <p
                      aria-live="polite"
                      className="font-data text-[11px] text-[var(--verified-teal)]"
                    >
                      {filterHint}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Right: Inline Beat Claim Verify Bar + Wire Room v2 Trigger */}
            <div className="flex min-w-0 flex-col gap-2.5">
              <form
                onSubmit={handleVerifySubmit}
                role="search"
                aria-label={`Verify a ${name} claim`}
                className="flex min-w-0 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--glass-border-strong)] bg-[var(--background)]/88 py-1.5 pl-3.5 pr-1.5 shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] focus-within:border-[var(--foreground)] focus-within:ring-2 focus-within:ring-[var(--accent)]/25"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="shrink-0 text-[var(--foreground-subtle)]"
                >
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
                <input
                  type="search"
                  name="claim"
                  autoComplete="off"
                  value={claimQuery}
                  onChange={(e) => setClaimQuery(e.target.value)}
                  placeholder={`Verify a ${lower} claim…`}
                  aria-label={`Verify a ${lower} claim`}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none"
                />
                <button
                  type="submit"
                  className="font-data shrink-0 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--surface-sunken)] px-3 py-1.5 text-[11px] font-semibold text-[var(--foreground)] transition-colors hover:border-[var(--foreground)] hover:bg-[var(--inverse)] hover:text-[var(--inverse-foreground)]"
                >
                  Check
                </button>
              </form>

              <button
                type="button"
                onClick={() => open({ mode: 'synthesize', minOutlets: 2 })}
                {...askPointer}
                className="glass-control ai-border group flex w-full items-center justify-between gap-2.5 rounded-[var(--radius-pill)] py-2.5 pl-4 pr-3 text-left"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <AskSparkle className="shrink-0 text-[var(--accent)] transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
                  <span className="truncate text-[13.5px] font-medium text-[var(--foreground)]">
                    Ask {name} Desk
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="font-data hidden text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)] sm:inline">
                    2+ outlets
                  </span>
                  <kbd className="font-data hidden rounded border border-[var(--glass-border)] bg-[var(--background)]/75 px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)] sm:inline-block">
                    ⌘K
                  </kbd>
                </span>
              </button>
            </div>
          </div>

          {/* -------------------------- Beat-Specific Wire Room v2 Mode Launchers */}
          <div className="mt-6 flex flex-col gap-2.5 border-t border-[var(--border)] pt-4 md:flex-row md:items-center md:gap-4">
            <span className="font-data shrink-0 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Desk prompts
            </span>
            <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 md:grid-cols-3">
              {config.prompts.map((prompt) => {
                const modeMeta = ASK_MODE_META[prompt.mode];
                return (
                  <button
                    key={prompt.query}
                    type="button"
                    title={prompt.query}
                    onClick={() =>
                      open({
                        query: prompt.query,
                        mode: prompt.mode,
                        minOutlets: 2,
                      })
                    }
                    className="group flex min-w-0 items-center justify-between gap-2 rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--background)]/78 px-3 py-2 text-left transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--background)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="font-data shrink-0 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.06em]"
                        style={{ color: `var(${modeMeta.toneVar})` }}
                      >
                        {modeMeta.shortLabel}
                      </span>
                      <span className="truncate text-[12.5px] text-[var(--foreground-muted)] transition-colors group-hover:text-[var(--foreground)]">
                        {prompt.label}
                      </span>
                    </span>
                    <ArrowRight
                      size={12}
                      className="nudge-arrow shrink-0 text-[var(--foreground-subtle)] group-hover:text-[var(--foreground)]"
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
