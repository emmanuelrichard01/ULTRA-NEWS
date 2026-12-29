"use client";

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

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

const MODES: { id: GlobeMode; label: string }[] = [
  { id: 'editorial', label: 'Globe' },
  { id: 'wireframe', label: 'Grid' },
  { id: 'signal', label: 'Signal' },
];

function formatCoord(val: number, pos: string, neg: string): string {
  const dir = val >= 0 ? pos : neg;
  return `${Math.abs(val).toFixed(1).padStart(4, '0')}°${dir}`;
}

/**
 * FooterWireGlobe — Spatial Perspective Observatory hosting the native
 * `<ultra-wire-globe>` 3D sphere-projected ASCII Web Component.
 *
 * Isolates all Web Component registration, 3D plane tilt, and orbital HUD state
 * inside one client boundary so `Footer.tsx` remains a zero-JS Server Component.
 */
export default function FooterWireGlobe() {
  const frameRef = useRef<HTMLDivElement>(null);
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

  // Mount and bind the native `<ultra-wire-globe>` Custom Element once on client.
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

  // Sync mode & paused attributes directly onto the Web Component.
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

  const handlePing = useCallback(() => {
    globeRef.current?.triggerPulse('amber');
  }, []);

  // Subtle fine-pointer 3D spatial perspective tilt + optical spotlight on outer card.
  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return;
      }
      const el = frameRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const px = (e.clientX - rect.left) / Math.max(1, rect.width);
      const py = (e.clientY - rect.top) / Math.max(1, rect.height);
      el.style.setProperty('--stage-x', `${(px * 100).toFixed(1)}%`);
      el.style.setProperty('--stage-y', `${(py * 100).toFixed(1)}%`);
      el.dataset.lit = 'true';

      if (!telemetry.dragging) {
        const rotY = (px - 0.5) * 4.2;
        const rotX = (0.5 - py) * 3.4;
        el.style.transform = `perspective(1100px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
      }
    },
    [telemetry.dragging]
  );

  const handlePointerLeave = useCallback(() => {
    const el = frameRef.current;
    if (!el) return;
    el.removeAttribute('data-lit');
    el.style.transform = 'perspective(1100px) rotateX(0deg) rotateY(0deg)';
  }, []);

  const currentRegion =
    GLOBE_REGIONS.find((r) => r.id === activeRegion) ?? GLOBE_REGIONS[0];
  const briefingHref =
    currentRegion.briefingRegion === 'global'
      ? '/briefing'
      : `/briefing?region=${currentRegion.briefingRegion}`;

  return (
    <div
      className="footer-spatial-wrap relative w-full min-w-0"
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div
        ref={frameRef}
        className="footer-spatial-stage relative overflow-hidden rounded-2xl border border-white/12 bg-[linear-gradient(160deg,rgba(255,255,255,0.045)_0%,rgba(255,255,255,0.015)_48%,rgba(0,0,0,0.28)_100%)] shadow-[inset_0_1px_0_rgb(255_255_255/0.1),0_28px_64px_-24px_rgb(0_0_0/0.8)]"
      >
        {/* Top Spatial Telemetry HUD */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="live-dot shrink-0"
              style={{ background: telemetry.hoveredBureau ? 'var(--signal-amber)' : 'var(--verified-teal)' }}
              aria-hidden="true"
            />
            <span className="font-data truncate text-[10.5px] font-semibold uppercase tracking-[0.09em] text-[#f4f1ec]/85">
              {telemetry.hoveredBureau
                ? `${telemetry.hoveredBureau.city} · ${telemetry.hoveredBureau.outlets}`
                : 'Global Wire Observatory'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Live spherical coordinates */}
            <span
              className="font-data hidden text-[10.5px] tabular-nums text-[#f4f1ec]/52 sm:inline"
              aria-hidden="true"
            >
              {formatCoord(telemetry.lat, 'N', 'S')} {formatCoord(telemetry.lon, 'E', 'W')}
            </span>

            {/* Projection mode switch */}
            <div
              role="group"
              aria-label="3D globe projection mode"
              className="ml-1 inline-flex items-center rounded-full border border-white/10 bg-black/35 p-0.5"
            >
              {MODES.map((m) => {
                const active = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMode(m.id)}
                    aria-pressed={active}
                    className={`font-data cursor-pointer rounded-full px-2 py-0.5 text-[10px] transition-colors duration-150 ${
                      active
                        ? 'bg-white/14 font-medium text-[#f4f1ec]'
                        : 'text-[#f4f1ec]/55 hover:text-[#f4f1ec]/85'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            {/* Geodesic shockwave ping button */}
            <button
              type="button"
              onClick={handlePing}
              title="Emit corroboration signal pulse"
              aria-label="Emit corroboration signal pulse across globe"
              className="font-data inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-2 text-[10px] text-[#e3a650] transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] hover:border-[#e3a650]/45 hover:bg-[#e3a650]/12 active:scale-[0.95]"
            >
              <span aria-hidden="true">◎</span>
              <span className="hidden sm:inline">Ping</span>
            </button>

            {/* Pause / Resume orbital spin */}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              aria-pressed={paused}
              aria-label={paused ? 'Resume globe rotation' : 'Pause globe rotation'}
              className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-[#f4f1ec]/75 transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-white/28 hover:bg-white/10 hover:text-[#f4f1ec] active:scale-[0.95]"
            >
              {paused ? (
                <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              ) : (
                <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <rect x="6" y="4" width="4" height="16" rx="1" />
                  <rect x="14" y="4" width="4" height="16" rx="1" />
                </svg>
              )}
            </button>
          </div>
        </div>

        {/* 3D Sphere-Projected ASCII Web Component Canvas Stage */}
        <div
          className="relative h-[272px] w-full sm:h-[308px]"
          data-cursor="inspect"
          data-cursor-label={telemetry.dragging ? 'Orbiting' : 'Drag · Ping'}
        >
          {/* Architectural registration crosshairs cleanly framing the 3D viewport */}
          <span className="footer-corner-tick left-3 top-3" aria-hidden="true" />
          <span className="footer-corner-tick right-3 top-3" aria-hidden="true" />
          <span className="footer-corner-tick bottom-8 left-3" aria-hidden="true" />
          <span className="footer-corner-tick bottom-8 right-3" aria-hidden="true" />

          {/* Subtle floor horizon glow underneath the hovering 3D sphere */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-12 bottom-3 h-7 rounded-full bg-[radial-gradient(50%_50%_at_50%_50%,rgba(106,168,223,0.16),transparent_72%)] blur-md"
          />

          <div
            ref={hostRef}
            role="img"
            aria-label={`Interactive 3D ASCII globe centered on ${currentRegion.label} (${currentRegion.hub}). Drag to rotate or use the region controls below.`}
            className="relative z-[1] h-full w-full"
          />

          {/* Quiet floating interaction hint in bottom corners of canvas */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2.5 left-4 z-10 flex items-center gap-2 font-data text-[10px] text-[#f4f1ec]/45"
          >
            <span>Drag to orbit</span>
            <span>·</span>
            <span>Click to pulse</span>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2.5 right-4 z-10 font-data text-[10px] text-[#f4f1ec]/48"
          >
            14 bureaus · 56 feeds
          </div>
        </div>

        {/* Bottom Region Quick-Focus Orbit Bar & Contextual Briefing Link */}
        <div className="relative z-10 border-t border-white/[0.08] bg-black/28 px-4 py-3">
          <div
            role="group"
            aria-label="Focus globe on region"
            className="pb-scrollbar flex items-center gap-1.5 overflow-x-auto"
          >
            {GLOBE_REGIONS.map((region) => {
              const isSelected = activeRegion === region.id;
              return (
                <button
                  key={region.id}
                  type="button"
                  onClick={() => handleSelectRegion(region.id)}
                  aria-pressed={isSelected}
                  className={`font-data shrink-0 cursor-pointer rounded-full border px-2.5 py-1 text-[10.5px] transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96] ${
                    isSelected
                      ? 'border-[#6aa8df]/50 bg-[#6aa8df]/16 font-medium text-[#b5dbfa]'
                      : 'border-white/10 bg-white/[0.03] text-[#f4f1ec]/65 hover:border-white/25 hover:bg-white/[0.08] hover:text-[#f4f1ec]'
                  }`}
                >
                  {region.label}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-3 text-[12px]">
            <p className="min-w-0 flex-1 truncate text-[#f4f1ec]/68">
              <span className="font-data text-[10.5px] uppercase tracking-[0.06em] text-[#8fc3ee]">
                {currentRegion.hub}
              </span>
              <span className="hidden md:inline"> — {currentRegion.summary}</span>
            </p>
            <Link
              href={briefingHref}
              data-cursor="read"
              className="group font-data inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#f4f1ec]/90 transition-colors hover:text-[#8fc3ee]"
            >
              <span>{currentRegion.label} briefing</span>
              <span className="nudge-arrow inline-block" aria-hidden="true">
                →
              </span>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
