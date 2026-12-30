"""
End-to-end test suite for V6 Hybrid Event-Resolution Clustering (P0 + P1 + P2):

  - P0: Content-class hygiene (digest/roundup/commentary isolation), written-number
        normalization ("four" -> 4), split physical accident modalities
        (aviation_crash vs road_crash), guarded >= 0.85 auto-merge, continuous
        temporal decay, and clean title-weighted embedding strings.
  - P1: Batched LLM Event-Equivalence Judge (caching, budget cap, keyless safety),
        independence-weighted centroids, and Stage-4 Post-Hoc Graph Reconciler
        (Pass 1 outlier ejection + Pass 2 complete-linkage merge).
  - P2: Two-level Storyline saga assembly, B-Cubed / ARI cluster evaluation metrics,
        editorial split/merge gold-label feedback flywheel, Storyline REST API,
        Methodology V6 scorecard payload, and additive MCP dossier enrichment.
"""
from __future__ import annotations

from datetime import timedelta
from unittest.mock import patch

import numpy as np
import pytest
from django.utils import timezone

from core.clustering import (
    cluster_article,
    get_embedding_model,
    recompute_weighted_centroid,
)
from core.event_verifier import (
    classify_content_kind,
    clean_headline_for_embedding,
    extract_event_frames,
    extract_quantities,
    temporal_decay_adjustment,
    verify_event_match,
)
from core.management.commands.eval_clustering import (
    adjusted_rand_index,
    bcubed_metrics,
    cluster_purity,
    evaluate_cluster_waves,
)
from core.models import Article, ClusteringDecisionLog, Source, Story, Storyline
from core.reconciliation import reconcile_active_clusters
from core.services.event_judge import (
    EventJudgePair,
    clear_judge_cache,
    judge_event_pairs,
)

# ==========================================================================
# P0 — Hygiene, Modalities, Written Numbers & Temporal Decay
# ==========================================================================

def test_dec29_live_hero_truck_vs_plane_crash_is_blocked_even_above_085():
    """
    Observed live production false merge on Dec 29, 2026 homepage hero:
      "Truck crash kills at least 41 in Nigeria"
      merged with
      "Ukrainian pilot among four killed in plane crash near Nigerian airport"
    Must be rejected EVEN above AUTO_MERGE_THRESHOLD (0.85).
    """
    truck = "Truck crash kills at least 41 in Nigeria"
    plane = "Ukrainian pilot among four killed in plane crash near Nigerian airport"

    assert "road_crash" in extract_event_frames(truck)
    assert "aviation_crash" in extract_event_frames(plane)
    assert "num:41" in extract_quantities(truck)
    assert "num:4" in extract_quantities(plane)

    verdict = verify_event_match(truck, plane, cosine_sim=0.86)
    assert verdict.matched is False
    assert verdict.stage == "modality_conflict_guard"
    assert "conflicting_event_frames" in verdict.reasons
    assert "disjoint_quantities" in verdict.reasons


def test_digest_and_roundup_isolation_blocks_even_high_cosine():
    recap = "Morning recap: Owerri plane crash kills four, Tinubu to present N68tn budget, other top stories"
    briefing = "Tuesday briefing: What happened in Cuba, and what comes next?"
    report = "Owerri Plane Crash: Ukrainian pilot, three female crew members killed – Keyamo"

    assert classify_content_kind(recap) == "digest"
    assert classify_content_kind(briefing) == "digest"
    assert classify_content_kind(report) == "report"

    v1 = verify_event_match(recap, report, cosine_sim=0.91)
    assert v1.matched is False
    assert v1.stage == "digest_isolation_guard"

    v2 = verify_event_match(briefing, "Cuba vows defiance after U.S. military strikes", cosine_sim=0.88)
    assert v2.matched is False
    assert v2.stage == "digest_isolation_guard"


def test_clean_headline_for_embedding_strips_wrapper_noise():
    cleaned = clean_headline_for_embedding(
        "VIDEO: One dies, three missing as plane crashes in Imo - Punch",
        "Four people were aboard. Sign up for our daily newsletter now.",
    )
    assert not cleaned.startswith("VIDEO:")
    assert "Sign up for our" not in cleaned
    assert cleaned.count("One dies, three missing as plane crashes in Imo") == 2


