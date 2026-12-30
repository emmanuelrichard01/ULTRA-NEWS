import contextlib
import logging
import os
from collections.abc import Iterable
from datetime import timedelta

from celery import group, shared_task
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.utils import timezone

from core.clustering import cluster_article, compute_velocity
from core.models import Article, Source, Story
from core.observability import (
    articles_ingested,
    articles_pending_clustering,
    clustering_duration,
    clustering_outcomes,
    ingest_outcomes,
    observe,
)
from core.services.scraper import FeedFetchError, FeedNotModified, ScraperService

logger = logging.getLogger(__name__)

# Ceiling on one clustering pass. With fixed-round-trip batch clustering
# (`core.batch_clustering`, chunk_size=150), 500 articles embed in one ONNX pass
# and commit in 4 small chunks well inside any deadline.
MAX_ARTICLES_PER_CLUSTER_RUN = 500


@shared_task(bind=True, max_retries=2, soft_time_limit=180, time_limit=240, queue='fetch')
def scrape_single_source(self, source_id, *, lazy_deep_fetch: bool | None = None):
    """
    I/O Bound task to fetch a single news source and save new articles.
    Articles are created with story=None so they can be clustered sequentially later.

    When `lazy_deep_fetch` is enabled (or `LAZY_DEEP_FETCH_ENABLED=1`), standard
    news feeds skip per-article HTML deep-fetching during feed scrape; instead
    `enrich_promoted_stories()` lazily deep-fetches only articles in stories that
    reach 2+ independent outlets (or primary institutional releases) after
    clustering. This slashes ingest latency and publisher load by ~75%.
    """
    try:
        source = Source.objects.get(id=source_id)
    except Source.DoesNotExist:
        return 0

    logger.info("Scraping %s...", source.name)
    service = ScraperService()
    count = 0

    if lazy_deep_fetch is None:
        lazy_deep_fetch = os.environ.get("LAZY_DEEP_FETCH_ENABLED", "").strip().lower() in ("1", "true", "yes")
    deep_fetch_override = False if (lazy_deep_fetch and source.source_type != Source.SourceType.PRIMARY) else None

    try:
        def known_urls(candidates: list[str]) -> set[str]:
            from django.db.models import Q

            rows = Article.objects.filter(
                Q(url__in=candidates) | Q(canonical_url__in=candidates)
            ).values_list('url', 'canonical_url')
            found: set[str] = set()
            for raw_u, canon_u in rows:
                if raw_u:
                    found.add(raw_u)
                if canon_u:
                    found.add(canon_u)
            return found

        try:
            result = service.scrape_source(
                source,
                skip_urls=known_urls,
                deep_fetch_override=deep_fetch_override,
            )
        except FeedNotModified:
            # 304: the publisher confirmed nothing changed. A success, and the
            # cheapest possible one — no body transferred at all.
            ingest_outcomes.labels("not_modified").inc()
            _record_source_success(source, new_count=0, not_modified=True)
            logger.info("%s unchanged since last fetch (304).", source.name)
            return 0
        except FeedFetchError as e:
            ingest_outcomes.labels("failure").inc()
            _record_source_failure(source, str(e))
            return 0

        articles_data = result.articles

        from core.services.raw_storage import save_raw_document
        from core.url_safety import canonicalize_url, detect_correction_signal

        max_age_days = int(os.environ.get('MAX_INGEST_ARTICLE_AGE_DAYS', '14'))
        freshness_cutoff = (
            timezone.now() - timedelta(days=max_age_days)
            if max_age_days > 0
            else None
        )
        fresh_seen = len(getattr(result, 'existing_entries', None) or [])

        for data in articles_data:
            try:
                pub_dt = data.get('published_date')
                if freshness_cutoff is not None and pub_dt is not None:
                    if timezone.is_naive(pub_dt):
                        pub_dt = timezone.make_aware(pub_dt, timezone.utc)
                    if pub_dt < freshness_cutoff:
                        continue
                fresh_seen += 1

                canon_url = (data.get('canonical_url') or canonicalize_url(data['url']))[:1000]
                # Atomic: check + create to prevent TOCTOU race condition
                with transaction.atomic():
                    from django.db.models import Q

                    if Article.objects.filter(
                        Q(url=data['url']) | (Q(canonical_url=canon_url) if canon_url else Q(pk=-1))
                    ).exists():
                        continue

                    # Slug generation and collision handling live on the model,
                    # so every write path gets a unique slug — not just this one.
                    # V7 Neon egress/storage discipline: full extracted HTML lives
                    # solely in `RawDocument` (R2-backed when configured); never
                    # duplicate it into `Article.content`.
                    article = Article.objects.create(
                        source=source,
                        title=data['title'],
                        url=data['url'],
                        canonical_url=canon_url,
                        author=(data.get('author') or '')[:255],
                        content="",
                        excerpt=data.get('excerpt', ''),
                        content_hash=data.get('content_hash', ''),
                        published_date=data['published_date'],
                        source_updated_at=data.get('source_updated_at'),
                        image_url=data.get('image_url'),
                        video_url=data.get('video_url'),
                        feed_tags=data.get('feed_tags') or [],
                        story=None,  # Explicitly unset; clustered later
                    )

                    # If the newly ingested piece already carries an explicit
                    # correction or retraction marker, record it immediately.
                    reason, note = detect_correction_signal(
                        article.title, article.excerpt
                    )
                    if reason in ("correction", "retraction"):
                        from core.models import ArticleVersion

                        ArticleVersion.objects.create(
                            article=article,
                            version_number=1,
                            title=article.title,
                            excerpt=article.excerpt[:500],
                            content_hash=article.content_hash,
                            source_updated_at=article.source_updated_at,
                            version_reason=reason,
                            correction_note=note[:400],
                        )
                        if reason == "retraction":
                            article.cascade_role = "retracted"
                            article.save(update_fields=["cascade_role"])

                    # Only save RawDocument if deep_fetch succeeded (offloads to R2 when configured).
                    if data.get('deep_fetch_success'):
                        save_raw_document(source, article, data['url'], data['content'])

                    count += 1

            except IntegrityError:
                logger.debug("Duplicate article skipped: %s", data['url'][:80])
                continue

        # Check already-stored articles that reappeared in this feed for
        # headline revisions, material edits, corrections, or retractions.
        # Prior versions are preserved immutably before updating the article.
        existing_entries = getattr(result, 'existing_entries', None) or []
        if existing_entries:
            _record_article_revisions(existing_entries)

        ingest_outcomes.labels("success").inc()
        articles_ingested.inc(count)
        _record_source_success(
            source,
            etag=result.etag,
            last_modified=result.last_modified,
            new_count=count,
            fresh_entries_seen=fresh_seen,
        )

        logger.info("Saved %d new articles for %s", count, source.name)
        return count

    except Exception as e:
        from core.storage import is_database_error

        if is_database_error(e):
            # OUR database failed, not the publisher's feed. Recording it
            # against the source is how September 2026's storage cap
            # deactivated healthy feeds one by one through the circuit breaker
            # — and recording it would need a write to the database that just
            # refused one. Re-raise so the caller can stop the run instead.
            logger.error("Database error while ingesting %s: %s", source.name, str(e)[:200])
            raise
        logger.exception("Unexpected error scraping %s", source.name)
        ingest_outcomes.labels("failure").inc()
        _record_source_failure(source, f"{type(e).__name__}: {str(e)[:120]}")
        return 0


