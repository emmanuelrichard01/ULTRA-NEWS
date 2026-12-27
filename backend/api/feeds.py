"""
Outbound RSS — edition, topic, and custom personal-intelligence watchlist feeds.

The sources page advertised /api/v1/feeds/{wire,developing,reporting}.xml. Each
edition feed mirrors an edition (see frontend/lib/editions.ts) so what a
subscriber receives matches what the site shows.

V4 extends this into a personal-intelligence alert layer with zero auth:
  - /api/v1/feeds/topic/<slug>.xml  — corroborated or all stories on one beat
  - /api/v1/feeds/watch.xml?q=...&min_sources=2&original_only=1
                                    — custom entity/keyword/corroboration feed
                                      drop-in for Feedly, NetNewsWire, Slack,
                                      Discord, Telegram, or n8n.

Every item states its corroboration level (and original-vs-wire-reprint split
when syndicated reprints are present), because that is the point of the product.
"""
from django.conf import settings
from django.contrib.postgres.search import SearchQuery
from django.contrib.syndication.views import Feed
from django.db.models import Q
from django.http import Http404
from django.utils.feedgenerator import Rss201rev2Feed

from core.models import Category, Source, Story

# Enough to be useful in a reader without shipping the archive on every poll.
FEED_ITEM_LIMIT = 50
MAX_WATCH_QUERY_LENGTH = 160


def _site_url() -> str:
    """
    Public origin for feed links.

    Deliberately SITE_URL, not NEXTJS_URL — the latter is the internal compose
    service name used for cache-purge webhooks, and building public feed items
    from it published links to http://frontend:3000.
    """
    return (getattr(settings, "SITE_URL", "") or "http://localhost:3000").rstrip("/")


def _corroboration_sentence(story: Story) -> str:
    n = story.independent_count
    orig = min(getattr(story, "original_reporting_count", n) or n, n)
    reprints = max(n - orig, 0)
    split = f" ({orig} original, {reprints} wire {'reprint' if reprints == 1 else 'reprints'})" if reprints else ""
    if n >= 3:
        return f"Corroborated by {n} independent outlets{split}."
    if n == 2:
        return f"Reported by 2 independent outlets{split}."
    return "Single source — not independently confirmed."


def _parse_min_sources(request, default: int = 1) -> int:
    raw = request.GET.get("min_sources") or request.GET.get("min_independent")
    if not raw:
        return default
    try:
        return max(1, min(20, int(raw)))
    except (TypeError, ValueError):
        return default


def _parse_bool_param(request, name: str) -> bool:
    return (request.GET.get(name) or "").strip().lower() in ("1", "true", "yes")


class BaseStoryFeed(Feed):
    """Shared rendering. Subclasses supply the queryset and the descriptions."""

    feed_type = Rss201rev2Feed
    language = "en"

    def link(self):
        return _site_url()

    def _base_queryset(self):
        return Story.objects.filter(
            articles__source__trust_tier=Source.TrustTier.AUTO_PUBLISH
        ).distinct()

    def item_title(self, item: Story) -> str:
        return item.title

    def item_description(self, item: Story) -> str:
        # Corroboration leads. A subscriber scanning titles in a reader should
        # not have to open the item to learn how well-supported it is.
        from core.services.scraper import is_interstitial_text

        parts = [_corroboration_sentence(item)]
        if item.summary and not is_interstitial_text(item.summary):
            parts.append(item.summary)
        return " ".join(parts)

    def item_link(self, item: Story) -> str:
        return f"{_site_url()}/story/{item.slug}"

    def item_guid(self, item: Story) -> str:
        # Stable across re-clustering so readers don't re-surface the same story.
        return f"ultra-news:story:{item.pk}"

    def item_guid_is_permalink(self, item: Story) -> bool:
        return False

    def item_pubdate(self, item: Story):
        return item.first_seen_at

    def item_updateddate(self, item: Story):
        return item.last_updated_at

    def item_categories(self, item: Story):
        return [c.slug for c in item.categories.all()]


class WireFeed(BaseStoryFeed):
    title = "Ultra News — The Wire"
    description = (
        "Every story as it lands, with the number of independent outlets "
        "standing behind it."
    )

    def items(self):
        return (
            self._base_queryset()
            .prefetch_related("categories")
            .order_by("-first_seen_at", "-id")[:FEED_ITEM_LIMIT]
        )


class DevelopingFeed(BaseStoryFeed):
    title = "Ultra News — Developing"
    description = (
        "Stories picking up independent coverage now: at least two outlets, "
        "newest first."
    )

    def items(self):
        return (
            self._base_queryset()
            .filter(independent_count__gte=2)
            .prefetch_related("categories")
            .order_by("-first_seen_at", "-id")[:FEED_ITEM_LIMIT]
        )