def test_continuous_temporal_decay_replaces_72h_binary_cliff():
    fresh_delta, fresh_reason = temporal_decay_adjustment(4.0)
    assert fresh_delta > 0 and fresh_reason is None

    mid_delta, mid_reason = temporal_decay_adjustment(30.0)
    assert mid_delta == 0.0 and mid_reason is None

    old_delta, old_reason = temporal_decay_adjustment(84.0)
    assert old_delta < 0 and old_reason is not None and old_reason.startswith("temporal_decay:")

    expired_delta, expired_reason = temporal_decay_adjustment(130.0)
    assert expired_delta < -0.20 and expired_reason == "temporal_window_exceeded"


def test_shared_event_frame_does_not_self_conflict_on_havana_march():
    march_a = "Thousands march in Havana to condemn US military strikes"
    march_b = "Thousands of Cubans march in Havana to oppose US attack"
    strikes = "US launches military strikes on targets across Cuba"

    # Both articles are about the protest march (even though march_a mentions
    # military strikes as the protest object); shared `protest_march` must not conflict.
    v_same = verify_event_match(march_a, march_b, cosine_sim=0.86)
    assert v_same.stage != "modality_conflict_guard"
    assert v_same.matched is True

    # A street march vs the strikes themselves remain exclusive conflicting frames.
    v_diff = verify_event_match(march_b, strikes, cosine_sim=0.86)
    assert v_diff.stage == "modality_conflict_guard"
    assert v_diff.matched is False


def test_ms_marco_moderate_positive_logit_does_not_falsely_boost_disjoint_weather():
    # MS-MARCO emits logits ~+4.0 for loosely related topical stories; calibrated
    # raw-logit thresholds must NOT apply a positive boost or cause a false merge.
    verdict = verify_event_match(
        "Heavy rain and mudslides batter Southern California",
        "Winter storm disrupts flights across US East Coast airports",
        cosine_sim=0.77,
        cross_encoder_logit=4.2,
    )
    assert verdict.matched is False
    assert not any(r.startswith("cross_encoder_strong_boost") for r in verdict.reasons)


# ==========================================================================
# P1 — Stage-3 Batched LLM Event Judge
# ==========================================================================

def test_event_judge_batches_caches_and_respects_budget(settings):
    clear_judge_cache()
    settings.CLUSTERING_LLM_JUDGE_ENABLED = True
    settings.GEMINI_API_KEY = "test-key"
    settings.CLUSTERING_LLM_JUDGE_MAX_CALLS = 1

    mock_json = (
        '{"verdicts": ['
        '{"id": 0, "same_event": true, "relation": "same_event", "confidence": 0.94, "rationale": "Same Cuban drone study"},'
        '{"id": 1, "same_event": false, "relation": "same_storyline", "confidence": 0.91, "rationale": "UN meeting vs strikes"}'
        ']}'
    )

    pairs = [
        EventJudgePair(
            pair_id="p0",
            title_a="Experts call Cuban drones targeted by US 'small' and 'unsophisticated'",
            title_b="A military menace or a 'garage experiment'? Experts question US claims about Cuban drones",
        ),
        EventJudgePair(
            pair_id="p1",
            title_a="UN Security Council to hold emergency meeting on Cuba on Dec 29",
            title_b="Cuba vows defiance after U.S. military strikes",
        ),
    ]

    with patch("core.services.event_judge._call_llm_json", return_value=mock_json) as mocked:
        res1 = judge_event_pairs(pairs)
        assert mocked.call_count == 1
        assert res1["p0"].same_event is True
        assert res1["p0"].relation == "same_event"
        assert res1["p1"].same_event is False
        assert res1["p1"].relation == "same_storyline"

        # Symmetric cache hit: swapped titles consume ZERO calls.
        swapped = [
            EventJudgePair(pair_id="swap", title_a=pairs[0].title_b, title_b=pairs[0].title_a)
        ]
        res2 = judge_event_pairs(swapped)
        assert mocked.call_count == 1
        assert res2["swap"].same_event is True

        # New uncached pair hits call cap (max_calls=1) and returns gracefully.
        res3 = judge_event_pairs([EventJudgePair(pair_id="over", title_a="Foo", title_b="Bar")])
        assert mocked.call_count == 1
        assert res3 == {}

    clear_judge_cache()


