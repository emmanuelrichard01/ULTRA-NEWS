"use client";

import Link from "next/link";
import { useInfiniteQuery, keepPreviousData } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isToday, isYesterday, differenceInDays } from "date-fns";
import { useInView } from "react-intersection-observer";

import StoryCard from "@/components/StoryCard";
import StoryCardSkeleton from "@/components/StoryCardSkeleton";
import TopicFilter from "@/components/TopicFilter";
import EditionBar from "@/components/EditionBar";
import BeatDeskHeader from "@/components/BeatDeskHeader";
import EditionIntelligenceHeader from "@/components/EditionIntelligenceHeader";
import FrontPage from "@/components/FrontPage";
import { OverlayCard, RankedList } from "@/components/cards";
import { Reveal } from "@/components/EditorialMotion";
import { useAsk } from "@/components/AskProvider";
import { GlassSlidingLens } from "@/components/LiquidGlass";
import TopicInsights from "@/components/TopicInsights";
import WireRail from "@/components/WireRail";
import WireStatus from "@/components/WireStatus";
import { fetchStories } from "@/lib/api";
import type {
  PaginatedResponse,
  StoryDetail,
  TopicPulse,
  TopicPulseResponse,
} from "@/lib/types";
import type {
  WireBriefingSummary,
  WireSourcesSummary,
} from "@/components/WirePulseStrip";
import { CATEGORY_MAP } from "@/lib/types";
import { CORROBORATION_FILTERS } from "@/lib/corroboration";
import type { Edition } from "@/lib/editions";
import { ArrowDown, ArrowRight } from "@/components/icons";

/**
 * FeedPage — renders one edition or beat desk.
 *
 * Opening svh discipline across all four feed surfaces:
 *   - `/` (The Wire): LiveTicker + flush Hero/Moving fastest split inside svh,
 *     Confirmed Triptych below, WirePulseStrip, Gap, BeatActivityStrip,
 *     TopicBrowser, then chronological feed + sticky WireRail.
 *   - `/record`: Single unified EditionBar (inline TopicFilter) + opening svh
 *     split (#01 Best-Corroborated Hero matched flush with Record Intelligence),
 *     Confirmed Triptych (#02–#04) below, then ranked #05+ StoryCards.
 *   - `/developing`: Single unified EditionBar (integrated corroboration +
 *     topic controls) + immediate 2-column desk (ranked #01+ accelerating feed
 *     immediately above the fold, sticky Momentum Radar & Crossing Watch beside).
 *   - `/[category]`: Tightened BeatDeskHeader + opening svh Beat Lead Stage
 *     (Beat Hero + Accelerating/Confirmed rail), then TopicInsights charts
 *     cleanly structured right below, then chronological beat feed.
 *
 * Static ISR stays 100% intact: query params (`?sources=`, `?minSources=`,
 * `?cursor=`) sync via `useSyncExternalStore` after hydration.
 */

export interface FeedPageProps {
  edition: Edition;
  /** Set on topic routes, which reuse The Wire's ordering within one category. */
  category?: string;
  titleOverride?: string;
  taglineOverride?: string;
  /** First page, fetched on the server so it ships inside the HTML. */
  initialStories?: PaginatedResponse<StoryDetail>;
  /**
   * The lead stories. Fetched separately for The Wire, whose own first row is
   * whatever landed most recently rather than anything a reader would lead
   * with.
   */
  leadStories?: StoryDetail[];
  /** Sidebar ranking, for the editions that carry one. */
  momentumStories?: StoryDetail[];
  /**
   * The front page's topic browser, seeded server-side so the block is
   * complete in the first HTML. Present only on The Wire's root route.
   */
  frontPage?: {
    initialTopic: string;
    initialTopicStories: StoryDetail[];
    briefingSummary?: WireBriefingSummary | null;
    sourcesSummary?: WireSourcesSummary | null;
    topicPulse?: TopicPulseResponse | null;
  };
  /** The beat's pulse, on topic pages. */
  topicPulse?: TopicPulse | null;
  /** All beats' pulses for the live 9-beat desk switcher on topic pages. */
  allTopicPulses?: Record<string, TopicPulse> | null;
  /** UTC ISO timestamp when topic pulse data was generated (hydration-safe labels). */
  pulseGeneratedAt?: string | null;
}

