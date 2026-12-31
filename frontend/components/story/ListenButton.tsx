"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatStudioVoiceBadge,
  pickBestEnglishVoice,
  prefetchStudioSpeech,
  requestStudioSpeech,
  splitSpeechChunks,
  unlockAudioElement,
  type StudioSpeechClip,
  type StudioSpeechContext,
} from '@/lib/speech';

/**
 * ListenButton — Universal Studio Broadcast Audio controller for Ask AI /
 * The Wire Room, Verify verdicts, and Briefing fallback.
 *
 * 1. Synchronously unlocks `<audio>` inside the click gesture so Safari/iOS/
 *    Chrome never reject async playback.
 * 2. Synthesizes or retrieves cached studio-grade MP3 audio via
 *    `POST /api/v1/tts/speak` (`Studio AI · Charon` -16 LUFS).
 * 3. Renders sleek inline Liquid Glass controls (Play/Pause or Tap to play,
 *    interactive scrubber, tabular time, 1×–2× pitch-preserved speed, voice
 *    chip, Stop).
 * 4. Falls back to normalized browser Web Speech (`Device voice`) ONLY when
 *    server TTS is unavailable or a real MP3 URL errors — never on autoplay
 *    rejection.
 */

const hasSpeech = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
const SPEEDS = [1, 1.25, 1.5, 2] as const;

export { splitSpeechChunks as toChunks };

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const whole = Math.floor(sec);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function applyPlaybackRate(el: HTMLAudioElement, rate: number): void {
  el.playbackRate = rate;
  const withPitch = el as HTMLAudioElement & {
    preservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in withPitch) withPitch.preservesPitch = true;
  if ('webkitPreservesPitch' in withPitch) withPitch.webkitPreservesPitch = true;
}

interface ListenButtonProps {
  text: string;
  label?: string;
  className?: string;
  context?: StudioSpeechContext;
  title?: string;
}

export default function ListenButton(props: ListenButtonProps) {
  if (!props.text.trim()) return null;
  // Keying by context + text guarantees clean abort, pause, speech cancel, and
  // reset to `idle` whenever a new Ask AI answer or Verify claim renders.
  return <ListenButtonInner key={`${props.context ?? 'ask'}\0${props.text}`} {...props} />;
}

