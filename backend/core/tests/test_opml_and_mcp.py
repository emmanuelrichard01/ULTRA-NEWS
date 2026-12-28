"""
Tests for OPML 2.0 Bring-Your-Own-Feeds import/export and the stdio MCP server.
"""
import io
import json
from datetime import timedelta

import pytest
from django.core.management import call_command
from django.utils import timezone

from core.mcp import MCPServer, serve_stdio
from core.models import Article, Category, Source, Story
from core.opml import export_opml, import_opml_feeds, parse_opml

SAMPLE_OPML = """<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head><title>My Intelligence Feeds</title></head>
  <body>
    <outline text="Macro" title="Macro">
      <outline type="rss" text="Central Bank Feed" title="Central Bank Feed" xmlUrl="https://centralbank.example.org/rss.xml" />
      <outline type="rss" text="Duplicate Feed" xmlUrl="https://centralbank.example.org/rss.xml" />
      <outline type="rss" text="Bad Scheme" xmlUrl="file:///etc/passwd" />
    </outline>
    <outline type="rss" text="Tech Desk" xmlUrl="https://techdesk.example.com/feed" />
  </body>
</opml>
"""


def test_parse_opml_handles_folders_dedup_and_rejects_unsafe_schemes():
    feeds = parse_opml(SAMPLE_OPML)
    assert len(feeds) == 2
    assert feeds[0].name == "Central Bank Feed"
    assert feeds[0].folder == "Macro"
    assert feeds[1].name == "Tech Desk"


@pytest.mark.django_db
def test_opml_import_export_roundtrip_and_idempotency(tmp_path):
    opml_file = tmp_path / "feeds.opml"
    opml_file.write_text(SAMPLE_OPML, encoding="utf-8")

    # Dry run creates nothing.
    call_command("import_opml", str(opml_file), "--dry-run")
    assert Source.objects.count() == 0

    # Real import registers both feeds with derived publisher domains.
    call_command("import_opml", str(opml_file), "--source-type", "primary", "--skip-deep-fetch")
    assert Source.objects.count() == 2
    cb = Source.objects.get(url="https://centralbank.example.org/rss.xml")
    assert cb.source_type == Source.SourceType.PRIMARY
    assert cb.skip_deep_fetch is True
    assert cb.publisher_domain == "example.org"

    # Re-importing is idempotent.
    second = import_opml_feeds(parse_opml(SAMPLE_OPML))
    assert second["created_count"] == 0
    assert second["skipped_count"] == 2

    # Export produces valid OPML 2.0 that parses back to the exact same URLs.
    exported_xml = export_opml()
    reparsed = parse_opml(exported_xml)
    assert {f.url for f in reparsed} == {
        "https://centralbank.example.org/rss.xml",
        "https://techdesk.example.com/feed",
    }


# ==========================================================================
# MCP Server (JSON-RPC 2.0)
# ==========================================================================

@pytest.fixture
def mcp_corpus(db):
    now = timezone.now()
    cat_biz, _ = Category.objects.get_or_create(slug="business", defaults={"name": "Business"})
    s_fed = Source.objects.create(
        name="Federal Reserve", url="https://www.federalreserve.gov/feeds/press_all.xml",
        source_type=Source.SourceType.PRIMARY, trust_tier=Source.TrustTier.AUTO_PUBLISH,
        articles_broken_first=4, corroboration_rate=80.0,
    )
    s_bbc = Source.objects.create(
        name="BBC News", url="https://feeds.bbci.co.uk/news/rss.xml",
        source_type=Source.SourceType.NEWS, trust_tier=Source.TrustTier.AUTO_PUBLISH,
        articles_broken_first=2, corroboration_rate=60.0,
    )
    s_reprint = Source.objects.create(
        name="City Mirror", url="https://citymirror.example/rss",
        source_type=Source.SourceType.NEWS, trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )

    story = Story.objects.create(
        title="Federal Reserve holds benchmark rate steady at 4.25%",
        slug="fed-holds-rate-425",
        summary="The Federal Reserve left its policy rate unchanged at 4.25%.",
        first_seen_at=now - timedelta(hours=2),
        source_count=3,
        independent_count=3,
        original_reporting_count=2,
        status=Story.Status.CORROBORATED,
        ai_summary={
            "consensus_lead": "Three outlets report the Federal Reserve held rates at 4.25%.",
            "discrepancies": [],
            "open_questions": ["When will the first rate cut occur?"],
            "synthesis_type": "llm",
        },
        synthesis_status=Story.SynthesisStatus.COMPLETED,
    )
    story.categories.add(cat_biz)

    Article.objects.create(
        source=s_fed, story=story, title="FOMC issues statement holding target range at 4.25%",
        url="https://www.federalreserve.gov/newsevents/pressreleases/1.htm",
        excerpt="The Committee decided to maintain the target range for the federal funds rate.",
        published_date=now - timedelta(hours=2), is_primary_source=True,
    )
    Article.objects.create(
        source=s_bbc, story=story, title="US Federal Reserve keeps interest rates steady at 4.25%",
        url="https://bbc.co.uk/news/fed-1",
        excerpt="The US central bank left borrowing costs unchanged on Wednesday.",
        published_date=now - timedelta(hours=1, minutes=40),
    )
    Article.objects.create(
        source=s_reprint, story=story, title="US Federal Reserve keeps interest rates steady at 4.25%",
        url="https://citymirror.example/fed-1",
        excerpt="(AP) — The US central bank left borrowing costs unchanged.",
        published_date=now - timedelta(hours=1, minutes=20),
        is_syndicated=True, wire_credit="AP",
    )
    return story


