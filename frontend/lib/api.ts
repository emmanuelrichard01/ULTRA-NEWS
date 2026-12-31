import { cache } from 'react';

/**
 * ULTRA-NEWS V3 — Centralized API Client
 *
 * Single source of truth for all backend API calls.
 * Uses Next.js server-side fetch with ISR caching.
 */

import type {
  ArticleDetail,
  Briefing,
  IssuerJwk,
  IssuerJwks,
  PaginatedResponse,
  ReceiptVerificationResult,
  SourceInfo,
  StoryDetail,
  StoryDetailFull,
  StoryTrajectory,
  TopicPulseResponse,
  TrackRecordResponse,
  VerificationReceipt,
} from './types';

/**
 * Base URL for browser-initiated requests.
 *
 * Exported because streaming endpoints (/ask, /stream), verification receipts,
 * and client-side widgets are called directly from client components — import
 * this constant rather than hardcoding a backend host.
 */
export const BROWSER_API_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'
).replace(/\/+$/, '');

/**
 * Base URL for server-side (RSC) fetches.
 *
 * Falls back through: explicit API_URL -> the public URL -> localhost.
 *
 * It used to default straight to `http://backend:8000`, the Docker compose
 * service name. That resolves only inside the compose network, so running
 * `npm run dev` on the host — the ordinary way to work on the frontend — made
 * every server-rendered fetch fail with ENOTFOUND and every story page render
 * as a 404. Defaulting to localhost means the host workflow works untouched,
 * while compose still overrides API_URL to reach the backend container.
 */
const API_URL =
  typeof window === 'undefined'
    ? (
        process.env.API_URL ||
        process.env.NEXT_PUBLIC_API_URL ||
        'http://localhost:8000'
      ).replace(/\/+$/, '')
    : BROWSER_API_URL;

/**
 * Headers for server-side reads.
 *
 * Carries INTERNAL_API_TOKEN, which exempts this caller from the API's per-IP
 * rate limit. A build is a legitimate burst from one address — `next build`
 * prerenders nine topic pages, two ranked editions and sixty story pages
 * across seven parallel workers, comfortably past a hundred requests in a few
 * seconds — so against a 60/minute budget the pages that were supposed to be
 * static came out empty and fell back to rendering on demand. ISR revalidation
 * has the same shape.
 *
 * Deliberately NOT prefixed `NEXT_PUBLIC_`: that would inline it into the
 * client bundle and hand every visitor a token that turns off our own rate
 * limiting. The `typeof window` guard is a second belt — this function returns
 * nothing in a browser even if the variable somehow existed there.
 *
 * Unset, the header is simply absent and every request is metered as before.
 */
function serverHeaders(): HeadersInit | undefined {
  if (typeof window !== 'undefined') return undefined;
  const token = process.env.INTERNAL_API_TOKEN;
  return token ? { 'X-Internal-Token': token } : undefined;
}

// ==========================================================================
// Stories
// ==========================================================================

/**
 * Story orderings.
 *
 *   latest        newest first. The only one that paginates — it keys on
 *                 (first_seen_at, id), which never changes once a story exists.
 *   momentum      independent outlets gained inside a recent window. Powers the
 *                 Developing edition.
 *   significance  weight of corroboration. Powers The Record.
 *   velocity      lifetime average outlets/hour. Leaderboard only.
 *
 * All but `latest` are ranking SNAPSHOTS capped to one page. Their sort keys are
 * rewritten continuously by the clustering worker, so paging through them would
 * repeat and drop stories as rows cross the cursor boundary between requests.
 */
export type StorySort = 'latest' | 'momentum' | 'significance' | 'velocity';

export interface FetchStoriesOptions {
  /**
   * Minimum independent publishers. This is the corroboration filter and it
   * maps straight onto the API's `min_sources`, so the number the reader picks
   * is the number the database filters on — no tier lookup in between to drift.
   */
  minSources?: number;
  category?: string;
  cursor?: string;
  limit?: number;
  query?: string;
  sort?: StorySort;
  /** Override Next.js Data Cache revalidation window (defaults to 600s). */
  revalidate?: number;
}

