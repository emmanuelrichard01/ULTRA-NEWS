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
  image_credit?: string | null;
  image_candidates?: string[];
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
  /** Optional parent developing Storyline slug (V6 two-level ontology). */
  storyline_slug?: string | null;
  storyline_title?: string | null;
}

export interface StorylineSummary {
  id: number;
  slug: string;
  title: string;
  summary: string;
  primary_category?: string | null;
  story_count: number;
  independent_outlet_count: number;
  first_seen_at: string;
  last_updated_at: string;
}

export interface StorylineSiblingStory {
  id: number;
  slug: string;
  title: string;
  summary?: string;
  status: 'wire' | 'developing' | 'corroborated' | string;
  independent_count: number;
  original_reporting_count?: number;
  source_count: number;
  first_seen_at: string;
  last_updated_at?: string;
  image_url?: string | null;
  image_credit?: string | null;
  sources: string[];
  framing_preview?: { source: string; title: string; url: string }[];
  categories?: string[];
}

export interface StorylineDetail extends StorylineSummary {
  stories: StorylineSiblingStory[];
}

export interface StorylinesResponse {
  count: number;
  items: (StorylineSummary & { top_stories: StorylineSiblingStory[] })[];
}

export interface StoryArticle {
  id: number;
  title: string;
  slug: string;
  url: string;
  canonical_url?: string;
  author?: string | null;
  excerpt: string;
  image_url?: string;
  /** Set when the publisher's article carries video. Link to `url`, never play this. */
  video_url?: string | null;
  published_date: string;
  source_updated_at?: string | null;
  /** True when detected as syndicated wire copy or near-duplicate reprint in this cluster. */
  is_syndicated?: boolean;
  /** Detected upstream wire credit (e.g. 'AP', 'Reuters', 'AFP', 'NAN'), if any. */
  wire_credit?: string | null;
  independence_group_id?: string | null;
  version_count?: number;
  content_kind?: 'report' | 'digest' | 'live_blog' | 'commentary' | 'gallery' | string;
  source: {
    name: string;
    publisher?: string;
    source_type?: 'news' | 'primary' | string;
    source_role?: string;
    region?: string;
    parent_organization?: string | null;
  };
}

export interface SpokenSegment {
  n: number;
  kind: 'intro' | 'story' | 'outro';
  slug: string | null;
  section?: string;
  label: string;
  title: string;
  text: string;
}

export interface ClaimEvidenceLink {
  article_id?: number | null;
  outlet: string;
  publisher_domain: string;
  parent_organization?: string | null;
  region?: string;
  url: string;
  canonical_url?: string;
  published_at?: string | null;
  updated_at?: string | null;
  stance: 'supports' | 'contradicts' | 'mentions' | 'attributes' | 'contextualises' | 'unclear';
  directness: 'direct' | 'reported' | 'inferred';
  evidence_class:
    | 'primary'
    | 'firsthand_reporting'
    | 'secondary_reporting'
    | 'wire_reprint'
    | 'official_statement'
    | 'expert_analysis';
  origin: 'original_reporting' | 'wire_reprint' | 'primary_source';
  is_syndicated: boolean;
  wire_credit?: string | null;
  independence_group_id: string;
  span_excerpt: string;
  rationale: string;
}

export interface StoryClaimItem {
  claim_id: string;
  claim_hash: string;
  claim_text: string;
  claim_type: string;
  status: 'corroborated' | 'developing' | 'single_source_unconfirmed' | 'not_seen_on_wire';
  expanded_status:
    | 'corroborated'
    | 'developing'
    | 'single_source_unconfirmed'
    | 'not_seen_on_wire'
    | 'disputed'
    | 'unsupported'
    | 'contradicted'
    | 'partially_supported';
  evidence_strength: 'high' | 'moderate' | 'limited' | 'insufficient';
  independence_group_count: number;
  primary_source_only: boolean;
  sensitive_category?: string | null;
  limitations: string[];
  methodology_version: string;
  evidence: ClaimEvidenceLink[];
}

export interface NewsroomComparisonEntry {
  outlet: string;
  publisher_domain: string;
  parent_organization?: string | null;
  region: string;
  country?: string | null;
  language: string;
  source_type: string;
  source_role: string;
  headline: string;
  url: string;
  canonical_url?: string;
  author?: string | null;
  excerpt: string;
  published_at: string;
  updated_at?: string | null;
  version_count: number;
  article_count: number;
  is_first_to_report: boolean;
  is_syndicated: boolean;
  wire_credit?: string | null;
  independence_group_id: string;
  editorial_emphasis: string;
  distinctive_terms: string[];
}

