import { ImageResponse } from 'next/og';

import {
  BORDER_STRONG,
  INK,
  MUTED,
  OG_SIZE,
  PAPER,
  RULE,
  SUBTLE,
  SURFACE_ELEVATED,
  TriMassBar,
  VERIFIED_TEAL,
  WIRE_RED,
  Wordmark,
  hostLabel,
  loadOgFonts,
} from '@/lib/og';
import { SITE_URL } from '@/lib/site';

/**
 * Default archival OpenGraph card for `/verify`.
 *
 * Pure upright Satoshi display typography over warm archival paper — zero italic-split
 * headlines — previewing the tri-mass epistemic ledger and cryptographic proof
 * guarantees of the Atomic Claim Verification Workbench.
 */

export const alt =
  'Verify a Claim on Ultra News — independent reporting origins, wire-reprint collapse, and Ed25519 signed proof cards';
export const size = OG_SIZE;
export const contentType = 'image/png';

const PIPELINE_STEPS = [
  'Atomic split',
  'Wire collapse',
  'Tri-mass (b, u, d) & K',
  'Ed25519 proof',
];

export default async function Image() {
  const fonts = await loadOgFonts();
  const host = hostLabel(SITE_URL);

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          padding: '50px 64px 44px',
          background: PAPER,
          color: INK,
          fontFamily: 'Sans',
        }}
      >
        {/* Top Masthead Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingBottom: 20,
            borderBottom: `1px solid ${RULE}`,
          }}
        >
          <Wordmark size={28} />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '7px 16px',
              borderRadius: 999,
              border: `1px solid ${BORDER_STRONG}`,
              background: SURFACE_ELEVATED,
              fontFamily: 'Mono',
              fontSize: 15,
              letterSpacing: '0.09em',
              textTransform: 'uppercase',
              color: MUTED,
            }}
          >
            <div
              style={{
                display: 'flex',
                width: 8,
                height: 8,
                borderRadius: 999,
                background: VERIFIED_TEAL,
              }}
            />
            <span>Claim Verification Workbench</span>
          </div>
        </div>

        {/* Hero Broadsheet Title */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div
            style={{
              display: 'flex',
              fontFamily: 'Serif',
              fontSize: 82,
              lineHeight: 0.99,
              letterSpacing: '-0.025em',
              color: INK,
              maxWidth: 1020,
            }}
          >
            Verify a claim against the independent wire.
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 24,
              lineHeight: 1.4,
              color: MUTED,
              maxWidth: 940,
            }}
          >
            Decomposes compound headlines into atomic propositions, collapses syndicated wire
            reprints, and never marks absence from the wire as false.
          </div>
        </div>

        {/* Archival Tri-Mass Specimen + Pipeline Footer */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            borderTop: `2px solid ${INK}`,
            paddingTop: 20,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div
              style={{
                display: 'flex',
                fontFamily: 'Mono',
                fontSize: 14,
                letterSpacing: '0.1em',
                textTransform: 'uppercase',
                color: SUBTLE,
              }}
            >
              Subjective Logic Consensus Simplex
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 22, fontFamily: 'Mono', fontSize: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: VERIFIED_TEAL }}>
                <div style={{ display: 'flex', width: 9, height: 9, borderRadius: 2, background: VERIFIED_TEAL }} />
                <span>Belief b</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: MUTED }}>
                <div
                  style={{
                    display: 'flex',
                    width: 9,
                    height: 9,
                    borderRadius: 2,
                    border: `1px solid ${BORDER_STRONG}`,
                    background: '#eeebe5',
                  }}
                />
                <span>Unverified u</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: WIRE_RED }}>
                <div style={{ display: 'flex', width: 9, height: 9, borderRadius: 2, background: WIRE_RED }} />
                <span>Contradicted d</span>
              </div>
            </div>
          </div>

          <TriMassBar belief={0.74} uncertainty={0.21} disbelief={0.05} width={1072} height={14} />

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingTop: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontFamily: 'Mono', fontSize: 14 }}>
              {PIPELINE_STEPS.map((step, idx) => (
                <div key={step} style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                  <span style={{ color: INK }}>{step}</span>
                  {idx < PIPELINE_STEPS.length - 1 && (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M5 12h14M13 6l6 6-6 6"
                        stroke={SUBTLE}
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', fontFamily: 'Mono', fontSize: 14, color: SUBTLE }}>
              {host}/verify
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts }
  );
}
