"""
Backfill Evidence Platform v5 data on existing recent rows without downtime.

Populates:
  1. Source regional, country, language, parent_organization, and source_role
     metadata from `core.source_registry`.
  2. `Article.canonical_url` for recent articles missing a canonical identity.
  3. `Article.independence_group_id` and `Story.original_reporting_count` across
     recent corroborated/developing clusters via `refresh_cluster_syndication`.
  4. Normalized `StoryClaim` and `ClaimEvidence` rows for top recent stories.
  5. `Source.original_reporting_rate`, `corroboration_rate`, and
     `articles_broken_first` via `compute_trust_graph`.

Safe to run repeatedly (100% idempotent) and bounded by `--days` / `--max-stories`
to stay well inside Neon's 512 MB free-tier storage and compute budget.
"""
from datetime import timedelta

from django.core.management.base import BaseCommand
from django.utils import timezone


class Command(BaseCommand):
    help = "Backfill v5 canonical URLs, independence groups, claim ledgers, and source profiles."

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=7,
            help="Lookback window in days for article/story backfill (default: 7).",
        )
        parser.add_argument(
            "--max-stories",
            type=int,
            default=100,
            help="Maximum recent multi-source stories to sync StoryClaim/ClaimEvidence for (default: 100).",
        )
        parser.add_argument(
            "--skip-seed",
            action="store_true",
            help="Skip syncing Source registry metadata.",
        )

    def handle(self, *args, **options):
        from core.models import Article, Story
        from core.seeding import seed_database
        from core.services.evidence import sync_story_claims
        from core.syndication import refresh_cluster_syndication
        from core.trust import compute_trust_graph
        from core.url_safety import canonicalize_url

        days = max(1, int(options["days"]))
        max_stories = max(1, int(options["max_stories"]))
        cutoff = timezone.now() - timedelta(days=days)

        if not options["skip_seed"]:
            summary = seed_database()
            source_entries = summary.get("sources", [])
            created = sum(1 for entry in source_entries if str(entry).endswith(": Created"))
            existing = len(source_entries) - created
            deactivated = summary.get("deactivated_count", 0)
            self.stdout.write(
                f"1. Source registry synced: {len(source_entries)} sources "
                f"({created} created, {existing} existing, {deactivated} deactivated)."
            )

        # 2. Backfill canonical_url in bounded batches on recent articles.
        missing_canon = list(
            Article.objects.filter(published_date__gte=cutoff, canonical_url="")
            .only("id", "url", "canonical_url")[:5000]
        )
        for art in missing_canon:
            art.canonical_url = (canonicalize_url(art.url) or art.url)[:1000]
        if missing_canon:
            Article.objects.bulk_update(missing_canon, ["canonical_url"], batch_size=300)
        self.stdout.write(f"2. Backfilled canonical_url on {len(missing_canon)} recent article(s).")

        # 3. Refresh reporting-origin independence groups + sync StoryClaim ledger.
        stories = list(
            Story.objects.filter(last_updated_at__gte=cutoff, independent_count__gte=2)
            .order_by("-independent_count", "-last_updated_at")[:max_stories]
        )
        synd_updated = 0
        claims_synced = 0
        for story in stories:
            try:
                refresh_cluster_syndication(story)
                synd_updated += 1
            except Exception as exc:  # noqa: BLE001
                self.stderr.write(f"  syndication skipped for {story.slug}: {str(exc)[:120]}")
            try:
                synced = sync_story_claims(story)
                if synced:
                    claims_synced += 1
            except Exception as exc:  # noqa: BLE001
                self.stderr.write(f"  claims skipped for {story.slug}: {str(exc)[:120]}")

        self.stdout.write(
            f"3. Refreshed independence groups on {synd_updated} stories; "
            f"synced claim ledgers on {claims_synced} stories."
        )

        # 4. Recompute Trust Graph including original_reporting_rate.
        compute_trust_graph()
        self.stdout.write(self.style.SUCCESS("4. Trust graph (incl. original_reporting_rate) updated."))
