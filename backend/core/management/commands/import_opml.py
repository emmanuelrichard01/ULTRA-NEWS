"""
Import RSS/Atom feeds from an OPML file (Feedly, Inoreader, Miniflux, FreshRSS).

Usage:
    python manage.py import_opml feeds.opml --dry-run
    python manage.py import_opml feeds.opml
    python manage.py import_opml regulators.opml --source-type primary
"""
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from core.models import Source
from core.opml import import_opml_feeds, parse_opml


class Command(BaseCommand):
    help = "Import RSS/Atom feeds from an OPML 1.0/2.0 file into the Source registry."

    def add_arguments(self, parser):
        parser.add_argument("path", help="Path to an .opml XML file.")
        parser.add_argument(
            "--source-type",
            choices=[Source.SourceType.NEWS, Source.SourceType.PRIMARY],
            default=Source.SourceType.NEWS,
            help="Classify imported feeds as 'news' or 'primary' (gov/regulator).",
        )
        parser.add_argument(
            "--skip-deep-fetch",
            action="store_true",
            help="Use RSS metadata only for imported feeds (useful for paywalled sites).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Parse and report what would be imported without writing to Postgres.",
        )

    def handle(self, *args, **opts):
        path = Path(opts["path"])
        if not path.is_file():
            raise CommandError(f"OPML file not found: {path}")

        try:
            feeds = parse_opml(path.read_bytes())
        except Exception as e:
            raise CommandError(f"Invalid OPML XML: {e}") from e

        result = import_opml_feeds(
            feeds,
            source_type=opts["source_type"],
            skip_deep_fetch=opts["skip_deep_fetch"],
            dry_run=opts["dry_run"],
        )
        mode = " (dry run)" if opts["dry_run"] else ""
        self.stdout.write(self.style.SUCCESS(
            f"OPML import{mode}: {result['created_count']} added, "
            f"{result['skipped_count']} already registered "
            f"(from {result['total_in_opml']} valid feeds)."
        ))
