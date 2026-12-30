"""Tests for Verify v2 live multi-newsroom verification & adjudication engine."""

from __future__ import annotations

from datetime import datetime
from datetime import timezone as dt_timezone
from unittest.mock import patch

import pytest

from core.services.evidence import verify_claim_atomic
from core.services.live_verify import (
    _is_safe_public_url,
    build_search_queries,
    clean_claim_text,
    extract_claim_from_input,
    fetch_live_newsroom_articles,
)


def test_clean_claim_text_strips_publisher_suffixes_and_kickers():
    assert (
        clean_claim_text("BREAKING: Federal Reserve cuts rates by 25 bps - BBC News")
        == "Federal Reserve cuts rates by 25 bps"
    )
    assert (
        clean_claim_text('"Nigeria inflation slows for third straight month" | Reuters')
        == "Nigeria inflation slows for third straight month"
    )


def test_ssrf_guard_blocks_loopback_private_and_non_http_urls():
    assert _is_safe_public_url("http://127.0.0.1/admin") is False
    assert _is_safe_public_url("http://localhost:8000/secret") is False
    assert _is_safe_public_url("http://169.254.169.254/latest/meta-data/") is False
    assert _is_safe_public_url("file:///etc/passwd") is False
    assert _is_safe_public_url("ftp://example.com/file") is False


def test_extract_claim_from_url_humanizes_slug_safely():
    res = extract_claim_from_input(
        "https://www.reuters.com/world/europe/switzerland-offers-mediate-us-cuba-dispute-2026-12-30/"
    )
    assert res["extracted_from_url"] is not None
    assert res["extracted_from_url"]["domain"] == "reuters.com"
    assert "switzerland" in res["claim"].lower()
    assert "cuba" in res["claim"].lower()


def test_build_search_queries_condenses_verbose_headlines():
    long_headline = (
        "Central Bank of Nigeria Governor announces comprehensive new foreign exchange "
        "policy reforms aimed at stabilizing the naira across commercial banks"
    )
    queries = build_search_queries(long_headline)
    assert 1 <= len(queries) <= 2
    assert len(queries[0].split()) <= 8
    assert "nigeria" in queries[0].lower()


