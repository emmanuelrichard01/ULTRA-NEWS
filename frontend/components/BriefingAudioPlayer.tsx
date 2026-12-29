"use client";

import * as React from "react";
import { useGlassPointer } from "@/components/LiquidGlass";
import ListenButton from "@/components/story/ListenButton";
import { BROWSER_API_URL } from "@/lib/api";
import type { BriefingAudio, BriefingAudioChapter } from "@/lib/types";

/**
 * Chapter-aware Liquid Glass Broadcast Audio Player for `/briefing`.
 *
 * Replaces flat browser `speechSynthesis` with a pre-generated, -16 LUFS
 * broadcast MP3 served from Cloudflare R2 with HTTP 206 byte-range seeking,
 * sample-accurate story chapter markers, playback speed (`1x`–`2x` with pitch
 * preservation), OS MediaSession integration, and live highlighting of the
 * active story card `#b-<n>`.
 *
 * Degrades transparently to `<ListenButton>` (Web Speech) if no audio artifact
 * is attached yet or if media playback fails.
 */

const SPEEDS = [1, 1.25, 1.5, 2] as const;
const PODCAST_FEED_URL = `${BROWSER_API_URL.replace(/\/+$/, "")}/api/v1/feeds/briefing-audio.xml`;

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const whole = Math.floor(sec);
  const mins = Math.floor(whole / 60);
  const rem = whole % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function findActiveChapter(
  chapters: BriefingAudioChapter[],
  currentTime: number
): BriefingAudioChapter | null {
  if (!chapters.length) return null;
  for (let i = chapters.length - 1; i >= 0; i--) {
    if (currentTime + 0.15 >= chapters[i].start_sec) {
      return chapters[i];
    }
  }
  return chapters[0];
}

function formatVoiceBadge(audio: BriefingAudio): string {
  const providerLabel =
    audio.provider === "gemini"
      ? "Studio AI"
      : audio.provider === "kokoro"
      ? "Kokoro Neural"
      : "Studio";
  const cleanVoice = (audio.voice || "")
    .replace(/^(af|am|bf|bm)_/, "")
    .replace(/^./, (c) => c.toUpperCase());
  const base = cleanVoice ? `${providerLabel} · ${cleanVoice}` : providerLabel;
  return audio.is_previous_edition ? `${base} · Prior edition` : base;
}

interface BriefingAudioContextValue {
  audio: BriefingAudio | null;
  fallbackText: string;
  audioFailed: boolean;
  isPlaying: boolean;
  isOpen: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  activeChapter: BriefingAudioChapter | null;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  jumpToStory: (storyNumber: number) => void;
  skipBy: (delta: number) => void;
  stepChapter: (direction: -1 | 1) => void;
  cycleSpeed: () => void;
  dismiss: () => void;
}

const BriefingAudioContext = React.createContext<BriefingAudioContextValue | null>(null);

export function useBriefingAudio() {
  return React.useContext(BriefingAudioContext);
}

