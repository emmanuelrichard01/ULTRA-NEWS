/**
 * ULTRA-NEWS V3 — Shared TypeScript Types
 *
 * Single source of truth for all API response interfaces.
 * Import from here — never duplicate type definitions in page files.
 */

// ==========================================================================
// Story Types
// ==========================================================================

export interface StoryDetail {
  id: number;
  title: string;
  slug: string;
  summary: string;
  first_seen_at: string;
  last_updated_at: string;
  source_count: number;
  independent_count: number;
  /** Distinct publishers contributing non-syndicated original reporting. */
  original_reporting_count?: number;
  velocity_score: number;
  status: 'wire' | 'developing' | 'corroborated';
  image_url: string | null;
  categories: string[];
  sources: string[];
  framing_preview?: { source: string; title: string; url: string }[];
  /**
   * Independent outlets that picked the story up inside the momentum window.
   * Present only for the Developing edition (`sort=momentum`).
   */
  recent_outlets?: number | null;
  /**
   * Independent publishers whose coverage of this story includes video.
   * Counted like corroboration: two feeds from one newsroom count once.
   */
  video_outlets?: number;
}

export interface StoryArticle {
  id: number;
  title: string;
  slug: string;
  url: string;
  excerpt: string;
  image_url?: string;
  /** Set when the publisher's article carries video. Link to `url`, never play this. */
  video_url?: string | null;
  published_date: string;
  /** True when detected as syndicated wire copy or near-duplicate reprint in this cluster. */
  is_syndicated?: boolean;
  /** Detected upstream wire credit (e.g. 'AP', 'Reuters', 'AFP', 'NAN'), if any. */
  wire_credit?: string | null;
  source: {
    name: string;
    /**
     * Publisher identity — the unit corroboration is counted in.
     *
     * Distinct from `name`, and the difference is the whole rule: "BBC News"
     * and "BBC World" are two feed names and one newsroom. Anything deriving a
     * count of independent outlets must group on this, or it will report two
     * confirmations where the backend counted one.
     *
     * Optional because older cached payloads predate the field; group on
     * `publisher ?? name` and the worst case is the previous behaviour.
     */
    publisher?: string;
    source_type?: 'news' | 'primary' | string;
  };
}

export interface AISummary {
  consensus_lead: string;
  outlet_claims: { source: string; claim: string }[];
  discrepancies: string[];
  /** What the coverage explicitly leaves unresolved. Absent on older briefs. */
  open_questions?: string[];
  /** Concrete facts, each with every outlet in the cluster that states it. */
  key_facts?: { fact: string; sources: string[] }[];
  /** Dated developments as the reporting gives them, in order. */
  timeline?: { when: string; event: string; source: string }[];
  /** Questions this reporting can answer — each opens a scoped Ask. */
  suggested_questions?: string[];
  primary_alignment?: string;
  model?: string;
  synthesized_at?: string;
  articles_count?: number;
  synthesis_type?: string;
}

export interface StoryDetailFull extends Omit<StoryDetail, 'sources' | 'image_url'> {
  articles: StoryArticle[];
  ai_summary?: AISummary | null;
  synthesis_status?: 'idle' | 'pending' | 'completed' | 'failed';
  synthesized_at?: string | null;
}

// ==========================================================================
// Article Types
// ==========================================================================

export interface ArticleDetail {
  id: number;
  title: string;
  slug: string;
  url: string;
  image_url: string | null;
  excerpt: string;
  published_date: string;
  source: { name: string };
  story_slug: string | null;
  story_source_count: number;
  story_status: string;
  categories?: string[];
}

// ==========================================================================
// Source Types
// ==========================================================================

