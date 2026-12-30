/**
 * @ultranews/sdk — Zero-Dependency TypeScript Client, MCP 5.1.0 Transport,
 * Resilient SSE Stream, Standard Webhooks Verifier & Offline Ed25519/Merkle
 * Cryptographic Receipt Auditor for Ultra News V7.
 *
 * Works identically across Node.js 18+, Deno, Bun, Cloudflare Workers,
 * Vercel Edge Runtime, and modern browsers using only standard `fetch`,
 * `ReadableStream`, `TextEncoder`/`TextDecoder`, and `globalThis.crypto.subtle`.
 */

export const DEFAULT_BASE_URL = 'https://ultra-news-emc.koyeb.app';
export const DEFAULT_SITE_URL = 'https://ultra-news.vercel.app';
export const RECEIPT_SCHEMA_VERSION = 'ultranews-receipt-v1';
export const DEFAULT_MCP_PROTOCOL_VERSION = '2026-07-28';
export const SDK_VERSION = '7.0.0';

// ============================================================================
// Domain Types — Epistemics, Cascade DAG, Framing Matrix, Trajectory & Receipts
// ============================================================================

export type StoryStatus = 'wire' | 'developing' | 'corroborated';
export type EvidenceStrength = 'high' | 'moderate' | 'limited' | 'insufficient';
export type CoverageCompleteness = 'broad' | 'partial' | 'limited';
export type FreshnessTier = 'breaking' | 'recent' | 'aging' | 'stale' | 'unknown';
export type ClaimVerdict =
  | 'corroborated'
  | 'developing'
  | 'single_source_unconfirmed'
  | 'not_seen_on_wire';

export type StoryEventType =
  | 'created'
  | 'developing'
  | 'corroborated'
  | 'primary_added'
  | 'dispute_detected'
  | 'correction'
  | 'merged'
  | 'split';

/** Per-origin discounted Subjective Logic opinion contributing to fused consensus. */
export interface EpistemicOriginContribution {
  group_id: string;
  domain: string;
  outlet_name: string;
  source_role: string;
  cascade_role: string;
  /** Combined Shafer discount α = α_class · α_cascade · α_org · α_rel in [0, 1]. */
  alpha: number;
  belief: number;
  disbelief: number;
  uncertainty: number;
}

/**
 * Hierarchical Subjective Logic opinion `(b, d, u)` + Dempster conflict mass `K`.
 *
 * Invariants:
 *   - `belief + disbelief + uncertainty === 1.0` (within floating-point tolerance).
 *   - `conflict_k` in `[0, 1]` is never normalized away (immune to Zadeh's paradox):
 *     high `uncertainty` signals unconfirmed early reporting, whereas high
 *     `conflict_k >= 0.25` signals active contradiction across independent desks.
 */
export interface EpistemicOpinion {
  belief: number;
  disbelief: number;
  uncertainty: number;
  conflict_k: number;
  effective_origins: number;
  projected_probability: number;
  label: string;
  methodology?: string;
  origin_contributions?: EpistemicOriginContribution[];
}

export interface CascadeExternalOrigin {
  id: string;
  name: string;
  cited_by_article_ids: number[];
}

export interface CascadeNode {
  article_id: number;
  domain: string;
  outlet_name: string;
  parent_organization?: string | null;
  title: string;
  url: string;
  published_at: string;
  lag_seconds: number;
  cascade_role:
    | 'primary_origin'
    | 'true_origin'
    | 'independent_corroborator'
    | 'secondary_citation'
    | 'syndicated_wire_copy'
    | string;
  parent_article_id?: number | null;
  external_parent_id?: string | null;
  wire_credit?: string | null;
  containment_score?: number;
  evidence_cue?: string | null;
}

export interface CascadeEdge {
  from_id: number | string;
  to_id: number | string;
  relation: string;
  weight?: number;
  cue?: string | null;
}

/** Directed Information Cascade & Scoop-Origin DAG (`cascade-v1`). */
export interface StoryCascade {
  schema_version: string;
  true_origin_article_id: number | null;
  external_origins: CascadeExternalOrigin[];
  nodes: CascadeNode[];
  edges: CascadeEdge[];
  collapsed_wire_count: number;
  independent_origin_count: number;
}

export interface FramingDeskInfo {
  article_id: number;
  domain: string;
  outlet_name: string;
  region: string;
  scope: 'headline_and_lead' | 'full_body' | 'not_comparable' | string;
  word_count: number;
  jsd_from_mean: number;
  hedging_index: number;
}

export interface FramingEntityCell {
  status: 'foregrounded' | 'mentioned' | 'hedged' | 'omitted' | 'not_comparable' | string;
  salience: number;
  snippet?: string | null;
}

export interface FramingEntityRow {
  entity: string;
  mean_salience: number;
  desk_count: number;
  omission_flagged: boolean;
  cells: Record<string, FramingEntityCell>;
}

export interface RegionalFramingSplit {
  region_a: string;
  region_b: string;
  jsd: number;
  only_in_a: string[];
  only_in_b: string[];
}

export interface NumericDiscrepancyValue {
  domain: string;
  outlet_name: string;
  raw: string;
  normalized: number;
  snippet?: string;
}

export interface NumericDiscrepancyItem {
  anchor: string;
  unit_class: string;
  relative_spread: number;
  values: NumericDiscrepancyValue[];
}

/** Deterministic cross-newsroom framing, omission, and numeric discrepancy matrix. */
export interface FramingMatrix {
  schema_version: string;
  comparison_scope: string;
  cluster_jsd_mean: number;
  regional_divergence: RegionalFramingSplit[];
  desks: FramingDeskInfo[];
  entities: FramingEntityRow[];
  numeric_discrepancies: NumericDiscrepancyItem[];
}

export interface StoryStatusEventItem {
  id: number;
  event_type: StoryEventType | string;
  from_status: string;
  to_status: string;
  independent_count: number;
  original_reporting_count: number;
  belief: number;
  conflict_k: number;
  trigger_domain: string;
  trigger_outlet: string;
  note: string;
  created_at: string;
}

export interface StoryTrajectory {
  story_slug: string;
  current_status: StoryStatus | string;
  time_to_confirm_minutes: number | null;
  time_to_corroborate_minutes: number | null;
  has_primary_source: boolean;
  has_dispute: boolean;
  has_correction: boolean;
  events: StoryStatusEventItem[];
}

// ============================================================================
// Cryptographic Verification Receipt Types (`ultranews-receipt-v1`)
// ============================================================================

export interface ReceiptLeaf {
  kind: string;
  id?: string | number | null;
  data: Record<string, unknown>;
  leaf_hash: string;
}

export interface ReceiptCoverageHealth {
  healthy_sources: number;
  degraded_sources: string[];
  active_sources?: number;
  coverage_completeness?: string;
}

export interface VerificationReceiptPayload {
  schema_version: string;
  subject_type?: 'story' | 'claim' | string;
  subject_id?: string | number;
  story_slug?: string | null;
  title?: string;
  evaluated_at: string;
  methodology_version: string;
  epistemic?: EpistemicOpinion | Record<string, unknown>;
  coverage_health: ReceiptCoverageHealth;
  merkle_root?: string;
  leaf_count?: number;
  [key: string]: unknown;
}

export interface VerificationReceipt {
  schema_version: string;
  receipt_id?: string;
  issued_at: string;
  methodology_version: string;
  key_id: string;
  signature_algorithm: 'Ed25519' | string;
  merkle_root: string;
  proof_hash: string;
  signature: string;
  public_key?: string | null;
  issuer_jwks_url?: string;
  payload: VerificationReceiptPayload;
  leaves: ReceiptLeaf[];
}

/** RFC 8037 OKP Ed25519 JSON Web Key served by `/.well-known/ultranews-issuer.json`. */
export interface IssuerJwk {
  kid: string;
  kty: 'OKP' | string;
  crv: 'Ed25519' | string;
  x: string;
  use?: 'sig' | string;
  alg?: 'EdDSA' | string;
  status?: 'active' | 'retired' | string;
  created_at?: string;
  retired_at?: string | null;
}

export interface IssuerJwks {
  issuer?: string;
  schema_version?: string;
  keys: IssuerJwk[];
}

export type SignatureVerificationStatus =
  | 'verified'
  | 'invalid'
  | 'unsupported'
  | 'no_key';

export interface ReceiptVerificationResult {
  /**
   * True iff all leaf hashes, the RFC 9162 Merkle root, `proof_hash`, `key_id`
   * fingerprint, and Ed25519 signature pass verification (or Ed25519 is skipped
   * strictly when `allowUnsupportedRuntime: true` was requested).
   */
  valid: boolean;
  merkleValid: boolean;
  proofHashValid: boolean;
  signatureValid: boolean;
  signatureStatus: SignatureVerificationStatus;
  keySource: 'jwks' | 'embedded' | null;
  keyId: string;
  leafCount: number;
  computedMerkleRoot: string;
  computedProofHash: string;
  errors: string[];
}

export interface VerifyReceiptOptions {
  /**
   * If true (default: false), allow `valid: true` on legacy runtimes without
   * Ed25519 support as long as all SHA-256 leaf/Merkle/proof hashes match.
   * Keep false in server/CLI audits so unverified signatures never pass as valid.
   */
  allowUnsupportedRuntime?: boolean;
}

// ============================================================================
// REST API Resource Types — Stories, Briefing, Claims, Track Record, Sources
// ============================================================================

export interface StorySummary {
  id: number;
  title: string;
  slug: string;
  summary: string;
  first_seen_at: string;
  last_updated_at: string;
  source_count: number;
  independent_count: number;
  original_reporting_count?: number;
  velocity_score: number;
  status: StoryStatus | string;
  image_url: string | null;
  image_credit?: string | null;
  image_candidates?: string[];
  categories: string[];
  sources: string[];
  framing_preview?: { source: string; title: string; url: string }[];
  video_outlets?: number;
  recent_outlets?: number | null;
  storyline_slug?: string | null;
  storyline_title?: string | null;
  epistemic?: EpistemicOpinion | null;
  proof_hash?: string;
}

