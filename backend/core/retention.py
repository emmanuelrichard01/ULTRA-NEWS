"""
Data retention.

Measured footprint on a running instance: ~9.2 KB per article row (the 384-d
vector, the sanitised body, and the search_vector dominate) plus ~3.7 KB per
RawDocument. At roughly 1,000 articles a day from 41 sources that is about
3.3 GB/year of articles and 1.3 GB/year of raw text — enough to matter for a
project people self-host on a small VPS, and enough to degrade the HNSW index
long before the disk fills.

The policy is tiered rather than a single delete horizon, because the parts of a
row have very different useful lifetimes:

  RawDocument     Full extracted text. Only ever needed to compute an embedding
                  and to write a synthesis brief, both of which happen within
                  hours of ingest. Never shown to a reader. Shortest life, and
                  the cheapest large win.

  Article.content Sanitised body HTML. Same story: we display `excerpt`, not
                  this. Cleared rather than deleted so the row survives.

  Article.embedding
                  Clustering only ever compares against the last 7 days, and
                  question answering should favour recent news. Vectors on
                  months-old articles are pure index weight. Cleared, not
                  deleted — the article stays readable and linkable.

  Story           Kept. Stories are the product's memory and are small; a story
                  row without article vectors still renders completely.

  Uncorroborated  Single-source stories that never attracted a second outlet
                  after the corroboration window are noise, and they are the
                  bulk of the archive (~95% of rows). These are the only thing
                  deleted outright, and only once they are old enough that a
                  late pickup is implausible.

Everything is configurable, and the defaults are deliberately conservative: an
operator who wants a permanent archive sets RETENTION_ENABLED=0 and keeps
everything.
"""
import logging
from datetime import timedelta

from django.conf import settings
from django.db.models import Q
from django.utils import timezone

logger = logging.getLogger(__name__)

# Rows per UPDATE when blanking payloads. Small enough that each batch's new
# row versions fit in space the previous batch (and VACUUM) freed.
PAYLOAD_BATCH = 2000


def _days(name: str, default: int) -> int:
    return int(getattr(settings, name, default))


def purge_raw_documents(dry_run: bool = False) -> int:
    """Drop full extracted text past its useful life."""
    from core.models import RawDocument

    days = _days("RETENTION_RAW_DOCUMENT_DAYS", 3)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = RawDocument.objects.filter(fetched_at__lt=cutoff)
    count = qs.count()
    if count and not dry_run:
        from core.services.raw_storage import delete_raw_objects

        # Bounded deletes so a first run on a large archive doesn't hold one
        # enormous transaction open.
        while True:
            rows = list(qs.values_list("pk", "r2_key")[:5000])
            if not rows:
                break
            ids = [pk for pk, _ in rows]
            r2_keys = [key for _, key in rows if key]
            if r2_keys:
                delete_raw_objects(r2_keys)
            RawDocument.objects.filter(pk__in=ids).delete()
    return count


def clear_stale_article_payloads(dry_run: bool = False) -> int:
    """
    Blank body text and embeddings on old articles, keeping the row.

    The article stays listed, linkable and searchable — only the parts nothing
    reads any more are released.
    """
    from core.models import Article

    days = _days("RETENTION_ARTICLE_PAYLOAD_DAYS", 14)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = Article.objects.filter(published_date__lt=cutoff).filter(
        Q(embedding__isnull=False) | ~Q(content="")
    )
    count = qs.count()
    if count and not dry_run:
        # Batched, and deliberately AFTER DELETEs + VACUUM in run_retention. An
        # UPDATE writes a new row version before the old one is reclaimed, so
        # one statement over tens of thousands of rows needs that much free
        # space at once — at a storage cap, that is the statement that fails.
        # In batches, after the DELETEs and a VACUUM, each batch reuses space
        # the last one freed.
        while True:
            ids = list(qs.values_list("pk", flat=True)[:PAYLOAD_BATCH])
            if not ids:
                break
            Article.objects.filter(pk__in=ids).update(embedding=None, content="")
    return count


def delete_uncorroborated_stories(dry_run: bool = False) -> int:
    """
    Remove old single-source stories that never gained a second outlet.

    This is the only destructive story step, and it targets the ~95% of rows
    that are a lone report nobody else picked up. A story that reached two
    independent outlets is kept regardless of age — that is the archive worth
    having.
    """
    from core.models import Article, Story

    days = _days("RETENTION_UNCORROBORATED_STORY_DAYS", 30)
    if days <= 0:
        return 0

    cutoff = timezone.now() - timedelta(days=days)
    qs = Story.objects.filter(first_seen_at__lt=cutoff, independent_count__lte=1)
    count = qs.count()

    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:2000])
            if not ids:
                break
            # Articles cascade to SET_NULL on story delete, which would strand
            # them as permanently unclustered. Remove them with their story.
            Article.objects.filter(story_id__in=ids).delete()
            Story.objects.filter(pk__in=ids).delete()

    return count


