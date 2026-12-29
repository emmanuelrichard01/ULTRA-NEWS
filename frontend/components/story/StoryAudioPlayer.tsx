"use client";

import * as React from 'react';
import { useGlassPointer } from '@/components/LiquidGlass';
import { BROWSER_API_URL } from '@/lib/api';
import {
  formatStudioVoiceBadge,
  pickBestEnglishVoice,
  splitSpeechChunks,
  unlockAudioElement,
} from '@/lib/speech';
import type { BriefingAudio, BriefingAudioChapter, SpokenSegment } from '@/lib/types';

/**
 * StoryAudioPlayer — studio-grade Broadcast Dock for every `/story/[storyId]` page.
 *
 * Replaces the bare robotic `<ListenButton>` on Story pages with:
 *   1. On-demand cached studio MP3 playback (`GET /api/v1/stories/{slug}/audio`)
 *      mastered to -16 LUFS on Cloudflare R2 with chapter markers (`Summary`,
 *      `Facts`, `Disputed`, `Primary`, `Open`), ±15s skip, 1x–2x pitch-preserved
 *      speed, OS MediaSession controls, and active dossier section highlighting.
 *   2. Seamless chapter-aware Liquid Glass Web Speech fallback inside the exact
 *      same dock whenever server TTS is offline or unconfigured — reading the
 *      normalized broadcast script (`spoken_segments`) with ranked natural voices,
 *      chapter jumps, and speed control.
 */