export async function fetchStories(
  options: FetchStoriesOptions = {}
): Promise<PaginatedResponse<StoryDetail>> {
  const { minSources, category, cursor, limit = 20, query, sort, revalidate = 600 } = options;

  const params = new URLSearchParams();
  if (minSources && minSources > 1) params.set('min_sources', String(minSources));
  if (category) params.set('category', category);
  if (cursor) params.set('cursor', cursor);
  if (query) params.set('q', query);
  if (sort) params.set('sort', sort);
  params.set('limit', limit.toString());

  try {
    const res = await fetch(`${API_URL}/api/v1/stories?${params.toString()}`, {
      headers: serverHeaders(),
      next: { revalidate },
    });
    if (!res.ok) {
      console.error(`[API] fetchStories failed: ${res.status}`);
      return { items: [], count: 0 };
    }
    return res.json();
  } catch (error) {
    console.error('[API] fetchStories error:', error);
    return { items: [], count: 0 };
  }
}

/**
 * Stories accumulating independent coverage fastest, for The Wire's sidebar.
 *
 * Reads `sort=momentum`, NOT `sort=velocity`.
 *
 * This panel used to fetch velocity, and velocity_score is independent_count
 * divided by hours alive — an average over a story's whole life, which ranks
 * NEWEST rather than fastest-spreading. Measured against the live corpus, its
 * top twenty were all single-outlet stories, the leader being a twenty-minute
 * old item scoring 55/hr; a story fifteen newsrooms had confirmed over a day
 * could not place. The panel then filtered to stories with two or more outlets,
 * found that none of its twenty qualified, and rendered nothing — so every
 * reader of The Wire paid for the round trip and got an empty column.
 *
 * `momentum_outlets` is the column built for this question: independent outlets
 * that joined inside a recent window, refreshed when an article joins a cluster
 * and swept every five minutes so it DECAYS as the window slides. It answers
 * "what is being picked up right now", which is what the panel always claimed
 * to show.
 */
export async function fetchMomentumStories(
  options: { category?: string; limit?: number; revalidate?: number } = {}
): Promise<StoryDetail[]> {
  const page = await fetchStories({
    sort: 'momentum',
    limit: options.limit ?? 8,
    category: options.category,
    revalidate: options.revalidate,
  });
  return page.items;
}

/**
 * The most recent stories another newsroom has independently confirmed.
 *
 * The Wire is ordered by recency, so its first row is whatever landed most
 * recently — which on a corpus that is overwhelmingly single-source is usually
 * one outlet's unconfirmed report. Handing that the front page's hero spends
 * the loudest promise the product can make on the weakest evidence it has.
 *
 * Asking the API for `sort=latest&min_sources=2&limit=1` gets the front page a
 * lead that is both current and corroborated, which is the judgement a wire
 * editor makes. It is a different question from The Record's, which ranks by
 * weight of evidence and ignores recency — so the two editions do not end up
 * leading with the same story every day.
 */
export async function fetchLeadStories(
  options: { category?: string; limit?: number; revalidate?: number } = {}
): Promise<StoryDetail[]> {
  const page = await fetchStories({
    sort: 'latest',
    minSources: 2,
    limit: options.limit ?? 5,
    category: options.category,
    revalidate: options.revalidate,
  });
  return page.items;
}

/**
 * Every beat's pulse. Null on failure: a topic page without its pulse is
 * still a topic page, so this never throws.
 */
export async function fetchTopicPulse(): Promise<TopicPulseResponse | null> {
  try {
    const res = await fetch(`${API_URL}/api/v1/topics`, {
      headers: serverHeaders(),
      next: { revalidate: 900 },
    });
    if (!res.ok) return null;
    return (await res.json()) as TopicPulseResponse;
  } catch {
    return null;
  }
}

// ==========================================================================
// Story Detail
// ==========================================================================

/**
 * Deduplicated per render pass.
 *
 * `generateMetadata` and the page component both need the story, and without
 * `cache()` that is two round-trips for every story view — Next only dedupes
 * successful, identically-configured `fetch` calls, and a failed one is retried
 * in full.
 */
