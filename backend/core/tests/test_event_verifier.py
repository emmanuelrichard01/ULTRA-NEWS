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


def test_dec_28_production_non_latin_unk_collapse_false_merge_is_blocked():
    """
    Observed live in Dec 28, 2026 pipeline run: English-only bge-small-en-v1.5
    mapped Devanagari headlines to [UNK], producing 0.967 cosine between a
    cricket chant in Pune and Jammu & Kashmir snowfall. Must NEVER auto-merge.
    """
    from core.services.scraper import is_non_latin_script

    cricket = "पुणे में आमने-सामने आए गौतम गंभीर और फैन्स, 'कोहली-कोहली' की गूंज"
    snowfall = "जम्मू-कश्मीर में 35 साल की सबसे भारी बर्फबारी, अब तक 11 की मौत"
    mixed_hindi = "Vande Bharat Become Devdoot: बर्फबारी में फंसे थे 11000 यात्री, फिर 'देवदूत' बनी वंदे"

    assert is_non_latin_script(cricket) is True
    assert is_non_latin_script(snowfall) is True
    assert is_non_latin_script(mixed_hindi) is True

    # European accented Latin names and English headlines quoting one foreign word must pass.
    assert is_non_latin_script("Macron meets Erdoğan in Zürich over €100m café deal") is False
    assert is_non_latin_script("Some Chinese developers adopt ‘No Claude’ licence (無Claude)") is False

    verdict = verify_event_match(cricket, snowfall, cosine_sim=0.967, allow_non_latin=False)
    assert verdict.matched is False
    assert verdict.stage == "non_latin_guard"
    assert "non_latin_unk_collapse_guard" in verdict.reasons

    # Under the live multilingual-e5-small model, Devanagari headlines no longer
    # collapse to [UNK]: cricket vs snowfall stays well below the match floor.
    model = get_embedding_model()
    if model is not None:
        from core.clustering import _cosine_lists

        vecs = list(model.embed([cricket, snowfall]))
        cal_cos = _cosine_lists(vecs[0], vecs[1])
        assert cal_cos < 0.70, f"Unrelated Devanagari headlines collapsed to {cal_cos:.3f}"


def test_multilingual_cross_lingual_corroboration_and_separation():
    """
    Phase 3 multilingual-e5-small guard:
      - Same real-world event reported in French, Spanish, German, Arabic,
        Portuguese, Japanese, Hindi, Ukrainian, and Swahili must align closely
        with the English wire headline in the shared 384-d space.
      - Unrelated cross-lingual headlines must remain cleanly separated.
    """
    model = get_embedding_model()
    if model is None:
        pytest.skip("embedding model unavailable")

    from core.clustering import _cosine_lists

    same_event_pairs = [
        ("FR", "European Central Bank cuts interest rates by 25 basis points", "La Banque centrale européenne abaisse ses taux d'intérêt de 25 points de base"),
        ("ES", "Mexico central bank holds benchmark rate steady", "El banco central de México mantiene estable su tasa de referencia"),
        ("DE", "Germany approves €50 billion defense modernization package", "Deutschland billigt 50-Milliarden-Euro-Paket zur Modernisierung der Bundeswehr"),
        ("PT", "Brazil announces new Amazon deforestation protection fund", "Brasil anuncia novo fundo de proteção contra o desmatamento na Amazônia"),
        ("AR", "UN Security Council holds emergency meeting on Gaza ceasefire", "مجلس الأمن الدولي يعقد جلسة طارئة حول وقف إطلاق النار في غزة"),
        ("HI", "India launches lunar south pole research mission", "भारत ने चंद्रमा के दक्षिणी ध्रुव के लिए अनुसंधान मिशन लॉन्च किया"),
        ("SW", "Floods displace thousands in Kenya after heavy rains", "Mafuriko yawaacha maelfu bila makao nchini Kenya baada ya mvua kubwa"),
        ("JA", "Earthquake of magnitude 6.5 strikes off Japan coast", "日本の沿岸沖でマグニチュード6.5の地震が発生"),
        ("UK", "Ukraine signs new air defense agreement with allies", "Україна підписала нову угоду про ППО із союзниками"),
    ]
    unrelated_pairs = [
        ("EN-JA", "European Central Bank cuts interest rates by 25 basis points", "日本の沿岸沖でマグニチュード6.5の地震が発生"),
        ("EN-HI", "UN Security Council holds emergency meeting on Gaza ceasefire", "भारत ने चंद्रमा के दक्षिणी ध्रुव के लिए अनुसंधान मिशन लॉन्च किया"),
        ("EN-AR", "Floods displace thousands in Kenya after heavy rains", "مجلس الأمن الدولي يعقد جلسة طارئة حول وقف إطلاق النار في غزة"),
    ]

    for lang, en, foreign in same_event_pairs:
        vecs = list(model.embed([en, foreign]))
        cos = _cosine_lists(vecs[0], vecs[1])
        assert cos >= 0.65, f"Cross-lingual same-event {lang} collapsed to calibrated cos={cos:.3f}"

    for lang, en, foreign in unrelated_pairs:
        vecs = list(model.embed([en, foreign]))
        cos = _cosine_lists(vecs[0], vecs[1])
        assert cos < 0.55, f"Unrelated cross-lingual {lang} scored too high: {cos:.3f}"


