"use client";

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { AskSparkle } from './AskTrigger';
import type { AskMode, AskRequest } from './AskProvider';
import { useEvidenceLens } from './EvidenceLensProvider';
import { GlassSlidingLens } from './LiquidGlass';
import ListenButton from './story/ListenButton';
import VoiceInput from './VoiceInput';
import AnswerBody from './ask/AnswerBody';
import {
  ClaimVerdictCard,
  CitationCard,
  EvidenceAuditStrip,
  PipelineTrace,
} from './ask/EvidencePanel';
import {
  buildLiveModeSuggestions,
  buildMarkdownBrief,
  clearSession,
  filterCited,
  formatLatency,
  humanizeToken,
  isAskMode,
  pushRecent,
  readDraft,
  readRecent,
  readSession,
  regionLabel,
  removeRecent,
  saveDraft,
  stripInlineMarkdown,
  verdictStyleFor,
  writeSession,
} from './ask/formatters';
import {
  BACKEND_HISTORY_LIMIT,
  EMPTY_STATE,
  FLOOR_OPTIONS,
  MAX_THREAD_TURNS,
  MODE_BY_ID,
  MODE_OPTIONS,
  REGION_OPTIONS,
  STORY_SUGGESTIONS_BY_MODE,
  SUGGESTIONS_BY_MODE,
  WAITING_STAGES,
  type AskState,
  type Citation,
  type CitePreviewState,
  type EvidenceAudit,
  type LiveLeadStory,
  type MinOutlets,
  type SynthesisType,
  type Turn,
  type VerificationResult,
} from './ask/types';
import { BROWSER_API_URL } from '@/lib/api';
import { formatModelName } from '@/lib/text';
import { ArrowRight, CheckIcon } from '@/components/icons';

/**
 * The Wire Room — Ultra News's grounded investigative intelligence desk.
 *
 * Built around a single unified bottom composer, compact 2-row lens controls
 * (Brief / Fact-Check / Framing / Timeline · Corroboration Floor · Region Lens),
 * live multi-stage SSE telemetry, V7 Subjective Logic (b, d, u, K) audit gauges,
 * one-click mode pivots, live stop/cancel, and interactive [n] citations.
 */

const STAGE_INTERVAL_MS = 1600;
let cachedLiveLeads: LiveLeadStory[] | null = null;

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
      className="inline-flex items-center gap-1"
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
            className={`font-data shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] border px-2 py-1 text-[10.5px] font-medium leading-none transition-[border-color,background-color,color] duration-[140ms] ease-[var(--ease-out)] disabled:opacity-50 ${
              active
                ? opt.activeClass
                : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-subtle)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
            }`}
          >
            <span className="hidden sm:inline">{opt.label}</span>
            <span className="sm:hidden">{opt.compact}</span>
          </button>
        );
      })}
    </div>
  );
}

