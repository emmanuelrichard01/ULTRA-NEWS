"""
Model Context Protocol (MCP) server for Ultra News — stdio + Streamable HTTP.

Exposes Ultra News's corroborated story graph, discrepancy briefs, wire-copy
syndication analysis, and Source Trust Graph directly to AI coding/research
agents (Claude Desktop, Cursor, Antigravity, Codex, etc.) with zero additional
runtime dependencies.

Transports:
  - Local stdio: `python manage.py run_mcp`
  - Remote Streamable HTTP: `POST /api/v1/mcp` (`GET /api/v1/mcp` for discovery)

Design notes:
  - Read-only by construction: agents can query verified clusters, check claim
    corroboration, read dossiers, and inspect source health/trust, but cannot
    mutate database rows.
  - Every tool response distinguishes `independent_count` (distinct publishers)
    from `original_reporting_count` (non-syndicated original reports), and
    explicitly flags single-source unconfirmed stories so downstream agents
    never launder a lone report into an established fact.
  - Pure JSON-RPC 2.0 handler (`MCPServer.handle_message` / `handle_payload`)
    is decoupled from transport I/O so both stdio and HTTP share one tested
    implementation.
"""
from __future__ import annotations

import json
import logging
import sys
from datetime import timedelta
from typing import Any, TextIO

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger(__name__)

SUPPORTED_PROTOCOL_VERSIONS = ("2025-03-26", "2024-11-05")
PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0]
SERVER_INFO = {
    "name": "ultra-news",
    "version": "4.0.0",
}

TOOLS: list[dict[str, Any]] = [
    {
        "name": "get_wire_briefing",
        "description": (
            "Return today's corroborated Wire Room Briefing: stories confirmed by at least "
            "two independent newsrooms, with independent outlet counts, original vs wire-reprint "
            "breakdown, cited overview, and fastest-moving stories to watch."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
    },
    {
        "name": "search_verified_stories",
        "description": (
            "Search the Ultra News corroborated story graph by semantic query, topic, or "
            "minimum independent outlet count. Returns ranked story clusters with corroboration "
            "and wire-syndication counts."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Natural-language search query (e.g. 'central bank rates' or 'Sudan ceasefire').",
                },
                "topic": {
                    "type": "string",
                    "description": "Optional topic slug filter (world, politics, business, tech, science, climate, health, culture, sports).",
                },
                "min_independent": {
                    "type": "integer",
                    "minimum": 1,
                    "default": 1,
                    "description": "Minimum distinct independent publishers (2 = confirmed, 3+ = corroborated).",
                },
                "hours": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 720,
                    "description": "Optional lookback window in hours.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 25,
                    "default": 8,
                },
            },
            "additionalProperties": False,
        },
    },
    {
        "name": "get_story_dossier",
        "description": (
            "Fetch the complete verification dossier for a story by slug: consensus lead, "
            "key facts with outlet attribution, explicit contradictions/discrepancies, "
            "open questions, primary-source alignment, original vs wire-reprint counts, "
            "and every contributing article."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "description": "Story slug from search_verified_stories or get_wire_briefing.",
                },
            },
            "required": ["slug"],
            "additionalProperties": False,
        },
    },
    {
        "name": "check_claim_corroboration",
        "description": (
            "Check how well a breaking headline or claim is corroborated across independent "
            "newsrooms in the Wire Room. Returns a structured verification status "
            "(corroborated | developing | single_source_unconfirmed | not_seen_on_wire), "
            "a syndication warning when outlets are mostly reprinting wire copy, and matched stories."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "claim": {
                    "type": "string",
                    "description": "Headline or factual claim to check against clustered reporting.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 10,
                    "default": 5,
                },
            },
            "required": ["claim"],
            "additionalProperties": False,
        },
    },
    {
        "name": "list_source_trust",
        "description": (
            "List active news and primary sources with ingestion health and Trust Graph "
            "metrics (articles_broken_first, corroboration_rate, publisher_domain, source_type)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "source_type": {
                    "type": "string",
                    "enum": ["news", "primary"],
                    "description": "Optional filter: 'primary' for official gov/central-bank/regulator feeds, 'news' for outlets.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 100,
                    "default": 50,
                },
            },
            "additionalProperties": False,
        },
    },
]

RESOURCES: list[dict[str, Any]] = [
    {
        "uri": "ultranews://briefing/latest",
        "name": "Latest Corroborated Briefing",
        "description": "Current hourly briefing of stories confirmed by at least two independent newsrooms.",
        "mimeType": "application/json",
    },
    {
        "uri": "ultranews://sources/trust",
        "name": "Source Registry & Trust Graph",
        "description": "Active news and primary sources with publisher domains and corroboration metrics.",
        "mimeType": "application/json",
    },
]