@pytest.mark.django_db
def test_mcp_protocol_lifecycle_and_all_tools(mcp_corpus):
    server = MCPServer()

    # 1. Initialize & notification
    init = server.handle_message({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2024-11-05"},
    })
    assert init["result"]["serverInfo"]["name"] == "ultra-news"
    assert server.handle_message({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None

    # 2. List tools & resources — all 5 legacy tools & 2 legacy resources stay intact
    tools_res = server.handle_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    tool_names = {t["name"] for t in tools_res["result"]["tools"]}
    legacy_tools = {
        "get_wire_briefing",
        "search_verified_stories",
        "get_story_dossier",
        "check_claim_corroboration",
        "list_source_trust",
    }
    assert legacy_tools.issubset(tool_names)
    assert len(tool_names) >= 13

    res_list = server.handle_message({"jsonrpc": "2.0", "id": 3, "method": "resources/list"})
    res_uris = {r["uri"] for r in res_list["result"]["resources"]}
    assert {"ultranews://briefing/latest", "ultranews://sources/trust"}.issubset(res_uris)

    # 3. get_story_dossier returns full verification & syndication picture
    dossier_reply = server.handle_message({
        "jsonrpc": "2.0", "id": 4, "method": "tools/call",
        "params": {"name": "get_story_dossier", "arguments": {"slug": mcp_corpus.slug}},
    })
    assert dossier_reply["result"]["isError"] is False
    dossier = json.loads(dossier_reply["result"]["content"][0]["text"])
    assert dossier["independent_count"] == 3
    assert dossier["original_reporting_count"] == 2
    assert dossier["wire_reprints"] == 1
    assert dossier["has_primary_source"] is True
    assert len(dossier["articles"]) == 3

    # 4. search_verified_stories works with filters
    search_reply = server.handle_message({
        "jsonrpc": "2.0", "id": 5, "method": "tools/call",
        "params": {
            "name": "search_verified_stories",
            "arguments": {"topic": "business", "min_independent": 2},
        },
    })
    search_data = json.loads(search_reply["result"]["content"][0]["text"])
    assert search_data["count"] == 1
    assert search_data["stories"][0]["slug"] == mcp_corpus.slug

    # 5. list_source_trust filters primary sources cleanly
    trust_reply = server.handle_message({
        "jsonrpc": "2.0", "id": 6, "method": "tools/call",
        "params": {"name": "list_source_trust", "arguments": {"source_type": "primary"}},
    })
    trust_data = json.loads(trust_reply["result"]["content"][0]["text"])
    assert trust_data["count"] == 1
    assert trust_data["sources"][0]["name"] == "Federal Reserve"
    assert trust_data["sources"][0]["articles_broken_first"] == 4

    # 6. get_wire_briefing & resources/read
    briefing_reply = server.handle_message({
        "jsonrpc": "2.0", "id": 7, "method": "resources/read",
        "params": {"uri": "ultranews://briefing/latest"},
    })
    briefing = json.loads(briefing_reply["result"]["contents"][0]["text"])
    assert len(briefing["items"]) == 1

    # 7. Unknown tool returns JSON-RPC invalid params error
    err = server.handle_message({
        "jsonrpc": "2.0", "id": 8, "method": "tools/call",
        "params": {"name": "nonexistent_tool", "arguments": {}},
    })
    assert err["error"]["code"] == -32602


@pytest.mark.django_db
def test_mcp_stdio_transport_roundtrip():
    stdin = io.StringIO(
        json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}) + "\n"
        + "not valid json\n"
    )
    stdout = io.StringIO()
    serve_stdio(stdin=stdin, stdout=stdout)
    lines = [json.loads(line) for line in stdout.getvalue().strip().splitlines()]
    assert lines[0] == {"jsonrpc": "2.0", "id": 1, "result": {}}
    assert lines[1]["error"]["code"] == -32700


# ==========================================================================
# Streamable HTTP MCP endpoint (/api/v1/mcp)
# ==========================================================================

