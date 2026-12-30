"""
Idempotently backfill historical `StoryStatusEvent` corroboration trajectories
for recent stories without loading any TOAST (`content`) or `pgvector` columns.
"""
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Backfill historical StoryStatusEvent corroboration trajectories for recent stories."

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=30,
            help="Lookback window in days for story trajectory reconstruction (default: 30).",
        )
        parser.add_argument(
            "--max-stories",
            type=int,
            default=500,
            help="Maximum number of recent stories to backfill (default: 500).",
        )

    def handle(self, *args, **options):
        from core.lifecycle import backfill_story_trajectories

        days = max(1, int(options["days"]))
        max_stories = max(1, int(options["max_stories"]))

        summary = backfill_story_trajectories(days=days, max_stories=max_stories)
        breakdown = ", ".join(
            f"{kind}={count}" for kind, count in sorted(summary["by_type"].items())
        ) or "none"

        self.stdout.write(
            self.style.SUCCESS(
                f"Backfilled trajectories ({summary['days']}d window): "
                f"scanned {summary['stories_scanned']} stories, "
                f"updated {summary['stories_updated']} stories, "
                f"created {summary['events_created']} events ({breakdown})."
            )
        )
