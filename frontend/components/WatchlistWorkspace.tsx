"use client";

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { EditorialCard } from '@/components/EditorialMotion';
import { ArrowRight, CheckIcon, DownloadIcon, LinkIcon } from '@/components/icons';
import { GlassSlidingLens, useGlassPointer } from '@/components/LiquidGlass';
import { CopyActionButton } from '@/components/SourceDirectory';
import { BROWSER_API_URL } from '@/lib/api';
import { relativeTime } from '@/lib/time';
import { CATEGORY_MAP, type PaginatedResponse, type StoryDetail } from '@/lib/types';

/**
 * Zero-account Saved Watchlists Workspace (`/rss#watchlist`).
 *
 * Persists custom corroboration-gated watchlists in `localStorage`
 * (`ultranews:watchlists:v1`), supports stateless URL-hash sharing/importing
 * (`#watchlist=<base64url>`), previews live matching stories via debounced
 * `/api/v1/stories?...&limit=3`, generates `WATCHLIST_RULES` + Standard Webhooks
 * HMAC verification snippets, and exports all saved watchlists as a single
 * combined OPML 2.0 bundle.
 */

const STORAGE_KEY = 'ultranews:watchlists:v1';
const STORAGE_EVENT = 'ultranews:watchlists-change';
const HASH_EVENT = 'ultranews:watchlist-hash-change';
const HASH_PREFIX = '#watchlist=';

export type CorroborationFloor = 1 | 2 | 3;

export interface WatchlistDraft {
  name: string;
  query: string;
  topic: string;
  region: string;
  minSources: CorroborationFloor;
  originalOnly: boolean;
}

export interface SavedWatchlist extends WatchlistDraft {
  id: string;
  createdAt: string;
}

interface ShareEnvelope {
  v: 1;
  items: WatchlistDraft[];
}

const REGION_OPTIONS = [
  { id: '', label: 'All regions (Global)' },
  { id: 'africa', label: 'Africa' },
  { id: 'nigeria', label: 'Nigeria' },
  { id: 'americas', label: 'Americas' },
  { id: 'europe', label: 'Europe' },
  { id: 'asia', label: 'Asia' },
  { id: 'middle-east', label: 'Middle East' },
  { id: 'oceania', label: 'Oceania' },
] as const;

const REGION_LABEL_MAP: Record<string, string> = Object.fromEntries(
  REGION_OPTIONS.map((r) => [r.id, r.label])
);

const BEAT_OPTIONS = Object.values(CATEGORY_MAP);

export const STARTER_PRESETS: ReadonlyArray<{
  id: string;
  summary: string;
  draft: WatchlistDraft;
}> = [
  {
    id: 'nigeria-macro-tech',
    summary: 'CBN monetary policy, FX liquidity, sovereign debt & West African tech.',
    draft: {
      name: 'Nigeria Macro & Tech',
      query: 'Nigeria CBN naira fintech',
      topic: 'business',
      region: 'nigeria',
      minSources: 2,
      originalOnly: true,
    },
  },
  {
    id: 'global-central-banks',
    summary: 'Fed, ECB, BoJ, BoE & IMF rate decisions confirmed across independent desks.',
    draft: {
      name: 'Global Central Banks',
      query: 'Federal Reserve ECB central bank rate',
      topic: 'business',
      region: '',
      minSources: 2,
      originalOnly: true,
    },
  },
  {
    id: 'ai-frontier-infra',
    summary: 'Frontier model releases, GPU supply chains, data-center power & compute.',
    draft: {
      name: 'AI Frontier & Infrastructure',
      query: 'AI model semiconductor GPU data center',
      topic: 'tech',
      region: '',
      minSources: 2,
      originalOnly: true,
    },
  },
  {
    id: 'global-geopolitics',
    summary: 'High-corroboration diplomacy, sanctions, treaties & cross-border security.',
    draft: {
      name: 'Global Geopolitics & Security',
      query: 'ceasefire sanctions summit defense treaty',
      topic: 'world',
      region: '',
      minSources: 3,
      originalOnly: true,
    },
  },
];

const DEFAULT_DRAFT: WatchlistDraft = STARTER_PRESETS[0].draft;

function clampFloor(val: unknown): CorroborationFloor {
  const n = Number(val);
  if (n === 1) return 1;
  if (n >= 3) return 3;
  return 2;
}

function sanitizeDraft(raw: unknown): WatchlistDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const query = typeof rec.query === 'string' ? rec.query.trim().slice(0, 140) : '';
  const rawTopic = typeof rec.topic === 'string' ? rec.topic.trim().toLowerCase() : '';
  const topic = rawTopic && CATEGORY_MAP[rawTopic] ? rawTopic : '';
  const rawRegion = typeof rec.region === 'string' ? rec.region.trim().toLowerCase() : '';
  const region = REGION_OPTIONS.some((r) => r.id === rawRegion) ? rawRegion : '';
  const minSources = clampFloor(rec.minSources ?? rec.min_sources);
  const originalOnly =
    typeof rec.originalOnly === 'boolean'
      ? rec.originalOnly
      : typeof rec.original_only === 'boolean'
        ? rec.original_only
        : true;
  const rawName = typeof rec.name === 'string' ? rec.name.trim().slice(0, 80) : '';

  if (!rawName && !query && !topic && !region) return null;

  const fallbackName = deriveWatchlistName({ query, topic, region, minSources });
  return {
    name: rawName || fallbackName,
    query,
    topic,
    region,
    minSources,
    originalOnly,
  };
}

