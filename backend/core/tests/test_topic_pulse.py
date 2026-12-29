"""The per-topic pulse behind topic pages."""
from datetime import timedelta
from unittest.mock import MagicMock, patch

import pytest
from django.core.cache import cache
from django.utils import timezone

from core.models import Article, Category, Source, Story
from core.services.topic_pulse import (
    CACHE_KEY,
    _format_active_regions,
    topic_pulse,
)


@pytest.fixture(autouse=True)
def clear_cache():
    cache.clear()
    yield
    cache.clear()


def _story(slug, topics, outlets=1, hours_ago=2, original=None):
    story = Story.objects.create(
        title=f"Story {slug}",
        slug=slug,
        summary="",
        first_seen_at=timezone.now() - timedelta(hours=hours_ago),
        independent_count=outlets,
        source_count=outlets,
        original_reporting_count=outlets if original is None else original,
    )
    cats = [Category.objects.get_or_create(slug=t, defaults={"name": t.title()})[0] for t in topics]
    story.categories.set(cats)
    return story


def _attach_article(story, source, suffix):
    return Article.objects.create(
        title=f"Article {story.slug}-{suffix}",
        source=source,
        url=f"https://{source.publisher_domain or 'example.com'}/{story.slug}/{suffix}",
        published_date=story.first_seen_at,
        story=story,
    )


@pytest.mark.django_db
def test_today_confirmed_and_leading():
    _story("a", ["climate"], outlets=4)
    _story("b", ["climate"], outlets=1)
    _story("c", ["climate"], outlets=2, hours_ago=30)  # yesterday: not today

    pulse = topic_pulse()["topics"]["climate"]
    assert pulse["today"] == 2
    assert pulse["confirmed_today"] == 1
    assert pulse["corroborated_today"] == 1
    assert pulse["leading"]["slug"] == "a"
    assert len(pulse["days"]) == 7
    assert sum(pulse["days"]) == 3


@pytest.mark.django_db
def test_corroborated_today_requires_three_independent_outlets():
    _story("s1", ["tech"], outlets=1)
    _story("s2", ["tech"], outlets=2)
    _story("s3", ["tech"], outlets=3)
    _story("s4", ["tech"], outlets=5)
    _story("s5", ["tech"], outlets=4, hours_ago=36)  # outside 24h

    pulse = topic_pulse()["topics"]["tech"]
    assert pulse["today"] == 4
    assert pulse["confirmed_today"] == 3
    assert pulse["corroborated_today"] == 2


@pytest.mark.django_db
def test_change_against_the_beats_own_norm():
    for i in range(6):
        _story(f"old{i}", ["sports"], hours_ago=30 + 24 * i)  # one a day
    for i in range(2):
        _story(f"new{i}", ["sports"])
    pulse = topic_pulse()["topics"]["sports"]
    assert pulse["daily_average"] == 1.0
    assert pulse["change"] == 1.0  # twice its usual


@pytest.mark.django_db
def test_related_beats_come_from_shared_stories():
    _story("x", ["climate", "business"])
    _story("y", ["climate", "business"])
    _story("z", ["climate", "world"])
    assert topic_pulse()["topics"]["climate"]["related"][0] == "business"


@pytest.mark.django_db
def test_original_ratio_top_publishers_and_active_regions():
    bbc_news = Source.objects.create(
        name="BBC News",
        url="https://feeds.bbci.co.uk/news/rss.xml",
        publisher_domain="bbci.co.uk",
        region="europe",
    )
    bbc_world = Source.objects.create(
        name="BBC World",
        url="https://feeds.bbci.co.uk/news/world/rss.xml",
        publisher_domain="bbci.co.uk",
        region="europe",
    )
    ap = Source.objects.create(
        name="AP News",
        url="https://feedx.net/rss/ap.xml",
        publisher_domain="apnews.com",
        region="global",
    )
    straitstimes = Source.objects.create(
        name="The Straits Times",
        url="https://www.straitstimes.com/news/world/rss.xml",
        publisher_domain="straitstimes.com",
        region="asia",
    )

    s1 = _story("b1", ["business"], outlets=4, original=3)
    s2 = _story("b2", ["business"], outlets=2, original=1, hours_ago=48)
    # Multi-feed publisher (BBC News + BBC World) on s1 should count once for s1.
    _attach_article(s1, bbc_news, "1")
    _attach_article(s1, bbc_world, "2")
    _attach_article(s2, bbc_news, "3")
    _attach_article(s1, ap, "4")
    _attach_article(s1, straitstimes, "5")

    pulse = topic_pulse()["topics"]["business"]
    # (3 + 1) / (4 + 2) = 4 / 6 = 0.667
    assert pulse["original_ratio"] == 0.667
    assert pulse["top_publishers"][0] == {"name": "BBC News", "domain": "bbci.co.uk", "count": 2}
    assert {p["domain"] for p in pulse["top_publishers"]} == {
        "bbci.co.uk", "apnews.com", "straitstimes.com",
    }
    # "global" is excluded when specific regions are present.
    assert pulse["active_regions"] == ["asia", "europe"]


