import { BROWSER_API_URL } from './api';

/**
 * Shared client-side broadcast speech client, gesture unlock, normalization,
 * and fallback voice selection.
 *
 * Used by `StoryAudioPlayer`, `ListenButton` (Ask the Wire Room, Verify
 * verdicts, Briefing fallback) so every spoken surface shares the same
 * studio-grade MP3 pipeline with safe browser gesture unlocking and clean
 * Web Speech fallback when server TTS is offline.
 */

const CURRENCY_NAMES: Record<string, string> = {
  $: 'dollars',
  '£': 'pounds',
  '€': 'euros',
};

const MAGNITUDE_WORDS: Record<string, string> = {
  k: 'thousand',
  thousand: 'thousand',
  m: 'million',
  mn: 'million',
  million: 'million',
  b: 'billion',
  bn: 'billion',
  billion: 'billion',
  tn: 'trillion',
  trillion: 'trillion',
};

/**
 * Minimal 46-byte valid 8kHz mono 16-bit PCM silent WAV data URI.
 * Used to synchronously unlock an `<audio>` element inside a click gesture
 * before an async TTS fetch completes, preventing Safari/iOS/Chrome
 * `NotAllowedError` when real MP3 playback starts seconds later.
 */
export const SILENT_AUDIO_DATA_URI =
  'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

/**
 * Synchronously prime an `<audio>` element inside a user gesture without
 * disrupting an already-loaded real audio URL.
 */
export function unlockAudioElement(el: HTMLAudioElement | null): void {
  if (!el || (el.src && !el.src.startsWith('data:'))) return;
  try {
    el.src = SILENT_AUDIO_DATA_URI;
    el.muted = true;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          if (el.src.startsWith('data:')) {
            el.pause();
            el.currentTime = 0;
          }
          el.muted = false;
        })
        .catch(() => {
          el.muted = false;
        });
    } else {
      el.muted = false;
    }
  } catch {
    el.muted = false;
  }
}

export type StudioSpeechContext = 'ask' | 'verify' | 'brief';

export interface StudioSpeechClip {
  url: string;
  duration_sec: number;
  provider: string;
  model: string;
  voice: string;
  cached?: boolean;
}

/**
 * Format a compact broadcast voice badge (e.g. `gemini` + `Charon` ->
 * `"Studio AI · Charon"`, `kokoro` + `bm_george` -> `"Kokoro Neural · George"`).
 */
export function formatStudioVoiceBadge(provider?: string, voice?: string): string {
  const normalizedProvider = (provider || '').trim().toLowerCase();
  const providerLabel =
    normalizedProvider === 'gemini' || normalizedProvider === 'workers_ai'
      ? 'Studio AI'
      : normalizedProvider === 'kokoro'
        ? 'Kokoro Neural'
        : normalizedProvider
          ? 'Studio'
          : 'Studio AI';
  const rawVoice = (voice || '').trim();
  const cleanVoice = (rawVoice.toLowerCase() === 'en' ? '' : rawVoice)
    .replace(/^(af|am|bf|bm)_/i, '')
    .replace(/^./, (c) => c.toUpperCase());
  return cleanVoice ? `${providerLabel} · ${cleanVoice}` : providerLabel;
}

const MAX_STUDIO_CACHE_ENTRIES = 24;
const studioSpeechCache = new Map<string, StudioSpeechClip>();

function getCachedClip(key: string): StudioSpeechClip | undefined {
  const hit = studioSpeechCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency.
  studioSpeechCache.delete(key);
  studioSpeechCache.set(key, hit);
  return hit;
}

function setCachedClip(key: string, clip: StudioSpeechClip): void {
  if (studioSpeechCache.has(key)) {
    studioSpeechCache.delete(key);
  }
  studioSpeechCache.set(key, clip);
  while (studioSpeechCache.size > MAX_STUDIO_CACHE_ENTRIES) {
    const oldestKey = studioSpeechCache.keys().next().value;
    if (oldestKey === undefined) break;
    studioSpeechCache.delete(oldestKey);
  }
}

/** Requests in flight, keyed like the cache, so a hover prefetch and the click share one fetch. */
const inflightStudioSpeech = new Map<string, Promise<StudioSpeechClip | null>>();
/** Server synthesis normally lands in ~4-8s; past this we fall back to device voice. */
const STUDIO_SPEECH_TIMEOUT_MS = 30_000;

