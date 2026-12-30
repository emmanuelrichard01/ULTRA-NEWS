"use client";

import { useCallback, useEffect, useState } from 'react';

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk } from '@/components/AskProvider';
import CorroborationMeter from '@/components/CorroborationMeter';
import {
  EvidenceLensToggle,
  InfoExplainer,
  useEvidenceLens,
} from '@/components/EvidenceLensProvider';
import { CheckIcon } from '@/components/icons';
import SourceLogo from '@/components/SourceLogo';
import { EpistemicGauge } from './EpistemicGauge';
import { StoryAudioTrigger } from './StoryAudioPlayer';
import { dispatchStoryDeckTab, type StoryDeckTabId } from './StoryDeck';
import { VerificationReceiptTrigger } from './VerificationReceiptModal';
import { describeCorroboration } from '@/lib/corroboration';
import { coverageSpread } from '@/lib/spread';
import { relativeTime } from '@/lib/time';
import type { StoryDetailFull } from '@/lib/types';

export interface RailDeckItem {
  id: StoryDeckTabId;
  label: string;
  badge?: string | null;
  alertBadge?: boolean;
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
  deckItems: RailDeckItem[];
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
  deckItems,
  story,
}: StoryRailProps) {
  const { open } = useAsk();
  const { isMath } = useEvidenceLens();
  const [activeTab, setActiveTab] = useState<StoryDeckTabId>(deckItems[0]?.id ?? 'facts');
  const [readPct, setReadPct] = useState(0);
  const [copiedHash, setCopiedHash] = useState(false);

  // Stay synced with StoryDeck active tab
  useEffect(() => {
    const onActive = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: StoryDeckTabId }>).detail?.tab;
      if (tab) setActiveTab(tab);
    };
    window.addEventListener('ultranews:story-deck-active', onActive);
    return () => window.removeEventListener('ultranews:story-deck-active', onActive);
  }, []);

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

  const proofHash = story?.proof_hash || story?.verification_receipt?.proof_hash || null;

  const handleCopyProofHash = useCallback(async () => {
    if (!proofHash) return;
    try {
      await navigator.clipboard.writeText(proofHash);
      setCopiedHash(true);
      window.setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = proofHash;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopiedHash(true);
        window.setTimeout(() => setCopiedHash(false), 1800);
      } finally {
        document.body.removeChild(ta);
      }
    }
  }, [proofHash]);

  const descriptor = describeCorroboration(independentCount);
  const spread = coverageSpread(firstSeenAt, lastUpdatedAt, independentCount);
  const orig = originalReportingCount ?? story?.original_reporting_count ?? independentCount;
  const wireReprints =
    story?.cascade?.collapsed_wire_count ??
    story?.wire_reprints ??
    Math.max(independentCount - orig, 0);
  const origDenominator = Math.max(orig + wireReprints, 1);
  const origShare = Math.round((orig / origDenominator) * 100);

  return (
    <div className="space-y-3">
      {/* ------------------------------------------------ At a glance */}
      <section
        aria-labelledby="glance-heading"
        className="rounded-[14px] border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 shadow-[var(--shadow-sm)]"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="glance-heading" className="eyebrow">
            At a glance
          </h2>
          <EvidenceLensToggle size="xs" />
        </div>

        {/* Hero independent newsroom count */}
        <div className="mt-2.5 flex items-end gap-2.5">
          <span
            className="font-display text-[40px] font-semibold leading-[0.84] tabular-nums tracking-[-0.03em]"
            style={{ color: `var(${descriptor.colorVar})` }}
          >
            {independentCount}
          </span>
          <div className="pb-0.5">
            <p className="text-[12.5px] font-medium leading-tight text-[var(--foreground)]">
              independent {independentCount === 1 ? 'newsroom' : 'newsrooms'}
            </p>
            <CorroborationMeter
              outlets={independentCount}
              size="sm"
              showLabel={false}
              className="mt-1"
            />
          </div>
        </div>

        <p className="mt-2 text-[12px] leading-snug text-[var(--foreground-muted)]">
          {descriptor.description(independentCount)}
        </p>

        {/* Newsroom agreement bar (Plain English by default; (b, u, d, K) in Math mode) */}
        {story?.epistemic && (
          <div className="mt-2.5 border-t border-[var(--border)] pt-2.5">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-data text-[10px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
                {isMath ? 'Epistemic opinion' : 'Newsroom agreement'}
              </span>
              <InfoExplainer
                label="What does newsroom agreement mean?"
                title="Newsroom agreement"
                align="right"
              >
                <p>
                  Measures how much of this story is independently confirmed versus still open or
                  contradicted — after stripping out wire reprints.
                </p>
                <p>Toggle <strong>Math</strong> above anytime to view the exact Subjective Logic scores.</p>
              </InfoExplainer>
            </div>
            <EpistemicGauge opinion={story.epistemic} variant="compact" className="w-full" />
          </div>
        )}

        {/* Original vs wire copy ratio */}
        {independentCount >= 2 && (
          <div className="mt-2.5 border-t border-[var(--border)] pt-2.5">
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1.5 text-[var(--foreground-subtle)]">
                <span>Original vs. wire</span>
                <InfoExplainer
                  label="How wire reprints are handled"
                  title="Original reporting vs. wire copy"
                  align="right"
                >
                  <p>
                    When multiple outlets republish the same AP, Reuters, or AFP wire dispatch,
                    Ultra News collapses those copies into <strong>1 origin</strong> so reprints
                    never inflate confirmation.
                  </p>
                </InfoExplainer>
              </span>
              <span className="font-data font-medium tabular-nums text-[var(--foreground)]">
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
            <p className="font-data mt-1 text-[10px] tabular-nums text-[var(--foreground-subtle)]">
              {orig} original {orig === 1 ? 'desk' : 'desks'}
              {wireReprints > 0
                ? ` · ${wireReprints} wire ${wireReprints === 1 ? 'reprint' : 'reprints'} collapsed`
                : ' · no wire reprints'}
            </p>
          </div>
        )}

        {/* Concise Scannable Fact Grid */}
        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[var(--border)] pt-2.5">
          <Fact
            label="First reported by"
            value={brokenBy ?? '—'}
            wide
            logoName={brokenBy ?? undefined}
          />
          <Fact label="Reporting span" value={spread.hours > 0 ? spread.label : 'Initial report'} />
          <Fact label="Articles tracked" value={articleCount.toLocaleString()} />
          <Fact label="First seen" value={relativeTime(new Date(firstSeenAt))} />
          <Fact label="Updated" value={relativeTime(new Date(lastUpdatedAt))} />
        </dl>

        {spread.note && (
          <p
            className={`mt-2.5 rounded-[7px] border-l-2 py-1 pl-2 pr-1.5 text-[11px] leading-snug text-[var(--foreground-muted)] ${
              spread.note === 'tight'
                ? 'border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.06]'
                : 'border-[var(--verified-teal)] bg-[var(--verified-teal)]/[0.05]'
            }`}
          >
            {spread.note === 'tight'
              ? 'Published in a tight burst — typical of outlets picking up one shared wire dispatch.'
              : 'Newsrooms joined steadily over time — strong sign of separate independent reporting.'}
          </p>
        )}

        {/* Verification Receipt + Optional Math Hash Drawer */}
        <div className="mt-2.5 space-y-1.5 border-t border-[var(--border)] pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <VerificationReceiptTrigger
              receipt={story?.verification_receipt}
              slug={slug}
              title={title}
              compact
            />
            <a
              href={`/story/${slug}.md`}
              title={`Open clean Markdown dossier (/story/${slug}.md)`}
              className="font-data text-[10.5px] text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-2 transition-colors hover:text-[var(--foreground)]"
            >
              Markdown
            </a>
          </div>

          {isMath && proofHash && (
            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[var(--border)] bg-[var(--surface)]/75 px-2.5 py-1.5">
              <code
                title={proofHash}
                className="font-data min-w-0 truncate text-[10px] tabular-nums text-[var(--foreground-muted)]"
              >
                sha256:{proofHash.slice(0, 12)}…
              </code>
              <button
                type="button"
                onClick={() => void handleCopyProofHash()}
                aria-label="Copy SHA-256 proof hash"
                className="font-data inline-flex shrink-0 cursor-pointer items-center gap-1 text-[10px] font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
              >
                {copiedHash ? (
                  <>
                    <CheckIcon size={10} className="text-[var(--verified-teal)]" />
                    <span className="text-[var(--verified-teal)]">Copied</span>
                  </>
                ) : (
                  <span>Copy</span>
                )}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ---------------------------------- Interactive Dossier Lens Switcher */}
      {deckItems.length > 0 && (
        <nav
          aria-labelledby="explore-dossier-heading"
          className="rounded-[14px] border border-[var(--border)] bg-[var(--surface-elevated)] p-3"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h2 id="explore-dossier-heading" className="eyebrow">
              Explore dossier
            </h2>
            <span className="font-data text-[10px] tabular-nums text-[var(--foreground-subtle)]">
              {readPct}% read
            </span>
          </div>

          <div
            className="mb-2 h-1 w-full overflow-hidden rounded-full bg-[var(--surface-sunken)]"
            aria-hidden="true"
          >
            <div
              style={{ width: `${readPct}%` }}
              className="h-full rounded-full bg-[var(--verified-teal)] transition-[width] duration-150"
            />
          </div>

          <ul className="space-y-0.5">
            <li>
              <a
                href="#brief"
                className="flex items-center justify-between rounded-[7px] px-2 py-1 text-[12px] text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
              >
                <span>The Brief &amp; Consensus</span>
                <span className="font-data text-[10px] text-[var(--foreground-subtle)]">Top</span>
              </a>
            </li>
            {deckItems.map((item) => {
              const isSelected = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => dispatchStoryDeckTab(item.id)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2 py-1 text-left text-[12px] transition-colors ${
                      isSelected
                        ? 'bg-[var(--surface)] font-semibold text-[var(--foreground)]'
                        : 'text-[var(--foreground-muted)] hover:bg-[var(--surface)]/70 hover:text-[var(--foreground)]'
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.badge && (
                      <span
                        className={`font-data shrink-0 rounded-full px-1.5 py-[1px] text-[10px] tabular-nums ${
                          item.alertBadge
                            ? 'bg-[var(--wire-red)]/12 font-semibold text-[var(--wire-red)]'
                            : 'text-[var(--foreground-subtle)]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      {/* ------------------------------------------------ Sticky Quick Actions */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-cursor="ask"
          onClick={() => open({ story: { slug, title } })}
          className="pill pill-solid group flex-1 justify-center !py-1.5 text-[12px]"
        >
          <AskSparkle className="transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
          Ask AI
        </button>
        <StoryAudioTrigger label="Listen" className="flex-1 justify-center !py-1.5 text-[12px]" />
      </div>
    </div>
  );
}

function Fact({
  label,
  value,
  wide = false,
  logoName,
}: {
  label: string;
  value: string;
  wide?: boolean;
  logoName?: string;
}) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <dt className="text-[10.5px] leading-tight text-[var(--foreground-subtle)]">{label}</dt>
      <dd
        className="font-data mt-0.5 flex items-center gap-1.5 truncate text-[12px] font-medium leading-tight text-[var(--foreground)]"
        suppressHydrationWarning
      >
        {logoName && <SourceLogo name={logoName} size="sm" />}
        <span className="truncate">{value}</span>
      </dd>
    </div>
  );
}
