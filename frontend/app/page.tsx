import FeedPage from '@/components/FeedPage';
import { EDITIONS_BY_SLUG } from '@/lib/editions';
import {
  fetchBriefing,
  fetchLeadStories,
  fetchMomentumStories,
  fetchSources,
  fetchStories,
  fetchTopicPulse,
} from '@/lib/api';

/**
 * The Wire — the default edition, and the product's front page.
 *
 * Statically rendered and revalidated on an interval, so the document comes off
 * Vercel's edge with the stories already in it. This route used to accept
 * `searchParams`, which opts a route out of static rendering entirely: every
 * visitor triggered a serverless invocation that returned an empty shell, then
 * waited on a second round trip from the browser to the API before seeing a
 * headline. Nothing was cacheable and nothing was shared between visitors.
 *
 * All fetches resolve in parallel under ISR caching so the front page arrives
 * complete in a single cached document, including live wire telemetry, 7-day
 * beat pulse sparklines, and today's briefing audio metadata.
 *
 * Query params are still honoured — FeedPage reads `window.location.search`
 * via `useSyncExternalStore` after hydration rather than calling
 * `useSearchParams()` inside a Suspense boundary, which previously caused
 * Next.js to bail out the entire `<main>` subtree to CSR and ship empty HTML.
 */
export const revalidate = 600;

const FIRST_TOPIC = 'world';

export default async function Home() {
  const edition = EDITIONS_BY_SLUG[''];

  const [
    initialStories,
    leadStories,
    momentumStories,
    topicStories,
    briefing,
    sources,
    topicPulse,
  ] = await Promise.all([
    fetchStories({ sort: edition.sort, minSources: edition.minSources }),
    // Four lead slots on the bento (one hero, three tiles); the spares feed
    // the ticker and the "Independently confirmed" column.
    fetchLeadStories({ limit: 9 }),
    fetchMomentumStories({ limit: 8 }),
    fetchStories({ category: FIRST_TOPIC, limit: 4, sort: 'latest' }),
    fetchBriefing(),
    fetchSources(),
    fetchTopicPulse(),
  ]);

  const briefingSummary = briefing
    ? {
        itemCount: briefing.items?.length ?? 0,
        audioDurationSec: briefing.audio?.duration_sec ?? null,
        audioProvider: briefing.audio?.provider ?? null,
        generatedAt: briefing.generated_at ?? null,
      }
    : null;

  const publisherKeys = new Set(
    sources.map((s) => s.publisher_domain || s.name)
  );
  const sourcesSummary =
    sources.length > 0
      ? {
          activeFeeds: sources.filter((s) => s.health === 'active').length,
          totalFeeds: sources.length,
          publisherCount: publisherKeys.size,
        }
      : null;

  return (
    <FeedPage
      edition={edition}
      initialStories={initialStories}
      leadStories={leadStories}
      momentumStories={momentumStories}
      frontPage={{
        initialTopic: FIRST_TOPIC,
        initialTopicStories: topicStories.items,
        briefingSummary,
        sourcesSummary,
        topicPulse,
      }}
    />
  );
}
