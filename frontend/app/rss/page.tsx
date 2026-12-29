import type { Metadata } from 'next';
import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import SourceDirectory, {
  CopyActionButton,
  OpmlDownloadButton,
  TopicRssPicker,
  WatchlistBuilderCard,
} from '@/components/SourceDirectory';
import { ArrowRight } from '@/components/icons';
import { BROWSER_API_URL, fetchSources } from '@/lib/api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';

export const metadata: Metadata = {
  title: 'RSS, Podcast, OPML & Source Registry',
  description:
    'Subscribe to Ultra News editions, daily studio audio briefings, per-beat RSS, custom watchlists, OPML 2.0 feed bundles, and inspect every monitored newsroom.',
  alternates: { canonical: '/rss' },
};

export const revalidate = 300;

const EDITION_FEEDS = [
  {
    kicker: 'Edition 01 · Live Firehose',
    name: 'The Wire',
    badge: 'All stories',
    description: 'Every clustered story as it lands, carrying live independent outlet counts.',
    path: '/api/v1/feeds/wire.xml',
    cursor: 'copy' as const,
  },
  {
    kicker: 'Edition 02 · Momentum',
    name: 'Developing',
    badge: '2+ outlets',
    description: 'Breaking stories gaining independent newsroom confirmation right now.',
    path: '/api/v1/feeds/developing.xml',
    cursor: 'copy' as const,
  },
  {
    kicker: 'Edition 03 · Corroborated',
    name: 'The Record',
    badge: '3+ outlets',
    description: 'Independently corroborated reporting ordered by weight of evidence.',
    path: '/api/v1/feeds/record.xml',
    cursor: 'copy' as const,
  },
] as const;

