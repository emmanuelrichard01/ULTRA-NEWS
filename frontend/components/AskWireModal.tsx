"use client";

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AskSparkle } from './AskTrigger';
import type { AskMode, AskRequest } from './AskProvider';
import CorroborationMeter from './CorroborationMeter';
import { GlassSlidingLens, useGlassPointer } from './LiquidGlass';
import { SourceLogoStack } from './SourceLogo';
import ListenButton from './story/ListenButton';
import VoiceInput from './VoiceInput';
import { BROWSER_API_URL } from '@/lib/api';
import { formatModelName } from '@/lib/text';
import { relativeTime } from '@/lib/time';
import { ArrowRight, CheckIcon } from '@/components/icons';

/**
 * The Wire Room v2 — Ultra News's grounded investigative journalism AI desk.
 *
 * Every surface in the product reports measured facts. This is the one place a
 * machine synthesizes prose, so every answer is built for auditability:
 *   - Analytical modes: Brief, Fact-Check, Framing, Timeline
 *   - Corroboration floor control: Any wire (1) · 2+ Confirmed · 3+ Record
 *   - Live multi-stage SSE pipeline trace (parse → retrieve → audit → verify → synthesize)
 *   - Evidence audit provenance header (strength, original origins, collapsed reprints, regions)
 *   - Inline Atomic Claim Verdict Card when verification runs
 *   - Interactive [n] citation chips with live floating preview tooltips & synced source cards
 *   - Dynamic grounded follow-up chips + 5-turn sessionStorage-persisted research threads
 *   - Utility bar: Copy Cited Markdown Brief, Listen, Open in /verify Workbench
 */

type SynthesisType = 'llm' | 'extractive';
type MinOutlets = 1 | 2 | 3;
type EvidenceStrength = 'high' | 'moderate' | 'limited' | 'insufficient';

interface Citation {
  n: number;
  slug: string;
  title: string;
  independent_count: number;
  original_reporting_count?: number;
  wire_reprints?: number;
  outlets: string[];
  regions?: string[];
  first_seen_at: string | null;
  image_url: string | null;
}

interface EvidenceAudit {
  stories_scanned: number;
  total_publishers: number;
  original_origins: number;
  wire_reprints: number;
  regions: string[];
  evidence_strength: EvidenceStrength;
  min_outlets_applied: number;
}

interface VerificationSubClaim {
  text: string;
  status: string;
  expanded_status: string;
  evidence_strength: string;
  independence_group_count: number;
}

interface VerificationResult {
  verdict: string;
  expanded_status: string;
  evidence_strength: string;
  freshness: string;
  coverage_completeness: string;
  note: string;
  syndication_warning?: string | null;
  sub_claims: VerificationSubClaim[];
}

interface PipelineStage {
  stage: string;
  label: string;
  detail?: string;
  done: boolean;
}

interface AskState {
  answer: string;
  sources: string[];
  citations: Citation[];
  synthesisType: SynthesisType;
  answerMode: AskMode;
  model: string | null;
  latencyMs: number | null;
  cached: boolean;
  streaming: boolean;
  stages: PipelineStage[];
  evidenceAudit: EvidenceAudit | null;
  verification: VerificationResult | null;
  followups: string[];
  degradedReason: string | null;
  truncatedReason: string | null;
}

interface Turn {
  q: string;
  answer: string;
  citations: Citation[];
  mode: AskMode;
  evidenceAudit: EvidenceAudit | null;
  verification: VerificationResult | null;
}

interface StoredSession {
  thread: Turn[];
  asked: string;
  state: AskState | null;
  mode: AskMode;
  minOutlets: MinOutlets;
  region: string | null;
}

interface CitePreviewState {
  cite: Citation;
  left: number;
  top: number;
  width: number;
  placeBelow: boolean;
}

const MAX_THREAD_TURNS = 5;
const BACKEND_HISTORY_LIMIT = 5;

const EMPTY_STATE = (mode: AskMode): AskState => ({
  answer: '',
  sources: [],
  citations: [],
  synthesisType: 'llm',
  answerMode: mode,
  model: null,
  latencyMs: null,
  cached: false,
  streaming: true,
  stages: [],
  evidenceAudit: null,
  verification: null,
  followups: [],
  degradedReason: null,
  truncatedReason: null,
});

const MODE_OPTIONS: {
  id: AskMode;
  label: string;
  submitLabel: string;
  placeholder: string;
  storyPlaceholder: string;
  description: string;
}[] = [
  {
    id: 'synthesize',
    label: 'Brief',
    submitLabel: 'Ask',
    placeholder: 'Ask what the wire is reporting…',
    storyPlaceholder: 'Ask about this story…',
    description: 'Grounded multi-outlet wire synthesis',
  },
  {
    id: 'verify',
    label: 'Fact-Check',
    submitLabel: 'Verify',
    placeholder: 'Paste a claim or headline to fact-check…',
    storyPlaceholder: 'Check a specific claim from this story…',
    description: 'Atomic claim verification with inline verdict card',
  },
  {
    id: 'framing',
    label: 'Framing',
    submitLabel: 'Compare',
    placeholder: 'Compare how outlets frame a topic or event…',
    storyPlaceholder: 'Compare outlet wording and emphasis on this story…',
    description: 'Side-by-side newsroom word-choice & slant audit',
  },
  {
    id: 'timeline',
    label: 'Timeline',
    submitLabel: 'Trace',
    placeholder: 'Trace the chronology of a developing story…',
    storyPlaceholder: 'Trace event vs reporting sequence for this story…',
    description: 'Chronological event vs reporting sequence',
  },
];

const MODE_BY_ID: Record<AskMode, (typeof MODE_OPTIONS)[number]> = {
  synthesize: MODE_OPTIONS[0],
  verify: MODE_OPTIONS[1],
  framing: MODE_OPTIONS[2],
  timeline: MODE_OPTIONS[3],
};

const FLOOR_OPTIONS: { value: MinOutlets; label: string; hint: string; activeClass: string }[] = [
  {
    value: 1,
    label: 'Any wire',
    hint: 'Include single-source dispatches alongside corroborated stories',
    activeClass:
      'border-[var(--foreground)]/40 bg-[var(--foreground)] text-[var(--background)]',
  },
  {
    value: 2,
    label: '2+ Confirmed',
    hint: 'Require at least 2 independent outlets',
    activeClass:
      'border-[var(--signal-amber)]/55 bg-[var(--signal-amber)]/15 text-[var(--signal-amber)]',
  },
  {
    value: 3,
    label: '3+ Record',
    hint: 'Require 3 or more independent outlets on the record',
    activeClass:
      'border-[var(--verified-teal)]/55 bg-[var(--verified-teal)]/15 text-[var(--verified-teal)]',
  },
];

const SUGGESTIONS_BY_MODE: Record<AskMode, string[]> = {
  synthesize: [
    'What happened today that several outlets confirm?',
    'Any news on interest rates?',
    'What is still unconfirmed about the biggest story right now?',
  ],
  verify: [
    'Are rumors of an emergency central bank rate move confirmed?',
    'Check what multiple wires confirm about the biggest story today',
    'Which claims in today’s top headlines remain single-source?',
  ],
  framing: [
    'Compare how outlets are framing today’s biggest story',
    'Where does newsroom wording diverge on economic policy?',
    'Contrast regional coverage on global trade and tariffs',
  ],
  timeline: [
    'Timeline of today’s most corroborated story',
    'Trace how the biggest developing story unfolded',
    'Sequence confirmed events vs late wire updates today',
  ],
};

const STORY_SUGGESTIONS_BY_MODE: Record<AskMode, string[]> = {
  synthesize: [
    'What do the outlets agree on?',
    'Where does the coverage disagree?',
    'What is still unconfirmed?',
  ],
  verify: [
    'Which key facts here are independently corroborated?',
    'What assertions rely on a single source or official statement?',
    'Are there any disputed figures or dates in this reporting?',
  ],
  framing: [
    'How do the headlines differ across publishers?',
    'What facts do some outlets emphasize that others omit?',
    'Compare attribution and certainty language across sources',
  ],
  timeline: [
    'Put the key events in chronological order',
    'Which outlet reported this first, and what followed?',
    'What changed between the earliest and latest dispatches?',
  ],
};

const WAITING_STAGES = [
  'Parsing investigative query…',
  'Searching clustered coverage…',
  'Auditing syndication & origins…',
  'Preparing grounded brief…',
];
const STAGE_INTERVAL_MS = 1600;

