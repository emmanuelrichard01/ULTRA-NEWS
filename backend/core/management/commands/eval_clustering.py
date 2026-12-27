"""
Evaluate story clustering: Stage-1 bi-encoder baseline vs Two-Stage verifier.

Measures Precision, Recall, F1, and False Merge Rate (FMR) across the versioned
60-pair labeled benchmark in `core/evals/clustering_pairs.json` using the real
`BAAI/bge-small-en-v1.5` embedding model.

Usage:
    python manage.py eval_clustering
    python manage.py eval_clustering --json
    python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.85
"""
from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path

import numpy as np
from django.core.management.base import BaseCommand

from core.clustering import EMBEDDING_MATCH_THRESHOLD, get_embedding_model
from core.event_verifier import verify_event_match

EVAL_DATASET_PATH = Path(__file__).resolve().parents[2] / "evals" / "clustering_pairs.json"


def _cosine(a: np.ndarray, b: np.ndarray) -> float:
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    return float(np.dot(a, b) / denom) if denom else 0.0


def _metrics(preds: list[bool], labels: list[bool]) -> dict:
    tp = sum(1 for p, y in zip(preds, labels, strict=True) if p and y)
    fp = sum(1 for p, y in zip(preds, labels, strict=True) if p and not y)
    fn = sum(1 for p, y in zip(preds, labels, strict=True) if not p and y)
    tn = sum(1 for p, y in zip(preds, labels, strict=True) if not p and not y)
    precision = tp / (tp + fp) if (tp + fp) else 1.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    fmr = fp / (fp + tn) if (fp + tn) else 0.0
    return {
        "tp": tp, "fp": fp, "fn": fn, "tn": tn,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "false_merge_rate": round(fmr, 4),
    }


def evaluate_pairs(pairs: list[dict] | None = None) -> dict:
    """Run both Stage-1 and Two-Stage clustering scorers on the benchmark."""
    if pairs is None:
        pairs = json.loads(EVAL_DATASET_PATH.read_text(encoding="utf-8"))

    model = get_embedding_model()
    if model is None:
        raise RuntimeError("fastembed is unavailable; cannot run clustering evaluation.")

    texts = []
    for p in pairs:
        texts.append(p["a"])
        texts.append(p["b"])

    vectors = [np.asarray(v, dtype=float) for v in model.embed(texts)]

    labels: list[bool] = []
    stage1_preds: list[bool] = []
    stage2_preds: list[bool] = []
    rows: list[dict] = []
    by_category: dict[str, dict[str, list[bool]]] = defaultdict(
        lambda: {"y": [], "s1": [], "s2": []}
    )

    for idx, pair in enumerate(pairs):
        vec_a = vectors[2 * idx]
        vec_b = vectors[2 * idx + 1]
        cos = _cosine(vec_a, vec_b)
        y = bool(pair["same_event"])
        p1 = cos >= EMBEDDING_MATCH_THRESHOLD
        verdict = verify_event_match(pair["a"], pair["b"], cos)
        p2 = verdict.matched

        labels.append(y)
        stage1_preds.append(p1)
        stage2_preds.append(p2)

        cat = pair.get("category", "uncategorized")
        by_category[cat]["y"].append(y)
        by_category[cat]["s1"].append(p1)
        by_category[cat]["s2"].append(p2)

        rows.append({
            "id": pair["id"],
            "category": cat,
            "same_event": y,
            "raw_cosine": round(cos, 4),
            "stage1_match": p1,
            "stage2_match": p2,
            "adjusted_score": verdict.adjusted_score,
            "stage": verdict.stage,
            "reasons": list(verdict.reasons),
        })

    per_category = {}
    for cat, bucket in sorted(by_category.items()):
        total = len(bucket["y"])
        s1_ok = sum(1 for p, y in zip(bucket["s1"], bucket["y"], strict=True) if p == y)
        s2_ok = sum(1 for p, y in zip(bucket["s2"], bucket["y"], strict=True) if p == y)
        per_category[cat] = {
            "total": total,
            "stage1_correct": s1_ok,
            "stage2_correct": s2_ok,
        }

    return {
        "pair_count": len(pairs),
        "stage1_threshold": EMBEDDING_MATCH_THRESHOLD,
        "stage1": _metrics(stage1_preds, labels),
        "two_stage": _metrics(stage2_preds, labels),
        "per_category": per_category,
        "stage2_errors": [r for r in rows if r["stage2_match"] != r["same_event"]],
        "rescued_by_stage2": [
            r for r in rows
            if r["stage2_match"] == r["same_event"] and r["stage1_match"] != r["same_event"]
        ],
        "regressed_by_stage2": [
            r for r in rows
            if r["stage2_match"] != r["same_event"] and r["stage1_match"] == r["same_event"]
        ],
        "rows": rows,
    }


