"use client";

import Link from 'next/link';
import { useRef, useState } from 'react';
import { CheckIcon, DownloadIcon } from '@/components/icons';
import { GlassSlidingLens, useGlassPointer } from '@/components/LiquidGlass';
import { BRIEFING_REGIONS } from '@/lib/briefing-regions';
import type { Briefing } from '@/lib/types';

/**
 * BriefingControls — Static-ISR regional edition links (`/briefing` and
 * `/briefing/[region]`) plus one-click sourced Markdown/JSON export.
 */

const REGIONAL_EDITIONS: ReadonlyArray<{ id: string; label: string }> = BRIEFING_REGIONS.some(
  (r) => (r.id as string) === 'oceania'
)
  ? BRIEFING_REGIONS
  : [...BRIEFING_REGIONS, { id: 'oceania', label: 'Oceania' }];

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

export function BriefingRegionBar({
  activeRegion,
  align = 'left',
  className = '',
}: {
  activeRegion: string;
  align?: 'left' | 'center';
  className?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);

  return (
    <nav
      aria-label="Regional briefing editions"
      className={`flex max-w-full ${align === 'center' ? 'justify-center' : 'justify-start'} ${className}`}
    >
      <div
        ref={trackRef}
        className="glass-track pb-scrollbar relative inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[var(--radius-pill)] p-[3px]"
      >
        <GlassSlidingLens containerRef={trackRef} activeKey={activeRegion} variant="nav" />
        {REGIONAL_EDITIONS.map((reg) => {
          const active = reg.id === activeRegion;
          const href = reg.id === 'global' ? '/briefing' : `/briefing/${reg.id}`;
          return (
            <Link
              key={reg.id}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`font-data relative z-[1] shrink-0 whitespace-nowrap rounded-[var(--radius-pill)] px-2.5 py-1.5 text-[11px] font-medium leading-none transition-colors duration-[180ms] ease-[var(--ease-out)] sm:px-3 ${
                active
                  ? 'text-[var(--foreground)]'
                  : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
              }`}
            >
              {reg.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function BriefingExportButtons({
  briefing,
  className = '',
}: {
  briefing: Briefing;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copyPointer = useGlassPointer<HTMLButtonElement>();
  const jsonPointer = useGlassPointer<HTMLButtonElement>();

  const handleCopy = async () => {
    const md = briefingToMarkdown(briefing);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      downloadFile(
        `ultra-news-briefing-${briefing.region || 'global'}.md`,
        md,
        'text/markdown;charset=utf-8'
      );
    }
  };

  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={() => void handleCopy()}
        data-cursor="copy"
        data-cursor-label={copied ? 'Copied' : 'Copy MD'}
        {...copyPointer}
        className="glass-control font-data inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] px-3 text-[11px] font-medium text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
      >
        {copied && <CheckIcon size={11} className="text-[var(--verified-teal)]" />}
        <span>{copied ? 'Copied MD' : 'Copy MD'}</span>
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
        {...jsonPointer}
        className="glass-control font-data inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] px-3 text-[11px] font-medium text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
      >
        <DownloadIcon size={11} />
        <span>JSON</span>
      </button>
    </span>
  );
}
