"""
Backfill V4 data invariants on pre-existing stories:

1. `Story.original_reporting_count`: migration 0023 added the column with
   `default=1`, which left untouched pre-V4 multi-outlet clusters claiming
   `original_reporting_count=1` alongside `independent_count=20` (emitting
   false syndication warnings in MCP and RSS). For any story that has no
   syndicated articles recorded yet, original_reporting_count equals
   GREATEST(independent_count, 1).

2. Scrub pre-V4 DataDome/video-blocker interstitials stored on `Story.summary`
   (observed on Le Monde English and France 24 articles), replacing them with
   the first clean sibling excerpt in the same cluster (or empty string).
"""
from django.db import migrations


def backfill_v4_story_data(apps, schema_editor):
    Story = apps.get_model("core", "Story")
    Article = apps.get_model("core", "Article")

    # 1. Backfill original_reporting_count for pre-V4 clusters with no syndicated
    #    articles recorded. Single atomic SQL UPDATE.
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(
            """
            UPDATE core_story
            SET original_reporting_count = GREATEST(independent_count, 1)
            WHERE original_reporting_count < independent_count
              AND NOT EXISTS (
                  SELECT 1
                  FROM core_article
                  WHERE core_article.story_id = core_story.id
                    AND core_article.is_syndicated = TRUE
              )
            """
        )

    # 2. Heal existing poisoned interstitial summaries (DataDome / video blocker).
    from core.services.scraper import is_interstitial_text

    poisoned_qs = Story.objects.filter(
        summary__icontains="JavaScript is disabled"
    ) | Story.objects.filter(
        summary__icontains="browser extensions seems to be blocking"
    ) | Story.objects.filter(
        summary__icontains="Please enable JavaScript"
    )

    to_update = []
    for story in poisoned_qs.only("id", "summary"):
        replacement = ""
        excerpts = (
            Article.objects.filter(story_id=story.id)
            .order_by("published_date", "id")
            .values_list("excerpt", flat=True)
        )
        for ex in excerpts:
            if ex and not is_interstitial_text(ex):
                replacement = ex
                break
        story.summary = replacement
        to_update.append(story)

    if to_update:
        Story.objects.bulk_update(to_update, ["summary"], batch_size=200)


class Migration(migrations.Migration):

    dependencies = [
        ("core", "0023_v4_intelligence_and_state"),
    ]

    operations = [
        migrations.RunPython(backfill_v4_story_data, migrations.RunPython.noop),
    ]
