"use client";

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';

import { EvidenceLensToggle, useEvidenceLens } from '@/components/EvidenceLensProvider';
import { ArrowRight, CheckIcon, LinkIcon } from '@/components/icons';
import SourceLogo from '@/components/SourceLogo';
import { EpistemicGauge } from '@/components/story/EpistemicGauge';
import ListenButton from '@/components/story/ListenButton';
import { VerificationReceiptTrigger } from '@/components/story/VerificationReceiptModal';
import VoiceInput from '@/components/VoiceInput';
import { verifyClaim } from '@/lib/api';
import { SITE_URL } from '@/lib/site';
import { relativeTime } from '@/lib/time';
import type { ClaimEvidenceLink, ClaimVerificationResult } from '@/lib/types';

/**
 * VerifyWorkbench — Calm, high-signal Claim & Headline Verification Desk.
 *
 * Accepts any headline, compound claim, or news article URL.
 * Runs against Ultra News's Wire Room archive + live global newsrooms,
 * collapsing syndicated wire reprints, highlighting contradictions/fact-checks,
 * and surfacing a plain-English verdict alongside an optional Math lens.
 */

const RECENT_STORAGE_KEY = 'ultranews:verify:recent:v2';
const MAX_RECENT = 4;
const URL_SYNC_EVENT = 'ultranews:verify-url';

interface RecentCheck {
  claim: string;
  status: string;
}

interface ExampleItem {
  label: string;
  claim: string;
}

const VERDICT_META: Record<
  string,
  { headline: string; shortLabel: string; dotColor: string; textColor: string }
> = {
  corroborated: {
    headline: 'Corroborated across independent newsrooms',
    shortLabel: 'Corroborated',
    dotColor: 'var(--verified-teal)',
    textColor: 'text-[var(--verified-teal)]',
  },
  developing: {
    headline: 'Developing — early independent confirmation',
    shortLabel: 'Developing',
    dotColor: 'var(--signal-amber)',
    textColor: 'text-[var(--signal-amber)]',
  },
  partially_supported: {
    headline: 'Partially supported — check each part below',
    shortLabel: 'Partially supported',
    dotColor: 'var(--signal-amber)',
    textColor: 'text-[var(--signal-amber)]',
  },
  disputed: {
    headline: 'Disputed across newsrooms',
    shortLabel: 'Disputed',
    dotColor: 'var(--wire-red)',
    textColor: 'text-[var(--wire-red)]',
  },
  contradicted: {
    headline: 'Contradicted by independent reporting',
    shortLabel: 'Contradicted',
    dotColor: 'var(--wire-red)',
    textColor: 'text-[var(--wire-red)]',
  },
  unsupported: {
    headline: 'Attributed to officials — not independently verified',
    shortLabel: 'Attributed only',
    dotColor: 'var(--signal-amber)',
    textColor: 'text-[var(--signal-amber)]',
  },
  single_source_unconfirmed: {
    headline: 'Single source — unconfirmed',
    shortLabel: 'Single source',
    dotColor: 'var(--signal-amber)',
    textColor: 'text-[var(--signal-amber)]',
  },
  not_seen_on_wire: {
    headline: 'No independent coverage found',
    shortLabel: 'Not observed',
    dotColor: 'var(--foreground-subtle)',
    textColor: 'text-[var(--foreground-muted)]',
  },
};

const STANCE_LABEL: Record<string, { label: string; color: string }> = {
  supports: { label: 'Confirms', color: 'text-[var(--verified-teal)]' },
  contradicts: { label: 'Contradicts', color: 'text-[var(--wire-red)]' },
  attributes: { label: 'Attributed', color: 'text-[var(--signal-amber)]' },
  contextualises: { label: 'Context', color: 'text-[var(--foreground-muted)]' },
  mentions: { label: 'Mentions', color: 'text-[var(--foreground-subtle)]' },
  unclear: { label: 'Unclear', color: 'text-[var(--foreground-subtle)]' },
};

const LOADING_STAGES = [
  'Checking Ultra News wire archive…',
  'Sweeping independent newsrooms worldwide…',
  'Collapsing wire reprints and scoring agreement…',
];

function readUrlQuery(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get('q') || params.get('claim') || '').slice(0, 500);
  } catch {
    return '';
  }
}

