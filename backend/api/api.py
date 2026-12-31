import base64
import json
import logging
import os
import secrets
from collections import defaultdict
from datetime import datetime
from typing import List, Literal, Optional

import jwt
import requests
from django.contrib.postgres.search import SearchQuery, SearchRank
from django.core.cache import cache
from django.db.models import F, Q, Window
from django.db.models.functions import RowNumber
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.cache import patch_vary_headers
from ninja import NinjaAPI, Schema
from ninja.security import APIKeyHeader, HttpBearer
from pydantic import Field

from core.models import (
    Article,
    ClusteringDecisionLog,
    Source,
    Story,
    Storyline,
    StoryStatusEvent,
)
from core.topics import topic_slugs

# Must match the text search configuration used by the search_vector trigger in
# migration 0013 — a mismatch here silently returns zero results.
SEARCH_CONFIG = 'english'

# The momentum window lives in core.momentum, which owns the computation.
# Re-stating it here would be a second definition to drift.
from core.momentum import MOMENTUM_WINDOW_HOURS  # noqa: F401

# Unclustered articles above which /health reports degraded. Clustering handles
# MAX_ARTICLES_PER_CLUSTER_RUN (500) per 3-minute cycle, so a backlog past a few
# cycles' worth means it is losing ground rather than catching up.
CLUSTER_BACKLOG_DEGRADED = 2000

# Minutes since the last successful ingest before /health reports degraded.
INGEST_STALE_MINUTES = int(os.environ.get("INGEST_STALE_MINUTES", 240))

DEFAULT_EDGE_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300"
_UNCACHED_PATH_FRAGMENTS = ("/admin/", "/health", "/tts/", "/ask")

logger = logging.getLogger(__name__)


class EdgeCachedNinjaAPI(NinjaAPI):
    """
    NinjaAPI subclass applying explicit edge `Cache-Control` and `Vary: Accept`
    headers on 200 public read responses while keeping errors and mutations
    strictly `no-store`.
    """

    def create_response(
        self,
        request,
        data,
        *,
        status: Optional[int] = None,
        temporal_response: Optional[HttpResponse] = None,
    ) -> HttpResponse:
        response = super().create_response(
            request,
            data,
            status=status,
            temporal_response=temporal_response,
        )
        if response.status_code != 200:
            response.setdefault("Cache-Control", "no-store")
            return response

        custom_cc = getattr(request, "_edge_cache_control", None)
        if custom_cc == "no-store":
            response["Cache-Control"] = "no-store"
            return response

        if request.method in ("GET", "HEAD"):
            path = getattr(request, "path", "") or ""
            if custom_cc:
                response["Cache-Control"] = custom_cc
                patch_vary_headers(response, ("Accept",))
            elif not any(frag in path for frag in _UNCACHED_PATH_FRAGMENTS):
                response.setdefault("Cache-Control", DEFAULT_EDGE_CACHE_CONTROL)
                patch_vary_headers(response, ("Accept",))
        else:
            response.setdefault("Cache-Control", "no-store")
        return response


def _wants_markdown(request) -> bool:
    """
    True iff caller explicitly prefers `text/markdown` over `application/json`
    in the HTTP `Accept` header (e.g. `Accept: text/markdown` or
    `Accept: text/markdown, application/json;q=0.8`).
    """
    accept = (request.headers.get("Accept") or "").strip().lower()
    if "text/markdown" not in accept:
        return False
    md_q = 0.0
    json_q = 0.0
    for part in accept.split(","):
        tokens = [t.strip() for t in part.split(";") if t.strip()]
        if not tokens:
            continue
        media = tokens[0]
        q = 1.0
        for param in tokens[1:]:
            if param.startswith("q="):
                try:
                    q = float(param[2:])
                except ValueError:
                    q = 0.0
        if media == "text/markdown":
            md_q = max(md_q, q)
        elif media in ("application/json", "*/*"):
            json_q = max(json_q, q)
    return md_q > 0.0 and md_q > json_q


