"use client";

import { useCallback, useEffect, useState } from 'react';

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk } from '@/components/AskProvider';
import CorroborationMeter from '@/components/CorroborationMeter';
import { CheckIcon } from '@/components/icons';
import SourceLogo from '@/components/SourceLogo';
import { EpistemicGauge } from './EpistemicGauge';
import { StoryAudioTrigger } from './StoryAudioPlayer';
import { VerificationReceiptTrigger } from './VerificationReceiptModal';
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

const FORENSIC_JUMPS: readonly { id: string; label: string }[] = [
  { id: 'cascade', label: 'Cascade' },
  { id: 'epistemic', label: 'Epistemic' },
  { id: 'framing', label: 'Framing' },
  { id: 'claims', label: 'Claims' },
];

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
  const [copiedHash, setCopiedHash] = useState(false);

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

  const sectionIdSet = new Set(sections.map((s) => s.id));
  const quickJumps = FORENSIC_JUMPS.filter((item) => sectionIdSet.has(item.id));

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------ at a glance */}
      <section
        aria-labelledby="glance-heading"
        className="border border-[var(--border)] border-t-2 border-t-[var(--foreground)] bg-[var(--surface-elevated)] p-4"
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

        {/* Compact Subjective Logic epistemic readout when present */}
        {story?.epistemic && (
          <div className="mt-3 border-t border-[var(--border)] pt-3">
            <div className="font-data mb-1.5 text-[10px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
              Epistemic opinion
            </div>
            <EpistemicGauge opinion={story.epistemic} variant="compact" className="w-full" />
          </div>
        )}

        {/* Original vs wire ratio mini-bar */}
        {independentCount >= 2 && (
          <div className="mt-3 border-t border-[var(--border)] pt-3">
            <div className="font-data mb-1.5 flex items-center justify-between text-[10.5px] text-[var(--foreground-subtle)]">
              <span>Originality ratio</span>
              <span className="font-medium tabular-nums text-[var(--foreground-muted)]">
                {origShare}% original
              </span>
            </div>
            <div className="flex h-1.5 w-full overflow-hidden rounded-[1px] bg-[var(--surface-sunken)]">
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
          <Fact label="Broke it" value={brokenBy ?? '—'} wide logoName={brokenBy ?? undefined} />
          <Fact label="First seen" value={relativeTime(new Date(firstSeenAt))} />
          <Fact label="Updated" value={relativeTime(new Date(lastUpdatedAt))} />
        </dl>

        {/* Cryptographic Verification Receipt + Proof Hash Copy */}
        <div className="mt-3.5 space-y-2 border-t border-[var(--border)] pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <VerificationReceiptTrigger
              receipt={story?.verification_receipt}
              slug={slug}
              title={title}
              compact
            />
            <a
              href={`/story/${slug}.md`}
              title={`Open citation-ready Markdown dossier (/story/${slug}.md)`}
              className="font-data text-[10.5px] text-[var(--foreground-muted)] underline decoration-[var(--border-strong)] underline-offset-2 transition-colors duration-150 hover:text-[var(--foreground)]"
            >
              dossier.md
            </a>
          </div>
          {proofHash && (
            <div className="flex items-center justify-between gap-2 bg-[var(--surface)]/75 px-2 py-1.5">
              <code
                title={proofHash}
                className="font-data min-w-0 truncate text-[10.5px] tabular-nums text-[var(--foreground-muted)]"
              >
                sha256:{proofHash.slice(0, 12)}…
              </code>
              <button
                type="button"
                onClick={() => void handleCopyProofHash()}
                aria-label="Copy SHA-256 proof hash"
                className="font-data inline-flex shrink-0 cursor-pointer items-center gap-1 text-[10px] font-medium text-[var(--foreground-muted)] transition-colors duration-150 hover:text-[var(--foreground)]"
              >
                {copiedHash ? (
                  <>
                    <CheckIcon size={10} className="text-[var(--verified-teal)]" />
                    <span className="text-[var(--verified-teal)]">Copied</span>
                  </>
                ) : (
                  <span>Copy hash</span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Quick Forensic Jump Links */}
        {quickJumps.length > 0 && (
          <div className="mt-3.5 border-t border-[var(--border)] pt-3">
            <span className="font-data block text-[10px] uppercase tracking-[0.07em] text-[var(--foreground-subtle)]">
              Forensic jumps
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {quickJumps.map((jump) => {
                const isCurrent = active === jump.id;
                return (
                  <a
                    key={jump.id}
                    href={`#${jump.id}`}
                    className={`font-data rounded-[var(--radius-chip)] border px-2 py-0.5 text-[10.5px] transition-[color,border-color,background-color] duration-150 ${
                      isCurrent
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] font-medium text-[var(--background)]'
                        : 'border-[var(--border)] bg-[var(--surface)]/60 text-[var(--foreground-muted)] hover:border-[var(--foreground)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {jump.label}
                  </a>
                );
              })}
            </div>
          </div>
        )}

        {spread.note && (
          <p
            className={`mt-3.5 border-l-2 py-1.5 pl-2.5 text-[11.5px] leading-snug text-[var(--foreground-muted)] ${
              spread.note === 'tight'
                ? 'border-[var(--signal-amber)] bg-[var(--signal-amber)]/[0.06]'
                : 'border-[var(--verified-teal)] bg-[var(--verified-teal)]/[0.05]'
            }`}
          >
            {spread.note === 'tight'
              ? 'Coverage arrived in a tight window, consistent with shared wire copy rather than separate reporting.'
              : 'Coverage accumulated over a wide span, consistent with newsrooms reporting separately.'}
          </p>
        )}
      </section>

      {/* ------------------------------------------------ contents */}
      {sections.length > 1 && (
        <nav aria-labelledby="toc-heading" className="border-t border-[var(--border)] pt-4">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h2 id="toc-heading" className="eyebrow">
              On this page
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
                    <span className="min-w-0 truncate">{s.label}</span>
                  </a>
                </li>
              );
            })}
          </ol>
        </nav>
      )}

      {/* ------------------------------------------------ compact sticky actions */}
      <div className="flex items-center gap-2 border-t border-[var(--border)] pt-4">
        <button
          type="button"
          data-cursor="ask"
          onClick={() => open({ story: { slug, title } })}
          className="pill pill-solid group flex-1 justify-center !py-2 text-[12.5px]"
        >
          <AskSparkle className="transition-transform duration-500 [@media(hover:hover)_and_(pointer:fine)]:group-hover:rotate-[18deg]" />
          Ask
        </button>
        <StoryAudioTrigger label="Listen" className="flex-1 justify-center text-[12.5px]" />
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
      <dt className="text-[11px] text-[var(--foreground-subtle)]">{label}</dt>
      <dd
        className="font-data mt-0.5 flex items-center gap-1.5 truncate text-[13px] text-[var(--foreground)]"
        suppressHydrationWarning
      >
        {logoName && <SourceLogo name={logoName} size="sm" />}
        <span className="truncate">{value}</span>
      </dd>
    </div>
  );
}
