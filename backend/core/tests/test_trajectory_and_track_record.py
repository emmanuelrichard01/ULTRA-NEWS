"""
Tests for Living Corroboration Trajectory (`core.lifecycle`), Rolling Public
Track Record (`core.services.track_record`), `backfill_trajectory` command, and
`core.trust` origin-attribution guards.
"""
from __future__ import annotations

from datetime import timedelta
from io import StringIO

import pytest
from django.core.cache import cache
from django.core.management import call_command
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from core.lifecycle import (
    backfill_story_trajectories,
    get_story_trajectory,
    record_story_transition,
)
from core.models import (
    Article,
    ArticleVersion,
    RawDocument,
    Source,
    Story,
    StoryClaim,
    StoryStatusEvent,
)
from core.services import answer_cache
from core.services.track_record import (
    EMPIRICAL_BAYES_TAU,
    compute_empirical_bayes_rate,
    compute_quantiles,
    compute_wilson_ci,
    get_publisher_track_record,
    get_wire_track_record,
)
from core.trust import compute_trust_graph


@pytest.fixture(autouse=True)
def _clear_cache(settings):
    settings.CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "ultranews-trajectory-track-test",
        }
    }
    cache.clear()
    yield
    cache.clear()


def _assert_zero_toast_or_vector_columns(queries: list[dict[str, str]]) -> None:
    """
    Verify no SELECT query loads Article.content, RawDocument.raw_content,
    Article/Story.embedding, or Article.search_vector (Neon egress guard).
    """
    forbidden_tokens = (
        '."content"',
        ".`content`",
        "raw_content",
        '."embedding"',
        ".`embedding`",
        "search_vector",
    )
    for q in queries:
        sql = q["sql"]
        if not sql.lstrip().upper().startswith("SELECT"):
            continue
        for token in forbidden_tokens:
            assert token not in sql, f"Forbidden heavy column {token!r} selected in SQL: {sql}"


