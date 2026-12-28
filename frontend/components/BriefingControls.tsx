"use client";

import Link from 'next/link';
import { useState } from 'react';
import type { Briefing } from '@/lib/types';

/**
 * BriefingControls — regional edition pills and one-click sourced Markdown/JSON
 * export for `/briefing` (Blueprint §10.3 & §15).
 */

export const BRIEFING_REGIONS = [
  { id: 'global', label: 'Global' },
  { id: 'africa', label: 'Africa' },
  { id: 'nigeria', label: 'Nigeria' },
  { id: 'europe', label: 'Europe' },
  { id: 'americas', label: 'Americas' },
  { id: 'asia', label: 'Asia' },
  { id: 'middle-east', label: 'Middle East' },
] as const;

function briefingToMarkdown(briefing: Briefing): string {
  const lines = [
    `# Ultra News Briefing (${(briefing.region || 'global').toUpperCase()})`,
    '',
    `- **Generated:** ${briefing.generated_at}`,
    `- **Window:** Last ${briefing.window_hours} hours`,
    `- **Methodology:** ${briefing.methodology_version ?? 'evidence-graph-v1'}`,
    '',
    '## Overview',
    briefing.overview,
    '',
  ];

  if (briefing.changes_since_previous?.has_previous) {
    lines.push('## What Changed Since Previous Briefing');
    lines.push(briefing.changes_since_previous.summary);
    lines.push('');
  }

  lines.push('## Confirmed Stories');
  for (const item of briefing.items) {
    const orig = item.original_reporting_count ?? item.independent_count;
    lines.push(
      `${item.n}. **${item.title}** — ${item.independent_count} publishers (${orig} original origins). ${item.line ?? item.summary}`
    );
  }
  lines.push('');
  if (briefing.coverage_health?.sources_incomplete && briefing.coverage_health.coverage_note) {
    lines.push(`> Coverage note: ${briefing.coverage_health.coverage_note}`);
  }
  lines.push('> Outlet counts measure independent agreement, not absolute certainty.');
  return lines.join('\n');
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BriefingRegionBar({ activeRegion }: { activeRegion: string }) {
  return (
    <nav
      aria-label="Regional briefing editions"
      className="mt-6 flex flex-wrap items-center justify-center gap-1.5"
    >
      {BRIEFING_REGIONS.map((reg) => {
        const active = reg.id === activeRegion;
        const href = reg.id === 'global' ? '/briefing' : `/briefing?region=${reg.id}`;
        return (
          <Link
            key={reg.id}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={`font-data rounded-full border px-3 py-1.5 text-[11.5px] transition-colors ${
              active
                ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
            }`}
          >
            {reg.label}
          </Link>
        );
      })}
    </nav>
  );
}

export function BriefingExportButtons({ briefing }: { briefing: Briefing }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const md = briefingToMarkdown(briefing);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      downloadFile(`ultra-news-briefing-${briefing.region || 'global'}.md`, md, 'text/markdown;charset=utf-8');
    }
  };

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => void handleCopy()}
        className="font-data rounded-full border border-[var(--border)] px-2.5 py-1.5 text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
      >
        {copied ? '✓ Copied MD' : 'Copy MD'}
      </button>
      <button
        type="button"
        onClick={() =>
          downloadFile(
            `ultra-news-briefing-${briefing.region || 'global'}.json`,
            JSON.stringify(briefing, null, 2),
            'application/json;charset=utf-8'
          )
        }
        className="font-data rounded-full border border-[var(--border)] px-2.5 py-1.5 text-[11.5px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--foreground)]"
      >
        JSON
      </button>
    </span>
  );
}