export interface StoryListOptions {
  cursor?: string;
  limit?: number;
  category?: string;
  status?: StoryStatus;
  minSources?: number;
  sort?: 'latest' | 'velocity' | 'momentum' | 'significance';
  q?: string;
}

export interface StoryListResponse {
  items: StorySummary[];
  next_cursor: string | null;
  count: number;
  sort: string;
}

export interface StoryArticle {
  id: number;
  title: string;
  slug: string;
  url: string;
  canonical_url?: string;
  author?: string | null;
  excerpt: string;
  image_url?: string | null;
  video_url?: string | null;
  published_date: string;
  source_updated_at?: string | null;
  is_syndicated?: boolean;
  wire_credit?: string | null;
  independence_group_id?: string | null;
  cascade_role?: string;
  version_count?: number;
  content_kind?: string;
  source: {
    name: string;
    publisher?: string;
    source_type?: string;
    source_role?: string;
    region?: string;
    parent_organization?: string | null;
  };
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
  stance: 'supports' | 'contradicts' | 'mentions' | 'attributes' | 'contextualises' | 'unclear' | string;
  directness: 'direct' | 'reported' | 'inferred' | string;
  evidence_class: string;
  origin: 'original_reporting' | 'wire_reprint' | 'primary_source' | string;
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
  status: ClaimVerdict | string;
  expanded_status: string;
  evidence_strength: EvidenceStrength | string;
  independence_group_count: number;
  primary_source_only: boolean;
  sensitive_category?: string | null;
  limitations: string[];
  methodology_version: string;
  epistemic?: EpistemicOpinion | null;
  evidence: ClaimEvidenceLink[];
}

export interface CoverageHealth {
  active_sources: number;
  healthy_sources: number;
  failing_sources: number;
  circuit_broken_sources: number;
  coverage_completeness: CoverageCompleteness | string;
  sources_incomplete: boolean;
  degraded_sources: string[];
  coverage_note: string;
}

export interface AISummary {
  consensus_lead: string;
  outlet_claims: { source: string; claim: string }[];
  discrepancies: string[];
  open_questions?: string[];
  key_facts?: { fact: string; sources: string[] }[];
  timeline?: { when: string; event: string; source: string }[];
  suggested_questions?: string[];
  primary_alignment?: string;
  model?: string | null;
  synthesized_at?: string;
  articles_count?: number;
  synthesis_type?: string;
  methodology_version?: string;
}

export interface StoryDossier extends Omit<StorySummary, 'sources'> {
  sources?: string[];
  wire_reprints?: number;
  evidence_strength?: EvidenceStrength | string;
  freshness?: FreshnessTier | string;
  methodology_version?: string;
  ai_summary?: AISummary | null;
  synthesis_status?: string;
  synthesized_at?: string | null;
  coverage_health?: CoverageHealth;
  sources_incomplete?: boolean;
  articles: StoryArticle[];
  claims?: StoryClaimItem[];
  newsroom_comparison?: Record<string, unknown>;
  dual_timeline?: Record<string, unknown>;
  corrections?: Record<string, unknown>[];
  storyline?: {
    id: number;
    slug: string;
    title: string;
    summary: string;
    story_count: number;
    independent_outlet_count: number;
  } | null;
  epistemic?: EpistemicOpinion | null;
  cascade?: StoryCascade | null;
  cascade_dag?: StoryCascade | null;
  framing_matrix?: FramingMatrix | null;
  trajectory?: StoryTrajectory | null;
  verification_receipt?: VerificationReceipt | null;
  proof_hash?: string;
}

export interface BriefingOptions {
  region?: string;
  topic?: string;
  hours?: number;
  limit?: number;
}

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
  evidence_strength?: EvidenceStrength | string;
  freshness?: string;
  regions?: string[];
  recent_outlets: number;
  first_seen_at: string;
  last_updated_at: string;
  categories: string[];
  sources: string[];
  image_url: string | null;
  epistemic?: EpistemicOpinion | null;
  proof_hash?: string;
}

export interface Briefing {
  generated_at: string;
  window_hours: number;
  region?: string;
  topic?: string | null;
  methodology_version?: string;
  synthesis_type: 'llm' | 'extractive' | string;
  model: string | null;
  overview: string;
  items: BriefingItem[];
  watch: BriefingItem[];
  coverage_health?: CoverageHealth;
  sources_incomplete?: boolean;
  changes_since_previous?: Record<string, unknown>;
  audio?: Record<string, unknown> | null;
}

export interface VerifyClaimOptions {
  limit?: number;
}

export interface VerificationSubClaim {
  text: string;
  status: ClaimVerdict | string;
  expanded_status: string;
  evidence_strength: EvidenceStrength | string;
  independence_group_count: number;
  primary_source_only?: boolean;
  epistemic?: EpistemicOpinion | null;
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
  epistemic?: EpistemicOpinion | null;
  proof_hash?: string;
}

export interface ClaimVerificationResult {
  claim: string;
  generated_at: string;
  verdict: ClaimVerdict;
  expanded_status: string;
  evidence_strength: EvidenceStrength;
  coverage_completeness: CoverageCompleteness;
  freshness: FreshnessTier;
  sensitive_category: string | null;
  sources_incomplete: boolean;
  note: string;
  syndication_warning: string | null;
  sub_claims: VerificationSubClaim[];
  limitations: string[];
  methodology_version: string;
  lead_match: VerificationStoryMatch | null;
  related_matches: VerificationStoryMatch[];
  epistemic?: EpistemicOpinion | null;
  verification_receipt?: VerificationReceipt | null;
  proof_hash?: string;
}

export interface TrackRecordOptions {
  days?: number;
  region?: string;
  minSample?: number;
}

export interface LatencyQuantiles {
  p25: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
  sample_size: number;
}

export interface TrackRecordFunnel {
  total_stories: number;
  single_source_count: number;
  confirmed_count: number;
  corroborated_count: number;
  confirmed_conversion_pct: number;
  corroborated_conversion_pct: number;
  wire_reprint_share_pct: number;
  primary_backed_count?: number;
  primary_backed_pct?: number;
  disputed_stories_count?: number;
  corrections_logged_count?: number;
  post_corroboration_stability_pct?: number;
  median_minutes_to_confirm?: number | null;
  median_minutes_to_corroborate?: number | null;
  confirm_minutes?: LatencyQuantiles;
  corroborate_minutes?: LatencyQuantiles;
}

export interface TrackRecordTransition {
  id: number;
  story_slug: string;
  story_title: string;
  event_type: string;
  from_status: string;
  to_status: string;
  independent_count: number;
  original_reporting_count: number;
  belief?: number;
  conflict_k?: number;
  trigger_domain?: string;
  trigger_outlet?: string;
  created_at: string;
}

export interface PublisherTrackRecord {
  publisher_domain: string;
  name: string;
  region: string;
  source_role?: string;
  parent_organization?: string;
  broken_first_total: number;
  broken_first_confirmed: number;
  broken_first_corroborated?: number;
  break_first_confirmation_rate: number | null;
  eb_confirmation_rate?: number;
  wilson_ci_low?: number;
  wilson_ci_high?: number;
  low_sample: boolean;
  median_lead_minutes: number | null;
  original_reporting_rate: number;
  correction_count?: number;
  retraction_count?: number;
  total_articles_window?: number;
}

export interface TrackRecordResponse {
  generated_at: string;
  methodology_version: string;
  window_days?: number;
  days?: number;
  region: string;
  min_sample?: number;
  funnel: TrackRecordFunnel;
  latency?: {
    confirm_minutes: LatencyQuantiles;
    corroborate_minutes: LatencyQuantiles;
  };
  recent_transitions?: TrackRecordTransition[];
  publishers: PublisherTrackRecord[];
  disclaimer?: string;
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
  track_record?: Partial<PublisherTrackRecord> | null;
}

// ============================================================================
// MCP 5.1.0 & SSE Streaming Types
// ============================================================================

export interface McpInitializeOptions {
  protocolVersion?: string;
  clientInfo?: {
    name: string;
    version: string;
  };
}

export interface McpInitializeResult {
  protocolVersion: string;
  serverInfo: {
    name: string;
    version: string;
  };
  capabilities: Record<string, unknown>;
}

export interface McpToolDefinition {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    idempotentHint?: boolean;
    [key: string]: unknown;
  };
}

export interface McpContentBlock {
  type: 'text' | string;
  text?: string;
  [key: string]: unknown;
}

export interface McpToolCallResult<T = Record<string, unknown>> {
  content: McpContentBlock[];
  structuredContent: T;
  isError: boolean;
}

