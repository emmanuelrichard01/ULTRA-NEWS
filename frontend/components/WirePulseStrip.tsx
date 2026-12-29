"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { Reveal } from './EditorialMotion';
import { useGlassPointer } from './LiquidGlass';
import type { StoryDetail } from '@/lib/types';

export interface WireBriefingSummary {
  itemCount: number;
  audioDurationSec: number | null;
  audioProvider: string | null;
  generatedAt: string | null;
}

export interface WireSourcesSummary {
  activeFeeds: number;
  totalFeeds: number;
  publisherCount: number;
}

interface WirePulseStripProps {
  stories: StoryDetail[];
  briefing?: WireBriefingSummary | null;
  sources?: WireSourcesSummary | null;
}

function formatDuration(sec?: number | null): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null;
  const whole = Math.round(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function providerTag(provider?: string | null): string {
  if (provider === 'gemini') return 'Studio AI';
  if (provider === 'kokoro') return 'Kokoro Neural';
  if (provider) return 'Studio';
  return 'Voice Desk';
}

/**
 * WirePulseStrip — Liquid Glass live telemetry command ribbon + instant atomic
 * claim verification bar on the front page.
 *
 * Anchors four live signals directly from the API (zero fabricated stats):
 *   1. Today's audio briefing status & one-click jump (`data-cursor="listen"`)
 *   2. Source registry uptime linking into the transparency directory
 *   3. Live corroboration mix across the current wire run
 *   4. Inline claim verification form submitting straight to `/verify?q=...`
 */
export default function WirePulseStrip({
  stories,
  briefing,
  sources,
}: WirePulseStripProps) {
  const router = useRouter();
  const [claim, setClaim] = useState('');
  const audioPointer = useGlassPointer<HTMLAnchorElement>();

  // Deduplicate by slug so lead + feed overlap never skews proportions
  const uniqueMap = new Map<string, StoryDetail>();
  for (const s of stories) {
    if (!uniqueMap.has(s.slug)) uniqueMap.set(s.slug, s);
  }
  const unique = [...uniqueMap.values()];
  const total = Math.max(unique.length, 1);
  const corroborated = unique.filter((s) => s.independent_count >= 3).length;
  const developing = unique.filter((s) => s.independent_count === 2).length;
  const single = unique.filter((s) => s.independent_count <= 1).length;

  const corrPct = (corroborated / total) * 100;
  const devPct = (developing / total) * 100;
  const singlePct = (single / total) * 100;

  const duration = formatDuration(briefing?.audioDurationSec);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = claim.trim();
    if (!trimmed) {
      router.push('/verify');
      return;
    }
    router.push(`/verify?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <Reveal as="section" className="min-w-0">
      <div
        aria-label="Live wire telemetry and claim verification"
        className="glass-surface relative overflow-hidden rounded-[var(--radius-card)] px-4 py-4 sm:px-6 sm:py-5"
      >
        <div
          className="prism-hairline absolute inset-x-0 top-0 opacity-75"
          aria-hidden="true"
        />

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.02fr)_minmax(0,1fr)_minmax(0,1.15fr)] lg:items-center lg:gap-7">
          {/* 1. Today's Briefing Audio + Registry Uptime */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <Link
              href="/briefing"
              data-cursor="listen"
              {...audioPointer}
              className="glass-control group inline-flex items-center gap-3 rounded-[var(--radius-pill)] py-2 pl-2.5 pr-4"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--verified-teal)] text-[#fbfaf7] shadow-[inset_0_1px_0_rgb(255_255_255/0.3)] transition-transform duration-200 ease-[var(--ease-spring)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105"
                aria-hidden="true"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="translate-x-[1px]"
                >
                  <path d="M8 5.14v14l11-7-11-7z" />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-semibold leading-tight text-[var(--foreground)] transition-colors duration-200 ease-[var(--ease-out)] group-hover:text-[var(--verified-teal)]">
                  Today&rsquo;s Briefing
                </span>
                <span className="font-data block text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                  {briefing && briefing.itemCount > 0
                    ? `${briefing.itemCount} stories`
                    : 'Daily digest'}
                  {duration ? ` · ${duration}` : ''}
                  {briefing?.audioProvider
                    ? ` · ${providerTag(briefing.audioProvider)}`
                    : ''}
                </span>
              </span>
            </Link>

            {sources && sources.totalFeeds > 0 && (
              <Link
                href="/sources"
                data-cursor="inspect"
                className="group min-w-0 transition-colors duration-200 ease-[var(--ease-out)]"
              >
                <span className="font-data block text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                  Registry health
                </span>
                <span className="font-data mt-0.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold tabular-nums text-[var(--foreground)] transition-colors duration-200 ease-[var(--ease-out)] group-hover:text-[var(--verified-teal)]">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor:
                        sources.activeFeeds >= Math.floor(sources.totalFeeds * 0.85)
                          ? 'var(--verified-teal)'
                          : 'var(--signal-amber)',
                    }}
                    aria-hidden="true"
                  />
                  {sources.activeFeeds}/{sources.totalFeeds} feeds
                  <span className="font-normal text-[var(--foreground-subtle)]">
                    · {sources.publisherCount} publishers
                  </span>
                </span>
              </Link>
            )}
          </div>

          {/* 2. Live Wire Corroboration Mix */}
          <div className="min-w-0 border-t border-[var(--border)] pt-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0">
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <span className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Wire corroboration mix
              </span>
              <Link
                href="/record"
                data-cursor="read"
                className="font-data text-[10.5px] font-medium text-[var(--foreground-muted)] transition-colors duration-200 ease-[var(--ease-out)] hover:text-[var(--verified-teal)]"
              >
                The Record →
              </Link>
            </div>
            <div
              className="flex h-2 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
              role="img"
              aria-label={`Wire mix: ${corroborated} corroborated (3+ outlets), ${developing} developing (2 outlets), ${single} single-origin`}
            >
              {corrPct > 0 && (
                <div
                  style={{
                    width: `${corrPct}%`,
                    backgroundColor: 'var(--verified-teal)',
                  }}
                  className="h-full border-r border-[var(--background)] last:border-r-0"
                />
              )}
              {devPct > 0 && (
                <div
                  style={{
                    width: `${devPct}%`,
                    backgroundColor: 'var(--signal-amber)',
                  }}
                  className="h-full border-r border-[var(--background)] last:border-r-0"
                />
              )}
              {singlePct > 0 && (
                <div
                  style={{
                    width: `${singlePct}%`,
                    backgroundColor: 'var(--border-strong)',
                  }}
                  className="h-full"
                />
              )}
            </div>
            <div className="font-data mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10.5px] tabular-nums text-[var(--foreground-muted)]">
              <span className="inline-flex items-center gap-1">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]"
                  aria-hidden="true"
                />
                <strong className="font-semibold text-[var(--foreground)]">
                  {corroborated}
                </strong>{' '}
                3+ confirmed
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-[var(--signal-amber)]"
                  aria-hidden="true"
                />
                <strong className="font-semibold text-[var(--foreground)]">
                  {developing}
                </strong>{' '}
                2 developing
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]"
                  aria-hidden="true"
                />
                <strong className="font-semibold text-[var(--foreground)]">
                  {single}
                </strong>{' '}
                single
              </span>
            </div>
          </div>

          {/* 3. Instant Atomic Claim Verify Input */}
          <form
            onSubmit={onSubmit}
            className="min-w-0 border-t border-[var(--border)] pt-4 lg:border-l lg:border-t-0 lg:pl-7 lg:pt-0"
          >
            <label
              htmlFor="frontpage-verify-input"
              className="font-data mb-1.5 block text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]"
            >
              Atomic claim verification
            </label>
            <div className="flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--glass-border-strong)] bg-[var(--background)]/85 p-1 pl-3.5 shadow-[var(--shadow-sm)] transition-[border-color,box-shadow] duration-200 ease-[var(--ease-out)] focus-within:border-[var(--verified-teal)] focus-within:ring-2 focus-within:ring-[var(--accent)]/25">
              <input
                id="frontpage-verify-input"
                name="claim"
                type="text"
                autoComplete="off"
                value={claim}
                onChange={(e) => setClaim(e.target.value)}
                placeholder="Paste a claim or headline to verify…"
                className="min-w-0 flex-1 bg-transparent py-1 text-[12.5px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none"
              />
              <button
                type="submit"
                data-cursor="verify"
                className="font-data shrink-0 cursor-pointer rounded-[var(--radius-pill)] bg-[var(--inverse)] px-3.5 py-1.5 text-[11px] font-semibold text-[var(--inverse-foreground)] transition-[opacity,transform] duration-150 ease-[var(--ease-out)] hover:opacity-88 active:scale-[0.97]"
              >
                Verify →
              </button>
            </div>
          </form>
        </div>
      </div>
    </Reveal>
  );
}
