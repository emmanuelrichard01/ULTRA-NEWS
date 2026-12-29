"""
Model Context Protocol (MCP) server for Ultra News — stdio + Streamable HTTP.

Exposes Ultra News's corroborated story graph, claim-level evidence ledger,
newsroom coverage comparison, dual event/publication timelines, corrections,
regional intelligence briefings, and multidimensional Source Trust Graph
directly to AI research and coding agents with zero external MCP SDK runtime
dependencies.

Transports:
  - Local stdio: `python manage.py run_mcp`
  - Remote Streamable HTTP: `POST /api/v1/mcp` (`GET /api/v1/mcp` for discovery)

Contract guarantees (v5.0.0 — 100% additive over v4.0.0):
  - Preserves protocol versions `2025-03-26` and `2024-11-05`.
  - Strictly read-only (`readOnly: True`): no database mutation endpoints.
  - Preserves all 5 legacy tools, both legacy resources, and exact 4 legacy
    claim status semantics (`corroborated`, `developing`,
    `single_source_unconfirmed`, `not_seen_on_wire` — never rendered as false).
  - Enforces strict server-boundary argument validation (enums, bounded strings,
    bounded integers, ISO-8601 date validation, max 365-day date windows)
    returning JSON-RPC `-32602` on invalid parameters.
  - Emits both human-readable JSON text (`content`) and `structuredContent`.
"""
from __future__ import annotations

import json
import logging
import re
import sys
from datetime import datetime, timedelta
from typing import Any, TextIO

from django.conf import settings
from django.utils import timezone

from core.services.evidence import METHODOLOGY_VERSION, SUPPORTED_REGIONS

logger = logging.getLogger(__name__)

SUPPORTED_PROTOCOL_VERSIONS = ("2025-03-26", "2024-11-05")
PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0]
SERVER_INFO = {
    "name": "ultra-news",
    "version": "5.0.0",
}

MAX_QUERY_LEN = 240
MAX_CLAIM_LEN = 500
MAX_SLUG_LEN = 200
MAX_DOMAIN_LEN = 255
MAX_DATE_RANGE_DAYS = 365
_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,199}$")
_VALID_TOPICS = frozenset({
    "world", "politics", "business", "tech", "science",
    "climate", "health", "culture", "sports",
})
_VALID_CORRECTION_REASONS = frozenset({
    "correction", "retraction", "title_update", "material_edit",
})


class MCPValidationError(ValueError):
    """Raised when a tool or prompt argument fails server-boundary validation."""


