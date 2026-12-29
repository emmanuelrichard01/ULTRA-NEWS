"use client";

import Link from 'next/link';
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
  chapter?: string;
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
  const [readPct, setReadPct] = useState(0);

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

  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const doc = document.documentElement;
      const scrollable = Math.max(doc.scrollHeight - window.innerHeight, 1);
      const pct = Math.min(100, Math.max(0, Math.round((window.scrollY / scrollable) * 100)));
      setReadPct(pct);
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  const descriptor = describeCorroboration(independentCount);
  const spread = coverageSpread(firstSeenAt, lastUpdatedAt, independentCount);
  const orig = originalReportingCount ?? independentCount;
  const wireReprints = Math.max(independentCount - orig, 0);
  const origShare = independentCount > 0 ? Math.round((orig / independentCount) * 100) : 100;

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
            className="font-display text-[52px] leading-[0.82] tabular-nums"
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

        {/* Original vs wire ratio mini-bar */}
        {independentCount >= 2 && (
          <div className="mt-3 border-t border-[var(--border)] pt-3">
            <div className="font-data mb-1.5 flex items-center justify-between text-[10.5px] text-[var(--foreground-subtle)]">
              <span>Originality ratio</span>
              <span className="font-medium tabular-nums text-[var(--foreground-muted)]">
                {origShare}% original
              </span>
            </div>
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]">
              <div
                style={{ width: `${origShare}%`, backgroundColor: 'var(--verified-teal)' }}
                className="h-full"
              />
              {wireReprints > 0 && (
                <div
                  style={{ width: `${100 - origShare}%`, backgroundColor: 'var(--signal-amber)' }}
                  className="h-full"
                />
              )}
            </div>
          </div>
        )}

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
            className={`mt-3 rounded-[var(--radius-chip)] border px-2.5 py-2 text-[11.5px] leading-snug text-[var(--foreground-muted)] ${
              spread.note === 'tight'
                ? 'border-[var(--accent-secondary)]/30 bg-[var(--accent-secondary)]/[0.06]'
                : 'border-[var(--accent)]/25 bg-[var(--accent)]/[0.05]'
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
          data-cursor="ask"
          onClick={() => open({ story: { slug, title } })}
          className="pill pill-solid group w-full justify-center"
        >
          <AskSparkle className="transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
          Ask about this story
        </button>
        <div className="flex gap-2">
          <StoryAudioTrigger label="Listen" className="flex-1 justify-center" />
          <ShareMenu
            path={`/story/${slug}`}
            title={title}
            evidence={storyEvidence(independentCount)}
            cardPath={`/story/${slug}/opengraph-image`}
          />
        </div>
        <Link
          href={`/verify?q=${encodeURIComponent(title)}`}
          data-cursor="verify"
          className="pill pill-outline w-full justify-center text-[12px] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
        >
          Verify claim in workbench →
        </Link>
        {story && (
          <div className="pt-0.5">
            <DossierExport story={story} className="w-full justify-center" />
          </div>
        )}
      </div>

      {/* ------------------------------------------------ contents */}
      {sections.length > 1 && (
        <nav aria-labelledby="toc-heading" className="border-t border-[var(--border)] pt-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h2 id="toc-heading" className="eyebrow">
              Dossier chapters
            </h2>
            <span className="font-data text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
              {readPct}%
            </span>
          </div>
          <ol className="relative space-y-0.5 border-l border-[var(--border)]">
            {sections.map((s) => {
              const isActive = s.id === active;
              return (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    aria-current={isActive ? 'location' : undefined}
                    className={`-ml-px flex items-baseline gap-2 border-l-2 py-1 pl-3 text-[12.5px] transition-[color,border-color] duration-200 ${
                      isActive
                        ? 'border-[var(--foreground)] font-medium text-[var(--foreground)]'
                        : 'border-transparent text-[var(--foreground-muted)] hover:border-[var(--border-strong)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {s.chapter && (
                      <span
                        className={`font-data shrink-0 text-[10px] tabular-nums ${
                          isActive ? 'text-[var(--accent)]' : 'text-[var(--foreground-subtle)]'
                        }`}
                      >
                        {s.chapter}
                      </span>
                    )}
                    <span className="min-w-0 truncate">{s.label}</span>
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
