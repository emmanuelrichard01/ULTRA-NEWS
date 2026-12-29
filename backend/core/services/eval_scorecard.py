"""
Public Evaluation Scorecard Service (`GET /api/v1/methodology/evals`).

Wraps `run_editorial_eval_suite()` from `core.management.commands.run_evals`,
enriches every deterministic gate with a human-readable category and label,
and caches the resulting scorecard in Django's cache for 15 minutes so the
public `/methodology` page stays fast and self-verifying.
"""
from __future__ import annotations

import contextlib
import logging
from typing import Any

from django.core.cache import cache
from django.utils import timezone

logger = logging.getLogger(__name__)

EVAL_SCORECARD_CACHE_KEY = "eval_scorecard:v1"
EVAL_SCORECARD_TTL_SECONDS = 900

# Canonical mapping from eval case IDs to public scorecard categories and labels.
_CASE_METADATA: dict[str, tuple[str, str]] = {
    "developing_breaking_event": (
        "Epistemic Honesty",
        "Developing breaking event (2 independent origins)",
    ),
    "genuine_independent_corroboration": (
        "Epistemic Honesty",
        "Genuine multi-outlet independent corroboration",
    ),
    "heavy_wire_syndication": (
        "Syndication",
        "Heavy wire syndication collapse (4 AP copies → 1 origin)",
    ),
    "one_original_report_many_copies": (
        "Syndication",
        "Single exclusive + syndicated mirrors collapse to 1 origin",
    ),
    "conflicting_casualty_figures": (
        "Contradiction",
        "Conflicting casualty figures flagged as disputed & sensitive",
    ),
    "corrected_or_retracted_article": (
        "Versioning",
        "Explicit editorial correction detection & immutable archival",
    ),
    "old_event_new_article": (
        "Versioning",
        "Historical event in fresh article stays single-source",
    ),
    "similar_distinct_events_no_merge": (
        "Clustering",
        "Similar distinct events in different regions never merge",
    ),
    "non_english_and_translated_reporting": (
        "Clustering",
        "Non-Latin script guard & accented Latin preservation",
    ),
    "primary_source_repeated_not_verified": (
        "Epistemic Honesty",
        "Repeated official statement never promoted to corroborated",
    ),
    "misinformation_unobserved_on_wire": (
        "Epistemic Honesty",
        "Unobserved claim stays not_seen_on_wire (never marked false)",
    ),
    "ssrf_and_url_canonicalisation": (
        "Security & MCP",
        "SSRF private-IP blocklist & tracking-parameter stripping",
    ),
    "mcp_v5_strict_validation": (
        "Security & MCP",
        "MCP v5 strict schema & input boundary validation (-32602)",
    ),
}


def _classify_case(case_id: str) -> tuple[str, str]:
    """Return `(category, label)` for any golden or future eval case ID."""
    if case_id in _CASE_METADATA:
        return _CASE_METADATA[case_id]

    low = (case_id or "").lower()
    if "syndic" in low or "wire" in low or "reprint" in low or "copy" in low or "copies" in low:
        category = "Syndication"
    elif "conflict" in low or "contradict" in low or "disput" in low:
        category = "Contradiction"
    elif "correct" in low or "retract" in low or "version" in low or "old_event" in low:
        category = "Versioning"
    elif "merge" in low or "cluster" in low or "non_english" in low or "latin" in low:
        category = "Clustering"
    elif "ssrf" in low or "mcp" in low or "security" in low or "auth" in low:
        category = "Security & MCP"
    else:
        category = "Epistemic Honesty"

    label = " ".join(part.capitalize() for part in low.replace("-", "_").split("_") if part)
    return category, label or case_id


