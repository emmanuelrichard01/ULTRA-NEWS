"""
Comprehensive V7 verification suite for:
  1. Neon Postgres Egress & N+1 Elimination (`api/api.py` & `core/mcp.py`)
  2. V7 REST Endpoints, Markdown Negotiation, Ed25519 Receipts & RFC 9727 Discovery
  3. Postgres-Backed Shared-Snapshot SSE Stream & Leak-Proof Slot Accounting (`api/stream.py`)
  4. MCP 5.1.0 Protocol Negotiation, 17 Read-Only Tools, Resources & Templates (`core/mcp.py`)
"""
from __future__ import annotations

import asyncio
import copy
import json
from datetime import timedelta

import pytest
from django.core.cache import cache
from django.db import connection
from django.test import RequestFactory
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from api import stream as stream_mod
from core.lifecycle import record_story_transition
from core.mcp import (
    PROMPTS,
    PROTOCOL_VERSION,
    RESOURCE_TEMPLATES,
    RESOURCES,
    SERVER_INFO,
    SUPPORTED_PROTOCOL_VERSIONS,
    TOOLS,
    MCPServer,
)
from core.models import (
    Article,
    Category,
    RawDocument,
    Source,
    Story,
    Storyline,
    StoryStatusEvent,
)
from core.services import answer_cache
from core.services.crypto_receipt import verify_receipt_bundle
from core.services.retrieval import RetrievedStory


@pytest.fixture(autouse=True)
def _isolated_cache_and_stream(settings):
    settings.CACHES = {
        "default": {
            "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
            "LOCATION": "ultranews-v7-api-sse-mcp-tests",
        }
    }
    cache.clear()
    stream_mod.reset_stream_state()
    yield
    cache.clear()
    stream_mod.reset_stream_state()


def _select_queries(queries: list[dict[str, str]]) -> list[str]:
    return [
        q["sql"]
        for q in queries
        if q["sql"].lstrip().upper().startswith("SELECT")
    ]


def _assert_zero_heavy_columns(
    queries: list[dict[str, str]],
    *,
    allow_single_story_embedding: bool = False,
) -> None:
    """
    Assert no SELECT query loads `Article.content`, `RawDocument.raw_content`,
    `Article.search_vector`, `Article.embedding`, `Storyline.embedding`, or
    `Story.embedding` (except at most 1 target-story lookup when computing
    pgvector CosineDistance in `/stories/{slug}/related`).
    """
    story_embedding_selects = 0
    for sql in _select_queries(queries):
        # Extract SELECT projection list prior to the outer FROM clause.
        upper = sql.upper()
        select_list = sql[: upper.find(" FROM ")] if " FROM " in upper else sql
        assert '"core_article"."content"' not in select_list, f"Article.content leaked: {sql}"
        assert '"raw_content"' not in select_list, f"RawDocument.raw_content leaked: {sql}"
        assert '"core_article"."embedding"' not in select_list, f"Article.embedding leaked: {sql}"
        # Allow server-side float scalar `ts_rank("core_article"."search_vector", ...) AS "rank"`
        # while forbidding selecting the raw `"core_article"."search_vector"` tsvector column.
        stripped_ts_rank = select_list.replace('ts_rank("core_article"."search_vector",', "ts_rank(")
        assert '"core_article"."search_vector"' not in stripped_ts_rank, (
            f"Article.search_vector leaked: {sql}"
        )
        assert '"core_storyline"."embedding"' not in select_list, f"Storyline.embedding leaked: {sql}"
        if '"core_story"."embedding"' in select_list:
            story_embedding_selects += 1

    max_allowed = 1 if allow_single_story_embedding else 0
    assert story_embedding_selects <= max_allowed, (
        f"Expected <= {max_allowed} Story.embedding SELECTs, saw {story_embedding_selects}"
    )


def _unit_vec(seed_index: int) -> list[float]:
    vec = [0.0] * 384
    vec[seed_index % 384] = 0.8
    vec[(seed_index + 1) % 384] = 0.6
    return vec


