"""
Zero-dependency Python HTTP, MCP 5.1.0 JSON-RPC 2.0, and ``Last-Event-ID`` SSE client
for Ultra News V7 (stdlib ``urllib.request`` + ``json`` only).
"""
from __future__ import annotations

import json
import random
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

DEFAULT_BASE_URL = "https://ultra-news-emc.koyeb.app"
DEFAULT_SITE_URL = "https://ultra-news.vercel.app"
DEFAULT_MCP_PROTOCOL_VERSION = "2026-07-28"
SDK_VERSION = "7.0.0"


class UltraNewsError(Exception):
    """Base exception raised by the Ultra News Python SDK."""


class UltraNewsHttpError(UltraNewsError):
    """Raised when an Ultra News REST or SSE endpoint returns a non-2xx HTTP status."""

    def __init__(self, status: int, url: str, detail: str, body: Any = None) -> None:
        super().__init__(f"Ultra News HTTP {status} ({url}): {detail}")
        self.status = status
        self.url = url
        self.detail = detail
        self.body = body


class UltraNewsMcpError(UltraNewsError):
    """Raised when an MCP 5.1.0 JSON-RPC 2.0 call returns an ``error`` object."""

    def __init__(self, code: int, rpc_method: str, message: str, data: Any = None) -> None:
        super().__init__(f"Ultra News MCP JSON-RPC error {code} on '{rpc_method}': {message}")
        self.code = code
        self.rpc_method = rpc_method
        self.data = data


@dataclass(frozen=True)
class StreamEvent:
    """Single parsed Server-Sent Events (SSE) frame from ``/api/v1/stream``."""

    id: str | None
    last_event_id: str | None
    event: str
    data: Any
    raw_data: str


def _validate_slug(slug: str) -> str:
    cleaned = (slug or "").strip().lower()
    if not cleaned:
        raise UltraNewsError("Story slug must be a non-empty string.")
    return urllib.parse.quote(cleaned, safe="")


def _normalize_domain(domain: str) -> str:
    cleaned = (domain or "").strip().lower()
    if not cleaned:
        raise UltraNewsError("Publisher domain must be a non-empty string.")
    if "://" in cleaned:
        parsed = urllib.parse.urlparse(cleaned)
        if parsed.hostname:
            cleaned = parsed.hostname.lower()
    cleaned = cleaned.removeprefix("www.")
    cleaned = cleaned.split("/", 1)[0]
    return urllib.parse.quote(cleaned, safe="")


