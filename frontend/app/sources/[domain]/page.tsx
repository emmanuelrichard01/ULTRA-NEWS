import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { EditorialCard, Reveal, RevealLine } from '@/components/EditorialMotion';
import JsonLd, { breadcrumbList } from '@/components/JsonLd';
import SourceLogo from '@/components/SourceLogo';
import { ArrowRight } from '@/components/icons';
import { fetchSourceProfile } from '@/lib/api';
import { IS_INDEXABLE, absoluteUrl } from '@/lib/site';
import { relativeTime } from '@/lib/time';
import { CATEGORY_MAP, topicHue } from '@/lib/types';

export const revalidate = 300;

interface SourceProfilePageProps {
  params: Promise<{ domain: string }>;
}

export async function generateMetadata({ params }: SourceProfilePageProps): Promise<Metadata> {
  const { domain } = await params;
  const decoded = decodeURIComponent(domain);
  const profile = await fetchSourceProfile(decoded);
  if (!profile) {
    return { title: 'Source not found' };
  }
  return {
    title: `${profile.identity.name} — Source Profile`,
    description: `Multidimensional reporting history, original reporting rate, topic specializations, and separated feed health for ${profile.identity.name} (${profile.identity.publisher_domain}).`,
    alternates: { canonical: `/sources/${encodeURIComponent(decoded)}` },
  };
}