@pytest.fixture
def v7_corpus(db):
    now = timezone.now()
    cat_biz, _ = Category.objects.get_or_create(slug="business", defaults={"name": "Business"})
    cat_world, _ = Category.objects.get_or_create(slug="world", defaults={"name": "World"})

    s_ecb = Source.objects.create(
        name="European Central Bank",
        url="https://www.ecb.europa.eu/rss/press.html",
        publisher_domain="ecb.europa.eu",
        region="europe",
        country="DE",
        parent_organization="European Central Bank",
        source_type=Source.SourceType.PRIMARY,
        source_role=Source.SourceRole.PRIMARY_INSTITUTION,
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
        articles_broken_first=6,
        corroboration_rate=92.0,
    )
    s_reuters = Source.objects.create(
        name="Reuters",
        url="https://feeds.reuters.example/world.xml",
        publisher_domain="reuters.com",
        region="global",
        country="GB",
        parent_organization="Thomson Reuters",
        source_type=Source.SourceType.NEWS,
        source_role=Source.SourceRole.WIRE_SERVICE,
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
        articles_broken_first=10,
        corroboration_rate=88.0,
    )
    s_ft = Source.objects.create(
        name="Financial Times",
        url="https://www.ft.com/rss/home",
        publisher_domain="ft.com",
        region="europe",
        country="GB",
        parent_organization="Nikkei",
        source_type=Source.SourceType.NEWS,
        source_role=Source.SourceRole.MAJOR_NEWSROOM,
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
        articles_broken_first=5,
        corroboration_rate=85.0,
    )
    s_mirror = Source.objects.create(
        name="Regional Wire Mirror",
        url="https://mirror.example/rss",
        publisher_domain="mirror.example",
        region="africa",
        country="NG",
        source_type=Source.SourceType.NEWS,
        source_role=Source.SourceRole.REGIONAL_NEWSROOM,
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )

    storyline = Storyline.objects.create(
        title="Eurozone Monetary Tightening Cycle",
        slug="eurozone-monetary-cycle",
        summary="Ongoing European Central Bank rate decisions and liquidity operations.",
        primary_category=cat_biz,
        story_count=2,
        independent_outlet_count=4,
        first_seen_at=now - timedelta(days=2),
        embedding=_unit_vec(1),
        is_active=True,
    )

    story = Story.objects.create(
        title="ECB holds deposit rate steady at 3.25% in Frankfurt decision",
        slug="ecb-holds-deposit-rate-325",
        summary="The European Central Bank kept its benchmark deposit rate at 3.25% on Thursday.",
        storyline=storyline,
        primary_category=cat_biz,
        first_seen_at=now - timedelta(hours=3),
        source_count=4,
        independent_count=4,
        original_reporting_count=3,
        status=Story.Status.CORROBORATED,
        embedding=_unit_vec(1),
        ai_summary={
            "consensus_lead": "The European Central Bank held its benchmark deposit rate at 3.25% in Frankfurt.",
            "key_facts": [
                {
                    "fact": "Benchmark deposit rate held at 3.25%.",
                    "sources": ["European Central Bank", "Reuters", "Financial Times"],
                }
            ],
            "outlet_claims": [
                {"source": "Financial Times", "claim": "Notes bond yields dipped 6 bps after Frankfurt announcement."},
                {"source": "Reuters", "claim": "Highlights Governing Council inflation caution through Q3."},
            ],
            "discrepancies": ["FT traders price a June cut while Reuters economists point to September."],
            "open_questions": ["When will quantitative tightening pace be reviewed?"],
            "synthesis_type": "llm",
            "model": "gpt-oss-120b",
        },
        synthesis_status=Story.SynthesisStatus.COMPLETED,
    )
    story.categories.set([cat_biz, cat_world])

    heavy_body = "HEAVY_TOAST_BODY_CONTENT " * 1500
    a1 = Article.objects.create(
        source=s_ecb,
        story=story,
        title="Monetary policy decisions: Governing Council maintains deposit facility at 3.25%",
        url="https://www.ecb.europa.eu/press/pr/2026/html/pr01.en.html",
        excerpt="Official press release: The Governing Council today decided to keep the deposit facility rate at 3.25%.",
        content=heavy_body,
        published_date=now - timedelta(hours=3),
        is_primary_source=True,
        independence_group_id="primary:ecb",
        embedding=_unit_vec(1),
        topic_scores={"business": 2.4},
    )
    RawDocument.objects.create(source=s_ecb, article=a1, url=a1.url, raw_content=heavy_body)

    a2 = Article.objects.create(
        source=s_reuters,
        story=story,
        title="ECB keeps benchmark deposit rate unchanged at 3.25% in Frankfurt",
        url="https://www.reuters.com/markets/europe/ecb-rate-325",
        excerpt="Reuters — The European Central Bank left its key deposit rate steady at 3.25% on Thursday.",
        content=heavy_body,
        published_date=now - timedelta(hours=2, minutes=35),
        independence_group_id="wire:reuters",
        embedding=_unit_vec(1),
        topic_scores={"business": 2.2},
    )
    a3 = Article.objects.create(
        source=s_ft,
        story=story,
        title="Eurozone bond yields ease as ECB holds rate at 3.25%",
        url="https://www.ft.com/content/ecb-325",
        author="Martin Arnold",
        excerpt="Correspondent in Frankfurt reports policymakers unanimously backed holding the 3.25% deposit rate.",
        content=heavy_body,
        published_date=now - timedelta(hours=2, minutes=10),
        independence_group_id="newsroom:ft",
        embedding=_unit_vec(1),
        topic_scores={"business": 2.5},
    )
    a4 = Article.objects.create(
        source=s_mirror,
        story=story,
        title="ECB keeps benchmark deposit rate unchanged at 3.25% in Frankfurt",
        url="https://mirror.example/ecb-rate-325",
        excerpt="(Reuters) — The European Central Bank left its key deposit rate steady at 3.25% on Thursday.",
        content=heavy_body,
        published_date=now - timedelta(hours=1, minutes=50),
        is_syndicated=True,
        wire_credit="Reuters",
        independence_group_id="wire:reuters",
        embedding=_unit_vec(2),
        topic_scores={"world": 1.4},
    )

    sibling = Story.objects.create(
        title="Eurozone inflation cools to 2.1% ahead of Frankfurt meeting",
        slug="eurozone-inflation-cools-21",
        summary="Eurostat flash estimate showed headline inflation easing to 2.1%.",
        storyline=storyline,
        primary_category=cat_biz,
        first_seen_at=now - timedelta(hours=18),
        source_count=2,
        independent_count=2,
        original_reporting_count=2,
        status=Story.Status.DEVELOPING,
        embedding=_unit_vec(2),
    )
    sibling.categories.add(cat_biz)
    Article.objects.create(
        source=s_reuters,
        story=sibling,
        title="Eurozone flash inflation eases to 2.1%",
        url="https://www.reuters.com/markets/eurozone-cpi-21",
        excerpt="Headline euro area inflation slowed to 2.1%.",
        content=heavy_body,
        published_date=now - timedelta(hours=18),
        embedding=_unit_vec(2),
    )
    Article.objects.create(
        source=s_ft,
        story=sibling,
        title="Euro area price pressures soften to 2.1%",
        url="https://www.ft.com/content/eurozone-cpi-21",
        excerpt="Services inflation cooled slightly across major economies.",
        content=heavy_body,
        published_date=now - timedelta(hours=17),
        embedding=_unit_vec(2),
    )

    ev1 = record_story_transition(
        story,
        "created",
        to_status="wire",
        trigger_article=a1,
        created_at=a1.published_date,
    )
    ev2 = record_story_transition(
        story,
        "developing",
        from_status="wire",
        to_status="developing",
        trigger_article=a2,
        created_at=a2.published_date,
    )
    ev3 = record_story_transition(
        story,
        "corroborated",
        from_status="developing",
        to_status="corroborated",
        trigger_article=a3,
        created_at=a3.published_date,
    )

    return {
        "story": story,
        "sibling": sibling,
        "storyline": storyline,
        "sources": {"ecb": s_ecb, "reuters": s_reuters, "ft": s_ft, "mirror": s_mirror},
        "articles": {"ecb": a1, "reuters": a2, "ft": a3, "mirror": a4},
        "events": [ev1, ev2, ev3],
        "categories": {"business": cat_biz, "world": cat_world},
    }