export interface NewsroomComparison {
  story_slug: string;
  story_title: string;
  generated_at: string;
  coverage_window: { from: string; to: string };
  core_event: string;
  agreed_facts: { fact: string; sources: string[]; outlet_count: number }[];
  differing_details: { detail: string; kind: string; note: string }[];
  newsrooms: NewsroomComparisonEntry[];
  primary_sources: NewsroomComparisonEntry[];
  primary_alignment: string;
  syndication_summary: {
    total_publishers: number;
    independent_reporting_origins: number;
    wire_reprint_count: number;
    shared_origin_groups: {
      independence_group_id: string;
      outlets: string[];
      origin_type: string;
    }[];
    explanation: string;
  };
  unknowns: string[];
  methodology_version: string;
  emphasis_disclaimer: string;
}

export interface ArticleCorrection {
  article_id: number;
  outlet: string;
  url: string;
  version_number: number;
  version_reason: 'correction' | 'retraction' | 'title_update' | 'material_edit' | string;
  correction_note: string;
  revised_title: string;
  captured_at: string;
  source_updated_at?: string | null;
}

export interface DualTimeline {
  story_slug: string;
  generated_at: string;
  event_timeline: {
    when: string;
    event: string;
    source: string;
    time_precision: string;
  }[];
  publication_timeline: {
    article_id: number;
    outlet: string;
    publisher_domain: string;
    region: string;
    title: string;
    url: string;
    published_at: string;
    source_updated_at?: string | null;
    retrieved_at: string;
    is_first_to_report: boolean;
    is_syndicated: boolean;
    wire_credit?: string | null;
    version_count: number;
  }[];
  corrections: ArticleCorrection[];
  note: string;
}

export interface CoverageHealth {
  active_sources: number;
  healthy_sources: number;
  failing_sources: number;
  circuit_broken_sources: number;
  coverage_completeness: 'broad' | 'partial' | 'limited' | string;
  sources_incomplete: boolean;
  degraded_sources: string[];
  coverage_note: string;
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
  methodology_version?: string;
  audio?: BriefingAudio | null;
}

export interface StoryImageGalleryItem {
  url: string;
  credit: string;
}

export interface StoryDetailFull extends Omit<StoryDetail, 'sources' | 'image_url'> {
  image_url?: string | null;
  image_credit?: string | null;
  image_candidates?: string[];
  image_gallery?: StoryImageGalleryItem[];
  articles: StoryArticle[];
  ai_summary?: AISummary | null;
  synthesis_status?: 'idle' | 'pending' | 'completed' | 'failed';
  synthesized_at?: string | null;
  wire_reprints?: number;
  evidence_strength?: 'high' | 'moderate' | 'limited' | 'insufficient';
  freshness?: 'breaking' | 'recent' | 'aging' | 'stale' | 'unknown';
  methodology_version?: string;
  coverage_health?: CoverageHealth;
  sources_incomplete?: boolean;
  claims?: StoryClaimItem[];
  newsroom_comparison?: NewsroomComparison;
  dual_timeline?: DualTimeline;
  corrections?: ArticleCorrection[];
  audio?: BriefingAudio | null;
  spoken_segments?: SpokenSegment[];
  storyline?: StorylineSummary | null;
  storyline_stories?: StorylineSiblingStory[];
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
  original_reporting_rate?: number;
  parent_organization?: string;
  source_role?: string;
  country?: string;
  language?: string;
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
  corroborated_today?: number;
  daily_average: number;
  /** today / daily_average - 1; null when there is no norm to compare against. */
  change: number | null;
  /** Seven daily counts, oldest first; the last is today. */
  days: number[];
  leading: { slug: string; title: string; independent_count: number } | null;
  related: string[];
  original_ratio?: number | null;
  top_publishers?: { name: string; domain: string; count: number }[];
  active_regions?: string[];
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
  original_reporting_count?: number;
  wire_reprints?: number;
  evidence_strength?: 'high' | 'moderate' | 'limited' | 'insufficient';
  freshness?: string;
  regions?: string[];
  recent_outlets: number;
  first_seen_at: string;
  last_updated_at: string;
  categories: string[];
  sources: string[];
  image_url: string | null;
  image_credit?: string | null;
  image_candidates?: string[];
}

export interface BriefingAudioChapter {
  n: number;
  slug: string | null;
  section?: string;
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
  is_previous_edition?: boolean;
  recorded_at?: string | null;
}

