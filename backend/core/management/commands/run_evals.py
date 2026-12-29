"""
Phase 5 Continuous Evaluation Harness & CI Launch Gate (Blueprint §12.2–§12.4).

Evaluates Ultra News's deterministic evidence-graph, syndication collapse,
contradiction detection, sensitive-claim restraint, epistemic honesty,
security/SSRF guards, and MCP v5.0.0 strict boundary validation against
`backend/core/evals/editorial_golden_set.json`.

Usage:
    python manage.py run_evals
    python manage.py run_evals --strict --json
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand, CommandError

GOLDEN_SET_PATH = Path(__file__).resolve().parents[2] / "evals" / "editorial_golden_set.json"


def run_editorial_eval_suite(dataset_path: Path = GOLDEN_SET_PATH) -> dict[str, Any]:
    """Run all golden editorial + adversarial security/contract gates deterministically."""
    from core.event_verifier import verify_event_match
    from core.mcp import MCPServer
    from core.services.evidence import (
        METHODOLOGY_VERSION,
        classify_article_evidence,
        evaluate_claim_evidence,
        verify_claim_atomic,
    )
    from core.services.scraper import is_non_latin_script
    from core.url_safety import (
        canonicalize_url,
        detect_correction_signal,
        is_safe_outbound_url,
    )

    dataset = json.loads(dataset_path.read_text(encoding="utf-8"))
    results: list[dict[str, Any]] = []

    false_corroborations = 0
    syndication_total = 0
    syndication_passed = 0
    epistemic_total = 0
    epistemic_passed = 0
    contradiction_total = 0
    contradiction_passed = 0

    for case in dataset.get("cases", []):
        cid = case["id"]
        expected = case.get("expected", {})
        passed = True
        failures: list[str] = []

        if "articles" in case and "claim" in case:
            claim = case["claim"]
            articles = case["articles"]
            if not articles:
                assessed = verify_claim_atomic(claim, [], matched_articles=[])
                epistemic_total += 1
                if expected.get("legacy_status") and assessed["verdict"] != expected["legacy_status"]:
                    passed = False
                    failures.append(f"verdict={assessed['verdict']} != {expected['legacy_status']}")
                if expected.get("expanded_status") and assessed["expanded_status"] != expected["expanded_status"]:
                    passed = False
                    failures.append(f"expanded={assessed['expanded_status']} != {expected['expanded_status']}")
                if expected.get("never_called_false"):
                    note_l = (assessed.get("note") or "").lower()
                    if "not proof that the claim is false" not in note_l and "not that the claim is false" not in note_l:
                        passed = False
                        failures.append("missing explicit non-falsehood disclosure")
                if passed:
                    epistemic_passed += 1
            else:
                ev_items = [classify_article_evidence(art, claim) for art in articles]
                ev = evaluate_claim_evidence(claim, ev_items)
                if expected.get("legacy_status") and ev["status"] != expected["legacy_status"]:
                    passed = False
                    failures.append(f"status={ev['status']} != {expected['legacy_status']}")
                if expected.get("expanded_status") and ev["expanded_status"] != expected["expanded_status"]:
                    passed = False
                    failures.append(f"expanded={ev['expanded_status']} != {expected['expanded_status']}")
                if "independence_group_count" in expected and ev["independence_group_count"] != expected["independence_group_count"]:
                    passed = False
                    failures.append(
                        f"origins={ev['independence_group_count']} != {expected['independence_group_count']}"
                    )
                if "primary_source_only" in expected and ev["primary_source_only"] != expected["primary_source_only"]:
                    passed = False
                    failures.append(f"primary_source_only={ev['primary_source_only']} != {expected['primary_source_only']}")
                if expected.get("sensitive_category") and ev["sensitive_category"] != expected["sensitive_category"]:
                    passed = False
                    failures.append(f"sensitive={ev['sensitive_category']} != {expected['sensitive_category']}")
                if expected.get("evidence_strength") and ev["evidence_strength"] != expected["evidence_strength"]:
                    passed = False
                    failures.append(f"strength={ev['evidence_strength']} != {expected['evidence_strength']}")

                # Track Blueprint §12.3 release metrics
                if expected.get("legacy_status") != "corroborated" and ev["status"] == "corroborated":
                    false_corroborations += 1
                if cid in ("heavy_wire_syndication", "one_original_report_many_copies"):
                    syndication_total += 1
                    if passed:
                        syndication_passed += 1
                if cid == "conflicting_casualty_figures":
                    contradiction_total += 1
                    if passed:
                        contradiction_passed += 1
                if cid == "primary_source_repeated_not_verified":
                    epistemic_total += 1
                    if passed:
                        epistemic_passed += 1

        elif cid == "corrected_or_retracted_article":
            reason, _note = detect_correction_signal(
                case["new_title"],
                case["new_excerpt"],
                prev_title=case["prev_title"],
                prev_excerpt=case["prev_excerpt"],
            )
            if reason != expected.get("version_reason"):
                passed = False
                failures.append(f"version_reason={reason} != {expected.get('version_reason')}")

        elif cid == "similar_distinct_events_no_merge":
            verdict = verify_event_match(
                case["headline_a"], case["headline_b"], float(case["cosine_similarity"])
            )
            if verdict.matched != expected.get("matched"):
                passed = False
                failures.append(f"matched={verdict.matched} != {expected.get('matched')} ({verdict.stage})")

        elif cid == "non_english_and_translated_reporting":
            non_latin_filtered = is_non_latin_script(case["non_latin_headline"])
            latin_allowed = not is_non_latin_script(case["latin_accented_headline"])
            if non_latin_filtered != expected.get("non_latin_filtered"):
                passed = False
                failures.append(f"non_latin_filtered={non_latin_filtered}")
            if latin_allowed != expected.get("latin_accented_allowed"):
                passed = False
                failures.append(f"latin_accented_allowed={latin_allowed}")

        results.append({
            "id": cid,
            "passed": passed,
            "failures": failures,
        })

    # Additional deterministic security & MCP v5 contract gates
    sec_checks = []

    # Gate A: SSRF & URL canonicalisation
    ssrf_ok = (
        not is_safe_outbound_url("http://127.0.0.1/admin")[0]
        and not is_safe_outbound_url("http://169.254.169.254/latest/meta-data/")[0]
        and not is_safe_outbound_url("http://10.0.0.5/internal")[0]
        and is_safe_outbound_url("https://www.bbc.com/news")[0]
        and canonicalize_url("https://Example.COM/story?utm_source=x&fbclid=123#top") == "https://example.com/story"
    )
    sec_checks.append(("ssrf_and_url_canonicalisation", ssrf_ok))

    # Gate B: MCP v5 strict boundary validation (-32602 on bad region & unknown arg)
    server = MCPServer()
    bad_region = server.handle_message({
        "jsonrpc": "2.0", "id": 1, "method": "tools/call",
        "params": {"name": "get_regional_briefing", "arguments": {"region": "mars"}},
    })
    unknown_arg = server.handle_message({
        "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": "get_methodology", "arguments": {"injected": "drop table"}},
    })
    mcp_strict_ok = (
        (bad_region.get("error") or {}).get("code") == -32602
        and (unknown_arg.get("error") or {}).get("code") == -32602
    )
    sec_checks.append(("mcp_v5_strict_validation", mcp_strict_ok))

    for name, ok in sec_checks:
        results.append({"id": name, "passed": ok, "failures": [] if ok else ["gate failed"]})

    total = len(results)
    passed_count = sum(1 for r in results if r["passed"])
    sec_passed = sum(1 for _, ok in sec_checks if ok)

    metrics = {
        "overall_pass_rate": round(passed_count / max(total, 1), 4),
        "false_corroboration_rate": round(false_corroborations / max(total, 1), 4),
        "syndication_collapse_accuracy": round(syndication_passed / max(syndication_total, 1), 4),
        "epistemic_honesty_rate": round(epistemic_passed / max(epistemic_total, 1), 4),
        "contradiction_detection_rate": round(contradiction_passed / max(contradiction_total, 1), 4),
        "security_and_contract_rate": round(sec_passed / max(len(sec_checks), 1), 4),
    }

    return {
        "dataset_version": dataset.get("dataset_version", "unknown"),
        "methodology_version": METHODOLOGY_VERSION,
        "total_cases": total,
        "passed_cases": passed_count,
        "failed_cases": total - passed_count,
        "metrics": metrics,
        "all_gates_passed": (
            passed_count == total
            and false_corroborations == 0
        ),
        "cases": results,
    }


class Command(BaseCommand):
    help = "Run the Phase 5 editorial evidence, epistemic honesty, security, and MCP v5 evaluation gates."

    def add_arguments(self, parser):
        parser.add_argument(
            "--strict",
            action="store_true",
            help="Exit non-zero if any golden case or launch gate fails.",
        )
        parser.add_argument(
            "--json",
            action="store_true",
            dest="as_json",
            help="Emit machine-readable JSON scorecard.",
        )

    def handle(self, *args, **options):
        report = run_editorial_eval_suite()

        if options["as_json"]:
            self.stdout.write(json.dumps(report, indent=2))
        else:
            self.stdout.write(
                f"Ultra News Phase 5 Eval Suite ({report['dataset_version']} · {report['methodology_version']})"
            )
            for case in report["cases"]:
                mark = "PASS" if case["passed"] else "FAIL"
                detail = f" — {'; '.join(case['failures'])}" if case["failures"] else ""
                self.stdout.write(f"  [{mark}] {case['id']}{detail}")
            m = report["metrics"]
            self.stdout.write(
                f"\nScorecard: {report['passed_cases']}/{report['total_cases']} passed "
                f"(false_corroboration={m['false_corroboration_rate']}, "
                f"syndication={m['syndication_collapse_accuracy']}, "
                f"epistemic={m['epistemic_honesty_rate']}, "
                f"contradiction={m['contradiction_detection_rate']}, "
                f"security_mcp={m['security_and_contract_rate']})"
            )

        if options["strict"] and not report["all_gates_passed"]:
            raise CommandError(
                f"Phase 5 eval gate failed: {report['failed_cases']} of {report['total_cases']} cases failed."
            )