# ==========================================================================
# P1 & P2 — Weighted Centroids, Graph Reconciler & Storyline Assembly (DB)
# ==========================================================================

def _unit_vec(seed_vals: list[float], dim: int = 384) -> list[float]:
    arr = np.zeros(dim, dtype=float)
    for idx, val in enumerate(seed_vals):
        arr[idx] = val
    n = float(np.linalg.norm(arr))
    return [float(x) for x in (arr / n)] if n > 0 else [0.0] * dim


@pytest.mark.django_db
def test_weighted_centroid_prevents_single_outlet_flood_dominance():
    now = timezone.now()
    s1 = Source.objects.create(name="Local Paper", url="https://local.example/rss", publisher_domain="local.example")
    s2 = Source.objects.create(name="Global Wire", url="https://global.example/rss", publisher_domain="global.example")

    story = Story.objects.create(
        title="Owerri Plane Crash",
        slug="owerri-weight-test",
        first_seen_at=now,
    )
    vec_local = _unit_vec([1.0, 0.0, 0.0])
    vec_global = _unit_vec([0.0, 1.0, 0.0])

    # 5 articles from one local outlet vs 1 article from an independent global outlet
    for i in range(5):
        Article.objects.create(
            source=s1, story=story, title=f"Local follow-up {i}",
            url=f"https://local.example/a{i}", published_date=now,
            independence_group_id="pub:local.example",
            embedding=vec_local,
        )
    Article.objects.create(
        source=s2, story=story, title="Global wire report",
        url="https://global.example/a0", published_date=now,
        independence_group_id="pub:global.example",
        embedding=vec_global,
    )

    centroid = recompute_weighted_centroid(story)
    assert centroid is not None
    # Equal independence-group weighting puts dim 0 and dim 1 equal (~0.707 each)
    # rather than skewed 5:1 toward local.example!
    assert centroid[0] == pytest.approx(centroid[1], abs=1e-3)


@pytest.mark.django_db
def test_digest_article_is_isolated_during_cluster_article():
    now = timezone.now()
    s1 = Source.objects.create(name="Premium Times", url="https://pt.example/rss", publisher_domain="pt.example")
    s2 = Source.objects.create(name="Punch", url="https://punch.example/rss", publisher_domain="punch.example")

    vec = _unit_vec([0.9, 0.2, 0.1])
    existing = Story.objects.create(
        title="Owerri Plane Crash: Four victims named by Keyamo",
        slug="owerri-existing",
        first_seen_at=now,
        embedding=vec,
    )
    Article.objects.create(
        source=s1, story=existing, title=existing.title,
        url="https://pt.example/1", published_date=now, embedding=vec,
    )

    digest_art = Article.objects.create(
        source=s2,
        title="Morning recap: Owerri plane crash kills four, Tinubu to present N68tn budget, other top stories",
        url="https://punch.example/recap",
        published_date=now + timedelta(minutes=15),
        embedding=vec,  # Even with identical vector, digest MUST NOT merge!
    )

    assigned = cluster_article(digest_art)
    assert assigned.id != existing.id
    digest_art.refresh_from_db()
    assert digest_art.content_kind == Article.ContentKind.DIGEST


