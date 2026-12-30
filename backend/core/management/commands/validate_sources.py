"""
Check every feed in the source registry and report which ones actually work.

The registry shipped four permanently-dead feeds — including both Tier-1 wire
services, the ones the whole clustering strategy is built around — and nothing
surfaced it, because a fetch failure was indistinguishable from a quiet feed.
HTTP-200 frozen feeds (serving cached entries from months ago) posed the same
silent failure mode until `--max-age-days` was added. This makes both checkable
in one command, so a broken or stale URL is caught before it reaches a
deployment rather than months later.

    python manage.py validate_sources                    # check the registry (<= 30d)
    python manage.py validate_sources --db               # check active DB sources
    python manage.py validate_sources --max-age-days 14  # tighter freshness window
    python manage.py validate_sources --max-age-days 0   # skip freshness check
    python manage.py validate_sources --fail-fast        # exit 1 if any feed fails
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from django.core.management.base import BaseCommand

from core.models import Source
from core.services.scraper import FeedFetchError, FeedNotModified, RSSScraper
from core.source_registry import SOURCES

DEFAULT_MAX_AGE_DAYS = 30


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def check_feed_freshness(
    entries: list[dict],
    max_age_days: float = DEFAULT_MAX_AGE_DAYS,
    now: datetime | None = None,
) -> tuple[datetime | None, float | None, str | None]:
    """
    Verify that a feed's newest entry is within `max_age_days`.

    Returns `(newest_published_at, age_days, error_message)`. When
    `max_age_days <= 0`, freshness enforcement is disabled while still
    computing `newest_published_at` and `age_days` for display.
    """
    ref_now = _as_utc(now) if now is not None else datetime.now(tz=timezone.utc)
    dates = [
        _as_utc(entry["published_date"])
        for entry in entries
        if isinstance(entry.get("published_date"), datetime)
    ]
    if not dates:
        if entries and max_age_days > 0:
            return None, None, "Stale/undated feed: no parseable published_date on any entry"
        return None, None, None

    newest = max(dates)
    age_days = max(0.0, (ref_now - newest).total_seconds() / 86400.0)
    if max_age_days > 0 and age_days > max_age_days:
        return (
            newest,
            age_days,
            (
                f"Stale feed: newest entry is {age_days:.1f}d old "
                f"(latest {newest.strftime('%Y-%m-%dT%H:%M:%SZ')}, "
                f"limit {max_age_days:g}d)"
            ),
        )
    return newest, age_days, None


def _format_age(age_days: float | None) -> str:
    if age_days is None:
        return "   n/a"
    hours = age_days * 24.0
    if hours < 48.0:
        return f"{hours:5.1f}h"
    return f"{age_days:5.1f}d"


class Command(BaseCommand):
    help = "Validate that every configured RSS feed is reachable, parseable, and fresh."

    def add_arguments(self, parser):
        parser.add_argument(
            "--db",
            action="store_true",
            help="Validate active DB sources instead of the registry.",
        )
        parser.add_argument("--workers", type=int, default=10)
        parser.add_argument(
            "--max-age-days",
            type=float,
            default=DEFAULT_MAX_AGE_DAYS,
            help=(
                "Fail feeds whose newest entry is older than this many days "
                f"(default: {DEFAULT_MAX_AGE_DAYS}; pass 0 to disable)."
            ),
        )
        parser.add_argument(
            "--fail-fast",
            action="store_true",
            help="Exit non-zero if any feed fails, for CI use.",
        )

    def handle(self, *args, **opts):
        if opts["db"]:
            targets = [
                (s.name, s.url) for s in Source.objects.filter(is_active=True).order_by("name")
            ]
            label = "active database sources"
        else:
            targets = [(s["name"], s["url"]) for s in SOURCES]
            label = "registry entries"

        max_age_days = float(opts["max_age_days"])
        now = datetime.now(tz=timezone.utc)
        freshness_note = f" (max age {max_age_days:g}d)" if max_age_days > 0 else " (freshness off)"
        self.stdout.write(f"Validating {len(targets)} {label}{freshness_note}…\n")

        scraper = RSSScraper()

        def check(target):
            name, url = target
            try:
                entries, _etag, _last_mod = scraper._parse_feed(url)
                _newest, age_days, stale_err = check_feed_freshness(
                    entries,
                    max_age_days=max_age_days,
                    now=now,
                )
                return name, url, len(entries), age_days, stale_err
            except FeedNotModified:
                return name, url, 0, None, None
            except FeedFetchError as e:
                return name, url, 0, None, str(e)
            except Exception as e:  # noqa: BLE001 - report anything at all
                return name, url, 0, None, f"{type(e).__name__}: {str(e)[:100]}"

        with ThreadPoolExecutor(max_workers=opts["workers"]) as pool:
            results = list(pool.map(check, targets))

        healthy = [r for r in results if r[4] is None]
        broken = [r for r in results if r[4] is not None]

        for name, _url, entries, age_days, _err in sorted(healthy, key=lambda r: -r[2]):
            self.stdout.write(
                self.style.SUCCESS(
                    f"  OK    {entries:4d} entries  {_format_age(age_days)}  {name}"
                )
            )

        if broken:
            self.stdout.write("")
            for name, url, _entries, _age_days, err in broken:
                self.stdout.write(self.style.ERROR(f"  FAIL  {name}"))
                self.stdout.write(f"          {url}")
                self.stdout.write(f"          {err}")

        rate = len(healthy) / len(results) * 100 if results else 0
        self.stdout.write("")
        summary = f"{len(healthy)}/{len(results)} feeds healthy ({rate:.0f}%)"
        self.stdout.write(
            self.style.SUCCESS(summary) if not broken else self.style.WARNING(summary)
        )

        if broken and opts["fail_fast"]:
            raise SystemExit(1)