@pytest.mark.django_db
def test_record_story_transition_idempotency_and_repeatable_events():
    now = timezone.now()
    reuters = Source.objects.create(
        name="Reuters",
        url="https://feeds.reuters.com/world.xml",
        publisher_domain="reuters.com",
    )
    bbc = Source.objects.create(
        name="BBC News",
        url="https://feeds.bbci.co.uk/news/rss.xml",
        publisher_domain="bbci.co.uk",
    )
    ecb = Source.objects.create(
        name="European Central Bank",
        url="https://www.ecb.europa.eu/rss/press.html",
        publisher_domain="ecb.europa.eu",
        source_type=Source.SourceType.PRIMARY,
        source_role=Source.SourceRole.PRIMARY_INSTITUTION,
    )

    story = Story.objects.create(
        title="ECB holds benchmark rates steady",
        slug="ecb-holds-rates",
        first_seen_at=now - timedelta(hours=2),
        status=Story.Status.DEVELOPING,
        independent_count=2,
        original_reporting_count=2,
        belief=0.64,
        conflict_k=0.05,
    )
    art1 = Article.objects.create(
        source=reuters,
        story=story,
        title="ECB holds rates steady in Frankfurt",
        url="https://www.reuters.com/markets/ecb-1",
        published_date=now - timedelta(hours=2),
    )
    art2 = Article.objects.create(
        source=bbc,
        story=story,
        title="European Central Bank keeps interest rates unchanged",
        url="https://www.bbc.co.uk/news/business-1",
        published_date=now - timedelta(minutes=95),
    )
    art_primary = Article.objects.create(
        source=ecb,
        story=story,
        title="Monetary policy decisions — official Governing Council communique",
        url="https://www.ecb.europa.eu/press/pr/date/2026/html/pr1.en.html",
        published_date=now - timedelta(minutes=80),
    )

    # Milestone types deduplicate identical (story_id, event_type, to_status).
    ev_created = record_story_transition(
        story,
        "created",
        to_status="wire",
        trigger_article=art1,
        created_at=art1.published_date,
    )
    assert ev_created is not None
    assert ev_created.trigger_domain == "reuters.com"
    assert ev_created.trigger_outlet == "Reuters"
    assert ev_created.created_at == art1.published_date

    dup_created = record_story_transition(
        story,
        "created",
        to_status="wire",
        trigger_article=art1,
    )
    assert dup_created is None

    ev_dev = record_story_transition(
        story,
        "developing",
        from_status="wire",
        to_status="developing",
        trigger_article=art2,
        created_at=art2.published_date,
    )
    assert ev_dev is not None
    assert ev_dev.independent_count == 2
    assert ev_dev.original_reporting_count == 2
    assert ev_dev.belief == pytest.approx(0.64)
    assert ev_dev.conflict_k == pytest.approx(0.05)
    assert (
        record_story_transition(
            story,
            "developing",
            from_status="wire",
            to_status="developing",
            trigger_article=art2,
        )
        is None
    )

    ev_prim = record_story_transition(
        story,
        "primary_added",
        from_status="developing",
        to_status="developing",
        trigger_article=art_primary,
    )
    assert ev_prim is not None
    assert (
        record_story_transition(
            story,
            "primary_added",
            from_status="developing",
            to_status="developing",
            trigger_article=art_primary,
        )
        is None
    )

    # Repeatable events (`correction`, `merged`, `split`) allow multiple records.
    corr1 = record_story_transition(
        story,
        "correction",
        to_status="developing",
        trigger_article=art1,
        note="Updated deposit facility figure",
    )
    corr2 = record_story_transition(
        story,
        "correction",
        to_status="developing",
        trigger_article=art2,
        note="Clarified press conference quote",
    )
    m1 = record_story_transition(story, "merged", to_status="developing", note="Merged cluster A")
    m2 = record_story_transition(story, "merged", to_status="developing", note="Merged cluster B")
    sp1 = record_story_transition(story, "split", to_status="developing", note="Split tangent")
    assert all(x is not None for x in (corr1, corr2, m1, m2, sp1))

    # Guard rails: None/unsaved story or unknown event_type returns None cleanly.
    assert record_story_transition(None, "created") is None
    assert record_story_transition(Story(title="Unsaved", slug="unsaved"), "created") is None
    assert record_story_transition(story, "not_a_valid_event") is None

    assert StoryStatusEvent.objects.filter(story=story).count() == 8


@pytest.mark.django_db
def test_get_story_trajectory_synthesizes_created_and_ignores_reprints_for_latency():
    t0 = timezone.now() - timedelta(hours=3)
    ap = Source.objects.create(
        name="AP News",
        url="https://feed.quanwenrss.com/feed/apnews-latest.xml",
        publisher_domain="apnews.com",
    )
    mirror = Source.objects.create(
        name="Daily Mirror Reprint",
        url="https://mirror-example.com/rss",
        publisher_domain="mirror-example.com",
    )
    guardian = Source.objects.create(
        name="The Guardian",
        url="https://www.theguardian.com/world/rss",
        publisher_domain="theguardian.com",
    )
    aljazeera = Source.objects.create(
        name="Al Jazeera",
        url="https://www.aljazeera.com/xml/rss/all.xml",
        publisher_domain="aljazeera.com",
    )

    # Legacy story with ZERO persisted StoryStatusEvent rows.
    story = Story.objects.create(
        title="Port treaty signed in Mombasa",
        slug="port-treaty-mombasa",
        first_seen_at=t0,
        status=Story.Status.CORROBORATED,
        independent_count=4,
        original_reporting_count=3,
    )
    Article.objects.create(
        source=ap,
        story=story,
        title="Port treaty signed in Mombasa",
        url="https://apnews.com/article/mombasa-1",
        content="LARGE TOAST HTML PAYLOAD " * 200,
        published_date=t0,
    )
    # Syndicated wire copy at +5m MUST NOT count as 2nd independent confirmation!
    Article.objects.create(
        source=mirror,
        story=story,
        title="Port treaty signed in Mombasa (AP)",
        url="https://mirror-example.com/mombasa-ap",
        published_date=t0 + timedelta(minutes=5),
        is_syndicated=True,
        wire_credit="AP",
    )
    # True 2nd independent original desk at +24m.
    Article.objects.create(
        source=guardian,
        story=story,
        title="East African leaders sign Mombasa port treaty",
        url="https://www.theguardian.com/world/mombasa",
        published_date=t0 + timedelta(minutes=24),
        is_syndicated=False,
    )
    # True 3rd independent original desk at +66m.
    Article.objects.create(
        source=aljazeera,
        story=story,
        title="Mombasa maritime corridor pact ratified",
        url="https://www.aljazeera.com/news/mombasa-pact",
        published_date=t0 + timedelta(minutes=66),
        is_syndicated=False,
    )

    with CaptureQueriesContext(connection) as ctx:
        traj = get_story_trajectory(story)
    _assert_zero_toast_or_vector_columns(ctx.captured_queries)

    assert traj["story_slug"] == "port-treaty-mombasa"
    assert traj["current_status"] == "corroborated"
    assert traj["time_to_confirm_minutes"] == pytest.approx(24.0)
    assert traj["time_to_corroborate_minutes"] == pytest.approx(66.0)
    assert traj["has_primary_source"] is False
    assert traj["has_dispute"] is False
    assert traj["has_correction"] is False
    assert len(traj["events"]) == 1
    assert traj["events"][0]["id"] == 0
    assert traj["events"][0]["event_type"] == "created"
    assert traj["events"][0]["trigger_domain"] == "apnews.com"
    assert traj["events"][0]["trigger_outlet"] == "AP News"


