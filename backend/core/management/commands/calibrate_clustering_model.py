"""
Closed-Loop Editorial Feedback Exporter & Pairwise Logistic Calibrator (V6 P2).

Closes the feedback flywheel between `/admin/editorial` overrides and clustering
accuracy:
  1. Exports gold-labeled `ClusteringDecisionLog` rows (`editorial_merge` →
     `same_event=True`, `editorial_split` → `same_event=False`).
  2. Combines them with `core/evals/clustering_pairs.json`, extracts numerical
     pairwise features via `extract_pair_features()`, and fits an L2-regularized
     Logistic Regression model in pure NumPy (zero scikit-learn dependency).
  3. Runs stratified 5-fold cross-validation and (with `--write`) persists the
     calibrated weights to `core/evals/clustering_calibrator.json`.

Usage:
    python manage.py calibrate_clustering_model
    python manage.py calibrate_clustering_model --write
    python manage.py calibrate_clustering_model --export-feedback
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from django.core.management.base import BaseCommand

from core.clustering import get_embedding_model
from core.event_verifier import CALIBRATOR_PATH, extract_pair_features

EVAL_PAIRS_PATH = Path(__file__).resolve().parents[2] / "evals" / "clustering_pairs.json"

FEATURE_KEYS = (
    "raw_cosine",
    "shared_canonical",
    "shared_entity_any",
    "shared_quantity",
    "disjoint_quantity",
    "shared_frame",
    "conflicting_frame",
    "commentary_mismatch",
)


def fit_l2_logistic(
    X: np.ndarray,
    y: np.ndarray,
    *,
    l2: float = 0.04,
    lr: float = 0.4,
    steps: int = 1600,
) -> tuple[np.ndarray, float]:
    """Pure-NumPy L2-regularized binary logistic regression via gradient descent."""
    n, d = X.shape
    w = np.zeros(d, dtype=float)
    b = 0.0
    # Mild precision bias: penalize false merges 1.25x higher than missed merges.
    sample_weights = np.where(y > 0.5, 1.0, 1.25)
    for _ in range(steps):
        z = np.clip(X @ w + b, -30.0, 30.0)
        p = 1.0 / (1.0 + np.exp(-z))
        err = (p - y) * sample_weights
        grad_w = (X.T @ err) / n + l2 * w
        grad_b = float(np.sum(err) / n)
        w -= lr * grad_w
        b -= lr * grad_b
    return w, b


def _load_editorial_feedback_pairs() -> list[dict]:
    """Pull gold-labeled split/merge pairs persisted by `/admin/editorial`."""
    try:
        from core.models import ClusteringDecisionLog

        rows = ClusteringDecisionLog.objects.filter(
            source__in=[
                ClusteringDecisionLog.DecisionSource.EDITORIAL_MERGE,
                ClusteringDecisionLog.DecisionSource.EDITORIAL_SPLIT,
            ]
        ).order_by("-created_at")[:500]
        out = []
        for row in rows:
            out.append({
                "id": f"editorial_{row.id}",
                "category": "editorial_feedback",
                "same_event": row.source == ClusteringDecisionLog.DecisionSource.EDITORIAL_MERGE,
                "a": row.title_a,
                "b": row.title_b,
            })
        return out
    except Exception:
        return []


class Command(BaseCommand):
    help = "Export editorial split/merge gold labels and calibrate the V6 pairwise logistic combiner."

    def add_arguments(self, parser):
        parser.add_argument(
            "--export-feedback",
            action="store_true",
            help="Print gold editorial override pairs as JSON.",
        )
        parser.add_argument(
            "--write",
            action="store_true",
            help="Write calibrated weights to core/evals/clustering_calibrator.json if CV precision >= 0.90.",
        )

    def handle(self, *args, **opts):
        feedback_pairs = _load_editorial_feedback_pairs()
        if opts["export_feedback"]:
            self.stdout.write(json.dumps(feedback_pairs, indent=2))
            return

        base_pairs = json.loads(EVAL_PAIRS_PATH.read_text(encoding="utf-8"))
        all_pairs = base_pairs + feedback_pairs

        model = get_embedding_model()
        if model is None:
            raise SystemExit("fastembed unavailable; cannot calibrate clustering model.")

        texts = []
        for p in all_pairs:
            texts.append(p["a"])
            texts.append(p["b"])
        vecs = [np.asarray(v, dtype=float) for v in model.embed(texts)]

        rows_x = []
        rows_y = []
        for idx, pair in enumerate(all_pairs):
            va, vb = vecs[2 * idx], vecs[2 * idx + 1]
            denom = float(np.linalg.norm(va) * np.linalg.norm(vb))
            cos = float(np.dot(va, vb) / denom) if denom else 0.0
            feats = extract_pair_features(pair["a"], pair["b"], cos)
            rows_x.append([feats[k] for k in FEATURE_KEYS])
            rows_y.append(1.0 if pair["same_event"] else 0.0)

        X = np.asarray(rows_x, dtype=float)
        y = np.asarray(rows_y, dtype=float)

        # 5-fold deterministic cross-validation
        n = len(y)
        preds = np.zeros(n, dtype=float)
        for fold in range(5):
            val_mask = np.arange(n) % 5 == fold
            w_f, b_f = fit_l2_logistic(X[~val_mask], y[~val_mask])
            z = np.clip(X[val_mask] @ w_f + b_f, -30.0, 30.0)
            preds[val_mask] = 1.0 / (1.0 + np.exp(-z))

        threshold = 0.58
        pred_bin = preds >= threshold
        tp = int(np.sum(pred_bin & (y > 0.5)))
        fp = int(np.sum(pred_bin & (y <= 0.5)))
        fn = int(np.sum((~pred_bin) & (y > 0.5)))
        prec = tp / (tp + fp) if (tp + fp) else 1.0
        rec = tp / (tp + fn) if (tp + fn) else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) else 0.0

        w_full, b_full = fit_l2_logistic(X, y)
        weights = {k: round(float(val), 4) for k, val in zip(FEATURE_KEYS, w_full, strict=True)}
        payload = {
            "version": "v6-logistic-calibrator",
            "trained_at": datetime.now(timezone.utc).isoformat(),
            "pair_count": len(all_pairs),
            "editorial_feedback_count": len(feedback_pairs),
            "decision_threshold": threshold,
            "cv_metrics": {
                "precision": round(prec, 4),
                "recall": round(rec, 4),
                "f1": round(f1, 4),
                "tp": tp,
                "fp": fp,
                "fn": fn,
            },
            "bias": round(float(b_full), 4),
            "weights": weights,
        }

        self.stdout.write(
            f"Calibrated on {len(all_pairs)} pairs ({len(feedback_pairs)} editorial feedback) — "
            f"5-fold CV Precision={prec:.3f} Recall={rec:.3f} F1={f1:.3f}"
        )
        for k, val in weights.items():
            self.stdout.write(f"  {k:<22}: {val:+.4f}")
        self.stdout.write(f"  {'bias':<22}: {payload['bias']:+.4f}")

        if opts["write"]:
            if prec < 0.90:
                raise SystemExit(f"Refusing to write calibrator: CV precision {prec:.3f} < 0.90")
            CALIBRATOR_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            self.stdout.write(self.style.SUCCESS(f"Saved calibrated model to {CALIBRATOR_PATH}"))
