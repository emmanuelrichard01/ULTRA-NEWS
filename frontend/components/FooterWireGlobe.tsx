"use client";

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ArrowRight } from '@/components/icons';
import {
  GLOBE_REGIONS,
  registerUltraWireGlobe,
  type GlobeBureau,
  type GlobeMode,
  type GlobeTelemetryDetail,
  type RegionId,
} from '@/lib/asciiGlobeElement';

interface UltraWireGlobeHTMLElement extends HTMLElement {
  focusRegion: (region: RegionId) => void;
  triggerPulse: (color?: 'teal' | 'amber') => void;
}

function formatCoord(val: number, pos: string, neg: string): string {
  const dir = val >= 0 ? pos : neg;
  return `${Math.abs(val).toFixed(1).padStart(4, '0')}°${dir}`;
}

/**
 * FooterWireGlobe — borderless 3D sphere-projected ASCII Wire Observatory.
 *
 * Floats directly on the matte darkroom footer ground so the 3D sphere itself
 * carries the focal weight without boxed chrome, corner crosshairs, or glow.
 */
export default function FooterWireGlobe() {
  const hostRef = useRef<HTMLDivElement>(null);
  const globeRef = useRef<UltraWireGlobeHTMLElement | null>(null);

  const [activeRegion, setActiveRegion] = useState<RegionId>('global');
  const [mode, setMode] = useState<GlobeMode>('editorial');
  const [paused, setPaused] = useState(false);
  const [telemetry, setTelemetry] = useState<{
    lat: number;
    lon: number;
    hoveredBureau: GlobeBureau | null;
    dragging: boolean;
  }>({
    lat: 18.0,
    lon: 14.0,
    hoveredBureau: null,
    dragging: false,
  });

  useEffect(() => {
    registerUltraWireGlobe();
    const container = hostRef.current;
    if (!container) return;

    const el = document.createElement('ultra-wire-globe') as UltraWireGlobeHTMLElement;
    el.setAttribute('mode', 'editorial');
    el.setAttribute('region', 'global');
    el.style.width = '100%';
    el.style.height = '100%';
    el.style.display = 'block';

    const onTelemetry = (e: Event) => {
      const detail = (e as CustomEvent<GlobeTelemetryDetail>).detail;
      if (!detail) return;
      setTelemetry({
        lat: detail.lat,
        lon: detail.lon,
        hoveredBureau: detail.hoveredBureau,
        dragging: detail.dragging,
      });
    };

    const onBureauSelect = (e: Event) => {
      const bureau = (e as CustomEvent<GlobeBureau>).detail;
      if (bureau?.region) {
        setActiveRegion(bureau.region);
      }
    };

    el.addEventListener('globe-telemetry', onTelemetry);
    el.addEventListener('bureau-select', onBureauSelect);

    container.replaceChildren(el);
    globeRef.current = el;

    return () => {
      el.removeEventListener('globe-telemetry', onTelemetry);
      el.removeEventListener('bureau-select', onBureauSelect);
      globeRef.current = null;
      container.replaceChildren();
    };
  }, []);

  useEffect(() => {
    const el = globeRef.current;
    if (!el) return;
    el.setAttribute('mode', mode);
  }, [mode]);

  useEffect(() => {
    const el = globeRef.current;
    if (!el) return;
    if (paused) el.setAttribute('paused', 'true');
    else el.removeAttribute('paused');
  }, [paused]);

  const handleSelectRegion = useCallback((regionId: RegionId) => {
    setActiveRegion(regionId);
    globeRef.current?.focusRegion(regionId);
  }, []);

  const handleToggleMode = useCallback(() => {
    setMode((prev) => (prev === 'editorial' ? 'wireframe' : 'editorial'));
  }, []);

  const currentRegion =
    GLOBE_REGIONS.find((r) => r.id === activeRegion) ?? GLOBE_REGIONS[0];
  const hubLabel =
    currentRegion.id === 'global'
      ? '103 live feeds · 95 desks · 34 jurisdictions'
      : currentRegion.hub;
  const briefingHref =
    currentRegion.briefingRegion === 'global'
      ? '/briefing'
      : `/briefing/${currentRegion.briefingRegion}`;

  return (
    <div className="w-full min-w-0">
      {/* Quiet top telemetry line — flat, borderless, tabular */}
      <div className="flex items-center justify-between gap-3 pb-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12px] font-medium text-[#f4f1ec]/88">
            {telemetry.hoveredBureau ? (
              <>
                <span>{telemetry.hoveredBureau.city}</span>
                <span className="mx-1.5 text-[#f4f1ec]/35">·</span>
                <span className="font-normal text-[#f4f1ec]/62">
                  {telemetry.hoveredBureau.outlets}
                </span>
              </>
            ) : (
              <>
                <span>Global Wire Observatory</span>
                <span className="mx-1.5 hidden text-[#f4f1ec]/35 sm:inline">·</span>
                <span className="hidden font-normal text-[#f4f1ec]/55 sm:inline">
                  {hubLabel}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className="font-data hidden text-[11px] tabular-nums text-[#f4f1ec]/48 sm:inline"
            aria-hidden="true"
          >
            {formatCoord(telemetry.lat, 'N', 'S')} {formatCoord(telemetry.lon, 'E', 'W')}
          </span>

          <button
            type="button"
            onClick={handleToggleMode}
            aria-pressed={mode === 'wireframe'}
            aria-label={mode === 'editorial' ? 'Switch globe to wireframe grid' : 'Switch globe to shaded continents'}
            className="font-data inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-white/12 px-2.5 text-[11px] text-[#f4f1ec]/72 transition-[border-color,color,background-color] duration-150 hover:border-white/28 hover:text-[#f4f1ec]"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
            </svg>
            <span>{mode === 'editorial' ? 'Grid' : 'Globe'}</span>
          </button>

          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-pressed={paused}
            aria-label={paused ? 'Resume globe rotation' : 'Pause globe rotation'}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/12 text-[#f4f1ec]/72 transition-[border-color,color,background-color] duration-150 hover:border-white/28 hover:text-[#f4f1ec]"
          >
            {paused ? (
              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            ) : (
              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" rx="1" />
                <rect x="14" y="4" width="4" height="16" rx="1" />
              </svg>
            )}
          </button>
        </div>
      </div>

      {/* Borderless floating 3D ASCII Earth stage */}
      <div
        className="relative h-[288px] w-full sm:h-[332px]"
        data-cursor="inspect"
        data-cursor-interactive="true"
        data-cursor-label={telemetry.dragging ? 'Orbiting' : 'Drag to rotate'}
      >
        <div
          ref={hostRef}
          role="img"
          aria-label={`Interactive 3D ASCII globe centered on ${currentRegion.label} (${hubLabel}). Drag to rotate or choose a region below.`}
          className="h-full w-full"
        />
      </div>

      {/* Clean typographic region focus bar + contextual briefing link */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-t border-white/10 pt-3">
        <div
          role="group"
          aria-label="Focus globe on region"
          className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2"
        >
          {GLOBE_REGIONS.map((region) => {
            const isSelected = activeRegion === region.id;
            return (
              <button
                key={region.id}
                type="button"
                onClick={() => handleSelectRegion(region.id)}
                aria-pressed={isSelected}
                className={`relative shrink-0 cursor-pointer pb-1 text-[12px] transition-colors duration-150 ${
                  isSelected
                    ? 'font-medium text-[#f4f1ec] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#f4f1ec]'
                    : 'text-[#f4f1ec]/55 hover:text-[#f4f1ec]/88'
                }`}
              >
                {region.label}
              </button>
            );
          })}
        </div>

        <Link
          href={briefingHref}
          data-cursor="read"
          className="group inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-[#f4f1ec]/82 transition-colors hover:text-[#f4f1ec]"
        >
          <span>{currentRegion.label} briefing</span>
          <ArrowRight size={12} className="nudge-arrow" />
        </Link>
      </div>
    </div>
  );
}