def _record_article_revisions(existing_entries: list[dict]) -> int:
    """
    Detect and immutably archive material revisions, headline updates,
    corrections, or retractions on already-ingested articles.

    Storage discipline (Neon 512 MB cap):
    - ArticleVersion is created LAZILY: unchanged articles produce 0 version rows.
    - Before the first update lands on an article, v1 is archived preserving the
      prior title/excerpt/content_hash so history is never silently overwritten.
    - On explicit corrections/retractions, marks retracted articles with
      `cascade_role='retracted'`, refreshes cluster syndication/epistemics/claims,
      and records an immutable `StoryStatusEvent(event_type='correction')`.
    """
    from django.db.models import Q

    from core.models import ArticleVersion
    from core.url_safety import canonicalize_url, detect_correction_signal

    raw_urls = [e.get("url", "") for e in existing_entries if e.get("url")]
    canon_urls = [
        (e.get("canonical_url") or canonicalize_url(e.get("url", "")))[:1000]
        for e in existing_entries
        if e.get("url")
    ]
    canon_urls = [u for u in canon_urls if u]
    if not raw_urls and not canon_urls:
        return 0

    existing_qs = (
        Article.objects.filter(Q(url__in=raw_urls) | Q(canonical_url__in=canon_urls))
        .select_related("story", "source")
        .defer(
            "content",
            "embedding",
            "search_vector",
            "story__embedding",
            "story__ai_summary",
            "story__cascade_dag",
            "story__framing_matrix",
        )
    )
    by_url: dict[str, Article] = {}
    by_canon: dict[str, Article] = {}
    for art in existing_qs:
        by_url[art.url] = art
        if art.canonical_url:
            by_canon[art.canonical_url] = art

    revisions_recorded = 0
    touched_stories: dict[int, Story] = {}
    correction_events: dict[int, list[tuple[Article, str, str]]] = {}

    for entry in existing_entries:
        raw_u = entry.get("url", "")
        canon_u = (entry.get("canonical_url") or canonicalize_url(raw_u))[:1000]
        art = by_url.get(raw_u) or (by_canon.get(canon_u) if canon_u else None)
        if art is None:
            continue

        new_title = (entry.get("title") or "").strip()
        new_excerpt = (entry.get("excerpt") or "").strip()
        new_hash = entry.get("content_hash") or ""
        new_updated_at = entry.get("source_updated_at")

        reason, note = detect_correction_signal(
            new_title,
            new_excerpt,
            prev_title=art.title,
            prev_excerpt=art.excerpt,
        )
        if reason == "unchanged":
            # Still record newly supplied publisher update timestamp if absent/advanced
            if new_updated_at and (
                art.source_updated_at is None or new_updated_at > art.source_updated_at
            ):
                art.source_updated_at = new_updated_at
                art.save(update_fields=["source_updated_at"])
            continue

        # Avoid duplicate correction entries when the feed replays the exact
        # same headline + excerpt that was already archived on a previous poll.
        if (
            new_title.casefold() == (art.title or "").strip().casefold()
            and new_excerpt.casefold() == (art.excerpt or "").strip().casefold()
        ):
            continue

        try:
            with transaction.atomic():
                if not ArticleVersion.objects.filter(article=art, version_number=1).exists():
                    ArticleVersion.objects.create(
                        article=art,
                        version_number=1,
                        title=art.title,
                        excerpt=(art.excerpt or "")[:500],
                        content_hash=art.content_hash or "",
                        source_updated_at=art.source_updated_at,
                        version_reason=ArticleVersion.VersionReason.INITIAL,
                        correction_note="",
                    )

                next_version = max(int(art.version_count or 1), 1) + 1
                while ArticleVersion.objects.filter(
                    article=art, version_number=next_version
                ).exists():
                    next_version += 1

                ArticleVersion.objects.create(
                    article=art,
                    version_number=next_version,
                    title=new_title[:500] or art.title,
                    excerpt=new_excerpt[:500],
                    content_hash=new_hash[:64] or art.content_hash,
                    source_updated_at=new_updated_at or timezone.now(),
                    version_reason=reason,
                    correction_note=note[:400],
                )

                title_changed = bool(new_title) and new_title[:500] != art.title
                art.title = new_title[:500] or art.title
                if new_excerpt:
                    art.excerpt = new_excerpt
                if new_hash:
                    art.content_hash = new_hash[:64]
                art.source_updated_at = new_updated_at or timezone.now()
                art.version_count = next_version

                art_update_fields = [
                    "title",
                    "excerpt",
                    "content_hash",
                    "source_updated_at",
                    "version_count",
                ]
                if reason == ArticleVersion.VersionReason.RETRACTION:
                    art.cascade_role = "retracted"
                    art_update_fields.append("cascade_role")

                # Refresh article vector when title changed and the embedding
                # model is already warm in memory (never trigger a cold 11s load).
                if title_changed:
                    from core import clustering as _clustering_mod

                    if _clustering_mod._embedding_model is not None:
                        from core.event_verifier import clean_headline_for_embedding

                        vec = _clustering_mod.embed_text(
                            clean_headline_for_embedding(art.title, art.excerpt or "")
                        )
                        if vec is not None:
                            art.embedding = vec
                            art_update_fields.append("embedding")

                art.save(update_fields=art_update_fields)
                revisions_recorded += 1
                if art.story_id and art.story is not None:
                    touched_stories[art.story_id] = art.story
                    if reason in (
                        ArticleVersion.VersionReason.CORRECTION,
                        ArticleVersion.VersionReason.RETRACTION,
                    ):
                        correction_events.setdefault(art.story_id, []).append(
                            (art, reason, note)
                        )
        except Exception:  # noqa: BLE001
            logger.exception("Failed to archive article revision for %s", art.url[:80])

    if touched_stories:
        from core.clustering import _recount_cluster, compute_tier
        from core.invalidation import invalidate_story
        from core.lifecycle import record_story_transition
        from core.models import StoryStatusEvent
        from core.services.epistemics import evaluate_story_epistemics
        from core.services.evidence import sync_story_claims
        from core.syndication import refresh_cluster_syndication

        for story in touched_stories.values():
            story_corrections = correction_events.get(story.id)
            if story_corrections:
                prev_status = story.status
                try:
                    source_count, independent_count, primary_found = _recount_cluster(story)
                    orig_count = refresh_cluster_syndication(story)
                    epistemic = evaluate_story_epistemics(story)
                    story.source_count = source_count
                    story.independent_count = independent_count
                    story.original_reporting_count = orig_count
                    story.belief = float(epistemic["belief"])
                    story.disbelief = float(epistemic["disbelief"])
                    story.uncertainty = float(epistemic["uncertainty"])
                    story.conflict_k = float(epistemic["conflict_k"])
                    story.effective_origins = float(epistemic["effective_origins"])
                    story.status = compute_tier(
                        independent_count,
                        story.velocity_score,
                        primary_found,
                        original_reporting_count=orig_count,
                        effective_origins=story.effective_origins,
                        conflict_k=story.conflict_k,
                    )
                    story.save(
                        update_fields=[
                            "source_count",
                            "independent_count",
                            "original_reporting_count",
                            "belief",
                            "disbelief",
                            "uncertainty",
                            "conflict_k",
                            "effective_origins",
                            "status",
                            "last_updated_at",
                        ]
                    )
                    story.update_primary_source()
                except Exception:  # noqa: BLE001 - never lose revision archive
                    logger.exception(
                        "Failed to refresh story epistemics after correction on '%s'",
                        story.slug,
                    )
                    story.save(update_fields=["last_updated_at"])

                try:
                    sync_story_claims(story)
                except Exception:  # noqa: BLE001 - claim sync must not abort revision tracking
                    logger.exception(
                        "Failed to sync claims after correction on '%s'",
                        story.slug,
                    )

                for rev_art, ev_reason, ev_note in story_corrections:
                    outlet = getattr(rev_art.source, "name", "") or "publisher"
                    default_note = (
                        f"Publisher retracted article ({outlet})"
                        if ev_reason == ArticleVersion.VersionReason.RETRACTION
                        else f"Publisher issued correction ({outlet})"
                    )
                    record_story_transition(
                        story,
                        StoryStatusEvent.EventType.CORRECTION,
                        from_status=prev_status,
                        to_status=story.status,
                        trigger_article=rev_art,
                        note=(ev_note or default_note)[:240],
                    )
            else:
                story.save(update_fields=["last_updated_at"])
            invalidate_story(story.slug)

    return revisions_recorded