@pytest.mark.django_db
def test_mcp_http_discovery_cors_and_jsonrpc_lifecycle(client, mcp_corpus):
    # GET discovery document
    disc = client.get("/api/v1/mcp")
    assert disc.status_code == 200
    assert disc["Access-Control-Allow-Origin"] == "*"
    body = disc.json()
    assert body["name"] == "ultra-news"
    assert body["transport"] == "streamable-http"
    assert body["readOnly"] is True
    assert len(body["tools"]) >= 13
    assert {"get_wire_briefing", "search_verified_stories", "get_story_dossier", "check_claim_corroboration", "list_source_trust"}.issubset(
        {t["name"] for t in body["tools"]}
    )

    # OPTIONS CORS preflight — including real external-origin browser preflight
    opt = client.options(
        "/api/v1/mcp",
        HTTP_ORIGIN="https://inspector.modelcontextprotocol.io",
        HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST",
        HTTP_ACCESS_CONTROL_REQUEST_HEADERS="content-type, mcp-protocol-version",
    )
    assert opt.status_code == 204
    assert opt["Access-Control-Allow-Origin"] == "*"
    assert "POST" in opt["Access-Control-Allow-Methods"]
    assert "MCP-Protocol-Version" in opt["Access-Control-Allow-Headers"]

    # Unknown slug sets isError: True per MCP spec
    missing = client.post(
        "/api/v1/mcp",
        data=json.dumps({
            "jsonrpc": "2.0", "id": 99, "method": "tools/call",
            "params": {"name": "get_story_dossier", "arguments": {"slug": "no-such-story"}},
        }),
        content_type="application/json",
    )
    assert missing.status_code == 200
    assert missing.json()["result"]["isError"] is True

    # POST initialize
    init = client.post(
        "/api/v1/mcp",
        data=json.dumps({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26"},
        }),
        content_type="application/json",
    )
    assert init.status_code == 200
    assert init["MCP-Protocol-Version"] == "2025-03-26"
    assert init.json()["result"]["protocolVersion"] == "2025-03-26"

    # POST notification returns 202 Accepted with empty body
    notif = client.post(
        "/api/v1/mcp",
        data=json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
        content_type="application/json",
    )
    assert notif.status_code == 202
    assert notif.content == b""

    # POST JSON-RPC batch executes both tools/list and tools/call
    batch = client.post(
        "/api/v1/mcp",
        data=json.dumps([
            {"jsonrpc": "2.0", "id": 10, "method": "ping"},
            {
                "jsonrpc": "2.0", "id": 11, "method": "tools/call",
                "params": {"name": "get_story_dossier", "arguments": {"slug": mcp_corpus.slug}},
            },
        ]),
        content_type="application/json",
    )
    assert batch.status_code == 200
    replies = batch.json()
    assert len(replies) == 2
    assert replies[0] == {"jsonrpc": "2.0", "id": 10, "result": {}}
    dossier = json.loads(replies[1]["result"]["content"][0]["text"])
    assert dossier["slug"] == mcp_corpus.slug
    assert dossier["url"].endswith(f"/story/{mcp_corpus.slug}")
    assert dossier["original_reporting_count"] == 2
    assert dossier["wire_reprints"] == 1

    # Invalid JSON returns 400 + -32700
    bad = client.post("/api/v1/mcp", data="{broken", content_type="application/json")
    assert bad.status_code == 400
    assert bad.json()["error"]["code"] == -32700

    # Oversized batch rejected
    huge_batch = [{"jsonrpc": "2.0", "id": i, "method": "ping"} for i in range(15)]
    rej = client.post("/api/v1/mcp", data=json.dumps(huge_batch), content_type="application/json")
    assert rej.status_code == 400
    assert rej.json()["error"]["code"] == -32600


# ==========================================================================
# Topic & Personal Watchlist RSS feeds
# ==========================================================================

@pytest.mark.django_db
def test_topic_and_watchlist_rss_feeds(client, mcp_corpus):
    # Topic feed returns matching stories and includes original-vs-reprint split
    topic_res = client.get("/api/v1/feeds/topic/business.xml")
    assert topic_res.status_code == 200
    xml = topic_res.content.decode("utf-8")
    assert "Federal Reserve holds benchmark rate steady" in xml
    assert "2 original, 1 wire reprint" in xml

    # Unknown topic returns 404
    assert client.get("/api/v1/feeds/topic/nonexistent-beat.xml").status_code == 404

    # Watchlist feed filters by keyword + min_sources + original_only
    hit = client.get("/api/v1/feeds/watch.xml?q=Federal+Reserve&min_sources=2&original_only=1")
    assert hit.status_code == 200
    assert "Federal Reserve holds benchmark rate steady" in hit.content.decode("utf-8")

    # Requiring 3 original reports excludes the story (it has 3 independent, 2 original)
    miss = client.get("/api/v1/feeds/watch.xml?q=Federal+Reserve&min_sources=3&original_only=1")
    assert miss.status_code == 200
    assert "Federal Reserve holds benchmark rate steady" not in miss.content.decode("utf-8")

