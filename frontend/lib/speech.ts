/**
 * Shared client-side broadcast speech normalization & voice selection.
 *
 * Used by both `StoryAudioPlayer` (Web Speech fallback inside the Liquid Glass
 * broadcast dock) and `ListenButton` (Ask the Wire Room answers) so print copy
 * never reads aloud as "open bracket one", "dollar four point two B", or
 * "U dot S dot".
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