def _markdown_response(
    markdown_text: str,
    *,
    status: int = 200,
    cache_control: str = DEFAULT_EDGE_CACHE_CONTROL,
) -> HttpResponse:
    resp = HttpResponse(
        markdown_text,
        status=status,
        content_type="text/markdown; charset=utf-8",
    )
    resp["Cache-Control"] = cache_control if status == 200 else "no-store"
    if status == 200:
        patch_vary_headers(resp, ("Accept",))
    # Approximate 4 chars/token budget hint for agent context planners.
    resp["X-Markdown-Tokens"] = str(max(1, len(markdown_text) // 4))
    return resp


def _public_site_url() -> str:
    from django.conf import settings as dj_settings

    return (getattr(dj_settings, "SITE_URL", "") or "http://localhost:3000").rstrip("/")


def _render_story_markdown(story_data: dict, request) -> str:
    site_url = _public_site_url()
    slug = story_data.get("slug") or ""
    ind = int(story_data.get("independent_count") or 0)
    orig = int(story_data.get("original_reporting_count") or ind)
    reprints = int(story_data.get("wire_reprints") if story_data.get("wire_reprints") is not None else max(ind - orig, 0))
    api_story_url = request.build_absolute_uri(f"/api/v1/stories/{slug}")
    api_receipt_url = request.build_absolute_uri(f"/api/v1/stories/{slug}/receipt")
    api_jwks_url = request.build_absolute_uri("/api/v1/.well-known/ultranews-issuer.json")
    api_mcp_url = request.build_absolute_uri("/api/v1/mcp")

    lines = [
        f"# {story_data.get('title') or slug}",
        "",
        f"- **Canonical URL:** {site_url}/story/{slug}",
        f"- **Status:** `{story_data.get('status', 'wire')}` ({ind} independent publishers · {orig} original reporting origins · {reprints} wire reprints · {story_data.get('source_count', 0)} total articles)",
        f"- **First seen:** {story_data.get('first_seen_at', '')}",
        f"- **Last updated:** {story_data.get('last_updated_at', '')}",
        f"- **Methodology:** `{story_data.get('methodology_version') or 'evidence-graph-v1'}`",
    ]

    ep = story_data.get("epistemic")
    if isinstance(ep, dict):
        lines.append(
            f"- **Epistemic Opinion (b, d, u, K):** "
            f"belief={float(ep.get('belief', 0.0)):.4f}, "
            f"disbelief={float(ep.get('disbelief', 0.0)):.4f}, "
            f"uncertainty={float(ep.get('uncertainty', 1.0)):.4f}, "
            f"conflict_k={float(ep.get('conflict_k', 0.0)):.4f}, "
            f"effective_origins={float(ep.get('effective_origins', 0.0)):.2f} — *{ep.get('label', '')}*"
        )

    proof_hash = story_data.get("proof_hash")
    if proof_hash:
        lines.append(f"- **Cryptographic Proof Hash:** `sha256:{proof_hash}`")

    traj = story_data.get("trajectory")
    if isinstance(traj, dict):
        t_conf = traj.get("time_to_confirm_minutes")
        t_corr = traj.get("time_to_corroborate_minutes")
        if t_conf is not None or t_corr is not None:
            parts = []
            if t_conf is not None:
                parts.append(f"confirmed in {t_conf}m")
            if t_corr is not None:
                parts.append(f"corroborated in {t_corr}m")
            lines.append(f"- **Corroboration Trajectory:** {', '.join(parts)}")

    ai = story_data.get("ai_summary") if isinstance(story_data.get("ai_summary"), dict) else {}
    lead = ai.get("consensus_lead") or story_data.get("summary")
    if lead:
        lines.extend(["", "## Consensus Lead", "", str(lead)])

    key_facts = ai.get("key_facts") or []
    if key_facts:
        lines.extend(["", "## Key Attributed Facts", ""])
        for kf in key_facts:
            if isinstance(kf, dict) and kf.get("fact"):
                srcs = kf.get("sources") or []
                cite = f" *({', '.join(str(s) for s in srcs)})*" if srcs else ""
                lines.append(f"- {kf['fact']}{cite}")

    claims = story_data.get("claims") or []
    if claims:
        lines.extend(["", "## Claim-Level Evidence Ledger", ""])
        for c in claims:
            if isinstance(c, dict):
                st = str(c.get("status") or "")
                exp = str(c.get("expanded_status") or st)
                badge = f"{st} / {exp}" if exp and exp != st else st
                lines.append(
                    f"- **[`{badge}`]** ({c.get('independence_group_count', 0)} origins · "
                    f"{c.get('evidence_strength', 'limited')}) {c.get('claim_text', '')}"
                )

    discrepancies = ai.get("discrepancies") or []
    fm = story_data.get("framing_matrix") if isinstance(story_data.get("framing_matrix"), dict) else {}
    num_disc = fm.get("numeric_discrepancies") or []
    if discrepancies or num_disc:
        lines.extend(["", "## Where Newsrooms Disagree", ""])
        for d in discrepancies:
            lines.append(f"- {d}")
        for nd in num_disc:
            if isinstance(nd, dict):
                vals = ", ".join(
                    f"{v.get('outlet_name')}: {v.get('raw')}"
                    for v in (nd.get("values") or [])
                    if isinstance(v, dict)
                )
                lines.append(f"- **{nd.get('anchor')} ({nd.get('unit_class')})**: {vals}")

    articles = story_data.get("articles") or []
    if articles:
        lines.extend(["", "## Contributing Reporting (Chronological)", ""])
        for art in sorted(articles, key=lambda a: str(a.get("published_date") or "")):
            src = art.get("source") if isinstance(art.get("source"), dict) else {}
            wc = art.get("wire_credit")
            c_role = art.get("cascade_role")
            if art.get("is_syndicated"):
                tag = f" [wire reprint: {wc}]" if wc else " [wire reprint]"
            elif c_role in ("primary_origin", "true_origin"):
                tag = f" [{c_role}]"
            else:
                tag = " [original]"
            lines.append(
                f"- **{src.get('name', 'Unknown')}**{tag} ({art.get('published_date', '')}): "
                f"[{art.get('title', '')}]({art.get('url', '')})"
            )

    lines.extend([
        "",
        "---",
        f"JSON Dossier: `{api_story_url}` · Signed Receipt: `{api_receipt_url}` · Issuer JWKS: `{api_jwks_url}` · MCP 5.1.0: `{api_mcp_url}`",
        "",
    ])
    return "\n".join(lines)


def _render_briefing_markdown(briefing: dict, request) -> str:
    site_url = _public_site_url()
    region = str(briefing.get("region") or "global")
    topic = briefing.get("topic")
    scope_label = f"{region.title()} / {topic}" if topic else region.title()
    health = briefing.get("coverage_health") if isinstance(briefing.get("coverage_health"), dict) else {}

    lines = [
        f"# Ultra News — Corroborated Wire Room Briefing ({scope_label})",
        "",
        f"- **Generated at:** {briefing.get('generated_at', '')}",
        f"- **Window:** Last {briefing.get('window_hours', 24)} hours",
        f"- **Methodology:** `{briefing.get('methodology_version') or 'evidence-graph-v1'}`",
        f"- **Coverage completeness:** `{health.get('coverage_completeness', 'broad')}` ({health.get('healthy_sources', 0)}/{health.get('active_sources', 0)} active feeds healthy)",
    ]
    if health.get("coverage_note"):
        lines.append(f"- **Coverage disclosure:** {health['coverage_note']}")

    overview = briefing.get("overview")
    if overview:
        lines.extend(["", "## Executive Overview", "", str(overview)])

    items = briefing.get("items") or []
    if items:
        lines.extend(["", "## Confirmed Stories", ""])
        for item in items:
            slug = item.get("slug") or ""
            ind = int(item.get("independent_count") or 0)
            orig = int(item.get("original_reporting_count") or ind)
            reprints = int(item.get("wire_reprints") or max(ind - orig, 0))
            srcs = ", ".join(item.get("sources") or [])
            lines.extend([
                f"### [{item.get('n')}] {item.get('title')}",
                f"- **Story URL:** {site_url}/story/{slug}",
                f"- **Dossier Markdown:** {request.build_absolute_uri(f'/api/v1/stories/{slug}/markdown')}",
                f"- **Corroboration:** {ind} independent publishers ({orig} original reporting, {reprints} wire reprints)" + (f" — {srcs}" if srcs else ""),
                f"- **Summary:** {item.get('line') or item.get('summary') or ''}",
                "",
            ])

    watch = briefing.get("watch") or []
    if watch:
        lines.extend(["## Developing Watchlist", ""])
        for w in watch:
            w_slug = w.get("slug") or ""
            lines.append(
                f"- **[{w.get('title')}]({site_url}/story/{w_slug})** — "
                f"{w.get('independent_count', 0)} outlets ({w.get('recent_outlets', 0)} recent)"
            )
        lines.append("")

    return "\n".join(lines).rstrip() + "\n"


api = EdgeCachedNinjaAPI(
    title="ULTRA-NEWS API",
    version="7.0",
    description="V7 — Corroborated news intelligence, Subjective Logic epistemics, and Ed25519 receipts API",
    urls_namespace="api_v1",
)




# ==========================================================================
# Rate Limiting
# ==========================================================================

from functools import wraps

from django.conf import settings
from ninja.errors import HttpError


def client_ip(request) -> str:
    """
    Best-effort client IP for rate limiting.

    X-Forwarded-For is attacker-controlled unless a proxy overwrites it, so it is
    only consulted when TRUST_PROXY_HEADERS is enabled — and then the address is
    read from the *right*, skipping TRUSTED_PROXY_COUNT hops, because a client can
    prepend arbitrary entries on the left. The previous implementation took
    `forwarded.split(',')[0]` unconditionally, so sending a random
    `X-Forwarded-For` on every request defeated rate limiting completely.
    """
    remote_addr = request.META.get("REMOTE_ADDR", "") or "unknown"

    if not getattr(settings, "TRUST_PROXY_HEADERS", False):
        return remote_addr

    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if not forwarded:
        return remote_addr

    hops = [h.strip() for h in forwarded.split(',') if h.strip()]
    if not hops:
        return remote_addr

    index = len(hops) - getattr(settings, "TRUSTED_PROXY_COUNT", 1)
    return hops[max(index, 0)]


def _consume_quota(key: str, limit: int, window: int) -> bool:
    """
    Atomically count one request against a fixed window.

    Returns False when the caller is over budget. `add` is a SETNX and `incr` is
    an INCR, so concurrent requests cannot interleave the way the old
    get-then-set did — under that version a burst all read the same count and
    sailed through together.

    **Fails open.** Any cache failure returns True and lets the request through.

    This previously caught only ValueError, so anything else Redis raised — a
    connection reset, a pool exhausted under exactly the kind of burst this
    function exists to handle, a timeout — propagated out of the decorator and
    Django turned it into a 500. That inverts the entire point: a rate limiter
    is a protective measure, and this one converted a recoverable cache blip
    into an outage on the read endpoints, under load, which is precisely when
    it must not. It is also how a burst produced 500s rather than the 429s the
    code appears to promise.

    Serving an unmetered request during a cache outage is the cheaper failure.
    """
    try:
        if cache.add(key, 1, timeout=window):
            return True
        try:
            count = cache.incr(key)
        except ValueError:
            # Key expired between add and incr — start a fresh window.
            cache.set(key, 1, timeout=window)
            return True
        return count <= limit
    except Exception:
        logger.warning("Rate limiter cache unavailable; allowing request", exc_info=True)
        return True


def _is_trusted_internal(request) -> bool:
    """
    Whether this request carries the internal token.

    Compared in constant time. A short-circuiting `==` on a secret leaks its
    length and prefix to anyone able to measure response times, and this one is
    checked on every read request.
    """
    expected = getattr(settings, "INTERNAL_API_TOKEN", "")
    if not expected:
        return False
    presented = request.headers.get("X-Internal-Token", "")
    return bool(presented) and secrets.compare_digest(presented, expected)


def rate_limit(requests=60, window=60, allow_internal=True):
    """
    Per-IP fixed-window limit.

    `allow_internal` exempts callers presenting INTERNAL_API_TOKEN, which is how
    a Next.js build and ISR revalidation get through: both are legitimate bursts
    from one IP, and a build alone issues well over a hundred requests in a few
    seconds while prerendering. Left off for anything expensive or
    state-changing — /ask pays a model provider per call, so it is metered for
    everyone.
    """
    def decorator(func):
        @wraps(func)
        def wrapper(request, *args, **kwargs):
            if allow_internal and _is_trusted_internal(request):
                return func(request, *args, **kwargs)
            key = f"rl:{func.__name__}:{client_ip(request)}"
            if not _consume_quota(key, requests, window):
                raise HttpError(429, "Too Many Requests")
            return func(request, *args, **kwargs)
        return wrapper
    return decorator

# ==========================================================================
# Security: GitHub OIDC Token Validation for Admin Endpoints
# ==========================================================================

class GitHubOIDCAuth(HttpBearer):
    """Validates GitHub Actions OIDC JWT tokens."""
    
    def get_jwks(self):
        jwks_url = "https://token.actions.githubusercontent.com/.well-known/jwks"
        jwks = cache.get("github_jwks")
        if not jwks:
            # Timeout is not optional here. This runs inside a request handler,
            # and a single-worker deployment (the documented 512 MB config) has
            # no second process to answer while this one blocks. Without it a
            # hung GitHub endpoint takes the whole API down rather than failing
            # one request.
            response = requests.get(jwks_url, timeout=10)
            response.raise_for_status()
            jwks = response.json()
            cache.set("github_jwks", jwks, 86400) # Cache for 24 hours
        return jwks

    def authenticate(self, request, token):
        try:
            jwks = self.get_jwks()
            # Fetch public key for the token
            unverified_header = jwt.get_unverified_header(token)
            rsa_key = {}
            for key in jwks["keys"]:
                if key["kid"] == unverified_header["kid"]:
                    rsa_key = {
                        "kty": key["kty"],
                        "kid": key["kid"],
                        "use": key["use"],
                        "n": key["n"],
                        "e": key["e"]
                    }
            if not rsa_key:
                logger.error("Unable to find appropriate key.")
                return None
                
            public_key = jwt.algorithms.RSAAlgorithm.from_jwk(rsa_key)
            
            payload = jwt.decode(
                token,
                public_key,
                algorithms=["RS256"],
                audience="api://default",
                issuer="https://token.actions.githubusercontent.com"
            )

            # Restrict to one repository. A valid signature only proves the token
            # came from GitHub Actions — it says nothing about *whose* workflow.
            # With this check commented out (as it was), any workflow in any repo
            # on github.com could authenticate against these admin endpoints.
            expected_repo = getattr(settings, "GITHUB_OIDC_REPOSITORY", "")
            if not expected_repo:
                logger.error(
                    "GITHUB_OIDC_REPOSITORY is not configured; refusing OIDC auth. "
                    "Without it every GitHub Actions workflow would be trusted."
                )
                return None
            if payload.get("repository") != expected_repo:
                logger.warning(
                    "Rejected OIDC token from unexpected repository: %s",
                    payload.get("repository"),
                )
                return None

            return payload
        except Exception as e:
            logger.error("OIDC token validation failed: %s", e)
            return None


class AdminApiKey(APIKeyHeader):
    param_name = "X-Admin-Key"

    def authenticate(self, request, key):
        expected_key = getattr(settings, "ADMIN_API_KEY", "")
        if not expected_key or not key:
            return None
        # Constant-time compare so a caller can't recover the key byte-by-byte
        # from response timing.
        if secrets.compare_digest(str(key), str(expected_key)):
            return key
        return None


# ==========================================================================
# Schemas
# ==========================================================================

class SourceSchema(Schema):
    name: str


class ArticleSchema(Schema):
    id: int
    title: str
    slug: str
    url: str
    image_url: Optional[str] = None
    excerpt: str
    published_date: datetime
    source: SourceSchema


class ArticleDetailSchema(ArticleSchema):
    """V3: Returns excerpt + source_url for outbound. No raw HTML body."""
    content_hash: str


class StorySchema(Schema):
    id: int
    title: str
    slug: str
    summary: str
    first_seen_at: datetime
    last_updated_at: datetime
    source_count: int
    status: str
    image_url: Optional[str] = None  # Derived from first article


class StoryDetailSchema(StorySchema):
    articles: List[ArticleSchema]


class CursorPageSchema(Schema):
    """Cursor-based pagination response."""
    items: list
    next_cursor: Optional[str] = None
    previous_cursor: Optional[str] = None
    count: int


# ==========================================================================
# Cursor Pagination Helpers
# ==========================================================================

def encode_cursor(timestamp: datetime, pk: int) -> str:
    """
    Encode a (timestamp, id) pair as an opaque cursor string.

    Both paginated collections key on a timestamp plus the row id as a
    tiebreaker. The id matters: without it, rows sharing a timestamp — routine
    when a feed publishes a batch — can be skipped or repeated across pages.
    """
    raw = f"{timestamp.isoformat()}|{pk}"
    return base64.urlsafe_b64encode(raw.encode()).decode()


def decode_cursor(cursor: str) -> tuple[datetime, int]:
    """Decode an opaque cursor string back to (timestamp, id)."""
    raw = base64.urlsafe_b64decode(cursor.encode()).decode()
    date_str, pk_str = raw.split("|")
    return datetime.fromisoformat(date_str), int(pk_str)


# encode_story_cursor / decode_story_cursor were removed with the velocity-keyed
# pagination they served. Velocity is mutated continuously by the clustering
# task, so it could never be a stable pagination key — see list_stories().


# ==========================================================================
# Health & Monitoring
# ==========================================================================

@api.api_operation(["GET", "HEAD"], "/health/live", response={200: dict})
def health_live(request):
    """
    Liveness: is this process serving HTTP? Nothing else.

    HEAD is answered as well as GET because uptime monitors default to it —
    UptimeRobot does — and a GET-only route replies 405, which a monitor reads
    as an outage. A liveness check that reports down while the service is up is
    worse than no check: it trains you to ignore the alert.

    Separate from /health because the two answer different questions, and wiring
    a platform restart to the wrong one is a trap. /health reports degraded when
    ingest is stale or the clustering backlog is growing — neither of which a
    restart can fix. Point an orchestrator at it and a late cron becomes a
    restart loop: kill the container, come back, data is still stale, 503 again.

    This endpoint touches no database, no cache and no network, so it answers
    correctly while dependencies are down — which is exactly when a liveness
    check must not lie. Point platform health checks here; point monitoring and
    humans at /health.
    """
    return 200, {"status": "ok"}


@api.get("/health", response={200: dict, 503: dict})
def health(request):
    """
    Deep health check — verifies database, cache, and ingest freshness.

    Returns HTTP 503 when degraded. Previously this always returned 200 with a
    "degraded" string in the body, which no load balancer or uptime check reads —
    so a dead database looked healthy to every automated consumer.

    This is the *readiness and data* view, for monitoring and for humans. Do not
    point a platform health check at it — see /health/live for why.
    """
    status = {"status": "ok", "db": "ok", "cache": "ok", "ingest": "ok"}

    try:
        Article.objects.exists()
    except Exception as e:
        logger.error("Health check: database unreachable: %s", e)
        status["status"] = "degraded"
        status["db"] = "unreachable"

    try:
        cache.set("health_check", "ok", 5)
        if cache.get("health_check") != "ok":
            raise RuntimeError("Cache read mismatch")
    except Exception as e:
        logger.error("Health check: cache unreachable: %s", e)
        status["status"] = "degraded"
        status["cache"] = "unreachable"

    # Ingest staleness is reported separately from hard dependency failure — the
    # API still serves correctly, the data is just going stale.
    #
    # Read from the DATABASE, not the cache. This used to read a cache key
    # written by the ingest process, which cannot work whenever ingestion runs
    # somewhere else: on the $0 deployment it runs on a CI runner with its own
    # in-memory cache, so the API — a different process on a different host —
    # never saw the key and reported "no ingest recorded yet" indefinitely,
    # including while ingestion was succeeding every half hour.
    #
    # A staleness signal that cannot fire is worse than none: it makes the
    # degraded state undetectable while looking like it is being monitored.
    # Source.last_success_at is already persisted and crosses every boundary.
    try:
        from django.db.models import Max
        from django.utils import timezone

        last_ingest = Source.objects.filter(is_active=True).aggregate(
            latest=Max("last_success_at")
        )["latest"]

        if last_ingest:
            stale_minutes = (timezone.now() - last_ingest).total_seconds() / 60
            if stale_minutes > INGEST_STALE_MINUTES:
                status["status"] = "degraded"
                status["ingest"] = f"stale: {stale_minutes:.0f}m since last successful ingest"
            else:
                status["ingest"] = "ok"
        else:
            status["ingest"] = "unknown: no ingest recorded yet"
    except Exception:
        status["ingest"] = "unknown"

    # Clustering backlog. An article that is never clustered is invisible to
    # every reader, and no request-level check would reveal it — the API keeps
    # returning 200 over a feed that is quietly going stale.
    try:
        pending = Article.objects.filter(story__isnull=True).count()
        status["pending_clustering"] = pending
        if pending > CLUSTER_BACKLOG_DEGRADED:
            status["status"] = "degraded"
            status["clustering"] = f"backlog of {pending} unclustered articles"
        else:
            status["clustering"] = "ok"
    except Exception:
        status["clustering"] = "unknown"

    # Sources that are failing, so a dying registry is visible without opening
    # the dashboard.
    try:
        failing = Source.objects.filter(is_active=True, consecutive_failures__gt=0).count()
        status["sources_failing"] = failing
    except Exception:
        pass

    # Return the code as part of the tuple. Setting `response.status_code` on an
    # injected HttpResponse does NOT work in django-ninja — the body said
    # "degraded" while the status stayed 200, so every uptime check that keys on
    # the status code (which is most of them) saw a healthy service.
    return (503 if status["status"] != "ok" else 200), status


# Headlines shown per card in the framing switcher.
CARD_FRAMINGS = 3
# Outlet names listed under a card.
CARD_SOURCES = 5


def _card_articles(story_ids: list[int]) -> dict[int, dict]:
    """
    Fetch just the article fields the feed cards render, for one page of stories.

    A single values() query over the page's stories, returning minimal columns and
    no model instances. Ordered by (story, published_date, id) so attribution and
    framing reflect earliest reporting while image selection ranks every outlet's
    photograph across the cluster via `select_story_images` (rejecting publisher
    placeholders and diversifying fallback CDNs).
    """
    if not story_ids:
        return {}

    from core.services.image_quality import select_story_images

    rows = (
        Article.objects
        .filter(
            story_id__in=story_ids,
            source__trust_tier=Source.TrustTier.AUTO_PUBLISH,
        )
        .order_by('story_id', 'published_date', 'id')
        .values(
            'story_id', 'title', 'url', 'image_url', 'video_url', 'is_syndicated',
            'source__name', 'source__publisher_domain', 'source__url',
        )
    )

    cards: dict[int, dict] = {}
    for row in rows.iterator(chunk_size=500):
        card = cards.setdefault(row['story_id'], {
            'image_url': None,
            'image_credit': None,
            'image_candidates': [],
            '_image_entries': [],
            'sources': [],
            'framing_preview': [],
            '_seen': set(),
            '_video_publishers': set(),
        })

        # Counted in PUBLISHERS, like corroboration: two BBC feeds with the
        # same clip are one outlet that has video, not two.
        if row['video_url']:
            card['_video_publishers'].add(row['source__publisher_domain'] or row['source__name'])

        if row['image_url']:
            card['_image_entries'].append({
                'image_url': row['image_url'],
                'credit': row['source__name'],
                'is_syndicated': row.get('is_syndicated', False),
            })

        name = row['source__name']
        if name in card['_seen']:
            continue
        card['_seen'].add(name)

        if len(card['sources']) < CARD_SOURCES:
            card['sources'].append(name)
        if len(card['framing_preview']) < CARD_FRAMINGS:
            card['framing_preview'].append({
                'source': name,
                'title': row['title'],
                'url': row['url'],
            })

    for card in cards.values():
        card.pop('_seen', None)
        card['video_outlets'] = len(card.pop('_video_publishers', ()))
        best_url, best_credit, candidates = select_story_images(card.pop('_image_entries', ()))
        card['image_url'] = best_url
        card['image_credit'] = best_credit
        card['image_candidates'] = [c['url'] for c in candidates]
    return cards


# ==========================================================================
# Public API — Stories (V3 primary entity)
# ==========================================================================

@api.get("/stories", response=dict)
@rate_limit(60, 60)
def list_stories(
    request,
    cursor: Optional[str] = None,
    limit: int = 20,
    category: Optional[str] = None,
    status: Optional[str] = None,
    min_sources: Optional[int] = None,
    sort: str = "latest",
    q: Optional[str] = None,
):
    """
    List story clusters with cursor pagination.
    Stories are the primary entity — aggregated multi-source coverage.

    min_sources  Minimum independent publishers. This is the corroboration
                 filter: 1 = everything, 2 = at least one confirmation, 3+ =
                 independently corroborated. Preferred over `status`, which
                 names an internal pipeline state rather than a reader's intent.
    status       Legacy tier filter (wire/developing/corroborated). Retained so
                 existing links keep working.
    sort=latest    (default) newest first. Stable, so pagination is correct.
    sort=velocity  fastest-accumulating first. Ranking snapshot only — see below.
    q            Optional full-text / headline search filter.
    """
    limit = max(1, min(limit, 50))  # Cap page size

    if sort not in ("latest", "velocity", "momentum", "significance"):
        sort = "latest"

    q_clean = (q or "").strip()[:120]
    q_key = q_clean.lower() or "all"

    # Response cache for the feed.
    #
    # This is the most-requested endpoint in the product and had no cache at
    # all, while story *detail* had 300s — backwards. The contents only change
    # when clustering runs, so the key carries the same generation counter that
    # ingestion bumps: a new batch of stories invalidates every page at once,
    # and nothing is served stale across it.
    #
    # The ranking editions benefit most. `momentum` runs a filtered
    # COUNT(DISTINCT) grouped across articles — 326ms warm — and recomputing
    # that per reader is pure waste when every reader gets the same answer.
    from core.services.answer_cache import current_generation

    feed_cache_key = (
        f"feed:{current_generation()}:{sort}:{category or 'all'}:"
        f"{status or 'all'}:{min_sources or 1}:{q_key}:{limit}:{cursor or 'start'}"
    )
    cached_feed = cache.get(feed_cache_key)
    if cached_feed is not None:
        return cached_feed

    # Articles are NOT prefetched here.
    #
    # This used to hydrate every publishable article of every story on the page
    # — full model instances, with their Source joined — purely to (a) count
    # publishers and (b) take three headlines and one image. Both counts are
    # already denormalised onto the Story row, so a 30-article cluster loaded 30
    # objects to use three. Measured at 81ms of a 148ms request, and it grew
    # with cluster size, so the best-covered stories were the most expensive to
    # list.
    #
    # The few article fields the card needs are fetched afterwards in one
    # values() query over just the stories on this page. See _card_articles().
    qs = (
        Story.objects.select_related('storyline')
        .defer('embedding', 'ai_summary', 'cascade_dag', 'framing_matrix', 'storyline__embedding')
        .prefetch_related('categories')
    )

    # Build filtered queryset (before cursor application)
    if category:
        qs = qs.filter(categories__slug__iexact=category)
    if status:
        qs = qs.filter(status=status)
    if min_sources and min_sources > 1:
        qs = qs.filter(independent_count__gte=min_sources)
    if q_clean:
        sq = SearchQuery(q_clean, config=SEARCH_CONFIG, search_type='websearch')
        qs = qs.filter(
            Q(articles__search_vector=sq) | Q(title__icontains=q_clean)
        ).distinct()

    # Count BEFORE cursor pagination — cached, since COUNT over the archive is
    # too expensive to run on every page load.
    filtered_count = None
    if sort == "latest":
        count_cache_key = (
            f"stories_count:{current_generation()}:{category or 'all'}:"
            f"{status or 'all'}:{min_sources or 1}:{q_key}"
        )
        filtered_count = cache.get(count_cache_key)
        if filtered_count is None:
            filtered_count = qs.count()
            cache.set(count_cache_key, filtered_count, timeout=60)

    if sort == "momentum":
        qs = qs.filter(momentum_outlets__gte=2).order_by(
            '-momentum_outlets', '-last_updated_at', '-id'
        )
        stories = list(qs[:limit])
        has_next = False

    elif sort == "significance":
        qs = qs.order_by('-independent_count', '-source_count', '-first_seen_at', '-id')
        stories = list(qs[:limit])
        has_next = False

    elif sort == "velocity":
        qs = qs.order_by('-velocity_score', '-first_seen_at', '-id')
        stories = list(qs[:limit])
        has_next = False
    else:
        qs = qs.order_by('-first_seen_at', '-id')

        if cursor:
            try:
                cursor_date, cursor_id = decode_cursor(cursor)
                qs = qs.filter(
                    Q(first_seen_at__lt=cursor_date) |
                    Q(first_seen_at=cursor_date, id__lt=cursor_id)
                )
            except Exception:
                pass  # Invalid cursor — return from beginning

        stories = list(qs[:limit + 1])
        has_next = len(stories) > limit
        stories = stories[:limit]

    # One values() query for the handful of article fields the cards need,
    # across every story on this page.
    cards = _card_articles([s.pk for s in stories])

    from core.mcp import derive_story_card_epistemic, derive_story_card_proof_hash

    items = []
    for story in stories:
        card = cards.get(story.pk, {})
        ep = derive_story_card_epistemic(story)
        p_hash = derive_story_card_proof_hash(story, epistemic=ep)

        items.append({
            "id": story.id,
            "title": story.title,
            "slug": story.slug,
            "summary": story.summary,
            "first_seen_at": story.first_seen_at.isoformat(),
            "last_updated_at": story.last_updated_at.isoformat(),
            "source_count": story.source_count,
            "independent_count": story.independent_count,
            "original_reporting_count": min(
                getattr(story, "original_reporting_count", story.independent_count),
                story.independent_count,
            ),
            "velocity_score": story.velocity_score,
            "status": story.status,
            "image_url": card.get("image_url"),
            "image_credit": card.get("image_credit"),
            "image_candidates": card.get("image_candidates", []),
            "categories": topic_slugs(story),
            "sources": card.get("sources", []),
            "framing_preview": card.get("framing_preview", []),
            "video_outlets": card.get("video_outlets", 0),
            "recent_outlets": story.momentum_outlets if sort == "momentum" else None,
            "storyline_slug": story.storyline.slug if story.storyline_id and story.storyline else None,
            "storyline_title": story.storyline.title if story.storyline_id and story.storyline else None,
            "epistemic": ep,
            "proof_hash": p_hash,
        })

    next_cursor = None
    if has_next and stories:
        last = stories[-1]
        next_cursor = encode_cursor(last.first_seen_at, last.id)

    payload = {
        "items": items,
        "next_cursor": next_cursor,
        "count": filtered_count if filtered_count is not None else len(items),
        "sort": sort,
    }

    cache.set(feed_cache_key, payload, timeout=120)
    return payload


def _build_story_detail_payload(story_slug: str) -> dict:
    """Build and cache the full V7 story verification dossier payload."""
    from core.invalidation import story_cache_key
    from core.mcp import (
        compute_story_v7_enrichment,
        derive_story_card_epistemic,
        derive_story_card_proof_hash,
    )
    from core.services.evidence import (
        METHODOLOGY_VERSION,
        build_dual_timeline,
        compare_newsroom_coverage,
        compute_freshness,
        get_coverage_health,
        get_story_claims_payload,
    )
    from core.services.image_quality import select_story_images

    cache_key = story_cache_key(story_slug)
    cached = cache.get(cache_key)
    if cached:
        return cached

    story = get_object_or_404(
        Story.objects.select_related('storyline')
        .defer('embedding', 'storyline__embedding')
        .prefetch_related('categories'),
        slug=story_slug,
    )

    filtered_articles = list(
        story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
        .select_related('source')
        .defer('content', 'embedding', 'search_vector')
        .order_by('-published_date', '-id')
    )
    chronological_articles = list(reversed(filtered_articles))

    claims = get_story_claims_payload(story, chronological_articles)
    newsroom_comparison = compare_newsroom_coverage(story, chronological_articles)
    dual_timeline = build_dual_timeline(story, chronological_articles)
    coverage_health = get_coverage_health()
    v7 = compute_story_v7_enrichment(
        story,
        chronological_articles,
        claims,
        coverage_health,
    )
    role_by_id = v7["cascade_roles_by_article_id"]

    articles = []
    for article in filtered_articles:
        articles.append({
            "id": article.id,
            "title": article.title,
            "slug": article.slug,
            "url": article.url,
            "canonical_url": article.canonical_url or article.url,
            "author": article.author or None,
            "excerpt": article.excerpt,
            "image_url": article.image_url,
            "video_url": article.video_url,
            "published_date": article.published_date.isoformat(),
            "source_updated_at": (
                article.source_updated_at.isoformat() if article.source_updated_at else None
            ),
            "is_syndicated": article.is_syndicated,
            "wire_credit": article.wire_credit or None,
            "independence_group_id": article.independence_group_id or None,
            "cascade_role": getattr(article, "cascade_role", "") or role_by_id.get(article.id) or None,
            "version_count": int(getattr(article, "version_count", 1) or 1),
            "content_kind": getattr(article, "content_kind", "report") or "report",
            "source": {
                "name": article.source.name,
                "publisher": article.source.publisher_domain or article.source.name,
                "source_type": article.source.source_type,
                "source_role": getattr(article.source, "source_role", "major_newsroom"),
                "region": getattr(article.source, "region", "global"),
                "parent_organization": getattr(article.source, "parent_organization", "") or None,
            },
        })

    best_image_url, best_image_credit, ranked_image_gallery = select_story_images(
        [
            {
                "image_url": a.image_url,
                "credit": a.source.name,
                "is_syndicated": a.is_syndicated,
            }
            for a in chronological_articles
            if a.image_url
        ]
    )

    orig_count = min(
        getattr(story, "original_reporting_count", story.independent_count),
        story.independent_count,
    )
    evidence_strength = (
        "high" if orig_count >= 3 else ("moderate" if orig_count == 2 else "limited")
    )
    cached_audio = (
        story.ai_summary.get("audio")
        if isinstance(story.ai_summary, dict) else None
    )

    spoken_segments = []
    try:
        from core.services.briefing_audio import build_story_spoken_segments

        spoken_segments = build_story_spoken_segments(story)
    except Exception:  # noqa: BLE001
        pass

    storyline_payload = None
    storyline_stories = []
    if story.storyline_id and story.storyline is not None:
        sl = story.storyline
        siblings = list(
            Story.objects.filter(storyline_id=sl.id)
            .exclude(pk=story.pk)
            .defer("embedding", "ai_summary", "cascade_dag", "framing_matrix")
            .prefetch_related("categories")
            .order_by("-independent_count", "-first_seen_at")[:8]
        )
        sib_cards = _card_articles([s.pk for s in siblings])
        storyline_payload = {
            "id": sl.id,
            "slug": sl.slug,
            "title": sl.title,
            "summary": sl.summary,
            "story_count": sl.story_count,
            "independent_outlet_count": sl.independent_outlet_count,
            "first_seen_at": sl.first_seen_at.isoformat(),
            "last_updated_at": sl.last_updated_at.isoformat(),
        }
        for sib in siblings:
            sc = sib_cards.get(sib.pk, {})
            sib_ep = derive_story_card_epistemic(sib)
            storyline_stories.append({
                "id": sib.id,
                "slug": sib.slug,
                "title": sib.title,
                "status": sib.status,
                "independent_count": sib.independent_count,
                "original_reporting_count": min(
                    getattr(sib, "original_reporting_count", sib.independent_count),
                    sib.independent_count,
                ),
                "source_count": sib.source_count,
                "first_seen_at": sib.first_seen_at.isoformat(),
                "last_updated_at": sib.last_updated_at.isoformat(),
                "sources": sc.get("sources", []),
                "categories": topic_slugs(sib),
                "epistemic": sib_ep,
                "proof_hash": derive_story_card_proof_hash(sib, epistemic=sib_ep),
            })

    result = {
        "id": story.id,
        "title": story.title,
        "slug": story.slug,
        "summary": story.summary,
        "ai_summary": story.ai_summary,
        "synthesis_status": story.synthesis_status,
        "synthesized_at": story.synthesized_at.isoformat() if story.synthesized_at else None,
        "first_seen_at": story.first_seen_at.isoformat(),
        "last_updated_at": story.last_updated_at.isoformat(),
        "source_count": story.source_count,
        "independent_count": story.independent_count,
        "original_reporting_count": orig_count,
        "wire_reprints": max(story.independent_count - orig_count, 0),
        "velocity_score": story.velocity_score,
        "status": story.status,
        "image_url": best_image_url,
        "image_credit": best_image_credit,
        "image_candidates": [c["url"] for c in ranked_image_gallery],
        "image_gallery": ranked_image_gallery,
        "evidence_strength": evidence_strength,
        "freshness": compute_freshness(story.last_updated_at),
        "methodology_version": METHODOLOGY_VERSION,
        "coverage_health": coverage_health,
        "sources_incomplete": bool(coverage_health.get("sources_incomplete", False)),
        "categories": topic_slugs(story),
        "storyline": storyline_payload,
        "storyline_stories": storyline_stories,
        "articles": articles,
        "claims": claims,
        "newsroom_comparison": newsroom_comparison,
        "dual_timeline": dual_timeline,
        "corrections": dual_timeline.get("corrections", []),
        "epistemic": v7["epistemic"],
        "cascade": v7["cascade"],
        "cascade_dag": v7["cascade"],
        "framing_matrix": v7["framing_matrix"],
        "trajectory": v7["trajectory"],
        "verification_receipt": v7["verification_receipt"],
        "proof_hash": v7["proof_hash"],
        "audio": cached_audio,
        "spoken_segments": spoken_segments,
    }

    cache.set(cache_key, result, timeout=300)
    return result


@api.get("/stories/{story_slug}", response=dict)
@rate_limit(60, 60)
def get_story(request, story_slug: str):
    """
    Get a story cluster by slug — shows all contributing articles, claims,
    cascade DAG, framing matrix, Subjective Logic `(b, d, u, K)`, trajectory,
    and Ed25519 + Merkle verification receipt. Supports `Accept: text/markdown`.
    """
    payload = _build_story_detail_payload(story_slug)
    if _wants_markdown(request):
        return _markdown_response(_render_story_markdown(payload, request))
    return payload


@api.get("/stories/{story_slug}/trajectory", response=dict)
@rate_limit(60, 60)
def get_story_trajectory_endpoint(request, story_slug: str):
    """Chronological corroboration status-transition ledger and confirmation latencies."""
    from core.lifecycle import get_story_trajectory
    from core.services.answer_cache import current_generation

    cache_key = f"story_traj:{current_generation()}:{story_slug}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    story = get_object_or_404(
        Story.objects.only(
            "id",
            "slug",
            "title",
            "status",
            "first_seen_at",
            "last_updated_at",
            "independent_count",
            "original_reporting_count",
            "belief",
            "conflict_k",
        ),
        slug=story_slug,
    )
    payload = get_story_trajectory(story)
    cache.set(cache_key, payload, timeout=180)
    return payload


@api.get("/stories/{story_slug}/receipt", response=dict)
@rate_limit(60, 60)
def get_story_receipt_endpoint(request, story_slug: str):
    """Offline-verifiable Ed25519 + RFC 9162 Merkle receipt bundle (`ultranews-receipt-v1`)."""
    from core.services.answer_cache import current_generation

    cache_key = f"story_receipt:{current_generation()}:{story_slug}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    dossier = _build_story_detail_payload(story_slug)
    receipt = dossier["verification_receipt"]
    cache.set(cache_key, receipt, timeout=180)
    return receipt


@api.get("/stories/{story_slug}/markdown")
@rate_limit(60, 60)
def get_story_markdown_endpoint(request, story_slug: str):
    """Citation-ready Markdown verification dossier for AI agents and OSINT readers."""
    dossier = _build_story_detail_payload(story_slug)
    return _markdown_response(_render_story_markdown(dossier, request))


# ==========================================================================
# Public API — Developing Storylines (V6 Two-Level Macro Threads)
# ==========================================================================

@api.get("/storylines", response=dict)
@rate_limit(60, 60)
def list_storylines(request, limit: int = 12):
    """
    List active developing Storylines grouping distinct corroborated atomic
    stories into multi-event sagas without merging their claim ledgers.

    Runs in <= 4 total SQL queries regardless of storyline count (replacing the
    legacy 91-query N+1 loop) and caches by corpus generation for 180s.
    """
    from core.mcp import derive_story_card_epistemic, derive_story_card_proof_hash
    from core.services.answer_cache import current_generation

    limit = min(max(limit, 1), 30)
    cache_key = f"storylines:{current_generation()}:{limit}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    storylines = list(
        Storyline.objects.filter(is_active=True, story_count__gte=2)
        .select_related("primary_category")
        .defer("embedding")
        .order_by("-independent_outlet_count", "-story_count", "-last_updated_at")[:limit]
    )
    if not storylines:
        empty_payload = {"count": 0, "items": []}
        cache.set(cache_key, empty_payload, timeout=180)
        return empty_payload

    sl_ids = [sl.id for sl in storylines]
    ranked_members = list(
        Story.objects.filter(storyline_id__in=sl_ids)
        .defer("embedding", "ai_summary", "cascade_dag", "framing_matrix")
        .annotate(
            _rn=Window(
                expression=RowNumber(),
                partition_by=[F("storyline_id")],
                order_by=[
                    F("independent_count").desc(),
                    F("first_seen_at").desc(),
                    F("id").desc(),
                ],
            )
        )
        .filter(_rn__lte=4)
        .order_by("storyline_id", "_rn")
    )

    members_by_sl: dict[int, list[Story]] = defaultdict(list)
    for member in ranked_members:
        if member.storyline_id is not None:
            members_by_sl[member.storyline_id].append(member)

    cards = _card_articles([s.pk for s in ranked_members])

    items = []
    for sl in storylines:
        member_stories = members_by_sl.get(sl.id, [])
        top_cards = []
        for s in member_stories:
            c = cards.get(s.pk, {})
            ep = derive_story_card_epistemic(s)
            top_cards.append({
                "id": s.id,
                "slug": s.slug,
                "title": s.title,
                "status": s.status,
                "independent_count": s.independent_count,
                "original_reporting_count": min(
                    getattr(s, "original_reporting_count", s.independent_count),
                    s.independent_count,
                ),
                "source_count": s.source_count,
                "first_seen_at": s.first_seen_at.isoformat(),
                "image_url": c.get("image_url"),
                "sources": c.get("sources", []),
                "epistemic": ep,
                "proof_hash": derive_story_card_proof_hash(s, epistemic=ep),
            })
        items.append({
            "id": sl.id,
            "slug": sl.slug,
            "title": sl.title,
            "summary": sl.summary,
            "primary_category": sl.primary_category.slug if sl.primary_category_id else None,
            "story_count": sl.story_count,
            "independent_outlet_count": sl.independent_outlet_count,
            "first_seen_at": sl.first_seen_at.isoformat(),
            "last_updated_at": sl.last_updated_at.isoformat(),
            "top_stories": top_cards,
        })

    payload = {"count": len(items), "items": items}
    cache.set(cache_key, payload, timeout=180)
    return payload


