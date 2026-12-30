"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { AskSparkle } from '@/components/AskTrigger';
import { useAsk, type AskMode } from '@/components/AskProvider';
import { GlassSlidingLens } from '@/components/LiquidGlass';
import { ArrowRight } from '@/components/icons';

/**
 * StoryDeck — Interactive 4-Tab Investigation Deck for Story Dossier pages.
 *
 * Replaces a 6,000px vertical wall of stacked forensic charts with a fast,
 * curiosity-driven tabbed workbench:
 *   1. Facts & Timeline   — key facts, event unfolding, corroboration timeline & cadence
 *   2. Claims & Proof     — claim ledger + information cascade lineage graph
 *   3. How Outlets Differ — cross-newsroom framing/omissions + global reach & stance
 *   4. All Sources        — every original dispatch + corrections & methodology
 *
 * Deep-link hashes (`#claims`, `#framing`, `#sources`, `#cascade`, etc.) and
 * sidebar rail jumps automatically activate the matching tab and scroll smoothly.
 */

export type StoryDeckTabId = 'facts' | 'claims' | 'framing' | 'sources';

export interface StoryDeckTabSpec {
  id: StoryDeckTabId;
  label: string;
  shortLabel: string;
  badge?: string | null;
  compactBadge?: string | null;
  alertBadge?: boolean;
  teaser: string;
  content: ReactNode;
}

const HASH_TO_TAB: Record<string, StoryDeckTabId> = {
  facts: 'facts',
  unfolding: 'facts',
  corroboration: 'facts',
  cadence: 'facts',
  claims: 'claims',
  cascade: 'claims',
  framing: 'framing',
  constellation: 'framing',
  sources: 'sources',
  methodology: 'sources',
};

export const STORY_DECK_EVENT = 'ultranews:story-deck-tab';

export function dispatchStoryDeckTab(tab: StoryDeckTabId, anchorId?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(STORY_DECK_EVENT, {
      detail: { tab, anchorId },
    })
  );
}

interface StoryDeckProps {
  slug: string;
  title: string;
  tabs: StoryDeckTabSpec[];
  hasDiscrepancies?: boolean;
  hasOpenQuestions?: boolean;
  outletCount: number;
}

