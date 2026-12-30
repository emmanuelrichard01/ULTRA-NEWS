"""
ultranews — Zero-mandatory-dependency Python SDK for Ultra News V7.

Provides:
  - ``UltraNewsClient``: REST v1, MCP 5.1.0 JSON-RPC 2.0, and ``Last-Event-ID`` SSE streaming.
  - ``stream_events``: Top-level convenience SSE transition generator.
  - ``verify_receipt_offline``: Offline RFC 8785 JCS + RFC 9162 SHA-256 Merkle + Ed25519 auditor.
  - ``verify_webhook_signature`` / ``sign_webhook_payload``: Standard Webhooks + ``X-UltraNews-Signature``.
"""
from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping, Sequence

from .client import (
    DEFAULT_BASE_URL,
    DEFAULT_MCP_PROTOCOL_VERSION,
    DEFAULT_SITE_URL,
    SDK_VERSION,
    StreamEvent,
    UltraNewsClient,
    UltraNewsError,
    UltraNewsHttpError,
    UltraNewsMcpError,
)
from .receipts import (
    RECEIPT_SCHEMA_VERSION,
    ReceiptVerificationResult,
    canonicalize_json,
    compute_leaf_hash,
    compute_merkle_root,
    has_ed25519_support,
    verify_ed25519_signature,
    verify_receipt_offline,
)
from .webhooks import sign_webhook_payload, verify_webhook_signature

__version__ = SDK_VERSION


def stream_events(
    *,
    base_url: str = DEFAULT_BASE_URL,
    last_event_id: str | int | None = None,
    min_sources: int | None = None,
    event_type: str | Sequence[str] | None = None,
    reconnect: bool = True,
    max_retries: int = 8,
    initial_retry_seconds: float = 1.0,
    stream_timeout: float = 35.0,
    max_events: int | None = None,
    include_control_events: bool = False,
    headers: Mapping[str, str] | None = None,
    stop_check: Callable[[], bool] | None = None,
) -> Iterator[StreamEvent]:
    """Top-level convenience generator streaming ``/api/v1/stream`` transitions."""
    client = UltraNewsClient(base_url=base_url, headers=headers)
    return client.stream_events(
        last_event_id=last_event_id,
        min_sources=min_sources,
        event_type=event_type,
        reconnect=reconnect,
        max_retries=max_retries,
        initial_retry_seconds=initial_retry_seconds,
        stream_timeout=stream_timeout,
        max_events=max_events,
        include_control_events=include_control_events,
        stop_check=stop_check,
    )


__all__ = [
    "DEFAULT_BASE_URL",
    "DEFAULT_MCP_PROTOCOL_VERSION",
    "DEFAULT_SITE_URL",
    "RECEIPT_SCHEMA_VERSION",
    "SDK_VERSION",
    "ReceiptVerificationResult",
    "StreamEvent",
    "UltraNewsClient",
    "UltraNewsError",
    "UltraNewsHttpError",
    "UltraNewsMcpError",
    "__version__",
    "canonicalize_json",
    "compute_leaf_hash",
    "compute_merkle_root",
    "has_ed25519_support",
    "sign_webhook_payload",
    "stream_events",
    "verify_ed25519_signature",
    "verify_receipt_offline",
    "verify_webhook_signature",
]
