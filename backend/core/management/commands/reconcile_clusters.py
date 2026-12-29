"""
Run Stage-4 Post-Hoc Graph Reconciliation & Storyline Assembly.

Usage:
    python manage.py reconcile_clusters --dry-run --hours 72
    python manage.py reconcile_clusters --apply --hours 72
    python manage.py reconcile_clusters --apply --hours 96 --with-llm-judge
"""
from __future__ import annotations

import json

from django.core.management.base import BaseCommand

from core.reconciliation import reconcile_active_clusters


class Command(BaseCommand):
    help = "Run V6 post-hoc cluster split/merge reconciliation and Storyline assembly."

    def add_arguments(self, parser):
        parser.add_argument(
            "--hours", type=int, default=72,
            help="Lookback window in hours for active story reconciliation (default: 72).",
        )
        parser.add_argument(
            "--dry-run", action="store_true",
            help="Report proposed splits, merges, and storylines without mutating the DB.",
        )
        parser.add_argument(
            "--apply", action="store_true",
            help="Apply splits, merges, and Storyline updates to the database.",
        )
        parser.add_argument(
            "--with-llm-judge", action="store_true",
            help="Force-enable Stage-3 batched LLM Judge (requires GEMINI_API_KEY or LLM_API_KEY).",
        )
        parser.add_argument(
            "--skip-storylines", action="store_true",
            help="Only run cluster split/merge reconciliation; skip Storyline assembly.",
        )
        parser.add_argument(
            "--json", action="store_true",
            help="Emit machine-readable JSON summary.",
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"] or not options["apply"]
        use_llm = True if options["with_llm_judge"] else None

        report = reconcile_active_clusters(
            hours=options["hours"],
            dry_run=dry_run,
            use_llm_judge=use_llm,
            build_storylines=not options["skip_storylines"],
        )

        if options["json"]:
            payload = {
                "hours": report.hours,
                "dry_run": report.dry_run,
                "stories_inspected": report.stories_inspected,
                "articles_reclassified": report.articles_reclassified,
                "splits": [
                    {
                        "story_slug": s.story_slug,
                        "story_title": s.story_title,
                        "article_id": s.article_id,
                        "article_title": s.article_title,
                        "article_source": s.article_source,
                        "reason": s.reason,
                        "raw_cosine": s.raw_cosine,
                        "cross_encoder_prob": s.cross_encoder_prob,
                    }
                    for s in report.splits
                ],
                "merges": [
                    {
                        "source_slug": m.source_slug,
                        "source_title": m.source_title,
                        "target_slug": m.target_slug,
                        "target_title": m.target_title,
                        "reason": m.reason,
                        "raw_cosine": m.raw_cosine,
                        "cross_encoder_prob": m.cross_encoder_prob,
                    }
                    for m in report.merges
                ],
                "storylines_active": report.storylines_active,
                "storylines_stories_linked": report.storylines_stories_linked,
            }
            self.stdout.write(json.dumps(payload, indent=2))
            return

        mode = "DRY-RUN" if dry_run else "APPLIED"
        self.stdout.write(
            f"[{mode}] Inspected {report.stories_inspected} active stories ({report.hours}h window), "
            f"reclassified {report.articles_reclassified} articles:"
        )
        self.stdout.write(f"  Outlier splits: {len(report.splits)}")
        for s in report.splits:
            self.stdout.write(
                f"    SPLIT [{s.article_source}] '{s.article_title[:65]}' "
                f"from '{s.story_title[:55]}' (cos={s.raw_cosine:.3f}, {s.reason})"
            )
        self.stdout.write(f"  Graph merges:   {len(report.merges)}")
        for m in report.merges:
            self.stdout.write(
                f"    MERGE '{m.source_title[:58]}' -> '{m.target_title[:58]}' "
                f"(cos={m.raw_cosine:.3f}, {m.reason})"
            )
        self.stdout.write(
            f"  Storylines:     {report.storylines_active} active sagas "
            f"({report.storylines_stories_linked} atomic stories linked)"
        )
