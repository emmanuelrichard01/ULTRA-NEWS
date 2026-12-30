"use client";

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInView } from 'react-intersection-observer';

import { ArrowRight } from '@/components/icons';
import { BROWSER_API_URL } from '@/lib/api';
import type { PaginatedResponse, SourceInfo, StoryDetail } from '@/lib/types';
import {
  GLOBE_REGIONS,
  buildGlobePayload,
  fallbackPayload,
  isDaylightAt,
  type GlobeDesk,
  type GlobePayload,
  type RegionId,
} from '@/lib/wireGlobe/data';
import {
  registerWireGlobe,
  type DeskHoverDetail,
  type GlobeStateDetail,
  type WireGlobeElement,
} from '@/lib/wireGlobe/element';

/** How long each corroborated story holds the globe before the next one. */
const STORY_DWELL_MS = 8000;
/** Quiet period after the reader touches the globe before autoplay resumes. */
const INTERACTION_HOLD_MS = 9000;

async function getJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function loadPayload(signal: AbortSignal): Promise<GlobePayload | null> {
  const [sources, momentum, significant] = await Promise.all([
    getJson<SourceInfo[]>(`${BROWSER_API_URL}/api/v1/sources`, signal),
    getJson<PaginatedResponse<StoryDetail>>(
      `${BROWSER_API_URL}/api/v1/stories?min_sources=2&sort=momentum&limit=40`,
      signal,
    ),
    getJson<PaginatedResponse<StoryDetail>>(
      `${BROWSER_API_URL}/api/v1/stories?min_sources=3&sort=significance&limit=30`,
      signal,
    ),
  ]);
  if (!sources?.length) return null;
  return buildGlobePayload(sources, [...(momentum?.items ?? []), ...(significant?.items ?? [])]);
}

function localClock(tz: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(now);
  } catch {
    return '';
  }
}

function joinNatural(items: string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Wall clock that ticks on the minute. Null until mounted, so the statically
 *  rendered footer never disagrees with the client about the time. */
function useMinuteClock(): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(new Date());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(q.matches);
    sync();
    q.addEventListener('change', sync);
    return () => q.removeEventListener('change', sync);
  }, []);
  return reduced;
}

/**
 * FooterWireGlobe: the Wire Observatory.
 *
 * Shows a live ASCII Earth lit by the real sun, with every monitored newsroom
 * city on it. It replays today's corroborated stories as routes from the desk
 * that reported first to the desks that followed. Readers can drag, zoom,
 * hover a city for its newsrooms and local time, or step through the stories.
 */