export interface BriefingDiff {
  has_previous: boolean;
  previous_generated_at: string | null;
  new_stories: { slug: string; title: string; independent_count: number; why_it_matters: string }[];
  escalated_stories: {
    slug: string;
    title: string;
    previous_independent_count: number;
    independent_count: number;
    delta: number;
    why_it_matters: string;
  }[];
  dropped_stories: { slug: string; title: string }[];
  summary: string;
}

export interface Briefing {
  generated_at: string;
  window_hours: number;
  region?: string;
  topic?: string | null;
  methodology_version?: string;
  synthesis_type: 'llm' | 'extractive';
  model: string | null;
  overview: string;
  items: BriefingItem[];
  watch: BriefingItem[];
  audio?: BriefingAudio | null;
  coverage_health?: CoverageHealth;
  sources_incomplete?: boolean;
  changes_since_previous?: BriefingDiff;
}

// ==========================================================================
// Evidence Workbench: Claim Verification, Source Profiles, Corrections, Method
// ==========================================================================

export interface VerificationSubClaim {
  text: string;
  status: string;
  expanded_status: string;
  evidence_strength: 'high' | 'moderate' | 'limited' | 'insufficient';
  independence_group_count: number;
  primary_source_only?: boolean;
  evidence_sample?: ClaimEvidenceLink[];
}

export interface VerificationStoryMatch {
  slug: string;
  title: string;
  summary?: string;
  status: string;
  independent_count: number;
  original_reporting_count?: number;
  wire_reprints?: number;
  first_seen_at?: string;
  last_updated_at?: string;
  categories?: string[];
  outlets?: string[];
  raw_similarity?: number;
  verified_event_match?: boolean;
  verification_stage?: string;
}

export interface ClaimVerificationResult {
  claim: string;
  generated_at: string;
  verdict: 'corroborated' | 'developing' | 'single_source_unconfirmed' | 'not_seen_on_wire';
  expanded_status: string;
  evidence_strength: 'high' | 'moderate' | 'limited' | 'insufficient';
  coverage_completeness: 'broad' | 'partial' | 'limited';
  freshness: 'breaking' | 'recent' | 'aging' | 'stale' | 'unknown';
  sensitive_category: string | null;
  sources_incomplete: boolean;
  note: string;
  syndication_warning: string | null;
  sub_claims: VerificationSubClaim[];
  limitations: string[];
  methodology_version: string;
  lead_match: VerificationStoryMatch | null;
  related_matches: VerificationStoryMatch[];
}

export interface SourceProfile {
  generated_at: string;
  methodology_version: string;
  identity: {
    name: string;
    publisher_domain: string;
    parent_organization: string;
    source_type: string;
    source_role: string;
    region: string;
    country: string;
    language: string;
    feeds: { name: string; url: string; is_active: boolean }[];
  };
  reporting_metrics: {
    sample_size_articles: number;
    clustered_articles: number;
    corroboration_rate: number;
    original_reporting_rate: number;
    articles_broken_first: number;
    syndicated_article_count: number;
    correction_and_retraction_count: number;
    total_revision_count: number;
    topic_specializations: { topic: string; articles: number }[];
    note: string;
  };
  ingestion_health: {
    is_healthy: boolean;
    active_feeds: number;
    total_feeds: number;
    max_consecutive_failures: number;
    last_fetched_at: string | null;
    last_success_at: string | null;
    last_error: string;
  };
}

export interface CorrectionRecord {
  article_id: number;
  outlet: string;
  publisher_domain: string;
  url: string;
  story_slug: string | null;
  story_title: string | null;
  version_number: number;
  version_reason: string;
  correction_note: string;
  revised_title: string;
  captured_at: string;
  source_updated_at: string | null;
}

export interface CorrectionsResponse {
  generated_at: string;
  count: number;
  corrections: CorrectionRecord[];
  methodology_version: string;
}

export interface MethodologyResponse {
  methodology_version: string;
  generated_at: string;
  editorial_principles: string[];
  legacy_claim_statuses: Record<string, string>;
  expanded_claim_statuses: Record<string, string>;
  evaluation_dimensions: {
    evidence_strength: Record<string, string>;
    coverage_completeness: Record<string, string>;
    freshness: Record<string, string>;
  };
  independence_policy: Record<string, string>;
  sensitive_claim_policy: {
    categories: string[];
    rule: string;
  };
  known_limitations: string[];
}
