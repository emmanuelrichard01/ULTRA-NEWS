"""
Regression guards for the silent production failures found in the Dec 2026 audit:

  1. `run_pipeline._synthesize()` sliced the top `limit * 4` stories across the
     entire archive by `-independent_count` before checking eligibility, so once
     16 old mega-stories were COMPLETED every new story was permanently starved
     (`0 briefs written` across consecutive production runs).
  2. `Briefing` warmed on a `locmem` GitHub Actions runner lived only in runner
     RAM and vanished when the job exited — Koyeb's API never saw it.
  3. `answer_cache.invalidate_all()` bumped a `locmem` counter on the runner, so
     the API host never invalidated its feed or semantic answer caches.
  4. `compute_trust_graph()` was only wired to Celery Beat and never ran on the
     worker-less deployment.
  5. `source_registry` had 0 primary sources, mislabelled France 24 as AFP, and
     repeatedly hammered paywalled/403 domains on deep-fetch.
"""
from datetime import timedelta
from unittest.mock import MagicMock, patch

import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.utils import timezone

from core.management.commands.run_pipeline import Command as PipelineCommand
from core.models import Article, BriefingSnapshot, CorpusState, Source, Story
from core.services import answer_cache
from core.services.briefing import build_briefing
from core.services.llm import LLMResponse
from core.services.scraper import RSSScraper, ScraperService
from core.source_registry import REGION_LABELS, SOURCES


@pytest.fixture(autouse=True)
def clean_caches():
    cache.clear()
    yield
    cache.clear()


@pytest.mark.django_db
def test_synthesize_not_starved_by_completed_archive_mega_stories():
    """
    25 already-synthesized mega-stories with higher independent_count must NEVER
    starve a newly developing 2-outlet story from receiving its brief.
    """
    now = timezone.now()
    src1 = Source.objects.create(name="Wire 1", url="https://wire1.example/rss", trust_tier=Source.TrustTier.AUTO_PUBLISH)
    src2 = Source.objects.create(name="Wire 2", url="https://wire2.example/rss", trust_tier=Source.TrustTier.AUTO_PUBLISH)

    for i in range(25):
        Story.objects.create(
            title=f"Old Mega Story {i}",
            slug=f"old-mega-{i}",
            first_seen_at=now - timedelta(days=2),
            source_count=12,
            independent_count=12,
            status=Story.Status.CORROBORATED,
            synthesis_status=Story.SynthesisStatus.COMPLETED,
            synthesis_independent_count=12,
            synthesized_at=now - timedelta(hours=3),
        )

    fresh = Story.objects.create(
        title="Brand New Confirmed Story",
        slug="brand-new-confirmed",
        first_seen_at=now - timedelta(minutes=20),
        source_count=2,
        independent_count=2,
        status=Story.Status.DEVELOPING,
        synthesis_status=Story.SynthesisStatus.IDLE,
    )
    Article.objects.create(source=src1, story=fresh, title="Fresh A", url="https://wire1.example/f1", published_date=now)
    Article.objects.create(source=src2, story=fresh, title="Fresh B", url="https://wire2.example/f2", published_date=now)

    cmd = PipelineCommand()
    written = cmd._synthesize(limit=4)

    fresh.refresh_from_db()
    assert written == 1
    assert fresh.synthesis_status == Story.SynthesisStatus.COMPLETED
    assert fresh.ai_summary is not None


@pytest.mark.django_db
def test_briefing_persists_across_locmem_process_boundary():
    """
    Warming the Briefing on one process and clearing `cache` (simulating a
    separate API host under `CACHE_BACKEND=locmem`) must reuse the Postgres
    BriefingSnapshot without making a second LLM call.
    """
    now = timezone.now()
    for i in range(3):
        story = Story.objects.create(
            title=f"Confirmed {i}", slug=f"cross-proc-{i}", summary=f"Summary {i}",
            first_seen_at=now - timedelta(hours=1), independent_count=3, source_count=3,
        )
        for j in range(3):
            src, _ = Source.objects.get_or_create(
                url=f"https://outlet-{j}.example/rss",
                defaults={"name": f"Outlet {j}", "trust_tier": Source.TrustTier.AUTO_PUBLISH},
            )
            Article.objects.create(
                source=src, story=story, title=f"Headline {i}-{j}",
                url=f"https://outlet-{j}.example/{i}", published_date=now,
            )

    provider = MagicMock()
    provider.generate.return_value = LLMResponse(
        text='{"overview": "Persisted across processes [1].", "lines": []}',
        model="stub-model",
    )

    first = build_briefing(provider=provider)
    assert first["synthesis_type"] == "llm"
    assert BriefingSnapshot.objects.count() == 1

    # Simulate a completely different process with an empty locmem cache.
    cache.clear()
    second = build_briefing(provider=provider)

    assert second["overview"] == "Persisted across processes [1]."
    assert provider.generate.call_count == 1


