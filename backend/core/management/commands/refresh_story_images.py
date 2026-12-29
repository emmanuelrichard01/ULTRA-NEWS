"""
Management command to scrub known publisher placeholder image URLs and backfill
missing editorial images on recent articles.

Usage:
  python manage.py refresh_story_images --days 7 --max-fetch 120
  python manage.py refresh_story_images --scrub-only
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import httpx
from django.core.management.base import BaseCommand
from django.utils import timezone

from core.models import Article
from core.services.answer_cache import invalidate_all
from core.services.image_quality import is_placeholder_image_url, normalize_image_url
from core.services.scraper import ARTICLE_TIMEOUT_SECONDS, MAX_ARTICLE_BYTES, USER_AGENT, RSSScraper
from core.url_safety import is_safe_outbound_url


class Command(BaseCommand):
    help = "Scrub publisher placeholder image URLs and backfill missing article photos."

    def add_arguments(self, parser):
        parser.add_argument("--days", type=int, default=14, help="Lookback window in days (default: 14).")
        parser.add_argument("--max-fetch", type=int, default=80, help="Max missing-image articles to deep-fetch (default: 80).")
        parser.add_argument("--scrub-only", action="store_true", help="Only clear placeholder URLs without fetching remote HTML.")
        parser.add_argument("--dry-run", action="store_true", help="Report changes without saving to database.")

    def handle(self, *args, **options):
        days = max(1, min(90, int(options["days"])))
        max_fetch = max(0, min(400, int(options["max_fetch"])))
        scrub_only = bool(options["scrub_only"])
        dry_run = bool(options["dry_run"])

        since = timezone.now() - timedelta(days=days)

        # Phase 1: Scrub placeholder / invalid image URLs across recent articles
        recent_with_img = (
            Article.objects.filter(published_date__gte=since)
            .exclude(image_url__isnull=True)
            .exclude(image_url="")
            .only("id", "image_url")
        )
        scrub_ids: list[int] = []
        upgrade_rows: list[tuple[int, str]] = []
        for art in recent_with_img.iterator(chunk_size=500):
            if is_placeholder_image_url(art.image_url):
                scrub_ids.append(art.id)
            else:
                norm = normalize_image_url(art.image_url)
                if norm and norm != art.image_url:
                    upgrade_rows.append((art.id, norm))

        self.stdout.write(
            f"Scanned recent ({days}d) pictured articles: "
            f"{len(scrub_ids)} placeholders to clear, {len(upgrade_rows)} http->https normalisations."
        )
        if not dry_run:
            if scrub_ids:
                Article.objects.filter(id__in=scrub_ids).update(image_url=None)
            for art_id, norm in upgrade_rows:
                Article.objects.filter(id=art_id).update(image_url=norm)

        # Phase 2: Backfill missing images on recent articles whose source allows deep-fetch
        fetched_ok = 0
        if not scrub_only and max_fetch > 0:
            missing_qs = (
                Article.objects.filter(
                    published_date__gte=since,
                    source__is_active=True,
                    source__skip_deep_fetch=False,
                )
                .filter(image_url__isnull=True)
                .select_related("source")
                .order_by("-published_date", "-id")[:max_fetch]
            )
            missing = list(missing_qs)
            self.stdout.write(f"Attempting OG/JSON-LD image backfill for {len(missing)} recent articles...")

            def _fetch_one(art: Article) -> tuple[int, str | None]:
                safe, _ = is_safe_outbound_url(art.url)
                if not safe:
                    return art.id, None
                try:
                    with httpx.Client(
                        headers={
                            "User-Agent": USER_AGENT,
                            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                        },
                        timeout=ARTICLE_TIMEOUT_SECONDS,
                        follow_redirects=True,
                    ) as client:
                        resp = client.get(art.url)
                        resp.raise_for_status()
                        final_url = str(getattr(resp, "url", "") or "")
                        if final_url and not is_safe_outbound_url(final_url)[0]:
                            return art.id, None
                        if len(resp.content) > MAX_ARTICLE_BYTES:
                            return art.id, None
                        img = RSSScraper._extract_og_image(resp.text, final_url or art.url)
                        return art.id, img
                except Exception:  # noqa: BLE001
                    return art.id, None

            with ThreadPoolExecutor(max_workers=8) as pool:
                results = list(pool.map(_fetch_one, missing))

            for art_id, img in results:
                if img:
                    fetched_ok += 1
                    if not dry_run:
                        Article.objects.filter(id=art_id).update(image_url=img)

            self.stdout.write(f"Recovered real editorial images for {fetched_ok}/{len(missing)} articles.")

        if not dry_run and (scrub_ids or upgrade_rows or fetched_ok):
            invalidate_all()
            self.stdout.write(self.style.SUCCESS("Bumped feed cache generation."))