function ListenButtonInner({
  text,
  label = 'Listen',
  className = '',
  context = 'ask',
  title,
}: ListenButtonProps) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'tap-to-play'>('idle');
  const [mode, setMode] = useState<'studio' | 'speech'>('studio');
  const [clip, setClip] = useState<StudioSpeechClip | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speechProgress, setSpeechProgress] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [unavailable, setUnavailable] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const speechRunRef = useRef(0);
  const rateRef = useRef<number>(SPEEDS[0]);

  useEffect(() => {
    rateRef.current = SPEEDS[speedIdx];
  }, [speedIdx]);

  // Clean up in-flight TTS requests, audio, and Web Speech on unmount or text change.
  useEffect(() => {
    const audioEl = audioRef.current;
    if (hasSpeech()) {
      window.speechSynthesis.getVoices();
    }
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      reqSeqRef.current++;
      // eslint-disable-next-line react-hooks/exhaustive-deps
      speechRunRef.current++;
      abortRef.current?.abort();
      audioEl?.pause();
      if (hasSpeech()) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const stopSpeech = useCallback(() => {
    speechRunRef.current++;
    if (hasSpeech()) {
      window.speechSynthesis.cancel();
    }
  }, []);

  const stop = useCallback(() => {
    reqSeqRef.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    stopSpeech();
    const el = audioRef.current;
    if (el) {
      el.pause();
      if (el.src && !el.src.startsWith('data:')) {
        try {
          el.currentTime = 0;
        } catch {
          // Ignore seek errors on unloaded media.
        }
      }
    }
    setStatus('idle');
    setCurrentTime(0);
    setSpeechProgress(0);
    setUnavailable(false);
  }, [stopSpeech]);

  const startSpeech = useCallback(
    (rateOverride?: number) => {
      if (!hasSpeech()) {
        setStatus('idle');
        setUnavailable(true);
        return;
      }
      const synth = window.speechSynthesis;
      const chunks = splitSpeechChunks(text);
      if (chunks.length === 0) {
        setStatus('idle');
        return;
      }
      const run = ++speechRunRef.current;
      synth.cancel();
      const voice = pickBestEnglishVoice();
      const rate = rateOverride ?? rateRef.current;

      const speakAt = (i: number) => {
        if (run !== speechRunRef.current) return;
        if (i >= chunks.length) {
          setStatus('idle');
          setSpeechProgress(0);
          return;
        }
        const u = new SpeechSynthesisUtterance(chunks[i]);
        if (voice) u.voice = voice;
        u.lang = voice?.lang ?? 'en-GB';
        u.rate = rate;
        u.onend = () => {
          if (run !== speechRunRef.current) return;
          setSpeechProgress((i + 1) / chunks.length);
          setTimeout(() => speakAt(i + 1), 110);
        };
        u.onerror = (e) => {
          if (run !== speechRunRef.current || e.error === 'interrupted' || e.error === 'canceled') return;
          setStatus('idle');
          setSpeechProgress(0);
        };
        synth.speak(u);
      };

      setMode('speech');
      setStatus('playing');
      setSpeechProgress(0);
      setUnavailable(false);
      setTimeout(() => speakAt(0), 60);
    },
    [text]
  );

  const playStudioClip = useCallback(
    async (targetClip: StudioSpeechClip) => {
      stopSpeech();
      setMode('studio');
      setUnavailable(false);
      const el = audioRef.current;
      if (!el) return;

      el.muted = false;
      const rawSrc = el.getAttribute('src');
      if (el.src !== targetClip.url && rawSrc !== targetClip.url) {
        el.src = targetClip.url;
        el.load();
      }
      applyPlaybackRate(el, rateRef.current);

      try {
        await el.play();
        setStatus('playing');
        if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: title || 'Ultra News Wire Room',
            artist: 'Ultra News Desk',
            album:
              context === 'verify'
                ? 'Claim Verification Verdict'
                : context === 'brief'
                  ? 'Daily News Briefing'
                  : 'The Wire Room Brief',
          });
        }
      } catch {
        // NEVER downgrade a studio MP3 to robotic Web Speech on autoplay rejection.
        setStatus('tap-to-play');
      }
    },
    [context, stopSpeech, title]
  );

  const startStudio = useCallback(async () => {
    setUnavailable(false);
    // Synchronously unlock inside the user gesture before any async fetch.
    unlockAudioElement(audioRef.current);

    if (clip?.url) {
      await playStudioClip(clip);
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const reqId = ++reqSeqRef.current;
    setStatus('loading');

    const fetched = await requestStudioSpeech(text, context, ac.signal);
    if (ac.signal.aborted || reqId !== reqSeqRef.current) return;

    if (fetched) {
      setClip(fetched);
      setDuration(fetched.duration_sec || 0);
      setCurrentTime(0);
      await playStudioClip(fetched);
      return;
    }

    // Backend TTS offline/unavailable — fall back gracefully to Web Speech if supported.
    if (hasSpeech()) {
      startSpeech();
    } else {
      setStatus('idle');
      setUnavailable(true);
    }
  }, [clip, context, playStudioClip, startSpeech, text]);

  const warmedRef = useRef(false);
  const warmClip = useCallback(() => {
    if (warmedRef.current || clip?.url) return;
    warmedRef.current = true;
    prefetchStudioSpeech(text, context);
  }, [clip, context, text]);

  const toggle = () => {
    if (status === 'idle') {
      void startStudio();
      return;
    }
    if (status === 'loading') return;

    if (mode === 'studio') {
      const el = audioRef.current;
      if (status === 'playing') {
        el?.pause();
        setStatus('paused');
      } else if (clip?.url) {
        void playStudioClip(clip);
      }
      return;
    }

    // Web Speech fallback controls.
    if (!hasSpeech()) return;
    const synth = window.speechSynthesis;
    if (status === 'playing') {
      synth.pause();
      setStatus('paused');
    } else {
      synth.resume();
      setStatus('playing');
    }
  };

  const seekTo = (sec: number) => {
    if (mode !== 'studio' || !audioRef.current) return;
    const clamped = Math.max(0, Math.min(sec, duration || sec));
    audioRef.current.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    rateRef.current = SPEEDS[next];
    if (mode === 'studio' && audioRef.current) {
      applyPlaybackRate(audioRef.current, SPEEDS[next]);
    } else if (mode === 'speech' && status === 'playing') {
      startSpeech(SPEEDS[next]);
    }
  };

  const hiddenAudio = (
    <audio
      ref={audioRef}
      preload="none"
      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
      onLoadedMetadata={(e) => {
        if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
          setDuration(e.currentTarget.duration);
        }
      }}
      onEnded={() => {
        setStatus('idle');
        setCurrentTime(0);
      }}
      onError={(e) => {
        const src = e.currentTarget.src;
        const rawSrc = e.currentTarget.getAttribute('src');
        if (
          mode === 'studio' &&
          clip?.url &&
          src &&
          !src.startsWith('data:') &&
          (src === clip.url || rawSrc === clip.url)
        ) {
          if (hasSpeech()) {
            startSpeech();
          } else {
            setStatus('idle');
            setUnavailable(true);
          }
        }
      }}
      className="hidden"
    />
  );

  // Idle / Loading states render a sleek compact pill.
  if (status === 'idle' || status === 'loading') {
    return (
      <span className={`inline-flex max-w-full flex-wrap items-center gap-1.5 ${className}`}>
        {hiddenAudio}
        <button
          type="button"
          data-cursor="listen"
          onClick={toggle}
          onPointerEnter={warmClip}
          onFocus={warmClip}
          onTouchStart={warmClip}
          disabled={status === 'loading'}
          aria-pressed={false}
          className="glass-control pill group relative overflow-hidden !px-3.5 !py-2 text-[13px] disabled:opacity-80"
        >
          <span className="relative flex items-center gap-2">
            {status === 'loading' ? (
              <span
                className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent"
                aria-hidden="true"
              />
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
            <span className="font-medium">{status === 'loading' ? 'Preparing studio voice…' : label}</span>
          </span>
        </button>

        {status === 'loading' && (
          <button
            type="button"
            onClick={stop}
            aria-label="Cancel audio generation"
            title="Cancel"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.96]"
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        )}

        {unavailable && status === 'idle' && (
          <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
            Audio unavailable
          </span>
        )}
      </span>
    );
  }

  // Active Studio MP3 Liquid Glass broadcast controller.
  if (mode === 'studio') {
    const safeDuration = duration > 0 ? duration : Math.max(1, currentTime);
    const voiceBadge = formatStudioVoiceBadge(clip?.provider, clip?.voice);

    return (
      <div
        role="region"
        aria-label="Studio audio player"
        data-cursor="listen"
        className={`glass-control inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1.5 rounded-2xl border border-[var(--glass-border-strong)] px-2.5 py-1.5 sm:rounded-full ${className}`}
      >
        {hiddenAudio}

        <button
          type="button"
          onClick={toggle}
          aria-pressed={status === 'playing'}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
            status === 'tap-to-play'
              ? 'bg-[var(--accent)] text-[var(--background)] ring-2 ring-[var(--accent)]/35'
              : 'bg-[var(--foreground)] text-[var(--background)]'
          }`}
        >
          {status === 'playing' ? (
            <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
              {[
                { h: '9px', dur: '760ms', delay: '0ms' },
                { h: '12px', dur: '620ms', delay: '140ms' },
                { h: '8px', dur: '840ms', delay: '220ms' },
              ].map((bar, i) => (
                <span
                  key={i}
                  className="w-[2px] origin-bottom rounded-full bg-current"
                  style={{
                    height: bar.h,
                    animation: `eq ${bar.dur} ease-in-out ${bar.delay} infinite`,
                  }}
                />
              ))}
            </span>
          ) : (
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          )}
          <span>
            {status === 'playing' ? 'Pause' : status === 'tap-to-play' ? 'Tap to play' : 'Resume'}
          </span>
        </button>

        {/* Scrubber + tabular readout — wraps cleanly below on narrow 375px viewports */}
        <div className="flex min-w-[130px] flex-1 items-center gap-1.5 sm:max-w-[190px]">
          <span className="font-data shrink-0 text-[10px] tabular-nums text-[var(--foreground-subtle)]">
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            aria-label="Seek studio audio"
            min={0}
            max={safeDuration}
            step={0.25}
            value={Math.min(currentTime, safeDuration)}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="h-1.5 min-w-0 flex-1 cursor-pointer rounded-full accent-[var(--accent)]"
          />
          <span className="font-data shrink-0 text-[10px] tabular-nums text-[var(--foreground-subtle)]">
            {formatTime(duration)}
          </span>
        </div>

        <button
          type="button"
          onClick={cycleSpeed}
          title="Playback speed"
          className="font-data shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)]/70 px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.96]"
        >
          {SPEEDS[speedIdx]}×
        </button>

        <span className="font-data shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)]/55 px-2 py-0.5 text-[10px] uppercase tracking-[0.05em] text-[var(--foreground-subtle)]">
          {voiceBadge}
        </span>

        <button
          type="button"
          onClick={stop}
          aria-label="Stop listening"
          title="Stop"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.96]"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    );
  }

  // Graceful Web Speech fallback (only when server TTS is unavailable).
  return (
    <span className={`inline-flex max-w-full flex-wrap items-center gap-1.5 ${className}`}>
      {hiddenAudio}
      <button
        type="button"
        data-cursor="listen"
        onClick={toggle}
        aria-pressed={status === 'playing'}
        className="glass-control pill group relative overflow-hidden !py-1.5 text-[12.5px]"
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 bg-[var(--accent)]/12 transition-[width] duration-500"
          style={{ width: `${speechProgress * 100}%` }}
        />
        <span className="relative flex items-center gap-2">
          {status === 'playing' ? (
            <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
              {[
                { h: '9px', dur: '760ms', delay: '0ms' },
                { h: '12px', dur: '620ms', delay: '140ms' },
                { h: '8px', dur: '840ms', delay: '220ms' },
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
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          )}
          <span className="font-medium">{status === 'playing' ? 'Pause' : 'Resume'}</span>
        </span>
      </button>

      <button
        type="button"
        onClick={cycleSpeed}
        title="Playback speed"
        className="font-data rounded-full border border-[var(--border)] px-2 py-1 text-[10.5px] tabular-nums text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.96]"
      >
        {SPEEDS[speedIdx]}×
      </button>

      <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)]/55 px-2 py-0.5 text-[10px] uppercase tracking-[0.05em] text-[var(--foreground-subtle)]">
        Device voice
      </span>

      <button
        type="button"
        onClick={stop}
        aria-label="Stop listening"
        title="Stop"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.96]"
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </span>
  );
}
