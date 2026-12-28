"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { pickBestEnglishVoice, splitSpeechChunks } from '@/lib/speech';

/**
 * ListenButton — enhanced client-side spoken playback for short answers
 * (e.g. Ask the Wire Room) and fallback controls.
 *
 * Uses shared broadcast text normalization (`$4.2B`, `%`, acronyms, stripped
 * citations) + ranked natural/neural platform voice selection + speed toggle.
 */

const subscribe = () => () => {};
const hasSpeech = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
const SPEEDS = [1, 1.25, 1.5] as const;

export { splitSpeechChunks as toChunks };

export default function ListenButton({
  text,
  label = 'Listen',
  className = '',
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const supported = useSyncExternalStore(subscribe, hasSpeech, () => false);
  const [state, setState] = useState<'idle' | 'playing' | 'paused'>('idle');
  const [progress, setProgress] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const runRef = useRef(0);
  const rateRef = useRef<number>(SPEEDS[0]);

  useEffect(() => {
    rateRef.current = SPEEDS[speedIdx];
  }, [speedIdx]);

  useEffect(() => {
    if (!hasSpeech()) return;
    window.speechSynthesis.getVoices();
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      runRef.current++;
      window.speechSynthesis.cancel();
    };
  }, []);

  if (!supported || !text.trim()) return null;

  const stop = () => {
    runRef.current++;
    window.speechSynthesis.cancel();
    setState('idle');
    setProgress(0);
  };

  const start = (rateOverride?: number) => {
    const synth = window.speechSynthesis;
    const chunks = splitSpeechChunks(text);
    if (chunks.length === 0) return;
    const run = ++runRef.current;
    synth.cancel();
    const voice = pickBestEnglishVoice();
    const rate = rateOverride ?? rateRef.current;

    const speakAt = (i: number) => {
      if (run !== runRef.current) return;
      if (i >= chunks.length) {
        setState('idle');
        setProgress(0);
        return;
      }
      const u = new SpeechSynthesisUtterance(chunks[i]);
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? 'en-GB';
      u.rate = rate;
      u.onend = () => {
        if (run !== runRef.current) return;
        setProgress((i + 1) / chunks.length);
        setTimeout(() => speakAt(i + 1), 110);
      };
      u.onerror = (e) => {
        if (run !== runRef.current || e.error === 'interrupted' || e.error === 'canceled') return;
        setState('idle');
        setProgress(0);
      };
      synth.speak(u);
    };

    setState('playing');
    setProgress(0);
    setTimeout(() => speakAt(0), 60);
  };

  const toggle = () => {
    const synth = window.speechSynthesis;
    if (state === 'idle') start();
    else if (state === 'playing') {
      synth.pause();
      setState('paused');
    } else {
      synth.resume();
      setState('playing');
    }
  };

  const cycleSpeed = () => {
    const next = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(next);
    rateRef.current = SPEEDS[next];
    if (state === 'playing') {
      start(SPEEDS[next]);
    }
  };

  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <button
        type="button"
        onClick={toggle}
        aria-pressed={state === 'playing'}
        className="pill pill-outline group relative overflow-hidden !py-2 text-[13px]"
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 bg-[var(--accent)]/10 transition-[width] duration-500"
          style={{ width: `${progress * 100}%` }}
        />
        <span className="relative flex items-center gap-2">
          {state === 'playing' ? (
            <span className="flex h-3 items-end gap-[2px]" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="w-[2px] rounded-full bg-[var(--accent)] animate-pulse"
                  style={{ height: `${8 + ((i * 3) % 6)}px`, animationDelay: `${i * 140}ms` }}
                />
              ))}
            </span>
          ) : (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          )}
          <span>{state === 'playing' ? 'Pause' : state === 'paused' ? 'Resume' : label}</span>
        </span>
      </button>

      {state !== 'idle' && (
        <>
          <button
            type="button"
            onClick={cycleSpeed}
            title="Playback speed"
            className="font-data rounded-full border border-[var(--border)] px-2 py-1.5 text-[11px] tabular-nums text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
          >
            {SPEEDS[speedIdx]}×
          </button>
          <button
            type="button"
            onClick={stop}
            aria-label="Stop listening"
            title="Stop"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
          >
            <svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
              <rect x="2" y="2" width="8" height="8" rx="1" />
            </svg>
          </button>
        </>
      )}
    </span>
  );
}