def _site_url() -> str:
    return (getattr(settings, "SITE_URL", "") or "http://localhost:3000").rstrip("/")


def _story_summary_dict(story) -> dict[str, Any]:
    from core.topics import topic_slugs

    ind = story.independent_count
    orig = min(getattr(story, "original_reporting_count", ind), ind)
    return {
        "slug": story.slug,
        "url": f"{_site_url()}/story/{story.slug}",
        "title": story.title,
        "status": story.status,
        "independent_count": ind,
        "original_reporting_count": orig,
        "wire_reprints": max(ind - orig, 0),
        "source_count": story.source_count,
        "first_seen_at": story.first_seen_at.isoformat(),
        "last_updated_at": story.last_updated_at.isoformat(),
        "categories": topic_slugs(story),
        "summary": story.summary or "",
    }


def _tool_get_wire_briefing(_args: dict[str, Any]) -> dict[str, Any]:
    from core.services.briefing import build_briefing

    return build_briefing()


def _tool_search_verified_stories(args: dict[str, Any]) -> dict[str, Any]:
    from core.clustering import embed_text
    from core.models import Story
    from core.services.retrieval import retrieve_stories

    query = str(args.get("query") or "").strip()
    topic = str(args.get("topic") or "").strip().lower()
    min_independent = max(1, int(args.get("min_independent") or 1))
    hours = args.get("hours")
    limit = max(1, min(25, int(args.get("limit") or 8)))

    if query:
        vec = embed_text(query)
        if vec is not None:
            retrieved = retrieve_stories(vec, limit=max(limit * 3, 12), query=query)
            story_ids = [r.story_id for r in retrieved]
            by_id = {
                s.id: s
                for s in Story.objects.filter(id__in=story_ids).prefetch_related("categories")
            }
            cutoff = (
                timezone.now() - timedelta(hours=int(hours))
                if hours is not None else None
            )
            results = []
            for r in retrieved:
                story = by_id.get(r.story_id)
                if not story:
                    continue
                if story.independent_count < min_independent:
                    continue
                if cutoff and story.first_seen_at < cutoff:
                    continue
                item = _story_summary_dict(story)
                if topic and topic not in item["categories"]:
                    continue
                item["similarity"] = round(r.similarity, 4)
                item["outlets"] = r.outlets[:6]
                results.append(item)
                if len(results) >= limit:
                    break
            return {"query": query, "count": len(results), "stories": results}

    # Structured filter / keyword fallback (when no query or embeddings unavailable)
    qs = Story.objects.prefetch_related("categories").filter(
        independent_count__gte=min_independent
    )
    if topic:
        qs = qs.filter(categories__slug__iexact=topic)
    if hours is not None:
        qs = qs.filter(first_seen_at__gte=timezone.now() - timedelta(hours=int(hours)))
    if query:
        qs = qs.filter(title__icontains=query)

    stories = list(qs.order_by("-independent_count", "-first_seen_at")[:limit])
    return {
        "query": query or None,
        "count": len(stories),
        "stories": [_story_summary_dict(s) for s in stories],
    }


def _tool_get_story_dossier(args: dict[str, Any]) -> dict[str, Any]:
    from core.models import Source, Story

    slug = str(args.get("slug") or "").strip()
    if not slug:
        return {"error": "slug is required"}

    story = Story.objects.prefetch_related("categories").filter(slug=slug).first()
    if not story:
        return {"error": f"Story '{slug}' not found"}

    articles = list(
        story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
        .select_related("source")
        .order_by("published_date", "id")
    )

    dossier = _story_summary_dict(story)
    dossier["ai_summary"] = story.ai_summary
    dossier["synthesis_status"] = story.synthesis_status
    dossier["has_primary_source"] = any(
        a.source.source_type == Source.SourceType.PRIMARY for a in articles
    )
    dossier["articles"] = [
        {
            "title": a.title,
            "url": a.url,
            "excerpt": a.excerpt,
            "published_date": a.published_date.isoformat(),
            "outlet": a.source.name,
            "publisher_domain": a.source.publisher_domain or a.source.name,
            "source_type": a.source.source_type,
            "is_primary_reporter": a.is_primary_source,
            "is_syndicated": a.is_syndicated,
            "wire_credit": a.wire_credit or None,
        }
        for a in articles
    ]
    return dossier