function sanitizeSavedWatchlist(raw: unknown, indexFallback = 0): SavedWatchlist | null {
  const base = sanitizeDraft(raw);
  if (!base) return null;
  const rec = raw as Record<string, unknown>;
  const id =
    typeof rec.id === 'string' && rec.id.trim()
      ? rec.id.trim().slice(0, 64)
      : `wl-${indexFallback}-${ watchlistFingerprint(base) }`;
  const createdAt =
    typeof rec.createdAt === 'string' && !Number.isNaN(Date.parse(rec.createdAt))
      ? rec.createdAt
      : new Date().toISOString();
  return {
    ...base,
    id,
    createdAt,
  };
}

export function watchlistFingerprint(w: WatchlistDraft): string {
  return [
    w.query.trim().toLowerCase(),
    w.topic.trim().toLowerCase(),
    w.region.trim().toLowerCase(),
    String(w.minSources),
    w.originalOnly ? '1' : '0',
  ].join('|');
}

function deriveWatchlistName(opts: {
  query: string;
  topic: string;
  region: string;
  minSources: CorroborationFloor;
}): string {
  const parts: string[] = [];
  if (opts.query.trim()) {
    parts.push(opts.query.trim().slice(0, 42));
  }
  if (opts.topic && CATEGORY_MAP[opts.topic]) {
    parts.push(CATEGORY_MAP[opts.topic].displayName);
  }
  if (opts.region && REGION_LABEL_MAP[opts.region] && opts.region !== '') {
    parts.push(REGION_LABEL_MAP[opts.region]);
  }
  if (parts.length === 0) {
    return `Corroborated Wire (${opts.minSources}+ desks)`;
  }
  return parts.join(' · ').slice(0, 80);
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(token: string): string | null {
  try {
    const cleaned = token.trim().replace(/-/g, '+').replace(/_/g, '/');
    if (!cleaned || cleaned.length > 16384) return null;
    const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function encodeWatchlistHash(items: WatchlistDraft[]): string {
  const payload: ShareEnvelope = {
    v: 1,
    items: items.map((item) => ({
      name: item.name,
      query: item.query,
      topic: item.topic,
      region: item.region,
      minSources: item.minSources,
      originalOnly: item.originalOnly,
    })),
  };
  return `${HASH_PREFIX}${encodeBase64Url(JSON.stringify(payload))}`;
}

function parseWatchlistHash(hash: string): WatchlistDraft[] | null {
  if (!hash || !hash.startsWith(HASH_PREFIX)) return null;
  const token = hash.slice(HASH_PREFIX.length).trim();
  if (!token) return null;
  const jsonText = decodeBase64Url(token);
  if (!jsonText) return null;
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    if (Array.isArray(parsed)) {
      const valid = parsed.map((x) => sanitizeDraft(x)).filter((x): x is WatchlistDraft => x !== null);
      return valid.length > 0 ? valid : null;
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.items)) {
        const valid = obj.items
          .map((x) => sanitizeDraft(x))
          .filter((x): x is WatchlistDraft => x !== null);
        return valid.length > 0 ? valid : null;
      }
      const single = sanitizeDraft(obj);
      return single ? [single] : null;
    }
    return null;
  } catch {
    return null;
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildWatchlistFeedUrl(apiBase: string, draft: WatchlistDraft): string {
  const cleanBase = apiBase.replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (draft.query.trim()) params.set('q', draft.query.trim());
  if (draft.topic) params.set('topic', draft.topic);
  if (draft.region) params.set('region', draft.region);
  params.set('min_sources', String(draft.minSources));
  if (draft.originalOnly) params.set('original_only', '1');
  return `${cleanBase}/api/v1/feeds/watch.xml?${params.toString()}`;
}

export function buildWatchlistWebhookBundle(draft: WatchlistDraft): string {
  const ruleObject: Record<string, unknown> = {
    name: draft.name.trim() || deriveWatchlistName(draft),
    ...(draft.query.trim() ? { query: draft.query.trim() } : {}),
    ...(draft.topic ? { topic: draft.topic } : {}),
    ...(draft.region ? { region: draft.region } : {}),
    min_sources: draft.minSources,
    original_only: draft.originalOnly,
    lookback_hours: 24,
    triggers: ['corroboration_reached', 'dispute_detected', 'correction_issued'],
  };

  const rulesJson = JSON.stringify([ruleObject], null, 2);

  return [
    `// 1. WATCHLIST_RULES environment configuration (backend/core/alerts.py)`,
    `// Set ALERT_WEBHOOK_URL="https://your-endpoint.example/webhooks/ultranews"`,
    `// Set ALERT_WEBHOOK_SECRET="whsec_<base64_32_byte_secret>"`,
    `const WATCHLIST_RULES = ${rulesJson};`,
    ``,
    `// 2. Standard Webhooks (webhook-signature: v1,<b64>) + X-UltraNews-Signature verifier`,
    `import { createHmac, timingSafeEqual } from 'node:crypto';`,
    ``,
    `export function verifyUltraNewsWebhook(rawBody: Buffer, headers: Headers, secret: string): boolean {`,
    `  const msgId = headers.get('webhook-id') ?? '';`,
    `  const ts = headers.get('webhook-timestamp') ?? headers.get('x-ultranews-timestamp') ?? '';`,
    `  const sigHeader = headers.get('webhook-signature') ?? '';`,
    `  if (!msgId || !/^-?\\d+$/.test(ts) || Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > 300) {`,
    `    return false;`,
    `  }`,
    `  const key = secret.startsWith('whsec_')`,
    `    ? Buffer.from(secret.slice(6), 'base64')`,
    `    : Buffer.from(secret, 'utf8');`,
    `  const signed = Buffer.concat([Buffer.from(\`\${msgId}.\${ts}.\`, 'utf8'), rawBody]);`,
    `  const expected = createHmac('sha256', key).update(signed).digest();`,
    `  return sigHeader.split(/\\s+/).some((token) => {`,
    `    if (!token.startsWith('v1,')) return false;`,
    `    const actual = Buffer.from(token.slice(3), 'base64');`,
    `    return actual.length === expected.length && timingSafeEqual(actual, expected);`,
    `  });`,
    `}`,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Referentially-stable external stores for localStorage & window.location.hash
// ---------------------------------------------------------------------------

const SERVER_EMPTY_WATCHLISTS: SavedWatchlist[] = [];
let cachedRawWatchlists: string | null = null;
let cachedParsedWatchlists: SavedWatchlist[] = SERVER_EMPTY_WATCHLISTS;

function readWatchlistsSnapshot(): SavedWatchlist[] {
  if (typeof window === 'undefined') return SERVER_EMPTY_WATCHLISTS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRawWatchlists) return cachedParsedWatchlists;
    cachedRawWatchlists = raw;
    if (!raw) {
      cachedParsedWatchlists = SERVER_EMPTY_WATCHLISTS;
      return cachedParsedWatchlists;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      cachedParsedWatchlists = SERVER_EMPTY_WATCHLISTS;
      return cachedParsedWatchlists;
    }
    cachedParsedWatchlists = parsed
      .map((item, idx) => sanitizeSavedWatchlist(item, idx))
      .filter((item): item is SavedWatchlist => item !== null);
    return cachedParsedWatchlists;
  } catch {
    return SERVER_EMPTY_WATCHLISTS;
  }
}

function subscribeWatchlists(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    if (ev instanceof StorageEvent && ev.key !== null && ev.key !== STORAGE_KEY) {
      return;
    }
    onStoreChange();
  };
  window.addEventListener('storage', handler);
  window.addEventListener(STORAGE_EVENT, handler);
  return () => {
    window.removeEventListener('storage', handler);
    window.removeEventListener(STORAGE_EVENT, handler);
  };
}

function persistWatchlists(next: SavedWatchlist[]): void {
  if (typeof window === 'undefined') return;
  try {
    const serialized = JSON.stringify(next);
    cachedRawWatchlists = serialized;
    cachedParsedWatchlists = next;
    window.localStorage.setItem(STORAGE_KEY, serialized);
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // Ignore storage quota errors in private browsing modes.
  }
}

function readHashSnapshot(): string {
  if (typeof window === 'undefined') return '';
  return window.location.hash || '';
}

function subscribeHash(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('hashchange', onStoreChange);
  window.addEventListener('popstate', onStoreChange);
  window.addEventListener(HASH_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('hashchange', onStoreChange);
    window.removeEventListener('popstate', onStoreChange);
    window.removeEventListener(HASH_EVENT, onStoreChange);
  };
}

function setLocationHashQuietly(nextHash: string): void {
  if (typeof window === 'undefined') return;
  const url = `${window.location.pathname}${window.location.search}${nextHash}`;
  window.history.replaceState(null, '', url);
  window.dispatchEvent(new Event(HASH_EVENT));
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function WatchlistWorkspace({
  apiBase = BROWSER_API_URL,
}: {
  apiBase?: string;
}) {
  const cleanBase = (apiBase || BROWSER_API_URL).replace(/\/+$/, '');

  const savedWatchlists = useSyncExternalStore(
    subscribeWatchlists,
    readWatchlistsSnapshot,
    () => SERVER_EMPTY_WATCHLISTS
  );
  const locationHash = useSyncExternalStore(subscribeHash, readHashSnapshot, () => '');

  const sharedFromHash = useMemo(() => parseWatchlistHash(locationHash), [locationHash]);

  const [draftState, setDraftState] = useState<{
    editedForHash: string | null;
    draft: WatchlistDraft;
  }>({
    editedForHash: null,
    draft: DEFAULT_DRAFT,
  });

  const [dismissedHash, setDismissedHash] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [opmlSaved, setOpmlSaved] = useState(false);
  const [shareCopiedId, setShareCopiedId] = useState<string | null>(null);

  const floorTrackRef = useRef<HTMLDivElement>(null);
  const opmlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveGlass = useGlassPointer<HTMLButtonElement>();
  const opmlGlass = useGlassPointer<HTMLButtonElement>();

  useEffect(() => {
    return () => {
      if (opmlTimerRef.current) clearTimeout(opmlTimerRef.current);
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const flashNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setStatusNotice(null);
      noticeTimerRef.current = null;
    }, 3200);
  }, []);

  // When a valid `#watchlist=<base64url>` link is opened and the user has not
  // yet overridden it in this session, mirror its primary rule straight into the
  // builder and live preview with zero setState-in-effect.
  const activeDraft: WatchlistDraft =
    sharedFromHash &&
    sharedFromHash.length > 0 &&
    draftState.editedForHash !== locationHash &&
    dismissedHash !== locationHash
      ? sharedFromHash[0]
      : draftState.draft;

  const updateDraft = useCallback(
    (patch: Partial<WatchlistDraft>) => {
      setDraftState((prev) => {
        const current =
          sharedFromHash &&
          sharedFromHash.length > 0 &&
          prev.editedForHash !== locationHash &&
          dismissedHash !== locationHash
            ? sharedFromHash[0]
            : prev.draft;
        return {
          editedForHash: locationHash,
          draft: { ...current, ...patch },
        };
      });
    },
    [dismissedHash, locationHash, sharedFromHash]
  );

  const loadDraft = useCallback(
    (next: WatchlistDraft) => {
      setDraftState({
        editedForHash: locationHash,
        draft: { ...next },
      });
    },
    [locationHash]
  );

  // Live debounced matching-stories preview (`/api/v1/stories?...&limit=3`)
  const previewQueryString = useMemo(() => {
    const params = new URLSearchParams();
    const combinedQuery = [
      activeDraft.query.trim(),
      !activeDraft.query.trim() && activeDraft.region
        ? REGION_LABEL_MAP[activeDraft.region] ?? activeDraft.region
        : '',
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    if (combinedQuery) params.set('q', combinedQuery);
    if (activeDraft.topic) params.set('category', activeDraft.topic);
    if (activeDraft.region) params.set('region', activeDraft.region);
    if (activeDraft.minSources > 1) params.set('min_sources', String(activeDraft.minSources));
    if (activeDraft.originalOnly) params.set('original_only', '1');
    params.set('sort', 'latest');
    params.set('limit', '3');
    return params.toString();
  }, [
    activeDraft.minSources,
    activeDraft.originalOnly,
    activeDraft.query,
    activeDraft.region,
    activeDraft.topic,
  ]);

  const [previewResult, setPreviewResult] = useState<{
    resolvedKey: string;
    items: StoryDetail[];
    totalCount: number;
    error: string | null;
  }>({
    resolvedKey: '',
    items: [],
    totalCount: 0,
    error: null,
  });

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`${cleanBase}/api/v1/stories?${previewQueryString}`, {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        if (!res.ok) {
          setPreviewResult((prev) => ({
            resolvedKey: previewQueryString,
            items: prev.items,
            totalCount: 0,
            error: `Preview unavailable (HTTP ${res.status})`,
          }));
          return;
        }
        const payload = (await res.json()) as PaginatedResponse<StoryDetail>;
        const rawItems = Array.isArray(payload.items) ? payload.items : [];
        const filteredItems = activeDraft.originalOnly
          ? rawItems.filter(
              (s) => (s.original_reporting_count ?? s.independent_count) >= activeDraft.minSources
            )
          : rawItems;
        setPreviewResult({
          resolvedKey: previewQueryString,
          items: filteredItems.slice(0, 3),
          totalCount:
            typeof payload.count === 'number' ? payload.count : filteredItems.length,
          error: null,
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        setPreviewResult({
          resolvedKey: previewQueryString,
          items: [],
          totalCount: 0,
          error:
            err instanceof Error
              ? 'Live preview offline — RSS & webhook rules still generate deterministically.'
              : 'Live preview offline.',
        });
      }
    }, 260);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [activeDraft.minSources, activeDraft.originalOnly, cleanBase, previewQueryString]);

  const isPreviewLoading = previewResult.resolvedKey !== previewQueryString;

  const activeWatchUrl = useMemo(
    () => buildWatchlistFeedUrl(cleanBase, activeDraft),
    [activeDraft, cleanBase]
  );

  const activeWebhookSnippet = useMemo(
    () => buildWatchlistWebhookBundle(activeDraft),
    [activeDraft]
  );

  const handleSaveDraft = useCallback(() => {
    const resolvedName = activeDraft.name.trim() || deriveWatchlistName(activeDraft);
    const candidate: WatchlistDraft = {
      ...activeDraft,
      name: resolvedName,
    };
    const fp = watchlistFingerprint(candidate);
    const existingIdx = savedWatchlists.findIndex((item) => watchlistFingerprint(item) === fp);

    if (existingIdx >= 0) {
      const updated = savedWatchlists.map((item, idx) =>
        idx === existingIdx ? { ...item, name: resolvedName } : item
      );
      persistWatchlists(updated);
      flashNotice(`Updated "${resolvedName}" in local watchlists.`);
      return;
    }

    const entry: SavedWatchlist = {
      ...candidate,
      id: `wl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: new Date().toISOString(),
    };
    persistWatchlists([entry, ...savedWatchlists]);
    flashNotice(`Saved "${resolvedName}" (${savedWatchlists.length + 1} total).`);
  }, [activeDraft, flashNotice, savedWatchlists]);

  const handleAddPreset = useCallback(
    (presetDraft: WatchlistDraft) => {
      loadDraft(presetDraft);
      const fp = watchlistFingerprint(presetDraft);
      if (savedWatchlists.some((w) => watchlistFingerprint(w) === fp)) {
        flashNotice(`Loaded "${presetDraft.name}" into builder.`);
        return;
      }
      const entry: SavedWatchlist = {
        ...presetDraft,
        id: `wl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
      };
      persistWatchlists([entry, ...savedWatchlists]);
      flashNotice(`Added preset "${presetDraft.name}".`);
    },
    [flashNotice, loadDraft, savedWatchlists]
  );

  const handleImportShared = useCallback(() => {
    if (!sharedFromHash || sharedFromHash.length === 0) return;
    const existingFps = new Set(savedWatchlists.map((w) => watchlistFingerprint(w)));
    const nowIso = new Date().toISOString();
    const additions: SavedWatchlist[] = [];

    sharedFromHash.forEach((item, idx) => {
      const fp = watchlistFingerprint(item);
      if (!existingFps.has(fp)) {
        existingFps.add(fp);
        additions.push({
          ...item,
          name: item.name.trim() || deriveWatchlistName(item),
          id: `wl-imp-${Date.now().toString(36)}-${idx}`,
          createdAt: nowIso,
        });
      }
    });

    if (additions.length > 0) {
      persistWatchlists([...additions, ...savedWatchlists]);
      flashNotice(
        `Imported ${additions.length} shared ${additions.length === 1 ? 'watchlist' : 'watchlists'}.`
      );
    } else {
      flashNotice('Shared watchlist is already in your saved list.');
    }
    loadDraft(sharedFromHash[0]);
    setLocationHashQuietly('#watchlist');
  }, [flashNotice, loadDraft, savedWatchlists, sharedFromHash]);

  const handleDismissShared = useCallback(() => {
    setDismissedHash(locationHash);
    setLocationHashQuietly('#watchlist');
  }, [locationHash]);

  const handleDeleteWatchlist = useCallback(
    (id: string, name: string) => {
      const next = savedWatchlists.filter((w) => w.id !== id);
      persistWatchlists(next);
      flashNotice(`Removed "${name}".`);
    },
    [flashNotice, savedWatchlists]
  );

  const handleCopyShareUrl = useCallback(
    async (items: WatchlistDraft[], key: string) => {
      if (typeof window === 'undefined' || items.length === 0) return;
      const hash = encodeWatchlistHash(items);
      const shareUrl = `${window.location.origin}${window.location.pathname}${hash}`;
      setLocationHashQuietly(hash);
      try {
        await navigator.clipboard.writeText(shareUrl);
      } catch {
        // URL bar already updated with shareable hash as fallback.
      }
      setShareCopiedId(key);
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
      shareTimerRef.current = setTimeout(() => {
        setShareCopiedId(null);
        shareTimerRef.current = null;
      }, 2000);
    },
    []
  );

  const handleDownloadCombinedOpml = useCallback(() => {
    const targets: WatchlistDraft[] =
      savedWatchlists.length > 0 ? savedWatchlists : [activeDraft];
    const nowUtc = new Date().toUTCString();
    const siteHome = typeof window !== 'undefined' ? window.location.origin : 'https://ultranews.app';

    const outlines = targets
      .map((item) => {
        const title = item.name.trim() || deriveWatchlistName(item);
        const xmlUrl = buildWatchlistFeedUrl(cleanBase, item);
        const qualifiers = [
          `${item.minSources}+ desks`,
          item.originalOnly ? 'original reporting' : 'all reprints',
          item.topic ? `#${item.topic}` : null,
          item.region ? REGION_LABEL_MAP[item.region] ?? item.region : null,
        ]
          .filter(Boolean)
          .join(' · ');
        const fullLabel = `Ultra News Watchlist — ${title} (${qualifiers})`;
        return `      <outline type="rss" text="${escapeXml(fullLabel)}" title="${escapeXml(fullLabel)}" xmlUrl="${escapeXml(xmlUrl)}" htmlUrl="${escapeXml(`${siteHome}/rss#watchlist`)}" />`;
      })
      .join('\n');

    const opml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Ultra News — Saved Corroborated Watchlists (${targets.length})</title>
    <dateCreated>${escapeXml(nowUtc)}</dateCreated>
  </head>
  <body>
    <outline text="Ultra News Saved Watchlists" title="Ultra News Saved Watchlists">
${outlines}
    </outline>
  </body>
</opml>
`;

    const blob = new Blob([opml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ultranews-watchlists.opml';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    setOpmlSaved(true);
    if (opmlTimerRef.current) clearTimeout(opmlTimerRef.current);
    opmlTimerRef.current = setTimeout(() => {
      setOpmlSaved(false);
      opmlTimerRef.current = null;
    }, 2200);
  }, [activeDraft, cleanBase, savedWatchlists]);

  const showSharedBanner =
    Boolean(sharedFromHash && sharedFromHash.length > 0) && dismissedHash !== locationHash;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-display-lg font-display text-[var(--foreground)]">
            Zero-account saved watchlists
          </h2>
          <p className="text-body-sm measure mt-1.5 text-[var(--foreground-muted)]">
            Build corroboration-gated RSS feeds and signed Standard Webhooks rules. Stored locally in
            your browser (<code className="font-data text-[11.5px]">ultranews:watchlists:v1</code>)
            with stateless URL-hash sharing and one-click combined OPML 2.0 export.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {savedWatchlists.length > 0 && (
            <button
              type="button"
              onClick={() => void handleCopyShareUrl(savedWatchlists, 'all')}
              className="font-data inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-2 text-[11.5px] font-medium text-[var(--foreground)] transition-[border-color,background-color,color] duration-150 ease-[var(--ease-out)] hover:border-[var(--foreground)] active:scale-[0.98]"
            >
              {shareCopiedId === 'all' ? (
                <>
                  <CheckIcon size={12} className="text-[var(--verified-teal)]" />
                  <span>Share URL copied</span>
                </>
              ) : (
                <>
                  <LinkIcon size={12} />
                  <span>Share all ({savedWatchlists.length})</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={handleDownloadCombinedOpml}
            {...opmlGlass}
            className="glass-control font-data inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-pill)] px-4 py-2 text-[11.5px] font-medium text-[var(--foreground)] active:scale-[0.98]"
          >
            {opmlSaved ? (
              <CheckIcon size={12} className="text-[var(--verified-teal)]" />
            ) : (
              <DownloadIcon size={12} />
            )}
            <span>
              {opmlSaved
                ? 'Combined OPML exported'
                : savedWatchlists.length > 0
                  ? `Export all (${savedWatchlists.length}) as OPML 2.0`
                  : 'Export current rule as OPML 2.0'}
            </span>
          </button>
        </div>
      </div>

      {/* Stateless URL-Hash Import Strip */}
      {showSharedBanner && sharedFromHash && (
        <div
          role="region"
          aria-label="Shared watchlist link detected"
          className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/[0.07] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
        >
          <div className="min-w-0">
            <p className="font-data text-[11px] font-semibold uppercase tracking-wider text-[var(--verified-teal)]">
              Shared watchlist link loaded ({sharedFromHash.length}{' '}
              {sharedFromHash.length === 1 ? 'rule' : 'rules'})
            </p>
            <p className="mt-0.5 text-[13.5px] text-[var(--foreground)]">
              {sharedFromHash.map((w) => w.name).join(' · ')}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleImportShared}
              className="pill pill-solid cursor-pointer text-[12px]"
            >
              Import to saved watchlists
            </button>
            <button
              type="button"
              onClick={handleDismissShared}
              className="pill pill-outline cursor-pointer text-[12px]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Starter Presets Bar */}
      <div className="rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
            Starter intelligence presets
          </span>
          <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
            Select to preview &amp; add
          </span>
        </div>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {STARTER_PRESETS.map((preset) => {
            const isSaved = savedWatchlists.some(
              (w) => watchlistFingerprint(w) === watchlistFingerprint(preset.draft)
            );
            const isLoaded =
              watchlistFingerprint(activeDraft) === watchlistFingerprint(preset.draft);
            return (
              <div
                key={preset.id}
                className={`flex flex-col justify-between gap-2.5 rounded-lg border p-3 transition-[border-color,background-color] duration-150 ease-[var(--ease-out)] ${
                  isLoaded
                    ? 'border-[var(--foreground)] bg-[var(--surface)]/75'
                    : 'border-[var(--border)] bg-[var(--background)] hover:border-[var(--border-hover)]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13.5px] font-semibold leading-snug text-[var(--foreground)]">
                      {preset.draft.name}
                    </span>
                    <span className="font-data shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10px] tabular-nums text-[var(--foreground-muted)]">
                      {preset.draft.minSources}+
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] leading-snug text-[var(--foreground-muted)]">
                    {preset.summary}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-[var(--border)]/70 pt-2">
                  <button
                    type="button"
                    onClick={() => loadDraft(preset.draft)}
                    className="font-data cursor-pointer text-[11px] font-medium text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
                  >
                    {isLoaded ? 'Active in builder' : 'Preview rule'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddPreset(preset.draft)}
                    className={`font-data cursor-pointer text-[11px] font-semibold ${
                      isSaved
                        ? 'text-[var(--verified-teal)]'
                        : 'text-[var(--accent)] hover:underline'
                    }`}
                  >
                    {isSaved ? 'Saved' : '+ Save preset'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main Two-Column Workspace: Builder (Left) + Live Debounced Matching Preview (Right) */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        {/* Builder Form */}
        <EditorialCard tone="elevated" surfaceClassName="flex h-full flex-col justify-between p-5 sm:p-6">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3.5">
              <h3 className="font-display text-[24px] leading-tight text-[var(--foreground)]">
                Rule builder
              </h3>
              {statusNotice ? (
                <span
                  role="status"
                  aria-live="polite"
                  className="font-data text-[11px] font-medium text-[var(--verified-teal)]"
                >
                  {statusNotice}
                </span>
              ) : (
                <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
                  RSS 2.0 + Standard Webhooks
                </span>
              )}
            </div>

            <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
              <label className="block min-w-0">
                <span className="font-data mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Watchlist name
                </span>
                <input
                  type="text"
                  name="watchlist-name"
                  autoComplete="off"
                  value={activeDraft.name}
                  onChange={(e) => updateDraft({ name: e.target.value })}
                  placeholder="e.g. Sovereign Debt & Central Banks"
                  className="w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 focus-visible:outline-none"
                />
              </label>

              <label className="block min-w-0">
                <span className="font-data mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Keywords / entity query
                </span>
                <input
                  type="text"
                  name="watchlist-query"
                  autoComplete="off"
                  value={activeDraft.query}
                  onChange={(e) => updateDraft({ query: e.target.value })}
                  placeholder="e.g. Nigeria, Federal Reserve, Nvidia"
                  className="w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[13.5px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 focus-visible:outline-none"
                />
              </label>
            </div>

            <div className="mt-3.5 grid gap-3.5 sm:grid-cols-2">
              <label className="block min-w-0">
                <span className="font-data mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Topic beat
                </span>
                <select
                  value={activeDraft.topic}
                  onChange={(e) => updateDraft({ topic: e.target.value })}
                  className="w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-2.5 py-2 text-[13.5px] text-[var(--foreground)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 focus-visible:outline-none"
                >
                  <option value="">All beats</option>
                  {BEAT_OPTIONS.map((b) => (
                    <option key={b.slug} value={b.slug}>
                      {b.displayName}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block min-w-0">
                <span className="font-data mb-1 block text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Region lens
                </span>
                <select
                  value={activeDraft.region}
                  onChange={(e) => updateDraft({ region: e.target.value })}
                  className="w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--background)] px-2.5 py-2 text-[13.5px] text-[var(--foreground)] focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/25 focus-visible:outline-none"
                >
                  {REGION_OPTIONS.map((r) => (
                    <option key={r.id || 'global'} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                  Corroboration floor
                </span>
                <div
                  ref={floorTrackRef}
                  role="group"
                  aria-label="Minimum independent outlets"
                  className="glass-track relative inline-flex items-center gap-1 rounded-[var(--radius-pill)] p-1"
                >
                  <GlassSlidingLens
                    containerRef={floorTrackRef}
                    activeKey={String(activeDraft.minSources)}
                    variant="pill"
                  />
                  {([1, 2, 3] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={activeDraft.minSources === n}
                      onClick={() => updateDraft({ minSources: n })}
                      className={`font-data relative z-[1] cursor-pointer rounded-[var(--radius-pill)] px-2.5 py-1 text-[11px] tabular-nums transition-colors duration-150 ${
                        activeDraft.minSources === n
                          ? 'font-medium text-[var(--inverse-foreground)]'
                          : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                      }`}
                    >
                      {n}+
                    </button>
                  ))}
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-[var(--foreground-muted)] select-none">
                <input
                  type="checkbox"
                  checked={activeDraft.originalOnly}
                  onChange={(e) => updateDraft({ originalOnly: e.target.checked })}
                  className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)]"
                />
                <span>Exclude wire reprints</span>
              </label>
            </div>
          </div>

          {/* Active Feed URL + Save / Copy Actions */}
          <div className="mt-5 space-y-3 border-t border-[var(--border)] pt-4">
            <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 pl-3">
              <code
                title={activeWatchUrl}
                className="font-data min-w-0 flex-1 truncate text-[11.5px] text-[var(--foreground)] select-all"
              >
                {activeWatchUrl}
              </code>
              <CopyActionButton
                value={activeWatchUrl}
                label="Copy RSS"
                variant="outline"
                className="!min-w-[88px] !py-1"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  {...saveGlass}
                  className="pill pill-solid cursor-pointer text-[12px]"
                >
                  Save watchlist
                </button>
                <CopyActionButton
                  value={activeWebhookSnippet}
                  label="Copy WATCHLIST_RULES + HMAC"
                  copiedLabel="Rules + HMAC copied"
                  variant="outline"
                  className="!py-1.5"
                />
              </div>

              <a
                href={activeWatchUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-cursor="external"
                className="font-data group inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
              >
                Open XML
                <ArrowRight size={12} className="nudge-arrow" />
              </a>
            </div>
          </div>
        </EditorialCard>

        {/* Live Debounced Matching-Stories Preview */}
        <EditorialCard
          tone="elevated"
          surfaceClassName="flex h-full flex-col justify-between p-5 sm:p-6"
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3.5">
              <h3 className="font-display text-[24px] leading-tight text-[var(--foreground)]">
                Live matching clusters
              </h3>
              <span
                aria-live="polite"
                className="font-data inline-flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--foreground-subtle)]"
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    isPreviewLoading
                      ? 'bg-[var(--signal-amber)]'
                      : previewResult.error
                        ? 'bg-[var(--foreground-subtle)]'
                        : 'bg-[var(--verified-teal)]'
                  }`}
                />
                <span>
                  {isPreviewLoading
                    ? 'Querying wire…'
                    : previewResult.error
                      ? 'Offline'
                      : `${previewResult.totalCount.toLocaleString()} matching`}
                </span>
              </span>
            </div>

            {previewResult.error ? (
              <div className="mt-4 border-l-2 border-[var(--border-strong)] pl-3.5 text-[13px] leading-relaxed text-[var(--foreground-muted)]">
                {previewResult.error}
              </div>
            ) : previewResult.items.length === 0 && !isPreviewLoading ? (
              <div className="mt-5 py-6">
                <p className="text-[14px] font-medium text-[var(--foreground)]">
                  No active clusters match this filter right now.
                </p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--foreground-muted)]">
                  Save the watchlist anyway to subscribe via RSS or trigger a signed Standard
                  Webhook the moment an upcoming story reaches {activeDraft.minSources}+ independent{' '}
                  {activeDraft.minSources === 1 ? 'desk' : 'desks'}.
                </p>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border)]">
                {previewResult.items.map((story) => {
                  const origCount = story.original_reporting_count ?? story.independent_count;
                  const collapsedCount = Math.max(0, story.independent_count - origCount);
                  const primaryBeat = story.categories[0]
                    ? CATEGORY_MAP[story.categories[0]]?.displayName ?? story.categories[0]
                    : null;

                  return (
                    <li key={story.slug} className="py-3 first:pt-1 last:pb-1">
                      <div className="font-data flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] tabular-nums text-[var(--foreground-subtle)]">
                        <span
                          className={`font-semibold ${
                            story.independent_count >= 3
                              ? 'text-[var(--verified-teal)]'
                              : story.independent_count === 2
                                ? 'text-[var(--signal-amber)]'
                                : 'text-[var(--foreground-muted)]'
                          }`}
                        >
                          {origCount} original {origCount === 1 ? 'desk' : 'desks'}
                        </span>
                        {collapsedCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{collapsedCount} wire collapsed</span>
                          </>
                        )}
                        {primaryBeat && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{primaryBeat}</span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <time dateTime={story.last_updated_at} suppressHydrationWarning>
                          {relativeTime(new Date(story.last_updated_at))}
                        </time>
                      </div>

                      <Link
                        href={`/story/${story.slug}`}
                        data-cursor="read"
                        className="font-display mt-1 block text-[18px] leading-snug text-[var(--foreground)] transition-colors duration-150 hover:text-[var(--accent)]"
                      >
                        {story.title}
                      </Link>

                      {story.sources.length > 0 && (
                        <p className="font-data mt-1 truncate text-[11px] text-[var(--foreground-subtle)]">
                          {story.sources.slice(0, 4).join(' · ')}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="font-data mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-[11px] text-[var(--foreground-subtle)]">
            <span>Preview endpoint: /api/v1/stories?limit=3</span>
            <span>Debounced 260ms · zero cookies</span>
          </div>
        </EditorialCard>
      </div>

      {/* Saved Watchlists Ledger */}
      <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface-elevated)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)]/75 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-[21px] leading-none text-[var(--foreground)]">
              Saved watchlists
            </h3>
            <span className="font-data rounded-full border border-[var(--border-strong)] bg-[var(--background)] px-2 py-0.5 text-[10.5px] tabular-nums text-[var(--foreground)]">
              {savedWatchlists.length}
            </span>
          </div>
          <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
            Browser localStorage · portable via URL hash or OPML 2.0
          </span>
        </div>

        {savedWatchlists.length === 0 ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[14px] text-[var(--foreground-muted)]">
              No saved watchlists yet. Save a custom rule above or pick one of the starter presets
              to build your personal intelligence bundle.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {savedWatchlists.map((item) => {
              const rssUrl = buildWatchlistFeedUrl(cleanBase, item);
              const webhookSnippet = buildWatchlistWebhookBundle(item);
              const beatLabel = item.topic
                ? CATEGORY_MAP[item.topic]?.displayName ?? item.topic
                : 'All beats';
              const regLabel = item.region
                ? REGION_LABEL_MAP[item.region] ?? item.region
                : 'Global';

              return (
                <li key={item.id} className="px-4 py-4 sm:px-5">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => loadDraft(item)}
                          title="Load rule into builder"
                          className="font-display cursor-pointer text-left text-[20px] leading-snug text-[var(--foreground)] transition-colors duration-150 hover:text-[var(--accent)]"
                        >
                          {item.name}
                        </button>
                        <span className="font-data rounded-full border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/10 px-2 py-0.5 text-[10.5px] font-medium tabular-nums text-[var(--verified-teal)]">
                          {item.minSources}+ desks
                        </span>
                        {item.originalOnly && (
                          <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
                            Original only
                          </span>
                        )}
                      </div>

                      <p className="font-data mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--foreground-subtle)]">
                        {item.query && (
                          <span className="text-[var(--foreground-muted)]">
                            q=&ldquo;{item.query}&rdquo;
                          </span>
                        )}
                        {item.query && <span aria-hidden="true">·</span>}
                        <span>{beatLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>{regLabel}</span>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <CopyActionButton
                        value={rssUrl}
                        label="Copy RSS URL"
                        variant="outline"
                        className="!py-1"
                      />
                      <CopyActionButton
                        value={webhookSnippet}
                        label="Copy WATCHLIST_RULES + HMAC"
                        copiedLabel="Rules + HMAC copied"
                        variant="outline"
                        className="!py-1"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyShareUrl([item], item.id)}
                        className="font-data inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-pill)] border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1 text-[11.5px] font-medium text-[var(--foreground-muted)] transition-[border-color,color] duration-150 hover:border-[var(--foreground)] hover:text-[var(--foreground)]"
                      >
                        {shareCopiedId === item.id ? (
                          <>
                            <CheckIcon size={11} className="text-[var(--verified-teal)]" />
                            <span>Link copied</span>
                          </>
                        ) : (
                          <>
                            <LinkIcon size={11} />
                            <span>Share</span>
                          </>
                        )}
                      </button>
                      <a
                        href={rssUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-cursor="external"
                        className="font-data inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                      >
                        XML
                        <ArrowRight size={11} />
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDeleteWatchlist(item.id, item.name)}
                        aria-label={`Delete watchlist ${item.name}`}
                        className="font-data cursor-pointer rounded-[var(--radius-pill)] border border-transparent px-2.5 py-1 text-[11.5px] text-[var(--foreground-subtle)] transition-[border-color,color] duration-150 hover:border-[var(--wire-red)]/40 hover:text-[var(--wire-red)]"
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  <details className="mt-2.5">
                    <summary className="font-data w-fit cursor-pointer text-[11px] text-[var(--foreground-subtle)] hover:text-[var(--foreground)]">
                      Inspect WATCHLIST_RULES JSON &amp; Standard Webhooks HMAC verifier
                    </summary>
                    <pre className="font-data mt-2 max-w-full overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-[11.5px] leading-relaxed text-[var(--foreground)]">
                      <code>{webhookSnippet}</code>
                    </pre>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
