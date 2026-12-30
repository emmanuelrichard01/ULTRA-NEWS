"use client";

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import * as React from 'react';

import {
  EvidenceLensToggle,
  InfoExplainer,
  useEvidenceLens,
} from '@/components/EvidenceLensProvider';
import { ArrowRight } from '@/components/icons';
import { GlassSlidingLens } from '@/components/LiquidGlass';
import SourceLogo from '@/components/SourceLogo';
import { fetchTrackRecord } from '@/lib/api';
import type {
  LatencyQuantiles,
  PublisherTrackRecord,
  TrackRecordFunnel,
  TrackRecordResponse,
  TrackRecordTransition,
} from '@/lib/types';

// ============================================================================
// Constants & Formatting Helpers
// ============================================================================

const WINDOW_OPTIONS = [
  { days: 7, label: '7d', fullLabel: '7-day rolling' },
  { days: 30, label: '30d', fullLabel: '30-day rolling' },
  { days: 90, label: '90d', fullLabel: '90-day rolling' },
] as const;

type WindowDays = (typeof WINDOW_OPTIONS)[number]['days'];

const REGION_OPTIONS = [
  { slug: 'global', label: 'Global' },
  { slug: 'africa', label: 'Africa' },
  { slug: 'americas', label: 'Americas' },
  { slug: 'europe', label: 'Europe' },
  { slug: 'asia', label: 'Asia' },
  { slug: 'middle-east', label: 'Middle East' },
  { slug: 'oceania', label: 'Oceania' },
] as const;

type RegionSlug = (typeof REGION_OPTIONS)[number]['slug'];

type SortColumn =
  | 'eb_rate'
  | 'broken_first'
  | 'lead_time'
  | 'originality'
  | 'corrections'
  | 'name';

type SortDirection = 'asc' | 'desc';

const REGION_LABELS: Record<string, string> = {
  global: 'Global',
  africa: 'Africa',
  nigeria: 'Nigeria',
  americas: 'Americas',
  europe: 'Europe',
  asia: 'Asia',
  'middle-east': 'Middle East',
  middle_east: 'Middle East',
  oceania: 'Oceania',
};

const ROLE_LABELS: Record<string, string> = {
  wire_agency: 'Wire Agency',
  global_wire: 'Wire Agency',
  major_newsroom: 'Major Newsroom',
  regional_flagship: 'Regional Flagship',
  specialist_desk: 'Specialist Desk',
  specialist: 'Specialist Desk',
  public_broadcaster: 'Public Broadcaster',
  primary_institution: 'Primary Institution',
  primary: 'Primary Institution',
  investigative: 'Investigative Desk',
};

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function clampPct(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatPct(value: number | null | undefined, digits = 1): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)}%`;
}

function formatMinutes(minutes: number | null | undefined, signed = false): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) {
    return '—';
  }
  const prefix = signed ? '+' : '';
  if (minutes === 0) return `${prefix}0m`;
  if (minutes < 1) return `${prefix}<1m`;
  if (minutes < 10) return `${prefix}${minutes.toFixed(1)}m`;
  if (minutes < 60) return `${prefix}${Math.round(minutes)}m`;
  const totalMins = Math.round(minutes);
  const hrs = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (hrs < 24) {
    return remMins === 0 ? `${prefix}${hrs}h` : `${prefix}${hrs}h ${remMins}m`;
  }
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return remHrs === 0 ? `${prefix}${days}d` : `${prefix}${days}d ${remHrs}h`;
}

/**
 * Deterministic UTC formatter so SSR HTML and client hydration match bit-for-bit.
 */
function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const month = MONTHS_SHORT[d.getUTCMonth()] ?? 'UTC';
  const day = d.getUTCDate();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${month} ${day} · ${hh}:${mm} UTC`;
}

function formatRegionLabel(raw: string | null | undefined): string {
  if (!raw) return 'Global';
  const key = raw.trim().toLowerCase();
  return (
    REGION_LABELS[key] ??
    key
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  );
}

