#!/usr/bin/env python3
"""
ultranews-mcp — Zero-dependency stdio bridge to ULTRA-NEWS Streamable HTTP MCP.

Lets stdio-only MCP clients (e.g. Claude Desktop or local CLI agents) connect
directly to the live ULTRA-NEWS Wire Room MCP endpoint without running
PostgreSQL or Django locally.

Usage:
    python3 ultranews_mcp.py
    ULTRANEWS_MCP_URL=https://your-host/api/v1/mcp ultranews-mcp
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from typing import Any, Callable, TextIO

DEFAULT_MCP_URL = "https://ultra-news-emc.koyeb.app/api/v1/mcp"
DEFAULT_TIMEOUT_SECONDS = 30.0
USER_AGENT = "ultranews-mcp-bridge/1.0"


def _error_payload(req_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def forward_http(
    endpoint_url: str,
    raw_json: bytes,
    *,
    timeout: float = DEFAULT_TIMEOUT_SECONDS,
) -> tuple[int, bytes]:
    """POST raw JSON-RPC payload to the Streamable HTTP MCP endpoint."""
    req = urllib.request.Request(
        endpoint_url,
        data=raw_json,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def bridge_stdio(
    endpoint_url: str,
    *,
    stdin: TextIO = sys.stdin,
    stdout: TextIO = sys.stdout,
    transport: Callable[[str, bytes], tuple[int, bytes]] = forward_http,
) -> None:
    """Line-delimited JSON-RPC 2.0 stdio <-> Streamable HTTP bridge."""
    for line in stdin:
        line = line.strip()
        if not line:
            continue

        try:
            parsed = json.loads(line)
        except json.JSONDecodeError as exc:
            stdout.write(json.dumps(_error_payload(None, -32700, f"Parse error: {exc}")) + "\n")
            stdout.flush()
            continue

        req_id = parsed.get("id") if isinstance(parsed, dict) else None
        try:
            status, body = transport(endpoint_url, line.encode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            stdout.write(
                json.dumps(_error_payload(req_id, -32000, f"Upstream MCP unreachable: {exc}")) + "\n"
            )
            stdout.flush()
            continue

        # Notifications return 202 Accepted with an empty body; emit nothing on stdout.
        if status == 202 or not body.strip():
            continue

        try:
            reply_obj = json.loads(body.decode("utf-8"))
            stdout.write(json.dumps(reply_obj) + "\n")
        except (UnicodeDecodeError, json.JSONDecodeError):
            stdout.write(
                json.dumps(_error_payload(req_id, -32000, f"Upstream HTTP {status}: non-JSON reply")) + "\n"
            )
        stdout.flush()


def main() -> None:
    endpoint = os.environ.get("ULTRANEWS_MCP_URL", DEFAULT_MCP_URL).strip() or DEFAULT_MCP_URL
    if len(sys.argv) > 1 and sys.argv[1] in ("--url", "-u") and len(sys.argv) > 2:
        endpoint = sys.argv[2].strip()
    bridge_stdio(endpoint)


if __name__ == "__main__":
    main()