function subscribeUrlQuery(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('popstate', onChange);
  window.addEventListener(URL_SYNC_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(URL_SYNC_EVENT, onChange);
  };
}

function syncVerifyUrl(trimmed: string) {
  if (typeof window === 'undefined') return;
  try {
    const nextUrl = trimmed ? `/verify?q=${encodeURIComponent(trimmed)}` : '/verify';
    window.history.replaceState(null, '', nextUrl);
    window.dispatchEvent(new Event(URL_SYNC_EVENT));
  } catch {
    // Ignore history restrictions in embedded previews.
  }
}

function loadRecentChecks(): RecentCheck[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RecentCheck => Boolean(item && typeof item.claim === 'string'))
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

function saveRecentCheck(claim: string, status: string): RecentCheck[] {
  const prev = loadRecentChecks();
  const next: RecentCheck[] = [
    { claim, status },
    ...prev.filter((item) => item.claim.toLowerCase() !== claim.toLowerCase()),
  ].slice(0, MAX_RECENT);
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota / privacy mode errors.
  }
  return next;
}

function buildListenScript(res: ClaimVerificationResult): string {
  const meta = VERDICT_META[res.expanded_status] || VERDICT_META[res.verdict] || VERDICT_META.not_seen_on_wire;
  const summary = (res.editorial_summary || res.note || '').trim();
  const summaryLower = summary.toLowerCase();
  // Skip points the summary already says — every extra sentence adds
  // synthesis time before the listener hears anything.
  const fresh = (points?: string[]) =>
    (points || [])
      .map((p) => p.trim())
      .filter((p) => p && !summaryLower.includes(p.toLowerCase().replace(/[.\s]+$/, '')))
      .slice(0, 2);
  const confirmed = fresh(res.confirmed_points);
  const disputed = fresh(res.disputed_points);

  const parts = [`${meta.headline}.`, `The claim: ${res.normalized_claim || res.claim}.`, summary];
  if (confirmed.length > 0) parts.push(`Confirmed: ${confirmed.join(' ')}`);
  if (disputed.length > 0) parts.push(`Caution: ${disputed.join(' ')}`);
  return parts.filter(Boolean).join(' ');
}

