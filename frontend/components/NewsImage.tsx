"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useInView } from 'react-intersection-observer';

import { BrandGlyph } from '@/components/BrandMark';
import {
  canProxyImageUrl,
  isPlaceholderImageUrl,
  shouldPreferProxy,
  toProxyImageUrl,
} from '@/lib/imageHosts';
import { CATEGORY_MAP, topicHue } from '@/lib/types';

/**
 * Self-healing publisher photograph frame with multi-candidate cascade,
 * SSRF-safe proxy fallback, face-safe optical framing, and beat-tinted
 * editorial fallback plates.
 *
 * Solves every failure mode observed across real-world publisher CDNs:
 *   1. Referer hotlink 403 / Chrome ORB (`net::ERR_BLOCKED_BY_ORB`):
 *      Every publisher `<img>` sets `referrerPolicy="no-referrer"`. When a host
 *      still blocks cross-origin embeds (CORP / WAF), the component retries via
 *      our host-allowlisted `/api/image-proxy` before cascading to Candidate #2.
 *   2. SSR hydration `opacity-0` skeleton trap:
 *      A callback ref + `useLayoutEffect` inspects `img.complete` and
 *      `naturalWidth` immediately on mount — catching BOTH pre-hydrated cache
 *      hits AND pre-hydrated failures (`complete && naturalWidth === 0`) plus
 *      1×1 tracking pixels (`naturalWidth < 60 || naturalHeight < 40`).
 *   3. Scroll skeleton lag:
 *      An IntersectionObserver with `rootMargin: "900px 0px"` promotes upcoming
 *      cards to `loading="eager"` a full screen ahead of the viewport.
 *   4. Stalled remote hosts:
 *      A viewport-gated stall guard ONLY arms while the card is actually on
 *      screen (`inViewport === true`), so off-screen cards are never falsely
 *      failed, while a blackholed host in view automatically heals to the proxy
 *      or next cluster newsroom's photo.
 *   5. Graceful editorial plate:
 *      When a story legitimately has no photo (e.g. central bank filing),
 *      renders a calm beat-tinted architectural plate rather than a grey hole.
 */

export interface NewsImageProps {
  src?: string | null;
  /** Ranked alternative photo URLs from other newsrooms in the same story cluster. */
  fallbackUrls?: (string | null | undefined)[];
  alt: string;
  className?: string;
  /** Set on above-the-fold hero images for immediate LCP fetch priority. */
  priority?: boolean;
  /** Primary beat slug (e.g. 'world', 'tech') used to tint the editorial fallback plate. */
  category?: string;
  fallbackText?: string;
  /** Outlets carrying the story, surfaced cleanly on the editorial fallback plate. */
  fallbackSources?: string[];
  /** Suppress centered text inside the fallback plate (for OverlayCard / compact frames). */
  showFallbackText?: boolean;
  /** Optional custom surface class for the fallback plate. */
  fallbackClassName?: string;
  /** Visual density hint for the editorial fallback plate. */
  variant?: 'default' | 'compact' | 'overlay';
  /** Fires whenever the active displayed canonical photo URL changes (or null if all failed). */
  onActiveSourceChange?: (canonicalUrl: string | null) => void;
  /** Fires if every candidate photo fails and the component falls back to the editorial plate. */
  onAllFailed?: () => void;
}

interface AttemptStep {
  displaySrc: string;
  canonicalUrl: string;
  proxied: boolean;
}

const MIN_NATURAL_WIDTH = 60;
const MIN_NATURAL_HEIGHT = 40;
const IN_VIEW_STALL_MS = 8500;

function normalizeCandidate(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const withScheme = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (isPlaceholderImageUrl(withScheme)) return null;
  return withScheme;
}