def _record_source_success(
    source,
    etag: str = "",
    last_modified: str = "",
    *,
    new_count: int = 0,
    fresh_entries_seen: int | None = None,
    not_modified: bool = False,
) -> None:
    """
    Mark a fetch as healthy, store conditional-GET validators, update silent-
    empty-feed health (`consecutive_empty_parses`), and compute adaptive
    `next_fetch_at` based on `fetch_tier` and `unchanged_streak`.
    """
    had_failures = bool(source.consecutive_failures)
    now = timezone.now()
    source.last_fetched_at = now
    source.last_success_at = now
    source.consecutive_failures = 0
    source.last_error = ""

    # Adaptive backoff: reset immediately when new reporting arrives; gently
    # stretch interval (up to 2x, capped at 120m) across repeated 304 / 0-new polls.
    if new_count > 0:
        source.unchanged_streak = 0
    else:
        source.unchanged_streak = min(int(source.unchanged_streak or 0) + 1, 1000)

    # Silent frozen-feed detector: HTTP 200 with zero fresh in-window items
    # increments `consecutive_empty_parses` (304 leaves it unchanged).
    if not not_modified and fresh_entries_seen is not None:
        if fresh_entries_seen > 0:
            source.consecutive_empty_parses = 0
        else:
            source.consecutive_empty_parses = min(int(source.consecutive_empty_parses or 0) + 1, 1000)

    base_minutes = int(source.fetch_interval_minutes or 15)
    tier = getattr(source, "fetch_tier", Source.FetchTier.NEWSROOM)
    if tier == Source.FetchTier.WIRE:
        base_minutes = min(base_minutes, 5)
    elif tier == Source.FetchTier.PRIMARY:
        base_minutes = max(base_minutes, 60)
    backoff_mult = 1.0 if source.unchanged_streak < 3 else (1.5 if source.unchanged_streak < 6 else 2.0)
    next_minutes = min(120, max(3, int(round(base_minutes * backoff_mult))))
    source.next_fetch_at = now + timedelta(minutes=next_minutes)

    fields = [
        'last_fetched_at',
        'last_success_at',
        'consecutive_failures',
        'last_error',
        'unchanged_streak',
        'consecutive_empty_parses',
        'next_fetch_at',
    ]

    # A 304 returns no validators; keep the ones we already have.
    if etag or last_modified:
        source.etag = etag
        source.last_modified = last_modified
        fields += ['etag', 'last_modified']

    source.save(update_fields=fields)
    if had_failures:
        from core.services.evidence import COVERAGE_HEALTH_CACHE_KEY

        cache.delete(COVERAGE_HEALTH_CACHE_KEY)


