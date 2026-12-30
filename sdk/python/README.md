# `ultranews` — Zero-Mandatory-Dependency Python SDK

Official Python 3.10+ SDK for **Ultra News V7**: corroborated multi-source news dossiers across 103 live feeds (95 independent desks in 34 jurisdictions), Hierarchical Subjective Logic epistemics `(b, d, u, K)`, MCP 5.1.0 Streamable HTTP JSON-RPC (17 read-only tools), `Last-Event-ID` SSE status transitions, Standard Webhooks HMAC verification, and offline Ed25519 + RFC 9162 Merkle receipt auditing.

## Installation

```bash
# Zero external runtime dependencies (pure Python stdlib):
pip install ./sdk/python

# With optional Ed25519 cryptographic signature verification:
pip install "./sdk/python[crypto]"
```

## Quick Start

```python
from ultranews import (
    UltraNewsClient,
    stream_events,
    verify_receipt_offline,
    verify_webhook_signature,
)

client = UltraNewsClient()  # defaults to https://ultra-news-emc.koyeb.app

# 1. Pull today's corroborated Wire Room Briefing
briefing = client.get_briefing(region="global", limit=5)
lead_slug = briefing["items"][0]["slug"]

# 2. Inspect full dossier + Subjective Logic (b, d, u, K)
dossier = client.get_story(lead_slug)
epistemic = dossier.get("epistemic") or {}
print(
    f"{dossier['title']}\n"
    f"  b={epistemic.get('belief')}, d={epistemic.get('disbelief')}, "
    f"u={epistemic.get('uncertainty')}, K={epistemic.get('conflict_k')}"
)

# 3. Verify the story's Ed25519 + RFC 9162 Merkle receipt offline
receipt = client.get_story_receipt(lead_slug)
jwks = client.get_issuer_jwks()
audit = verify_receipt_offline(receipt, jwks)
print("Offline receipt valid:", audit.valid, "status:", audit.signature_status)
```

## Capabilities

- **REST v1**: `get_briefing`, `list_stories`, `get_story`, `get_story_trajectory`, `get_story_receipt`, `get_story_markdown`, `verify_claim`, `get_track_record`, `get_source_profile`, `get_issuer_jwks` (pass `base_url="https://ultra-news-edge.emma-moghalu.workers.dev"` for 300+ PoP Cloudflare Edge Shield cached reads).
- **MCP 5.1.0 JSON-RPC (`2026-07-28`, 17 tools, 5 static resources, 6 templates, 5 prompts)**: `mcp_initialize`, `mcp_list_tools`, `mcp_call_tool`, `mcp_read_resource`.
- **Live SSE Generator**: `client.stream_events(last_event_id=..., min_sources=3, event_type="corroborated")` or `stream_events(...)` with automatic `Last-Event-ID` tracking across 300s `max_lifetime` rotations.
- **Offline Cryptography**:
  - `verify_receipt_offline(receipt, jwks)` — RFC 8785 JCS + RFC 9162 `0x00`/`0x01` SHA-256 Merkle tree in stdlib + optional `cryptography` Ed25519 verification with graceful `signature_status` reporting.
  - `verify_webhook_signature(raw_body, headers, secret, max_age_seconds=300)` — constant-time HMAC-SHA256 verification for Standard Webhooks (`webhook-signature`) and `X-UltraNews-Signature` with replay window protection.
- **Runnable Examples**: [`examples/python-research-agent.py`](../../examples/python-research-agent.py) and [`examples/verify-receipt-offline.py`](../../examples/verify-receipt-offline.py).