@pytest.mark.django_db
def test_corpus_generation_survives_locmem_process_boundary():
    """
    A generation bump written by the pipeline runner must be visible to an API
    host whose own locmem cache is empty or expired.
    """
    initial = answer_cache.current_generation()
    answer_cache.invalidate_all()
    bumped = answer_cache.current_generation()
    assert bumped == initial + 1

    # Simulate a separate process reading with a cold locmem cache.
    cache.clear()
    assert answer_cache.current_generation() == bumped
    assert CorpusState.objects.get(key="corpus").generation == bumped


@pytest.mark.django_db
def test_compute_trust_command_updates_source_metrics():
    now = timezone.now()
    src_first = Source.objects.create(name="Breaker", url="https://breaker.example/rss", trust_tier=Source.TrustTier.AUTO_PUBLISH)
    src_follow = Source.objects.create(name="Follower", url="https://follower.example/rss", trust_tier=Source.TrustTier.AUTO_PUBLISH)

    story = Story.objects.create(
        title="Major Story", slug="major-trust-story",
        first_seen_at=now, source_count=3, independent_count=3,
        status=Story.Status.CORROBORATED,
    )
    Article.objects.create(
        source=src_first, story=story, title="First", url="https://breaker.example/1",
        published_date=now, is_primary_source=True,
    )
    Article.objects.create(
        source=src_follow, story=story, title="Second", url="https://follower.example/1",
        published_date=now + timedelta(minutes=10), is_primary_source=False,
    )

    call_command("compute_trust")

    src_first.refresh_from_db()
    src_follow.refresh_from_db()
    assert src_first.articles_broken_first == 1
    assert src_first.corroboration_rate == 100.0
    assert src_follow.articles_broken_first == 0
    assert src_follow.corroboration_rate == 100.0


@pytest.mark.django_db
def test_skip_deep_fetch_avoids_enriching_paywalled_sources():
    src = Source.objects.create(
        name="Paywalled Paper",
        url="https://paywalled.example/rss",
        skip_deep_fetch=True,
    )
    entries = [{
        "title": "Paywalled Story",
        "url": "https://paywalled.example/story-1",
        "summary": "Short RSS description from publisher feed.",
        "content": "Short RSS description from publisher feed.",
        "published_date": timezone.now(),
        "image_url": None,
        "video_url": None,
        "feed_tags": [],
        "deep_fetch_success": False,
    }]

    with patch.object(RSSScraper, "_parse_feed", return_value=(entries, "", "")), \
         patch.object(RSSScraper, "_enrich_all") as enrich:
        res = ScraperService().scrape_source(src)

    assert not enrich.called
    assert len(res.articles) == 1
    assert res.articles[0]["title"] == "Paywalled Story"


def test_source_registry_integrity_and_primary_sources():
    names = {s["name"] for s in SOURCES}
    assert "AFP (France)" not in names, "France 24 must not be misattributed as AFP"
    assert "France 24" in names

    primaries = [s for s in SOURCES if s.get("source_type") == "primary"]
    assert len(primaries) >= 5, "Registry must include real official primary sources"

    for s in SOURCES:
        assert s["region"] in REGION_LABELS, f"Unmapped region {s['region']} for {s['name']}"


def test_interstitial_detection_and_video_blocker_stripping():
    from core.services.scraper import generate_excerpt, is_interstitial_text

    # Exact Le Monde DataDome interstitial observed in production.
    lemonde_wall = (
        "JavaScript is disabled in your browser. Please enable JavaScript to proceed. "
        "A required part of this site couldn't load."
    )
    assert is_interstitial_text(lemonde_wall) is True
    assert is_interstitial_text("Thousands of protesters gathered in Tel Aviv on Saturday.") is False

    # France 24 video-player blocker stripped while retaining actual reporting.
    france24_text = (
        "One of your browser extensions seems to be blocking the video player from loading. "
        "To watch this content, you may need to disable it on this site. "
        "Israelis rallied in Tel Aviv on Saturday over the new coalition."
    )
    excerpt = generate_excerpt(france24_text)
    assert "browser extensions" not in excerpt.lower()
    assert "Israelis rallied in Tel Aviv" in excerpt


@pytest.mark.django_db
def test_sync_registry_if_changed_runs_once_and_preserves_circuit_breaker():
    from core.seeding import sync_registry_if_changed

    # First sync seeds the full registry.
    first = sync_registry_if_changed()
    assert first is not None
    assert first["status"] == "completed"

    # Simulate a circuit-broken source and a user-imported OPML feed.
    first_source = Source.objects.filter(is_active=True).first()
    first_source.is_active = False
    first_source.save(update_fields=["is_active"])
    custom = Source.objects.create(
        name="My Custom OPML Feed",
        url="https://custom.example.org/rss.xml",
        is_active=True,
    )

    # Subsequent call sees the same registry fingerprint and is a no-op.
    assert sync_registry_if_changed() is None
    first_source.refresh_from_db()
    custom.refresh_from_db()
    assert first_source.is_active is False
    assert custom.is_active is True