def enrich_promoted_stories(story_ids: Iterable[int] | None = None, *, max_articles: int = 60) -> int:
    """
    Lazy deep-fetch pass executed AFTER clustering.

    Only articles belonging to corroborated/developing stories
    (`independent_count >= 2`) or primary institutional sources
    (`source_type == 'primary'`) pay the HTML deep-fetch cost. Extracted text is
    offloaded to R2 via `save_raw_document` so Neon stays tiny, and any improved
    `og:image` / `video_url` / `excerpt` backfills the article row.
    """
    from django.db.models import Q

    from core.services.raw_storage import save_raw_document
    from core.services.scraper import RSSScraper, generate_excerpt, is_interstitial_text
    from core.syndication import refresh_cluster_syndication

    qs = (
        Article.objects.filter(
            story__isnull=False,
            raw_document__isnull=True,
            source__skip_deep_fetch=False,
        )
        .filter(Q(story__independent_count__gte=2) | Q(source__source_type=Source.SourceType.PRIMARY))
        .select_related('source', 'story')
        .defer(
            'content',
            'embedding',
            'search_vector',
            'story__embedding',
            'story__ai_summary',
            'story__cascade_dag',
            'story__framing_matrix',
        )
        .order_by('-story__independent_count', '-published_date')
    )
    if story_ids is not None:
        id_list = list(story_ids)
        if not id_list:
            return 0
        qs = qs.filter(story_id__in=id_list)
    else:
        qs = qs.filter(published_date__gte=timezone.now() - timedelta(days=3))

    targets = list(qs[:max_articles])
    if not targets:
        return 0

    work_items = [
        {
            'article': art,
            'url': art.url,
            'title': art.title,
            'summary': art.excerpt or '',
            'content': art.excerpt or '',
            'image_url': art.image_url,
            'video_url': art.video_url,
            'deep_fetch_success': False,
        }
        for art in targets
    ]

    RSSScraper()._enrich_all(work_items)

    enriched = 0
    stories_to_refresh: dict[int, Story] = {}
    for item in work_items:
        art = item['article']
        if not item.get('deep_fetch_success'):
            continue
        body_html = item.get('content') or ''
        if not body_html or is_interstitial_text(body_html):
            continue
        save_raw_document(art.source, art, art.url, body_html)

        update_fields: list[str] = []
        if item.get('image_url') and item['image_url'] != art.image_url:
            art.image_url = item['image_url']
            update_fields.append('image_url')
        if item.get('video_url') and not art.video_url:
            art.video_url = item['video_url']
            update_fields.append('video_url')
        if not art.excerpt or len(art.excerpt) < 60:
            new_excerpt = generate_excerpt(body_html)
            if new_excerpt and len(new_excerpt) > len(art.excerpt or ''):
                art.excerpt = new_excerpt
                update_fields.append('excerpt')
        if update_fields:
            art.save(update_fields=update_fields)

        if art.story and (art.story.independent_count or 0) >= 2:
            stories_to_refresh[art.story_id] = art.story
        enriched += 1

    for story in stories_to_refresh.values():
        with contextlib.suppress(Exception):
            refresh_cluster_syndication(story)

    if enriched:
        logger.info("Lazily deep-fetched %d promoted/primary articles across %d stories.", enriched, len(stories_to_refresh))
    return enriched