async function fetchStudioSpeech(trimmed: string, context: StudioSpeechContext): Promise<StudioSpeechClip | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), STUDIO_SPEECH_TIMEOUT_MS);
  try {
    const res = await fetch(`${BROWSER_API_URL.replace(/\/+$/, '')}/api/v1/tts/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: trimmed, context }),
      signal: ac.signal,
    });
    if (!res.ok) return null;

    const data: unknown = await res.json();
    if (!data || typeof data !== 'object') return null;
    const record = data as Record<string, unknown>;
    const url = typeof record.url === 'string' && record.url.trim() ? record.url.trim() : '';
    if (!record.available || !url) return null;

    const rawDuration = Number(record.duration_sec);
    return {
      url,
      duration_sec: Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0,
      provider: typeof record.provider === 'string' ? record.provider : 'gemini',
      model: typeof record.model === 'string' ? record.model : '',
      voice: typeof record.voice === 'string' ? record.voice : '',
      cached: typeof record.cached === 'boolean' ? record.cached : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Request a studio-grade broadcast MP3 clip from `/api/v1/tts/speak`.
 * Results are cached in a bounded module-level LRU (24 entries) and
 * concurrent requests for the same text share a single network call.
 * The caller's `signal` only detaches the caller — it never cancels a shared
 * synthesis another caller (or a prefetch) is still waiting on.
 * Returns `null` when unavailable, aborted, timed out, or on network error.
 */
export async function requestStudioSpeech(
  text: string,
  context: StudioSpeechContext = 'ask',
  signal?: AbortSignal
): Promise<StudioSpeechClip | null> {
  const trimmed = text.trim();
  if (!trimmed || signal?.aborted) return null;

  const cacheKey = `${context}:${trimmed}`;
  const cached = getCachedClip(cacheKey);
  if (cached) return cached;

  let pending = inflightStudioSpeech.get(cacheKey);
  if (!pending) {
    pending = fetchStudioSpeech(trimmed, context).then((clip) => {
      inflightStudioSpeech.delete(cacheKey);
      if (clip) setCachedClip(cacheKey, clip);
      return clip;
    });
    inflightStudioSpeech.set(cacheKey, pending);
  }

  if (!signal) return pending;
  return new Promise<StudioSpeechClip | null>((resolve) => {
    const onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    pending!.then((clip) => {
      signal.removeEventListener('abort', onAbort);
      resolve(signal.aborted ? null : clip);
    });
  });
}

/**
 * Warm the studio clip on listening intent (hover / focus / touch) so the
 * click usually finds audio ready. Cheap: deduped and cached.
 */
export function prefetchStudioSpeech(text: string, context: StudioSpeechContext = 'ask'): void {
  void requestStudioSpeech(text, context);
}

export function normalizeForSpeech(text: string): string {
  if (!text) return '';
  let out = text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s*[\[\u3010\uff3b]\s*\d+(?:\s*,\s*\d+)*\s*[\]\u3011\uff3d]/g, '')
    .replace(/[*_`#]+/g, '');

  out = out.replace(
    /([$£€])\s*(\d+(?:\.\d+)?)\s*(trillion|billion|million|thousand|tn|bn|mn|b|m|k)\b/gi,
    (_, sym: string, num: string, mag: string) =>
      `${num} ${MAGNITUDE_WORDS[mag.toLowerCase()] ?? mag} ${CURRENCY_NAMES[sym] ?? 'dollars'}`
  );
  out = out.replace(
    /([$£€])\s*(\d[\d,]*(?:\.\d+)?)/g,
    (_, sym: string, num: string) => `${num} ${CURRENCY_NAMES[sym] ?? 'dollars'}`
  );
  out = out.replace(/(\d+(?:\.\d+)?)\s*%/g, '$1 percent');
  out = out.replace(/\b(\d+)\s*h\b/g, '$1 hours');

  out = out
    .replace(/\bU\.S\.A\.(?=\s|$|[,;:])/g, 'United States')
    .replace(/\bU\.S\.(?=\s|$|[,;:])/g, 'US')
    .replace(/\bU\.K\.(?=\s|$|[,;:])/g, 'UK')
    .replace(/\bU\.N\.(?=\s|$|[,;:])/g, 'UN')
    .replace(/\bE\.U\.(?=\s|$|[,;:])/g, 'EU')
    .replace(/\bvs\.\s*/gi, 'versus ')
    .replace(/\bDr\.\s*/g, 'Doctor ')
    .replace(/\bSen\.\s*/g, 'Senator ')
    .replace(/\bRep\.\s*/g, 'Representative ')
    .replace(/\bGov\.\s*/g, 'Governor ')
    .replace(/\bSt\.\s*/g, 'Saint ')
    .replace(/—/g, ', ')
    .replace(/–/g, ' to ')
    .replace(/ · /g, ', ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

/**
 * Rank platform voices so macOS/iOS/Edge/Chrome neural/enhanced anchor voices
 * win over flat legacy robotic voices.
 */
export function pickBestEnglishVoice(): SpeechSynthesisVoice | undefined {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return undefined;

  const score = (v: SpeechSynthesisVoice): number => {
    const lang = v.lang.toLowerCase();
    const name = v.name.toLowerCase();
    if (!lang.startsWith('en')) return -100;
    let pts = 0;
    if (/en[-_](gb|us)/.test(lang)) pts += 20;
    if (/(natural|neural|online|premium|enhanced|studio)/.test(name)) pts += 50;
    if (/(aria|guy|jenny|sonia|ryan|libby|samantha|daniel|serena|martha|karen|moira|google uk english|google us english)/.test(name)) {
      pts += 30;
    }
    if (/(espeak|festival|compact|fred|albert|whisper|trinoids|zarvox)/.test(name)) pts -= 40;
    if (v.localService) pts += 5;
    return pts;
  };

  return [...voices].sort((a, b) => score(b) - score(a))[0];
}

/** Split normalized copy into natural ~190-char clauses so Chrome never drops long utterances. */
export function splitSpeechChunks(text: string): string[] {
  const cleaned = normalizeForSpeech(text);
  const sentences =
    cleaned.match(/[^.!?]+[.!?]+["”’)]*\s*|[^.!?]+$/g) ?? [];
  const chunks: string[] = [];
  for (const raw of sentences) {
    let s = raw.trim();
    while (s.length > 200) {
      const cut = Math.max(s.lastIndexOf('; ', 200), s.lastIndexOf(', ', 200), s.lastIndexOf(' ', 200));
      const at = cut > 70 ? cut + 1 : 200;
      chunks.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    if (s) chunks.push(s);
  }
  return chunks;
}