export function BriefingAudioProvider({
  initialAudio,
  fallbackText,
  children,
}: {
  initialAudio: BriefingAudio | null;
  fallbackText: string;
  children: React.ReactNode;
}) {
  const [audio, setAudio] = React.useState<BriefingAudio | null>(initialAudio);
  const [audioFailed, setAudioFailed] = React.useState(false);
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [isOpen, setIsOpen] = React.useState(false);
  const [isLoading, setIsLoading] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(initialAudio?.duration_sec ?? 0);
  const [speedIndex, setSpeedIndex] = React.useState(0);

  const audioElRef = React.useRef<HTMLAudioElement | null>(null);
  const speed = SPEEDS[speedIndex];
  const chapters = React.useMemo(() => audio?.chapters ?? [], [audio?.chapters]);
  const activeChapter = React.useMemo(
    () => (isOpen ? findActiveChapter(chapters, currentTime) : null),
    [chapters, currentTime, isOpen]
  );

  // If ISR HTML arrived right before the pipeline uploaded fresh MP3 audio,
  // check the live briefing API once on mount to pick it up seamlessly.
  React.useEffect(() => {
    if (initialAudio?.url) return;
    let canceled = false;
    fetch(`${BROWSER_API_URL.replace(/\/+$/, "")}/api/v1/briefing`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!canceled && data?.audio?.url) {
          setAudio(data.audio);
          setDuration(data.audio.duration_sec ?? 0);
        }
      })
      .catch(() => {
        // Silent — Web Speech fallback stays available.
      });
    return () => {
      canceled = true;
    };
  }, [initialAudio?.url]);

  // Highlight the currently narrated story row `#b-<n>` on the page.
  React.useEffect(() => {
    const activeN = isOpen && isPlaying && activeChapter && activeChapter.n > 0 ? activeChapter.n : null;
    const prev = document.querySelectorAll<HTMLElement>('[data-audio-active="true"]');
    prev.forEach((el) => el.removeAttribute("data-audio-active"));
    if (activeN !== null) {
      const target = document.getElementById(`b-${activeN}`);
      target?.setAttribute("data-audio-active", "true");
    }
    return () => {
      document
        .querySelectorAll<HTMLElement>('[data-audio-active="true"]')
        .forEach((el) => el.removeAttribute("data-audio-active"));
    };
  }, [activeChapter, isOpen, isPlaying]);

  const applySpeed = React.useCallback((el: HTMLAudioElement, rate: number) => {
    el.playbackRate = rate;
    // Preserve natural vocal timbre across 1.25x–2x playback speeds.
    const withPitch = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    if ("preservesPitch" in withPitch) withPitch.preservesPitch = true;
    if ("webkitPreservesPitch" in withPitch) withPitch.webkitPreservesPitch = true;
  }, []);

  const ensurePlay = React.useCallback(async () => {
    const el = audioElRef.current;
    if (!el || !audio?.url) return;
    setIsOpen(true);
    setIsLoading(true);
    applySpeed(el, speed);
    try {
      await el.play();
      setIsPlaying(true);
    } catch {
      setIsPlaying(false);
    } finally {
      setIsLoading(false);
    }
  }, [applySpeed, audio?.url, speed]);

  const togglePlay = React.useCallback(() => {
    const el = audioElRef.current;
    if (!el || !audio?.url) return;
    if (el.paused) {
      void ensurePlay();
    } else {
      el.pause();
      setIsPlaying(false);
    }
  }, [audio?.url, ensurePlay]);

  const seekTo = React.useCallback(
    (seconds: number) => {
      const el = audioElRef.current;
      if (!el) return;
      const cap = duration || el.duration || 0;
      const clamped = Math.max(0, cap > 0 ? Math.min(seconds, cap) : seconds);
      el.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [duration]
  );

  const jumpToStory = React.useCallback(
    (storyNumber: number) => {
      const ch = chapters.find((c) => c.n === storyNumber);
      if (!ch || !audioElRef.current) return;
      setIsOpen(true);
      seekTo(ch.start_sec);
      if (audioElRef.current.paused) {
        void ensurePlay();
      }
    },
    [chapters, ensurePlay, seekTo]
  );

  const skipBy = React.useCallback(
    (delta: number) => {
      const el = audioElRef.current;
      if (!el) return;
      seekTo(el.currentTime + delta);
    },
    [seekTo]
  );

  const stepChapter = React.useCallback(
    (direction: -1 | 1) => {
      if (!chapters.length || !audioElRef.current) return;
      const current = findActiveChapter(chapters, audioElRef.current.currentTime);
      const idx = current ? chapters.findIndex((c) => c.n === current.n) : 0;
      if (direction === -1 && current && audioElRef.current.currentTime - current.start_sec > 3) {
        seekTo(current.start_sec);
        return;
      }
      const nextIdx = Math.max(0, Math.min(chapters.length - 1, idx + direction));
      seekTo(chapters[nextIdx].start_sec);
    },
    [chapters, seekTo]
  );

  const cycleSpeed = React.useCallback(() => {
    const nextIdx = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(nextIdx);
    if (audioElRef.current) {
      applySpeed(audioElRef.current, SPEEDS[nextIdx]);
    }
  }, [applySpeed, speedIndex]);

  const dismiss = React.useCallback(() => {
    const el = audioElRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    setIsPlaying(false);
    setIsOpen(false);
    setCurrentTime(0);
  }, []);

  // OS lock-screen, AirPods, and keyboard Media Session controls.
  React.useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !isOpen || !audio) {
      return;
    }
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: activeChapter?.title || "The Briefing — Today, Confirmed",
        artist: "Ultra News Wire Room",
        album: "The Daily Briefing",
        artwork: [
          { src: "/briefing/opengraph-image", sizes: "1200x630", type: "image/png" },
        ],
      });
      ms.playbackState = isPlaying ? "playing" : "paused";
      ms.setActionHandler("play", () => void ensurePlay());
      ms.setActionHandler("pause", () => {
        audioElRef.current?.pause();
        setIsPlaying(false);
      });
      ms.setActionHandler("seekbackward", () => skipBy(-15));
      ms.setActionHandler("seekforward", () => skipBy(15));
      ms.setActionHandler("previoustrack", () => stepChapter(-1));
      ms.setActionHandler("nexttrack", () => stepChapter(1));
      ms.setActionHandler("seekto", (details) => {
        if (typeof details.seekTime === "number") seekTo(details.seekTime);
      });
    } catch {
      // Ignore partial browser MediaSession implementations.
    }
    return () => {
      try {
        ms.playbackState = "none";
      } catch {
        // Ignore cleanup errors.
      }
    };
  }, [activeChapter, audio, ensurePlay, isOpen, isPlaying, seekTo, skipBy, stepChapter]);

  const ctxValue: BriefingAudioContextValue = {
    audio,
    fallbackText,
    audioFailed,
    isPlaying,
    isOpen,
    isLoading,
    currentTime,
    duration,
    speed,
    activeChapter,
    togglePlay,
    seekTo,
    jumpToStory,
    skipBy,
    stepChapter,
    cycleSpeed,
    dismiss,
  };

  return (
    <BriefingAudioContext.Provider value={ctxValue}>
      {children}

      {audio?.url && !audioFailed && (
        <audio
          ref={audioElRef}
          src={audio.url}
          preload="metadata"
          crossOrigin="anonymous"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
            applySpeed(e.currentTarget, speed);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onWaiting={() => setIsLoading(true)}
          onCanPlay={() => setIsLoading(false)}
          onPlaying={() => {
            setIsLoading(false);
            setIsPlaying(true);
          }}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(0);
          }}
          onError={() => {
            setAudioFailed(true);
            setIsPlaying(false);
            setIsOpen(false);
          }}
        />
      )}

      {isOpen && audio?.url && !audioFailed && <FloatingBroadcastDock />}
    </BriefingAudioContext.Provider>
  );
}

