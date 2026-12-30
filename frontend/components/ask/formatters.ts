import type { AskMode } from '@/components/AskProvider';
import { formatModelName } from '@/lib/text';
import {
  AUDIT_STRENGTH_STYLE,
  FLOOR_OPTIONS,
  MAX_THREAD_TURNS,
  MODE_BY_ID,
  REGION_OPTIONS,
  VERDICT_STYLE,
  type AskState,
  type Citation,
  type LiveLeadStory,
  type MinOutlets,
  type StoredSession,
  type SynthesisType,
} from './types';

const RECENT_KEY = 'ultranews:ask:recent';
const DRAFT_KEY = 'ultranews:ask:draft';
const LAST_SCOPE_KEY = 'ultranews:ask:lastScope';
const RECENT_MAX = 5;

export function isAskMode(v: unknown): v is AskMode {
  return v === 'synthesize' || v === 'verify' || v === 'framing' || v === 'timeline';
}

function sessionKey(storySlug: string | null): string {
  return storySlug
    ? `ultranews:ask:session:story:${storySlug}`
    : 'ultranews:ask:session:global';
}

export function readDraft(): string {
  try {
    return window.sessionStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveDraft(value: string): void {
  try {
    if (value) window.sessionStorage.setItem(DRAFT_KEY, value);
    else window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Private mode or storage disabled.
  }
}

export function readRecent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((q): q is string => typeof q === 'string').slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

export function pushRecent(query: string): string[] {
  const next = [query, ...readRecent().filter((q) => q !== query)].slice(0, RECENT_MAX);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private mode errors.
  }
  return next;
}

export function removeRecent(query: string): string[] {
  const next = readRecent().filter((q) => q !== query);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  return next;
}

export function readSession(storySlug: string | null): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(sessionKey(storySlug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (!parsed || typeof parsed !== 'object') return null;
    const mode: AskMode = isAskMode(parsed.mode) ? parsed.mode : 'synthesize';
    const minOutlets: MinOutlets =
      parsed.minOutlets === 2 || parsed.minOutlets === 3 ? parsed.minOutlets : 1;
    return {
      thread: Array.isArray(parsed.thread) ? parsed.thread.slice(-MAX_THREAD_TURNS) : [],
      asked: typeof parsed.asked === 'string' ? parsed.asked : '',
      state: parsed.state && !parsed.state.streaming ? parsed.state : null,
      mode,
      minOutlets,
      region: typeof parsed.region === 'string' ? parsed.region : null,
    };
  } catch {
    return null;
  }
}

export function writeSession(storySlug: string | null, session: StoredSession): void {
  try {
    window.sessionStorage.setItem(
      sessionKey(storySlug),
      JSON.stringify({
        ...session,
        thread: session.thread.slice(-MAX_THREAD_TURNS),
      })
    );
    window.sessionStorage.setItem(LAST_SCOPE_KEY, storySlug ?? '');
  } catch {
    // Storage quota exceeded or private browsing.
  }
}

export function clearSession(storySlug: string | null): void {
  try {
    window.sessionStorage.removeItem(sessionKey(storySlug));
  } catch {
    // Ignore storage errors.
  }
}

export function humanizeToken(raw: string): string {
  return raw
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function formatLatency(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function regionLabel(region: string | null): string {
  if (!region) return 'Global';
  return REGION_OPTIONS.find((r) => r.value === region)?.label ?? humanizeToken(region);
}

export function verdictStyleFor(status: string) {
  return (
    VERDICT_STYLE[status] ?? {
      label: humanizeToken(status || 'Unknown'),
      badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
      dot: 'bg-[var(--foreground-subtle)]',
      cardBorder: 'border-[var(--border-strong)]',
    }
  );
}

export function normalizeCitationBrackets(text: string): string {
  return text.replace(/[\u3010\uff3b]\s*(\d+(?:\s*,\s*\d+)*)\s*[\u3011\uff3d]/g, '[$1]');
}

export function citedNumbers(answer: string): Set<number> {
  const used = new Set<number>();
  const normalized = normalizeCitationBrackets(answer);
  const re = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    for (const raw of match[1].split(',')) {
      const n = Number(raw.trim());
      if (Number.isInteger(n) && n > 0) used.add(n);
    }
  }
  return used;
}

export function filterCited(
  citations: Citation[],
  answer: string,
  synthesisType: SynthesisType
): Citation[] {
  if (synthesisType !== 'llm') return citations;
  const used = citedNumbers(answer);
  if (used.size === 0) return [];
  return citations.filter((c) => used.has(c.n));
}

export function stripInlineMarkdown(text: string): string {
  return normalizeCitationBrackets(text)
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, '')
    .replace(/\*\*|_|`/g, '')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function trimPromptTitle(title: string, maxLen = 68): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).replace(/\s+\S*$/, '').replace(/[,;:—-]+$/, '')}…`;
}

export function buildLiveModeSuggestions(
  mode: AskMode,
  leads: LiveLeadStory[],
  fallback: string[]
): string[] {
  if (!leads.length) return fallback;
  const lead = leads[0];
  const second = leads[1];
  const leadTitle = trimPromptTitle(lead.title, 62);
  const secondTitle = second ? trimPromptTitle(second.title, 58) : null;

  if (mode === 'verify') {
    return [
      `Fact-check: ${leadTitle}`,
      ...(secondTitle ? [`Verify what independent desks confirm on "${secondTitle}"`] : []),
      fallback[2] ?? fallback[0],
    ].slice(0, 3);
  }
  if (mode === 'framing') {
    return [
      `Compare how outlets frame "${leadTitle}"`,
      ...(secondTitle ? [`Where does wording diverge on "${secondTitle}"?`] : []),
      fallback[1] ?? fallback[0],
    ].slice(0, 3);
  }
  if (mode === 'timeline') {
    return [
      `Trace the timeline of "${leadTitle}"`,
      ...(secondTitle ? [`Chronology of "${secondTitle}"`] : []),
      fallback[2] ?? fallback[0],
    ].slice(0, 3);
  }
  return [
    `What do independent newsrooms confirm about "${leadTitle}"?`,
    ...(secondTitle ? [`Brief me on "${secondTitle}"`] : []),
    fallback[0],
  ].slice(0, 3);
}

export function buildMarkdownBrief({
  question,
  mode,
  minOutlets,
  region,
  state,
  citations,
  origin,
}: {
  question: string;
  mode: AskMode;
  minOutlets: MinOutlets;
  region: string | null;
  state: AskState;
  citations: Citation[];
  origin: string;
}): string {
  const modeLabel = MODE_BY_ID[mode].label;
  const floorLabel = FLOOR_OPTIONS.find((f) => f.value === minOutlets)?.label ?? `${minOutlets}+`;
  const lines: string[] = [
    `## ${question}`,
    '',
    `**Desk mode:** ${modeLabel} · **Floor:** ${floorLabel} · **Region:** ${regionLabel(region)}`,
  ];

  if (state.evidenceAudit) {
    const a = state.evidenceAudit;
    const strength =
      AUDIT_STRENGTH_STYLE[a.evidence_strength]?.label ?? humanizeToken(a.evidence_strength);
    const parts = [
      strength,
      `${a.original_origins} original origin${a.original_origins === 1 ? '' : 's'}`,
      ...(a.wire_reprints > 0
        ? [`${a.wire_reprints} wire reprint${a.wire_reprints === 1 ? '' : 's'} collapsed`]
        : []),
      ...(a.disputed_clusters && a.disputed_clusters > 0
        ? [`${a.disputed_clusters} disputed (K=${(a.max_conflict_k ?? 0).toFixed(2)})`]
        : []),
      ...(a.epistemic_summary
        ? [
            `SL b=${a.epistemic_summary.belief.toFixed(2)} u=${a.epistemic_summary.uncertainty.toFixed(2)} d=${a.epistemic_summary.disbelief.toFixed(2)} K=${a.epistemic_summary.conflict_k.toFixed(2)}`,
          ]
        : []),
    ];
    lines.push(`**Evidence Audit:** ${parts.join(' · ')}`);
  }

  if (state.verification) {
    const v = state.verification;
    lines.push(
      `**Claim Verdict:** ${verdictStyleFor(v.expanded_status || v.verdict).label} (Strength: ${humanizeToken(v.evidence_strength)} · Freshness: ${humanizeToken(v.freshness)} · Coverage: ${humanizeToken(v.coverage_completeness)})`
    );
    if (v.syndication_warning) {
      lines.push(`> ${v.syndication_warning}`);
    }
  }

  lines.push('', normalizeCitationBrackets(state.answer).trim());

  if (citations.length > 0) {
    lines.push('', '### Sources');
    for (const c of citations) {
      const counts =
        c.original_reporting_count != null
          ? `${c.original_reporting_count} original / ${c.independent_count} independent`
          : `${c.independent_count} independent`;
      const epSuffix = c.epistemic
        ? ` · b=${c.epistemic.belief.toFixed(2)} u=${c.epistemic.uncertainty.toFixed(2)} K=${c.epistemic.conflict_k.toFixed(2)}`
        : '';
      const proofSuffix = c.proof_hash ? ` · sha256:${c.proof_hash.slice(0, 12)}` : '';
      lines.push(`- [${c.n}] [${c.title}](${origin}/story/${c.slug}) — ${counts}${epSuffix}${proofSuffix}`);
    }
  }

  const metaParts: string[] = [];
  if (state.synthesisType === 'llm' && state.model) metaParts.push(formatModelName(state.model));
  else if (state.synthesisType === 'extractive') metaParts.push('Extractive wire assembly');
  const latency = formatLatency(state.latencyMs);
  if (latency) metaParts.push(latency);
  if (state.cached) metaParts.push('cached');
  if (metaParts.length > 0) {
    lines.push('', `_${metaParts.join(' · ')} — Ultra News Wire Room_`);
  }

  return lines.join('\n').trim();
}

export type AnswerBlock =
  | { kind: 'p'; text: string }
  | { kind: 'h'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'ul'; lines: string[] }
  | { kind: 'ol'; lines: string[] }
  | { kind: 'table'; headers: string[]; rows: string[][] };

function isTableSeparator(line: string): boolean {
  return /^\|?[\s:-]+\|[\s|:-]+\|?$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

export function parseAnswerBlocks(text: string): AnswerBlock[] {
  const rawLines = text.split('\n');
  const blocks: AnswerBlock[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    if (
      line.includes('|') &&
      i + 1 < rawLines.length &&
      isTableSeparator(rawLines[i + 1].trim())
    ) {
      const headers = splitTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < rawLines.length) {
        const rowLine = rawLines[i].trim();
        if (!rowLine || !rowLine.includes('|')) break;
        rows.push(splitTableRow(rowLine));
        i++;
      }
      blocks.push({ kind: 'table', headers, rows });
      continue;
    }

    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ kind: 'h', text: headingMatch[1].trim() });
      i++;
      continue;
    }

    if (line.startsWith('> ')) {
      blocks.push({ kind: 'quote', text: line.slice(2).trim() });
      i++;
      continue;
    }

    if (/^[-*•]\s+/.test(line)) {
      const content = line.replace(/^[-*•]\s+/, '');
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'ul') last.lines.push(content);
      else blocks.push({ kind: 'ul', lines: [content] });
      i++;
      continue;
    }

    const orderedMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (orderedMatch) {
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'ol') last.lines.push(orderedMatch[1]);
      else blocks.push({ kind: 'ol', lines: [orderedMatch[1]] });
      i++;
      continue;
    }

    blocks.push({ kind: 'p', text: line });
    i++;
  }

  return blocks;
}
