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

import html
import json
import logging
import os
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

import httpx
from django.conf import settings
from django.contrib.postgres.search import SearchQuery
from django.db.models import Q
from django.utils import timezone

logger = logging.getLogger(__name__)

WEBHOOK_TIMEOUT_SECONDS = 10.0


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
        )


@dataclass(frozen=True)
class AlertChannels:
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    slack_webhook_url: str = ""
    discord_webhook_url: str = ""
    generic_webhook_url: str = ""

    @classmethod
    def from_env(cls) -> AlertChannels:
        return cls(
            telegram_bot_token=os.environ.get("TELEGRAM_BOT_TOKEN", "").strip(),
            telegram_chat_id=os.environ.get("TELEGRAM_CHAT_ID", "").strip(),
            slack_webhook_url=os.environ.get("SLACK_WEBHOOK_URL", "").strip(),
            discord_webhook_url=os.environ.get("DISCORD_WEBHOOK_URL", "").strip(),
            generic_webhook_url=os.environ.get("ALERT_WEBHOOK_URL", "").strip(),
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


def _post_json(client: httpx.Client, url: str, payload: dict[str, Any]) -> None:
    response = client.post(url, json=payload, timeout=WEBHOOK_TIMEOUT_SECONDS)
    response.raise_for_status()


def send_to_channel(
    client: httpx.Client,
    channel: str,
    channels: AlertChannels,
    rule: WatchRule,
    story,
) -> dict[str, Any]:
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
    else:
        raise ValueError(f"Unsupported alert channel: {channel}")

    _post_json(client, url, payload)
    return payload


def dispatch_all_alerts(
    rules: list[WatchRule],
    channels: AlertChannels,
    *,
    dry_run: bool = False,
    http_client: httpx.Client | None = None,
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
    client = httpx.Client(timeout=WEBHOOK_TIMEOUT_SECONDS) if own_client else http_client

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
                        assert client is not None
                        send_to_channel(client, channel, channels, rule, story)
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
                        msg = f"{rule.name}/{channel}/{story.slug}: {type(exc).__name__}: {str(exc)[:120]}"
                        logger.warning("Alert delivery failed: %s", msg)
                        summary["errors"].append(msg)
    finally:
        if own_client and client is not None:
            client.close()

    return summary
