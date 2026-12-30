"use client";

import { useState } from 'react';
import { CheckIcon, DownloadIcon, LinkIcon } from '@/components/icons';
import { BROWSER_API_URL, fetchStoryReceipt } from '@/lib/api';
import type { StoryDetailFull } from '@/lib/types';

/**
 * DossierExport — one-click Copy Markdown Dossier (including Subjective Logic
 * `(b, d, u, K)` epistemic opinion and `proof_hash`) and Download Signed
 * Verification Receipt JSON (`ultranews-receipt-v1`).
 */

function buildMarkdownDossier(story: StoryDetailFull): string {
  const orig = story.original_reporting_count ?? story.independent_count;
  const wireReprints =
    story.cascade?.collapsed_wire_count ??
    story.wire_reprints ??
    Math.max(story.independent_count - orig, 0);
  const proofHash = story.proof_hash || story.verification_receipt?.proof_hash || null;
  const rawJwks =
    story.verification_receipt?.issuer_jwks_url ||
    '/api/v1/.well-known/ultranews-issuer.json';
  const issuerJwksUrl = rawJwks.startsWith('http')
    ? rawJwks
    : `${BROWSER_API_URL}${rawJwks}`;

  const lines: string[] = [
    `# ${story.title}`,
    '',
    `- **Status:** ${story.status} (${story.independent_count} independent publishers · ${orig} original reporting origins · ${wireReprints} wire reprints collapsed)`,
    `- **Evidence strength:** ${story.evidence_strength ?? 'moderate'} · **Freshness:** ${story.freshness ?? 'recent'}`,
    `- **First seen:** ${story.first_seen_at} · **Last updated:** ${story.last_updated_at}`,
    `- **Methodology:** ${story.methodology_version ?? 'evidence-graph-v1'}`,
  ];

  if (story.epistemic) {
    const ep = story.epistemic;
    lines.push(
      `- **Epistemic opinion (Subjective Logic):** \`b=${ep.belief.toFixed(3)}, d=${ep.disbelief.toFixed(3)}, u=${ep.uncertainty.toFixed(3)}, K=${ep.conflict_k.toFixed(3)}\` (${ep.label || 'Subjective Logic'} · ${ep.effective_origins.toFixed(1)} effective origins · E=${ep.projected_probability.toFixed(3)})`
    );
  }

  if (proofHash) {
    lines.push(`- **Proof hash (\`SHA-256\`):** \`${proofHash}\``);
  }
  lines.push(`- **Issuer JWKS (Ed25519):** \`${issuerJwksUrl}\``);

  lines.push(
    '',
    '## Consensus Summary',
    story.ai_summary?.consensus_lead || story.summary || '',
    ''
  );

  if (story.claims && story.claims.length > 0) {
    lines.push('## Claim-Level Evidence Ledger');
    for (const c of story.claims) {
      const epNote = c.epistemic
        ? ` · b=${c.epistemic.belief.toFixed(2)}, d=${c.epistemic.disbelief.toFixed(2)}, u=${c.epistemic.uncertainty.toFixed(2)}, K=${c.epistemic.conflict_k.toFixed(2)}`
        : '';
      lines.push(
        `- **[${c.expanded_status}]** (${c.evidence_strength}, ${c.independence_group_count} origins${epNote}): ${c.claim_text}`
      );
    }
    lines.push('');
  }

  if (story.ai_summary?.discrepancies?.length) {
    lines.push('## Where Outlets Disagree');
    for (const d of story.ai_summary.discrepancies) {
      lines.push(`- ${d}`);
    }
    lines.push('');
  }

  if (story.ai_summary?.open_questions?.length) {
    lines.push('## Still Unanswered');
    for (const q of story.ai_summary.open_questions) {
      lines.push(`- ${q}`);
    }
    lines.push('');
  }

  lines.push('## Sources');
  for (const art of story.articles) {
    const tag = art.is_syndicated
      ? ` [wire copy${art.wire_credit ? `: ${art.wire_credit}` : ''}]`
      : '';
    lines.push(`- **${art.source.name}**${tag} (${art.published_date}): [${art.title}](${art.url})`);
  }
  lines.push('');
  lines.push('> Note: Corroboration measures independent newsroom agreement, not absolute truth.');
  return lines.join('\n');
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DossierExport({
  story,
  className = '',
}: {
  story: StoryDetailFull;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [receiptState, setReceiptState] = useState<'idle' | 'loading' | 'saved' | 'unavailable'>(
    'idle'
  );

  const handleCopyMarkdown = async () => {
    const md = buildMarkdownDossier(story);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      downloadBlob(`${story.slug}-dossier.md`, md, 'text/markdown;charset=utf-8');
    }
  };

  const handleDownloadSignedReceipt = async () => {
    if (receiptState === 'loading') return;
    if (story.verification_receipt) {
      downloadBlob(
        `${story.slug}.receipt.json`,
        JSON.stringify(story.verification_receipt, null, 2),
        'application/json;charset=utf-8'
      );
      setReceiptState('saved');
      window.setTimeout(() => setReceiptState('idle'), 1800);
      return;
    }

    setReceiptState('loading');
    try {
      const receipt = await fetchStoryReceipt(story.slug);
      if (receipt) {
        downloadBlob(
          `${story.slug}.receipt.json`,
          JSON.stringify(receipt, null, 2),
          'application/json;charset=utf-8'
        );
        setReceiptState('saved');
        window.setTimeout(() => setReceiptState('idle'), 1800);
      } else {
        setReceiptState('unavailable');
        window.setTimeout(() => setReceiptState('idle'), 2200);
      }
    } catch {
      setReceiptState('unavailable');
      window.setTimeout(() => setReceiptState('idle'), 2200);
    }
  };

  const receiptLabel =
    receiptState === 'loading'
      ? 'Fetching…'
      : receiptState === 'saved'
        ? 'Receipt saved'
        : receiptState === 'unavailable'
          ? 'Unavailable'
          : 'Signed Receipt';

  return (
    <div className={`inline-flex flex-wrap items-center gap-1.5 ${className}`}>
      <button
        type="button"
        data-cursor="copy"
        onClick={() => void handleCopyMarkdown()}
        title="Copy Markdown dossier with Subjective Logic (b, d, u, K) and SHA-256 proof hash"
        className="font-data inline-flex min-w-[92px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-elevated)]/70 px-2.5 py-1 text-[10.5px] text-[var(--foreground-muted)] transition-[color,border-color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.97] motion-reduce:active:scale-100"
      >
        {copied ? (
          <CheckIcon size={11} className="shrink-0 text-[var(--verified-teal)]" />
        ) : (
          <LinkIcon size={11} className="shrink-0" />
        )}
        <span>{copied ? 'Copied MD' : 'Copy MD'}</span>
      </button>
      <button
        type="button"
        data-cursor="copy"
        data-cursor-label="Download receipt"
        disabled={receiptState === 'loading'}
        onClick={() => void handleDownloadSignedReceipt()}
        title="Download offline-verifiable Ed25519 + RFC 9162 Merkle receipt JSON (.receipt.json)"
        className="font-data inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-elevated)]/70 px-2.5 py-1 text-[10.5px] text-[var(--foreground-muted)] transition-[color,border-color,background-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)] active:scale-[0.97] disabled:opacity-60 motion-reduce:active:scale-100"
      >
        {receiptState === 'saved' ? (
          <CheckIcon size={11} className="shrink-0 text-[var(--verified-teal)]" />
        ) : (
          <DownloadIcon size={11} className="shrink-0" />
        )}
        <span>{receiptLabel}</span>
      </button>
    </div>
  );
}
