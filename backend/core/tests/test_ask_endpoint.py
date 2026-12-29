from unittest.mock import patch

import pytest
from django.core.cache import cache
from ninja.testing import TestClient

from api.api import MAX_ASK_DAILY_REQUESTS, api


@pytest.fixture(autouse=True)
def clear_cache():
    cache.clear()

@pytest.mark.django_db
def test_ask_endpoint_query_validation():
    client = TestClient(api)
    
    # Test query exceeding MAX_ASK_QUERY_LENGTH (500 chars)
    long_query = "A" * 501
    response = client.post("/ask", json={"query": long_query})
    assert response.status_code == 422 # Pydantic schema validation failure

@pytest.mark.django_db
def test_ask_endpoint_circuit_breaker():
    client = TestClient(api)
    
    # Simulate daily limit reached by populating cache
    from datetime import datetime
    daily_key = f"ask:daily_requests:{datetime.now().strftime('%Y-%m-%d')}"
    cache.set(daily_key, MAX_ASK_DAILY_REQUESTS, timeout=86400)
    
    response = client.post("/ask", json={"query": "Valid test query"})
    assert response.status_code == 503
    assert "quota reached" in response.json().get("detail", "").lower()

@pytest.mark.django_db
def test_ask_endpoint_rate_limiter():
    client = TestClient(api)
    
    # Mock fastembed model to prevent real ML load during testing
    with patch("core.clustering.get_embedding_model") as mock_get_model:
        mock_model = mock_get_model.return_value
        mock_model.embed.return_value = [[0.1] * 384]
        
        # /ask has rate limit of 10 requests per minute
        for _ in range(10):
            response = client.post("/ask", json={"query": "What is happening with rates?"})
            assert response.status_code in [200, 400]
            
        # 11th request must be throttled
        response = client.post("/ask", json={"query": "What is happening with rates?"})
        assert response.status_code == 429
        assert response.json() == {"detail": "Too Many Requests"}


@pytest.mark.django_db
def test_event_streams_are_never_gzipped():
    """
    Django gzips an async streaming response chunk by chunk, emitting one gzip
    member per SSE event. Clients decode the first member and drop the rest, so
    /ask delivered its metadata and then nothing. Event streams go uncompressed.
    """
    from django.http import HttpResponse, StreamingHttpResponse
    from django.test import RequestFactory

    from core.middleware import StreamSafeGZipMiddleware

    async def events():
        yield "data: {}\n\n" * 50

    request = RequestFactory().get("/", HTTP_ACCEPT_ENCODING="gzip")
    middleware = StreamSafeGZipMiddleware(lambda r: None)

    sse = StreamingHttpResponse(events(), content_type="text/event-stream")
    assert not middleware.process_response(request, sse).has_header("Content-Encoding")

    # Everything else is still compressed.
    page = HttpResponse("x" * 1000, content_type="application/json")
    assert middleware.process_response(request, page)["Content-Encoding"] == "gzip"


# ==========================================================================
# Wire Room v2 endpoint tests (validation, filters, SSE streaming)
# ==========================================================================

@pytest.mark.django_db
def test_ask_endpoint_v2_schema_validation():
    client = TestClient(api)

    # Invalid mode rejected
    bad_mode = client.post("/ask", json={"query": "Rates?", "mode": "hallucinate"})
    assert bad_mode.status_code == 422

    # Out-of-range min_outlets rejected
    assert client.post("/ask", json={"query": "Rates?", "min_outlets": 0}).status_code == 422
    assert client.post("/ask", json={"query": "Rates?", "min_outlets": 11}).status_code == 422

    # History capped strictly at 5 turns (6 rejected, 5 accepted)
    six_turns = [{"q": f"Q{i}", "a": f"A{i}"} for i in range(6)]
    assert client.post("/ask", json={"query": "Follow up?", "history": six_turns}).status_code == 422

    five_turns = [{"q": f"Q{i}", "a": f"A{i}"} for i in range(5)]
    with patch("core.clustering.get_embedding_model") as mock_get_model:
        mock_get_model.return_value.embed.return_value = [[0.1] * 384, [0.1] * 384]
        ok = client.post("/ask", json={"query": "Follow up?", "history": five_turns})
        assert ok.status_code == 200


