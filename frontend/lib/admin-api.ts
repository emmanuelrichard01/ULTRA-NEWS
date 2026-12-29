/**
 * ULTRA-NEWS — Protected Editorial Review Console API Client
 *
 * Typed browser client wrapping all 5 `X-Admin-Key`-authenticated editorial
 * admin endpoints plus the public read endpoints used to inspect story
 * clusters, articles, and publisher profiles inside `/admin/editorial`.
 *
 * Zero hardcoded secrets: callers pass the operator's admin key per request.
 * All requests use `cache: 'no-store'` so mutations reflect immediately.
 */

import { BROWSER_API_URL } from './api';
import type {
  PaginatedResponse,
  SourceInfo,
  SourceProfile,
  StoryDetail,
  StoryDetailFull,
} from './types';

// ==========================================================================
// Types & Backend-Aligned Enum Constants
// ==========================================================================

/** Mirrors `Source.SourceRole.choices` in `backend/core/models.py`. */
export type SourceRoleValue =
  | 'wire_service'
  | 'major_newsroom'
  | 'specialist'
  | 'regional_newsroom'
  | 'primary_institution'
  | 'aggregator';

/** Mirrors `Source.SourceType.choices` in `backend/core/models.py`. */
export type SourceTypeValue = 'news' | 'primary';

export const SOURCE_ROLE_OPTIONS: { value: SourceRoleValue; label: string }[] = [
  { value: 'wire_service', label: 'Wire Service' },
  { value: 'major_newsroom', label: 'Major Newsroom' },
  { value: 'specialist', label: 'Specialist Publication' },
  { value: 'regional_newsroom', label: 'Regional Newsroom' },
  { value: 'primary_institution', label: 'Primary Institution' },
  { value: 'aggregator', label: 'Aggregator' },
];

export const SOURCE_TYPE_OPTIONS: { value: SourceTypeValue; label: string }[] = [
  { value: 'news', label: 'News Outlet' },
  { value: 'primary', label: 'Primary Source (Gov/Corporate)' },
];

/** Mirrors `REGION_LABELS` in `backend/core/source_registry.py`. */
export const REGION_OPTIONS: { value: string; label: string }[] = [
  { value: 'global', label: 'Global' },
  { value: 'africa', label: 'Africa' },
  { value: 'americas', label: 'Americas' },
  { value: 'asia', label: 'Asia' },
  { value: 'europe', label: 'Europe' },
  { value: 'middle-east', label: 'Middle East' },
  { value: 'oceania', label: 'Oceania' },
];

export type EditorialAuditAction =
  | 'split'
  | 'merge'
  | 'source_override'
  | 'synthesize'
  | string;

export interface EditorialAuditEntry {
  id: string;
  timestamp: string;
  action: EditorialAuditAction;
  summary: string;
  reason: string;
  details: Record<string, unknown>;
}

export interface EditorialAuditResponse {
  authenticated: true;
  count: number;
  entries: EditorialAuditEntry[];
}

export interface SplitStoryPayload {
  article_ids: number[];
  new_title?: string | null;
  reason: string;
}

export interface SplitStoryResult {
  action: 'split';
  original_story_slug: string;
  new_story_slug: string;
  moved_article_ids: number[];
  reason: string;
}

export interface MergeStoriesPayload {
  source_slug: string;
  target_slug: string;
  reason: string;
}

export interface MergeStoriesResult {
  action: 'merge';
  merged_from_slug: string;
  target_story_slug: string;
  moved_articles: number;
  target_independent_count: number;
  reason: string;
}

export interface SourceOverridePayload {
  parent_organization?: string;
  region?: string;
  country?: string;
  source_role?: SourceRoleValue | string;
  source_type?: SourceTypeValue | string;
  reason: string;
}

export interface SourceOverrideResult {
  action: 'source_override';
  publisher_domain: string;
  updated_feeds: number;
  updates: Record<string, string>;
  reason: string;
}

export interface SynthesizeStoryResult {
  status: string;
  story_id?: number;
  story_slug?: string;
  detail?: string;
}

// ==========================================================================
// Error Normalization
// ==========================================================================

export class AdminApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.detail = detail ?? message;
  }
}

function extractErrorDetail(body: unknown): string {
  if (!body) return '';
  if (typeof body === 'string') return body.trim();
  if (typeof body !== 'object') return '';

  const record = body as Record<string, unknown>;
  if (typeof record.detail === 'string') return record.detail.trim();
  if (typeof record.message === 'string') return record.message.trim();
  if (typeof record.error === 'string') return record.error.trim();

  // Django Ninja / Pydantic validation errors come back as `detail: [{ loc, msg }]`.
  if (Array.isArray(record.detail)) {
    const messages = record.detail
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const entry = item as Record<string, unknown>;
          const loc = Array.isArray(entry.loc)
            ? entry.loc.filter((part) => part !== 'body' && part !== 'payload').join('.')
            : '';
          const msg = typeof entry.msg === 'string' ? entry.msg : '';
          return loc && msg ? `${loc}: ${msg}` : msg;
        }
        return '';
      })
      .filter(Boolean);
    if (messages.length > 0) return messages.join('; ');
  }

  return '';
}