def _record_source_failure(source, reason: str) -> None:
    """
    Record a failed fetch and trip the circuit breaker if it keeps failing.

    Failures used to be invisible: a fetch error returned an empty list, the task
    saw no exception, and stamped `consecutive_failures = 0`. Four permanently
    dead feeds — including both Tier-1 wire services — therefore reported as
    healthy indefinitely.
    """
    source.last_fetched_at = timezone.now()
    source.consecutive_failures += 1
    source.last_error = reason[:300]
    fields = ['last_fetched_at', 'consecutive_failures', 'last_error']

    if source.consecutive_failures >= Source.FAILURE_THRESHOLD and source.is_active:
        source.is_active = False
        source.deactivated_reason = (
            f"Auto-disabled after {source.consecutive_failures} consecutive failures: {reason}"[:300]
        )
        fields += ['is_active', 'deactivated_reason']
        logger.error(
            "Circuit breaker OPEN for %s after %d failures: %s",
            source.name, source.consecutive_failures, reason,
        )
    else:
        logger.warning(
            "Fetch failed for %s (failure #%d): %s",
            source.name, source.consecutive_failures, reason,
        )

    source.save(update_fields=fields)
    from core.services.evidence import COVERAGE_HEALTH_CACHE_KEY

    cache.delete(COVERAGE_HEALTH_CACHE_KEY)


