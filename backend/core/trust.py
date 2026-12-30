import logging

from django.db.models import Count, Q

from core.models import Source, Story

logger = logging.getLogger(__name__)


NON_ORIGIN_CASCADE_ROLES = (
    "secondary_citation",
    "syndicated_wire_copy",
    "retracted",
)


def compute_trust_graph():
    """
    Compute the Trust Graph for all sources — evidence-based reputation rather
    than static tiers.

    Metrics per source:
      corroboration_rate       % of its articles that landed in a Corroborated story
      articles_broken_first    # of Corroborated stories where it reported first
                               with original reporting (never wire reprints or
                               secondary citations)
      original_reporting_rate  % of its clustered articles classified as original

    Aggregated in the database over scalar projections only — never touches
    Article.content, Article.embedding, or Article.search_vector.
    """
    logger.info("Computing trust graph...")

    corroborated = Q(articles__story__status=Story.Status.CORROBORATED)
    clustered = Q(articles__story__isnull=False)
    original_clustered = (
        clustered
        & Q(articles__is_syndicated=False)
        & ~Q(articles__cascade_role__in=("syndicated_wire_copy", "retracted"))
    )
    true_broken_first = (
        corroborated
        & Q(articles__is_primary_source=True, articles__is_syndicated=False)
        & ~Q(articles__cascade_role__in=NON_ORIGIN_CASCADE_ROLES)
    )

    rows = list(
        Source.objects.annotate(
            total_articles=Count("articles", distinct=True),
            clustered_articles=Count("articles", filter=clustered, distinct=True),
            original_articles=Count("articles", filter=original_clustered, distinct=True),
            corroborated_articles=Count("articles", filter=corroborated, distinct=True),
            broken_first=Count("articles", filter=true_broken_first, distinct=True),
        ).values(
            "id",
            "total_articles",
            "clustered_articles",
            "original_articles",
            "corroborated_articles",
            "broken_first",
        )
    )

    to_update: list[Source] = []
    for row in rows:
        total = row["total_articles"]
        if not total:
            continue
        corrob_rate = (row["corroborated_articles"] / total) * 100.0
        clustered_total = row["clustered_articles"]
        orig_rate = (
            (row["original_articles"] / clustered_total) * 100.0
            if clustered_total
            else 100.0
        )
        to_update.append(
            Source(
                id=row["id"],
                corroboration_rate=corrob_rate,
                articles_broken_first=row["broken_first"],
                original_reporting_rate=orig_rate,
            )
        )

    if to_update:
        Source.objects.bulk_update(
            to_update,
            ["corroboration_rate", "articles_broken_first", "original_reporting_rate"],
            batch_size=200,
        )

    logger.info("Trust graph computation complete for %d sources.", len(to_update))