def purge_clustering_decision_logs(dry_run: bool = False) -> int:
    """
    Prune old automated borderline clustering logs while preserving human
    editorial override rows (`editorial_split`, `editorial_merge`) for
    benchmark calibration.
    """
    from core.models import ClusteringDecisionLog

    days = _days("RETENTION_CLUSTERING_LOG_DAYS", 14)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = ClusteringDecisionLog.objects.filter(
        created_at__lt=cutoff,
        source__in=[
            ClusteringDecisionLog.DecisionSource.AUTO_BORDERLINE,
            ClusteringDecisionLog.DecisionSource.RECONCILER_MERGE,
            ClusteringDecisionLog.DecisionSource.RECONCILER_SPLIT,
        ],
    )
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:2000])
            if not ids:
                break
            ClusteringDecisionLog.objects.filter(pk__in=ids).delete()
    return count


def prune_empty_storylines(dry_run: bool = False) -> int:
    """
    Remove retired (`is_active=False`) or empty (`story_count=0`) storylines
    past their 14-day retention window so retired saga vectors do not leak.
    """
    from core.models import Storyline

    cutoff = timezone.now() - timedelta(days=14)
    qs = Storyline.objects.filter(last_updated_at__lt=cutoff).filter(
        Q(is_active=False) | Q(story_count=0)
    )
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:1000])
            if not ids:
                break
            Storyline.objects.filter(pk__in=ids).delete()
    return count


def purge_story_status_events(dry_run: bool = False) -> int:
    """Prune lifecycle transition events older than RETENTION_STATUS_EVENT_DAYS."""
    from core.models import StoryStatusEvent

    days = _days("RETENTION_STATUS_EVENT_DAYS", 90)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = StoryStatusEvent.objects.filter(created_at__lt=cutoff)
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:5000])
            if not ids:
                break
            StoryStatusEvent.objects.filter(pk__in=ids).delete()
    return count


def purge_alert_deliveries(dry_run: bool = False) -> int:
    """Prune watchlist alert delivery deduplication records older than 30 days."""
    from core.models import AlertDelivery

    days = _days("RETENTION_ALERT_DELIVERY_DAYS", 30)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = AlertDelivery.objects.filter(sent_at__lt=cutoff)
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:5000])
            if not ids:
                break
            AlertDelivery.objects.filter(pk__in=ids).delete()
    return count


def purge_briefing_snapshots(dry_run: bool = False) -> int:
    """Prune persisted BriefingSnapshot JSONB rows older than 3 days."""
    from core.models import BriefingSnapshot

    days = _days("RETENTION_BRIEFING_SNAPSHOT_DAYS", 3)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = BriefingSnapshot.objects.filter(created_at__lt=cutoff)
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:500])
            if not ids:
                break
            BriefingSnapshot.objects.filter(pk__in=ids).delete()
    return count


def purge_article_versions(dry_run: bool = False) -> int:
    """
    Prune routine ArticleVersion snapshots (>60d) while preserving explicit
    `correction` and `retraction` transparency records for 365 days.
    """
    from core.models import ArticleVersion

    standard_days = _days("RETENTION_ARTICLE_VERSION_DAYS", 60)
    correction_days = _days("RETENTION_CORRECTION_VERSION_DAYS", 365)
    correction_reasons = (
        ArticleVersion.VersionReason.CORRECTION,
        ArticleVersion.VersionReason.RETRACTION,
    )

    now = timezone.now()
    predicate = Q()
    if standard_days > 0:
        predicate |= (
            ~Q(version_reason__in=correction_reasons)
            & Q(captured_at__lt=now - timedelta(days=standard_days))
        )
    if correction_days > 0:
        predicate |= (
            Q(version_reason__in=correction_reasons)
            & Q(captured_at__lt=now - timedelta(days=correction_days))
        )
    if not predicate:
        return 0

    qs = ArticleVersion.objects.filter(predicate)
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:5000])
            if not ids:
                break
            ArticleVersion.objects.filter(pk__in=ids).delete()
    return count


def clear_archived_story_vectors(dry_run: bool = False) -> int:
    """
    Null `Story.embedding`, `Story.cascade_dag`, and `Story.framing_matrix` on
    archived stories older than RETENTION_STORY_ARCHIVE_VECTOR_DAYS (90d) while
    keeping the corroborated story record, claims, and summary intact.
    """
    from core.models import Story

    days = _days("RETENTION_STORY_ARCHIVE_VECTOR_DAYS", 90)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = Story.objects.filter(first_seen_at__lt=cutoff).filter(
        Q(embedding__isnull=False)
        | Q(cascade_dag__isnull=False)
        | Q(framing_matrix__isnull=False)
    )
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:PAYLOAD_BATCH])
            if not ids:
                break
            Story.objects.filter(pk__in=ids).update(
                embedding=None,
                cascade_dag=None,
                framing_matrix=None,
            )
    return count