@shared_task(queue='cluster')
def cluster_pending_articles(fetch_results=None, deadline_seconds=None):
    """
    Cluster articles with story=None, sequentially so cluster dedup has no races.

    `deadline_seconds` bounds the run by TIME rather than only by count. A fixed
    batch size assumes you know the per-article cost, and that assumption broke:
    the cost moved from under a second to twenty when a queue the deployment did
    not have started being retried, and a 500-article batch quietly became a
    three-hour job that the scheduler killed at 25 minutes — losing the whole
    run's uncommitted progress rather than keeping what it had done.

    A deadline degrades instead: it stops cleanly, keeps everything already
    committed, and the next cycle resumes from the same queue.
    """
    import time as _time
    started = _time.monotonic()
    lock_id = "clustering_lock"
    # Acquire lock for 5 minutes (300s) to prevent overlapping runs
    if not cache.add(lock_id, "locked", 300):
        logger.warning("Clustering already running. Skipping this cycle.")
        return "Locked"

    try:
        # Bounded batch: select the NEWEST unclustered articles first so
        # breaking news is never starved behind old archive backlogs, then
        # reverse the slice so within the fresh batch the earliest-published
        # desk still establishes `first_seen_at` and origin lineage cleanly.
        pending_articles = list(
            Article.objects.filter(story__isnull=True)
            .select_related('source')
            .defer('content', 'search_vector')
            .order_by('-published_date')[:MAX_ARTICLES_PER_CLUSTER_RUN]
        )
        pending_articles.reverse()

        # V6: Batch-embed all unembedded pending articles in one ONNX pass
        # (~4x faster than calling model.embed([text]) per article).
        from core.batch_clustering import batch_supported, cluster_batch
        from core.clustering import batch_embed_articles, get_embedding_model
        batch_embed_articles(pending_articles)

        processed = 0
        stories_touched: set[int] = set()
        stopped_early = False
        deadline_at = (started + deadline_seconds) if deadline_seconds else None

        if pending_articles and batch_supported() and get_embedding_model() is not None:
            with observe(clustering_duration):
                batch_res = cluster_batch(pending_articles, deadline_at=deadline_at)
            processed = batch_res.processed
            stories_touched = batch_res.touched_story_ids
            stopped_early = batch_res.stopped_early
            if batch_res.matched:
                clustering_outcomes.labels("matched").inc(batch_res.matched)
            if batch_res.created:
                clustering_outcomes.labels("created").inc(batch_res.created)
            if stopped_early:
                logger.info(
                    "Batch clustering hit its %ss budget after %d articles; "
                    "the rest stay queued for the next run.",
                    deadline_seconds, processed,
                )
        else:
            for article in pending_articles:
                if deadline_at is not None and _time.monotonic() > deadline_at:
                    stopped_early = True
                    logger.info(
                        "Clustering hit its %ss budget after %d articles; "
                        "the rest stay queued for the next run.",
                        deadline_seconds, processed,
                    )
                    break
                try:
                    # Cluster assigns the story, computes and persists the embedding,
                    # and updates the cluster's counts, tier and velocity.
                    with observe(clustering_duration):
                        story = cluster_article(article)
                    clustering_outcomes.labels(
                        "matched" if story and story.source_count > 1 else "created"
                    ).inc()
                except Exception:
                    # One poisoned article must not abort the whole batch.
                    clustering_outcomes.labels("failed").inc()
                    logger.exception("Failed to cluster article %d", article.pk)
                    continue
                if article.story_id:
                    stories_touched.add(article.story_id)
                processed += 1

        # Velocity decays with age, so refresh it for every touched story even if
        # its article count did not change this cycle. compute_velocity() is the
        # single definition — this used to use a different formula than
        # clustering.py, so the feed ranking disagreed with the story page.
        if stories_touched:
            to_update = list(
                Story.objects.filter(id__in=stories_touched).only(
                    'id', 'independent_count', 'first_seen_at'
                )
            )
            for story in to_update:
                story.velocity_score = compute_velocity(
                    story.independent_count, story.first_seen_at
                )
            if to_update:
                Story.objects.bulk_update(to_update, ['velocity_score'], batch_size=200)

        # New reporting invalidates cached answers. A cached response about a
        # developing story is wrong the moment fresh coverage lands, and on a
        # news product a stale answer is worse than a slow one.
        if processed:
            from core.services.answer_cache import invalidate_all
            invalidate_all()

        # Backlog depth is the single best health signal here: an article that
        # is never clustered is invisible to every reader, and no request-level
        # metric would show it.
        remaining = Article.objects.filter(story__isnull=True).count()
        articles_pending_clustering.set(remaining)

        # Mark ingest as successful for health checks
        cache.set("last_successful_ingest_at", timezone.now(), timeout=None)

        logger.info("Clustered %d pending articles across %d stories.", processed, len(stories_touched))
        suffix = f" ({remaining} still queued)" if stopped_early or remaining else ""
        return f"Clustered {processed} articles{suffix}"
    finally:
        cache.delete(lock_id)