class Command(BaseCommand):
    help = "Run the labeled clustering evaluation benchmark (Stage-1 baseline vs Two-Stage verifier)."

    def add_arguments(self, parser):
        parser.add_argument("--json", action="store_true", help="Print machine-readable JSON output.")
        parser.add_argument("--fail-under-precision", type=float, default=0.0)
        parser.add_argument("--fail-under-f1", type=float, default=0.0)
        parser.add_argument("--show-errors", action="store_true", help="List every misclassified pair.")

    def handle(self, *args, **opts):
        report = evaluate_pairs()

        if opts["json"]:
            compact = {k: v for k, v in report.items() if k != "rows"}
            self.stdout.write(json.dumps(compact, indent=2))
        else:
            s1, s2 = report["stage1"], report["two_stage"]
            self.stdout.write(self.style.MIGRATE_HEADING(
                f"Clustering Benchmark ({report['pair_count']} labeled pairs · BAAI/bge-small-en-v1.5)"
            ))
            self.stdout.write(
                f"{'Pipeline':<24} {'Precision':>10} {'Recall':>10} {'F1':>10} {'FMR':>10} {'TP/FP/FN/TN':>16}"
            )
            self.stdout.write("-" * 84)
            s1_counts = f"{s1['tp']}/{s1['fp']}/{s1['fn']}/{s1['tn']}"
            s2_counts = f"{s2['tp']}/{s2['fp']}/{s2['fn']}/{s2['tn']}"
            self.stdout.write(
                f"{'Stage-1 (cos >= 0.80)':<24} {s1['precision']:>10.3f} {s1['recall']:>10.3f} "
                f"{s1['f1']:>10.3f} {s1['false_merge_rate']:>10.3f} {s1_counts:>16}"
            )
            self.stdout.write(
                f"{'Two-Stage (verified)':<24} {s2['precision']:>10.3f} {s2['recall']:>10.3f} "
                f"{s2['f1']:>10.3f} {s2['false_merge_rate']:>10.3f} {s2_counts:>16}"
            )
            self.stdout.write("\nPer-category accuracy:")
            for cat, stats in report["per_category"].items():
                self.stdout.write(
                    f"  {cat:<28} Stage-1: {stats['stage1_correct']:2d}/{stats['total']:2d}   "
                    f"Two-Stage: {stats['stage2_correct']:2d}/{stats['total']:2d}"
                )

            self.stdout.write(
                f"\nRescued by Stage-2: {len(report['rescued_by_stage2'])} · "
                f"Regressed: {len(report['regressed_by_stage2'])}"
            )

            if opts["show_errors"] and report["stage2_errors"]:
                self.stdout.write("\nRemaining Stage-2 errors:")
                for err in report["stage2_errors"]:
                    self.stdout.write(
                        f"  [{err['category']}] {err['id']} expected={err['same_event']} "
                        f"cos={err['raw_cosine']} adj={err['adjusted_score']} reasons={err['reasons']}"
                    )

        if report["two_stage"]["precision"] < opts["fail_under_precision"]:
            raise SystemExit(
                f"Precision {report['two_stage']['precision']} below floor {opts['fail_under_precision']}"
            )
        if report["two_stage"]["f1"] < opts["fail_under_f1"]:
            raise SystemExit(
                f"F1 {report['two_stage']['f1']} below floor {opts['fail_under_f1']}"
            )
