"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react';

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk } from '@/components/AskProvider';
import { RevealLine } from '@/components/EditorialMotion';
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
 * BeatDeskHeader — tightened, svh-proportioned editorial masthead for `/[category]`.
 *
 * Calibrated so the 9-beat switcher, beat identity, Desk AI prompt, AND the
 * opening beat lead story fit cleanly inside the initial viewport on 1280×800,
 * 1440×900, and 375×812 mobile without horizontal overflow (`relative` on the
 * switcher container keeps `.sr-only` labels strictly inside bounds).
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
      className="mb-5 w-full min-w-0 max-w-full"
      style={{ '--beat': hue } as CSSProperties}
    >
      {/* -------------------------------------- Top 9-Beat Live Switcher Strip */}
      <nav
        aria-label="Switch beat desk"
        className="relative mb-3 w-full min-w-0 max-w-full overflow-hidden"
      >
        <div className="pb-scrollbar flex w-full max-w-full items-center gap-1.5 overflow-x-auto py-0.5">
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
                className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] border px-2.5 py-1 text-[12px] transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] ${
                  isActive
                    ? 'border-[var(--foreground)] bg-[var(--inverse)] font-medium text-[var(--inverse-foreground)] shadow-[var(--shadow-sm)]'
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
                    className={`font-data text-[10px] tabular-nums ${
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
                    width="7"
                    height="7"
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

      {/* ------------------------------- Tightened Tinted Beat Identity Card */}
      <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] shadow-[var(--shadow-sm)]">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
          style={{ backgroundColor: 'var(--beat)' }}
        />
        <div
          className="px-4 py-4 sm:px-6 sm:py-4"
          style={{
            backgroundImage:
              'linear-gradient(135deg, color-mix(in srgb, var(--beat) 5.5%, transparent) 0%, color-mix(in srgb, var(--beat) 1.5%, transparent) 44%, transparent 74%)',
          }}
        >
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(290px,350px)] lg:items-center lg:gap-6">
            {/* Left: Beat eyebrow, serif title, concise focus */}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="font-data inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-muted)]">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: 'var(--beat)' }}
                  />
                  Beat Desk · {config.deskLabel}
                </span>

                {pulse ? (
                  <span className="font-data inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)]/80 px-2 py-0.5 text-[10px] tabular-nums text-[var(--foreground-muted)]">
                    <strong className="font-semibold text-[var(--foreground)]">
                      {pulse.today}
                    </strong>{' '}
                    today
                    {pulse.confirmed_today > 0 && (
                      <>
                        <span
                          aria-hidden="true"
                          className="text-[var(--border-strong)]"
                        >
                          ·
                        </span>
                        <span className="font-semibold text-[var(--verified-teal)]">
                          {pulse.confirmed_today} confirmed
                        </span>
                      </>
                    )}
                  </span>
                ) : totalCount > 0 ? (
                  <span className="font-data inline-flex items-center rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)]/80 px-2 py-0.5 text-[10px] tabular-nums text-[var(--foreground-muted)]">
                    {totalCount.toLocaleString('en-US')} archived
                  </span>
                ) : null}

                {visibleRegions.length > 0 && (
                  <span className="font-data hidden items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--background)]/65 px-2 py-0.5 text-[10px] text-[var(--foreground-subtle)] sm:inline-flex">
                    <span>
                      {visibleRegions.join(' · ')}
                      {extraRegions > 0 ? ` +${extraRegions}` : ''}
                    </span>
                  </span>
                )}
              </div>

              <div className="mt-2 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-4">
                <h1 className="font-display shrink-0 text-[clamp(2rem,3.4vw,2.9rem)] leading-[0.98] tracking-[-0.024em] text-[var(--foreground)]">
                  <RevealLine immediate>{name}</RevealLine>
                </h1>
                <p className="text-body-sm line-clamp-2 text-[var(--foreground-muted)]">
                  {config.coverageFocus}
                </p>
              </div>

              {(status || filterHint) && (
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                  {status}
                  {filterHint && (
                    <p
                      aria-live="polite"
                      className="font-data text-[10.5px] font-medium text-[var(--verified-teal)]"
                    >
                      {filterHint}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Right: Inline Beat Claim Verify Bar + Wire Room Desk Trigger */}
            <div className="flex min-w-0 flex-col gap-2">
              <button
                type="button"
                data-cursor="ask"
                onClick={() => open({ mode: 'synthesize', minOutlets: 2 })}
                {...askPointer}
                className="glass-control ai-border group flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-[var(--radius-pill)] py-2 pl-3.5 pr-3 text-left"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <AskSparkle className="shrink-0 text-[var(--accent)] transition-transform duration-500 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
                  <span className="truncate text-[13px] font-medium text-[var(--foreground)]">
                    Ask {name} Desk
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="font-data hidden text-[9.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)] sm:inline">
                    2+ outlets
                  </span>
                  <kbd className="font-data hidden rounded border border-[var(--glass-border)] bg-[var(--background)]/75 px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)] sm:inline-block">
                    ⌘K
                  </kbd>
                </span>
              </button>

              <form
                onSubmit={handleVerifySubmit}
                role="search"
                aria-label={`Verify a ${name} claim`}
                className="flex min-w-0 items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--glass-border-strong)] bg-[var(--background)]/88 py-1 pl-3 pr-1 shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] focus-within:border-[var(--foreground)] focus-within:ring-2 focus-within:ring-[var(--accent)]/25"
              >
                <svg
                  width="13"
                  height="13"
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
                  className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none"
                />
                <button
                  type="submit"
                  data-cursor="verify"
                  className="font-data shrink-0 cursor-pointer rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--surface-sunken)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--foreground)] transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-[var(--foreground)] hover:bg-[var(--inverse)] hover:text-[var(--inverse-foreground)] active:scale-[0.97]"
                >
                  Check
                </button>
              </form>
            </div>
          </div>

          {/* ------------------------- Slim Beat-Specific Desk Prompt Launchers */}
          <div className="mt-3.5 flex flex-col gap-2 border-t border-[var(--border)] pt-3 md:flex-row md:items-center md:gap-3.5">
            <span className="font-data shrink-0 text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
              Desk prompts
            </span>
            <div className="pb-scrollbar flex min-w-0 flex-1 gap-2 overflow-x-auto md:grid md:grid-cols-3 md:overflow-visible">
              {config.prompts.map((prompt) => {
                const modeMeta = ASK_MODE_META[prompt.mode];
                return (
                  <button
                    key={prompt.query}
                    type="button"
                    data-cursor="ask"
                    title={prompt.query}
                    onClick={() =>
                      open({
                        query: prompt.query,
                        mode: prompt.mode,
                        minOutlets: 2,
                      })
                    }
                    className="group flex shrink-0 cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--background)]/82 px-2.5 py-1.5 text-left transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[var(--border-strong)] hover:bg-[var(--background)] active:scale-[0.985] md:min-w-0 md:shrink"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="font-data shrink-0 rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.06em]"
                        style={{ color: `var(${modeMeta.toneVar})` }}
                      >
                        {modeMeta.shortLabel}
                      </span>
                      <span className="truncate text-[12px] text-[var(--foreground-muted)] transition-colors duration-150 ease-[var(--ease-out)] group-hover:text-[var(--foreground)]">
                        {prompt.label}
                      </span>
                    </span>
                    <ArrowRight
                      size={11}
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