@shared_task(queue='celery')
def scrape_all_sources():
    """
    Dispatcher task: Fans out fetching across all active sources in parallel.
    Clustering is decoupled and runs on its own Celery Beat schedule (every 5 min).
    This avoids the chord fragility where one failed source blocks all clustering.
    """
    logger.info("Starting parallel ingestion...")
    sources = Source.objects.filter(is_active=True)
    if not sources.exists():
        return "No active sources"

    # Fire-and-forget parallel fetch — no chord callback
    fetch_group = group(scrape_single_source.s(s.id) for s in sources)
    fetch_group.apply_async()

    logger.info("Dispatched %d source fetch tasks.", sources.count())
    return f"Dispatched {sources.count()} fetch tasks"


@shared_task(queue='celery', bind=True, max_retries=2, soft_time_limit=15)
def revalidate_frontend_story(self, slug: str):
    """
    Purge the Next.js cache for one story. Out-of-band so a slow or unreachable
    frontend can never stall ingestion or clustering.
    """
    from core.invalidation import revalidate_frontend
    if revalidate_frontend(slug):
        return f"Revalidated {slug}"
    return f"Revalidation skipped for {slug}"


@shared_task(queue='cluster', soft_time_limit=120)
def refresh_momentum_scores():
    """
    Recompute momentum and let it decay.

    Momentum falls as the window slides with no write to the story, so without
    this pass yesterday's news would stay pinned to the top of Developing.
    """
    from core.momentum import refresh_momentum
    return refresh_momentum()