@api.get("/storylines/{storyline_slug}", response=dict)
@rate_limit(60, 60)
def get_storyline(request, storyline_slug: str):
    """
    Full developing Storyline dossier listing every distinct atomic Story
    linked under this macro thread, with publisher coverage & chronology.
    """
    from core.mcp import derive_story_card_epistemic, derive_story_card_proof_hash
    from core.services.answer_cache import current_generation

    cache_key = f"storyline:{current_generation()}:{storyline_slug}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    sl = get_object_or_404(
        Storyline.objects.select_related("primary_category").defer("embedding"),
        slug=storyline_slug,
    )
    member_stories = list(
        sl.stories.defer("embedding", "ai_summary", "cascade_dag", "framing_matrix")
        .prefetch_related("categories")
        .order_by("-independent_count", "-first_seen_at")[:40]
    )
    cards = _card_articles([s.pk for s in member_stories])
    stories_payload = []
    for s in member_stories:
        c = cards.get(s.pk, {})
        ep = derive_story_card_epistemic(s)
        stories_payload.append({
            "id": s.id,
            "slug": s.slug,
            "title": s.title,
            "summary": s.summary,
            "status": s.status,
            "independent_count": s.independent_count,
            "original_reporting_count": min(
                getattr(s, "original_reporting_count", s.independent_count),
                s.independent_count,
            ),
            "source_count": s.source_count,
            "first_seen_at": s.first_seen_at.isoformat(),
            "last_updated_at": s.last_updated_at.isoformat(),
            "image_url": c.get("image_url"),
            "image_credit": c.get("image_credit"),
            "sources": c.get("sources", []),
            "framing_preview": c.get("framing_preview", []),
            "categories": topic_slugs(s),
            "epistemic": ep,
            "proof_hash": derive_story_card_proof_hash(s, epistemic=ep),
        })
    payload = {
        "id": sl.id,
        "slug": sl.slug,
        "title": sl.title,
        "summary": sl.summary,
        "primary_category": sl.primary_category.slug if sl.primary_category_id else None,
        "story_count": len(stories_payload),
        "independent_outlet_count": sl.independent_outlet_count,
        "first_seen_at": sl.first_seen_at.isoformat(),
        "last_updated_at": sl.last_updated_at.isoformat(),
        "stories": stories_payload,
    }
    cache.set(cache_key, payload, timeout=180)
    return payload