export const fetchStory = cache(async function fetchStory(
  slug: string
): Promise<StoryDetailFull | null> {
  try {
    const res = await fetch(
      `${API_URL}/api/v1/stories/${encodeURIComponent(slug)}`,
      // `revalidate` is required alongside the tags, not implied by them.
      // Next 15 changed the fetch default to `no-store`, so a tagged-but-
      // otherwise-unconfigured request is uncached — which also forces the
      // whole route to render on demand. This was the only fetch missing it,
      // and it was the one whose page had precise tag invalidation available:
      // the backend calls the revalidate webhook when a cluster changes, so
      // `revalidateTag('story:<slug>')` drops exactly this entry. The interval
      // is a backstop for a missed webhook.
      { headers: serverHeaders(), next: { tags: [`story:${slug}`, 'story'], revalidate: 3600 } }
    );
    if (!res.ok) {
      if (res.status !== 404) {
        console.error(`[API] fetchStory failed for ${slug}: ${res.status}`);
      }
      return null;
    }
    return res.json();
  } catch (error) {
    console.error(`[API] fetchStory error for ${slug}:`, error);
    return null;
  }
});

// ==========================================================================
// Article Detail
// ==========================================================================

/**
 * Fetch a single article.
 *
 * Lives here rather than inline in the page, which had its own copy pointing at
 * NEXT_PUBLIC_API_URL with `cache: 'no-store'` — a second, subtly different API
 * client that missed every fix applied to this one.
 */
export const fetchArticle = cache(async function fetchArticle(
  slug: string
): Promise<ArticleDetail | null> {
  try {
    const res = await fetch(
      `${API_URL}/api/v1/articles/${encodeURIComponent(slug)}`,
      { headers: serverHeaders(), next: { revalidate: 3600 } }
    );
    if (!res.ok) {
      if (res.status !== 404) {
        console.error(`[API] fetchArticle failed for ${slug}: ${res.status}`);
      }
      return null;
    }
    return res.json();
  } catch (error) {
    console.error(`[API] fetchArticle error for ${slug}:`, error);
    return null;
  }
});

// ==========================================================================
// Related Stories
// ==========================================================================

