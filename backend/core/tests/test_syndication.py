"""
Tests for wire-copy attribution and shingled syndication detection.
"""
from datetime import timedelta

import pytest
from django.utils import timezone

from core.clustering import TokenOverlapScorer, cluster_article
from core.models import Article, Source, Story
from core.syndication import (
    analyze_cluster_syndication,
    detect_wire_credit,
    refresh_cluster_syndication,
    shingle_containment,
)


@pytest.mark.parametrize("text,expected", [
    ("LAGOS (AP) — Oil exports rose sharply in November.", "AP"),
    ("By The Associated Press: Talks resume in Geneva.", "AP"),
    ("LONDON (Reuters) — The Bank of England held rates steady.", "Reuters"),
    ("Reporting by Jane Doe; Editing by John Smith", "Reuters"),
    ("PARIS (AFP) — Strikes disrupt regional rail lines.", "AFP"),
    ("ABUJA (NAN) — The News Agency of Nigeria reports steady grid supply.", "NAN"),
    ("By Bloomberg News — Tech shares rally after earnings.", "Bloomberg"),
    # Original reporting merely citing a competitor must NOT be tagged as wire copy.
    ("Our correspondent spoke with officials who confirmed a report first mentioned by Reuters.", ""),
])
def test_detect_wire_credit(text, expected):
    assert detect_wire_credit(excerpt=text) == expected


def test_shingle_containment_catches_trimmed_wire_reprints():
    full_wire = (
        "Central bank policymakers voted unanimously on Thursday to keep the benchmark "
        "interest rate unchanged at twenty seven percent amid persistent food inflation "
        "and currency volatility across West African markets, according to a communique "
        "released after the two day monetary policy committee meeting in Abuja."
    )
    trimmed_reprint = (
        "Central bank policymakers voted unanimously on Thursday to keep the benchmark "
        "interest rate unchanged at twenty seven percent amid persistent food inflation "
        "and currency volatility across West African markets."
    )
    independent_report = (
        "Lagos bond traders reacted calmly after the monetary committee opted for a pause, "
        "with analysts noting that tighter liquidity rules had already slowed credit expansion "
        "among tier one commercial lenders during the third quarter."
    )

    overlap_reprint, shared_reprint = shingle_containment(full_wire, trimmed_reprint)
    overlap_orig, _ = shingle_containment(full_wire, independent_report)

    assert overlap_reprint > 0.80 and shared_reprint >= 15
    assert overlap_orig < 0.15


@pytest.mark.django_db
def test_wire_reprints_reduce_original_reporting_count_but_keep_independent_count():
    now = timezone.now()
    ap = Source.objects.create(
        name="AP News", url="https://feedx.net/rss/ap.xml", publisher_domain="apnews.com",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    paper_b = Source.objects.create(
        name="Daily Mirror", url="https://dailymirror.example/rss",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    paper_c = Source.objects.create(
        name="City Gazette", url="https://citygazette.example/rss",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    guardian = Source.objects.create(
        name="The Guardian", url="https://theguardian.com/world/rss",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )

    wire_body = (
        "GENEVA (AP) — Diplomats from twelve nations agreed on Friday to extend "
        "humanitarian corridors across the border region for another ninety days "
        "following marathon overnight negotiations mediated by United Nations envoys."
    )
    orig_body = (
        "Aid agencies welcomed the ninety day corridor extension announced in Geneva, "
        "though relief coordinators stationed near the northern crossing told reporters "
        "that fuel shortages and damaged bridges continue to delay convoy deliveries."
    )

    story = Story.objects.create(
        title="Diplomats extend humanitarian corridors for 90 days",
        slug="diplomats-extend-corridors",
        first_seen_at=now,
        source_count=4,
        independent_count=4,
    )

    a_ap = Article.objects.create(
        source=ap, story=story, title="Diplomats extend humanitarian corridors for 90 days",
        url="https://apnews.com/1", excerpt=wire_body, content=wire_body, published_date=now,
    )
    a_b = Article.objects.create(
        source=paper_b, story=story, title="Diplomats extend humanitarian corridors for 90 days",
        url="https://dailymirror.example/1", excerpt=wire_body, content=wire_body,
        published_date=now + timedelta(minutes=5),
    )
    a_c = Article.objects.create(
        source=paper_c, story=story, title="Twelve nations extend border aid corridors",
        url="https://citygazette.example/1", excerpt="(AP) — Talks concluded in Geneva.",
        content="(AP) — Talks concluded in Geneva.",
        published_date=now + timedelta(minutes=12),
    )
    a_g = Article.objects.create(
        source=guardian, story=story, title="Aid groups warn fuel shortages persist despite Geneva corridor deal",
        url="https://theguardian.com/1", excerpt=orig_body, content=orig_body,
        published_date=now + timedelta(minutes=25),
    )

    original_count = refresh_cluster_syndication(story)

    for art in (a_ap, a_b, a_c, a_g):
        art.refresh_from_db()

    # AP (origin) + Guardian (independent original) = 2 original; paper_b + paper_c = 2 reprints.
    assert original_count == 2
    assert a_ap.is_syndicated is False and a_ap.wire_credit == "AP"
    assert a_b.is_syndicated is True and a_b.wire_credit == "AP"
    assert a_c.is_syndicated is True and a_c.wire_credit == "AP"
    assert a_g.is_syndicated is False and a_g.wire_credit == ""


@pytest.mark.django_db
def test_clustering_and_api_expose_original_reporting_count(client):
    now = timezone.now()
    s1 = Source.objects.create(name="Outlet One", url="https://one.example/rss", trust_tier=Source.TrustTier.AUTO_PUBLISH)
    s2 = Source.objects.create(name="Outlet Two", url="https://two.example/rss", trust_tier=Source.TrustTier.AUTO_PUBLISH)

    shared_copy = (
        "ABUJA (NAN) — Federal regulators unveiled revised capital adequacy thresholds "
        "for commercial banks on Monday giving tier one lenders twenty four months to "
        "complete fresh equity raises on the local exchange."
    )

    a1 = Article.objects.create(
        source=s1, title="Regulators unveil revised bank capital thresholds in Abuja",
        url="https://one.example/a1", excerpt=shared_copy, content=shared_copy, published_date=now,
    )
    a2 = Article.objects.create(
        source=s2, title="Regulators unveil revised bank capital thresholds for lenders",
        url="https://two.example/a2", excerpt=shared_copy, content=shared_copy,
        published_date=now + timedelta(minutes=8),
    )

    scorer = TokenOverlapScorer()
    st1 = cluster_article(a1, scorer)
    st2 = cluster_article(a2, scorer)
    assert st1.id == st2.id

    st2.refresh_from_db()
    assert st2.independent_count == 2
    assert st2.original_reporting_count == 1

    res = client.get(f"/api/v1/stories/{st2.slug}")
    assert res.status_code == 200
    data = res.json()
    assert data["independent_count"] == 2
    assert data["original_reporting_count"] == 1
    by_outlet = {a["source"]["name"]: a for a in data["articles"]}
    assert by_outlet["Outlet One"]["is_syndicated"] is False
    assert by_outlet["Outlet Two"]["is_syndicated"] is True
    assert by_outlet["Outlet Two"]["wire_credit"] == "NAN"


def test_analyze_empty_cluster_is_safe():
    results, count = analyze_cluster_syndication([])
    assert results == [] and count == 0