const SPEEDS = [1, 1.25, 1.5, 2] as const;

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const whole = Math.floor(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function findActiveChapter(
  chapters: BriefingAudioChapter[],
  currentTime: number
): BriefingAudioChapter | null {
  if (!chapters.length) return null;
  for (let i = chapters.length - 1; i >= 0; i--) {
    if (currentTime + 0.15 >= chapters[i].start_sec) return chapters[i];
  }
  return chapters[0];
}

function formatVoiceBadge(audio: BriefingAudio | null, mode: 'mp3' | 'speech'): string {
  if (mode === 'speech' || !audio) return 'Voice Desk';
  return formatStudioVoiceBadge(audio.provider, audio.voice);
}

interface StoryAudioContextValue {
  mode: 'mp3' | 'speech';
  audio: BriefingAudio | null;
  segments: SpokenSegment[];
  isOpen: boolean;
  isPlaying: boolean;
  isFetchingStudio: boolean;
  needsTapToPlay: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  activeChapterIndex: number;
  togglePlay: () => void;
  jumpToChapter: (index: number) => void;
  seekTo: (sec: number) => void;
  skipBy: (delta: number) => void;
  cycleSpeed: () => void;
  dismiss: () => void;
}

const StoryAudioContext = React.createContext<StoryAudioContextValue | null>(null);

export function useStoryAudio() {
  return React.useContext(StoryAudioContext);
}

interface StoryAudioProviderProps {
  slug: string;
  storyTitle: string;
  initialAudio: BriefingAudio | null;
  initialSegments: SpokenSegment[];
  fallbackText: string;
  children: React.ReactNode;
}

export function StoryAudioProvider(props: StoryAudioProviderProps) {
  // Keying by slug guarantees clean teardown of in-flight fetches, audio, and
  // speech synthesis plus a fresh retry state whenever the story slug changes.
  return <StoryAudioProviderInner key={props.slug} {...props} />;
}

function StoryAudioProviderInner({
  slug,
  storyTitle,
  initialAudio,
  initialSegments,
  fallbackText,
  children,
}: StoryAudioProviderProps) {
  const [audio, setAudio] = React.useState<BriefingAudio | null>(initialAudio);
  const [segments, setSegments] = React.useState<SpokenSegment[]>(() =>
    initialSegments.length > 0
      ? initialSegments
      : fallbackText
        ? [{ n: 0, kind: 'intro', slug, section: 'brief', label: 'Summary', title: 'Story Brief', text: fallbackText }]
        : []
  );
  const [mode, setMode] = React.useState<'mp3' | 'speech'>(initialAudio?.url ? 'mp3' : 'speech');
  const [isOpen, setIsOpen] = React.useState(false);
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [isFetchingStudio, setIsFetchingStudio] = React.useState(false);
  const [studioAttempted, setStudioAttempted] = React.useState(Boolean(initialAudio?.url));
  const [needsTapToPlay, setNeedsTapToPlay] = React.useState(false);
  const [currentTime, setCurrentTime] = React.useState(0);
  const [duration, setDuration] = React.useState(initialAudio?.duration_sec ?? 0);
  const [speedIndex, setSpeedIndex] = React.useState(0);
  const [speechChapterIdx, setSpeechChapterIdx] = React.useState(0);

  const audioElRef = React.useRef<HTMLAudioElement | null>(null);
  const fetchAbortRef = React.useRef<AbortController | null>(null);
  const speechRunRef = React.useRef(0);
  const speed = SPEEDS[speedIndex];
  const speedRef = React.useRef<number>(speed);

  React.useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  const navigableSegments = React.useMemo(
    () => segments.filter((s) => s.kind !== 'outro'),
    [segments]
  );

  const mp3Chapters = React.useMemo(() => audio?.chapters ?? [], [audio?.chapters]);

  const activeChapterIndex = React.useMemo(() => {
    if (mode === 'mp3' && mp3Chapters.length > 0) {
      const ch = findActiveChapter(mp3Chapters, currentTime);
      if (!ch) return 0;
      const idx = mp3Chapters.findIndex((c) => c.n === ch.n && c.start_sec === ch.start_sec);
      return idx >= 0 ? idx : 0;
    }
    return Math.min(speechChapterIdx, Math.max(0, navigableSegments.length - 1));
  }, [mode, mp3Chapters, currentTime, speechChapterIdx, navigableSegments.length]);

  const activeSection = React.useMemo(() => {
    if (!isOpen || !isPlaying) return null;
    if (mode === 'mp3' && mp3Chapters[activeChapterIndex]?.section) {
      return mp3Chapters[activeChapterIndex].section ?? null;
    }
    return navigableSegments[activeChapterIndex]?.section ?? null;
  }, [isOpen, isPlaying, mode, mp3Chapters, activeChapterIndex, navigableSegments]);

  // Subtle active section highlight while narrating.
  React.useEffect(() => {
    const prev = document.querySelectorAll<HTMLElement>('[data-story-audio-active="true"]');
    prev.forEach((el) => el.removeAttribute('data-story-audio-active'));
    if (activeSection) {
      const target = document.getElementById(activeSection);
      target?.setAttribute('data-story-audio-active', 'true');
    }
    return () => {
      document
        .querySelectorAll<HTMLElement>('[data-story-audio-active="true"]')
        .forEach((el) => el.removeAttribute('data-story-audio-active'));
    };
  }, [activeSection]);

  // Clean up speech, audio, and any in-flight studio request on unmount.
  React.useEffect(() => {
    const audioEl = audioElRef.current;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      speechRunRef.current++;
      fetchAbortRef.current?.abort();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      audioEl?.pause();
    };
  }, []);

  const applySpeed = React.useCallback((el: HTMLAudioElement, rate: number) => {
    el.playbackRate = rate;
    const withPitch = el as HTMLAudioElement & {
      preservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    if ('preservesPitch' in withPitch) withPitch.preservesPitch = true;
    if ('webkitPreservesPitch' in withPitch) withPitch.webkitPreservesPitch = true;
  }, []);

  const stopSpeech = React.useCallback(() => {
    speechRunRef.current++;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const startSpeechFromChapter = React.useCallback(
    (startIdx: number, segList?: SpokenSegment[]) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const allSegs = segList ?? segments;
      if (!allSegs.length) return;
      const synth = window.speechSynthesis;
      const run = ++speechRunRef.current;
      synth.cancel();
      const voice = pickBestEnglishVoice();

      // Flatten segments from startIdx onward into (chapterIdx, chunkText) pairs.
      const queue: { chapterIdx: number; text: string }[] = [];
      allSegs.forEach((seg, idx) => {
        const mappedChapter = seg.kind === 'outro' ? Math.max(0, navigableSegments.length - 1) : idx;
        if (idx < startIdx) return;
        for (const chunk of splitSpeechChunks(seg.text)) {
          queue.push({ chapterIdx: mappedChapter, text: chunk });
        }
      });

      if (!queue.length) return;
      setMode('speech');
      setNeedsTapToPlay(false);
      setIsOpen(true);
      setIsPlaying(true);
      setSpeechChapterIdx(startIdx);
      setDuration(queue.length);
      setCurrentTime(0);

      const speakAt = (i: number) => {
        if (run !== speechRunRef.current) return;
        if (i >= queue.length) {
          setIsPlaying(false);
          setCurrentTime(queue.length);
          return;
        }
        const item = queue[i];
        setSpeechChapterIdx(item.chapterIdx);
        setCurrentTime(i);
        const u = new SpeechSynthesisUtterance(item.text);
        if (voice) u.voice = voice;
        u.lang = voice?.lang ?? 'en-GB';
        u.rate = speedRef.current;
        u.onend = () => {
          if (run !== speechRunRef.current) return;
          const next = queue[i + 1];
          const pauseMs = next && next.chapterIdx !== item.chapterIdx ? 380 : 120;
          setTimeout(() => speakAt(i + 1), pauseMs);
        };
        u.onerror = (e) => {
          if (run !== speechRunRef.current || e.error === 'interrupted' || e.error === 'canceled') return;
          setIsPlaying(false);
        };
        synth.speak(u);
      };

      setTimeout(() => speakAt(0), 60);
    },
    [segments, navigableSegments.length]
  );

  const playMp3 = React.useCallback(
    async (audioObj: BriefingAudio, startSec?: number) => {
      stopSpeech();
      setMode('mp3');
      setNeedsTapToPlay(false);
      setIsOpen(true);
      const el = audioElRef.current;
      if (!el) return;
      el.muted = false;
      const rawSrc = el.getAttribute('src');
      if (el.src !== audioObj.url && rawSrc !== audioObj.url) {
        el.src = audioObj.url;
        el.load();
      }
      applySpeed(el, speedRef.current);
      if (typeof startSec === 'number') {
        el.currentTime = Math.max(0, startSec);
        setCurrentTime(Math.max(0, startSec));
      }
      try {
        await el.play();
        setIsPlaying(true);
        setNeedsTapToPlay(false);
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: storyTitle,
            artist: 'Ultra News Wire Desk',
            album: 'Story Intelligence Brief',
          });
        }
      } catch {
        // NEVER downgrade a studio MP3 to robotic Web Speech on autoplay
        // rejection or abort; real broken MP3 URLs are handled by <audio onError>.
        setIsPlaying(false);
        setNeedsTapToPlay(true);
      }
    },
    [applySpeed, stopSpeech, storyTitle]
  );

  const togglePlay = React.useCallback(async () => {
    if (isPlaying) {
      if (mode === 'mp3') {
        audioElRef.current?.pause();
      } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.pause();
      }
      setIsPlaying(false);
      return;
    }

    // Resume or tap-to-play existing studio MP3 if loaded.
    if (mode === 'mp3' && audio?.url) {
      await playMp3(audio);
      return;
    }

    // Resume paused Web Speech.
    if (
      mode === 'speech' &&
      isOpen &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      window.speechSynthesis.paused
    ) {
      window.speechSynthesis.resume();
      setIsPlaying(true);
      return;
    }

    // On first click with no cached MP3 yet, synchronously unlock `<audio>`,
    // spring open the Liquid Glass dock with a mastering state, and fetch
    // on-demand studio audio from the backend.
    if (!studioAttempted && !audio?.url) {
      unlockAudioElement(audioElRef.current);
      setStudioAttempted(true);
      setMode('mp3');
      setNeedsTapToPlay(false);
      setIsOpen(true);
      setIsFetchingStudio(true);

      fetchAbortRef.current?.abort();
      const ac = new AbortController();
      fetchAbortRef.current = ac;

      try {
        const res = await fetch(
          `${BROWSER_API_URL.replace(/\/+$/, '')}/api/v1/stories/${encodeURIComponent(slug)}/audio`,
          { cache: 'no-store', signal: ac.signal }
        );
        if (ac.signal.aborted) return;
        if (res.ok) {
          const data = await res.json();
          if (ac.signal.aborted) return;
          const fetchedSegs: SpokenSegment[] = Array.isArray(data.segments) && data.segments.length
            ? data.segments
            : segments;
          if (fetchedSegs !== segments) setSegments(fetchedSegs);
          if (data.available && data.audio?.url) {
            setAudio(data.audio);
            setDuration(data.audio.duration_sec ?? 0);
            setIsFetchingStudio(false);
            await playMp3(data.audio);
            return;
          }
          setIsFetchingStudio(false);
          startSpeechFromChapter(0, fetchedSegs);
          return;
        }
      } catch {
        if (ac.signal.aborted) return;
        // Fall through to normalized chapter-aware speech when offline.
      }
      setIsFetchingStudio(false);
    }

    startSpeechFromChapter(activeChapterIndex);
  }, [
    isPlaying,
    mode,
    audio,
    isOpen,
    studioAttempted,
    slug,
    segments,
    playMp3,
    startSpeechFromChapter,
    activeChapterIndex,
  ]);

  const jumpToChapter = React.useCallback(
    (index: number) => {
      if (isFetchingStudio) return;
      if (mode === 'mp3' && audio?.url && mp3Chapters[index]) {
        const ch = mp3Chapters[index];
        void playMp3(audio, ch.start_sec);
        if (ch.section) {
          document.getElementById(ch.section)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      const targetSeg = navigableSegments[index];
      startSpeechFromChapter(index);
      if (targetSeg?.section) {
        document.getElementById(targetSeg.section)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [isFetchingStudio, mode, audio, mp3Chapters, playMp3, navigableSegments, startSpeechFromChapter]
  );

  const seekTo = React.useCallback(
    (sec: number) => {
      if (mode !== 'mp3' || !audioElRef.current) return;
      const clamped = Math.max(0, Math.min(sec, duration || sec));
      audioElRef.current.currentTime = clamped;
      setCurrentTime(clamped);
    },
    [mode, duration]
  );

  const skipBy = React.useCallback(
    (delta: number) => {
      if (isFetchingStudio) return;
      if (mode === 'mp3') {
        seekTo(currentTime + delta);
      } else {
        const nextIdx = Math.max(
          0,
          Math.min(navigableSegments.length - 1, activeChapterIndex + (delta > 0 ? 1 : -1))
        );
        jumpToChapter(nextIdx);
      }
    },
    [isFetchingStudio, mode, seekTo, currentTime, navigableSegments.length, activeChapterIndex, jumpToChapter]
  );

  const cycleSpeed = React.useCallback(() => {
    const nextIdx = (speedIndex + 1) % SPEEDS.length;
    setSpeedIndex(nextIdx);
    const nextRate = SPEEDS[nextIdx];
    speedRef.current = nextRate;
    if (mode === 'mp3' && audioElRef.current) {
      applySpeed(audioElRef.current, nextRate);
    } else if (mode === 'speech' && isPlaying) {
      startSpeechFromChapter(activeChapterIndex);
    }
  }, [speedIndex, mode, applySpeed, isPlaying, startSpeechFromChapter, activeChapterIndex]);

  const dismiss = React.useCallback(() => {
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = null;
    stopSpeech();
    audioElRef.current?.pause();
    setIsFetchingStudio(false);
    setNeedsTapToPlay(false);
    setIsPlaying(false);
    setIsOpen(false);
    // Allow re-attempting studio audio if the user dismissed mid-fetch.
    if (!audio?.url) {
      setStudioAttempted(false);
    }
  }, [audio?.url, stopSpeech]);

  const value = React.useMemo<StoryAudioContextValue>(
    () => ({
      mode,
      audio,
      segments: navigableSegments,
      isOpen,
      isPlaying,
      isFetchingStudio,
      needsTapToPlay,
      currentTime,
      duration,
      speed,
      activeChapterIndex,
      togglePlay,
      jumpToChapter,
      seekTo,
      skipBy,
      cycleSpeed,
      dismiss,
    }),
    [
      mode,
      audio,
      navigableSegments,
      isOpen,
      isPlaying,
      isFetchingStudio,
      needsTapToPlay,
      currentTime,
      duration,
      speed,
      activeChapterIndex,
      togglePlay,
      jumpToChapter,
      seekTo,
      skipBy,
      cycleSpeed,
      dismiss,
    ]
  );

  return (
    <StoryAudioContext.Provider value={value}>
      {children}
      <audio
        ref={audioElRef}
        preload="none"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration);
        }}
        onEnded={() => setIsPlaying(false)}
        onError={(e) => {
          const src = e.currentTarget.src;
          const rawSrc = e.currentTarget.getAttribute('src');
          if (
            mode === 'mp3' &&
            isOpen &&
            audio?.url &&
            src &&
            !src.startsWith('data:') &&
            (src === audio.url || rawSrc === audio.url)
          ) {
            setNeedsTapToPlay(false);
            startSpeechFromChapter(activeChapterIndex);
          }
        }}
        className="hidden"
      />
      <StoryBroadcastDock storyTitle={storyTitle} />
    </StoryAudioContext.Provider>
  );
}