# ==========================================================================
# Public API — Articles (V3: excerpt-only display model)
# ==========================================================================

@api.get("/news", response=dict)
@rate_limit(60, 60)
def list_news(
    request,
    q: Optional[str] = None,
    category: Optional[str] = None,
    cursor: Optional[str] = None,
    limit: int = 20,
    # Legacy offset support for backward compatibility
    offset: Optional[int] = None,
):
    """
    List articles with optional search and category filtering.
    Supports cursor pagination (preferred) and legacy offset pagination.
    """
    limit = min(limit, 50)

    # Input validation: limit query length
    if q and len(q) > 200:
        q = q[:200]

    qs = (
        Article.objects.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
        .select_related('source', 'story')
        .defer(
            'content',
            'embedding',
            'search_vector',
            'story__embedding',
            'story__ai_summary',
            'story__cascade_dag',
            'story__framing_matrix',
        )
        .prefetch_related('categories')
    )

    if category:
        qs = qs.filter(categories__slug__iexact=category)

    if q:
        query = SearchQuery(q, config=SEARCH_CONFIG, search_type='websearch')
        qs = qs.filter(search_vector=query).annotate(
            rank=SearchRank(F('search_vector'), query)
        ).order_by('-rank', '-published_date', '-id')
    else:
        qs = qs.order_by('-published_date', '-id')

    # Cursor pagination (preferred)
    if cursor and not q:  # Can't use cursor with search ranking
        try:
            cursor_date, cursor_id = decode_cursor(cursor)
            qs = qs.filter(
                published_date__lte=cursor_date,
            ).exclude(
                published_date=cursor_date,
                id__gte=cursor_id,
            )
        except Exception:
            pass

    # Legacy offset support
    if offset is not None and not cursor:
        logger.warning(
            "DEPRECATION WARNING: Offset pagination is deprecated. "
            "Please migrate to cursor-based pagination (/api/v1/articles)."
        )
        qs = qs[offset:offset + limit + 1]
        items_list = list(qs)
        has_next = len(items_list) > limit
        items_list = items_list[:limit]
    else:
        items_list = list(qs[:limit + 1])
        has_next = len(items_list) > limit
        items_list = items_list[:limit]

    items = []
    for article in items_list:
        items.append({
            "id": article.id,
            "title": article.title,
            "slug": article.slug,
            "url": article.url,
            "image_url": article.image_url,
            "excerpt": article.excerpt,
            "published_date": article.published_date.isoformat(),
            "source": {"name": article.source.name},
            "story_slug": article.story.slug if article.story else None,
            "story_source_count": article.story.source_count if article.story else 1,
            "story_status": article.story.status if article.story else "wire",
        })

    next_cursor = None
    if has_next and items_list and not q:
        last = items_list[-1]
        next_cursor = encode_cursor(last.published_date, last.id)

    count_qs = Article.objects.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
    if category:
        count_qs = count_qs.filter(categories__slug__iexact=category)
    if q:
        count_qs = count_qs.filter(
            search_vector=SearchQuery(q, config=SEARCH_CONFIG, search_type='websearch')
        )

    count_cache_key = f"news_count:{category or 'all'}:{q or 'none'}"
    filtered_count = cache.get(count_cache_key)
    if filtered_count is None:
        filtered_count = count_qs.count()
        cache.set(count_cache_key, filtered_count, timeout=60)

    return {
        "items": items,
        "next_cursor": next_cursor,
        "count": filtered_count,
    }