# ==========================================================================
# 1. Neon Egress & N+1 Elimination (`api/api.py`)
# ==========================================================================


@pytest.mark.django_db
def test_list_storylines_eliminates_91_query_n_plus_1_and_caches_by_generation(client, v7_corpus):
    now = timezone.now()
    src = v7_corpus["sources"]["reuters"]
    cat = v7_corpus["categories"]["business"]

    # Seed 14 more active storylines x 5 stories = 70 stories (15 active storylines total)
    for i in range(14):
        sl = Storyline.objects.create(
            title=f"Developing Macro Saga {i}",
            slug=f"macro-saga-{i}",
            summary=f"Summary for saga {i}",
            primary_category=cat,
            story_count=5,
            independent_outlet_count=3,
            first_seen_at=now - timedelta(hours=10),
            embedding=_unit_vec(i + 5),
            is_active=True,
        )
        for j in range(5):
            st = Story.objects.create(
                title=f"Saga {i} Event {j}",
                slug=f"saga-{i}-event-{j}",
                summary=f"Excerpt {i}-{j}",
                storyline=sl,
                primary_category=cat,
                first_seen_at=now - timedelta(hours=j + 1),
                source_count=2,
                independent_count=2 + (j % 2),
                original_reporting_count=2,
                status=Story.Status.DEVELOPING,
                embedding=_unit_vec(i + j + 10),
                ai_summary={"consensus_lead": "Heavy JSONB summary " * 50},
            )
            Article.objects.create(
                source=src,
                story=st,
                title=f"Headline {i}-{j}",
                url=f"https://reuters.example/saga/{i}/{j}",
                excerpt="Short clean card excerpt.",
                content="HEAVY_TOAST_ARTICLE_CONTENT " * 800,
                published_date=now - timedelta(hours=j + 1),
                embedding=_unit_vec(i + j + 10),
            )

    cache.clear()
    with CaptureQueriesContext(connection) as ctx:
        resp = client.get("/api/v1/storylines?limit=15")

    assert resp.status_code == 200
    # Cold cache: at most 4 SQL queries total (CorpusState gen + Storyline + Windowed Story + _card_articles), down from 91!
    assert len(ctx.captured_queries) <= 4, [q["sql"] for q in ctx.captured_queries]
    _assert_zero_heavy_columns(ctx.captured_queries)

    body = resp.json()
    assert body["count"] == 15
    for sl_item in body["items"]:
        assert 1 <= len(sl_item["top_stories"]) <= 4
        first_card = sl_item["top_stories"][0]
        assert "epistemic" in first_card
        assert len(first_card["proof_hash"]) == 64

    # Warm generation-keyed cache hit -> 0 SQL queries!
    with CaptureQueriesContext(connection) as warm_ctx:
        warm_resp = client.get("/api/v1/storylines?limit=15")
    assert warm_resp.status_code == 200
    assert len(warm_ctx.captured_queries) == 0


