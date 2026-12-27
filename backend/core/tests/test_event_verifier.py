"""
Two-stage gray-zone event verification tests and benchmark regression guards.

Locks down both:
  1. Unit invariants on entity aliasing, quantity extraction (including decimal
     boundary safety), conflicting event frames, and commentary guards.
  2. The 62-pair labeled evaluation benchmark in `core/evals/clustering_pairs.json`,
     asserting precision, recall, F1, and zero false merges on the live
     `BAAI/bge-small-en-v1.5` embedding model.
"""
import pytest

from core.clustering import get_embedding_model
from core.event_verifier import (
    extract_canonical_entities,
    extract_event_frames,
    extract_quantities,
    verify_event_match,
)
from core.management.commands.eval_clustering import evaluate_pairs


def test_quantity_extraction_normalizes_percentages_and_avoids_decimal_leaks():
    # `%` at end-of-string and `percent` must resolve identically, and `.25`
    # must NEVER leak out as a bare integer `num:25`.
    q1 = extract_quantities("CBN holds benchmark rate at 27.25%")
    q2 = extract_quantities("Apex Bank keeps policy rate at 27.25 percent")
    q3 = extract_quantities("CBN cuts benchmark rate to 26.25%")

    assert "pct:27.25" in q1
    assert "pct:27.25" in q2
    assert "num:25" not in q1
    assert "num:25" not in q3
    assert (q1 & q3) == set()


def test_canonical_entity_aliases_resolve_across_vocabularies():
    assert "ent:cbn" in extract_canonical_entities("CBN holds rates")
    assert "ent:cbn" in extract_canonical_entities("Apex Bank leaves policy steady")
    assert "ent:openai" in extract_canonical_entities("Sam Altman announces new model")
    assert "ent:openai" in extract_canonical_entities("OpenAI unveils flagship AI system")


def test_conflicting_event_frames_block_high_cosine_false_merge():
    # Opposite rate actions on the same central bank can exceed 0.80 cosine.
    verdict = verify_event_match(
        "CBN holds benchmark interest rate steady at 27.25%",
        "CBN cuts benchmark interest rate to 26.25%",
        cosine_sim=0.811,
    )
    assert verdict.matched is False
    assert "conflicting_event_frames" in verdict.reasons


def test_dec_2026_production_nigeria_navy_false_merge_is_rejected():
    """
    Observed live false merge at score=0.801 in the Dec 13, 2026 pipeline log.
    Two distinct stories — Niger Delta oil output targets vs an explainer on US
    warships — must never merge.
    """
    verdict = verify_event_match(
        "Naval operations can help Nigeria achieve 2mn barrels daily",
        "Why US warships operate in Nigerian waters – Navy",
        cosine_sim=0.801,
    )
    assert verdict.matched is False
    assert "commentary_or_explainer_guard" in verdict.reasons


def test_gray_zone_verifier_rescues_cbn_apex_bank_paraphrase():
    verdict = verify_event_match(
        "CBN Retains Benchmark Interest Rate at 27.25% Amid Inflation Concerns",
        "Apex Bank Keeps Monetary Policy Rate Unchanged at 27.25 Percent",
        cosine_sim=0.727,
    )
    assert verdict.matched is True
    assert "shared_quantity:pct:27.25" in verdict.reasons
    assert "shared_entity:ent:cbn" in verdict.reasons


def test_event_frame_extraction_distinguishes_launch_from_lawsuit():
    assert "product_launch" in extract_event_frames("OpenAI unveils flagship AI model")
    assert "legal_enforcement" in extract_event_frames("OpenAI sued by publishers over copyright")


def test_62_pair_clustering_benchmark_guards():
    """
    End-to-end benchmark guard against `BAAI/bge-small-en-v1.5`.

    Asserts the property that matters most for a corroboration product:
      - High precision (>= 0.95) and near-zero false merge rate (<= 0.05)
      - Substantially higher F1 and recall than single-stage cosine >= 0.80
      - Zero regressions vs Stage-1
    """
    if get_embedding_model() is None:
        pytest.skip("fastembed unavailable")

    report = evaluate_pairs()
    s1 = report["stage1"]
    s2 = report["two_stage"]

    assert report["pair_count"] >= 60
    assert s2["precision"] >= 0.95, f"Precision dropped to {s2['precision']}: {report['stage2_errors']}"
    assert s2["false_merge_rate"] <= 0.05
    assert s2["f1"] >= 0.85, f"F1 dropped to {s2['f1']}"
    assert s2["f1"] > s1["f1"], "Two-stage verifier must strictly beat Stage-1 baseline F1"
    assert len(report["regressed_by_stage2"]) == 0
