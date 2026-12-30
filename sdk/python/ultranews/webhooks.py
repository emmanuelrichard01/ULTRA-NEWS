"""
Standard Webhooks + ``X-UltraNews-Signature`` HMAC-SHA256 signing & verification.

Zero external dependencies (Python standard library ``hmac``, ``hashlib``,
``base64``, ``secrets``, ``time``), with exact byte-for-byte parity against
``backend/core/alerts.py`` and ``@ultranews/sdk``.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import re
import secrets
import time
from collections.abc import Mapping, Sequence
from typing import Any

_SHA256_HEADER_RE = re.compile(r"^sha256=([0-9a-fA-F]{64})$")


def _to_bytes(raw_body: bytes | bytearray | memoryview | str) -> bytes:
    if isinstance(raw_body, bytes):
        return raw_body
    if isinstance(raw_body, (bytearray, memoryview)):
        return bytes(raw_body)
    if isinstance(raw_body, str):
        return raw_body.encode("utf-8")
    raise TypeError(f"Webhook body must be bytes or str, got {type(raw_body).__name__}")


def _decode_base64_flexible(raw: str) -> bytes | None:
    cleaned = raw.strip()
    if not cleaned:
        return None
    normalized = cleaned.replace("-", "+").replace("_", "/")
    if len(normalized) % 4 == 1:
        return None
    padded = normalized + ("=" * ((4 - len(normalized) % 4) % 4))
    try:
        return base64.b64decode(padded, validate=True)
    except (binascii.Error, ValueError):
        return None


def _derive_candidate_keys(secret: str) -> list[bytes]:
    if not isinstance(secret, str):
        return []
    cleaned = secret.strip()
    if not cleaned:
        return []

    keys: list[bytes] = []
    if cleaned.startswith("whsec_"):
        remainder = cleaned[6:]
        decoded = _decode_base64_flexible(remainder)
        if decoded:
            keys.append(decoded)
    utf8_key = cleaned.encode("utf-8")
    if not keys or keys[0] != utf8_key:
        keys.append(utf8_key)
    return keys


def _get_header_ci(headers: Mapping[str, Any], target_name: str) -> str | None:
    lower_target = target_name.lower()
    for key, value in headers.items():
        if str(key).lower() == lower_target:
            if isinstance(value, str):
                stripped = value.strip()
                return stripped or None
            if isinstance(value, Sequence) and not isinstance(value, (bytes, bytearray)) and value:
                first = value[0]
                if isinstance(first, str):
                    stripped = first.strip()
                    return stripped or None
    return None


def sign_webhook_payload(
    raw_body: bytes | bytearray | memoryview | str,
    secret: str,
    *,
    webhook_id: str | None = None,
    timestamp: int | None = None,
    event: str = "story.alert",
) -> dict[str, str]:
    """
    Sign a raw webhook payload emitting both Standard Webhooks headers
    (``webhook-id``, ``webhook-timestamp``, ``webhook-signature``) and
    Ultra News headers (``X-UltraNews-Signature``, ``X-UltraNews-Timestamp``,
    ``X-UltraNews-Event``).
    """
    keys = _derive_candidate_keys(secret)
    if not keys:
        raise ValueError("Webhook secret must be a non-empty string.")
    primary_key = keys[0]

    body_bytes = _to_bytes(raw_body)
    ts = int(time.time()) if timestamp is None else int(timestamp)
    msg_id = (webhook_id or "").strip() or f"msg_{secrets.token_hex(12)}"

    std_mac = hmac.new(
        primary_key,
        f"{msg_id}.{ts}.".encode("ascii") + body_bytes,
        hashlib.sha256,
    ).digest()
    std_b64 = base64.b64encode(std_mac).decode("ascii")

    ultra_hex = hmac.new(
        primary_key,
        f"{ts}.".encode("ascii") + body_bytes,
        hashlib.sha256,
    ).hexdigest()

    return {
        "webhook-id": msg_id,
        "webhook-timestamp": str(ts),
        "webhook-signature": f"v1,{std_b64}",
        "X-UltraNews-Signature": f"sha256={ultra_hex}",
        "X-UltraNews-Timestamp": str(ts),
        "X-UltraNews-Event": event,
    }


def verify_webhook_signature(
    raw_body: bytes | bytearray | memoryview | str,
    headers: Mapping[str, Any],
    secret: str,
    max_age_seconds: int = 300,
    *,
    now_seconds: float | None = None,
) -> bool:
    """
    Verify inbound webhook authenticity and replay freshness for Standard Webhooks
    (``webhook-id``, ``webhook-timestamp``, ``webhook-signature: v1,<b64>``) and/or
    ``X-UltraNews-Signature: sha256=<hex>`` + ``X-UltraNews-Timestamp``.

    Guarantees:
      - Constant-time HMAC-SHA256 digest comparison via ``hmac.compare_digest``.
      - Replay window protection: rejects ``abs(now - timestamp) > max_age_seconds``.
      - Supports both ``whsec_<base64>`` Standard Webhooks secrets and plain UTF-8 secrets.
      - If both header schemes are present on the request, BOTH must pass verification.
    """
    if not isinstance(headers, Mapping) or max_age_seconds < 0:
        return False
    candidate_keys = _derive_candidate_keys(secret)
    if not candidate_keys:
        return False

    try:
        body_bytes = _to_bytes(raw_body)
    except TypeError:
        return False

    now_val = time.time() if now_seconds is None else float(now_seconds)

    std_id = _get_header_ci(headers, "webhook-id")
    std_ts_raw = _get_header_ci(headers, "webhook-timestamp")
    std_sig_header = _get_header_ci(headers, "webhook-signature")

    ultra_sig_header = _get_header_ci(headers, "x-ultranews-signature")
    ultra_ts_raw = _get_header_ci(headers, "x-ultranews-timestamp") or std_ts_raw

    if not std_sig_header and not ultra_sig_header:
        return False

    # 1. Verify Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`).
    if std_sig_header:
        if not std_id or not std_ts_raw or not std_ts_raw.isdigit():
            return False
        ts_int = int(std_ts_raw)
        if abs(now_val - ts_int) > max_age_seconds:
            return False

        v1_candidates: list[bytes] = []
        for token in std_sig_header.split():
            version, sep, b64_part = token.strip().partition(",")
            if sep and version == "v1":
                decoded = _decode_base64_flexible(b64_part)
                if decoded is not None and len(decoded) == 32:
                    v1_candidates.append(decoded)
        if not v1_candidates:
            return False

        signed_input = f"{std_id}.{std_ts_raw}.".encode() + body_bytes
        std_matched = False
        for key_bytes in candidate_keys:
            expected_mac = hmac.new(key_bytes, signed_input, hashlib.sha256).digest()
            for candidate_mac in v1_candidates:
                if hmac.compare_digest(expected_mac, candidate_mac):
                    std_matched = True
        if not std_matched:
            return False
    elif (std_id or std_ts_raw) and not ultra_sig_header:
        return False

    # 2. Verify `X-UltraNews-Signature: sha256=<hex>` (+ `X-UltraNews-Timestamp`).
    if ultra_sig_header:
        if not ultra_ts_raw or not ultra_ts_raw.isdigit():
            return False
        ts_int = int(ultra_ts_raw)
        if abs(now_val - ts_int) > max_age_seconds:
            return False
        if std_ts_raw and std_ts_raw != ultra_ts_raw:
            return False

        match = _SHA256_HEADER_RE.match(ultra_sig_header)
        if not match:
            return False
        provided_hex = match.group(1).lower()

        signed_input = f"{ultra_ts_raw}.".encode("ascii") + body_bytes
        ultra_matched = False
        for key_bytes in candidate_keys:
            expected_hex = hmac.new(key_bytes, signed_input, hashlib.sha256).hexdigest()
            if hmac.compare_digest(expected_hex, provided_hex):
                ultra_matched = True
        if not ultra_matched:
            return False

    return True