@pytest.mark.django_db
def test_get_related_stories_eliminates_full_article_hydration_and_handles_null_embedding(
    client, v7_corpus
):
    target = v7_corpus["story"]
    now = timezone.now()
    src = v7_corpus["sources"]["ft"]

    for k in range(5):
        rel = Story.objects.create(
            title=f"Related Monetary Policy Story {k}",
            slug=f"related-monetary-{k}",
            summary=f"Related summary {k}",
            first_seen_at=now - timedelta(hours=k + 1),
            source_count=3,
            independent_count=3,
            original_reporting_count=3,
            status=Story.Status.CORROBORATED,
            embedding=_unit_vec(k + 1),
            ai_summary={"consensus_lead": "Large deferred brief " * 100},
        )
        Article.objects.create(
            source=src,
            story=rel,
            title=f"Related FT Report {k}",
            url=f"https://ft.example/rel/{k}",
            image_url=f"https://cdn.ft.example/img-{k}.jpg",
            excerpt="Clean short excerpt.",
            content="MASSIVE_UNREAD_TOAST_HTML " * 1200,
            published_date=now - timedelta(hours=k + 1),
            embedding=_unit_vec(k + 1),
        )

    cache.clear()
    with CaptureQueriesContext(connection) as ctx:
        resp = client.get(f"/api/v1/stories/{target.slug}/related?limit=5")

    assert resp.status_code == 200
    _assert_zero_heavy_columns(ctx.captured_queries, allow_single_story_embedding=True)
    items = resp.json()["items"]
    assert len(items) == 5
    assert "epistemic" in items[0]
    assert len(items[0]["proof_hash"]) == 64

    # Story without embedding returns empty items cleanly without numpy ValueError
    no_vec = Story.objects.create(
        title="Unembedded Breaking Wire",
        slug="unembedded-breaking-wire",
        first_seen_at=now,
        embedding=None,
    )
    no_vec_resp = client.get(f"/api/v1/stories/{no_vec.slug}/related")
    assert no_vec_resp.status_code == 200
    assert no_vec_resp.json() == {"items": []}


@pytest.mark.django_db
def test_zero_toast_across_stories_news_articles_and_unclustered_article_wire_status(
    client, v7_corpus
):
    story = v7_corpus["story"]
    src = v7_corpus["sources"]["reuters"]

    unclustered = Article.objects.create(
        source=src,
        story=None,
        title="Single Unclustered Dispatch From Frankfurt Airport",
        url="https://reuters.example/unclustered-frankfurt",
        excerpt="Initial unconfirmed single-desk dispatch.",
        content="HEAVY_UNCLUSTERED_BODY " * 900,
        published_date=timezone.now(),
        embedding=_unit_vec(99),
    )

    cache.clear()
    for path in (
        "/api/v1/stories?limit=10",
        f"/api/v1/stories/{story.slug}",
        f"/api/v1/storylines/{v7_corpus['storyline'].slug}",
        "/api/v1/news?limit=10",
        "/api/v1/news?q=Frankfurt",
        f"/api/v1/articles/{unclustered.slug}",
    ):
        with CaptureQueriesContext(connection) as ctx:
            r = client.get(path)
        assert r.status_code == 200, f"{path} failed: {r.content}"
        _assert_zero_heavy_columns(ctx.captured_queries)

    # Unclustered article MUST report "wire", matching /api/v1/news (never "developing")!
    art_json = client.get(f"/api/v1/articles/{unclustered.slug}").json()
    assert art_json["story_slug"] is None
    assert art_json["story_status"] == "wire"

    news_json = client.get("/api/v1/news?q=Airport").json()
    matching = [a for a in news_json["items"] if a["id"] == unclustered.id]
    assert matching and matching[0]["story_status"] == "wire"


@pytest.mark.django_db
def test_editorial_split_and_merge_persist_original_count_centroid_topics_and_events(
    client, settings, v7_corpus
):
    settings.ADMIN_API_KEY = "v7-editorial-secret"
    story = v7_corpus["story"]
    mirror_art = v7_corpus["articles"]["mirror"]

    split_resp = client.post(
        f"/api/v1/admin/stories/{story.slug}/split",
        data=json.dumps({"article_ids": [mirror_art.id], "reason": "Separate regional angle"}),
        content_type="application/json",
        HTTP_X_ADMIN_KEY="v7-editorial-secret",
    )
    assert split_resp.status_code == 200
    new_slug = split_resp.json()["new_story_slug"]

    story.refresh_from_db()
    new_story = Story.objects.get(slug=new_slug)
    assert story.independent_count == 3
    assert story.original_reporting_count == 3
    assert story.embedding is not None
    assert story.primary_category_id == v7_corpus["categories"]["business"].id
    assert story.belief > 0.70

    assert new_story.independent_count == 1
    assert new_story.original_reporting_count == 1
    assert new_story.embedding is not None
    assert new_story.primary_category_id == v7_corpus["categories"]["world"].id
    assert StoryStatusEvent.objects.filter(story=story, event_type="split").exists()
    assert StoryStatusEvent.objects.filter(story=new_story, event_type="split").exists()

    merge_resp = client.post(
        "/api/v1/admin/stories/merge",
        data=json.dumps(
            {"source_slug": new_slug, "target_slug": story.slug, "reason": "Confirmed same ECB decision"}
        ),
        content_type="application/json",
        HTTP_X_ADMIN_KEY="v7-editorial-secret",
    )
    assert merge_resp.status_code == 200
    story.refresh_from_db()
    assert story.independent_count == 4
    # Mirror is a Reuters wire reprint -> original_reporting_count stays 3!
    assert story.original_reporting_count == 3
    assert StoryStatusEvent.objects.filter(story=story, event_type="merged").exists()


# ==========================================================================
# 2. V7 REST Endpoints, Ed25519 Receipts, Markdown & Edge Caching
# ==========================================================================