def _format_story_markdown(story: Mapping[str, Any], site_url: str, base_url: str) -> str:
    ind = int(story.get("independent_count") or 0)
    orig = int(story.get("original_reporting_count") or ind)
    reprints = int(story.get("wire_reprints") if story.get("wire_reprints") is not None else max(ind - orig, 0))
    slug = str(story.get("slug") or "")
    lines = [
        f"# {story.get('title') or slug}",
        "",
        f"- **Canonical URL:** {site_url}/story/{slug}",
        f"- **Status:** `{story.get('status', 'wire')}` ({ind} independent publishers · {orig} original reporting origins · {reprints} wire reprints · {story.get('source_count', 0)} total articles)",
        f"- **First seen:** {story.get('first_seen_at', '')}",
        f"- **Last updated:** {story.get('last_updated_at', '')}",
        f"- **Methodology:** `{story.get('methodology_version') or 'evidence-graph-v1'}`",
    ]

    ep = story.get("epistemic")
    if isinstance(ep, Mapping):
        lines.append(
            f"- **Epistemic Opinion (b, d, u, K):** "
            f"belief={float(ep.get('belief', 0.0)):.3f}, "
            f"disbelief={float(ep.get('disbelief', 0.0)):.3f}, "
            f"uncertainty={float(ep.get('uncertainty', 1.0)):.3f}, "
            f"conflict_k={float(ep.get('conflict_k', 0.0)):.3f} — *{ep.get('label', '')}*"
        )
    proof_hash = story.get("proof_hash")
    if isinstance(proof_hash, str) and proof_hash:
        lines.append(f"- **Proof Hash:** `sha256:{proof_hash}`")

    ai_summary = story.get("ai_summary") if isinstance(story.get("ai_summary"), Mapping) else {}
    lead = ai_summary.get("consensus_lead") or story.get("summary")
    if lead:
        lines.extend(["", "## Consensus Lead", "", str(lead)])

    key_facts = ai_summary.get("key_facts")
    if isinstance(key_facts, Sequence) and key_facts:
        lines.extend(["", "## Key Attributed Facts", ""])
        for item in key_facts:
            if isinstance(item, Mapping):
                sources = item.get("sources")
                cite = f" *({', '.join(str(s) for s in sources)})*" if isinstance(sources, Sequence) and sources else ""
                lines.append(f"- {item.get('fact', '')}{cite}")

    claims = story.get("claims")
    if isinstance(claims, Sequence) and claims:
        lines.extend(["", "## Claim-Level Evidence Ledger", ""])
        for c in claims:
            if isinstance(c, Mapping):
                st = str(c.get("status") or "")
                exp = str(c.get("expanded_status") or st)
                badge = f"{st} / {exp}" if exp and exp != st else st
                lines.append(
                    f"- **[`{badge}`]** ({c.get('independence_group_count', 0)} origins · "
                    f"{c.get('evidence_strength', 'limited')}) {c.get('claim_text', '')}"
                )

    discrepancies = ai_summary.get("discrepancies")
    if isinstance(discrepancies, Sequence) and discrepancies:
        lines.extend(["", "## Where Newsrooms Disagree", ""])
        for d in discrepancies:
            lines.append(f"- {d}")

    articles = story.get("articles")
    if isinstance(articles, Sequence) and articles:
        lines.extend(["", "## Contributing Reporting (Chronological)", ""])
        sorted_articles = sorted(
            (a for a in articles if isinstance(a, Mapping)),
            key=lambda a: str(a.get("published_date") or ""),
        )
        for art in sorted_articles:
            src = art.get("source") if isinstance(art.get("source"), Mapping) else {}
            wire_credit = art.get("wire_credit")
            tag = (
                f" [wire reprint: {wire_credit}]"
                if art.get("is_syndicated") and wire_credit
                else (" [wire reprint]" if art.get("is_syndicated") else " [original]")
            )
            lines.append(
                f"- **{src.get('name', 'Unknown')}**{tag} ({art.get('published_date', '')}): "
                f"[{art.get('title', '')}]({art.get('url', '')})"
            )

    lines.extend([
        "",
        "---",
        f"JSON Dossier: `{base_url}/api/v1/stories/{slug}` · Receipt: `{base_url}/api/v1/stories/{slug}/receipt` · MCP 5.1.0: `{base_url}/api/v1/mcp`",
        "",
    ])
    return "\n".join(lines)