TOOLS: list[dict[str, Any]] = [
    # ------------------------------------------------------------------
    # Legacy 5 tools (strictly backward-compatible, additively enriched)
    # ------------------------------------------------------------------
    {
        "name": "get_wire_briefing",
        "title": "Get Wire Room Briefing",
        "description": (
            "Return today's corroborated Wire Room Briefing: stories confirmed by at least "
            "two independent newsrooms, with independent reporting-origin counts, original vs "
            "wire-reprint breakdown, coverage health, changes since the prior briefing, "
            "cited overview, and fastest-moving stories to watch."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "region": {
                    "type": "string",
                    "enum": list(SUPPORTED_REGIONS),
                    "description": "Optional regional edition (default 'global').",
                },
                "topic": {
                    "type": "string",
                    "enum": sorted(_VALID_TOPICS),
                    "description": "Optional topic filter.",
                },
                "hours": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 168,
                    "description": "Optional lookback window in hours (1–168).",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 25,
                    "default": 7,
                    "description": "Optional maximum corroborated stories to include (1–25, default 7).",
                },
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "search_verified_stories",
        "title": "Search Verified Stories",
        "description": (
            "Search the Ultra News corroborated story graph by semantic query, topic, region, "
            "date range, or minimum independent outlet count. Returns ranked story clusters "
            "with corroboration, reporting-origin, and wire-syndication counts."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "maxLength": MAX_QUERY_LEN,
                    "description": "Natural-language search query (e.g. 'central bank rates' or 'Sudan ceasefire').",
                },
                "topic": {
                    "type": "string",
                    "enum": sorted(_VALID_TOPICS),
                    "description": "Optional topic slug filter.",
                },
                "region": {
                    "type": "string",
                    "enum": list(SUPPORTED_REGIONS),
                    "description": "Optional regional coverage filter.",
                },
                "min_independent": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 50,
                    "default": 1,
                    "description": "Minimum distinct independent publishers (2 = confirmed, 3+ = corroborated).",
                },
                "hours": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 720,
                    "description": "Optional lookback window in hours.",
                },
                "from": {
                    "type": "string",
                    "description": "Optional ISO-8601 start timestamp (max 365-day range).",
                },
                "to": {
                    "type": "string",
                    "description": "Optional ISO-8601 end timestamp.",
                },
                "include_wire_reprints": {
                    "type": "boolean",
                    "default": True,
                    "description": "If false, filter by original_reporting_count >= min_independent.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 25,
                    "default": 8,
                },
                "offset": {
                    "type": "integer",
                    "minimum": 0,
                    "maximum": 200,
                    "default": 0,
                },
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_story_dossier",
        "title": "Get Story Verification Dossier",
        "description": (
            "Fetch the complete verification dossier for a story by slug: consensus lead, "
            "atomic claim-evidence ledger, newsroom coverage comparison, dual event/publication "
            "timeline, explicit discrepancies, open questions, primary-source alignment, "
            "captured corrections, original vs wire-reprint counts, and every contributing article."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "maxLength": MAX_SLUG_LEN,
                    "description": "Story slug from search_verified_stories or get_wire_briefing.",
                },
            },
            "required": ["slug"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "check_claim_corroboration",
        "title": "Check Claim Corroboration",
        "description": (
            "Decompose and check how well a breaking headline or factual claim is corroborated "
            "across independent reporting origins in the Wire Room. Returns a backward-compatible "
            "status (corroborated | developing | single_source_unconfirmed | not_seen_on_wire), "
            "expanded claim status, atomic sub-claim evaluations, evidence strength, coverage "
            "completeness, syndication warning, and matched stories. Never treats not_seen_on_wire as false."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "claim": {
                    "type": "string",
                    "minLength": 3,
                    "maxLength": MAX_CLAIM_LEN,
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
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "list_source_trust",
        "title": "List Source Registry & Trust Graph",
        "description": (
            "List monitored news and primary sources with separated ingestion health and "
            "reporting metrics (articles_broken_first, corroboration_rate, original_reporting_rate, "
            "publisher_domain, region, parent_organization, source_role)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "source_type": {
                    "type": "string",
                    "enum": ["news", "primary"],
                    "description": "Optional filter: 'primary' for official gov/central-bank/regulator feeds, 'news' for outlets.",
                },
                "region": {
                    "type": "string",
                    "enum": list(SUPPORTED_REGIONS),
                    "description": "Optional editorial region filter.",
                },
                "include_unhealthy": {
                    "type": "boolean",
                    "default": True,
                    "description": "Whether to include currently degraded/circuit-broken feeds.",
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
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    # ------------------------------------------------------------------
    # Additive v5 tools (Blueprint §8.2 — all strictly read-only)
    # ------------------------------------------------------------------
    {
        "name": "compare_newsroom_coverage",
        "title": "Compare Newsroom Coverage",
        "description": (
            "Compare how independent newsrooms report a story: agreed facts, material "
            "disagreements vs differing editorial emphasis, per-outlet framing and timestamps, "
            "primary sources separated from journalism, syndication lineage, and unknowns."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "maxLength": MAX_SLUG_LEN,
                    "description": "Story slug to compare.",
                },
                "outlets": {
                    "type": "array",
                    "items": {"type": "string", "maxLength": 80},
                    "maxItems": 20,
                    "description": "Optional list of outlet names or publisher domains to focus comparison on.",
                },
            },
            "required": ["slug"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_event_timeline",
        "title": "Get Dual Event & Publication Timeline",
        "description": (
            "Return a story's separated Event Timeline (when real-world developments happened) "
            "and Publication/Update Timeline (when each newsroom filed or revised its report), "
            "plus any captured corrections or retractions."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "maxLength": MAX_SLUG_LEN,
                    "description": "Story slug.",
                },
            },
            "required": ["slug"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_claim_evidence",
        "title": "Get Claim-Level Evidence Ledger",
        "description": (
            "Return atomic claims for a story with traceable per-article evidence spans, "
            "stance (supports/contradicts/attributes/mentions/contextualises), directness, "
            "evidence class, reporting-origin independence groups, and methodology."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "maxLength": MAX_SLUG_LEN,
                    "description": "Story slug.",
                },
                "claim_id": {
                    "type": "string",
                    "maxLength": 120,
                    "description": "Optional claim_id or claim_hash to filter to a single claim.",
                },
            },
            "required": ["slug"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_source_profile",
        "title": "Get Multidimensional Source Profile",
        "description": (
            "Return a publisher's identity, parent organisation, region, language, historical "
            "corroboration and original-reporting metrics, captured corrections, topic "
            "specialisations, and separated ingestion health."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "domain": {
                    "type": "string",
                    "minLength": 2,
                    "maxLength": MAX_DOMAIN_LEN,
                    "description": "Publisher registrable domain (e.g. 'bbci.co.uk', 'reuters.com') or exact source name.",
                },
            },
            "required": ["domain"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_story_updates",
        "title": "Get Story Updates Since Timestamp",
        "description": (
            "Return material changes on a story since an ISO-8601 timestamp (default 24h ago): "
            "new independent reports, primary documents, headline updates, corrections, and "
            "syndicated pickups, with an explicit explanation of why each change matters."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "slug": {
                    "type": "string",
                    "maxLength": MAX_SLUG_LEN,
                    "description": "Story slug.",
                },
                "since": {
                    "type": "string",
                    "description": "Optional ISO-8601 timestamp (defaults to 24 hours ago).",
                },
            },
            "required": ["slug"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_regional_briefing",
        "title": "Get Regional Intelligence Briefing",
        "description": (
            "Generate a corroborated regional or country-level briefing (e.g. 'nigeria', "
            "'africa', 'europe', 'americas', 'asia', 'middle-east', 'oceania') with optional "
            "topic filter, time window, coverage-health disclosure, and diff vs prior snapshot."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "region": {
                    "type": "string",
                    "enum": list(SUPPORTED_REGIONS),
                    "description": "Target region or country lens (e.g. 'nigeria', 'africa', 'europe').",
                },
                "topic": {
                    "type": "string",
                    "enum": sorted(_VALID_TOPICS),
                    "description": "Optional topic filter.",
                },
                "hours": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 168,
                    "default": 24,
                    "description": "Lookback window in hours (1–168).",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 25,
                    "default": 7,
                    "description": "Optional maximum corroborated stories to include (1–25, default 7).",
                },
            },
            "required": ["region"],
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_corrections_and_retractions",
        "title": "Get Corrections & Retractions Ledger",
        "description": (
            "Surface captured article corrections, retractions, headline updates, and material "
            "edits across the wire (or scoped to a single story slug)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "story_slug": {
                    "type": "string",
                    "maxLength": MAX_SLUG_LEN,
                    "description": "Optional story slug filter.",
                },
                "reason": {
                    "type": "string",
                    "enum": sorted(_VALID_CORRECTION_REASONS),
                    "description": "Optional revision reason filter.",
                },
                "limit": {
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 50,
                    "default": 20,
                },
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
    },
    {
        "name": "get_methodology",
        "title": "Get Verification Methodology & Limitations",
        "description": (
            "Explain Ultra News's current methodology version, legacy and expanded claim status "
            "definitions, independence and syndication rules, sensitive-claim policy, separated "
            "quality dimensions, and known corpus limitations."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True},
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
    {
        "uri": "ultranews://methodology/current",
        "name": "Verification Methodology & Editorial Policy",
        "description": "Current evidence-graph definitions, status rules, independence policy, and known limitations.",
        "mimeType": "application/json",
    },
]

RESOURCE_TEMPLATES: list[dict[str, Any]] = [
    {
        "uriTemplate": "ultranews://stories/{slug}/dossier",
        "name": "Story Verification Dossier",
        "description": "Complete claim-level verification dossier for a story cluster by slug.",
        "mimeType": "application/json",
    },
    {
        "uriTemplate": "ultranews://stories/{slug}/comparison",
        "name": "Newsroom Coverage Comparison",
        "description": "Side-by-side newsroom comparison of agreed facts, emphasis, and disagreements for a story.",
        "mimeType": "application/json",
    },
    {
        "uriTemplate": "ultranews://stories/{slug}/timeline",
        "name": "Dual Event & Publication Timeline",
        "description": "Separated event timeline, publication/update timeline, and captured corrections for a story.",
        "mimeType": "application/json",
    },
    {
        "uriTemplate": "ultranews://sources/{domain}/profile",
        "name": "Publisher Multidimensional Profile",
        "description": "Identity, reporting history, original-reporting rate, corrections, and feed health for a publisher domain.",
        "mimeType": "application/json",
    },
]

PROMPTS: list[dict[str, Any]] = [
    {
        "name": "global_wire_briefing",
        "description": "Prepare the global Wire Room briefing with citations, independent counts, coverage gaps, and changes since the prior snapshot.",
        "arguments": [],
    },
    {
        "name": "compare_newsrooms",
        "description": "Compare how independent newsrooms report a story without conflating editorial emphasis with factual contradiction.",
        "arguments": [
            {"name": "slug", "description": "Story slug to compare.", "required": True},
        ],
    },
    {
        "name": "investigate_claim",
        "description": "Investigate a claim atomically without assuming the headline is true or treating absence from the wire as falsehood.",
        "arguments": [
            {"name": "claim", "description": "Headline or factual claim to investigate.", "required": True},
        ],
    },
    {
        "name": "nigeria_west_africa_briefing",
        "description": "Prepare a corroborated Nigeria and West Africa intelligence briefing separating local newsrooms from international wires.",
        "arguments": [],
    },
    {
        "name": "story_changes_since_yesterday",
        "description": "Explain what materially changed in a story since yesterday, highlighting new independent reporting and any corrections.",
        "arguments": [
            {"name": "slug", "description": "Story slug to check for updates.", "required": True},
        ],
    },
]

_RESOURCE_TEMPLATE_PATTERNS = (
    (re.compile(r"^ultranews://stories/([a-z0-9][a-z0-9-]{0,199})/dossier$"), "dossier"),
    (re.compile(r"^ultranews://stories/([a-z0-9][a-z0-9-]{0,199})/comparison$"), "comparison"),
    (re.compile(r"^ultranews://stories/([a-z0-9][a-z0-9-]{0,199})/timeline$"), "timeline"),
    (re.compile(r"^ultranews://sources/([a-zA-Z0-9.-]{2,255})/profile$"), "source_profile"),
)


def _site_url() -> str:
    return (getattr(settings, "SITE_URL", "") or "http://localhost:3000").rstrip("/")


# ---------------------------------------------------------------------------
# Strict boundary validation helpers (Blueprint §8.1 & §8.3)
# ---------------------------------------------------------------------------

def _ensure_dict(raw: Any) -> dict[str, Any]:
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        raise MCPValidationError("Tool arguments must be a JSON object.")
    return raw


def _reject_unknown_keys(args: dict[str, Any], allowed: set[str]) -> None:
    extra = sorted(set(args.keys()) - allowed)
    if extra:
        raise MCPValidationError(f"Unexpected argument(s): {', '.join(extra)}")


def _bounded_int(
    args: dict[str, Any],
    key: str,
    *,
    default: int | None,
    minimum: int,
    maximum: int,
) -> int | None:
    if key not in args or args[key] is None:
        return default
    val = args[key]
    if isinstance(val, bool) or not isinstance(val, int):
        raise MCPValidationError(f"'{key}' must be an integer.")
    if val < minimum or val > maximum:
        raise MCPValidationError(f"'{key}' must be between {minimum} and {maximum}.")
    return val


def _validated_str(
    args: dict[str, Any],
    key: str,
    *,
    required: bool = False,
    min_len: int = 0,
    max_len: int = 240,
    allowed_values: set[str] | frozenset[str] | tuple[str, ...] | None = None,
    lower: bool = False,
) -> str | None:
    if key not in args or args[key] is None:
        if required:
            raise MCPValidationError(f"'{key}' is required.")
        return None
    val = args[key]
    if not isinstance(val, str):
        raise MCPValidationError(f"'{key}' must be a string.")
    cleaned = val.strip()
    if lower:
        cleaned = cleaned.lower()
    if not cleaned:
        if required:
            raise MCPValidationError(f"'{key}' cannot be empty.")
        return None
    if len(cleaned) < min_len:
        raise MCPValidationError(f"'{key}' must be at least {min_len} characters.")
    if len(cleaned) > max_len:
        raise MCPValidationError(f"'{key}' exceeds maximum length of {max_len} characters.")
    if allowed_values is not None and cleaned not in allowed_values:
        raise MCPValidationError(
            f"'{key}' must be one of: {', '.join(sorted(allowed_values))}."
        )
    return cleaned


def _validated_slug(args: dict[str, Any], key: str = "slug", *, required: bool = True) -> str | None:
    val = _validated_str(args, key, required=required, min_len=1, max_len=MAX_SLUG_LEN, lower=True)
    if val is not None and not _SLUG_RE.match(val):
        raise MCPValidationError(f"'{key}' contains invalid slug characters.")
    return val


def _parse_iso_dt(raw: Any, key: str) -> datetime | None:
    if raw is None or raw == "":
        return None
    if not isinstance(raw, str) or len(raw) > 64:
        raise MCPValidationError(f"'{key}' must be an ISO-8601 timestamp string.")
    try:
        dt = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    except ValueError as exc:
        raise MCPValidationError(f"'{key}' is not a valid ISO-8601 timestamp.") from exc
    if dt.tzinfo is None:
        dt = timezone.make_aware(dt, timezone.utc)
    return dt


def _story_summary_dict(story) -> dict[str, Any]:
    from core.services.evidence import compute_freshness
    from core.topics import topic_slugs

    ind = story.independent_count
    orig = min(getattr(story, "original_reporting_count", ind), ind)
    strength = "high" if orig >= 3 else ("moderate" if orig == 2 else "limited")
    return {
        "slug": story.slug,
        "url": f"{_site_url()}/story/{story.slug}",
        "title": story.title,
        "status": story.status,
        "independent_count": ind,
        "original_reporting_count": orig,
        "wire_reprints": max(ind - orig, 0),
        "evidence_strength": strength,
        "freshness": compute_freshness(story.last_updated_at),
        "source_count": story.source_count,
        "first_seen_at": story.first_seen_at.isoformat(),
        "last_updated_at": story.last_updated_at.isoformat(),
        "categories": topic_slugs(story),
        "summary": story.summary or "",
    }


# ---------------------------------------------------------------------------
# Tool handlers
# ---------------------------------------------------------------------------

def _tool_get_wire_briefing(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.services.briefing import build_briefing

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"region", "topic", "hours", "limit"})
    region = _validated_str(args, "region", allowed_values=SUPPORTED_REGIONS, lower=True)
    topic = _validated_str(args, "topic", allowed_values=_VALID_TOPICS, lower=True)
    hours = _bounded_int(args, "hours", default=None, minimum=1, maximum=168)
    limit = _bounded_int(args, "limit", default=None, minimum=1, maximum=25)
    return build_briefing(region=region, topic=topic, window_hours=hours, limit=limit)


def _tool_get_regional_briefing(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.services.briefing import build_briefing

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"region", "topic", "hours", "limit"})
    region = _validated_str(args, "region", required=True, allowed_values=SUPPORTED_REGIONS, lower=True)
    topic = _validated_str(args, "topic", allowed_values=_VALID_TOPICS, lower=True)
    hours = _bounded_int(args, "hours", default=24, minimum=1, maximum=168)
    limit = _bounded_int(args, "limit", default=None, minimum=1, maximum=25)
    return build_briefing(region=region, topic=topic, window_hours=hours, limit=limit)


def _tool_search_verified_stories(raw_args: dict[str, Any]) -> dict[str, Any]:
    from django.db.models import Q

    from core.clustering import embed_text
    from core.models import Story
    from core.services.briefing import REGION_KEYWORDS
    from core.services.evidence import get_coverage_health
    from core.services.retrieval import retrieve_stories

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(
        args,
        {"query", "topic", "region", "min_independent", "hours", "from", "to",
         "include_wire_reprints", "limit", "offset"},
    )
    query = _validated_str(args, "query", max_len=MAX_QUERY_LEN) or ""
    topic = _validated_str(args, "topic", allowed_values=_VALID_TOPICS, lower=True) or ""
    region = _validated_str(args, "region", allowed_values=SUPPORTED_REGIONS, lower=True) or ""
    min_independent = _bounded_int(args, "min_independent", default=1, minimum=1, maximum=50) or 1
    hours = _bounded_int(args, "hours", default=None, minimum=1, maximum=720)
    from_dt = _parse_iso_dt(args.get("from"), "from")
    to_dt = _parse_iso_dt(args.get("to"), "to")
    if from_dt and to_dt:
        if from_dt > to_dt:
            raise MCPValidationError("'from' must not be later than 'to'.")
        if (to_dt - from_dt).days > MAX_DATE_RANGE_DAYS:
            raise MCPValidationError(f"Date range cannot exceed {MAX_DATE_RANGE_DAYS} days.")
    include_wire = args.get("include_wire_reprints", True)
    if not isinstance(include_wire, bool):
        raise MCPValidationError("'include_wire_reprints' must be a boolean.")
    limit = _bounded_int(args, "limit", default=8, minimum=1, maximum=25) or 8
    offset = _bounded_int(args, "offset", default=0, minimum=0, maximum=200) or 0

    cutoff_from = from_dt or (
        timezone.now() - timedelta(hours=hours) if hours is not None else None
    )
    health = get_coverage_health()

    def _matches_region(story_obj) -> bool:
        if not region or region == "global":
            return True
        text = f"{story_obj.title} {story_obj.summary}".lower()
        if any(kw in text for kw in REGION_KEYWORDS.get(region, ())):
            return True
        return story_obj.articles.filter(
            Q(source__region__iexact=region)
            | (Q(source__country__iexact="NG") if region == "nigeria" else Q(pk=-1))
        ).exists()

    if query:
        vec = embed_text(query)
        if vec is not None:
            retrieved = retrieve_stories(vec, limit=max((limit + offset) * 3, 18), query=query)
            story_ids = [r.story_id for r in retrieved]
            by_id = {
                s.id: s
                for s in Story.objects.filter(id__in=story_ids).prefetch_related("categories")
            }
            matched = []
            for r in retrieved:
                story = by_id.get(r.story_id)
                if not story:
                    continue
                eff_count = (
                    story.independent_count
                    if include_wire
                    else min(story.original_reporting_count, story.independent_count)
                )
                if eff_count < min_independent:
                    continue
                if cutoff_from and story.first_seen_at < cutoff_from:
                    continue
                if to_dt and story.first_seen_at > to_dt:
                    continue
                item = _story_summary_dict(story)
                if topic and topic not in item["categories"]:
                    continue
                if not _matches_region(story):
                    continue
                item["similarity"] = round(r.similarity, 4)
                item["outlets"] = r.outlets[:6]
                matched.append(item)
            sliced = matched[offset : offset + limit]
            return {
                "query": query,
                "count": len(sliced),
                "total_matched": len(matched),
                "offset": offset,
                "methodology_version": METHODOLOGY_VERSION,
                "sources_incomplete": health["sources_incomplete"],
                "stories": sliced,
            }

    # Structured filter / keyword fallback
    qs = Story.objects.prefetch_related("categories")
    if include_wire:
        qs = qs.filter(independent_count__gte=min_independent)
    else:
        qs = qs.filter(original_reporting_count__gte=min_independent)
    if topic:
        qs = qs.filter(categories__slug__iexact=topic)
    if region and region != "global":
        reg_q = (
            Q(articles__source__country__iexact="NG")
            if region == "nigeria"
            else Q(articles__source__region__iexact=region)
        )
        for kw in REGION_KEYWORDS.get(region, ()):
            reg_q |= Q(title__icontains=kw) | Q(summary__icontains=kw)
        qs = qs.filter(reg_q).distinct()
    if cutoff_from:
        qs = qs.filter(first_seen_at__gte=cutoff_from)
    if to_dt:
        qs = qs.filter(first_seen_at__lte=to_dt)
    if query:
        qs = qs.filter(Q(title__icontains=query) | Q(summary__icontains=query))

    ordered = qs.order_by("-independent_count", "-first_seen_at")
    stories = list(ordered[offset : offset + limit])
    return {
        "query": query or None,
        "count": len(stories),
        "offset": offset,
        "methodology_version": METHODOLOGY_VERSION,
        "sources_incomplete": health["sources_incomplete"],
        "stories": [_story_summary_dict(s) for s in stories],
    }


def _tool_get_story_dossier(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.models import Source, Story
    from core.services.evidence import (
        build_dual_timeline,
        compare_newsroom_coverage,
        get_coverage_health,
        get_story_claims_payload,
    )

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"slug"})
    slug = _validated_slug(args, "slug", required=True)

    story = (
        Story.objects.select_related("storyline")
        .prefetch_related("categories")
        .filter(slug=slug)
        .first()
    )
    if not story:
        return {"error": f"Story '{slug}' not found"}

    articles = list(
        story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
        .select_related("source")
        .order_by("published_date", "id")
    )
    claims = get_story_claims_payload(story, articles)
    comparison = compare_newsroom_coverage(story, articles)
    dual_timeline = build_dual_timeline(story, articles)
    health = get_coverage_health()

    dossier = _story_summary_dict(story)
    dossier["generated_at"] = timezone.now().isoformat()
    dossier["methodology_version"] = METHODOLOGY_VERSION
    dossier["ai_summary"] = story.ai_summary
    dossier["synthesis_status"] = story.synthesis_status
    dossier["has_primary_source"] = any(
        a.source.source_type == Source.SourceType.PRIMARY for a in articles
    )
    dossier["coverage_health"] = health
    dossier["sources_incomplete"] = health["sources_incomplete"]
    if story.storyline_id and story.storyline is not None:
        sl = story.storyline
        siblings = list(
            Story.objects.filter(storyline_id=sl.id)
            .exclude(pk=story.pk)
            .order_by("-independent_count", "-first_seen_at")[:6]
        )
        dossier["storyline"] = {
            "slug": sl.slug,
            "title": sl.title,
            "story_count": sl.story_count,
            "independent_outlet_count": sl.independent_outlet_count,
            "sibling_stories": [
                {
                    "slug": sib.slug,
                    "title": sib.title,
                    "status": sib.status,
                    "independent_count": sib.independent_count,
                    "first_seen_at": sib.first_seen_at.isoformat(),
                }
                for sib in siblings
            ],
        }
    else:
        dossier["storyline"] = None
    dossier["claims"] = claims
    dossier["newsroom_comparison"] = comparison
    dossier["dual_timeline"] = dual_timeline
    dossier["corrections"] = dual_timeline["corrections"]
    dossier["articles"] = [
        {
            "title": a.title,
            "url": a.url,
            "canonical_url": a.canonical_url or a.url,
            "author": a.author or None,
            "excerpt": a.excerpt,
            "published_date": a.published_date.isoformat(),
            "source_updated_at": a.source_updated_at.isoformat() if a.source_updated_at else None,
            "outlet": a.source.name,
            "publisher_domain": a.source.publisher_domain or a.source.name,
            "parent_organization": a.source.parent_organization or None,
            "region": a.source.region or "global",
            "source_type": a.source.source_type,
            "source_role": getattr(a.source, "source_role", "major_newsroom"),
            "is_primary_reporter": a.is_primary_source,
            "is_syndicated": a.is_syndicated,
            "wire_credit": a.wire_credit or None,
            "independence_group_id": a.independence_group_id or None,
            "version_count": int(getattr(a, "version_count", 1) or 1),
        }
        for a in articles
    ]
    return dossier


def _tool_check_claim_corroboration(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.clustering import embed_text
    from core.event_verifier import verify_event_match
    from core.models import Source, Story
    from core.services.evidence import get_coverage_health, verify_claim_atomic
    from core.services.retrieval import retrieve_stories

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"claim", "limit"})
    claim = _validated_str(args, "claim", required=True, min_len=3, max_len=MAX_CLAIM_LEN) or ""
    limit = _bounded_int(args, "limit", default=5, minimum=1, maximum=10) or 5

    matched_rows: list[dict[str, Any]] = []
    lead_story_obj = None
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
                if verdict.matched and lead_story_obj is None:
                    lead_story_obj = story
                if len(matched_rows) >= limit:
                    break
    else:
        words = [w for w in claim.split() if len(w) > 3][:4]
        qs = Story.objects.prefetch_related("categories")
        for w in words:
            qs = qs.filter(title__icontains=w)
        for story in qs.order_by("-independent_count", "-first_seen_at")[:limit]:
            row = _story_summary_dict(story)
            row["verified_event_match"] = True
            matched_rows.append(row)
            if lead_story_obj is None:
                lead_story_obj = story

    lead_articles = None
    if lead_story_obj is not None:
        lead_articles = list(
            lead_story_obj.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
            .select_related("source")
            .order_by("published_date", "id")[:20]
        )

    health = get_coverage_health()
    verified = [m for m in matched_rows if m.get("verified_event_match")]
    lead = verified[0] if verified else (matched_rows[0] if matched_rows else None)

    assessment = verify_claim_atomic(
        claim,
        matched_rows,
        matched_articles=lead_articles,
        coverage_health=health,
    )

    return {
        "claim": claim,
        "generated_at": timezone.now().isoformat(),
        "verdict": assessment["verdict"],
        "expanded_status": assessment["expanded_status"],
        "evidence_strength": assessment["evidence_strength"],
        "coverage_completeness": assessment["coverage_completeness"],
        "freshness": assessment["freshness"],
        "sensitive_category": assessment["sensitive_category"],
        "sources_incomplete": assessment["sources_incomplete"],
        "note": assessment["note"],
        "syndication_warning": assessment["syndication_warning"],
        "sub_claims": assessment["sub_claims"],
        "limitations": assessment["limitations"],
        "methodology_version": assessment["methodology_version"],
        "lead_match": lead,
        "related_matches": matched_rows,
    }


def _tool_list_source_trust(raw_args: dict[str, Any]) -> dict[str, Any]:
    from django.db.models import Count

    from core.models import Source

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"source_type", "region", "include_unhealthy", "limit"})
    source_type = _validated_str(args, "source_type", allowed_values={"news", "primary"}, lower=True)
    region = _validated_str(args, "region", allowed_values=SUPPORTED_REGIONS, lower=True)
    include_unhealthy = args.get("include_unhealthy", True)
    if not isinstance(include_unhealthy, bool):
        raise MCPValidationError("'include_unhealthy' must be a boolean.")
    limit = _bounded_int(args, "limit", default=50, minimum=1, maximum=100) or 50

    qs = Source.objects.filter(is_active=True).annotate(article_count=Count("articles"))
    if source_type in (Source.SourceType.NEWS, Source.SourceType.PRIMARY):
        qs = qs.filter(source_type=source_type)
    if region and region != "global":
        if region == "nigeria":
            qs = qs.filter(country__iexact="NG")
        else:
            qs = qs.filter(region__iexact=region)
    if not include_unhealthy:
        qs = qs.filter(consecutive_failures=0)

    rows = []
    for s in qs.order_by("-articles_broken_first", "-corroboration_rate", "name")[:limit]:
        rows.append({
            "name": s.name,
            "publisher_domain": s.publisher_domain or s.independence_key,
            "parent_organization": s.parent_organization or None,
            "source_type": s.source_type,
            "source_role": getattr(s, "source_role", "major_newsroom"),
            "region": s.region or "global",
            "country": s.country or None,
            "language": s.language or "en",
            "url": s.url,
            "is_healthy": s.is_healthy,
            "consecutive_failures": s.consecutive_failures,
            "last_success_at": s.last_success_at.isoformat() if s.last_success_at else None,
            "articles_broken_first": s.articles_broken_first,
            "corroboration_rate": round(s.corroboration_rate, 1),
            "original_reporting_rate": round(getattr(s, "original_reporting_rate", 100.0), 1),
            "article_count": s.article_count,
        })
    return {
        "generated_at": timezone.now().isoformat(),
        "methodology_version": METHODOLOGY_VERSION,
        "count": len(rows),
        "sources": rows,
    }