export default function StoryDeck({
  slug,
  title,
  tabs,
  hasDiscrepancies = false,
  hasOpenQuestions = false,
  outletCount,
}: StoryDeckProps) {
  const { open } = useAsk();
  const trackRef = useRef<HTMLDivElement>(null);
  const deckRef = useRef<HTMLElement>(null);

  const validTabIds = useMemo(() => new Set(tabs.map((t) => t.id)), [tabs]);
  const [activeTab, setActiveTab] = useState<StoryDeckTabId>(tabs[0]?.id ?? 'facts');

  const activateTab = useCallback(
    (next: StoryDeckTabId, opts?: { scrollToDeck?: boolean; anchorId?: string }) => {
      if (!validTabIds.has(next)) return;
      setActiveTab(next);

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('ultranews:story-deck-active', { detail: { tab: next } })
        );
      }

      if (opts?.anchorId) {
        window.requestAnimationFrame(() => {
          const target = document.getElementById(opts.anchorId!);
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          } else {
            deckRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        });
      } else if (opts?.scrollToDeck && deckRef.current) {
        const rect = deckRef.current.getBoundingClientRect();
        if (rect.top < 112 || rect.top > window.innerHeight * 0.65) {
          deckRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }
    },
    [validTabIds]
  );

  // Sync with URL hash on load / hashchange and with StoryRail click events
  useEffect(() => {
    const syncHash = () => {
      const hash = window.location.hash.replace(/^#/, '').trim().toLowerCase();
      if (!hash) return;
      const mapped = HASH_TO_TAB[hash];
      if (mapped && validTabIds.has(mapped)) {
        activateTab(mapped, { anchorId: hash });
      }
    };
    syncHash();

    const onDeckEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: StoryDeckTabId; anchorId?: string }>).detail;
      if (detail?.tab && validTabIds.has(detail.tab)) {
        activateTab(detail.tab, {
          scrollToDeck: !detail.anchorId,
          anchorId: detail.anchorId,
        });
      }
    };

    window.addEventListener('hashchange', syncHash);
    window.addEventListener(STORY_DECK_EVENT, onDeckEvent);
    return () => {
      window.removeEventListener('hashchange', syncHash);
      window.removeEventListener(STORY_DECK_EVENT, onDeckEvent);
    };
  }, [validTabIds, activateTab]);

  if (tabs.length === 0) return null;

  const currentIdx = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeTab)
  );
  const currentTab = tabs[currentIdx] ?? tabs[0];
  const nextTab = tabs[(currentIdx + 1) % tabs.length];

  const quickPrompts: { label: string; query: string; mode: AskMode }[] = [
    ...(hasDiscrepancies || outletCount >= 2
      ? [
          {
            label: 'Where do outlets disagree?',
            query: 'Where does reporting disagree or differ in framing across newsrooms?',
            mode: 'framing' as AskMode,
          },
        ]
      : []),
    ...(hasOpenQuestions || outletCount >= 1
      ? [
          {
            label: 'What is still unconfirmed?',
            query: 'What details in this story are still unconfirmed or rely on a single source?',
            mode: 'verify' as AskMode,
          },
        ]
      : []),
    {
      label: 'Who broke it & what changed?',
      query: 'Put key developments in order: who broke this first and what changed in later reports?',
      mode: 'timeline' as AskMode,
    },
  ].slice(0, 3);

  return (
    <section
      ref={deckRef}
      id="story-deck"
      aria-label="Interactive story investigation deck"
      className="scroll-mt-[calc(var(--header-h)+3.25rem)] space-y-5"
    >
      {/* 1-Click Curiosity Prompts — instant Wire Room interrogation scoped to this story */}
      <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-[var(--border)] bg-[var(--surface)]/75 px-3.5 py-2.5">
        <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--foreground-muted)]">
          <AskSparkle className="text-[var(--accent)]" />
          <span>Ask about this story:</span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {quickPrompts.map((p) => (
            <button
              key={p.label}
              type="button"
              data-cursor="ask"
              onClick={() =>
                open({
                  story: { slug, title },
                  query: p.query,
                  mode: p.mode,
                })
              }
              className="group inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--foreground)] transition-[border-color,box-shadow] duration-150 hover:border-[var(--border-hover)] hover:shadow-[var(--shadow-sm)]"
            >
              <span>{p.label}</span>
              <ArrowRight
                size={10}
                className="nudge-arrow text-[var(--foreground-subtle)] group-hover:text-[var(--foreground)]"
              />
            </button>
          ))}
        </div>
      </div>

      {/* Sticky 4-Tab Investigation Deck Switcher — clears StickyStoryNav (44px) cleanly */}
      <div className="sticky top-[calc(var(--header-h)+3rem)] z-20 -mx-0.5 rounded-[16px] border border-[var(--border)] bg-[var(--glass-bg-strong)] p-1 shadow-[var(--shadow-sm)] backdrop-blur-xl sm:-mx-1 sm:p-1.5">
        <div
          ref={trackRef}
          role="tablist"
          aria-label="Explore this story by lens"
          className="glass-track pb-scrollbar relative flex items-center gap-0.5 overflow-x-auto rounded-[var(--radius-pill)] p-[3px] sm:gap-1"
        >
          <GlassSlidingLens containerRef={trackRef} activeKey={activeTab} variant="pill" />
          {tabs.map((tab) => {
            const selected = tab.id === activeTab;
            const mobileBadge = tab.compactBadge !== undefined ? tab.compactBadge : tab.badge;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                id={`story-tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`story-panel-${tab.id}`}
                onClick={() => activateTab(tab.id, { scrollToDeck: true })}
                className={`relative z-[1] flex flex-1 shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-[var(--radius-pill)] px-2 py-2 text-[11.5px] font-medium leading-none transition-colors duration-150 sm:gap-1.5 sm:px-3 sm:text-[12.5px] ${
                  selected
                    ? 'text-[var(--inverse-foreground)]'
                    : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.shortLabel}</span>
                {tab.badge && (
                  <span
                    className={`font-data hidden rounded-full px-1.5 py-[2px] text-[10px] leading-none tabular-nums sm:inline-block ${
                      selected
                        ? 'bg-white/18 text-[var(--inverse-foreground)]'
                        : tab.alertBadge
                          ? 'bg-[var(--wire-red)]/12 font-semibold text-[var(--wire-red)]'
                          : 'bg-[var(--surface-elevated)] text-[var(--foreground-subtle)]'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
                {mobileBadge && (
                  <span
                    className={`font-data inline-block rounded-full px-1.5 py-[2px] text-[9.5px] leading-none tabular-nums sm:hidden ${
                      selected
                        ? 'bg-white/18 text-[var(--inverse-foreground)]'
                        : tab.alertBadge
                          ? 'bg-[var(--wire-red)]/12 font-semibold text-[var(--wire-red)]'
                          : 'bg-[var(--surface-elevated)] text-[var(--foreground-subtle)]'
                    }`}
                  >
                    {mobileBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Tab Content Panel */}
      <div
        key={currentTab.id}
        id={`story-panel-${currentTab.id}`}
        role="tabpanel"
        aria-labelledby={`story-tab-${currentTab.id}`}
        className="space-y-8 pt-2 motion-safe:animate-[fade-in_160ms_var(--ease-out)_both]"
      >
        {currentTab.content}

        {/* Curiosity Nudge Footer — keeps readers flowing effortlessly to the next lens */}
        {tabs.length > 1 && nextTab && nextTab.id !== currentTab.id && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-3.5">
            <div className="min-w-0">
              <p className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                Up next in this dossier
              </p>
              <p className="mt-0.5 text-[13.5px] font-medium text-[var(--foreground)]">
                {nextTab.teaser}
              </p>
            </div>
            <button
              type="button"
              onClick={() => activateTab(nextTab.id, { scrollToDeck: true })}
              className="pill pill-solid group shrink-0 !px-3.5 !py-2 text-[12px]"
            >
              <span>{nextTab.label}</span>
              <ArrowRight size={12} className="nudge-arrow" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