function buildAttemptQueue(
  src?: string | null,
  fallbackUrls?: (string | null | undefined)[]
): AttemptStep[] {
  const uniqueUrls: string[] = [];
  const seen = new Set<string>();

  for (const raw of [src, ...(fallbackUrls ?? [])]) {
    const clean = normalizeCandidate(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    uniqueUrls.push(clean);
    if (uniqueUrls.length >= 4) break;
  }

  const queue: AttemptStep[] = [];
  for (const url of uniqueUrls) {
    if (shouldPreferProxy(url)) {
      queue.push({ displaySrc: toProxyImageUrl(url), canonicalUrl: url, proxied: true });
    } else {
      queue.push({ displaySrc: url, canonicalUrl: url, proxied: false });
      if (canProxyImageUrl(url)) {
        queue.push({ displaySrc: toProxyImageUrl(url), canonicalUrl: url, proxied: true });
      }
    }
  }
  return queue.slice(0, 6);
}

function EditorialFallbackPlate({
  category,
  fallbackSources,
  fallbackText,
  showFallbackText,
  fallbackClassName,
  variant,
}: {
  category?: string;
  fallbackSources: string[];
  fallbackText: string;
  showFallbackText: boolean;
  fallbackClassName?: string;
  variant: 'default' | 'compact' | 'overlay';
}) {
  const hue = category ? topicHue(category) : 'var(--verified-teal)';
  const beatLabel = category ? CATEGORY_MAP[category]?.displayName ?? category : 'Wire Dispatch';
  const isDarkPlate = variant === 'overlay';
  const isCompact = variant === 'compact';

  const plateStyle: React.CSSProperties = isDarkPlate
    ? {
        background: `radial-gradient(125% 95% at 12% 8%, color-mix(in srgb, ${hue} 34%, #141210) 0%, #0e0d0c 72%)`,
      }
    : {
        background: `radial-gradient(125% 100% at 14% 12%, color-mix(in srgb, ${hue} 16%, var(--surface-sunken)) 0%, var(--surface-sunken) 74%)`,
      };

  return (
    <div
      className={`absolute inset-0 flex flex-col items-center justify-center overflow-hidden select-none ${
        isCompact ? 'p-2.5' : 'p-5 sm:p-6'
      } ${fallbackClassName ?? ''}`}
      style={fallbackClassName ? undefined : plateStyle}
      aria-hidden="true"
    >
      {/* Subtle architectural broadsheet grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.22]"
        style={{
          backgroundImage: isDarkPlate
            ? 'linear-gradient(to right, rgb(255 255 255 / 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgb(255 255 255 / 0.08) 1px, transparent 1px)'
            : 'linear-gradient(to right, color-mix(in srgb, var(--foreground) 9%, transparent) 1px, transparent 1px), linear-gradient(to bottom, color-mix(in srgb, var(--foreground) 9%, transparent) 1px, transparent 1px)',
          backgroundSize: isCompact ? '18px 18px' : '28px 28px',
        }}
      />

      {/* Quiet corner signal bar */}
      <span
        className="pointer-events-none absolute left-0 top-0 h-[2px] w-10 opacity-75"
        style={{ backgroundColor: hue }}
      />

      {!showFallbackText ? (
        <div
          className={`relative z-10 flex items-center justify-center ${
            isDarkPlate ? 'text-[#f4f1ec]/22' : 'text-[var(--foreground-subtle)]/38'
          }`}
        >
          <BrandGlyph size={isCompact ? 20 : 28} variant="static" />
        </div>
      ) : fallbackSources.length > 0 ? (
        <div className="relative z-10 flex max-w-[26ch] flex-col items-center gap-1.5 text-center">
          <span className="font-data inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--foreground-subtle)]">
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: hue }}
            />
            {beatLabel}
          </span>
          <span className="font-display text-balance text-[1.05rem] leading-snug text-[var(--foreground-muted)]">
            {fallbackSources.slice(0, 3).join(' · ')}
            {fallbackSources.length > 3 ? ` · +${fallbackSources.length - 3}` : ''}
          </span>
        </div>
      ) : (
        <div className="relative z-10 flex flex-col items-center gap-1.5 text-center">
          <BrandGlyph size={22} variant="static" className="text-[var(--foreground-subtle)]/45" />
          <span className="font-data text-[10px] uppercase tracking-[0.14em] text-[var(--foreground-subtle)]/70">
            {fallbackText}
          </span>
        </div>
      )}
    </div>
  );
}

