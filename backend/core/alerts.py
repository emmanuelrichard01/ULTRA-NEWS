"""
Personal Intelligence Watchlist Alert Dispatcher.

Turns Ultra News from a site you remember to check into a proactive signal
wire delivered to Telegram, Slack, Discord, or any generic JSON webhook
(n8n, Zapier, Make, custom scripts).

Design principles:
  - **Corroboration-gated:** Every rule specifies `min_sources` (default 2) and
    optional `original_only=True` (excludes syndicated wire reprints via
    `Story.original_reporting_count`), so a lone unconfirmed headline or a
    single AP reprint echoed across 5 papers never wakes you up.
  - **Idempotent & escalation-aware:** Deliveries are tracked in `AlertDelivery`
    by `(rule_name, channel, story)`. A story fires once per rule+channel, and
    only re-fires if corroboration jumps by at least `escalate_delta` new
    independent outlets (default disabled when `escalate_delta=0`).
  - **Zero new dependencies:** Reuses `httpx` with bounded 10s timeouts and
    isolates per-channel errors so one bad webhook never blocks another.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import html
import ipaddress
import json
import logging
import os
import re
import secrets
import socket
import time
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx
from django.conf import settings
from django.contrib.postgres.search import SearchQuery
from django.db.models import Q
from django.utils import timezone

logger = logging.getLogger(__name__)

# Backward-compatible total timeout budget constant (3.0s connect + 7.0s read).
WEBHOOK_TIMEOUT_SECONDS = 10.0
WEBHOOK_CONNECT_TIMEOUT_SECONDS = 3.0
WEBHOOK_READ_TIMEOUT_SECONDS = 7.0
WEBHOOK_TIMEOUT = httpx.Timeout(
    WEBHOOK_READ_TIMEOUT_SECONDS,
    connect=WEBHOOK_CONNECT_TIMEOUT_SECONDS,
)
WEBHOOK_MAX_RETRIES = 2
WEBHOOK_RETRY_BASE_DELAY_SECONDS = 0.25
WEBHOOK_RETRY_MAX_DELAY_SECONDS = 2.0
WEBHOOK_DEFAULT_MAX_AGE_SECONDS = 300

STD_WEBHOOK_ID_HEADER = "webhook-id"
STD_WEBHOOK_TIMESTAMP_HEADER = "webhook-timestamp"
STD_WEBHOOK_SIGNATURE_HEADER = "webhook-signature"
ULTRANEWS_SIGNATURE_HEADER = "X-UltraNews-Signature"
ULTRANEWS_TIMESTAMP_HEADER = "X-UltraNews-Timestamp"
ULTRANEWS_EVENT_HEADER = "X-UltraNews-Event"
WEBHOOK_EVENT_STORY_ALERT = "story.alert"

_WHSEC_PREFIX = "whsec_"
_CLOUD_METADATA_IPS = frozenset({
    "169.254.169.254",
    "100.100.100.200",
    "fd00:ec2::254",
})
_CGNAT_NETWORK = ipaddress.ip_network("100.64.0.0/10")
_BLOCKED_WEBHOOK_HOSTS = frozenset({
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback",
    "metadata",
    "metadata.google.internal",
    "metadata.goog",
    "instance-data",
    "kubernetes",
    "kubernetes.default",
    "kubernetes.default.svc",
})
_BLOCKED_WEBHOOK_SUFFIXES = (
    ".localhost",
    ".local",
    ".internal",
    ".home.arpa",
    ".lan",
    ".corp",
    ".svc.cluster.local",
)
_NUMERIC_OR_HEX_LABEL_RE = re.compile(r"^(?:\d+|0x[0-9a-f]+)$", re.IGNORECASE)
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
_REDACT_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"(/bot)[^/\s'\"]+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(/services/)[^\s'\"]+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(/api/webhooks/)[^\s'\"]+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"\bwhsec_[A-Za-z0-9+/=_-]+"), "[REDACTED]"),
    (re.compile(r"(https?://)[^/@\s'\"]+@", re.IGNORECASE), r"\1[REDACTED]@"),
    (
        re.compile(
            r"([?&](?:token|key|secret|sig|signature|api_key|access_token)=)[^&\s'\"]+",
            re.IGNORECASE,
        ),
        r"\1[REDACTED]",
    ),
)


class WebhookSSRFError(ValueError):
    """Raised when an outbound webhook target fails scheme, host, IP, or DNS SSRF checks."""


SUPPORTED_ALERT_TRIGGERS = frozenset({
    "corroboration_reached",
    "dispute_detected",
    "correction_issued",
    "primary_source_added",
})


@dataclass(frozen=True)
class WatchRule:
    name: str
    query: str = ""
    topic: str = ""
    region: str = ""
    min_sources: int = 2
    original_only: bool = False
    lookback_hours: int = 24
    escalate_delta: int = 0
    max_per_run: int = 5
    triggers: tuple[str, ...] = ()
    quiet_hours_utc: tuple[int, int] | None = None
    webhook_secret: str = field(default="", repr=False)

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> WatchRule:
        name = str(raw.get("name") or "").strip()[:100]
        if not name:
            raise ValueError("WatchRule requires a non-empty 'name'")
        raw_triggers = raw.get("triggers") or []
        triggers = tuple(
            str(t).strip().lower()
            for t in raw_triggers
            if str(t).strip().lower() in SUPPORTED_ALERT_TRIGGERS
        )
        quiet: tuple[int, int] | None = None
        raw_quiet = raw.get("quiet_hours_utc")
        if isinstance(raw_quiet, (list, tuple)) and len(raw_quiet) == 2:
            start_h = max(0, min(23, int(raw_quiet[0])))
            end_h = max(0, min(23, int(raw_quiet[1])))
            quiet = (start_h, end_h)
        return cls(
            name=name,
            query=str(raw.get("query") or raw.get("q") or "").strip()[:160],
            topic=str(raw.get("topic") or "").strip().lower()[:64],
            region=str(raw.get("region") or "").strip().lower()[:32],
            min_sources=max(1, min(20, int(raw.get("min_sources") or 2))),
            original_only=bool(raw.get("original_only", False)),
            lookback_hours=max(1, min(168, int(raw.get("lookback_hours") or 24))),
            escalate_delta=max(0, min(20, int(raw.get("escalate_delta") or 0))),
            max_per_run=max(1, min(20, int(raw.get("max_per_run") or 5))),
            triggers=triggers,
            quiet_hours_utc=quiet,
            webhook_secret=str(raw.get("webhook_secret") or "").strip(),
        )


@dataclass(frozen=True)
class AlertChannels:
    telegram_bot_token: str = field(default="", repr=False)
    telegram_chat_id: str = ""
    slack_webhook_url: str = ""
    discord_webhook_url: str = ""
    generic_webhook_url: str = ""
    webhook_secret: str = field(default="", repr=False)

    @classmethod
    def from_env(cls) -> AlertChannels:
        return cls(
            telegram_bot_token=os.environ.get("TELEGRAM_BOT_TOKEN", "").strip(),
            telegram_chat_id=os.environ.get("TELEGRAM_CHAT_ID", "").strip(),
            slack_webhook_url=os.environ.get("SLACK_WEBHOOK_URL", "").strip(),
            discord_webhook_url=os.environ.get("DISCORD_WEBHOOK_URL", "").strip(),
            generic_webhook_url=os.environ.get("ALERT_WEBHOOK_URL", "").strip(),
            webhook_secret=os.environ.get("ALERT_WEBHOOK_SECRET", "").strip(),
        )

    def active_names(self) -> list[str]:
        names: list[str] = []
        if self.telegram_bot_token and self.telegram_chat_id:
            names.append("telegram")
        if self.slack_webhook_url:
            names.append("slack")
        if self.discord_webhook_url:
            names.append("discord")
        if self.generic_webhook_url:
            names.append("webhook")
        return names


# ==========================================================================
# Standard Webhooks HMAC-SHA256 Signing & Constant-Time Verification
# ==========================================================================


def resolve_webhook_secret(
    rule: WatchRule | None = None,
    channels: AlertChannels | None = None,
) -> str:
    """
    Resolve the effective HMAC signing secret with per-rule override precedence:
    `rule.webhook_secret` -> `channels.webhook_secret` -> `settings.ALERT_WEBHOOK_SECRET`
    -> `os.environ["ALERT_WEBHOOK_SECRET"]`.
    """
    if rule is not None and rule.webhook_secret.strip():
        return rule.webhook_secret.strip()
    if channels is not None and channels.webhook_secret.strip():
        return channels.webhook_secret.strip()
    configured = str(getattr(settings, "ALERT_WEBHOOK_SECRET", "") or "").strip()
    if configured:
        return configured
    return os.environ.get("ALERT_WEBHOOK_SECRET", "").strip()


def _derive_signing_key(secret: str) -> bytes:
    cleaned = (secret or "").strip()
    if not cleaned:
        raise ValueError("Webhook signing secret must be non-empty")
    if cleaned.startswith(_WHSEC_PREFIX):
        b64_part = cleaned[len(_WHSEC_PREFIX) :]
        if b64_part and len(b64_part) % 4 != 1:
            padded = b64_part + ("=" * ((4 - len(b64_part) % 4) % 4))
            try:
                decoded = base64.b64decode(padded, validate=True)
            except (binascii.Error, ValueError):
                decoded = b""
            if decoded:
                return decoded
    return cleaned.encode("utf-8")


def _candidate_signing_keys(secret: str) -> tuple[bytes, ...]:
    primary = _derive_signing_key(secret)
    raw_utf8 = secret.strip().encode("utf-8")
    if primary != raw_utf8:
        return (primary, raw_utf8)
    return (primary,)


def _coerce_payload_bytes(payload_bytes: bytes | bytearray | memoryview | str) -> bytes:
    if isinstance(payload_bytes, bytes):
        return payload_bytes
    if isinstance(payload_bytes, (bytearray, memoryview)):
        return bytes(payload_bytes)
    if isinstance(payload_bytes, str):
        return payload_bytes.encode("utf-8")
    raise TypeError(f"payload_bytes must be bytes, got {type(payload_bytes).__name__}")


def serialize_webhook_payload(payload: dict[str, Any]) -> bytes:
    """Serialize a webhook JSON payload deterministically as compact UTF-8 bytes."""
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sign_webhook_payload(
    payload_bytes: bytes,
    secret: str,
    *,
    webhook_id: str | None = None,
    timestamp: int | None = None,
) -> dict[str, str]:
    """
    Sign raw webhook body bytes and emit both Standard Webhooks headers
    (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`) and
    Ultra News headers (`X-UltraNews-Signature: sha256=<hex>`,
    `X-UltraNews-Timestamp`, `X-UltraNews-Event: story.alert`).
    """
    raw_body = _coerce_payload_bytes(payload_bytes)
    key = _derive_signing_key(secret)

    msg_id = (webhook_id or "").strip() or f"msg_{uuid.uuid4().hex}"
    if "." in msg_id or any(ch.isspace() for ch in msg_id) or _CONTROL_CHAR_RE.search(msg_id):
        raise ValueError("Invalid webhook_id: must not contain '.', whitespace, or control chars")

    ts = int(time.time() if timestamp is None else timestamp)
    ts_str = str(ts)

    # Standard Webhooks canonical signed content: f"{msg_id}.{timestamp}.{body_text}"
    std_signed_bytes = f"{msg_id}.{ts_str}.".encode() + raw_body
    std_mac = hmac.new(key, std_signed_bytes, hashlib.sha256).digest()
    std_sig_b64 = base64.b64encode(std_mac).decode("ascii")

    # UltraNews timestamp-bound HMAC-SHA256 digest: f"{timestamp}.{body_text}"
    un_signed_bytes = f"{ts_str}.".encode() + raw_body
    un_sig_hex = hmac.new(key, un_signed_bytes, hashlib.sha256).hexdigest()

    return {
        STD_WEBHOOK_ID_HEADER: msg_id,
        STD_WEBHOOK_TIMESTAMP_HEADER: ts_str,
        STD_WEBHOOK_SIGNATURE_HEADER: f"v1,{std_sig_b64}",
        ULTRANEWS_SIGNATURE_HEADER: f"sha256={un_sig_hex}",
        ULTRANEWS_TIMESTAMP_HEADER: ts_str,
        ULTRANEWS_EVENT_HEADER: WEBHOOK_EVENT_STORY_ALERT,
    }


def verify_webhook_signature(
    payload_bytes: bytes,
    headers: dict[str, str] | Mapping[str, str],
    secret: str,
    *,
    max_age_seconds: int = WEBHOOK_DEFAULT_MAX_AGE_SECONDS,
    now: int | float | None = None,
) -> bool:
    """
    Verify Standard Webhooks (`webhook-signature`) and/or `X-UltraNews-Signature`
    headers in constant time (`hmac.compare_digest`) with replay-window enforcement.
    """
    if not secret or not str(secret).strip() or max_age_seconds < 0:
        return False
    if not isinstance(headers, Mapping):
        return False

    try:
        raw_body = _coerce_payload_bytes(payload_bytes)
        keys = _candidate_signing_keys(str(secret))
    except (TypeError, ValueError):
        return False

    norm_headers = {
        str(k).lower(): str(v).strip()
        for k, v in headers.items()
        if k is not None and v is not None
    }

    std_ts = norm_headers.get(STD_WEBHOOK_TIMESTAMP_HEADER.lower(), "")
    un_ts = norm_headers.get(ULTRANEWS_TIMESTAMP_HEADER.lower(), "")
    if not std_ts and not un_ts:
        return False
    if std_ts and un_ts and std_ts != un_ts:
        return False

    ts_str = std_ts or un_ts
    if not ts_str or not ts_str.lstrip("-").isdigit():
        return False
    try:
        ts_int = int(ts_str)
    except ValueError:
        return False

    now_ts = float(time.time() if now is None else now)
    if abs(now_ts - ts_int) > max_age_seconds:
        return False

    std_sig_raw = norm_headers.get(STD_WEBHOOK_SIGNATURE_HEADER.lower(), "")
    un_sig_raw = norm_headers.get(ULTRANEWS_SIGNATURE_HEADER.lower(), "")
    if not std_sig_raw and not un_sig_raw:
        return False

    if std_sig_raw:
        msg_id = norm_headers.get(STD_WEBHOOK_ID_HEADER.lower(), "")
        if not msg_id or "." in msg_id or any(ch.isspace() for ch in msg_id):
            return False

        v1_candidates: list[bytes] = []
        for token in std_sig_raw.split():
            version, sep, b64_val = token.partition(",")
            if sep and version == "v1" and b64_val and b64_val.isascii():
                v1_candidates.append(b64_val.encode("ascii"))
        if not v1_candidates:
            return False

        std_msg = f"{msg_id}.{ts_int}.".encode() + raw_body
        std_ok = False
        for key in keys:
            expected_b64 = base64.b64encode(
                hmac.new(key, std_msg, hashlib.sha256).digest()
            )
            for candidate in v1_candidates:
                if hmac.compare_digest(candidate, expected_b64):
                    std_ok = True
        if not std_ok:
            return False

    if un_sig_raw:
        if not un_sig_raw.lower().startswith("sha256="):
            return False
        provided_hex = un_sig_raw[len("sha256=") :].strip().lower()
        if not provided_hex or not provided_hex.isascii():
            return False
        provided_bytes = provided_hex.encode("ascii")

        un_msg = f"{ts_int}.".encode() + raw_body
        un_ok = False
        for key in keys:
            expected_hex = hmac.new(key, un_msg, hashlib.sha256).hexdigest().encode("ascii")
            if hmac.compare_digest(provided_bytes, expected_hex):
                un_ok = True
        if not un_ok:
            return False

    return True


# ==========================================================================
# Release It! Outbound SSRF & Secret-Redacted Resilience Helpers
# ==========================================================================


def _allow_insecure_http_default(explicit: bool | None) -> bool:
    if explicit is not None:
        return bool(explicit)
    if bool(getattr(settings, "ALERT_ALLOW_INSECURE_HTTP", False)):
        return True
    env_flag = os.environ.get("ALERT_ALLOW_INSECURE_HTTP", "").strip().lower()
    return env_flag in ("1", "true", "yes")


def _classify_blocked_ip(ip_str: str) -> str | None:
    """
    Inspect a literal or DNS-resolved IP address and return a block reason if it
    falls in loopback, private RFC1918/ULA, CGNAT, link-local, cloud metadata,
    multicast, unspecified, or any non-global address block.
    """
    cleaned = ip_str.split("%", 1)[0].strip()
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        return None

    # Unwrap encapsulated IPv4-in-IPv6 representations so ::ffff:127.0.0.1 or
    # ::ffff:169.254.169.254 cannot bypass IPv4 range checks.
    candidates: list[ipaddress.IPv4Address | ipaddress.IPv6Address] = [addr]
    if isinstance(addr, ipaddress.IPv6Address):
        if addr.ipv4_mapped is not None:
            candidates.append(addr.ipv4_mapped)
        if addr.sixtofour is not None:
            candidates.append(addr.sixtofour)
        if addr.teredo is not None:
            candidates.extend(addr.teredo)

    for candidate in candidates:
        cand_text = candidate.compressed.lower()
        if cand_text in _CLOUD_METADATA_IPS:
            return "cloud_metadata_ip"
        if candidate.is_loopback:
            return "loopback_ip"
        if candidate.is_link_local:
            return "link_local_ip"
        if candidate.is_multicast:
            return "multicast_ip"
        if isinstance(candidate, ipaddress.IPv4Address) and candidate in _CGNAT_NETWORK:
            return "cgnat_private_ip"
        if candidate.is_private:
            return "private_ip"
        if candidate.is_unspecified:
            return "unspecified_ip"
        if candidate.is_reserved or not candidate.is_global:
            return "non_public_ip"

    return None


def is_safe_webhook_url(
    url: str,
    *,
    allow_insecure_http: bool | None = None,
    resolve_dns: bool = True,
) -> tuple[bool, str]:
    """
    Validate an outbound webhook URL before dispatch.
    Returns `(True, "")` when safe, or `(False, reason)` when rejected.
    """
    raw = (url or "").strip()
    if not raw or len(raw) > 2048:
        return False, "empty_or_oversized_url"
    if _CONTROL_CHAR_RE.search(raw):
        return False, "control_characters_disallowed"

    try:
        parsed = urlparse(raw)
        port = parsed.port
    except ValueError:
        return False, "malformed_url"

    scheme = (parsed.scheme or "").lower()
    allow_http = _allow_insecure_http_default(allow_insecure_http)
    allowed_schemes = ("https", "http") if allow_http else ("https",)
    if scheme not in allowed_schemes:
        return False, f"disallowed_scheme:{scheme or 'none'}"

    if parsed.username or parsed.password:
        return False, "embedded_credentials_disallowed"

    host = (parsed.hostname or "").lower().rstrip(".")
    if not host:
        return False, "missing_host"

    if host in _BLOCKED_WEBHOOK_HOSTS or any(
        host.endswith(sfx) for sfx in _BLOCKED_WEBHOOK_SUFFIXES
    ):
        return False, f"blocked_internal_host:{host}"

    # Direct IP literal check (IPv4, IPv6, IPv4-mapped IPv6).
    is_ip_literal = False
    try:
        ipaddress.ip_address(host.split("%", 1)[0])
        is_ip_literal = True
    except ValueError:
        is_ip_literal = False

    if is_ip_literal:
        ip_reason = _classify_blocked_ip(host)
        if ip_reason is not None:
            return False, f"blocked_{ip_reason}:{host}"
        return True, ""

    # Reject single-label internal hostnames (e.g. `redis`, `postgres`, `metadata`)
    # and octal/hex obfuscated IPv4 literals (e.g. `0177.0.0.1`, `0x7f.0.0.1`).
    labels = host.split(".")
    if len(labels) < 2 or any(not lbl for lbl in labels):
        return False, f"blocked_single_label_host:{host}"
    if all(_NUMERIC_OR_HEX_LABEL_RE.match(lbl) for lbl in labels):
        return False, f"blocked_obfuscated_ip:{host}"

    if resolve_dns:
        effective_port = port or (443 if scheme == "https" else 80)
        try:
            infos = socket.getaddrinfo(host, effective_port, proto=socket.IPPROTO_TCP)
        except socket.gaierror:
            # Unresolvable test domains (.test) or transient DNS errors are
            # handled downstream by the HTTP transport without connecting to private IPs.
            return True, ""
        for info in infos:
            sockaddr = info[4]
            if not sockaddr:
                continue
            resolved_ip = str(sockaddr[0])
            ip_reason = _classify_blocked_ip(resolved_ip)
            if ip_reason is not None:
                return False, f"dns_resolved_{ip_reason}:{resolved_ip}"

    return True, ""


def validate_webhook_url(
    url: str,
    *,
    allow_insecure_http: bool | None = None,
    resolve_dns: bool = True,
) -> str:
    """Validate an outbound webhook URL or raise `WebhookSSRFError`."""
    ok, reason = is_safe_webhook_url(
        url,
        allow_insecure_http=allow_insecure_http,
        resolve_dns=resolve_dns,
    )
    if not ok:
        raise WebhookSSRFError(f"Unsafe outbound webhook URL rejected ({reason})")
    return url.strip()


def _safe_endpoint_label(url: str) -> str:
    """Return `scheme://host[:port]` with paths, query params, and userinfo stripped."""
    try:
        parsed = urlparse((url or "").strip())
        scheme = (parsed.scheme or "unknown").lower()
        host = (parsed.hostname or "unknown").lower()
        port = parsed.port
    except ValueError:
        return "invalid-url"
    if port and not ((scheme == "https" and port == 443) or (scheme == "http" and port == 80)):
        return f"{scheme}://{host}:{port}"
    return f"{scheme}://{host}"


def _redact_sensitive_text(text: str, extra_secrets: Sequence[str] = ()) -> str:
    """Scrub configured secrets, bot tokens, webhook path tokens, and URL credentials."""
    redacted = str(text or "")
    for secret in extra_secrets:
        cleaned = (secret or "").strip()
        if cleaned and cleaned in redacted:
            redacted = redacted.replace(cleaned, "[REDACTED]")
    for pattern, replacement in _REDACT_PATTERNS:
        redacted = pattern.sub(replacement, redacted)
    return redacted


def _compute_jitter_backoff(
    attempt: int,
    *,
    base_delay: float = WEBHOOK_RETRY_BASE_DELAY_SECONDS,
    max_delay: float = WEBHOOK_RETRY_MAX_DELAY_SECONDS,
) -> float:
    cap = min(max_delay, max(0.0, base_delay) * (2**attempt))
    if cap <= 0.0:
        return 0.0
    # Full jitter in [0.25 * cap, cap] avoids synchronized retry storms while
    # guaranteeing non-zero spacing on live transient retries.
    jitter_fraction = 0.25 + (0.75 * (secrets.randbelow(10_000) / 10_000.0))
    return cap * jitter_fraction


def load_rules(
    *,
    rules_json: str | None = None,
    rules_file: str | Path | None = None,
) -> list[WatchRule]:
    """Load WatchRule objects from a JSON string, a JSON file, or `WATCHLIST_RULES` env."""
    raw_text = rules_json
    if raw_text is None and rules_file is not None:
        raw_text = Path(rules_file).read_text(encoding="utf-8")
    if raw_text is None:
        raw_text = os.environ.get("WATCHLIST_RULES", "").strip()
    if not raw_text:
        return []

    parsed = json.loads(raw_text)
    if isinstance(parsed, dict) and "rules" in parsed:
        parsed = parsed["rules"]
    if not isinstance(parsed, list):
        raise ValueError("WATCHLIST_RULES must be a JSON array of rule objects")
    return [WatchRule.from_dict(item) for item in parsed]


def _site_url() -> str:
    return (getattr(settings, "SITE_URL", "") or "http://localhost:3000").rstrip("/")


def _story_url(story) -> str:
    return f"{_site_url()}/story/{story.slug}"


def _corroboration_badge(story) -> str:
    ind = story.independent_count
    orig = min(getattr(story, "original_reporting_count", ind) or ind, ind)
    reprints = max(ind - orig, 0)
    if reprints:
        return f"{ind} independent outlets ({orig} original, {reprints} wire {'reprint' if reprints == 1 else 'reprints'})"
    return f"{ind} independent {'outlet' if ind == 1 else 'outlets'}"


def _clean_lead(story) -> str:
    from core.services.scraper import is_interstitial_text

    ai = story.ai_summary if isinstance(story.ai_summary, dict) else {}
    lead = str(ai.get("consensus_lead") or "").strip()
    if lead:
        return lead
    summary = str(story.summary or "").strip()
    if summary and not is_interstitial_text(summary):
        return summary
    return ""


def in_quiet_hours(rule: WatchRule, now=None) -> bool:
    """Return True when current UTC hour falls inside `rule.quiet_hours_utc`."""
    if not rule.quiet_hours_utc:
        return False
    current_hour = (now or timezone.now()).hour
    start_h, end_h = rule.quiet_hours_utc
    if start_h == end_h:
        return False
    if start_h < end_h:
        return start_h <= current_hour < end_h
    return current_hour >= start_h or current_hour < end_h


def describe_trigger_reasons(story, rule: WatchRule) -> list[str]:
    """Explain why an alert fired in plain, auditable evidence terms (Blueprint §4.6)."""
    from core.models import ArticleVersion, Source, StoryClaim

    reasons: list[str] = []
    ind = story.independent_count
    orig = min(getattr(story, "original_reporting_count", ind) or ind, ind)
    reasons.append(f"Corroborated by {orig} independent original origin{'s' if orig != 1 else ''} ({ind} total publishers)")

    if StoryClaim.objects.filter(
        story=story, expanded_status__in=("disputed", "contradicted")
    ).exists():
        reasons.append("Active factual dispute or contradiction detected")

    cutoff = timezone.now() - timedelta(hours=rule.lookback_hours)
    if ArticleVersion.objects.filter(
        article__story=story,
        captured_at__gte=cutoff,
        version_reason__in=(
            ArticleVersion.VersionReason.CORRECTION,
            ArticleVersion.VersionReason.RETRACTION,
        ),
    ).exists():
        reasons.append("Publisher correction or retraction logged")

    if story.articles.filter(source__source_type=Source.SourceType.PRIMARY).exists():
        reasons.append("Official primary-source filing present")

    return reasons


def match_rule_stories(rule: WatchRule) -> list:
    """Return matching stories newest-first within the rule's lookback window."""
    from core.models import ArticleVersion, Source, Story, StoryClaim

    cutoff = timezone.now() - timedelta(hours=rule.lookback_hours)
    qs = (
        Story.objects.filter(
            articles__source__trust_tier=Source.TrustTier.AUTO_PUBLISH,
            last_updated_at__gte=cutoff,
            independent_count__gte=rule.min_sources,
        )
        .distinct()
        .prefetch_related("categories")
    )
    if rule.original_only:
        qs = qs.filter(original_reporting_count__gte=rule.min_sources)
    if rule.topic:
        qs = qs.filter(categories__slug__iexact=rule.topic)
    if rule.region and rule.region != "global":
        if rule.region == "nigeria":
            qs = qs.filter(
                Q(articles__source__country__iexact="NG")
                | Q(articles__source__country__icontains="nigeria")
                | Q(title__icontains="nigeria")
                | Q(title__icontains="lagos")
                | Q(title__icontains="abuja")
            )
        else:
            qs = qs.filter(articles__source__region__iexact=rule.region)
    if rule.query:
        search_q = SearchQuery(rule.query, config="english", search_type="websearch")
        qs = qs.filter(
            Q(articles__search_vector=search_q)
            | Q(title__icontains=rule.query)
            | Q(summary__icontains=rule.query)
        )

    if rule.triggers:
        trigger_q = Q()
        if "corroboration_reached" in rule.triggers:
            trigger_q |= Q(independent_count__gte=max(rule.min_sources, 2))
        if "dispute_detected" in rule.triggers:
            disputed_ids = StoryClaim.objects.filter(
                expanded_status__in=("disputed", "contradicted")
            ).values_list("story_id", flat=True)
            trigger_q |= Q(id__in=disputed_ids)
        if "correction_issued" in rule.triggers:
            corrected_ids = ArticleVersion.objects.filter(
                captured_at__gte=cutoff,
                version_reason__in=(
                    ArticleVersion.VersionReason.CORRECTION,
                    ArticleVersion.VersionReason.RETRACTION,
                ),
            ).values_list("article__story_id", flat=True)
            trigger_q |= Q(id__in=corrected_ids)
        if "primary_source_added" in rule.triggers:
            trigger_q |= Q(articles__source__source_type=Source.SourceType.PRIMARY)
        qs = qs.filter(trigger_q).distinct()

    return list(qs.order_by("-independent_count", "-last_updated_at", "-id")[: rule.max_per_run * 3])


def select_pending_stories(rule: WatchRule, channel: str, candidates: list) -> tuple[list, int]:
    """
    Filter candidate stories to those not yet delivered for `(rule.name, channel)`
    (or those whose corroboration escalated by >= `rule.escalate_delta`).
    Returns `(pending_stories, skipped_duplicate_count)`.
    """
    from core.models import AlertDelivery

    if not candidates:
        return [], 0

    existing = {
        d.story_id: d.independent_count_at_send
        for d in AlertDelivery.objects.filter(
            rule_name=rule.name,
            channel=channel,
            story_id__in=[s.id for s in candidates],
        )
    }

    pending = []
    skipped = 0
    for story in candidates:
        prev_count = existing.get(story.id)
        if prev_count is not None:
            if rule.escalate_delta > 0 and (story.independent_count - prev_count) >= rule.escalate_delta:
                pending.append(story)
            else:
                skipped += 1
        else:
            pending.append(story)
        if len(pending) >= rule.max_per_run:
            break
    return pending, skipped


# ==========================================================================
# Channel Payload Formatters
# ==========================================================================

def build_telegram_payload(chat_id: str, rule: WatchRule, story) -> dict[str, Any]:
    title = html.escape(story.title)
    badge = html.escape(_corroboration_badge(story))
    lead = html.escape(_clean_lead(story)[:320])
    url = _story_url(story)
    rule_label = html.escape(rule.name)
    lines = [
        f"<b>[{rule_label}]</b> {title}",
        f"<i>{badge}</i>",
    ]
    if lead:
        lines.append("")
        lines.append(lead)
    lines.append("")
    lines.append(f'<a href="{html.escape(url)}">Open dossier on Ultra News</a>')
    return {
        "chat_id": chat_id,
        "text": "\n".join(lines),
        "parse_mode": "HTML",
        "disable_web_page_preview": False,
    }


def build_slack_payload(rule: WatchRule, story) -> dict[str, Any]:
    url = _story_url(story)
    badge = _corroboration_badge(story)
    lead = _clean_lead(story)[:350]
    blocks: list[dict[str, Any]] = [
        {
            "type": "section",
            "text": {
                "type": "mrkdwn",
                "text": f"*[{rule.name}]* <{url}|{story.title}>\n_{badge}_",
            },
        }
    ]
    if lead:
        blocks.append({"type": "section", "text": {"type": "mrkdwn", "text": lead}})
    return {
        "text": f"[{rule.name}] {story.title} ({badge}) — {url}",
        "blocks": blocks,
    }


def build_discord_payload(rule: WatchRule, story) -> dict[str, Any]:
    url = _story_url(story)
    badge = _corroboration_badge(story)
    lead = _clean_lead(story)[:350]
    ind = story.independent_count
    orig = min(getattr(story, "original_reporting_count", ind) or ind, ind)
    return {
        "content": f"**[{rule.name}]** Corroborated wire alert",
        "embeds": [
            {
                "title": story.title[:256],
                "url": url,
                "description": lead or badge,
                "color": 0x0F766E if ind >= 3 else 0xD97706,
                "fields": [
                    {"name": "Independent Outlets", "value": str(ind), "inline": True},
                    {"name": "Original Reporting", "value": str(orig), "inline": True},
                ],
                "timestamp": story.last_updated_at.isoformat(),
            }
        ],
    }


def build_generic_webhook_payload(rule: WatchRule, story) -> dict[str, Any]:
    ind = story.independent_count
    orig = min(getattr(story, "original_reporting_count", ind) or ind, ind)
    return {
        "event": "ultranews.watchlist.alert",
        "rule": rule.name,
        "trigger_reasons": describe_trigger_reasons(story, rule),
        "story": {
            "slug": story.slug,
            "url": _story_url(story),
            "title": story.title,
            "status": story.status,
            "independent_count": ind,
            "original_reporting_count": orig,
            "wire_reprints": max(ind - orig, 0),
            "lead": _clean_lead(story),
            "first_seen_at": story.first_seen_at.isoformat(),
            "last_updated_at": story.last_updated_at.isoformat(),
        },
    }


def _gather_sensitive_values(
    rule: WatchRule | None = None,
    channels: AlertChannels | None = None,
    extra_secret: str = "",
) -> tuple[str, ...]:
    raw_candidates = (
        extra_secret,
        rule.webhook_secret if rule is not None else "",
        channels.webhook_secret if channels is not None else "",
        channels.telegram_bot_token if channels is not None else "",
        str(getattr(settings, "ALERT_WEBHOOK_SECRET", "") or ""),
        os.environ.get("ALERT_WEBHOOK_SECRET", ""),
    )
    return tuple(val.strip() for val in raw_candidates if val and val.strip())


def _post_json(
    client: httpx.Client,
    url: str,
    payload: dict[str, Any],
    *,
    secret: str = "",
    headers: Mapping[str, str] | None = None,
    allow_insecure_http: bool | None = None,
    max_retries: int = WEBHOOK_MAX_RETRIES,
    base_delay: float = WEBHOOK_RETRY_BASE_DELAY_SECONDS,
    sleep_fn: Callable[[float], None] | None = None,
    redact_secrets: Sequence[str] = (),
    log_context: Mapping[str, Any] | None = None,
) -> httpx.Response:
    validate_webhook_url(
        url,
        allow_insecure_http=allow_insecure_http,
        resolve_dns=True,
    )

    payload_bytes = serialize_webhook_payload(payload)
    req_headers: dict[str, str] = {"Content-Type": "application/json"}
    if headers:
        req_headers.update({str(k): str(v) for k, v in headers.items()})
    if secret and secret.strip():
        req_headers.update(sign_webhook_payload(payload_bytes, secret))

    safe_endpoint = _safe_endpoint_label(url)
    secrets_to_scrub = tuple(s for s in (*redact_secrets, secret) if s and s.strip())
    ctx_base = dict(log_context or {})
    ctx_base["endpoint"] = safe_endpoint
    effective_retries = max(0, int(max_retries))
    sleeper = sleep_fn if sleep_fn is not None else time.sleep

    for attempt in range(effective_retries + 1):
        try:
            response = client.post(
                url,
                content=payload_bytes,
                headers=req_headers,
                timeout=WEBHOOK_TIMEOUT,
            )
        except (
            httpx.TimeoutException,
            httpx.NetworkError,
            httpx.RemoteProtocolError,
        ) as exc:
            redacted_reason = _redact_sensitive_text(str(exc), secrets_to_scrub)[:140]
            if attempt < effective_retries:
                delay = _compute_jitter_backoff(attempt, base_delay=base_delay)
                logger.warning(
                    "Transient webhook transport error (%s on %s, attempt %d/%d); retrying in %.3fs",
                    type(exc).__name__,
                    safe_endpoint,
                    attempt + 1,
                    effective_retries + 1,
                    delay,
                    extra={
                        **ctx_base,
                        "alert_event": "webhook_retry_transport",
                        "attempt": attempt + 1,
                        "max_attempts": effective_retries + 1,
                        "backoff_seconds": round(delay, 4),
                        "error_type": type(exc).__name__,
                        "detail": redacted_reason,
                    },
                )
                sleeper(delay)
                continue
            raise

        raw_status = getattr(response, "status_code", None)
        if isinstance(raw_status, int):
            if 200 <= raw_status < 300:
                return response
            if 500 <= raw_status < 600:
                if attempt < effective_retries:
                    delay = _compute_jitter_backoff(attempt, base_delay=base_delay)
                    logger.warning(
                        "Transient webhook HTTP %d from %s (attempt %d/%d); retrying in %.3fs",
                        raw_status,
                        safe_endpoint,
                        attempt + 1,
                        effective_retries + 1,
                        delay,
                        extra={
                            **ctx_base,
                            "alert_event": "webhook_retry_5xx",
                            "status_code": raw_status,
                            "attempt": attempt + 1,
                            "max_attempts": effective_retries + 1,
                            "backoff_seconds": round(delay, 4),
                        },
                    )
                    sleeper(delay)
                    continue
                response.raise_for_status()
                req_obj = getattr(response, "request", None) or httpx.Request("POST", safe_endpoint)
                raise httpx.HTTPStatusError(
                    f"Server error '{raw_status}' for url '{safe_endpoint}'",
                    request=req_obj,
                    response=response,
                )

            # Non-retryable HTTP response (4xx client rejection or 3xx redirect).
            logger.warning(
                "Non-retryable webhook HTTP %d from %s; aborting without retry",
                raw_status,
                safe_endpoint,
                extra={
                    **ctx_base,
                    "alert_event": "webhook_non_retryable_http",
                    "status_code": raw_status,
                    "attempt": attempt + 1,
                },
            )
            response.raise_for_status()
            req_obj = getattr(response, "request", None) or httpx.Request("POST", safe_endpoint)
            raise httpx.HTTPStatusError(
                f"Client/redirect error '{raw_status}' for url '{safe_endpoint}'",
                request=req_obj,
                response=response,
            )

        # Compatibility path for unit-test mocks without an integer `status_code`.
        try:
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            err_status = getattr(getattr(exc, "response", None), "status_code", None)
            if isinstance(err_status, int) and 500 <= err_status < 600 and attempt < effective_retries:
                delay = _compute_jitter_backoff(attempt, base_delay=base_delay)
                logger.warning(
                    "Transient webhook HTTP %d from %s (attempt %d/%d); retrying in %.3fs",
                    err_status,
                    safe_endpoint,
                    attempt + 1,
                    effective_retries + 1,
                    delay,
                    extra={
                        **ctx_base,
                        "alert_event": "webhook_retry_5xx",
                        "status_code": err_status,
                        "attempt": attempt + 1,
                        "max_attempts": effective_retries + 1,
                        "backoff_seconds": round(delay, 4),
                    },
                )
                sleeper(delay)
                continue
            raise
        return response

    raise RuntimeError("Unreachable webhook retry loop termination")


def send_to_channel(
    client: httpx.Client,
    channel: str,
    channels: AlertChannels,
    rule: WatchRule,
    story,
    *,
    allow_insecure_http: bool | None = None,
    max_retries: int = WEBHOOK_MAX_RETRIES,
    sleep_fn: Callable[[float], None] | None = None,
) -> dict[str, Any]:
    secret = ""
    extra_headers: dict[str, str] = {}
    if channel == "telegram":
        url = f"https://api.telegram.org/bot{channels.telegram_bot_token}/sendMessage"
        payload = build_telegram_payload(channels.telegram_chat_id, rule, story)
    elif channel == "slack":
        url = channels.slack_webhook_url
        payload = build_slack_payload(rule, story)
    elif channel == "discord":
        url = channels.discord_webhook_url
        payload = build_discord_payload(rule, story)
    elif channel == "webhook":
        url = channels.generic_webhook_url
        payload = build_generic_webhook_payload(rule, story)
        secret = resolve_webhook_secret(rule, channels)
        extra_headers[ULTRANEWS_EVENT_HEADER] = WEBHOOK_EVENT_STORY_ALERT
    else:
        raise ValueError(f"Unsupported alert channel: {channel}")

    _post_json(
        client,
        url,
        payload,
        secret=secret,
        headers=extra_headers,
        allow_insecure_http=allow_insecure_http,
        max_retries=max_retries,
        sleep_fn=sleep_fn,
        redact_secrets=_gather_sensitive_values(rule, channels, secret),
        log_context={"rule": rule.name, "channel": channel, "story_slug": story.slug},
    )
    return payload


def dispatch_all_alerts(
    rules: list[WatchRule],
    channels: AlertChannels,
    *,
    dry_run: bool = False,
    http_client: httpx.Client | None = None,
    allow_insecure_http: bool | None = None,
    max_retries: int = WEBHOOK_MAX_RETRIES,
    sleep_fn: Callable[[float], None] | None = None,
) -> dict[str, Any]:
    """Evaluate all watch rules across configured channels and record deliveries."""
    from core.models import AlertDelivery

    active_channels = channels.active_names()
    if dry_run and not active_channels:
        # Allow dry-run previewing even when no webhook secret is set locally.
        active_channels = ["preview"]

    summary: dict[str, Any] = {
        "rules_evaluated": len(rules),
        "channels": active_channels,
        "matched": 0,
        "sent": 0,
        "skipped_duplicate": 0,
        "skipped_quiet_hours": 0,
        "errors": [],
        "previews": [],
    }
    if not rules or not active_channels:
        return summary

    own_client = http_client is None and not dry_run
    client = (
        httpx.Client(timeout=WEBHOOK_TIMEOUT, follow_redirects=False)
        if own_client
        else http_client
    )

    try:
        for rule in rules:
            if not dry_run and in_quiet_hours(rule):
                summary["skipped_quiet_hours"] += 1
                continue

            candidates = match_rule_stories(rule)
            summary["matched"] += len(candidates)

            for channel in active_channels:
                pending, skipped = select_pending_stories(rule, channel, candidates)
                summary["skipped_duplicate"] += skipped

                for story in pending:
                    if dry_run:
                        summary["previews"].append({
                            "rule": rule.name,
                            "channel": channel,
                            "slug": story.slug,
                            "title": story.title,
                            "corroboration": _corroboration_badge(story),
                            "trigger_reasons": describe_trigger_reasons(story, rule),
                            "url": _story_url(story),
                        })
                        summary["sent"] += 1
                        continue

                    try:
                        if client is None:
                            raise RuntimeError("HTTP client required for live alert delivery")
                        send_to_channel(
                            client,
                            channel,
                            channels,
                            rule,
                            story,
                            allow_insecure_http=allow_insecure_http,
                            max_retries=max_retries,
                            sleep_fn=sleep_fn,
                        )
                        AlertDelivery.objects.update_or_create(
                            rule_name=rule.name,
                            channel=channel,
                            story=story,
                            defaults={
                                "independent_count_at_send": story.independent_count,
                                "sent_at": timezone.now(),
                            },
                        )
                        summary["sent"] += 1
                    except Exception as exc:  # noqa: BLE001 - isolate channel errors
                        sensitive = _gather_sensitive_values(rule, channels)
                        redacted_detail = _redact_sensitive_text(str(exc), sensitive)[:140]
                        msg = (
                            f"{rule.name}/{channel}/{story.slug}: "
                            f"{type(exc).__name__}: {redacted_detail}"
                        )
                        logger.warning(
                            "Alert delivery failed: %s",
                            msg,
                            extra={
                                "alert_event": "webhook_delivery_failed",
                                "rule": rule.name,
                                "channel": channel,
                                "story_slug": story.slug,
                                "error_type": type(exc).__name__,
                            },
                        )
                        summary["errors"].append(msg)
    finally:
        if own_client and client is not None:
            client.close()

    return summary