export default async function RssAndRegistryPage() {
  const sources = await fetchSources();
  const apiBase = BROWSER_API_URL.replace(/\/+$/, '');
  const mcpUrl = `${apiBase}/api/v1/mcp`;
  const podcastUrl = `${apiBase}/api/v1/feeds/briefing-audio.xml`;

  const publishers = new Set(sources.map((s) => s.publisher_domain || s.name)).size;
  const healthy = sources.filter((s) => s.health === 'active').length;
  const stale = sources.filter((s) => s.health === 'stale').length;
  const failing = sources.filter((s) => s.health === 'failing').length;
  const pending = sources.length - healthy - stale - failing;
  const regions = new Set(sources.map((s) => s.region_label).filter(Boolean)).size;
  const totalBrokenFirst = sources.reduce((sum, s) => sum + (s.articles_broken_first || 0), 0);

  const healthBar = [
    { label: 'Healthy', value: healthy, color: 'var(--verified-teal)' },
    { label: 'Stale', value: stale, color: 'var(--signal-amber)' },
    { label: 'Failing', value: failing, color: 'var(--wire-red)' },
    { label: 'Pending', value: pending, color: 'var(--border-strong)' },
  ].filter((h) => h.value > 0);

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': absoluteUrl('/rss#page'),
        url: absoluteUrl('/rss'),
        name: 'RSS, Podcast Audio, OPML & Source Registry',
        description: metadata.description,
        isPartOf: { '@id': absoluteUrl('/#website') },
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['RSS & OPML', '/rss'],
      ]),
    ],
  };

  return (
    <div className="mx-auto max-w-6xl pb-20">
      {IS_INDEXABLE && <JsonLd data={structuredData} />}

      {/* Opening svh Stage: 4 Edition Feeds + Podcast Audio + OPML Bundle */}
      <section className="svh-stage flex flex-col justify-between gap-8 border-b border-[var(--border)] pb-12">
        <header className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-end">
          <div className="min-w-0">
            <p className="eyebrow mb-3">Open Syndication · Zero Accounts · Zero Tracking</p>
            <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
              <RevealLine immediate>
                Subscribe by{' '}
                <span className="italic text-[var(--foreground-muted)]">open wire.</span>
              </RevealLine>
            </h1>
            <p className="text-body-lg measure mt-3 text-[var(--foreground-muted)]">
              Every outbound feed carries independent outlet counts and wire-reprint attribution
              directly into your RSS reader, podcast app, or automation pipeline.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
            <a href="#registry" className="pill pill-solid group">
              Browse {sources.length} feeds
              <ArrowRight size={13} className="nudge-arrow" />
            </a>
            <a href="#watchlist" className="pill pill-outline">
              Watchlist builder
            </a>
            <Link href="/sources" className="pill pill-outline">
              Source transparency
            </Link>
          </div>
        </header>

        {/* 6-Tile Above-the-Fold Grid: 4 Edition Feeds + Podcast Audio + OPML Bundle */}
        <div
          aria-label="Edition feeds, podcast audio, and OPML bundle"
          className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
        >
          {EDITION_FEEDS.map((feed, idx) => {
            const fullUrl = `${apiBase}${feed.path}`;
            return (
              <Reveal key={feed.path} immediate index={idx}>
                <EditorialCard
                  tone="elevated"
                  cursor={feed.cursor}
                  className="h-full"
                  surfaceClassName="flex flex-col justify-between gap-4 p-5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                        {feed.kicker}
                      </span>
                      <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
                        {feed.badge}
                      </span>
                    </div>
                    <h2 className="font-display mt-2 text-[26px] leading-tight text-[var(--foreground)]">
                      {feed.name}
                    </h2>
                    <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
                      {feed.description}
                    </p>
                  </div>

                  <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
                    <code
                      title={fullUrl}
                      className="font-data block w-full truncate rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-[11px] text-[var(--foreground-muted)] select-all"
                    >
                      {fullUrl}
                    </code>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CopyActionButton value={fullUrl} label="Copy feed" className="!py-1" />
                      <a
                        href={fullUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-cursor="external"
                        className="font-data group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                      >
                        Open XML
                        <ArrowRight size={12} className="nudge-arrow" />
                      </a>
                    </div>
                  </div>
                </EditorialCard>
              </Reveal>
            );
          })}

          {/* 4th Edition Tile: Per-Beat RSS Picker */}
          <Reveal immediate index={3}>
            <EditorialCard
              tone="elevated"
              cursor="copy"
              className="h-full"
              surfaceClassName="p-5"
            >
              <TopicRssPicker apiBase={apiBase} />
            </EditorialCard>
          </Reveal>

          {/* 5th Tile: Daily Briefing Studio Audio Podcast Feed */}
          <Reveal immediate index={4}>
            <EditorialCard
              tone="elevated"
              cursor="listen"
              className="h-full"
              surfaceClassName="flex flex-col justify-between gap-4 p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--verified-teal)]">
                    Podcast Audio · Studio MP3
                  </span>
                  <span className="font-data rounded-full border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 px-2 py-0.5 text-[10.5px] font-medium text-[var(--verified-teal)]">
                    iTunes RSS
                  </span>
                </div>
                <h2 className="font-display mt-2 text-[26px] leading-tight text-[var(--foreground)]">
                  Daily Briefing Podcast
                </h2>
                <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
                  Two-minute studio-mastered briefings covering corroborated stories for Apple
                  Podcasts, Pocket Casts, and Overcast.
                </p>
              </div>

              <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
                <code
                  title={podcastUrl}
                  className="font-data block w-full truncate rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-[11px] text-[var(--foreground-muted)] select-all"
                >
                  {podcastUrl}
                </code>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CopyActionButton value={podcastUrl} label="Copy feed" className="!py-1" />
                  <Link
                    href="/briefing"
                    className="font-data group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                  >
                    Listen on web
                    <ArrowRight size={12} className="nudge-arrow" />
                  </Link>
                </div>
              </div>
            </EditorialCard>
          </Reveal>

          {/* 6th Tile: Complete OPML 2.0 Bundle */}
          <Reveal immediate index={5}>
            <EditorialCard
              tone="glass"
              className="h-full"
              surfaceClassName="flex flex-col justify-between gap-4 p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                    OPML 2.0 Bundle
                  </span>
                  <span className="font-data rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--foreground)]">
                    {sources.length + 4} feeds
                  </span>
                </div>
                <h2 className="font-display mt-2 text-[26px] leading-tight text-[var(--foreground)]">
                  Complete Registry OPML
                </h2>
                <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
                  Export every primary institutional source, monitored newsroom, and outbound edition
                  feed as a clean OPML 2.0 file for self-hosting or reader import.
                </p>
              </div>

              <div className="space-y-2.5 border-t border-[var(--border)] pt-3">
                <p className="font-data text-[11px] text-[var(--foreground-subtle)]">
                  Grouped into Outbound Editions · Primary Sources · News Outlets
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <OpmlDownloadButton sources={sources} apiBase={apiBase} />
                  <a
                    href="#registry"
                    className="font-data group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                  >
                    Inspect list
                    <ArrowRight size={12} className="nudge-arrow" />
                  </a>
                </div>
              </div>
            </EditorialCard>
          </Reveal>
        </div>
      </section>

      {/* Personal Watchlist RSS Builder & MCP 5.0.0 Bridge */}
      <section
        id="watchlist"
        aria-label="Custom watchlist RSS and AI agent MCP endpoint"
        className="scroll-mt-[calc(var(--header-h)+1.5rem)] border-b border-[var(--border)] py-10"
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <WatchlistBuilderCard apiBase={apiBase} />

          <EditorialCard
            tone="darkroom"
            className="h-full"
            surfaceClassName="dark flex flex-col justify-between p-5 text-[#f4f1ec] sm:p-6"
          >
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-data inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#f4f1ec]/75">
                  <span
                    className="live-dot"
                    style={{ background: 'var(--verified-teal)' }}
                    aria-hidden="true"
                  />
                  Model Context Protocol · v5.0.0
                </span>
                <span className="font-data rounded-full border border-[#6aa8df]/35 bg-[#6aa8df]/12 px-2.5 py-0.5 text-[10.5px] text-[#8fc3ee]">
                  13 read-only tools · Zero auth
                </span>
              </div>

              <h3 className="font-display mt-3 text-[26px] leading-tight text-[#f4f1ec]">
                Connect AI agents directly to the Wire Room
              </h3>
              <p className="text-body-sm mt-2 text-[#f4f1ec]/72">
                Streamable HTTP MCP server exposing corroborated story search, atomic claim
                verification, newsroom comparisons, source profiles, and immutable corrections to
                Claude, Cursor, Windsurf, or custom research agents.
              </p>

              <div className="mt-4 flex flex-wrap gap-1.5">
                {[
                  'search_verified_stories',
                  'check_claim_corroboration',
                  'compare_newsroom_coverage',
                  'get_source_profile',
                ].map((tool) => (
                  <span
                    key={tool}
                    className="font-data rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-0.5 text-[10.5px] text-[#f4f1ec]/78"
                  >
                    {tool}
                  </span>
                ))}
              </div>
            </div>

            <div className="mt-5 space-y-3 border-t border-white/12 pt-4">
              <div className="flex min-w-0 items-center gap-2 rounded-xl border border-white/12 bg-black/45 p-1.5 pl-3">
                <code
                  title={mcpUrl}
                  className="font-data min-w-0 flex-1 truncate text-[11.5px] text-[#f4f1ec]/90 select-all"
                >
                  {mcpUrl}
                </code>
                <CopyActionButton
                  value={mcpUrl}
                  label="Copy"
                  variant="darkroom"
                  className="!min-w-[80px] !py-1"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                <Link
                  href="/methodology#mcp"
                  className="font-data group inline-flex items-center gap-1 text-[#8fc3ee] hover:underline"
                >
                  View MCP JSON config &amp; all 13 tools
                  <ArrowRight size={12} className="nudge-arrow" />
                </Link>
                <a
                  href="/llms.txt"
                  className="font-data text-[#f4f1ec]/65 hover:text-[#f4f1ec] hover:underline"
                >
                  /llms.txt
                </a>
              </div>
            </div>
          </EditorialCard>
        </div>
      </section>

      {/* Monitored Source Registry */}
      <section
        id="registry"
        aria-labelledby="registry-heading"
        className="scroll-mt-[calc(var(--header-h)+1.5rem)] pt-10"
      >
        <div className="mb-8 grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-end">
          <div>
            <p className="eyebrow mb-2">Live Ingest Telemetry · {sources.length} Feeds</p>
            <h2 id="registry-heading" className="text-display-lg font-display text-[var(--foreground)]">
              Who we read, and how it&rsquo;s going
            </h2>
            <p className="text-body-sm measure mt-2 text-[var(--foreground-muted)]">
              {publishers.toLocaleString()} distinct publishers across {regions} regions ·{' '}
              {totalBrokenFirst.toLocaleString()} stories broken before any other newsroom.
            </p>
          </div>

          <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
            <div className="font-data flex items-baseline justify-between gap-2 text-[11.5px]">
              <span className="font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Ingest health snapshot
              </span>
              <span className="tabular-nums text-[var(--foreground)]">
                {healthy}/{sources.length} reachable
              </span>
            </div>
            <div
              className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-[var(--surface-sunken)]"
              aria-hidden="true"
            >
              {healthBar.map((h) => (
                <span
                  key={h.label}
                  style={{
                    width: `${(h.value / Math.max(sources.length, 1)) * 100}%`,
                    backgroundColor: h.color,
                  }}
                />
              ))}
            </div>
            <p className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
              {healthBar.map((h) => `${h.value} ${h.label.toLowerCase()}`).join(' · ') || 'No feeds'}
            </p>
          </div>
        </div>

        {sources.length === 0 ? (
          <p className="text-body-sm rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--foreground-muted)]">
            The source registry is empty. Run <code className="font-data">make seed</code> to
            populate it.
          </p>
        ) : (
          <SourceDirectory sources={sources} />
        )}
      </section>
    </div>
  );
}