const VERDICT_STYLE: Record<string, { label: string; badge: string; dot: string; cardBorder: string }> = {
  corroborated: {
    label: 'Corroborated',
    badge: 'border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]',
    dot: 'bg-[var(--verified-teal)]',
    cardBorder: 'border-[var(--verified-teal)]/40',
  },
  developing: {
    label: 'Developing',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
    dot: 'bg-[var(--signal-amber)]',
    cardBorder: 'border-[var(--signal-amber)]/40',
  },
  partially_supported: {
    label: 'Partially supported',
    badge: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
    dot: 'bg-[var(--signal-amber)]',
    cardBorder: 'border-[var(--signal-amber)]/40',
  },
  disputed: {
    label: 'Disputed',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
    dot: 'bg-[var(--wire-red)]',
    cardBorder: 'border-[var(--wire-red)]/40',
  },
  contradicted: {
    label: 'Contradicted',
    badge: 'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
    dot: 'bg-[var(--wire-red)]',
    cardBorder: 'border-[var(--wire-red)]/40',
  },
  unsupported: {
    label: 'Attributed only',
    badge: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
    dot: 'bg-[var(--foreground-subtle)]',
    cardBorder: 'border-[var(--border-strong)]',
  },
  single_source_unconfirmed: {
    label: 'Single source',
    badge: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
    dot: 'bg-[var(--foreground-subtle)]',
    cardBorder: 'border-[var(--border-strong)]',
  },
  not_seen_on_wire: {
    label: 'Not seen on wire',
    badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-subtle)]',
    dot: 'bg-[var(--foreground-subtle)]',
    cardBorder: 'border-[var(--border-strong)]',
  },
};

const AUDIT_STRENGTH_STYLE: Record<EvidenceStrength, { label: string; className: string }> = {
  high: {
    label: 'High strength',
    className: 'border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]',
  },
  moderate: {
    label: 'Moderate strength',
    className: 'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
  },
  limited: {
    label: 'Limited strength',
    className: 'border-[var(--signal-amber)]/35 bg-[var(--surface)] text-[var(--signal-amber)]',
  },
  insufficient: {
    label: 'Insufficient wire',
    className: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
  },
};

const RECENT_KEY = 'ultranews:ask:recent';
const DRAFT_KEY = 'ultranews:ask:draft';
const LAST_SCOPE_KEY = 'ultranews:ask:lastScope';
const RECENT_MAX = 5;

function sessionKey(storySlug: string | null): string {
  return storySlug
    ? `ultranews:ask:session:story:${storySlug}`
    : 'ultranews:ask:session:global';
}

function readDraft(): string {
  try {
    return window.sessionStorage.getItem(DRAFT_KEY) ?? '';
  } catch {
    return '';
  }
}

function saveDraft(value: string): void {
  try {
    if (value) window.sessionStorage.setItem(DRAFT_KEY, value);
    else window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Private mode or storage disabled.
  }
}

function readRecent(): string[] {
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

function pushRecent(query: string): string[] {
  const next = [query, ...readRecent().filter((q) => q !== query)].slice(0, RECENT_MAX);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private mode or storage disabled — recents are a convenience only.
  }
  return next;
}

function readSession(storySlug: string | null): StoredSession | null {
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

function writeSession(storySlug: string | null, session: StoredSession): void {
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
    // Storage quota exceeded or private browsing — skip silently.
  }
}

function clearSession(storySlug: string | null): void {
  try {
    window.sessionStorage.removeItem(sessionKey(storySlug));
  } catch {
    // Ignore storage errors.
  }
}

function isAskMode(v: unknown): v is AskMode {
  return v === 'synthesize' || v === 'verify' || v === 'framing' || v === 'timeline';
}

