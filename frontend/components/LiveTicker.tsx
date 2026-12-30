"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import CorroborationMeter from './CorroborationMeter';
import { BROWSER_API_URL } from '@/lib/api';
import type { StoryDetail } from '@/lib/types';

/**
 * The wire — a moving strip that still makes the product's one claim.
 *
 * Most tickers are a red "LIVE" pill and a line of headlines: they say that
 * news is happening, not how much of it can be trusted. This one reads like
 * an instrument panel for the wire instead:
 *
 *   The desk      a clock, live stream presence when connected, and the state
 *                 of the strip in the product's own terms: how many stories
 *                 are confirmed by two or more newsrooms vs resting on one.
 *   Each item     the corroboration bars and count lead, before the
 *                 headline, so a reader can skim the evidence without
 *                 reading a word.
 *   Live stream   initial ISR stories render immediately; an EventSource to
 *                 `/api/v1/stream?min_sources=2` layers live promotions on
 *                 top, pausing on hidden tabs to protect Koyeb SSE slots and
 *                 falling back silently to ISR mode when offline.
 *   Spotlight     hovering one headline dims the rest, so the moving strip
 *                 becomes readable where the reader's attention actually is.
 *   Control       a real pause button (WCAG 2.2.2: moving content that runs
 *                 over five seconds must be stoppable), on top of the
 *                 pause-on-hover and pause-on-focus the strip already had.
 */

const SECONDS_PER_ITEM = 7;
const FRESH_MS = 60 * 60 * 1000;
const MAX_TICKER_ITEMS = 10;
const MAX_RECONNECT_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 4_000;
const MAX_BACKOFF_MS = 60_000;
const CONFLICT_DISPUTE_THRESHOLD = 0.25;

interface TickerStory extends StoryDetail {
  isLivePromotion?: boolean;
  promotionLabel?: string | null;
}

interface RawStreamPayload {
  id?: unknown;
  slug?: unknown;
  story_slug?: unknown;
  title?: unknown;
  story_title?: unknown;
  status?: unknown;
  to_status?: unknown;
  event_type?: unknown;
  independent_count?: unknown;
  original_reporting_count?: unknown;
  belief?: unknown;
  conflict_k?: unknown;
  first_seen_at?: unknown;
  last_updated_at?: unknown;
  created_at?: unknown;
  trigger_outlet?: unknown;
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function normalizeStatus(
  raw: unknown,
  outlets: number
): 'wire' | 'developing' | 'corroborated' {
  if (raw === 'corroborated' || raw === 'developing' || raw === 'wire') {
    return raw;
  }
  if (outlets >= 3) return 'corroborated';
  if (outlets >= 2) return 'developing';
  return 'wire';
}

function promotionTagForEvent(eventType: string | null): string {
  switch (eventType) {
    case 'corroborated':
      return 'Corroborated';
    case 'developing':
      return 'Confirmed';
    case 'primary_added':
      return 'Primary';
    case 'dispute_detected':
      return 'Disputed';
    case 'correction':
      return 'Revised';
    default:
      return 'Live';
  }
}

function parseStreamStory(
  rawData: string,
  fallbackBySlug: Map<string, StoryDetail>
): TickerStory | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const data = parsed as RawStreamPayload;
  const slug = asNonEmptyString(data.story_slug) ?? asNonEmptyString(data.slug);
  if (!slug) return null;

  const existing = fallbackBySlug.get(slug);
  const title =
    asNonEmptyString(data.story_title) ??
    asNonEmptyString(data.title) ??
    existing?.title ??
    null;
  if (!title) return null;

  const eventType = asNonEmptyString(data.event_type);
  const rawOutlets = asFiniteNumber(data.independent_count);
  const statusHint = asNonEmptyString(data.to_status) ?? asNonEmptyString(data.status);
  const inferredOutlets =
    rawOutlets !== null && rawOutlets >= 1
      ? Math.trunc(rawOutlets)
      : existing?.independent_count ??
        (statusHint === 'corroborated' ? 3 : statusHint === 'developing' ? 2 : 2);