@pytest.mark.django_db
def test_backfill_story_trajectories_and_command_idempotency():
    t0 = timezone.now() - timedelta(days=2)
    ft = Source.objects.create(
        name="Financial Times",
        url="https://www.ft.com/rss/home",
        publisher_domain="ft.com",
    )
    bbc = Source.objects.create(
        name="BBC News",
        url="https://feeds.bbci.co.uk/news/rss.xml",
        publisher_domain="bbci.co.uk",
    )
    un = Source.objects.create(
        name="United Nations",
        url="https://news.un.org/feed/subscribe/en/news/all/rss.xml",
        publisher_domain="un.org",
        source_type=Source.SourceType.PRIMARY,
        source_role=Source.SourceRole.PRIMARY_INSTITUTION,
    )

    story = Story.objects.create(
        title="UN emergency climate finance resolution",
        slug="un-climate-finance-resolution",
        first_seen_at=t0,
        status=Story.Status.CORROBORATED,
        independent_count=3,
        original_reporting_count=3,
        belief=0.78,
        conflict_k=0.31,
    )
    a1 = Article.objects.create(
        source=ft,
        story=story,
        title="Draft UN climate finance pact circulates",
        url="https://www.ft.com/content/climate-1",
        content="Full body text never loaded by backfill",
        published_date=t0,
    )
    RawDocument.objects.create(
        source=ft,
        article=a1,
        url=a1.url,
        raw_content="Raw HTML document body never loaded by backfill",
    )
    a2 = Article.objects.create(
        source=bbc,
        story=story,
        title="Envoys debate UN climate fund figures",
        url="https://www.bbc.co.uk/news/science-environment-1",
        published_date=t0 + timedelta(minutes=30),
    )
    Article.objects.create(
        source=un,
        story=story,
        title="General Assembly adopts climate finance resolution",
        url="https://news.un.org/en/story/2026/12/1",
        published_date=t0 + timedelta(minutes=75),
    )

    StoryClaim.objects.create(
        story=story,
        claim_hash="c1a2b3",
        claim_text="Pledged disbursement totals $45B vs $30B",
        status=StoryClaim.LegacyStatus.DEVELOPING,
        expanded_status=StoryClaim.ExpandedStatus.DISPUTED,
        conflict_k=0.34,
    )
    ArticleVersion.objects.create(
        article=a2,
        version_number=2,
        title="Envoys debate UN climate fund figures (Corrected)",
        version_reason=ArticleVersion.VersionReason.CORRECTION,
        correction_note="Corrected annual disbursement tranche from $40B to $30B.",
        source_updated_at=t0 + timedelta(minutes=90),
    )

    with CaptureQueriesContext(connection) as ctx:
        summary1 = backfill_story_trajectories(days=7, max_stories=100)
    _assert_zero_toast_or_vector_columns(ctx.captured_queries)

    assert summary1["stories_scanned"] == 1
    assert summary1["stories_updated"] == 1
    # Expected milestones: created, developing, corroborated, primary_added, dispute_detected, correction
    assert summary1["events_created"] == 6

    persisted = list(StoryStatusEvent.objects.filter(story=story).order_by("id"))
    assert [e.event_type for e in persisted] == [
        "created",
        "developing",
        "corroborated",
        "primary_added",
        "dispute_detected",
        "correction",
    ]
    # Verify real historical timestamps were persisted via .update(created_at=...).
    assert persisted[0].created_at == t0
    assert persisted[1].created_at == t0 + timedelta(minutes=30)
    assert persisted[2].created_at == t0 + timedelta(minutes=75)
    assert persisted[3].created_at == t0 + timedelta(minutes=75)
    assert persisted[5].created_at == t0 + timedelta(minutes=90)

    # Full trajectory contract reflects all reconstructed transitions & flags.
    traj = get_story_trajectory(story)
    assert traj["has_primary_source"] is True
    assert traj["has_dispute"] is True
    assert traj["has_correction"] is True
    assert traj["time_to_confirm_minutes"] == pytest.approx(30.0)
    assert traj["time_to_corroborate_minutes"] == pytest.approx(75.0)
    assert len(traj["events"]) == 6
    assert all(ev["id"] > 0 for ev in traj["events"])

    # Second pass via management command must be 100% idempotent (0 new events).
    out = StringIO()
    call_command("backfill_trajectory", "--days", "7", "--max-stories", "100", stdout=out)
    assert "created 0 events" in out.getvalue()
    assert StoryStatusEvent.objects.filter(story=story).count() == 6


