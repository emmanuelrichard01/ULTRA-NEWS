"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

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
 * WirePulseStrip — broadsheet live telemetry ribbon + instant atomic claim
 * verification bar on the front page.
 *
 * Anchors four live signals directly from the API (zero fabricated stats):
 *   1. Today's audio briefing status & one-click jump
 *   2. Live corroboration mix across the current wire run
 *   3. Source registry uptime linking into the transparency directory
 *   4. Inline claim verification form submitting straight to `/verify?q=...`
 */
export default function WirePulseStrip({
  stories,
  briefing,
  sources,
}: WirePulseStripProps) {
  const router = useRouter();
  const [claim, setClaim] = useState('');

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
    <section
      aria-label="Live wire telemetry and claim verification"
      className="border-y border-[var(--border)] py-5"
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)] lg:items-center lg:gap-8">
        {/* 1. Today's Briefing Audio + Registry Uptime */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Link
            href="/briefing"
            className="group inline-flex items-center gap-3 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2 transition-colors hover:border-[var(--border-hover)]"
          >
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--verified-teal)]/12 text-[var(--verified-teal)] transition-transform duration-200 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-105"
              aria-hidden="true"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5.14v14l11-7-11-7z" />
              </svg>
            </span>
            <span className="min-w-0">
              <span className="block text-[12.5px] font-semibold leading-tight text-[var(--foreground)] group-hover:text-[var(--verified-teal)]">
                Today&rsquo;s Briefing
              </span>
              <span className="font-data block text-[10.5px] text-[var(--foreground-subtle)]">
                {briefing && briefing.itemCount > 0 ? `${briefing.itemCount} stories` : 'Daily digest'}
                {duration ? ` · ${duration}` : ''}
                {briefing?.audioProvider ? ` · ${providerTag(briefing.audioProvider)}` : ''}
              </span>
            </span>
          </Link>

          {sources && sources.totalFeeds > 0 && (
            <Link
              href="/sources"
              className="group min-w-0 transition-colors"
            >
              <span className="font-data block text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Registry health
              </span>
              <span className="font-data mt-0.5 inline-flex items-center gap-1.5 text-[12.5px] font-semibold tabular-nums text-[var(--foreground)] group-hover:text-[var(--verified-teal)]">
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
              Current wire corroboration mix
            </span>
            <Link
              href="/record"
              className="font-data text-[10.5px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--verified-teal)]"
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
                style={{ width: `${corrPct}%`, backgroundColor: 'var(--verified-teal)' }}
                className="h-full border-r border-[var(--background)] last:border-r-0"
              />
            )}
            {devPct > 0 && (
              <div
                style={{ width: `${devPct}%`, backgroundColor: 'var(--signal-amber)' }}
                className="h-full border-r border-[var(--background)] last:border-r-0"
              />
            )}
            {singlePct > 0 && (
              <div
                style={{ width: `${singlePct}%`, backgroundColor: 'var(--border-strong)' }}
                className="h-full"
              />
            )}
          </div>
          <div className="font-data mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10.5px] tabular-nums text-[var(--foreground-muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--verified-teal)]" aria-hidden="true" />
              <strong className="font-semibold text-[var(--foreground)]">{corroborated}</strong> 3+ corroborated
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--signal-amber)]" aria-hidden="true" />
              <strong className="font-semibold text-[var(--foreground)]">{developing}</strong> 2 developing
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" aria-hidden="true" />
              <strong className="font-semibold text-[var(--foreground)]">{single}</strong> single-origin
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
            Atomic claim check
          </label>
          <div className="flex items-center gap-2">
            <input
              id="frontpage-verify-input"
              name="claim"
              type="text"
              autoComplete="off"
              value={claim}
              onChange={(e) => setClaim(e.target.value)}
              placeholder="Paste a claim or headline to verify…"
              className="min-w-0 flex-1 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-[12.5px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:border-[var(--verified-teal)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/30"
            />
            <button
              type="submit"
              className="font-data shrink-0 rounded-[var(--radius-sm)] bg-[var(--foreground)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--background)] transition-[opacity,transform,scale] duration-150 ease-[var(--ease-out)] hover:opacity-85 active:scale-[0.97]"
            >
              Verify →
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