def _tool_compare_newsroom_coverage(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.models import Story
    from core.services.evidence import compare_newsroom_coverage

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"slug", "outlets"})
    slug = _validated_slug(args, "slug", required=True)
    outlets = args.get("outlets")
    if outlets is not None and (
        not isinstance(outlets, list)
        or len(outlets) > 20
        or not all(isinstance(o, str) and 1 <= len(o.strip()) <= 80 for o in outlets)
    ):
        raise MCPValidationError("'outlets' must be a list of up to 20 non-empty strings.")
    story = Story.objects.prefetch_related("categories").filter(slug=slug).first()
    if not story:
        return {"error": f"Story '{slug}' not found"}
    return compare_newsroom_coverage(story, outlets_filter=outlets)


def _tool_get_event_timeline(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.models import Story
    from core.services.evidence import build_dual_timeline

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"slug"})
    slug = _validated_slug(args, "slug", required=True)
    story = Story.objects.filter(slug=slug).first()
    if not story:
        return {"error": f"Story '{slug}' not found"}
    return build_dual_timeline(story)


def _tool_get_claim_evidence(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.models import Story
    from core.services.evidence import get_story_claims_payload

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"slug", "claim_id"})
    slug = _validated_slug(args, "slug", required=True)
    claim_id = _validated_str(args, "claim_id", max_len=120)
    story = Story.objects.filter(slug=slug).first()
    if not story:
        return {"error": f"Story '{slug}' not found"}
    claims = get_story_claims_payload(story)
    if claim_id:
        claims = [
            c for c in claims
            if c.get("claim_id") == claim_id or c.get("claim_hash") == claim_id
        ]
    return {
        "story_slug": story.slug,
        "story_title": story.title,
        "generated_at": timezone.now().isoformat(),
        "methodology_version": METHODOLOGY_VERSION,
        "count": len(claims),
        "claims": claims,
    }