/**
 * Trigger button used in both desktop `StoryRail` and mobile `IntelligenceBrief`.
 */
export function StoryAudioTrigger({
  label = 'Listen to brief',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  const ctx = useStoryAudio();
  if (!ctx || (ctx.segments.length === 0 && !ctx.audio?.url)) return null;

  const badgeDuration =
    ctx.audio?.duration_sec && ctx.audio.duration_sec > 0
      ? formatTime(ctx.audio.duration_sec)
      : null;

  return (
    <button
      type="button"
      data-cursor="listen"
      onClick={() => void ctx.togglePlay()}
      disabled={ctx.isFetchingStudio}
      aria-pressed={ctx.isPlaying}
      className={`glass-control pill group relative overflow-hidden !px-3.5 !py-2 text-[13px] disabled:opacity-80 ${
        ctx.isPlaying ? 'border-[var(--accent)]/45 text-[var(--foreground)]' : 'text-[var(--foreground)]'
      } ${className}`}
    >
      <span className="relative flex items-center gap-2">
        {ctx.isFetchingStudio ? (
          <span
            className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent"
            aria-hidden="true"
          />
        ) : ctx.isPlaying ? (
          <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
            {[
              { h: '10px', dur: '760ms', delay: '0ms' },
              { h: '12px', dur: '620ms', delay: '140ms' },
              { h: '9px', dur: '840ms', delay: '260ms' },
              { h: '11px', dur: '700ms', delay: '90ms' },
            ].map((bar, i) => (
              <span
                key={i}
                className="w-[2px] origin-bottom rounded-full bg-[var(--accent)]"
                style={{
                  height: bar.h,
                  animation: `eq ${bar.dur} ease-in-out ${bar.delay} infinite`,
                }}
              />
            ))}
          </span>
        ) : (
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
            className="text-[var(--accent)] transition-transform duration-200 [@media(hover:hover)_and_(pointer:fine)]:group-hover:scale-110"
          >
            <path d="M8 5v14l11-7z" />
          </svg>
        )}
        <span className="font-medium">
          {ctx.isFetchingStudio
            ? 'Preparing audio…'
            : ctx.isPlaying
              ? 'Pause brief'
              : ctx.needsTapToPlay && ctx.mode === 'mp3'
                ? 'Play studio brief'
                : ctx.isOpen
                  ? 'Resume brief'
                  : label}
        </span>
        {badgeDuration && !ctx.isFetchingStudio && (
          <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
            {badgeDuration}
          </span>
        )}
      </span>
    </button>
  );
}

function StoryBroadcastDock({ storyTitle }: { storyTitle: string }) {
  const ctx = useStoryAudio();
  const dockPointer = useGlassPointer<HTMLDivElement>();

  if (!ctx || !ctx.isOpen) return null;

  const chapterItems =
    ctx.mode === 'mp3' && ctx.audio?.chapters?.length
      ? ctx.audio.chapters.map((c, idx) => ({
          key: `${c.n}-${idx}`,
          label: c.label || `Part ${idx + 1}`,
          title: c.title,
        }))
      : ctx.segments.map((s, idx) => ({
          key: `${s.n}-${idx}`,
          label: s.label || `Part ${idx + 1}`,
          title: s.title,
        }));

  const activeItem = chapterItems[ctx.activeChapterIndex] ?? chapterItems[0];
  const progressPct =
    ctx.duration > 0 ? Math.min(100, Math.max(0, (ctx.currentTime / ctx.duration) * 100)) : 0;
  const showTapPrompt = !ctx.isFetchingStudio && ctx.mode === 'mp3' && !ctx.isPlaying && ctx.needsTapToPlay;

  return (
    <div
      role="region"
      aria-label="Story brief audio player"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-3 pb-[max(env(safe-area-inset-bottom),0.85rem)] sm:px-6"
    >
      <div
        {...dockPointer}
        className="glass-dialog animate-sheet-up pointer-events-auto w-full max-w-xl rounded-[22px] border border-[var(--glass-border-strong)] px-3.5 py-3 sm:px-5 sm:py-3.5"
      >
        {/* Top row: full-width active chapter + title on left, voice badge + close on right */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="live-dot shrink-0" aria-hidden="true" />
              <span className="font-data rounded-[6px] bg-[var(--accent)]/14 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                {ctx.isFetchingStudio ? 'Mastering' : (activeItem?.label ?? 'Brief')}
              </span>
              <span className="font-data truncate text-[10.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                {ctx.isFetchingStudio
                  ? formatStudioVoiceBadge('gemini', 'Charon')
                  : formatVoiceBadge(ctx.audio, ctx.mode)}
              </span>
            </div>
            <p className="mt-1 truncate text-[13px] font-medium text-[var(--foreground)]">
              {ctx.isFetchingStudio
                ? 'Mastering studio brief…'
                : showTapPrompt
                  ? 'Studio audio ready — tap ▶ to play'
                  : (activeItem?.title || storyTitle)}
            </p>
          </div>

          <button
            type="button"
            onClick={ctx.dismiss}
            aria-label="Close audio player"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--foreground-subtle)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {ctx.isFetchingStudio ? (
          <div className="mt-3 space-y-2" aria-live="polite">
            <div className="skeleton h-1.5 w-full rounded-full">
              <div className="h-full w-2/5 rounded-full bg-[var(--accent)]/35" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-data text-[10.5px] text-[var(--foreground-muted)]">
                Preparing Studio AI · Charon voice
              </span>
              <span className="inline-block h-3 w-3 shrink-0 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent" aria-hidden="true" />
            </div>
          </div>
        ) : (
          <>
            {/* Middle row: scrubber bar (MP3) or progress track (Voice Desk fallback) */}
            <div className="mt-2.5 flex items-center gap-2.5">
              <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                {ctx.mode === 'mp3' ? formatTime(ctx.currentTime) : `${ctx.activeChapterIndex + 1}/${Math.max(1, chapterItems.length)}`}
              </span>
              {ctx.mode === 'mp3' ? (
                <input
                  type="range"
                  aria-label="Seek story audio"
                  min={0}
                  max={Math.max(1, ctx.duration)}
                  step={0.5}
                  value={Math.min(ctx.currentTime, ctx.duration || 1)}
                  onChange={(e) => ctx.seekTo(Number(e.target.value))}
                  className="h-1 flex-1 cursor-pointer accent-[var(--accent)]"
                />
              ) : (
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--border)]">
                  <div
                    className="h-full bg-[var(--accent)] transition-[width] duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}
              <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                {ctx.mode === 'mp3' ? formatTime(ctx.duration) : 'Brief'}
              </span>
            </div>

            {/* Bottom row: transport controls + chapter jump pills */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => ctx.skipBy(-15)}
                  aria-label={ctx.mode === 'mp3' ? 'Rewind 15 seconds' : 'Previous section'}
                  className="font-data flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]/70 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                >
                  {ctx.mode === 'mp3' ? '-15' : '‹'}
                </button>
                <button
                  type="button"
                  onClick={() => void ctx.togglePlay()}
                  aria-label={ctx.isPlaying ? 'Pause' : showTapPrompt ? 'Play studio audio' : 'Play'}
                  className={`flex h-9 w-9 items-center justify-center rounded-full transition-transform active:scale-95 ${
                    showTapPrompt
                      ? 'bg-[var(--accent)] text-[var(--background)] ring-2 ring-[var(--accent)]/35'
                      : 'bg-[var(--foreground)] text-[var(--background)]'
                  }`}
                >
                  {ctx.isPlaying ? (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="6" y="4" width="4" height="16" rx="1" />
                      <rect x="14" y="4" width="4" height="16" rx="1" />
                    </svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => ctx.skipBy(15)}
                  aria-label={ctx.mode === 'mp3' ? 'Forward 15 seconds' : 'Next section'}
                  className="font-data flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)]/70 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                >
                  {ctx.mode === 'mp3' ? '+15' : '›'}
                </button>
                <button
                  type="button"
                  onClick={ctx.cycleSpeed}
                  title="Playback speed"
                  className="font-data h-8 rounded-full border border-[var(--border)] bg-[var(--surface)]/70 px-2.5 text-[11px] tabular-nums text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                >
                  {ctx.speed}×
                </button>
              </div>

              {chapterItems.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {chapterItems.map((ch, idx) => {
                    const active = idx === ctx.activeChapterIndex;
                    return (
                      <button
                        key={ch.key}
                        type="button"
                        onClick={() => ctx.jumpToChapter(idx)}
                        className={`font-data rounded-full px-2.5 py-1 text-[10.5px] transition-colors ${
                          active
                            ? 'bg-[var(--foreground)] text-[var(--background)]'
                            : 'border border-[var(--border)] bg-[var(--surface)]/65 text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                        }`}
                      >
                        {ch.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