@api.get("/articles/{slug}", response=dict)
@rate_limit(60, 60)
def get_article(request, slug: str):
    """
    Get a single article by slug.
    V3: Returns excerpt + source outbound URL. No raw HTML body rendering.
    """
    if len(slug) > 500:
        slug = slug[:500]

    cache_key = f"article:{slug}"
    cached = cache.get(cache_key)
    if cached:
        return cached

    article = get_object_or_404(
        Article.objects.select_related('source', 'story').defer(
            'content',
            'embedding',
            'search_vector',
            'story__embedding',
            'story__ai_summary',
            'story__cascade_dag',
            'story__framing_matrix',
        ),
        slug=slug,
    )

    result = {
        "id": article.id,
        "title": article.title,
        "slug": article.slug,
        "url": article.url,
        "image_url": article.image_url,
        "excerpt": article.excerpt,
        "published_date": article.published_date.isoformat(),
        "source": {"name": article.source.name},
        "story_slug": article.story.slug if article.story else None,
        "story_source_count": article.story.source_count if article.story else 1,
        "story_status": article.story.status if article.story else "wire",
        "categories": list(article.categories.values_list('slug', flat=True)),
    }

    cache.set(cache_key, result, timeout=300)
    return result


# ==========================================================================
# Public API — Topic pulse
# ==========================================================================

@api.get("/topics", response=dict)
def topics_pulse(request):
    """Per-topic pulse: today vs the beat's norm, confirmed share, 7-day series, related beats."""
    from core.services.topic_pulse import topic_pulse

    return topic_pulse()


# ==========================================================================
# Public API — Sources (Registry & Health)
# ==========================================================================

@api.get("/sources", response=list)
def list_sources(request):
    """
    Public endpoint listing all active news sources with health metadata.
    Used by the RSS/Sources page to show the inbound feed infrastructure.
    """
    from django.db.models import Count as DbCount
    from django.utils import timezone as dj_timezone

    from core.source_registry import REGION_LABELS, TIER_LABELS
    from core.source_registry import SOURCES as REGISTRY_SOURCES

    sources = Source.objects.filter(is_active=True).annotate(
        _article_count=DbCount('articles')
    ).order_by('name')

    # Build a lookup from registry for tier/region metadata
    registry_lookup = {s["url"]: s for s in REGISTRY_SOURCES}

    # Health is classified here rather than in the frontend. The thresholds are
    # domain rules about ingestion, and one reference instant keeps every source
    # judged consistently — the UI was recomputing "now" per row while rendering.
    now = dj_timezone.now()

    result = []
    for s in sources:
        registry_entry = registry_lookup.get(s.url, {})
        tier = registry_entry.get("tier", 4)
        region = registry_entry.get("region", "global")

        # Health is judged on the last SUCCESSFUL fetch, not the last attempt —
        # a source failing every 30 minutes has a recent `last_fetched_at` and
        # would otherwise look fresh.
        reference = s.last_success_at or s.last_fetched_at
        hours_since_success = (
            (now - reference).total_seconds() / 3600 if reference else None
        )

        if hours_since_success is None:
            # Registered but never fetched — a source added since the last
            # ingest cycle. Reporting that as "failing" is simply wrong, and it
            # made a freshly-seeded registry look entirely broken.
            health = "pending"
        elif s.consecutive_failures >= 3 or hours_since_success > 24:
            health = "failing"
        elif s.consecutive_failures > 0 or hours_since_success > 6:
            health = "stale"
        else:
            health = "active"

        result.append({
            "health": health,
            "name": s.name,
            # The newsroom behind the feed. Several feeds can share one: "BBC
            # News" and "BBC World" are two entries here and one publisher.
            # Without this the Sources page counted its own rows and reported
            # 41 publishers for 41 feeds, which is the same mistake the story
            # page was making — and this is the page that exists to explain
            # what a source IS.
            "publisher_domain": s.publisher_domain or "",
            "url": s.url,
            "source_type": s.source_type,
            "source_role": getattr(s, "source_role", "major_newsroom"),
            "parent_organization": getattr(s, "parent_organization", "") or None,
            "country": getattr(s, "country", "") or None,
            "language": getattr(s, "language", "en") or "en",
            "tier": tier,
            "tier_label": TIER_LABELS.get(tier, "Unknown"),
            "region": s.region or region,
            "region_label": REGION_LABELS.get(s.region or region, (s.region or region).title()),
            "is_active": s.is_active,
            "last_fetched_at": s.last_fetched_at.isoformat() if s.last_fetched_at else None,
            "last_success_at": s.last_success_at.isoformat() if s.last_success_at else None,
            "consecutive_failures": s.consecutive_failures,
            "articles_broken_first": s.articles_broken_first,
            "corroboration_rate": round(s.corroboration_rate, 1),
            "original_reporting_rate": round(getattr(s, "original_reporting_rate", 100.0), 1),
            "article_count": s._article_count,
        })
    
    return result


# ==========================================================================
# Public API — Related Stories (Semantic Similarity)
# ==========================================================================

@api.get("/stories/{story_slug}/related", response=dict)
@rate_limit(60, 60)
def get_related_stories(request, story_slug: str, limit: int = 5):
    """
    Find semantically related story clusters using pgvector cosine similarity.
    Uses `_card_articles()` + `.defer('embedding', 'ai_summary')` instead of
    hydrating every related article row, cutting Neon egress ~180x.
    """
    from core.mcp import derive_story_card_epistemic, derive_story_card_proof_hash
    from core.services.answer_cache import current_generation

    limit = max(1, min(limit, 10))
    cache_key = f"related:{current_generation()}:{story_slug}:{limit}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    story = get_object_or_404(Story.objects.only("id", "slug", "embedding"), slug=story_slug)

    if story.embedding is None:
        empty = {"items": []}
        cache.set(cache_key, empty, timeout=180)
        return empty

    try:
        from pgvector.django import CosineDistance

        related = list(
            Story.objects.defer("embedding", "ai_summary", "cascade_dag", "framing_matrix")
            .prefetch_related("categories")
            .filter(embedding__isnull=False)
            .exclude(id=story.id)
            .order_by(CosineDistance("embedding", story.embedding))[:limit]
        )
        cards = _card_articles([s.id for s in related])

        items = []
        for s in related:
            card = cards.get(s.id, {})
            ep = derive_story_card_epistemic(s)
            items.append({
                "id": s.id,
                "title": s.title,
                "slug": s.slug,
                "summary": s.summary,
                "first_seen_at": s.first_seen_at.isoformat(),
                "last_updated_at": s.last_updated_at.isoformat(),
                "source_count": s.source_count,
                "independent_count": s.independent_count,
                "original_reporting_count": min(
                    getattr(s, "original_reporting_count", s.independent_count),
                    s.independent_count,
                ),
                "status": s.status,
                "image_url": card.get("image_url"),
                "image_credit": card.get("image_credit"),
                "image_candidates": card.get("image_candidates", []),
                "sources": card.get("sources", []),
                "categories": topic_slugs(s),
                "epistemic": ep,
                "proof_hash": derive_story_card_proof_hash(s, epistemic=ep),
            })

        payload = {"items": items}
        cache.set(cache_key, payload, timeout=180)
        return payload
    except Exception as e:
        logger.warning("Related stories lookup failed for %s: %s", story_slug, e)
        return {"items": []}


# ==========================================================================
# The Briefing (Global, Regional & Agent Markdown Editions)
# ==========================================================================

@api.get("/briefing/markdown")
@rate_limit(60, 60)
def get_briefing_markdown_endpoint(
    request,
    region: Optional[str] = None,
    topic: Optional[str] = None,
    hours: Optional[int] = None,
    limit: Optional[int] = None,
):
    """Citation-ready Markdown edition of today's corroborated Wire Room Briefing."""
    from core.services.briefing import get_briefing_optional

    bounded_hours = max(1, min(168, int(hours))) if hours is not None else None
    bounded_limit = max(1, min(25, int(limit))) if limit is not None else None
    briefing = get_briefing_optional(
        region=(region or "").strip().lower() or None,
        topic=(topic or "").strip().lower() or None,
        window_hours=bounded_hours,
        limit=bounded_limit,
    )
    if briefing is None:
        return _markdown_response(
            "# Briefing Unavailable\n\nThe briefing is unavailable right now.\n",
            status=503,
        )
    return _markdown_response(
        _render_briefing_markdown(briefing, request),
        cache_control="public, s-maxage=120, stale-while-revalidate=900",
    )


@api.get("/briefing", response={200: dict, 503: dict})
@rate_limit(60, 60)
def get_briefing(
    request,
    region: Optional[str] = None,
    topic: Optional[str] = None,
    hours: Optional[int] = None,
    limit: Optional[int] = None,
):
    """
    Today's corroborated stories, digested, with [n] citations.
    Supports optional `region` (global, africa, nigeria, europe, americas,
    asia, middle-east, oceania), `topic`, `hours` (1–168), `limit` (1–25),
    and `Accept: text/markdown` content negotiation.
    """
    from core.services.briefing import get_briefing_optional

    bounded_hours = max(1, min(168, int(hours))) if hours is not None else None
    bounded_limit = max(1, min(25, int(limit))) if limit is not None else None
    briefing = get_briefing_optional(
        region=(region or "").strip().lower() or None,
        topic=(topic or "").strip().lower() or None,
        window_hours=bounded_hours,
        limit=bounded_limit,
    )
    if briefing is None:
        return 503, {"detail": "The briefing is unavailable right now."}
    if _wants_markdown(request):
        return _markdown_response(
            _render_briefing_markdown(briefing, request),
            cache_control="public, s-maxage=120, stale-while-revalidate=900",
        )
    request._edge_cache_control = "public, s-maxage=120, stale-while-revalidate=900"
    return briefing


# ==========================================================================
# Evidence Graph, Newsroom Comparison, Corrections, Methodology & Story Audio
# ==========================================================================

@api.get("/stories/{story_slug}/comparison", response=dict)
@rate_limit(60, 60)
def get_story_comparison(request, story_slug: str, outlets: Optional[str] = None):
    """Compare how independent newsrooms cover this story."""
    from core.services.evidence import compare_newsroom_coverage

    story = get_object_or_404(
        Story.objects.defer('embedding', 'cascade_dag', 'framing_matrix').prefetch_related('categories'),
        slug=story_slug,
    )
    articles = list(
        story.articles.filter(source__trust_tier=Source.TrustTier.AUTO_PUBLISH)
        .select_related('source')
        .defer('content', 'embedding', 'search_vector')
        .order_by('published_date', 'id')
    )
    outlet_list = [o.strip() for o in outlets.split(",") if o.strip()] if outlets else None
    return compare_newsroom_coverage(story, articles=articles, outlets_filter=outlet_list)


@api.get("/stories/{story_slug}/updates", response=dict)
@rate_limit(60, 60)
def get_story_updates(request, story_slug: str, since: Optional[str] = None):
    """Return meaningful article additions and revisions on a story since `since`."""
    from core.services.evidence import compute_story_updates

    story = get_object_or_404(
        Story.objects.defer('embedding', 'ai_summary', 'cascade_dag', 'framing_matrix'),
        slug=story_slug,
    )
    since_dt = None
    if since:
        try:
            since_dt = datetime.fromisoformat(since.replace("Z", "+00:00"))
        except ValueError as exc:
            raise HttpError(400, "Invalid ISO-8601 timestamp for `since`.") from exc
    return compute_story_updates(story, since=since_dt)


@api.get("/stories/{story_slug}/audio", response=dict)
@rate_limit(15, 60)
def get_story_audio(request, story_slug: str):
    """
    Studio-quality broadcast audio for a single story's intelligence brief.
    """
    from core.services.briefing_audio import build_story_spoken_segments, ensure_story_audio

    request._edge_cache_control = "no-store"
    story = get_object_or_404(
        Story.objects.defer('embedding', 'cascade_dag', 'framing_matrix').prefetch_related('categories'),
        slug=story_slug,
    )
    segments = build_story_spoken_segments(story)
    audio = ensure_story_audio(story)
    if audio and isinstance(audio.get("url"), str) and audio["url"].startswith("/"):
        audio = {**audio, "url": request.build_absolute_uri(audio["url"])}
    return {
        "story_slug": story.slug,
        "available": bool(audio and audio.get("url")),
        "audio": audio,
        "segments": segments,
    }


class TTSSpeakRequest(Schema):
    text: str
    context: Literal["ask", "verify", "brief"] = "ask"


