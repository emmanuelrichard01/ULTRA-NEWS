"""
Evaluate story clustering: pairwise precision/recall/F1 + cluster-level
B-Cubed F1, Adjusted Rand Index (ARI), and Cluster Purity.

Runs two complementary benchmarks against the live `BAAI/bge-small-en-v1.5`
embedding model (and optional ONNX Cross-Encoder when enabled):
  1. Pairwise benchmark (`core/evals/clustering_pairs.json`, 72+ labeled pairs).
  2. Multi-event cluster waves (`core/evals/clustering_clusters.json`) measuring
     true cluster-level B-Cubed Precision/Recall/F1, ARI, and Purity for
     Stage-1 naive cosine vs V6 verified graph clustering.

Usage:
    python manage.py eval_clustering
    python manage.py eval_clustering --json
    python manage.py eval_clustering --fail-under-precision 0.95 --fail-under-f1 0.85 --fail-under-bcubed-f1 0.88
"""
from __future__ import annotations

import json
import math
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from django.core.management.base import BaseCommand

from core.clustering import EMBEDDING_MATCH_THRESHOLD, get_embedding_model
from core.event_verifier import (
    _CONFLICTING_FRAME_PAIRS,
    classify_content_kind,
    clean_headline_for_embedding,
    extract_canonical_entities,
    extract_event_frames,
    verify_event_match,
)

EVAL_DATASET_PATH = Path(__file__).resolve().parents[2] / "evals" / "clustering_pairs.json"
CLUSTER_WAVES_PATH = Path(__file__).resolve().parents[2] / "evals" / "clustering_clusters.json"


def _cosine(a: np.ndarray, b: np.ndarray) -> float:
    from core.embeddings import calibrate_cosine

    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    return calibrate_cosine(float(np.dot(a, b) / denom)) if denom else 0.0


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


def bcubed_metrics(gold_labels: list[str], pred_labels: list[str]) -> dict[str, float]:
    """
    Compute B-Cubed Precision, Recall, and F1 (Bagga & Baldwin / Amigó et al.).

    Unlike pairwise F1 (which squares the weight of large clusters), B-Cubed
    weights every article equally — the gold-standard metric for news-event
    clustering.
    """
    n = len(gold_labels)
    if n == 0:
        return {"precision": 1.0, "recall": 1.0, "f1": 1.0}

    gold_groups: dict[str, set[int]] = defaultdict(set)
    pred_groups: dict[str, set[int]] = defaultdict(set)
    for idx, (g, p) in enumerate(zip(gold_labels, pred_labels, strict=True)):
        gold_groups[g].add(idx)
        pred_groups[p].add(idx)

    p_sum = 0.0
    r_sum = 0.0
    for g, p in zip(gold_labels, pred_labels, strict=True):
        shared = len(gold_groups[g] & pred_groups[p])
        p_sum += shared / len(pred_groups[p])
        r_sum += shared / len(gold_groups[g])

    precision = p_sum / n
    recall = r_sum / n
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    return {
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
    }


def adjusted_rand_index(gold_labels: list[str], pred_labels: list[str]) -> float:
    """Compute exact Adjusted Rand Index (ARI) in pure Python (no sklearn dep)."""
    n = len(gold_labels)
    if n < 2:
        return 1.0

    contingency: Counter[tuple[str, str]] = Counter(zip(gold_labels, pred_labels, strict=True))
    gold_counts = Counter(gold_labels)
    pred_counts = Counter(pred_labels)

    def comb2(k: int) -> int:
        return k * (k - 1) // 2

    sum_comb_c = sum(comb2(v) for v in contingency.values())
    sum_comb_g = sum(comb2(v) for v in gold_counts.values())
    sum_comb_p = sum(comb2(v) for v in pred_counts.values())
    total_comb = comb2(n)
    if total_comb == 0:
        return 1.0

    expected = (sum_comb_g * sum_comb_p) / total_comb
    max_index = 0.5 * (sum_comb_g + sum_comb_p)
    denom = max_index - expected
    if math.isclose(denom, 0.0):
        return 1.0 if sum_comb_c == expected else 0.0
    return round((sum_comb_c - expected) / denom, 4)


def cluster_purity(gold_labels: list[str], pred_labels: list[str]) -> float:
    """Fraction of articles assigned to each predicted cluster's majority gold event."""
    n = len(gold_labels)
    if n == 0:
        return 1.0
    buckets: dict[str, Counter[str]] = defaultdict(Counter)
    for g, p in zip(gold_labels, pred_labels, strict=True):
        buckets[p][g] += 1
    correct = sum(cnt.most_common(1)[0][1] for cnt in buckets.values())
    return round(correct / n, 4)