class RecordFeed(BaseStoryFeed):
    title = "Ultra News — The Record"
    description = (
        "Independently corroborated reporting: three or more outlets, ordered "
        "by weight of evidence."
    )

    def items(self):
        return (
            self._base_queryset()
            .filter(independent_count__gte=3)
            .prefetch_related("categories")
            .order_by("-independent_count", "-first_seen_at", "-id")[:FEED_ITEM_LIMIT]
        )


class TopicFeed(BaseStoryFeed):
    """Per-topic RSS feed (`/api/v1/feeds/topic/<slug>.xml`)."""

    def get_object(self, request, topic_slug: str):
        category = Category.objects.filter(slug__iexact=topic_slug).first()
        if category is None:
            raise Http404(f"Unknown topic '{topic_slug}'")
        return {
            "category": category,
            "min_sources": _parse_min_sources(request, default=1),
            "original_only": _parse_bool_param(request, "original_only"),
        }

    def title(self, obj) -> str:
        cat = obj["category"]
        suffix = f" ({obj['min_sources']}+ outlets)" if obj["min_sources"] > 1 else ""
        return f"Ultra News — {cat.name}{suffix}"

    def link(self, obj) -> str:
        return f"{_site_url()}/{obj['category'].slug}"

    def description(self, obj) -> str:
        cat = obj["category"]
        return (
            f"Corroborated {cat.name} stories from Ultra News "
            f"(minimum {obj['min_sources']} independent "
            f"{'original ' if obj['original_only'] else ''}outlets)."
        )

    def items(self, obj):
        qs = self._base_queryset().filter(
            categories=obj["category"],
            independent_count__gte=obj["min_sources"],
        )
        if obj["original_only"]:
            qs = qs.filter(original_reporting_count__gte=obj["min_sources"])
        return (
            qs.prefetch_related("categories")
            .order_by("-first_seen_at", "-id")[:FEED_ITEM_LIMIT]
        )


class WatchlistFeed(BaseStoryFeed):
    """
    Personal-intelligence watchlist feed (`/api/v1/feeds/watch.xml`).

    Query parameters:
      - `q`:             keyword / entity search query (e.g. `q=Federal+Reserve` or `q=Nigeria`)
      - `topic`:         optional topic slug (`tech`, `business`, `world`, ...)
      - `min_sources`:   minimum distinct independent outlets (default 2, range 1..20)
      - `original_only`: `1` to require `original_reporting_count >= min_sources`
    """

    def get_object(self, request):
        query = (request.GET.get("q") or "").strip()[:MAX_WATCH_QUERY_LENGTH]
        topic_slug = (request.GET.get("topic") or "").strip().lower()
        return {
            "query": query,
            "topic": topic_slug,
            "min_sources": _parse_min_sources(request, default=2),
            "original_only": _parse_bool_param(request, "original_only"),
        }

    def title(self, obj) -> str:
        parts = ["Ultra News Watchlist"]
        if obj["query"]:
            parts.append(f'"{obj["query"]}"')
        if obj["topic"]:
            parts.append(f"#{obj['topic']}")
        parts.append(f"{obj['min_sources']}+ outlets")
        return " — ".join(parts)

    def link(self, obj) -> str:
        return _site_url()

    def description(self, obj) -> str:
        bits = [f"minimum {obj['min_sources']} independent outlets"]
        if obj["original_only"]:
            bits.append("original reporting only (excluding wire reprints)")
        if obj["topic"]:
            bits.append(f"topic '{obj['topic']}'")
        if obj["query"]:
            bits.append(f"matching '{obj['query']}'")
        return "Custom Ultra News intelligence feed: " + ", ".join(bits) + "."

    def items(self, obj):
        qs = self._base_queryset().filter(independent_count__gte=obj["min_sources"])
        if obj["original_only"]:
            qs = qs.filter(original_reporting_count__gte=obj["min_sources"])
        if obj["topic"]:
            qs = qs.filter(categories__slug__iexact=obj["topic"])

        query = obj["query"]
        if query:
            # Match Postgres full-text search across clustered articles'
            # search_vector (indexed by GIN) plus story title/summary fallback
            # so newly ingested stories surface immediately in a watchlist.
            search_q = SearchQuery(query, config="english", search_type="websearch")
            qs = (
                qs.filter(
                    Q(articles__search_vector=search_q)
                    | Q(title__icontains=query)
                    | Q(summary__icontains=query)
                )
                .prefetch_related("categories")
                .order_by("-first_seen_at", "-id")
            )
        else:
            qs = qs.prefetch_related("categories").order_by("-first_seen_at", "-id")

        return qs[:FEED_ITEM_LIMIT]