def _tool_get_source_profile(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.models import Source
    from core.services.evidence import build_source_profile

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"domain"})
    domain = _validated_str(args, "domain", required=True, min_len=2, max_len=MAX_DOMAIN_LEN, lower=True) or ""
    source = (
        Source.objects.filter(publisher_domain__iexact=domain).first()
        or Source.objects.filter(name__iexact=domain).first()
    )
    if not source:
        return {"error": f"Source '{domain}' not found"}
    return build_source_profile(source)


def _tool_get_story_updates(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.models import Story
    from core.services.evidence import compute_story_updates

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"slug", "since"})
    slug = _validated_slug(args, "slug", required=True)
    since_dt = _parse_iso_dt(args.get("since"), "since")
    story = Story.objects.filter(slug=slug).first()
    if not story:
        return {"error": f"Story '{slug}' not found"}
    return compute_story_updates(story, since=since_dt)


def _tool_get_corrections_and_retractions(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.services.evidence import get_recent_corrections

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, {"story_slug", "reason", "limit"})
    slug = _validated_slug(args, "story_slug", required=False)
    reason = _validated_str(args, "reason", allowed_values=_VALID_CORRECTION_REASONS, lower=True)
    limit = _bounded_int(args, "limit", default=20, minimum=1, maximum=50) or 20
    return get_recent_corrections(limit=limit, story_slug=slug, reason=reason)