function NewsImageStage({
  attempts,
  alt,
  className,
  priority,
  category,
  fallbackText,
  fallbackSources,
  showFallbackText,
  fallbackClassName,
  variant,
  onActiveSourceChange,
  onAllFailed,
}: {
  attempts: AttemptStep[];
  alt: string;
  className: string;
  priority: boolean;
  category?: string;
  fallbackText: string;
  fallbackSources: string[];
  showFallbackText: boolean;
  fallbackClassName?: string;
  variant: 'default' | 'compact' | 'overlay';
  onActiveSourceChange?: (canonicalUrl: string | null) => void;
  onAllFailed?: () => void;
}) {
  const [attemptIndex, setAttemptIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [focalPosition, setFocalPosition] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Pre-warm images 900px ahead of scroll so readers never hit a wall of grey skeletons.
  const { ref: prewarmRef, inView: nearViewport } = useInView({
    triggerOnce: true,
    rootMargin: '900px 0px',
    skip: priority,
  });

  // Track true on-screen visibility solely for the non-destructive stall timeout.
  const { ref: visibleRef, inView: inViewport } = useInView({
    triggerOnce: false,
    threshold: 0.05,
  });

  const setContainerRefs = useCallback(
    (node: HTMLDivElement | null) => {
      prewarmRef(node);
      visibleRef(node);
    },
    [prewarmRef, visibleRef]
  );

  const currentAttempt = attempts[attemptIndex] ?? null;
  const allExhausted = !currentAttempt;

  const advanceAttempt = useCallback(() => {
    setLoaded(false);
    setFocalPosition(null);
    setAttemptIndex((idx) => idx + 1);
  }, []);

  const inspectLoadedImage = useCallback(
    (img: HTMLImageElement) => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (w < MIN_NATURAL_WIDTH || h < MIN_NATURAL_HEIGHT) {
        // Reject 1x1 tracking pixels, broken stubs, and tiny favicons.
        advanceAttempt();
        return;
      }
      const ratio = w / Math.max(h, 1);
      // Portraits / tall crops bias higher (18%) so human faces & heads stay framed;
      // wide editorial photos sit slightly more balanced (26%).
      setFocalPosition(ratio < 1.15 ? '50% 18%' : '50% 26%');
      setLoaded(true);
    },
    [advanceAttempt]
  );

  // Notify parent when active canonical photo URL changes (e.g. accurate credit update).
  useEffect(() => {
    onActiveSourceChange?.(currentAttempt ? currentAttempt.canonicalUrl : null);
    if (allExhausted) {
      onAllFailed?.();
    }
  }, [allExhausted, currentAttempt, onActiveSourceChange, onAllFailed]);

  // Catch BOTH pre-hydrated cache hits AND pre-hydrated failures synchronously before paint.
  useLayoutEffect(() => {
    const img = imgRef.current;
    if (!img || !currentAttempt || loaded) return;
    if (img.complete) {
      if (img.naturalWidth >= MIN_NATURAL_WIDTH && img.naturalHeight >= MIN_NATURAL_HEIGHT) {
        inspectLoadedImage(img);
      } else {
        advanceAttempt();
      }
    }
  }, [currentAttempt, loaded, inspectLoadedImage, advanceAttempt]);

  // Viewport-gated stall guard: ONLY runs while the card is genuinely visible on screen
  // and still waiting on a slow/hung publisher CDN. Never fires for off-screen cards.
  useEffect(() => {
    if (!currentAttempt || loaded || (!priority && !inViewport)) return;
    const timer = window.setTimeout(() => {
      const img = imgRef.current;
      if (img && img.complete && img.naturalWidth >= MIN_NATURAL_WIDTH && img.naturalHeight >= MIN_NATURAL_HEIGHT) {
        inspectLoadedImage(img);
      } else {
        advanceAttempt();
      }
    }, IN_VIEW_STALL_MS);
    return () => window.clearTimeout(timer);
  }, [currentAttempt, loaded, priority, inViewport, inspectLoadedImage, advanceAttempt]);

  if (allExhausted) {
    return (
      <EditorialFallbackPlate
        category={category}
        fallbackSources={fallbackSources}
        fallbackText={fallbackText}
        showFallbackText={showFallbackText}
        fallbackClassName={fallbackClassName}
        variant={variant}
      />
    );
  }

  const shouldLoadEagerly = priority || nearViewport;

  return (
    <div ref={setContainerRefs} className="absolute inset-0">
      {!loaded && (
        <div
          className={`skeleton absolute inset-0 ${
            variant === 'overlay' ? '!bg-[#171614]' : ''
          }`}
          aria-hidden="true"
        />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- deliberate; publisher
          CDNs span dozens of newsrooms and self-heal through our host-allowlisted
          /api/image-proxy fallback + multi-outlet candidate queue. */}
      <img
        key={currentAttempt.displaySrc}
        ref={imgRef}
        src={currentAttempt.displaySrc}
        alt={alt}
        referrerPolicy="no-referrer"
        loading={shouldLoadEagerly ? 'eager' : 'lazy'}
        decoding="async"
        fetchPriority={priority ? 'high' : 'auto'}
        onLoad={(e) => inspectLoadedImage(e.currentTarget)}
        onError={advanceAttempt}
        style={focalPosition ? { objectPosition: focalPosition } : undefined}
        className={`${className} transition-opacity duration-300 ease-[var(--ease-out)] ${
          loaded ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}

export default function NewsImage({
  src,
  fallbackUrls,
  alt,
  className = 'w-full h-full object-cover',
  priority = false,
  category,
  fallbackText = 'ULTRA',
  fallbackSources = [],
  showFallbackText = true,
  fallbackClassName,
  variant = 'default',
  onActiveSourceChange,
  onAllFailed,
}: NewsImageProps) {
  const fallbackKey = (fallbackUrls ?? []).filter(Boolean).join('|');
  const attempts = useMemo(
    () => buildAttemptQueue(src, fallbackUrls),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed deterministically by joined URLs
    [src, fallbackKey]
  );

  const stageKey = attempts.map((a) => a.displaySrc).join('|') || 'empty';

  if (attempts.length === 0) {
    return (
      <EditorialFallbackPlate
        category={category}
        fallbackSources={fallbackSources}
        fallbackText={fallbackText}
        showFallbackText={showFallbackText}
        fallbackClassName={fallbackClassName}
        variant={variant}
      />
    );
  }

  return (
    <NewsImageStage
      key={stageKey}
      attempts={attempts}
      alt={alt}
      className={className}
      priority={priority}
      category={category}
      fallbackText={fallbackText}
      fallbackSources={fallbackSources}
      showFallbackText={showFallbackText}
      fallbackClassName={fallbackClassName}
      variant={variant}
      onActiveSourceChange={onActiveSourceChange}
      onAllFailed={onAllFailed}
    />
  );
}