def test_live_scan_collapses_syndication_and_rejects_unrelated_noise():
    now = datetime.now(dt_timezone.utc)
    mocked_items = [
        {
            "title": "Federal Reserve cuts benchmark interest rates by quarter point",
            "excerpt": "The US central bank lowered its policy rate on Wednesday.",
            "url": "https://www.reuters.com/markets/fed-cuts-rates",
            "canonical_url": "https://www.reuters.com/markets/fed-cuts-rates",
            "outlet": "Reuters",
            "publisher_domain": "reuters.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        },
        {
            # Near-identical headline reprint on MSN aggregator -> must collapse!
            "title": "Federal Reserve cuts benchmark interest rates by quarter point",
            "excerpt": "By Reuters: The US central bank lowered its policy rate.",
            "url": "https://www.msn.com/en-us/money/fed-cuts-rates",
            "canonical_url": "https://www.msn.com/en-us/money/fed-cuts-rates",
            "outlet": "MSN",
            "publisher_domain": "msn.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        },
        {
            "title": "Fed lowers interest rates by 25 basis points in unanimous vote",
            "excerpt": "Federal Reserve officials cut rates to support growth.",
            "url": "https://www.bbc.com/news/business-fed-rate-cut",
            "canonical_url": "https://www.bbc.com/news/business-fed-rate-cut",
            "outlet": "BBC News",
            "publisher_domain": "bbc.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        },
        {
            "title": "US Federal Reserve trims benchmark rate as inflation cools",
            "excerpt": "Policymakers announced a quarter-point cut.",
            "url": "https://www.bloomberg.com/news/fed-trims-rate",
            "canonical_url": "https://www.bloomberg.com/news/fed-trims-rate",
            "outlet": "Bloomberg",
            "publisher_domain": "bloomberg.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        },
        {
            # Completely unrelated article -> must be dropped by relevance gate
            "title": "Premier League transfer window opens with record bids",
            "excerpt": "Clubs prepare January offers.",
            "url": "https://www.skysports.com/football/transfers",
            "canonical_url": "https://www.skysports.com/football/transfers",
            "outlet": "Sky Sports",
            "publisher_domain": "skysports.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        },
    ]

    with patch("core.services.live_verify._fetch_google_news_rss", return_value=mocked_items):
        res = fetch_live_newsroom_articles(
            "Federal Reserve cuts interest rates",
            allow_network=True,
        )

    articles = res["articles"]
    domains = {a["publisher_domain"] for a in articles}
    assert "skysports.com" not in domains
    assert {"reuters.com", "bbc.com", "bloomberg.com"}.issubset(domains)
    msn = next(a for a in articles if a["publisher_domain"] == "msn.com")
    assert msn["is_syndicated"] is True
    assert res["collapsed_reprints"] >= 1

    # Feed directly into verify_claim_atomic with ZERO local matched stories ->
    # must still verify as `corroborated` across 3 independent live origins!
    verdict = verify_claim_atomic(
        "Federal Reserve cuts interest rates",
        [],
        matched_articles=articles,
    )
    assert verdict["verdict"] == "corroborated"
    assert verdict["expanded_status"] == "corroborated"
    assert verdict["epistemic"]["belief"] > 0.5
    assert verdict["verification_receipt"]["proof_hash"]


def test_live_scan_rejects_bogus_compound_claim_with_unrelated_single_entity_hits():
    now = datetime.now(dt_timezone.utc)
    tangential = [
        {
            "title": "NASA rover discovers new mineral veins on Mars surface",
            "excerpt": "Scientists studied rock samples on Mars.",
            "url": "https://www.space.com/mars-minerals",
            "canonical_url": "https://www.space.com/mars-minerals",
            "outlet": "Space.com",
            "publisher_domain": "space.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        },
        {
            "title": "Antarctica ice sheet melting faster than projected",
            "excerpt": "Polar researchers published new satellite measurements.",
            "url": "https://www.theguardian.com/environment/antarctica-ice",
            "canonical_url": "https://www.theguardian.com/environment/antarctica-ice",
            "outlet": "The Guardian",
            "publisher_domain": "theguardian.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        },
    ]

    with patch("core.services.live_verify._fetch_google_news_rss", return_value=tangential):
        res = fetch_live_newsroom_articles(
            "Antarctica ratified a bilateral customs union with Mars in 2026",
            allow_network=True,
        )

    assert res["articles"] == []


def test_fact_checker_debunk_marks_claim_contradicted():
    now = datetime.now(dt_timezone.utc)
    debunk_items = [
        {
            "title": "Fact Check: Viral claim that Central Bank banned cash withdrawals is false",
            "excerpt": "Snopes confirmed the central bank did not ban cash withdrawals.",
            "url": "https://www.snopes.com/fact-check/central-bank-cash-ban/",
            "canonical_url": "https://www.snopes.com/fact-check/central-bank-cash-ban/",
            "outlet": "Snopes",
            "publisher_domain": "snopes.com",
            "published_date": now,
            "feed_source": "google_news_rss",
        }
    ]

    with patch("core.services.live_verify._fetch_google_news_rss", return_value=debunk_items):
        res = fetch_live_newsroom_articles(
            "Central Bank banned cash withdrawals",
            allow_network=True,
        )

    assert len(res["articles"]) == 1
    assert res["articles"][0]["is_fact_check_refutation"] is True

    verdict = verify_claim_atomic(
        "Central Bank banned cash withdrawals",
        [],
        matched_articles=res["articles"],
    )
    assert verdict["expanded_status"] == "contradicted"
    assert verdict["epistemic"]["disbelief"] > 0.0


@pytest.mark.django_db
def test_mcp_check_claim_corroboration_returns_v2_fields():
    from core.mcp import _tool_check_claim_corroboration

    result = _tool_check_claim_corroboration({
        "claim": "Antarctica ratified a bilateral customs union with Mars in 2026",
        "live_search": False,
    })
    assert result["verdict"] == "not_seen_on_wire"
    assert "editorial_summary" in result
    assert "evidence_sources" in result
    assert "search_scope" in result
    assert result["search_scope"]["live_scan_used"] is False
