"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useEvidenceLens } from '@/components/EvidenceLensProvider';
import { CheckIcon, DownloadIcon } from '@/components/icons';
import {
  BROWSER_API_URL,
  fetchIssuerJwks,
  fetchStoryReceipt,
  verifyReceiptRemote,
} from '@/lib/api';
import {
  verifyReceiptLocally,
  type LocalReceiptVerification,
} from '@/lib/cryptoVerify';
import type {
  IssuerJwks,
  ReceiptVerificationResult,
  VerificationReceipt,
} from '@/lib/types';

/**
 * VerificationReceiptModal & VerificationReceiptTrigger
 *
 * Exposes Ultra News's offline-verifiable Ed25519 + RFC 9162 Merkle receipt
 * (`ultranews-receipt-v1`). Readers and researchers can:
 *   - Inspect full SHA-256 `proof_hash`, `merkle_root`, `key_id`, `Ed25519`
 *     signature metadata, and signed `coverage_health.degraded_sources`
 *   - Run LIVE local cryptographic verification inside the browser using
 *     `window.crypto.subtle` (`verifyReceiptLocally(receipt, jwks)`) with
 *     step-by-step pass/fail checks
 *   - Inspect individual RFC 9162 Merkle leaves
 *   - Copy signed JSON, copy Markdown citation, or download `.receipt.json`
 */

export interface VerificationReceiptModalProps {
  open: boolean;
  onClose: () => void;
  receipt: VerificationReceipt | null;
  slug?: string;
  title?: string;
}

export interface VerificationReceiptTriggerProps {
  receipt?: VerificationReceipt | null;
  slug?: string;
  title?: string;
  compact?: boolean;
}

const receiptValueCache = new Map<string, VerificationReceipt>();
const receiptInFlight = new Map<string, Promise<VerificationReceipt | null>>();

function getOrFetchStoryReceipt(slug: string): Promise<VerificationReceipt | null> {
  const cached = receiptValueCache.get(slug);
  if (cached) return Promise.resolve(cached);
  const existing = receiptInFlight.get(slug);
  if (existing) return existing;
  const req = fetchStoryReceipt(slug)
    .then((data) => {
      if (data) receiptValueCache.set(slug, data);
      return data;
    })
    .finally(() => {
      receiptInFlight.delete(slug);
    });
  receiptInFlight.set(slug, req);
  return req;
}

function formatUtc(iso?: string | null): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function safeFileSlug(raw?: string | null): string {
  const cleaned = (raw || 'ultranews-receipt')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, 64) || 'ultranews-receipt';
}

function buildMarkdownCitation(
  receipt: VerificationReceipt,
  fallbackTitle?: string
): string {
  const subjectTitle =
    receipt.payload.title ||
    receipt.payload.claim ||
    fallbackTitle ||
    receipt.payload.story_slug ||
    receipt.receipt_id;
  const evaluatedAt = formatUtc(receipt.payload.evaluated_at || receipt.issued_at);
  const lines: string[] = [
    `> **Ultra News Verification Receipt** — ${subjectTitle}`,
    `> - Evaluated: \`${evaluatedAt}\` · Methodology: \`${receipt.methodology_version}\` · Schema: \`${receipt.schema_version}\``,
    `> - Proof hash (\`SHA-256\`): \`${receipt.proof_hash}\``,
    `> - Merkle root (\`RFC 9162\`): \`${receipt.merkle_root}\` (${receipt.leaves.length} leaves)`,
    `> - Signature: \`${receipt.signature_algorithm || 'Ed25519'}\` · Key ID: \`${receipt.key_id}\``,
  ];

  const ep = receipt.payload.epistemic;
  if (ep) {
    lines.push(
      `> - Epistemic opinion: \`b=${ep.belief.toFixed(2)}, u=${ep.uncertainty.toFixed(2)}, d=${ep.disbelief.toFixed(2)}, K=${ep.conflict_k.toFixed(2)}\` (${ep.label || 'Subjective Logic'})`
    );
  }

  const ch = receipt.payload.coverage_health;
  if (ch) {
    const degraded = Array.isArray(ch.degraded_sources)
      ? ch.degraded_sources
      : [];
    lines.push(
      `> - Coverage attestation: ${ch.healthy_sources} healthy feeds, ${degraded.length} degraded${
        degraded.length > 0 ? ` (${degraded.slice(0, 6).join(', ')})` : ''
      }`
    );
  }

  const articleUrls: string[] = [];
  for (const leaf of receipt.leaves) {
    if (leaf.kind === 'article' && leaf.data && typeof leaf.data === 'object') {
      const url = leaf.data.url;
      const outlet = leaf.data.outlet || leaf.data.domain;
      if (typeof url === 'string' && url.startsWith('http')) {
        articleUrls.push(
          outlet ? `- [${String(outlet)}](${url})` : `- ${url}`
        );
      }
    }
  }
  if (articleUrls.length > 0) {
    lines.push('', 'Committed sources:', ...articleUrls.slice(0, 12));
  }

  return lines.join('\n');
}

