"use client";

import { useId } from 'react';

/**
 * BrandMark — kinetic inline SVG brand lockup.
 *
 * Replaces static raster PNGs with crisp, infinite-DPI vector geometry matching
 * `app/icon.svg`: a squircle editorial tile, the geometric "U" conduit, and the
 * detached cobalt/teal signal square hovering at the top-right terminal.
 *
 * Theme polarity is driven purely by CSS tokens (`--brand-tile`, `--brand-u`,
 * `--brand-beacon`, `--brand-rim`), so SSR and hydration never flash.
 *
 * Variants:
 *   - `interactive`: hover locks the detached signal beacon downward toward the
 *     conduit with a subtle spring glide and sweeps a calibrated specular sheen
 *     across the tile (fine-pointer gated).
 *   - `animated`: true SVG `stroke-dashoffset` draw of the U-conduit followed
 *     by fill-materialize and beacon snap-in (used in EditorialPreloader,
 *     loading states, and editorial focal moments).
 *   - `static`: crisp vector mark with zero motion.
 */

export type BrandMarkVariant = 'interactive' | 'animated' | 'static';

interface BrandGlyphProps {
  /** Pixel dimension of the square tile. */
  size?: number;
  variant?: BrandMarkVariant;
  className?: string;
}

export function BrandGlyph({
  size = 24,
  variant = 'interactive',
  className = '',
}: BrandGlyphProps) {
  const uid = useId().replace(/:/g, '');
  const clipId = `un-clip-${uid}`;
  const sheenId = `un-sheen-${uid}`;

  const isAnimated = variant === 'animated';
  const isInteractive = variant === 'interactive';

  return (
    <span
      className={`brand-glyph relative inline-flex shrink-0 items-center justify-center select-none ${
        isInteractive ? 'brand-glyph-interactive' : ''
      } ${isAnimated ? 'brand-glyph-animated' : ''} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 500 500"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-full w-full overflow-visible"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x="0" y="0" width="500" height="500" rx="112" />
          </clipPath>
          <linearGradient id={sheenId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="white" stopOpacity="0" />
            <stop offset="46%" stopColor="white" stopOpacity="0" />
            <stop offset="50%" stopColor="white" stopOpacity="0.28" />
            <stop offset="54%" stopColor="white" stopOpacity="0" />
            <stop offset="100%" stopColor="white" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Tile body + crisp optical rim */}
        <g clipPath={`url(#${clipId})`}>
          <rect
            x="0"
            y="0"
            width="500"
            height="500"
            rx="112"
            fill="var(--brand-tile)"
            className="brand-tile-bg"
          />

          {/* Diagonal optical sheen (sweeps on hover or intro) */}
          {(isInteractive || isAnimated) && (
            <rect
              x="-500"
              y="-100"
              width="700"
              height="700"
              fill={`url(#${sheenId})`}
              className="brand-sheen-bar"
            />
          )}

          {/* Subtle top specular rim */}
          <rect
            x="6"
            y="6"
            width="488"
            height="488"
            rx="106"
            stroke="var(--brand-rim)"
            strokeWidth="12"
            fill="none"
          />
        </g>

        {/* Geometric "U" conduit — draws via stroke-dashoffset in animated mode */}
        <path
          d="M124 104H204V270A46.5 46.5 0 0 0 297 270V177H376V270A126 126 0 0 1 124 270Z"
          fill="var(--brand-u)"
          stroke="var(--brand-u)"
          strokeWidth={isAnimated ? 12 : 0}
          strokeLinejoin="round"
          pathLength={1000}
          className="brand-u-path"
        />

        {/* Signature detached live signal beacon */}
        <g className="brand-beacon-group">
          <rect
            x="297"
            y="104"
            width="79"
            height="73"
            rx="10"
            fill="var(--brand-beacon)"
            className="brand-beacon-rect"
          />
        </g>
      </svg>
    </span>
  );
}

interface BrandMarkProps {
  /** Wordmark size in px. The vector tile scales optically with it. */
  size?: number;
  /** Tile only, for compact surfaces. */
  markOnly?: boolean;
  /** SVG animation mode. Defaults to interactive hover lock-in. */
  variant?: BrandMarkVariant;
  className?: string;
}

export default function BrandMark({
  size = 17,
  markOnly = false,
  variant = 'interactive',
  className = '',
}: BrandMarkProps) {
  const tile = Math.round(size * (markOnly ? 1.55 : 1.24));

  return (
    <span
      className={`brand-lockup inline-flex items-center gap-2.5 ${className}`}
      translate="no"
    >
      <BrandGlyph size={tile} variant={variant} />

      {!markOnly && (
        <span
          className="brand-wordmark font-display whitespace-nowrap text-[var(--foreground)]"
          style={{
            fontSize: `${Math.round(size * 1.18)}px`,
            lineHeight: 1,
            letterSpacing: '-0.02em',
          }}
        >
          Ultra{' '}
          <span className="italic text-[var(--foreground-muted)] transition-colors duration-200 ease-[var(--ease-out)] group-hover:text-[var(--foreground)]">
            News
          </span>
        </span>
      )}
    </span>
  );
}
