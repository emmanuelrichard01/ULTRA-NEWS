import { ImageResponse } from 'next/og';

import { fetchStory } from '@/lib/api';
import {
  INK,
  MUTED,
  Meter,
  OG_SIZE,
  PAPER,
  RULE,
  SUBTLE,
  Wordmark,
  corroborationSentence,
  headlineSize,
  levelColor,
  loadOgFonts,
  photoDataUri,
  sanitizeOgText,
  truncateProofHash,
} from '@/lib/og';
import { groupByOutlet } from '@/lib/outlets';
import { CATEGORY_MAP } from '@/lib/types';

/**
 * The share card for a story: what a link to it looks like in a feed.
 *
 * It says what the product says — the headline, how many independent
 * newsrooms stand behind it, original reporting vs collapsed wire reprints,
 * and the truncated cryptographic proof hash — so a shared story carries its
 * evidence with it instead of a generic logo tile. Regenerated daily.
 */

export const alt = 'Story headline with the number of independent newsrooms reporting it, on Ultra News';
export const size = OG_SIZE;
export const contentType = 'image/png';
export const revalidate = 86400;

export default async function Image({ params }: { params: Promise<{ storyId: string }> }) {
  const { storyId } = await params;
  const [fonts, story] = await Promise.all([loadOgFonts(), fetchStory(storyId)]);

  if (!story) {
    return new ImageResponse(
      (
        <div
          style={{
            display: 'flex',
            width: '100%',
            height: '100%',
            background: PAPER,
            padding: 64,
            alignItems: 'flex-end',
          }}
        >
          <Wordmark size={40} />
        </div>
      ),
      { ...size, fonts }
    );
  }

  const articles = [...(story.articles ?? [])].sort(
    (a, b) => new Date(a.published_date).getTime() - new Date(b.published_date).getTime()
  );
  const outlets = groupByOutlet(articles)
    .map((o) => sanitizeOgText(o.name))
    .filter(Boolean);
  const count = story.independent_count;
  const originalCount =
    typeof story.original_reporting_count === 'number' && story.original_reporting_count >= 0
      ? story.original_reporting_count
      : count;
  const wireReprints =
    typeof story.wire_reprints === 'number' && story.wire_reprints >= 0
      ? story.wire_reprints
      : articles.filter((a) => a.is_syndicated).length;
  const shortProof = truncateProofHash(
    story.proof_hash ?? story.verification_receipt?.proof_hash ?? null
  );

  const ogCandidates = [
    story.image_url,
    ...(story.image_candidates ?? []),
    ...articles.map((a) => a.image_url),
  ].filter((u, idx, arr): u is string => Boolean(u) && arr.indexOf(u) === idx);
  let photo: string | null = null;
  for (const candidate of ogCandidates.slice(0, 4)) {
    photo = await photoDataUri(candidate);
    if (photo) break;
  }

  const category = story.categories?.[0];
  const dateline = sanitizeOgText(
    [
      category ? CATEGORY_MAP[category]?.displayName ?? category : null,
      new Date(story.first_seen_at).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    ]
      .filter(Boolean)
      .join('  ·  '),
    'Ultra News'
  );

  const safeTitle = sanitizeOgText(
    story.title,
    `International report corroborated across ${count} ${count === 1 ? 'newsroom' : 'newsrooms'}`
  );

  const outletLine =
    outlets.slice(0, 4).join('  ·  ') + (outlets.length > 4 ? `  +${outlets.length - 4} more` : '');

  const provenanceParts = [
    `${originalCount} original ${originalCount === 1 ? 'desk' : 'desks'}`,
    wireReprints > 0
      ? `${wireReprints} wire ${wireReprints === 1 ? 'reprint' : 'reprints'} collapsed`
      : '0 wire reprints',
    ...(shortProof ? [shortProof] : []),
  ];
  const provenanceLine = provenanceParts.join('  ·  ');

  return new ImageResponse(
    (
      <div style={{ display: 'flex', width: '100%', height: '100%', background: PAPER, fontFamily: 'Sans' }}>
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            width: photo ? 740 : 1200,
            padding: '48px 58px 44px',
          }}
        >
          <Wordmark size={26} />

          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <div
              style={{
                display: 'flex',
                fontFamily: 'Mono',
                fontSize: 16,
                letterSpacing: '0.12em',
                textTransform: 'uppercase',
                color: SUBTLE,
              }}
            >
              {dateline}
            </div>
            <div
              style={{
                display: 'block',
                marginTop: 14,
                fontFamily: 'Serif',
                fontSize: headlineSize(safeTitle, !photo),
                lineHeight: 1.02,
                letterSpacing: '-0.02em',
                color: INK,
                lineClamp: 3,
                textWrap: 'balance',
              }}
            >
              {safeTitle}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', borderTop: `2px solid ${INK}`, paddingTop: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
              <Meter outlets={count} />
              <div
                style={{
                  display: 'flex',
                  fontSize: photo ? 23 : 28,
                  fontWeight: 500,
                  color: levelColor(count),
                  letterSpacing: '-0.01em',
                }}
              >
                {corroborationSentence(count)}
              </div>
            </div>
            {outletLine && (
              <div style={{ display: 'flex', marginTop: 10, fontFamily: 'Mono', fontSize: 17, color: MUTED }}>
                {outletLine}
              </div>
            )}
            <div
              style={{
                display: 'flex',
                marginTop: 10,
                paddingTop: 10,
                borderTop: `1px solid ${RULE}`,
                fontFamily: 'Mono',
                fontSize: 15,
                color: SUBTLE,
              }}
            >
              {provenanceLine}
            </div>
          </div>
        </div>

        {photo && (
          <div style={{ display: 'flex', width: 460, height: '100%', padding: '24px 24px 24px 0' }}>
            <img
              src={photo}
              alt=""
              width={436}
              height={582}
              style={{ width: 436, height: 582, objectFit: 'cover', borderRadius: 22 }}
            />
          </div>
        )}
      </div>
    ),
    { ...size, fonts }
  );
}