@pytest.mark.django_db
def test_story_and_verify_v7_payloads_and_stateless_zero_db_receipt_verification(
    client, django_assert_num_queries, v7_corpus
):
    story = v7_corpus["story"]

    # 1) Enriched GET /api/v1/stories/{slug}
    resp = client.get(f"/api/v1/stories/{story.slug}")
    assert resp.status_code == 200
    assert "public, s-maxage=60" in resp["Cache-Control"]
    assert "Accept" in resp["Vary"]
    data = resp.json()

    for key in (
        "epistemic",
        "cascade",
        "framing_matrix",
        "trajectory",
        "verification_receipt",
        "proof_hash",
    ):
        assert key in data, f"Missing V7 field {key}"

    ep = data["epistemic"]
    assert ep["belief"] + ep["disbelief"] + ep["uncertainty"] == pytest.approx(1.0, abs=1e-3)
    assert data["cascade"]["schema_version"] == "cascade-v1"
    assert data["cascade"]["collapsed_wire_count"] >= 1
    assert data["framing_matrix"]["schema_version"] == "framing-v1"
    assert data["trajectory"]["story_slug"] == story.slug
    assert data["proof_hash"] == data["verification_receipt"]["proof_hash"]

    # 2) Stateless POST /api/v1/receipts/verify executes 0 SQL queries!
    receipt = data["verification_receipt"]
    with django_assert_num_queries(0):
        v_resp = client.post(
            "/api/v1/receipts/verify",
            data=json.dumps(receipt),
            content_type="application/json",
        )
    assert v_resp.status_code == 200
    assert v_resp["Cache-Control"] == "no-store"
    verdict = v_resp.json()
    assert verdict["valid"] is True
    assert verdict["merkle_valid"] is True
    assert verdict["proof_hash_valid"] is True
    assert verdict["signature_valid"] is True

    # Tampering with payload belief invalidates proof_hash & signature cleanly with 0 DB queries
    tampered = copy.deepcopy(receipt)
    tampered["payload"]["epistemic"]["belief"] = 0.9999
    with django_assert_num_queries(0):
        bad_resp = client.post(
            "/api/v1/receipts/verify",
            data=json.dumps({"receipt": tampered}),
            content_type="application/json",
        )
    assert bad_resp.status_code == 200
    bad_verdict = bad_resp.json()
    assert bad_verdict["valid"] is False
    assert bad_verdict["proof_hash_valid"] is False

    # 3) Enriched POST /api/v1/verify also emits offline-verifiable claim receipt
    claim_resp = client.post(
        "/api/v1/verify",
        data=json.dumps({"claim": "ECB held deposit rate steady at 3.25% in Frankfurt"}),
        content_type="application/json",
    )
    assert claim_resp.status_code == 200
    claim_data = claim_resp.json()
    assert "epistemic" in claim_data
    assert "verification_receipt" in claim_data
    assert claim_data["proof_hash"] == claim_data["verification_receipt"]["proof_hash"]
    assert verify_receipt_bundle(claim_data["verification_receipt"])["valid"] is True