def _tool_get_methodology(raw_args: dict[str, Any]) -> dict[str, Any]:
    from core.services.evidence import get_methodology

    args = _ensure_dict(raw_args)
    _reject_unknown_keys(args, set())
    return get_methodology()


_TOOL_HANDLERS = {
    "get_wire_briefing": _tool_get_wire_briefing,
    "search_verified_stories": _tool_search_verified_stories,
    "get_story_dossier": _tool_get_story_dossier,
    "check_claim_corroboration": _tool_check_claim_corroboration,
    "list_source_trust": _tool_list_source_trust,
    "compare_newsroom_coverage": _tool_compare_newsroom_coverage,
    "get_event_timeline": _tool_get_event_timeline,
    "get_claim_evidence": _tool_get_claim_evidence,
    "get_source_profile": _tool_get_source_profile,
    "get_story_updates": _tool_get_story_updates,
    "get_regional_briefing": _tool_get_regional_briefing,
    "get_corrections_and_retractions": _tool_get_corrections_and_retractions,
    "get_methodology": _tool_get_methodology,
}


def _render_prompt(name: str, raw_args: dict[str, Any]) -> dict[str, Any]:
    args = _ensure_dict(raw_args)
    if name == "global_wire_briefing":
        return {
            "description": "Global Wire Room intelligence briefing workflow.",
            "messages": [{
                "role": "user",
                "content": {
                    "type": "text",
                    "text": (
                        "Call `get_wire_briefing` and prepare a calm, source-linked global Wire Room "
                        "briefing. State independent reporting-origin counts vs wire reprints, call out "
                        "any `changes_since_previous`, disclose `coverage_health` if any feeds are degraded, "
                        "and never present corroboration as absolute truth."
                    ),
                },
            }],
        }
    if name == "compare_newsrooms":
        slug = _validated_slug(args, "slug", required=True)
        return {
            "description": f"Newsroom coverage comparison for {slug}.",
            "messages": [{
                "role": "user",
                "content": {
                    "type": "text",
                    "text": (
                        f"Call `compare_newsroom_coverage` and `get_claim_evidence` for slug '{slug}'. "
                        "Present: (1) shared facts across independent newsrooms, (2) material factual "
                        "disagreements vs differences in editorial emphasis, (3) primary sources separated "
                        "from journalism, (4) syndication lineage, and (5) open questions."
                    ),
                },
            }],
        }
    if name == "investigate_claim":
        claim = _validated_str(args, "claim", required=True, min_len=3, max_len=MAX_CLAIM_LEN)
        return {
            "description": "Atomic claim investigation without assuming the headline is true.",
            "messages": [{
                "role": "user",
                "content": {
                    "type": "text",
                    "text": (
                        f"Call `check_claim_corroboration` for the claim: \"{claim}\". "
                        "Inspect each atomic sub-claim independently. Never assume the headline is true, "
                        "never treat `not_seen_on_wire` as false, flag syndicated wire reprints or "
                        "official-statement-only evidence, and disclose any monitoring gaps."
                    ),
                },
            }],
        }
    if name == "nigeria_west_africa_briefing":
        return {
            "description": "Nigeria and West Africa corroborated intelligence briefing.",
            "messages": [{
                "role": "user",
                "content": {
                    "type": "text",
                    "text": (
                        "Call `get_regional_briefing` with region='nigeria' (and region='africa' for "
                        "broader West Africa context). Produce a sourced briefing highlighting local "
                        "newsrooms alongside international wires, noting original reporting vs wire "
                        "reprints and disclosing any source-coverage gaps."
                    ),
                },
            }],
        }
    if name == "story_changes_since_yesterday":
        slug = _validated_slug(args, "slug", required=True)
        since_iso = (timezone.now() - timedelta(hours=24)).isoformat()
        return {
            "description": f"Material changes for {slug} over the last 24 hours.",
            "messages": [{
                "role": "user",
                "content": {
                    "type": "text",
                    "text": (
                        f"Call `get_story_updates` for slug '{slug}' with since='{since_iso}' and "
                        f"`get_event_timeline` for '{slug}'. Explain what materially changed, why each "
                        "update matters, and highlight any corrections or retractions."
                    ),
                },
            }],
        }
    raise MCPValidationError(f"Unknown prompt: {name}")