def _cluster_wave_stage1(vectors: list[np.ndarray]) -> list[str]:
    """Naive single-pass cosine >= EMBEDDING_MATCH_THRESHOLD clustering."""
    n = len(vectors)
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i in range(n):
        for j in range(i + 1, n):
            if _cosine(vectors[i], vectors[j]) >= EMBEDDING_MATCH_THRESHOLD:
                ri, rj = find(i), find(j)
                if ri != rj:
                    parent[rj] = ri
    return [f"c{find(i)}" for i in range(n)]


def _cluster_wave_v6(titles: list[str], vectors: list[np.ndarray]) -> list[str]:
    """
    V6 hybrid verifier + complete-linkage graph clustering over a wave of articles.
    """
    n = len(titles)
    parent = list(range(n))
    members: dict[int, list[int]] = {i: [i] for i in range(n)}
    frames = [extract_event_frames(t) for t in titles]
    ents = [extract_canonical_entities(t) for t in titles]
    kinds = [classify_content_kind(t) for t in titles]

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    sim_mat = np.zeros((n, n), dtype=float)
    edges: list[tuple[float, int, int]] = []
    for i in range(n):
        for j in range(i + 1, n):
            cos = _cosine(vectors[i], vectors[j])
            sim_mat[i, j] = sim_mat[j, i] = cos
            if kinds[i] == "digest" or kinds[j] == "digest":
                continue
            shared_lex = bool(ents[i] & ents[j])
            verdict = verify_event_match(
                titles[i], titles[j], cos, lexical_hit=shared_lex
            )
            if verdict.matched:
                edges.append((verdict.adjusted_score, i, j))

    edges.sort(reverse=True)
    for _score, i, j in edges:
        ri, rj = find(i), find(j)
        if ri == rj:
            continue
        ok = True
        for a in members[ri]:
            for b in members[rj]:
                if sim_mat[a, b] < 0.60:
                    ok = False
                    break
                if any(
                    frozenset({fa, fb}) in _CONFLICTING_FRAME_PAIRS
                    for fa in frames[a]
                    for fb in frames[b]
                    if fa != fb
                ):
                    ok = False
                    break
            if not ok:
                break
        if not ok:
            continue
        parent[rj] = ri
        members[ri].extend(members[rj])
        del members[rj]

    return [f"v{find(i)}" for i in range(n)]


def evaluate_cluster_waves(waves_data: dict | None = None) -> dict:
    """Evaluate B-Cubed Precision/Recall/F1, ARI, and Purity across gold waves."""
    if waves_data is None:
        waves_data = json.loads(CLUSTER_WAVES_PATH.read_text(encoding="utf-8"))

    model = get_embedding_model()
    if model is None:
        raise RuntimeError("fastembed is unavailable; cannot run cluster wave evaluation.")

    wave_reports = []
    all_gold: list[str] = []
    all_s1: list[str] = []
    all_v6: list[str] = []

    for wave in waves_data.get("waves", []):
        wid = wave["id"]
        articles = wave["articles"]
        titles = [a["title"] for a in articles]
        gold = [f"{wid}:{a['gold_cluster']}" for a in articles]

        raw_vecs = [np.asarray(v, dtype=float) for v in model.embed(titles)]
        clean_texts = [clean_headline_for_embedding(t) for t in titles]
        clean_vecs = [np.asarray(v, dtype=float) for v in model.embed(clean_texts)]

        pred_s1 = [f"{wid}:{c}" for c in _cluster_wave_stage1(raw_vecs)]
        pred_v6 = [f"{wid}:{c}" for c in _cluster_wave_v6(titles, clean_vecs)]

        all_gold.extend(gold)
        all_s1.extend(pred_s1)
        all_v6.extend(pred_v6)

        wave_reports.append({
            "id": wid,
            "article_count": len(articles),
            "stage1": {
                "bcubed": bcubed_metrics(gold, pred_s1),
                "ari": adjusted_rand_index(gold, pred_s1),
                "purity": cluster_purity(gold, pred_s1),
            },
            "v6": {
                "bcubed": bcubed_metrics(gold, pred_v6),
                "ari": adjusted_rand_index(gold, pred_v6),
                "purity": cluster_purity(gold, pred_v6),
            },
        })

    return {
        "dataset_version": waves_data.get("dataset_version", "unknown"),
        "wave_count": len(wave_reports),
        "article_count": len(all_gold),
        "stage1": {
            "bcubed": bcubed_metrics(all_gold, all_s1),
            "ari": adjusted_rand_index(all_gold, all_s1),
            "purity": cluster_purity(all_gold, all_s1),
        },
        "v6": {
            "bcubed": bcubed_metrics(all_gold, all_v6),
            "ari": adjusted_rand_index(all_gold, all_v6),
            "purity": cluster_purity(all_gold, all_v6),
        },
        "waves": wave_reports,
    }