async function parseJsonOrText(res: Response): Promise<unknown> {
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return res.json().catch(() => null);
  }
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text.length > 240 ? `${text.slice(0, 240)}…` : text;
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { adminKey?: string } = {}
): Promise<T> {
  const { adminKey, headers: customHeaders, ...init } = options;
  const base = BROWSER_API_URL.replace(/\/+$/, '');
  const url = `${base}${path}`;

  const headers = new Headers(customHeaders);
  headers.set('Accept', 'application/json');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (adminKey !== undefined) {
    const cleaned = adminKey.trim();
    if (!cleaned) {
      throw new AdminApiError(401, 'Invalid admin key — enter an X-Admin-Key value.');
    }
    headers.set('X-Admin-Key', cleaned);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers,
      cache: 'no-store',
    });
  } catch {
    throw new AdminApiError(
      0,
      `Unable to reach the backend API (${base}). Verify connectivity and that CORS allows the X-Admin-Key header.`,
      'Network or CORS preflight failure'
    );
  }

  const body = await parseJsonOrText(res);
  if (!res.ok) {
    const detail = extractErrorDetail(body);
    if (res.status === 401 || res.status === 403) {
      throw new AdminApiError(
        res.status,
        detail && /admin/i.test(detail) ? detail : 'Invalid admin key',
        detail || 'Unauthorized'
      );
    }
    if (res.status === 400 || res.status === 422) {
      throw new AdminApiError(
        res.status,
        detail || `Validation failed (${res.status}). Check your inputs and try again.`,
        detail || `HTTP ${res.status}`
      );
    }
    if (res.status === 404) {
      throw new AdminApiError(
        res.status,
        detail || 'Requested story or source domain was not found.',
        detail || 'Not found'
      );
    }
    if (res.status === 503) {
      throw new AdminApiError(
        res.status,
        detail || 'Service temporarily unavailable (no background worker is accepting jobs).',
        detail || 'Service unavailable'
      );
    }
    throw new AdminApiError(
      res.status,
      detail || `Request failed (${res.status}).`,
      detail || `HTTP ${res.status}`
    );
  }

  return body as T;
}

// ==========================================================================
// Admin Editorial Endpoints (require `X-Admin-Key`)
// ==========================================================================

export async function fetchEditorialAudit(
  adminKey: string
): Promise<EditorialAuditResponse> {
  return requestJson<EditorialAuditResponse>('/api/v1/admin/editorial/audit', {
    method: 'GET',
    adminKey,
  });
}

export async function splitStoryCluster(
  adminKey: string,
  storySlug: string,
  payload: SplitStoryPayload
): Promise<SplitStoryResult> {
  const cleanSlug = storySlug.trim();
  if (!cleanSlug) {
    throw new AdminApiError(400, 'Select a story cluster before running a split.');
  }
  return requestJson<SplitStoryResult>(
    `/api/v1/admin/stories/${encodeURIComponent(cleanSlug)}/split`,
    {
      method: 'POST',
      adminKey,
      body: JSON.stringify(payload),
    }
  );
}

export async function mergeStoryClusters(
  adminKey: string,
  payload: MergeStoriesPayload
): Promise<MergeStoriesResult> {
  const sourceSlug = payload.source_slug.trim();
  const targetSlug = payload.target_slug.trim();
  if (!sourceSlug || !targetSlug) {
    throw new AdminApiError(400, 'Both source_slug and target_slug are required.');
  }
  if (sourceSlug === targetSlug) {
    throw new AdminApiError(400, 'source_slug and target_slug must differ.');
  }
  return requestJson<MergeStoriesResult>('/api/v1/admin/stories/merge', {
    method: 'POST',
    adminKey,
    body: JSON.stringify({
      source_slug: sourceSlug,
      target_slug: targetSlug,
      reason: payload.reason.trim(),
    }),
  });
}

export async function overrideSourceMetadata(
  adminKey: string,
  domain: string,
  payload: SourceOverridePayload
): Promise<SourceOverrideResult> {
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanDomain) {
    throw new AdminApiError(400, 'Select a publisher domain to override.');
  }
  return requestJson<SourceOverrideResult>(
    `/api/v1/admin/sources/${encodeURIComponent(cleanDomain)}/override`,
    {
      method: 'POST',
      adminKey,
      body: JSON.stringify(payload),
    }
  );
}

export async function synthesizeStory(
  adminKey: string,
  storySlug: string
): Promise<SynthesizeStoryResult> {
  const cleanSlug = storySlug.trim();
  if (!cleanSlug) {
    throw new AdminApiError(400, 'Select a story cluster to re-synthesize.');
  }
  return requestJson<SynthesizeStoryResult>(
    `/api/v1/admin/stories/${encodeURIComponent(cleanSlug)}/synthesize`,
    {
      method: 'POST',
      adminKey,
    }
  );
}

// ==========================================================================
// Public Read Helpers (browser-side browsing inside the console)
// ==========================================================================

export async function searchStoriesClient(
  query = '',
  limit = 20
): Promise<PaginatedResponse<StoryDetail>> {
  const params = new URLSearchParams();
  const trimmed = query.trim();
  if (trimmed) params.set('q', trimmed);
  params.set('limit', String(Math.max(1, Math.min(limit, 50))));
  return requestJson<PaginatedResponse<StoryDetail>>(
    `/api/v1/stories?${params.toString()}`,
    { method: 'GET' }
  );
}

export async function fetchStoryClient(slug: string): Promise<StoryDetailFull> {
  const cleanSlug = slug.trim();
  if (!cleanSlug) {
    throw new AdminApiError(400, 'Enter a story slug to load.');
  }
  return requestJson<StoryDetailFull>(
    `/api/v1/stories/${encodeURIComponent(cleanSlug)}`,
    { method: 'GET' }
  );
}

export async function fetchSourcesClient(): Promise<SourceInfo[]> {
  return requestJson<SourceInfo[]>('/api/v1/sources', { method: 'GET' });
}

export async function fetchSourceProfileClient(
  domain: string
): Promise<SourceProfile> {
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanDomain) {
    throw new AdminApiError(400, 'Select a publisher domain to inspect.');
  }
  return requestJson<SourceProfile>(
    `/api/v1/sources/${encodeURIComponent(cleanDomain)}/profile`,
    { method: 'GET' }
  );
}

export { BROWSER_API_URL };