  const originalRaw = asFiniteNumber(data.original_reporting_count);
  const originalCount =
    originalRaw !== null && originalRaw >= 0
      ? Math.trunc(originalRaw)
      : existing?.original_reporting_count;

  const nowIso = new Date().toISOString();
  const updatedIso =
    asNonEmptyString(data.created_at) ??
    asNonEmptyString(data.last_updated_at) ??
    asNonEmptyString(data.first_seen_at) ??
    existing?.last_updated_at ??
    nowIso;
  const firstSeenIso =
    asNonEmptyString(data.first_seen_at) ?? existing?.first_seen_at ?? updatedIso;

  const rawId = asFiniteNumber(data.id);
  const conflictK = asFiniteNumber(data.conflict_k);
  const belief = asFiniteNumber(data.belief);
  const triggerOutlet = asNonEmptyString(data.trigger_outlet);

  const mergedSources = existing?.sources ? [...existing.sources] : [];
  if (triggerOutlet && !mergedSources.includes(triggerOutlet)) {
    mergedSources.push(triggerOutlet);
  }

  const epistemic =
    conflictK !== null || belief !== null
      ? {
          belief: belief ?? existing?.epistemic?.belief ?? 0,
          disbelief: existing?.epistemic?.disbelief ?? 0,
          uncertainty: existing?.epistemic?.uncertainty ?? 0,
          conflict_k: conflictK ?? existing?.epistemic?.conflict_k ?? 0,
          effective_origins:
            existing?.epistemic?.effective_origins ?? inferredOutlets,
          projected_probability:
            existing?.epistemic?.projected_probability ?? belief ?? 0.5,
          label: existing?.epistemic?.label ?? '',
        }
      : existing?.epistemic ?? null;

  return {
    id: rawId !== null ? Math.trunc(rawId) : existing?.id ?? 0,
    title,
    slug,
    summary: existing?.summary ?? '',
    first_seen_at: firstSeenIso,
    last_updated_at: updatedIso,
    source_count: Math.max(existing?.source_count ?? inferredOutlets, inferredOutlets),
    independent_count: inferredOutlets,
    original_reporting_count: originalCount,
    velocity_score: existing?.velocity_score ?? 0,
    status: normalizeStatus(statusHint, inferredOutlets),
    image_url: existing?.image_url ?? null,
    image_credit: existing?.image_credit ?? null,
    image_candidates: existing?.image_candidates,
    categories: existing?.categories ?? [],
    sources: mergedSources,
    framing_preview: existing?.framing_preview,
    recent_outlets: existing?.recent_outlets ?? null,
    video_outlets: existing?.video_outlets,
    storyline_slug: existing?.storyline_slug,
    storyline_title: existing?.storyline_title,
    epistemic,
    proof_hash: existing?.proof_hash ?? null,
    isLivePromotion: true,
    promotionLabel: promotionTagForEvent(eventType),
  };
}

