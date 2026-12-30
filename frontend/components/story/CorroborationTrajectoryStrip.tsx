"use client";

import { useMemo } from 'react';

import SourceLogo from '@/components/SourceLogo';
import type {
  StoryStatusEventItem,
  StoryStatusEventType,
  StoryTrajectory,
} from '@/lib/types';

/**
 * CorroborationTrajectoryStrip — horizontal milestone progression rail.
 *
 * Driven by persisted `StoryStatusEvent` milestones (Created -> Developing ->
 * Corroborated -> Primary / Dispute / Correction), showing elapsed lag between
 * stages, `<SourceLogo size="xs" />`, UTC tooltips, and calm telemetry for
 * `time_to_confirm_minutes` and `time_to_corroborate_minutes`.
 *
 * Single-source / uncorroborated stories render calmly with a dashed pending
 * continuation rather than an empty box or alarmist chrome.
 */

export interface CorroborationTrajectoryStripProps {
  trajectory?: StoryTrajectory | null;
  status?: string;
}

function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) {
    return '';
  }
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 1) return '<1m';
  if (rounded < 60) return `${rounded}m`;
  const hours = Math.floor(rounded / 60);
  const rem = rounded % 60;
  if (hours < 24) return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

function formatDeltaBetween(prevIso?: string, currIso?: string): string {
  if (!prevIso || !currIso) return '';
  const a = new Date(prevIso).getTime();
  const b = new Date(currIso).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return '';
  const diffMin = Math.max(0, (b - a) / 60000);
  const formatted = formatDurationMinutes(diffMin);
  return formatted ? `+${formatted}` : '';
}

function formatUtcTimestamp(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

interface MilestoneStyle {
  label: string;
  tone: 'neutral' | 'amber' | 'teal' | 'red';
  shape: 'dot' | 'double' | 'triangle' | 'diamond';
}

function describeMilestone(ev: StoryStatusEventItem): MilestoneStyle {
  const type: StoryStatusEventType = (ev.event_type || '').toLowerCase();
  const count = ev.independent_count > 0 ? ` (${ev.independent_count})` : '';
  switch (type) {
    case 'created':
      return {
        label: 'Created',
        tone: 'neutral',
        shape: 'dot',
      };
    case 'developing':
      return {
        label: `Developing${count}`,
        tone: 'amber',
        shape: 'dot',
      };
    case 'corroborated':
      return {
        label: `Corroborated${count}`,
        tone: 'teal',
        shape: 'double',
      };
    case 'primary_added':
      return {
        label: 'Primary source',
        tone: 'teal',
        shape: 'diamond',
      };
    case 'dispute_detected':
      return {
        label: 'Dispute',
        tone: 'red',
        shape: 'triangle',
      };
    case 'correction':
      return {
        label: 'Correction',
        tone: 'amber',
        shape: 'diamond',
      };
    case 'merged':
      return {
        label: 'Merged',
        tone: 'neutral',
        shape: 'dot',
      };
    case 'split':
      return {
        label: 'Split',
        tone: 'neutral',
        shape: 'dot',
      };
    default:
      return {
        label: type ? type.replace(/_/g, ' ') : 'Update',
        tone: 'neutral',
        shape: 'dot',
      };
  }
}

function toneColorVar(tone: MilestoneStyle['tone']): string {
  switch (tone) {
    case 'teal':
      return 'var(--verified-teal)';
    case 'amber':
      return 'var(--signal-amber)';
    case 'red':
      return 'var(--wire-red)';
    default:
      return 'var(--foreground-muted)';
  }
}

function MilestoneGlyph({ style }: { style: MilestoneStyle }) {
  const color = toneColorVar(style.tone);
  if (style.shape === 'triangle') {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <polygon
          points="6,1.2 11,10.2 1,10.2"
          stroke={color}
          strokeWidth="1.2"
          fill={`color-mix(in srgb, ${color} 18%, transparent)`}
        />
      </svg>
    );
  }
  if (style.shape === 'diamond') {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <polygon
          points="6,1 11,6 6,11 1,6"
          stroke={color}
          strokeWidth="1.2"
          fill={`color-mix(in srgb, ${color} 18%, transparent)`}
        />
      </svg>
    );
  }
  if (style.shape === 'double') {
    return (
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <circle cx="6" cy="6" r="4.8" stroke={color} strokeWidth="1" />
        <circle cx="6" cy="6" r="2.4" fill={color} />
      </svg>
    );
  }
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="6" cy="6" r="3.4" fill={color} />
    </svg>
  );
}

