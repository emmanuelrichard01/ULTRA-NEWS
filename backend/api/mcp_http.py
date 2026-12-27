"""
Streamable HTTP transport for the Ultra News MCP server (`/api/v1/mcp`).

Implements the stateless JSON-RPC 2.0 subset of the MCP Streamable HTTP
specification (2025-03-26, backwards-compatible with 2024-11-05):
  - `GET /api/v1/mcp`  — machine- and human-readable discovery document
                         (capabilities, tools, resources, client config).
  - `POST /api/v1/mcp` — single JSON-RPC 2.0 message or batch array (<= 10).
                         Pure notifications return HTTP 202 with empty body.
  - `OPTIONS /api/v1/mcp` — CORS preflight for browser-based MCP inspectors.

Read-only by construction: no cookies or session state are read or mutated, so
CSRF exemption is safe and public agents can connect without custom auth.
"""
from __future__ import annotations

import json

from django.http import HttpRequest, HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt

from api.api import _consume_quota, client_ip
from core.mcp import PROTOCOL_VERSION, MCPServer, capabilities_document

# Defensive payload caps so an unauthenticated caller cannot use a giant body
# or a 1,000-call JSON-RPC batch to bypass the per-minute rate limit.
MAX_MCP_BODY_BYTES = 64 * 1024
MAX_MCP_BATCH_SIZE = 10
MCP_RATE_LIMIT_REQUESTS = 30
MCP_RATE_LIMIT_WINDOW = 60


def _apply_mcp_headers(response: HttpResponse, protocol_version: str = PROTOCOL_VERSION) -> HttpResponse:
    response["MCP-Protocol-Version"] = protocol_version
    response["Cache-Control"] = "no-store"
    response["Access-Control-Allow-Origin"] = "*"
    response["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response["Access-Control-Allow-Headers"] = (
        "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version"
    )
    response["Access-Control-Expose-Headers"] = "MCP-Protocol-Version"
    return response


@csrf_exempt
def mcp_endpoint(request: HttpRequest) -> HttpResponse:
    if request.method == "OPTIONS":
        return _apply_mcp_headers(HttpResponse(status=204))

    if request.method == "GET":
        endpoint_url = request.build_absolute_uri(request.path)
        return _apply_mcp_headers(
            JsonResponse(capabilities_document(endpoint_url), json_dumps_params={"indent": 2})
        )

    if request.method != "POST":
        resp = JsonResponse(
            {"detail": "Method not allowed. Use GET for discovery or POST for JSON-RPC 2.0."},
            status=405,
        )
        resp["Allow"] = "GET, POST, OPTIONS"
        return _apply_mcp_headers(resp)

    ip = client_ip(request)
    if not _consume_quota(f"rl:mcp:{ip}", MCP_RATE_LIMIT_REQUESTS, MCP_RATE_LIMIT_WINDOW):
        return _apply_mcp_headers(
            JsonResponse(
                MCPServer._error(None, -32000, "Rate limit exceeded. Try again shortly."),
                status=429,
            )
        )

    raw_body = request.body or b""
    if len(raw_body) > MAX_MCP_BODY_BYTES:
        return _apply_mcp_headers(
            JsonResponse(
                MCPServer._error(None, -32600, f"Payload exceeds {MAX_MCP_BODY_BYTES} bytes."),
                status=413,
            )
        )

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        return _apply_mcp_headers(
            JsonResponse(
                MCPServer._error(None, -32700, f"Parse error: {exc}"),
                status=400,
            )
        )

    if isinstance(payload, list) and len(payload) > MAX_MCP_BATCH_SIZE:
        return _apply_mcp_headers(
            JsonResponse(
                MCPServer._error(
                    None,
                    -32600,
                    f"JSON-RPC batch size exceeds maximum of {MAX_MCP_BATCH_SIZE}.",
                ),
                status=400,
            )
        )

    reply = MCPServer().handle_payload(payload)
    if reply is None:
        # Per MCP Streamable HTTP spec, notifications produce HTTP 202 Accepted
        # with no body.
        return _apply_mcp_headers(HttpResponse(status=202))

    negotiated = PROTOCOL_VERSION
    if isinstance(reply, dict):
        result = reply.get("result")
        if isinstance(result, dict) and isinstance(result.get("protocolVersion"), str):
            negotiated = result["protocolVersion"]

    return _apply_mcp_headers(
        JsonResponse(reply, safe=False),
        protocol_version=negotiated,
    )