@shared_task(queue='celery', soft_time_limit=600)
def apply_retention():
    """
    Release data past its useful life. See core/retention.py for the policy.

    Runs nightly, offset from the trust-graph job so two long-running
    maintenance tasks don't contend for the same worker.
    """
    from core.retention import run_retention
    return run_retention()


@shared_task(queue='celery')
def compute_trust_metrics():
    """Nightly task to update source trust and corroboration metrics."""
    from core.trust import compute_trust_graph
    compute_trust_graph()
    return "Trust metrics updated"


@shared_task(queue='celery', bind=True, max_retries=3)
def synthesize_story_brief(self, story_id: int):
    """
    Async task to synthesize multi-source intelligence brief for a Story cluster.
    Enforces Redis locking per story and daily spend budget circuit breaker.
    """
    import os
    lock_id = f"synthesis_lock:{story_id}"
    if not cache.add(lock_id, "locked", timeout=120):
        logger.info("Synthesis task for story %d is already running.", story_id)
        return "Locked"

    try:
        try:
            story = Story.objects.defer(
                'embedding', 'cascade_dag', 'framing_matrix'
            ).get(id=story_id)
        except Story.DoesNotExist:
            return "Story Not Found"

        # Daily budget check for background AI synthesis
        max_daily = int(os.environ.get("MAX_SYNTHESIS_DAILY_REQUESTS", 200))
        daily_key = f"ai_synthesis:daily_requests:{timezone.now().strftime('%Y-%m-%d')}"
        daily_count = cache.get(daily_key, 0)

        if daily_count >= max_daily:
            logger.warning("Daily AI synthesis budget quota (%d) reached. Skipping story %d.", max_daily, story_id)
            story.synthesis_status = Story.SynthesisStatus.FAILED
            story.save(update_fields=['synthesis_status'])
            return "Budget Ceiling Exceeded"

        story.synthesis_status = Story.SynthesisStatus.PENDING
        story.save(update_fields=['synthesis_status'])

        from core.services.synthesis import AISynthesisService
        service = AISynthesisService()
        result = service.synthesize_story(story)

        story.ai_summary = result
        story.synthesis_status = Story.SynthesisStatus.COMPLETED
        story.synthesized_at = timezone.now()
        story.synthesis_source_count = story.source_count
        # Recorded so the next cluster update can tell whether the corroboration
        # picture moved enough to justify regenerating the brief.
        story.synthesis_independent_count = story.independent_count
        if result.get("consensus_lead"):
            story.summary = result["consensus_lead"]
        story.save(update_fields=[
            'ai_summary', 'synthesis_status', 'synthesized_at',
            'synthesis_source_count', 'synthesis_independent_count', 'summary',
        ])

        try:
            from core.services.evidence import sync_story_claims

            sync_story_claims(story)
        except Exception:  # noqa: BLE001 - claim sync must not fail synthesis
            logger.exception("Claim graph sync failed for story '%s'", story.slug)

        # The brief is the main thing the story page shows — purge the cached
        # response so it doesn't lag behind by up to 5 minutes.
        from core.invalidation import invalidate_story
        invalidate_story(story.slug)

        # Increment daily counter
        if daily_count == 0:
            cache.set(daily_key, 1, timeout=86400)
        else:
            cache.incr(daily_key)

        logger.info("Successfully synthesized brief for story '%s' (%d sources).", story.slug, story.source_count)
        return f"Synthesized story {story_id}"
    except Exception as exc:
        logger.error("Synthesis task failed for story %d: %s", story_id, exc)
        with contextlib.suppress(Exception):
            Story.objects.filter(id=story_id).update(
                synthesis_status=Story.SynthesisStatus.FAILED
            )
        raise self.retry(exc=exc, countdown=10) from exc
    finally:
        cache.delete(lock_id)


@shared_task(queue='celery', soft_time_limit=120, time_limit=150)
def warm_briefing():
    """Build (and cache) the current Briefing. See core/services/briefing.py."""
    from core.services.briefing import get_briefing_optional

    briefing = get_briefing_optional()
    if briefing is None:
        return "Unavailable"
    return f"{len(briefing['items'])} stories ({briefing['synthesis_type']})"