def _tool_check_claim_corroboration(args: dict[str, Any]) -> dict[str, Any]:
    from core.clustering import embed_text
    from core.event_verifier import verify_event_match
    from core.models import Story
    from core.services.retrieval import retrieve_stories

    claim = str(args.get("claim") or "").strip()
    if not claim:
        return {"error": "claim is required"}
    limit = max(1, min(10, int(args.get("limit") or 5)))

    matched_rows: list[dict[str, Any]] = []
    vec = embed_text(claim)
    if vec is not None:
        candidates = retrieve_stories(vec, limit=max(limit * 2, 8), query=claim)
        by_id = {
            s.id: s
            for s in Story.objects.filter(id__in=[c.story_id for c in candidates]).prefetch_related("categories")
        }
        for cand in candidates:
            story = by_id.get(cand.story_id)
            if not story:
                continue
            verdict = verify_event_match(
                claim, story.title, cand.similarity, excerpt_b=story.summary or ""
            )
            if verdict.matched or cand.similarity >= 0.72:
                row = _story_summary_dict(story)
                row["raw_similarity"] = round(cand.similarity, 4)
                row["verified_event_match"] = verdict.matched
                row["verification_stage"] = verdict.stage
                row["outlets"] = cand.outlets[:6]
                matched_rows.append(row)
                if len(matched_rows) >= limit:
                    break
    else:
        # Lexical fallback when fastembed is unavailable.
        words = [w for w in claim.split() if len(w) > 3][:4]
        qs = Story.objects.prefetch_related("categories")
        for w in words:
            qs = qs.filter(title__icontains=w)
        for story in qs.order_by("-independent_count", "-first_seen_at")[:limit]:
            row = _story_summary_dict(story)
            row["verified_event_match"] = True
            matched_rows.append(row)

    verified = [m for m in matched_rows if m.get("verified_event_match")]
    lead = verified[0] if verified else (matched_rows[0] if matched_rows else None)

    if not lead or not verified:
        verdict_label = "not_seen_on_wire"
        note = "No verified matching story cluster found in the ingested wire corpus."
        syndication_warning = None
    else:
        ind = lead["independent_count"]
        orig = lead["original_reporting_count"]
        if ind >= 3:
            verdict_label = "corroborated"
        elif ind == 2:
            verdict_label = "developing"
        else:
            verdict_label = "single_source_unconfirmed"

        note = (
            f"Matched cluster carries {ind} independent publisher(s) "
            f"({orig} original, {ind - orig} wire reprint(s)). "
            "Corroboration measures agreement across newsrooms, not absolute truth."
        )
        syndication_warning = (
            f"Syndication notice: only {orig} of {ind} outlets contributed original reporting; "
            f"the remaining {ind - orig} appear to carry wire reprints."
            if orig < ind else None
        )

    return {
        "claim": claim,
        "verdict": verdict_label,
        "note": note,
        "syndication_warning": syndication_warning,
        "lead_match": lead,
        "related_matches": matched_rows,
    }


def _tool_list_source_trust(args: dict[str, Any]) -> dict[str, Any]:
    from django.db.models import Count

    from core.models import Source

    source_type = args.get("source_type")
    limit = max(1, min(100, int(args.get("limit") or 50)))

    qs = Source.objects.filter(is_active=True).annotate(article_count=Count("articles"))
    if source_type in (Source.SourceType.NEWS, Source.SourceType.PRIMARY):
        qs = qs.filter(source_type=source_type)

    rows = []
    for s in qs.order_by("-articles_broken_first", "-corroboration_rate", "name")[:limit]:
        rows.append({
            "name": s.name,
            "publisher_domain": s.publisher_domain or s.independence_key,
            "source_type": s.source_type,
            "url": s.url,
            "is_healthy": s.is_healthy,
            "consecutive_failures": s.consecutive_failures,
            "articles_broken_first": s.articles_broken_first,
            "corroboration_rate": round(s.corroboration_rate, 1),
            "article_count": s.article_count,
        })
    return {"count": len(rows), "sources": rows}


_TOOL_HANDLERS = {
    "get_wire_briefing": _tool_get_wire_briefing,
    "search_verified_stories": _tool_search_verified_stories,
    "get_story_dossier": _tool_get_story_dossier,
    "check_claim_corroboration": _tool_check_claim_corroboration,
    "list_source_trust": _tool_list_source_trust,
}