export interface McpResourceContent {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

export interface McpReadResourceResult<T = Record<string, unknown>> {
  contents: McpResourceContent[];
  /** Parsed JSON body of the primary resource content when `mimeType` is JSON. */
  data: T | null;
}

export interface StreamEventsOptions {
  /** Resume stream after this monotonic event cursor (`Last-Event-ID`). */
  lastEventId?: string | number;
  /** Minimum independent corroborating sources (e.g. 2 = confirmed, 3 = corroborated). */
  minSources?: number;
  /** Optional filter for transition type(s), e.g. `'corroborated'` or `['corroborated', 'dispute_detected']`. */
  eventType?: StoryEventType | string | readonly string[];
  /** AbortSignal to stop streaming and close the underlying HTTP connection cleanly. */
  signal?: AbortSignal;
  /** Automatically reconnect across 300s `max_lifetime` rotations and transient network drops (default: true). */
  reconnect?: boolean;
  /** Maximum consecutive transient connection retries before throwing (default: 8). */
  maxRetries?: number;
  /** Initial reconnect backoff in milliseconds (default: 1000). */
  initialRetryMs?: number;
  /** Emit low-level SSE control frames (`connected`, `ping`, `reconnect`) alongside story events (default: false). */
  includeControlEvents?: boolean;
}

export interface StreamEvent<T = Record<string, unknown>> {
  /** Event frame ID if present on this frame. */
  id: string | null;
  /** Latest tracked cursor (`Last-Event-ID`) across the session for crash-safe checkpointing. */
  lastEventId: string | null;
  /** SSE event name (e.g. `'story_transition'`, `'new_story'`). */
  event: string;
  /** Parsed JSON payload (or raw string if non-JSON). */
  data: T;
  /** Raw unparsed `data:` text block. */
  rawData: string;
}

// ============================================================================
// Webhook Header & Verification Types
// ============================================================================

export type HeaderInput =
  | Headers
  | Record<string, string | readonly string[] | undefined>;

export interface VerifyWebhookOptions {
  /** Override current UNIX epoch timestamp in seconds (primarily for deterministic testing). */
  nowSeconds?: number;
}

export interface SignWebhookOptions {
  /** Explicit Standard Webhooks message ID (defaults to random `msg_<24hex>`). */
  webhookId?: string;
  /** Explicit UNIX epoch timestamp in seconds (defaults to `Math.floor(Date.now() / 1000)`). */
  timestamp?: number;
  /** Value for `X-UltraNews-Event` header (default: `'story.alert'`). */
  event?: string;
}

// ============================================================================
// Error Hierarchy
// ============================================================================

export class UltraNewsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UltraNewsError';
  }
}

export class UltraNewsHttpError extends UltraNewsError {
  readonly status: number;
  readonly url: string;
  readonly detail: string;
  readonly body?: unknown;

  constructor(status: number, url: string, detail: string, body?: unknown) {
    super(`Ultra News HTTP ${status} (${url}): ${detail}`);
    this.name = 'UltraNewsHttpError';
    this.status = status;
    this.url = url;
    this.detail = detail;
    this.body = body;
  }
}

export class UltraNewsMcpError extends UltraNewsError {
  readonly code: number;
  readonly rpcMethod: string;
  readonly data?: unknown;

  constructor(code: number, rpcMethod: string, message: string, data?: unknown) {
    super(`Ultra News MCP JSON-RPC error ${code} on '${rpcMethod}': ${message}`);
    this.name = 'UltraNewsMcpError';
    this.code = code;
    this.rpcMethod = rpcMethod;
    this.data = data;
  }
}

// ============================================================================
// Internal Byte, Base64, JCS, Merkle & SubtleCrypto Primitives
// ============================================================================

const utf8Encoder = new TextEncoder();
const HEX_64_RE = /^[0-9a-f]{64}$/i;
// ASN.1 DER SubjectPublicKeyInfo prefix for raw 32-byte Ed25519 public keys (RFC 8410).
const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new UltraNewsError(
      'WebCrypto (globalThis.crypto.subtle) is required for cryptographic verification.'
    );
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function toUint8Array(input: string | Uint8Array | ArrayBuffer): Uint8Array {
  if (typeof input === 'string') {
    return utf8Encoder.encode(input);
  }
  if (input instanceof Uint8Array) {
    return input;
  }
  return new Uint8Array(input);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    return null;
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.byteLength; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof globalThis.btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.byteLength; i += 1) {
      bin += String.fromCharCode(bytes[i]);
    }
    return globalThis.btoa(bin);
  }
  const BufferCtor = (globalThis as unknown as { Buffer?: { from(b: Uint8Array): { toString(enc: string): string } } }).Buffer;
  if (BufferCtor) {
    return BufferCtor.from(bytes).toString('base64');
  }
  throw new UltraNewsError('No Base64 encoder available in this runtime.');
}

function decodeBase64Strict(input: string, allowUrlAlphabet = true): Uint8Array | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const normalized = allowUrlAlphabet
    ? trimmed.replace(/-/g, '+').replace(/_/g, '/')
    : trimmed;
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) {
    return null;
  }
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  try {
    if (typeof globalThis.atob === 'function') {
      const bin = globalThis.atob(padded);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    }
    const BufferCtor = (globalThis as unknown as { Buffer?: { from(s: string, enc: string): Uint8Array } }).Buffer;
    if (BufferCtor) {
      return new Uint8Array(BufferCtor.from(padded, 'base64'));
    }
    return null;
  } catch {
    return null;
  }
}

/** Constant-time byte slice equality check preventing timing side-channel leaks. */
function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const digest = await getSubtle().digest('SHA-256', toArrayBuffer(data));
  return new Uint8Array(digest);
}

async function hmacSha256Bytes(keyBytes: Uint8Array, messageBytes: Uint8Array): Promise<Uint8Array> {
  const subtle = getSubtle();
  const key = await subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await subtle.sign('HMAC', key, toArrayBuffer(messageBytes));
  return new Uint8Array(sig);
}

function isUnsupportedCryptoError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'NotSupportedError') return true;
  const msg = (e.message || '').toLowerCase();
  return (
    msg.includes('not supported') ||
    msg.includes('unrecognized algorithm') ||
    msg.includes('unknown algorithm') ||
    msg.includes('ed25519')
  );
}

/**
 * RFC 8785 (JCS) deterministic JSON canonicalization:
 * - UTF-16 code unit sorted object keys (exact cross-language parity with Python, Rust, Go).
 * - Compact `,` and `:` separators, raw UTF-8 strings.
 * - Whole floats (`1.0`, `-0.0`) serialize as plain integers (`1`, `0`).
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Cannot canonicalize non-finite number in JCS: ${String(value)}`);
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'bigint') {
    return value.toString(10);
  }
  if (Array.isArray(value)) {
    const rendered = value.map((item) =>
      item === undefined || typeof item === 'function' || typeof item === 'symbol'
        ? 'null'
        : canonicalizeJson(item)
    );
    return `[${rendered.join(',')}]`;
  }
  if (typeof value === 'object') {
    const withToJson = value as { toJSON?: () => unknown };
    if (typeof withToJson.toJSON === 'function') {
      return canonicalizeJson(withToJson.toJSON());
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => {
        const v = obj[k];
        return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
      })
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',')}}`;
  }
  return 'null';
}

/** Compute RFC 9162 domain-separated Merkle leaf hash: `SHA-256(0x00 || UTF8(canonicalJson))`. */
export async function computeLeafHash(canonicalJson: string): Promise<string> {
  const body = utf8Encoder.encode(canonicalJson);
  const prefixed = new Uint8Array(1 + body.byteLength);
  prefixed[0] = 0x00;
  prefixed.set(body, 1);
  return bytesToHex(await sha256Bytes(prefixed));
}

function largestPowerOfTwoLessThan(n: number): number {
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

async function computeSubtreeRoot(
  leaves: Uint8Array[],
  start: number,
  end: number
): Promise<Uint8Array> {
  const count = end - start;
  if (count === 1) {
    return leaves[start];
  }
  const split = largestPowerOfTwoLessThan(count);
  const [left, right] = await Promise.all([
    computeSubtreeRoot(leaves, start, start + split),
    computeSubtreeRoot(leaves, start + split, end),
  ]);
  const node = new Uint8Array(1 + left.byteLength + right.byteLength);
  node[0] = 0x01;
  node.set(left, 1);
  node.set(right, 1 + left.byteLength);
  return sha256Bytes(node);
}

/**
 * Compute RFC 9162 §2.1.1 binary SHA-256 Merkle root over 64-char hex leaf digests:
 * - 0 leaves: `SHA-256("")`
 * - 1 leaf:   `leafHashesHex[0]`
 * - n >= 2:   `SHA-256(0x01 || MTH(0..k) || MTH(k..n))` where `k = max 2^m < n` (never duplicates last leaf).
 */
export async function computeMerkleRoot(leafHashesHex: string[]): Promise<string> {
  if (leafHashesHex.length === 0) {
    return bytesToHex(await sha256Bytes(new Uint8Array(0)));
  }
  const parsed: Uint8Array[] = [];
  for (const hex of leafHashesHex) {
    const clean = hex.trim().toLowerCase();
    const raw = HEX_64_RE.test(clean) ? hexToBytes(clean) : null;
    if (!raw) {
      throw new UltraNewsError(`Invalid 32-byte SHA-256 leaf digest: "${hex.slice(0, 24)}"`);
    }
    parsed.push(raw);
  }
  if (parsed.length === 1) {
    return bytesToHex(parsed[0]);
  }
  return bytesToHex(await computeSubtreeRoot(parsed, 0, parsed.length));
}

async function verifyEd25519Raw(
  messageBytes: Uint8Array,
  sigBytes: Uint8Array,
  pubBytes: Uint8Array,
  pubB64Url: string
): Promise<{ supported: boolean; valid: boolean }> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.importKey === 'function' && typeof subtle.verify === 'function') {
    let key: CryptoKey | null = null;
    let unsupported = false;
    try {
      key = await subtle.importKey(
        'raw',
        toArrayBuffer(pubBytes),
        { name: 'Ed25519' },
        false,
        ['verify']
      );
    } catch (rawErr) {
      if (isUnsupportedCryptoError(rawErr)) {
        try {
          const xNorm = pubB64Url.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
          key = await subtle.importKey(
            'jwk',
            { kty: 'OKP', crv: 'Ed25519', x: xNorm, ext: true },
            { name: 'Ed25519' },
            false,
            ['verify']
          );
        } catch (jwkErr) {
          if (isUnsupportedCryptoError(jwkErr)) {
            unsupported = true;
          } else {
            return { supported: true, valid: false };
          }
        }
      } else {
        return { supported: true, valid: false };
      }
    }

    if (key) {
      try {
        const ok = await subtle.verify(
          { name: 'Ed25519' },
          key,
          toArrayBuffer(sigBytes),
          toArrayBuffer(messageBytes)
        );
        return { supported: true, valid: Boolean(ok) };
      } catch (verifyErr) {
        if (!isUnsupportedCryptoError(verifyErr)) {
          return { supported: true, valid: false };
        }
        unsupported = true;
      }
    }

    if (!unsupported) {
      return { supported: false, valid: false };
    }
  }

  // Fallback for older Node.js 18 builds where global WebCrypto lacked Ed25519.
  // Uses a computed module specifier so browser bundlers never statically pull `node:crypto`.
  try {
    const nodeCryptoModule = 'node:' + 'crypto';
    const nodeCrypto = (await import(nodeCryptoModule)) as {
      createPublicKey(input: { key: Uint8Array; format: 'der'; type: 'spki' }): unknown;
      verify(alg: null, data: Uint8Array, key: unknown, signature: Uint8Array): boolean;
    };
    const spki = new Uint8Array(ED25519_SPKI_PREFIX.byteLength + pubBytes.byteLength);
    spki.set(ED25519_SPKI_PREFIX, 0);
    spki.set(pubBytes, ED25519_SPKI_PREFIX.byteLength);
    const keyObj = nodeCrypto.createPublicKey({ key: spki, format: 'der', type: 'spki' });
    return {
      supported: true,
      valid: Boolean(nodeCrypto.verify(null, messageBytes, keyObj, sigBytes)),
    };
  } catch {
    return { supported: false, valid: false };
  }
}