def capabilities_document(endpoint_url: str) -> dict[str, Any]:
    """Discovery metadata served on `GET /api/v1/mcp`."""
    return {
        "name": SERVER_INFO["name"],
        "version": SERVER_INFO["version"],
        "methodologyVersion": METHODOLOGY_VERSION,
        "transport": "streamable-http",
        "endpoint": endpoint_url,
        "protocolVersions": list(SUPPORTED_PROTOCOL_VERSIONS),
        "readOnly": True,
        "tools": [
            {"name": t["name"], "title": t.get("title", t["name"]), "description": t["description"]}
            for t in TOOLS
        ],
        "resources": [
            {"uri": r["uri"], "name": r["name"], "mimeType": r["mimeType"]}
            for r in RESOURCES
        ],
        "resourceTemplates": RESOURCE_TEMPLATES,
        "prompts": [
            {"name": p["name"], "description": p["description"], "arguments": p["arguments"]}
            for p in PROMPTS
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
            if len(payload) > 25:
                return self._error(None, -32600, "Invalid Request: batch size exceeds 25")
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
        if not isinstance(params, dict):
            return self._error(req_id, -32602, "Invalid params: expected JSON object")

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
                    "prompts": {"listChanged": False},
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
                    "structuredContent": payload,
                    "isError": is_err,
                })
            except MCPValidationError as e:
                return self._error(req_id, -32602, f"Invalid params: {e}")
            except Exception as e:
                logger.exception("MCP tool %s failed", name)
                return self._ok(req_id, {
                    "content": [{"type": "text", "text": f"Tool error: {type(e).__name__}: {e}"}],
                    "isError": True,
                })

        if method == "resources/list":
            return self._ok(req_id, {"resources": RESOURCES})

        if method == "resources/templates/list":
            return self._ok(req_id, {"resourceTemplates": RESOURCE_TEMPLATES})

        if method == "resources/read":
            uri = params.get("uri")
            if not isinstance(uri, str) or not uri:
                return self._error(req_id, -32602, "Invalid params: 'uri' is required")
            data = self._read_resource(uri)
            if data is None:
                return self._error(req_id, -32602, f"Unknown resource URI: {uri}")
            return self._ok(req_id, {
                "contents": [{
                    "uri": uri,
                    "mimeType": "application/json",
                    "text": json.dumps(data, indent=2, default=str),
                }]
            })

        if method == "prompts/list":
            return self._ok(req_id, {"prompts": PROMPTS})

        if method == "prompts/get":
            prompt_name = params.get("name")
            prompt_args = params.get("arguments") or {}
            if not isinstance(prompt_name, str) or not prompt_name:
                return self._error(req_id, -32602, "Invalid params: 'name' is required")
            try:
                return self._ok(req_id, _render_prompt(prompt_name, prompt_args))
            except MCPValidationError as e:
                return self._error(req_id, -32602, f"Invalid params: {e}")

        return self._error(req_id, -32601, f"Method not found: {method}")

    @staticmethod
    def _read_resource(uri: str) -> dict[str, Any] | None:
        if uri == "ultranews://briefing/latest":
            return _tool_get_wire_briefing({})
        if uri == "ultranews://sources/trust":
            return _tool_list_source_trust({})
        if uri == "ultranews://methodology/current":
            return _tool_get_methodology({})

        for pattern, kind in _RESOURCE_TEMPLATE_PATTERNS:
            m = pattern.match(uri)
            if not m:
                continue
            ident = m.group(1)
            if kind == "dossier":
                return _tool_get_story_dossier({"slug": ident})
            if kind == "comparison":
                return _tool_compare_newsroom_coverage({"slug": ident})
            if kind == "timeline":
                return _tool_get_event_timeline({"slug": ident})
            if kind == "source_profile":
                return _tool_get_source_profile({"domain": ident})
        return None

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