export function CorroborationTrajectoryStrip({
  trajectory,
  status,
}: CorroborationTrajectoryStripProps) {
  const events = useMemo(() => {
    const raw = trajectory?.events ?? [];
    return [...raw].sort((a, b) => {
      const ta = new Date(a.created_at).getTime();
      const tb = new Date(b.created_at).getTime();
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
        return ta - tb;
      }
      return a.id - b.id;
    });
  }, [trajectory?.events]);

  const effectiveStatus = (trajectory?.current_status || status || '').toLowerCase();

  if (!trajectory && !effectiveStatus) {
    return null;
  }

  const confirmText = formatDurationMinutes(trajectory?.time_to_confirm_minutes);
  const corroborateText = formatDurationMinutes(
    trajectory?.time_to_corroborate_minutes
  );

  const isSingleSourceOnly =
    (effectiveStatus === 'wire' || effectiveStatus === 'single_source_unconfirmed') &&
    events.every((e) => {
      const t = (e.event_type || '').toLowerCase();
      return t === 'created' || t === 'correction';
    });

  // Fallback minimal rail if trajectory is absent but status is provided
  if (events.length === 0) {
    const isWire = effectiveStatus === 'wire' || effectiveStatus === 'single_source_unconfirmed';
    const isDeveloping = effectiveStatus === 'developing';
    const isCorroborated = effectiveStatus === 'corroborated';

    return (
      <div
        role="region"
        aria-label="Corroboration trajectory"
        className="border-y border-[var(--border)] bg-[var(--surface)]/40 px-3.5 py-2.5 sm:px-4"
      >
        <div className="font-data flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[11px] tabular-nums">
          <span className="uppercase tracking-[0.06em] text-[var(--foreground-subtle)]">
            Trajectory
          </span>
          <span className="h-3 w-px bg-[var(--border-strong)]" aria-hidden="true" />
          <span className="inline-flex items-center gap-1.5 font-medium text-[var(--foreground)]">
            <MilestoneGlyph
              style={{
                label: isCorroborated
                  ? 'Corroborated'
                  : isDeveloping
                    ? 'Developing'
                    : 'Reported',
                tone: isCorroborated ? 'teal' : isDeveloping ? 'amber' : 'neutral',
                shape: isCorroborated ? 'double' : 'dot',
              }}
            />
            <span>
              {isCorroborated
                ? 'Corroborated'
                : isDeveloping
                  ? 'Developing'
                  : 'Reported (single desk)'}
            </span>
          </span>
          {isWire && (
            <>
              <svg
                width="36"
                height="8"
                viewBox="0 0 36 8"
                aria-hidden="true"
                className="shrink-0 text-[var(--border-strong)]"
              >
                <line
                  x1="0"
                  y1="4"
                  x2="34"
                  y2="4"
                  stroke="currentColor"
                  strokeWidth="0.9"
                  strokeDasharray="3 2.5"
                />
              </svg>
              <span className="text-[var(--foreground-subtle)]">
                Awaiting second independent desk
              </span>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label="Corroboration trajectory"
      className="border-y border-[var(--border)] bg-[var(--surface)]/40 px-3.5 py-3 sm:px-4"
    >
      {/* Top telemetry row: timing metrics + flags */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
          Corroboration trajectory
        </span>
        <div className="font-data flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums text-[var(--foreground-muted)]">
          {confirmText && (
            <span>
              Confirmed in{' '}
              <strong className="font-semibold text-[var(--foreground)]">
                {confirmText}
              </strong>
            </span>
          )}
          {corroborateText && (
            <span>
              Corroborated in{' '}
              <strong className="font-semibold text-[var(--verified-teal)]">
                {corroborateText}
              </strong>
            </span>
          )}
          {!confirmText && !corroborateText && isSingleSourceOnly && (
            <span className="text-[var(--foreground-subtle)]">
              Single-desk report · no independent pickup yet
            </span>
          )}
          {trajectory?.has_primary_source && (
            <span className="text-[var(--verified-teal)]">Primary-backed</span>
          )}
          {trajectory?.has_dispute && (
            <span className="text-[var(--wire-red)]">Dispute logged</span>
          )}
          {trajectory?.has_correction && (
            <span className="text-[var(--signal-amber)]">Correction logged</span>
          )}
        </div>
      </div>

      {/* Desktop horizontal progression rail; clean stacked rail on < sm */}
      <ol className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-0 sm:overflow-x-auto sm:pb-0.5 pb-scrollbar">
        {events.map((ev, idx) => {
          const style = describeMilestone(ev);
          const prev = idx > 0 ? events[idx - 1] : null;
          const delta = prev ? formatDeltaBetween(prev.created_at, ev.created_at) : '';
          const utc = formatUtcTimestamp(ev.created_at);
          const outletLabel = ev.trigger_outlet || ev.trigger_domain || '';
          const tooltipParts = [
            style.label,
            outletLabel ? `via ${outletLabel}` : '',
            utc,
            ev.note ? ev.note : '',
            ev.belief > 0 ? `belief ${Math.round(ev.belief * 100)}%` : '',
            ev.conflict_k >= 0.05 ? `conflict K=${ev.conflict_k.toFixed(2)}` : '',
          ].filter(Boolean);

          return (
            <li
              key={`${ev.id}-${ev.event_type}-${idx}`}
              className="flex flex-col sm:flex-row sm:items-center"
            >
              {/* Dimensional lag connector between milestones */}
              {idx > 0 && (
                <div className="ml-1.5 flex items-center gap-2 py-0.5 sm:ml-0 sm:px-2 sm:py-0">
                  {/* Mobile vertical tick */}
                  <span
                    className="h-3 w-px bg-[var(--border-strong)] sm:hidden"
                    aria-hidden="true"
                  />
                  {/* Desktop horizontal 0.7px dimension line */}
                  <span
                    className="hidden h-px w-4 bg-[var(--border-strong)] sm:inline-block"
                    aria-hidden="true"
                  />
                  {delta && (
                    <span className="font-data whitespace-nowrap text-[10px] tabular-nums text-[var(--foreground-subtle)]">
                      {delta}
                    </span>
                  )}
                  <span
                    className="hidden h-px w-4 bg-[var(--border-strong)] sm:inline-block"
                    aria-hidden="true"
                  />
                </div>
              )}

              {/* Milestone node */}
              <div
                title={tooltipParts.join(' · ')}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-chip)] border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5"
              >
                <MilestoneGlyph style={style} />
                <span className="font-data text-[11px] font-medium text-[var(--foreground)]">
                  {style.label}
                </span>
                {outletLabel && (
                  <>
                    <span className="text-[var(--border-strong)]" aria-hidden="true">
                      ·
                    </span>
                    <SourceLogo
                      domain={ev.trigger_domain}
                      name={ev.trigger_outlet}
                      size="xs"
                    />
                    <span className="max-w-[9.5rem] truncate text-[11.5px] text-[var(--foreground-muted)]">
                      {idx > 0 &&
                      (ev.event_type === 'developing' ||
                        ev.event_type === 'corroborated')
                        ? `+${outletLabel}`
                        : outletLabel}
                    </span>
                  </>
                )}
              </div>
            </li>
          );
        })}

        {/* Calm pending tail when single-source / uncorroborated */}
        {isSingleSourceOnly && (
          <li className="flex flex-col sm:flex-row sm:items-center">
            <div className="ml-1.5 flex items-center gap-2 py-0.5 sm:ml-0 sm:px-2 sm:py-0">
              <span
                className="h-3 w-px border-l border-dashed border-[var(--border-strong)] sm:hidden"
                aria-hidden="true"
              />
              <svg
                width="32"
                height="8"
                viewBox="0 0 32 8"
                aria-hidden="true"
                className="hidden shrink-0 text-[var(--border-strong)] sm:inline-block"
              >
                <line
                  x1="0"
                  y1="4"
                  x2="32"
                  y2="4"
                  stroke="currentColor"
                  strokeWidth="0.9"
                  strokeDasharray="3 2.5"
                />
              </svg>
            </div>
            <div className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-chip)] border border-dashed border-[var(--border-strong)] px-2.5 py-1.5">
              <svg
                width="10"
                height="10"
                viewBox="0 0 10 10"
                fill="none"
                aria-hidden="true"
                className="shrink-0 text-[var(--foreground-subtle)]"
              >
                <circle
                  cx="5"
                  cy="5"
                  r="3.8"
                  stroke="currentColor"
                  strokeWidth="1"
                  strokeDasharray="2 1.8"
                />
              </svg>
              <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                Awaiting second independent desk
              </span>
            </div>
          </li>
        )}
      </ol>
    </div>
  );
}

export default CorroborationTrajectoryStrip;