def test_quantiles_wilson_ci_and_empirical_bayes_math():
    assert compute_quantiles([]) == {
        "p25": None,
        "p50": None,
        "p75": None,
        "p90": None,
        "sample_size": 0,
    }
    assert compute_quantiles([18.0]) == {
        "p25": 18.0,
        "p50": 18.0,
        "p75": 18.0,
        "p90": 18.0,
        "sample_size": 1,
    }
    q = compute_quantiles([10.0, 20.0, 30.0, 40.0, 50.0])
    assert q == {"p25": 20.0, "p50": 30.0, "p75": 40.0, "p90": 46.0, "sample_size": 5}

    # Wilson 95% CI properties
    assert compute_wilson_ci(0, 0) == (None, None)
    lo_0, hi_0 = compute_wilson_ci(0, 5)
    assert lo_0 == pytest.approx(0.0)
    assert 0.35 < hi_0 < 0.50

    lo_1, hi_1 = compute_wilson_ci(1, 1)
    lo_20, hi_20 = compute_wilson_ci(20, 20)
    assert hi_1 == pytest.approx(1.0)
    assert hi_20 == pytest.approx(1.0)
    # Larger sample size yields a strictly tighter 95% lower bound at 100% observed rate.
    assert lo_20 > lo_1 > 0.20

    # Empirical-Bayes shrinkage (tau = 15): 1/1 (100% raw) cannot outrank 16/20 (80% raw)
    # when corpus baseline p0 = 0.45.
    p0 = 0.45
    eb_fluke = compute_empirical_bayes_rate(1, 1, p0, tau=EMPIRICAL_BAYES_TAU)
    eb_proven = compute_empirical_bayes_rate(16, 20, p0, tau=EMPIRICAL_BAYES_TAU)
    assert eb_fluke == pytest.approx((1 + 15 * 0.45) / 16)
    assert eb_proven == pytest.approx((16 + 15 * 0.45) / 35)
    assert eb_proven > eb_fluke