function formatRoleLabel(raw: string | null | undefined): string {
  if (!raw) return 'Newsroom';
  const key = raw.trim().toLowerCase();
  return (
    ROLE_LABELS[key] ??
    key
      .split(/[-_\s]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  );
}

function formatStatusName(status: string | null | undefined): string {
  const norm = (status || '').trim().toLowerCase();
  if (norm === 'wire' || norm === 'single_source') return 'Wire';
  if (norm === 'developing' || norm === 'confirmed') return 'Developing';
  if (norm === 'corroborated') return 'Corroborated';
  if (!norm) return 'Wire';
  return norm.charAt(0).toUpperCase() + norm.slice(1).replace(/_/g, ' ');
}

function resolveTransitionAppearance(ev: TrackRecordTransition): {
  fromLabel: string | null;
  toLabel: string;
  accentColor: string;
} {
  const type = (ev.event_type || '').toLowerCase();
  if (type === 'dispute_detected') {
    return {
      fromLabel: ev.from_status ? formatStatusName(ev.from_status) : null,
      toLabel: 'Dispute Logged',
      accentColor: 'var(--wire-red)',
    };
  }
  if (type === 'correction') {
    return {
      fromLabel: ev.from_status ? formatStatusName(ev.from_status) : null,
      toLabel: 'Correction Logged',
      accentColor: 'var(--wire-red)',
    };
  }
  if (type === 'primary_added') {
    return {
      fromLabel: ev.from_status ? formatStatusName(ev.from_status) : null,
      toLabel: 'Primary Source Added',
      accentColor: 'var(--verified-teal)',
    };
  }
  if (type === 'created' && !ev.from_status) {
    return {
      fromLabel: null,
      toLabel: formatStatusName(ev.to_status || 'wire'),
      accentColor: 'var(--foreground-muted)',
    };
  }

  const toNorm = (ev.to_status || type || 'developing').toLowerCase();
  const accentColor =
    toNorm === 'corroborated'
      ? 'var(--verified-teal)'
      : toNorm === 'developing'
        ? 'var(--signal-amber)'
        : 'var(--foreground-muted)';

  const fromLabel = ev.from_status ? formatStatusName(ev.from_status) : 'Wire';
  const toLabel = formatStatusName(ev.to_status || type);
  return {
    fromLabel: fromLabel === toLabel ? null : fromLabel,
    toLabel,
    accentColor,
  };
}

// ============================================================================
// Sub-Instrument 1: Pure-SVG Horizontal Corroboration Funnel (Open Paper Stage)
// ============================================================================

function CorroborationFunnelStage({
  funnel,
  windowDays,
  regionLabel,
}: {
  funnel: TrackRecordFunnel;
  windowDays: number;
  regionLabel: string;
}) {
  const total = Math.max(0, funnel.total_stories);
  const confirmed = Math.max(0, Math.min(total, funnel.confirmed_count));
  const corroborated = Math.max(0, Math.min(confirmed, funnel.corroborated_count));
  const singleSource = Math.max(0, funnel.single_source_count);

  const r1 = 1;
  const r2 = total > 0 ? confirmed / total : 0;
  const r3 = total > 0 ? corroborated / total : 0;

  const confirmedAmongConfirmedToCorr =
    confirmed > 0 ? ((corroborated / confirmed) * 100).toFixed(1) : '0.0';

  // Vertical geometry centered around y = 104 inside 680x208 viewBox
  const cy = 104;
  const maxHalf = 64;

  const halfH1 = total > 0 ? maxHalf * r1 : 8;
  const halfH2 =
    total > 0 && confirmed > 0
      ? Math.min(halfH1, Math.max(7, maxHalf * r2))
      : 2;
  const halfH3 =
    total > 0 && corroborated > 0
      ? Math.min(halfH2, Math.max(5, maxHalf * r3))
      : 2;

  const y1Top = cy - halfH1;
  const y1Bot = cy + halfH1;
  const y2Top = cy - halfH2;
  const y2Bot = cy + halfH2;
  const y3Top = cy - halfH3;
  const y3Bot = cy + halfH3;

  const ghostTop = cy - maxHalf;
  const ghostHeight = maxHalf * 2;

  const ribbon12 = `M 176 ${y1Top.toFixed(1)} C 218 ${y1Top.toFixed(1)}, 218 ${y2Top.toFixed(1)}, 260 ${y2Top.toFixed(1)} L 260 ${y2Bot.toFixed(1)} C 218 ${y2Bot.toFixed(1)}, 218 ${y1Bot.toFixed(1)}, 176 ${y1Bot.toFixed(1)} Z`;
  const ribbon23 = `M 416 ${y2Top.toFixed(1)} C 458 ${y2Top.toFixed(1)}, 458 ${y3Top.toFixed(1)}, 500 ${y3Top.toFixed(1)} L 500 ${y3Bot.toFixed(1)} C 458 ${y3Bot.toFixed(1)}, 458 ${y2Bot.toFixed(1)}, 416 ${y2Bot.toFixed(1)} Z`;

  return (
    <div className="border-t-2 border-[var(--foreground)] pb-7 pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-display-md font-display text-[var(--foreground)]">
          Corroboration Funnel
        </h2>
        <span className="font-data text-[11px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
          {windowDays}d rolling · {regionLabel}
        </span>
      </div>
      <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
        Conversion of clustered wire events across independent reporting origins after syndicated
        reprints are collapsed.
      </p>

      <div className="mt-5">
        <svg
          viewBox="0 0 704 208"
          role="img"
          aria-label={`Corroboration funnel: ${total} wire stories, ${confirmed} confirmed by 2 or more desks (${funnel.confirmed_conversion_pct}%), and ${corroborated} corroborated by 3 or more desks (${funnel.corroborated_conversion_pct}%).`}
          className="h-auto w-full select-none"
        >
          <desc>
            Horizontal proportional funnel from All Wire Stories ({total}) to Confirmed 2+ Desks (
            {confirmed}, {funnel.confirmed_conversion_pct}%) and Corroborated 3+ Desks (
            {corroborated}, {funnel.corroborated_conversion_pct}%).
          </desc>

          {/* Horizontal centerline datum */}
          <line
            x1="12"
            y1={cy}
            x2="692"
            y2={cy}
            stroke="var(--border-strong)"
            strokeWidth="0.75"
            strokeDasharray="3 3"
          />

          {/* Stage Top Column Labels */}
          <text
            x="24"
            y="22"
            style={{
              fontFamily: 'var(--font-ibm-plex-mono), monospace',
              fontSize: '10px',
              fontWeight: 600,
              letterSpacing: '0.05em',
              fill: 'var(--foreground-subtle)',
            }}
          >
            STAGE 1 · ALL WIRE STORIES
          </text>
          <text
            x="260"
            y="22"
            style={{
              fontFamily: 'var(--font-ibm-plex-mono), monospace',
              fontSize: '10px',
              fontWeight: 600,
              letterSpacing: '0.05em',
              fill: 'var(--signal-amber)',
            }}
          >
            STAGE 2 · CONFIRMED (2+)
          </text>
          <text
            x="500"
            y="22"
            style={{
              fontFamily: 'var(--font-ibm-plex-mono), monospace',
              fontSize: '10px',
              fontWeight: 600,
              letterSpacing: '0.05em',
              fill: 'var(--verified-teal)',
            }}
          >
            STAGE 3 · CORROBORATED (3+)
          </text>

          {/* Full-volume 100% ghost capacity frames on Stage 2 & Stage 3 */}
          <rect
            x="260"
            y={ghostTop}
            width="156"
            height={ghostHeight}
            rx="3"
            fill="none"
            stroke="var(--border)"
            strokeWidth="0.85"
            strokeDasharray="3 3"
          />
          <rect
            x="500"
            y={ghostTop}
            width="156"
            height={ghostHeight}
            rx="3"
            fill="none"
            stroke="var(--border)"
            strokeWidth="0.85"
            strokeDasharray="3 3"
          />

          {/* Smooth proportional flow ribbons */}
          <path
            d={ribbon12}
            style={{
              fill: 'color-mix(in srgb, var(--signal-amber) 16%, transparent)',
              stroke: 'color-mix(in srgb, var(--signal-amber) 42%, transparent)',
              strokeWidth: 0.9,
            }}
          />
          <path
            d={ribbon23}
            style={{
              fill: 'color-mix(in srgb, var(--verified-teal) 18%, transparent)',
              stroke: 'color-mix(in srgb, var(--verified-teal) 45%, transparent)',
              strokeWidth: 0.9,
            }}
          />

          {/* Stage 1 Block: All Wire Stories */}
          <rect
            x="24"
            y={y1Top}
            width="152"
            height={Math.max(4, halfH1 * 2)}
            rx="3"
            style={{
              fill: 'color-mix(in srgb, var(--foreground) 12%, var(--surface))',
              stroke: 'var(--foreground-muted)',
              strokeWidth: 1.25,
            }}
          />

          {/* Stage 2 Block: Confirmed 2+ Desks */}
          <rect
            x="260"
            y={y2Top}
            width="156"
            height={Math.max(4, halfH2 * 2)}
            rx="3"
            style={{
              fill: 'color-mix(in srgb, var(--signal-amber) 24%, var(--surface-elevated))',
              stroke: 'var(--signal-amber)',
              strokeWidth: 1.4,
            }}
          />

          {/* Stage 3 Block: Corroborated 3+ Desks */}
          <rect
            x="500"
            y={y3Top}
            width="156"
            height={Math.max(4, halfH3 * 2)}
            rx="3"
            style={{
              fill: 'color-mix(in srgb, var(--verified-teal) 26%, var(--surface-elevated))',
              stroke: 'var(--verified-teal)',
              strokeWidth: 1.5,
            }}
          />

          {/* Conversion ratio badges in flow throats */}
          <g transform={`translate(218, ${cy})`}>
            <rect
              x="-31"
              y="-12"
              width="62"
              height="24"
              rx="12"
              style={{
                fill: 'var(--surface-elevated)',
                stroke: 'var(--signal-amber)',
                strokeWidth: 1,
              }}
            />
            <text
              x="0"
              y="3.5"
              textAnchor="middle"
              style={{
                fontFamily: 'var(--font-ibm-plex-mono), monospace',
                fontSize: '10.5px',
                fontWeight: 600,
                fill: 'var(--foreground)',
              }}
            >
              {formatPct(funnel.confirmed_conversion_pct)}
            </text>
          </g>

          <g transform={`translate(458, ${cy})`}>
            <rect
              x="-31"
              y="-12"
              width="62"
              height="24"
              rx="12"
              style={{
                fill: 'var(--surface-elevated)',
                stroke: 'var(--verified-teal)',
                strokeWidth: 1,
              }}
            />
            <text
              x="0"
              y="3.5"
              textAnchor="middle"
              style={{
                fontFamily: 'var(--font-ibm-plex-mono), monospace',
                fontSize: '10.5px',
                fontWeight: 600,
                fill: 'var(--foreground)',
              }}
            >
              {formatPct(funnel.corroborated_conversion_pct)}
            </text>
          </g>

          {/* Bottom dimensional annotations */}
          <text
            x="24"
            y="192"
            style={{
              fontFamily: 'var(--font-ibm-plex-mono), monospace',
              fontSize: '10px',
              fill: 'var(--foreground-subtle)',
            }}
          >
            {singleSource.toLocaleString()} unconfirmed (1 desk)
          </text>
          <text
            x="260"
            y="192"
            style={{
              fontFamily: 'var(--font-ibm-plex-mono), monospace',
              fontSize: '10px',
              fill: 'var(--foreground-subtle)',
            }}
          >
            {formatPct(funnel.confirmed_conversion_pct)} of wire reaches 2+
          </text>
          <text
            x="500"
            y="192"
            style={{
              fontFamily: 'var(--font-ibm-plex-mono), monospace',
              fontSize: '10px',
              fill: 'var(--foreground-subtle)',
            }}
          >
            {confirmedAmongConfirmedToCorr}% of 2+ reaches 3+
          </text>
        </svg>

        {/* Unboxed 3-column quantitative ledger beneath the funnel */}
        <dl className="mt-3 grid grid-cols-3 divide-x divide-[var(--border)] border-t border-[var(--border)] pt-3.5">
          <div className="pr-3">
            <dt className="font-data text-[10.5px] uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
              All Wire Stories
            </dt>
            <dd className="font-display mt-0.5 text-[28px] leading-none tabular-nums text-[var(--foreground)] sm:text-[32px]">
              {total.toLocaleString()}
            </dd>
            <dd className="font-data mt-1 text-[11px] text-[var(--foreground-muted)]">
              100% baseline corpus
            </dd>
          </div>

          <div className="px-3">
            <dt className="font-data text-[10.5px] uppercase tracking-[0.06em] text-[var(--signal-amber)]">
              Confirmed · 2+ Desks
            </dt>
            <dd className="font-display mt-0.5 text-[28px] leading-none tabular-nums text-[var(--foreground)] sm:text-[32px]">
              {confirmed.toLocaleString()}
            </dd>
            <dd className="font-data mt-1 text-[11px] text-[var(--foreground-muted)]">
              {formatPct(funnel.confirmed_conversion_pct)} conversion
            </dd>
          </div>

          <div className="pl-3">
            <dt className="font-data text-[10.5px] uppercase tracking-[0.06em] text-[var(--verified-teal)]">
              Corroborated · 3+ Desks
            </dt>
            <dd className="font-display mt-0.5 text-[28px] leading-none tabular-nums text-[var(--foreground)] sm:text-[32px]">
              {corroborated.toLocaleString()}
            </dd>
            <dd className="font-data mt-1 text-[11px] text-[var(--foreground-muted)]">
              {formatPct(funnel.corroborated_conversion_pct)} of total wire
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

// ============================================================================
// Sub-Instrument 2: Dimensional Latency Quantile Ruler (dimensional_drawing.md)
// ============================================================================

const CANDIDATE_RULER_TICKS = [0, 15, 30, 60, 120, 240, 480, 720, 1440, 2880, 4320];

function LatencyQuantileRuler({
  confirm,
  corroborate,
}: {
  confirm: LatencyQuantiles;
  corroborate: LatencyQuantiles;
}) {
  const { isMath } = useEvidenceLens();
  const rawMax = Math.max(
    confirm.p90 ?? 0,
    corroborate.p90 ?? 0,
    confirm.p75 ?? 0,
    corroborate.p75 ?? 0,
    confirm.p50 ?? 0,
    corroborate.p50 ?? 0,
    60
  );
  const axisMax = Math.max(60, Math.ceil((rawMax * 1.15) / 15) * 15);

  const x0 = 152;
  const x1 = 620;
  const spanW = x1 - x0;
  const denom = Math.log1p(axisMax / 20);

  const mapX = (mins: number | null | undefined): number => {
    if (typeof mins !== 'number' || !Number.isFinite(mins) || mins <= 0) return x0;
    const clamped = Math.min(axisMax, Math.max(0, mins));
    return x0 + (spanW * Math.log1p(clamped / 20)) / denom;
  };

  // Pick legible non-overlapping ruler ticks
  const selectedTicks: number[] = [];
  let lastTickX = -999;
  for (const t of CANDIDATE_RULER_TICKS) {
    if (t > axisMax) break;
    const tx = mapX(t);
    if (tx - lastTickX >= 44) {
      selectedTicks.push(t);
      lastTickX = tx;
    }
  }
  if (selectedTicks[selectedTicks.length - 1] !== axisMax && x1 - lastTickX >= 46) {
    selectedTicks.push(axisMax);
  }

  const tracks = [
    {
      code: 'T_CONF',
      noteNum: '1',
      title: '1st → 2nd Desk',
      subtitle: 'Time to confirm',
      q: confirm,
      y: 78,
      stroke: 'var(--signal-amber)',
      hatchId: 'tr-quantile-hatch-confirm',
    },
    {
      code: 'T_CORR',
      noteNum: '2',
      title: '1st → 3rd Desk',
      subtitle: 'Time to corroborate',
      q: corroborate,
      y: 142,
      stroke: 'var(--verified-teal)',
      hatchId: 'tr-quantile-hatch-corr',
    },
  ] as const;

  return (
    <div className="border-l-2 border-[var(--foreground)] bg-[var(--surface)]/75 px-4 py-5 dark:bg-[var(--surface)] sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-display-sm font-display text-[var(--foreground)]">
          {isMath ? 'Dimensional Latency Quantile Ruler' : 'How Fast Stories Get Confirmed'}
        </h2>
        <div className="flex items-center gap-2">
          <span className="font-data hidden text-[10.5px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)] sm:inline">
            {isMath ? 'SPEC · P25 / P50 / P75 / P90 LAG' : 'Typical wait · fastest to slowest'}
          </span>
          <InfoExplainer
            label="How confirmation speed is measured"
            title="Reading confirmation speed"
            align="right"
          >
            <p>
              Measures how long it takes from the first breaking newsroom until a{' '}
              <strong>2nd</strong> and <strong>3rd independent newsroom</strong> verify the same
              story.
            </p>
            <p>
              <strong>Typical wait</strong> is the middle (median) story;{' '}
              <strong>Slowest 10%</strong> shows how long complex investigations take to get checked.
            </p>
          </InfoExplainer>
          <EvidenceLensToggle size="xs" />
        </div>
      </div>
      <p className="text-body-sm mt-1 text-[var(--foreground-muted)]">
        Elapsed minutes from the breaking original report to independent 2nd-desk confirmation and
        3rd-desk corroboration.
      </p>

      <div className="mt-4 overflow-x-auto pb-scrollbar">
        <svg
          viewBox="0 0 644 184"
          role="img"
          aria-label={`Latency quantile ruler. Median time to confirm: ${formatMinutes(confirm.p50)}. Median time to corroborate: ${formatMinutes(corroborate.p50)}.`}
          className="h-auto min-w-[500px] w-full select-none"
        >
          <defs>
            {/* 7px filled dimensional arrowheads (dimensional_drawing.md convention) */}
            <marker
              id="tr-dim-arrow-r"
              viewBox="0 0 7 5"
              refX="7"
              refY="2.5"
              markerWidth="7"
              markerHeight="5"
              orient="auto"
            >
              <path d="M 0 0 L 7 2.5 L 0 5 z" fill="var(--foreground)" />
            </marker>
            <marker
              id="tr-dim-arrow-l"
              viewBox="0 0 7 5"
              refX="0"
              refY="2.5"
              markerWidth="7"
              markerHeight="5"
              orient="auto"
            >
              <path d="M 7 0 L 0 2.5 L 7 5 z" fill="var(--foreground)" />
            </marker>

            {/* 45-degree diagonal hatch patterns for IQR [p25, p75] boxes */}
            <pattern
              id="tr-quantile-hatch-confirm"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--signal-amber)"
                strokeWidth="1.15"
                strokeOpacity="0.45"
              />
            </pattern>
            <pattern
              id="tr-quantile-hatch-corr"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--verified-teal)"
                strokeWidth="1.15"
                strokeOpacity="0.48"
              />
            </pattern>
          </defs>

          {/* Top Reference Scale Bar (0.7px dimension spine + 0.55px vertical grid extensions) */}
          <line
            x1={x0}
            y1="28"
            x2={x1}
            y2="28"
            stroke="var(--foreground-muted)"
            strokeWidth="0.7"
          />
          {selectedTicks.map((t) => {
            const tx = mapX(t);
            return (
              <g key={t}>
                <line
                  x1={tx}
                  y1="23"
                  x2={tx}
                  y2="32"
                  stroke="var(--foreground)"
                  strokeWidth="0.8"
                />
                <line
                  x1={tx}
                  y1="33"
                  x2={tx}
                  y2="168"
                  stroke="var(--border-strong)"
                  strokeWidth="0.55"
                  strokeDasharray="2 3"
                />
                <text
                  x={tx}
                  y="17"
                  textAnchor="middle"
                  style={{
                    fontFamily: 'var(--font-ibm-plex-mono), monospace',
                    fontSize: '9.5px',
                    fill: 'var(--foreground-subtle)',
                  }}
                >
                  {formatMinutes(t)}
                </text>
              </g>
            );
          })}

          {/* Quantile Box-and-Whisker Tracks */}
          {tracks.map((tr) => {
            const hasSample =
              tr.q.sample_size > 0 &&
              tr.q.p25 !== null &&
              tr.q.p50 !== null &&
              tr.q.p75 !== null &&
              tr.q.p90 !== null;

            const xp25 = mapX(tr.q.p25);
            const xp50 = mapX(tr.q.p50);
            const xp75 = mapX(tr.q.p75);
            const xp90 = mapX(tr.q.p90);
            const boxTop = tr.y - 11;
            const boxBot = tr.y + 11;
            const boxW = Math.max(3, xp75 - xp25);

            return (
              <g key={tr.code}>
                {/* Boxed note callout [1] / [2] + Stage Spec Code */}
                <rect
                  x="4"
                  y={tr.y - 15}
                  width="16"
                  height="16"
                  fill="none"
                  stroke="var(--foreground)"
                  strokeWidth="0.9"
                />
                <text
                  x="12"
                  y={tr.y - 3.5}
                  textAnchor="middle"
                  style={{
                    fontFamily: 'var(--font-ibm-plex-mono), monospace',
                    fontSize: '9.5px',
                    fontWeight: 600,
                    fill: 'var(--foreground)',
                  }}
                >
                  {tr.noteNum}
                </text>
                <text
                  x="26"
                  y={tr.y - 4}
                  style={{
                    fontFamily: 'var(--font-ibm-plex-mono), monospace',
                    fontSize: '10.5px',
                    fontWeight: 600,
                    fill: 'var(--foreground)',
                  }}
                >
                  {tr.title}
                </text>
                <text
                  x="26"
                  y={tr.y + 11}
                  style={{
                    fontFamily: 'var(--font-ibm-plex-mono), monospace',
                    fontSize: '9.5px',
                    fill: 'var(--foreground-subtle)',
                  }}
                >
                  {tr.code} · n={tr.q.sample_size}
                </text>

                {/* Base track guideline */}
                <line
                  x1={x0}
                  y1={tr.y}
                  x2={x1}
                  y2={tr.y}
                  stroke="var(--border)"
                  strokeWidth="0.7"
                />

                {hasSample ? (
                  <>
                    {/* 0.55px extension lines (3px off feature, 5px overshoot) */}
                    <line
                      x1={xp25}
                      y1={boxBot + 3}
                      x2={xp25}
                      y2={boxBot + 15}
                      stroke="var(--foreground-muted)"
                      strokeWidth="0.55"
                    />
                    <line
                      x1={xp90}
                      y1={boxTop - 15}
                      x2={xp90}
                      y2={boxBot + 15}
                      stroke="var(--foreground-muted)"
                      strokeWidth="0.55"
                    />

                    {/* 0.7px dimension whisker line from p25 to p90 */}
                    <line
                      x1={x0}
                      y1={tr.y}
                      x2={xp25}
                      y2={tr.y}
                      stroke="var(--foreground-subtle)"
                      strokeWidth="0.7"
                      strokeDasharray="2 2"
                    />
                    <line
                      x1={xp75}
                      y1={tr.y}
                      x2={xp90}
                      y2={tr.y}
                      stroke="var(--foreground)"
                      strokeWidth="0.85"
                      markerEnd={xp90 - xp75 > 12 ? 'url(#tr-dim-arrow-r)' : undefined}
                    />
                    {/* P90 terminal cap */}
                    <line
                      x1={xp90}
                      y1={tr.y - 6}
                      x2={xp90}
                      y2={tr.y + 6}
                      stroke="var(--foreground)"
                      strokeWidth="1.2"
                    />

                    {/* Hatched IQR Box [p25, p75] — no CSS fill class so url(#hatch) renders */}
                    <rect
                      x={xp25}
                      y={boxTop}
                      width={boxW}
                      height={22}
                      fill={`url(#${tr.hatchId})`}
                      stroke={tr.stroke}
                      strokeWidth="1.35"
                    />

                    {/* Median (p50) heavy datum bar + knockout label */}
                    <line
                      x1={xp50}
                      y1={boxTop - 4}
                      x2={xp50}
                      y2={boxBot + 4}
                      stroke="var(--foreground)"
                      strokeWidth="2.2"
                    />
                    <circle cx={xp50} cy={boxTop - 4} r="2.3" fill="var(--foreground)" />

                    <text
                      x={Math.min(x1 - 28, Math.max(x0 + 24, xp50))}
                      y={boxTop - 8}
                      textAnchor="middle"
                      style={{
                        fontFamily: 'var(--font-ibm-plex-mono), monospace',
                        fontSize: '10px',
                        fontWeight: 600,
                        fill: 'var(--foreground)',
                        paintOrder: 'stroke',
                        stroke: 'var(--surface)',
                        strokeWidth: '3.5px',
                      }}
                    >
                      p50 {formatMinutes(tr.q.p50)}
                    </text>

                    {xp90 - xp50 >= 44 && (
                      <text
                        x={Math.min(x1 - 18, xp90)}
                        y={boxTop - 8}
                        textAnchor="middle"
                        style={{
                          fontFamily: 'var(--font-ibm-plex-mono), monospace',
                          fontSize: '9.5px',
                          fill: 'var(--foreground-muted)',
                          paintOrder: 'stroke',
                          stroke: 'var(--surface)',
                          strokeWidth: '3px',
                        }}
                      >
                        p90 {formatMinutes(tr.q.p90)}
                      </text>
                    )}
                  </>
                ) : (
                  <text
                    x={x0 + 10}
                    y={tr.y + 3.5}
                    style={{
                      fontFamily: 'var(--font-ibm-plex-mono), monospace',
                      fontSize: '10px',
                      fill: 'var(--foreground-subtle)',
                    }}
                  >
                    [AWAITING MULTI-ORIGIN SAMPLE IN WINDOW · n=0]
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Specification Table — human-first in Plain lens, quantile codes in Math lens */}
      <div className="mt-2 overflow-x-auto border-t border-[var(--border-strong)]/60 pt-3">
        <table className="w-full min-w-[440px] text-left">
          <thead>
            <tr className="font-data text-[10px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
              {isMath && <th className="pb-1.5 font-semibold">Code</th>}
              <th className="pb-1.5 font-semibold">Milestone</th>
              <th className="pb-1.5 text-right font-semibold">{isMath ? 'Sample' : 'Stories'}</th>
              <th className="pb-1.5 text-right font-semibold">{isMath ? 'P25' : 'Fastest 25%'}</th>
              <th className="pb-1.5 text-right font-semibold text-[var(--foreground)]">
                {isMath ? 'P50 · Median' : 'Typical wait'}
              </th>
              <th className="pb-1.5 text-right font-semibold">{isMath ? 'P75' : 'Slower 25%'}</th>
              <th className="pb-1.5 text-right font-semibold">{isMath ? 'P90' : 'Slowest 10%'}</th>
            </tr>
          </thead>
          <tbody className="font-data divide-y divide-[var(--border)] text-[11.5px] tabular-nums">
            <tr>
              {isMath && <td className="py-1.5 font-semibold text-[var(--signal-amber)]">T_CONF</td>}
              <td className="py-1.5 font-medium text-[var(--foreground-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  {!isMath && (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full bg-[var(--signal-amber)]"
                      aria-hidden="true"
                    />
                  )}
                  <span>Confirm (2nd desk)</span>
                </span>
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-subtle)]">
                {confirm.sample_size.toLocaleString()}
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-muted)]">
                {formatMinutes(confirm.p25)}
              </td>
              <td className="py-1.5 text-right font-semibold text-[var(--foreground)]">
                {formatMinutes(confirm.p50)}
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-muted)]">
                {formatMinutes(confirm.p75)}
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-muted)]">
                {formatMinutes(confirm.p90)}
              </td>
            </tr>
            <tr>
              {isMath && <td className="py-1.5 font-semibold text-[var(--verified-teal)]">T_CORR</td>}
              <td className="py-1.5 font-medium text-[var(--foreground-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  {!isMath && (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full bg-[var(--verified-teal)]"
                      aria-hidden="true"
                    />
                  )}
                  <span>Corroborate (3rd desk)</span>
                </span>
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-subtle)]">
                {corroborate.sample_size.toLocaleString()}
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-muted)]">
                {formatMinutes(corroborate.p25)}
              </td>
              <td className="py-1.5 text-right font-semibold text-[var(--foreground)]">
                {formatMinutes(corroborate.p50)}
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-muted)]">
                {formatMinutes(corroborate.p75)}
              </td>
              <td className="py-1.5 text-right text-[var(--foreground-muted)]">
                {formatMinutes(corroborate.p90)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ============================================================================
// Sub-Instrument 3: High-Contrast Inverted Ink Monolith
// ============================================================================

function InvertedInkMonolith({ funnel }: { funnel: TrackRecordFunnel }) {
  const wireCollapsePct = clampPct(funnel.wire_reprint_share_pct);
  const originalSharePct = Math.max(0, 100 - wireCollapsePct);
  const stabilityPct = clampPct(funnel.post_corroboration_stability_pct);
  const primaryPct = clampPct(funnel.primary_backed_pct);

  return (
    <aside
      aria-label="Corpus integrity signals"
      className="flex h-full flex-col justify-between rounded-[var(--radius-card)] border border-black/15 bg-[#0d0e10] p-6 text-[#f4f5f7] dark:border-white/15 dark:bg-[#141619] sm:p-7"
    >
      <div>
        <div className="flex items-baseline justify-between gap-3 border-b border-white/14 pb-4">
          <h2 className="text-display-md font-display text-[#f4f5f7]">
            Corpus Integrity Monolith
          </h2>
          <span className="font-data shrink-0 text-[10.5px] uppercase tracking-[0.08em] text-[#f4f5f7]/55">
            DEDUP &amp; STABILITY
          </span>
        </div>

        {/* Metric 1: Wire Reprint Collapse % */}
        <div className="py-5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-data text-[11px] font-semibold uppercase tracking-[0.07em] text-[#f4f5f7]/72">
              Wire Reprint Collapse
            </span>
            <span className="font-data text-[11px] tabular-nums text-[#f4f5f7]/55">
              {originalSharePct.toFixed(1)}% original reporting
            </span>
          </div>
          <div className="font-display mt-1.5 text-[48px] leading-none tabular-nums text-[#f4f5f7] sm:text-[56px]">
            {formatPct(funnel.wire_reprint_share_pct)}
          </div>
          <div
            className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-white/10"
            aria-hidden="true"
          >
            <span
              style={{ width: `${wireCollapsePct}%` }}
              className="h-full bg-[#f4f5f7] transition-[width] duration-300 ease-[var(--ease-out)]"
            />
          </div>
          <p className="mt-2.5 text-[13px] leading-relaxed text-[#f4f5f7]/70">
            Clustered articles identified as syndicated wire copies (AP, Reuters, AFP, NAN) and
            collapsed into a single upstream origin before counting corroboration.
          </p>
        </div>

        {/* Metric 2: Post-Corroboration Stability % */}
        <div className="border-t border-white/12 py-5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-data text-[11px] font-semibold uppercase tracking-[0.07em] text-[#8fc3ee]">
              Post-Corroboration Stability
            </span>
            <span className="font-data text-[11px] tabular-nums text-[#f4f5f7]/55">
              0 retractions · K &lt; 0.35
            </span>
          </div>
          <div className="font-display mt-1.5 text-[42px] leading-none tabular-nums text-[#8fc3ee] sm:text-[46px]">
            {formatPct(funnel.post_corroboration_stability_pct)}
          </div>
          <div
            className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-white/10"
            aria-hidden="true"
          >
            <span
              style={{ width: `${stabilityPct}%` }}
              className="h-full bg-[#6aa8df] transition-[width] duration-300 ease-[var(--ease-out)]"
            />
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-[#f4f5f7]/70">
            Share of stories reaching 3+ independent desks that hold steady without subsequent
            retraction or severe inter-desk contradiction.
          </p>
        </div>

        {/* Metric 3: Primary-Backed % */}
        <div className="border-t border-white/12 pt-5">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-data text-[11px] font-semibold uppercase tracking-[0.07em] text-[#e3a650]">
              Primary-Backed Clusters
            </span>
            <span className="font-data text-[11px] tabular-nums text-[#f4f5f7]/65">
              {funnel.primary_backed_count.toLocaleString()}{' '}
              {funnel.primary_backed_count === 1 ? 'story' : 'stories'}
            </span>
          </div>
          <div className="font-display mt-1.5 text-[42px] leading-none tabular-nums text-[#e3a650] sm:text-[46px]">
            {formatPct(funnel.primary_backed_pct)}
          </div>
          <div
            className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-white/10"
            aria-hidden="true"
          >
            <span
              style={{ width: `${primaryPct}%` }}
              className="h-full bg-[#e3a650] transition-[width] duration-300 ease-[var(--ease-out)]"
            />
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-[#f4f5f7]/70">
            Stories anchored directly by an on-record primary institution — central banks, courts,
            statutory regulators, or multilateral releases.
          </p>
        </div>
      </div>

      {/* Monolith Footer Ledger */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/14 pt-4 font-data text-[11px] tabular-nums text-[#f4f5f7]/72">
        <span>
          Disputed stories:{' '}
          <strong className="font-semibold text-[#f4f5f7]">
            {funnel.disputed_stories_count.toLocaleString()}
          </strong>
        </span>
        <Link
          href="/corrections"
          className="group inline-flex items-center gap-1.5 text-[#f4f5f7]/85 underline decoration-white/30 underline-offset-4 transition-colors duration-150 hover:text-white"
        >
          <span>
            Corrections logged: {funnel.corrections_logged_count.toLocaleString()}
          </span>
          <ArrowRight size={11} className="nudge-arrow" />
        </Link>
      </div>
    </aside>
  );
}

// ============================================================================
// Sub-Instrument 4: Recent Corroboration Promotions Strip
// ============================================================================

function RecentPromotionsStrip({
  transitions,
  showAll,
  onToggleShowAll,
}: {
  transitions: TrackRecordTransition[];
  showAll: boolean;
  onToggleShowAll: () => void;
}) {
  const { isMath } = useEvidenceLens();
  const visible = showAll ? transitions : transitions.slice(0, 6);

  return (
    <section
      aria-labelledby="recent-promotions-heading"
      className="border-t-2 border-[var(--foreground)] pt-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2
            id="recent-promotions-heading"
            className="text-display-md font-display text-[var(--foreground)]"
          >
            Recent Corroboration Promotions
          </h2>
          <p className="text-body-sm mt-1 text-[var(--foreground-muted)]">
            Live lifecycle transitions logged as independent reporting desks confirm, corroborate,
            or contest developing stories.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="font-data inline-flex items-center gap-2 text-[11px] text-[var(--foreground-muted)]">
            <span
              className="live-dot"
              style={{ background: 'var(--verified-teal)' }}
              aria-hidden="true"
            />
            {transitions.length} logged in window
          </span>
          <EvidenceLensToggle size="xs" />
          {transitions.length > 6 && (
            <button
              type="button"
              onClick={onToggleShowAll}
              className="font-data cursor-pointer rounded-full border border-[var(--border-strong)] px-3 py-1 text-[11px] font-medium text-[var(--foreground)] transition-[border-color,background-color,color] duration-150 ease-[var(--ease-out)] hover:border-[var(--foreground)]"
            >
              {showAll ? 'Show latest 6' : `Show all ${transitions.length}`}
            </button>
          )}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="mt-4 border-y border-[var(--border)] bg-[var(--surface)]/50 px-5 py-6 text-[13.5px] text-[var(--foreground-muted)]">
          No status transitions were logged inside this window and regional slice yet. Promotions
          appear automatically as clusters cross 2+ confirmed and 3+ corroborated independent desks.
        </div>
      ) : (
        <ul className="mt-5 grid grid-cols-1 gap-px border border-[var(--border)] bg-[var(--border)] md:grid-cols-2 lg:grid-cols-3">
          {visible.map((ev) => {
            const { fromLabel, toLabel, accentColor } = resolveTransitionAppearance(ev);
            const hasConflict = ev.conflict_k >= 0.05 || ev.event_type === 'dispute_detected';
            const confirmedPct = Math.round(Math.max(0, Math.min(1, ev.belief)) * 100);

            return (
              <li
                key={ev.id}
                className="group flex flex-col justify-between bg-[var(--background)] p-4 transition-colors duration-150 ease-[var(--ease-out)] hover:bg-[var(--surface-elevated)]"
              >
                <div>
                  {/* Trigger Desk + Deterministic UTC Stamp */}
                  <div className="flex items-center gap-2">
                    <SourceLogo
                      domain={ev.trigger_domain}
                      name={ev.trigger_outlet}
                      size="xs"
                      decorative
                    />
                    <span className="font-data truncate text-[11px] font-medium text-[var(--foreground-muted)]">
                      {ev.trigger_outlet || ev.trigger_domain || 'Independent Desk'}
                    </span>
                    <time
                      dateTime={ev.created_at}
                      className="font-data ml-auto shrink-0 text-[10.5px] tabular-nums text-[var(--foreground-subtle)]"
                    >
                      {formatUtcTimestamp(ev.created_at)}
                    </time>
                  </div>

                  {/* Status Transition Arrow */}
                  <div className="font-data mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                    {fromLabel && (
                      <>
                        <span className="text-[var(--foreground-subtle)]">{fromLabel}</span>
                        <ArrowRight
                          size={11}
                          className="text-[var(--foreground-subtle)]"
                        />
                      </>
                    )}
                    <span style={{ color: accentColor }}>{toLabel}</span>
                  </div>

                  {/* Story Link */}
                  <div className="mt-2">
                    <Link
                      href={`/story/${encodeURIComponent(ev.story_slug)}`}
                      className="headline-link line-clamp-2 text-[14.5px] font-medium leading-snug text-[var(--foreground)]"
                    >
                      {ev.story_title}
                    </Link>
                  </div>
                </div>

                {/* Agreement & Conflict Badges */}
                <div className="font-data mt-3.5 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)]/70 pt-2.5 text-[10.5px] tabular-nums">
                  <span className="rounded-[4px] bg-[var(--surface)] px-1.5 py-0.5 text-[var(--foreground-muted)]">
                    {ev.independent_count} {ev.independent_count === 1 ? 'desk' : 'desks'}
                    {ev.original_reporting_count > 0
                      ? ` · ${ev.original_reporting_count} orig`
                      : ''}
                  </span>

                  <span
                    className="rounded-[4px] px-1.5 py-0.5 font-medium"
                    style={{
                      backgroundColor:
                        'color-mix(in srgb, var(--verified-teal) 13%, transparent)',
                      color: 'var(--verified-teal)',
                    }}
                    title={
                      isMath
                        ? 'Subjective Logic belief mass (b)'
                        : `${confirmedPct}% confirmed across independent newsrooms`
                    }
                  >
                    {isMath ? `b ${ev.belief.toFixed(2)}` : `${confirmedPct}% confirmed`}
                  </span>

                  <span
                    className="rounded-[4px] px-1.5 py-0.5 font-medium"
                    style={
                      hasConflict
                        ? {
                            backgroundColor:
                              'color-mix(in srgb, var(--wire-red) 14%, transparent)',
                            color: 'var(--wire-red)',
                          }
                        : {
                            backgroundColor: 'var(--surface)',
                            color: 'var(--foreground-subtle)',
                          }
                    }
                    title={
                      isMath
                        ? 'Dempster inter-desk conflict mass (K)'
                        : hasConflict
                          ? 'Independent desks reported conflicting details'
                          : 'No conflicting reports between desks'
                    }
                  >
                    {isMath
                      ? `K ${ev.conflict_k.toFixed(2)}${hasConflict ? ' · conflict' : ''}`
                      : hasConflict
                        ? 'Disputed'
                        : 'Aligned'}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ============================================================================
// Sub-Instrument 5: Wilson 95% CI + Empirical-Bayes Horizontal Bar
// ============================================================================

function EbWilsonBar({
  publisher,
  corpusPriorPct,
}: {
  publisher: PublisherTrackRecord;
  corpusPriorPct: number;
}) {
  const eb = clampPct(publisher.eb_confirmation_rate);
  const hasCi =
    publisher.broken_first_total > 0 &&
    publisher.wilson_ci_low !== null &&
    publisher.wilson_ci_high !== null;
  const ciLow = hasCi ? clampPct(publisher.wilson_ci_low) : eb;
  const ciHigh = hasCi ? Math.max(ciLow, clampPct(publisher.wilson_ci_high)) : eb;
  const prior = clampPct(corpusPriorPct);

  const barTone = publisher.low_sample
    ? 'var(--foreground-subtle)'
    : 'var(--verified-teal)';

  return (
    <div className="min-w-[185px]">
      <div className="font-data flex items-baseline justify-between gap-2 text-[12px] tabular-nums">
        <span className="font-semibold text-[var(--foreground)]">
          {formatPct(publisher.eb_confirmation_rate)}{' '}
          <span className="text-[10px] font-normal text-[var(--foreground-subtle)]">EB</span>
        </span>
        <span className="text-[10.5px] text-[var(--foreground-muted)]">
          {!publisher.low_sample && publisher.break_first_confirmation_rate !== null
            ? `${publisher.break_first_confirmation_rate.toFixed(1)}% raw`
            : `${publisher.broken_first_confirmed}/${publisher.broken_first_total} confirmed`}
        </span>
      </div>

      {/* Horizontal 0..100% Wilson 95% Confidence Interval + EB shrinkage pin */}
      <div
        className="relative mt-1.5 h-2.5 w-full rounded-[3px] bg-[var(--surface-sunken)]"
        role="img"
        aria-label={`Empirical-Bayes confirmation rate ${eb.toFixed(1)}%, Wilson 95% confidence interval ${ciLow.toFixed(1)}% to ${ciHigh.toFixed(1)}%.`}
      >
        {/* Corpus baseline prior hairline */}
        <span
          className="absolute bottom-0 top-0 w-px bg-[var(--foreground-subtle)]/55"
          style={{ left: `${prior}%` }}
          title={`Corpus prior p₀ = ${prior.toFixed(1)}%`}
        />

        {/* Wilson 95% CI span */}
        {hasCi && (
          <span
            className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-[2px]"
            style={{
              left: `${ciLow}%`,
              width: `${Math.max(1.2, ciHigh - ciLow)}%`,
              backgroundColor: `color-mix(in srgb, ${barTone} 30%, transparent)`,
              borderLeft: `1.5px solid ${barTone}`,
              borderRight: `1.5px solid ${barTone}`,
            }}
          />
        )}

        {/* Empirical-Bayes point estimate pin */}
        <span
          className="absolute -bottom-[1px] -top-[1px] w-[2.5px] -translate-x-1/2 rounded-[1px]"
          style={{
            left: `${eb}%`,
            backgroundColor: publisher.low_sample
              ? 'var(--signal-amber)'
              : 'var(--foreground)',
          }}
        />
      </div>

      <div className="font-data mt-1 flex items-center justify-between text-[10px] tabular-nums text-[var(--foreground-subtle)]">
        <span>
          {hasCi
            ? `95% CI [${ciLow.toFixed(0)}%, ${ciHigh.toFixed(0)}%]`
            : 'n=0 · corpus prior'}
        </span>
        <span>τ=15</span>
      </div>
    </div>
  );
}

// ============================================================================
// Main Client Component: TrackRecordBoard
// ============================================================================

export interface TrackRecordBoardProps {
  initialRecord: TrackRecordResponse | null;
}

export default function TrackRecordBoard({ initialRecord }: TrackRecordBoardProps) {
  const [windowDays, setWindowDays] = React.useState<WindowDays>(30);
  const [region, setRegion] = React.useState<RegionSlug>('global');
  const [sortBy, setSortBy] = React.useState<SortColumn>('eb_rate');
  const [sortDir, setSortDir] = React.useState<SortDirection>('desc');
  const [includeLowSample, setIncludeLowSample] = React.useState(false);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [showAllTransitions, setShowAllTransitions] = React.useState(false);

  const windowTrackRef = React.useRef<HTMLDivElement | null>(null);
  const minSample = initialRecord?.min_sample ?? 5;

  const isDefaultSlice = windowDays === 30 && region === 'global';

  const {
    data: record,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useQuery<TrackRecordResponse>({
    queryKey: ['track-record', windowDays, region, minSample],
    queryFn: async () => {
      const res = await fetchTrackRecord(windowDays, region, minSample);
      if (!res) {
        throw new Error('Public track record snapshot is temporarily unreachable.');
      }
      return res;
    },
    initialData: isDefaultSlice && initialRecord ? initialRecord : undefined,
    placeholderData: (previousData) => previousData,
    staleTime: 60 * 1000,
  });

  const activeRegionLabel =
    REGION_OPTIONS.find((r) => r.slug === region)?.label ?? formatRegionLabel(region);

  const handleSort = (col: SortColumn) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      // Alphabetical defaults ascending; quantitative columns default descending
      // (for lead_time, larger lead = earlier head start; user can flip asc/desc).
      setSortDir(col === 'name' ? 'asc' : 'desc');
    }
  };

  // Compute corpus baseline confirmation prior p0 from all break-first counts
  const corpusPriorPct = React.useMemo(() => {
    if (!record) return 50;
    const sumBroken = record.publishers.reduce((acc, p) => acc + p.broken_first_total, 0);
    const sumConfirmed = record.publishers.reduce((acc, p) => acc + p.broken_first_confirmed, 0);
    if (sumBroken > 0) return (sumConfirmed / sumBroken) * 100;
    return record.funnel.confirmed_conversion_pct || 50;
  }, [record]);

  const { qualifiedCount, lowSampleCount, sortedPublishers } = React.useMemo(() => {
    const all = record?.publishers ?? [];
    let qual = 0;
    let low = 0;
    for (const p of all) {
      if (p.low_sample) low += 1;
      else qual += 1;
    }

    const qNorm = searchQuery.trim().toLowerCase();
    const filtered = all.filter((p) => {
      if (!includeLowSample && p.low_sample) return false;
      if (!qNorm) return true;
      return (
        p.name.toLowerCase().includes(qNorm) ||
        p.publisher_domain.toLowerCase().includes(qNorm) ||
        (p.region || '').toLowerCase().includes(qNorm) ||
        (p.source_role || '').toLowerCase().includes(qNorm)
      );
    });

    const mult = sortDir === 'desc' ? -1 : 1;
    const sorted = [...filtered].sort((a, b) => {
      // Epistemic sample-size guard: low-sample rows never outrank qualified desks
      // on rate-based leaderboard sorts even when opted in.
      if (sortBy === 'eb_rate' && a.low_sample !== b.low_sample) {
        return a.low_sample ? 1 : -1;
      }

      if (sortBy === 'name') {
        return mult * a.name.localeCompare(b.name);
      }
      if (sortBy === 'broken_first') {
        const diff = a.broken_first_total - b.broken_first_total;
        if (diff !== 0) return mult * diff;
      }
      if (sortBy === 'eb_rate') {
        const diff = a.eb_confirmation_rate - b.eb_confirmation_rate;
        if (diff !== 0) return mult * diff;
      }
      if (sortBy === 'lead_time') {
        // Always place null lead times at the bottom regardless of asc/desc
        if (a.median_lead_minutes === null && b.median_lead_minutes !== null) return 1;
        if (a.median_lead_minutes !== null && b.median_lead_minutes === null) return -1;
        const diff = (a.median_lead_minutes ?? 0) - (b.median_lead_minutes ?? 0);
        if (diff !== 0) return mult * diff;
      }
      if (sortBy === 'originality') {
        const diff = a.original_reporting_rate - b.original_reporting_rate;
        if (diff !== 0) return mult * diff;
      }
      if (sortBy === 'corrections') {
        const aTotal = a.correction_count + a.retraction_count;
        const bTotal = b.correction_count + b.retraction_count;
        const diff = aTotal - bTotal;
        if (diff !== 0) return mult * diff;
      }

      // Deterministic tie-breakers
      if (b.eb_confirmation_rate !== a.eb_confirmation_rate) {
        return b.eb_confirmation_rate - a.eb_confirmation_rate;
      }
      if (b.broken_first_total !== a.broken_first_total) {
        return b.broken_first_total - a.broken_first_total;
      }
      return a.publisher_domain.localeCompare(b.publisher_domain);
    });

    return {
      qualifiedCount: qual,
      lowSampleCount: low,
      sortedPublishers: sorted,
    };
  }, [record, includeLowSample, searchQuery, sortBy, sortDir]);

  const markdownHref = `/track-record.md?days=${windowDays}`;

  return (
    <div className="mt-8 space-y-12">
      {/* Window & Region Telemetry Switcher */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            {/* Segmented Window Control with Liquid Glass Lens */}
            <div
              ref={windowTrackRef}
              role="group"
              aria-label="Rolling evaluation window"
              className="glass-track inline-flex items-center rounded-full p-1"
            >
              <GlassSlidingLens
                containerRef={windowTrackRef}
                activeKey={windowDays}
                variant="pill"
              />
              {WINDOW_OPTIONS.map((opt) => {
                const active = windowDays === opt.days;
                return (
                  <button
                    key={opt.days}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setWindowDays(opt.days)}
                    className={`font-data relative z-10 cursor-pointer rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition-colors duration-150 ease-[var(--ease-out)] ${
                      active
                        ? 'text-[var(--inverse-foreground)]'
                        : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Regional Filter Bar */}
            <div
              role="group"
              aria-label="Regional corpus slice"
              className="flex flex-wrap items-center gap-1.5"
            >
              {REGION_OPTIONS.map((reg) => {
                const active = region === reg.slug;
                return (
                  <button
                    key={reg.slug}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setRegion(reg.slug)}
                    className={`font-data shrink-0 cursor-pointer rounded-full border px-3 py-1.5 text-[11.5px] transition-[background-color,border-color,color] duration-150 ease-[var(--ease-out)] ${
                      active
                        ? 'border-[var(--foreground)] bg-[var(--inverse)] font-semibold text-[var(--inverse-foreground)]'
                        : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {reg.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Snapshot Provenance & Live Markdown Feed */}
          <div className="font-data flex flex-wrap items-center gap-3 text-[11px] text-[var(--foreground-subtle)]">
            {record?.generated_at && (
              <span>Snapshot {formatUtcTimestamp(record.generated_at)}</span>
            )}
            {record?.methodology_version && (
              <span className="rounded-[4px] border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[var(--foreground-muted)]">
                {record.methodology_version}
              </span>
            )}
            <a
              href={markdownHref}
              className="text-[var(--foreground)] underline decoration-[var(--border-strong)] underline-offset-4 transition-colors duration-150 hover:decoration-[var(--foreground)]"
            >
              Export {windowDays}d .md
            </a>
          </div>
        </div>

        {/* Non-blocking 1px activity hairline */}
        {isFetching ? (
          <div
            className="progress-hairline"
            role="status"
            aria-label="Refreshing public track record"
          />
        ) : (
          <div className="h-px bg-[var(--border)]" aria-hidden="true" />
        )}
      </div>

      {/* Loading / Offline Fallback when initial ISR had no backend snapshot */}
      {!record ? (
        isLoading ? (
          <div
            className="grid gap-8 lg:grid-cols-12"
            aria-busy="true"
            aria-label="Loading public track record"
          >
            <div className="space-y-6 lg:col-span-7">
              <div className="skeleton h-[310px] w-full rounded-[4px]" />
              <div className="skeleton h-[240px] w-full rounded-[4px]" />
            </div>
            <div className="lg:col-span-5">
              <div className="skeleton h-full min-h-[420px] w-full rounded-[var(--radius-card)]" />
            </div>
          </div>
        ) : (
          <section
            aria-live="polite"
            className="border-t-2 border-[var(--foreground)] bg-[var(--surface-elevated)] p-6 sm:p-8"
          >
            <h2 className="text-display-md font-display text-[var(--foreground)]">
              Rolling telemetry snapshot temporarily unavailable
            </h2>
            <p className="text-body-md measure mt-2 text-[var(--foreground-muted)]">
              {isError
                ? 'The Wire Room API could not be reached for this rolling window. Static pages degrade cleanly without halting rendering; retry once the ingestion backend responds.'
                : 'No clustered stories are available in this rolling window yet.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  void refetch();
                }}
                className="pill pill-solid cursor-pointer"
              >
                Retry snapshot
              </button>
              <Link href="/sources" className="pill pill-outline">
                Inspect source registry
              </Link>
              <Link href="/methodology" className="pill pill-outline">
                Read methodology
              </Link>
            </div>
          </section>
        )
      ) : (
        <>
          {/* ================================================================
              1. Asymmetric Stageshow Bento Overview (3 Contrasting Materials)
                 - Left Top (7 cols): Open-paper SVG Corroboration Funnel
                 - Left Bottom (7 cols): Sunken-vellum Dimensional Quantile Ruler
                 - Right Full-Height (5 cols): Inverted Dark-Ink Metric Monolith
              ================================================================ */}
          <section aria-label="Corroboration overview">
            <div className="grid gap-8 lg:grid-cols-12 lg:items-stretch">
              <div className="flex flex-col justify-between gap-7 lg:col-span-7">
                <CorroborationFunnelStage
                  funnel={record.funnel}
                  windowDays={record.window_days}
                  regionLabel={activeRegionLabel}
                />
                <LatencyQuantileRuler
                  confirm={record.latency.confirm_minutes}
                  corroborate={record.latency.corroborate_minutes}
                />
              </div>

              <div className="lg:col-span-5">
                <InvertedInkMonolith funnel={record.funnel} />
              </div>
            </div>
          </section>

          {/* ================================================================
              2. Live Lifecycle Transitions Strip
              ================================================================ */}
          <RecentPromotionsStrip
            transitions={record.recent_transitions}
            showAll={showAllTransitions}
            onToggleShowAll={() => setShowAllTransitions((prev) => !prev)}
          />

          {/* ================================================================
              3. Sortable Publisher Break-First Confirmation Ledger
              ================================================================ */}
          <section
            id="publisher-ledger"
            aria-labelledby="publisher-ledger-heading"
            className="scroll-mt-[calc(var(--header-h)+2rem)] border-t-2 border-[var(--foreground)] pt-7"
          >
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <h2
                  id="publisher-ledger-heading"
                  className="text-display-lg font-display text-[var(--foreground)]"
                >
                  Publisher Break-First Confirmation Ledger
                </h2>
                <p className="text-body-md measure mt-2 text-[var(--foreground-muted)]">
                  Grouped strictly by registrable publisher domain so multi-feed newsrooms count
                  once. Break-first credit goes solely to the earliest non-syndicated original
                  report in each cluster.
                </p>
              </div>

              <div className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                Corpus baseline prior p₀ = {corpusPriorPct.toFixed(1)}% · min sample n ≥{' '}
                {record.min_sample}
              </div>
            </div>

            {/* Explicit Epistemic Disclaimer Band */}
            <div
              role="note"
              aria-label="Epistemic interpretation disclaimer"
              className="mt-5 border-l-2 border-[var(--signal-amber)] bg-[var(--surface)]/75 px-4 py-3.5 text-[13px] leading-relaxed text-[var(--foreground-muted)] dark:bg-[var(--surface)] sm:px-5"
            >
              <p className="text-[var(--foreground)]">
                <strong className="font-semibold">
                  Subsequent desk pickup, not absolute truth:
                </strong>{' '}
                {record.disclaimer}
              </p>
            </div>

            {/* Filter & Strict Epistemic Sample-Size Guard Bar */}
            <div className="mt-6 flex flex-col gap-3 border-b border-[var(--border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter publisher, domain, or region…"
                  aria-label="Filter publishers by name, domain, or region"
                  className="w-full max-w-xs rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-1.5 text-[13px] text-[var(--foreground)] transition-colors duration-150 focus:border-[var(--foreground)] focus:outline-none"
                />

                {/* Strict Epistemic Sample-Size Opt-In Toggle */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeLowSample}
                  onClick={() => setIncludeLowSample((prev) => !prev)}
                  className={`font-data inline-flex cursor-pointer items-center gap-2 rounded-full border px-3.5 py-1.5 text-[11.5px] transition-[background-color,border-color,color] duration-150 ease-[var(--ease-out)] ${
                    includeLowSample
                      ? 'border-[var(--signal-amber)] bg-[color-mix(in_srgb,var(--signal-amber)_14%,var(--surface-elevated))] font-semibold text-[var(--foreground)]'
                      : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--foreground-muted)] hover:border-[var(--foreground)] hover:text-[var(--foreground)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-block h-2 w-2 rounded-full transition-colors duration-150 ${
                      includeLowSample
                        ? 'bg-[var(--signal-amber)]'
                        : 'bg-[var(--border-strong)]'
                    }`}
                  />
                  <span>Include low-sample desks</span>
                  <span className="rounded-full bg-[var(--surface)] px-1.5 py-0.5 text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                    n&lt;{record.min_sample} · {lowSampleCount}
                  </span>
                </button>
              </div>

              <div className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                Showing {sortedPublishers.length} of {record.publishers.length} desks (
                {qualifiedCount} qualified)
              </div>
            </div>

            {/* Sortable Ledger Table */}
            <div className="scroll-slim overflow-x-auto">
              <table className="w-full min-w-[860px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--foreground)] font-data text-[10.5px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                    <SortableHeader
                      label="Publisher"
                      column="name"
                      activeColumn={sortBy}
                      direction={sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Broken First (n)"
                      column="broken_first"
                      activeColumn={sortBy}
                      direction={sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Empirical-Bayes Rate & 95% CI"
                      column="eb_rate"
                      activeColumn={sortBy}
                      direction={sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Median Lead"
                      column="lead_time"
                      activeColumn={sortBy}
                      direction={sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Originality"
                      column="originality"
                      activeColumn={sortBy}
                      direction={sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Corrections"
                      column="corrections"
                      activeColumn={sortBy}
                      direction={sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                  </tr>
                </thead>

                <tbody className="divide-y divide-[var(--border)]">
                  {sortedPublishers.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 text-center text-[13.5px] text-[var(--foreground-muted)]"
                      >
                        {!includeLowSample && lowSampleCount > 0 && !searchQuery.trim() ? (
                          <div className="mx-auto max-w-md space-y-3">
                            <p>
                              No desks reached the <code className="font-data">n ≥ {record.min_sample}</code>{' '}
                              break-first sample floor in this {record.window_days}-day{' '}
                              {activeRegionLabel.toLowerCase()} slice ({lowSampleCount} low-sample
                              desks guarded from gaming rank #1).
                            </p>
                            <button
                              type="button"
                              onClick={() => setIncludeLowSample(true)}
                              className="pill pill-outline cursor-pointer"
                            >
                              Include low-sample desks ({lowSampleCount})
                            </button>
                          </div>
                        ) : (
                          <span>No publishers match the current filter in this window.</span>
                        )}
                      </td>
                    </tr>
                  ) : (
                    sortedPublishers.map((pub) => {
                      const origPct = clampPct(pub.original_reporting_rate);
                      const hasCorrections =
                        pub.correction_count > 0 || pub.retraction_count > 0;

                      return (
                        <tr
                          key={pub.publisher_domain}
                          className={`group transition-colors duration-150 ease-[var(--ease-out)] hover:bg-[var(--surface-elevated)] ${
                            pub.low_sample ? 'bg-[var(--surface)]/30' : ''
                          }`}
                        >
                          {/* Column 1: Publisher Identity + Link to /sources/[domain] */}
                          <td className="py-3.5 pr-4 align-top">
                            <div className="flex items-start gap-3">
                              <SourceLogo
                                domain={pub.publisher_domain}
                                name={pub.name}
                                size="md"
                                decorative
                                className="mt-0.5"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <Link
                                    href={`/sources/${encodeURIComponent(pub.publisher_domain)}`}
                                    className="headline-link text-[14.5px] font-medium text-[var(--foreground)]"
                                  >
                                    {pub.name}
                                  </Link>
                                  {pub.low_sample && (
                                    <span
                                      className="font-data rounded-[4px] border border-[var(--signal-amber)]/45 bg-[color-mix(in_srgb,var(--signal-amber)_12%,transparent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--signal-amber)]"
                                      title={`Fewer than ${record.min_sample} stories broken first in this window; raw confirmation rate guarded and shrunk toward corpus prior.`}
                                    >
                                      low sample (n&lt;{record.min_sample})
                                    </span>
                                  )}
                                </div>
                                <div className="font-data mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[var(--foreground-subtle)]">
                                  <span>{pub.publisher_domain}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatRegionLabel(pub.region)}</span>
                                  {pub.source_role && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{formatRoleLabel(pub.source_role)}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Column 2: Broken First (n) */}
                          <td className="px-3 py-3.5 text-right align-top font-data tabular-nums">
                            <div className="text-[14px] font-semibold text-[var(--foreground)]">
                              {pub.broken_first_total.toLocaleString()}
                            </div>
                            <div className="mt-0.5 text-[10.5px] text-[var(--foreground-subtle)]">
                              {pub.broken_first_corroborated} reach 3+ ·{' '}
                              {pub.total_articles_window.toLocaleString()} arts
                            </div>
                          </td>

                          {/* Column 3: Empirical-Bayes Rate + Wilson 95% CI Bar */}
                          <td className="px-4 py-3.5 align-top">
                            <EbWilsonBar
                              publisher={pub}
                              corpusPriorPct={corpusPriorPct}
                            />
                          </td>

                          {/* Column 4: Median Lead Time */}
                          <td className="px-3 py-3.5 text-right align-top font-data tabular-nums">
                            <div className="text-[13px] font-medium text-[var(--foreground)]">
                              {formatMinutes(pub.median_lead_minutes, true)}
                            </div>
                            <div className="mt-0.5 text-[10px] text-[var(--foreground-subtle)]">
                              {pub.median_lead_minutes !== null ? 'to 2nd desk' : 'no 2+ pair'}
                            </div>
                          </td>

                          {/* Column 5: Original Reporting % */}
                          <td className="px-3 py-3.5 text-right align-top font-data tabular-nums">
                            <div className="text-[13px] font-medium text-[var(--foreground)]">
                              {formatPct(pub.original_reporting_rate)}
                            </div>
                            <div
                              className="ml-auto mt-1.5 flex h-1.5 w-14 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
                              aria-hidden="true"
                            >
                              <span
                                style={{ width: `${origPct}%` }}
                                className="h-full bg-[var(--foreground-muted)]"
                              />
                            </div>
                          </td>

                          {/* Column 6: Logged Corrections / Retractions */}
                          <td className="py-3.5 pl-3 text-right align-top font-data tabular-nums">
                            {hasCorrections ? (
                              <div className="space-y-1">
                                <div className="text-[12.5px] font-medium text-[var(--foreground)]">
                                  {pub.correction_count}{' '}
                                  {pub.correction_count === 1 ? 'corr.' : 'corrs.'}
                                </div>
                                {pub.retraction_count > 0 && (
                                  <span className="inline-block rounded-[4px] bg-[color-mix(in_srgb,var(--wire-red)_14%,transparent)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--wire-red)]">
                                    {pub.retraction_count}{' '}
                                    {pub.retraction_count === 1 ? 'retraction' : 'retractions'}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-[12.5px] text-[var(--foreground-subtle)]">
                                0
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

// ============================================================================
// Accessible Sortable Table Column Header
// ============================================================================

function SortableHeader({
  label,
  column,
  activeColumn,
  direction,
  onSort,
  align = 'left',
}: {
  label: string;
  column: SortColumn;
  activeColumn: SortColumn;
  direction: SortDirection;
  onSort: (col: SortColumn) => void;
  align?: 'left' | 'right';
}) {
  const isActive = activeColumn === column;
  const ariaSort = isActive
    ? direction === 'asc'
      ? 'ascending'
      : 'descending'
    : 'none';

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`py-3 ${
        align === 'right' ? 'px-3 text-right last:pl-3 last:pr-0' : 'pr-4 first:pl-0 px-4'
      }`}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={`inline-flex cursor-pointer items-center gap-1 font-semibold uppercase tracking-[0.07em] transition-colors duration-150 hover:text-[var(--foreground)] ${
          isActive ? 'text-[var(--foreground)]' : 'text-[var(--foreground-subtle)]'
        } ${align === 'right' ? 'ml-auto flex-row-reverse' : ''}`}
      >
        <span>{label}</span>
        <span aria-hidden="true" className="text-[10px] leading-none">
          {isActive ? (direction === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}
