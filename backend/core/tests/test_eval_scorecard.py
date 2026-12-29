"""
Tests for:
  - Public Eval Scorecard service & `GET /api/v1/methodology/evals`
  - Protected Editorial Audit Trail (`GET /api/v1/admin/editorial/audit`)
    and audit recording across split, merge, source_override, and synthesize.
"""
from __future__ import annotations

import json
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.core.cache import cache
from django.utils import timezone

from api.api import EDITORIAL_AUDIT_MAX_ENTRIES, _record_editorial_audit
from core.models import Article, Source, Story
from core.services.eval_scorecard import (
    EVAL_SCORECARD_CACHE_KEY,
    get_eval_scorecard,
)

EXPECTED_CATEGORIES = {
    "Syndication",
    "Epistemic Honesty",
    "Contradiction",
    "Versioning",
    "Clustering",
    "Security & MCP",
}


@pytest.fixture(autouse=True)
def clear_cache():
    cache.clear()
    yield
    cache.clear()


# ==========================================================================
# Public Eval Scorecard service & API
# ==========================================================================

def test_eval_scorecard_enriches_cases_and_caches():
    first = get_eval_scorecard()

    assert first["cached"] is False
    assert first["generated_at"]
    assert first["all_gates_passed"] is True
    assert first["failed_cases"] == 0
    assert first["total_cases"] >= 13
    assert first["passed_cases"] == first["total_cases"]
    assert first["metrics"]["false_corroboration_rate"] == 0.0
    assert first["metrics"]["syndication_collapse_accuracy"] == 1.0
    assert first["metrics"]["epistemic_honesty_rate"] == 1.0
    assert first["metrics"]["contradiction_detection_rate"] == 1.0
    assert first["metrics"]["security_and_contract_rate"] == 1.0

    seen_categories = set()
    for case in first["cases"]:
        assert case["id"]
        assert case["label"]
        assert case["category"] in EXPECTED_CATEGORIES
        assert case["passed"] is True
        assert case["failures"] == []
        seen_categories.add(case["category"])

    # All 6 canonical categories must be represented across the suite.
    assert seen_categories == EXPECTED_CATEGORIES
    assert cache.get(EVAL_SCORECARD_CACHE_KEY) is not None

    # Second call serves from cache without re-running the eval suite.
    with patch("core.management.commands.run_evals.run_editorial_eval_suite") as mock_run:
        second = get_eval_scorecard()
        mock_run.assert_not_called()

    assert second["cached"] is True
    assert second["generated_at"] == first["generated_at"]
    assert second["total_cases"] == first["total_cases"]

    # force_refresh bypasses cache and recomputes.
    refreshed = get_eval_scorecard(force_refresh=True)
    assert refreshed["cached"] is False
    assert refreshed["all_gates_passed"] is True


@pytest.mark.django_db
def test_methodology_evals_endpoint_returns_live_scorecard(client):
    resp = client.get("/api/v1/methodology/evals")
    assert resp.status_code == 200
    body = resp.json()
    assert body["all_gates_passed"] is True
    assert body["total_cases"] >= 13
    assert body["passed_cases"] == body["total_cases"]
    assert body["cached"] is False
    assert isinstance(body["cases"], list)
    assert all(c["category"] in EXPECTED_CATEGORIES and c["label"] for c in body["cases"])

    # Subsequent HTTP request hits cache.
    resp2 = client.get("/api/v1/methodology/evals")
    assert resp2.status_code == 200
    assert resp2.json()["cached"] is True


# ==========================================================================
# Protected Editorial Audit Trail API
# ==========================================================================

@pytest.mark.django_db
def test_editorial_audit_endpoint_requires_valid_admin_key(client, settings):
    settings.ADMIN_API_KEY = "super-secret-editorial-key"

    missing = client.get("/api/v1/admin/editorial/audit")
    assert missing.status_code == 401

    wrong = client.get(
        "/api/v1/admin/editorial/audit",
        HTTP_X_ADMIN_KEY="wrong-key",
    )
    assert wrong.status_code == 401

    ok = client.get(
        "/api/v1/admin/editorial/audit",
        HTTP_X_ADMIN_KEY="super-secret-editorial-key",
    )
    assert ok.status_code == 200
    assert ok.json() == {"authenticated": True, "count": 0, "entries": []}