@api.post("/tts/speak", response=dict)
async def speak_tts_clip(request, payload: TTSSpeakRequest):
    """
    Universal on-demand Studio Broadcast TTS for Ask AI (The Wire Room),
    Verify verdicts, and short briefs.

    Async on purpose: synthesis is a multi-second network call. As a sync view
    it ran on Django's single thread-sensitive executor and stalled every other
    API request on the 1-worker deployment while a listener waited for audio.
    The blocking work now runs on a free worker thread instead.
    """
    from asgiref.sync import sync_to_async

    from core.services.briefing_audio import synthesize_spoken_clip

    text = (payload.text or "").strip()
    if len(text) < 5:
        raise HttpError(400, "Text must be at least 5 characters.")
    if len(text) > 4000:
        raise HttpError(400, "Text exceeds maximum length of 4000 characters.")

    # Inline equivalent of @rate_limit(15, 60) — that decorator is sync-only.
    if not _is_trusted_internal(request) and not _consume_quota(
        f"rl:speak_tts_clip:{client_ip(request)}", 15, 60
    ):
        raise HttpError(429, "Too Many Requests")

    clip = await sync_to_async(synthesize_spoken_clip, thread_sensitive=False)(
        text, context=payload.context
    )
    if clip and isinstance(clip.get("url"), str) and clip["url"].startswith("/"):
        clip = {**clip, "url": request.build_absolute_uri(clip["url"])}

    return {
        "available": bool(clip and clip.get("url")),
        "audio": clip,
        **(clip or {}),
    }


@api.api_operation(["GET", "HEAD"], "/tts/clip/{clip_id}.mp3")
@rate_limit(60, 60)
def get_tts_clip_audio(request, clip_id: str):
    """
    Serve ephemeral studio-mastered MP3 bytes from Django cache when R2 is
    unavailable or unconfigured, supporting HTTP byte-range streaming.
    """
    from core.services.briefing_audio import get_cached_tts_clip_bytes

    mp3_bytes = get_cached_tts_clip_bytes(clip_id)
    if not mp3_bytes:
        raise HttpError(404, "Audio clip not found or expired.")

    total_len = len(mp3_bytes)
    range_header = (request.headers.get("Range") or "").strip()
    if range_header.startswith("bytes="):
        spec = range_header[6:].split(",", 1)[0].strip()
        start_s, _, end_s = spec.partition("-")
        try:
            if start_s == "" and end_s:
                suffix = int(end_s)
                if suffix <= 0:
                    raise ValueError("Invalid suffix range")
                start = max(0, total_len - suffix)
                end = total_len - 1
            else:
                start = int(start_s)
                end = int(end_s) if end_s else total_len - 1
        except ValueError:
            start, end = -1, -1

        if start < 0 or start >= total_len or end < start:
            resp = HttpResponse(status=416)
            resp["Content-Range"] = f"bytes */{total_len}"
            resp["Accept-Ranges"] = "bytes"
            return resp

        end = min(end, total_len - 1)
        chunk = mp3_bytes[start : end + 1]
        resp = HttpResponse(
            b"" if request.method == "HEAD" else chunk,
            status=206,
            content_type="audio/mpeg",
        )
        resp["Content-Range"] = f"bytes {start}-{end}/{total_len}"
        resp["Content-Length"] = str(len(chunk))
        resp["Accept-Ranges"] = "bytes"
        resp["Cache-Control"] = "public, max-age=1800"
        resp["X-Content-Type-Options"] = "nosniff"
        return resp

    resp = HttpResponse(
        b"" if request.method == "HEAD" else mp3_bytes,
        content_type="audio/mpeg",
    )
    resp["Content-Length"] = str(total_len)
    resp["Accept-Ranges"] = "bytes"
    resp["Cache-Control"] = "public, max-age=1800"
    resp["X-Content-Type-Options"] = "nosniff"
    return resp


@api.get("/sources/{domain}/profile", response=dict)
@rate_limit(60, 60)
def get_source_profile(request, domain: str):
    """Multidimensional source identity, reporting history, track record, and ingestion health."""
    from core.services.evidence import build_source_profile
    from core.services.track_record import get_publisher_track_record

    clean = (domain or "").strip().lower()[:255]
    source = (
        Source.objects.filter(publisher_domain__iexact=clean).first()
        or Source.objects.filter(name__iexact=clean).first()
    )
    if source is None:
        raise HttpError(404, f"Source '{clean}' not found.")
    request._edge_cache_control = "public, s-maxage=300, stale-while-revalidate=1800"
    profile = build_source_profile(source)
    if "track_record" not in profile:
        pub_dom = profile.get("identity", {}).get("publisher_domain") or source.publisher_domain or clean
        profile["track_record"] = get_publisher_track_record(pub_dom)
    return profile


@api.get("/corrections", response=dict)
@rate_limit(60, 60)
def list_corrections(
    request,
    story: Optional[str] = None,
    reason: Optional[str] = None,
    limit: int = 20,
):
    """Surface captured article corrections, retractions, and headline updates."""
    from core.services.evidence import get_recent_corrections

    return get_recent_corrections(
        limit=max(1, min(50, limit)),
        story_slug=(story or "").strip() or None,
        reason=(reason or "").strip() or None,
    )


@api.get("/methodology", response=dict)
@rate_limit(60, 60)
def get_methodology_endpoint(request):
    """Current verification methodology, status definitions, independence rules, and limitations."""
    from core.services.evidence import get_methodology

    request._edge_cache_control = "public, s-maxage=300, stale-while-revalidate=1800"
    return get_methodology()


# ==========================================================================
# V7 Public Track Record, Cryptographic Receipt Verification & Agent Discovery
# ==========================================================================

@api.get("/track-record", response=dict)
@rate_limit(60, 60)
def get_track_record_endpoint(
    request,
    days: int = 30,
    region: str = "global",
    min_sample: int = 5,
):
    """
    Rolling public corroboration funnel, confirmation latency quantiles, and
    Empirical-Bayes publisher break-first confirmation ledger.
    """
    from core.services.track_record import get_wire_track_record

    request._edge_cache_control = "public, s-maxage=300, stale-while-revalidate=1800"
    return get_wire_track_record(days=days, region=region, min_sample=min_sample)


MAX_RECEIPT_VERIFY_BYTES = 512 * 1024


@api.post("/receipts/verify", response=dict)
@rate_limit(120, 60)
def verify_receipt_endpoint(request):
    """
    Stateless offline cryptographic verification of an `ultranews-receipt-v1`
    Ed25519 + RFC 9162 Merkle receipt bundle.

    Zero database queries, <1ms execution. Accepts either the raw receipt JSON
    bundle directly or `{"receipt": {...}, "override_public_key": "..."}`.
    """
    from core.services.crypto_receipt import verify_receipt_bundle

    raw_body = request.body or b""
    if len(raw_body) > MAX_RECEIPT_VERIFY_BYTES:
        raise HttpError(413, f"Receipt payload exceeds {MAX_RECEIPT_VERIFY_BYTES} bytes.")
    try:
        parsed = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HttpError(400, f"Invalid JSON receipt payload: {exc}") from exc

    if not isinstance(parsed, dict):
        raise HttpError(400, "Receipt payload must be a JSON object.")

    override_pub = None
    if isinstance(parsed.get("receipt"), dict) and "leaves" not in parsed:
        bundle = parsed["receipt"]
        raw_override = parsed.get("override_public_key")
        if isinstance(raw_override, str) and raw_override.strip():
            override_pub = raw_override.strip()
    else:
        bundle = parsed

    return verify_receipt_bundle(bundle, public_key_b64url=override_pub)


@api.get("/.well-known/ultranews-issuer.json", response=dict)
@rate_limit(120, 60)
def get_well_known_issuer_jwks(request):
    """RFC 8037 OKP Ed25519 public keyset (JWKS) for offline receipt verification."""
    from core.services.crypto_receipt import get_issuer_jwks

    request._edge_cache_control = (
        "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400"
    )
    return get_issuer_jwks()


@api.get("/receipts/public-key", response=dict)
@rate_limit(120, 60)
def get_receipts_public_key(request):
    """Alias for `/.well-known/ultranews-issuer.json` returning active & retired Ed25519 keys."""
    from core.services.crypto_receipt import get_issuer_jwks

    request._edge_cache_control = (
        "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400"
    )
    return get_issuer_jwks()


@api.get("/.well-known/mcp/server-card.json", response=dict)
@rate_limit(120, 60)
def get_well_known_mcp_server_card(request):
    """Machine-readable MCP 5.1.0 Server Card for autonomous agent discovery."""
    from core.mcp import capabilities_document

    request._edge_cache_control = (
        "public, max-age=600, s-maxage=600, stale-while-revalidate=3600"
    )
    mcp_url = request.build_absolute_uri("/api/v1/mcp")
    jwks_url = request.build_absolute_uri("/api/v1/.well-known/ultranews-issuer.json")
    catalog_url = request.build_absolute_uri("/api/v1/.well-known/api-catalog")
    caps = capabilities_document(mcp_url)
    return {
        "schema_version": "mcp-server-card-v1",
        "title": "Ultra News",
        "description": (
            "Corroborated news intelligence, Hierarchical Subjective Logic epistemics, "
            "information cascade DAGs, and Ed25519-signed Merkle verification receipts."
        ),
        "authentication": {"required": False, "type": "none"},
        "issuerJwksUrl": jwks_url,
        "apiCatalogUrl": catalog_url,
        "capabilities": {
            "tools": {"listChanged": False},
            "resources": {"subscribe": False, "listChanged": False},
            "prompts": {"listChanged": False},
        },
        **caps,
    }


@api.get("/.well-known/api-catalog")
@rate_limit(120, 60)
def get_well_known_api_catalog(request):
    """
    RFC 9727 / RFC 9264 API Catalog (`application/linkset+json`) pointing
    autonomous agents and OSINT clients to OpenAPI, MCP 5.1.0, Ed25519 JWKS,
    Track Record, outbound RSS editions, and the live SSE status stream.
    """
    base_anchor = request.build_absolute_uri("/api/v1/")
    openapi_url = request.build_absolute_uri("/api/v1/openapi.json")
    docs_url = request.build_absolute_uri("/api/v1/docs")
    mcp_url = request.build_absolute_uri("/api/v1/mcp")
    server_card_url = request.build_absolute_uri("/api/v1/.well-known/mcp/server-card.json")
    jwks_url = request.build_absolute_uri("/api/v1/.well-known/ultranews-issuer.json")
    track_record_url = request.build_absolute_uri("/api/v1/track-record")
    methodology_url = request.build_absolute_uri("/api/v1/methodology")
    stream_url = request.build_absolute_uri("/api/v1/stream")
    health_url = request.build_absolute_uri("/api/v1/health")
    feed_record_url = request.build_absolute_uri("/api/v1/feeds/record.xml")
    feed_developing_url = request.build_absolute_uri("/api/v1/feeds/developing.xml")
    feed_wire_url = request.build_absolute_uri("/api/v1/feeds/wire.xml")
    feed_podcast_url = request.build_absolute_uri("/api/v1/feeds/briefing-audio.xml")

    catalog = {
        "linkset": [
            {
                "anchor": base_anchor,
                "service-desc": [
                    {
                        "href": openapi_url,
                        "type": "application/openapi+json",
                        "title": "Ultra News V7 REST OpenAPI Specification",
                    },
                    {
                        "href": server_card_url,
                        "type": "application/json",
                        "title": "Ultra News MCP 5.1.0 Server Card",
                    },
                ],
                "service-doc": [
                    {
                        "href": docs_url,
                        "type": "text/html",
                        "title": "Ultra News Interactive API Documentation",
                    },
                    {
                        "href": methodology_url,
                        "type": "application/json",
                        "title": "Verification Methodology & Epistemic Policy",
                    },
                ],
                "status": [
                    {
                        "href": health_url,
                        "type": "application/json",
                        "title": "Deep Readiness & Ingest Freshness Status",
                    }
                ],
                "https://modelcontextprotocol.io/rel/mcp": [
                    {
                        "href": mcp_url,
                        "type": "application/json",
                        "title": "Ultra News Streamable HTTP MCP 5.1.0 Endpoint",
                    }
                ],
                "https://ultranews.org/rel/issuer-jwks": [
                    {
                        "href": jwks_url,
                        "type": "application/jwk-set+json",
                        "title": "Ed25519 Receipt Issuer Public Keyset (JWKS)",
                    }
                ],
                "https://ultranews.org/rel/track-record": [
                    {
                        "href": track_record_url,
                        "type": "application/json",
                        "title": "Rolling Corroboration Funnel & Publisher Break-First Ledger",
                    }
                ],
                "https://ultranews.org/rel/sse-stream": [
                    {
                        "href": stream_url,
                        "type": "text/event-stream",
                        "title": "Live Story Corroboration Status SSE Stream (Last-Event-ID)",
                    }
                ],
                "alternate": [
                    {
                        "href": feed_record_url,
                        "type": "application/rss+xml",
                        "title": "The Record RSS (3+ Independent Newsrooms)",
                    },
                    {
                        "href": feed_developing_url,
                        "type": "application/rss+xml",
                        "title": "Developing RSS (2+ Independent Newsrooms)",
                    },
                    {
                        "href": feed_wire_url,
                        "type": "application/rss+xml",
                        "title": "The Wire RSS (All Clustered Reports)",
                    },
                    {
                        "href": feed_podcast_url,
                        "type": "application/rss+xml",
                        "title": "Daily Audio Briefing Podcast RSS",
                    },
                ],
            }
        ],
        "endpoints": {
            "openapi": openapi_url,
            "mcp": mcp_url,
            "mcp_server_card": server_card_url,
            "jwks": jwks_url,
            "track_record": track_record_url,
            "sse": stream_url,
            "rss": {
                "record": feed_record_url,
                "developing": feed_developing_url,
                "wire": feed_wire_url,
                "podcast": feed_podcast_url,
            },
        },
    }
    resp = HttpResponse(
        json.dumps(catalog, indent=2),
        content_type="application/linkset+json",
    )
    resp["Cache-Control"] = (
        "public, max-age=600, s-maxage=600, stale-while-revalidate=3600"
    )
    patch_vary_headers(resp, ("Accept",))
    return resp