// ============================================================================
// Standalone Offline Cryptographic Verifiers (Receipts & Standard Webhooks)
// ============================================================================

function normalizeB64UrlUnpadded(value: string): string {
  return value.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Verify an `ultranews-receipt-v1` cryptographic verification bundle completely offline:
 *   1. Recomputes every leaf hash `SHA-256(0x00 || UTF8(JCS({ kind, id, data })))`.
 *   2. Recomputes the RFC 9162 §2.1.1 Merkle tree root (`0x01 || L || R`, split-promote)
 *      and checks both top-level `merkle_root` and `payload.merkle_root` / `payload.leaf_count`.
 *   3. Recomputes `proof_hash = SHA-256(UTF8(JCS(payload)))`.
 *   4. Pins public key resolution strictly to `jwks` (`/.well-known/ultranews-issuer.json`)
 *      when provided (never falling back to an untrusted self-embedded key if `kid` is absent
 *      from `jwks`), checks `key_id === SHA-256(raw_pub)[:16]`, and verifies the Ed25519
 *      signature over `UTF8(JCS(payload))`.
 */
export async function verifyReceiptOffline(
  receipt: VerificationReceipt,
  jwks?: IssuerJwks | null,
  options: VerifyReceiptOptions = {}
): Promise<ReceiptVerificationResult> {
  const errors: string[] = [];

  if (!receipt || typeof receipt !== 'object' || !receipt.payload || typeof receipt.payload !== 'object') {
    return {
      valid: false,
      merkleValid: false,
      proofHashValid: false,
      signatureValid: false,
      signatureStatus: 'invalid',
      keySource: null,
      keyId: '',
      leafCount: 0,
      computedMerkleRoot: '',
      computedProofHash: '',
      errors: ['Receipt bundle is malformed or missing a payload object.'],
    };
  }

  if (
    receipt.schema_version &&
    receipt.schema_version !== RECEIPT_SCHEMA_VERSION
  ) {
    errors.push(
      `Unsupported receipt schema_version "${receipt.schema_version}" (expected "${RECEIPT_SCHEMA_VERSION}").`
    );
  }

  const leaves = Array.isArray(receipt.leaves) ? receipt.leaves : [];
  const recomputedLeafHashes: string[] = [];
  let allLeavesValid = true;

  for (let i = 0; i < leaves.length; i += 1) {
    const leaf = leaves[i];
    if (!leaf || typeof leaf !== 'object') {
      allLeavesValid = false;
      errors.push(`Leaf[${i}] is not an object.`);
      continue;
    }
    const canonicalObj: Record<string, unknown> = {
      kind: leaf.kind,
      data: leaf.data,
    };
    if (leaf.id !== undefined) {
      canonicalObj.id = leaf.id;
    }
    try {
      const computedHash = await computeLeafHash(canonicalizeJson(canonicalObj));
      recomputedLeafHashes.push(computedHash);
      const declaredHash = (leaf.leaf_hash || '').trim().toLowerCase();
      if (!declaredHash || declaredHash !== computedHash) {
        allLeavesValid = false;
        errors.push(
          `Leaf[${i}] (${String(leaf.kind)}:${String(leaf.id ?? '')}) hash mismatch: expected ${declaredHash || '<empty>'}, computed ${computedHash}.`
        );
      }
    } catch (err) {
      allLeavesValid = false;
      errors.push(
        `Leaf[${i}] canonicalization failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  let computedMerkleRoot = '';
  let merkleValid = false;
  try {
    computedMerkleRoot = await computeMerkleRoot(recomputedLeafHashes);
    const declaredRoot = (receipt.merkle_root || '').trim().toLowerCase();
    const payloadRoot =
      typeof receipt.payload.merkle_root === 'string'
        ? receipt.payload.merkle_root.trim().toLowerCase()
        : null;
    const payloadLeafCount =
      typeof receipt.payload.leaf_count === 'number'
        ? receipt.payload.leaf_count
        : null;

    if (!declaredRoot || declaredRoot !== computedMerkleRoot) {
      errors.push(
        `Merkle root mismatch: receipt declares ${declaredRoot || '<empty>'}, computed ${computedMerkleRoot}.`
      );
    }
    if (payloadRoot !== null && payloadRoot !== computedMerkleRoot) {
      errors.push(
        `Payload merkle_root (${payloadRoot}) does not match computed Merkle root (${computedMerkleRoot}).`
      );
    }
    if (payloadLeafCount !== null && payloadLeafCount !== leaves.length) {
      errors.push(
        `Payload leaf_count (${payloadLeafCount}) does not match leaves length (${leaves.length}).`
      );
    }

    merkleValid =
      allLeavesValid &&
      Boolean(declaredRoot) &&
      declaredRoot === computedMerkleRoot &&
      (payloadRoot === null || payloadRoot === computedMerkleRoot) &&
      (payloadLeafCount === null || payloadLeafCount === leaves.length);
  } catch (err) {
    merkleValid = false;
    errors.push(`Merkle root computation failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  let canonicalPayloadBytes: Uint8Array | null = null;
  let computedProofHash = '';
  let proofHashValid = false;
  try {
    canonicalPayloadBytes = utf8Encoder.encode(canonicalizeJson(receipt.payload));
    computedProofHash = bytesToHex(await sha256Bytes(canonicalPayloadBytes));
    const declaredProofHash = (receipt.proof_hash || '').trim().toLowerCase();
    proofHashValid = Boolean(declaredProofHash) && declaredProofHash === computedProofHash;
    if (!proofHashValid) {
      errors.push(
        `proof_hash mismatch: receipt declares ${declaredProofHash || '<empty>'}, computed ${computedProofHash}.`
      );
    }
  } catch (err) {
    proofHashValid = false;
    errors.push(`Payload canonicalization failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const keyId = (receipt.key_id || '').trim().toLowerCase();
  const embeddedKey =
    typeof receipt.public_key === 'string' && receipt.public_key.trim().length > 0
      ? receipt.public_key.trim()
      : null;

  let resolvedPubB64Url: string | null = null;
  let keySource: 'jwks' | 'embedded' | null = null;
  let signatureStatus: SignatureVerificationStatus = 'no_key';
  let signatureValid = false;

  if (jwks && Array.isArray(jwks.keys)) {
    const matched = keyId
      ? jwks.keys.find(
          (k) =>
            typeof k.kid === 'string' &&
            k.kid.trim().toLowerCase() === keyId &&
            k.kty === 'OKP' &&
            k.crv === 'Ed25519' &&
            typeof k.x === 'string' &&
            k.x.trim().length > 0
        )
      : undefined;

    if (!matched) {
      signatureStatus = 'no_key';
      errors.push(
        keyId
          ? `Key ID "${keyId}" was not found in the supplied issuer JWKS.`
          : 'Receipt is missing key_id required for JWKS key lookup.'
      );
    } else if (
      embeddedKey &&
      normalizeB64UrlUnpadded(embeddedKey) !== normalizeB64UrlUnpadded(matched.x)
    ) {
      signatureStatus = 'invalid';
      errors.push(`Embedded public_key conflicts with trusted JWKS entry for kid "${keyId}".`);
    } else {
      resolvedPubB64Url = matched.x;
      keySource = 'jwks';
    }
  } else if (embeddedKey) {
    resolvedPubB64Url = embeddedKey;
    keySource = 'embedded';
  } else {
    signatureStatus = 'no_key';
    errors.push('No issuer JWKS or embedded public_key available to verify Ed25519 signature.');
  }

  if (resolvedPubB64Url && canonicalPayloadBytes) {
    const pubBytes = decodeBase64Strict(resolvedPubB64Url, true);
    const sigBytes = decodeBase64Strict(receipt.signature || '', true);
    const alg = (receipt.signature_algorithm || '').trim().toLowerCase();

    if (alg && alg !== 'ed25519' && alg !== 'eddsa') {
      signatureStatus = 'invalid';
      errors.push(`Unsupported signature_algorithm "${receipt.signature_algorithm}".`);
    } else if (!pubBytes || pubBytes.byteLength !== 32) {
      signatureStatus = 'invalid';
      errors.push('Ed25519 public key must decode to exactly 32 bytes.');
    } else {
      const derivedKid = bytesToHex(await sha256Bytes(pubBytes)).slice(0, 16);
      if (keyId && derivedKid !== keyId) {
        signatureStatus = 'invalid';
        errors.push(`Key ID "${keyId}" does not match SHA-256 fingerprint "${derivedKid}" of public key.`);
      } else if (!sigBytes || sigBytes.byteLength !== 64) {
        signatureStatus = 'invalid';
        errors.push('Ed25519 signature must decode to exactly 64 bytes.');
      } else {
        const outcome = await verifyEd25519Raw(
          canonicalPayloadBytes,
          sigBytes,
          pubBytes,
          resolvedPubB64Url
        );
        if (!outcome.supported) {
          signatureStatus = 'unsupported';
          errors.push('Runtime lacks Ed25519 signature verification support.');
        } else if (outcome.valid) {
          signatureStatus = 'verified';
          signatureValid = true;
        } else {
          signatureStatus = 'invalid';
          errors.push('Ed25519 cryptographic signature check failed.');
        }
      }
    }
  }

  const sigPasses =
    signatureStatus === 'verified' ||
    (Boolean(options.allowUnsupportedRuntime) && signatureStatus === 'unsupported');

  const schemaOk = !receipt.schema_version || receipt.schema_version === RECEIPT_SCHEMA_VERSION;
  const valid = schemaOk && merkleValid && proofHashValid && sigPasses;

  return {
    valid,
    merkleValid,
    proofHashValid,
    signatureValid,
    signatureStatus,
    keySource,
    keyId,
    leafCount: leaves.length,
    computedMerkleRoot,
    computedProofHash,
    errors,
  };
}

function readHeaderCaseInsensitive(headers: HeaderInput, targetName: string): string | null {
  const lower = targetName.toLowerCase();
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    const val = headers.get(targetName) ?? headers.get(lower);
    return val !== null && val.trim().length > 0 ? val.trim() : null;
  }
  const record = headers as Record<string, string | readonly string[] | undefined>;
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === lower) {
      const raw = record[key];
      if (typeof raw === 'string') {
        return raw.trim() || null;
      }
      if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === 'string') {
        return raw[0].trim() || null;
      }
    }
  }
  return null;
}

function deriveWebhookCandidateKeys(secret: string): Uint8Array[] {
  const cleaned = secret.trim();
  if (!cleaned) return [];
  const keys: Uint8Array[] = [];
  if (cleaned.startsWith('whsec_')) {
    const remainder = cleaned.slice(6);
    const decoded = decodeBase64Strict(remainder, true);
    if (decoded && decoded.byteLength > 0) {
      keys.push(decoded);
    }
  }
  keys.push(utf8Encoder.encode(cleaned));
  return keys;
}

function concatPrefixAndBody(prefixAscii: string, bodyBytes: Uint8Array): Uint8Array {
  const prefix = utf8Encoder.encode(prefixAscii);
  const out = new Uint8Array(prefix.byteLength + bodyBytes.byteLength);
  out.set(prefix, 0);
  out.set(bodyBytes, prefix.byteLength);
  return out;
}

/**
 * Sign an outbound webhook payload producing both Standard Webhooks (`webhook-id`,
 * `webhook-timestamp`, `webhook-signature: v1,<base64>`) and Ultra News headers
 * (`X-UltraNews-Signature: sha256=<hex>`, `X-UltraNews-Timestamp`, `X-UltraNews-Event`),
 * matching `backend/core/alerts.py :: sign_webhook_payload` byte-for-byte.
 */
export async function signWebhookPayload(
  rawBody: string | Uint8Array | ArrayBuffer,
  secret: string,
  options: SignWebhookOptions = {}
): Promise<Record<string, string>> {
  const candidateKeys = deriveWebhookCandidateKeys(secret);
  if (candidateKeys.length === 0) {
    throw new UltraNewsError('Webhook secret must be a non-empty string.');
  }
  const keyBytes = candidateKeys[0];
  const bodyBytes = toUint8Array(rawBody);
  const ts =
    options.timestamp !== undefined
      ? Math.trunc(options.timestamp)
      : Math.floor(Date.now() / 1000);

  let msgId = options.webhookId?.trim() || '';
  if (!msgId) {
    const rnd = new Uint8Array(12);
    globalThis.crypto.getRandomValues(rnd);
    msgId = `msg_${bytesToHex(rnd)}`;
  }

  const stdMac = await hmacSha256Bytes(
    keyBytes,
    concatPrefixAndBody(`${msgId}.${ts}.`, bodyBytes)
  );
  const ultraMac = await hmacSha256Bytes(
    keyBytes,
    concatPrefixAndBody(`${ts}.`, bodyBytes)
  );

  return {
    'webhook-id': msgId,
    'webhook-timestamp': String(ts),
    'webhook-signature': `v1,${bytesToBase64(stdMac)}`,
    'X-UltraNews-Signature': `sha256=${bytesToHex(ultraMac)}`,
    'X-UltraNews-Timestamp': String(ts),
    'X-UltraNews-Event': options.event || 'story.alert',
  };
}

/**
 * Verify inbound webhook authenticity and replay freshness for Standard Webhooks
 * (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<b64>`) and/or
 * `X-UltraNews-Signature: sha256=<hex>` + `X-UltraNews-Timestamp`.
 *
 * Security invariants:
 *   - Constant-time HMAC-SHA256 digest comparison (`timingSafeEqualBytes`).
 *   - Strict replay window: rejects timestamps where `|now - ts| > maxAgeSeconds`.
 *   - Supports both Standard Webhooks `whsec_<base64>` secrets and plain UTF-8 secrets.
 *   - If both signature header schemes are present on the request, BOTH must verify.
 */
export async function verifyWebhookSignature(
  rawBody: string | Uint8Array | ArrayBuffer,
  headers: HeaderInput,
  secret: string,
  maxAgeSeconds = 300,
  options: VerifyWebhookOptions = {}
): Promise<boolean> {
  if (!headers || typeof secret !== 'string' || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0) {
    return false;
  }
  const candidateKeys = deriveWebhookCandidateKeys(secret);
  if (candidateKeys.length === 0) {
    return false;
  }

  const bodyBytes = toUint8Array(rawBody);
  const nowSec =
    options.nowSeconds !== undefined
      ? options.nowSeconds
      : Math.floor(Date.now() / 1000);

  const stdId = readHeaderCaseInsensitive(headers, 'webhook-id');
  const stdTsRaw = readHeaderCaseInsensitive(headers, 'webhook-timestamp');
  const stdSigHeader = readHeaderCaseInsensitive(headers, 'webhook-signature');

  const ultraSigHeader = readHeaderCaseInsensitive(headers, 'x-ultranews-signature');
  const ultraTsRaw = readHeaderCaseInsensitive(headers, 'x-ultranews-timestamp') ?? stdTsRaw;

  const hasStd = Boolean(stdSigHeader || stdId || stdTsRaw);
  const hasUltra = Boolean(ultraSigHeader);
  if (!stdSigHeader && !ultraSigHeader) {
    return false;
  }

  // 1. Verify Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`).
  if (stdSigHeader) {
    if (!stdId || !stdTsRaw || !/^\d+$/.test(stdTsRaw)) {
      return false;
    }
    const ts = Number(stdTsRaw);
    if (!Number.isSafeInteger(ts) || Math.abs(nowSec - ts) > maxAgeSeconds) {
      return false;
    }

    const v1Candidates: Uint8Array[] = [];
    for (const token of stdSigHeader.split(/\s+/)) {
      const trimmed = token.trim();
      if (!trimmed) continue;
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx <= 0) continue;
      const version = trimmed.slice(0, commaIdx);
      const b64 = trimmed.slice(commaIdx + 1);
      if (version === 'v1') {
        const decoded = decodeBase64Strict(b64, true);
        if (decoded && decoded.byteLength === 32) {
          v1Candidates.push(decoded);
        }
      }
    }
    if (v1Candidates.length === 0) {
      return false;
    }

    const signedInput = concatPrefixAndBody(`${stdId}.${stdTsRaw}.`, bodyBytes);
    let stdMatched = false;
    for (const keyBytes of candidateKeys) {
      const expected = await hmacSha256Bytes(keyBytes, signedInput);
      for (const candidate of v1Candidates) {
        if (timingSafeEqualBytes(expected, candidate)) {
          stdMatched = true;
        }
      }
    }
    if (!stdMatched) {
      return false;
    }
  } else if (hasStd && !hasUltra) {
    return false;
  }

  // 2. Verify `X-UltraNews-Signature: sha256=<hex>` (+ `X-UltraNews-Timestamp`).
  if (ultraSigHeader) {
    if (!ultraTsRaw || !/^\d+$/.test(ultraTsRaw)) {
      return false;
    }
    const ts = Number(ultraTsRaw);
    if (!Number.isSafeInteger(ts) || Math.abs(nowSec - ts) > maxAgeSeconds) {
      return false;
    }
    if (stdTsRaw && stdTsRaw !== ultraTsRaw) {
      return false;
    }

    const match = /^sha256=([0-9a-fA-F]{64})$/.exec(ultraSigHeader.trim());
    if (!match) {
      return false;
    }
    const providedMac = hexToBytes(match[1]);
    if (!providedMac || providedMac.byteLength !== 32) {
      return false;
    }

    const signedInput = concatPrefixAndBody(`${ultraTsRaw}.`, bodyBytes);
    let ultraMatched = false;
    for (const keyBytes of candidateKeys) {
      const expected = await hmacSha256Bytes(keyBytes, signedInput);
      if (timingSafeEqualBytes(expected, providedMac)) {
        ultraMatched = true;
      }
    }
    if (!ultraMatched) {
      return false;
    }
  }

  return true;
}

// ============================================================================
// Markdown Dossier Formatter (Fallback when upstream returns JSON on `/stories/{slug}`)
// ============================================================================

function formatStoryDossierMarkdown(story: StoryDossier, siteUrl: string, baseUrl: string): string {
  const orig = story.original_reporting_count ?? story.independent_count;
  const reprints = story.wire_reprints ?? Math.max(story.independent_count - orig, 0);
  const lines: string[] = [
    `# ${story.title}`,
    '',
    `- **Canonical URL:** ${siteUrl}/story/${story.slug}`,
    `- **Status:** \`${story.status}\` (${story.independent_count} independent publishers · ${orig} original reporting origins · ${reprints} wire reprints · ${story.source_count} total articles)`,
    `- **First seen:** ${story.first_seen_at}`,
    `- **Last updated:** ${story.last_updated_at}`,
    `- **Methodology:** \`${story.methodology_version || 'evidence-graph-v1'}\``,
  ];

  if (story.epistemic) {
    const ep = story.epistemic;
    lines.push(
      `- **Epistemic Opinion (b, d, u, K):** belief=${ep.belief.toFixed(3)}, disbelief=${ep.disbelief.toFixed(3)}, uncertainty=${ep.uncertainty.toFixed(3)}, conflict_k=${ep.conflict_k.toFixed(3)} — *${ep.label}*`
    );
  }
  if (story.proof_hash) {
    lines.push(`- **Proof Hash:** \`sha256:${story.proof_hash}\``);
  }

  const lead = story.ai_summary?.consensus_lead || story.summary;
  if (lead) {
    lines.push('', '## Consensus Lead', '', lead);
  }

  if (story.ai_summary?.key_facts?.length) {
    lines.push('', '## Key Attributed Facts', '');
    for (const fact of story.ai_summary.key_facts) {
      const cites = fact.sources?.length ? ` *(${fact.sources.join(', ')})*` : '';
      lines.push(`- ${fact.fact}${cites}`);
    }
  }

  if (story.claims?.length) {
    lines.push('', '## Claim-Level Evidence Ledger', '');
    for (const claim of story.claims) {
      const badge =
        claim.expanded_status !== claim.status
          ? `${claim.status} / ${claim.expanded_status}`
          : claim.status;
      lines.push(
        `- **[\`${badge}\`]** (${claim.independence_group_count} origins · ${claim.evidence_strength}) ${claim.claim_text}`
      );
    }
  }

  if (story.ai_summary?.discrepancies?.length) {
    lines.push('', '## Where Newsrooms Disagree', '');
    for (const d of story.ai_summary.discrepancies) {
      lines.push(`- ${d}`);
    }
  }

  if (story.articles?.length) {
    lines.push('', '## Contributing Reporting (Chronological)', '');
    const sorted = [...story.articles].sort(
      (a, b) => new Date(a.published_date).getTime() - new Date(b.published_date).getTime()
    );
    for (const art of sorted) {
      const tag = art.is_syndicated
        ? ` [wire reprint${art.wire_credit ? `: ${art.wire_credit}` : ''}]`
        : ' [original]';
      lines.push(`- **${art.source.name}**${tag} (${art.published_date}): [${art.title}](${art.url})`);
    }
  }

  lines.push(
    '',
    '---',
    `JSON Dossier: \`${baseUrl}/api/v1/stories/${story.slug}\` · Receipt: \`${baseUrl}/api/v1/stories/${story.slug}/receipt\` · MCP 5.1.0: \`${baseUrl}/api/v1/mcp\``,
    ''
  );
  return lines.join('\n');
}

// ============================================================================
// Deep Zero-Dependency Client: UltraNewsClient
// ============================================================================

export interface UltraNewsClientOptions {
  /** Base URL of the Ultra News backend API (default: `"https://ultra-news-emc.koyeb.app"`). */
  baseUrl?: string;
  /** Canonical Ultra News web origin for `.md` links and fallback (default: `"https://ultra-news.vercel.app"`). */
  siteUrl?: string;
  /** Per-request timeout in milliseconds for REST & MCP JSON-RPC calls (default: `15000`). */
  timeoutMs?: number;
  /** Custom HTTP headers merged into every request. */
  headers?: Record<string, string>;
  /** Custom `fetch` implementation (for unit tests, custom proxies, or Next.js ISR options). */
  fetch?: typeof globalThis.fetch;
  /** Preferred MCP protocol version for JSON-RPC negotiation (default: `"2026-07-28"`). */
  mcpProtocolVersion?: string;
}

function stripTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function validateSlug(slug: string): string {
  const clean = (slug || '').trim().toLowerCase();
  if (!clean) {
    throw new UltraNewsError('Story slug must be a non-empty string.');
  }
  return encodeURIComponent(clean);
}

function normalizeDomainInput(domain: string): string {
  let clean = (domain || '').trim().toLowerCase();
  if (!clean) {
    throw new UltraNewsError('Publisher domain must be a non-empty string.');
  }
  if (clean.includes('://')) {
    try {
      clean = new URL(clean).hostname.toLowerCase();
    } catch {
      // Keep raw string if URL parsing fails.
    }
  }
  clean = clean.replace(/^www\./, '').replace(/\/.*$/, '');
  return encodeURIComponent(clean);
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Deep, zero-dependency client for Ultra News REST v1, MCP 5.1.0 Streamable HTTP,
 * and `Last-Event-ID`-resilient Server-Sent Events (`/api/v1/stream`).
 */
export class UltraNewsClient {
  readonly baseUrl: string;
  readonly siteUrl: string;
  private readonly timeoutMs: number;
  private readonly defaultHeaders: Record<string, string>;
  private readonly fetchImpl: typeof globalThis.fetch;
  private mcpProtocolVersion: string;
  private rpcIdCounter = 0;

  constructor(options: UltraNewsClientOptions = {}) {
    this.baseUrl = stripTrailingSlashes(options.baseUrl || DEFAULT_BASE_URL);
    this.siteUrl = stripTrailingSlashes(options.siteUrl || DEFAULT_SITE_URL);
    if (!/^https?:\/\//i.test(this.baseUrl)) {
      throw new UltraNewsError(`baseUrl must use http:// or https:// scheme, got "${this.baseUrl}".`);
    }
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.defaultHeaders = { ...(options.headers || {}) };
    this.mcpProtocolVersion = options.mcpProtocolVersion || DEFAULT_MCP_PROTOCOL_VERSION;

    const resolvedFetch = options.fetch ?? globalThis.fetch;
    if (typeof resolvedFetch !== 'function') {
      throw new UltraNewsError('Global fetch is unavailable; pass a fetch implementation in options.');
    }
    this.fetchImpl = resolvedFetch.bind(globalThis);
  }

  private buildUrl(path: string, query?: Record<string, string | number | boolean | undefined>): string {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${normalizedPath}`);
    if (query) {
      for (const [key, val] of Object.entries(query)) {
        if (val !== undefined && val !== null && val !== '') {
          url.searchParams.set(key, String(val));
        }
      }
    }
    return url.toString();
  }

  private async requestRaw(
    url: string,
    init: RequestInit & { timeoutMs?: number } = {}
  ): Promise<Response> {
    const { timeoutMs = this.timeoutMs, headers, signal: externalSignal, ...rest } = init;
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    try {
      return await this.fetchImpl(url, {
        ...rest,
        headers: {
          Accept: 'application/json',
          'User-Agent': `ultranews-ts-sdk/${SDK_VERSION}`,
          ...this.defaultHeaders,
          ...(headers as Record<string, string> | undefined),
        },
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut) {
        throw new UltraNewsError(`Request timed out after ${timeoutMs}ms: ${url}`);
      }
      throw err;
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  private async requestJson<T>(
    path: string,
    options: {
      method?: 'GET' | 'POST';
      query?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
      headers?: Record<string, string>;
    } = {}
  ): Promise<T> {
    const url = this.buildUrl(path, options.query);
    const reqHeaders: Record<string, string> = { ...(options.headers || {}) };
    let serializedBody: string | undefined;
    if (options.body !== undefined) {
      reqHeaders['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(options.body);
    }

    const res = await this.requestRaw(url, {
      method: options.method || 'GET',
      headers: reqHeaders,
      body: serializedBody,
    });

    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = rawText;
      }
    }

    if (!res.ok) {
      const detail =
        parsed && typeof parsed === 'object' && 'detail' in parsed
          ? String((parsed as { detail: unknown }).detail)
          : typeof parsed === 'string' && parsed.length > 0
            ? parsed.slice(0, 240)
            : res.statusText || 'Request failed';
      throw new UltraNewsHttpError(res.status, url, detail, parsed);
    }

    return parsed as T;
  }

  // --------------------------------------------------------------------------
  // REST v1 Methods
  // --------------------------------------------------------------------------

  /** Fetch today's corroborated Wire Room Briefing (`GET /api/v1/briefing`). */
  async getBriefing(options: BriefingOptions = {}): Promise<Briefing> {
    return this.requestJson<Briefing>('/api/v1/briefing', {
      query: {
        region: options.region,
        topic: options.topic,
        hours: options.hours,
        limit: options.limit,
      },
    });
  }

  /** List clustered stories with cursor pagination and corroboration filtering (`GET /api/v1/stories`). */
  async listStories(options: StoryListOptions = {}): Promise<StoryListResponse> {
    return this.requestJson<StoryListResponse>('/api/v1/stories', {
      query: {
        cursor: options.cursor,
        limit: options.limit,
        category: options.category,
        status: options.status,
        min_sources: options.minSources,
        sort: options.sort,
        q: options.q,
      },
    });
  }

  /** Fetch a complete story verification dossier by slug (`GET /api/v1/stories/{slug}`). */
  async getStory(slug: string): Promise<StoryDossier> {
    return this.requestJson<StoryDossier>(`/api/v1/stories/${validateSlug(slug)}`);
  }

  /** Fetch chronological status-transition milestones and confirmation lags (`GET /api/v1/stories/{slug}/trajectory`). */
  async getStoryTrajectory(slug: string): Promise<StoryTrajectory> {
    return this.requestJson<StoryTrajectory>(`/api/v1/stories/${validateSlug(slug)}/trajectory`);
  }

  /** Fetch the signed `ultranews-receipt-v1` cryptographic verification bundle (`GET /api/v1/stories/{slug}/receipt`). */
  async getStoryReceipt(slug: string): Promise<VerificationReceipt> {
    const encoded = validateSlug(slug);
    const raw = await this.requestJson<
      VerificationReceipt | { verification_receipt?: VerificationReceipt; receipt?: VerificationReceipt }
    >(`/api/v1/stories/${encoded}/receipt`);

    if (raw && typeof raw === 'object') {
      if ('verification_receipt' in raw && raw.verification_receipt) {
        return raw.verification_receipt;
      }
      if ('receipt' in raw && raw.receipt) {
        return raw.receipt;
      }
    }
    return raw as VerificationReceipt;
  }

  /**
   * Fetch a citation-ready Markdown verification dossier for a story.
   *
   * Hits `/api/v1/stories/{slug}/markdown` first (`text/markdown; charset=utf-8`),
   * falling back seamlessly to `/api/v1/stories/{slug}` (`Accept: text/markdown`)
   * or `/story/{slug}.md` so both V7 and legacy/frontend origins work cleanly.
   */
  async getStoryMarkdown(slug: string): Promise<string> {
    const encoded = validateSlug(slug);
    const v7MdUrl = this.buildUrl(`/api/v1/stories/${encoded}/markdown`);
    const v7Res = await this.requestRaw(v7MdUrl, {
      method: 'GET',
      headers: { Accept: 'text/markdown, text/plain;q=0.9' },
    });
    if (v7Res.ok) {
      return v7Res.text();
    }

    const apiUrl = this.buildUrl(`/api/v1/stories/${encoded}`);
    const res = await this.requestRaw(apiUrl, {
      method: 'GET',
      headers: {
        Accept: 'text/markdown, application/json;q=0.8',
      },
    });

    if (res.status === 404) {
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      // If baseUrl was pointed directly at the Next.js web origin, try `/story/{slug}.md`.
      if (!contentType.includes('application/json')) {
        const mdUrl = this.buildUrl(`/story/${encoded}.md`);
        const mdRes = await this.requestRaw(mdUrl, {
          method: 'GET',
          headers: { Accept: 'text/markdown' },
        });
        if (mdRes.ok) {
          return mdRes.text();
        }
      }
    }

    const bodyText = await res.text();
    if (!res.ok) {
      let detail = res.statusText || 'Request failed';
      try {
        const parsed = JSON.parse(bodyText) as { detail?: string };
        if (parsed?.detail) detail = String(parsed.detail);
      } catch {
        if (bodyText) detail = bodyText.slice(0, 240);
      }
      throw new UltraNewsHttpError(res.status, apiUrl, detail, bodyText);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/markdown') || bodyText.trimStart().startsWith('# ')) {
      return bodyText;
    }

    const story = JSON.parse(bodyText) as StoryDossier;
    return formatStoryDossierMarkdown(story, this.siteUrl, this.baseUrl);
  }

  /**
   * Decompose and evaluate a breaking headline or factual claim against independent
   * reporting origins (`POST /api/v1/verify`). Never treats `not_seen_on_wire` as false.
   */
  async verifyClaim(claim: string, options: VerifyClaimOptions = {}): Promise<ClaimVerificationResult> {
    const cleaned = (claim || '').trim();
    if (cleaned.length < 3) {
      throw new UltraNewsError('Claim must be at least 3 characters.');
    }
    const limit = options.limit !== undefined ? Math.max(1, Math.min(10, Math.trunc(options.limit))) : 5;
    return this.requestJson<ClaimVerificationResult>('/api/v1/verify', {
      method: 'POST',
      body: { claim: cleaned, limit },
    });
  }

  /**
   * Fetch rolling corroboration funnel, confirmation latency quantiles, and
   * Empirical-Bayes publisher break-first confirmation ledger (`GET /api/v1/track-record`).
   */
  async getTrackRecord(options: TrackRecordOptions = {}): Promise<TrackRecordResponse> {
    return this.requestJson<TrackRecordResponse>('/api/v1/track-record', {
      query: {
        days: options.days ?? 30,
        region: options.region ?? 'global',
        min_sample: options.minSample ?? 5,
      },
    });
  }

  /** Fetch multidimensional publisher identity, corroboration history, and feed health (`GET /api/v1/sources/{domain}/profile`). */
  async getSourceProfile(domain: string): Promise<SourceProfile> {
    return this.requestJson<SourceProfile>(`/api/v1/sources/${normalizeDomainInput(domain)}/profile`);
  }

  /**
   * Fetch the active & retired Ed25519 issuer JWKS keyset (`/.well-known/ultranews-issuer.json`
   * with automatic fallback to `/api/v1/.well-known/ultranews-issuer.json`).
   */
  async getIssuerJwks(): Promise<IssuerJwks> {
    const candidatePaths = [
      '/.well-known/ultranews-issuer.json',
      '/api/v1/.well-known/ultranews-issuer.json',
      '/api/v1/receipts/public-key',
    ];

    let lastError: unknown = null;
    for (const path of candidatePaths) {
      try {
        const res = await this.requestJson<IssuerJwks | IssuerJwk>(path);
        if (res && typeof res === 'object') {
          if ('keys' in res && Array.isArray(res.keys)) {
            return res;
          }
          if ('kty' in res && 'x' in res) {
            return { issuer: 'ultra-news', keys: [res] };
          }
        }
      } catch (err) {
        lastError = err;
        if (err instanceof UltraNewsHttpError && err.status === 404) {
          continue;
        }
        throw err;
      }
    }
    throw (
      lastError ??
      new UltraNewsError('Unable to locate issuer JWKS at /.well-known/ultranews-issuer.json.')
    );
  }

  // --------------------------------------------------------------------------
  // MCP 5.1.0 Stateless Streamable HTTP JSON-RPC 2.0 Methods (`/api/v1/mcp`)
  // --------------------------------------------------------------------------

  private async mcpRpc<T>(
    method: string,
    params: Record<string, unknown> = {},
    mcpNameHeader?: string
  ): Promise<T> {
    this.rpcIdCounter += 1;
    const reqId = this.rpcIdCounter;
    const url = this.buildUrl('/api/v1/mcp');

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'MCP-Protocol-Version': this.mcpProtocolVersion,
      'Mcp-Method': method,
    };
    if (mcpNameHeader) {
      headers['Mcp-Name'] = mcpNameHeader;
    }

    const res = await this.requestRaw(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: reqId,
        method,
        params,
      }),
    });

    const negotiatedHeader = res.headers.get('mcp-protocol-version');
    if (negotiatedHeader) {
      this.mcpProtocolVersion = negotiatedHeader.trim();
    }

    const text = await res.text();
    let envelope: {
      jsonrpc?: string;
      id?: number | string | null;
      result?: T;
      error?: { code?: number; message?: string; data?: unknown };
    } | null = null;

    try {
      envelope = text ? JSON.parse(text) : null;
    } catch {
      throw new UltraNewsHttpError(res.status, url, `Non-JSON MCP response: ${text.slice(0, 200)}`, text);
    }

    if (envelope?.error) {
      throw new UltraNewsMcpError(
        envelope.error.code ?? -32000,
        method,
        envelope.error.message || 'MCP JSON-RPC error',
        envelope.error.data
      );
    }

    if (!res.ok) {
      throw new UltraNewsHttpError(res.status, url, res.statusText || 'MCP HTTP error', envelope);
    }

    if (!envelope || !('result' in envelope)) {
      throw new UltraNewsMcpError(-32603, method, 'Malformed JSON-RPC response missing result.');
    }

    return envelope.result as T;
  }

  /** Negotiate MCP protocol version and inspect server capabilities (`initialize`). */
  async mcpInitialize(options: McpInitializeOptions = {}): Promise<McpInitializeResult> {
    const requestedVersion = options.protocolVersion || this.mcpProtocolVersion;
    const result = await this.mcpRpc<McpInitializeResult>('initialize', {
      protocolVersion: requestedVersion,
      capabilities: {},
      clientInfo: options.clientInfo || {
        name: '@ultranews/sdk',
        version: SDK_VERSION,
      },
    });
    if (result?.protocolVersion) {
      this.mcpProtocolVersion = result.protocolVersion;
    }
    return result;
  }

  /** List all read-only tools exposed by the Ultra News MCP 5.1.0 server (`tools/list`). */
  async mcpListTools(): Promise<McpToolDefinition[]> {
    const result = await this.mcpRpc<{ tools?: McpToolDefinition[] }>('tools/list', {});
    return Array.isArray(result?.tools) ? result.tools : [];
  }

  /**
   * Invoke an MCP 5.1.0 tool (`tools/call`) and return both MCP `content` blocks
   * and typed `structuredContent` (automatically parsed from JSON text if needed).
   */
  async mcpCallTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<McpToolCallResult<T>> {
    const cleanName = (name || '').trim();
    if (!cleanName) {
      throw new UltraNewsError('MCP tool name must be a non-empty string.');
    }
    const raw = await this.mcpRpc<{
      content?: McpContentBlock[];
      structuredContent?: T;
      isError?: boolean;
    }>(
      'tools/call',
      { name: cleanName, arguments: args },
      cleanName
    );

    const content = Array.isArray(raw?.content) ? raw.content : [];
    let structured = raw?.structuredContent;
    if (structured === undefined && content.length > 0 && typeof content[0].text === 'string') {
      try {
        structured = JSON.parse(content[0].text) as T;
      } catch {
        structured = content[0].text as unknown as T;
      }
    }

    return {
      content,
      structuredContent: (structured ?? ({} as T)) as T,
      isError: Boolean(raw?.isError),
    };
  }

  /** Read an MCP resource URI such as `ultranews://briefing/latest` or `ultranews://stories/{slug}/dossier`. */
  async mcpReadResource<T = Record<string, unknown>>(
    uri: string
  ): Promise<McpReadResourceResult<T>> {
    const cleanUri = (uri || '').trim();
    if (!cleanUri) {
      throw new UltraNewsError('MCP resource URI must be a non-empty string.');
    }
    const raw = await this.mcpRpc<{ contents?: McpResourceContent[] }>(
      'resources/read',
      { uri: cleanUri },
      cleanUri
    );
    const contents = Array.isArray(raw?.contents) ? raw.contents : [];
    let data: T | null = null;
    if (contents.length > 0 && typeof contents[0].text === 'string') {
      const mime = (contents[0].mimeType || 'application/json').toLowerCase();
      if (mime.includes('json')) {
        try {
          data = JSON.parse(contents[0].text) as T;
        } catch {
          data = null;
        }
      }
    }
    return { contents, data };
  }

  // --------------------------------------------------------------------------
  // Live SSE Transition Stream (`/api/v1/stream`) with Automatic `Last-Event-ID`
  // --------------------------------------------------------------------------

  /**
   * Consume real-time story corroboration transitions from `/api/v1/stream`
   * as an async generator with automatic `Last-Event-ID` cursor tracking and
   * seamless reconnection across 300s `max_lifetime` stream rotations.
   */
  async *streamEvents<T = Record<string, unknown>>(
    options: StreamEventsOptions = {}
  ): AsyncGenerator<StreamEvent<T>, void, undefined> {
    const {
      minSources,
      eventType,
      signal,
      reconnect = true,
      maxRetries = 8,
      initialRetryMs = 1_000,
      includeControlEvents = false,
    } = options;

    const allowedTypes =
      eventType === undefined
        ? null
        : new Set(
            (Array.isArray(eventType) ? eventType : String(eventType).split(','))
              .map((s) => s.trim())
              .filter(Boolean)
          );

    let trackedLastId: string | null =
      options.lastEventId !== undefined && options.lastEventId !== null && String(options.lastEventId).trim() !== ''
        ? String(options.lastEventId).trim()
        : null;

    let serverRetryMs = initialRetryMs;
    let consecutiveFailures = 0;

    while (!signal?.aborted) {
      const eventTypeParam = allowedTypes ? Array.from(allowedTypes).join(',') : undefined;
      const streamUrl = this.buildUrl('/api/v1/stream', {
        min_sources: minSources,
        event_type: eventTypeParam,
        last_event_id: trackedLastId ?? undefined,
      });

      const reqHeaders: Record<string, string> = {
        Accept: 'text/event-stream',
        'Cache-Control': 'no-cache',
        'User-Agent': `ultranews-ts-sdk/${SDK_VERSION}`,
        ...this.defaultHeaders,
      };
      if (trackedLastId !== null) {
        reqHeaders['Last-Event-ID'] = trackedLastId;
      }

      let response: Response;
      try {
        response = await this.fetchImpl(streamUrl, {
          method: 'GET',
          headers: reqHeaders,
          signal,
        });
      } catch (err) {
        if (signal?.aborted) return;
        consecutiveFailures += 1;
        if (!reconnect || consecutiveFailures > maxRetries) {
          throw err;
        }
        const backoff = Math.min(30_000, serverRetryMs * 2 ** (consecutiveFailures - 1));
        const jittered = Math.round(backoff * (0.5 + 0.5 * Math.random()));
        await sleepWithSignal(jittered, signal);
        continue;
      }

      if (!response.ok || !response.body) {
        const bodyText = await response.text().catch(() => '');
        if (
          reconnect &&
          (response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504) &&
          consecutiveFailures < maxRetries
        ) {
          consecutiveFailures += 1;
          const backoff = Math.min(30_000, serverRetryMs * 2 ** (consecutiveFailures - 1));
          const jittered = Math.round(backoff * (0.5 + 0.5 * Math.random()));
          await sleepWithSignal(jittered, signal);
          continue;
        }
        throw new UltraNewsHttpError(
          response.status,
          streamUrl,
          bodyText.slice(0, 200) || response.statusText || 'SSE connection failed',
          bodyText
        );
      }

      consecutiveFailures = 0;
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let frameId: string | null = null;
      let frameEvent = 'message';
      let dataLines: string[] = [];
      let rotatedByServer = false;

      const flushFrame = (): StreamEvent<T> | null => {
        if (frameId !== null) {
          trackedLastId = frameId;
        }
        if (dataLines.length === 0) {
          frameId = null;
          frameEvent = 'message';
          return null;
        }

        const rawData = dataLines.join('\n');
        const currentEvent = frameEvent;
        const currentId = frameId;
        frameId = null;
        frameEvent = 'message';
        dataLines = [];

        let parsedData: unknown = rawData;
        try {
          parsedData = JSON.parse(rawData);
        } catch {
          parsedData = rawData;
        }

        // Track monotonic event ID even if delivered inside JSON payload on legacy frames.
        if (
          currentId === null &&
          (currentEvent === 'status_event' || currentEvent === 'story_transition') &&
          parsedData &&
          typeof parsedData === 'object' &&
          'id' in parsedData &&
          (typeof (parsedData as { id: unknown }).id === 'number' ||
            typeof (parsedData as { id: unknown }).id === 'string')
        ) {
          trackedLastId = String((parsedData as { id: number | string }).id);
        }

        if (currentEvent === 'reconnect') {
          rotatedByServer = true;
        }

        const isControl =
          currentEvent === 'connected' ||
          currentEvent === 'ping' ||
          currentEvent === 'reconnect';
        if (isControl && !includeControlEvents) {
          return null;
        }

        if (!isControl && parsedData && typeof parsedData === 'object') {
          const rec = parsedData as Record<string, unknown>;
          if (minSources !== undefined && minSources > 1) {
            const count =
              typeof rec.independent_count === 'number'
                ? rec.independent_count
                : typeof rec.original_reporting_count === 'number'
                  ? rec.original_reporting_count
                  : null;
            if (count !== null && count < minSources) {
              return null;
            }
          }
          if (allowedTypes !== null) {
            const transitionType =
              typeof rec.event_type === 'string' ? rec.event_type : currentEvent;
            if (!allowedTypes.has(transitionType) && !allowedTypes.has(currentEvent)) {
              return null;
            }
          }
        }

        return {
          id: currentId,
          lastEventId: trackedLastId,
          event: currentEvent,
          data: parsedData as T,
          rawData,
        };
      };

      const processLine = (line: string): StreamEvent<T> | null => {
        if (line === '') {
          return flushFrame();
        }
        if (line.startsWith(':')) {
          return null;
        }
        const colonIdx = line.indexOf(':');
        const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
        let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
        if (value.startsWith(' ')) {
          value = value.slice(1);
        }

        if (field === 'id') {
          if (!value.includes('\0')) {
            frameId = value;
          }
        } else if (field === 'event') {
          frameEvent = value || 'message';
        } else if (field === 'data') {
          dataLines.push(value);
        } else if (field === 'retry') {
          if (/^\d+$/.test(value)) {
            serverRetryMs = Math.max(100, Number(value));
          }
        }
        return null;
      };

      try {
        while (!signal?.aborted) {
          const { value, done } = await reader.read();
          if (done) {
            buffer += decoder.decode();
            break;
          }
          buffer += decoder.decode(value, { stream: true });

          let cursor = 0;
          while (cursor < buffer.length) {
            const lfIdx = buffer.indexOf('\n', cursor);
            const crIdx = buffer.indexOf('\r', cursor);
            if (lfIdx === -1 && crIdx === -1) {
              break;
            }
            // Wait for next chunk if buffer ends on `\r` (could be split `\r\n`).
            if (crIdx !== -1 && (lfIdx === -1 || crIdx < lfIdx) && crIdx === buffer.length - 1) {
              break;
            }

            let lineEnd: number;
            let nextCursor: number;
            if (crIdx !== -1 && (lfIdx === -1 || crIdx < lfIdx)) {
              lineEnd = crIdx;
              nextCursor = buffer[crIdx + 1] === '\n' ? crIdx + 2 : crIdx + 1;
            } else {
              lineEnd = lfIdx;
              nextCursor = lfIdx + 1;
            }

            const line = buffer.slice(cursor, lineEnd);
            cursor = nextCursor;
            const emitted = processLine(line);
            if (emitted) {
              yield emitted;
            }
          }
          if (cursor > 0) {
            buffer = buffer.slice(cursor);
          }
        }

        if (!signal?.aborted && buffer.length > 0) {
          const trailing = processLine(buffer.replace(/\r$/, ''));
          if (trailing) {
            yield trailing;
          }
          buffer = '';
        }
        if (!signal?.aborted) {
          const finalEvent = flushFrame();
          if (finalEvent) {
            yield finalEvent;
          }
        }
      } catch (err) {
        if (signal?.aborted) return;
        if (!reconnect) throw err;
        consecutiveFailures += 1;
        if (consecutiveFailures > maxRetries) throw err;
      } finally {
        await reader.cancel().catch(() => undefined);
      }

      if (!reconnect || signal?.aborted) {
        return;
      }

      const delayMs = rotatedByServer
        ? Math.round(250 + 250 * Math.random())
        : Math.min(30_000, serverRetryMs * 2 ** Math.max(0, consecutiveFailures - 1));
      await sleepWithSignal(delayMs, signal);
    }
  }
}

/**
 * Top-level convenience async generator streaming `/api/v1/stream` transitions
 * with automatic `Last-Event-ID` tracking and reconnect handling.
 */
export function streamEvents<T = Record<string, unknown>>(
  options: StreamEventsOptions & { baseUrl?: string; headers?: Record<string, string> } = {}
): AsyncGenerator<StreamEvent<T>, void, undefined> {
  const { baseUrl, headers, ...streamOptions } = options;
  const client = new UltraNewsClient({ baseUrl, headers });
  return client.streamEvents<T>(streamOptions);
}