@pytest.mark.django_db
def test_editorial_audit_records_split_merge_override_and_synthesize(client, settings):
    settings.ADMIN_API_KEY = "audit-test-secret"
    now = timezone.now()

    src_a = Source.objects.create(
        name="Alpha Desk",
        url="https://alphadesk.example/rss",
        publisher_domain="alphadesk.example",
        region="europe",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    src_b = Source.objects.create(
        name="Beta Wire",
        url="https://betawire.example/rss",
        publisher_domain="betawire.example",
        region="africa",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    story = Story.objects.create(
        title="Trade ministers hold emergency summit in Geneva",
        slug="trade-ministers-summit-geneva",
        summary="Trade ministers met in Geneva over tariff disputes.",
        first_seen_at=now - timedelta(hours=2),
        source_count=2,
        independent_count=2,
        original_reporting_count=2,
        status=Story.Status.DEVELOPING,
    )
    Article.objects.create(
        source=src_a,
        story=story,
        title="Trade ministers hold emergency summit in Geneva",
        url="https://alphadesk.example/geneva-1",
        excerpt="Ministers opened tariff talks in Geneva.",
        published_date=now - timedelta(hours=2),
    )
    art_b = Article.objects.create(
        source=src_b,
        story=story,
        title="Regional port workers vote to pause dock strike",
        url="https://betawire.example/port-strike-2",
        excerpt="Dockworkers voted to pause their strike after mediation.",
        published_date=now - timedelta(hours=1),
    )

    # 1. Split
    split_resp = client.post(
        f"/api/v1/admin/stories/{story.slug}/split",
        data=json.dumps({
            "article_ids": [art_b.id],
            "new_title": "Regional port workers pause dock strike",
            "reason": "Unrelated labour story clustered into trade summit",
        }),
        content_type="application/json",
        HTTP_X_ADMIN_KEY="audit-test-secret",
    )
    assert split_resp.status_code == 200
    new_slug = split_resp.json()["new_story_slug"]

    # 2. Merge
    merge_resp = client.post(
        "/api/v1/admin/stories/merge",
        data=json.dumps({
            "source_slug": new_slug,
            "target_slug": story.slug,
            "reason": "Test round-trip merge into parent cluster",
        }),
        content_type="application/json",
        HTTP_X_ADMIN_KEY="audit-test-secret",
    )
    assert merge_resp.status_code == 200

    # 3. Source override
    override_resp = client.post(
        "/api/v1/admin/sources/betawire.example/override",
        data=json.dumps({
            "parent_organization": "Beta Media Holdings",
            "region": "africa",
            "reason": "Verified registry filing",
        }),
        content_type="application/json",
        HTTP_X_ADMIN_KEY="audit-test-secret",
    )
    assert override_resp.status_code == 200

    # 4. Synthesize trigger
    with patch("core.dispatch.dispatch", return_value=True):
        synth_resp = client.post(
            f"/api/v1/admin/stories/{story.slug}/synthesize",
            HTTP_X_ADMIN_KEY="audit-test-secret",
        )
    assert synth_resp.status_code == 200

    # Verify audit ledger holds all 4 actions, newest-first.
    audit_resp = client.get(
        "/api/v1/admin/editorial/audit",
        HTTP_X_ADMIN_KEY="audit-test-secret",
    )
    assert audit_resp.status_code == 200
    data = audit_resp.json()
    assert data["authenticated"] is True
    assert data["count"] == 4
    actions = [e["action"] for e in data["entries"]]
    assert actions == ["synthesize", "source_override", "merge", "split"]

    for entry in data["entries"]:
        assert entry["id"]
        assert entry["timestamp"]
        assert entry["summary"]
        assert entry["reason"]
        assert isinstance(entry["details"], dict)

    assert data["entries"][0]["details"]["story_slug"] == story.slug
    assert data["entries"][1]["details"]["publisher_domain"] == "betawire.example"
    assert data["entries"][2]["details"]["target_story_slug"] == story.slug
    assert data["entries"][3]["details"]["original_story_slug"] == story.slug


def test_editorial_audit_caps_rolling_log_at_100_entries():
    for i in range(EDITORIAL_AUDIT_MAX_ENTRIES + 15):
        _record_editorial_audit(
            action="source_override",
            summary=f"Override #{i}",
            reason="Batch verification",
            details={"seq": i},
        )
    entries = cache.get("editorial:audit_trail:v1")
    assert len(entries) == EDITORIAL_AUDIT_MAX_ENTRIES
    # Newest entry is first
    assert entries[0]["details"]["seq"] == EDITORIAL_AUDIT_MAX_ENTRIES + 14