export default function LiveTicker({ stories }: { stories: StoryDetail[] }) {
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const [liveItems, setLiveItems] = useState<TickerStory[]>([]);
  const [streamConnected, setStreamConnected] = useState(false);

  const storiesBySlugRef = useRef<Map<string, StoryDetail>>(new Map());
  useEffect(() => {
    const map = new Map<string, StoryDetail>();
    for (const s of stories) {
      if (s.slug && !map.has(s.slug)) {
        map.set(s.slug, s);
      }
    }
    storiesBySlugRef.current = map;
  }, [stories]);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const t = setTimeout(tick, 0);
    const id = setInterval(tick, 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(id);
    };
  }, []);

  // Resilient live SSE subscription with visibilitychange pause/resume so
  // background tabs never hold Koyeb SSE slots, falling back silently to ISR.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return;
    }
    if (!BROWSER_API_URL) return;

    const streamUrl = `${BROWSER_API_URL}/api/v1/stream?min_sources=2`;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let disposed = false;

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeStream = () => {
      clearReconnectTimer();
      if (source) {
        source.close();
        source = null;
      }
    };

    const handlePromotion = (event: MessageEvent<string>) => {
      if (disposed || typeof event.data !== 'string') return;
      const incoming = parseStreamStory(event.data, storiesBySlugRef.current);
      if (!incoming) return;

      setLiveItems((prev) => {
        const prior = prev.find((item) => item.slug === incoming.slug);
        const merged: TickerStory = prior
          ? {
              ...prior,
              ...incoming,
              independent_count: Math.max(
                prior.independent_count,
                incoming.independent_count
              ),
              first_seen_at: prior.first_seen_at || incoming.first_seen_at,
            }
          : incoming;
        const rest = prev.filter((item) => item.slug !== incoming.slug);
        return [merged, ...rest].slice(0, MAX_TICKER_ITEMS);
      });
    };

    const connect = () => {
      if (disposed || document.hidden || navigator.onLine === false) return;
      closeStream();

      let es: EventSource;
      try {
        es = new EventSource(streamUrl);
      } catch {
        setStreamConnected(false);
        return;
      }
      source = es;

      const markConnected = () => {
        if (disposed || source !== es) return;
        failures = 0;
        setStreamConnected(true);
      };

      const scheduleReconnect = (delayMs: number) => {
        clearReconnectTimer();
        if (disposed || document.hidden || navigator.onLine === false) return;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delayMs);
      };

      es.addEventListener('open', markConnected);
      es.addEventListener('connected', markConnected);
      es.addEventListener('status_event', (e) => {
        markConnected();
        handlePromotion(e as MessageEvent<string>);
      });
      es.addEventListener('new_story', (e) => {
        markConnected();
        handlePromotion(e as MessageEvent<string>);
      });
      es.addEventListener('reconnect', () => {
        if (disposed || source !== es) return;
        // Normal server lifetime rotation — reconnect calmly without error churn.
        closeStream();
        failures = 0;
        scheduleReconnect(1_500 + Math.round(Math.random() * 1_000));
      });
      es.addEventListener('error', () => {
        if (disposed || source !== es) return;
        closeStream();
        setStreamConnected(false);
        failures += 1;
        if (failures > MAX_RECONNECT_ATTEMPTS) {
          // Stay silently in static ISR mode until visibility or network returns.
          return;
        }
        const backoff = Math.min(
          MAX_BACKOFF_MS,
          BASE_BACKOFF_MS * Math.pow(2, failures - 1)
        );
        const jitter = Math.round(Math.random() * 1_200);
        scheduleReconnect(backoff + jitter);
      });
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        closeStream();
        setStreamConnected(false);
      } else {
        failures = 0;
        connect();
      }
    };

    const onOffline = () => {
      closeStream();
      setStreamConnected(false);
    };

    const onOnline = () => {
      if (!document.hidden) {
        failures = 0;
        connect();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    if (!document.hidden && navigator.onLine !== false) {
      connect();
    }

    return () => {
      disposed = true;
      closeStream();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  const seen = new Set<string>();
  const items: TickerStory[] = [];
  for (const s of [...liveItems, ...stories]) {
    if (!s.slug || seen.has(s.slug)) continue;
    seen.add(s.slug);
    items.push(s);
    if (items.length >= MAX_TICKER_ITEMS) break;
  }

  if (items.length < 3) return null;

  const confirmed = items.filter((s) => s.independent_count >= 2).length;
  const single = items.length - confirmed;

  // Rendered twice back to back; the marquee translates by exactly one copy's
  // width (-50%) so the loop is seamless. The second copy is hidden from
  // assistive tech and from the tab order.
  const run = (copy: number) =>
    items.map((story) => {
      const moved = new Date(story.last_updated_at).getTime();
      const fresh =
        now !== null && now - new Date(story.first_seen_at).getTime() < FRESH_MS;
      const gaining = (story.recent_outlets ?? 0) > 0;
      const disputed =
        typeof story.epistemic?.conflict_k === 'number' &&
        story.epistemic.conflict_k >= CONFLICT_DISPUTE_THRESHOLD;

      return (
        <li
          key={`${copy}-${story.slug}`}
          aria-hidden={copy === 1 ? true : undefined}
          className="wire-item flex shrink-0 items-center gap-2.5 border-r border-[var(--border)] px-4 transition-opacity duration-300 ease-[var(--ease-out)]"
        >
          <CorroborationMeter
            outlets={story.independent_count}
            size="sm"
            showLabel={false}
            className="!gap-1.5"
          />
          <Link
            href={`/story/${story.slug}`}
            tabIndex={copy === 0 ? undefined : -1}
            data-cursor="read"
            className="max-w-[30rem] truncate whitespace-nowrap text-[13px] font-medium text-[var(--foreground)] transition-colors duration-200 ease-[var(--ease-out)] hover:text-[var(--accent)] focus-visible:text-[var(--accent)]"
          >
            {story.title}
          </Link>
          {disputed && (
            <span className="font-data border-l-[1.5px] border-[var(--wire-red)] pl-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--wire-red)]">
              Disputed
            </span>
          )}
          {!disputed && story.isLivePromotion && (
            <span className="font-data text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--verified-teal)]">
              {story.promotionLabel ?? 'Live'}
            </span>
          )}
          {!disputed && !story.isLivePromotion && gaining && (
            <span
              className="font-data rounded-[4px] bg-[var(--accent)]/10 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--accent)]"
              title={`${story.recent_outlets} newsrooms joined recently`}
            >
              +{story.recent_outlets}
            </span>
          )}
          {!disputed && !story.isLivePromotion && fresh && !gaining && (
            <span className="font-data text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--verified-teal)]">
              New
            </span>
          )}
          {now !== null && Number.isFinite(moved) && (
            <span className="font-data whitespace-nowrap text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
              {ago(now - moved)}
            </span>
          )}
        </li>
      );
    });

  return (
    <section
      aria-label="Latest on the wire"
      className="wire-strip relative mb-4 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]/90 sm:mb-5"
    >
      <div className="flex items-stretch">
        {/* The desk */}
        <div className="flex shrink-0 items-center gap-3 border-r border-[var(--border)] px-3.5 py-2 sm:px-4">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-[17px] leading-none text-[var(--foreground)] sm:text-[18px]">
              The wire
            </span>
            {streamConnected && (
              <span
                className="font-data inline-flex items-center gap-1.5 text-[10px] font-medium tracking-[0.04em] text-[var(--verified-teal)]"
                title="Connected to live corroboration stream"
              >
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--verified-teal)]"
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">Live stream</span>
              </span>
            )}
            <span
              className="font-data hidden text-[10.5px] tabular-nums text-[var(--foreground-subtle)] sm:inline"
              suppressHydrationWarning
            >
              {now !== null
                ? new Date(now).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : ''}
            </span>
          </div>
          <p className="font-data hidden whitespace-nowrap border-l border-[var(--border)] pl-3 text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)] md:block">
            <span className="font-semibold text-[var(--verified-teal)]">
              {confirmed} confirmed
            </span>
            <span aria-hidden="true"> · </span>
            {single} single
          </p>
        </div>

        {/* The strip */}
        <div className="ticker-mask pb-scrollbar min-w-0 flex-1 overflow-x-auto motion-safe:overflow-hidden">
          <ul
            className="wire-list animate-marquee flex h-full w-max items-center px-5 py-2.5"
            style={{
              animationDuration: `${items.length * SECONDS_PER_ITEM}s`,
              ...(paused ? { animationPlayState: 'paused' } : {}),
            }}
          >
            {run(0)}
            {run(1)}
          </ul>
        </div>

        {/* Control */}
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          aria-label={paused ? 'Resume the wire' : 'Pause the wire'}
          className="hidden min-w-10 shrink-0 cursor-pointer items-center justify-center border-l border-[var(--border)] px-3 text-[var(--foreground-muted)] transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[var(--surface)] hover:text-[var(--foreground)] active:scale-[0.95] motion-safe:flex"
        >
          {paused ? (
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z" />
            </svg>
          ) : (
            <svg
              width="11"
              height="11"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <rect x="5" y="4" width="4.5" height="16" rx="1" />
              <rect x="14.5" y="4" width="4.5" height="16" rx="1" />
            </svg>
          )}
        </button>
      </div>
    </section>
  );
}

/** Compact age: "4m", "3h", "2d". */
function ago(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}