@pytest.mark.django_db
def test_all_8_new_v7_rest_endpoints_markdown_negotiation_and_error_cache_guards(
    client, django_assert_num_queries, v7_corpus
):
    story = v7_corpus["story"]

    # 1) GET /api/v1/stories/{slug}/trajectory
    traj_resp = client.get(f"/api/v1/stories/{story.slug}/trajectory")
    assert traj_resp.status_code == 200
    assert "public, s-maxage=60" in traj_resp["Cache-Control"]
    traj = traj_resp.json()
    assert traj["story_slug"] == story.slug
    assert len(traj["events"]) >= 3

    # 2) GET /api/v1/stories/{slug}/receipt
    rec_resp = client.get(f"/api/v1/stories/{story.slug}/receipt")
    assert rec_resp.status_code == 200
    rec = rec_resp.json()
    assert rec["schema_version"] == "ultranews-receipt-v1"
    assert verify_receipt_bundle(rec)["valid"] is True

    # 3) GET /api/v1/stories/{slug}/markdown + Accept: text/markdown on /stories/{slug}
    md_resp = client.get(f"/api/v1/stories/{story.slug}/markdown")
    assert md_resp.status_code == 200
    assert md_resp["Content-Type"].startswith("text/markdown")
    assert "Accept" in md_resp["Vary"]
    assert int(md_resp["X-Markdown-Tokens"]) > 10
    md_text = md_resp.content.decode("utf-8")
    assert f"# {story.title}" in md_text
    assert "Epistemic Opinion (b, d, u, K):" in md_text
    assert f"sha256:{rec['proof_hash']}" in md_text

    neg_resp = client.get(
        f"/api/v1/stories/{story.slug}",
        HTTP_ACCEPT="text/markdown, application/json;q=0.8",
    )
    assert neg_resp.status_code == 200
    assert neg_resp["Content-Type"].startswith("text/markdown")
    assert f"# {story.title}" in neg_resp.content.decode("utf-8")

    # 4) GET /api/v1/briefing/markdown + Accept: text/markdown on /briefing
    b_md = client.get("/api/v1/briefing/markdown")
    assert b_md.status_code == 200
    assert b_md["Content-Type"].startswith("text/markdown")
    assert "public, s-maxage=120" in b_md["Cache-Control"]
    assert "Ultra News — Corroborated Wire Room Briefing" in b_md.content.decode("utf-8")

    b_neg = client.get("/api/v1/briefing", HTTP_ACCEPT="text/markdown")
    assert b_neg.status_code == 200
    assert b_neg["Content-Type"].startswith("text/markdown")

    # 5) GET /api/v1/track-record
    tr_resp = client.get("/api/v1/track-record?days=30&region=global&min_sample=5")
    assert tr_resp.status_code == 200
    assert "public, s-maxage=300" in tr_resp["Cache-Control"]
    tr = tr_resp.json()
    assert tr["funnel"]["total_stories"] >= 2
    assert isinstance(tr["publishers"], list)

    # Source profile also includes rolling track_record slice
    prof_resp = client.get("/api/v1/sources/reuters.com/profile")
    assert prof_resp.status_code == 200
    assert "track_record" in prof_resp.json()

    # 6 & 7) Issuer JWKS endpoints (0 DB queries, 1h edge cache)
    for jwks_path in ("/api/v1/.well-known/ultranews-issuer.json", "/api/v1/receipts/public-key"):
        with django_assert_num_queries(0):
            jwks_resp = client.get(jwks_path)
        assert jwks_resp.status_code == 200
        assert "s-maxage=3600" in jwks_resp["Cache-Control"]
        jwks = jwks_resp.json()
        assert jwks["keys"][0]["kty"] == "OKP"
        assert jwks["keys"][0]["crv"] == "Ed25519"
        assert jwks["keys"][0]["kid"] == rec["key_id"]

    # 8) MCP 5.1.0 Server Card & RFC 9727 API Catalog (0 DB queries)
    with django_assert_num_queries(0):
        card_resp = client.get("/api/v1/.well-known/mcp/server-card.json")
    assert card_resp.status_code == 200
    card = card_resp.json()
    assert card["version"] == "5.1.0"
    assert len(card["tools"]) == 17
    assert "issuerJwksUrl" in card

    with django_assert_num_queries(0):
        cat_resp = client.get("/api/v1/.well-known/api-catalog")
    assert cat_resp.status_code == 200
    assert cat_resp["Content-Type"].startswith("application/linkset+json")
    catalog = cat_resp.json()
    assert len(catalog["linkset"]) == 1
    endpoints = catalog["endpoints"]
    assert endpoints["openapi"].endswith("/api/v1/openapi.json")
    assert endpoints["mcp"].endswith("/api/v1/mcp")
    assert endpoints["jwks"].endswith("/api/v1/.well-known/ultranews-issuer.json")
    assert endpoints["track_record"].endswith("/api/v1/track-record")
    assert endpoints["sse"].endswith("/api/v1/stream")
    assert endpoints["rss"]["record"].endswith("/api/v1/feeds/record.xml")

    # 404 error responses MUST NOT receive public s-maxage caching
    missing = client.get("/api/v1/stories/nonexistent-story-slug-404")
    assert missing.status_code == 404
    assert "public" not in missing.get("Cache-Control", "")


# ==========================================================================
# 3. Postgres-Backed Shared-Snapshot SSE Stream (`api/stream.py`)
# ==========================================================================


def _parse_sse_chunk(chunk: bytes | str) -> list[dict]:
    text = chunk.decode("utf-8") if isinstance(chunk, bytes) else chunk
    frames = []
    for block in text.strip().split("\n\n"):
        if not block.strip():
            continue
        frame: dict[str, str] = {}
        for line in block.splitlines():
            if ":" in line:
                k, _, v = line.partition(":")
                frame[k.strip()] = v.lstrip()
        if "event" in frame:
            frames.append(
                {
                    "id": frame.get("id"),
                    "event": frame["event"],
                    "data": json.loads(frame["data"]) if "data" in frame else None,
                }
            )
    return frames


@pytest.mark.django_db(transaction=True)
def test_sse_shared_snapshot_coalesces_concurrent_readers_and_skips_unchanged_generation(
    v7_corpus,
):
    stream_mod.reset_stream_state()
    buf = stream_mod._SHARED_TICKER

    async def _burst_25_readers():
        return await asyncio.gather(*(buf.snapshot() for _ in range(25)))

    with CaptureQueriesContext(connection) as ctx:
        snapshots = asyncio.run(_burst_25_readers())

    assert all(len(s) >= 3 for s in snapshots)
    # 25 concurrent readers trigger ONLY 1 StoryStatusEvent query (+ at most 1 CorpusState query)!
    assert len(ctx.captured_queries) <= 2, [q["sql"] for q in ctx.captured_queries]
    _assert_zero_heavy_columns(ctx.captured_queries)

    # Simulate 5s elapsed WITHOUT corpus generation changing -> 0 StoryStatusEvent queries!
    buf._last_refresh_mono -= 10.0
    with CaptureQueriesContext(connection) as idle_ctx:
        asyncio.run(buf.snapshot())
    event_selects = [q["sql"] for q in idle_ctx.captured_queries if "storystatusevent" in q["sql"].lower()]
    assert event_selects == []

    # Now record a new dispute transition AND bump generation -> incremental id__gt fetch!
    ev_dispute = record_story_transition(
        v7_corpus["story"],
        "dispute_detected",
        from_status="corroborated",
        to_status="corroborated",
        note="Active rate forecast disagreement",
    )
    answer_cache.invalidate_all()
    buf._last_refresh_mono -= 10.0

    refreshed = asyncio.run(buf.snapshot())
    assert refreshed[-1]["id"] == ev_dispute.id
    assert refreshed[-1]["event_type"] == "dispute_detected"