@pytest.mark.django_db
def test_track_record_multi_feed_grouping_reprint_exclusion_and_low_sample_guard():
    now = timezone.now()

    # Multi-feed publisher: 2 distinct RSS feeds sharing `nytimes.com`.
    nyt_world = Source.objects.create(
        name="The New York Times",
        url="https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
        publisher_domain="nytimes.com",
        parent_organization="The New York Times Company",
        region="americas",
    )
    nyt_tech = Source.objects.create(
        name="NYT Technology",
        url="https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml",
        publisher_domain="nytimes.com",
        parent_organization="The New York Times Company",
        region="americas",
    )

    bbc = Source.objects.create(
        name="BBC News",
        url="https://feeds.bbci.co.uk/news/rss.xml",
        publisher_domain="bbci.co.uk",
        region="europe",
    )
    reuters = Source.objects.create(
        name="Reuters",
        url="https://feeds.reuters.com/world.xml",
        publisher_domain="reuters.com",
        region="europe",
    )
    reprinter = Source.objects.create(
        name="Syndicated Aggregator",
        url="https://syndicated-example.com/rss",
        publisher_domain="syndicated-example.com",
        region="americas",
    )
    secondary_blog = Source.objects.create(
        name="Secondary Pickup Blog",
        url="https://pickup-example.com/rss",
        publisher_domain="pickup-example.com",
        region="americas",
    )
    niche = Source.objects.create(
        name="Niche Desk",
        url="https://niche-example.com/rss",
        publisher_domain="niche-example.com",
        region="europe",
    )

    # 5 stories broken by NYT (alternating across its 2 feeds!) and confirmed by BBC (+20m)
    # and corroborated by Reuters (+50m). Even when `reprinter` or `secondary_blog` carries
    # an earlier timestamp, they MUST NEVER receive break-first credit!
    for idx in range(5):
        base_ts = now - timedelta(days=idx + 1)
        st = Story.objects.create(
            title=f"Global Investigation {idx}",
            slug=f"global-investigation-{idx}",
            first_seen_at=base_ts,
            status=Story.Status.CORROBORATED,
            independent_count=4,
            original_reporting_count=3,
            conflict_k=0.05,
        )
        if idx == 0:
            # Earlier syndicated copy and secondary citation must be skipped for break-first!
            Article.objects.create(
                source=reprinter,
                story=st,
                title=f"Wire copy {idx}",
                url=f"https://syndicated-example.com/{idx}",
                published_date=base_ts - timedelta(minutes=5),
                is_syndicated=True,
                is_primary_source=True,  # stale flag should still be rejected
            )
            Article.objects.create(
                source=secondary_blog,
                story=st,
                title=f"According to reports {idx}",
                url=f"https://pickup-example.com/{idx}",
                published_date=base_ts - timedelta(minutes=3),
                is_syndicated=False,
                cascade_role="secondary_citation",
                is_primary_source=True,  # secondary citation must also be rejected
            )

        nyt_feed = nyt_world if idx % 2 == 0 else nyt_tech
        Article.objects.create(
            source=nyt_feed,
            story=st,
            title=f"NYT Exclusive {idx}",
            url=f"https://www.nytimes.com/2026/12/story-{idx}",
            content="HEAVY TOAST BODY " * 100,
            published_date=base_ts,
            is_primary_source=(idx != 0),
        )
        # Same-domain second NYT feed at +4m MUST NOT shrink lead time to 4m!
        other_nyt = nyt_tech if idx % 2 == 0 else nyt_world
        Article.objects.create(
            source=other_nyt,
            story=st,
            title=f"NYT Followup {idx}",
            url=f"https://www.nytimes.com/2026/12/followup-{idx}",
            published_date=base_ts + timedelta(minutes=4),
        )
        Article.objects.create(
            source=bbc,
            story=st,
            title=f"BBC Confirms {idx}",
            url=f"https://www.bbc.co.uk/news/story-{idx}",
            published_date=base_ts + timedelta(minutes=20),
        )
        art_r = Article.objects.create(
            source=reuters,
            story=st,
            title=f"Reuters Corroborates {idx}",
            url=f"https://www.reuters.com/world/story-{idx}",
            published_date=base_ts + timedelta(minutes=50),
        )
        if idx == 4:
            # Log a retraction on story 4 to verify post_corroboration_stability_pct (<100%).
            ArticleVersion.objects.create(
                article=art_r,
                version_number=2,
                title=f"WITHDRAWN: Reuters Corroborates {idx}",
                version_reason=ArticleVersion.VersionReason.RETRACTION,
                correction_note="Withdrawn pending verification.",
            )

    # Low-sample publisher: 1/1 confirmed scoop (`broken_first_total=1 < min_sample=5`).
    fluke_ts = now - timedelta(hours=12)
    fluke_story = Story.objects.create(
        title="Niche single scoop",
        slug="niche-single-scoop",
        first_seen_at=fluke_ts,
        status=Story.Status.DEVELOPING,
        independent_count=2,
        original_reporting_count=2,
    )
    Article.objects.create(
        source=niche,
        story=fluke_story,
        title="Niche exclusive",
        url="https://niche-example.com/1",
        published_date=fluke_ts,
    )
    Article.objects.create(
        source=bbc,
        story=fluke_story,
        title="BBC picks up niche story",
        url="https://www.bbc.co.uk/news/niche-1",
        published_date=fluke_ts + timedelta(minutes=40),
    )

    # Wire-reprint-only story: 1 original + 2 wire reprints -> MUST stay single_source_count!
    wire_ts = now - timedelta(hours=6)
    wire_echo_story = Story.objects.create(
        title="Single wire echoed twice",
        slug="single-wire-echoed",
        first_seen_at=wire_ts,
        status=Story.Status.WIRE,
        independent_count=3,
        original_reporting_count=1,
    )
    Article.objects.create(
        source=reuters,
        story=wire_echo_story,
        title="Reuters dispatch",
        url="https://www.reuters.com/world/wire-only",
        published_date=wire_ts,
    )
    Article.objects.create(
        source=reprinter,
        story=wire_echo_story,
        title="Reuters dispatch (reprint)",
        url="https://syndicated-example.com/wire-only",
        published_date=wire_ts + timedelta(minutes=8),
        is_syndicated=True,
    )

    with CaptureQueriesContext(connection) as ctx:
        record = get_wire_track_record(days=30, region="global", min_sample=5)
    _assert_zero_toast_or_vector_columns(ctx.captured_queries)

    funnel = record["funnel"]
    assert funnel["total_stories"] == 7
    assert funnel["single_source_count"] == 1
    assert funnel["confirmed_count"] == 6
    assert funnel["corroborated_count"] == 5
    # 4 of 5 corroborated stories have 0 retractions and conflict_k < 0.35 -> 80.0%
    assert funnel["post_corroboration_stability_pct"] == pytest.approx(80.0)
    assert funnel["corrections_logged_count"] == 1
    assert record["latency"]["confirm_minutes"]["sample_size"] == 6
    assert record["latency"]["corroborate_minutes"]["sample_size"] == 5
    assert "NOT absolute truth" in record["disclaimer"]

    by_domain = {p["publisher_domain"]: p for p in record["publishers"]}

    # Multi-feed NYT collapsed into ONE `nytimes.com` entry with 10 window articles & 5/5 scoops.
    assert list(p["publisher_domain"] for p in record["publishers"]).count("nytimes.com") == 1
    nyt_rec = by_domain["nytimes.com"]
    assert nyt_rec["name"] == "The New York Times"
    assert nyt_rec["total_articles_window"] == 10
    assert nyt_rec["broken_first_total"] == 5
    assert nyt_rec["broken_first_confirmed"] == 5
    assert nyt_rec["broken_first_corroborated"] == 5
    assert nyt_rec["low_sample"] is False
    assert nyt_rec["break_first_confirmation_rate"] == pytest.approx(100.0)
    # Lead time measured to BBC (+20m), NOT to NYT's own sibling feed (+4m)!
    assert nyt_rec["median_lead_minutes"] == pytest.approx(20.0)
    assert nyt_rec["wilson_ci_low"] is not None and nyt_rec["wilson_ci_low"] > 50.0
    assert nyt_rec["wilson_ci_high"] == pytest.approx(100.0)

    # Syndicated reprinter & secondary-citation pickup get ZERO break-first credit.
    assert by_domain["syndicated-example.com"]["broken_first_total"] == 0
    assert by_domain["syndicated-example.com"]["original_reporting_rate"] == pytest.approx(0.0)
    assert by_domain["pickup-example.com"]["broken_first_total"] == 0

    # Low-sample guard on 1/1 niche publisher: raw rate suppressed (`None`), flagged `low_sample=True`,
    # and ranked AFTER qualified NYT despite 1/1 raw confirmation.
    niche_rec = by_domain["niche-example.com"]
    assert niche_rec["broken_first_total"] == 1
    assert niche_rec["broken_first_confirmed"] == 1
    assert niche_rec["low_sample"] is True
    assert niche_rec["break_first_confirmation_rate"] is None
    assert record["publishers"][0]["publisher_domain"] == "nytimes.com"

    # Warm cache hit executes 0 SQL queries; CorpusState bump invalidates immediately.
    with CaptureQueriesContext(connection) as warm_ctx:
        cached_record = get_wire_track_record(days=30, region="global", min_sample=5)
    assert len(warm_ctx.captured_queries) == 0
    assert cached_record["generated_at"] == record["generated_at"]

    answer_cache.invalidate_all()
    with CaptureQueriesContext(connection) as refreshed_ctx:
        after_bump = get_wire_track_record(days=30, region="global", min_sample=5)
    assert len(refreshed_ctx.captured_queries) > 0
    assert after_bump["funnel"]["total_stories"] == 7

    # Per-domain slice for `/api/v1/sources/{domain}/profile`
    nyt_slice = get_publisher_track_record("https://www.nytimes.com/section/world", days=90)
    assert nyt_slice["publisher_domain"] == "nytimes.com"
    assert nyt_slice["broken_first_total"] == 5

    quiet_slice = get_publisher_track_record("unregistered-quiet-desk.org", days=90)
    assert quiet_slice["publisher_domain"] == "unregistered-quiet-desk.org"
    assert quiet_slice["broken_first_total"] == 0
    assert quiet_slice["low_sample"] is True

    # Also verify `compute_trust_graph()` refuses to credit syndicated or secondary_citation rows.
    with CaptureQueriesContext(connection) as trust_ctx:
        compute_trust_graph()
    _assert_zero_toast_or_vector_columns(trust_ctx.captured_queries)

    reprinter.refresh_from_db()
    secondary_blog.refresh_from_db()
    assert reprinter.articles_broken_first == 0
    assert secondary_blog.articles_broken_first == 0