function subscribeToLocation(callback: () => void) {
  window.addEventListener("popstate", callback);
  const nav = (window as Window & { navigation?: EventTarget }).navigation;
  nav?.addEventListener("currententrychange", callback);
  return () => {
    window.removeEventListener("popstate", callback);
    nav?.removeEventListener("currententrychange", callback);
  };
}

function getLocationSearch(): string {
  return window.location.search;
}

function getServerLocationSearch(): string {
  return "";
}

function utcDayNumber(date: Date): number {
  return Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) /
      86_400_000
  );
}

/** Date sentinels break the feed into scannable runs, as a broadsheet would. */
function groupStoriesByTime(
  stories: StoryDetail[],
  clientNow: Date | null,
  anchorIso?: string
) {
  const groups: { sentinel: string; stories: StoryDetail[] }[] = [];
  let current = "";
  const refDate =
    clientNow ?? new Date(anchorIso ?? stories[0]?.first_seen_at ?? 0);
  const refUtcDay = utcDayNumber(refDate);

  stories.forEach((story) => {
    const d = new Date(story.first_seen_at);
    let sentinel = "Earlier";
    if (clientNow) {
      if (isToday(d)) sentinel = "Today";
      else if (isYesterday(d)) sentinel = "Yesterday";
      else if (differenceInDays(clientNow, d) <= 7) sentinel = "This week";
    } else {
      const dayDiff = refUtcDay - utcDayNumber(d);
      if (dayDiff <= 0) sentinel = "Today";
      else if (dayDiff === 1) sentinel = "Yesterday";
      else if (dayDiff <= 7) sentinel = "This week";
    }

    if (sentinel !== current) {
      groups.push({ sentinel, stories: [story] });
      current = sentinel;
    } else {
      groups[groups.length - 1].stories.push(story);
    }
  });
  return groups;
}

