import type { Metadata } from 'next';
import Link from 'next/link';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import { CopyActionButton } from '@/components/SourceDirectory';
import { ArrowRight } from '@/components/icons';
import { BROWSER_API_URL } from '@/lib/api';
import { EDITIONS } from '@/lib/editions';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';

/**
 * Subscribe — Follow the Wire Hub.
 *
 * Ultra News never collects email addresses for digests that do not exist.
 * Instead it surfaces the real, open syndication channels that ship today:
 * per-edition RSS feeds, the daily studio audio podcast feed, Streamable HTTP
 * MCP 5.0.0 for AI agents, and the live Daily Briefing desk.
 */

export const metadata: Metadata = {
  title: 'Subscribe — Follow the Wire',
  description:
    'Follow Ultra News without an account: RSS feeds per edition, daily studio audio podcast feed, MCP 5.0.0 for AI agents, and The Briefing.',
  alternates: { canonical: '/subscribe' },
};

const FEED_PATHS: Record<string, string> = {
  '': '/api/v1/feeds/wire.xml',
  developing: '/api/v1/feeds/developing.xml',
  record: '/api/v1/feeds/record.xml',
};

export default function SubscribePage() {
  const apiBase = BROWSER_API_URL.replace(/\/+$/, '');
  const podcastUrl = `${apiBase}/api/v1/feeds/briefing-audio.xml`;
  const mcpUrl = `${apiBase}/api/v1/mcp`;

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': absoluteUrl('/subscribe#page'),
        url: absoluteUrl('/subscribe'),
        name: 'Follow the Wire — Ultra News',
        description: metadata.description,
        isPartOf: { '@id': absoluteUrl('/#website') },
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['Subscribe', '/subscribe'],
      ]),
    ],
  };

  return (
    <div className="mx-auto max-w-5xl pb-20">
      {IS_INDEXABLE && <JsonLd data={structuredData} />}

      {/* Opening svh Follow the Wire Hub */}
      <section className="svh-stage flex flex-col justify-between gap-8 border-b border-[var(--border)] pb-12">
        <header className="max-w-3xl">
          <p className="eyebrow mb-3">Direct Syndication · Zero Accounts · Zero Tracking</p>
          <h1 className="text-display-2xl font-display text-balance text-[var(--foreground)]">
            <RevealLine immediate>
              Follow{' '}
              <span className="italic text-[var(--foreground-muted)]">the wire.</span>
            </RevealLine>
          </h1>
          <p className="text-body-lg measure mt-4 text-[var(--foreground-muted)]">
            Pick the channel that fits your workflow. Every feed preserves independent outlet counts
            and original-vs-reprint provenance — with no login wall or email harvesting.
          </p>
        </header>

        {/* 2x2 Delivery Channel Hub */}
        <div className="grid gap-4 md:grid-cols-2">
          {/* 1. RSS Readers */}
          <Reveal immediate index={0}>
            <EditorialCard
              tone="elevated"
              className="h-full"
              surfaceClassName="flex flex-col justify-between gap-5 p-5 sm:p-6"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                    01 · RSS Readers
                  </span>
                  <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
                    3 editions + 9 beats
                  </span>
                </div>
                <h2 className="font-display mt-2 text-[28px] leading-tight text-[var(--foreground)]">
                  Edition RSS Feeds
                </h2>
                <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
                  Drop into Feedly, NetNewsWire, Reeder, or Miniflux. Each item leads with how many
                  independent newsrooms confirmed it.
                </p>

                <ul className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
                  {EDITIONS.map((edition) => {
                    const path = FEED_PATHS[edition.slug];
                    if (!path) return null;
                    const feedUrl = `${apiBase}${path}`;
                    return (
                      <li
                        key={edition.slug || 'wire'}
                        className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                      >
                        <div className="min-w-0">
                          <Link
                            href={edition.slug ? `/${edition.slug}` : '/'}
                            className="text-[14px] font-medium text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                          >
                            {edition.name}
                          </Link>
                          <span className="font-data block text-[10.5px] text-[var(--foreground-subtle)]">
                            {edition.rubric}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <CopyActionButton
                            value={feedUrl}
                            label="Copy"
                            variant="outline"
                            className="!min-w-[76px] !py-1 text-[11px]"
                          />
                          <a
                            href={feedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-cursor="external"
                            className="font-data rounded-full border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--foreground-muted)] hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
                          >
                            XML ↗
                          </a>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px]">
                <Link
                  href="/rss#watchlist"
                  className="font-data group inline-flex items-center gap-1.5 text-[var(--accent)] hover:underline"
                >
                  Custom watchlists, beat feeds &amp; OPML
                  <ArrowRight size={12} className="nudge-arrow" />
                </Link>
              </div>
            </EditorialCard>
          </Reveal>

          {/* 2. Podcast Audio Briefing */}
          <Reveal immediate index={1}>
            <EditorialCard
              tone="elevated"
              cursor="listen"
              className="h-full"
              surfaceClassName="flex flex-col justify-between gap-5 p-5 sm:p-6"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--verified-teal)]">
                    02 · Audio Feed
                  </span>
                  <span className="font-data rounded-full border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 px-2.5 py-0.5 text-[10.5px] text-[var(--verified-teal)]">
                    Studio AI · -16 LUFS
                  </span>
                </div>
                <h2 className="font-display mt-2 text-[28px] leading-tight text-[var(--foreground)]">
                  Podcast Audio Briefing
                </h2>
                <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
                  Subscribe in Apple Podcasts, Overcast, Pocket Casts, or any podcast player to
                  receive our two-minute daily corroborated briefings with MP3 enclosures.
                </p>

                <div className="mt-4 flex min-w-0 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 pl-3">
                  <code
                    title={podcastUrl}
                    className="font-data min-w-0 flex-1 truncate text-[11.5px] text-[var(--foreground)] select-all"
                  >
                    {podcastUrl}
                  </code>
                  <CopyActionButton
                    value={podcastUrl}
                    label="Copy"
                    variant="outline"
                    className="!min-w-[78px] !py-1"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
                <a
                  href={podcastUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-cursor="external"
                  className="pill pill-outline !py-2 text-[12px]"
                >
                  Open Podcast XML ↗
                </a>
                <Link
                  href="/briefing"
                  className="font-data group inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--foreground)] hover:text-[var(--accent)]"
                >
                  Listen in browser
                  <ArrowRight size={12} className="nudge-arrow" />
                </Link>
              </div>
            </EditorialCard>
          </Reveal>

          {/* 3. MCP 5.0.0 for AI Agents */}
          <Reveal immediate index={2}>
            <EditorialCard
              tone="darkroom"
              className="h-full"
              surfaceClassName="dark flex flex-col justify-between gap-5 p-5 text-[#f4f1ec] sm:p-6"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-data inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#f4f1ec]/75">
                    <span
                      className="live-dot"
                      style={{ background: 'var(--verified-teal)' }}
                      aria-hidden="true"
                    />
                    03 · AI Agents
                  </span>
                  <span className="font-data rounded-full border border-[#6aa8df]/35 bg-[#6aa8df]/12 px-2.5 py-0.5 text-[10.5px] text-[#8fc3ee]">
                    MCP 5.0.0 · 13 tools
                  </span>
                </div>
                <h2 className="font-display mt-2 text-[28px] leading-tight text-[#f4f1ec]">
                  Streamable HTTP MCP
                </h2>
                <p className="text-body-sm mt-1.5 text-[#f4f1ec]/72">
                  Give Claude Desktop, Cursor, Windsurf, or automated research workflows direct
                  read-only access to claim verification, dossiers, and source trust metrics.
                </p>

                <div className="mt-4 flex min-w-0 items-center gap-2 rounded-xl border border-white/12 bg-black/45 p-1.5 pl-3">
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
                    className="!min-w-[78px] !py-1"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/12 pt-4">
                <Link
                  href="/methodology#mcp"
                  className="font-data group inline-flex items-center gap-1.5 text-[12px] font-medium text-[#8fc3ee] hover:underline"
                >
                  JSON config &amp; tool list
                  <ArrowRight size={12} className="nudge-arrow" />
                </Link>
                <a
                  href="/llms.txt"
                  className="font-data text-[11.5px] text-[#f4f1ec]/65 hover:text-[#f4f1ec] hover:underline"
                >
                  llms.txt
                </a>
              </div>
            </EditorialCard>
          </Reveal>

          {/* 4. Daily Briefing Bookmark */}
          <Reveal immediate index={3}>
            <EditorialCard
              tone="glass"
              cursor="read"
              className="h-full"
              surfaceClassName="flex flex-col justify-between gap-5 p-5 sm:p-6"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-data text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                    04 · Morning Habit
                  </span>
                  <span className="font-data rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-0.5 text-[10.5px] text-[var(--foreground)]">
                    2-minute digest
                  </span>
                </div>
                <h2 className="font-display mt-2 text-[28px] leading-tight text-[var(--foreground)]">
                  Bookmark The Briefing
                </h2>
                <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
                  Today&rsquo;s stories confirmed by at least two independent newsrooms — regional
                  editions, inline citations, studio narration, and Markdown/JSON export.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
                <Link href="/briefing" className="pill pill-solid group">
                  Open The Briefing
                  <ArrowRight size={13} className="nudge-arrow" />
                </Link>
                <Link
                  href="/verify"
                  className="font-data text-[12px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:underline"
                >
                  Verify a claim →
                </Link>
              </div>
            </EditorialCard>
          </Reveal>
        </div>
      </section>

      {/* Honest Disclosure on Email Digests */}
      <Reveal as="section" index={0} className="pt-12">
        <EditorialCard tone="elevated" surfaceClassName="p-6 sm:p-8">
          <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
            <div className="min-w-0">
              <p className="eyebrow mb-2">Email Digests</p>
              <h2 className="text-display-md font-display text-[var(--foreground)]">
                Why there is no email signup box
              </h2>
              <p className="text-body-md measure mt-2.5 text-[var(--foreground-muted)]">
                There aren&rsquo;t email digests yet. Rather than collect addresses for a newsletter
                that doesn&rsquo;t run, we point you directly to the live feeds above — they carry
                everything a digest would, without us storing your inbox.
              </p>
            </div>
            <div className="shrink-0">
              <a
                href="https://github.com/emmanuelrichard01/ULTRA-NEWS/issues"
                target="_blank"
                rel="noopener noreferrer"
                data-cursor="external"
                className="pill pill-outline group"
              >
                Request on GitHub
                <ArrowRight size={13} className="nudge-arrow" />
              </a>
            </div>
          </div>
        </EditorialCard>
      </Reveal>
    </div>
  );
}