def capabilities_document(endpoint_url: str) -> dict[str, Any]:
    """Discovery metadata served on `GET /api/v1/mcp`."""
    return {
        "name": SERVER_INFO["name"],
        "version": SERVER_INFO["version"],
        "transport": "streamable-http",
        "endpoint": endpoint_url,
        "protocolVersions": list(SUPPORTED_PROTOCOL_VERSIONS),
        "readOnly": True,
        "tools": [
            {"name": t["name"], "description": t["description"]}
            for t in TOOLS
        ],
        "resources": [
            {"uri": r["uri"], "name": r["name"], "mimeType": r["mimeType"]}
            for r in RESOURCES
        ],
        "clientConfigExample": {
            "mcpServers": {
                "ultra-news": {
                    "url": endpoint_url,
                }
            }
        },
    }


class MCPServer:
    """Stateless JSON-RPC 2.0 dispatcher implementing MCP over stdio & HTTP."""

    def handle_payload(self, payload: Any) -> dict[str, Any] | list[dict[str, Any]] | None:
        """Dispatch a single JSON-RPC object or a JSON-RPC 2.0 batch array."""
        if isinstance(payload, dict):
            return self.handle_message(payload)
        if isinstance(payload, list):
            if not payload:
                return self._error(None, -32600, "Invalid Request: empty batch")
            replies = []
            for item in payload:
                if not isinstance(item, dict):
                    replies.append(self._error(None, -32600, "Invalid Request: batch item must be an object"))
                    continue
                reply = self.handle_message(item)
                if reply is not None:
                    replies.append(reply)
            return replies or None
        return self._error(None, -32600, "Invalid Request: JSON-RPC payload must be an object or array")

    def handle_message(self, msg: dict[str, Any]) -> dict[str, Any] | None:
        if not isinstance(msg, dict):
            return self._error(None, -32600, "Invalid Request")
        method = msg.get("method")
        req_id = msg.get("id")
        params = msg.get("params") or {}

        if not isinstance(method, str) or not method:
            return self._error(req_id, -32600, "Invalid Request: missing method")

        # Notifications carry no id and expect no reply.
        if req_id is None and method.startswith("notifications/"):
            return None

        if method == "initialize":
            requested = params.get("protocolVersion")
            negotiated = (
                requested if requested in SUPPORTED_PROTOCOL_VERSIONS else PROTOCOL_VERSION
            )
            return self._ok(req_id, {
                "protocolVersion": negotiated,
                "serverInfo": SERVER_INFO,
                "capabilities": {
                    "tools": {"listChanged": False},
                    "resources": {"subscribe": False, "listChanged": False},
                },
            })

        if method == "ping":
            return self._ok(req_id, {})

        if method == "tools/list":
            return self._ok(req_id, {"tools": TOOLS})

        if method == "tools/call":
            name = params.get("name")
            arguments = params.get("arguments") or {}
            handler = _TOOL_HANDLERS.get(name)
            if handler is None:
                return self._error(req_id, -32602, f"Unknown tool: {name}")
            try:
                payload = handler(arguments)
                is_err = isinstance(payload, dict) and set(payload.keys()) == {"error"}
                return self._ok(req_id, {
                    "content": [
                        {"type": "text", "text": json.dumps(payload, indent=2, default=str)}
                    ],
                    "isError": is_err,
                })
            except Exception as e:
                logger.exception("MCP tool %s failed", name)
                return self._ok(req_id, {
                    "content": [{"type": "text", "text": f"Tool error: {type(e).__name__}: {e}"}],
                    "isError": True,
                })

        if method == "resources/list":
            return self._ok(req_id, {"resources": RESOURCES})

        if method == "resources/read":
            uri = params.get("uri")
            if uri == "ultranews://briefing/latest":
                data = _tool_get_wire_briefing({})
            elif uri == "ultranews://sources/trust":
                data = _tool_list_source_trust({})
            else:
                return self._error(req_id, -32602, f"Unknown resource URI: {uri}")
            return self._ok(req_id, {
                "contents": [{
                    "uri": uri,
                    "mimeType": "application/json",
                    "text": json.dumps(data, indent=2, default=str),
                }]
            })

        return self._error(req_id, -32601, f"Method not found: {method}")

    @staticmethod
    def _ok(req_id: Any, result: dict[str, Any]) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "result": result}

    @staticmethod
    def _error(req_id: Any, code: int, message: str) -> dict[str, Any]:
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def serve_stdio(stdin: TextIO = sys.stdin, stdout: TextIO = sys.stdout) -> None:
    """Line-delimited JSON-RPC stdio transport loop."""
    server = MCPServer()
    for line in stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as e:
            reply = MCPServer._error(None, -32700, f"Parse error: {e}")
        else:
            reply = server.handle_payload(msg)
        if reply is not None:
            stdout.write(json.dumps(reply, default=str) + "\n")
            stdout.flush()
