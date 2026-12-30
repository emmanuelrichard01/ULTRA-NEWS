"use client";

import { useState } from 'react';

import {
  getSourceInitials,
  resolveSourceLogo,
} from '@/lib/sourceLogos';

export type SourceLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_SPECS: Record<
  SourceLogoSize,
  { px: number; box: string; radius: string; pad: string; text: string }
> = {
  xs: {
    px: 14,
    box: 'h-3.5 w-3.5',
    radius: 'rounded-[3.5px]',
    pad: 'p-[1px]',
    text: 'text-[7.5px]',
  },
  sm: {
    px: 16,
    box: 'h-4 w-4',
    radius: 'rounded-[4px]',
    pad: 'p-[1.5px]',
    text: 'text-[8px]',
  },
  md: {
    px: 20,
    box: 'h-5 w-5',
    radius: 'rounded-[5px]',
    pad: 'p-[2px]',
    text: 'text-[9px]',
  },
  lg: {
    px: 28,
    box: 'h-7 w-7',
    radius: 'rounded-[7px]',
    pad: 'p-[3px]',
    text: 'text-[10.5px]',
  },
  xl: {
    px: 44,
    box: 'h-11 w-11',
    radius: 'rounded-[11px]',
    pad: 'p-[5px]',
    text: 'text-[14px]',
  },
};

export interface SourceLogoProps {
  /** Publisher registrable domain (e.g. "bbci.co.uk", "nytimes.com") or URL. */
  domain?: string | null;
  /** Publisher display name or wire credit (e.g. "BBC News", "Reuters"). */
  name?: string | null;
  size?: SourceLogoSize;
  /**
   * When rendered immediately alongside the outlet's text name, set
   * `decorative={true}` (default) so screen readers don't announce the outlet
   * name twice. Set `decorative={false}` for icon-only stacks or avatars.
   */
  decorative?: boolean;
  className?: string;
}

/**
 * SourceLogo — self-hosted official brand emblem for every newsroom, feed, and
 * primary institution in ULTRA-NEWS.
 *
 * Calibrated framing ensures crisp legibility across both Light and Dark themes:
 *   - `bleed`: solid square brand tiles fill edge-to-edge with an inset hairline ring.
 *   - `card`:  dark-ink and light-canvas marks sit on a crisp white rounded tile.
 *   - `float`: self-contained colorful / pre-rounded emblems float cleanly.
 */
export default function SourceLogo({
  domain,
  name,
  size = 'sm',
  decorative = true,
  className = '',
}: SourceLogoProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const meta = resolveSourceLogo(domain, name);
  const failed = Boolean(meta && failedSrc === meta.src);
  const spec = SIZE_SPECS[size];
  const label = name || meta?.label || domain || 'Newsroom';

  if (!meta || failed) {
    return (
      <span
        aria-hidden={decorative ? 'true' : undefined}
        aria-label={decorative ? undefined : label}
        title={decorative ? undefined : label}
        className={`font-data inline-flex shrink-0 select-none items-center justify-center border border-[var(--border-strong)] bg-[var(--surface-sunken)] font-semibold leading-none tracking-tight text-[var(--foreground-muted)] ${spec.box} ${spec.radius} ${spec.text} ${className}`}
      >
        {getSourceInitials(label)}
      </span>
    );
  }

  const frameClasses =
    meta.frame === 'bleed'
      ? 'bg-[var(--surface)] ring-1 ring-inset ring-black/10 dark:ring-white/15'
      : meta.frame === 'card'
        ? `bg-white ring-1 ring-inset ring-black/10 dark:ring-white/20 ${meta.padded ? spec.pad : ''}`
        : 'bg-transparent';

  return (
    <span
      aria-hidden={decorative ? 'true' : undefined}
      title={decorative ? undefined : label}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden ${spec.box} ${spec.radius} ${frameClasses} ${className}`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={meta.src}
        alt={decorative ? '' : label}
        width={spec.px}
        height={spec.px}
        decoding="async"
        onError={() => setFailedSrc(meta.src)}
        className={
          meta.frame === 'bleed'
            ? 'h-full w-full object-cover'
            : 'h-full w-full object-contain'
        }
      />
    </span>
  );
}

export interface SourceLogoStackItem {
  domain?: string | null;
  name: string;
}

export interface SourceLogoStackProps {
  /** Outlets in display order (oldest-first or ranked). Accepts plain names or `{domain, name}`. */
  sources: (string | SourceLogoStackItem)[];
  /** True total independent outlets (shows `+N` counter when exceeding `max`). */
  totalCount?: number;
  max?: number;
  size?: Extract<SourceLogoSize, 'xs' | 'sm' | 'md'>;
  /** Ring color separating overlapping logos (defaults to `--surface-elevated`). */
  ringClassName?: string;
  /** Show `+N` badge after the stack (set false when an adjacent text byline already states the count). */
  showOverflow?: boolean;
  className?: string;
}

/**
 * SourceLogoStack — compact overlapping brand-logo cluster for story cards,
 * mastheads, and briefings. Deduplicates by resolved logo slug so two feeds
 * from the same newsroom never render duplicate icons side-by-side.
 */
export function SourceLogoStack({
  sources,
  totalCount,
  max = 4,
  size = 'sm',
  ringClassName = 'ring-2 ring-[var(--surface-elevated)]',
  showOverflow = true,
  className = '',
}: SourceLogoStackProps) {
  const seen = new Set<string>();
  const unique: SourceLogoStackItem[] = [];

  for (const item of sources) {
    const entry: SourceLogoStackItem =
      typeof item === 'string' ? { name: item } : item;
    const meta = resolveSourceLogo(entry.domain, entry.name);
    const dedupKey = meta?.slug ?? (entry.domain || entry.name).toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    unique.push(entry);
    if (unique.length >= max) break;
  }

  if (unique.length === 0) return null;

  const effectiveTotal = Math.max(totalCount ?? sources.length, unique.length);
  const overflow = Math.max(0, effectiveTotal - unique.length);
  const overlapClass = size === 'xs' ? '-space-x-1' : '-space-x-1.5';

  return (
    <span
      className={`inline-flex shrink-0 items-center ${className}`}
      aria-hidden="true"
    >
      <span className={`inline-flex items-center ${overlapClass}`}>
        {unique.map((item, idx) => (
          <span
            key={`${item.domain || item.name}-${idx}`}
            className={`inline-flex shrink-0 ${SIZE_SPECS[size].radius} ${ringClassName}`}
          >
            <SourceLogo
              domain={item.domain}
              name={item.name}
              size={size}
              decorative
            />
          </span>
        ))}
      </span>
      {showOverflow && overflow > 0 && (
        <span className="font-data ml-1.5 text-[10px] font-medium tabular-nums text-[var(--foreground-subtle)]">
          +{overflow}
        </span>
      )}
    </span>
  );
}