export async function fetchRelatedStories(slug: string): Promise<StoryDetail[]> {
  try {
    const res = await fetch(
      `${API_URL}/api/v1/stories/${encodeURIComponent(slug)}/related?limit=5`,
      { headers: serverHeaders(), next: { revalidate: 3600 } }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return data.items || [];
  } catch {
    return [];
  }
}

// ==========================================================================
// Sources
// ==========================================================================

export async function fetchSources(): Promise<SourceInfo[]> {
  try {
    const res = await fetch(`${API_URL}/api/v1/sources`, {
      headers: serverHeaders(),
      next: { revalidate: 3600 },
    });
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

// ==========================================================================
// Briefing
// ==========================================================================

export interface FetchBriefingOptions {
  region?: string;
  topic?: string;
  hours?: number;
}

/**
 * Today's corroborated stories, digested. The backend synthesizes briefings
 * hourly, so a 30-minute revalidation interval stays fresh without unnecessary
 * Vercel Data Cache write churn.
 */
export async function fetchBriefing(
  options: FetchBriefingOptions = {}
): Promise<Briefing | null> {
  try {
    const params = new URLSearchParams();
    if (options.region && options.region !== 'global') params.set('region', options.region);
    if (options.topic) params.set('topic', options.topic);
    if (options.hours) params.set('hours', String(options.hours));
    const qs = params.toString();
    const url = `${API_URL}/api/v1/briefing${qs ? `?${qs}` : ''}`;
    const res = await fetch(url, {
      headers: serverHeaders(),
      next: { revalidate: 1800, tags: ['briefing'] },
    });
    if (!res.ok) return null;
    return res.json();
  } catch (error) {
    console.error('[API] fetchBriefing error:', error);
    return null;
  }
}

// ==========================================================================
// Evidence Platform v5: Claim Verification, Source Profiles, Corrections, Method
// ==========================================================================

export async function verifyClaim(
  claim: string,
  limit = 5,
  liveSearch = true
): Promise<import('./types').ClaimVerificationResult> {
  const res = await fetch(`${BROWSER_API_URL}/api/v1/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ claim, limit, live_search: liveSearch }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(detail || `Verification failed (${res.status})`);
  }
  return res.json();
}

export async function fetchSourceProfile(
  domain: string
): Promise<import('./types').SourceProfile | null> {
  try {
    const res = await fetch(
      `${API_URL}/api/v1/sources/${encodeURIComponent(domain)}/profile`,
      { headers: serverHeaders(), next: { revalidate: 3600 } }
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchCorrections(
  options: { story?: string; reason?: string; limit?: number } = {}
): Promise<import('./types').CorrectionsResponse | null> {
  try {
    const params = new URLSearchParams();
    if (options.story) params.set('story', options.story);
    if (options.reason) params.set('reason', options.reason);
    if (options.limit) params.set('limit', String(options.limit));
    const qs = params.toString();
    const res = await fetch(
      `${API_URL}/api/v1/corrections${qs ? `?${qs}` : ''}`,
      { headers: serverHeaders(), next: { revalidate: 1800 } }
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchMethodology(): Promise<import('./types').MethodologyResponse | null> {
  try {
    const res = await fetch(`${API_URL}/api/v1/methodology`, {
      headers: serverHeaders(),
      next: { revalidate: 3600 },
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchStorylines(
  limit = 12
): Promise<import('./types').StorylinesResponse | null> {
  try {
    const res = await fetch(`${API_URL}/api/v1/storylines?limit=${limit}`, {
      headers: serverHeaders(),
      next: { revalidate: 1800 },
    });
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export const fetchStoryline = cache(async function fetchStoryline(
  slug: string
): Promise<import('./types').StorylineDetail | null> {
  try {
    const res = await fetch(
      `${API_URL}/api/v1/storylines/${encodeURIComponent(slug)}`,
      { headers: serverHeaders(), next: { revalidate: 1800 } }
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
});

// ==========================================================================
// V7 Frontier Platform: Trajectory, Track Record & Cryptographic Receipts
// ==========================================================================

/**
 * Fetch the longitudinal corroboration trajectory (`StoryStatusEvent` milestones
 * plus elapsed minutes to confirmation and corroboration) for a story.
 */
export async function fetchStoryTrajectory(
  slug: string
): Promise<StoryTrajectory | null> {
  try {
    const res = await fetch(
      `${API_URL}/api/v1/stories/${encodeURIComponent(slug)}/trajectory`,
      {
        headers: serverHeaders(),
        next: { revalidate: 3600, tags: [`story:${slug}`, 'story'] },
      }
    );
    if (!res.ok) {
      if (res.status !== 404) {
        console.error(`[API] fetchStoryTrajectory failed for ${slug}: ${res.status}`);
      }
      return null;
    }
    return (await res.json()) as StoryTrajectory;
  } catch (error) {
    console.error(`[API] fetchStoryTrajectory error for ${slug}:`, error);
    return null;
  }
}

/**
 * Fetch the rolling public corroboration track record (funnel, latency quantiles,
 * recent lifecycle transitions, and empirical-Bayes publisher break-first ledger).
 */
export async function fetchTrackRecord(
  days = 30,
  region = 'global',
  minSample = 5
): Promise<TrackRecordResponse | null> {
  try {
    const params = new URLSearchParams();
    const safeDays = Number.isFinite(days)
      ? Math.max(1, Math.min(365, Math.trunc(days)))
      : 30;
    const safeMinSample = Number.isFinite(minSample)
      ? Math.max(1, Math.min(50, Math.trunc(minSample)))
      : 5;

    params.set('days', String(safeDays));
    if (region && region.trim()) {
      params.set('region', region.trim().toLowerCase());
    }
    params.set('min_sample', String(safeMinSample));

    const res = await fetch(`${API_URL}/api/v1/track-record?${params.toString()}`, {
      headers: serverHeaders(),
      next: { revalidate: 1800, tags: ['track-record'] },
    });
    if (!res.ok) {
      console.error(`[API] fetchTrackRecord failed: ${res.status}`);
      return null;
    }
    return (await res.json()) as TrackRecordResponse;
  } catch (error) {
    console.error('[API] fetchTrackRecord error:', error);
    return null;
  }
}

/**
 * Fetch the Ed25519-signed RFC 9162 Merkle verification receipt for a story.
 */
export async function fetchStoryReceipt(
  slug: string
): Promise<VerificationReceipt | null> {
  try {
    const res = await fetch(
      `${API_URL}/api/v1/stories/${encodeURIComponent(slug)}/receipt`,
      {
        headers: serverHeaders(),
        next: { revalidate: 3600, tags: [`story:${slug}`, 'story'] },
      }
    );
    if (!res.ok) {
      if (res.status !== 404) {
        console.error(`[API] fetchStoryReceipt failed for ${slug}: ${res.status}`);
      }
      return null;
    }
    return (await res.json()) as VerificationReceipt;
  } catch (error) {
    console.error(`[API] fetchStoryReceipt error for ${slug}:`, error);
    return null;
  }
}

/**
 * Submit a `VerificationReceipt` bundle to the stateless server verifier
 * (`POST /api/v1/receipts/verify`). Never throws on transport/HTTP errors —
 * returns a structured `ReceiptVerificationResult` with actionable `errors`.
 */
export async function verifyReceiptRemote(
  receipt: VerificationReceipt
): Promise<ReceiptVerificationResult> {
  const fallbackBase = {
    valid: false,
    merkle_valid: false,
    proof_hash_valid: false,
    signature_valid: false,
    key_id: receipt?.key_id || '',
    leaf_count: Array.isArray(receipt?.leaves) ? receipt.leaves.length : 0,
  };

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (typeof window === 'undefined' && process.env.INTERNAL_API_TOKEN) {
      headers['X-Internal-Token'] = process.env.INTERNAL_API_TOKEN;
    }

    const res = await fetch(`${API_URL}/api/v1/receipts/verify`, {
      method: 'POST',
      headers,
      body: JSON.stringify(receipt),
      cache: 'no-store',
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return {
        ...fallbackBase,
        errors: [detail || `Remote receipt verification failed (${res.status}).`],
      };
    }

    return (await res.json()) as ReceiptVerificationResult;
  } catch (error) {
    console.error('[API] verifyReceiptRemote error:', error);
    return {
      ...fallbackBase,
      errors: [
        error instanceof Error
          ? error.message
          : 'Network error contacting remote receipt verifier.',
      ],
    };
  }
}

function normalizeJwksPayload(raw: unknown): IssuerJwks | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (Array.isArray(record.keys)) {
    return {
      issuer: typeof record.issuer === 'string' ? record.issuer : undefined,
      schema_version:
        typeof record.schema_version === 'string' ? record.schema_version : undefined,
      keys: record.keys as IssuerJwk[],
    };
  }
  if (
    typeof record.kid === 'string' &&
    typeof record.kty === 'string' &&
    typeof record.x === 'string'
  ) {
    return {
      keys: [record as unknown as IssuerJwk],
    };
  }
  return null;
}

/**
 * Fetch Ultra News's RFC 8037 Ed25519 issuer JWKS keyset
 * (`/.well-known/ultranews-issuer.json`, with `/api/v1/receipts/public-key` fallback).
 */
export async function fetchIssuerJwks(): Promise<IssuerJwks | null> {
  const endpoints = [
    `${API_URL}/api/v1/.well-known/ultranews-issuer.json`,
    `${API_URL}/api/v1/receipts/public-key`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, {
        headers: serverHeaders(),
        next: { revalidate: 3600, tags: ['issuer-jwks'] },
      });
      if (res.status === 404) continue;
      if (!res.ok) {
        console.error(`[API] fetchIssuerJwks failed (${url}): ${res.status}`);
        return null;
      }
      const normalized = normalizeJwksPayload(await res.json());
      if (normalized) return normalized;
    } catch (error) {
      console.error(`[API] fetchIssuerJwks error (${url}):`, error);
    }
  }

  return null;
}


