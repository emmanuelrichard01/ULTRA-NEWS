"""
Backfill missed news stories across a recent date window (e.g. after a CI gap).

Standard RSS ingestion only pulls page 1 with `MAX_FEED_ENTRIES=40` and honors
conditional ETag/Last-Modified headers, which is optimal for 30-minute polling
but cannot recover stories that rolled onto page 2+ during an outage.

`backfill_news`:
  1. Syncs `source_registry.py` so newly added feeds (e.g. Anthropic News,
     The Verge AI, WIRED AI, The Guardian AI, Ars Technica AI) are registered.
  2. Fetches every active feed bypassing ETag with a strict `since = now - days`
     cutoff (preventing multi-year archive feeds from flooding Neon's 512 MB cap).
  3. Automatically paginates WordPress-style feeds (`?paged=2..max_pages`) until
     a page has no entries inside the `since` window or returns non-200.
  4. Clusters all newly ingested articles, refreshes momentum, synthesizes top
     newly corroborated briefs, and warms the Briefing.
"""
from __future__ import annotations

import logging
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import timedelta
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from django.core.management.base import BaseCommand
from django.db import IntegrityError, connections, transaction
from django.utils import timezone

logger = logging.getLogger(__name__)

# WordPress / paginated RSS hosts known to honor `?paged=N`.
PAGINATED_FEED_HOSTS = (
    "techcrunch.com",
    "arstechnica.com",
    "technologyreview.com",
    "newscientist.com",
    "premiumtimesng.com",
    "techcabal.com",
    "vanguardngr.com",
    "dailytrust.com",
    "japantimes.co.jp",
)


def paginated_feed_url(url: str, page: int) -> str:
    """Return `url` with `paged=<page>` appended/replaced cleanly."""
    if page <= 1:
        return url
    parsed = urlparse(url)
    query = [(k, v) for k, v in parse_qsl(parsed.query, keep_blank_values=True) if k != "paged"]
    query.append(("paged", str(page)))
    return urlunparse(parsed._replace(query=urlencode(query)))