@pytest.mark.django_db
def test_reconciler_ejects_outliers_merges_splits_and_builds_storylines(settings, monkeypatch):
    monkeypatch.setattr("core.embeddings._active_model_name", None)
    monkeypatch.delenv("EMBEDDING_MODEL", raising=False)
    settings.EMBEDDING_MODEL = "BAAI/bge-small-en-v1.5"
    settings.CLUSTERING_CROSS_ENCODER_ENABLED = False
    settings.CLUSTERING_LLM_JUDGE_ENABLED = False
    now = timezone.now()

    bbc = Source.objects.create(name="BBC News", url="https://bbc.example/rss", publisher_domain="bbc.example")
    st = Source.objects.create(name="The Straits Times", url="https://st.example/rss", publisher_domain="st.example")
    pt = Source.objects.create(name="Premium Times", url="https://pt.example/rss", publisher_domain="pt.example")
    vg = Source.objects.create(name="Vanguard", url="https://vg.example/rss", publisher_domain="vg.example")
    gd = Source.objects.create(name="The Guardian", url="https://gd.example/rss", publisher_domain="gd.example")
    aj = Source.objects.create(name="Al Jazeera", url="https://aj.example/rss", publisher_domain="aj.example")

    # 1. Poisoned cluster: Truck crash (41) wrongly merged with Plane crash (4)
    vec_plane = _unit_vec([1.0, 0.0, 0.0, 0.0])
    vec_truck = _unit_vec([0.92, 0.39, 0.0, 0.0])  # High cosine ~0.92!
    poisoned = Story.objects.create(
        title="Ukrainian pilot among four killed in plane crash near Nigerian airport",
        slug="poisoned-crash",
        first_seen_at=now - timedelta(hours=2),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=vec_plane,
    )
    a_plane_bbc = Article.objects.create(
        source=bbc, story=poisoned,
        title="Ukrainian pilot among four killed in plane crash near Nigerian airport",
        url="https://bbc.example/plane", published_date=now - timedelta(hours=2),
        embedding=vec_plane,
    )
    a_truck_st = Article.objects.create(
        source=st, story=poisoned,
        title="Truck crash kills at least 41 in Nigeria",
        url="https://st.example/truck", published_date=now - timedelta(hours=1),
        embedding=vec_truck,
    )

    # 2. Order-dependently split second cluster of the EXACT same Owerri plane crash
    vec_plane2 = _unit_vec([0.96, 0.0, 0.28, 0.0])
    split_plane = Story.objects.create(
        title="Owerri Plane Crash: Ukrainian pilot, three female crew members killed – Keyamo",
        slug="owerri-split-2",
        first_seen_at=now - timedelta(hours=3),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=vec_plane2,
    )
    Article.objects.create(
        source=pt, story=split_plane,
        title="Owerri Plane Crash: Ukrainian pilot, three female crew members killed – Keyamo",
        url="https://pt.example/plane", published_date=now - timedelta(hours=3),
        embedding=vec_plane2,
    )
    Article.objects.create(
        source=vg, story=split_plane,
        title="FG releases names of four XEJet plane crash victims in Owerri",
        url="https://vg.example/plane", published_date=now - timedelta(hours=2),
        embedding=vec_plane2,
    )

    # 3. Two DISTINCT corroborated atomic stories in the same Cuba macro saga
    vec_cuba_a = _unit_vec([0.0, 0.0, 0.0, 0.90, 0.43])
    vec_cuba_b = _unit_vec([0.0, 0.0, 0.0, 0.65, 0.76])  # cos ~0.91? No: 0.9*0.65+0.43*0.76=0.91; use orthogonal dim
    vec_cuba_a = _unit_vec([0.0, 0.0, 0.0, 0.80, 0.60, 0.0])
    vec_cuba_b = _unit_vec([0.0, 0.0, 0.0, 0.70, 0.0, 0.714])  # cos = 0.56 (same storyline, distinct atomic event!)

    cuba_strikes = Story.objects.create(
        title="Cuba vows defiance after U.S. military strikes",
        slug="cuba-strikes-1",
        first_seen_at=now - timedelta(hours=5),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=vec_cuba_a,
    )
    Article.objects.create(source=gd, story=cuba_strikes, title=cuba_strikes.title, url="https://gd.example/c1", published_date=now - timedelta(hours=5), embedding=vec_cuba_a)
    Article.objects.create(source=aj, story=cuba_strikes, title="Havana condemns US airstrikes on Cuba", url="https://aj.example/c1", published_date=now - timedelta(hours=4), embedding=vec_cuba_a)

    cuba_unsc = Story.objects.create(
        title="UN Security Council to hold emergency meeting on Cuba",
        slug="cuba-unsc-2",
        first_seen_at=now - timedelta(hours=3),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=vec_cuba_b,
    )
    Article.objects.create(source=gd, story=cuba_unsc, title=cuba_unsc.title, url="https://gd.example/c2", published_date=now - timedelta(hours=3), embedding=vec_cuba_b)
    Article.objects.create(source=bbc, story=cuba_unsc, title="UN Security Council calls emergency Cuba session", url="https://bbc.example/c2", published_date=now - timedelta(hours=2), embedding=vec_cuba_b)

    report = reconcile_active_clusters(hours=24, dry_run=False, use_llm_judge=False, build_storylines=True)

    # Pass 1 ejected the Truck crash out of the Plane crash story!
    assert any(s.article_id == a_truck_st.id for s in report.splits)
    a_truck_st.refresh_from_db()
    a_plane_bbc.refresh_from_db()
    assert a_truck_st.story_id != a_plane_bbc.story_id

    # Pass 2 merged the two Owerri plane crash clusters into ONE 3-outlet corroborated cluster!
    assert len(report.merges) >= 1
    assert a_plane_bbc.story.independent_count == 3
    assert a_plane_bbc.story.status == Story.Status.CORROBORATED

    # Pass 3 linked the two distinct Cuba atomic stories under ONE active Storyline!
    cuba_strikes.refresh_from_db()
    cuba_unsc.refresh_from_db()
    assert cuba_strikes.storyline_id is not None
    assert cuba_strikes.storyline_id == cuba_unsc.storyline_id
    assert cuba_strikes.storyline.story_count == 2
    assert "Cuba" in cuba_strikes.storyline.title

    # Audit log captured both split & merge actions
    assert ClusteringDecisionLog.objects.filter(source="reconciler_split").exists()
    assert ClusteringDecisionLog.objects.filter(source="reconciler_merge").exists()


