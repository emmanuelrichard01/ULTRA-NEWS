import { ImageResponse } from 'next/og';

import { fetchBriefing } from '@/lib/api';
import {
  ListCard,
  OG_SIZE,
  hasOgSafeLatinText,
  loadOgFonts,
  sanitizeOgText,
} from '@/lib/og';

/** The Briefing's share card: today's date and the three best-confirmed stories. */

export const alt = 'The Briefing on Ultra News — today’s stories confirmed by independent newsrooms';
export const size = OG_SIZE;
export const contentType = 'image/png';
export const revalidate = 3600;

export default async function Image() {
  const [fonts, briefing] = await Promise.all([loadOgFonts(), fetchBriefing()]);
  const date = new Date(briefing?.generated_at ?? Date.now()).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const items = briefing?.items ?? [];
  const preferred = items.filter((i) => hasOgSafeLatinText(i.title));
  const picked = (preferred.length >= 3 ? preferred : items)
    .slice(0, 3)
    .map((i) => ({
      title: sanitizeOgText(i.title, 'Corroborated international report on Ultra News'),
      outlets: i.independent_count,
    }));

  return new ImageResponse(
    (
      <ListCard
        kicker={`The Briefing · ${date}`}
        title="Today, confirmed."
        stories={picked}
      />
    ),
    { ...size, fonts }
  );
}