export default function FeedPage({
  edition,
  category,
  titleOverride,
  taglineOverride,
  initialStories,
  leadStories: serverLeads = [],
  momentumStories = [],
  frontPage,
  topicPulse = null,
  allTopicPulses = null,
  pulseGeneratedAt = null,
}: FeedPageProps) {
  // On a topic page every story is in that topic, so its pill says nothing.
  // Cards show the OTHER topic a story carries instead, which does.
  const inBeat = (story: StoryDetail): StoryDetail =>
    category
      ? {
          ...story,
          categories: (story.categories ?? []).filter((c) => c !== category),
        }
      : story;

  const locationSearch = useSyncExternalStore(
    subscribeToLocation,
    getLocationSearch,
    getServerLocationSearch
  );
  const searchParams = new URLSearchParams(locationSearch);
  const initialCursor = searchParams.get("cursor") || undefined;

  const rawSources =
    searchParams.get("sources") ?? searchParams.get("minSources");
  const parsedSources = rawSources ? Number(rawSources) : NaN;
  const urlMinSources =
    Number.isFinite(parsedSources) && parsedSources >= 1 ? parsedSources : null;

  const [minSourcesOverride, setMinSources] = useState<number | null>(null);
  const [lastSearch, setLastSearch] = useState(locationSearch);
  if (locationSearch !== lastSearch) {
    setLastSearch(locationSearch);
    setMinSources(null);
  }
  const minSources =
    minSourcesOverride ?? urlMinSources ?? edition.minSources ?? 1;

  const [activeCategory, setActiveCategory] = useState<string | undefined>(
    category
  );
  const corrTrackRef = useRef<HTMLDivElement>(null);
  const { open: openAsk } = useAsk();

  const useTimeGroups = edition.sort === "latest";
  const [clientNow, setClientNow] = useState<Date | null>(null);
  useEffect(() => {
    if (!useTimeGroups) return;
    const t = setTimeout(() => setClientNow(new Date()), 0);
    return () => clearTimeout(t);
  }, [useTimeGroups]);

  const availableFilters = CORROBORATION_FILTERS.filter(
    (f) => f.minSources >= edition.floorOutlets
  );
  const effectiveMinSources = Math.max(minSources, edition.floorOutlets);
  const isDefaultView =
    effectiveMinSources ===
      Math.max(edition.minSources ?? 1, edition.floorOutlets) &&
    activeCategory === category;

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    status: queryStatus,
    isPlaceholderData,
  } = useInfiniteQuery({
    queryKey: [
      "stories",
      edition.slug,
      effectiveMinSources,
      activeCategory,
      initialCursor ?? null,
    ],
    queryFn: ({ pageParam = initialCursor }) =>
      fetchStories({
        minSources: effectiveMinSources,
        category: activeCategory,
        cursor: pageParam,
        sort: edition.sort,
      }),
    initialPageParam: initialCursor,
    getNextPageParam: (lastPage) => lastPage.next_cursor || undefined,
    placeholderData: keepPreviousData,
    initialData:
      initialStories && !initialCursor && isDefaultView
        ? { pages: [initialStories], pageParams: [undefined] }
        : undefined,
  });

  const AUTO_PAGES = 2;
  const pagesLoaded = data?.pages.length ?? 0;
  const autoLoad = pagesLoaded < AUTO_PAGES;

  const { ref, inView } = useInView({ rootMargin: "600px" });

  useEffect(() => {
    if (autoLoad && inView && hasNextPage && !isFetchingNextPage)
      fetchNextPage();
  }, [autoLoad, inView, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const stories: StoryDetail[] = data?.pages.flatMap((p) => p.items) ?? [];
  const totalCount = data?.pages[0]?.count ?? 0;

  const isRecord = !category && edition.slug === "record";
  const isDeveloping = !category && edition.slug === "developing";

  const leadStories: StoryDetail[] =
    !edition.showLead || !isDefaultView || initialCursor
      ? []
      : serverLeads.length > 0
      ? serverLeads
      : isRecord && stories.length >= 6
      ? stories.slice(0, 4)
      : stories.slice(0, 1);

  const isFront = Boolean(frontPage) && leadStories.length > 0 && !category;

  const leadSlugs = new Set(leadStories.map((s) => s.slug));
  const feedStories =
    leadSlugs.size > 0
      ? stories.filter((s) => !leadSlugs.has(s.slug))
      : stories;

  const groups = useTimeGroups
    ? groupStoriesByTime(feedStories, clientNow, stories[0]?.first_seen_at)
    : null;

  const activeFilter =
    availableFilters.find((f) => f.minSources === effectiveMinSources) ??
    availableFilters[0];

  const orientation = [
    taglineOverride ?? edition.tagline,
    activeFilter && effectiveMinSources > edition.floorOutlets
      ? activeFilter.hint
      : null,
  ]
    .filter(Boolean)
    .join(" ");

  const showFilters = availableFilters.length > 1;
  const showSidebar = edition.showSidebar && !titleOverride;
  const showRecordIntel =
    isRecord && isDefaultView && !initialCursor && stories.length >= 3;
  const showDevelopingRail =
    isDeveloping && isDefaultView && !initialCursor && stories.length >= 3;
  const showBeatLeadStage =
    Boolean(category) && isDefaultView && !initialCursor && leadStories.length > 0;
  const showRecordLeadStage =
    isRecord && isDefaultView && !initialCursor && leadStories.length > 0;
  const showGenericLeadBlock =
    leadStories.length > 0 &&
    !isFront &&
    !showBeatLeadStage &&
    !showRecordLeadStage;

  // Beat desk opening stage right rail: prefer accelerating beat stories,
  // falling back to secondary confirmed leads so the rail is always meaningful.
  const beatHero = showBeatLeadStage ? leadStories[0] : null;
  const beatMomentumRail = showBeatLeadStage
    ? momentumStories.filter((s) => s.slug !== beatHero?.slug).slice(0, 5)
    : [];
  const beatRailUsesMomentum = beatMomentumRail.length > 0;
  const beatRailStories = beatRailUsesMomentum
    ? beatMomentumRail
    : leadStories.slice(1, 5);
  const beatTriptych = beatRailUsesMomentum ? leadStories.slice(1, 4) : [];

  // Reusable Liquid Glass Corroboration Segmented Track
  const corroborationControl = showFilters ? (
    <div className="flex items-center gap-3">
      <span
        id="corroboration-legend"
        className="text-label hidden text-[var(--foreground-subtle)] sm:block"
      >
        Corroboration
      </span>
      <div
        ref={corrTrackRef}
        role="group"
        aria-labelledby="corroboration-legend"
        aria-label="Filter by corroboration level"
        className="glass-track inline-flex rounded-[var(--radius-pill)] p-1"
      >
        <GlassSlidingLens
          containerRef={corrTrackRef}
          activeKey={effectiveMinSources}
          variant="pill"
        />
        {availableFilters.map((f) => {
          const isActive = effectiveMinSources === f.minSources;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setMinSources(f.minSources)}
              aria-pressed={isActive}
              title={f.hint}
              className={`text-label relative z-[1] flex cursor-pointer items-center gap-2 rounded-[var(--radius-pill)] px-3 py-1.5 transition-[color,transform] duration-200 ease-[var(--ease-out)] active:scale-[0.97] ${
                isActive
                  ? "text-[var(--inverse-foreground)]"
                  : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              }`}
            >
              <span className="flex items-end gap-[2px]" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="w-[2px] rounded-[1px] transition-colors duration-200"
                    style={{
                      height: `${5 + i * 2}px`,
                      backgroundColor:
                        i < f.minSources
                          ? isActive
                            ? "var(--background)"
                            : "var(--foreground-muted)"
                          : isActive
                          ? "color-mix(in srgb, var(--background) 35%, transparent)"
                          : "var(--border-strong)",
                    }}
                  />
                ))}
              </span>
              {f.label}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  const controlsRow = (
    <div
      className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${
        showFilters ? "justify-between" : "justify-start"
      }`}
    >
      {corroborationControl}
      {!category && (
        <TopicFilter
          active={activeCategory}
          onChange={setActiveCategory}
          align={showFilters ? "right" : "left"}
        />
      )}
    </div>
  );

  // On `/record` (!showFilters), TopicFilter folds directly inline beside
  // AskTrigger inside EditionBar; on `/developing`, the corroboration + topic
  // controls embed inside EditionBar's foot so there is only ONE unified header!
  const embedTopicInlineInEditionBar = isRecord && !showFilters && !category;
  const embedControlsInEditionBar = isDeveloping && !category;

  const feedColumn = (
    <div className="min-w-0 flex-1">
      {showGenericLeadBlock && (
        <section aria-label="Lead stories" className="mb-8 space-y-5">
          <OverlayCard
            story={inBeat(leadStories[0])}
            size="hero"
            priority
            timeField={edition.timeField}
            timePrefix={edition.timePrefix}
          />
          {leadStories.length > 1 && (
            <div className="stagger grid gap-5 sm:grid-cols-3">
              {leadStories.slice(1, 4).map((story) => (
                <OverlayCard key={story.slug} story={inBeat(story)} />
              ))}
            </div>
          )}
        </section>
      )}

      {groups ? (
        groups.map((group) => (
          <section key={group.sentinel} className="mb-8">
            <h2 className="section-rule text-label sticky top-[var(--header-h)] z-20 -mx-2 mb-3 flex items-center gap-2.5 bg-[var(--background)]/92 px-2 py-2.5 text-[var(--foreground-subtle)] backdrop-blur-md supports-[backdrop-filter]:bg-[var(--background)]/78">
              <span>{group.sentinel}</span>
              <span className="font-data text-[10px] font-normal tabular-nums text-[var(--foreground-subtle)]/80">
                {group.stories.length}
              </span>
            </h2>
            {group.stories.map((story) => (
              <StoryCard
                key={story.slug}
                variant="standard"
                {...cardProps(inBeat(story), edition)}
              />
            ))}
          </section>
        ))
      ) : (
        <div>
          {feedStories.map((story, i) => (
            <StoryCard
              key={story.slug}
              variant="standard"
              rank={
                edition.showRanks
                  ? i +
                    1 +
                    (showRecordLeadStage || showGenericLeadBlock
                      ? Math.min(leadStories.length, 4)
                      : 0)
                  : undefined
              }
              {...cardProps(inBeat(story), edition)}
            />
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div
      className={`mx-auto w-full min-w-0 ${
        isFront || isRecord || isDeveloping || Boolean(category)
          ? "max-w-[var(--page-max)]"
          : showSidebar
          ? "max-w-6xl"
          : "max-w-5xl"
      }`}
    >
      {isFront && frontPage && (
        <>
          <h1 className="sr-only">Ultra News — The Wire</h1>
          <FrontPage
            leads={leadStories}
            momentum={momentumStories}
            feed={stories}
            initialTopic={frontPage.initialTopic}
            initialTopicStories={frontPage.initialTopicStories}
            briefingSummary={frontPage.briefingSummary}
            sourcesSummary={frontPage.sourcesSummary}
            topicPulse={frontPage.topicPulse}
          />
        </>
      )}

      <div className={`min-w-0 ${isFront ? "mt-14 sm:mt-18" : ""}`}>
        {category ? (
          <BeatDeskHeader
            category={category}
            pulse={topicPulse}
            allPulses={allTopicPulses}
            totalCount={totalCount}
            status={
              edition.showStatus && stories.length > 0 ? (
                <WireStatus stories={stories} totalCount={totalCount} />
              ) : null
            }
            filterHint={
              activeFilter && effectiveMinSources > edition.floorOutlets
                ? activeFilter.hint
                : null
            }
          />
        ) : (
          <EditionBar
            current={edition}
            titleOverride={titleOverride}
            heading={isFront ? "Latest on the wire" : undefined}
            asSection={isFront}
            orientation={orientation}
            status={
              edition.showStatus && stories.length > 0 ? (
                <WireStatus stories={stories} totalCount={totalCount} />
              ) : null
            }
            inlineControl={
              embedTopicInlineInEditionBar ? (
                <TopicFilter
                  active={activeCategory}
                  onChange={setActiveCategory}
                  align="right"
                />
              ) : undefined
            }
            controls={embedControlsInEditionBar ? controlsRow : undefined}
            onAsk={() => openAsk()}
          />
        )}

        {/* ======================================= Beat Desk Opening svh Stage */}
        {showBeatLeadStage && beatHero && (
          <div className="mb-8 space-y-6">
            <section
              aria-label={`${titleOverride ?? category} lead coverage`}
              className={
                beatRailStories.length > 0
                  ? "grid gap-5 lg:grid-cols-[minmax(0,1.42fr)_21.5rem] lg:items-stretch xl:gap-7"
                  : ""
              }
            >
              <Reveal immediate className="min-w-0">
                <OverlayCard
                  story={inBeat(beatHero)}
                  size="hero"
                  priority
                  fillHeight
                  timeField={edition.timeField}
                  timePrefix={edition.timePrefix}
                  className="h-[min(25rem,calc(100svh-var(--header-h)-16rem))] min-h-[20rem] lg:h-[min(32rem,calc(100svh-var(--header-h)-16rem))] lg:min-h-[21rem]"
                />
              </Reveal>

              {beatRailStories.length > 0 && (
                <Reveal immediate index={1} as="aside" className="min-w-0">
                  <div className="flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-5 lg:h-[min(32rem,calc(100svh-var(--header-h)-16rem))] lg:min-h-[21rem]">
                    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
                      <h2 className="font-display text-[23px] leading-none text-[var(--foreground)]">
                        {beatRailUsesMomentum
                          ? `Accelerating in ${titleOverride ?? category}`
                          : "Also confirmed"}
                      </h2>
                      <span className="font-data text-[10px] uppercase tracking-[0.08em] text-[var(--foreground-subtle)]">
                        {beatRailUsesMomentum ? "12h pickup" : "Verified"}
                      </span>
                    </div>

                    <div className="scroll-slim min-h-0 flex-1 overflow-y-auto py-3">
                      <RankedList
                        stories={beatRailStories.map(inBeat)}
                        metric={beatRailUsesMomentum ? "momentum" : "outlets"}
                        limit={4}
                      />
                    </div>

                    <div className="shrink-0 border-t border-[var(--border)] pt-2.5">
                      <Link
                        href="/developing"
                        data-cursor="read"
                        className="group inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
                      >
                        All developing coverage
                        <ArrowRight size={12} className="nudge-arrow" />
                      </Link>
                    </div>
                  </div>
                </Reveal>
              )}
            </section>

            {beatTriptych.length > 0 && (
              <div className="stagger grid gap-5 sm:grid-cols-3">
                {beatTriptych.map((story) => (
                  <OverlayCard key={story.slug} story={inBeat(story)} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Beat Desk Analytics cleanly structured directly below the lead stage */}
        {category && isDefaultView && !initialCursor && (
          <TopicInsights
            category={category}
            stories={stories}
            leads={leadStories}
            momentum={momentumStories}
            totalCount={totalCount}
            pulse={topicPulse}
            pulseGeneratedAt={pulseGeneratedAt}
          />
        )}

        {/* ===================================== The Record Opening svh Stage */}
        {showRecordLeadStage && (
          <div className="mb-8 space-y-6">
            <section
              aria-label="Best-corroborated lead and corroboration analytics"
              className={
                showRecordIntel
                  ? "grid gap-6 lg:grid-cols-[minmax(0,1.42fr)_24rem] lg:items-stretch xl:gap-8"
                  : ""
              }
            >
              <Reveal immediate className="min-w-0">
                <OverlayCard
                  story={leadStories[0]}
                  size="hero"
                  priority
                  fillHeight
                  timeField={edition.timeField}
                  timePrefix={edition.timePrefix}
                  className="h-[min(28rem,calc(100svh-var(--header-h)-12.5rem))] min-h-[22rem] lg:h-[min(36rem,calc(100svh-var(--header-h)-12.5rem))] lg:min-h-[24rem]"
                />
              </Reveal>

              {showRecordIntel && (
                <Reveal immediate index={1} className="min-w-0">
                  <div className="lg:h-[min(36rem,calc(100svh-var(--header-h)-12.5rem))] lg:min-h-[24rem]">
                    <EditionIntelligenceHeader
                      variant="record"
                      layout="rail"
                      stories={stories}
                    />
                  </div>
                </Reveal>
              )}
            </section>

            {leadStories.length > 1 && (
              <Reveal as="section" className="border-t border-[var(--border)] pt-6">
                <h2 className="font-display mb-4 text-[22px] leading-tight text-[var(--foreground)]">
                  Also on The Record
                </h2>
                <div className="stagger grid gap-5 sm:grid-cols-3">
                  {leadStories.slice(1, 4).map((story) => (
                    <OverlayCard
                      key={story.slug}
                      story={story}
                      timeField={edition.timeField}
                      timePrefix={edition.timePrefix}
                    />
                  ))}
                </div>
              </Reveal>
            )}
          </div>
        )}

        {/* Standalone controls bar when not embedded inside EditionBar */}
        {!embedTopicInlineInEditionBar &&
          !embedControlsInEditionBar &&
          (showFilters || !category) && (
            <div className="mb-5">{controlsRow}</div>
          )}

        {/* Refetch activity hairline — zero page-wide dimming */}
        <div className="mb-1 h-px" aria-hidden={!isPlaceholderData}>
          {isPlaceholderData && <div className="progress-hairline" />}
        </div>

        {/* ---------------------------------------------------------- states */}
        {!data && queryStatus !== "error" && (
          <div>
            {edition.showLead && (
              <div className="skeleton mb-6 aspect-[16/10] w-full rounded-[var(--radius-card)]" />
            )}
            {Array.from({ length: 6 }).map((_, i) => (
              <StoryCardSkeleton key={i} variant="standard" />
            ))}
          </div>
        )}

        {queryStatus === "error" && (
          <div className="rounded-[var(--radius-card)] border border-[var(--wire-red)]/30 bg-[var(--wire-red)]/5 p-8 text-center">
            <p className="text-display-sm font-display text-[var(--foreground)]">
              Couldn&rsquo;t reach the wire room
            </p>
            <p className="text-body-sm mt-2 text-[var(--foreground-muted)]">
              The story feed is temporarily unavailable. Refreshing usually
              fixes it.
            </p>
          </div>
        )}

        {/* ------------------------------------------------------------ feed */}
        {queryStatus === "success" && (
          <div>
            {stories.length === 0 ? (
              <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] px-8 py-16 text-center">
                <p className="text-display-sm font-display text-[var(--foreground)]">
                  Nothing here yet
                </p>
                <p className="text-body-sm mx-auto mt-2 max-w-md text-[var(--foreground-muted)]">
                  {effectiveMinSources > edition.floorOutlets
                    ? `No story has reached ${effectiveMinSources} independent outlets${
                        activeCategory
                          ? ` in ${
                              CATEGORY_MAP[activeCategory]?.displayName ??
                              activeCategory
                            }`
                          : ""
                      } yet. Try a lower threshold.`
                    : edition.emptyMessage}
                </p>
                {effectiveMinSources > edition.floorOutlets && (
                  <button
                    type="button"
                    onClick={() => setMinSources(edition.floorOutlets)}
                    className="pill pill-outline mt-5 cursor-pointer"
                  >
                    {availableFilters[0].label}
                  </button>
                )}
              </div>
            ) : showSidebar ? (
              <div className="flex flex-col gap-8 lg:flex-row lg:gap-10">
                {feedColumn}
                <aside className="scroll-slim w-full shrink-0 self-start lg:sticky lg:top-[calc(var(--header-h)+1.25rem)] lg:max-h-[calc(100svh-var(--header-h)-2.5rem)] lg:w-[var(--sidebar-width)] lg:overflow-y-auto">
                  <WireRail
                    leads={serverLeads.length > 0 ? serverLeads : momentumStories}
                  />
                </aside>
              </div>
            ) : showDevelopingRail ? (
              <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_23.5rem] lg:items-start">
                {feedColumn}
                <aside className="scroll-slim min-w-0 lg:sticky lg:top-[calc(var(--header-h)+1.25rem)] lg:max-h-[calc(100svh-var(--header-h)-2.5rem)] lg:overflow-y-auto">
                  <EditionIntelligenceHeader
                    variant="developing"
                    layout="rail"
                    stories={stories}
                  />
                </aside>
              </div>
            ) : (
              feedColumn
            )}

            <div
              ref={ref}
              className="flex flex-col items-center justify-center gap-3 py-10"
            >
              {isFetchingNextPage ? (
                <span className="font-data text-[12px] text-[var(--foreground-subtle)]">
                  Loading more…
                </span>
              ) : hasNextPage ? (
                <>
                  <button
                    type="button"
                    onClick={() => fetchNextPage()}
                    className="pill pill-outline group cursor-pointer"
                  >
                    Load more stories
                    <ArrowDown className="hover-fine-down" />
                  </button>
                  <span className="font-data text-[11px] tabular-nums text-[var(--foreground-subtle)]">
                    {stories.length} of {totalCount.toLocaleString("en-US")}
                  </span>
                </>
              ) : stories.length > 0 ? (
                <span className="text-label text-[var(--foreground-subtle)]">
                  {edition.sort === "latest"
                    ? `End of feed · ${totalCount.toLocaleString("en-US")} stories`
                    : `${stories.length} stories in this edition`}
                </span>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Map an API story onto StoryCard's props, in this edition's terms. */
function cardProps(story: StoryDetail, edition: Edition) {
  return {
    title: story.title,
    slug: story.slug,
    imageUrl: story.image_url,
    imageCandidates: story.image_candidates,
    excerpt: story.summary,
    timestamp:
      edition.timeField === "last_updated_at"
        ? story.last_updated_at
        : story.first_seen_at,
    timestampPrefix: edition.timePrefix,
    sourceCount: story.source_count,
    independentCount: story.independent_count,
    originalReportingCount: story.original_reporting_count,
    epistemic: story.epistemic,
    storylineSlug: story.storyline_slug,
    storylineTitle: story.storyline_title,
    sources: story.sources,
    categories: story.categories,
    framingPreview: story.framing_preview,
    recentOutlets: story.recent_outlets,
    showImage: edition.showImages,
    videoOutlets: story.video_outlets,
  };
}