@pytest.mark.django_db
def test_reconciler_calibrates_e5_cosines_to_prevent_false_merges_and_storylines(settings, monkeypatch):
    monkeypatch.setattr("core.embeddings._active_model_name", None)
    monkeypatch.delenv("EMBEDDING_MODEL", raising=False)
    settings.EMBEDDING_MODEL = "Xenova/multilingual-e5-small"
    settings.CLUSTERING_CROSS_ENCODER_ENABLED = False
    settings.CLUSTERING_LLM_JUDGE_ENABLED = False
    now = timezone.now()

    bbc = Source.objects.create(name="BBC E5", url="https://bbce5.example/rss", publisher_domain="bbce5.example")
    gd = Source.objects.create(name="Guardian E5", url="https://gde5.example/rss", publisher_domain="gde5.example")

    # 1. Two unrelated Nigerian stories with raw E5 dot product 0.75
    #    (typical anisotropic InfoNCE background -> calibrated 0.342).
    #    Without E5 calibration they would falsely link into a Storyline (>= 0.70).
    v_ng_a = _unit_vec([1.0, 0.0, 0.0, 0.0, 0.0])
    v_ng_b = _unit_vec([0.75, 0.6614378, 0.0, 0.0, 0.0])

    ng_wind = Story.objects.create(
        title="Nigeria approves offshore wind turbine zone near Lagos",
        slug="ng-wind-e5",
        first_seen_at=now - timedelta(hours=4),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=v_ng_a,
    )
    Article.objects.create(source=bbc, story=ng_wind, title=ng_wind.title, url="https://bbce5.example/ng1", published_date=now - timedelta(hours=4), embedding=v_ng_a)
    Article.objects.create(source=gd, story=ng_wind, title="Lagos offshore wind zone wins Nigeria approval", url="https://gde5.example/ng1", published_date=now - timedelta(hours=3), embedding=v_ng_a)

    ng_cbn = Story.objects.create(
        title="Nigeria central bank unveils digital payment guidelines",
        slug="ng-cbn-e5",
        first_seen_at=now - timedelta(hours=2),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=v_ng_b,
    )
    Article.objects.create(source=bbc, story=ng_cbn, title=ng_cbn.title, url="https://bbce5.example/ng2", published_date=now - timedelta(hours=2), embedding=v_ng_b)
    Article.objects.create(source=gd, story=ng_cbn, title="CBN issues new Nigeria digital payment rules", url="https://gde5.example/ng2", published_date=now - timedelta(hours=1), embedding=v_ng_b)

    # 2. Two genuinely related Cuba saga stories with raw E5 dot product 0.87
    #    (calibrated 0.658 >= 0.55 storyline floor, < 0.84 keyless merge floor),
    #    plus a corroborated sibling member at raw E5 dot product 0.92
    #    (calibrated 0.789 -> must NOT be falsely ejected by double-calibration).
    v_cu_a = _unit_vec([0.0, 0.0, 1.0, 0.0, 0.0])
    v_cu_a_member = _unit_vec([0.0, 0.0, 0.92, 0.0, 0.3919184])
    v_cu_b = _unit_vec([0.0, 0.0, 0.87, 0.4930517, 0.0])

    cuba_strikes = Story.objects.create(
        title="Cuba vows defiance after U.S. military strikes",
        slug="cuba-strikes-e5",
        first_seen_at=now - timedelta(hours=5),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=v_cu_a,
    )
    Article.objects.create(source=bbc, story=cuba_strikes, title=cuba_strikes.title, url="https://bbce5.example/cu1", published_date=now - timedelta(hours=5), embedding=v_cu_a)
    Article.objects.create(source=gd, story=cuba_strikes, title="Havana condemns US airstrikes on Cuba", url="https://gde5.example/cu1", published_date=now - timedelta(hours=4), embedding=v_cu_a_member)

    cuba_unsc = Story.objects.create(
        title="UN Security Council to hold emergency meeting on Cuba",
        slug="cuba-unsc-e5",
        first_seen_at=now - timedelta(hours=3),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        embedding=v_cu_b,
    )
    Article.objects.create(source=bbc, story=cuba_unsc, title=cuba_unsc.title, url="https://bbce5.example/cu2", published_date=now - timedelta(hours=3), embedding=v_cu_b)
    Article.objects.create(source=gd, story=cuba_unsc, title="UN Security Council calls emergency Cuba session", url="https://gde5.example/cu2", published_date=now - timedelta(hours=2), embedding=v_cu_b)

    report = reconcile_active_clusters(hours=24, dry_run=False, use_llm_judge=False, build_storylines=True)

    # No spurious splits (Pass 1 must calibrate once, not twice) and no false merges.
    assert report.splits == []
    assert report.merges == []

    # Only the genuinely cohesive Cuba pair links into a Storyline; unrelated raw-0.75
    # Nigerian stories stay unlinked.
    ng_wind.refresh_from_db()
    ng_cbn.refresh_from_db()
    cuba_strikes.refresh_from_db()
    cuba_unsc.refresh_from_db()
    assert ng_wind.storyline_id is None
    assert ng_cbn.storyline_id is None
    assert cuba_strikes.storyline_id is not None
    assert cuba_strikes.storyline_id == cuba_unsc.storyline_id
    assert report.storylines_active == 1
    assert report.storylines_stories_linked == 2