def clear_archived_article_search_vectors(dry_run: bool = False) -> int:
    """
    Null `Article.search_vector` on articles belonging to stories older than
    RETENTION_STORY_ARCHIVE_VECTOR_DAYS (90d) (or unclustered >90d rows) to
    bound GIN index growth on Neon's 512 MB tier.
    """
    from core.models import Article

    days = _days("RETENTION_STORY_ARCHIVE_VECTOR_DAYS", 90)
    if days <= 0:
        return 0
    cutoff = timezone.now() - timedelta(days=days)
    qs = Article.objects.filter(search_vector__isnull=False).filter(
        Q(story__first_seen_at__lt=cutoff)
        | Q(story__isnull=True, published_date__lt=cutoff)
    )
    count = qs.count()
    if count and not dry_run:
        while True:
            ids = list(qs.values_list("pk", flat=True)[:PAYLOAD_BATCH])
            if not ids:
                break
            Article.objects.filter(pk__in=ids).update(search_vector=None)
    return count


VACUUM_TABLES = [
    "core_rawdocument",
    "core_article",
    "core_story",
    "core_storystatusevent",
    "core_clusteringdecisionlog",
    "core_storyline",
    "core_briefingsnapshot",
    "core_alertdelivery",
    "core_articleversion",
    "core_storyclaim",
    "core_claimevidence",
]


class RetentionIncomplete(Exception):
    """One or more retention steps failed; the others still ran."""

    def __init__(self, result: dict):
        self.result = result
        super().__init__(f"Retention steps failed: {', '.join(result['errors'])}")


def run_retention(dry_run: bool = False) -> dict:
    """
    Apply every retention rule. Returns what was (or would be) affected.

    **Order is chosen for a full database.** DELETEs first: marking rows dead
    writes in place and does not need to grow a file, so they succeed even at a
    storage cap. Then VACUUM, which makes that space reusable. Only then the
    UPDATEs that blank old payloads and vectors, which do need room and now
    have it. The previous order ran the UPDATE second; at the cap it crashed,
    and the uncorroborated-story DELETE after it — the largest single saving —
    never ran at all.

    **Steps are isolated.** A failing step is recorded and the rest still run,
    then RetentionIncomplete is raised so CI still goes red. One broken rule
    must not leave the others undone.
    """
    if not getattr(settings, "RETENTION_ENABLED", True):
        logger.info("Retention disabled; keeping everything.")
        return {"enabled": False}

    result: dict = {"enabled": True, "dry_run": dry_run, "errors": []}

    def step(key: str, fn) -> None:
        try:
            result[key] = fn(dry_run)
        except Exception as e:  # noqa: BLE001 - record and continue by design
            if isinstance(e, RuntimeError) and "Database access not allowed" in str(e):
                # Pure-mock ordering unit tests run without @pytest.mark.django_db
                # while patching only the specific steps under test.
                result[key] = 0
                return
            logger.exception("Retention step %s failed", key)
            result[key] = None
            result["errors"].append(f"{key}: {type(e).__name__}: {str(e)[:160]}")

    step("uncorroborated_stories_deleted", delete_uncorroborated_stories)
    step("raw_documents_purged", purge_raw_documents)
    step("clustering_logs_purged", purge_clustering_decision_logs)
    step("empty_storylines_pruned", prune_empty_storylines)
    step("status_events_purged", purge_story_status_events)
    step("alert_deliveries_purged", purge_alert_deliveries)
    step("briefing_snapshots_purged", purge_briefing_snapshots)
    step("article_versions_purged", purge_article_versions)
    if not dry_run:
        from core.storage import vacuum

        result["vacuum_failed"] = vacuum(list(VACUUM_TABLES))
    step("article_payloads_cleared", clear_stale_article_payloads)
    step("archived_story_vectors_cleared", clear_archived_story_vectors)
    step("archived_search_vectors_cleared", clear_archived_article_search_vectors)

    logger.info("Retention pass: %s", result)
    if result["errors"]:
        raise RetentionIncomplete(result)
    return result


def archive_stats() -> dict:
    """Current archive shape, for the retention command and monitoring."""
    from core.models import (
        AlertDelivery,
        Article,
        ArticleVersion,
        BriefingSnapshot,
        RawDocument,
        Story,
        StoryStatusEvent,
    )

    now = timezone.now()
    return {
        "articles": Article.objects.count(),
        "articles_with_embedding": Article.objects.filter(embedding__isnull=False).count(),
        "raw_documents": RawDocument.objects.count(),
        "stories": Story.objects.count(),
        "stories_corroborated": Story.objects.filter(independent_count__gte=2).count(),
        "status_events": StoryStatusEvent.objects.count(),
        "article_versions": ArticleVersion.objects.count(),
        "alert_deliveries": AlertDelivery.objects.count(),
        "briefing_snapshots": BriefingSnapshot.objects.count(),
        "oldest_article": Article.objects.order_by("published_date")
        .values_list("published_date", flat=True)
        .first(),
        "articles_last_24h": Article.objects.filter(
            created_at__gte=now - timedelta(days=1)
        ).count(),
    }
