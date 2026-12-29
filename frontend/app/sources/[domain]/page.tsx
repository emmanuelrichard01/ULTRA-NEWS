import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { fetchSourceProfile } from '@/lib/api';
import { relativeTime } from '@/lib/time';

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

  return (
    <div className="mx-auto max-w-5xl pb-20">
      <nav aria-label="Breadcrumb" className="font-data mb-6 flex items-center gap-2 text-[11.5px] text-[var(--foreground-subtle)]">
        <Link href="/rss" className="hover:text-[var(--foreground)]">
          ← All sources
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-[var(--foreground)]">{identity.publisher_domain}</span>
      </nav>

      {/* Publisher Identity Header */}
      <header className="border-b border-[var(--border)] pb-8">
        <p className="eyebrow mb-3">
          Source Profile · {formatRole(identity.source_role)} · {identity.region}
          {identity.country ? ` (${identity.country})` : ''}
        </p>
        <h1 className="text-display-2xl font-display text-[var(--foreground)]">
          {identity.name}
        </h1>
        <dl className="font-data mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[12px] text-[var(--foreground-muted)]">
          <div>
            <dt className="inline text-[var(--foreground-subtle)]">Domain: </dt>
            <dd className="inline text-[var(--foreground)]">{identity.publisher_domain}</dd>
          </div>
          {identity.parent_organization && (
            <div>
              <dt className="inline text-[var(--foreground-subtle)]">Parent organization: </dt>
              <dd className="inline text-[var(--foreground)]">{identity.parent_organization}</dd>
            </div>
          )}
          <div>
            <dt className="inline text-[var(--foreground-subtle)]">Source type: </dt>
            <dd className="inline text-[var(--foreground)]">
              {identity.source_type === 'primary' ? 'Primary / institutional source' : 'Journalistic newsroom'}
            </dd>
          </div>
          <div>
            <dt className="inline text-[var(--foreground-subtle)]">Language: </dt>
            <dd className="inline uppercase text-[var(--foreground)]">{identity.language || 'en'}</dd>
          </div>
        </dl>
      </header>

      {/* Reporting History Ledger (explicitly separated from feed uptime) */}
      <section aria-labelledby="metrics-heading" className="border-b border-[var(--border)] py-10">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="eyebrow">Reporting history · archive metrics</p>
            <h2 id="metrics-heading" className="text-display-lg font-display mt-1 text-[var(--foreground)]">
              Corroboration &amp; originality
            </h2>
          </div>
          <span className="font-data text-[11.5px] text-[var(--foreground-subtle)]">
            Sample: {metrics.sample_size_articles.toLocaleString()} indexed articles · {profile.methodology_version}
          </span>
        </div>

        <dl className="grid grid-cols-2 gap-px border border-[var(--border)] bg-[var(--border)] sm:grid-cols-4">
          <div className="bg-[var(--background)] p-4">
            <dt className="font-data text-[11px] uppercase tracking-wider text-[var(--foreground-subtle)]">
              Original reporting
            </dt>
            <dd className="font-display mt-1 text-[34px] leading-none tabular-nums text-[var(--foreground)]">
              {metrics.original_reporting_rate.toFixed(1)}%
            </dd>
            <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
              {metrics.syndicated_article_count} wire reprints detected
            </dd>
          </div>

          <div className="bg-[var(--background)] p-4">
            <dt className="font-data text-[11px] uppercase tracking-wider text-[var(--foreground-subtle)]">
              Corroboration rate
            </dt>
            <dd className="font-display mt-1 text-[34px] leading-none tabular-nums text-[var(--foreground)]">
              {metrics.corroboration_rate.toFixed(1)}%
            </dd>
            <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
              landed in 3+ outlet clusters
            </dd>
          </div>

          <div className="bg-[var(--background)] p-4">
            <dt className="font-data text-[11px] uppercase tracking-wider text-[var(--foreground-subtle)]">
              Broken first
            </dt>
            <dd className="font-display mt-1 text-[34px] leading-none tabular-nums text-[var(--foreground)]">
              {metrics.articles_broken_first.toLocaleString()}
            </dd>
            <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
              earliest report in cluster
            </dd>
          </div>

          <div className="bg-[var(--background)] p-4">
            <dt className="font-data text-[11px] uppercase tracking-wider text-[var(--foreground-subtle)]">
              Revisions logged
            </dt>
            <dd className="font-display mt-1 text-[34px] leading-none tabular-nums text-[var(--foreground)]">
              {metrics.total_revision_count.toLocaleString()}
            </dd>
            <dd className="font-data mt-2 text-[11px] text-[var(--foreground-subtle)]">
              {metrics.correction_and_retraction_count} formal corrections
            </dd>
          </div>
        </dl>

        <p className="text-body-sm mt-4 text-[var(--foreground-muted)]">{metrics.note}</p>
      </section>

      {/* Topic Specializations + Separated Ingestion Health */}
      <div className="grid gap-10 border-b border-[var(--border)] py-10 lg:grid-cols-2">
        <section aria-labelledby="topics-heading">
          <p className="eyebrow">Coverage footprint</p>
          <h2 id="topics-heading" className="text-display-md font-display mt-1 text-[var(--foreground)]">
            Topic specializations
          </h2>
          {metrics.topic_specializations.length > 0 ? (
            <ul className="mt-5 space-y-3">
              {metrics.topic_specializations.map((t) => (
                <li key={t.topic}>
                  <div className="font-data mb-1 flex items-center justify-between text-[12px]">
                    <Link href={`/${t.topic}`} className="capitalize text-[var(--foreground)] hover:underline">
                      {t.topic}
                    </Link>
                    <span className="tabular-nums text-[var(--foreground-subtle)]">
                      {t.articles.toLocaleString()} articles
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-sunken)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${Math.max(4, (t.articles / maxTopicCount) * 100)}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm mt-4 text-[var(--foreground-muted)]">
              Not enough categorized articles indexed yet to compute beat specializations.
            </p>
          )}
        </section>

        <section aria-labelledby="health-heading" className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="eyebrow">Operational telemetry · separate from reliability</p>
          <h2 id="health-heading" className="text-display-md font-display mt-1 text-[var(--foreground)]">
            Ingestion &amp; feed health
          </h2>
          <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--foreground-muted)]">
            Feed uptime reflects technical RSS/Atom reachability only. A temporarily broken or
            paywalled feed never lowers a newsroom’s journalistic credibility.
          </p>

          <dl className="font-data mt-4 space-y-2 text-[12px]">
            <div className="flex justify-between border-b border-[var(--border)] pb-2">
              <dt className="text-[var(--foreground-subtle)]">Status</dt>
              <dd className={health.is_healthy ? 'text-[var(--verified-teal)]' : 'text-[var(--signal-amber)]'}>
                {health.is_healthy ? 'Healthy' : 'Degraded / retrying'}
              </dd>
            </div>
            <div className="flex justify-between border-b border-[var(--border)] pb-2">
              <dt className="text-[var(--foreground-subtle)]">Active feeds</dt>
              <dd className="text-[var(--foreground)]">
                {health.active_feeds} / {health.total_feeds}
              </dd>
            </div>
            <div className="flex justify-between border-b border-[var(--border)] pb-2">
              <dt className="text-[var(--foreground-subtle)]">Consecutive failures</dt>
              <dd className="text-[var(--foreground)]">{health.max_consecutive_failures}</dd>
            </div>
            {health.last_success_at && (
              <div className="flex justify-between">
                <dt className="text-[var(--foreground-subtle)]">Last successful ingest</dt>
                <dd className="text-[var(--foreground)]" suppressHydrationWarning>
                  {relativeTime(new Date(health.last_success_at))}
                </dd>
              </div>
            )}
          </dl>

          {health.last_error && (
            <p className="font-data mt-3 rounded bg-[var(--wire-red)]/10 px-3 py-2 text-[11px] text-[var(--wire-red)]">
              Last fetch error: {health.last_error}
            </p>
          )}
        </section>
      </div>

      {/* Monitored Feeds List */}
      <section aria-labelledby="feeds-heading" className="pt-8">
        <p className="eyebrow">Ingested feeds ({identity.feeds.length})</p>
        <h2 id="feeds-heading" className="text-display-md font-display mt-1 text-[var(--foreground)]">
          Feeds collapsed into this publisher
        </h2>
        <p className="text-body-sm mt-1.5 text-[var(--foreground-muted)]">
          Multiple feeds from the same registrable publisher domain share one independence group
          so an outlet can never corroborate itself.
        </p>
        <ul className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
          {identity.feeds.map((f) => (
            <li key={f.url} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]">
              <div>
                <span className="font-medium text-[var(--foreground)]">{f.name}</span>
                <a
                  href={f.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-data block break-all text-[11px] text-[var(--foreground-subtle)] hover:text-[var(--accent)] hover:underline"
                >
                  {f.url}
                </a>
              </div>
              <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                {f.is_active ? 'Active' : 'Inactive'}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