# ==========================================================================
# P2 — B-Cubed / ARI Metrics, Feedback Flywheel & Storyline API / MCP
# ==========================================================================

def test_bcubed_ari_and_purity_exact_math():
    gold = ["A", "A", "B", "B", "C"]
    # Perfect match (label permutation invariant)
    assert bcubed_metrics(gold, ["x", "x", "y", "y", "z"]) == {"precision": 1.0, "recall": 1.0, "f1": 1.0}
    assert adjusted_rand_index(gold, ["x", "x", "y", "y", "z"]) == 1.0
    assert cluster_purity(gold, ["x", "x", "y", "y", "z"]) == 1.0

    # Over-merged prediction degrades precision & ARI
    merged = ["x", "x", "x", "x", "z"]
    m = bcubed_metrics(gold, merged)
    assert m["precision"] < 0.75
    assert m["recall"] == 1.0
    assert adjusted_rand_index(gold, merged) < 0.6


def test_cluster_waves_benchmark_passes_v6_bcubed_gates():
    if get_embedding_model() is None:
        pytest.skip("fastembed unavailable")
    report = evaluate_cluster_waves()
    assert report["wave_count"] >= 3
    assert report["v6"]["bcubed"]["f1"] >= 0.90
    assert report["v6"]["purity"] >= 0.95
    assert report["v6"]["bcubed"]["f1"] >= report["stage1"]["bcubed"]["f1"]