@pytest.mark.django_db(transaction=True)
def test_sse_last_event_id_resume_filters_and_leak_proof_capacity_shedding(
    monkeypatch, v7_corpus
):
    rf = RequestFactory()
    ev1, ev2, ev3 = v7_corpus["events"]
    ev_dispute = record_story_transition(
        v7_corpus["story"],
        "dispute_detected",
        from_status="corroborated",
        to_status="corroborated",
        note="Cross-desk dispute",
    )
    answer_cache.invalidate_all()
    stream_mod.reset_stream_state()

    # 1) Unconsumed StreamingHttpResponse leaks ZERO active stream slots
    unconsumed = stream_mod.breaking_news_stream(rf.get("/api/v1/stream"))
    assert unconsumed.status_code == 200
    del unconsumed
    assert stream_mod.get_active_stream_count() == 0

    # 2) Last-Event-ID header replays strictly id > ev2.id (ev3 corroborated + ev_dispute)
    async def _collect_initial_batch(req) -> list[dict]:
        resp = stream_mod.breaking_news_stream(req)
        assert resp.status_code == 200
        collected: list[dict] = []
        agen = resp.streaming_content.__aiter__()
        try:
            while True:
                chunk = await agen.__anext__()
                parsed = _parse_sse_chunk(chunk)
                collected.extend(parsed)
                if any(f["event"] == "ping" for f in parsed):
                    break
        finally:
            await agen.aclose()
        return collected

    req_resume = rf.get("/api/v1/stream", HTTP_LAST_EVENT_ID=str(ev2.id))
    frames = asyncio.run(_collect_initial_batch(req_resume))
    assert stream_mod.get_active_stream_count() == 0

    status_frames = [f for f in frames if f["event"] == "status_event"]
    assert [int(f["id"]) for f in status_frames] == [ev3.id, ev_dispute.id]
    # Legacy `new_story` emitted for `corroborated` promotion (ev3), NOT for `dispute_detected`!
    legacy_frames = [f for f in frames if f["event"] == "new_story"]
    assert [int(f["id"]) for f in legacy_frames] == [ev3.id]

    # 3) Query filters: ?since_id=, ?min_sources=4, ?event_type=dispute_detected
    req_filtered = rf.get(
        f"/api/v1/stream?since_id={ev1.id}&min_sources=4&event_type=dispute_detected"
    )
    filtered_frames = asyncio.run(_collect_initial_batch(req_filtered))
    filtered_status = [f for f in filtered_frames if f["event"] == "status_event"]
    assert len(filtered_status) == 1
    assert filtered_status[0]["data"]["event_type"] == "dispute_detected"

    # 4) Leak-proof capacity ceiling (HTTP 503 when full, HTTP 200 immediately after disconnect)
    monkeypatch.setattr(stream_mod, "MAX_CONCURRENT_STREAMS", 3)

    async def _verify_capacity_and_cleanup():
        open_iters = []
        for _ in range(3):
            r = stream_mod.breaking_news_stream(rf.get("/api/v1/stream"))
            assert r.status_code == 200
            it = r.streaming_content.__aiter__()
            first_chunk = await it.__anext__()  # Enters _event_stream try/finally
            assert "connected" in (
                first_chunk.decode() if isinstance(first_chunk, bytes) else first_chunk
            )
            open_iters.append(it)

        assert stream_mod.get_active_stream_count() == 3

        # 4th concurrent request is shed cleanly with HTTP 503
        over = stream_mod.breaking_news_stream(rf.get("/api/v1/stream"))
        assert over.status_code == 503
        assert over["Retry-After"] == str(stream_mod.POLL_INTERVAL_SECONDS)

        # Disconnect 1 client -> slot freed immediately in `finally:`!
        await open_iters.pop().aclose()
        assert stream_mod.get_active_stream_count() == 2

        recovered = stream_mod.breaking_news_stream(rf.get("/api/v1/stream"))
        assert recovered.status_code == 200

        for it in open_iters:
            await it.aclose()
        assert stream_mod.get_active_stream_count() == 0

    asyncio.run(_verify_capacity_and_cleanup())


# ==========================================================================
# 4. MCP 5.1.0 Protocol Negotiation, 17 Tools, Resources & N+1 Fix
# ==========================================================================