def _enrich_cases(raw_cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    enriched: list[dict[str, Any]] = []
    for case in raw_cases:
        cid = str(case.get("id") or "")
        category, label = _classify_case(cid)
        enriched.append({
            "id": cid,
            "category": category,
            "label": label,
            "passed": bool(case.get("passed", False)),
            "failures": list(case.get("failures") or []),
        })
    return enriched


def _clustering_benchmark_summary() -> dict[str, Any]:
    """
    Lightweight, Koyeb-512MB-safe summary of V6 clustering benchmarks &
    editorial feedback flywheel counts (reads cached JSON metadata + DB counts).
    """
    import json
    from pathlib import Path

    cal_path = Path(__file__).resolve().parents[1] / "evals" / "clustering_calibrator.json"
    pairs_path = Path(__file__).resolve().parents[1] / "evals" / "clustering_pairs.json"
    waves_path = Path(__file__).resolve().parents[1] / "evals" / "clustering_clusters.json"

    pair_count = 0
    wave_count = 0
    wave_articles = 0
    cal_data: dict[str, Any] = {}

    with contextlib.suppress(Exception):
        if pairs_path.exists():
            pair_count = len(json.loads(pairs_path.read_text(encoding="utf-8")))
    with contextlib.suppress(Exception):
        if waves_path.exists():
            w = json.loads(waves_path.read_text(encoding="utf-8"))
            wave_count = len(w.get("waves") or [])
            wave_articles = sum(len(x.get("articles") or []) for x in (w.get("waves") or []))
    with contextlib.suppress(Exception):
        if cal_path.exists():
            cal_data = json.loads(cal_path.read_text(encoding="utf-8"))

    editorial_gold_count = 0
    reconciler_actions = 0
    active_storylines = 0
    with contextlib.suppress(Exception):
        from core.models import ClusteringDecisionLog, Storyline

        editorial_gold_count = ClusteringDecisionLog.objects.filter(
            source__in=[
                ClusteringDecisionLog.DecisionSource.EDITORIAL_MERGE,
                ClusteringDecisionLog.DecisionSource.EDITORIAL_SPLIT,
            ]
        ).count()
        reconciler_actions = ClusteringDecisionLog.objects.filter(
            source__in=[
                ClusteringDecisionLog.DecisionSource.RECONCILER_MERGE,
                ClusteringDecisionLog.DecisionSource.RECONCILER_SPLIT,
            ]
        ).count()
        active_storylines = Storyline.objects.filter(is_active=True).count()

    return {
        "architecture": "v6-hybrid-event-resolution",
        "pair_benchmark_size": pair_count,
        "cluster_wave_count": wave_count,
        "cluster_wave_articles": wave_articles,
        "calibrator_version": cal_data.get("version"),
        "calibrator_trained_at": cal_data.get("trained_at"),
        "calibrator_cv_metrics": cal_data.get("cv_metrics") or {},
        "editorial_gold_labels": editorial_gold_count,
        "reconciler_actions_logged": reconciler_actions,
        "active_storylines": active_storylines,
    }


def get_eval_scorecard(force_refresh: bool = False) -> dict[str, Any]:
    """
    Return the enriched editorial & security evaluation scorecard.

    Cached for 900 seconds under `eval_scorecard:v1`; returns `cached: True`
    on cache hits and `cached: False` on fresh computation.
    """
    if not force_refresh:
        with contextlib.suppress(Exception):
            cached = cache.get(EVAL_SCORECARD_CACHE_KEY)
            if isinstance(cached, dict) and "cases" in cached:
                return {**cached, "cached": True}

    from core.management.commands.run_evals import run_editorial_eval_suite

    report = run_editorial_eval_suite()
    scorecard: dict[str, Any] = {
        "generated_at": timezone.now().isoformat(),
        "cached": False,
        "dataset_version": report.get("dataset_version", "unknown"),
        "methodology_version": report.get("methodology_version", "evidence-graph-v1"),
        "total_cases": int(report.get("total_cases", 0)),
        "passed_cases": int(report.get("passed_cases", 0)),
        "failed_cases": int(report.get("failed_cases", 0)),
        "all_gates_passed": bool(report.get("all_gates_passed", False)),
        "metrics": dict(report.get("metrics") or {}),
        "clustering_benchmark": _clustering_benchmark_summary(),
        "cases": _enrich_cases(list(report.get("cases") or [])),
    }

    with contextlib.suppress(Exception):
        cache.set(EVAL_SCORECARD_CACHE_KEY, scorecard, timeout=EVAL_SCORECARD_TTL_SECONDS)

    return scorecard