function formatRole(role: string): string {
  return role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default async function SourceProfilePage({ params }: SourceProfilePageProps) {
  const { domain } = await params;
  const decoded = decodeURIComponent(domain);
  const profile = await fetchSourceProfile(decoded);

  if (!profile) notFound();

  const { identity, reporting_metrics: metrics, ingestion_health: health } = profile;
  const maxTopicCount = Math.max(1, ...metrics.topic_specializations.map((t) => t.articles));
  const totalTopicArticles = Math.max(
    1,
    metrics.topic_specializations.reduce((sum, t) => sum + t.articles, 0)
  );

  // Radial originality & feed health geometry
  const origRate = Math.max(0, Math.min(100, metrics.original_reporting_rate));
  const innerR = 52;
  const innerC = 2 * Math.PI * innerR;
  const innerOffset = innerC * (1 - origRate / 100);

  const healthRatio =
    health.total_feeds > 0 ? Math.max(0, Math.min(1, health.active_feeds / health.total_feeds)) : 0;
  const outerR = 64;
  const outerC = 2 * Math.PI * outerR;
  const outerOffset = outerC * (1 - healthRatio);

  const isWireOrSyndicated =
    identity.source_role.toLowerCase().includes('wire') || origRate < 50;
  const origColor = origRate >= 70 ? 'var(--verified-teal)' : 'var(--signal-amber)';
  const healthColor = health.is_healthy ? 'var(--verified-teal)' : 'var(--signal-amber)';

  const profilePath = `/sources/${encodeURIComponent(identity.publisher_domain || decoded)}`;
  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ProfilePage',
        '@id': absoluteUrl(`${profilePath}#page`),
        url: absoluteUrl(profilePath),
        name: `${identity.name} — Source Profile`,
        isPartOf: { '@id': absoluteUrl('/#website') },
        mainEntity: {
          '@type': 'Organization',
          name: identity.name,
          url: `https://${identity.publisher_domain}`,
        },
      },
      breadcrumbList([
        ['The Wire', '/'],
        ['Sources', '/sources'],
        [identity.name, profilePath],
      ]),
    ],
  };

  return (
    <div className="mx-auto max-w-5xl pb-20">
      {IS_INDEXABLE && <JsonLd data={structuredData} />}

      {/* Breadcrumb */}
      <nav
        aria-label="Breadcrumb"
        className="font-data mb-6 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--foreground-subtle)]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Link href="/sources" className="shrink-0 hover:text-[var(--foreground)]">
            ← All sources
          </Link>
          <span aria-hidden="true">/</span>
          <span className="truncate text-[var(--foreground)]">{identity.publisher_domain}</span>
        </div>
        <Link href="/rss" className="shrink-0 hover:text-[var(--foreground)] hover:underline">
          RSS &amp; OPML →
        </Link>
      </nav>

      {/* svh-proportioned Publisher Dossier Hero */}
      <section className="svh-stage flex flex-col justify-between gap-8 border-b border-[var(--border)] pb-10">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <span
                className={`font-data rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${
                  identity.source_type === 'primary'
                    ? 'border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]'
                    : isWireOrSyndicated
                      ? 'border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/10 text-[var(--signal-amber)]'
                      : 'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground)]'
                }`}
              >
                {identity.source_type === 'primary'
                  ? 'Primary / Institutional'
                  : formatRole(identity.source_role)}
              </span>
              <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
                {identity.region}
                {identity.country ? ` · ${identity.country}` : ''}
              </span>
              <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-0.5 text-[10.5px] uppercase text-[var(--foreground-subtle)]">
                {identity.language || 'en'}
              </span>
            </div>

            <div className="flex items-center gap-4">
              <SourceLogo
                domain={identity.publisher_domain}
                name={identity.name}
                size="xl"
                className="shadow-[var(--shadow-sm)]"
              />
              <h1 className="text-display-2xl font-display min-w-0 text-balance text-[var(--foreground)]">
                <RevealLine immediate>{identity.name}</RevealLine>
              </h1>
            </div>

            <dl className="font-data mt-5 grid grid-cols-1 gap-x-6 gap-y-2 text-[12px] text-[var(--foreground-muted)] sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="inline text-[var(--foreground-subtle)]">Domain: </dt>
                <dd className="inline break-all text-[var(--foreground)]">
                  {identity.publisher_domain}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="inline text-[var(--foreground-subtle)]">Classification: </dt>
                <dd className="inline text-[var(--foreground)]">
                  {identity.source_type === 'primary'
                    ? 'Official primary record'
                    : 'Independent newsroom'}
                </dd>
              </div>
              {identity.parent_organization && (
                <div className="min-w-0">
                  <dt className="inline text-[var(--foreground-subtle)]">Parent group: </dt>
                  <dd className="inline text-[var(--foreground)]">{identity.parent_organization}</dd>
                </div>
              )}
              <div className="min-w-0">
                <dt className="inline text-[var(--foreground-subtle)]">Archive sample: </dt>
                <dd className="inline tabular-nums text-[var(--foreground)]">
                  {metrics.sample_size_articles.toLocaleString()} indexed articles
                </dd>
              </div>
            </dl>
          </div>

          {/* SVG Radial Originality & Feed Health Ring Visualization */}
          <Reveal immediate index={1}>
            <EditorialCard
              tone="elevated"
              surfaceClassName="flex flex-col items-start gap-4 p-5 sm:flex-row sm:items-center sm:gap-5 sm:px-6"
            >
              <div className="relative flex h-32 w-32 shrink-0 items-center justify-center sm:h-36 sm:w-36">
                <svg
                  viewBox="0 0 156 156"
                  className="h-full w-full"
                  role="img"
                  aria-label={`${identity.name}: ${origRate.toFixed(1)}% original reporting rate, ${health.active_feeds} of ${health.total_feeds} feeds healthy`}
                >
                  {/* Outer Health Ring Track */}
                  <circle
                    cx="78"
                    cy="78"
                    r={outerR}
                    fill="none"
                    stroke="var(--surface-sunken)"
                    strokeWidth="4"
                  />
                  {/* Outer Health Ring Arc */}
                  <circle
                    cx="78"
                    cy="78"
                    r={outerR}
                    fill="none"
                    stroke={healthColor}
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray={outerC}
                    strokeDashoffset={outerOffset}
                    transform="rotate(-90 78 78)"
                    opacity="0.72"
                  />
                  {/* Inner Originality Track */}
                  <circle
                    cx="78"
                    cy="78"
                    r={innerR}
                    fill="none"
                    stroke="var(--surface-sunken)"
                    strokeWidth="8"
                  />
                  {/* Inner Originality Arc */}
                  <circle
                    cx="78"
                    cy="78"
                    r={innerR}
                    fill="none"
                    stroke={origColor}
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={innerC}
                    strokeDashoffset={innerOffset}
                    transform="rotate(-90 78 78)"
                  />
                </svg>

                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-display text-[32px] leading-none tabular-nums text-[var(--foreground)]">
                    {origRate.toFixed(0)}%
                  </span>
                  <span className="font-data mt-1 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[var(--foreground-subtle)]">
                    Original
                  </span>
                </div>
              </div>

              <div className="min-w-0 space-y-2.5">
                <div>
                  <span className="font-data flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: origColor }}
                      aria-hidden="true"
                    />
                    Originality
                  </span>
                  <p className="font-data mt-0.5 text-[12px] tabular-nums text-[var(--foreground)]">
                    {metrics.syndicated_article_count.toLocaleString()} wire reprints collapsed
                  </p>
                </div>
                <div className="border-t border-[var(--border)] pt-2">
                  <span className="font-data flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: healthColor }}
                      aria-hidden="true"
                    />
                    Outer Health Ring
                  </span>
                  <p className="font-data mt-0.5 text-[12px] tabular-nums text-[var(--foreground)]">
                    {health.active_feeds}/{health.total_feeds} feeds reachable
                  </p>
                </div>
              </div>
            </EditorialCard>
          </Reveal>
        </div>

        {/* 4 Calm KPI Tiles Above the Fold */}
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Reveal immediate index={0}>
            <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
              <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Originality Ratio
              </dt>
              <dd className="font-display mt-1.5 text-[34px] leading-none tabular-nums text-[var(--foreground)]">
                {metrics.original_reporting_rate.toFixed(1)}%
              </dd>
              <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                {metrics.syndicated_article_count.toLocaleString()} wire copies excluded
              </dd>
            </EditorialCard>
          </Reveal>

          <Reveal immediate index={1}>
            <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
              <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Monitored Feeds
              </dt>
              <dd className="font-display mt-1.5 text-[34px] leading-none tabular-nums text-[var(--foreground)]">
                {identity.feeds.length}
              </dd>
              <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                1 independence group · {metrics.clustered_articles.toLocaleString()} clustered
              </dd>
            </EditorialCard>
          </Reveal>

          <Reveal immediate index={2}>
            <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
              <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Avg Corroboration
              </dt>
              <dd className="font-display mt-1.5 text-[34px] leading-none tabular-nums text-[var(--foreground)]">
                {metrics.corroboration_rate.toFixed(1)}%
              </dd>
              <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                in 3+ outlet clusters · {metrics.articles_broken_first.toLocaleString()} broken first
              </dd>
            </EditorialCard>
          </Reveal>

          <Reveal immediate index={3}>
            <EditorialCard tone="elevated" surfaceClassName="p-4 sm:p-5">
              <dt className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                Active Health
              </dt>
              <dd
                className={`font-display mt-1.5 text-[34px] leading-none ${
                  health.is_healthy ? 'text-[var(--verified-teal)]' : 'text-[var(--signal-amber)]'
                }`}
              >
                {health.is_healthy ? 'Healthy' : 'Degraded'}
              </dd>
              <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
                {health.active_feeds}/{health.total_feeds} feeds ·{' '}
                {metrics.total_revision_count.toLocaleString()} revisions logged
              </dd>
            </EditorialCard>
          </Reveal>
        </dl>

        <p className="text-body-sm measure text-[var(--foreground-muted)]">{metrics.note}</p>
      </section>

      {/* Below the Fold: 2-Column Beat Footprint + Feed Health Telemetry */}
      <div className="grid gap-8 border-b border-[var(--border)] py-10 lg:grid-cols-2">
        <Reveal as="section" index={0} aria-labelledby="topics-heading">
          <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
            <h2 id="topics-heading" className="text-display-md font-display text-[var(--foreground)]">
              Topic specializations
            </h2>
            <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
              Share of indexed reporting across Ultra News&rsquo;s nine editorial desks.
            </p>

            {metrics.topic_specializations.length > 0 ? (
              <ul className="mt-5 space-y-3.5">
                {metrics.topic_specializations.map((t) => {
                  const share = Math.round((t.articles / totalTopicArticles) * 100);
                  const label = CATEGORY_MAP[t.topic]?.displayName ?? t.topic;
                  const hue = topicHue(t.topic);
                  return (
                    <li key={t.topic}>
                      <div className="font-data mb-1.5 flex items-center justify-between gap-2 text-[12px]">
                        <Link
                          href={`/${t.topic}`}
                          className="inline-flex items-center gap-2 font-medium capitalize text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                        >
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: hue }}
                            aria-hidden="true"
                          />
                          <span>{label}</span>
                        </Link>
                        <span className="tabular-nums text-[var(--foreground-subtle)]">
                          {t.articles.toLocaleString()} ({share}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[var(--surface-sunken)]">
                        <div
                          className="h-full rounded-full transition-[width] duration-300 ease-[var(--ease-out)]"
                          style={{
                            width: `${Math.max(4, (t.articles / maxTopicCount) * 100)}%`,
                            backgroundColor: hue,
                          }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-body-sm mt-5 text-[var(--foreground-muted)]">
                Not enough categorized articles indexed yet to compute beat specializations.
              </p>
            )}
          </EditorialCard>
        </Reveal>

        <Reveal as="section" index={1} aria-labelledby="health-heading">
          <EditorialCard tone="elevated" surfaceClassName="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 id="health-heading" className="text-display-md font-display text-[var(--foreground)]">
                Feed health &amp; revisions
              </h2>
              <span
                className={`font-data inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider ${
                  health.is_healthy
                    ? 'border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]'
                    : 'border-[var(--signal-amber)]/40 bg-[var(--signal-amber)]/10 text-[var(--signal-amber)]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    health.is_healthy ? 'bg-[var(--verified-teal)]' : 'bg-[var(--signal-amber)]'
                  }`}
                  aria-hidden="true"
                />
                {health.is_healthy ? 'Healthy' : 'Retrying'}
              </span>
            </div>

            <p className="text-body-sm mt-2 text-[var(--foreground-muted)]">
              Feed uptime reflects technical RSS/Atom reachability only. A temporarily broken or
              paywalled feed never lowers a newsroom&rsquo;s journalistic credibility.
            </p>

            <dl className="font-data mt-5 divide-y divide-[var(--border)] border-y border-[var(--border)] text-[12px]">
              <div className="flex items-center justify-between gap-2 py-2.5">
                <dt className="text-[var(--foreground-subtle)]">Active feeds</dt>
                <dd className="tabular-nums text-[var(--foreground)]">
                  {health.active_feeds} / {health.total_feeds}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-2.5">
                <dt className="text-[var(--foreground-subtle)]">Consecutive failures</dt>
                <dd className="tabular-nums text-[var(--foreground)]">
                  {health.max_consecutive_failures}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-2.5">
                <dt className="text-[var(--foreground-subtle)]">Stories broken first</dt>
                <dd className="tabular-nums text-[var(--foreground)]">
                  {metrics.articles_broken_first.toLocaleString()}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 py-2.5">
                <dt className="text-[var(--foreground-subtle)]">Revisions &amp; corrections</dt>
                <dd className="tabular-nums text-[var(--foreground)]">
                  {metrics.total_revision_count.toLocaleString()} ({metrics.correction_and_retraction_count} formal)
                </dd>
              </div>
              {health.last_success_at && (
                <div className="flex items-center justify-between gap-2 py-2.5">
                  <dt className="text-[var(--foreground-subtle)]">Last successful ingest</dt>
                  <dd className="text-[var(--foreground)]" suppressHydrationWarning>
                    {relativeTime(new Date(health.last_success_at))}
                  </dd>
                </div>
              )}
            </dl>

            {health.last_error && (
              <p className="font-data mt-4 break-words rounded-lg border border-[var(--wire-red)]/35 bg-[var(--wire-red)]/10 px-3 py-2 text-[11px] text-[var(--wire-red)]">
                Last fetch error: {health.last_error}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <span className="font-data text-[var(--foreground-subtle)]">
                {profile.methodology_version}
              </span>
              <Link
                href="/corrections"
                className="font-data group inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
              >
                Inspect corrections ledger
                <ArrowRight size={12} className="nudge-arrow" />
              </Link>
            </div>
          </EditorialCard>
        </Reveal>
      </div>

      {/* Monitored Feeds Collapsed Into This Publisher */}
      <section aria-labelledby="feeds-heading" className="pt-10">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="feeds-heading" className="text-display-md font-display text-[var(--foreground)]">
            Feeds collapsed into this publisher
          </h2>
          <span className="font-data text-[11.5px] tabular-nums text-[var(--foreground-subtle)]">
            {identity.feeds.length} {identity.feeds.length === 1 ? 'feed' : 'feeds'}
          </span>
        </div>
        <p className="text-body-sm measure mt-1.5 text-[var(--foreground-muted)]">
          Multiple feeds from the same registrable publisher domain share one independence group
          so an outlet can never corroborate itself.
        </p>

        <ul className="mt-5 grid gap-3 sm:grid-cols-2">
          {identity.feeds.map((f, idx) => (
            <Reveal key={f.url} index={Math.min(idx, 5)}>
              <li className="h-full min-w-0">
                <EditorialCard
                  tone="elevated"
                  cursor="external"
                  className="h-full"
                  surfaceClassName="p-4"
                >
                  <a
                    href={f.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex h-full flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 text-[15px] font-medium text-[var(--foreground)] transition-colors group-hover:text-[var(--accent)]">
                        {f.name}
                      </span>
                      <span
                        className={`font-data inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] ${
                          f.is_active
                            ? 'border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 text-[var(--verified-teal)]'
                            : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground-subtle)]'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            f.is_active
                              ? 'bg-[var(--verified-teal)]'
                              : 'bg-[var(--foreground-subtle)]'
                          }`}
                          aria-hidden="true"
                        />
                        {f.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5">
                      <span className="font-data min-w-0 flex-1 break-all text-[11px] text-[var(--foreground-subtle)] group-hover:text-[var(--foreground-muted)]">
                        {f.url}
                      </span>
                      <span
                        aria-hidden="true"
                        className="font-data shrink-0 text-[12px] text-[var(--foreground-subtle)] transition-transform duration-200 [@media(hover:hover)_and_(pointer:fine)]:group-hover:translate-x-0.5 [@media(hover:hover)_and_(pointer:fine)]:group-hover:-translate-y-0.5"
                      >
                        ↗
                      </span>
                    </div>
                  </a>
                </EditorialCard>
              </li>
            </Reveal>
          ))}
        </ul>
      </section>
    </div>
  );
}