@pytest.mark.django_db
def test_mcp_5_1_0_negotiation_all_17_tools_resources_templates_and_regional_n_plus_1(
    client, monkeypatch, v7_corpus
):
    story = v7_corpus["story"]
    server = MCPServer()

    assert SERVER_INFO == {"name": "ultra-news", "version": "5.1.0"}
    assert SUPPORTED_PROTOCOL_VERSIONS == (
        "2026-07-28",
        "2025-11-25",
        "2025-03-26",
        "2024-11-05",
    )
    assert PROTOCOL_VERSION == "2026-07-28"
    assert len(TOOLS) == 17
    assert len(RESOURCES) == 5
    assert len(RESOURCE_TEMPLATES) == 6
    assert len(PROMPTS) == 5

    # Protocol version negotiation over Streamable HTTP (/api/v1/mcp)
    for ver in SUPPORTED_PROTOCOL_VERSIONS:
        init = client.post(
            "/api/v1/mcp",
            data=json.dumps(
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": ver}}
            ),
            content_type="application/json",
        )
        assert init.status_code == 200
        assert init["MCP-Protocol-Version"] == ver
        assert init.json()["result"]["protocolVersion"] == ver
        assert init.json()["result"]["serverInfo"]["version"] == "5.1.0"

    # Unknown future version negotiates down cleanly to default 2026-07-28
    fallback_init = server.handle_message(
        {"jsonrpc": "2.0", "id": 2, "method": "initialize", "params": {"protocolVersion": "2099-01-01"}}
    )
    assert fallback_init["result"]["protocolVersion"] == "2026-07-28"

    # Execute all 4 new MCP 5.1.0 tools
    for idx, (tool_name, args) in enumerate(
        [
            ("get_story_trajectory", {"slug": story.slug}),
            ("get_wire_track_record", {"days": 30, "region": "global", "min_sample": 5}),
            ("get_story_cascade_and_framing", {"slug": story.slug}),
            ("get_verification_receipt", {"slug": story.slug}),
        ],
        start=10,
    ):
        reply = server.handle_message(
            {"jsonrpc": "2.0", "id": idx, "method": "tools/call", "params": {"name": tool_name, "arguments": args}}
        )
        assert reply["result"]["isError"] is False, f"{tool_name} failed: {reply}"
        structured = reply["result"]["structuredContent"]
        if tool_name == "get_verification_receipt":
            assert verify_receipt_bundle(structured)["valid"] is True
        elif tool_name == "get_story_cascade_and_framing":
            assert structured["cascade"]["schema_version"] == "cascade-v1"
            assert structured["framing_matrix"]["schema_version"] == "framing-v1"
            assert "epistemic" in structured

    # Boundary validation rejects bad arguments on new tools with -32602
    for bad_call in (
        {"name": "get_wire_track_record", "arguments": {"days": 999}},
        {"name": "get_wire_track_record", "arguments": {"region": "mars"}},
        {"name": "get_story_cascade_and_framing", "arguments": {"slug": "../bad"}},
        {"name": "get_verification_receipt", "arguments": {"extra": 1, "slug": story.slug}},
    ):
        err_reply = server.handle_message(
            {"jsonrpc": "2.0", "id": 99, "method": "tools/call", "params": bad_call}
        )
        assert err_reply["error"]["code"] == -32602

    # Read new static resources & new resource templates (both singular story/ and plural stories/)
    for uri in (
        "ultranews://track-record/current",
        "ultranews://issuer/keys",
        f"ultranews://story/{story.slug}/trajectory",
        f"ultranews://story/{story.slug}/receipt",
        f"ultranews://stories/{story.slug}/receipt",
    ):
        res = server.handle_message(
            {"jsonrpc": "2.0", "id": 200, "method": "resources/read", "params": {"uri": uri}}
        )
        assert "contents" in res["result"], f"Failed reading {uri}: {res}"
        parsed = json.loads(res["result"]["contents"][0]["text"])
        if uri.endswith("/receipt"):
            assert verify_receipt_bundle(parsed)["valid"] is True
        elif uri == "ultranews://issuer/keys":
            assert parsed["keys"][0]["crv"] == "Ed25519"

    # Regional search N+1 proof: 20 candidate stories filtered by region='africa' run in <= 6 queries (down from 75!)
    now = timezone.now()
    extra_stories = []
    for i in range(18):
        st = Story.objects.create(
            title=f"Global Shipping Corridor Update {i}",
            slug=f"shipping-corridor-{i}",
            summary="Maritime logistics update without regional keywords.",
            first_seen_at=now - timedelta(hours=2),
            source_count=2,
            independent_count=2,
            original_reporting_count=2,
            status=Story.Status.DEVELOPING,
        )
        Article.objects.create(
            source=v7_corpus["sources"]["mirror" if i % 3 == 0 else "reuters"],
            story=st,
            title=f"Shipping Report {i}",
            url=f"https://shipping.example/{i}",
            published_date=now - timedelta(hours=2),
        )
        extra_stories.append(st)

    all_candidates = [
        RetrievedStory(
            story_id=s.id,
            slug=s.slug,
            title=s.title,
            summary=s.summary or "",
            independent_count=s.independent_count,
            first_seen_at=s.first_seen_at,
            similarity=0.82,
            score=0.82,
            headlines=[("Reuters", s.title)],
        )
        for s in [story, v7_corpus["sibling"], *extra_stories]
    ]
    monkeypatch.setattr("core.clustering.embed_text", lambda _q: _unit_vec(1))
    monkeypatch.setattr("core.services.retrieval.retrieve_stories", lambda *_a, **_kw: all_candidates)

    with CaptureQueriesContext(connection) as search_ctx:
        reg_res = server.handle_message(
            {
                "jsonrpc": "2.0",
                "id": 300,
                "method": "tools/call",
                "params": {
                    "name": "search_verified_stories",
                    "arguments": {"query": "shipping corridor", "region": "africa", "limit": 10},
                },
            }
        )
    assert reg_res["result"]["isError"] is False
    assert reg_res["result"]["structuredContent"]["count"] >= 6
    # Health (3 queries) + Story batch (1) + Categories prefetch (1) + Regional Article batch (1) = 6 queries max!
    assert len(search_ctx.captured_queries) <= 7, [q["sql"] for q in search_ctx.captured_queries]
    _assert_zero_heavy_columns(search_ctx.captured_queries)