def supports_pagination(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return any(host == h or host.endswith(f".{h}") for h in PAGINATED_FEED_HOSTS)


def _save_articles(source, articles_data: list[dict]) -> int:
    from core.models import Article, RawDocument

    saved = 0
    for data in articles_data:
        try:
            with transaction.atomic():
                if Article.objects.filter(url=data["url"]).exists():
                    continue
                article = Article.objects.create(
                    source=source,
                    title=data["title"],
                    url=data["url"],
                    content=data["content"],
                    excerpt=data.get("excerpt", ""),
                    content_hash=data.get("content_hash", ""),
                    published_date=data["published_date"],
                    image_url=data.get("image_url"),
                    video_url=data.get("video_url"),
                    feed_tags=data.get("feed_tags") or [],
                    story=None,
                )
                if data.get("deep_fetch_success"):
                    RawDocument.objects.create(
                        source=source,
                        article=article,
                        url=data["url"],
                        raw_content=data["content"],
                    )
                saved += 1
        except IntegrityError:
            continue
    return saved


def backfill_single_source(
    source_id: int,
    *,
    since,
    max_pages: int = 4,
    max_entries_per_page: int = 120,
    max_deep_fetch_per_page: int = 35,
) -> tuple[str, int, int]:
    """
    Backfill one source over `[since, now]`, walking `?paged=2..max_pages`
    for WordPress feeds. Returns `(source_name, new_articles, pages_fetched)`.
    """
    from core.models import Article, Source
    from core.services.scraper import FeedFetchError, FeedNotModified, ScraperService

    source = Source.objects.get(id=source_id)
    service = ScraperService()
    total_saved = 0
    pages_fetched = 0

    def known_urls(candidates: list[str]) -> set[str]:
        return set(Article.objects.filter(url__in=candidates).values_list("url", flat=True))

    page_limit = max_pages if supports_pagination(source.url) else 1

    for page in range(1, page_limit + 1):
        target_url = paginated_feed_url(source.url, page) if page > 1 else None
        try:
            result = service.scrape_source(
                source,
                skip_urls=known_urls,
                url_override=target_url,
                bypass_cache=True,
                since=since,
                max_entries=max_entries_per_page,
                max_deep_fetch=max_deep_fetch_per_page,
            )
        except (FeedFetchError, FeedNotModified):
            break

        pages_fetched += 1
        if result.articles:
            total_saved += _save_articles(source, result.articles)

        # Once a page yields zero entries inside `[since, now]`, older pages
        # are guaranteed to be outside the requested backfill window too.
        if result.entries_seen == 0:
            break

    return source.name, total_saved, pages_fetched


class Command(BaseCommand):
    help = "Backfill missed stories over the last N days (with archive pagination), then cluster and refresh."

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=14,
            help="Lookback window in days (default: 14). Entries older than this are ignored.",
        )
        parser.add_argument(
            "--max-pages",
            type=int,
            default=4,
            help="Maximum RSS pagination pages (?paged=2..N) for supported feeds (default: 4).",
        )
        parser.add_argument(
            "--workers",
            type=int,
            default=6,
            help="Concurrent feed workers (default: 6).",
        )
        parser.add_argument(
            "--sources",
            type=str,
            default="",
            help="Optional comma-separated source name substrings to backfill (empty = all active).",
        )
        parser.add_argument(
            "--synthesize",
            type=int,
            default=6,
            help="Max newly corroborated story briefs to synthesize after clustering (default: 6).",
        )
        parser.add_argument(
            "--cluster-seconds",
            type=int,
            default=900,
            help="Time budget for clustering newly backfilled articles (default: 900s).",
        )

    def handle(self, *args, **options):
        from django.conf import settings

        from core.models import Article, Source
        from core.seeding import sync_registry_if_changed

        settings.CELERY_DISPATCH_ENABLED = False
        settings.MOMENTUM_REFRESH_ON_CLUSTER = False

        started = time.monotonic()
        days = max(1, min(30, options["days"]))
        since = timezone.now() - timedelta(days=days)

        summary = sync_registry_if_changed()
        if summary is not None:
            self.stdout.write(
                f"Synced source registry ({len(summary['sources'])} sources, "
                f"{summary['deactivated_count']} deactivated)"
            )

        qs = Source.objects.filter(is_active=True)
        filter_terms = [t.strip().lower() for t in (options["sources"] or "").split(",") if t.strip()]
        if filter_terms:
            source_ids = [
                s.id
                for s in qs.only("id", "name")
                if any(term in s.name.lower() for term in filter_terms)
            ]
        else:
            source_ids = list(qs.values_list("id", flat=True))

        self.stdout.write(
            f"Backfilling {len(source_ids)} active sources for the last {days} days "
            f"(since {since:%Y-%m-%d %H:%M UTC}, max_pages={options['max_pages']})…"
        )

        total_saved = 0
        failed = 0

        def worker(sid: int):
            try:
                return backfill_single_source(
                    sid,
                    since=since,
                    max_pages=options["max_pages"],
                ), None
            except Exception as exc:  # noqa: BLE001
                return (str(sid), 0, 0), exc
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=options["workers"]) as pool:
            futures = [pool.submit(worker, sid) for sid in source_ids]
            for fut in as_completed(futures):
                (name, saved, pages), err = fut.result()
                if err is not None:
                    failed += 1
                    self.stderr.write(f"  backfill error ({name}): {str(err)[:140]}")
                else:
                    total_saved += saved
                    if saved > 0:
                        self.stdout.write(f"  + {saved:3d} articles from {name} ({pages}p)")

        self.stdout.write(f"Backfill ingested {total_saved} new articles ({failed} source errors).")

        # Cluster all pending articles across batches inside the time budget.
        from core.tasks import cluster_pending_articles

        deadline = time.monotonic() + options["cluster_seconds"]
        clustered = "Clustered 0 articles"
        for _ in range(25):
            remaining = int(deadline - time.monotonic())
            if remaining <= 10:
                break
            if not Article.objects.filter(story__isnull=True).exists():
                break
            clustered = cluster_pending_articles(deadline_seconds=remaining)

        from core.momentum import refresh_momentum

        momentum = refresh_momentum()

        # Reuse run_pipeline's synthesis routine for newly corroborated stories.
        from core.management.commands.run_pipeline import Command as PipelineCommand

        pipeline_cmd = PipelineCommand()
        pipeline_cmd.stdout = self.stdout
        pipeline_cmd.stderr = self.stderr
        synthesized = pipeline_cmd._synthesize(options["synthesize"])

        elapsed = time.monotonic() - started
        self.stdout.write(
            self.style.SUCCESS(
                f"Backfill complete in {elapsed:.1f}s — {total_saved} articles added, "
                f"{clustered.lower()}, momentum updated on {momentum['updated']} stories, "
                f"{synthesized} briefs written."
            )
        )
