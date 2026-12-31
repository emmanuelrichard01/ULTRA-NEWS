import { ImageResponse } from 'next/og';

import { fetchStories } from '@/lib/api';
import {
  ListCard,
  OG_SIZE,
  hasOgSafeLatinText,
  loadOgFonts,
  sanitizeOgText,
} from '@/lib/og';
import { CATEGORY_MAP } from '@/lib/types';

/** A topic's share card: the beat's name and its best-confirmed recent stories. */

export const alt = 'A topic on Ultra News, with its best-corroborated recent stories';
export const size = OG_SIZE;
export const contentType = 'image/png';
export const revalidate = 3600;
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(CATEGORY_MAP).map((category) => ({ category }));
}

export default async function Image({ params }: { params: Promise<{ category: string }> }) {
  const { category } = await params;
  const topic = CATEGORY_MAP[category];
  const [fonts, page] = await Promise.all([
    loadOgFonts(),
    fetchStories({ category, sort: 'latest', minSources: 2, limit: 8, revalidate: 3600 }),
  ]);

  const preferred = page.items.filter((s) => hasOgSafeLatinText(s.title));
  const picked = (preferred.length >= 3 ? preferred : page.items)
    .slice(0, 3)
    .map((s) => ({
      title: sanitizeOgText(s.title, 'Corroborated international report on Ultra News'),
      outlets: s.independent_count,
    }));

  return new ImageResponse(
    (
      <ListCard
        kicker={sanitizeOgText(topic ? topic.description : 'Topic', 'Topic')}
        title={sanitizeOgText(topic?.displayName ?? 'Ultra News', 'Ultra News')}
        stories={picked}
      />
    ),
    { ...size, fonts }
  );
}
