'use client';

import Link from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';

import { GlassSlidingLens, useGlassPointer } from '@/components/LiquidGlass';
import {
  AdminApiError,
  BROWSER_API_URL,
  REGION_OPTIONS,
  SOURCE_ROLE_OPTIONS,
  SOURCE_TYPE_OPTIONS,
  fetchEditorialAudit,
  fetchSourceProfileClient,
  fetchSourcesClient,
  fetchStoryClient,
  mergeStoryClusters,
  overrideSourceMetadata,
  searchStoriesClient,
  splitStoryCluster,
  synthesizeStory,
  type EditorialAuditEntry,
  type MergeStoriesResult,
  type SourceOverridePayload,
  type SourceOverrideResult,
  type SplitStoryResult,
  type SynthesizeStoryResult,
} from '@/lib/admin-api';
import { relativeTime } from '@/lib/time';
import type { SourceInfo, SourceProfile, StoryDetail, StoryDetailFull } from '@/lib/types';

// Stored strictly in sessionStorage (never localStorage) and ONLY when the
// operator opts in via the lock-screen checkbox. Wiped immediately on sign-out.
const SESSION_STORAGE_KEY = 'ultranews:admin:editorial_key';

type ConsoleTab = 'clusters' | 'sources' | 'audit';
type AuditFilter = 'all' | 'split' | 'merge' | 'source_override' | 'synthesize';
type SourceFilter = 'all' | 'primary' | 'news';

interface PublisherGroup {
  domain: string;
  name: string;
  parentOrganization: string;
  region: string;
  regionLabel: string;
  country: string;
  sourceType: string;
  sourceRole: string;
  feedCount: number;
  healthyFeeds: number;
  articleCount: number;
}

interface SourceFormState {
  parent_organization: string;
  region: string;
  country: string;
  source_role: string;
  source_type: string;
}

const ACTION_META: Record<
  string,
  { label: string; badge: string }
> = {
  split: {
    label: 'SPLIT',
    badge:
      'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
  },
  merge: {
    label: 'MERGE',
    badge:
      'border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 text-[var(--wire-red)]',
  },
  source_override: {
    label: 'SOURCE OVERRIDE',
    badge:
      'border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]',
  },
  synthesize: {
    label: 'SYNTHESIZE',
    badge:
      'border-[var(--topic-science)]/45 bg-[var(--topic-science)]/12 text-[var(--topic-science)]',
  },
};

const STORY_STATUS_BADGE: Record<StoryDetail['status'], string> = {
  corroborated:
    'border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/12 text-[var(--verified-teal)]',
  developing:
    'border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 text-[var(--signal-amber)]',
  wire: 'border-[var(--border-strong)] bg-[var(--surface-sunken)] text-[var(--foreground-muted)]',
};

function getActionMeta(action: string): { label: string; badge: string } {
  const key = action.toLowerCase();
  return (
    ACTION_META[key] ?? {
      label: action.replace(/_/g, ' ').toUpperCase(),
      badge:
        'border-[var(--border-strong)] bg-[var(--surface)] text-[var(--foreground-muted)]',
    }
  );
}

function formatUtcStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function safeRelative(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return relativeTime(d);
}

function fallbackDomainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function groupSourcesByDomain(sources: SourceInfo[]): PublisherGroup[] {
  const map = new Map<string, PublisherGroup>();
  for (const s of sources) {
    const domain = (s.publisher_domain || fallbackDomainFromUrl(s.url) || '').trim().toLowerCase();
    if (!domain) continue;
    const existing = map.get(domain);
    const isHealthy = s.health === 'active';
    if (existing) {
      existing.feedCount += 1;
      existing.healthyFeeds += isHealthy ? 1 : 0;
      existing.articleCount += Number(s.article_count) || 0;
      if (!existing.parentOrganization && s.parent_organization) {
        existing.parentOrganization = s.parent_organization;
      }
      if (!existing.country && s.country) {
        existing.country = s.country;
      }
      if (s.source_type === 'primary') {
        existing.sourceType = 'primary';
      }
    } else {
      map.set(domain, {
        domain,
        name: s.name,
        parentOrganization: s.parent_organization || '',
        region: (s.region || 'global').toLowerCase(),
        regionLabel: s.region_label || s.region || 'Global',
        country: s.country || '',
        sourceType: s.source_type || 'news',
        sourceRole: s.source_role || 'major_newsroom',
        feedCount: 1,
        healthyFeeds: isHealthy ? 1 : 0,
        articleCount: Number(s.article_count) || 0,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
}

function profileToForm(profile: SourceProfile): SourceFormState {
  return {
    parent_organization: profile.identity.parent_organization ?? '',
    region: (profile.identity.region || 'global').toLowerCase(),
    country: profile.identity.country ?? '',
    source_role: profile.identity.source_role ?? '',
    source_type: profile.identity.source_type ?? 'news',
  };
}

function computeSourceDiff(
  initial: SourceFormState | null,
  draft: SourceFormState
): { changedKeys: (keyof SourceFormState)[]; payload: Omit<SourceOverridePayload, 'reason'> } {
  const changedKeys: (keyof SourceFormState)[] = [];
  const payload: Omit<SourceOverridePayload, 'reason'> = {};
  if (!initial) return { changedKeys, payload };

  const parentTrim = draft.parent_organization.trim();
  if (parentTrim !== initial.parent_organization.trim()) {
    changedKeys.push('parent_organization');
    payload.parent_organization = parentTrim;
  }

  const regionNorm = draft.region.trim().toLowerCase();
  if (regionNorm && regionNorm !== initial.region.trim().toLowerCase()) {
    changedKeys.push('region');
    payload.region = regionNorm;
  }

  const countryTrim = draft.country.trim();
  if (countryTrim !== initial.country.trim()) {
    changedKeys.push('country');
    payload.country = countryTrim;
  }

  const roleNorm = draft.source_role.trim();
  if (roleNorm && roleNorm !== initial.source_role.trim()) {
    changedKeys.push('source_role');
    payload.source_role = roleNorm;
  }

  const typeNorm = draft.source_type.trim();
  if (typeNorm && typeNorm !== initial.source_type.trim()) {
    changedKeys.push('source_type');
    payload.source_type = typeNorm;
  }

  return { changedKeys, payload };
}

function formatFieldLabel(key: keyof SourceFormState): string {
  switch (key) {
    case 'parent_organization':
      return 'Parent organization';
    case 'region':
      return 'Region';
    case 'country':
      return 'Country';
    case 'source_role':
      return 'Source role';
    case 'source_type':
      return 'Source type';
  }
}

function humanRole(role: string): string {
  return role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function isAuthError(err: unknown): boolean {
  return err instanceof AdminApiError && (err.status === 401 || err.status === 403);
}

function safeReadSessionKey(): string {
  try {
    return window.sessionStorage.getItem(SESSION_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function safeWriteSessionKey(key: string): void {
  try {
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, key);
  } catch {
    // Ignore storage quota or restricted-context failures; key stays in memory.
  }
}

function safeClearSessionKey(): void {
  try {
    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore restricted-context failures.
  }
}

export default function EditorialConsole() {
  const glassPointer = useGlassPointer<HTMLButtonElement>();
  const tabTrackRef = useRef<HTMLDivElement | null>(null);

  // Auth state (never reads sessionStorage during SSR render)
  const [adminKey, setAdminKey] = useState<string>('');
  const [keyInput, setKeyInput] = useState<string>('');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [rememberSession, setRememberSession] = useState<boolean>(false);
  const [persistedInTab, setPersistedInTab] = useState<boolean>(false);
  const [hydratingSession, setHydratingSession] = useState<boolean>(true);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Active workbench tab
  const [activeTab, setActiveTab] = useState<ConsoleTab>('clusters');

  // Shared audit ledger state
  const [auditEntries, setAuditEntries] = useState<EditorialAuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState<boolean>(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditUpdatedAt, setAuditUpdatedAt] = useState<string | null>(null);
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');
  const [expandedAuditIds, setExpandedAuditIds] = useState<Record<string, boolean>>({});

  // Tab 1: Story search + Split / Merge state
  const [storyQuery, setStoryQuery] = useState<string>('');
  const [lastAppliedStoryQuery, setLastAppliedStoryQuery] = useState<string>('');
  const [stories, setStories] = useState<StoryDetail[]>([]);
  const [storiesLoading, setStoriesLoading] = useState<boolean>(false);
  const [storiesError, setStoriesError] = useState<string | null>(null);

  // Split panel state
  const [splitSlugInput, setSplitSlugInput] = useState<string>('');
  const [selectedStory, setSelectedStory] = useState<StoryDetailFull | null>(null);
  const [selectedStoryLoading, setSelectedStoryLoading] = useState<boolean>(false);
  const [selectedStoryError, setSelectedStoryError] = useState<string | null>(null);
  const [selectedArticleIds, setSelectedArticleIds] = useState<number[]>([]);
  const [splitNewTitle, setSplitNewTitle] = useState<string>('');
  const [splitReason, setSplitReason] = useState<string>('');
  const [splitSubmitting, setSplitSubmitting] = useState<boolean>(false);
  const [splitError, setSplitError] = useState<string | null>(null);
  const [splitResult, setSplitResult] = useState<SplitStoryResult | null>(null);
  const [synthLoading, setSynthLoading] = useState<boolean>(false);
  const [synthResult, setSynthResult] = useState<SynthesizeStoryResult | null>(null);
  const [synthError, setSynthError] = useState<string | null>(null);

  // Merge panel state
  const [mergeSourceSlug, setMergeSourceSlug] = useState<string>('');
  const [mergeTargetSlug, setMergeTargetSlug] = useState<string>('');
  const [mergeReason, setMergeReason] = useState<string>('');
  const [mergeConfirmOpen, setMergeConfirmOpen] = useState<boolean>(false);
  const [mergeSubmitting, setMergeSubmitting] = useState<boolean>(false);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergeResult, setMergeResult] = useState<MergeStoriesResult | null>(null);

  // Tab 2: Source Registry Override state
  const [rawSources, setRawSources] = useState<SourceInfo[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState<boolean>(false);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [sourceSearch, setSourceSearch] = useState<string>('');
  const [sourceTypeFilter, setSourceTypeFilter] = useState<SourceFilter>('all');
  const [selectedDomain, setSelectedDomain] = useState<string>('');
  const [sourceProfile, setSourceProfile] = useState<SourceProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [sourceInitialForm, setSourceInitialForm] = useState<SourceFormState | null>(null);
  const [sourceDraft, setSourceDraft] = useState<SourceFormState>({
    parent_organization: '',
    region: 'global',
    country: '',
    source_role: 'major_newsroom',
    source_type: 'news',
  });
  const [sourceReason, setSourceReason] = useState<string>('');
  const [sourceSubmitting, setSourceSubmitting] = useState<boolean>(false);
  const [sourceOverrideError, setSourceOverrideError] = useState<string | null>(null);
  const [sourceOverrideResult, setSourceOverrideResult] = useState<SourceOverrideResult | null>(null);

  const lockConsole = useCallback((reasonMessage?: string) => {
    safeClearSessionKey();
    setAdminKey('');
    setKeyInput('');
    setShowKey(false);
    setPersistedInTab(false);
    setAuditEntries([]);
    setAuditError(null);
    setAuditUpdatedAt(null);
    setExpandedAuditIds({});
    setStories([]);
    setStoriesError(null);
    setSelectedStory(null);
    setSelectedArticleIds([]);
    setSplitResult(null);
    setSplitError(null);
    setSynthResult(null);
    setSynthError(null);
    setMergeSourceSlug('');
    setMergeTargetSlug('');
    setMergeReason('');
    setMergeConfirmOpen(false);
    setMergeResult(null);
    setMergeError(null);
    setRawSources([]);
    setSelectedDomain('');
    setSourceProfile(null);
    setSourceInitialForm(null);
    setSourceReason('');
    setSourceOverrideResult(null);
    setSourceOverrideError(null);
    setActiveTab('clusters');
    setAuthError(reasonMessage ?? null);
  }, []);

  const loadStories = useCallback(async (query: string, limit = 20) => {
    setStoriesLoading(true);
    setStoriesError(null);
    try {
      const page = await searchStoriesClient(query, limit);
      setStories(page.items ?? []);
      setLastAppliedStoryQuery(query.trim());
    } catch (err) {
      setStoriesError(err instanceof Error ? err.message : 'Unable to load stories.');
    } finally {
      setStoriesLoading(false);
    }
  }, []);

  const loadSources = useCallback(async () => {
    setSourcesLoading(true);
    setSourcesError(null);
    try {
      const list = await fetchSourcesClient();
      setRawSources(Array.isArray(list) ? list : []);
    } catch (err) {
      setSourcesError(err instanceof Error ? err.message : 'Unable to load source registry.');
    } finally {
      setSourcesLoading(false);
    }
  }, []);

  const refreshAudit = useCallback(
    async (keyOverride?: string) => {
      const activeKey = (keyOverride ?? adminKey).trim();
      if (!activeKey) return;
      setAuditLoading(true);
      setAuditError(null);
      try {
        const res = await fetchEditorialAudit(activeKey);
        setAuditEntries(res.entries ?? []);
        setAuditUpdatedAt(new Date().toISOString());
      } catch (err) {
        if (isAuthError(err)) {
          lockConsole('Invalid admin key — session expired or rejected. Please unlock again.');
          return;
        }
        setAuditError(err instanceof Error ? err.message : 'Unable to load audit ledger.');
      } finally {
        setAuditLoading(false);
      }
    },
    [adminKey, lockConsole]
  );

  const preloadWorkbenchData = useCallback(() => {
    void loadStories('', 15);
    void loadSources();
  }, [loadStories, loadSources]);

  // Check sessionStorage on mount (client-only) and auto-validate if present.
  useEffect(() => {
    let active = true;
    const saved = safeReadSessionKey().trim();
    if (!saved) {
      setHydratingSession(false);
      return;
    }

    (async () => {
      try {
        const res = await fetchEditorialAudit(saved);
        if (!active) return;
        setAdminKey(saved);
        setRememberSession(true);
        setPersistedInTab(true);
        setAuditEntries(res.entries ?? []);
        setAuditUpdatedAt(new Date().toISOString());
        setAuthError(null);
        preloadWorkbenchData();
      } catch (err) {
        if (!active) return;
        if (isAuthError(err)) {
          safeClearSessionKey();
          setAuthError('Stored tab session key was rejected (Invalid admin key) and has been cleared.');
        } else {
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Could not validate stored session key against the backend.'
          );
        }
      } finally {
        if (active) setHydratingSession(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [preloadWorkbenchData]);

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    const candidate = keyInput.trim();
    if (!candidate) {
      setAuthError('Enter your X-Admin-Key to unlock the editorial console.');
      return;
    }
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await fetchEditorialAudit(candidate);
      if (rememberSession) {
        safeWriteSessionKey(candidate);
        setPersistedInTab(true);
      } else {
        safeClearSessionKey();
        setPersistedInTab(false);
      }
      setAdminKey(candidate);
      setKeyInput('');
      setShowKey(false);
      setAuditEntries(res.entries ?? []);
      setAuditUpdatedAt(new Date().toISOString());
      preloadWorkbenchData();
    } catch (err) {
      if (isAuthError(err)) {
        setAuthError('Invalid admin key');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Unable to validate admin key.');
      }
    } finally {
      setAuthLoading(false);
    }
  };

  // Load full story details (articles) for Split panel
  const loadStoryForSplit = useCallback(async (slug: string) => {
    const clean = slug.trim();
    if (!clean) {
      setSelectedStoryError('Enter a story slug to load its articles.');
      return;
    }
    setSplitSlugInput(clean);
    setSelectedStoryLoading(true);
    setSelectedStoryError(null);
    setSplitError(null);
    setSynthError(null);
    setSynthResult(null);
    setSelectedArticleIds([]);
    try {
      const full = await fetchStoryClient(clean);
      setSelectedStory(full);
    } catch (err) {
      setSelectedStory(null);
      setSelectedStoryError(err instanceof Error ? err.message : 'Unable to load story cluster.');
    } finally {
      setSelectedStoryLoading(false);
    }
  }, []);

  const toggleArticleSelection = (articleId: number) => {
    setSplitError(null);
    setSelectedArticleIds((prev) =>
      prev.includes(articleId) ? prev.filter((id) => id !== articleId) : [...prev, articleId]
    );
  };

  const handleStorySearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    void loadStories(storyQuery, storyQuery.trim() ? 20 : 15);
  };

  const totalArticlesInSelected = selectedStory?.articles.length ?? 0;
  const allArticlesSelected =
    totalArticlesInSelected > 0 && selectedArticleIds.length >= totalArticlesInSelected;
  const canSubmitSplit =
    Boolean(selectedStory) &&
    selectedArticleIds.length > 0 &&
    !allArticlesSelected &&
    splitReason.trim().length >= 3 &&
    !splitSubmitting;

  const handleSplitSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedStory) return;
    if (selectedArticleIds.length === 0) {
      setSplitError('Select at least one article to move into a new cluster.');
      return;
    }
    if (selectedArticleIds.length >= selectedStory.articles.length) {
      setSplitError(
        'Cannot split all articles out of a story; leave at least one in the original cluster.'
      );
      return;
    }
    const cleanReason = splitReason.trim();
    if (cleanReason.length < 3) {
      setSplitError('Provide an editorial reason (at least 3 characters).');
      return;
    }

    setSplitSubmitting(true);
    setSplitError(null);
    setSplitResult(null);
    try {
      const res = await splitStoryCluster(adminKey, selectedStory.slug, {
        article_ids: selectedArticleIds,
        new_title: splitNewTitle.trim() || null,
        reason: cleanReason,
      });
      setSplitResult(res);
      setSelectedArticleIds([]);
      setSplitNewTitle('');
      setSplitReason('');
      await Promise.all([
        loadStoryForSplit(res.original_story_slug),
        loadStories(lastAppliedStoryQuery, lastAppliedStoryQuery ? 20 : 15),
        refreshAudit(),
      ]);
    } catch (err) {
      if (isAuthError(err)) {
        lockConsole('Invalid admin key — console locked.');
        return;
      }
      setSplitError(err instanceof Error ? err.message : 'Cluster split failed.');
    } finally {
      setSplitSubmitting(false);
    }
  };

  const handleSynthesize = async () => {
    if (!selectedStory) return;
    setSynthLoading(true);
    setSynthError(null);
    setSynthResult(null);
    try {
      const res = await synthesizeStory(adminKey, selectedStory.slug);
      setSynthResult(res);
      await refreshAudit();
    } catch (err) {
      if (isAuthError(err)) {
        lockConsole('Invalid admin key — console locked.');
        return;
      }
      setSynthError(err instanceof Error ? err.message : 'Unable to trigger synthesis.');
    } finally {
      setSynthLoading(false);
    }
  };

  const cleanMergeSource = mergeSourceSlug.trim();
  const cleanMergeTarget = mergeTargetSlug.trim();
  const sameMergeSlug = Boolean(cleanMergeSource && cleanMergeTarget && cleanMergeSource === cleanMergeTarget);
  const canReviewMerge =
    Boolean(cleanMergeSource) &&
    Boolean(cleanMergeTarget) &&
    !sameMergeSlug &&
    mergeReason.trim().length >= 3 &&
    !mergeSubmitting;

  const storyBySlug = useMemo(() => {
    const map = new Map<string, StoryDetail>();
    for (const s of stories) map.set(s.slug, s);
    return map;
  }, [stories]);

  const handleMergeConfirm = async () => {
    if (!canReviewMerge) return;
    setMergeSubmitting(true);
    setMergeError(null);
    setMergeResult(null);
    try {
      const res = await mergeStoryClusters(adminKey, {
        source_slug: cleanMergeSource,
        target_slug: cleanMergeTarget,
        reason: mergeReason.trim(),
      });
      setMergeResult(res);
      setMergeConfirmOpen(false);
      setMergeSourceSlug('');
      setMergeReason('');
      // If the deleted story was loaded in the Split panel, switch to surviving cluster.
      if (selectedStory?.slug === res.merged_from_slug) {
        void loadStoryForSplit(res.target_story_slug);
      } else if (selectedStory?.slug === res.target_story_slug) {
        void loadStoryForSplit(res.target_story_slug);
      }
      await Promise.all([
        loadStories(lastAppliedStoryQuery, lastAppliedStoryQuery ? 20 : 15),
        refreshAudit(),
      ]);
    } catch (err) {
      if (isAuthError(err)) {
        lockConsole('Invalid admin key — console locked.');
        return;
      }
      setMergeError(err instanceof Error ? err.message : 'Cluster merge failed.');
    } finally {
      setMergeSubmitting(false);
    }
  };

  // Tab 2: Deduplicated publishers & profile loader
  const publishers = useMemo(() => groupSourcesByDomain(rawSources), [rawSources]);
  const filteredPublishers = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return publishers.filter((p) => {
      if (sourceTypeFilter !== 'all' && p.sourceType !== sourceTypeFilter) return false;
      if (!q) return true;
      return [p.domain, p.name, p.parentOrganization, p.region, p.regionLabel, p.country].some((v) =>
        v.toLowerCase().includes(q)
      );
    });
  }, [publishers, sourceSearch, sourceTypeFilter]);

  const loadProfileForDomain = useCallback(async (domain: string) => {
    const clean = domain.trim().toLowerCase();
    if (!clean) return;
    setSelectedDomain(clean);
    setProfileLoading(true);
    setProfileError(null);
    setSourceOverrideError(null);
    setSourceOverrideResult(null);
    setSourceReason('');
    try {
      const profile = await fetchSourceProfileClient(clean);
      const initial = profileToForm(profile);
      setSourceProfile(profile);
      setSourceInitialForm(initial);
      setSourceDraft(initial);
    } catch (err) {
      setSourceProfile(null);
      setSourceInitialForm(null);
      setProfileError(err instanceof Error ? err.message : 'Unable to load source profile.');
    } finally {
      setProfileLoading(false);
    }
  }, []);

  const sourceDiff = useMemo(
    () => computeSourceDiff(sourceInitialForm, sourceDraft),
    [sourceInitialForm, sourceDraft]
  );

  // Preserve non-standard live role/region values in selects so existing data never drops silently.
  const roleSelectOptions = useMemo(() => {
    const exists = SOURCE_ROLE_OPTIONS.some((o) => o.value === sourceDraft.source_role);
    if (exists || !sourceDraft.source_role) return SOURCE_ROLE_OPTIONS;
    return [
      { value: sourceDraft.source_role, label: `${humanRole(sourceDraft.source_role)} (current)` },
      ...SOURCE_ROLE_OPTIONS,
    ];
  }, [sourceDraft.source_role]);

  const regionSelectOptions = useMemo(() => {
    const exists = REGION_OPTIONS.some((o) => o.value === sourceDraft.region);
    if (exists || !sourceDraft.region) return REGION_OPTIONS;
    return [{ value: sourceDraft.region, label: `${sourceDraft.region} (current)` }, ...REGION_OPTIONS];
  }, [sourceDraft.region]);

  const canSubmitSourceOverride =
    Boolean(selectedDomain) &&
    Boolean(sourceProfile) &&
    sourceDiff.changedKeys.length > 0 &&
    sourceReason.trim().length >= 3 &&
    !sourceSubmitting;

  const handleSourceOverrideSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedDomain || sourceDiff.changedKeys.length === 0) return;
    const cleanReason = sourceReason.trim();
    if (cleanReason.length < 3) {
      setSourceOverrideError('Provide an editorial reason (at least 3 characters).');
      return;
    }

    setSourceSubmitting(true);
    setSourceOverrideError(null);
    setSourceOverrideResult(null);
    try {
      const res = await overrideSourceMetadata(adminKey, selectedDomain, {
        ...sourceDiff.payload,
        reason: cleanReason,
      });
      setSourceOverrideResult(res);
      setSourceReason('');
      await Promise.all([
        loadProfileForDomain(res.publisher_domain),
        loadSources(),
        refreshAudit(),
      ]);
      // Keep result banner visible after profile reload.
      setSourceOverrideResult(res);
    } catch (err) {
      if (isAuthError(err)) {
        lockConsole('Invalid admin key — console locked.');
        return;
      }
      setSourceOverrideError(err instanceof Error ? err.message : 'Source override failed.');
    } finally {
      setSourceSubmitting(false);
    }
  };

  // Tab 3: Filtered audit entries
  const auditCounts = useMemo(() => {
    const counts: Record<AuditFilter, number> = {
      all: auditEntries.length,
      split: 0,
      merge: 0,
      source_override: 0,
      synthesize: 0,
    };
    for (const entry of auditEntries) {
      const act = entry.action.toLowerCase();
      if (act === 'split') counts.split += 1;
      else if (act === 'merge') counts.merge += 1;
      else if (act === 'source_override') counts.source_override += 1;
      else if (act === 'synthesize') counts.synthesize += 1;
    }
    return counts;
  }, [auditEntries]);

  const filteredAudit = useMemo(() => {
    if (auditFilter === 'all') return auditEntries;
    return auditEntries.filter((entry) => entry.action.toLowerCase() === auditFilter);
  }, [auditEntries, auditFilter]);

  const toggleAuditDetails = (id: string) => {
    setExpandedAuditIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // ==========================================================================
  // Session Hydration State
  // ==========================================================================

  if (hydratingSession) {
    return (
      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-6 sm:p-10">
        <div className="skeleton h-4 w-48 rounded" />
        <div className="skeleton mt-4 h-9 w-72 max-w-full rounded" />
        <div className="skeleton mt-6 h-12 w-full max-w-md rounded-[var(--radius-chip)]" />
        <p className="font-data mt-4 text-[11.5px] text-[var(--foreground-subtle)]">
          Checking tab session state…
        </p>
      </div>
    );
  }

  // ==========================================================================
  // Admin Key Gate Screen (Unauthenticated)
  // ==========================================================================

  if (!adminKey) {
    return (
      <section
        aria-labelledby="admin-gate-heading"
        className="overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)]"
      >
        <div className="prism-hairline" />
        <div className="grid lg:grid-cols-[1.15fr_1fr]">
          {/* Editorial Context Panel */}
          <div className="border-b border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8 lg:border-b-0 lg:border-r lg:p-10">
            <div className="flex items-center gap-2">
              <span className="font-data inline-flex items-center gap-1.5 rounded-full border border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--signal-amber)]">
                <svg
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                Locked · AdminApiKey Required
              </span>
            </div>

            <h2
              id="admin-gate-heading"
              className="text-display-lg font-display mt-5 text-[var(--foreground)]"
            >
              Authenticate the editorial desk
            </h2>
            <p className="text-body-sm mt-3 max-w-lg text-[var(--foreground-muted)]">
              Cluster splits, merges, publisher identity overrides, and manual brief synthesis
              directly mutate the live corroboration graph. Requests authenticate with{' '}
              <code className="font-data rounded bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[12px] text-[var(--foreground)]">
                X-Admin-Key
              </code>{' '}
              validated against{' '}
              <code className="font-data break-all rounded bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[12px] text-[var(--foreground)]">
                GET /api/v1/admin/editorial/audit
              </code>
              .
            </p>

            <dl className="mt-7 grid gap-3 sm:grid-cols-3">
              {[
                {
                  code: '01',
                  title: 'Split & Merge',
                  desc: 'Separate mis-clustered reporting or unify duplicates with stat recomputation.',
                },
                {
                  code: '02',
                  title: 'Source Registry',
                  desc: 'Correct parent ownership, region, country, role, and primary status.',
                },
                {
                  code: '03',
                  title: 'Audit Ledger',
                  desc: 'Inspect timestamped override records and structured JSON payloads.',
                },
              ].map((item) => (
                <div
                  key={item.code}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5"
                >
                  <dt className="font-data text-[10.5px] font-semibold text-[var(--accent)]">
                    {item.code} · {item.title}
                  </dt>
                  <dd className="mt-1.5 text-[12px] leading-relaxed text-[var(--foreground-muted)]">
                    {item.desc}
                  </dd>
                </div>
              ))}
            </dl>

            <p className="font-data mt-6 border-l-2 border-[var(--border-strong)] pl-3 text-[11px] leading-relaxed text-[var(--foreground-subtle)]">
              Target API:{' '}
              <span className="break-all text-[var(--foreground-muted)]">{BROWSER_API_URL}</span>
              <br />
              Storage policy: key is kept in React memory by default, or optionally in{' '}
              <span className="text-[var(--foreground-muted)]">sessionStorage</span> (tab only).
              Never written to <span className="text-[var(--foreground-muted)]">localStorage</span>.
            </p>
          </div>

          {/* Unlock Form Panel */}
          <form onSubmit={handleUnlock} className="flex flex-col justify-center p-6 sm:p-8 lg:p-10">
            <label
              htmlFor="editorial-admin-key"
              className="text-label text-[var(--foreground-muted)]"
            >
              Admin API Key (X-Admin-Key)
            </label>
            <div className="mt-2 flex min-w-0 items-stretch overflow-hidden rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/30">
              <input
                id="editorial-admin-key"
                type={showKey ? 'text' : 'password'}
                value={keyInput}
                onChange={(e) => {
                  setKeyInput(e.target.value);
                  if (authError) setAuthError(null);
                }}
                placeholder="Paste AdminApiKey…"
                autoComplete="off"
                spellCheck={false}
                required
                className="font-data min-w-0 flex-1 bg-transparent px-3.5 py-3 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus-visible:outline-none sm:text-[13.5px]"
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? 'Hide admin key' : 'Show admin key'}
                aria-pressed={showKey}
                className="font-data shrink-0 border-l border-[var(--border)] px-3 text-[11px] font-medium uppercase tracking-wider text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
              >
                {showKey ? 'Hide' : 'Show'}
              </button>
            </div>

            <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-snug text-[var(--foreground-muted)]">
              <input
                type="checkbox"
                checked={rememberSession}
                onChange={(e) => setRememberSession(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border-strong)]"
              />
              <span>
                Keep key in this browser tab (<code className="font-data text-[11.5px]">sessionStorage</code>{' '}
                only — never <code className="font-data text-[11.5px]">localStorage</code>, wiped on sign out).
              </span>
            </label>

            {authError && (
              <div
                role="alert"
                className="mt-4 rounded-[var(--radius-chip)] border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/10 px-3.5 py-2.5 text-[13px] text-[var(--wire-red)]"
              >
                <span className="font-data mr-1.5 text-[10.5px] font-semibold uppercase tracking-wider">
                  Access denied ·
                </span>
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authLoading || !keyInput.trim()}
              onPointerMove={glassPointer.onPointerMove}
              onPointerLeave={glassPointer.onPointerLeave}
              className="pill pill-solid mt-6 w-full justify-center py-3 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>{authLoading ? 'Validating X-Admin-Key…' : 'Validate & unlock console'}</span>
              {!authLoading && (
                <span aria-hidden="true" className="nudge-arrow">
                  →
                </span>
              )}
            </button>

            <p className="font-data mt-4 text-center text-[11px] text-[var(--foreground-subtle)]">
              Every override requires a written reason (min 3 chars) and logs to the ledger.
            </p>
          </form>
        </div>
      </section>
    );
  }

  // ==========================================================================
  // Authenticated 3-Tab Editorial Workbench
  // ==========================================================================

  const tabs: { id: ConsoleTab; label: string; shortLabel: string; count?: number }[] = [
    { id: 'clusters', label: 'Cluster Split & Merge', shortLabel: 'Split & Merge' },
    {
      id: 'sources',
      label: 'Source Registry Override',
      shortLabel: 'Sources',
      count: publishers.length || undefined,
    },
    {
      id: 'audit',
      label: 'Live Audit Trail',
      shortLabel: 'Audit',
      count: auditEntries.length,
    },
  ];

  return (
    <div className="min-w-0 space-y-6">
      {/* Terminal Status & Session Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <span className="font-data inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--verified-teal)]">
            <span className="h-2 w-2 rounded-full bg-[var(--verified-teal)]" />
            Desk Unlocked · X-Admin-Key
          </span>
          <span className="font-data rounded-full border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[10.5px] text-[var(--foreground-muted)]">
            {persistedInTab ? 'sessionStorage (tab)' : 'Memory only'}
          </span>
          <span className="font-data text-[11px] text-[var(--foreground-subtle)]">
            {auditEntries.length} ledger {auditEntries.length === 1 ? 'entry' : 'entries'}
          </span>
          <span className="font-data hidden truncate text-[11px] text-[var(--foreground-subtle)] lg:inline">
            API: {BROWSER_API_URL}
          </span>
        </div>

        <button
          type="button"
          onClick={() => lockConsole()}
          className="font-data inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-full border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--wire-red)] transition-colors hover:bg-[var(--wire-red)] hover:text-[var(--background)] sm:self-auto"
        >
          Lock console / Sign out
        </button>
      </div>

      {/* 3-Tab Glass Track Navigation */}
      <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div
          ref={tabTrackRef}
          role="tablist"
          aria-label="Editorial console sections"
          className="glass-track inline-flex w-full flex-wrap gap-1 rounded-[var(--radius-card)] p-1 sm:w-auto sm:flex-nowrap sm:rounded-[var(--radius-pill)]"
        >
          <GlassSlidingLens
            containerRef={tabTrackRef}
            activeKey={activeTab}
            selector='[aria-selected="true"]'
            variant="pill"
          />
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`editorial-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`editorial-panel-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`font-data relative z-[1] inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-pill)] px-3 py-1.5 text-[11px] transition-colors sm:flex-none sm:px-3.5 ${
                  selected
                    ? 'font-semibold text-[var(--inverse-foreground)]'
                    : 'text-[var(--foreground-muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <span className="sm:hidden">{tab.shortLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                      selected
                        ? 'bg-[var(--inverse-foreground)]/20 text-[var(--inverse-foreground)]'
                        : 'bg-[var(--surface-sunken)] text-[var(--foreground-subtle)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <p className="font-data text-[11px] text-[var(--foreground-subtle)]">
          {activeTab === 'clusters'
            ? 'Live cluster surgery & manual synthesis'
            : activeTab === 'sources'
              ? 'Domain-wide ownership, role & region overrides'
              : 'Rolling in-cache audit trail (latest 100 actions)'}
        </p>
      </div>

      {/* ================================================================== */}
      {/* TAB 1: CLUSTER SPLIT & MERGE                                       */}
      {/* ================================================================== */}
      {activeTab === 'clusters' && (
        <div
          id="editorial-panel-clusters"
          role="tabpanel"
          aria-labelledby="editorial-tab-clusters"
          className="min-w-0 space-y-6"
        >
          {/* Live Story Search & Quick Triage Queue */}
          <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0">
                <p className="text-label text-[var(--foreground-muted)]">Live Story Index</p>
                <p className="mt-1 text-[13px] text-[var(--foreground-muted)]">
                  Search live clusters to inspect articles for splitting or route slugs directly
                  into the merge desk.
                </p>
              </div>
              <form
                onSubmit={handleStorySearchSubmit}
                className="flex w-full min-w-0 flex-wrap gap-2 lg:w-auto lg:flex-nowrap"
              >
                <label htmlFor="editorial-story-search" className="sr-only">
                  Search live stories
                </label>
                <input
                  id="editorial-story-search"
                  type="search"
                  autoComplete="off"
                  value={storyQuery}
                  onChange={(e) => setStoryQuery(e.target.value)}
                  placeholder="Filter by headline or topic…"
                  className="font-data min-w-0 flex-1 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13px] lg:w-72"
                />
                <button
                  type="submit"
                  disabled={storiesLoading}
                  className="pill pill-solid px-4 py-2 disabled:opacity-50"
                >
                  {storiesLoading ? 'Searching…' : 'Search'}
                </button>
                {(storyQuery || lastAppliedStoryQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setStoryQuery('');
                      void loadStories('', 15);
                    }}
                    className="pill pill-outline px-3 py-2"
                  >
                    Clear
                  </button>
                )}
              </form>
            </div>

            {storiesError && (
              <p
                role="alert"
                className="mt-3 rounded-[var(--radius-chip)] border border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10 px-3 py-2 text-[12.5px] text-[var(--wire-red)]"
              >
                {storiesError}
              </p>
            )}

            <div className="mt-4 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--background)]">
              <div className="font-data flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[10.5px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                <span>
                  {lastAppliedStoryQuery
                    ? `Matches for “${lastAppliedStoryQuery}” (${stories.length})`
                    : `Latest ${stories.length} clusters`}
                </span>
                <span>Quick route →</span>
              </div>

              {storiesLoading && stories.length === 0 ? (
                <div className="space-y-2 p-3">
                  <div className="skeleton h-10 w-full rounded" />
                  <div className="skeleton h-10 w-full rounded" />
                  <div className="skeleton h-10 w-full rounded" />
                </div>
              ) : stories.length === 0 ? (
                <p className="font-data px-3 py-6 text-center text-[12px] text-[var(--foreground-subtle)]">
                  No clusters matched that query. You can still paste any slug directly below.
                </p>
              ) : (
                <ul className="scroll-slim max-h-64 divide-y divide-[var(--border)] overflow-y-auto overscroll-contain">
                  {stories.map((story) => {
                    const isSplitActive = selectedStory?.slug === story.slug;
                    const isMergeSource = cleanMergeSource === story.slug;
                    const isMergeTarget = cleanMergeTarget === story.slug;
                    return (
                      <li
                        key={story.slug}
                        className={`flex flex-col gap-2 px-3 py-2.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                          isSplitActive ? 'bg-[var(--accent)]/6' : 'hover:bg-[var(--surface)]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`font-data rounded-full border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                STORY_STATUS_BADGE[story.status] ?? STORY_STATUS_BADGE.wire
                              }`}
                            >
                              {story.status}
                            </span>
                            <span className="font-data text-[10.5px] text-[var(--foreground-muted)]">
                              {story.independent_count} indep · {story.source_count} art
                            </span>
                            <time
                              dateTime={story.last_updated_at}
                              suppressHydrationWarning
                              className="font-data text-[10.5px] text-[var(--foreground-subtle)]"
                            >
                              · {safeRelative(story.last_updated_at)}
                            </time>
                          </div>
                          <p className="mt-1 truncate text-[13.5px] font-medium text-[var(--foreground)]">
                            {story.title}
                          </p>
                          <p className="font-data truncate text-[10.5px] text-[var(--foreground-subtle)]">
                            {story.slug}
                          </p>
                        </div>

                        <div className="font-data flex shrink-0 flex-wrap items-center gap-1.5 text-[10.5px]">
                          <button
                            type="button"
                            onClick={() => void loadStoryForSplit(story.slug)}
                            className={`rounded-full border px-2.5 py-1 transition-colors ${
                              isSplitActive
                                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--background)]'
                                : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--foreground)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                            }`}
                          >
                            {isSplitActive ? 'Inspecting' : 'Inspect / Split'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMergeSourceSlug(story.slug);
                              setMergeConfirmOpen(false);
                              setMergeError(null);
                            }}
                            className={`rounded-full border px-2.5 py-1 transition-colors ${
                              isMergeSource
                                ? 'border-[var(--wire-red)] bg-[var(--wire-red)]/15 text-[var(--wire-red)]'
                                : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--wire-red)]/50 hover:text-[var(--wire-red)]'
                            }`}
                          >
                            Merge From
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setMergeTargetSlug(story.slug);
                              setMergeConfirmOpen(false);
                              setMergeError(null);
                            }}
                            className={`rounded-full border px-2.5 py-1 transition-colors ${
                              isMergeTarget
                                ? 'border-[var(--verified-teal)] bg-[var(--verified-teal)]/15 text-[var(--verified-teal)]'
                                : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--verified-teal)]/50 hover:text-[var(--verified-teal)]'
                            }`}
                          >
                            Merge Into
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>

          {/* Side-by-Side Split & Merge Workbench */}
          <div className="grid min-w-0 gap-6 xl:grid-cols-[1.2fr_1fr]">
            {/* PANEL A: SPLIT CLUSTER & RE-SYNTHESIZE */}
            <section
              aria-labelledby="split-panel-heading"
              className="flex min-w-0 flex-col rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)]"
            >
              <div className="border-b border-[var(--border)] p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-data rounded-full border border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--signal-amber)]">
                      Split Panel
                    </span>
                    <h2
                      id="split-panel-heading"
                      className="text-display-sm font-display mt-2 text-[var(--foreground)]"
                    >
                      Separate mis-clustered articles
                    </h2>
                  </div>

                  {selectedStory && (
                    <button
                      type="button"
                      onClick={() => void handleSynthesize()}
                      disabled={synthLoading}
                      className="font-data inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--topic-science)]/50 bg-[var(--topic-science)]/10 px-3 py-1.5 text-[11px] font-semibold text-[var(--topic-science)] transition-colors hover:bg-[var(--topic-science)] hover:text-[var(--background)] disabled:opacity-50"
                    >
                      {synthLoading ? 'Queueing…' : 'Re-synthesize brief'}
                    </button>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadStoryForSplit(splitSlugInput);
                  }}
                  className="mt-4 flex min-w-0 flex-wrap gap-2 sm:flex-nowrap"
                >
                  <label htmlFor="split-slug-input" className="sr-only">
                    Story slug to inspect
                  </label>
                  <input
                    id="split-slug-input"
                    type="text"
                    value={splitSlugInput}
                    onChange={(e) => setSplitSlugInput(e.target.value)}
                    placeholder="Paste story slug or select above…"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-data min-w-0 flex-1 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[12.5px]"
                  />
                  <button
                    type="submit"
                    disabled={selectedStoryLoading || !splitSlugInput.trim()}
                    className="pill pill-outline px-3.5 py-2 disabled:opacity-50"
                  >
                    {selectedStoryLoading ? 'Loading…' : 'Load'}
                  </button>
                </form>

                {selectedStoryError && (
                  <p
                    role="alert"
                    className="mt-3 rounded-[var(--radius-chip)] border border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10 px-3 py-2 text-[12.5px] text-[var(--wire-red)]"
                  >
                    {selectedStoryError}
                  </p>
                )}

                {synthError && (
                  <p
                    role="alert"
                    className="mt-3 rounded-[var(--radius-chip)] border border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10 px-3 py-2 text-[12.5px] text-[var(--wire-red)]"
                  >
                    <strong>Re-synthesize:</strong> {synthError}
                  </p>
                )}

                {synthResult && (
                  <div
                    role="status"
                    className="mt-3 rounded-[var(--radius-chip)] border border-[var(--topic-science)]/45 bg-[var(--topic-science)]/10 px-3 py-2 text-[12.5px] text-[var(--foreground)]"
                  >
                    <span className="font-data mr-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--topic-science)]">
                      {synthResult.status} ·
                    </span>
                    {synthResult.detail ||
                      `Fresh synthesis queued for ${synthResult.story_slug ?? selectedStory?.slug}.`}
                  </div>
                )}

                {splitResult && (
                  <div
                    role="status"
                    className="mt-3 rounded-[var(--radius-chip)] border border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/10 p-3 text-[12.5px] text-[var(--foreground)]"
                  >
                    <p className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--verified-teal)]">
                      Split complete · {splitResult.moved_article_ids.length} article
                      {splitResult.moved_article_ids.length === 1 ? '' : 's'} moved (#
                      {splitResult.moved_article_ids.join(', #')})
                    </p>
                    <div className="font-data mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px]">
                      <Link
                        href={`/story/${splitResult.original_story_slug}`}
                        className="text-[var(--accent)] hover:underline"
                      >
                        Original: /story/{splitResult.original_story_slug} ↗
                      </Link>
                      <Link
                        href={`/story/${splitResult.new_story_slug}`}
                        className="text-[var(--verified-teal)] hover:underline"
                      >
                        New: /story/{splitResult.new_story_slug} ↗
                      </Link>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex-1 p-4 sm:p-5">
                {selectedStoryLoading ? (
                  <div className="space-y-3">
                    <div className="skeleton h-5 w-3/4 rounded" />
                    <div className="skeleton h-16 w-full rounded" />
                    <div className="skeleton h-16 w-full rounded" />
                  </div>
                ) : !selectedStory ? (
                  <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface)] px-4 py-10 text-center">
                    <p className="text-[14px] text-[var(--foreground-muted)]">
                      Select a cluster from the story index above (or paste a slug) to inspect its
                      member articles.
                    </p>
                    <p className="font-data mt-1.5 text-[11px] text-[var(--foreground-subtle)]">
                      Calls GET /api/v1/stories/&#123;slug&#125; with full article IDs and
                      syndication flags.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleSplitSubmit} className="space-y-4">
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-data rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                            STORY_STATUS_BADGE[selectedStory.status] ?? STORY_STATUS_BADGE.wire
                          }`}
                        >
                          {selectedStory.status}
                        </span>
                        <span className="font-data text-[11px] text-[var(--foreground-muted)]">
                          {selectedStory.articles.length} articles ·{' '}
                          {selectedStory.independent_count} independent ·{' '}
                          {selectedStory.original_reporting_count ?? selectedStory.independent_count}{' '}
                          original
                        </span>
                      </div>
                      <h3 className="mt-1.5 text-[15px] font-medium leading-snug text-[var(--foreground)]">
                        {selectedStory.title}
                      </h3>
                      <Link
                        href={`/story/${selectedStory.slug}`}
                        className="font-data mt-1 inline-block break-all text-[11px] text-[var(--accent)] hover:underline"
                      >
                        /story/{selectedStory.slug} ↗
                      </Link>
                    </div>

                    <div>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-label text-[var(--foreground-muted)]">
                          Check articles to move ({selectedArticleIds.length} of{' '}
                          {selectedStory.articles.length} selected)
                        </p>
                        {selectedArticleIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedArticleIds([])}
                            className="font-data text-[11px] text-[var(--accent)] hover:underline"
                          >
                            Clear selection
                          </button>
                        )}
                      </div>

                      {allArticlesSelected && (
                        <p
                          role="alert"
                          className="mb-2 rounded-[var(--radius-chip)] border border-[var(--signal-amber)]/50 bg-[var(--signal-amber)]/12 px-3 py-2 text-[12px] text-[var(--signal-amber)]"
                        >
                          Safety guard: you cannot move all {selectedStory.articles.length} articles
                          out of this cluster. Uncheck at least one article to remain in the
                          original story.
                        </p>
                      )}

                      {selectedStory.articles.length <= 1 && (
                        <p className="mb-2 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-[12px] text-[var(--foreground-muted)]">
                          This cluster has only {selectedStory.articles.length} article and cannot
                          be split further.
                        </p>
                      )}

                      <ul className="scroll-slim max-h-80 divide-y divide-[var(--border)] overflow-y-auto overscroll-contain rounded-lg border border-[var(--border)] bg-[var(--background)]">
                        {selectedStory.articles.map((article) => {
                          const checked = selectedArticleIds.includes(article.id);
                          const isPrimary = article.source.source_type === 'primary';
                          return (
                            <li
                              key={article.id}
                              className={`transition-colors ${
                                checked ? 'bg-[var(--signal-amber)]/10' : 'hover:bg-[var(--surface)]'
                              }`}
                            >
                              <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleArticleSelection(article.id)}
                                  className="mt-1 h-4 w-4 shrink-0 rounded border-[var(--border-strong)]"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="text-[13.5px] leading-snug text-[var(--foreground)]">
                                    {article.title}
                                  </p>
                                  <div className="font-data mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px]">
                                    <span className="font-semibold text-[var(--foreground-muted)]">
                                      {article.source.name}
                                    </span>
                                    {article.is_syndicated ? (
                                      <span className="rounded border border-[var(--signal-amber)]/45 bg-[var(--signal-amber)]/12 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase text-[var(--signal-amber)]">
                                        Syndicated{article.wire_credit ? ` (${article.wire_credit})` : ''}
                                      </span>
                                    ) : isPrimary ? (
                                      <span className="rounded border border-[var(--border-strong)] bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[9.5px] font-semibold uppercase text-[var(--foreground)]">
                                        Primary
                                      </span>
                                    ) : (
                                      <span className="rounded border border-[var(--verified-teal)]/40 bg-[var(--verified-teal)]/10 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase text-[var(--verified-teal)]">
                                        Original
                                      </span>
                                    )}
                                    <time
                                      dateTime={article.published_date}
                                      suppressHydrationWarning
                                      className="text-[var(--foreground-subtle)]"
                                    >
                                      {formatUtcStamp(article.published_date)}
                                    </time>
                                    <span className="text-[var(--foreground-subtle)]">
                                      #{article.id}
                                    </span>
                                  </div>
                                </div>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <div className="grid gap-3">
                      <div>
                        <label
                          htmlFor="split-new-title"
                          className="text-label block text-[var(--foreground-muted)]"
                        >
                          New cluster title <span className="font-normal text-[var(--foreground-subtle)]">(optional)</span>
                        </label>
                        <input
                          id="split-new-title"
                          type="text"
                          value={splitNewTitle}
                          onChange={(e) => setSplitNewTitle(e.target.value)}
                          maxLength={500}
                          placeholder="Defaults to earliest selected article headline"
                          className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="split-reason"
                            className="text-label text-[var(--foreground-muted)]"
                          >
                            Editorial reason <span className="text-[var(--wire-red)]">*</span>
                          </label>
                          <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                            {splitReason.trim().length} / 3 min · max 300
                          </span>
                        </div>
                        <textarea
                          id="split-reason"
                          rows={2}
                          maxLength={300}
                          required
                          value={splitReason}
                          onChange={(e) => {
                            setSplitReason(e.target.value);
                            if (splitError) setSplitError(null);
                          }}
                          placeholder="e.g. Distinct follow-up policy announcement merged by headline overlap"
                          className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                        />
                      </div>
                    </div>

                    {splitError && (
                      <p
                        role="alert"
                        className="rounded-[var(--radius-chip)] border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/10 px-3 py-2 text-[12.5px] text-[var(--wire-red)]"
                      >
                        {splitError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={!canSubmitSplit}
                      className="pill pill-solid w-full justify-center py-2.5 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {splitSubmitting
                        ? 'Splitting cluster…'
                        : `Split ${selectedArticleIds.length || ''} article${selectedArticleIds.length === 1 ? '' : 's'} into new cluster`}
                    </button>
                  </form>
                )}
              </div>
            </section>

            {/* PANEL B: MERGE CLUSTERS */}
            <section
              aria-labelledby="merge-panel-heading"
              className="flex min-w-0 flex-col rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)]"
            >
              <div className="border-b border-[var(--border)] p-4 sm:p-5">
                <span className="font-data rounded-full border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--wire-red)]">
                  Merge Panel · Destructive
                </span>
                <h2
                  id="merge-panel-heading"
                  className="text-display-sm font-display mt-2 text-[var(--foreground)]"
                >
                  Merge duplicate clusters
                </h2>
                <p className="mt-1 text-[13px] text-[var(--foreground-muted)]">
                  Moves every article from the source slug into the target slug, deletes the source
                  cluster, and recomputes corroboration and claims.
                </p>
              </div>

              <div className="flex-1 space-y-4 p-4 sm:p-5">
                {mergeResult && (
                  <div
                    role="status"
                    className="rounded-[var(--radius-chip)] border border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/10 p-3 text-[12.5px] text-[var(--foreground)]"
                  >
                    <p className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--verified-teal)]">
                      Merge complete · {mergeResult.moved_articles} article
                      {mergeResult.moved_articles === 1 ? '' : 's'} moved ·{' '}
                      {mergeResult.target_independent_count} independent
                    </p>
                    <p className="font-data mt-1 break-all text-[11.5px] text-[var(--foreground-muted)]">
                      Deleted: {mergeResult.merged_from_slug}
                    </p>
                    <Link
                      href={`/story/${mergeResult.target_story_slug}`}
                      className="font-data mt-1 inline-block break-all text-[11.5px] text-[var(--accent)] hover:underline"
                    >
                      Surviving: /story/{mergeResult.target_story_slug} ↗
                    </Link>
                  </div>
                )}

                {/* Source Slug (will be deleted) */}
                <div className="rounded-lg border border-[var(--wire-red)]/30 bg-[var(--wire-red)]/5 p-3.5">
                  <label
                    htmlFor="merge-source-slug"
                    className="text-label block text-[var(--wire-red)]"
                  >
                    Source slug (merged &amp; deleted)
                  </label>
                  <input
                    id="merge-source-slug"
                    type="text"
                    value={mergeSourceSlug}
                    onChange={(e) => {
                      setMergeSourceSlug(e.target.value);
                      setMergeConfirmOpen(false);
                      if (mergeError) setMergeError(null);
                    }}
                    placeholder="Pick “Merge From” above or paste slug…"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-data mt-2 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus-visible:border-[var(--wire-red)] focus-visible:ring-2 focus-visible:ring-[var(--wire-red)]/35 sm:text-[12.5px]"
                  />
                  {cleanMergeSource && (
                    <p className="mt-1.5 text-[12px] text-[var(--foreground-muted)]">
                      {storyBySlug.get(cleanMergeSource)
                        ? `${storyBySlug.get(cleanMergeSource)!.title} (${storyBySlug.get(cleanMergeSource)!.source_count} art)`
                        : 'Direct slug — resolved against backend on execution.'}
                    </p>
                  )}
                </div>

                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setMergeSourceSlug(mergeTargetSlug);
                      setMergeTargetSlug(mergeSourceSlug);
                      setMergeConfirmOpen(false);
                    }}
                    disabled={!mergeSourceSlug && !mergeTargetSlug}
                    className="font-data rounded-full border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1 text-[11px] text-[var(--foreground-muted)] transition-colors hover:border-[var(--foreground)] hover:text-[var(--foreground)] disabled:opacity-40"
                  >
                    ⇅ Swap source ↔ target
                  </button>
                </div>

                {/* Target Slug (surviving) */}
                <div className="rounded-lg border border-[var(--verified-teal)]/35 bg-[var(--verified-teal)]/5 p-3.5">
                  <label
                    htmlFor="merge-target-slug"
                    className="text-label block text-[var(--verified-teal)]"
                  >
                    Target slug (surviving cluster)
                  </label>
                  <input
                    id="merge-target-slug"
                    type="text"
                    value={mergeTargetSlug}
                    onChange={(e) => {
                      setMergeTargetSlug(e.target.value);
                      setMergeConfirmOpen(false);
                      if (mergeError) setMergeError(null);
                    }}
                    placeholder="Pick “Merge Into” above or paste slug…"
                    autoComplete="off"
                    spellCheck={false}
                    className="font-data mt-2 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus:outline-none focus-visible:border-[var(--verified-teal)] focus-visible:ring-2 focus-visible:ring-[var(--verified-teal)]/35 sm:text-[12.5px]"
                  />
                  {cleanMergeTarget && (
                    <p className="mt-1.5 text-[12px] text-[var(--foreground-muted)]">
                      {storyBySlug.get(cleanMergeTarget)
                        ? `${storyBySlug.get(cleanMergeTarget)!.title} (${storyBySlug.get(cleanMergeTarget)!.source_count} art)`
                        : 'Direct slug — resolved against backend on execution.'}
                    </p>
                  )}
                </div>

                {sameMergeSlug && (
                  <p
                    role="alert"
                    className="rounded-[var(--radius-chip)] border border-[var(--signal-amber)]/50 bg-[var(--signal-amber)]/12 px-3 py-2 text-[12px] text-[var(--signal-amber)]"
                  >
                    source_slug and target_slug must differ.
                  </p>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="merge-reason"
                      className="text-label text-[var(--foreground-muted)]"
                    >
                      Editorial reason <span className="text-[var(--wire-red)]">*</span>
                    </label>
                    <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                      {mergeReason.trim().length} / 3 min · max 300
                    </span>
                  </div>
                  <textarea
                    id="merge-reason"
                    rows={2}
                    maxLength={300}
                    value={mergeReason}
                    onChange={(e) => {
                      setMergeReason(e.target.value);
                      if (mergeError) setMergeError(null);
                    }}
                    placeholder="e.g. Same press briefing split across English and wire headlines"
                    className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                  />
                </div>

                {mergeError && (
                  <p
                    role="alert"
                    className="rounded-[var(--radius-chip)] border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/10 px-3 py-2 text-[12.5px] text-[var(--wire-red)]"
                  >
                    {mergeError}
                  </p>
                )}

                {!mergeConfirmOpen ? (
                  <button
                    type="button"
                    disabled={!canReviewMerge}
                    onClick={() => setMergeConfirmOpen(true)}
                    className="pill pill-outline w-full justify-center py-2.5 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Review merge summary →
                  </button>
                ) : (
                  <div className="rounded-lg border border-[var(--wire-red)]/55 bg-[var(--wire-red)]/10 p-4">
                    <p className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--wire-red)]">
                      Confirm irreversible cluster merge
                    </p>
                    <p className="mt-2 text-[13px] leading-relaxed text-[var(--foreground)]">
                      Moves all articles from{' '}
                      <code className="font-data break-all rounded bg-[var(--background)] px-1 py-0.5 text-[11.5px] text-[var(--wire-red)]">
                        {cleanMergeSource}
                      </code>{' '}
                      into{' '}
                      <code className="font-data break-all rounded bg-[var(--background)] px-1 py-0.5 text-[11.5px] text-[var(--verified-teal)]">
                        {cleanMergeTarget}
                      </code>
                      , deletes the source cluster, and recomputes corroboration + claims.
                    </p>
                    <p className="mt-2 border-l-2 border-[var(--wire-red)]/60 pl-2.5 text-[12px] italic text-[var(--foreground-muted)]">
                      Reason: “{mergeReason.trim()}”
                    </p>
                    <div className="mt-3.5 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={mergeSubmitting}
                        onClick={() => void handleMergeConfirm()}
                        className="font-data flex-1 rounded-full border border-[var(--wire-red)] bg-[var(--wire-red)] px-4 py-2 text-[11.5px] font-semibold text-[var(--background)] transition-opacity hover:opacity-90 disabled:opacity-50"
                      >
                        {mergeSubmitting ? 'Merging…' : 'Confirm & execute merge'}
                      </button>
                      <button
                        type="button"
                        disabled={mergeSubmitting}
                        onClick={() => setMergeConfirmOpen(false)}
                        className="pill pill-outline px-4 py-2"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB 2: SOURCE REGISTRY OVERRIDE                                    */}
      {/* ================================================================== */}
      {activeTab === 'sources' && (
        <div
          id="editorial-panel-sources"
          role="tabpanel"
          aria-labelledby="editorial-tab-sources"
          className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]"
        >
          {/* Left: Deduplicated Publisher Picker */}
          <aside className="flex min-w-0 flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-label text-[var(--foreground-muted)]">
                Publishers ({filteredPublishers.length} / {publishers.length})
              </h2>
              <button
                type="button"
                onClick={() => void loadSources()}
                disabled={sourcesLoading}
                className="font-data text-[11px] text-[var(--accent)] hover:underline disabled:opacity-50"
              >
                {sourcesLoading ? 'Syncing…' : 'Refresh'}
              </button>
            </div>

            <label htmlFor="editorial-source-search" className="sr-only">
              Filter publishers by domain or name
            </label>
            <input
              id="editorial-source-search"
              type="search"
              autoComplete="off"
              spellCheck={false}
              value={sourceSearch}
              onChange={(e) => setSourceSearch(e.target.value)}
              placeholder="Search domain, outlet, owner…"
              className="font-data mt-3 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[12.5px]"
            />

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'primary', label: 'Primary' },
                  { id: 'news', label: 'News' },
                ] as const
              ).map((item) => {
                const active = sourceTypeFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSourceTypeFilter(item.id)}
                    className={`font-data rounded-full border px-2.5 py-0.5 text-[10.5px] transition-colors ${
                      active
                        ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                        : 'border-[var(--border)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {sourcesError && (
              <p
                role="alert"
                className="mt-3 rounded-[var(--radius-chip)] border border-[var(--wire-red)]/40 bg-[var(--wire-red)]/10 px-3 py-2 text-[12px] text-[var(--wire-red)]"
              >
                {sourcesError}
              </p>
            )}

            <ul className="scroll-slim mt-3 max-h-[28rem] divide-y divide-[var(--border)] overflow-y-auto overscroll-contain rounded-lg border border-[var(--border)] bg-[var(--background)]">
              {sourcesLoading && publishers.length === 0 ? (
                <li className="space-y-2 p-3">
                  <div className="skeleton h-10 w-full rounded" />
                  <div className="skeleton h-10 w-full rounded" />
                  <div className="skeleton h-10 w-full rounded" />
                </li>
              ) : filteredPublishers.length === 0 ? (
                <li className="font-data px-3 py-6 text-center text-[11.5px] text-[var(--foreground-subtle)]">
                  No publisher domains match your filter.
                </li>
              ) : (
                filteredPublishers.map((pub) => {
                  const isSelected = selectedDomain === pub.domain;
                  return (
                    <li key={pub.domain}>
                      <button
                        type="button"
                        onClick={() => void loadProfileForDomain(pub.domain)}
                        className={`flex w-full min-w-0 flex-col items-start px-3 py-2.5 text-left transition-colors ${
                          isSelected
                            ? 'bg-[var(--accent)]/10'
                            : 'hover:bg-[var(--surface)]'
                        }`}
                      >
                        <div className="flex w-full min-w-0 items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-[var(--foreground)]">
                            {pub.name}
                          </span>
                          <span className="font-data shrink-0 rounded bg-[var(--surface-sunken)] px-1.5 py-0.5 text-[10px] text-[var(--foreground-muted)]">
                            {pub.feedCount} {pub.feedCount === 1 ? 'feed' : 'feeds'}
                          </span>
                        </div>
                        <div className="font-data mt-1 flex w-full min-w-0 items-center gap-1.5 text-[10.5px] text-[var(--foreground-subtle)]">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              pub.healthyFeeds === pub.feedCount
                                ? 'bg-[var(--verified-teal)]'
                                : pub.healthyFeeds > 0
                                  ? 'bg-[var(--signal-amber)]'
                                  : 'bg-[var(--wire-red)]'
                            }`}
                          />
                          <span className="truncate">{pub.domain}</span>
                          <span className="shrink-0">· {pub.regionLabel}</span>
                        </div>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </aside>

          {/* Right: Live Profile Inspector & Override Form */}
          <section
            aria-labelledby="source-override-heading"
            className="min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-4 sm:p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
              <div className="min-w-0">
                <span className="font-data rounded-full border border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--verified-teal)]">
                  Domain-Wide Override
                </span>
                <h2
                  id="source-override-heading"
                  className="text-display-sm font-display mt-2 text-[var(--foreground)]"
                >
                  {sourceProfile ? sourceProfile.identity.name : 'Select a publisher domain'}
                </h2>
                {selectedDomain && (
                  <p className="font-data mt-0.5 break-all text-[11.5px] text-[var(--foreground-subtle)]">
                    {selectedDomain}
                  </p>
                )}
              </div>

              {selectedDomain && (
                <Link
                  href={`/sources/${encodeURIComponent(selectedDomain)}`}
                  className="pill pill-outline shrink-0 px-3 py-1.5 text-[12px]"
                >
                  Public profile ↗
                </Link>
              )}
            </div>

            {sourceOverrideResult && (
              <div
                role="status"
                className="mt-4 rounded-[var(--radius-chip)] border border-[var(--verified-teal)]/45 bg-[var(--verified-teal)]/10 p-3.5 text-[12.5px] text-[var(--foreground)]"
              >
                <p className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--verified-teal)]">
                  Override applied · {sourceOverrideResult.updated_feeds} feed
                  {sourceOverrideResult.updated_feeds === 1 ? '' : 's'} updated
                </p>
                <div className="font-data mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  {Object.entries(sourceOverrideResult.updates).map(([k, v]) => (
                    <span
                      key={k}
                      className="rounded border border-[var(--border-strong)] bg-[var(--background)] px-2 py-0.5 text-[var(--foreground)]"
                    >
                      {k}: <strong>{v || '(empty)'}</strong>
                    </span>
                  ))}
                </div>
                <Link
                  href={`/sources/${encodeURIComponent(sourceOverrideResult.publisher_domain)}`}
                  className="font-data mt-2 inline-block text-[11.5px] text-[var(--accent)] hover:underline"
                >
                  Inspect /sources/{sourceOverrideResult.publisher_domain} ↗
                </Link>
              </div>
            )}

            {profileLoading ? (
              <div className="mt-5 space-y-3">
                <div className="skeleton h-14 w-full rounded" />
                <div className="skeleton h-10 w-full rounded" />
                <div className="skeleton h-10 w-full rounded" />
              </div>
            ) : profileError ? (
              <div
                role="alert"
                className="mt-5 rounded-[var(--radius-chip)] border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/10 p-4 text-[13px] text-[var(--wire-red)]"
              >
                <p>{profileError}</p>
                {selectedDomain && (
                  <button
                    type="button"
                    onClick={() => void loadProfileForDomain(selectedDomain)}
                    className="font-data mt-2 text-[11.5px] underline"
                  >
                    Retry profile load
                  </button>
                )}
              </div>
            ) : !sourceProfile ? (
              <div className="mt-5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface)] px-4 py-12 text-center">
                <p className="text-[14px] text-[var(--foreground-muted)]">
                  Pick a publisher domain on the left to load its live profile and override
                  ownership, region, country, role, or source type across all matching feeds.
                </p>
              </div>
            ) : (
              <form onSubmit={handleSourceOverrideSubmit} className="mt-5 space-y-5">
                {/* Current Snapshot */}
                <dl className="grid gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3.5 sm:grid-cols-4">
                  <div>
                    <dt className="font-data text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                      Feeds affected
                    </dt>
                    <dd className="font-data mt-0.5 text-[15px] font-semibold text-[var(--foreground)]">
                      {sourceProfile.identity.feeds.length}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-data text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                      Articles
                    </dt>
                    <dd className="font-data mt-0.5 text-[15px] font-semibold text-[var(--foreground)]">
                      {sourceProfile.reporting_metrics.sample_size_articles.toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-data text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                      Original rate
                    </dt>
                    <dd className="font-data mt-0.5 text-[15px] font-semibold text-[var(--verified-teal)]">
                      {Math.round(sourceProfile.reporting_metrics.original_reporting_rate * 100)}%
                    </dd>
                  </div>
                  <div>
                    <dt className="font-data text-[10px] uppercase tracking-wider text-[var(--foreground-subtle)]">
                      Health
                    </dt>
                    <dd
                      className={`font-data mt-0.5 text-[13px] font-semibold ${
                        sourceProfile.ingestion_health.is_healthy
                          ? 'text-[var(--verified-teal)]'
                          : 'text-[var(--signal-amber)]'
                      }`}
                    >
                      {sourceProfile.ingestion_health.is_healthy ? 'Healthy' : 'Degraded'} (
                      {sourceProfile.ingestion_health.active_feeds}/
                      {sourceProfile.ingestion_health.total_feeds})
                    </dd>
                  </div>
                </dl>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="override-parent-org"
                      className="text-label block text-[var(--foreground-muted)]"
                    >
                      Parent organization
                    </label>
                    <input
                      id="override-parent-org"
                      type="text"
                      maxLength={160}
                      value={sourceDraft.parent_organization}
                      onChange={(e) =>
                        setSourceDraft((prev) => ({
                          ...prev,
                          parent_organization: e.target.value,
                        }))
                      }
                      placeholder="e.g. BBC, Reuters Group, Premium Times Group"
                      className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="override-region"
                      className="text-label block text-[var(--foreground-muted)]"
                    >
                      Region
                    </label>
                    <select
                      id="override-region"
                      value={sourceDraft.region}
                      onChange={(e) =>
                        setSourceDraft((prev) => ({ ...prev, region: e.target.value }))
                      }
                      className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                    >
                      {regionSelectOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="override-country"
                      className="text-label block text-[var(--foreground-muted)]"
                    >
                      Country code / HQ
                    </label>
                    <input
                      id="override-country"
                      type="text"
                      maxLength={64}
                      autoComplete="off"
                      spellCheck={false}
                      value={sourceDraft.country}
                      onChange={(e) =>
                        setSourceDraft((prev) => ({ ...prev, country: e.target.value }))
                      }
                      placeholder="e.g. NG, GB, US"
                      className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="override-source-role"
                      className="text-label block text-[var(--foreground-muted)]"
                    >
                      Source role
                    </label>
                    <select
                      id="override-source-role"
                      value={sourceDraft.source_role}
                      onChange={(e) =>
                        setSourceDraft((prev) => ({ ...prev, source_role: e.target.value }))
                      }
                      className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                    >
                      {roleSelectOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="override-source-type"
                      className="text-label block text-[var(--foreground-muted)]"
                    >
                      Source type
                    </label>
                    <select
                      id="override-source-type"
                      value={sourceDraft.source_type}
                      onChange={(e) =>
                        setSourceDraft((prev) => ({ ...prev, source_type: e.target.value }))
                      }
                      className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                    >
                      {SOURCE_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Diff Preview */}
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-data text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                      Pending diff ({sourceDiff.changedKeys.length})
                    </span>
                    {sourceDiff.changedKeys.length > 0 && sourceInitialForm && (
                      <button
                        type="button"
                        onClick={() => setSourceDraft(sourceInitialForm)}
                        className="font-data text-[11px] text-[var(--accent)] hover:underline"
                      >
                        Reset changes
                      </button>
                    )}
                  </div>
                  {sourceDiff.changedKeys.length === 0 ? (
                    <p className="font-data mt-1 text-[11.5px] text-[var(--foreground-subtle)]">
                      No metadata changes yet. Edit any field above to prepare an override.
                    </p>
                  ) : (
                    <ul className="font-data mt-2 space-y-1 text-[11.5px]">
                      {sourceDiff.changedKeys.map((key) => (
                        <li key={key} className="break-words text-[var(--foreground-muted)]">
                          <span>{formatFieldLabel(key)}:</span>{' '}
                          <span className="line-through text-[var(--foreground-subtle)]">
                            {sourceInitialForm?.[key] || '(empty)'}
                          </span>{' '}
                          →{' '}
                          <strong className="text-[var(--verified-teal)]">
                            {sourceDraft[key] || '(empty)'}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="override-reason"
                      className="text-label text-[var(--foreground-muted)]"
                    >
                      Editorial reason <span className="text-[var(--wire-red)]">*</span>
                    </label>
                    <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                      {sourceReason.trim().length} / 3 min · max 300
                    </span>
                  </div>
                  <textarea
                    id="override-reason"
                    rows={2}
                    maxLength={300}
                    required
                    value={sourceReason}
                    onChange={(e) => {
                      setSourceReason(e.target.value);
                      if (sourceOverrideError) setSourceOverrideError(null);
                    }}
                    placeholder="e.g. Verified corporate ownership filing and regional headquarters"
                    className="mt-1.5 w-full min-w-0 rounded-[var(--radius-chip)] border border-[var(--border-strong)] bg-[var(--background)] px-3 py-2 text-[16px] text-[var(--foreground)] placeholder:text-[var(--foreground-subtle)] focus-visible:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/35 sm:text-[13.5px]"
                  />
                </div>

                {sourceOverrideError && (
                  <p
                    role="alert"
                    className="rounded-[var(--radius-chip)] border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/10 px-3 py-2 text-[12.5px] text-[var(--wire-red)]"
                  >
                    {sourceOverrideError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={!canSubmitSourceOverride}
                  className="pill pill-solid w-full justify-center py-2.5 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {sourceSubmitting
                    ? 'Applying override…'
                    : `Apply override to ${selectedDomain}`}
                </button>

                {/* Registered Feeds Blast-Radius List */}
                {sourceProfile.identity.feeds.length > 0 && (
                  <div className="border-t border-[var(--border)] pt-4">
                    <p className="font-data mb-2 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--foreground-subtle)]">
                      Feeds updated by this override ({sourceProfile.identity.feeds.length})
                    </p>
                    <ul className="space-y-1.5">
                      {sourceProfile.identity.feeds.map((feed) => (
                        <li
                          key={feed.url}
                          className="font-data flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="font-medium text-[var(--foreground)]">{feed.name}</span>
                          <span className="break-all text-[var(--foreground-subtle)]">
                            {feed.url}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </form>
            )}
          </section>
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB 3: LIVE AUDIT TRAIL                                            */}
      {/* ================================================================== */}
      {activeTab === 'audit' && (
        <section
          id="editorial-panel-audit"
          role="tabpanel"
          aria-labelledby="editorial-tab-audit"
          className="min-w-0 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)]"
        >
          <div className="flex flex-col gap-3 border-b border-[var(--border)] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div>
              <h2 className="text-display-sm font-display text-[var(--foreground)]">
                Live editorial audit ledger
              </h2>
              <p className="font-data mt-1 text-[11px] text-[var(--foreground-subtle)]">
                {auditEntries.length} recorded {auditEntries.length === 1 ? 'action' : 'actions'}
                {auditUpdatedAt && (
                  <>
                    {' '}
                    · synced{' '}
                    <time dateTime={auditUpdatedAt} suppressHydrationWarning>
                      {formatUtcStamp(auditUpdatedAt)}
                    </time>
                  </>
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void refreshAudit()}
              disabled={auditLoading}
              className="pill pill-outline shrink-0 self-start px-3.5 py-1.5 sm:self-auto disabled:opacity-50"
            >
              {auditLoading ? 'Refreshing…' : 'Refresh ledger'}
            </button>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap gap-1.5 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:px-5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'split', label: 'SPLIT' },
                { id: 'merge', label: 'MERGE' },
                { id: 'source_override', label: 'SOURCE OVERRIDE' },
                { id: 'synthesize', label: 'SYNTHESIZE' },
              ] as const
            ).map((item) => {
              const active = auditFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAuditFilter(item.id)}
                  className={`font-data rounded-full border px-2.5 py-1 text-[10.5px] font-semibold tracking-wider transition-colors ${
                    active
                      ? 'border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]'
                      : 'border-[var(--border)] bg-[var(--background)] text-[var(--foreground-muted)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]'
                  }`}
                >
                  {item.label} ({auditCounts[item.id]})
                </button>
              );
            })}
          </div>

          {auditError && (
            <p
              role="alert"
              className="m-4 rounded-[var(--radius-chip)] border border-[var(--wire-red)]/45 bg-[var(--wire-red)]/10 px-3 py-2 text-[12.5px] text-[var(--wire-red)]"
            >
              {auditError}
            </p>
          )}

          {filteredAudit.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <p className="text-[15px] text-[var(--foreground-muted)]">
                No {auditFilter === 'all' ? 'editorial overrides' : `${auditFilter.replace(/_/g, ' ')} entries`} recorded yet.
              </p>
              <p className="font-data mt-2 text-[11.5px] text-[var(--foreground-subtle)]">
                Splits, merges, source overrides, and manual synthesis runs write here and to
                structured <code className="text-[var(--foreground-muted)]">EDITORIAL_AUDIT</code>{' '}
                server logs.
              </p>
            </div>
          ) : (
            <ol className="divide-y divide-[var(--border)]">
              {filteredAudit.map((entry) => {
                const meta = getActionMeta(entry.action);
                const isOpen = Boolean(expandedAuditIds[entry.id]);
                const details = entry.details ?? {};
                const domainLink =
                  typeof details.publisher_domain === 'string'
                    ? details.publisher_domain
                    : null;
                const storyLinks = [
                  typeof details.original_story_slug === 'string'
                    ? { label: 'Original story', slug: details.original_story_slug }
                    : null,
                  typeof details.new_story_slug === 'string'
                    ? { label: 'New story', slug: details.new_story_slug }
                    : null,
                  typeof details.target_story_slug === 'string'
                    ? { label: 'Target story', slug: details.target_story_slug }
                    : null,
                  typeof details.story_slug === 'string'
                    ? { label: 'Story', slug: details.story_slug }
                    : null,
                ].filter((item): item is { label: string; slug: string } => item !== null);

                return (
                  <li key={entry.id} className="min-w-0 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-data rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wider ${meta.badge}`}
                      >
                        {meta.label}
                      </span>
                      <time
                        dateTime={entry.timestamp}
                        suppressHydrationWarning
                        className="font-data text-[11px] text-[var(--foreground-subtle)]"
                      >
                        {formatUtcStamp(entry.timestamp)} ({safeRelative(entry.timestamp)})
                      </time>
                      <span className="font-data text-[10.5px] text-[var(--foreground-subtle)]">
                        · {entry.id.slice(0, 12)}
                      </span>
                    </div>

                    <p className="mt-2 break-words text-[14.5px] font-medium leading-snug text-[var(--foreground)]">
                      {entry.summary}
                    </p>

                    {entry.reason && (
                      <p className="mt-2 border-l-2 border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-[13px] text-[var(--foreground-muted)]">
                        {entry.reason}
                      </p>
                    )}

                    <div className="font-data mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[11px]">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleAuditDetails(entry.id)}
                        className="text-[var(--accent)] hover:underline"
                      >
                        {isOpen ? 'Hide JSON details ▴' : 'Inspect JSON details ▾'}
                      </button>

                      {storyLinks.map((item) => (
                        <Link
                          key={`${item.label}-${item.slug}`}
                          href={`/story/${item.slug}`}
                          className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:underline"
                        >
                          {item.label} ↗
                        </Link>
                      ))}

                      {domainLink && (
                        <Link
                          href={`/sources/${encodeURIComponent(domainLink)}`}
                          className="text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:underline"
                        >
                          Source: {domainLink} ↗
                        </Link>
                      )}
                    </div>

                    {isOpen && (
                      <pre className="font-data mt-3 max-w-full overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-[11.5px] leading-relaxed text-[var(--foreground)]">
                        {JSON.stringify(details, null, 2)}
                      </pre>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}
    </div>
  );
}