function RegionSelector({
  value,
  onChange,
  disabled,
}: {
  value: string | null;
  onChange: (region: string | null) => void;
  disabled?: boolean;
}) {
  const active = Boolean(value);
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">Filter wire by region</span>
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
        className={`pointer-events-none absolute left-2.5 ${active ? 'text-[var(--accent)]' : 'text-[var(--foreground-subtle)]'}`}
      >
        <circle cx="12" cy="12" r="10" />
        <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
      <select
        value={value ?? ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value || null)}
        aria-label="Region lens"
        className={`font-data h-[26px] cursor-pointer appearance-none rounded-[var(--radius-pill)] border py-0 pl-7 pr-6 text-[10.5px] font-medium leading-none transition-colors focus:outline-none focus-visible:border-[var(--accent)] disabled:opacity-50 ${
          active
            ? 'border-[var(--accent)]/45 bg-[var(--accent)]/8 text-[var(--foreground)]'
            : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
        }`}
      >
        {REGION_OPTIONS.map((opt) => (
          <option key={opt.value || 'global'} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="pointer-events-none absolute right-2 text-[var(--foreground-subtle)]"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </label>
  );
}

export default function AskWireModal({
  isOpen,
  onClose,
  request,
}: {
  isOpen: boolean;
  onClose: () => void;
  request: AskRequest;
}) {
  const { isMath } = useEvidenceLens();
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
  const [liveLeads, setLiveLeads] = useState<LiveLeadStory[]>(() => cachedLiveLeads ?? []);
  const [activeCite, setActiveCite] = useState<number | null>(null);
  const [citePreview, setCitePreview] = useState<CitePreviewState | null>(null);
  const [copied, setCopied] = useState(false);
  const [thread, setThread] = useState<Turn[]>([]);

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const currentRef = useRef<HTMLParagraphElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const handledRequest = useRef<number>(0);

  // Mobile swipe-to-dismiss gesture on grab handle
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

  // Auto-grow bottom textarea between 1 and 4 lines
  const syncComposerHeight = useCallback(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, []);

  useEffect(() => {
    syncComposerHeight();
  }, [query, isOpen, syncComposerHeight]);

  // Fetch today's top stories once per browser session for live idle prompts
  useEffect(() => {
    if (!isOpen || cachedLiveLeads !== null) return;
    const ctrl = new AbortController();
    fetch(`${BROWSER_API_URL}/api/v1/stories?limit=3&sort=significance`, {
      signal: ctrl.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const rows = Array.isArray(data)
          ? data
          : Array.isArray(data?.items)
            ? data.items
            : Array.isArray(data?.stories)
              ? data.stories
              : [];
        const leads: LiveLeadStory[] = rows
          .filter(
            (s: Record<string, unknown>) =>
              typeof s?.slug === 'string' && typeof s?.title === 'string'
          )
          .slice(0, 3)
          .map((s: Record<string, unknown>) => ({
            slug: String(s.slug),
            title: String(s.title),
            independent_count: Number(s.independent_count ?? 1),
            original_reporting_count:
              typeof s.original_reporting_count === 'number'
                ? s.original_reporting_count
                : undefined,
          }));
        cachedLiveLeads = leads;
        setLiveLeads(leads);
      })
      .catch(() => {
        // Static fallback prompts remain ready.
      });
    return () => ctrl.abort();
  }, [isOpen]);

  const isStreaming = loading || Boolean(state?.streaming);

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    setLoading(false);
    setState((prev) => {
      if (!prev?.streaming) return prev;
      return prev.answer
        ? {
            ...prev,
            streaming: false,
            stages: prev.stages.map((s) => ({ ...s, done: true })),
            truncatedReason: prev.truncatedReason ?? 'Generation stopped.',
          }
        : null;
    });
    composerRef.current?.focus();
  }, []);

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

  // Pause stream when modal closes (keeping sessionStorage intact)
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

  // Two-step Escape (streaming -> stop; idle -> close), focus trap, body scroll lock.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isStreaming) {
          stopGeneration();
        } else {
          onClose();
        }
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
  }, [isOpen, isStreaming, stopGeneration, onClose]);

  const showCitePreview = useCallback((cite?: Citation, el?: HTMLElement | null) => {
    if (!cite || !el || !dialogRef.current) {
      setCitePreview(null);
      return;
    }
    const dRect = dialogRef.current.getBoundingClientRect();
    const aRect = el.getBoundingClientRect();
    const width = Math.min(296, Math.max(196, dRect.width - 24));
    const rawLeft = aRect.left - dRect.left + aRect.width / 2 - width / 2;
    const left = Math.max(12, Math.min(rawLeft, dRect.width - width - 12));
    const placeBelow = aRect.top - dRect.top < 150;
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
      setState(EMPTY_STATE(activeMode, activeRegion));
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

        if (!res.headers.get('content-type')?.includes('text/event-stream')) {
          const data = (await res.json()) as Record<string, unknown>;
          const doneState: AskState = {
            ...EMPTY_STATE(activeMode, activeRegion),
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
        let current: AskState = EMPTY_STATE(activeMode, activeRegion);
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
                const detail =
                  typeof event.detail === 'string' && event.detail ? event.detail : undefined;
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
          setQuery('');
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
          setQuery(readDraft());
          composerRef.current?.focus();
        } else {
          setThread([]);
          setAsked('');
          setState(null);
          setQuery(readDraft());
          composerRef.current?.focus();
        }
      }, 0);
      return () => clearTimeout(t);
    }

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
      composerRef.current?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [isOpen, request, ask]); // eslint-disable-line react-hooks/exhaustive-deps

  const visibleCitations = useMemo(
    () => (state ? filterCited(state.citations, state.answer, state.synthesisType) : []),
    [state]
  );

  const canFollowUp = Boolean(state && !state.streaming && state.answer && asked);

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
    setQuery('');
    saveDraft('');
    void ask(trimmed, scope, { history: [], ...overrides });
  };

  const submitComposer = () => {
    const trimmed = query.trim();
    if (!trimmed || isStreaming) return;
    if (canFollowUp) followUp(trimmed);
    else startOver(trimmed);
  };

  const resetThread = () => {
    abortRef.current?.abort();
    clearSession(scope?.slug ?? null);
    setThread([]);
    setAsked('');
    setState(null);
    setError(null);
    setLoading(false);
    setQuery('');
    setActiveCite(null);
    setCitePreview(null);
    setCopied(false);
    saveDraft('');
    composerRef.current?.focus();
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
    composerRef.current?.focus();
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
      region: state.answerRegion,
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

  const activeModeMeta = MODE_BY_ID[researchMode];
  const suggestions = useMemo(() => {
    if (scope) return STORY_SUGGESTIONS_BY_MODE[researchMode];
    return buildLiveModeSuggestions(
      researchMode,
      liveLeads,
      SUGGESTIONS_BY_MODE[researchMode]
    );
  }, [scope, researchMode, liveLeads]);

  if (!isOpen) return null;

  const idle = !loading && !state && !error;
  const hasThread = thread.length > 0 || Boolean(state) || Boolean(asked);
  const latencyLabel = state ? formatLatency(state.latencyMs) : null;
  const floorMismatch = Boolean(
    state &&
      !state.streaming &&
      state.evidenceAudit &&
      state.evidenceAudit.min_outlets_applied !== minOutlets
  );
  const modeMismatch = Boolean(state && !state.streaming && state.answerMode !== researchMode);
  const regionMismatch = Boolean(
    state && !state.streaming && (state.answerRegion ?? null) !== (regionFilter ?? null)
  );
  const hasLensMismatch = modeMismatch || floorMismatch || regionMismatch;

  const pivotModes = MODE_OPTIONS.filter((m) => m.id !== state?.answerMode);

  const composerPlaceholder = canFollowUp
    ? thread.length >= MAX_THREAD_TURNS - 1
      ? 'Ask one more grounded follow-up…'
      : 'Ask a grounded follow-up on this thread…'
    : scope
      ? activeModeMeta.storyPlaceholder
      : activeModeMeta.placeholder;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center overscroll-contain bg-[rgb(13_14_16/0.44)] backdrop-blur-[10px] motion-safe:animate-[fade-in_120ms_var(--ease-out)_both] dark:bg-[rgb(0_0_0/0.66)] sm:items-start sm:overflow-y-auto sm:p-4 sm:pt-[5vh]"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask-title"
        data-scroll-lock="true"
        style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
        className="relative flex h-[92dvh] w-full max-w-[780px] flex-col overflow-hidden rounded-t-[24px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-[0_24px_72px_-16px_rgb(13_14_16/0.24)] max-sm:motion-safe:animate-[sheet-up_210ms_var(--ease-drawer)_both] sm:h-auto sm:max-h-[88vh] sm:rounded-[20px] sm:motion-safe:transition-[opacity,transform] sm:motion-safe:duration-[140ms] sm:motion-safe:ease-[var(--ease-out)] sm:motion-safe:starting:-translate-y-1 sm:motion-safe:starting:scale-[0.98] sm:motion-safe:starting:opacity-0 dark:shadow-[0_28px_80px_-14px_rgb(0_0_0/0.72)]"
      >
        {/* Floating citation preview tooltip */}
        {citePreview && (
          <div
            role="tooltip"
            style={{
              left: `${citePreview.left}px`,
              top: `${citePreview.top}px`,
              width: `${citePreview.width}px`,
              transform: citePreview.placeBelow ? 'none' : 'translateY(-100%)',
            }}
            className="pointer-events-none absolute z-40 rounded-[12px] border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 shadow-[var(--shadow-lg)] motion-safe:animate-[fade-in_110ms_var(--ease-out)_both]"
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
                    ? `${citePreview.cite.original_reporting_count} original / ${citePreview.cite.independent_count} outlets`
                    : `${citePreview.cite.independent_count} independent ${citePreview.cite.independent_count === 1 ? 'outlet' : 'outlets'}`}
                </p>
                {citePreview.cite.epistemic && (
                  <p className="font-data mt-1 text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                    {isMath ? (
                      <>
                        b {Math.round(citePreview.cite.epistemic.belief * 100)}% · u{' '}
                        {Math.round(citePreview.cite.epistemic.uncertainty * 100)}%
                        {citePreview.cite.epistemic.conflict_k >= 0.25
                          ? ` · Disputed K ${citePreview.cite.epistemic.conflict_k.toFixed(2)}`
                          : ''}
                      </>
                    ) : (
                      <>
                        <span className="text-[var(--verified-teal)]">
                          {Math.round(citePreview.cite.epistemic.belief * 100)}% confirmed
                        </span>
                        {Math.round(citePreview.cite.epistemic.uncertainty * 100) > 0
                          ? ` · ${Math.round(citePreview.cite.epistemic.uncertainty * 100)}% open`
                          : ''}
                        {citePreview.cite.epistemic.conflict_k >= 0.25 ? ' · Newsrooms disagree' : ''}
                      </>
                    )}
                  </p>
                )}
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

        {/* Mobile drag handle */}
        <div
          className="flex shrink-0 cursor-grab touch-none justify-center pb-1 pt-2.5 active:cursor-grabbing sm:hidden"
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
          aria-hidden="true"
        >
          <span className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* ------------------------------------------------- Row 1: Header */}
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--accent)]">
              <AskSparkle />
            </span>
            <h2
              id="ask-title"
              className="font-display shrink-0 text-[18px] font-semibold tracking-[-0.02em] text-[var(--foreground)]"
            >
              The Wire Room
            </h2>

            {scope && (
              <span className="inline-flex max-w-[240px] min-w-0 items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--surface)] py-0.5 pl-2 pr-1 text-[11px] text-[var(--foreground-muted)] sm:max-w-[320px]">
                <span className="font-data shrink-0 uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
                  Story
                </span>
                <span className="truncate font-medium text-[var(--foreground)]">{scope.title}</span>
                <button
                  type="button"
                  onClick={() => switchScope(null)}
                  aria-label="Clear story scope and query full wire"
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[var(--foreground-subtle)] transition-colors hover:bg-[var(--surface-sunken)] hover:text-[var(--foreground)]"
                >
                  ×
                </button>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasThread && (
              <button
                type="button"
                onClick={resetThread}
                className="font-data inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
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
        </header>

        {/* -------------------------------------------- Row 2: Lens Controls */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--background)]/75 px-4 py-2 sm:px-5">
          <ModeSelector value={researchMode} onChange={setResearchMode} />
          <div className="flex flex-wrap items-center gap-1.5">
            <CorroborationSelector value={minOutlets} onChange={setMinOutlets} />
            <RegionSelector value={regionFilter} onChange={setRegionFilter} />
          </div>
        </div>

        {/* ------------------------------------------------ Thread Canvas */}
        <div
          data-scroll-lock="true"
          onScroll={() => citePreview && setCitePreview(null)}
          className="scroll-slim min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[var(--background)]/45 px-4 py-5 sm:px-6"
          aria-live="polite"
        >
          {/* Earlier turns in this research thread */}
          {thread.map((turn, i) => (
            <article
              key={`${i}-${turn.q.slice(0, 20)}`}
              className="mb-6 border-b border-[var(--border)] pb-6 opacity-80 transition-opacity hover:opacity-100"
            >
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="font-data rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] uppercase tracking-[0.06em] text-[var(--foreground-muted)]">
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
              <p className="font-display mb-2 text-[19px] font-medium leading-snug text-[var(--foreground-muted)]">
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

          {/* Current question headline + lens mismatch re-run pill */}
          {asked && !idle && (
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2.5">
              <p
                ref={currentRef}
                className="font-display min-w-0 flex-1 scroll-mt-4 text-[22px] font-semibold leading-tight tracking-[-0.02em] text-[var(--foreground)] sm:text-[24px]"
              >
                {asked}
              </p>
              {hasLensMismatch && state && !state.streaming && (
                <button
                  type="button"
                  onClick={() =>
                    startOver(asked, {
                      mode: researchMode,
                      minOutlets,
                      region: regionFilter,
                    })
                  }
                  className="font-data shrink-0 rounded-[var(--radius-pill)] border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2.5 py-1 text-[10.5px] font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/16"
                >
                  Re-run as {MODE_BY_ID[researchMode].label}
                  {floorMismatch ? ` · ${minOutlets}+` : ''}
                  {regionMismatch ? ` · ${regionLabel(regionFilter)}` : ''} →
                </button>
              )}
            </div>
          )}

          {error && (
            <div className="mb-5 rounded-[12px] border border-[var(--wire-red)]/35 bg-[var(--surface-elevated)] p-4">
              <p className="text-[13.5px] text-[var(--foreground)]">{error}</p>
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
              <PipelineTrace
                stages={state.stages}
                streaming={state.streaming}
                hasText={Boolean(state.answer || state.verification)}
                waitingText={WAITING_STAGES[waitingStage]}
              />

              {state.evidenceAudit && <EvidenceAuditStrip audit={state.evidenceAudit} />}

              {state.degradedReason && (
                <p className="rounded-[10px] border border-[var(--signal-amber)]/35 bg-[var(--signal-amber)]/10 px-3 py-2 text-[12.5px] text-[var(--foreground-muted)]">
                  {state.degradedReason}
                </p>
              )}

              {state.verification && (
                <ClaimVerdictCard
                  result={state.verification}
                  query={asked}
                  onNavigate={onClose}
                />
              )}

              {state.streaming && !state.answer && state.citations.length > 0 && !state.evidenceAudit && (
                <p className="font-data text-[11px] text-[var(--foreground-muted)]">
                  Reading {state.citations.length}{' '}
                  {state.citations.length === 1 ? 'story' : 'stories'} from{' '}
                  {state.sources.length} {state.sources.length === 1 ? 'outlet' : 'outlets'}…
                </p>
              )}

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
                <p className="rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-[12.5px] text-[var(--foreground-muted)]">
                  {state.truncatedReason}
                </p>
              )}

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
                <p className="border-t border-[var(--border)] pt-4 text-[13.5px] text-[var(--foreground-muted)]">
                  No matching reporting is on the wire under this filter yet.{' '}
                  {minOutlets > 1 || regionFilter ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMinOutlets(1);
                        setRegionFilter(null);
                        startOver(asked, { minOutlets: 1, region: null });
                      }}
                      className="font-medium text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-4 transition-colors hover:decoration-[var(--accent)]"
                    >
                      Broaden to Global · Any wire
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

              {/* Actions, Mode Pivots & Telemetry */}
              {!state.streaming && state.answer && (
                <div className="space-y-3.5 border-t border-[var(--border)] pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={copyBrief}
                      data-cursor="copy"
                      data-cursor-label={copied ? 'Copied' : 'Copy brief'}
                      className="pill min-w-[148px] justify-center border border-[var(--border)] bg-[var(--surface-elevated)] !px-3 !py-1.5 text-[12px] text-[var(--foreground)] transition-colors hover:border-[var(--border-hover)]"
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
                      className="pill group border border-[var(--border)] bg-[var(--surface-elevated)] !px-3 !py-1.5 text-[12px] text-[var(--foreground)] transition-colors hover:border-[var(--border-hover)]"
                    >
                      Open in /verify
                      <ArrowRight size={12} className="nudge-arrow text-[var(--accent)]" />
                    </Link>
                  </div>

                  {/* One-click analytical mode pivots */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-data mr-0.5 text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                      Switch lens
                    </span>
                    {pivotModes.map((pm) => (
                      <button
                        key={pm.id}
                        type="button"
                        onClick={() => {
                          setResearchMode(pm.id);
                          startOver(asked, { mode: pm.id });
                        }}
                        className="font-data rounded-[var(--radius-pill)] border border-[var(--border)] bg-[var(--surface)]/70 px-2.5 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--surface-elevated)] hover:text-[var(--foreground)]"
                      >
                        {pm.shortPivot}
                      </button>
                    ))}
                  </div>

                  <div className="font-data flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10.5px] text-[var(--foreground-subtle)]">
                    <span>
                      {state.synthesisType === 'llm'
                        ? visibleCitations.length > 0
                          ? `${MODE_BY_ID[state.answerMode].label} · ${formatModelName(state.model)}`
                          : `Wire check · ${formatModelName(state.model)}`
                        : `${MODE_BY_ID[state.answerMode].label} · Extractive wire assembly`}
                    </span>
                    {state.answerRegion && <span>· {regionLabel(state.answerRegion)}</span>}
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

              {/* Grounded follow-up suggestions */}
              {!state.streaming && state.followups.length > 0 && (
                <section aria-label="Suggested follow-up questions" className="pt-1">
                  <p className="eyebrow mb-2">Dig deeper</p>
                  <div className="flex flex-wrap gap-1.5">
                    {state.followups.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => followUp(q)}
                        className="pill group max-w-full border border-[var(--border)] bg-[var(--surface-elevated)] !px-3 !py-1.5 text-left text-[12px] leading-snug text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
                      >
                        <span className="truncate">{q}</span>
                        <ArrowRight size={11} className="nudge-arrow shrink-0" />
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* --------------------------------------------------- Idle View */}
          {idle && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-3">
                <p className="text-[13.5px] text-[var(--foreground-muted)]">
                  {activeModeMeta.description}
                </p>
                <span className="font-data text-[10.5px] uppercase tracking-[0.08em] text-[var(--accent)]">
                  {activeModeMeta.label} · {FLOOR_OPTIONS.find((f) => f.value === minOutlets)?.label} ·{' '}
                  {regionLabel(regionFilter)}
                </span>
              </div>

              <div>
                <p className="eyebrow mb-2.5">
                  {scope
                    ? `Try in ${activeModeMeta.label}`
                    : liveLeads.length > 0
                      ? `Live on the wire · ${activeModeMeta.label}`
                      : `Suggested ${activeModeMeta.label.toLowerCase()} prompts`}
                </p>
                <div className="grid gap-2">
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => startOver(suggestion)}
                      className="group flex w-full items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-left text-[13.5px] leading-snug text-[var(--foreground)] transition-[border-color,box-shadow] duration-[140ms] ease-[var(--ease-out)] hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-sm)]"
                    >
                      <span className="min-w-0 flex-1">{suggestion}</span>
                      <ArrowRight
                        size={13}
                        className="nudge-arrow shrink-0 text-[var(--foreground-subtle)] group-hover:text-[var(--foreground)]"
                      />
                    </button>
                  ))}
                </div>
              </div>

              {recent.length > 0 && !scope && (
                <div>
                  <p className="eyebrow mb-1.5">Recent desk queries</p>
                  <ul className="divide-y divide-[var(--border)]/70 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)]">
                    {recent.map((q) => (
                      <li key={q} className="flex items-center gap-1 pr-1.5">
                        <button
                          type="button"
                          onClick={() => startOver(q)}
                          className="group flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left text-[13px] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                        >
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
                            className="shrink-0 text-[var(--foreground-subtle)]"
                          >
                            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                            <path d="M3 3v5h5M12 7v5l3 2" />
                          </svg>
                          <span className="min-w-0 flex-1 truncate">{q}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setRecent(removeRecent(q))}
                          aria-label={`Remove "${q}" from recent queries`}
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[13px] text-[var(--foreground-subtle)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <ol className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-4 sm:grid-cols-3 sm:gap-5">
                {[
                  ['Original desks', 'Syndicated wire reprints collapse back to their true originating desk.'],
                  ['Honest uncertainty', 'See what is confirmed, what is still open, and where newsrooms clash.'],
                  ['Inline receipts', 'Every sentence links [n] straight to checked stories on record.'],
                ].map(([title, body], i) => (
                  <li key={title} className="min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="font-data text-[10px] font-semibold tabular-nums text-[var(--foreground-subtle)]">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <p className="text-[12px] font-medium text-[var(--foreground)]">{title}</p>
                    </div>
                    <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--foreground-muted)]">
                      {body}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>

        {/* -------------------------------- Unified Sticky Bottom Composer */}
        <div className="pb-safe shrink-0 border-t border-[var(--border)] bg-[var(--surface-elevated)] px-4 pb-3 pt-3 sm:px-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitComposer();
            }}
            className="rounded-[14px] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 transition-[border-color,box-shadow] duration-[150ms] ease-[var(--ease-out)] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/20"
          >
            <div className="flex items-end gap-2">
              <textarea
                ref={composerRef}
                rows={1}
                value={query}
                maxLength={500}
                onChange={(e) => {
                  setQuery(e.target.value);
                  saveDraft(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submitComposer();
                  }
                }}
                placeholder={composerPlaceholder}
                aria-label={canFollowUp ? 'Follow-up research question' : 'Your research question'}
                className="max-h-[120px] min-h-[28px] min-w-0 flex-1 resize-none bg-transparent py-1 text-[15px] leading-snug text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none sm:text-[15.5px]"
              />

              <div className="flex shrink-0 items-center gap-1.5">
                {query.length > 380 && (
                  <span className="font-data text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                    {query.length}/500
                  </span>
                )}

                <VoiceInput
                  hintPlacement="above"
                  onTranscript={(text) => {
                    setQuery(text);
                    saveDraft(text);
                  }}
                  onFinal={(text) => (canFollowUp ? followUp(text) : startOver(text))}
                />

                {isStreaming ? (
                  <button
                    type="button"
                    onClick={stopGeneration}
                    aria-label="Stop generating"
                    className="pill shrink-0 border border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10 !px-3 !py-1.5 text-[12px] font-medium text-[var(--wire-red)] transition-colors hover:bg-[var(--wire-red)]/16"
                  >
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-[2px] bg-current"
                    />
                    <span>Stop</span>
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!query.trim()}
                    className="pill pill-solid shrink-0 !px-3.5 !py-1.5 text-[12.5px] disabled:pointer-events-none disabled:opacity-30"
                  >
                    <span>{canFollowUp ? 'Send' : activeModeMeta.submitLabel}</span>
                    <ArrowRight size={13} />
                  </button>
                )}
              </div>
            </div>
          </form>

          <div className="mt-2 flex items-center justify-between gap-3 text-[10.5px] text-[var(--foreground-subtle)]">
            <span className="truncate">
              {canFollowUp
                ? `Continuing thread (${thread.length + 1}/${MAX_THREAD_TURNS + 1}) · Strictly grounded in coverage on record.`
                : 'Grounded strictly in clustered wire coverage on record. Nothing is browsed live.'}
            </span>
            <span className="font-data hidden shrink-0 items-center gap-2.5 sm:flex">
              <span>↵ send</span>
              <span>⇧↵ newline</span>
              <span>esc {isStreaming ? 'stop' : 'close'}</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
