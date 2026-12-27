"""
Tests for Personal Intelligence Watchlist Alert Dispatcher (core.alerts),
dispatch_alerts CLI, AlertDelivery deduplication/escalation, and the
zero-dependency ultranews-mcp stdio-to-HTTP bridge.
"""
import importlib.util
import io
import json
from datetime import timedelta
from pathlib import Path
from unittest.mock import MagicMock

import httpx
import pytest
from django.core.management import call_command
from django.utils import timezone

from core.alerts import (
    AlertChannels,
    WatchRule,
    build_discord_payload,
    build_generic_webhook_payload,
    build_slack_payload,
    build_telegram_payload,
    dispatch_all_alerts,
    load_rules,
    match_rule_stories,
)
from core.models import AlertDelivery, Article, Category, Source, Story


@pytest.fixture
def alert_corpus(db):
    now = timezone.now()
    cat_biz, _ = Category.objects.get_or_create(slug="business", defaults={"name": "Business"})
    cat_tech, _ = Category.objects.get_or_create(slug="tech", defaults={"name": "Tech"})

    src_a = Source.objects.create(
        name="Premium Times", url="https://premiumtimesng.com/feed",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    src_b = Source.objects.create(
        name="Punch", url="https://rss.punchng.com/v1/category/latest_news",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    src_c = Source.objects.create(
        name="TechCabal", url="https://techcabal.com/feed/",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )

    # Story 1: 3 independent, 2 original, 1 wire reprint (Business / Nigeria CBN)
    s_cbn = Story.objects.create(
        title="CBN holds benchmark interest rate at 27.5% amid inflation pressure",
        slug="cbn-holds-rate-275",
        summary="The Central Bank of Nigeria kept its monetary policy rate unchanged.",
        first_seen_at=now - timedelta(hours=3),
        last_updated_at=now - timedelta(hours=1),
        source_count=3,
        independent_count=3,
        original_reporting_count=2,
        status=Story.Status.CORROBORATED,
        ai_summary={"consensus_lead": "Three newsrooms report the CBN held rates at 27.5%."},
    )
    s_cbn.categories.add(cat_biz)
    Article.objects.create(
        source=src_a, story=s_cbn, title="CBN holds interest rate at 27.5%",
        url="https://premiumtimesng.com/cbn-1", excerpt="MPC voted unanimously to hold.",
        published_date=now - timedelta(hours=3),
    )
    Article.objects.create(
        source=src_b, story=s_cbn, title="Apex Bank maintains 27.5% rate",
        url="https://punchng.com/cbn-1", excerpt="Nigeria central bank keeps MPR steady.",
        published_date=now - timedelta(hours=2),
    )

    # Story 2: 2 independent, ONLY 1 original (1 wire reprint)
    s_reprint = Story.objects.create(
        title="Nigeria announces new port tariff schedule in Lagos",
        slug="nigeria-port-tariff-lagos",
        summary="Lagos ports adopt updated customs tariff schedule.",
        first_seen_at=now - timedelta(hours=4),
        last_updated_at=now - timedelta(hours=2),
        source_count=2,
        independent_count=2,
        original_reporting_count=1,
        status=Story.Status.DEVELOPING,
    )
    s_reprint.categories.add(cat_biz)
    Article.objects.create(
        source=src_a, story=s_reprint, title="Nigeria port tariff Lagos",
        url="https://premiumtimesng.com/port-1", excerpt="Tariffs rise next month.",
        published_date=now - timedelta(hours=4),
    )

    # Story 3: Tech story, 3 independent, 3 original
    s_ai = Story.objects.create(
        title="OpenAI releases new open-weight reasoning model",
        slug="openai-open-weight-model",
        summary="OpenAI published weights under an Apache 2.0 license.",
        first_seen_at=now - timedelta(hours=2),
        last_updated_at=now - timedelta(hours=1),
        source_count=3,
        independent_count=3,
        original_reporting_count=3,
        status=Story.Status.CORROBORATED,
    )
    s_ai.categories.add(cat_tech)
    Article.objects.create(
        source=src_c, story=s_ai, title="OpenAI open weights launch",
        url="https://techcabal.com/ai-1", excerpt="Developers can run the model locally.",
        published_date=now - timedelta(hours=2),
    )

    return {"cbn": s_cbn, "reprint": s_reprint, "ai": s_ai}


def test_load_rules_supports_json_list_and_wrapped_dict(tmp_path):
    rules_raw = json.dumps({
        "rules": [
            {"name": "Nigeria Macro", "query": "CBN OR Nigeria", "min_sources": 2, "original_only": True},
            {"name": "Tech Beat", "topic": "tech", "min_sources": 3},
        ]
    })
    rules = load_rules(rules_json=rules_raw)
    assert len(rules) == 2
    assert rules[0].original_only is True
    assert rules[1].topic == "tech"

    f = tmp_path / "watchlists.json"
    f.write_text(rules_raw, encoding="utf-8")
    assert len(load_rules(rules_file=f)) == 2


@pytest.mark.django_db
def test_match_rule_respects_original_only_topic_and_query(alert_corpus):
    # original_only=True excludes s_reprint (2 independent but only 1 original)
    rule_orig = WatchRule(name="Nigeria Original", query="Nigeria", min_sources=2, original_only=True)
    hits = match_rule_stories(rule_orig)
    assert [s.slug for s in hits] == ["cbn-holds-rate-275"]

    # original_only=False matches both CBN and Lagos port stories
    rule_all = WatchRule(name="Nigeria All", query="Nigeria", min_sources=2, original_only=False)
    hits_all = match_rule_stories(rule_all)
    assert {s.slug for s in hits_all} == {"cbn-holds-rate-275", "nigeria-port-tariff-lagos"}

    # Topic filter isolates tech
    rule_tech = WatchRule(name="Tech", topic="tech", min_sources=3)
    assert [s.slug for s in match_rule_stories(rule_tech)] == ["openai-open-weight-model"]


@pytest.mark.django_db
def test_payload_formatters_include_corroboration_and_escape_html(alert_corpus):
    story = alert_corpus["cbn"]
    rule = WatchRule(name="Macro & Rates <NG>", query="CBN")

    tg = build_telegram_payload("12345", rule, story)
    assert tg["chat_id"] == "12345"
    assert tg["parse_mode"] == "HTML"
    assert "&lt;NG&gt;" in tg["text"]
    assert "2 original, 1 wire reprint" in tg["text"]
    assert "/story/cbn-holds-rate-275" in tg["text"]

    slack = build_slack_payload(rule, story)
    assert "blocks" in slack
    assert "2 original, 1 wire reprint" in slack["text"]

    discord = build_discord_payload(rule, story)
    assert discord["embeds"][0]["title"] == story.title
    assert discord["embeds"][0]["fields"][1]["value"] == "2"

    generic = build_generic_webhook_payload(rule, story)
    assert generic["event"] == "ultranews.watchlist.alert"
    assert generic["story"]["original_reporting_count"] == 2
    assert generic["story"]["wire_reprints"] == 1


@pytest.mark.django_db
def test_dispatch_deduplication_escalation_and_error_isolation(alert_corpus):
    story = alert_corpus["cbn"]
    rule = WatchRule(
        name="CBN Watch", query="CBN", min_sources=2, original_only=True, escalate_delta=3,
    )
    channels = AlertChannels(
        slack_webhook_url="https://hooks.slack.test/services/AAA",
        generic_webhook_url="https://n8n.test/webhook/ultranews",
    )

    mock_client = MagicMock(spec=httpx.Client)
    ok_resp = MagicMock()
    ok_resp.raise_for_status.return_value = None
    mock_client.post.return_value = ok_resp

    # Pass 1: sends to both slack and generic webhook
    res1 = dispatch_all_alerts([rule], channels, http_client=mock_client)
    assert res1["sent"] == 2
    assert res1["skipped_duplicate"] == 0
    assert res1["errors"] == []
    assert AlertDelivery.objects.count() == 2

    # Pass 2: duplicate skipped — 0 new deliveries
    res2 = dispatch_all_alerts([rule], channels, http_client=mock_client)
    assert res2["sent"] == 0
    assert res2["skipped_duplicate"] == 2

    # Pass 3: corroboration jumps by +3 (3 -> 6) — escalation re-triggers!
    Story.objects.filter(pk=story.pk).update(independent_count=6, original_reporting_count=5)
    res3 = dispatch_all_alerts([rule], channels, http_client=mock_client)
    assert res3["sent"] == 2
    assert AlertDelivery.objects.get(rule_name="CBN Watch", channel="slack", story=story).independent_count_at_send == 6


@pytest.mark.django_db
def test_dispatch_alerts_cli_dry_run_and_noop(alert_corpus):
    out = io.StringIO()
    call_command(
        "dispatch_alerts",
        "--name", "Nigeria Macro",
        "--query", "CBN",
        "--min-sources", "2",
        "--original-only",
        "--dry-run",
        "--json",
        stdout=out,
    )
    data = json.loads(out.getvalue())
    assert data["sent"] == 1
    assert data["previews"][0]["slug"] == "cbn-holds-rate-275"
    # Dry run must never write AlertDelivery rows
    assert AlertDelivery.objects.count() == 0


def test_stdio_mcp_bridge_forwards_requests_and_handles_notifications():
    bridge_path = (
        Path(__file__).resolve().parents[3] / "tools" / "ultranews-mcp" / "ultranews_mcp.py"
    )
    spec = importlib.util.spec_from_file_location("ultranews_mcp", bridge_path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    seen_bodies = []

    def fake_transport(url, raw_bytes):
        seen_bodies.append((url, raw_bytes))
        msg = json.loads(raw_bytes.decode("utf-8"))
        if msg.get("method") == "notifications/initialized":
            return 202, b""
        return 200, json.dumps({"jsonrpc": "2.0", "id": msg.get("id"), "result": {"ok": True}}).encode()

    stdin = io.StringIO(
        json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}) + "\n"
        + json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n"
        + "{bad json\n"
    )
    stdout = io.StringIO()

    mod.bridge_stdio("https://example.test/api/v1/mcp", stdin=stdin, stdout=stdout, transport=fake_transport)

    assert len(seen_bodies) == 2
    lines = [json.loads(line) for line in stdout.getvalue().strip().splitlines()]
    assert lines[0] == {"jsonrpc": "2.0", "id": 1, "result": {"ok": True}}
    # Notification produced 202 -> no stdout line; bad json produced -32700
    assert lines[1]["error"]["code"] == -32700


def test_all_curated_opml_presets_parse_cleanly():
    from core.opml import parse_opml

    presets_dir = Path(__file__).resolve().parents[3] / "presets"
    expected = {
        "nigeria-macro-tech.opml",
        "ai-infra-research.opml",
        "global-central-banks-primary.opml",
        "global-geopolitics.opml",
    }
    found = {p.name for p in presets_dir.glob("*.opml")}
    assert expected.issubset(found)

    for name in sorted(expected):
        feeds = parse_opml((presets_dir / name).read_text(encoding="utf-8"))
        assert len(feeds) >= 10, f"{name} should carry at least 10 curated feeds"
        urls = [f.url for f in feeds]
        assert len(urls) == len(set(urls)), f"Duplicate feed URLs inside {name}"

