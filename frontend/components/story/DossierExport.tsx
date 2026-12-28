"use client";

import { useState } from 'react';
import type { StoryDetailFull } from '@/lib/types';

/**
 * DossierExport — export a sourced story dossier as Markdown or structured JSON
 * directly in the browser for research notes, newsrooms, and teams (Blueprint §10.3).
 */

function buildMarkdownDossier(story: StoryDetailFull): string {
  const lines: string[] = [
    `# ${story.title}`,
    '',
    `- **Status:** ${story.status} (${story.independent_count} independent publishers, ${story.original_reporting_count ?? story.independent_count} original reporting origins)`,
    `- **Evidence strength:** ${story.evidence_strength ?? 'moderate'} · **Freshness:** ${story.freshness ?? 'recent'}`,
    `- **First seen:** ${story.first_seen_at} · **Last updated:** ${story.last_updated_at}`,
    `- **Methodology:** ${story.methodology_version ?? 'evidence-graph-v1'}`,
    '',
    '## Consensus Summary',
    story.ai_summary?.consensus_lead || story.summary || '',
    '',
  ];

  if (story.claims && story.claims.length > 0) {
    lines.push('## Claim-Level Evidence Ledger');
    for (const c of story.claims) {
      lines.push(`- **[${c.expanded_status}]** (${c.evidence_strength}, ${c.independence_group_count} origins): ${c.claim_text}`);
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
    const tag = art.is_syndicated ? ` [wire copy${art.wire_credit ? `: ${art.wire_credit}` : ''}]` : '';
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
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function DossierExport({ story }: { story: StoryDetailFull }) {
  const [copied, setCopied] = useState(false);

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(buildMarkdownDossier(story));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      downloadBlob(`${story.slug}-dossier.md`, buildMarkdownDossier(story), 'text/markdown;charset=utf-8');
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={() => void handleCopyMarkdown()}
        className="font-data rounded-full border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
      >
        {copied ? '✓ Copied MD' : 'Copy MD'}
      </button>
      <button
        type="button"
        onClick={() =>
          downloadBlob(
            `${story.slug}-dossier.json`,
            JSON.stringify(story, null, 2),
            'application/json;charset=utf-8'
          )
        }
        className="font-data rounded-full border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
      >
        Export JSON
      </button>
    </div>
  );
}