/**
 * Masthead Listen Pill + Podcast RSS link.
 * Automatically renders the studio MP3 player when available, or degrades
 * gracefully to `<ListenButton>` (browser Web Speech) if absent.
 */
export function BriefingAudioTrigger() {
  const ctx = useBriefingAudio();
  const glassPointer = useGlassPointer<HTMLButtonElement>();
  const rssPointer = useGlassPointer<HTMLAnchorElement>();

  if (!ctx) return null;

  if (!ctx.audio?.url || ctx.audioFailed) {
    return (
      <ListenButton
        text={ctx.fallbackText}
        label="Listen to the briefing"
        context="brief"
        title="The Daily Briefing"
      />
    );
  }

  const totalLabel = ctx.duration > 0 ? formatTime(ctx.duration) : null;

  return (
    <span className="inline-flex flex-wrap items-center justify-center gap-2">
      <button
        type="button"
        onClick={ctx.togglePlay}
        aria-pressed={ctx.isPlaying}
        {...glassPointer}
        className="glass-control group inline-flex items-center gap-2.5 rounded-[var(--radius-pill)] px-4 py-2 text-[13px] font-medium text-[var(--foreground)]"
      >
        {ctx.isPlaying ? (
          <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className="w-[2.5px] origin-bottom rounded-full bg-[var(--accent)] motion-safe:animate-[eq_900ms_ease-in-out_infinite]"
                style={{ height: "100%", animationDelay: `${i * 150}ms` }}
              />
            ))}
          </span>
        ) : (
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="text-[var(--accent)] transition-transform duration-200 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-110"
            aria-hidden="true"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        )}
        <span>
          {ctx.isLoading
            ? "Loading audio…"
            : ctx.isPlaying
            ? "Pause briefing"
            : ctx.isOpen
            ? "Resume briefing"
            : "Listen to the briefing"}
        </span>
        {totalLabel && (
          <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
            {ctx.isOpen ? `${formatTime(ctx.currentTime)} / ${totalLabel}` : totalLabel}
          </span>
        )}
      </button>

      <a
        href={PODCAST_FEED_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="Subscribe to The Daily Briefing Podcast RSS"
        aria-label="Podcast RSS feed"
        {...rssPointer}
        className="glass-control inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] px-3 py-2 text-[12px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 11a9 9 0 0 1 9 9" />
          <path d="M4 4a16 16 0 0 1 16 16" />
          <circle cx="5" cy="19" r="1.5" fill="currentColor" />
        </svg>
        <span className="hidden sm:inline">Podcast RSS</span>
      </a>
    </span>
  );
}