@api.get("/methodology/evals", response=dict)
@rate_limit(60, 60)
def get_methodology_evals_endpoint(request):
    """Live public scorecard for Ultra News's deterministic editorial & security eval suite."""
    from core.services.eval_scorecard import get_eval_scorecard

    return get_eval_scorecard()


class VerifyClaimRequest(Schema):
    claim: str = Field(..., min_length=3, max_length=500)
    limit: int = Field(5, ge=1, le=10)
    live_search: bool = True


@api.post("/verify", response=dict)
@rate_limit(20, 60)
def verify_claim_endpoint(request, payload: VerifyClaimRequest):
    """
    Atomic Claim Verification Workbench endpoint (Verify v2).

    Accepts any headline, compound claim, or news article URL. Checks Ultra
    News's curated Wire Room archive first and sweeps live global newsrooms
    when `live_search=True`, collapsing syndicated wire reprints to one origin,
    separating official assertions from independent confirmation, adjudicating
    evidence stances, and never marking unobserved claims as false.
    """
    from core.mcp import MCPValidationError, _tool_check_claim_corroboration

    try:
        return _tool_check_claim_corroboration(
            {
                "claim": payload.claim.strip(),
                "limit": payload.limit,
                "live_search": payload.live_search,
            }
        )
    except MCPValidationError as exc:
        raise HttpError(400, str(exc)) from exc



# ==========================================================================
# RAG Endpoint (Semantic Intelligence — The Wire Room v2)
# ==========================================================================

MAX_ASK_QUERY_LENGTH = 500
MAX_ASK_DAILY_REQUESTS = int(os.environ.get("MAX_ASK_DAILY_REQUESTS", 500))

class AskTurn(Schema):
    q: str = Field(..., max_length=MAX_ASK_QUERY_LENGTH)
    a: str = Field("", max_length=4000)


class AskRequest(Schema):
    query: str = Field(..., max_length=MAX_ASK_QUERY_LENGTH)
    # Earlier turns of the same conversation, oldest first. Capped at 5 turns so
    # multi-step investigations work cleanly without letting a client smuggle an
    # arbitrarily large prompt in.
    history: List[AskTurn] = Field(default_factory=list, max_length=5)
    # Slug of the story the reader is asking from, for "Ask about this story".
    # Scopes retrieval so the story itself always grounds the answer. Slugs are
    # validated by pattern — this reaches a database filter.
    story: Optional[str] = Field(None, max_length=500, pattern=r"^[a-z0-9-]+$")
    mode: str = Field("synthesize", pattern=r"^(synthesize|verify|framing|timeline)$")
    min_outlets: int = Field(1, ge=1, le=10)
    region: Optional[str] = Field(None, max_length=32)

class AskResponse(Schema):
    answer: str
    context_sources: List[str]
    synthesis_type: str = "extractive"


def _sse_response(events):
    from django.http import StreamingHttpResponse

    response = StreamingHttpResponse(events, content_type="text/event-stream")
    # Without these a buffering proxy (nginx, some PaaS edges) holds the whole
    # stream until it closes, and incremental delivery is lost in transit.
    response["Cache-Control"] = "no-cache"
    response["X-Accel-Buffering"] = "no"
    return response


@api.post("/ask")
# No internal bypass. Every other endpoint here reads the database; this one can
# call a paid model provider, so it stays metered for all callers including our
# own build. Nothing in a prerender asks a question anyway.
@rate_limit(10, 60, allow_internal=False)
def ask_the_wire_room(request, payload: AskRequest):
    """
    Ask the Wire Room v2 — retrieval-augmented investigative desk, streamed.

    Embeds the question, retrieves story clusters (or the reader's current story
    when `story` is set) with optional corroboration floor (`min_outlets`) and
    `region` filters, emits live pipeline telemetry + evidence audit + optional
    inline atomic claim verification, and streams an answer citing stories [n].
    See core/services/ask.py for the event protocol and why it is async.
    """
    query = payload.query.strip()
    if not query:
        raise HttpError(400, "Query cannot be empty.")
    if len(query) > MAX_ASK_QUERY_LENGTH:
        raise HttpError(400, f"Query exceeds maximum length of {MAX_ASK_QUERY_LENGTH} characters.")

    # Circuit breaker: cap daily spend. Reserved atomically *before* the LLM call
    # — the previous get-then-incr let concurrent requests all observe the same
    # count and blow straight through the budget ceiling.
    from django.utils import timezone as dj_timezone
    daily_key = f"ask:daily_requests:{dj_timezone.now().strftime('%Y-%m-%d')}"
    if not _consume_quota(daily_key, MAX_ASK_DAILY_REQUESTS, 86400):
        from core.observability import budget_rejections
        budget_rejections.labels("ask").inc()
        raise HttpError(503, "Daily Ask-the-Wire-Room AI synthesis quota reached. Please try again tomorrow.")

    from core.clustering import get_embedding_model

    model = get_embedding_model()
    if not model:
        return {"answer": "Semantic embeddings are offline. Please try again later.", "context_sources": [], "synthesis_type": "extractive"}

    history = [{"q": t.q, "a": t.a} for t in payload.history]
    mode = payload.mode
    min_outlets = payload.min_outlets
    clean_region = (payload.region or "").strip().lower() or None
    if clean_region in ("all", "global"):
        clean_region = None

    # A follow-up ("what did they say in response?") carries almost no topic
    # of its own, so retrieving on it alone finds nothing. Retrieval embeds it
    # together with the previous question; the plain query vector is kept for
    # the cache, which follow-ups bypass anyway.
    retrieval_query = f"{history[-1]['q']} {query}" if history else query
    texts = [query]
    if history:
        texts.append(f"{history[-1]['q']}\n{query}")
    embed_fn = model.embed_query if hasattr(type(model), "embed_query") else model.embed
    embeddings = [[float(x) for x in e] for e in embed_fn(texts)]
    query_vector = embeddings[0]
    retrieval_vector = embeddings[-1]

    from core.services import answer_cache
    from core.services import ask as ask_service
    from core.services.retrieval import retrieve_for_story, retrieve_stories

    scope = payload.story or ""
    cache_scope = answer_cache.make_scope_key(
        scope, mode=mode, min_outlets=min_outlets, region=clean_region,
    )

    # Serve a semantically equivalent question from cache. News queries cluster
    # hard around whatever is happening today, so paraphrases of one question are
    # the common case rather than the exception. Composite scope keys ensure
    # distinct stories, modes, corroboration floors, and regions never collide.
    cached = None if history else answer_cache.lookup(query_vector, scope=cache_scope)
    if cached:
        return _sse_response(ask_service.cached_events(cached, scope=scope, mode=mode))

    # Retrieve at STORY level using hybrid dense + full-text matching, reranked
    # on similarity, lexical overlap, corroboration and recency.
    stories = (
        retrieve_for_story(
            scope,
            retrieval_vector,
            query=retrieval_query,
            min_outlets=min_outlets,
            region=clean_region,
        )
        if scope else []
    )
    if not stories:
        scope = ""
        stories = retrieve_stories(
            retrieval_vector,
            query=retrieval_query,
            min_outlets=min_outlets,
            region=clean_region,
        )

    if not stories:
        if min_outlets > 1 and clean_region:
            empty_msg = (
                f"The wire does not have any {clean_region} coverage matching that with at least "
                f"{min_outlets} independent outlets yet."
            )
        elif min_outlets > 1:
            empty_msg = (
                f"The wire does not have any coverage matching that with at least "
                f"{min_outlets} independent outlets yet."
            )
        elif clean_region:
            empty_msg = f"The wire does not have any {clean_region} coverage matching that yet."
        else:
            empty_msg = "The wire does not have any coverage matching that yet."
        empty_payload = {
            "answer": empty_msg,
            "context_sources": [],
            "citations": [],
            "synthesis_type": "extractive",
            "mode": mode,
            "evidence_audit": ask_service.build_evidence_audit([], min_outlets=min_outlets),
        }
        if ask_service.should_run_verification(query, mode):
            empty_payload["verification"] = ask_service.run_inline_verification(query, [])
        return empty_payload

    from core.services.llm import get_provider
    provider = get_provider()

    if provider is None:
        return _sse_response(
            ask_service.extractive_events(
                stories,
                scope,
                query=query,
                mode=mode,
                min_outlets=min_outlets,
                region=clean_region,
            )
        )
    return _sse_response(
        ask_service.llm_events(
            provider,
            query,
            query_vector,
            stories,
            scope,
            history,
            mode=mode,
            min_outlets=min_outlets,
            region=clean_region,
        )
    )


@api.post("/admin/trigger-ingest", auth=GitHubOIDCAuth())
def trigger_ingest(request):
    """
    Trigger ingestion via Celery task queue.
    V3: Uses Celery .delay() instead of raw threading — proper monitoring,
    retry support, and no stdout hijacking.
    """
    from core.dispatch import dispatch
    from core.tasks import scrape_all_sources

    queued = dispatch(scrape_all_sources, description="ingestion sweep")
    if not queued:
        # Report it rather than claiming success. On a deployment with no worker
        # the honest answer is that nothing was scheduled, and the operator
        # should run `manage.py run_pipeline` instead.
        logger.warning("Ingestion could not be queued; no worker is available.")
        return 503, {
            "status": "not_queued",
            "detail": "No Celery worker is available. Run `manage.py run_pipeline`.",
        }
    logger.info("Ingestion task queued.")
    return {"status": "triggered"}


EDITORIAL_AUDIT_CACHE_KEY = "editorial:audit_trail:v1"
EDITORIAL_AUDIT_MAX_ENTRIES = 100
EDITORIAL_AUDIT_TTL_SECONDS = 30 * 24 * 60 * 60  # 30 days


def _record_editorial_audit(
    action: str,
    summary: str,
    reason: str,
    details: Optional[dict] = None,
) -> dict:
    """
    Append an immutable editorial override record to the rolling cache-backed
    audit ledger (capped at 100 entries, 30-day TTL) and emit a structured
    `EDITORIAL_AUDIT` log line. Requires zero database migrations.
    """
    import uuid

    from django.utils import timezone as dj_timezone

    entry = {
        "id": uuid.uuid4().hex[:12],
        "timestamp": dj_timezone.now().isoformat(),
        "action": str(action),
        "summary": str(summary)[:300],
        "reason": str(reason)[:300],
        "details": details or {},
    }
    try:
        raw = cache.get(EDITORIAL_AUDIT_CACHE_KEY)
        entries = list(raw) if isinstance(raw, list) else []
        entries.insert(0, entry)
        cache.set(
            EDITORIAL_AUDIT_CACHE_KEY,
            entries[:EDITORIAL_AUDIT_MAX_ENTRIES],
            timeout=EDITORIAL_AUDIT_TTL_SECONDS,
        )
    except Exception:
        logger.warning("Editorial audit trail cache write failed", exc_info=True)

    logger.info(
        "EDITORIAL_AUDIT action=%s id=%s summary=%r reason=%r details=%s",
        entry["action"],
        entry["id"],
        entry["summary"],
        entry["reason"],
        entry["details"],
    )
    return entry


@api.post("/admin/stories/{story_slug}/synthesize", auth=AdminApiKey())
def trigger_story_synthesis(request, story_slug: str):
    """
    Admin endpoint to manually trigger AI intelligence synthesis for a story.
    Requires X-Admin-Key header.
    """
    story = get_object_or_404(Story.objects.only("id", "slug"), slug=story_slug)
    from core.dispatch import dispatch
    from core.tasks import synthesize_story_brief

    queued = dispatch(
        synthesize_story_brief, story.id,
        description=f"synthesis for story {story.id}",
    )
    if not queued:
        return 503, {
            "status": "not_queued",
            "detail": "No Celery worker is available. Run `manage.py run_pipeline`.",
        }
    _record_editorial_audit(
        action="synthesize",
        summary=f"Queued fresh AI brief synthesis for story '{story.slug}'",
        reason="Manual editorial synthesis trigger",
        details={
            "story_id": story.id,
            "story_slug": story.slug,
            "status": "triggered",
        },
    )
    return {
        "status": "triggered",
        "story_id": story.id,
        "story_slug": story.slug,
    }


@api.post("/admin/seed-db", auth=AdminApiKey())
def seed_db(request):
    """
    Seed database with initial Sources and Categories.
    Runs migrations first. Requires X-Admin-Key header.

    Sources are imported from core.source_registry (single source of truth).
    """
    from django.core.management import call_command

    from core.seeding import seed_database

    try:
        call_command('migrate', interactive=False, verbosity=0)
        return seed_database()

    except Exception as e:
        logger.error("seed-db failed: %s", e)
        return {"status": "error", "error": str(e)}


# ==========================================================================
# Admin Editorial Review & Appeal Endpoints (Blueprint §15.1F — AdminApiKey)
# ==========================================================================

class SplitStoryRequest(Schema):
    article_ids: List[int]
    new_title: Optional[str] = Field(None, max_length=500)
    reason: str = Field(..., min_length=3, max_length=300)


