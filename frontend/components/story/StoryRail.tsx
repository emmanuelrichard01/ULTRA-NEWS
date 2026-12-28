"use client";

import { useEffect, useState } from 'react';

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk } from '@/components/AskProvider';
import CorroborationMeter from '@/components/CorroborationMeter';
import { StoryAudioTrigger } from './StoryAudioPlayer';
import DossierExport from './DossierExport';
import ShareMenu from '@/components/ShareMenu';
import { storyEvidence } from '@/lib/share';
import { describeCorroboration } from '@/lib/corroboration';
import { coverageSpread } from '@/lib/spread';
import { relativeTime } from '@/lib/time';
import type { StoryDetailFull } from '@/lib/types';

export interface RailSection {
  id: string;
  label: string;
}

interface StoryRailProps {
  slug: string;
  title: string;
  independentCount: number;
  originalReportingCount?: number;
  articleCount: number;
  firstSeenAt: string;
  lastUpdatedAt: string;
  brokenBy?: string | null;
  sections: RailSection[];
  listenText: string;
  story?: StoryDetailFull;
}

export default function StoryRail({
  slug,
  title,
  independentCount,
  originalReportingCount,
  articleCount,
  firstSeenAt,
  lastUpdatedAt,
  brokenBy,
  sections,
  story,
}: StoryRailProps) {
  const { open } = useAsk();
  const [active, setActive] = useState<string | null>(sections[0]?.id ?? null);

  useEffect(() => {
    const els = sections
      .map((s) => document.getElementById(s.id))
      .filter((el): el is HTMLElement => el !== null);
    if (els.length === 0) return;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting);
        if (visible.length > 0) {
          visible.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
          setActive(visible[0].target.id);
        }
      },
      { rootMargin: '-20% 0px -65% 0px' }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [sections]);

  const descriptor = describeCorroboration(independentCount);
  const spread = coverageSpread(firstSeenAt, lastUpdatedAt, independentCount);
  const orig = originalReportingCount ?? independentCount;
  const wireReprints = Math.max(independentCount - orig, 0);

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------ at a glance */}
      <section
        aria-labelledby="glance-heading"
        className="border-t-2 border-[var(--foreground)] bg-[var(--surface-elevated)] p-4 shadow-[var(--shadow-sm)]"
      >
        <h2 id="glance-heading" className="eyebrow">
          At a glance
        </h2>
        <div className="mt-3 flex items-end gap-3">
          <span
            className="font-display text-[54px] leading-[0.82] tabular-nums"
            style={{ color: `var(${descriptor.colorVar})` }}
          >
            {independentCount}
          </span>
          <div className="pb-0.5">
            <p className="text-[13px] font-medium text-[var(--foreground)]">
              independent {independentCount === 1 ? 'newsroom' : 'newsrooms'}
            </p>
            <CorroborationMeter outlets={independentCount} size="sm" showLabel={false} className="mt-1" />
          </div>
        </div>
        <p className="mt-2.5 text-[12.5px] leading-snug text-[var(--foreground-muted)]">
          {descriptor.description(independentCount)}
        </p>

        <dl className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-[var(--border)] pt-3.5">
          <Fact label="Original origins" value={String(orig)} />
          <Fact label="Wire reprints" value={String(wireReprints)} />
          <Fact label="Articles" value={articleCount.toLocaleString()} />
          <Fact label="Pickup span" value={spread.hours > 0 ? spread.label : '—'} />
          <Fact label="Broke it" value={brokenBy ?? '—'} wide />
          <Fact label="First seen" value={relativeTime(new Date(firstSeenAt))} />
          <Fact label="Updated" value={relativeTime(new Date(lastUpdatedAt))} />
        </dl>

        {spread.note && (
          <p
            className={`mt-3 border-l-2 py-1 pl-2.5 text-[11.5px] leading-snug text-[var(--foreground-muted)] ${
              spread.note === 'tight'
                ? 'border-[var(--accent-secondary)] bg-[var(--accent-secondary)]/8'
                : 'border-[var(--accent)] bg-[var(--accent)]/6'
            }`}
          >
            {spread.note === 'tight'
              ? 'Coverage arrived in a tight window, consistent with shared wire copy rather than separate reporting.'
              : 'Coverage accumulated over a wide span, consistent with newsrooms reporting separately.'}
          </p>
        )}
      </section>

      {/* ------------------------------------------------ actions */}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => open({ story: { slug, title } })}
          className="pill pill-solid group w-full justify-center"
        >
          <AskSparkle className="transition-transform duration-500 group-hover:rotate-[18deg]" />
          Ask about this story
        </button>
        <div className="flex gap-2">
          <StoryAudioTrigger label="Listen to brief" className="flex-1 justify-center" />
          <ShareMenu
            path={`/story/${slug}`}
            title={title}
            evidence={storyEvidence(independentCount)}
            cardPath={`/story/${slug}/opengraph-image`}
          />
        </div>
        {story && (
          <div className="pt-1">
            <DossierExport story={story} />
          </div>
        )}
      </div>

      {/* ------------------------------------------------ contents */}
      {sections.length > 1 && (
        <nav aria-labelledby="toc-heading" className="border-t border-[var(--border)] pt-4">
          <h2 id="toc-heading" className="eyebrow mb-2.5">
            On this page
          </h2>
          <ol className="relative space-y-0.5 border-l border-[var(--border)]">
            {sections.map((s) => {
              const isActive = s.id === active;
              return (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    aria-current={isActive ? 'location' : undefined}
                    className={`-ml-px block border-l-2 py-1 pl-3 text-[12.5px] transition-all duration-300 ${
                      isActive
                        ? 'border-[var(--foreground)] font-medium text-[var(--foreground)]'
                        : 'border-transparent text-[var(--foreground-muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {s.label}
                  </a>
                </li>
              );
            })}
          </ol>
        </nav>
      )}
    </div>
  );
}

function Fact({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <dt className="text-[11px] text-[var(--foreground-subtle)]">{label}</dt>
      <dd className="font-data mt-0.5 truncate text-[13px] text-[var(--foreground)]" suppressHydrationWarning>
        {value}
      </dd>
    </div>
  );
}