@pytest.mark.django_db
def test_global_region_kept_when_only_region():
    who = Source.objects.create(
        name="WHO News",
        url="https://www.who.int/rss-feeds/news-english.xml",
        publisher_domain="who.int",
        region="global",
    )
    story = _story("h1", ["health"], outlets=1, original=1)
    _attach_article(story, who, "1")

    pulse = topic_pulse()["topics"]["health"]
    assert pulse["active_regions"] == ["global"]
    assert pulse["original_ratio"] == 1.0


@pytest.mark.django_db
def test_empty_beat_has_no_change_figure():
    pulse = topic_pulse()["topics"]["health"]
    assert pulse["today"] == 0
    assert pulse["corroborated_today"] == 0
    assert pulse["change"] is None
    assert pulse["leading"] is None
    assert pulse["original_ratio"] is None
    assert pulse["top_publishers"] == []
    assert pulse["active_regions"] == []


# ---------------------------------------------------------------------------
# Fast DB-free unit tests (run in every environment, including without Postgres)
# ---------------------------------------------------------------------------


def test_cache_key_is_bumped_to_v2():
    assert CACHE_KEY == "topic_pulse:v2"


def test_format_active_regions_rules():
    assert _format_active_regions(set()) == []
    assert _format_active_regions({"", "   "}) == []
    assert _format_active_regions({"global"}) == ["global"]
    assert _format_active_regions({"global", "europe", "americas", "asia"}) == [
        "americas", "asia", "europe",
    ]
    assert _format_active_regions({" Europe ", "AFRICA"}) == ["africa", "europe"]


def test_topic_pulse_assembles_new_telemetry_fields_without_db():
    """Verify aggregation, clamping, top-5 publisher truncation, regions, and v2 caching."""
    now = timezone.now()
    today_date = now.date()

    daily_qs = MagicMock()
    daily_qs.annotate.return_value.values.return_value.annotate.return_value = [
        {"categories__slug": "tech", "day": today_date, "n": 3},
    ]

    recent_qs = MagicMock()
    recent_qs.values.return_value.annotate.return_value = [
        {"categories__slug": "tech", "n": 3, "confirmed": 2, "corroborated": 1},
    ]

    prior_qs = MagicMock()
    prior_qs.values.return_value.annotate.return_value = [
        {"categories__slug": "tech", "n": 6},
    ]

    originality_qs = MagicMock()
    originality_qs.values.return_value.annotate.return_value = [
        {"categories__slug": "tech", "orig": 7, "indep": 10},
        {"categories__slug": "science", "orig": 5, "indep": 4},  # clamped to 1.0
        {"categories__slug": "culture", "orig": 0, "indep": 0},  # zero denom -> None
    ]

    leading_qs = MagicMock()
    leading_qs.order_by.return_value.values.return_value.__getitem__.return_value = [
        {"categories__slug": "tech", "slug": "top-tech", "title": "Top Tech", "independent_count": 4},
    ]

    cooccur_qs = MagicMock()
    cooccur_qs.values_list.return_value = [
        (1, "tech"),
        (1, "business"),
    ]

    pub_qs = MagicMock()
    pub_qs.exclude.return_value.values.return_value.annotate.return_value = [
        {"story__categories__slug": "tech", "source__publisher_domain": f"pub{i}.com", "name": f"Pub {i}", "n": i}
        for i in range(1, 8)
    ]

    region_qs = MagicMock()
    region_qs.exclude.return_value.order_by.return_value.values_list.return_value.distinct.return_value = [
        ("tech", "global"),
        ("tech", "europe"),
        ("tech", "americas"),
        ("science", "global"),
    ]

    story_filters = iter([daily_qs, recent_qs, prior_qs, originality_qs, leading_qs, cooccur_qs])
    article_filters = iter([pub_qs, region_qs])

    with (
        patch("core.services.topic_pulse.Story.objects.filter", side_effect=lambda *a, **kw: next(story_filters)),
        patch("core.services.topic_pulse.Article.objects.filter", side_effect=lambda *a, **kw: next(article_filters)),
    ):
        payload = topic_pulse()

    tech = payload["topics"]["tech"]
    assert tech["today"] == 3
    assert tech["confirmed_today"] == 2
    assert tech["corroborated_today"] == 1
    assert tech["daily_average"] == 1.0
    assert tech["change"] == 2.0
    assert tech["leading"] == {"slug": "top-tech", "title": "Top Tech", "independent_count": 4}
    assert tech["related"] == ["business"]
    assert tech["original_ratio"] == 0.7
    assert len(tech["top_publishers"]) == 5
    assert [p["count"] for p in tech["top_publishers"]] == [7, 6, 5, 4, 3]
    assert tech["top_publishers"][0] == {"name": "Pub 7", "domain": "pub7.com", "count": 7}
    assert tech["active_regions"] == ["americas", "europe"]

    science = payload["topics"]["science"]
    assert science["original_ratio"] == 1.0
    assert science["active_regions"] == ["global"]

    culture = payload["topics"]["culture"]
    assert culture["original_ratio"] is None
    assert culture["corroborated_today"] == 0
    assert culture["top_publishers"] == []
    assert culture["active_regions"] == []

    # Cached under topic_pulse:v2
    assert cache.get(CACHE_KEY) == payload