class MergeStoriesRequest(Schema):
    source_slug: str = Field(..., max_length=500)
    target_slug: str = Field(..., max_length=500)
    reason: str = Field(..., min_length=3, max_length=300)


class SourceOverrideRequest(Schema):
    parent_organization: Optional[str] = Field(None, max_length=160)
    region: Optional[str] = Field(None, max_length=32)
    country: Optional[str] = Field(None, max_length=64)
    source_role: Optional[str] = Field(None, max_length=32)
    source_type: Optional[str] = Field(None, max_length=20)
    reason: str = Field(..., min_length=3, max_length=300)


def _recompute_story_stats(
    story: Story,
    *,
    transition_event: Optional[str] = None,
    from_status: Optional[str] = None,
    note: str = "",
) -> None:
    """
    Recompute counts, original_reporting_count, tier, weighted centroid vector,
    consensus topics, Subjective Logic `(b, d, u, K)`, primary source, claim ledger,
    and optional `StoryStatusEvent` (`SPLIT` / `MERGED`) after editorial override.
    """
    from core.clustering import (
        compute_velocity,
        recompute_weighted_centroid,
        refresh_story_topics,
    )
    from core.lifecycle import record_story_transition
    from core.mcp import project_articles_for_v7
    from core.services.epistemics import evaluate_story_epistemics
    from core.services.evidence import sync_story_claims
    from core.syndication import refresh_cluster_syndication

    prev_status = from_status if from_status is not None else (story.status or "")
    original_count = refresh_cluster_syndication(story)

    articles = list(
        story.articles.select_related("source")
        .defer("content", "embedding", "search_vector")
        .order_by("published_date", "id")
    )
    if not articles:
        return

    story.source_count = len(articles)
    story.independent_count = len({a.source.independence_key for a in articles})
    story.original_reporting_count = min(max(1, original_count), story.independent_count)
    story.first_seen_at = articles[0].published_date
    story.status = (
        Story.Status.CORROBORATED
        if story.independent_count >= 3
        else (Story.Status.DEVELOPING if story.independent_count == 2 else Story.Status.WIRE)
    )
    story.velocity_score = compute_velocity(story.independent_count, story.first_seen_at)
    recompute_weighted_centroid(story)

    ep = evaluate_story_epistemics(story, articles=project_articles_for_v7(articles))
    story.belief = ep["belief"]
    story.disbelief = ep["disbelief"]
    story.uncertainty = ep["uncertainty"]
    story.conflict_k = ep["conflict_k"]
    story.effective_origins = ep["effective_origins"]

    story.save(
        update_fields=[
            "source_count",
            "independent_count",
            "original_reporting_count",
            "first_seen_at",
            "status",
            "velocity_score",
            "embedding",
            "belief",
            "disbelief",
            "uncertainty",
            "conflict_k",
            "effective_origins",
            "last_updated_at",
        ]
    )
    story.update_primary_source()
    refresh_story_topics(story)
    sync_story_claims(story)

    if transition_event:
        record_story_transition(
            story,
            transition_event,
            from_status=prev_status,
            to_status=story.status,
            trigger_article=articles[0],
            note=note,
        )


@api.get("/admin/editorial/audit", auth=AdminApiKey(), response=dict)
def admin_editorial_audit(request):
    """
    Return the rolling editorial override audit trail and verify X-Admin-Key
    authentication for the protected /admin/editorial console.
    """
    try:
        raw = cache.get(EDITORIAL_AUDIT_CACHE_KEY)
        entries = list(raw) if isinstance(raw, list) else []
    except Exception:
        logger.warning("Editorial audit trail cache read failed", exc_info=True)
        entries = []
    return {
        "authenticated": True,
        "count": len(entries),
        "entries": entries,
    }


@api.post("/admin/stories/{story_slug}/split", auth=AdminApiKey(), response=dict)
def admin_split_story(request, story_slug: str, payload: SplitStoryRequest):
    """Editorial override: split mis-clustered articles into a distinct Story cluster."""
    import uuid

    from django.db import transaction
    from django.utils.text import slugify

    from core.invalidation import invalidate_story
    from core.services import answer_cache

    story = get_object_or_404(
        Story.objects.defer("ai_summary", "cascade_dag", "framing_matrix"),
        slug=story_slug,
    )
    prev_status = story.status
    to_move = list(
        story.articles.filter(id__in=payload.article_ids)
        .select_related("source")
        .defer("content", "search_vector")
        .order_by("published_date", "id")
    )
    if not to_move:
        raise HttpError(400, "No matching articles found in this story.")
    if len(to_move) >= story.articles.count():
        raise HttpError(400, "Cannot split all articles out of a story; leave at least one.")

    with transaction.atomic():
        lead = to_move[0]
        title = (payload.new_title or lead.title)[:500]
        base_slug = slugify(title)[:180] or f"story-{uuid.uuid4().hex[:8]}"
        new_slug = f"{base_slug}-{uuid.uuid4().hex[:6]}"
        new_story = Story.objects.create(
            title=title,
            slug=new_slug,
            summary=lead.excerpt or title,
            first_seen_at=lead.published_date,
        )
        Article.objects.filter(id__in=[a.id for a in to_move]).update(story=new_story)
        _recompute_story_stats(
            story,
            transition_event=StoryStatusEvent.EventType.SPLIT,
            from_status=prev_status,
            note=f"Split {len(to_move)} article(s) to {new_story.slug}: {payload.reason}",
        )
        _recompute_story_stats(
            new_story,
            transition_event=StoryStatusEvent.EventType.SPLIT,
            from_status=prev_status,
            note=f"Split from {story.slug}: {payload.reason}",
        )

    invalidate_story(story.slug)
    invalidate_story(new_story.slug)
    answer_cache.invalidate_all()
    # V6 Feedback Flywheel: persist gold negative pair(s) so `calibrate_clustering_model`
    # learns automatically from editorial split overrides.
    try:
        from core.clustering import _cosine_lists, _log_clustering_decision

        remaining_lead = (
            story.articles.defer("content", "search_vector")
            .order_by("published_date", "id")
            .first()
        )
        if remaining_lead is not None:
            for moved_art in to_move[:4]:
                _log_clustering_decision(
                    source=ClusteringDecisionLog.DecisionSource.EDITORIAL_SPLIT,
                    title_a=remaining_lead.title,
                    title_b=moved_art.title,
                    excerpt_a=remaining_lead.excerpt or "",
                    excerpt_b=moved_art.excerpt or "",
                    raw_cosine=_cosine_lists(remaining_lead.embedding, moved_art.embedding),
                    cross_encoder_score=None,
                    llm_verdict=False,
                    final_matched=False,
                    final_score=0.0,
                    stage="editorial_override_split",
                    reasons=[payload.reason or "editorial_split"],
                    story_slug_a=story.slug,
                    story_slug_b=new_story.slug,
                )
    except Exception:
        logger.debug("Editorial split feedback log skipped", exc_info=True)
    _record_editorial_audit(
        action="split",
        summary=f"Split {len(to_move)} article(s) from '{story.slug}' into '{new_story.slug}'",
        reason=payload.reason,
        details={
            "original_story_slug": story.slug,
            "new_story_slug": new_story.slug,
            "moved_article_ids": [a.id for a in to_move],
            "moved_count": len(to_move),
        },
    )
    return {
        "action": "split",
        "original_story_slug": story.slug,
        "new_story_slug": new_story.slug,
        "moved_article_ids": [a.id for a in to_move],
        "reason": payload.reason,
    }


@api.post("/admin/stories/merge", auth=AdminApiKey(), response=dict)
def admin_merge_stories(request, payload: MergeStoriesRequest):
    """Editorial override: merge two clusters covering the same real-world event."""
    from django.db import transaction

    from core.invalidation import invalidate_story
    from core.services import answer_cache

    if payload.source_slug == payload.target_slug:
        raise HttpError(400, "source_slug and target_slug must differ.")

    source_story = get_object_or_404(
        Story.objects.defer("ai_summary", "cascade_dag", "framing_matrix"),
        slug=payload.source_slug,
    )
    target_story = get_object_or_404(
        Story.objects.defer("ai_summary", "cascade_dag", "framing_matrix"),
        slug=payload.target_slug,
    )
    prev_tgt_status = target_story.status
    src_title = source_story.title
    src_summary = source_story.summary or ""
    src_emb = source_story.embedding
    tgt_title = target_story.title
    tgt_summary = target_story.summary or ""
    tgt_emb = target_story.embedding

    with transaction.atomic():
        moved = source_story.articles.update(story=target_story)
        source_story.delete()
        _recompute_story_stats(
            target_story,
            transition_event=StoryStatusEvent.EventType.MERGED,
            from_status=prev_tgt_status,
            note=f"Merged {moved} article(s) from {payload.source_slug}: {payload.reason}",
        )

    invalidate_story(payload.source_slug)
    invalidate_story(target_story.slug)
    answer_cache.invalidate_all()
    # V6 Feedback Flywheel: persist gold positive pair for calibrator & evals.
    try:
        from core.clustering import _cosine_lists, _log_clustering_decision

        _log_clustering_decision(
            source=ClusteringDecisionLog.DecisionSource.EDITORIAL_MERGE,
            title_a=tgt_title,
            title_b=src_title,
            excerpt_a=tgt_summary,
            excerpt_b=src_summary,
            raw_cosine=_cosine_lists(tgt_emb, src_emb),
            cross_encoder_score=None,
            llm_verdict=True,
            final_matched=True,
            final_score=1.0,
            stage="editorial_override_merge",
            reasons=[payload.reason or "editorial_merge"],
            story_slug_a=target_story.slug,
            story_slug_b=payload.source_slug,
        )
    except Exception:
        logger.debug("Editorial merge feedback log skipped", exc_info=True)
    _record_editorial_audit(
        action="merge",
        summary=f"Merged '{payload.source_slug}' ({moved} article(s)) into '{target_story.slug}'",
        reason=payload.reason,
        details={
            "merged_from_slug": payload.source_slug,
            "target_story_slug": target_story.slug,
            "moved_articles": moved,
            "target_independent_count": target_story.independent_count,
        },
    )
    return {
        "action": "merge",
        "merged_from_slug": payload.source_slug,
        "target_story_slug": target_story.slug,
        "moved_articles": moved,
        "target_independent_count": target_story.independent_count,
        "reason": payload.reason,
    }


@api.get("/admin/clustering/decisions", auth=AdminApiKey(), response=dict)
def admin_clustering_decisions(request, source: Optional[str] = None, limit: int = 50):
    """
    Admin audit view of V6 borderline clustering decisions, reconciler splits/merges,
    and persisted gold editorial override pairs feeding the calibrator flywheel.
    """
    limit = min(max(limit, 1), 200)
    qs = ClusteringDecisionLog.objects.all()
    if source:
        qs = qs.filter(source=source)
    rows = list(qs.order_by("-created_at")[:limit])
    return {
        "count": len(rows),
        "entries": [
            {
                "id": r.id,
                "source": r.source,
                "title_a": r.title_a,
                "title_b": r.title_b,
                "raw_cosine": r.raw_cosine,
                "cross_encoder_score": r.cross_encoder_score,
                "llm_verdict": r.llm_verdict,
                "final_matched": r.final_matched,
                "final_score": r.final_score,
                "stage": r.stage,
                "reasons": r.reasons,
                "story_slug_a": r.story_slug_a,
                "story_slug_b": r.story_slug_b,
                "created_at": r.created_at.isoformat(),
            }
            for r in rows
        ],
    }


@api.post("/admin/sources/{domain}/override", auth=AdminApiKey(), response=dict)
def admin_override_source(request, domain: str, payload: SourceOverrideRequest):
    """Editorial override: update verified publisher ownership, region, country, or role."""
    clean = (domain or "").strip().lower()[:255]
    qs = Source.objects.filter(publisher_domain__iexact=clean)
    if not qs.exists():
        raise HttpError(404, f"No sources found for publisher domain '{clean}'.")

    updates: dict = {}
    if payload.parent_organization is not None:
        updates["parent_organization"] = payload.parent_organization.strip()
    if payload.region is not None:
        updates["region"] = payload.region.strip().lower()
    if payload.country is not None:
        updates["country"] = payload.country.strip()
    if payload.source_role is not None:
        valid_roles = {c[0] for c in Source.SourceRole.choices}
        if payload.source_role not in valid_roles:
            raise HttpError(400, f"Invalid source_role. Choose from: {sorted(valid_roles)}")
        updates["source_role"] = payload.source_role
    if payload.source_type is not None:
        valid_types = {c[0] for c in Source.SourceType.choices}
        if payload.source_type not in valid_types:
            raise HttpError(400, f"Invalid source_type. Choose from: {sorted(valid_types)}")
        updates["source_type"] = payload.source_type

    if not updates:
        raise HttpError(400, "Provide at least one metadata field to update.")

    updated_count = qs.update(**updates)
    _record_editorial_audit(
        action="source_override",
        summary=f"Updated metadata for publisher '{clean}' ({updated_count} feed(s))",
        reason=payload.reason,
        details={
            "publisher_domain": clean,
            "updated_feeds": updated_count,
            "updates": updates,
        },
    )
    return {
        "action": "source_override",
        "publisher_domain": clean,
        "updated_feeds": updated_count,
        "updates": updates,
        "reason": payload.reason,
    }