@pytest.mark.django_db
def test_track_record_empty_corpus_parameter_clamping_and_region_filtering():
    # Empty corpus must return zeroed, NaN/ZeroDivisionError-free metrics.
    empty_rec = get_wire_track_record(days=-5, region="unknown-mars", min_sample=999)
    assert empty_rec["window_days"] == 1
    assert empty_rec["region"] == "global"
    assert empty_rec["min_sample"] == 50
    assert empty_rec["funnel"]["total_stories"] == 0
    assert empty_rec["funnel"]["confirmed_conversion_pct"] == 0.0
    assert empty_rec["funnel"]["post_corroboration_stability_pct"] == 0.0
    assert empty_rec["latency"]["confirm_minutes"]["sample_size"] == 0
    assert empty_rec["latency"]["confirm_minutes"]["p50"] is None
    assert empty_rec["publishers"] == []

    now = timezone.now()
    ng_one = Source.objects.create(
        name="Premium Times",
        url="https://www.premiumtimesng.com/feed",
        publisher_domain="premiumtimesng.com",
        region="africa",
        country="NG",
    )
    ng_two = Source.objects.create(
        name="Nairametrics",
        url="https://nairametrics.com/feed/",
        publisher_domain="nairametrics.com",
        region="africa",
        country="NG",
    )
    eu_only = Source.objects.create(
        name="Le Monde",
        url="https://www.lemonde.fr/en/rss/une.xml",
        publisher_domain="lemonde.fr",
        region="europe",
        country="FR",
    )

    ng_story = Story.objects.create(
        title="CBN announces new Lagos FX clearing window",
        slug="cbn-lagos-fx-window",
        first_seen_at=now - timedelta(hours=4),
        status=Story.Status.DEVELOPING,
        independent_count=2,
        original_reporting_count=2,
    )
    Article.objects.create(
        source=ng_one,
        story=ng_story,
        title="CBN opens Lagos FX window",
        url="https://www.premiumtimesng.com/news/cbn-fx",
        published_date=now - timedelta(hours=4),
    )
    Article.objects.create(
        source=ng_two,
        story=ng_story,
        title="Nairametrics: CBN FX clearing update",
        url="https://nairametrics.com/2026/12/cbn-fx",
        published_date=now - timedelta(hours=3, minutes=30),
    )

    eu_story = Story.objects.create(
        title="Paris metro expansion milestone",
        slug="paris-metro-expansion",
        first_seen_at=now - timedelta(hours=3),
        status=Story.Status.WIRE,
        independent_count=1,
        original_reporting_count=1,
    )
    Article.objects.create(
        source=eu_only,
        story=eu_story,
        title="Grand Paris Express line opens",
        url="https://www.lemonde.fr/en/paris-metro",
        published_date=now - timedelta(hours=3),
    )

    answer_cache.invalidate_all()
    ng_rec = get_wire_track_record(days=7, region="nigeria", min_sample=1)
    assert ng_rec["region"] == "nigeria"
    assert ng_rec["funnel"]["total_stories"] == 1
    assert ng_rec["funnel"]["confirmed_count"] == 1
    ng_domains = {p["publisher_domain"] for p in ng_rec["publishers"]}
    assert "premiumtimesng.com" in ng_domains
    assert "nairametrics.com" in ng_domains
    assert "lemonde.fr" not in ng_domains


