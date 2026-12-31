import { ImageResponse } from 'next/og';

import { fetchTrackRecord } from '@/lib/api';
import { BRAND_BLUE, LogoMark, OG_SIZE, hostLabel, loadOgFonts } from '@/lib/og';
import { SITE_URL } from '@/lib/site';

export const revalidate = 3600;
export const alt =
  'Ultra News Public Track Record — rolling corroboration funnel, confirmation latency quantiles, and publisher break-first ledger';
export const size = OG_SIZE;
export const contentType = 'image/png';

const PAPER = '#f8f8f6';
const SURFACE = '#f0f0ed';
const INK = '#111214';
const SLATE = '#494d54';
const SUBTLE = '#5f636b';
const RULE = '#e2e2de';
const RULE_STRONG = '#ccccca';
const AMBER = '#945608';
const TEAL = '#0f5678';

function fmtPct(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${value.toFixed(1)}%`;
}

function fmtMins(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return '—';
  if (minutes < 1) return '<1m';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export default async function Image() {
  const [fonts, record] = await Promise.all([
    loadOgFonts(),
    fetchTrackRecord(30, 'global', 5),
  ]);

  const funnel = record?.funnel ?? null;
  const hasLiveSnapshot = Boolean(funnel && funnel.total_stories > 0);

  const confirmedBarPct = hasLiveSnapshot
    ? Math.max(8, Math.min(100, funnel!.confirmed_conversion_pct))
    : 48;
  const corroboratedBarPct = hasLiveSnapshot
    ? Math.max(6, Math.min(confirmedBarPct, funnel!.corroborated_conversion_pct))
    : 28;

  const stats = hasLiveSnapshot
    ? [
        {
          label: 'Confirmed · 2+ Desks',
          value: fmtPct(funnel!.confirmed_conversion_pct),
          sub: `${funnel!.confirmed_count.toLocaleString()} of ${funnel!.total_stories.toLocaleString()} stories`,
          accent: AMBER,
        },
        {
          label: 'Corroborated · 3+ Desks',
          value: fmtPct(funnel!.corroborated_conversion_pct),
          sub: `Median lag ${fmtMins(record?.latency.corroborate_minutes.p50)}`,
          accent: TEAL,
        },
        {
          label: 'Wire Reprints Collapsed',
          value: fmtPct(funnel!.wire_reprint_share_pct),
          sub: 'Deduplicated to upstream origin',
          accent: INK,
        },
        {
          label: '3+ Stability Rate',
          value: fmtPct(funnel!.post_corroboration_stability_pct),
          sub: '0 retractions · conflict K < 0.35',
          accent: TEAL,
        },
      ]
    : [
        {
          label: 'Corroboration Funnel',
          value: '1 → 2+ → 3+',
          sub: 'Conversion across independent origins',
          accent: AMBER,
        },
        {
          label: 'Latency Quantiles',
          value: 'p25 – p90',
          sub: 'Minutes to confirm & corroborate',
          accent: TEAL,
        },
        {
          label: 'Wire Reprint Collapse',
          value: 'DAG Dedup',
          sub: 'Syndicated copies counted once',
          accent: INK,
        },
        {
          label: 'Break-First Ledger',
          value: 'EB · 95% CI',
          sub: 'Empirical-Bayes (τ=15) & n≥5 guard',
          accent: TEAL,
        },
      ];

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          padding: '52px 64px 48px',
          backgroundColor: PAPER,
          color: INK,
          fontFamily: 'Sans',
        }}
      >
        {/* Top Masthead Bar — upright serif wordmark, zero italic-split */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: `1px solid ${RULE_STRONG}`,
            paddingBottom: 20,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <LogoMark size={40} tile={INK} />
            <div
              style={{
                display: 'flex',
                fontFamily: 'Serif',
                fontSize: 30,
                color: INK,
                letterSpacing: '-0.02em',
              }}
            >
              Ultra News
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              fontFamily: 'Mono',
              fontSize: 16,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: SUBTLE,
            }}
          >
            <span>{hasLiveSnapshot ? '30-Day Rolling Audit' : 'Rolling Corpus Audit'}</span>
            <span>·</span>
            <span>{hostLabel(SITE_URL)}/track-record</span>
          </div>
        </div>

        {/* Center Headline + Proportional Funnel Band — upright display serif, zero italic-split */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div
              style={{
                display: 'flex',
                fontFamily: 'Serif',
                fontSize: 84,
                lineHeight: 0.98,
                letterSpacing: '-0.028em',
                color: INK,
              }}
            >
              Public Track Record
            </div>
            <div
              style={{
                display: 'flex',
                fontSize: 24,
                lineHeight: 1.38,
                color: SLATE,
                maxWidth: 980,
              }}
            >
              Corroboration conversion, confirmation latency quantiles, wire-reprint collapse, and
              Empirical-Bayes publisher break-first ledger.
            </div>
          </div>

          {/* 3-Stage Proportional Funnel Strip */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              padding: '16px 20px',
              backgroundColor: SURFACE,
              borderLeft: `3px solid ${INK}`,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontFamily: 'Mono',
                fontSize: 14,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                color: SUBTLE,
              }}
            >
              <span>All Wire Stories (100%)</span>
              <span style={{ color: AMBER }}>Confirmed · 2+ Independent Desks</span>
              <span style={{ color: TEAL }}>Corroborated · 3+ Independent Desks</span>
            </div>
            <div
              style={{
                display: 'flex',
                position: 'relative',
                width: '100%',
                height: 14,
                backgroundColor: RULE,
                borderRadius: 3,
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  width: `${confirmedBarPct}%`,
                  height: '100%',
                  backgroundColor: AMBER,
                  opacity: 0.55,
                }}
              />
              <div
                style={{
                  display: 'flex',
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: `${corroboratedBarPct}%`,
                  height: '100%',
                  backgroundColor: TEAL,
                }}
              />
            </div>
          </div>
        </div>

        {/* Bottom 4-Column Archival Telemetry Ledger */}
        <div
          style={{
            display: 'flex',
            borderTop: `2px solid ${INK}`,
            paddingTop: 18,
            gap: 24,
          }}
        >
          {stats.map((item, idx) => (
            <div
              key={item.label}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                borderLeft: idx > 0 ? `1px solid ${RULE_STRONG}` : 'none',
                paddingLeft: idx > 0 ? 22 : 0,
                gap: 4,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Mono',
                  fontSize: 13,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: SUBTLE,
                }}
              >
                {item.label}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Serif',
                  fontSize: 44,
                  lineHeight: 1.05,
                  color: item.accent,
                }}
              >
                {item.value}
              </div>
              <div
                style={{
                  display: 'flex',
                  fontFamily: 'Mono',
                  fontSize: 13,
                  color: SLATE,
                }}
              >
                {item.sub}
              </div>
            </div>
          ))}
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              paddingBottom: 4,
            }}
          >
            <div
              style={{
                display: 'flex',
                width: 12,
                height: 12,
                backgroundColor: BRAND_BLUE,
              }}
            />
          </div>
        </div>
      </div>
    ),
    { ...size, fonts }
  );
}
