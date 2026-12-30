import { ImageResponse } from 'next/og';

import { BRAND_BLUE, INK, OG_SIZE, Wordmark, loadOgFonts } from '@/lib/og';

/**
 * The default share card — the home page, and every route without its own.
 *
 * Replaces public/og-image.png, a 1024×1024 square the metadata declared as
 * 1200×630: platforms cropped it to a logo fragment. This one is drawn at the
 * true size and says what the product is, in its own type.
 */

export const alt = 'Ultra News — every story, counted by the independent newsrooms behind it';
export const size = OG_SIZE;
export const contentType = 'image/png';

const DEMO = [
  { label: 'One outlet', filled: 1, color: '#8a8f98' },
  { label: 'Confirmed', filled: 3, color: '#e3a650' },
  { label: 'Corroborated', filled: 6, color: '#6aa8df' },
];

export default async function Image() {
  const fonts = await loadOgFonts();

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: '100%',
          height: '100%',
          padding: '60px 68px',
          background: `radial-gradient(120% 90% at 100% 0%, #1b2a3d 0%, ${INK} 55%)`,
          color: '#f4f1ec',
          fontFamily: 'Sans',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Wordmark color="#f4f1ec" size={34} tile="#1d1f23" />
          <div
            style={{
              display: 'flex',
              fontFamily: 'Mono',
              fontSize: 16,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: '#a39e96',
            }}
          >
            Independent Wire Ledger
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div
            style={{
              display: 'flex',
              fontFamily: 'Serif',
              fontSize: 108,
              lineHeight: 0.98,
              letterSpacing: '-0.03em',
              color: '#f4f1ec',
            }}
          >
            Every story, counted.
          </div>
          <div
            style={{
              display: 'flex',
              marginTop: 26,
              fontSize: 28,
              color: '#c9ccd2',
              maxWidth: 860,
              lineHeight: 1.38,
            }}
          >
            Coverage grouped by event, wire reprints collapsed, with the independent newsrooms standing behind it.
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 44,
            borderTop: '1px solid #2a2824',
            paddingTop: 24,
          }}
        >
          {DEMO.map((row) => (
            <div key={row.label} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4 }}>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    style={{
                      width: 6,
                      height: 14 + i * 4,
                      borderRadius: 2,
                      backgroundColor: i < row.filled ? row.color : '#2b2e34',
                    }}
                  />
                ))}
              </div>
              <div style={{ display: 'flex', fontFamily: 'Mono', fontSize: 18, color: '#a39e96' }}>
                {row.label}
              </div>
            </div>
          ))}
          <div style={{ display: 'flex', marginLeft: 'auto', width: 14, height: 14, backgroundColor: BRAND_BLUE }} />
        </div>
      </div>
    ),
    { ...size, fonts }
  );
}