class UltraNewsClient:
    """
    Zero-mandatory-dependency client for Ultra News V7:
      - REST v1 (briefings, story dossiers, trajectories, Ed25519 receipts, Markdown,
        atomic claim verification, rolling track record, source profiles, issuer JWKS).
      - MCP 5.1.0 stateless Streamable HTTP JSON-RPC 2.0 (``/api/v1/mcp``).
      - ``Last-Event-ID``-resilient SSE transition generator (``/api/v1/stream``).
    """

    def __init__(
        self,
        base_url: str = DEFAULT_BASE_URL,
        *,
        site_url: str = DEFAULT_SITE_URL,
        timeout: float = 15.0,
        headers: Mapping[str, str] | None = None,
        mcp_protocol_version: str = DEFAULT_MCP_PROTOCOL_VERSION,
        opener: urllib.request.OpenerDirector | None = None,
    ) -> None:
        self.base_url = (base_url or DEFAULT_BASE_URL).strip().rstrip("/")
        self.site_url = (site_url or DEFAULT_SITE_URL).strip().rstrip("/")
        if urllib.parse.urlparse(self.base_url).scheme not in ("http", "https"):
            raise UltraNewsError(f"base_url must use http:// or https:// scheme, got {self.base_url!r}.")
        self.timeout = float(timeout)
        self.default_headers: dict[str, str] = dict(headers or {})
        self.mcp_protocol_version = mcp_protocol_version or DEFAULT_MCP_PROTOCOL_VERSION
        self._opener = opener
        self._rpc_id = 0

    def _build_url(self, path: str, query: Mapping[str, Any] | None = None) -> str:
        norm_path = path if path.startswith("/") else f"/{path}"
        url = f"{self.base_url}{norm_path}"
        if query:
            filtered = {
                k: ("true" if v is True else ("false" if v is False else str(v)))
                for k, v in query.items()
                if v is not None and v != ""
            }
            if filtered:
                url = f"{url}?{urllib.parse.urlencode(filtered)}"
        return url

    def _validated_request(
        self,
        url: str,
        *,
        data: bytes | None = None,
        headers: Mapping[str, str],
        method: str = "GET",
    ) -> urllib.request.Request:
        if urllib.parse.urlparse(url).scheme not in ("http", "https"):
            raise UltraNewsError(f"Refusing non-HTTP(S) URL: {url!r}")
        return urllib.request.Request(
            url,
            data=data,
            headers=dict(headers),
            method=method,
        )

    def _open(self, req: urllib.request.Request, timeout: float | None = None) -> Any:
        effective_timeout = self.timeout if timeout is None else timeout
        if self._opener is not None:
            return self._opener.open(req, timeout=effective_timeout)
        return urllib.request.urlopen(req, timeout=effective_timeout)

    def _request_raw(
        self,
        url: str,
        *,
        method: str = "GET",
        headers: Mapping[str, str] | None = None,
        body_bytes: bytes | None = None,
        timeout: float | None = None,
    ) -> tuple[int, Mapping[str, str], bytes]:
        merged_headers = {
            "Accept": "application/json",
            "User-Agent": f"ultranews-python-sdk/{SDK_VERSION}",
            **self.default_headers,
            **(headers or {}),
        }
        req = self._validated_request(
            url,
            data=body_bytes,
            headers=merged_headers,
            method=method,
        )
        try:
            with self._open(req, timeout=timeout) as resp:
                status = int(getattr(resp, "status", 200))
                resp_headers = {k.lower(): v for k, v in resp.headers.items()}
                return status, resp_headers, resp.read()
        except urllib.error.HTTPError as exc:
            err_body = exc.read() if exc.fp is not None else b""
            resp_headers = {k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])}
            return int(exc.code), resp_headers, err_body
        except urllib.error.URLError as exc:
            raise UltraNewsError(f"Network error contacting {url}: {exc.reason}") from exc

    def _request_json(
        self,
        path: str,
        *,
        method: str = "GET",
        query: Mapping[str, Any] | None = None,
        body: Any = None,
        headers: Mapping[str, str] | None = None,
    ) -> Any:
        url = self._build_url(path, query)
        req_headers = dict(headers or {})
        body_bytes: bytes | None = None
        if body is not None:
            req_headers["Content-Type"] = "application/json"
            body_bytes = json.dumps(body).encode("utf-8")

        status, _, raw_bytes = self._request_raw(
            url,
            method=method,
            headers=req_headers,
            body_bytes=body_bytes,
        )
        raw_text = raw_bytes.decode("utf-8", errors="replace")
        parsed: Any = None
        if raw_text:
            try:
                parsed = json.loads(raw_text)
            except json.JSONDecodeError:
                parsed = raw_text

        if status < 200 or status >= 300:
            detail = (
                str(parsed["detail"])
                if isinstance(parsed, Mapping) and "detail" in parsed
                else (raw_text[:240] if raw_text else f"HTTP {status}")
            )
            raise UltraNewsHttpError(status, url, detail, parsed)
        return parsed

    # ------------------------------------------------------------------
    # REST v1 Methods
    # ------------------------------------------------------------------

    def get_briefing(
        self,
        *,
        region: str | None = None,
        topic: str | None = None,
        hours: int | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        """Fetch today's corroborated Wire Room Briefing (``GET /api/v1/briefing``)."""
        return self._request_json(
            "/api/v1/briefing",
            query={"region": region, "topic": topic, "hours": hours, "limit": limit},
        )

    def list_stories(
        self,
        *,
        cursor: str | None = None,
        limit: int = 20,
        category: str | None = None,
        status: str | None = None,
        min_sources: int | None = None,
        sort: str = "latest",
        q: str | None = None,
    ) -> dict[str, Any]:
        """List clustered stories with cursor pagination and corroboration filtering (``GET /api/v1/stories``)."""
        return self._request_json(
            "/api/v1/stories",
            query={
                "cursor": cursor,
                "limit": limit,
                "category": category,
                "status": status,
                "min_sources": min_sources,
                "sort": sort,
                "q": q,
            },
        )

    def get_story(self, slug: str) -> dict[str, Any]:
        """Fetch complete story verification dossier by slug (``GET /api/v1/stories/{slug}``)."""
        return self._request_json(f"/api/v1/stories/{_validate_slug(slug)}")

    def get_story_trajectory(self, slug: str) -> dict[str, Any]:
        """Fetch chronological status-transition milestones and confirmation lags (``GET /api/v1/stories/{slug}/trajectory``)."""
        return self._request_json(f"/api/v1/stories/{_validate_slug(slug)}/trajectory")

    def get_story_receipt(self, slug: str) -> dict[str, Any]:
        """Fetch signed ``ultranews-receipt-v1`` cryptographic verification bundle (``GET /api/v1/stories/{slug}/receipt``)."""
        raw = self._request_json(f"/api/v1/stories/{_validate_slug(slug)}/receipt")
        if isinstance(raw, Mapping):
            if isinstance(raw.get("verification_receipt"), Mapping):
                return dict(raw["verification_receipt"])
            if isinstance(raw.get("receipt"), Mapping):
                return dict(raw["receipt"])
        return dict(raw)

    def get_story_markdown(self, slug: str) -> str:
        """
        Fetch citation-ready Markdown verification dossier for ``slug``.

        Hits ``/api/v1/stories/{slug}/markdown`` first, falling back seamlessly
        to ``/api/v1/stories/{slug}`` (``Accept: text/markdown``) or ``/story/{slug}.md``.
        """
        encoded = _validate_slug(slug)
        v7_md_url = self._build_url(f"/api/v1/stories/{encoded}/markdown")
        v7_status, _, v7_bytes = self._request_raw(
            v7_md_url,
            headers={"Accept": "text/markdown, text/plain;q=0.9"},
        )
        if 200 <= v7_status < 300:
            return v7_bytes.decode("utf-8", errors="replace")

        api_url = self._build_url(f"/api/v1/stories/{encoded}")
        status, resp_headers, raw_bytes = self._request_raw(
            api_url,
            headers={"Accept": "text/markdown, application/json;q=0.8"},
        )
        content_type = resp_headers.get("content-type", "").lower()

        if status == 404 and "application/json" not in content_type:
            md_url = self._build_url(f"/story/{encoded}.md")
            md_status, _, md_bytes = self._request_raw(
                md_url,
                headers={"Accept": "text/markdown"},
            )
            if 200 <= md_status < 300:
                return md_bytes.decode("utf-8", errors="replace")

        body_text = raw_bytes.decode("utf-8", errors="replace")
        if status < 200 or status >= 300:
            detail = body_text[:240] or f"HTTP {status}"
            try:
                parsed_err = json.loads(body_text)
                if isinstance(parsed_err, Mapping) and "detail" in parsed_err:
                    detail = str(parsed_err["detail"])
            except json.JSONDecodeError:
                pass
            raise UltraNewsHttpError(status, api_url, detail, body_text)

        if "text/markdown" in content_type or body_text.lstrip().startswith("# "):
            return body_text

        story_obj = json.loads(body_text)
        return _format_story_markdown(story_obj, self.site_url, self.base_url)

    def verify_claim(self, claim: str, *, limit: int = 5) -> dict[str, Any]:
        """Decompose and check claim corroboration across independent origins (``POST /api/v1/verify``)."""
        cleaned = (claim or "").strip()
        if len(cleaned) < 3:
            raise UltraNewsError("Claim must be at least 3 characters.")
        bounded_limit = max(1, min(10, int(limit)))
        return self._request_json(
            "/api/v1/verify",
            method="POST",
            body={"claim": cleaned, "limit": bounded_limit},
        )

    def get_track_record(
        self,
        *,
        days: int = 30,
        region: str = "global",
        min_sample: int = 5,
    ) -> dict[str, Any]:
        """Fetch rolling corroboration funnel, latency quantiles, and publisher break-first ledger (``GET /api/v1/track-record``)."""
        return self._request_json(
            "/api/v1/track-record",
            query={"days": days, "region": region, "min_sample": min_sample},
        )

    def get_source_profile(self, domain: str) -> dict[str, Any]:
        """Fetch multidimensional publisher identity, corroboration history, and feed health (``GET /api/v1/sources/{domain}/profile``)."""
        return self._request_json(f"/api/v1/sources/{_normalize_domain(domain)}/profile")

    def get_issuer_jwks(self) -> dict[str, Any]:
        """
        Fetch active & retired Ed25519 OKP issuer keys from
        ``/.well-known/ultranews-issuer.json`` (with automatic fallback to
        ``/api/v1/.well-known/ultranews-issuer.json``).
        """
        paths = (
            "/.well-known/ultranews-issuer.json",
            "/api/v1/.well-known/ultranews-issuer.json",
            "/api/v1/receipts/public-key",
        )
        last_exc: Exception | None = None
        for path in paths:
            try:
                res = self._request_json(path)
                if isinstance(res, Mapping):
                    if isinstance(res.get("keys"), list):
                        return dict(res)
                    if "kty" in res and "x" in res:
                        return {"issuer": "ultra-news", "keys": [dict(res)]}
            except UltraNewsHttpError as exc:
                last_exc = exc
                if exc.status == 404:
                    continue
                raise
        if last_exc is not None:
            raise last_exc
        raise UltraNewsError("Unable to locate issuer JWKS at /.well-known/ultranews-issuer.json.")

    # ------------------------------------------------------------------
    # MCP 5.1.0 Stateless Streamable HTTP JSON-RPC 2.0 (``/api/v1/mcp``)
    # ------------------------------------------------------------------

    def _mcp_rpc(
        self,
        method: str,
        params: Mapping[str, Any] | None = None,
        *,
        mcp_name: str | None = None,
    ) -> Any:
        self._rpc_id += 1
        req_id = self._rpc_id
        url = self._build_url("/api/v1/mcp")

        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "MCP-Protocol-Version": self.mcp_protocol_version,
            "Mcp-Method": method,
        }
        if mcp_name:
            headers["Mcp-Name"] = mcp_name

        payload_bytes = json.dumps(
            {
                "jsonrpc": "2.0",
                "id": req_id,
                "method": method,
                "params": dict(params or {}),
            }
        ).encode("utf-8")

        status, resp_headers, raw_bytes = self._request_raw(
            url,
            method="POST",
            headers=headers,
            body_bytes=payload_bytes,
        )
        negotiated = resp_headers.get("mcp-protocol-version")
        if negotiated:
            self.mcp_protocol_version = negotiated.strip()

        raw_text = raw_bytes.decode("utf-8", errors="replace")
        try:
            envelope = json.loads(raw_text) if raw_text else None
        except json.JSONDecodeError as exc:
            raise UltraNewsHttpError(
                status, url, f"Non-JSON MCP response: {raw_text[:200]}", raw_text
            ) from exc

        if isinstance(envelope, Mapping) and isinstance(envelope.get("error"), Mapping):
            err = envelope["error"]
            raise UltraNewsMcpError(
                int(err.get("code", -32000)),
                method,
                str(err.get("message") or "MCP JSON-RPC error"),
                err.get("data"),
            )

        if status < 200 or status >= 300:
            raise UltraNewsHttpError(status, url, f"MCP HTTP {status}", envelope)

        if not isinstance(envelope, Mapping) or "result" not in envelope:
            raise UltraNewsMcpError(-32603, method, "Malformed JSON-RPC response missing 'result'.")
        return envelope["result"]

    def mcp_initialize(
        self,
        *,
        protocol_version: str | None = None,
        client_name: str = "ultranews-python-sdk",
        client_version: str = SDK_VERSION,
    ) -> dict[str, Any]:
        """Negotiate MCP protocol version and server capabilities (``initialize``)."""
        result = self._mcp_rpc(
            "initialize",
            {
                "protocolVersion": protocol_version or self.mcp_protocol_version,
                "capabilities": {},
                "clientInfo": {"name": client_name, "version": client_version},
            },
        )
        if isinstance(result, Mapping) and isinstance(result.get("protocolVersion"), str):
            self.mcp_protocol_version = result["protocolVersion"]
        return dict(result)

    def mcp_list_tools(self) -> list[dict[str, Any]]:
        """Return all read-only tools exposed by the Ultra News MCP 5.1.0 server (``tools/list``)."""
        result = self._mcp_rpc("tools/list", {})
        tools = result.get("tools") if isinstance(result, Mapping) else None
        return list(tools) if isinstance(tools, list) else []

    def mcp_call_tool(
        self,
        name: str,
        arguments: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """
        Invoke an MCP 5.1.0 tool (``tools/call``) and return
        ``{"content": [...], "structuredContent": {...}, "isError": bool}``.
        """
        clean_name = (name or "").strip()
        if not clean_name:
            raise UltraNewsError("MCP tool name must be a non-empty string.")
        result = self._mcp_rpc(
            "tools/call",
            {"name": clean_name, "arguments": dict(arguments or {})},
            mcp_name=clean_name,
        )
        content = list(result.get("content") or []) if isinstance(result, Mapping) else []
        structured = result.get("structuredContent") if isinstance(result, Mapping) else None
        if structured is None and content and isinstance(content[0], Mapping):
            txt = content[0].get("text")
            if isinstance(txt, str):
                try:
                    structured = json.loads(txt)
                except json.JSONDecodeError:
                    structured = txt
        return {
            "content": content,
            "structuredContent": structured if structured is not None else {},
            "isError": bool(result.get("isError")) if isinstance(result, Mapping) else False,
        }

    def mcp_read_resource(self, uri: str) -> dict[str, Any]:
        """Read an MCP resource URI (e.g. ``ultranews://briefing/latest``) with parsed ``data`` convenience key."""
        clean_uri = (uri or "").strip()
        if not clean_uri:
            raise UltraNewsError("MCP resource URI must be a non-empty string.")
        result = self._mcp_rpc("resources/read", {"uri": clean_uri}, mcp_name=clean_uri)
        contents = list(result.get("contents") or []) if isinstance(result, Mapping) else []
        parsed_data: Any = None
        if contents and isinstance(contents[0], Mapping):
            txt = contents[0].get("text")
            mime = str(contents[0].get("mimeType") or "application/json").lower()
            if isinstance(txt, str) and "json" in mime:
                try:
                    parsed_data = json.loads(txt)
                except json.JSONDecodeError:
                    parsed_data = None
        return {"contents": contents, "data": parsed_data}

    # ------------------------------------------------------------------
    # Live SSE Transition Stream (``/api/v1/stream``)
    # ------------------------------------------------------------------

    def stream_events(
        self,
        *,
        last_event_id: str | int | None = None,
        min_sources: int | None = None,
        event_type: str | Sequence[str] | None = None,
        reconnect: bool = True,
        max_retries: int = 8,
        initial_retry_seconds: float = 1.0,
        stream_timeout: float = 35.0,
        max_events: int | None = None,
        include_control_events: bool = False,
        stop_check: Callable[[], bool] | None = None,
    ) -> Iterator[StreamEvent]:
        """
        Consume real-time story status transitions from ``/api/v1/stream`` as a generator
        with automatic ``Last-Event-ID`` tracking and seamless reconnection across
        300-second ``max_lifetime`` rotations.
        """
        allowed_types: set[str] | None = None
        if event_type is not None:
            raw_types = (
                event_type.split(",")
                if isinstance(event_type, str)
                else [str(x) for x in event_type]
            )
            allowed_types = {t.strip() for t in raw_types if t.strip()}

        tracked_last_id: str | None = (
            str(last_event_id).strip()
            if last_event_id is not None and str(last_event_id).strip()
            else None
        )
        retry_seconds = max(0.1, float(initial_retry_seconds))
        consecutive_failures = 0
        yielded_count = 0

        def should_stop() -> bool:
            if max_events is not None and yielded_count >= max_events:
                return True
            return bool(stop_check and stop_check())

        while not should_stop():
            event_type_param = ",".join(sorted(allowed_types)) if allowed_types else None
            stream_url = self._build_url(
                "/api/v1/stream",
                {
                    "min_sources": min_sources,
                    "event_type": event_type_param,
                    "last_event_id": tracked_last_id,
                },
            )
            req_headers = {
                "Accept": "text/event-stream",
                "Cache-Control": "no-cache",
                "User-Agent": f"ultranews-python-sdk/{SDK_VERSION}",
                **self.default_headers,
            }
            if tracked_last_id is not None:
                req_headers["Last-Event-ID"] = tracked_last_id

            req = self._validated_request(stream_url, headers=req_headers, method="GET")
            rotated_by_server = False

            try:
                with self._open(req, timeout=stream_timeout) as resp:
                    status = int(getattr(resp, "status", 200))
                    if status < 200 or status >= 300:
                        body_text = resp.read().decode("utf-8", errors="replace")
                        raise UltraNewsHttpError(status, stream_url, body_text[:200] or f"HTTP {status}", body_text)

                    consecutive_failures = 0
                    frame_id: str | None = None
                    frame_event = "message"
                    data_lines: list[str] = []

                    def flush_frame() -> StreamEvent | None:
                        nonlocal frame_id, frame_event, data_lines, tracked_last_id, rotated_by_server
                        if frame_id is not None:
                            tracked_last_id = frame_id
                        if not data_lines:
                            frame_id = None
                            frame_event = "message"
                            return None

                        raw_data = "\n".join(data_lines)
                        curr_event = frame_event
                        curr_id = frame_id
                        frame_id = None
                        frame_event = "message"
                        data_lines = []

                        try:
                            parsed_data: Any = json.loads(raw_data)
                        except json.JSONDecodeError:
                            parsed_data = raw_data

                        if (
                            curr_id is None
                            and curr_event in ("status_event", "story_transition")
                            and isinstance(parsed_data, Mapping)
                            and isinstance(parsed_data.get("id"), (int, str))
                        ):
                            tracked_last_id = str(parsed_data["id"])

                        if curr_event == "reconnect":
                            rotated_by_server = True

                        is_control = curr_event in ("connected", "ping", "reconnect")
                        if is_control and not include_control_events:
                            return None

                        if not is_control and isinstance(parsed_data, Mapping):
                            if min_sources is not None and min_sources > 1:
                                count_val = parsed_data.get("independent_count")
                                if not isinstance(count_val, int):
                                    count_val = parsed_data.get("original_reporting_count")
                                if isinstance(count_val, int) and count_val < min_sources:
                                    return None
                            if allowed_types is not None:
                                ev_kind = str(parsed_data.get("event_type") or curr_event)
                                if ev_kind not in allowed_types and curr_event not in allowed_types:
                                    return None

                        return StreamEvent(
                            id=curr_id,
                            last_event_id=tracked_last_id,
                            event=curr_event,
                            data=parsed_data,
                            raw_data=raw_data,
                        )

                    while not should_stop():
                        raw_line = resp.readline()
                        if not raw_line:
                            emitted = flush_frame()
                            if emitted is not None:
                                yielded_count += 1
                                yield emitted
                            break

                        line = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
                        if line == "":
                            emitted = flush_frame()
                            if emitted is not None:
                                yielded_count += 1
                                yield emitted
                                if should_stop():
                                    return
                            continue

                        if line.startswith(":"):
                            continue

                        field_name, sep, value = line.partition(":")
                        if sep and value.startswith(" "):
                            value = value[1:]

                        if field_name == "id":
                            if "\x00" not in value:
                                frame_id = value
                        elif field_name == "event":
                            frame_event = value or "message"
                        elif field_name == "data":
                            data_lines.append(value)
                        elif field_name == "retry" and value.isdigit():
                            retry_seconds = max(0.1, int(value) / 1000.0)

            except urllib.error.HTTPError as exc:
                err_text = (exc.read() if exc.fp else b"").decode("utf-8", errors="replace")
                if (
                    reconnect
                    and exc.code in (429, 502, 503, 504)
                    and consecutive_failures < max_retries
                ):
                    consecutive_failures += 1
                else:
                    raise UltraNewsHttpError(
                        int(exc.code),
                        stream_url,
                        err_text[:200] or str(exc.reason),
                        err_text,
                    ) from exc
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                if should_stop():
                    return
                consecutive_failures += 1
                if not reconnect or consecutive_failures > max_retries:
                    raise UltraNewsError(f"SSE stream interrupted ({stream_url}): {exc}") from exc

            if not reconnect or should_stop():
                return

            if rotated_by_server:
                delay = 0.25 + 0.25 * random.random()
            else:
                backoff = min(30.0, retry_seconds * (2 ** max(0, consecutive_failures - 1)))
                delay = backoff * (0.5 + 0.5 * random.random())
            time.sleep(delay)
