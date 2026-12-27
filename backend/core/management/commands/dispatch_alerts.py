"""
Evaluate personal-intelligence watchlist rules and deliver corroborated alerts
to Telegram, Slack, Discord, or generic webhooks (n8n/Zapier/custom).

Examples:
    # Dry-run ad-hoc rule locally (no webhook secrets needed):
    python manage.py dispatch_alerts --name "Nigeria Macro" --query "CBN OR Nigeria" --min-sources 2 --original-only --dry-run

    # Run from a JSON rules file:
    python manage.py dispatch_alerts --rules-file watchlists.json

    # Run from env (WATCHLIST_RULES + TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID or SLACK_WEBHOOK_URL):
    python manage.py dispatch_alerts
"""
import json

from django.core.management.base import BaseCommand

from core.alerts import AlertChannels, WatchRule, dispatch_all_alerts, load_rules


class Command(BaseCommand):
    help = "Dispatch corroborated personal-intelligence watchlist alerts (Telegram, Slack, Discord, webhook)."

    def add_arguments(self, parser):
        parser.add_argument(
            "--rules-file",
            default=None,
            help="Path to JSON file containing a list of watchlist rule objects.",
        )
        parser.add_argument("--name", default="", help="Ad-hoc rule name (when not using env/file).")
        parser.add_argument("--query", default="", help="Ad-hoc keyword/entity query (e.g. 'CBN OR Nigeria').")
        parser.add_argument("--topic", default="", help="Optional topic slug filter.")
        parser.add_argument("--min-sources", type=int, default=2, help="Minimum independent outlets (default 2).")
        parser.add_argument(
            "--original-only",
            action="store_true",
            help="Require original_reporting_count >= min_sources (exclude wire reprints).",
        )
        parser.add_argument(
            "--lookback-hours",
            type=int,
            default=24,
            help="Lookback window in hours for ad-hoc rule (default 24).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Print matching alerts without sending webhooks or writing AlertDelivery rows.",
        )
        parser.add_argument("--json", action="store_true", dest="as_json", help="Emit machine-readable JSON summary.")

    def handle(self, *args, **options):
        rules: list[WatchRule] = []
        if options["rules_file"]:
            rules = load_rules(rules_file=options["rules_file"])
        elif options["name"] or options["query"] or options["topic"]:
            rules = [
                WatchRule(
                    name=options["name"] or options["query"] or f"#{options['topic']}",
                    query=options["query"],
                    topic=options["topic"].strip().lower(),
                    min_sources=options["min_sources"],
                    original_only=options["original_only"],
                    lookback_hours=options["lookback_hours"],
                )
            ]
        else:
            rules = load_rules()

        channels = AlertChannels.from_env()
        if not rules:
            if options["as_json"]:
                self.stdout.write(json.dumps({"status": "skipped", "reason": "no_rules_configured"}))
            else:
                self.stdout.write("No watchlist rules configured (set WATCHLIST_RULES or pass --rules-file / --query).")
            return

        if not options["dry_run"] and not channels.active_names():
            if options["as_json"]:
                self.stdout.write(json.dumps({"status": "skipped", "reason": "no_channels_configured"}))
            else:
                self.stdout.write(
                    "No alert channels configured (set TELEGRAM_BOT_TOKEN+TELEGRAM_CHAT_ID, "
                    "SLACK_WEBHOOK_URL, DISCORD_WEBHOOK_URL, or ALERT_WEBHOOK_URL; or use --dry-run)."
                )
            return

        result = dispatch_all_alerts(rules, channels, dry_run=options["dry_run"])

        if options["as_json"]:
            self.stdout.write(json.dumps(result, indent=2))
            return

        mode = "DRY-RUN" if options["dry_run"] else "SENT"
        for item in result["previews"]:
            self.stdout.write(
                f"  [{item['rule']}] {item['title']} — {item['corroboration']} ({item['url']})"
            )
        for err in result["errors"]:
            self.stderr.write(self.style.WARNING(f"  ERROR: {err}"))

        self.stdout.write(self.style.SUCCESS(
            f"Alerts {mode}: {result['sent']} delivered, {result['skipped_duplicate']} already sent, "
            f"{len(result['errors'])} errors across {result['rules_evaluated']} rule(s) "
            f"({', '.join(result['channels']) or 'none'})"
        ))