function SealIcon({ size = 13, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <path d="M8 1.4 13.4 3.6v4.1c0 3.3-2.3 5.8-5.4 6.9-3.1-1.1-5.4-3.6-5.4-6.9V3.6L8 1.4Z" />
      <path d="M5.7 8.1 7.3 9.7 10.6 6.4" />
    </svg>
  );
}

function StepStatusIcon({
  state,
}: {
  state: 'pass' | 'fail' | 'warn';
}) {
  if (state === 'pass') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-[var(--verified-teal)]"
      >
        <circle
          cx="7"
          cy="7"
          r="5.6"
          stroke="currentColor"
          strokeWidth="1.2"
          fill="color-mix(in srgb, var(--verified-teal) 14%, transparent)"
        />
        <path
          d="M4.6 7.1 6.3 8.8 9.5 5.4"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (state === 'warn') {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        className="mt-0.5 shrink-0 text-[var(--signal-amber)]"
      >
        <polygon
          points="7,1.6 12.6,11.6 1.4,11.6"
          stroke="currentColor"
          strokeWidth="1.2"
          fill="color-mix(in srgb, var(--signal-amber) 14%, transparent)"
        />
        <line
          x1="7"
          y1="5.2"
          x2="7"
          y2="8.2"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <circle cx="7" cy="9.9" r="0.65" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      aria-hidden="true"
      className="mt-0.5 shrink-0 text-[var(--wire-red)]"
    >
      <circle
        cx="7"
        cy="7"
        r="5.6"
        stroke="currentColor"
        strokeWidth="1.2"
        fill="color-mix(in srgb, var(--wire-red) 14%, transparent)"
      />
      <path
        d="M5 5l4 4M9 5l-4 4"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CopyIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V3.7A1.2 1.2 0 0 0 9.3 2.5H3.7A1.2 1.2 0 0 0 2.5 3.7v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8" />
    </svg>
  );
}

function CloseIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function VerificationReceiptModal({
  open,
  onClose,
  receipt,
  slug,
  title,
}: VerificationReceiptModalProps) {
  const headingId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  // Lazy-fetch state when opened with `slug` and `receipt === null`
  const [fetchedForSlug, setFetchedForSlug] = useState<{
    slug: string;
    data: VerificationReceipt | null;
    error: string | null;
  } | null>(null);
  const [fetchingSlug, setFetchingSlug] = useState<string | null>(null);

  // Local browser verification state keyed by receipt_id so switching receipts stays clean
  const [localVerifyState, setLocalVerifyState] = useState<{
    receiptId: string;
    running: boolean;
    jwksLoaded: boolean;
    result: LocalReceiptVerification | null;
    error: string | null;
  } | null>(null);

  // Optional remote verification cross-check
  const [remoteVerifyState, setRemoteVerifyState] = useState<{
    receiptId: string;
    running: boolean;
    result: ReceiptVerificationResult | null;
  } | null>(null);

  const [copiedAction, setCopiedAction] = useState<
    'hash' | 'json' | 'markdown' | null
  >(null);

  const activeReceipt: VerificationReceipt | null = useMemo(() => {
    if (receipt) return receipt;
    if (slug && fetchedForSlug?.slug === slug) return fetchedForSlug.data;
    return null;
  }, [receipt, slug, fetchedForSlug]);

  const fetchError =
    !receipt && slug && fetchedForSlug?.slug === slug
      ? fetchedForSlug.error
      : null;
  const isFetching = Boolean(!receipt && slug && fetchingSlug === slug);

  // Trigger lazy fetch when modal opens without an inline receipt
  useEffect(() => {
    if (!open || receipt || !slug) return;
    if (fetchedForSlug?.slug === slug) return;

    let cancelled = false;
    const run = async () => {
      setFetchingSlug(slug);
      try {
        const data = await getOrFetchStoryReceipt(slug);
        if (cancelled) return;
        setFetchedForSlug({
          slug,
          data,
          error: data
            ? null
            : 'No signed verification receipt was returned for this story yet.',
        });
      } catch (err) {
        if (cancelled) return;
        setFetchedForSlug({
          slug,
          data: null,
          error:
            err instanceof Error
              ? err.message
              : 'Failed to load verification receipt.',
        });
      } finally {
        if (!cancelled) {
          setFetchingSlug((cur) => (cur === slug ? null : cur));
        }
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [open, receipt, slug, fetchedForSlug?.slug]);

  // Body scroll lock, focus restoration, Escape close, and Tab focus trap
  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), summary, textarea, input, select, [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (
            document.activeElement === first ||
            !dialogRef.current.contains(document.activeElement)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus();
    };
  }, [open, onClose]);

  const handleCopy = useCallback(
    async (kind: 'hash' | 'json' | 'markdown', text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        setCopiedAction(kind);
        window.setTimeout(() => {
          setCopiedAction((cur) => (cur === kind ? null : cur));
        }, 1800);
      } catch {
        // Fallback clipboard copy via temporary textarea
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          setCopiedAction(kind);
          window.setTimeout(() => {
            setCopiedAction((cur) => (cur === kind ? null : cur));
          }, 1800);
        } finally {
          document.body.removeChild(ta);
        }
      }
    },
    []
  );

  const handleDownload = useCallback((r: VerificationReceipt) => {
    const filename = `${safeFileSlug(
      r.payload.story_slug || r.receipt_id
    )}.receipt.json`;
    const blob = new Blob([JSON.stringify(r, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const handleVerifyLocally = useCallback(async (r: VerificationReceipt) => {
    const rid = r.receipt_id || r.proof_hash;
    setLocalVerifyState({
      receiptId: rid,
      running: true,
      jwksLoaded: false,
      result: null,
      error: null,
    });

    try {
      let jwks: IssuerJwks | null = null;
      try {
        jwks = await fetchIssuerJwks();
      } catch {
        jwks = null;
      }

      const result = await verifyReceiptLocally(r, jwks);
      setLocalVerifyState({
        receiptId: rid,
        running: false,
        jwksLoaded: Boolean(jwks && jwks.keys.length > 0),
        result,
        error: null,
      });
    } catch (err) {
      setLocalVerifyState({
        receiptId: rid,
        running: false,
        jwksLoaded: false,
        result: null,
        error:
          err instanceof Error
            ? err.message
            : 'In-browser cryptographic verification failed.',
      });
    }
  }, []);

  const handleVerifyRemote = useCallback(async (r: VerificationReceipt) => {
    const rid = r.receipt_id || r.proof_hash;
    setRemoteVerifyState({ receiptId: rid, running: true, result: null });
    const result = await verifyReceiptRemote(r);
    setRemoteVerifyState({ receiptId: rid, running: false, result });
  }, []);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  const currentReceiptKey = activeReceipt
    ? activeReceipt.receipt_id || activeReceipt.proof_hash
    : '';
  const activeLocalVerify =
    localVerifyState && localVerifyState.receiptId === currentReceiptKey
      ? localVerifyState
      : null;
  const activeRemoteVerify =
    remoteVerifyState && remoteVerifyState.receiptId === currentReceiptKey
      ? remoteVerifyState
      : null;

  const subjectLabel =
    activeReceipt?.payload.title ||
    activeReceipt?.payload.claim ||
    title ||
    slug ||
    'Verification bundle';

  const coverageHealth = activeReceipt?.payload.coverage_health;
  const degradedSources = Array.isArray(coverageHealth?.degraded_sources)
    ? coverageHealth.degraded_sources
    : [];

  const jwksHref = activeReceipt?.issuer_jwks_url
    ? activeReceipt.issuer_jwks_url.startsWith('http')
      ? activeReceipt.issuer_jwks_url
      : `${BROWSER_API_URL}${activeReceipt.issuer_jwks_url}`
    : `${BROWSER_API_URL}/api/v1/.well-known/ultranews-issuer.json`;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-3 sm:p-5"
      role="presentation"
    >
      {/* Scrim */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
      />

      {/* Focus-trapped single-elevation Liquid Glass dialog */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="glass-dialog motion-safe:animate-popover-in relative z-[1] flex max-h-[90svh] w-full max-w-2xl flex-col overflow-hidden rounded-[var(--radius-card)] border border-[var(--glass-border-strong)] text-[var(--foreground)]"
      >
        {/* Modal header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <SealIcon size={15} className="text-[var(--verified-teal)]" />
              <h2
                id={headingId}
                className="font-display text-[22px] leading-tight text-[var(--foreground)]"
              >
                Cryptographic verification receipt
              </h2>
              <span className="font-data rounded-[var(--radius-chip)] border border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--verified-teal)]">
                {activeReceipt?.signature_algorithm || 'Ed25519'}
              </span>
              <span className="font-data rounded-[var(--radius-chip)] border border-[var(--border-strong)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-subtle)]">
                RFC 9162
              </span>
            </div>
            <p className="mt-1 truncate text-[13px] text-[var(--foreground-muted)]">
              {subjectLabel}
            </p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close verification receipt"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] transition-[color,border-color] duration-150 hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
          >
            <CloseIcon size={14} />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="scroll-slim flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {isFetching && (
            <div className="space-y-2.5 py-6">
              <div className="progress-hairline w-full" />
              <p className="font-data text-[12px] text-[var(--foreground-muted)]">
                Fetching signed RFC 9162 Merkle receipt…
              </p>
            </div>
          )}

          {!isFetching && !activeReceipt && (
            <div className="border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.06] py-3 pl-3.5 pr-3 text-[13px] text-[var(--foreground-muted)]">
              {fetchError ||
                'Verification receipt is unavailable for this item.'}
            </div>
          )}

          {activeReceipt && (
            <>
              {/* 1. Cryptographic Digest & Key Fingerprint Block */}
              <dl className="space-y-3 border-b border-[var(--border)] pb-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="font-data text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                      Proof hash (SHA-256 of canonical JCS payload)
                    </dt>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy('hash', activeReceipt.proof_hash)
                      }
                      className="font-data inline-flex items-center gap-1 text-[10.5px] text-[var(--foreground-muted)] transition-colors duration-150 hover:text-[var(--foreground)]"
                    >
                      {copiedAction === 'hash' ? (
                        <>
                          <CheckIcon size={11} className="text-[var(--verified-teal)]" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <CopyIcon size={11} />
                          <span>Copy hash</span>
                        </>
                      )}
                    </button>
                  </div>
                  <dd className="font-data mt-1 break-all bg-[var(--surface)]/75 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-[var(--foreground)]">
                    {activeReceipt.proof_hash}
                  </dd>
                </div>

                <div>
                  <dt className="font-data text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                    Merkle root (RFC 9162 domain-separated binary tree)
                  </dt>
                  <dd className="font-data mt-1 break-all bg-[var(--surface)]/75 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-[var(--foreground-muted)]">
                    {activeReceipt.merkle_root}
                  </dd>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1 sm:grid-cols-4">
                  <div>
                    <dt className="font-data text-[9.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                      Key ID
                    </dt>
                    <dd className="font-data mt-0.5 text-[11.5px] font-semibold text-[var(--foreground)]">
                      {activeReceipt.key_id || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-data text-[9.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                      Evaluated
                    </dt>
                    <dd className="font-data mt-0.5 text-[11px] text-[var(--foreground-muted)]">
                      {formatUtc(
                        activeReceipt.payload.evaluated_at ||
                          activeReceipt.issued_at
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-data text-[9.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                      Methodology
                    </dt>
                    <dd className="font-data mt-0.5 text-[11px] text-[var(--foreground-muted)]">
                      {activeReceipt.methodology_version}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-data text-[9.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                      Leaves
                    </dt>
                    <dd className="font-data mt-0.5 text-[11.5px] tabular-nums text-[var(--foreground)]">
                      {activeReceipt.leaves.length} committed
                    </dd>
                  </div>
                </div>
              </dl>

              {/* 2. Signed Coverage Health & Degraded Sources Attestation */}
              <div className="border-b border-[var(--border)] pb-4">
                <p className="font-data text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                  Signed coverage attestation
                </p>
                {coverageHealth ? (
                  degradedSources.length === 0 ? (
                    <div className="mt-1.5 flex items-center gap-2 text-[12.5px] text-[var(--foreground-muted)]">
                      <span
                        className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--verified-teal)]"
                        aria-hidden="true"
                      />
                      <span>
                        <strong className="font-data font-semibold text-[var(--foreground)]">
                          {coverageHealth.healthy_sources}
                        </strong>{' '}
                        monitored feeds healthy at capture time · 0 degraded sources
                        attested inside the signed payload.
                      </span>
                    </div>
                  ) : (
                    <div className="mt-2 border-l-2 border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.06] py-2 pl-3 pr-2 text-[12.5px]">
                      <p className="text-[var(--foreground)]">
                        <strong className="font-data font-semibold">
                          {degradedSources.length}
                        </strong>{' '}
                        degraded{' '}
                        {degradedSources.length === 1 ? 'feed' : 'feeds'} recorded at
                        capture ({coverageHealth.healthy_sources} healthy):
                      </p>
                      <p className="font-data mt-1 text-[11px] leading-relaxed text-[var(--foreground-muted)]">
                        {degradedSources.join(', ')}
                      </p>
                    </div>
                  )
                ) : (
                  <p className="mt-1 text-[12.5px] text-[var(--foreground-subtle)]">
                    Coverage health attestation omitted in this receipt payload.
                  </p>
                )}
              </div>

              {/* 3. LIVE Offline In-Browser WebCrypto Verifier */}
              <div className="border-b border-[var(--border)] pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div>
                    <p className="font-data text-[10px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                      Independent local verification
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[var(--foreground-muted)]">
                      Recomputes every RFC 9162 leaf hash, Merkle root, SHA-256
                      proof hash, and Ed25519 signature inside your browser via
                      WebCrypto.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleVerifyLocally(activeReceipt)}
                      disabled={Boolean(activeLocalVerify?.running)}
                      className="pill pill-solid font-data px-3.5 py-2 text-[11.5px] disabled:opacity-60"
                    >
                      <SealIcon size={13} />
                      <span>
                        {activeLocalVerify?.running
                          ? 'Verifying…'
                          : activeLocalVerify?.result
                            ? 'Re-verify locally'
                            : 'Verify locally in browser'}
                      </span>
                    </button>
                  </div>
                </div>

                {activeLocalVerify?.error && (
                  <div className="mt-3 border-l-2 border-[var(--wire-red)] bg-[var(--wire-red)]/[0.06] py-2 pl-3 pr-2 text-[12px] text-[var(--wire-red)]">
                    {activeLocalVerify.error}
                  </div>
                )}

                {activeLocalVerify?.result && (
                  <div className="mt-3.5 space-y-3 border-t border-[var(--border)] pt-3">
                    {/* Overall local verification banner */}
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 border-l-2 py-2 pl-3 pr-2 ${
                        activeLocalVerify.result.ok
                          ? 'border-[var(--verified-teal)] bg-[var(--verified-teal)]/[0.06]'
                          : 'border-[var(--wire-red)] bg-[var(--wire-red)]/[0.06]'
                      }`}
                    >
                      <span
                        className={`font-data text-[11.5px] font-semibold ${
                          activeLocalVerify.result.ok
                            ? 'text-[var(--verified-teal)]'
                            : 'text-[var(--wire-red)]'
                        }`}
                      >
                        {activeLocalVerify.result.ok
                          ? 'Verified locally in browser'
                          : 'Verification failed — integrity or signature mismatch'}
                      </span>
                      <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                        {activeLocalVerify.jwksLoaded
                          ? 'Issuer JWKS pinned'
                          : 'Embedded key (JWKS unreachable)'}
                      </span>
                    </div>

                    {/* Step-by-step cryptographic checklist */}
                    <ul className="space-y-2 text-[12px]">
                      <li className="flex items-start gap-2">
                        <StepStatusIcon
                          state={
                            activeLocalVerify.result.merkleMatch ? 'pass' : 'fail'
                          }
                        />
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--foreground)]">
                            RFC 9162 Leaf Digests ({activeLocalVerify.result.leavesChecked}{' '}
                            {activeLocalVerify.result.leavesChecked === 1
                              ? 'leaf'
                              : 'leaves'}
                            )
                          </span>
                          <span className="font-data ml-2 text-[10.5px] text-[var(--foreground-subtle)]">
                            SHA-256(0x00 || JCS)
                          </span>
                        </div>
                      </li>

                      <li className="flex items-start gap-2">
                        <StepStatusIcon
                          state={
                            activeLocalVerify.result.merkleMatch ? 'pass' : 'fail'
                          }
                        />
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--foreground)]">
                            RFC 9162 Binary Merkle Root
                          </span>
                          <span className="font-data ml-2 text-[10.5px] text-[var(--foreground-subtle)]">
                            {activeLocalVerify.result.merkleMatch
                              ? 'Matches header & payload root'
                              : 'Root mismatch'}
                          </span>
                        </div>
                      </li>

                      <li className="flex items-start gap-2">
                        <StepStatusIcon
                          state={
                            activeLocalVerify.result.proofHashMatch
                              ? 'pass'
                              : 'fail'
                          }
                        />
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--foreground)]">
                            Canonical Payload Proof Hash
                          </span>
                          <span className="font-data ml-2 text-[10.5px] text-[var(--foreground-subtle)]">
                            {activeLocalVerify.result.proofHashMatch
                              ? 'SHA-256(JCS(payload)) matched bit-for-bit'
                              : 'Payload hash mismatch'}
                          </span>
                        </div>
                      </li>

                      <li className="flex items-start gap-2">
                        <StepStatusIcon
                          state={
                            activeLocalVerify.result.signatureStatus === 'verified'
                              ? 'pass'
                              : activeLocalVerify.result.signatureStatus ===
                                  'unsupported'
                                ? 'warn'
                                : 'fail'
                          }
                        />
                        <div className="min-w-0">
                          <span className="font-medium text-[var(--foreground)]">
                            Ed25519 Signature &amp; Key ID ({activeReceipt.key_id})
                          </span>
                          <span className="font-data ml-2 text-[10.5px] text-[var(--foreground-subtle)]">
                            {activeLocalVerify.result.signatureStatus === 'verified'
                              ? activeLocalVerify.jwksLoaded
                                ? 'Valid against issuer JWKS'
                                : 'Valid against embedded public key'
                              : activeLocalVerify.result.signatureStatus ===
                                  'unsupported'
                                ? 'WebCrypto Ed25519 unsupported in this browser; SHA-256 hashes verified'
                                : activeLocalVerify.result.signatureStatus ===
                                    'no_key'
                                  ? 'Signing key not found in issuer JWKS'
                                  : 'Signature invalid'}
                          </span>
                        </div>
                      </li>
                    </ul>

                    {activeLocalVerify.result.details.length > 0 && (
                      <div className="font-data space-y-0.5 bg-[var(--surface)]/70 px-3 py-2 text-[10.5px] leading-relaxed text-[var(--foreground-muted)]">
                        {activeLocalVerify.result.details.map((line, i) => (
                          <p key={i}>{line}</p>
                        ))}
                      </div>
                    )}

                    {/* Optional stateless remote cross-check */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleVerifyRemote(activeReceipt)}
                        disabled={Boolean(activeRemoteVerify?.running)}
                        className="font-data text-[11px] text-[var(--foreground-muted)] underline underline-offset-2 transition-colors duration-150 hover:text-[var(--foreground)] disabled:opacity-50"
                      >
                        {activeRemoteVerify?.running
                          ? 'Checking stateless API…'
                          : 'Cross-check with stateless verifier API'}
                      </button>
                      <a
                        href={jwksHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-data text-[11px] text-[var(--verified-teal)] hover:underline"
                      >
                        Issuer JWKS
                      </a>
                    </div>

                    {activeRemoteVerify?.result && (
                      <p
                        className={`font-data text-[11px] ${
                          activeRemoteVerify.result.valid
                            ? 'text-[var(--verified-teal)]'
                            : 'text-[var(--wire-red)]'
                        }`}
                      >
                        Stateless API check:{' '}
                        {activeRemoteVerify.result.valid
                          ? `PASS (merkle=${String(activeRemoteVerify.result.merkle_valid)}, proof=${String(activeRemoteVerify.result.proof_hash_valid)}, sig=${String(activeRemoteVerify.result.signature_valid)})`
                          : `FAIL — ${activeRemoteVerify.result.errors.join('; ') || 'Invalid receipt'}`}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* 4. Expandable Merkle Leaf Inspector */}
              <details className="group">
                <summary className="font-data flex cursor-pointer list-none items-center justify-between gap-2 text-[11.5px] font-medium text-[var(--foreground-muted)] transition-colors duration-150 hover:text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
                  <span className="inline-flex items-center gap-2">
                    <svg
                      width="12"
                      height="12"
                      viewBox="0 0 12 12"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className="shrink-0 transition-transform duration-150 ease-[var(--ease-out)] group-open:rotate-90 motion-reduce:transition-none"
                    >
                      <path d="M4.2 2.4 7.8 6l-3.6 3.6" />
                    </svg>
                    <span>
                      Inspect Merkle leaves ({activeReceipt.leaves.length})
                    </span>
                  </span>
                  <span className="text-[10.5px] text-[var(--foreground-subtle)]">
                    0x00 || JCS(kind, id, data)
                  </span>
                </summary>

                <ul className="mt-3 divide-y divide-[var(--border)] border-y border-[var(--border)]">
                  {activeReceipt.leaves.map((leaf, idx) => (
                    <li key={`${leaf.kind}-${leaf.id}-${idx}`} className="py-2.5">
                      <details className="group/leaf">
                        <summary className="font-data flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-[11px] [&::-webkit-details-marker]:hidden">
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <span className="text-[var(--foreground-subtle)]">
                              #{idx}
                            </span>
                            <span className="rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--surface)] px-1.5 py-0.5 text-[9.5px] uppercase tracking-[0.05em] text-[var(--foreground)]">
                              {leaf.kind}
                            </span>
                            <span className="truncate font-medium text-[var(--foreground)]">
                              {leaf.id}
                            </span>
                          </span>
                          <span
                            className="text-[10.5px] tabular-nums text-[var(--foreground-subtle)]"
                            title={leaf.leaf_hash}
                          >
                            {leaf.leaf_hash.slice(0, 14)}…
                          </span>
                        </summary>
                        <pre className="font-data mt-2 overflow-x-auto bg-[var(--surface)]/80 p-2.5 text-[10.5px] leading-relaxed text-[var(--foreground-muted)]">
                          {JSON.stringify(leaf.data, null, 2)}
                        </pre>
                      </details>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          )}
        </div>

        {/* Footer Actions: Copy signed JSON, Copy Markdown citation, Download .receipt.json */}
        {activeReceipt && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface)]/55 px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopy('json', JSON.stringify(activeReceipt, null, 2))
                }
                className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-[11px] text-[var(--foreground)] transition-[border-color,background-color] duration-150 hover:border-[var(--foreground)]"
              >
                {copiedAction === 'json' ? (
                  <>
                    <CheckIcon size={12} className="text-[var(--verified-teal)]" />
                    <span>Copied JSON</span>
                  </>
                ) : (
                  <>
                    <CopyIcon size={12} />
                    <span>Copy signed JSON</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    'markdown',
                    buildMarkdownCitation(activeReceipt, title)
                  )
                }
                className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-[11px] text-[var(--foreground)] transition-[border-color,background-color] duration-150 hover:border-[var(--foreground)]"
              >
                {copiedAction === 'markdown' ? (
                  <>
                    <CheckIcon size={12} className="text-[var(--verified-teal)]" />
                    <span>Copied Markdown</span>
                  </>
                ) : (
                  <>
                    <CopyIcon size={12} />
                    <span>Copy Markdown citation</span>
                  </>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleDownload(activeReceipt)}
              className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-[11px] font-medium text-[var(--foreground)] transition-[border-color,background-color] duration-150 hover:border-[var(--foreground)]"
            >
              <DownloadIcon size={12} />
              <span>Download .receipt.json</span>
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

export function VerificationReceiptTrigger({
  receipt,
  slug,
  title,
  compact = false,
}: VerificationReceiptTriggerProps) {
  const [open, setOpen] = useState(false);
  const [cachedReceipt, setCachedReceipt] = useState<{
    slug: string;
    data: VerificationReceipt;
  } | null>(null);

  const effectiveReceipt: VerificationReceipt | null =
    receipt ??
    (slug && cachedReceipt?.slug === slug ? cachedReceipt.data : null);

  const handleOpen = useCallback(() => {
    setOpen(true);
    if (!effectiveReceipt && slug) {
      void getOrFetchStoryReceipt(slug).then((data) => {
        if (data) {
          setCachedReceipt({ slug, data });
        }
      });
    }
  }, [effectiveReceipt, slug]);

  const { isMath } = useEvidenceLens();

  if (!effectiveReceipt && !slug) {
    return null;
  }

  const hashPrefix = effectiveReceipt?.proof_hash
    ? effectiveReceipt.proof_hash.slice(0, 8)
    : null;

  const pillText = isMath
    ? hashPrefix
      ? compact
        ? `sha256:${hashPrefix}…`
        : `Proof · sha256:${hashPrefix}…`
      : compact
        ? 'Proof'
        : 'Proof · Verify receipt'
    : compact
      ? 'Verified receipt'
      : 'Tamper-proof receipt';

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={
          effectiveReceipt?.proof_hash
            ? `Inspect tamper-proof verification snapshot (${effectiveReceipt.proof_hash})`
            : 'Inspect and verify the tamper-proof snapshot for this story'
        }
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] tabular-nums text-[var(--foreground-muted)] transition-[border-color,color,background-color] duration-150 hover:border-[var(--foreground)] hover:text-[var(--foreground)] active:scale-[0.97] motion-reduce:active:scale-100 ${
          isMath ? 'font-data' : 'font-medium'
        } ${compact ? 'px-2.5 py-0.5 text-[11px]' : 'px-3 py-1 text-[11.5px]'}`}
      >
        <SealIcon size={compact ? 11 : 12} className="text-[var(--verified-teal)]" />
        <span>{pillText}</span>
      </button>

      <VerificationReceiptModal
        open={open}
        onClose={() => setOpen(false)}
        receipt={effectiveReceipt}
        slug={slug}
        title={title}
      />
    </>
  );
}

export default VerificationReceiptModal;