/**
 * Per-story chapter jump button placed inside `#b-<n>` metadata row.
 * Renders only when synthesized chapter audio is available.
 */
export function BriefingChapterButton({ storyNumber }: { storyNumber: number }) {
  const ctx = useBriefingAudio();
  if (!ctx?.audio?.url || ctx.audioFailed) return null;

  const chapter = ctx.audio.chapters?.find((c) => c.n === storyNumber);
  if (!chapter) return null;

  const isThisPlaying = ctx.isPlaying && ctx.activeChapter?.n === storyNumber;

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isThisPlaying) {
          ctx.togglePlay();
        } else {
          ctx.jumpToStory(storyNumber);
        }
      }}
      aria-label={isThisPlaying ? "Pause this story chapter" : `Play audio from story ${storyNumber}`}
      className={`relative z-10 inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
        isThisPlaying
          ? "border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]"
          : "border-[var(--border)] bg-[var(--surface-elevated)]/80 text-[var(--foreground-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]"
      }`}
    >
      {isThisPlaying ? (
        <span className="flex h-2.5 items-end gap-[1.5px]" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="w-[2px] origin-bottom rounded-full bg-[var(--accent)] motion-safe:animate-[eq_900ms_ease-in-out_infinite]"
              style={{ height: "100%", animationDelay: `${i * 140}ms` }}
            />
          ))}
        </span>
      ) : (
        <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M8 5v14l11-7z" />
        </svg>
      )}
      <span className="font-data">{isThisPlaying ? "Now playing" : formatTime(chapter.start_sec)}</span>
    </button>
  );
}

/**
 * Floating Liquid Glass Broadcast Mini-Player Dock.
 * Anchored cleanly at bottom-center with chapter ticks, scrubbing, speed
 * toggle, and smooth scroll-to-story synchronization.
 */