@pytest.mark.django_db
def test_storylines_api_mcp_and_editorial_feedback_flywheel(client, settings):
    settings.ADMIN_API_KEY = "v6-admin-secret"
    now = timezone.now()
    s1 = Source.objects.create(name="BBC News", url="https://bbc.test/rss", publisher_domain="bbc.test")
    s2 = Source.objects.create(name="The Guardian", url="https://gd.test/rss", publisher_domain="gd.test")

    sl = Storyline.objects.create(
        title="Cuba–United States: Military Strikes",
        slug="cuba-us-military-strikes",
        summary="2 distinct corroborated developments tracked.",
        story_count=2,
        independent_outlet_count=2,
        first_seen_at=now - timedelta(hours=4),
        is_active=True,
    )
    st1 = Story.objects.create(
        title="Cuba vows defiance after U.S. military strikes",
        slug="cuba-defiance-api",
        first_seen_at=now - timedelta(hours=4),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        storyline=sl,
    )
    st2 = Story.objects.create(
        title="UN Security Council emergency meeting on Cuba",
        slug="cuba-unsc-api",
        first_seen_at=now - timedelta(hours=2),
        source_count=2, independent_count=2, status=Story.Status.DEVELOPING,
        storyline=sl,
    )
    Article.objects.create(source=s1, story=st1, title=st1.title, url="https://bbc.test/1", published_date=now - timedelta(hours=4))
    a2 = Article.objects.create(source=s2, story=st1, title="Havana rejects US ultimatum", url="https://gd.test/1", published_date=now - timedelta(hours=3))
    Article.objects.create(source=s1, story=st2, title=st2.title, url="https://bbc.test/2", published_date=now - timedelta(hours=2))
    Article.objects.create(source=s2, story=st2, title="UNSC meets on Cuba crisis", url="https://gd.test/2", published_date=now - timedelta(hours=1))

    # 1. Public Storylines endpoints
    list_res = client.get("/api/v1/storylines")
    assert list_res.status_code == 200
    assert list_res.json()["count"] == 1
    assert list_res.json()["items"][0]["slug"] == sl.slug

    detail_res = client.get(f"/api/v1/storylines/{sl.slug}")
    assert detail_res.status_code == 200
    assert len(detail_res.json()["stories"]) == 2

    # 2. Story detail includes storyline + sibling atomic story
    story_res = client.get(f"/api/v1/stories/{st1.slug}")
    assert story_res.status_code == 200
    story_data = story_res.json()
    assert story_data["storyline"]["slug"] == sl.slug
    assert len(story_data["storyline_stories"]) == 1
    assert story_data["storyline_stories"][0]["slug"] == st2.slug

    # 3. MCP get_story_dossier includes additive storyline context
    from core.mcp import MCPServer
    mcp_res = MCPServer().handle_message({
        "jsonrpc": "2.0",
        "id": 99,
        "method": "tools/call",
        "params": {"name": "get_story_dossier", "arguments": {"slug": st1.slug}},
    })
    dossier = mcp_res["result"]["structuredContent"]
    assert dossier["storyline"]["slug"] == sl.slug
    assert dossier["storyline"]["sibling_stories"][0]["slug"] == st2.slug

    # 4. Editorial split & merge automatically persist gold feedback rows
    split_resp = client.post(
        f"/api/v1/admin/stories/{st1.slug}/split",
        data={"article_ids": [a2.id], "reason": "Distinct editorial reaction"},
        content_type="application/json",
        HTTP_X_ADMIN_KEY="v6-admin-secret",
    )
    assert split_resp.status_code == 200
    new_slug = split_resp.json()["new_story_slug"]

    merge_resp = client.post(
        "/api/v1/admin/stories/merge",
        data={"source_slug": new_slug, "target_slug": st1.slug, "reason": "Verified same event"},
        content_type="application/json",
        HTTP_X_ADMIN_KEY="v6-admin-secret",
    )
    assert merge_resp.status_code == 200

    decisions_resp = client.get(
        "/api/v1/admin/clustering/decisions",
        HTTP_X_ADMIN_KEY="v6-admin-secret",
    )
    assert decisions_resp.status_code == 200
    sources = [e["source"] for e in decisions_resp.json()["entries"]]
    assert "editorial_split" in sources
    assert "editorial_merge" in sources

    # 5. Methodology evals scorecard includes V6 clustering benchmark block
    from django.core.cache import cache

    cache.clear()
    eval_resp = client.get("/api/v1/methodology/evals")
    assert eval_resp.status_code == 200
    cb = eval_resp.json().get("clustering_benchmark")
    assert cb is not None
    assert cb["architecture"] == "v6-hybrid-event-resolution"
    assert cb["pair_benchmark_size"] >= 70
    assert cb["active_storylines"] >= 1
    assert cb["editorial_gold_labels"] >= 2