function humanizeToken(raw: string): string {
  return raw
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

function formatLatency(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function verdictStyleFor(status: string) {
  return (
    VERDICT_STYLE[status] ?? {
      label: humanizeToken(status || 'Unknown'),
      badge: 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
      dot: 'bg-[var(--foreground-subtle)]',
      cardBorder: 'border-[var(--border-strong)]',
    }
  );
}

// ==========================================================================
// Answer parsing & rendering (safe, no raw HTML / external markdown embeds)
// ==========================================================================

function normalizeCitationBrackets(text: string): string {
  return text.replace(/[\u3010\uff3b]\s*(\d+(?:\s*,\s*\d+)*)\s*[\u3011\uff3d]/g, '[$1]');
}

function citedNumbers(answer: string): Set<number> {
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

/**
 * Keep only stories actually cited in an LLM answer so pure abstentions never
 * flash or display unrelated distractor cards underneath.
 */
function filterCited(citations: Citation[], answer: string, synthesisType: SynthesisType): Citation[] {
  if (synthesisType !== 'llm') return citations;
  const used = citedNumbers(answer);
  if (used.size === 0) return [];
  return citations.filter((c) => used.has(c.n));
}

function stripInlineMarkdown(text: string): string {
  return normalizeCitationBrackets(text)
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, '')
    .replace(/\*\*|_|`/g, '')
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildMarkdownBrief({
  question,
  mode,
  minOutlets,
  state,
  citations,
  origin,
}: {
  question: string;
  mode: AskMode;
  minOutlets: MinOutlets;
  state: AskState;
  citations: Citation[];
  origin: string;
}): string {
  const modeLabel = MODE_BY_ID[mode].label;
  const floorLabel = FLOOR_OPTIONS.find((f) => f.value === minOutlets)?.label ?? `${minOutlets}+`;
  const lines: string[] = [
    `## ${question}`,
    '',
    `**Desk mode:** ${modeLabel} · **Corroboration floor:** ${floorLabel}`,
  ];

  if (state.evidenceAudit) {
    const a = state.evidenceAudit;
    const strength = AUDIT_STRENGTH_STYLE[a.evidence_strength]?.label ?? humanizeToken(a.evidence_strength);
    const parts = [
      strength,
      `${a.original_origins} original origin${a.original_origins === 1 ? '' : 's'}`,
      ...(a.wire_reprints > 0
        ? [`${a.wire_reprints} wire reprint${a.wire_reprints === 1 ? '' : 's'} collapsed`]
        : []),
      ...(a.regions.length > 0 ? [`Regions: ${a.regions.join(', ')}`] : []),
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
      const regionSuffix = c.regions && c.regions.length > 0 ? ` · ${c.regions.join(', ')}` : '';
      lines.push(`- [${c.n}] [${c.title}](${origin}/story/${c.slug}) — ${counts}${regionSuffix}`);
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

function renderInline(
  text: string,
  keyPrefix: string,
  citations: Map<number, Citation>,
  onCite: (n: number | null, cite?: Citation, el?: HTMLElement | null) => void,
  activeCite: number | null,
  onCiteClick?: () => void
) {
  const normalized = normalizeCitationBrackets(text).replace(
    /\s*(\[\d+(?:\s*,\s*\d+)*\])\s*([,.;:!?])/g,
    '$1$2'
  );
  return normalized
    .split(/(\*\*[^*]+\*\*|_[^_\s][^_]*_|`[^`]+`|\[\d+(?:\s*,\s*\d+)*\])/g)
    .map((part, i) => {
      const key = `${keyPrefix}-${i}`;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={key} className="font-semibold text-[var(--foreground)]">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
        return (
          <em key={key} className="text-[var(--foreground-muted)]">
            {part.slice(1, -1)}
          </em>
        );
      }
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code
            key={key}
            className="font-data rounded bg-[var(--surface-sunken)] px-1 py-0.5 text-[0.88em] text-[var(--foreground)]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      const citeMatch = part.match(/^\[(\d+(?:\s*,\s*\d+)*)\]$/);
      if (citeMatch) {
        const numbers = citeMatch[1].split(',').map((n) => Number(n.trim()));
        return (
          <Fragment key={key}>
            {numbers.map((n) => {
              const cite = citations.get(n);
              if (!cite) return null;
              return (
                <Link
                  key={n}
                  href={`/story/${cite.slug}`}
                  onClick={onCiteClick}
                  className="cite-chip"
                  data-active={activeCite === n}
                  onMouseEnter={(e) => onCite(n, cite, e.currentTarget)}
                  onMouseLeave={() => onCite(null)}
                  onFocus={(e) => onCite(n, cite, e.currentTarget)}
                  onBlur={() => onCite(null)}
                  aria-label={`Source ${n}: ${cite.title}`}
                >
                  {n}
                </Link>
              );
            })}
          </Fragment>
        );
      }
      return <span key={key}>{part}</span>;
    });
}

type AnswerBlock =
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

function parseAnswerBlocks(text: string): AnswerBlock[] {
  const rawLines = text.split('\n');
  const blocks: AnswerBlock[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    // Markdown pipe table (useful for Framing side-by-side audits)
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

    // Subheadings
    const headingMatch = line.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ kind: 'h', text: headingMatch[1].trim() });
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith('> ')) {
      blocks.push({ kind: 'quote', text: line.slice(2).trim() });
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(line)) {
      const content = line.replace(/^[-*•]\s+/, '');
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'ul') last.lines.push(content);
      else blocks.push({ kind: 'ul', lines: [content] });
      i++;
      continue;
    }

    // Ordered list (common in Timeline mode)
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

function AnswerBody({
  text,
  citations,
  streaming,
  onCite,
  activeCite,
  onCiteClick,
  compact = false,
}: {
  text: string;
  citations: Citation[];
  streaming: boolean;
  onCite: (n: number | null, cite?: Citation, el?: HTMLElement | null) => void;
  activeCite: number | null;
  onCiteClick?: () => void;
  compact?: boolean;
}) {
  const byNumber = useMemo(() => new Map(citations.map((c) => [c.n, c])), [citations]);
  const blocks = useMemo(() => parseAnswerBlocks(text), [text]);

  return (
    <div
      className={`${compact ? 'text-body-sm space-y-2.5' : 'text-[15.5px] leading-[1.68] space-y-3.5 sm:text-[16px]'} min-w-0 text-[var(--foreground)]`}
    >
      {blocks.map((block, bi) => {
        const isLast = bi === blocks.length - 1;
        if (block.kind === 'h') {
          return (
            <h4
              key={bi}
              className="font-data pt-1 text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-muted)]"
            >
              {renderInline(block.text, `h-${bi}`, byNumber, onCite, activeCite, onCiteClick)}
            </h4>
          );
        }
        if (block.kind === 'quote') {
          return (
            <blockquote
              key={bi}
              className={`border-l-2 border-[var(--border-strong)] pl-3.5 text-[var(--foreground-muted)] ${streaming && isLast ? 'stream-caret' : ''}`}
            >
              {renderInline(block.text, `q-${bi}`, byNumber, onCite, activeCite, onCiteClick)}
            </blockquote>
          );
        }
        if (block.kind === 'table') {
          return (
            <div
              key={bi}
              data-scroll-lock="true"
              className="overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--surface-elevated)]/65"
            >
              <table className="w-full min-w-[420px] border-collapse text-left text-[13px] leading-snug">
                <thead className="border-b border-[var(--border)] bg-[var(--surface)]/70">
                  <tr>
                    {block.headers.map((h, hi) => (
                      <th
                        key={hi}
                        className="font-data px-3 py-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-muted)]"
                      >
                        {renderInline(h, `th-${bi}-${hi}`, byNumber, onCite, activeCite, onCiteClick)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {row.map((cell, ci) => (
                        <td
                          key={ci}
                          className={`px-3 py-2 align-top ${ci === 0 ? 'font-medium text-[var(--foreground)]' : 'text-[var(--foreground-muted)]'}`}
                        >
                          {renderInline(cell, `td-${bi}-${ri}-${ci}`, byNumber, onCite, activeCite, onCiteClick)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.kind === 'ul') {
          return (
            <ul key={bi} className="space-y-2">
              {block.lines.map((line, li) => (
                <li key={li} className="flex gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mt-[0.68em] h-1 w-1 shrink-0 rounded-full bg-[var(--foreground-subtle)]"
                  />
                  <span
                    className={`min-w-0 flex-1 ${streaming && isLast && li === block.lines.length - 1 ? 'stream-caret' : ''}`}
                  >
                    {renderInline(line, `${bi}-${li}`, byNumber, onCite, activeCite, onCiteClick)}
                  </span>
                </li>
              ))}
            </ul>
          );
        }
        if (block.kind === 'ol') {
          return (
            <ol key={bi} className="space-y-2.5 border-l border-[var(--border)] pl-4">
              {block.lines.map((line, li) => (
                <li key={li} className="relative flex gap-2.5">
                  <span className="font-data mt-[0.2em] shrink-0 text-[11px] font-semibold tabular-nums text-[var(--accent)]">
                    {String(li + 1).padStart(2, '0')}
                  </span>
                  <span
                    className={`min-w-0 flex-1 ${streaming && isLast && li === block.lines.length - 1 ? 'stream-caret' : ''}`}
                  >
                    {renderInline(line, `ol-${bi}-${li}`, byNumber, onCite, activeCite, onCiteClick)}
                  </span>
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={bi} className={streaming && isLast ? 'stream-caret' : ''}>
            {renderInline(block.text, String(bi), byNumber, onCite, activeCite, onCiteClick)}
          </p>
        );
      })}
      {blocks.length === 0 && streaming && <p className="stream-caret" aria-hidden="true" />}
    </div>
  );
}

// ==========================================================================
// Focused sub-components
// ==========================================================================

function ModeSelector({
  value,
  onChange,
  disabled,
}: {
  value: AskMode;
  onChange: (mode: AskMode) => void;
  disabled?: boolean;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label="Research mode"
      className="glass-track pb-scrollbar relative inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[var(--radius-pill)] p-[3px]"
    >
      <GlassSlidingLens containerRef={trackRef} activeKey={value} variant="pill" />
      {MODE_OPTIONS.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            title={opt.description}
            onClick={() => onChange(opt.id)}
            className={`relative z-[1] shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] px-2.5 py-1.5 text-[11.5px] font-medium leading-none transition-colors duration-[140ms] ease-[var(--ease-out)] disabled:opacity-50 sm:px-3 ${
              active
                ? 'text-[var(--inverse-foreground)]'
                : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function CorroborationSelector({
  value,
  onChange,
  disabled,
}: {
  value: MinOutlets;
  onChange: (v: MinOutlets) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="Minimum corroboration threshold"
      className="flex flex-wrap items-center gap-1"
    >
      {FLOOR_OPTIONS.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            title={opt.hint}
            onClick={() => onChange(opt.value)}
            className={`font-data shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] border px-2.5 py-1 text-[10.5px] font-medium leading-none transition-[border-color,background-color,color,transform] duration-[140ms] ease-[var(--ease-out)] active:scale-[0.97] disabled:opacity-50 ${
              active
                ? opt.activeClass
                : 'border-[var(--border)] bg-transparent text-[var(--foreground-subtle)] hover:border-[var(--border-strong)] hover:text-[var(--foreground-muted)]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

function PipelineTrace({
  stages,
  streaming,
  hasText,
  waitingText,
}: {
  stages: PipelineStage[];
  streaming: boolean;
  hasText: boolean;
  waitingText: string;
}) {
  const [expanded, setExpanded] = useState(false);

  // While streaming before text begins, show the live broadsheet telemetry rows.
  if (streaming && !hasText) {
    if (stages.length === 0) {
      return (
        <div aria-busy="true" className="space-y-4">
          <p className="font-data flex items-center gap-2.5 text-[11.5px] text-[var(--foreground-muted)]">
            <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent)]" />
            </span>
            <span>{waitingText}</span>
          </p>
          <div className="space-y-2.5">
            <div className="skeleton h-3.5 w-full rounded-full" />
            <div className="skeleton h-3.5 w-10/12 rounded-full" />
            <div className="skeleton h-3.5 w-7/12 rounded-full" />
          </div>
        </div>
      );
    }

    return (
      <div
        aria-busy="true"
        className="rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)]/60 px-3.5 py-3"
      >
        <ol className="space-y-1.5">
          {stages.map((s) => (
            <li key={s.stage} className="font-data flex min-w-0 items-baseline gap-2 text-[11.5px] leading-snug">
              {s.done ? (
                <CheckIcon size={12} className="mt-0.5 shrink-0 text-[var(--verified-teal)]" />
              ) : (
                <span className="relative mt-[3px] flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-55" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent)]" />
                </span>
              )}
              <span className={s.done ? 'text-[var(--foreground-muted)]' : 'font-medium text-[var(--foreground)]'}>
                {s.label}
              </span>
              {s.detail && (
                <span className="truncate text-[10.5px] text-[var(--foreground-subtle)]">
                  · {s.detail}
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="mt-3 space-y-2">
          <div className="skeleton h-3 w-full rounded-full" />
          <div className="skeleton h-3 w-8/12 rounded-full" />
        </div>
      </div>
    );
  }

  // Once text starts arriving (or completes), collapse to a quiet hairline toggle.
  if (stages.length === 0) return null;

  const lastSummary = stages
    .filter((s) => s.label)
    .slice(-1)[0]?.label;

  return (
    <div className="text-[11px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="font-data inline-flex max-w-full items-center gap-1.5 rounded-[var(--radius-pill)] text-[var(--foreground-subtle)] transition-colors hover:text-[var(--foreground-muted)]"
      >
        <CheckIcon size={11} className="shrink-0 text-[var(--verified-teal)]" />
        <span className="truncate">
          Pipeline trace ({stages.length} stage{stages.length === 1 ? '' : 's'}
          {lastSummary ? ` · ${lastSummary}` : ''})
        </span>
        <span aria-hidden="true" className="shrink-0 text-[10px]">
          {expanded ? '▴' : '▾'}
        </span>
      </button>

      {expanded && (
        <ol className="mt-2 space-y-1 border-l border-[var(--border)] pl-3">
          {stages.map((s) => (
            <li key={s.stage} className="font-data flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[11px] leading-snug text-[var(--foreground-muted)]">
              <CheckIcon size={10} className="shrink-0 text-[var(--verified-teal)]" />
              <span>{s.label}</span>
              {s.detail && <span className="text-[var(--foreground-subtle)]">· {s.detail}</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function EvidenceAuditBar({ audit }: { audit: EvidenceAudit }) {
  const strengthStyle =
    AUDIT_STRENGTH_STYLE[audit.evidence_strength] ?? AUDIT_STRENGTH_STYLE.limited;

  return (
    <div
      aria-label="Evidence audit provenance"
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-y border-[var(--border)] bg-[var(--surface)]/55 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span
          className={`font-data rounded-full border px-2 py-0.5 text-[10.5px] font-semibold leading-none ${strengthStyle.className}`}
        >
          {strengthStyle.label}
        </span>
        <span className="font-data text-[11px] font-medium tabular-nums text-[var(--verified-teal)]">
          {audit.original_origins} original {audit.original_origins === 1 ? 'origin' : 'origins'}
        </span>
        {audit.wire_reprints > 0 && (
          <span className="font-data text-[11px] font-medium tabular-nums text-[var(--signal-amber)]">
            {audit.wire_reprints} wire {audit.wire_reprints === 1 ? 'reprint' : 'reprints'} collapsed
          </span>
        )}
        {audit.regions.length > 0 && (
          <span
            title={`Regions: ${audit.regions.join(', ')}`}
            className="font-data text-[11px] tabular-nums text-[var(--foreground-muted)]"
          >
            {audit.regions.length} {audit.regions.length === 1 ? 'region' : 'regions'}
          </span>
        )}
      </div>

      <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
        {audit.stories_scanned} {audit.stories_scanned === 1 ? 'cluster' : 'clusters'} ·{' '}
        {audit.total_publishers} {audit.total_publishers === 1 ? 'outlet' : 'outlets'}
        {audit.min_outlets_applied > 1 ? ` · ≥${audit.min_outlets_applied} floor` : ''}
      </span>
    </div>
  );
}

function ClaimVerdictCard({
  result,
  query,
  onNavigate,
}: {
  result: VerificationResult;
  query: string;
  onNavigate: () => void;
}) {
  const style = verdictStyleFor(result.expanded_status || result.verdict);

  return (
    <section
      aria-label="Atomic claim verdict"
      className={`overflow-hidden rounded-[12px] border bg-[var(--surface-elevated)]/90 ${style.cardBorder}`}
    >
      <div className="space-y-3 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-data inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[var(--foreground-subtle)]">
              <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`} />
              Claim verdict
            </span>
            <span
              className={`font-data rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-none ${style.badge}`}
            >
              {style.label}
            </span>
          </div>
          <Link
            href={`/verify?q=${encodeURIComponent(query)}`}
            onClick={onNavigate}
            data-cursor="verify"
            className="font-data group inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] transition-opacity duration-[150ms] ease-[var(--ease-out)] hover:opacity-80"
          >
            Open full audit in /verify
            <ArrowRight size={11} className="nudge-arrow" />
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          <span className="font-data text-[var(--foreground-subtle)]">
            Strength:{' '}
            <strong className="font-semibold text-[var(--foreground)]">
              {humanizeToken(result.evidence_strength)}
            </strong>
          </span>
          <span className="font-data text-[var(--foreground-subtle)]">
            Freshness:{' '}
            <strong className="font-semibold text-[var(--foreground)]">
              {humanizeToken(result.freshness)}
            </strong>
          </span>
          <span className="font-data text-[var(--foreground-subtle)]">
            Coverage:{' '}
            <strong className="font-semibold text-[var(--foreground)]">
              {humanizeToken(result.coverage_completeness)}
            </strong>
          </span>
        </div>

        {result.note && (
          <p className="text-[13px] leading-relaxed text-[var(--foreground-muted)]">
            {result.note}
          </p>
        )}

        {result.syndication_warning && (
          <p className="font-data rounded-[8px] border border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/10 px-2.5 py-1.5 text-[11px] leading-snug text-[var(--signal-amber)]">
            {result.syndication_warning}
          </p>
        )}

        {result.sub_claims.length > 0 && (
          <ol className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-1">
            {result.sub_claims.map((sc, i) => {
              const scStyle = verdictStyleFor(sc.expanded_status || sc.status);
              return (
                <li key={`${i}-${sc.text.slice(0, 24)}`} className="py-2.5 first:pt-2 last:pb-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      #{i + 1}
                    </span>
                    <span
                      className={`font-data rounded-full border px-2 py-0.5 text-[10px] font-medium leading-none ${scStyle.badge}`}
                    >
                      {scStyle.label}
                    </span>
                    <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      {sc.independence_group_count}{' '}
                      {sc.independence_group_count === 1 ? 'origin' : 'origins'}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] leading-snug text-[var(--foreground)]">
                    {sc.text}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}

function CitationCard({
  cite,
  active,
  onHover,
  onClose,
}: {
  cite: Citation;
  active: boolean;
  onHover: (n: number | null) => void;
  onClose: () => void;
}) {
  const glassPointer = useGlassPointer<HTMLAnchorElement>();
  const regions = cite.regions ?? [];
  const hasOriginBreakdown =
    typeof cite.original_reporting_count === 'number' &&
    cite.original_reporting_count !== cite.independent_count;

  return (
    <Link
      href={`/story/${cite.slug}`}
      onClick={onClose}
      onMouseEnter={() => onHover(cite.n)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(cite.n)}
      onBlur={() => onHover(null)}
      data-cursor="read"
      {...glassPointer}
      data-active={active}
      className="glass-card group flex h-full gap-2.5 rounded-[14px] p-3 data-[active=true]:border-[var(--accent)] data-[active=true]:shadow-[var(--shadow-md)]"
    >
      <span className="cite-chip !mx-0 mt-0.5 shrink-0" data-active={active}>
        {cite.n}
      </span>
      <div className="min-w-0 flex-1">
        <span className="headline-link text-body-sm line-clamp-2 font-medium leading-snug text-[var(--foreground)]">
          {cite.title}
        </span>

        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <CorroborationMeter outlets={cite.independent_count} size="sm" />
          {cite.outlets && cite.outlets.length > 0 && (
            <SourceLogoStack
              sources={cite.outlets}
              totalCount={cite.independent_count}
              max={4}
              size="xs"
            />
          )}
          {hasOriginBreakdown && (
            <span className="font-data text-[10.5px] tabular-nums text-[var(--verified-teal)]">
              {cite.original_reporting_count} orig / {cite.independent_count} total
            </span>
          )}
          {cite.wire_reprints != null && cite.wire_reprints > 0 && (
            <span className="font-data text-[10.5px] tabular-nums text-[var(--signal-amber)]">
              {cite.wire_reprints} reprint{cite.wire_reprints === 1 ? '' : 's'}
            </span>
          )}
          {cite.first_seen_at && (
            <span
              className="font-data text-[10.5px] text-[var(--foreground-subtle)]"
              suppressHydrationWarning
            >
              {relativeTime(new Date(cite.first_seen_at))}
            </span>
          )}
        </div>

        {regions.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {regions.slice(0, 3).map((region) => (
              <span
                key={region}
                className="font-data rounded border border-[var(--border)] bg-[var(--surface)]/75 px-1.5 py-0.5 text-[10px] uppercase tracking-[0.04em] text-[var(--foreground-subtle)]"
              >
                {region}
              </span>
            ))}
            {regions.length > 3 && (
              <span className="font-data px-1 py-0.5 text-[10px] text-[var(--foreground-subtle)]">
                +{regions.length - 3}
              </span>
            )}
          </div>
        )}
      </div>
    </Link>
  );
}

// ==========================================================================
// Main Dialog
// ==========================================================================

export default function AskWireModal({
  isOpen,
  onClose,
  request,
}: {
  isOpen: boolean;
  onClose: () => void;
  request: AskRequest;
}) {
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState('');
  const [scope, setScope] = useState<{ slug: string; title: string } | null>(null);
  const [researchMode, setResearchMode] = useState<AskMode>('synthesize');
  const [minOutlets, setMinOutlets] = useState<MinOutlets>(1);
  const [regionFilter, setRegionFilter] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [state, setState] = useState<AskState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waitingStage, setWaitingStage] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [activeCite, setActiveCite] = useState<number | null>(null);
  const [citePreview, setCitePreview] = useState<CitePreviewState | null>(null);
  const [copied, setCopied] = useState(false);
  const [thread, setThread] = useState<Turn[]>([]);
  const [followQuery, setFollowQuery] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const currentRef = useRef<HTMLParagraphElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const handledRequest = useRef<number>(0);

  // Mobile swipe-to-dismiss handle
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);
  const onHandleDown = (e: React.PointerEvent) => {
    dragStart.current = e.clientY;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onHandleMove = (e: React.PointerEvent) => {
    if (dragStart.current === null) return;
    setDragY(Math.max(0, e.clientY - dragStart.current));
  };
  const onHandleUp = () => {
    if (dragStart.current === null) return;
    dragStart.current = null;
    if (dragY > Math.min(160, window.innerHeight * 0.25)) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  // Waiting narration shown only until the first real SSE stage event arrives.
  useEffect(() => {
    if (!loading) return;
    const id = setInterval(() => {
      setWaitingStage((s) => Math.min(s + 1, WAITING_STAGES.length - 1));
    }, STAGE_INTERVAL_MS);
    return () => {
      clearInterval(id);
      setWaitingStage(0);
    };
  }, [loading]);

  // Abort any in-flight stream when closed or unmounted, preserving sessionStorage!
  useEffect(() => {
    if (isOpen) return;
    abortRef.current?.abort();
    const t = setTimeout(() => {
      setLoading(false);
      setCitePreview(null);
      setActiveCite(null);
      setState((prev) => {
        if (!prev?.streaming) return prev;
        return prev.answer
          ? {
              ...prev,
              streaming: false,
              truncatedReason: prev.truncatedReason ?? 'Stream paused when the dialog closed.',
            }
          : null;
      });
    }, 0);
    return () => clearTimeout(t);
  }, [isOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Persist completed research state per scope in sessionStorage.
  useEffect(() => {
    if (!isOpen) return;
    if (state?.streaming) return;
    if (thread.length === 0 && !state) return;
    writeSession(scope?.slug ?? null, {
      thread,
      asked,
      state,
      mode: researchMode,
      minOutlets,
      region: regionFilter,
    });
  }, [isOpen, scope, thread, asked, state, researchMode, minOutlets, regionFilter]);

  // Escape closes; Tab is trapped inside; background page scroll locked.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, onClose]);

  const showCitePreview = useCallback((cite?: Citation, el?: HTMLElement | null) => {
    if (!cite || !el || !dialogRef.current) {
      setCitePreview(null);
      return;
    }
    const dRect = dialogRef.current.getBoundingClientRect();
    const aRect = el.getBoundingClientRect();
    const width = Math.min(284, Math.max(180, dRect.width - 24));
    const rawLeft = aRect.left - dRect.left + aRect.width / 2 - width / 2;
    const left = Math.max(12, Math.min(rawLeft, dRect.width - width - 12));
    const placeBelow = aRect.top - dRect.top < 140;
    const top = placeBelow ? aRect.bottom - dRect.top + 8 : aRect.top - dRect.top - 8;
    setCitePreview({ cite, left, top, width, placeBelow });
  }, []);

  const handleCiteHover = useCallback(
    (n: number | null, cite?: Citation, el?: HTMLElement | null) => {
      setActiveCite(n);
      if (n === null) {
        setCitePreview(null);
        return;
      }
      showCitePreview(cite, el);
    },
    [showCitePreview]
  );

  const handleArchivedCiteHover = useCallback(
    (n: number | null, cite?: Citation, el?: HTMLElement | null) => {
      if (n === null) {
        setCitePreview(null);
        return;
      }
      showCitePreview(cite, el);
    },
    [showCitePreview]
  );

  const ask = useCallback(
    async (
      question: string,
      storyScope: { slug: string; title: string } | null,
      options: {
        history?: Turn[];
        mode?: AskMode;
        minOutlets?: MinOutlets;
        region?: string | null;
      } = {}
    ) => {
      const trimmed = question.trim();
      if (!trimmed) return;

      const activeMode = options.mode ?? researchMode;
      const activeFloor = options.minOutlets ?? minOutlets;
      const activeRegion = options.region !== undefined ? options.region : regionFilter;
      const history = options.history ?? [];

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setAsked(trimmed);
      setLoading(true);
      setError(null);
      setState(EMPTY_STATE(activeMode));
      setCopied(false);
      setActiveCite(null);
      setCitePreview(null);
      setRecent(pushRecent(trimmed));

      const requestStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

      try {
        const res = await fetch(`${BROWSER_API_URL}/api/v1/ask`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: trimmed,
            mode: activeMode,
            min_outlets: activeFloor,
            ...(activeRegion ? { region: activeRegion } : {}),
            ...(storyScope ? { story: storyScope.slug } : {}),
            ...(history.length > 0
              ? {
                  history: history
                    .slice(-BACKEND_HISTORY_LIMIT)
                    .map((t) => ({ q: t.q, a: t.answer.slice(0, 1500) })),
                }
              : {}),
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          throw new Error(
            res.status === 429
              ? 'Too many questions in a short window. Give it a minute.'
              : res.status === 503
                ? 'The wire room has hit its daily question limit. Try again tomorrow.'
                : 'The wire room is unreachable right now.'
          );
        }

        // Plain JSON fallback path (e.g., no matching coverage or offline embeddings).
        if (!res.headers.get('content-type')?.includes('text/event-stream')) {
          const data = (await res.json()) as Record<string, unknown>;
          const doneState: AskState = {
            ...EMPTY_STATE(activeMode),
            answer: String(data.answer ?? ''),
            sources: Array.isArray(data.context_sources) ? (data.context_sources as string[]) : [],
            citations: Array.isArray(data.citations) ? (data.citations as Citation[]) : [],
            evidenceAudit: (data.evidence_audit as EvidenceAudit) ?? null,
            verification: (data.verification as VerificationResult) ?? null,
            followups: Array.isArray(data.followups) ? (data.followups as string[]) : [],
            synthesisType: (data.synthesis_type as SynthesisType) ?? 'extractive',
            streaming: false,
          };
          setState(doneState);
          setLoading(false);
          return;
        }

        if (!res.body) throw new Error('No response stream.');

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let current: AskState = EMPTY_STATE(activeMode);
        let buffer = '';
        let done = false;

        while (!done) {
          const { value, done: finished } = await reader.read();
          done = finished;
          if (!value) continue;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          let changed = false;
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            const payload = line.slice(6).trim();
            if (!payload) continue;
            if (payload === '[DONE]') {
              done = true;
              break;
            }

            let event: Record<string, unknown>;
            try {
              event = JSON.parse(payload) as Record<string, unknown>;
            } catch {
              continue;
            }

            changed = true;
            switch (event.type) {
              case 'stage': {
                const stageId = String(event.stage ?? 'stage');
                const label = String(event.label ?? humanizeToken(stageId));
                const detail = typeof event.detail === 'string' && event.detail ? event.detail : undefined;
                const prior = current.stages.map((s) => ({ ...s, done: true }));
                const idx = prior.findIndex((s) => s.stage === stageId);
                if (idx >= 0) {
                  prior[idx] = { stage: stageId, label, detail, done: false };
                } else {
                  prior.push({ stage: stageId, label, detail, done: false });
                }
                current = { ...current, stages: prior };
                break;
              }
              case 'metadata':
                current = {
                  ...current,
                  sources: Array.isArray(event.context_sources)
                    ? (event.context_sources as string[])
                    : current.sources,
                  citations: Array.isArray(event.citations)
                    ? (event.citations as Citation[])
                    : current.citations,
                  synthesisType:
                    event.synthesis_type === 'extractive' || event.synthesis_type === 'llm'
                      ? event.synthesis_type
                      : current.synthesisType,
                  answerMode: isAskMode(event.mode) ? event.mode : current.answerMode,
                  cached: Boolean(event.cached),
                  evidenceAudit:
                    event.evidence_audit && typeof event.evidence_audit === 'object'
                      ? (event.evidence_audit as EvidenceAudit)
                      : current.evidenceAudit,
                };
                break;
              case 'verification':
                if (event.result && typeof event.result === 'object') {
                  current = {
                    ...current,
                    verification: event.result as VerificationResult,
                  };
                }
                break;
              case 'model':
                current = { ...current, model: String(event.model ?? '') || null };
                break;
              case 'chunk':
                current = {
                  ...current,
                  stages: current.stages.some((s) => !s.done)
                    ? current.stages.map((s) => ({ ...s, done: true }))
                    : current.stages,
                  answer: current.answer + String(event.text ?? ''),
                };
                break;
              case 'followups': {
                const rawList = Array.isArray(event.questions) ? event.questions : [];
                const clean = rawList
                  .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
                  .slice(0, 4);
                current = { ...current, followups: clean };
                break;
              }
              case 'degraded':
                current = {
                  ...current,
                  synthesisType: 'extractive',
                  degradedReason: typeof event.reason === 'string' ? event.reason : null,
                };
                break;
              case 'truncated':
                current = {
                  ...current,
                  truncatedReason: typeof event.reason === 'string' ? event.reason : null,
                };
                break;
              case 'done': {
                const elapsed =
                  typeof event.latency_ms === 'number' && Number.isFinite(event.latency_ms)
                    ? event.latency_ms
                    : current.latencyMs ??
                      Math.round(
                        (typeof performance !== 'undefined' ? performance.now() : Date.now()) -
                          requestStart
                      );
                current = {
                  ...current,
                  streaming: false,
                  stages: current.stages.map((s) => ({ ...s, done: true })),
                  model: typeof event.model === 'string' ? event.model : current.model,
                  synthesisType:
                    event.synthesis_type === 'extractive' || event.synthesis_type === 'llm'
                      ? event.synthesis_type
                      : current.synthesisType,
                  answerMode: isAskMode(event.mode) ? event.mode : current.answerMode,
                  latencyMs: elapsed,
                };
                break;
              }
              case 'error':
                throw new Error(String(event.text ?? 'Synthesis failed.'));
            }
          }

          if (changed) {
            setLoading(false);
            setState({ ...current });
          }
        }

        setState({
          ...current,
          streaming: false,
          stages: current.stages.map((s) => ({ ...s, done: true })),
        });
        setLoading(false);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Something went wrong.');
        setState(null);
        setLoading(false);
      }
    },
    [researchMode, minOutlets, regionFilter]
  );

  // Restore saved session on open OR apply explicit AskRequest options.
  useEffect(() => {
    if (!isOpen) return;

    const isNewRequest = request.id !== handledRequest.current;
    if (isNewRequest) {
      handledRequest.current = request.id;
      const { query: preset, story, mode, minOutlets: floorOpt, region } = request.options;
      const targetScope = story ?? null;
      const saved = readSession(targetScope?.slug ?? null);

      const t = setTimeout(() => {
        setRecent(readRecent());
        setScope(targetScope);
        setError(null);
        setCopied(false);

        const nextMode = mode ?? saved?.mode ?? 'synthesize';
        const nextFloor = floorOpt ?? saved?.minOutlets ?? 1;
        const nextRegion = region !== undefined ? region : (saved?.region ?? null);
        setResearchMode(nextMode);
        setMinOutlets(nextFloor);
        setRegionFilter(nextRegion);

        if (preset) {
          setThread([]);
          setFollowQuery('');
          setQuery(preset);
          saveDraft('');
          void ask(preset, targetScope, {
            history: [],
            mode: nextMode,
            minOutlets: nextFloor,
            region: nextRegion,
          });
        } else if (saved) {
          setThread(saved.thread);
          setAsked(saved.asked);
          setState(saved.state);
          const draft = readDraft();
          setQuery(draft);
          inputRef.current?.focus();
        } else {
          setThread([]);
          setAsked('');
          setState(null);
          const draft = readDraft();
          setQuery(draft);
          inputRef.current?.focus();
        }
      }, 0);
      return () => clearTimeout(t);
    }

    // Reopened via Cmd+K without a new open() call: restore current/last session if empty.
    const t = setTimeout(() => {
      setRecent(readRecent());
      if (!state && thread.length === 0 && !loading) {
        const saved = readSession(scope?.slug ?? null);
        if (saved) {
          setThread(saved.thread);
          setAsked(saved.asked);
          setState(saved.state);
          setResearchMode(saved.mode);
          setMinOutlets(saved.minOutlets);
          setRegionFilter(saved.region);
        }
      }
      inputRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [isOpen, request, ask]); // eslint-disable-line react-hooks/exhaustive-deps

  const visibleCitations = useMemo(
    () => (state ? filterCited(state.citations, state.answer, state.synthesisType) : []),
    [state]
  );

  const followUp = (question: string) => {
    const trimmed = question.trim();
    if (!state || state.streaming || !asked || !trimmed) return;
    const prior = [
      ...thread,
      {
        q: asked,
        answer: state.answer,
        citations: visibleCitations,
        mode: state.answerMode,
        evidenceAudit: state.evidenceAudit,
        verification: state.verification,
      },
    ].slice(-MAX_THREAD_TURNS);
    setThread(prior);
    setFollowQuery('');
    setQuery('');
    saveDraft('');
    void ask(trimmed, scope, { history: prior });
  };

  const startOver = (
    question: string,
    overrides?: { mode?: AskMode; minOutlets?: MinOutlets; region?: string | null }
  ) => {
    const trimmed = question.trim();
    if (!trimmed) return;
    setThread([]);
    setFollowQuery('');
    saveDraft('');
    void ask(trimmed, scope, { history: [], ...overrides });
  };

  const resetThread = () => {
    abortRef.current?.abort();
    clearSession(scope?.slug ?? null);
    setThread([]);
    setAsked('');
    setState(null);
    setError(null);
    setLoading(false);
    setFollowQuery('');
    setQuery('');
    setActiveCite(null);
    setCitePreview(null);
    setCopied(false);
    saveDraft('');
    inputRef.current?.focus();
  };

  const switchScope = (nextScope: { slug: string; title: string } | null) => {
    abortRef.current?.abort();
    setScope(nextScope);
    setError(null);
    setLoading(false);
    setActiveCite(null);
    setCitePreview(null);
    const saved = readSession(nextScope?.slug ?? null);
    if (saved) {
      setThread(saved.thread);
      setAsked(saved.asked);
      setState(saved.state);
      setResearchMode(saved.mode);
      setMinOutlets(saved.minOutlets);
      setRegionFilter(saved.region);
    } else {
      setThread([]);
      setAsked('');
      setState(null);
    }
    inputRef.current?.focus();
  };

  useEffect(() => {
    if (thread.length > 0) {
      currentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [thread.length]);

  const copyBrief = async () => {
    if (!state?.answer) return;
    const md = buildMarkdownBrief({
      question: asked,
      mode: state.answerMode,
      minOutlets,
      state,
      citations: visibleCitations,
      origin: window.location.origin,
    });
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked — silent fallback.
    }
  };

  if (!isOpen) return null;

  const activeModeMeta = MODE_BY_ID[researchMode];
  const suggestions = scope ? STORY_SUGGESTIONS_BY_MODE[researchMode] : SUGGESTIONS_BY_MODE[researchMode];
  const idle = !loading && !state && !error;
  const hasThread = thread.length > 0 || Boolean(state) || Boolean(asked);
  const latencyLabel = state ? formatLatency(state.latencyMs) : null;
  const floorMismatch =
    Boolean(state && !state.streaming && state.evidenceAudit && state.evidenceAudit.min_outlets_applied !== minOutlets);
  const modeMismatch =
    Boolean(state && !state.streaming && state.answerMode !== researchMode);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center overscroll-contain bg-[rgb(14_13_12/0.46)] backdrop-blur-[10px] motion-safe:animate-[fade-in_120ms_var(--ease-out)_both] dark:bg-[rgb(0_0_0/0.62)] sm:items-start sm:overflow-y-auto sm:p-4 sm:pt-[6vh]"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask-title"
        data-scroll-lock="true"
        style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
        className="glass-dialog ai-border relative flex h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-[28px] border border-[var(--glass-border-strong)] max-sm:motion-safe:animate-[sheet-up_210ms_var(--ease-drawer)_both] sm:h-auto sm:max-h-[86vh] sm:rounded-[26px] sm:motion-safe:transition-[opacity,transform] sm:motion-safe:duration-[130ms] sm:motion-safe:ease-[var(--ease-out)] sm:motion-safe:starting:-translate-y-1 sm:motion-safe:starting:scale-[0.97] sm:motion-safe:starting:opacity-0"
      >
        <div className="prism-hairline shrink-0" aria-hidden="true" />

        {/* Instant floating citation preview tooltip (positioned relative to dialogRef
            because backdrop-filter establishes the containing block) */}
        {citePreview && (
          <div
            role="tooltip"
            style={{
              left: `${citePreview.left}px`,
              top: `${citePreview.top}px`,
              width: `${citePreview.width}px`,
              transform: citePreview.placeBelow ? 'none' : 'translateY(-100%)',
            }}
            className="glass-dialog pointer-events-none absolute z-40 rounded-[14px] border border-[var(--glass-border-strong)] p-3 motion-safe:animate-[fade-in_110ms_var(--ease-out)_both]"
          >
            <div className="flex items-start gap-2">
              <span className="cite-chip !mx-0 mt-0.5 shrink-0" data-active="true">
                {citePreview.cite.n}
              </span>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[12.5px] font-medium leading-snug text-[var(--foreground)]">
                  {citePreview.cite.title}
                </p>
                <p className="font-data mt-1 text-[10.5px] tabular-nums text-[var(--foreground-muted)]">
                  {citePreview.cite.original_reporting_count != null
                    ? `${citePreview.cite.original_reporting_count} original / ${citePreview.cite.independent_count} total outlets`
                    : `${citePreview.cite.independent_count} independent ${citePreview.cite.independent_count === 1 ? 'outlet' : 'outlets'}`}
                </p>
                {citePreview.cite.regions && citePreview.cite.regions.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {citePreview.cite.regions.slice(0, 4).map((r) => (
                      <span
                        key={r}
                        className="font-data rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[9.5px] uppercase tracking-[0.04em] text-[var(--foreground-subtle)]"
                      >
                        {r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Grab handle — mobile only. Drag down to dismiss. */}
        <div
          className="flex shrink-0 cursor-grab touch-none justify-center pb-1 pt-2.5 active:cursor-grabbing sm:hidden"
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
          aria-hidden="true"
        >
          <span className="h-1 w-11 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* ------------------------------------------------- desk masthead */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--glass-border)] px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <AskSparkle className="shrink-0 text-[var(--accent)]" />
            <h2
              id="ask-title"
              className="font-display truncate text-[19px] leading-none text-[var(--foreground)]"
            >
              The Wire Room
            </h2>
            <span className="font-data hidden shrink-0 rounded border border-[var(--border)] bg-[var(--surface)]/70 px-1.5 py-0.5 text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)] sm:inline-block">
              Desk v2
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {hasThread && (
              <button
                type="button"
                onClick={resetThread}
                className="font-data inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--foreground)]"
              >
                New thread
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close The Wire Room"
              className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--foreground-subtle)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* ------------------------------------------------------- composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            startOver(query);
          }}
          className="shrink-0 space-y-2.5 border-b border-[var(--border)] px-4 pb-3 pt-3 transition-colors focus-within:border-[var(--accent)] sm:px-5"
        >
          {(scope || regionFilter) && (
            <div className="flex flex-wrap items-center gap-2">
              {scope && (
                <span className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--surface)] py-0.5 pl-2.5 pr-1 text-[12px] text-[var(--foreground-muted)]">
                  <span className="shrink-0 text-[var(--foreground-subtle)]">Story</span>
                  <span className="truncate font-medium text-[var(--foreground)]">
                    {scope.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => switchScope(null)}
                    aria-label="Ask about all coverage instead"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--surface-sunken)] hover:text-[var(--foreground)]"
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      aria-hidden="true"
                    >
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                </span>
              )}
              {regionFilter && (
                <span className="font-data inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--surface)] py-0.5 pl-2.5 pr-1 text-[11px] uppercase text-[var(--foreground-muted)]">
                  <span>Region: {regionFilter}</span>
                  <button
                    type="button"
                    onClick={() => setRegionFilter(null)}
                    aria-label="Clear region filter"
                    className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--surface-sunken)]"
                  >
                    ×
                  </button>
                </span>
              )}
            </div>
          )}

          <div className="-mx-1.5 flex items-center gap-2 rounded-xl px-1.5 py-1 transition-shadow focus-within:ring-2 focus-within:ring-[var(--accent)]/30 sm:gap-3">
            <input
              ref={inputRef}
              type="text"
              autoComplete="off"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                saveDraft(e.target.value);
              }}
              placeholder={scope ? activeModeMeta.storyPlaceholder : activeModeMeta.placeholder}
              maxLength={500}
              aria-label="Your research question"
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus-visible:outline-none sm:text-[17px]"
            />
            <VoiceInput
              onTranscript={(text) => {
                setQuery(text);
                saveDraft(text);
              }}
              onFinal={(text) =>
                state && !state.streaming && asked ? followUp(text) : startOver(text)
              }
            />
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="pill pill-solid shrink-0 !px-3.5 !py-2 disabled:pointer-events-none disabled:opacity-25"
            >
              {loading ? (
                <span
                  aria-hidden="true"
                  className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-current border-t-transparent"
                />
              ) : (
                <ArrowRight size={13} />
              )}
              <span className="sr-only sm:not-sr-only">
                {loading ? 'Running' : activeModeMeta.submitLabel}
              </span>
            </button>
          </div>

          {/* Research mode segmented lens + corroboration floor control */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <ModeSelector value={researchMode} onChange={setResearchMode} />
            <CorroborationSelector value={minOutlets} onChange={setMinOutlets} />
          </div>
        </form>

        {/* ----------------------------------------------------------- body */}
        <div
          data-scroll-lock="true"
          onScroll={() => citePreview && setCitePreview(null)}
          className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-0 pt-5 sm:px-6 sm:pb-5"
          aria-live="polite"
        >
          {/* Earlier turns (up to 5 kept in thread & persisted in sessionStorage) */}
          {thread.map((turn, i) => (
            <article
              key={`${i}-${turn.q.slice(0, 20)}`}
              className="mb-6 border-b border-[var(--border)] pb-6 opacity-80 transition-opacity hover:opacity-100"
            >
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="font-data rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                  {MODE_BY_ID[turn.mode]?.label ?? 'Brief'}
                </span>
                {turn.evidenceAudit && (
                  <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                    {turn.evidenceAudit.original_origins} orig
                    {turn.evidenceAudit.wire_reprints > 0
                      ? ` · ${turn.evidenceAudit.wire_reprints} collapsed`
                      : ''}
                  </span>
                )}
                {turn.verification && (
                  <span
                    className={`font-data rounded-full border px-2 py-0.5 text-[10px] font-medium leading-none ${verdictStyleFor(turn.verification.expanded_status || turn.verification.verdict).badge}`}
                  >
                    {verdictStyleFor(turn.verification.expanded_status || turn.verification.verdict).label}
                  </span>
                )}
              </div>
              <p className="font-display mb-2 text-[20px] leading-tight text-[var(--foreground-muted)]">
                {turn.q}
              </p>
              <AnswerBody
                text={turn.answer}
                citations={turn.citations}
                streaming={false}
                onCite={handleArchivedCiteHover}
                activeCite={null}
                onCiteClick={onClose}
                compact
              />
              {turn.citations.length > 0 && (
                <p className="font-data mt-3 text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                  Grounded in {turn.citations.length}{' '}
                  {turn.citations.length === 1 ? 'cited story' : 'cited stories'}
                </p>
              )}
            </article>
          ))}

          {asked && !idle && (
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <p
                ref={currentRef}
                className="font-display min-w-0 flex-1 scroll-mt-4 text-[24px] leading-tight text-[var(--foreground)] sm:text-[26px]"
              >
                {asked}
              </p>
              {(modeMismatch || floorMismatch) && state && !state.streaming && (
                <button
                  type="button"
                  onClick={() => startOver(asked, { mode: researchMode, minOutlets })}
                  className="font-data shrink-0 rounded-[var(--radius-pill)] border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2.5 py-1 text-[10.5px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/18"
                >
                  Re-run as {MODE_BY_ID[researchMode].label}
                  {floorMismatch ? ` (${minOutlets}+)` : ''} →
                </button>
              )}
            </div>
          )}

          {error && (
            <div className="mb-5 rounded-[var(--radius-card)] border border-[var(--wire-red)]/30 bg-[var(--wire-red)]/6 p-4">
              <p className="text-body-sm text-[var(--foreground)]">{error}</p>
              <button
                type="button"
                onClick={() => void ask(asked || query, scope, { history: thread })}
                className="pill pill-outline mt-3 !py-1.5 text-[12px]"
              >
                Try again
              </button>
            </div>
          )}

          {state && !error && (
            <div className="space-y-4">
              {/* Live / collapsible multi-stage SSE pipeline trace */}
              <PipelineTrace
                stages={state.stages}
                streaming={state.streaming}
                hasText={Boolean(state.answer || state.verification)}
                waitingText={WAITING_STAGES[waitingStage]}
              />

              {/* Evidence Audit provenance header */}
              {state.evidenceAudit && <EvidenceAuditBar audit={state.evidenceAudit} />}

              {state.degradedReason && (
                <p className="text-body-sm rounded-[var(--radius-chip)] border border-[var(--signal-amber)]/30 bg-[var(--signal-amber)]/10 px-3 py-2 text-[var(--foreground-muted)]">
                  {state.degradedReason}
                </p>
              )}

              {/* Inline Atomic Claim Verdict Card (Fact-Check / verification event) */}
              {state.verification && (
                <ClaimVerdictCard
                  result={state.verification}
                  query={asked}
                  onNavigate={onClose}
                />
              )}

              {/* Pre-token source count readout if metadata arrived before chunks */}
              {state.streaming && !state.answer && state.citations.length > 0 && !state.evidenceAudit && (
                <p className="font-data text-[11px] text-[var(--foreground-muted)]">
                  Reading {state.citations.length}{' '}
                  {state.citations.length === 1 ? 'story' : 'stories'} from{' '}
                  {state.sources.length} {state.sources.length === 1 ? 'outlet' : 'outlets'}…
                </p>
              )}

              {/* Grounded prose body */}
              {(state.answer || (!loading && state.streaming && state.stages.length > 0)) && (
                <AnswerBody
                  text={state.answer}
                  citations={state.citations}
                  streaming={state.streaming}
                  onCite={handleCiteHover}
                  activeCite={activeCite}
                  onCiteClick={onClose}
                />
              )}

              {state.truncatedReason && (
                <p className="text-body-sm rounded-[var(--radius-chip)] border border-[var(--wire-red)]/25 bg-[var(--wire-red)]/6 px-3 py-2 text-[var(--foreground-muted)]">
                  {state.truncatedReason}
                </p>
              )}

              {/* Cited source cards */}
              {visibleCitations.length > 0 && (
                <section aria-labelledby="ask-sources" className="border-t border-[var(--border)] pt-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 id="ask-sources" className="eyebrow">
                      Stories behind this {MODE_BY_ID[state.answerMode].label.toLowerCase()}
                    </h3>
                    <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                      {visibleCitations.length}{' '}
                      {visibleCitations.length === 1 ? 'citation' : 'citations'}
                    </span>
                  </div>
                  <ol className="grid gap-2 sm:grid-cols-2">
                    {visibleCitations.map((c) => (
                      <li key={c.n} className="min-w-0">
                        <CitationCard
                          cite={c}
                          active={activeCite === c.n}
                          onHover={(n) => setActiveCite(n)}
                          onClose={onClose}
                        />
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              {!state.streaming && state.answer && visibleCitations.length === 0 && (
                <p className="text-body-sm border-t border-[var(--border)] pt-4 text-[var(--foreground-muted)]">
                  No matching reporting is on the wire under this threshold yet.{' '}
                  {minOutlets > 1 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMinOutlets(1);
                        startOver(asked, { minOutlets: 1 });
                      }}
                      className="text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-4 transition-colors hover:decoration-[var(--accent)]"
                    >
                      Try again on Any wire
                    </button>
                  ) : (
                    <Link
                      href="/rss"
                      onClick={onClose}
                      className="underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:text-[var(--foreground)]"
                    >
                      Browse the feeds we follow
                    </Link>
                  )}
                  .
                </p>
              )}

              {/* Research utility bar & model telemetry */}
              {!state.streaming && state.answer && (
                <div className="space-y-3 border-t border-[var(--border)] pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={copyBrief}
                      data-cursor="copy"
                      data-cursor-label={copied ? 'Copied' : 'Copy brief'}
                      className="glass-control pill min-w-[162px] justify-center !px-3 !py-1.5 text-[12px] text-[var(--foreground)]"
                    >
                      {copied ? (
                        <>
                          <CheckIcon size={12} className="text-[var(--verified-teal)]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <rect x="9" y="9" width="13" height="13" rx="2" />
                            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                          </svg>
                          Copy Cited Brief
                        </>
                      )}
                    </button>

                    <span data-cursor="listen" className="inline-flex max-w-full">
                      <ListenButton
                        text={stripInlineMarkdown(state.answer)}
                        context="ask"
                        title={asked || 'The Wire Room Brief'}
                        label="Listen"
                      />
                    </span>

                    <Link
                      href={`/verify?q=${encodeURIComponent(asked)}`}
                      onClick={onClose}
                      data-cursor="verify"
                      className="glass-control pill group !px-3 !py-1.5 text-[12px] text-[var(--foreground)]"
                    >
                      Open in /verify
                      <ArrowRight size={12} className="nudge-arrow text-[var(--accent)]" />
                    </Link>
                  </div>

                  <div className="font-data flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-[var(--foreground-subtle)]">
                    <span>
                      {state.synthesisType === 'llm'
                        ? visibleCitations.length > 0
                          ? `${MODE_BY_ID[state.answerMode].label} · ${formatModelName(state.model)}`
                          : `Wire check · ${formatModelName(state.model)}`
                        : `${MODE_BY_ID[state.answerMode].label} · Extractive wire assembly`}
                    </span>
                    {latencyLabel && <span className="tabular-nums">· {latencyLabel}</span>}
                    {state.cached && (
                      <span className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[9.5px] uppercase tracking-[0.06em] text-[var(--foreground-muted)]">
                        Cached
                      </span>
                    )}
                    {thread.length > 0 && (
                      <span className="tabular-nums">
                        · Turn {thread.length + 1}/{MAX_THREAD_TURNS + 1}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Dynamic grounded follow-up chips */}
              {!state.streaming && state.followups.length > 0 && (
                <section aria-label="Suggested follow-up questions" className="pt-1">
                  <p className="eyebrow mb-2">Dig deeper</p>
                  <div className="flex flex-wrap gap-1.5">
                    {state.followups.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => followUp(q)}
                        className="glass-control pill group max-w-full !px-3 !py-1.5 text-left text-[12px] leading-snug text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                      >
                        <span className="truncate">{q}</span>
                        <ArrowRight size={11} className="nudge-arrow shrink-0" />
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Pinned follow-up composer */}
              {!state.streaming && state.answer && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    followUp(followQuery);
                  }}
                  className="pb-safe sticky bottom-0 -mx-4 flex items-center gap-1.5 border-t border-[var(--glass-border)] bg-[var(--glass-bg-strong)] px-4 pt-3 backdrop-blur-xl sm:static sm:mx-0 sm:rounded-[var(--radius-pill)] sm:border sm:border-[var(--glass-border-strong)] sm:bg-[var(--glass-control-bg)] sm:py-1.5 sm:pl-4 sm:pr-1.5 sm:shadow-[inset_0_1px_0_var(--glass-specular),var(--glass-shadow-control)] sm:transition-[border-color,box-shadow] sm:duration-[150ms] sm:ease-[var(--ease-out)] sm:focus-within:border-[var(--accent)] sm:focus-within:ring-2 sm:focus-within:ring-[var(--accent)]/30"
                >
                  <input
                    type="text"
                    autoComplete="off"
                    value={followQuery}
                    onChange={(e) => setFollowQuery(e.target.value)}
                    placeholder={
                      thread.length >= MAX_THREAD_TURNS - 1
                        ? 'Ask one more follow-up…'
                        : 'Ask a grounded follow-up…'
                    }
                    maxLength={500}
                    aria-label="Follow-up question"
                    className="min-w-0 flex-1 rounded-[var(--radius-pill)] bg-[var(--surface)] px-4 py-2.5 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/30 sm:bg-transparent sm:px-0 sm:py-0 sm:text-[15px] sm:focus-visible:ring-0"
                  />
                  <VoiceInput onTranscript={setFollowQuery} onFinal={followUp} />
                  <button
                    type="submit"
                    disabled={!followQuery.trim()}
                    aria-label="Ask follow-up"
                    className="pill pill-solid shrink-0 !px-3 !py-2 disabled:opacity-25"
                  >
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 19V5M5 12l7-7 7 7" />
                    </svg>
                  </button>
                </form>
              )}
            </div>
          )}

          {/* ---------------------------------------------------- empty state */}
          {idle && (
            <div className="space-y-5 pb-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-3.5">
                <p className="text-[13.5px] text-[var(--foreground-muted)]">
                  {activeModeMeta.description}
                </p>
                <span className="font-data text-[10.5px] uppercase tracking-[0.08em] text-[var(--accent)]">
                  {activeModeMeta.label} · {FLOOR_OPTIONS.find((f) => f.value === minOutlets)?.label}
                </span>
              </div>

              {/* Flat 3-column hairline provenance note (zero nested card clutter, zero stagger) */}
              <ol className="grid grid-cols-1 gap-3 border-b border-[var(--border)] pb-4 sm:grid-cols-3 sm:gap-5">
                {[
                  ['Audits', 'Collapses wire reprints to count true original reporting origins.'],
                  ['Verifies', 'Breaks compound claims into atomic checks — absence is never false.'],
                  ['Traces', 'Every sentence cites [n] directly to clustered source reporting.'],
                ].map(([title, body], i) => (
                  <li key={title} className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="font-data text-[10px] font-semibold tabular-nums text-[var(--foreground-subtle)]">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <p className="text-[12.5px] font-medium text-[var(--foreground)]">{title}</p>
                    </div>
                    <p className="mt-0.5 text-[12px] leading-snug text-[var(--foreground-muted)]">
                      {body}
                    </p>
                  </li>
                ))}
              </ol>

              <div>
                <p className="eyebrow mb-2.5">
                  {scope ? `Try in ${activeModeMeta.label}` : `Suggested ${activeModeMeta.label.toLowerCase()} prompts`}
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => {
                        setQuery(suggestion);
                        void ask(suggestion, scope, { history: [] });
                      }}
                      className="glass-control pill group max-w-full !px-3.5 !py-2 text-left text-[12.5px] leading-snug text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                    >
                      <span className="truncate">{suggestion}</span>
                      <ArrowRight size={12} className="nudge-arrow shrink-0" />
                    </button>
                  ))}
                </div>
              </div>

              {recent.length > 0 && !scope && (
                <div>
                  <p className="eyebrow mb-1.5">Recent desk queries</p>
                  <ul className="divide-y divide-[var(--border)]/60">
                    {recent.map((q) => (
                      <li key={q}>
                        <button
                          type="button"
                          onClick={() => {
                            setQuery(q);
                            void ask(q, null, { history: [] });
                          }}
                          className="group flex w-full items-center gap-3 rounded-[var(--radius-chip)] px-2 py-2 text-left text-[13.5px] text-[var(--foreground-muted)] transition-colors duration-[140ms] ease-[var(--ease-out)] hover:bg-[var(--surface)]/75 hover:text-[var(--foreground)]"
                        >
                          <svg
                            width="13"
                            height="13"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                            className="shrink-0 text-[var(--foreground-subtle)]"
                          >
                            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                            <path d="M3 3v5h5M12 7v5l3 2" />
                          </svg>
                          <span className="min-w-0 flex-1 truncate">{q}</span>
                          <ArrowRight size={12} className="nudge-arrow shrink-0 text-[var(--foreground-subtle)]" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* --------------------------------------------------------- footer */}
        <div
          className={`pb-safe shrink-0 items-center justify-between gap-3 border-t border-[var(--glass-border)] bg-[var(--glass-track-bg)] px-4 pt-2.5 text-[11px] text-[var(--foreground-subtle)] sm:flex sm:px-5 sm:pb-2.5 ${
            state && !state.streaming && state.answer ? 'hidden' : 'flex'
          }`}
        >
          <span className="truncate">
            Grounded strictly in wire coverage already on record. Nothing is browsed live.
          </span>
          <span className="hidden shrink-0 items-center gap-2.5 sm:flex">
            <span className="inline-flex items-center gap-1">
              <kbd className="font-data rounded border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px]">
                ↵
              </kbd>
              <span>ask</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="font-data rounded border border-[var(--border)] bg-[var(--background)] px-1.5 py-0.5 text-[10px]">
                esc
              </kbd>
              <span>close</span>
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
