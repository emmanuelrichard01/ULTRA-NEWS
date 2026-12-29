"use client";

import { useCallback, useMemo, useState } from 'react';

import { BrandGlyph } from '@/components/BrandMark';
import NewsImage from '@/components/NewsImage';
import SourceLogo from '@/components/SourceLogo';
import { isPlaceholderImageUrl } from '@/lib/imageHosts';

export interface StoryImageOption {
  url: string;
  credit: string;
}

interface StoryLeadVisualProps {
  gallery: StoryImageOption[];
  category?: string;
  outlets: number;
  methodologyVersion?: string;
  regionSummary: string;
}

/**
 * Calibrated Lead Visual for a Story Dossier.
 *
 * - Cascades across ranked multi-newsroom photography (`gallery`) with live
 *   photo-credit synchronization if the active source heals to Candidate #2.
 * - When 2+ distinct newsrooms contributed photographs, exposes a quiet
 *   darkroom switcher pill so readers can inspect how each newsroom visually
 *   framed the story.
 * - If no valid photograph exists (or every remote candidate fails), renders
 *   the darkroom corroborated dossier plate instead of an empty grey box.
 */
export default function StoryLeadVisual({
  gallery,
  category,
  outlets,
  methodologyVersion,
  regionSummary,
}: StoryLeadVisualProps) {
  const validGallery = useMemo(() => {
    const seen = new Set<string>();
    const out: StoryImageOption[] = [];
    for (const item of gallery) {
      const url = (item.url || '').trim();
      if (!url || seen.has(url) || isPlaceholderImageUrl(url)) continue;
      seen.add(url);
      out.push({ url, credit: item.credit || 'Wire report' });
    }
    return out;
  }, [gallery]);

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [activeUrl, setActiveUrl] = useState<string | null>(validGallery[0]?.url ?? null);
  const [allFailed, setAllFailed] = useState(false);

  const safeIdx = selectedIdx < validGallery.length ? selectedIdx : 0;
  const ordered = useMemo(() => {
    if (validGallery.length <= 1) return validGallery;
    return [
      validGallery[safeIdx],
      ...validGallery.filter((_, i) => i !== safeIdx),
    ];
  }, [validGallery, safeIdx]);

  const primary = ordered[0] ?? null;
  const fallbackUrls = useMemo(
    () => ordered.slice(1).map((item) => item.url),
    [ordered]
  );

  const activeCredit = useMemo(() => {
    if (activeUrl) {
      const matched = validGallery.find((item) => item.url === activeUrl);
      if (matched?.credit) return matched.credit;
    }
    return primary?.credit ?? 'Wire report';
  }, [activeUrl, primary, validGallery]);

  const handleActiveChange = useCallback((url: string | null) => {
    setActiveUrl(url);
  }, []);

  const handleAllFailed = useCallback(() => {
    setAllFailed(true);
  }, []);

  const handleCycle = useCallback(
    (idx: number) => {
      setAllFailed(false);
      setSelectedIdx(idx);
      setActiveUrl(validGallery[idx]?.url ?? null);
    },
    [validGallery]
  );

  if (!primary || allFailed) {
    return (
      <div
        aria-hidden="true"
        className="relative mt-6 flex min-h-[7.5rem] items-end justify-between overflow-hidden rounded-[var(--radius-media)] bg-[radial-gradient(120%_95%_at_0%_0%,color-mix(in_srgb,var(--verified-teal)_42%,#0e0d0c)_0%,#0e0d0c_66%)] px-5 py-5 text-[#f4f1ec] sm:min-h-[8.5rem] sm:px-7"
      >
        <div className="relative z-10 min-w-0">
          <p className="font-data text-[10px] uppercase tracking-[0.14em] text-[#a39e96]">
            Corroborated Dossier · {methodologyVersion || 'evidence-graph-v1'}
          </p>
          <p className="font-display mt-1 text-[clamp(1.65rem,2.6vw,2.4rem)] leading-[1.05] text-[#f4f1ec]">
            {outlets} independent {outlets === 1 ? 'newsroom' : 'newsrooms'} on record
          </p>
        </div>
        <div className="relative z-10 hidden shrink-0 items-center gap-3 sm:flex">
          <span className="font-data text-[10.5px] uppercase tracking-[0.1em] text-[#a39e96]">
            {regionSummary}
          </span>
          <BrandGlyph size={28} variant="static" />
        </div>
      </div>
    );
  }

  return (
    <figure className="mt-6">
      <div className="media-frame relative aspect-[16/9] max-h-[min(20rem,36svh)] w-full sm:aspect-[21/9]">
        <NewsImage
          src={primary.url}
          fallbackUrls={fallbackUrls}
          alt=""
          priority
          category={category}
          showFallbackText={false}
          variant="overlay"
          onActiveSourceChange={handleActiveChange}
          onAllFailed={handleAllFailed}
          className="absolute inset-0 h-full w-full object-cover object-[50%_22%]"
        />

        {/* Quiet multi-newsroom visual comparison switcher when 2+ outlets have photos */}
        {validGallery.length >= 2 && (
          <div
            role="group"
            aria-label="Compare newsroom photography"
            className="absolute bottom-3 right-3 z-10 flex items-center gap-1 rounded-[var(--radius-pill)] border border-white/20 bg-[rgb(14_13_12/0.68)] p-1 text-[10.5px] text-[#f4f1ec] shadow-[0_6px_20px_-6px_rgb(0_0_0/0.5)] backdrop-blur-md"
          >
            {validGallery.slice(0, 4).map((item, idx) => {
              const isCurrent = (activeUrl ?? primary.url) === item.url;
              return (
                <button
                  key={item.url}
                  type="button"
                  onClick={() => handleCycle(idx)}
                  aria-pressed={isCurrent}
                  title={`View photograph via ${item.credit}`}
                  className={`font-data inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] px-2 py-0.5 text-[10px] transition-[background-color,color] duration-150 ${
                    isCurrent
                      ? 'bg-[#f4f1ec] font-semibold text-[#141210]'
                      : 'text-[#f4f1ec]/78 hover:bg-white/12 hover:text-[#f4f1ec]'
                  }`}
                >
                  <SourceLogo name={item.credit} size="xs" />
                  <span>{item.credit.split(' ').slice(0, 2).join(' ')}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <figcaption className="font-data mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-[var(--foreground-subtle)]">
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <span>Image via</span>
          <SourceLogo name={activeCredit} size="xs" />
          <strong className="font-medium text-[var(--foreground-muted)]">{activeCredit}</strong>
          <span>· Ultra News links to original reporting; it does not republish it.</span>
        </span>
        {validGallery.length >= 2 && (
          <span className="tabular-nums text-[10.5px] opacity-80">
            {validGallery.length} newsroom photos available
          </span>
        )}
      </figcaption>
    </figure>
  );
}