export default function FooterWireGlobe() {
  const hostRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<WireGlobeElement | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { ref: inViewRef, inView } = useInView({ rootMargin: '320px 0px' });
  const [payload, setPayload] = useState<GlobePayload>(() => fallbackPayload());
  const [live, setLive] = useState(false);
  const [activeStory, setActiveStory] = useState<number | null>(null);
  const [activeRegion, setActiveRegion] = useState<RegionId>('global');
  const [hoverDesk, setHoverDesk] = useState<GlobeDesk | null>(null);
  const [paused, setPaused] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  const [interactionHold, setInteractionHold] = useState(false);
  const [dragging, setDragging] = useState(false);
  const reducedMotion = usePrefersReducedMotion();
  const now = useMinuteClock();

  // Mount the custom element once.
  useEffect(() => {
    registerWireGlobe();
    const host = hostRef.current;
    if (!host) return;
    const el = document.createElement('ultra-wire-globe') as WireGlobeElement;
    el.style.cssText = 'display:block;width:100%;height:100%';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-roledescription', 'interactive globe');
    el.setAttribute('aria-describedby', 'wire-globe-help');
    host.replaceChildren(el);
    globeRef.current = el;
    return () => {
      globeRef.current = null;
      host.replaceChildren();
    };
  }, []);

  // Fetch live desks and routes the first time the footer nears the viewport.
  const fetched = useRef(false);
  useEffect(() => {
    if (!inView || fetched.current) return;
    fetched.current = true;
    const controller = new AbortController();
    loadPayload(controller.signal).then((next) => {
      if (!next) return;
      setPayload(next);
      setLive(true);
      setActiveStory(next.stories.length ? 0 : null);
    });
    return () => controller.abort();
  }, [inView]);

  useEffect(() => {
    globeRef.current?.setData(payload.desks, payload.stories);
  }, [payload]);

  useEffect(() => {
    globeRef.current?.setActiveStory(activeStory, true);
  }, [activeStory]);

  useEffect(() => {
    const el = globeRef.current;
    if (!el) return;
    if (paused) el.setAttribute('paused', 'true');
    else el.removeAttribute('paused');
  }, [paused]);

  const storyCount = payload.stories.length;
  const stepStory = useCallback(
    (dir: 1 | -1) => {
      if (!storyCount) return;
      setActiveStory((prev) => {
        const base = prev ?? (dir === 1 ? -1 : 0);
        return (base + dir + storyCount) % storyCount;
      });
    },
    [storyCount],
  );

  const holdAutoplay = useCallback(() => {
    setInteractionHold(true);
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setInteractionHold(false), INTERACTION_HOLD_MS);
  }, []);
  useEffect(() => () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
  }, []);

  // Wire element events into React.
  useEffect(() => {
    const el = globeRef.current;
    if (!el) return;
    const onHover = (e: Event) => {
      const { desk, x, y } = (e as CustomEvent<DeskHoverDetail>).detail;
      setHoverDesk((prev) => (prev?.id === desk?.id ? prev : desk));
      const card = cardRef.current;
      const stage = stageRef.current;
      if (!card || !stage || !desk) return;
      const cardW = card.offsetWidth || 220;
      const cardH = card.offsetHeight || 96;
      const maxX = stage.clientWidth - cardW - 4;
      let left = x + 16;
      if (left > maxX) left = x - cardW - 16;
      const top = Math.max(4, Math.min(stage.clientHeight - cardH - 4, y - cardH / 2));
      card.style.transform = `translate3d(${Math.max(4, left).toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
    };
    const onState = (e: Event) => setDragging((e as CustomEvent<GlobeStateDetail>).detail.dragging);
    const onSelect = (e: Event) => {
      const desk = (e as CustomEvent<GlobeDesk>).detail;
      setActiveRegion(desk.region);
      holdAutoplay();
      // Jump to a story this desk took part in, if there is one.
      const idx = payload.stories.findIndex((s) => s.deskIds.includes(desk.id));
      if (idx >= 0) {
        setActiveStory(idx);
      }
    };
    const onNext = () => {
      holdAutoplay();
      stepStory(1);
    };
    el.addEventListener('desk-hover', onHover);
    el.addEventListener('globe-state', onState);
    el.addEventListener('desk-select', onSelect);
    el.addEventListener('globe-interact', holdAutoplay);
    el.addEventListener('globe-next', onNext);
    return () => {
      el.removeEventListener('desk-hover', onHover);
      el.removeEventListener('globe-state', onState);
      el.removeEventListener('desk-select', onSelect);
      el.removeEventListener('globe-interact', holdAutoplay);
      el.removeEventListener('globe-next', onNext);
    };
  }, [payload.stories, holdAutoplay, stepStory]);

  const handleRegion = useCallback(
    (id: RegionId) => {
      setActiveRegion(id);
      holdAutoplay();
      globeRef.current?.focusRegion(id);
    },
    [holdAutoplay],
  );

  const deskById = useMemo(() => new Map(payload.desks.map((d) => [d.id, d])), [payload.desks]);
  const story = activeStory !== null ? payload.stories[activeStory] : null;
  const storyCities = story
    ? story.deskIds.map((id) => deskById.get(id)?.city).filter((c): c is string => Boolean(c))
    : [];

  const nightRegions = GLOBE_REGIONS.filter(
    (r) => now !== null && r.id !== 'global' && !isDaylightAt(r.lat, r.lon, now),
  ).map((r) => r.label);
  const utc = now
    ? `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`
    : null;

  const autoplay = storyCount > 1 && !reducedMotion && !paused;
  const holding = pointerInside || interactionHold || !inView;
  const region = GLOBE_REGIONS.find((r) => r.id === activeRegion) ?? GLOBE_REGIONS[0];
  const briefingHref = region.briefingRegion === 'global' ? '/briefing' : `/briefing/${region.briefingRegion}`;

  const globeLabel = `Globe of ${payload.newsrooms} monitored newsrooms${utc ? `, lit by the sun as of ${utc} UTC` : ''}${
    story
      ? `. Showing how “${story.title}” spread from ${storyCities[0]} to ${joinNatural(storyCities.slice(1))}.`
      : '.'
  }`;
  useEffect(() => {
    globeRef.current?.setAttribute('aria-label', globeLabel);
  }, [globeLabel]);

  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      inViewRef(node);
    },
    [inViewRef],
  );

  return (
    <div ref={setRefs} className="w-full min-w-0">
      <div className="flex items-baseline justify-between gap-3 pb-1">
        <p className="min-w-0 truncate text-[12.5px] text-[#f4f5f7]/62">
          <span className="text-[#f4f5f7]/90 tabular-nums">{payload.newsrooms}</span> newsrooms in{' '}
          <span className="text-[#f4f5f7]/90 tabular-nums">{payload.countries}</span> countries
          {!live && <span className="sr-only"> (cached snapshot)</span>}
        </p>
        <div className="flex shrink-0 items-center gap-3">
          <p className="font-data text-[11px] tabular-nums text-[#f4f5f7]/50">
            {now && <time dateTime={now.toISOString()}>{utc} UTC</time>}
            {nightRegions.length > 0 && (
              <span className="hidden md:inline"> · night over {joinNatural(nightRegions)}</span>
            )}
          </p>
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-pressed={paused}
            aria-label={paused ? 'Resume globe motion' : 'Pause globe motion'}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/12 text-[#f4f5f7]/70 transition-[border-color,color] duration-150 hover:border-white/30 hover:text-[#f4f5f7]"
          >
            {paused ? (
              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            ) : (
              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            )}
          </button>
        </div>
      </div>

      <div
        ref={stageRef}
        className="relative h-[300px] w-full sm:h-[360px] lg:h-[380px]"
        onPointerEnter={() => setPointerInside(true)}
        onPointerLeave={() => setPointerInside(false)}
        data-cursor="inspect"
        data-cursor-interactive="true"
        data-cursor-label={dragging ? 'Orbiting' : hoverDesk ? hoverDesk.city : 'Drag to rotate'}
      >
        <div ref={hostRef} className="h-full w-full" />
        <p id="wire-globe-help" className="sr-only">
          Drag to rotate. Arrow keys rotate, plus and minus zoom, zero resets, Enter shows the next story.
          Double-click a point to zoom in.
        </p>

        <div
          ref={cardRef}
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 top-0 w-[232px] rounded-xl border border-white/10 bg-[#16171a]/95 px-3.5 py-3 transition-opacity duration-150 ease-[var(--ease-out)] ${
            hoverDesk ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {hoverDesk && (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <p className="truncate text-[13.5px] font-medium text-[#f4f5f7]">{hoverDesk.city}</p>
                <p className="font-data shrink-0 text-[11px] tabular-nums text-[#f4f5f7]/60">
                  {now && localClock(hoverDesk.tz, now)}{' '}
                  {now && (isDaylightAt(hoverDesk.lat, hoverDesk.lon, now) ? 'day' : 'night')}
                </p>
              </div>
              <p className="mt-0.5 truncate text-[12px] text-[#f4f5f7]/55">
                {joinNatural(hoverDesk.countries)}
              </p>
              <p className="mt-2 text-[12px] leading-snug text-[#f4f5f7]/80">
                {hoverDesk.newsrooms} {hoverDesk.newsrooms === 1 ? 'newsroom' : 'newsrooms'}
                {hoverDesk.outlets.length > 0 && (
                  <span className="text-[#f4f5f7]/55">
                    {' · '}
                    {hoverDesk.outlets.slice(0, 3).join(', ')}
                    {hoverDesk.outlets.length > 3 ? ` +${hoverDesk.outlets.length - 3}` : ''}
                  </span>
                )}
              </p>
              {hoverDesk.unhealthy > 0 && (
                <p className="mt-1.5 text-[11.5px] text-[var(--signal-amber)]">
                  {hoverDesk.unhealthy} {hoverDesk.unhealthy === 1 ? 'feed' : 'feeds'} delayed
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Story replay: which desks carried which story, in order. */}
      <div className="flex min-h-[64px] items-start gap-3 border-t border-white/10 pt-3">
        {storyCount > 0 && story ? (
          <>
            <div className="flex shrink-0 items-center gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  holdAutoplay();
                  stepStory(-1);
                }}
                aria-label="Previous story"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[#f4f5f7]/60 transition-colors duration-150 hover:bg-white/[0.06] hover:text-[#f4f5f7]"
              >
                <ArrowRight size={13} className="rotate-180" />
              </button>
              <button
                type="button"
                onClick={() => {
                  holdAutoplay();
                  stepStory(1);
                }}
                aria-label="Next story"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[#f4f5f7]/60 transition-colors duration-150 hover:bg-white/[0.06] hover:text-[#f4f5f7]"
              >
                <ArrowRight size={13} />
              </button>
            </div>
            <div className="min-w-0 flex-1" key={story.slug}>
              <Link
                href={`/story/${story.slug}`}
                data-cursor="read"
                className="wire-globe-caption line-clamp-2 text-[14px] font-medium leading-snug text-[#f4f5f7]/92 transition-colors duration-150 hover:text-white"
              >
                {story.title}
              </Link>
              <p className="wire-globe-caption mt-1 truncate text-[12px] text-[#f4f5f7]/55">
                <span className="text-[var(--signal-amber)]">{storyCities[0]}</span> first, then{' '}
                {joinNatural(storyCities.slice(1))}
                <span className="text-[#f4f5f7]/40"> · {story.independent} independent outlets</span>
              </p>
            </div>
            <span className="font-data shrink-0 pt-1 text-[11px] tabular-nums text-[#f4f5f7]/40">
              {(activeStory ?? 0) + 1}/{storyCount}
            </span>
          </>
        ) : (
          <p className="pt-0.5 text-[12.5px] leading-relaxed text-[#f4f5f7]/55">
            Drag the globe, double-click to zoom, or hover a city to see its newsrooms and local time.
          </p>
        )}
      </div>

      {/* Dwell timer. Its animationend advances the replay, so pausing it pauses autoplay. */}
      <div className="mt-2.5 h-px w-full overflow-hidden bg-white/[0.08]" aria-hidden="true">
        {autoplay && story && (
          <div
            key={`${story.slug}-${activeStory}`}
            className="wire-globe-dwell h-full w-full origin-left bg-[#f4f5f7]/45"
            style={{
              animationDuration: `${STORY_DWELL_MS}ms`,
              animationPlayState: holding ? 'paused' : 'running',
            }}
            onAnimationEnd={() => stepStory(1)}
          />
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div role="group" aria-label="Focus globe on region" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {GLOBE_REGIONS.map((r) => {
            const selected = activeRegion === r.id;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => handleRegion(r.id)}
                aria-pressed={selected}
                className={`relative shrink-0 cursor-pointer pb-1 text-[12px] transition-colors duration-150 ${
                  selected
                    ? 'font-medium text-[#f4f5f7] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#f4f5f7]'
                    : 'text-[#f4f5f7]/55 hover:text-[#f4f5f7]/88'
                }`}
              >
                {r.label}
              </button>
            );
          })}
        </div>
        <Link
          href={briefingHref}
          data-cursor="read"
          className="group inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-[#f4f5f7]/82 transition-colors hover:text-[#f4f5f7]"
        >
          <span>{region.label} briefing</span>
          <ArrowRight size={12} className="nudge-arrow" />
        </Link>
      </div>
    </div>
  );
}
