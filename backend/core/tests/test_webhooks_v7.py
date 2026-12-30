"""
V7 Standard Webhooks HMAC-SHA256 Signing, Replay Protection, Outbound SSRF Guard,
and Release It! Resilience Tests for `core.alerts`.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import socket
from datetime import timedelta
from unittest.mock import MagicMock

import httpx
import pytest
from django.test import override_settings
from django.utils import timezone

from core.alerts import (
    STD_WEBHOOK_ID_HEADER,
    STD_WEBHOOK_SIGNATURE_HEADER,
    STD_WEBHOOK_TIMESTAMP_HEADER,
    ULTRANEWS_EVENT_HEADER,
    ULTRANEWS_SIGNATURE_HEADER,
    ULTRANEWS_TIMESTAMP_HEADER,
    WEBHOOK_CONNECT_TIMEOUT_SECONDS,
    WEBHOOK_EVENT_STORY_ALERT,
    WEBHOOK_READ_TIMEOUT_SECONDS,
    WEBHOOK_TIMEOUT,
    AlertChannels,
    WatchRule,
    WebhookSSRFError,
    dispatch_all_alerts,
    is_safe_webhook_url,
    load_rules,
    resolve_webhook_secret,
    sign_webhook_payload,
    validate_webhook_url,
    verify_webhook_signature,
)
from core.models import AlertDelivery, Article, Category, Source, Story


@pytest.fixture
def corroborated_story(db):
    now = timezone.now()
    cat, _ = Category.objects.get_or_create(slug="economy", defaults={"name": "Economy"})
    src_1 = Source.objects.create(
        name="Reuters Wire",
        url="https://feeds.reuters.example/world",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    src_2 = Source.objects.create(
        name="Financial Desk",
        url="https://feeds.fin.example/markets",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    story = Story.objects.create(
        title="Central banks coordinate liquidity swap lines across G20",
        slug="central-banks-liquidity-swap-g20",
        summary="Coordinated swap operations announced by major monetary authorities.",
        first_seen_at=now - timedelta(hours=2),
        last_updated_at=now - timedelta(minutes=25),
        source_count=3,
        independent_count=3,
        original_reporting_count=3,
        status=Story.Status.CORROBORATED,
        ai_summary={"consensus_lead": "Three independent desks confirm G20 swap lines."},
    )
    story.categories.add(cat)
    Article.objects.create(
        source=src_1,
        story=story,
        title="G20 central banks open dollar swap lines",
        url="https://reuters.example/g20-swap",
        excerpt="Swap lines activated across major central banks.",
        published_date=now - timedelta(hours=2),
    )
    Article.objects.create(
        source=src_2,
        story=story,
        title="Monetary authorities coordinate liquidity facilities",
        url="https://fin.example/g20-swap",
        excerpt="Liquidity backstop takes effect immediately.",
        published_date=now - timedelta(hours=1),
    )
    return story


# ==========================================================================
# 1. Standard Webhooks + X-UltraNews-* HMAC-SHA256 Signing & Verification
# ==========================================================================


def test_sign_webhook_payload_emits_standard_and_ultranews_headers():
    body = b'{"event":"ultranews.watchlist.alert","story":{"slug":"g20-swap","note":"J\xc3\xb8sang"}}'
    secret = "plain-shared-hmac-secret-2026"
    msg_id = "msg_01941234abcd"
    ts = 1_767_040_000

    headers = sign_webhook_payload(body, secret, webhook_id=msg_id, timestamp=ts)

    assert headers[STD_WEBHOOK_ID_HEADER] == msg_id
    assert headers[STD_WEBHOOK_TIMESTAMP_HEADER] == str(ts)
    assert headers[ULTRANEWS_TIMESTAMP_HEADER] == str(ts)
    assert headers[ULTRANEWS_EVENT_HEADER] == WEBHOOK_EVENT_STORY_ALERT

    # Verify exact Standard Webhooks HMAC formula: v1,<base64(HMAC(key, "{id}.{ts}.{body}"))>
    body_text = body.decode("utf-8")
    expected_std_mac = hmac.new(
        secret.encode("utf-8"),
        f"{msg_id}.{ts}.{body_text}".encode(),
        hashlib.sha256,
    ).digest()
    expected_std_b64 = base64.b64encode(expected_std_mac).decode("ascii")
    assert headers[STD_WEBHOOK_SIGNATURE_HEADER] == f"v1,{expected_std_b64}"

    # Verify X-UltraNews-Signature: sha256=<hex>
    expected_un_hex = hmac.new(
        secret.encode("utf-8"),
        f"{ts}.{body_text}".encode(),
        hashlib.sha256,
    ).hexdigest()
    assert headers[ULTRANEWS_SIGNATURE_HEADER] == f"sha256={expected_un_hex}"

    assert verify_webhook_signature(body, headers, secret, now=ts + 15) is True


def test_sign_and_verify_supports_whsec_base64_and_case_insensitive_headers():
    raw_key = b"\x01\x23\x45\x67\x89\xab\xcd\xef" * 4
    whsec_secret = "whsec_" + base64.b64encode(raw_key).decode("ascii")
    body = b'{"event":"ultranews.watchlist.alert"}'
    ts = 1_767_040_100

    headers = sign_webhook_payload(body, whsec_secret, timestamp=ts)
    assert headers[STD_WEBHOOK_ID_HEADER].startswith("msg_")

    # Standard Webhooks library compatibility: signed with decoded raw_key bytes
    msg_id = headers[STD_WEBHOOK_ID_HEADER]
    expected_b64 = base64.b64encode(
        hmac.new(raw_key, f"{msg_id}.{ts}.".encode() + body, hashlib.sha256).digest()
    ).decode("ascii")
    assert headers[STD_WEBHOOK_SIGNATURE_HEADER] == f"v1,{expected_b64}"

    # Lowercase HTTP/2 / ASGI headers must verify identically
    lowered = {k.lower(): v for k, v in headers.items()}
    assert verify_webhook_signature(body, lowered, whsec_secret, now=ts) is True

    # Verifying subset with only Standard Webhooks headers OR only X-UltraNews headers
    std_only = {
        "webhook-id": headers[STD_WEBHOOK_ID_HEADER],
        "webhook-timestamp": headers[STD_WEBHOOK_TIMESTAMP_HEADER],
        "webhook-signature": f"v1,rotatedOldKeySig== {headers[STD_WEBHOOK_SIGNATURE_HEADER]}",
    }
    assert verify_webhook_signature(body, std_only, whsec_secret, now=ts + 10) is True

    un_only = {
        "x-ultranews-signature": headers[ULTRANEWS_SIGNATURE_HEADER],
        "x-ultranews-timestamp": headers[ULTRANEWS_TIMESTAMP_HEADER],
    }
    assert verify_webhook_signature(body, un_only, whsec_secret, now=ts + 10) is True


def test_verify_webhook_signature_uses_constant_time_compare_digest(monkeypatch):
    calls: list[tuple[bytes | str, bytes | str]] = []
    real_compare = hmac.compare_digest

    def spy_compare(a, b):
        calls.append((a, b))
        return real_compare(a, b)

    monkeypatch.setattr(hmac, "compare_digest", spy_compare)

    body = b'{"ok":true}'
    secret = "constant-time-secret"
    ts = 1_767_040_200
    headers = sign_webhook_payload(body, secret, timestamp=ts)

    assert verify_webhook_signature(body, headers, secret, now=ts) is True
    assert len(calls) >= 2  # Both Standard Webhooks signature and X-UltraNews-Signature


def test_verify_webhook_signature_rejects_tampered_body_and_bad_signatures():
    body = b'{"event":"ultranews.watchlist.alert","independent_count":3}'
    secret = "integrity-secret-key"
    ts = 1_767_040_300
    headers = sign_webhook_payload(body, secret, timestamp=ts)

    # 1. Tampered payload body
    tampered_body = b'{"event":"ultranews.watchlist.alert","independent_count":9}'
    assert verify_webhook_signature(tampered_body, headers, secret, now=ts) is False

    # 2. Wrong secret
    assert verify_webhook_signature(body, headers, "wrong-secret", now=ts) is False
    assert verify_webhook_signature(body, headers, "", now=ts) is False

    # 3. Tampered X-UltraNews-Signature even when Standard Webhooks sig is intact
    bad_un = {**headers, ULTRANEWS_SIGNATURE_HEADER: "sha256=" + ("0" * 64)}
    assert verify_webhook_signature(body, bad_un, secret, now=ts) is False

    # 4. Tampered Standard Webhooks sig even when X-UltraNews-Signature is intact
    bad_std = {**headers, STD_WEBHOOK_SIGNATURE_HEADER: "v1,AAAA"}
    assert verify_webhook_signature(body, bad_std, secret, now=ts) is False

    # 5. Missing webhook-id when webhook-signature is present
    missing_id = {k: v for k, v in headers.items() if k != STD_WEBHOOK_ID_HEADER}
    assert verify_webhook_signature(body, missing_id, secret, now=ts) is False

    # 6. Invalid webhook_id delimiter injection attempt on sign
    with pytest.raises(ValueError, match="Invalid webhook_id"):
        sign_webhook_payload(body, secret, webhook_id="msg.injected.dot", timestamp=ts)


def test_verify_webhook_signature_enforces_replay_window_and_timestamp_integrity():
    body = b'{"event":"ultranews.watchlist.alert"}'
    secret = "replay-guard-secret"
    ts = 1_767_040_500
    headers = sign_webhook_payload(body, secret, timestamp=ts)

    # Inside 300s window (boundary inclusive)
    assert verify_webhook_signature(body, headers, secret, max_age_seconds=300, now=ts + 300) is True
    assert verify_webhook_signature(body, headers, secret, max_age_seconds=300, now=ts - 300) is True

    # Expired replay (>300s old)
    assert verify_webhook_signature(body, headers, secret, max_age_seconds=300, now=ts + 301) is False

    # Far-future pre-play (>300s ahead)
    assert verify_webhook_signature(body, headers, secret, max_age_seconds=300, now=ts - 301) is False

    # Split-header timestamp smuggling attempt
    mismatched_ts = {**headers, ULTRANEWS_TIMESTAMP_HEADER: str(ts + 5)}
    assert verify_webhook_signature(body, mismatched_ts, secret, max_age_seconds=300, now=ts) is False

    # Timestamp rewrite attack on X-UltraNews-only headers
    rewritten_ts = {
        ULTRANEWS_SIGNATURE_HEADER: headers[ULTRANEWS_SIGNATURE_HEADER],
        ULTRANEWS_TIMESTAMP_HEADER: str(ts + 1000),
    }
    assert (
        verify_webhook_signature(body, rewritten_ts, secret, max_age_seconds=300, now=ts + 1000)
        is False
    )


# ==========================================================================
# 2. Outbound SSRF Guard (Scheme, Hostname, IP Ranges & DNS Resolution)
# ==========================================================================


@pytest.mark.parametrize(
    "unsafe_url",
    [
        "",
        "http://hooks.example.com/webhook",  # Plain HTTP blocked unless explicitly opted in
        "ftp://hooks.example.com/webhook",
        "file:///etc/passwd",
        "gopher://127.0.0.1:70/_",
        "https://user:secret@hooks.example.com/webhook",
        "https://localhost/webhook",
        "https://sub.localhost/webhook",
        "https://internal-service.local/webhook",
        "https://metadata.google.internal/computeMetadata/v1/",
        "https://redis:6379/hook",
        "https://127.0.0.1/hook",
        "https://127.0.1.25:8443/hook",
        "https://[::1]/hook",
        "https://[::ffff:127.0.0.1]/hook",
        "https://0177.0.0.1/hook",  # Octal loopback obfuscation
        "https://0x7f.0.0.1/hook",  # Hex loopback obfuscation
        "https://10.0.0.8/hook",  # RFC1918 10/8
        "https://172.16.4.12/hook",  # RFC1918 172.16/12
        "https://172.31.255.10/hook",  # RFC1918 172.16/12 upper range
        "https://192.168.1.100/hook",  # RFC1918 192.168/16
        "https://[fd12:3456:789a::1]/hook",  # IPv6 ULA private
        "https://100.64.10.5/hook",  # Carrier-grade NAT 100.64/10
        "https://169.254.169.254/latest/meta-data/",  # Cloud metadata
        "https://[::ffff:169.254.169.254]/latest/meta-data/",  # IPv4-mapped cloud metadata
        "https://[fd00:ec2::254]/latest/meta-data/",  # AWS IPv6 metadata
        "https://169.254.10.20/hook",  # Link-local IPv4
        "https://[fe80::1]/hook",  # Link-local IPv6
        "https://224.0.0.1/hook",  # Multicast IPv4
        "https://239.255.255.250/hook",  # SSDP multicast
        "https://[ff02::1]/hook",  # Multicast IPv6
        "https://0.0.0.0/hook",  # Unspecified
    ],
)
def test_ssrf_guard_blocks_non_https_and_non_public_targets(unsafe_url):
    ok, reason = is_safe_webhook_url(unsafe_url, resolve_dns=False)
    assert ok is False, f"Expected {unsafe_url!r} to be blocked"
    assert reason
    with pytest.raises(WebhookSSRFError):
        validate_webhook_url(unsafe_url, resolve_dns=False)


def test_ssrf_guard_allows_public_https_and_explicit_dev_http(monkeypatch):
    # Public IP literal over HTTPS is permitted
    assert validate_webhook_url("https://93.184.216.34/webhook", resolve_dns=False) == (
        "https://93.184.216.34/webhook"
    )

    # HTTP is blocked by default, but permitted when explicitly enabled for local/dev testing
    assert is_safe_webhook_url("http://93.184.216.34/dev-hook", resolve_dns=False)[0] is False
    assert (
        is_safe_webhook_url(
            "http://93.184.216.34/dev-hook",
            allow_insecure_http=True,
            resolve_dns=False,
        )[0]
        is True
    )
    with override_settings(ALERT_ALLOW_INSECURE_HTTP=True):
        assert is_safe_webhook_url("http://93.184.216.34/dev-hook", resolve_dns=False)[0] is True

    # Even when HTTP is explicitly allowed for tests, private/loopback IPs remain strictly blocked!
    assert (
        is_safe_webhook_url(
            "http://127.0.0.1:9000/dev-hook",
            allow_insecure_http=True,
            resolve_dns=False,
        )[0]
        is False
    )


def test_ssrf_guard_dns_resolution_blocks_rebinding_to_private_or_metadata_ips(monkeypatch):
    # Simulate a public-looking hostname whose DNS record resolves to cloud metadata
    # alongside a public IP (round-robin DNS rebinding attack).
    def fake_getaddrinfo_rebinding(host, port, proto=0):
        return [
            (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("93.184.216.34", port)),
            (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("169.254.169.254", port)),
        ]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo_rebinding)
    ok, reason = is_safe_webhook_url("https://rebind.attacker.example/hook", resolve_dns=True)
    assert ok is False
    assert "cloud_metadata_ip" in reason
    with pytest.raises(WebhookSSRFError):
        validate_webhook_url("https://rebind.attacker.example/hook", resolve_dns=True)

    # Host resolving strictly to public global IPs passes DNS verification
    def fake_getaddrinfo_public(host, port, proto=0):
        return [
            (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("93.184.216.34", port)),
        ]

    monkeypatch.setattr(socket, "getaddrinfo", fake_getaddrinfo_public)
    assert validate_webhook_url("https://hooks.customer.example/ingest", resolve_dns=True) == (
        "https://hooks.customer.example/ingest"
    )


# ==========================================================================
# 3. Release It! Timeouts, Retries with Jitter, Signing & Secret Redaction
# ==========================================================================


def test_secret_precedence_and_repr_redaction(monkeypatch):
    monkeypatch.setenv("ALERT_WEBHOOK_SECRET", "env-fallback-secret")
    raw_rules = json.dumps([
        {"name": "Rule With Override", "query": "G20", "webhook_secret": "per-rule-secret"},
        {"name": "Rule Using Fallback", "query": "G20"},
    ])
    rule_override, rule_fallback = load_rules(rules_json=raw_rules)

    assert "per-rule-secret" not in repr(rule_override)
    channels = AlertChannels(
        telegram_bot_token="999999:SUPER_SECRET_TG_BOT_TOKEN",
        telegram_chat_id="1234",
        generic_webhook_url="https://hooks.example.test/ultranews",
    )
    assert "SUPER_SECRET_TG_BOT_TOKEN" not in repr(channels)

    with override_settings(ALERT_WEBHOOK_SECRET="settings-default-secret"):
        assert resolve_webhook_secret(rule_override, channels) == "per-rule-secret"
        assert resolve_webhook_secret(rule_fallback, channels) == "settings-default-secret"

    with override_settings(ALERT_WEBHOOK_SECRET=""):
        assert resolve_webhook_secret(rule_fallback, channels) == "env-fallback-secret"


@pytest.mark.django_db
def test_dispatch_signs_exact_wire_bytes_and_preserves_backward_compatibility(corroborated_story):
    rule_signed = WatchRule(
        name="G20 Signed Watch",
        topic="economy",
        min_sources=2,
        webhook_secret="whsec_" + base64.b64encode(b"0123456789abcdef0123456789abcdef").decode(),
    )
    channels = AlertChannels(generic_webhook_url="https://hooks.partner.test/ultranews")

    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.return_value = httpx.Response(
        200,
        request=httpx.Request("POST", channels.generic_webhook_url),
    )

    result = dispatch_all_alerts([rule_signed], channels, http_client=mock_client)
    assert result["sent"] == 1
    assert result["errors"] == []

    assert mock_client.post.call_count == 1
    _, kwargs = mock_client.post.call_args
    sent_bytes = kwargs["content"]
    sent_headers = kwargs["headers"]
    sent_timeout = kwargs["timeout"]

    # Strict connect + read timeouts enforced
    assert isinstance(sent_timeout, httpx.Timeout)
    assert sent_timeout.connect == 3.0
    assert sent_timeout.read == 7.0
    assert WEBHOOK_TIMEOUT.connect == WEBHOOK_CONNECT_TIMEOUT_SECONDS
    assert WEBHOOK_TIMEOUT.read == WEBHOOK_READ_TIMEOUT_SECONDS

    # Signed wire bytes verify cleanly under Standard Webhooks + X-UltraNews-Signature
    assert verify_webhook_signature(sent_bytes, sent_headers, rule_signed.webhook_secret) is True
    assert sent_headers[ULTRANEWS_EVENT_HEADER] == "story.alert"

    # 100% backward-compatible JSON payload contract
    parsed = json.loads(sent_bytes.decode("utf-8"))
    assert parsed["event"] == "ultranews.watchlist.alert"
    assert parsed["rule"] == "G20 Signed Watch"
    assert parsed["story"]["slug"] == corroborated_story.slug
    assert parsed["story"]["independent_count"] == 3
    assert parsed["story"]["original_reporting_count"] == 3

    # Unsigned rule omits HMAC headers while keeping X-UltraNews-Event
    AlertDelivery.objects.all().delete()
    mock_client.reset_mock()
    rule_unsigned = WatchRule(name="G20 Unsigned Watch", topic="economy", min_sources=2)
    with override_settings(ALERT_WEBHOOK_SECRET=""):
        res_unsigned = dispatch_all_alerts([rule_unsigned], channels, http_client=mock_client)
    assert res_unsigned["sent"] == 1
    unsigned_headers = mock_client.post.call_args.kwargs["headers"]
    assert STD_WEBHOOK_SIGNATURE_HEADER not in unsigned_headers
    assert ULTRANEWS_SIGNATURE_HEADER not in unsigned_headers
    assert unsigned_headers[ULTRANEWS_EVENT_HEADER] == "story.alert"


@pytest.mark.django_db
def test_transient_5xx_and_timeout_retry_with_jitter_and_stable_webhook_id(corroborated_story):
    rule = WatchRule(
        name="Resilient G20 Rule",
        topic="economy",
        min_sources=2,
        webhook_secret="retry-idempotency-secret",
    )
    url = "https://hooks.partner.test/ingest"
    channels = AlertChannels(generic_webhook_url=url)
    req = httpx.Request("POST", url)

    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.side_effect = [
        httpx.ReadTimeout("upstream read timed out", request=req),
        httpx.Response(503, request=req),
        httpx.Response(200, request=req),
    ]

    recorded_sleeps: list[float] = []
    res = dispatch_all_alerts(
        [rule],
        channels,
        http_client=mock_client,
        max_retries=2,
        sleep_fn=recorded_sleeps.append,
    )

    assert res["sent"] == 1
    assert res["errors"] == []
    assert mock_client.post.call_count == 3
    assert len(recorded_sleeps) == 2
    assert all(delay > 0.0 for delay in recorded_sleeps)

    # All 3 attempts carry the exact same `webhook-id` so receivers can deduplicate retries
    attempt_ids = [
        call.kwargs["headers"][STD_WEBHOOK_ID_HEADER]
        for call in mock_client.post.call_args_list
    ]
    assert len(set(attempt_ids)) == 1
    assert AlertDelivery.objects.filter(rule_name=rule.name, channel="webhook").count() == 1


@pytest.mark.django_db
def test_exhausted_5xx_retries_fail_without_recording_delivery(corroborated_story):
    rule = WatchRule(name="Exhausted 503 Rule", topic="economy", min_sources=2)
    url = "https://hooks.partner.test/outage"
    channels = AlertChannels(generic_webhook_url=url)
    req = httpx.Request("POST", url)

    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.return_value = httpx.Response(502, request=req)
    recorded_sleeps: list[float] = []

    res = dispatch_all_alerts(
        [rule],
        channels,
        http_client=mock_client,
        max_retries=2,
        sleep_fn=recorded_sleeps.append,
    )

    assert res["sent"] == 0
    assert len(res["errors"]) == 1
    assert mock_client.post.call_count == 3
    assert len(recorded_sleeps) == 2
    assert AlertDelivery.objects.filter(rule_name=rule.name).count() == 0


@pytest.mark.django_db
@pytest.mark.parametrize("client_error_status", [400, 401, 403, 404, 422, 429])
def test_4xx_client_errors_never_retry(corroborated_story, client_error_status):
    rule = WatchRule(name=f"NoRetry-{client_error_status}", topic="economy", min_sources=2)
    url = "https://hooks.partner.test/reject"
    channels = AlertChannels(generic_webhook_url=url)
    req = httpx.Request("POST", url)

    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.return_value = httpx.Response(client_error_status, request=req)
    recorded_sleeps: list[float] = []

    res = dispatch_all_alerts(
        [rule],
        channels,
        http_client=mock_client,
        max_retries=2,
        sleep_fn=recorded_sleeps.append,
    )

    assert res["sent"] == 0
    assert len(res["errors"]) == 1
    assert mock_client.post.call_count == 1
    assert recorded_sleeps == []
    assert AlertDelivery.objects.filter(rule_name=rule.name).count() == 0


@pytest.mark.django_db
def test_ssrf_blocked_channel_isolated_and_secrets_never_logged(corroborated_story, caplog):
    hmac_secret = "whsec_TOP_SECRET_HMAC_KEY_NEVER_LOG_ME"
    tg_token = "888777666:AAH_SUPER_SECRET_TELEGRAM_TOKEN"
    slack_secret_path = "T000AAA/B111BBB/SLACK_SECRET_WEBHOOK_TOKEN"

    rule = WatchRule(
        name="Bulkhead & Redaction Watch",
        topic="economy",
        min_sources=2,
        webhook_secret=hmac_secret,
    )
    channels = AlertChannels(
        telegram_bot_token=tg_token,
        telegram_chat_id="42",
        slack_webhook_url=f"https://hooks.slack.test/services/{slack_secret_path}",
        # Malicious SSRF target on generic webhook channel
        generic_webhook_url="https://169.254.169.254/latest/meta-data/iam/security-credentials/",
    )

    tg_url = f"https://api.telegram.org/bot{tg_token}/sendMessage"
    slack_url = channels.slack_webhook_url

    def side_effect(url, **kwargs):
        if "telegram.org" in url:
            # Simulate httpx error containing full bot token URL + webhook secret text
            req = httpx.Request("POST", tg_url)
            resp = httpx.Response(401, request=req)
            raise httpx.HTTPStatusError(
                f"401 Unauthorized for url '{tg_url}' (hint={hmac_secret})",
                request=req,
                response=resp,
            )
        if "slack.test" in url:
            return httpx.Response(200, request=httpx.Request("POST", slack_url))
        raise AssertionError(f"SSRF guard should have blocked call to {url!r}")

    mock_client = MagicMock(spec=httpx.Client)
    mock_client.post.side_effect = side_effect

    with caplog.at_level(logging.WARNING, logger="core.alerts"):
        res = dispatch_all_alerts(
            [rule],
            channels,
            http_client=mock_client,
            sleep_fn=lambda _: None,
        )

    # Slack succeeded despite Telegram 401 and generic webhook SSRF block
    assert res["sent"] == 1
    assert len(res["errors"]) == 2
    assert AlertDelivery.objects.filter(channel="slack").count() == 1
    assert AlertDelivery.objects.filter(channel="webhook").count() == 0

    # Verify ZERO secret leakage across summary errors, log messages, and structured log extras
    combined_output = "\n".join(res["errors"]) + "\n" + caplog.text
    for record in caplog.records:
        combined_output += "\n" + json.dumps(
            {
                k: str(v)
                for k, v in record.__dict__.items()
                if k not in ("args", "exc_info", "exc_text")
            }
        )

    assert hmac_secret not in combined_output
    assert "TOP_SECRET_HMAC_KEY_NEVER_LOG_ME" not in combined_output
    assert tg_token not in combined_output
    assert "AAH_SUPER_SECRET_TELEGRAM_TOKEN" not in combined_output
    assert slack_secret_path not in combined_output
    assert "SLACK_SECRET_WEBHOOK_TOKEN" not in combined_output