@pytest.mark.django_db
def test_recent_transitions_cap_partial_created_synthesis_and_dag_origin_preference():
    now = timezone.now()
    ft = Source.objects.create(
        name="Financial Times",
        url="https://www.ft.com/rss/home",
        publisher_domain="ft.com",
    )
    axios = Source.objects.create(
        name="Axios",
        url="https://api.axios.com/feed/",
        publisher_domain="axios.com",
    )

    story = Story.objects.create(
        title="Semiconductor export accord reached",
        slug="semiconductor-export-accord",
        first_seen_at=now - timedelta(hours=2),
        status=Story.Status.DEVELOPING,
        independent_count=2,
        original_reporting_count=2,
    )
    # Clock-jitter case: Axios RSS timestamp is 2 minutes earlier, but DAG marked FT `true_origin`.
    Article.objects.create(
        source=axios,
        story=story,
        title="Chip accord reached",
        url="https://www.axios.com/chip-accord",
        published_date=now - timedelta(minutes=120),
        cascade_role="independent_corroborator",
    )
    art_ft = Article.objects.create(
        source=ft,
        story=story,
        title="FT Exclusive: Semiconductor export accord reached",
        url="https://www.ft.com/content/chip-accord",
        published_date=now - timedelta(minutes=118),
        cascade_role="true_origin",
    )

    # Persist `developing` WITHOUT persisting `created` + 14 correction events (15 total).
    record_story_transition(
        story,
        "developing",
        from_status="wire",
        to_status="developing",
        trigger_article=art_ft,
    )
    for i in range(14):
        record_story_transition(
            story,
            "correction",
            to_status="developing",
            trigger_article=art_ft,
            note=f"Revision note #{i}",
        )

    # `get_story_trajectory` must prepend synthesized `created` (id=0) ahead of persisted events.
    traj = get_story_trajectory(story)
    assert traj["events"][0]["id"] == 0
    assert traj["events"][0]["event_type"] == "created"
    assert traj["events"][1]["event_type"] == "developing"
    assert len(traj["events"]) == 16

    # `recent_transitions` caps at latest 12 rows, and `ft.com` (`true_origin`) wins break-first!
    rec = get_wire_track_record(days=30, region="global", min_sample=1)
    assert len(rec["recent_transitions"]) == 12
    assert all(
        t["story_slug"] == "semiconductor-export-accord"
        for t in rec["recent_transitions"]
    )
    by_dom = {p["publisher_domain"]: p for p in rec["publishers"]}
    assert by_dom["ft.com"]["broken_first_total"] == 1
    assert by_dom["axios.com"]["broken_first_total"] == 0