def evaluate_pairs(pairs: list[dict] | None = None) -> dict:
    """Run both Stage-1 and Two-Stage/V6 clustering scorers on the benchmark."""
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
        shared_ents = bool(
            extract_canonical_entities(pair["a"]) & extract_canonical_entities(pair["b"])
        )
        verdict = verify_event_match(
            pair["a"], pair["b"], cos, lexical_hit=shared_ents
        )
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
            "needs_llm_judge": verdict.needs_llm_judge,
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
    help = "Run labeled pairwise + cluster-level B-Cubed/ARI clustering benchmarks."

    def add_arguments(self, parser):
        parser.add_argument("--json", action="store_true", help="Print machine-readable JSON output.")
        parser.add_argument("--fail-under-precision", type=float, default=0.0)
        parser.add_argument("--fail-under-f1", type=float, default=0.0)
        parser.add_argument("--fail-under-bcubed-f1", type=float, default=0.0)
        parser.add_argument("--show-errors", action="store_true", help="List every misclassified pair.")

    def handle(self, *args, **opts):
        report = evaluate_pairs()
        cluster_report = evaluate_cluster_waves()

        if opts["json"]:
            compact = {k: v for k, v in report.items() if k != "rows"}
            compact["cluster_waves"] = cluster_report
            self.stdout.write(json.dumps(compact, indent=2))
        else:
            from core.embeddings import get_embedding_model_name

            s1, s2 = report["stage1"], report["two_stage"]
            self.stdout.write(self.style.MIGRATE_HEADING(
                f"Pairwise Clustering Benchmark ({report['pair_count']} labeled pairs · {get_embedding_model_name()})"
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
                f"{'V6 Hybrid Verifier':<24} {s2['precision']:>10.3f} {s2['recall']:>10.3f} "
                f"{s2['f1']:>10.3f} {s2['false_merge_rate']:>10.3f} {s2_counts:>16}"
            )
            self.stdout.write("\nPer-category accuracy:")
            for cat, stats in report["per_category"].items():
                self.stdout.write(
                    f"  {cat:<28} Stage-1: {stats['stage1_correct']:2d}/{stats['total']:2d}   "
                    f"V6: {stats['stage2_correct']:2d}/{stats['total']:2d}"
                )

            cs1 = cluster_report["stage1"]
            cv6 = cluster_report["v6"]
            self.stdout.write(self.style.MIGRATE_HEADING(
                f"\nCluster-Level Waves ({cluster_report['wave_count']} waves · {cluster_report['article_count']} articles)"
            ))
            self.stdout.write(
                f"{'Pipeline':<24} {'B3-Prec':>10} {'B3-Rec':>10} {'B3-F1':>10} {'ARI':>10} {'Purity':>10}"
            )
            self.stdout.write("-" * 78)
            self.stdout.write(
                f"{'Stage-1 (cos >= 0.80)':<24} {cs1['bcubed']['precision']:>10.3f} "
                f"{cs1['bcubed']['recall']:>10.3f} {cs1['bcubed']['f1']:>10.3f} "
                f"{cs1['ari']:>10.3f} {cs1['purity']:>10.3f}"
            )
            self.stdout.write(
                f"{'V6 Graph Clustering':<24} {cv6['bcubed']['precision']:>10.3f} "
                f"{cv6['bcubed']['recall']:>10.3f} {cv6['bcubed']['f1']:>10.3f} "
                f"{cv6['ari']:>10.3f} {cv6['purity']:>10.3f}"
            )

            self.stdout.write(
                f"\nRescued by V6: {len(report['rescued_by_stage2'])} · "
                f"Regressed: {len(report['regressed_by_stage2'])}"
            )

            if opts["show_errors"] and report["stage2_errors"]:
                self.stdout.write("\nRemaining V6 pairwise errors:")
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
        if cluster_report["v6"]["bcubed"]["f1"] < opts["fail_under_bcubed_f1"]:
            raise SystemExit(
                f"B-Cubed F1 {cluster_report['v6']['bcubed']['f1']} below floor {opts['fail_under_bcubed_f1']}"
            )