export interface SourceInfo {
  name: string;
  /**
   * The newsroom behind this feed. Several feeds can share one — "BBC News"
   * and "BBC World" are two feeds and one publisher — so any count of
   * newsrooms must be taken over this, never over `name`.
   */
  publisher_domain?: string;
  url: string;
  source_type: string;
  /**
   * Ingestion health, classified by the API from failure count and how long
   * since the last SUCCESSFUL fetch. `pending` means registered but not yet
   * fetched — distinct from failing, which a freshly-seeded registry is not.
   */
  health: 'active' | 'stale' | 'failing' | 'pending';
  tier: number;
  tier_label: string;
  region: string;
  region_label: string;
  is_active: boolean;
  last_fetched_at: string | null;
  consecutive_failures: number;
  articles_broken_first: number;
  corroboration_rate: number;
  article_count: number;
}

// ==========================================================================
// Pagination
// ==========================================================================

export interface PaginatedResponse<T> {
  items: T[];
  next_cursor?: string | null;
  count: number;
}

// ==========================================================================
// Category
// ==========================================================================

export interface CategoryInfo {
  slug: string;
  displayName: string;
  description: string;
}

/**
 * Topic taxonomy — must mirror TOPICS in backend/core/topics.py, which is where
 * the classifier's prototypes live and where Category rows are seeded from.
 *
 * Changes from the previous list, driven by measurement on the live corpus:
 *   - `art` is gone. It held 2 articles out of 619; visual art now sits inside
 *     Culture, which also absorbs the old `entertainment` slug.
 *   - `climate` is new. Environment and energy coverage was previously split
 *     between Science and World, which buried a whole beat.
 */
export const CATEGORY_MAP: Record<string, CategoryInfo> = {
  world: { slug: 'world', displayName: 'World', description: 'Diplomacy, conflict, and international affairs.' },
  politics: { slug: 'politics', displayName: 'Politics', description: 'Elections, government, policy and power.' },
  business: { slug: 'business', displayName: 'Business', description: 'Markets, companies, and the economy.' },
  tech: { slug: 'tech', displayName: 'Technology', description: 'Software, hardware, AI and the digital world.' },
  science: { slug: 'science', displayName: 'Science', description: 'Research, discovery and the natural world.' },
  climate: { slug: 'climate', displayName: 'Climate', description: 'Environment, energy and the changing planet.' },
  health: { slug: 'health', displayName: 'Health', description: 'Medicine, public health and wellbeing.' },
  culture: { slug: 'culture', displayName: 'Culture', description: 'Film, music, art and the cultural conversation.' },
  sports: { slug: 'sports', displayName: 'Sports', description: 'Competition, athletes and the global arena.' },
};

/** The identity hue of a beat, as a CSS value. */
export function topicHue(slug: string): string {
  return CATEGORY_MAP[slug] ? `var(--topic-${slug})` : 'var(--foreground-subtle)';
}

/** One beat's pulse — see backend/core/services/topic_pulse.py. */
export interface TopicPulse {
  today: number;
  confirmed_today: number;
  daily_average: number;
  /** today / daily_average - 1; null when there is no norm to compare against. */
  change: number | null;
  /** Seven daily counts, oldest first; the last is today. */
  days: number[];
  leading: { slug: string; title: string; independent_count: number } | null;
  related: string[];
}

export interface TopicPulseResponse {
  generated_at: string;
  topics: Record<string, TopicPulse>;
}

// ==========================================================================
// Briefing
// ==========================================================================

export interface BriefingItem {
  n: number;
  slug: string;
  title: string;
  summary: string;
  line?: string;
  spoken?: string;
  independent_count: number;
  recent_outlets: number;
  first_seen_at: string;
  last_updated_at: string;
  categories: string[];
  sources: string[];
  image_url: string | null;
}

export interface BriefingAudioChapter {
  n: number;
  slug: string | null;
  label: string;
  title: string;
  start_sec: number;
  end_sec: number;
}

export interface BriefingAudio {
  url: string;
  format: string;
  duration_sec: number;
  size_bytes: number;
  provider: string;
  model: string;
  voice: string;
  chapters: BriefingAudioChapter[];
}

export interface Briefing {
  generated_at: string;
  window_hours: number;
  synthesis_type: 'llm' | 'extractive';
  model: string | null;
  overview: string;
  items: BriefingItem[];
  watch: BriefingItem[];
  audio?: BriefingAudio | null;
}