export default function VerifyWorkbench({ examples }: { examples: ExampleItem[] }) {
  const { isMath } = useEvidenceLens();
  const urlQuery = useSyncExternalStore(subscribeUrlQuery, readUrlQuery, () => '');

  const [input, setInput] = useState('');
  const [liveSearch, setLiveSearch] = useState(true);
  const [loading, setLoading] = useState(false);
  const [stageIdx, setStageIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClaimVerificationResult | null>(null);
  const [recent, setRecent] = useState<RecentCheck[]>([]);
  const [copiedKey, setCopiedKey] = useState<'link' | 'summary' | null>(null);
  const [showReprints, setShowReprints] = useState(false);

  const lastCheckedRef = useRef<string>('');
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setRecent(loadRecentChecks());
  }, []);

  // Animate progress stage calmly while verification runs
  useEffect(() => {
    if (!loading) {
      setStageIdx(0);
      return;
    }
    const t1 = window.setTimeout(() => setStageIdx(1), 420);
    const t2 = window.setTimeout(() => setStageIdx(2), 1150);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [loading]);

  const runCheck = useCallback(
    async (rawClaim: string, opts?: { syncUrl?: boolean; useLive?: boolean }) => {
      const trimmed = rawClaim.trim();
      if (trimmed.length < 3) {
        setError('Enter at least a short headline, claim, or article URL.');
        return;
      }
      const useLive = opts?.useLive ?? liveSearch;
      setInput(trimmed);
      setError(null);
      setLoading(true);
      setShowReprints(false);
      lastCheckedRef.current = `${trimmed}::${useLive}`;
      if (opts?.syncUrl !== false) {
        syncVerifyUrl(trimmed);
      }
      try {
        const data = await verifyClaim(trimmed, 5, useLive);
        setResult(data);
        setRecent(saveRecentCheck(data.normalized_claim || trimmed, data.expanded_status || data.verdict));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to verify right now. Please try again.');
      } finally {
        setLoading(false);
      }
    },
    [liveSearch]
  );

  // Auto-run when arriving via `/verify?q=...`
  useEffect(() => {
    if (!urlQuery) return;
    const key = `${urlQuery}::${liveSearch}`;
    if (lastCheckedRef.current === key) return;
    void runCheck(urlQuery, { syncUrl: false });
  }, [urlQuery, liveSearch, runCheck]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runCheck(input);
  };

  const handleCopy = async (kind: 'link' | 'summary') => {
    if (!result) return;
    const meta = VERDICT_META[result.expanded_status] || VERDICT_META[result.verdict] || VERDICT_META.not_seen_on_wire;
    const shareUrl = `${SITE_URL}/verify?q=${encodeURIComponent(result.claim)}`;
    const text =
      kind === 'link'
        ? shareUrl
        : `${meta.shortLabel}: ${result.normalized_claim || result.claim}\n${result.editorial_summary || result.note}\n${shareUrl}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures in restricted environments.
    }
  };

  // Deduplicate evidence sources cleanly (separate original desks vs collapsed wire reprints)
  const { originalSources, syndicatedSources } = useMemo(() => {
    const raw: ClaimEvidenceLink[] = [];
    const seenKeys = new Set<string>();

    const pushSource = (ev: ClaimEvidenceLink) => {
      const key = `${(ev.publisher_domain || ev.outlet).toLowerCase()}::${(ev.url || '').slice(0, 80)}`;
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      raw.push(ev);
    };

    if (result?.evidence_sources && result.evidence_sources.length > 0) {
      result.evidence_sources.forEach(pushSource);
    } else if (result?.sub_claims) {
      for (const sc of result.sub_claims) {
        (sc.evidence_sample || []).forEach(pushSource);
      }
    }

    return {
      originalSources: raw.filter((s) => !s.is_syndicated),
      syndicatedSources: raw.filter((s) => s.is_syndicated),
    };
  }, [result]);

  const verdictMeta = result
    ? VERDICT_META[result.expanded_status] || VERDICT_META[result.verdict] || VERDICT_META.not_seen_on_wire
    : null;

  const isCompound = Boolean(result && result.sub_claims && result.sub_claims.length > 1);
  const listenScript = useMemo(() => (result ? buildListenScript(result) : ''), [result]);

  return (
    <div className="space-y-8">
      {/* -------------------------------------------------- Input Form */}
      <form
        onSubmit={onSubmit}
        className="rounded-[14px] border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 transition-colors focus-within:border-[var(--border-strong)] sm:p-4"
      >
        <label htmlFor="verify-claim-input" className="sr-only">
          Headline, claim, or article URL to verify
        </label>
        <textarea
          ref={inputRef}
          id="verify-claim-input"
          rows={2}
          maxLength={500}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void runCheck(input);
            }
          }}
          placeholder="Paste any news headline, factual claim, or article URL…"
          className="w-full resize-none bg-transparent text-[15.5px] leading-[1.5] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none"
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--foreground-muted)] select-none">
              <input
                type="checkbox"
                checked={liveSearch}
                onChange={(e) => setLiveSearch(e.target.checked)}
                className="h-3.5 w-3.5 cursor-pointer accent-[var(--verified-teal)]"
              />
              <span>Include live global newsrooms</span>
            </label>
            {input.trim() && (
              <button
                type="button"
                onClick={() => {
                  setInput('');
                  setResult(null);
                  setError(null);
                  lastCheckedRef.current = '';
                  syncVerifyUrl('');
                  inputRef.current?.focus();
                }}
                className="cursor-pointer text-[12px] text-[var(--foreground-subtle)] transition-colors hover:text-[var(--foreground)]"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <VoiceInput
              onTranscript={(text) => setInput(text)}
              onFinal={(text) => {
                setInput(text);
                void runCheck(text);
              }}
              hintPlacement="above"
            />
            <button
              type="submit"
              disabled={loading || input.trim().length < 3}
              className="pill pill-solid !px-4 !py-2 text-[13px] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {loading ? 'Checking…' : 'Verify claim'}
            </button>
          </div>
        </div>
      </form>

      {/* -------------------------------------------------- Error State */}
      {error && (
        <div
          role="alert"
          className="rounded-[12px] border border-[var(--wire-red)]/35 bg-[var(--wire-red)]/[0.06] px-4 py-3 text-[13.5px] text-[var(--foreground)]"
        >
          {error}
        </div>
      )}

      {/* -------------------------------------------------- Loading State */}
      {loading && (
        <div
          aria-live="polite"
          className="rounded-[14px] border border-[var(--border)] bg-[var(--surface-elevated)] px-5 py-6"
        >
          <div className="flex items-center gap-3">
            <span
              className="h-2 w-2 shrink-0 rounded-full bg-[var(--verified-teal)] motion-safe:animate-pulse"
              aria-hidden="true"
            />
            <p className="text-[14px] font-medium text-[var(--foreground)]">
              {liveSearch ? LOADING_STAGES[stageIdx] : LOADING_STAGES[0]}
            </p>
          </div>
          <div className="mt-4 space-y-2.5">
            <div className="h-3 w-3/4 rounded bg-[var(--surface-sunken)] motion-safe:animate-pulse" />
            <div className="h-3 w-1/2 rounded bg-[var(--surface-sunken)] motion-safe:animate-pulse" />
          </div>
        </div>
      )}

      {/* -------------------------------------------------- Idle Suggestions */}
      {!loading && !result && (
        <div className="space-y-6">
          {examples.length > 0 && (
            <div>
              <h2 className="text-[13px] font-medium text-[var(--foreground-subtle)]">
                Try a claim
              </h2>
              <div className="mt-2.5 divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {examples.map((ex) => (
                  <button
                    key={ex.claim}
                    type="button"
                    onClick={() => void runCheck(ex.claim)}
                    className="group flex w-full cursor-pointer items-baseline justify-between gap-4 py-3 text-left transition-colors hover:text-[var(--accent)]"
                  >
                    <span className="min-w-0 text-[14.5px] text-[var(--foreground)] group-hover:text-[var(--accent)]">
                      {ex.claim}
                    </span>
                    <span className="shrink-0 text-[12px] text-[var(--foreground-subtle)]">
                      {ex.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {recent.length > 0 && (
            <div>
              <h2 className="text-[13px] font-medium text-[var(--foreground-subtle)]">
                Recent checks
              </h2>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {recent.map((item) => (
                  <button
                    key={item.claim}
                    type="button"
                    onClick={() => void runCheck(item.claim)}
                    className="max-w-full cursor-pointer truncate text-left text-[13.5px] text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:text-[var(--foreground)]"
                  >
                    {item.claim}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* -------------------------------------------------- Result Dossier */}
      {!loading && result && verdictMeta && (
        <div className="space-y-8">
          {/* 1. Primary Verdict Card */}
          <section
            aria-labelledby="verify-verdict-heading"
            className="rounded-[14px] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 sm:p-6"
          >
            {/* Status header + Plain/Math toggle + Audio */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: verdictMeta.dotColor }}
                    aria-hidden="true"
                  />
                  <h2
                    id="verify-verdict-heading"
                    className={`font-display text-[22px] font-semibold leading-tight tracking-[-0.02em] sm:text-[25px] ${verdictMeta.textColor}`}
                  >
                    {verdictMeta.headline}
                  </h2>
                </div>
                {result.extracted_from_url && (
                  <p className="text-[12.5px] text-[var(--foreground-subtle)]">
                    Checked headline from{' '}
                    <span className="text-[var(--foreground-muted)]">
                      {result.extracted_from_url.domain}
                    </span>
                    : &ldquo;{result.normalized_claim || result.extracted_from_url.original_title}&rdquo;
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <EvidenceLensToggle size="xs" />
                {listenScript && (
                  <ListenButton
                    text={listenScript}
                    label="Listen"
                    context="verify"
                    title="Claim verification summary"
                  />
                )}
              </div>
            </div>

            {/* Grounded Editorial Summary */}
            <p className="mt-4 max-w-[65ch] text-[15.5px] leading-[1.6] text-[var(--foreground)]">
              {result.editorial_summary || result.note}
            </p>

            {/* Key Confirmed / Disputed Points (only when present and non-redundant) */}
            {((result.confirmed_points && result.confirmed_points.length > 0) ||
              (result.disputed_points && result.disputed_points.length > 0)) && (
              <ul className="mt-4 space-y-1.5 text-[13.5px] leading-[1.55] text-[var(--foreground-muted)]">
                {(result.confirmed_points || []).map((pt, i) => (
                  <li key={`c-${i}`} className="flex items-start gap-2">
                    <span
                      className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--verified-teal)]"
                      aria-hidden="true"
                    />
                    <span>{pt}</span>
                  </li>
                ))}
                {(result.disputed_points || []).map((pt, i) => (
                  <li key={`d-${i}`} className="flex items-start gap-2">
                    <span
                      className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--signal-amber)]"
                      aria-hidden="true"
                    />
                    <span>{pt}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* Consensus Spectrum (Plain by default, Subjective Logic in Math mode) */}
            {result.epistemic && (
              <div className="mt-5 border-t border-[var(--border)] pt-5">
                <EpistemicGauge opinion={result.epistemic} variant="dossier" />
              </div>
            )}

            {/* Calm inline metadata strip + actions */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
              <p className="font-data text-[11.5px] tabular-nums text-[var(--foreground-subtle)]">
                {originalSources.length > 0
                  ? `${originalSources.length} independent ${originalSources.length === 1 ? 'newsroom' : 'newsrooms'}`
                  : '0 matching newsrooms'}
                {result.search_scope && result.search_scope.collapsed_reprints > 0
                  ? ` · ${result.search_scope.collapsed_reprints} wire ${result.search_scope.collapsed_reprints === 1 ? 'reprint' : 'reprints'} collapsed`
                  : ''}
                {result.search_scope?.live_scan_used
                  ? ` · Wire + live scan (${result.search_scope.live_articles_scanned} checked)`
                  : ' · Wire archive'}
                {isMath && result.methodology_version ? ` · ${result.methodology_version}` : ''}
              </p>

              <div className="flex flex-wrap items-center gap-3 text-[12px]">
                <button
                  type="button"
                  onClick={() => void handleCopy('link')}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                >
                  {copiedKey === 'link' ? (
                    <>
                      <CheckIcon size={12} className="text-[var(--verified-teal)]" />
                      <span className="text-[var(--verified-teal)]">Link copied</span>
                    </>
                  ) : (
                    <>
                      <LinkIcon size={12} />
                      <span>Share link</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy('summary')}
                  className="cursor-pointer text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                >
                  {copiedKey === 'summary' ? 'Copied summary' : 'Copy summary'}
                </button>
                {result.verification_receipt && (
                  <VerificationReceiptTrigger
                    receipt={result.verification_receipt}
                    slug={`verify-${result.proof_hash?.slice(0, 8) || 'claim'}`}
                    title={result.normalized_claim || result.claim}
                    compact
                  />
                )}
              </div>
            </div>
          </section>

          {/* 2. Ultra News Matched Dossier Link (when our Wire Room has a full dossier) */}
          {result.lead_match && result.lead_match.verified_event_match && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/70 px-4 py-3.5">
              <div className="min-w-0">
                <p className="text-[12px] text-[var(--foreground-subtle)]">
                  Full dossier in Ultra News
                </p>
                <p className="mt-0.5 truncate text-[14.5px] font-medium text-[var(--foreground)]">
                  {result.lead_match.title}
                </p>
              </div>
              <Link
                href={`/story/${result.lead_match.slug}`}
                className="group inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium text-[var(--accent)] hover:underline"
              >
                <span>Open dossier</span>
                <ArrowRight size={13} className="nudge-arrow" />
              </Link>
            </div>
          )}

          {/* 3. Atomic Sub-Claims (ONLY shown for multi-part compound claims) */}
          {isCompound && (
            <section aria-labelledby="sub-claims-heading" className="space-y-3">
              <h3 id="sub-claims-heading" className="font-display text-[19px] font-semibold text-[var(--foreground)]">
                Claim breakdown
              </h3>
              <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {result.sub_claims.map((sc, idx) => {
                  const scMeta =
                    VERDICT_META[sc.expanded_status] ||
                    VERDICT_META[sc.status] ||
                    VERDICT_META.not_seen_on_wire;
                  return (
                    <li key={idx} className="flex flex-wrap items-baseline justify-between gap-3 py-3.5">
                      <p className="min-w-0 flex-1 text-[14.5px] leading-[1.5] text-[var(--foreground)]">
                        {sc.text}
                      </p>
                      <span className={`font-data shrink-0 text-[12px] font-medium ${scMeta.textColor}`}>
                        {scMeta.shortLabel}
                        {sc.independence_group_count > 0
                          ? ` · ${sc.independence_group_count} ${sc.independence_group_count === 1 ? 'origin' : 'origins'}`
                          : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* 4. Independent Newsrooms Ledger */}
          {originalSources.length > 0 && (
            <section aria-labelledby="sources-ledger-heading" className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3
                  id="sources-ledger-heading"
                  className="font-display text-[19px] font-semibold text-[var(--foreground)]"
                >
                  Independent reporting checked
                </h3>
                <span className="font-data text-[12px] tabular-nums text-[var(--foreground-subtle)]">
                  {originalSources.length} {originalSources.length === 1 ? 'outlet' : 'outlets'}
                </span>
              </div>

              <ul className="divide-y divide-[var(--border)] border-y border-[var(--border)]">
                {originalSources.map((src, idx) => {
                  const st = STANCE_LABEL[src.stance] || STANCE_LABEL.mentions;
                  const headlineText = src.title || src.span_excerpt;
                  const when = src.published_at ? relativeTime(new Date(src.published_at)) : null;
                  const sourceKind =
                    src.evidence_class === 'fact_check'
                      ? 'Fact check'
                      : src.origin === 'primary_source'
                        ? 'Primary source'
                        : src.provenance === 'wire_archive'
                          ? 'Wire archive'
                          : 'Live scan';

                  return (
                    <li key={`${src.publisher_domain}-${idx}`} className="py-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <SourceLogo
                            domain={src.publisher_domain}
                            name={src.outlet}
                            size="sm"
                          />
                          <span className="truncate text-[13.5px] font-semibold text-[var(--foreground)]">
                            {src.outlet}
                          </span>
                          <span className="text-[12px] text-[var(--foreground-subtle)]">
                            · {sourceKind}
                          </span>
                          {when && (
                            <span
                              className="font-data text-[11.5px] text-[var(--foreground-subtle)]"
                              suppressHydrationWarning
                            >
                              · {when}
                            </span>
                          )}
                        </div>
                        <span className={`font-data text-[11.5px] font-medium ${st.color}`}>
                          {st.label}
                        </span>
                      </div>

                      {headlineText && (
                        <p className="mt-1.5 text-[15px] font-medium leading-[1.45] text-[var(--foreground)]">
                          {src.url ? (
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="headline-link hover:text-[var(--accent)]"
                            >
                              {headlineText}
                            </a>
                          ) : (
                            headlineText
                          )}
                        </p>
                      )}

                      {src.rationale && (
                        <p className="mt-1 text-[13px] leading-[1.5] text-[var(--foreground-muted)]">
                          {src.rationale}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>

              {/* Collapsed wire reprints disclosure (only when present) */}
              {syndicatedSources.length > 0 && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowReprints((v) => !v)}
                    className="cursor-pointer text-[12.5px] text-[var(--foreground-subtle)] underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:text-[var(--foreground)]"
                  >
                    {showReprints
                      ? 'Hide collapsed wire reprints'
                      : `Show ${syndicatedSources.length} collapsed wire ${syndicatedSources.length === 1 ? 'reprint' : 'reprints'} (not counted as independent)`}
                  </button>

                  {showReprints && (
                    <ul className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
                      {syndicatedSources.map((src, idx) => (
                        <li key={`syn-${idx}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-[13px]">
                          <div className="min-w-0 flex-1">
                            <span className="font-medium text-[var(--foreground-muted)]">
                              {src.outlet}
                            </span>
                            {src.title && (
                              <span className="text-[var(--foreground-subtle)]">
                                {' '}— {src.title}
                              </span>
                            )}
                          </div>
                          <span className="font-data shrink-0 text-[11px] text-[var(--foreground-subtle)]">
                            {src.wire_credit ? `Reprint · ${src.wire_credit}` : 'Syndicated copy'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          )}

          {/* 5. Concise Limitations (only substantive notes, zero wall of boilerplate) */}
          {result.syndication_warning && (
            <p className="text-[13px] leading-[1.55] text-[var(--foreground-muted)]">
              {result.syndication_warning}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