@pytest.mark.django_db
def test_ask_endpoint_v2_filters_and_streams_stages_verification_and_followups():
    import json
    from datetime import timedelta

    from asgiref.sync import async_to_sync
    from django.test import Client as DjangoClient
    from django.utils import timezone

    from core.models import Article, Source, Story

    now = timezone.now()
    vec_rates = [0.8] + [0.0] * 383
    vec_port = [0.0, 0.8] + [0.0] * 382

    src_eu_1 = Source.objects.create(
        name="EuroWire", url="https://eurowire.example/rss",
        publisher_domain="eurowire.example", region="europe",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    src_eu_2 = Source.objects.create(
        name="London Daily", url="https://londondaily.example/rss",
        publisher_domain="londondaily.example", region="europe",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    src_eu_3 = Source.objects.create(
        name="Paris Mirror", url="https://parismirror.example/rss",
        publisher_domain="parismirror.example", region="europe",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    src_af = Source.objects.create(
        name="Lagos Dispatch", url="https://lagosdispatch.example/rss",
        publisher_domain="lagosdispatch.example", region="africa",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )

    eu_story = Story.objects.create(
        title="European central bank holds benchmark rate steady at 3.5%",
        slug="ecb-holds-rate-35",
        summary="European central bank policymakers kept the benchmark rate at 3.5%.",
        ai_summary={
            "open_questions": ["Will the bank cut rates in the next quarter?"],
            "discrepancies": ["Economists differ on the pace of inflation cooling."],
            "timeline": [{"when": "12:00 UTC", "event": "Rate hold announced.", "source": "EuroWire"}],
            "key_facts": [{"fact": "Benchmark rate kept at 3.5%.", "sources": ["EuroWire", "London Daily"]}],
        },
        first_seen_at=now - timedelta(hours=2),
        source_count=3,
        independent_count=3,
        original_reporting_count=2,
        status=Story.Status.CORROBORATED,
        embedding=vec_rates,
    )
    Article.objects.create(
        source=src_eu_1, story=eu_story,
        title="European central bank holds benchmark rate steady at 3.5%",
        url="https://eurowire.example/ecb-1",
        excerpt="The European central bank kept its benchmark rate at 3.5%.",
        published_date=now - timedelta(hours=2),
        embedding=vec_rates,
    )
    Article.objects.create(
        source=src_eu_2, story=eu_story,
        title="ECB pauses rate moves at 3.5% amid slower inflation",
        url="https://londondaily.example/ecb-2",
        excerpt="European central bank policymakers held interest rates steady at 3.5%.",
        published_date=now - timedelta(hours=1),
        embedding=vec_rates,
    )
    Article.objects.create(
        source=src_eu_3, story=eu_story,
        title="European central bank holds benchmark rate steady at 3.5%",
        url="https://parismirror.example/ecb-3",
        excerpt="(EuroWire) — The European central bank kept its benchmark rate at 3.5%.",
        published_date=now - timedelta(minutes=30),
        is_syndicated=True,
        wire_credit="EuroWire",
        independence_group_id="wire:eurowire",
        embedding=vec_rates,
    )

    af_story = Story.objects.create(
        title="Lagos central bank reviews local liquidity rules",
        slug="lagos-liquidity-rules",
        summary="Single-outlet report on Lagos liquidity review.",
        first_seen_at=now - timedelta(hours=1),
        source_count=1,
        independent_count=1,
        original_reporting_count=1,
        status=Story.Status.WIRE,
        embedding=vec_port,
    )
    Article.objects.create(
        source=src_af, story=af_story,
        title="Lagos central bank reviews local liquidity rules",
        url="https://lagosdispatch.example/cbn-1",
        excerpt="Central bank officials reviewed liquidity rules in Lagos.",
        published_date=now - timedelta(hours=1),
        embedding=vec_port,
    )

    async def _drain_stream(streaming_content):
        return [
            chunk.decode("utf-8") if isinstance(chunk, bytes) else chunk
            async for chunk in streaming_content
        ]

    def _parse_sse(resp):
        raw = "".join(async_to_sync(_drain_stream)(resp.streaming_content))
        parsed = []
        for line in raw.splitlines():
            if line.startswith("data: "):
                val = line[6:].strip()
                parsed.append("[DONE]" if val == "[DONE]" else json.loads(val))
        return parsed

    dj_client = DjangoClient()

    # 1. Verify mode + min_outlets=2 returns only corroborated EU story and emits verification + followups
    with patch("core.clustering.get_embedding_model") as mock_emb, \
            patch("core.services.llm.get_provider", return_value=None):
        mock_emb.return_value.embed.return_value = [vec_rates]
        resp = dj_client.post(
            "/api/v1/ask",
            data=json.dumps({
                "query": "European central bank holds benchmark rate steady at 3.5%",
                "mode": "verify",
                "min_outlets": 2,
                "region": "europe",
            }),
            content_type="application/json",
        )
        assert resp.status_code == 200
        assert resp["Content-Type"].startswith("text/event-stream")
        events = _parse_sse(resp)

    types = [e["type"] if isinstance(e, dict) else e for e in events]
    assert "stage" in types
    assert "metadata" in types
    assert "verification" in types
    assert "chunk" in types
    assert "followups" in types
    assert "done" in types
    assert events[-1] == "[DONE]"

    meta = next(e for e in events if isinstance(e, dict) and e["type"] == "metadata")
    assert [c["slug"] for c in meta["citations"]] == ["ecb-holds-rate-35"]
    assert meta["citations"][0]["original_reporting_count"] == 2
    assert meta["citations"][0]["wire_reprints"] == 1
    assert meta["citations"][0]["regions"] == ["europe"]
    assert meta["evidence_audit"]["min_outlets_applied"] == 2
    assert meta["evidence_audit"]["wire_reprints"] == 1

    # 2. Region=africa + min_outlets=3 yields clean empty JSON with inline not_seen_on_wire verification
    with patch("core.clustering.get_embedding_model") as mock_emb, \
            patch("core.services.llm.get_provider", return_value=None):
        mock_emb.return_value.embed.return_value = [vec_port]
        empty_resp = dj_client.post(
            "/api/v1/ask",
            data=json.dumps({
                "query": "Lagos central bank reviews local liquidity rules",
                "mode": "verify",
                "min_outlets": 3,
                "region": "africa",
            }),
            content_type="application/json",
        )
        assert empty_resp.status_code == 200
        body = empty_resp.json()
        assert body["citations"] == []
        assert body["evidence_audit"]["evidence_strength"] == "insufficient"
        assert body["evidence_audit"]["min_outlets_applied"] == 3
        assert body["verification"]["verdict"] == "not_seen_on_wire"
        assert "africa" in body["answer"].lower()