function FloatingBroadcastDock() {
  const ctx = useBriefingAudio();
  const dockPointer = useGlassPointer<HTMLDivElement>();
  const trackRef = React.useRef<HTMLDivElement>(null);
  const [hoverInfo, setHoverInfo] = React.useState<{
    pct: number;
    time: number;
    title: string;
  } | null>(null);

  if (!ctx || !ctx.audio) return null;

  const {
    audio,
    isPlaying,
    isLoading,
    currentTime,
    duration,
    speed,
    activeChapter,
    togglePlay,
    seekTo,
    skipBy,
    stepChapter,
    cycleSpeed,
    dismiss,
  } = ctx;

  const total = duration > 0 ? duration : audio.duration_sec || 1;
  const pct = Math.min(100, Math.max(0, (currentTime / total) * 100));
  const remaining = Math.max(0, total - currentTime);
  const chapters = audio.chapters ?? [];

  const positionToSeconds = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * total;
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sec = positionToSeconds(e.clientX);
    const ch = findActiveChapter(chapters, sec);
    const ratio = Math.min(100, Math.max(0, (sec / total) * 100));
    setHoverInfo({
      pct: ratio,
      time: sec,
      title: ch?.title || "The Briefing",
    });
  };

  const scrollToActiveStory = () => {
    if (!activeChapter || activeChapter.n <= 0) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const el = document.getElementById(`b-${activeChapter.n}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const activeChapterIdx = activeChapter
    ? chapters.findIndex((c) => c.n === activeChapter.n)
    : -1;

  return (
    <div
      role="region"
      aria-label="Briefing audio player"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(env(safe-area-inset-bottom),0.85rem)] sm:px-6"
    >
      <div
        {...dockPointer}
        className="glass-dialog animate-sheet-up pointer-events-auto w-full max-w-2xl rounded-[22px] border border-[var(--glass-border-strong)] px-3.5 py-3 sm:px-5 sm:py-3.5"
      >
        {/* Top row: active chapter badge + clickable title + voice badge + close */}
        <div className="flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={scrollToActiveStory}
            className="group flex min-w-0 items-center gap-2 text-left"
          >
            <span className="font-data shrink-0 rounded-[6px] bg-[var(--accent)]/14 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">
              {activeChapter?.label || "Brief"}
            </span>
            <span className="truncate text-[13px] font-medium text-[var(--foreground)] group-hover:underline">
              {activeChapter?.title || "The Briefing — Today, Confirmed"}
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <span className="font-data hidden text-[10px] text-[var(--foreground-subtle)] sm:inline">
              {formatVoiceBadge(audio)}
            </span>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Close audio player"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--foreground-subtle)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Middle row: chapter-marked scrubber bar with hover preview + hairline timestamps */}
        <div className="relative mt-2">
          {hoverInfo && (
            <div
              className="pointer-events-none absolute -top-8 z-10 -translate-x-1/2 whitespace-nowrap rounded-[8px] border border-[var(--glass-border)] bg-[var(--inverse)] px-2 py-0.5 text-[11px] text-[var(--inverse-foreground)] shadow-md"
              style={{ left: `${Math.min(88, Math.max(12, hoverInfo.pct))}%` }}
            >
              <span className="font-data mr-1.5 opacity-75">{formatTime(hoverInfo.time)}</span>
              <span>{hoverInfo.title.slice(0, 38)}</span>
            </div>
          )}

          <div
            ref={trackRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek briefing audio"
            aria-valuemin={0}
            aria-valuemax={Math.round(total)}
            aria-valuenow={Math.round(currentTime)}
            onClick={(e) => seekTo(positionToSeconds(e.clientX))}
            onPointerMove={handleTrackPointerMove}
            onPointerLeave={() => setHoverInfo(null)}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") {
                e.preventDefault();
                skipBy(5);
              } else if (e.key === "ArrowLeft") {
                e.preventDefault();
                skipBy(-5);
              }
            }}
            className="group relative flex h-5 cursor-pointer items-center"
          >
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-strong)]/60">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)] transition-[width] duration-150"
                style={{ width: `${pct}%` }}
              />
              {/* Chapter boundary tick marks */}
              {chapters.slice(1).map((ch) => {
                const leftPct = Math.min(99, Math.max(1, (ch.start_sec / total) * 100));
                return (
                  <span
                    key={ch.n}
                    aria-hidden="true"
                    className="absolute inset-y-0 w-[2px] bg-[var(--background)]/85"
                    style={{ left: `${leftPct}%` }}
                  />
                );
              })}
            </div>
            {/* Playhead thumb */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-[var(--background)] bg-[var(--accent)] shadow-sm transition-transform duration-150 ease-[var(--ease-out)] [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-125"
              style={{ left: `${pct}%` }}
            />
          </div>

          <div className="font-data flex items-center justify-between text-[10px] tabular-nums text-[var(--foreground-subtle)]">
            <span>{formatTime(currentTime)}</span>
            <span>−{formatTime(remaining)}</span>
          </div>
        </div>

        {/* Bottom row: chapter progress left, centered transport controls, speed toggle right */}
        <div className="mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
          <div className="min-w-0 justify-self-start">
            {activeChapterIdx >= 0 && chapters.length > 1 && (
              <span
                aria-label={`Chapter ${activeChapterIdx + 1} of ${chapters.length}`}
                className="font-data whitespace-nowrap text-[11px] tabular-nums text-[var(--foreground-subtle)]"
              >
                {activeChapterIdx + 1} / {chapters.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-0.5 sm:gap-2">
            <button
              type="button"
              onClick={() => stepChapter(-1)}
              aria-label="Previous chapter"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" />
              </svg>
            </button>

            <button
              type="button"
              onClick={() => skipBy(-15)}
              aria-label="Rewind 15 seconds"
              className="font-data flex h-8 items-center justify-center whitespace-nowrap rounded-full px-1.5 text-[11px] text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)] sm:px-2"
            >
              −15s
            </button>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="mx-0.5 flex h-9 w-9 items-center justify-center rounded-full bg-[var(--inverse)] text-[var(--inverse-foreground)] shadow-sm transition-transform active:scale-95"
            >
              {isLoading ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : isPlaying ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="5" width="4" height="14" rx="1" />
                  <rect x="14" y="5" width="4" height="14" rx="1" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="translate-x-[1px]" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>

            <button
              type="button"
              onClick={() => skipBy(15)}
              aria-label="Forward 15 seconds"
              className="font-data flex h-8 items-center justify-center whitespace-nowrap rounded-full px-1.5 text-[11px] text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)] sm:px-2"
            >
              +15s
            </button>

            <button
              type="button"
              onClick={() => stepChapter(1)}
              aria-label="Next chapter"
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" />
              </svg>
            </button>
          </div>

          <div className="justify-self-end">
            <button
              type="button"
              onClick={cycleSpeed}
              aria-label={`Playback speed ${speed}x`}
              className="font-data whitespace-nowrap rounded-[var(--radius-pill)] border border-[var(--glass-border)] bg-[var(--glass-control-bg)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--foreground)] transition-colors hover:border-[var(--glass-border-strong)]"
            >
              {speed}×
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
