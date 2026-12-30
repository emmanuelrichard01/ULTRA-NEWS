"""
Comprehensive unit & integration tests for V7 Frontier Pure-Domain Engines:
  - core.services.epistemics (Hierarchical Subjective Logic + Dempster Conflict K)
  - core.cascade (Directed Information Cascade & Scoop-Origin DAG)
  - core.services.framing (Cross-Newsroom Framing, Omission & Quantitative Discrepancy)
  - core.services.crypto_receipt (Offline-Verifiable Ed25519 + RFC 9162 Merkle Receipts)
"""
from __future__ import annotations

import ast
import copy
import hashlib
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from core.cascade import (
    CascadeArticleInput,
    build_cascade_dag,
    build_story_cascade,
    quote_stripped_containment,
    strip_quotes_and_datelines,
)
from core.services.crypto_receipt import (
    b64url_decode,
    b64url_encode,
    build_issuer_jwks,
    build_merkle_inclusion_proof,
    build_story_receipt,
    build_verification_receipt,
    canonicalize_json,
    compute_key_id,
    compute_leaf_hash,
    compute_merkle_root,
    derive_ed25519_private_key_from_secret,
    get_issuer_jwks,
    load_ed25519_private_key,
    public_key_raw_bytes,
    verify_merkle_inclusion_proof,
    verify_receipt_bundle,
)
from core.services.epistemics import (
    EvidenceInput,
    analyze_scoped_contradiction,
    compute_empirical_bayes_reliability,
    compute_epistemic_opinion,
    detect_scoped_contradiction,
    evaluate_story_epistemics,
)
from core.services.framing import (
    FramingArticleInput,
    build_story_framing_matrix,
    canonicalize_entity,
    compute_framing_matrix,
    compute_hedging_index,
    compute_jsd_base2,
    extract_quantitative_mentions,
)

# =============================================================================
# 0. Clean Architecture Inward-Dependency Verification
# =============================================================================


@pytest.mark.parametrize(
    "rel_path",
    [
        "core/services/epistemics.py",
        "core/cascade.py",
        "core/services/framing.py",
        "core/services/crypto_receipt.py",
    ],
)
def test_pure_domain_modules_have_zero_top_level_django_imports(rel_path: str):
    """All 4 V7 engines keep Django out of module-level imports (Clean Architecture)."""
    backend_root = Path(__file__).resolve().parents[2]
    source = (backend_root / rel_path).read_text(encoding="utf-8")
    tree = ast.parse(source)
    for node in tree.body:
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert not alias.name.startswith("django"), f"{rel_path} imports {alias.name} at top level"
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            assert not mod.startswith("django"), f"{rel_path} imports from {mod} at top level"


# =============================================================================
# 1. Hierarchical Subjective Logic & Conflict Calculus (epistemics.py)
# =============================================================================


class TestEpistemicsEngine:
    def test_empty_evidence_returns_unobserved_vacuity(self):
        res = compute_epistemic_opinion([])
        assert res["belief"] == 0.0
        assert res["disbelief"] == 0.0
        assert res["uncertainty"] == 1.0
        assert res["conflict_k"] == 0.0
        assert res["effective_origins"] == 0.0
        assert res["projected_probability"] == 0.5
        assert res["label"] == "Unobserved on wire"
        assert res["methodology"] == "subjective-logic-abf-cbf-v1"
        assert res["origin_contributions"] == []

    def test_single_non_primary_group_ceiling_caps_belief_at_0_55(self):
        # Firsthand reporting has raw alpha = 0.85 * 1.0 * 1.0 * 0.85 = 0.7225 > 0.55.
        # Conservative single-non-primary ceiling MUST cap belief <= 0.55, u >= 0.45.
        res = compute_epistemic_opinion([
            EvidenceInput(
                article_id=1,
                domain="bbci.co.uk",
                outlet_name="BBC News",
                evidence_class="firsthand_reporting",
                stance="supports",
                cascade_role="true_origin",
            )
        ])
        assert res["belief"] == pytest.approx(0.55, abs=1e-4)
        assert res["disbelief"] == 0.0
        assert res["uncertainty"] == pytest.approx(0.45, abs=1e-4)
        assert res["belief"] + res["disbelief"] + res["uncertainty"] == pytest.approx(1.0, abs=1e-4)
        assert res["conflict_k"] == 0.0
        assert res["effective_origins"] == 1.0
        assert res["label"] == "Single-source — high remaining uncertainty"

    def test_single_primary_document_exceeds_non_primary_ceiling(self):
        # Primary institutional document: alpha = 0.90 * 1.0 * 1.0 * 0.85 = 0.765.
        res = compute_epistemic_opinion([
            EvidenceInput(
                article_id=1,
                domain="ecb.europa.eu",
                outlet_name="European Central Bank",
                source_role="primary_institution",
                source_type="primary",
                evidence_class="primary",
                stance="supports",
                cascade_role="primary_origin",
            )
        ])
        assert res["belief"] == pytest.approx(0.765, abs=1e-3)
        assert res["uncertainty"] == pytest.approx(0.235, abs=1e-3)
        assert res["belief"] > 0.55
        assert res["label"] == "Developing — partial corroboration"

    def test_abf_idempotency_across_50_ap_reprints_never_shrinks_uncertainty(self):
        ap_origin = EvidenceInput(
            article_id=1,
            domain="apnews.com",
            outlet_name="AP News",
            source_role="wire_service",
            evidence_class="secondary_reporting",
            stance="supports",
            cascade_role="true_origin",
            independence_group_id="wire:ap",
            wire_credit="AP",
        )
        baseline = compute_epistemic_opinion([ap_origin])

        # Scenario A: 1 AP origin + 50 explicitly tagged syndicated_wire_copy reprints
        reprints_tagged = [ap_origin] + [
            EvidenceInput(
                article_id=i + 2,
                domain=f"localpaper{i}.example",
                outlet_name=f"Local Paper {i}",
                evidence_class="wire_reprint",
                stance="supports",
                cascade_role="syndicated_wire_copy",
                independence_group_id="wire:ap",
                wire_credit="AP",
                is_syndicated=True,
                parent_article_id=1,
            )
            for i in range(50)
        ]
        fused_tagged = compute_epistemic_opinion(reprints_tagged)
        assert fused_tagged["belief"] == baseline["belief"]
        assert fused_tagged["disbelief"] == baseline["disbelief"]
        assert fused_tagged["uncertainty"] == baseline["uncertainty"]
        assert fused_tagged["conflict_k"] == baseline["conflict_k"] == 0.0
        assert fused_tagged["effective_origins"] == baseline["effective_origins"] == 1.0

        # Scenario B: 50 identical AP copies sharing independence_group_id="wire:ap"
        # even WITHOUT is_syndicated=True (pure ABF idempotency test!)
        fifty_same_group = [
            EvidenceInput(
                article_id=i + 1,
                domain=f"affiliate{i}.example",
                outlet_name=f"Affiliate {i}",
                evidence_class="secondary_reporting",
                stance="supports",
                cascade_role="independent_corroborator",
                independence_group_id="wire:ap",
            )
            for i in range(50)
        ]
        fused_same_group = compute_epistemic_opinion(fifty_same_group)
        assert fused_same_group["belief"] == baseline["belief"]
        assert fused_same_group["uncertainty"] == baseline["uncertainty"]
        assert fused_same_group["effective_origins"] == 1.0

    def test_three_independent_desks_reach_strong_corroboration_via_cbf(self):
        # Hand derivation: 3 secondary newsrooms (alpha = 0.65 * 0.85 = 0.5525).
        # r_g = 2 * 0.5525 / 0.4475 = 2.46927374; R = 3 * r_g = 7.40782123
        # b = R / (R + 2) = 0.7874, u = 2 / (R + 2) = 0.2126.
        items = [
            EvidenceInput(article_id=1, domain="bbci.co.uk", outlet_name="BBC"),
            EvidenceInput(article_id=2, domain="theguardian.com", outlet_name="Guardian"),
            EvidenceInput(article_id=3, domain="aljazeera.com", outlet_name="Al Jazeera"),
        ]
        res = compute_epistemic_opinion(items)
        assert res["belief"] == pytest.approx(0.7874, abs=1e-3)
        assert res["uncertainty"] == pytest.approx(0.2126, abs=1e-3)
        assert res["disbelief"] == 0.0
        assert res["conflict_k"] == 0.0
        assert res["effective_origins"] == 3.0
        assert res["projected_probability"] == pytest.approx(0.7874 + 0.5 * 0.2126, abs=1e-3)
        assert res["label"] == "Strong independent corroboration"

    def test_exact_dempster_conflict_k_and_zadeh_paradox_immunity(self):
        # 1 supporting vs 1 contradicting secondary desk: alpha = 0.5525 each.
        # Exact K = b_1 * d_2 = 0.5525^2 = 0.30525625.
        res_1v1 = compute_epistemic_opinion([
            EvidenceInput(article_id=1, domain="bbci.co.uk", outlet_name="BBC", stance="supports"),
            EvidenceInput(article_id=2, domain="reuters.com", outlet_name="Reuters", stance="contradicts"),
        ])
        assert res_1v1["conflict_k"] == pytest.approx(0.5525 ** 2, abs=1e-3)
        assert res_1v1["belief"] == pytest.approx(res_1v1["disbelief"], abs=1e-4)
        assert res_1v1["label"] == "Contested across independent desks"

        # 2v2 firsthand: low uncertainty u, massive K > 0.80 (never normalized away!)
        res_2v2 = compute_epistemic_opinion([
            EvidenceInput(article_id=1, domain="bbc.co.uk", evidence_class="firsthand", stance="supports"),
            EvidenceInput(article_id=2, domain="nyt.com", evidence_class="firsthand", stance="supports"),
            EvidenceInput(article_id=3, domain="ft.com", evidence_class="firsthand", stance="contradicts"),
            EvidenceInput(article_id=4, domain="wsj.com", evidence_class="firsthand", stance="contradicts"),
        ])
        assert res_2v2["uncertainty"] < 0.12
        assert res_2v2["conflict_k"] > 0.80
        assert res_2v2["label"] == "Contested across independent desks"

        # Zadeh's paradox stress test: extreme high-reliability opposing primary docs
        res_zadeh = compute_epistemic_opinion([
            EvidenceInput(
                article_id=1, domain="gov-a.example", evidence_class="primary",
                reliability=1.0, stance="supports",
            ),
            EvidenceInput(
                article_id=2, domain="gov-b.example", evidence_class="primary",
                reliability=1.0, stance="contradicts",
            ),
        ])
        assert math.isfinite(res_zadeh["belief"])
        assert math.isfinite(res_zadeh["conflict_k"])
        assert res_zadeh["conflict_k"] == pytest.approx(0.90 * 0.90, abs=1e-3)
        assert res_zadeh["belief"] + res_zadeh["disbelief"] + res_zadeh["uncertainty"] == pytest.approx(1.0, abs=1e-4)

        # 4 supporting vs 1 contradicting -> "Corroborated with active dispute"
        res_4v1 = compute_epistemic_opinion([
            EvidenceInput(article_id=1, domain="a.example", stance="supports"),
            EvidenceInput(article_id=2, domain="b.example", stance="supports"),
            EvidenceInput(article_id=3, domain="c.example", stance="supports"),
            EvidenceInput(article_id=4, domain="d.example", stance="supports"),
            EvidenceInput(article_id=5, domain="e.example", stance="contradicts"),
        ])
        assert res_4v1["conflict_k"] > 0.25
        assert res_4v1["belief"] > 0.60
        assert res_4v1["label"] == "Corroborated with active dispute"

    def test_parent_organization_sibling_discount_and_diacritic_matching(self):
        # 4 Condé Nast siblings (mixing accented "Condé Nast" and "Conde Nast"):
        # alpha_org = 1.0, 0.25, 0.125, 0.0625 -> sum = 1.4375 (< 1.50!).
        siblings = compute_epistemic_opinion([
            EvidenceInput(article_id=1, domain="wired.com", outlet_name="Wired", parent_organization="Condé Nast"),
            EvidenceInput(article_id=2, domain="arstechnica.com", outlet_name="Ars", parent_organization="Conde Nast"),
            EvidenceInput(article_id=3, domain="vanityfair.com", outlet_name="VF", parent_organization="Condé Nast"),
            EvidenceInput(article_id=4, domain="newyorker.com", outlet_name="TNY", parent_organization="Condé Nast"),
        ])
        two_independent = compute_epistemic_opinion([
            EvidenceInput(article_id=1, domain="wired.com", outlet_name="Wired", parent_organization="Condé Nast"),
            EvidenceInput(article_id=2, domain="bbci.co.uk", outlet_name="BBC", parent_organization="BBC"),
        ])
        assert siblings["effective_origins"] == pytest.approx(1.4375, abs=1e-4)
        assert siblings["belief"] <= 0.55  # Still only 1 independent corporate org!
        assert siblings["uncertainty"] >= 0.45
        assert siblings["belief"] < two_independent["belief"]
        assert siblings["effective_origins"] < two_independent["effective_origins"]

        # Verify exact alpha_org decay in origin_contributions
        alphas = [c["alpha"] for c in siblings["origin_contributions"]]
        base = 0.65 * 0.85
        assert alphas[0] == pytest.approx(base * 1.0, abs=1e-4)
        assert alphas[1] == pytest.approx(base * 0.25, abs=1e-4)
        assert alphas[2] == pytest.approx(base * 0.125, abs=1e-4)
        assert alphas[3] == pytest.approx(base * 0.0625, abs=1e-4)

    def test_secondary_citations_and_retractions_never_inflate_corroboration(self):
        # 1 NYT origin + 8 secondary citations pointing to NYT -> 1.0 effective origin!
        nyt = EvidenceInput(
            article_id=10, domain="nytimes.com", outlet_name="NYT",
            evidence_class="firsthand", cascade_role="true_origin",
        )
        base = compute_epistemic_opinion([nyt])
        with_pickups = compute_epistemic_opinion(
            [nyt]
            + [
                EvidenceInput(
                    article_id=100 + i,
                    domain=f"pickup{i}.example",
                    outlet_name=f"Pickup {i}",
                    cascade_role="secondary_citation",
                    parent_article_id=10,
                )
                for i in range(8)
            ]
        )
        assert with_pickups["effective_origins"] == 1.0
        assert with_pickups["belief"] == base["belief"]
        assert with_pickups["uncertainty"] == base["uncertainty"]

        # 5 outlets citing unmonitored WSJ -> 1 discounted external group (eff = 0.20)
        ext_pickups = compute_epistemic_opinion([
            EvidenceInput(
                article_id=i,
                domain=f"blog{i}.example",
                outlet_name=f"Blog {i}",
                cascade_role="secondary_citation",
                external_parent_id="ext:wsj",
            )
            for i in range(5)
        ])
        assert ext_pickups["effective_origins"] == pytest.approx(0.20, abs=1e-4)
        assert ext_pickups["uncertainty"] > 0.85

        # Retracted report yields zero belief ("Unobserved on wire")
        retracted = compute_epistemic_opinion([
            EvidenceInput(article_id=1, domain="oops.example", cascade_role="retracted", is_retracted=True)
        ])
        assert retracted["belief"] == 0.0
        assert retracted["uncertainty"] == 1.0
        assert retracted["label"] == "Unobserved on wire"

    def test_empirical_bayes_reliability_clamping(self):
        assert compute_empirical_bayes_reliability() == 0.85
        assert compute_empirical_bayes_reliability(reliability=0.10) == 0.55
        assert compute_empirical_bayes_reliability(reliability=1.50) == 1.0
        shrunk = compute_empirical_bayes_reliability(corroborated_count=10, total_count=10)
        assert 0.85 < shrunk < 0.95

    def test_scoped_contradiction_blocks_false_positives_and_catches_real_conflicts(self):
        # FALSE POSITIVES MUST RETURN False!
        assert (
            detect_scoped_contradiction(
                "Minister John Okafor arrested in Abuja on fraud charges",
                "John Okafor arrested in Abuja after he denied corruption charges in court",
                "Prosecutors detained Okafor Monday despite his lawyers saying he denied all charges.",
            )
            is False
        )
        assert (
            detect_scoped_contradiction(
                "Parliament passed the $2B energy reform bill",
                "Parliament passed the $2B energy bill after lawmakers rejected opposition proposal",
                "Senators rejected an opposition proposal to delay implementation by two years.",
            )
            is False
        )
        assert (
            detect_scoped_contradiction(
                "Central Bank of Nigeria raised interest rates to 27%",
                "Central Bank of Nigeria raised interest rates to 27% as analysts dismissed recession fears",
                "Governor defended the 27% policy rate in Abuja.",
            )
            is False
        )
        # Compatible interval ("at least 40" vs "45") is NOT a contradiction!
        assert (
            detect_scoped_contradiction(
                "At least 40 people killed in Kaduna market explosion",
                "Emergency officials say 45 people killed in Kaduna market explosion",
            )
            is False
        )
        # Unrelated subject negation is NOT a contradiction!
        assert (
            detect_scoped_contradiction(
                "NASA launched Europa Clipper probe",
                "Local city council did not approve zoning permit for downtown mall",
            )
            is False
        )

        # TRUE POSITIVES MUST RETURN True!
        neg = analyze_scoped_contradiction(
            "Senator Adebayo resigned from cabinet in Abuja",
            "Senator Adebayo denies resigning from cabinet",
            "Spokesperson said Senator Adebayo did not resign and remains at his desk.",
        )
        assert neg.is_contradiction is True
        assert neg.kind in ("predicate_negation", "antonym_conflict")

        meta = analyze_scoped_contradiction(
            "Airstrike hit northern refinery in Port Harcourt",
            "Military officials refute reports that airstrike hit Port Harcourt refinery",
            "Commanders called reports false and said no evidence of an attack exists.",
        )
        assert meta.is_contradiction is True
        assert meta.kind == "meta_refutation"

        antonym = analyze_scoped_contradiction(
            "Central Bank raised benchmark interest rates by 50 basis points",
            "Central Bank kept unchanged benchmark interest rates at policy meeting",
        )
        assert antonym.is_contradiction is True
        assert antonym.kind == "antonym_conflict"

        num_clash = analyze_scoped_contradiction(
            "At least 45 civilians killed in Kaduna market explosion",
            "Hospital officials confirm 12 civilians killed in Kaduna market explosion",
        )
        assert num_clash.is_contradiction is True
        assert num_clash.kind == "numeric_conflict"

        pct_clash = analyze_scoped_contradiction(
            "European Central Bank raised policy rate to 4.5%",
            "European Central Bank policy rate stood at 3.25% after meeting",
        )
        assert pct_clash.is_contradiction is True
        assert pct_clash.kind == "numeric_conflict"


# =============================================================================
# 2. Directed Information Cascade & Scoop-Origin DAG (cascade.py)
# =============================================================================


class TestCascadeEngine:
    def test_empty_and_single_article_clusters_are_safe(self):
        empty = build_cascade_dag([])
        assert empty["schema_version"] == "cascade-v1"
        assert empty["true_origin_article_id"] is None
        assert empty["nodes"] == []
        assert empty["edges"] == []
        assert empty["collapsed_wire_count"] == 0
        assert empty["independent_origin_count"] == 0

        single = build_cascade_dag([
            CascadeArticleInput(
                article_id=42, domain="bbci.co.uk", outlet_name="BBC News",
                title="Breaking event", excerpt="Details emerging.",
            )
        ])
        assert single["true_origin_article_id"] == 42
        assert single["nodes"][0]["cascade_role"] == "true_origin"
        assert single["independent_origin_count"] == 1

    def test_quote_stripped_containment_ignores_shared_press_release_quotes(self):
        official_quote = (
            '"The Monetary Policy Committee has decided unanimously to maintain tight '
            'liquidity conditions across commercial banks until core inflation falls '
            'sustainably below fifteen percent over two consecutive quarters."'
        )
        desk_a = (
            f"Lagos bond traders braced for higher yields after policymakers spoke Monday. "
            f"The governor stated {official_quote} Analysts at Stanbic noted sovereign spreads narrowed."
        )
        desk_b = (
            f"Abuja parliamentarians welcomed the steady currency posture following talks. "
            f"In a written release the central bank declared {official_quote} "
            f"Small manufacturers warned borrowing costs remain elevated nationwide."
        )
        stripped = strip_quotes_and_datelines(desk_a)
        assert "Monetary Policy Committee" not in stripped
        c_val, _ = quote_stripped_containment(desk_b, desk_a)
        assert c_val < 0.15

        t0 = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)
        dag = build_cascade_dag([
            CascadeArticleInput(
                article_id=1, domain="nairametrics.com", outlet_name="Nairametrics",
                title="Lagos bond yields climb on tight liquidity", body_text=desk_a, published_at=t0,
            ),
            CascadeArticleInput(
                article_id=2, domain="premiumtimesng.com", outlet_name="Premium Times",
                title="Manufacturers warn over high borrowing costs", body_text=desk_b,
                published_at=t0 + timedelta(minutes=20),
            ),
        ])
        by_id = {n["article_id"]: n for n in dag["nodes"]}
        assert by_id[1]["cascade_role"] == "true_origin"
        assert by_id[2]["cascade_role"] == "independent_corroborator"
        assert dag["collapsed_wire_count"] == 0
        assert dag["independent_origin_count"] == 2

    def test_high_unquoted_containment_flags_syndicated_wire_copy(self):
        t0 = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)
        wire_prose = (
            "Diplomats from twelve nations agreed on Friday to extend humanitarian corridors "
            "across the northern border region for another ninety days following marathon "
            "overnight negotiations mediated by international envoys in Geneva. Convoys "
            "carrying medical supplies and fuel are expected to cross before dusk."
        )
        trimmed_copy = (
            "Diplomats from twelve nations agreed on Friday to extend humanitarian corridors "
            "across the northern border region for another ninety days following marathon "
            "overnight negotiations mediated by international envoys in Geneva."
        )
        dag = build_cascade_dag([
            CascadeArticleInput(
                article_id=1, domain="apnews.com", outlet_name="AP News",
                title="Diplomats extend corridors", body_text=wire_prose, published_at=t0,
            ),
            CascadeArticleInput(
                article_id=2, domain="localdaily.example", outlet_name="Local Daily",
                title="Diplomats extend corridors", body_text=trimmed_copy,
                published_at=t0 + timedelta(minutes=8),
            ),
        ])
        by_id = {n["article_id"]: n for n in dag["nodes"]}
        assert by_id[1]["cascade_role"] == "true_origin"
        assert by_id[2]["cascade_role"] == "syndicated_wire_copy"
        assert by_id[2]["parent_article_id"] == 1
        assert by_id[2]["containment_score"] >= 0.55
        assert dag["collapsed_wire_count"] == 1
        assert dag["independent_origin_count"] == 1

    def test_explicit_attribution_overrides_clock_skew_timestamp_order(self):
        t0 = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)
        # Outlet B has an EARLIER timestamp (clock skew) yet explicitly cites Outlet A!
        dag = build_cascade_dag([
            CascadeArticleInput(
                article_id=10, domain="bbci.co.uk", outlet_name="BBC News",
                title="Tech merger talks advance",
                excerpt="First reported by Financial Times, two European chipmakers are nearing a merger.",
                published_at=t0,
            ),
            CascadeArticleInput(
                article_id=11, domain="ft.com", outlet_name="Financial Times",
                title="European chipmakers near landmark merger",
                excerpt="Exclusive talks between the two semiconductor groups entered final stages.",
                published_at=t0 + timedelta(minutes=11),
            ),
        ])
        by_id = {n["article_id"]: n for n in dag["nodes"]}
        assert dag["true_origin_article_id"] == 11
        assert by_id[11]["cascade_role"] == "true_origin"
        assert by_id[10]["cascade_role"] == "secondary_citation"
        assert by_id[10]["parent_article_id"] == 11
        assert any(e["from_id"] == 11 and e["to_id"] == 10 and e["relation"] == "secondary_citation" for e in dag["edges"])

    def test_external_unmonitored_scoop_creates_virtual_origin_node(self):
        t0 = datetime(2026, 12, 29, 12, 0, tzinfo=timezone.utc)
        dag = build_cascade_dag([
            CascadeArticleInput(
                article_id=1, domain="bbci.co.uk", outlet_name="BBC News",
                title="Regulator opens antitrust probe into cloud vendor",
                excerpt="According to The Wall Street Journal, investigators issued subpoenas Monday.",
                published_at=t0,
            ),
            CascadeArticleInput(
                article_id=2, domain="theguardian.com", outlet_name="The Guardian",
                title="Antitrust probe targets major cloud provider",
                excerpt='Details were shared in <a href="https://www.wsj.com/tech/probe-123">this report</a>.',
                published_at=t0 + timedelta(minutes=15),
            ),
            CascadeArticleInput(
                article_id=3, domain="reuters.com", outlet_name="Reuters",
                title="Cloud vendor confirms receipt of antitrust inquiry",
                excerpt="Company spokesperson confirmed to Reuters our reporters' independent inquiry.",
                published_at=t0 + timedelta(minutes=30),
            ),
        ])
        ext_by_id = {e["id"]: e for e in dag["external_origins"]}
        assert "ext:wsj" in ext_by_id
        assert set(ext_by_id["ext:wsj"]["cited_by_article_ids"]) == {1, 2}

        by_id = {n["article_id"]: n for n in dag["nodes"]}
        # BBC & Guardian are secondary citations of ext:wsj; Reuters is true_origin among monitored!
        assert by_id[1]["cascade_role"] == "secondary_citation"
        assert by_id[1]["external_parent_id"] == "ext:wsj"
        assert by_id[2]["cascade_role"] == "secondary_citation"
        assert by_id[2]["external_parent_id"] == "ext:wsj"
        assert by_id[3]["cascade_role"] == "true_origin"
        assert dag["true_origin_article_id"] == 3

    def test_wire_datelines_primary_origin_and_shared_parent_edges(self):
        t0 = datetime(2026, 12, 29, 8, 0, tzinfo=timezone.utc)
        dag = build_cascade_dag([
            CascadeArticleInput(
                article_id=1, domain="ecb.europa.eu", outlet_name="ECB",
                source_role="primary_institution", source_type="primary",
                title="ECB monetary policy decision", excerpt="Governing Council held rates steady.",
                published_at=t0,
            ),
            CascadeArticleInput(
                article_id=2, domain="apnews.com", outlet_name="AP News",
                title="FRANKFURT (AP) — ECB holds rates", excerpt="FRANKFURT (AP) — Rate pause announced.",
                published_at=t0 + timedelta(minutes=5),
            ),
            CascadeArticleInput(
                article_id=3, domain="paper1.example", outlet_name="Paper 1",
                title="ECB holds rates", excerpt="FRANKFURT (AP) — Rate pause announced.",
                published_at=t0 + timedelta(minutes=10),
            ),
            CascadeArticleInput(
                article_id=4, domain="wired.com", outlet_name="Wired",
                parent_organization="Condé Nast",
                title="Fintech shares climb on ECB decision", excerpt="European fintechs rallied.",
                published_at=t0 + timedelta(minutes=25),
            ),
            CascadeArticleInput(
                article_id=5, domain="arstechnica.com", outlet_name="Ars Technica",
                parent_organization="Conde Nast",
                title="Chipmakers react to ECB policy hold", excerpt="Semiconductor stocks edged higher.",
                published_at=t0 + timedelta(minutes=40),
            ),
        ])
        by_id = {n["article_id"]: n for n in dag["nodes"]}
        assert by_id[1]["cascade_role"] == "primary_origin"
        assert by_id[2]["cascade_role"] == "independent_corroborator"
        assert by_id[3]["cascade_role"] == "syndicated_wire_copy"
        assert by_id[3]["parent_article_id"] == 2
        assert dag["collapsed_wire_count"] == 1
        assert any(
            e["from_id"] == 4 and e["to_id"] == 5 and e["relation"] == "shared_parent"
            for e in dag["edges"]
        )


# =============================================================================
# 3. Framing, Omission & Quantitative Discrepancy Engine (framing.py)
# =============================================================================


def _filler_words(count: int, seed_word: str = "economic") -> str:
    base = [
        "markets", "reacted", "calmly", "across", "trading", "floors", "while",
        "investors", "assessed", "liquidity", "conditions", "during", "morning",
        "sessions", "ahead", "of", "quarterly", "briefings", "and", seed_word,
    ]
    return " ".join(base[i % len(base)] for i in range(count))


class TestFramingEngine:
    def test_empty_and_single_desk_return_valid_matrix(self):
        empty = compute_framing_matrix([])
        assert empty["schema_version"] == "framing-v1"
        assert empty["desks"] == []
        assert empty["entities"] == []
        assert empty["numeric_discrepancies"] == []

        single = compute_framing_matrix([
            FramingArticleInput(
                article_id=1, domain="bbci.co.uk", outlet_name="BBC News",
                region="europe", title="Federal Reserve holds rates steady",
                excerpt="The Fed confirmed benchmark rates remain unchanged.",
            )
        ])
        assert single["cluster_jsd_mean"] == 0.0
        assert len(single["desks"]) == 1
        assert single["desks"][0]["jsd_from_mean"] == 0.0

    def test_length_matched_paywall_guard_marks_snippet_desk_not_comparable(self):
        lead = "Central Bank of Nigeria kept policy rates steady in Abuja on Tuesday amid inflation concerns."
        deep_para = (
            f"{lead} {_filler_words(110)}. "
            "Later in the briefing, officials highlighted Dangote Refinery exports and Dangote Refinery "
            "foreign exchange inflows alongside port upgrades. "
            f"{_filler_words(100)}."
        )
        deep_without_dangote = (
            f"{lead} {_filler_words(110)}. "
            "Later in the briefing, officials highlighted treasury bill auctions and sovereign bond yields. "
            f"{_filler_words(100)}."
        )

        # Case A: 2 full-body desks mention Dangote Refinery deep in body + 1 paywalled FT snippet
        # -> FT MUST be marked "not_comparable", NOT "omitted", and omission_flagged MUST be False!
        res_paywall = compute_framing_matrix([
            FramingArticleInput(
                article_id=1, domain="bbci.co.uk", outlet_name="BBC News",
                region="europe", title="Central Bank of Nigeria holds policy rate",
                body_text=deep_para,
            ),
            FramingArticleInput(
                article_id=2, domain="premiumtimesng.com", outlet_name="Premium Times",
                region="africa", title="CBN holds policy rate in Abuja",
                body_text=deep_para,
            ),
            FramingArticleInput(
                article_id=3, domain="ft.com", outlet_name="Financial Times",
                region="europe", title="Central Bank of Nigeria pauses rate cycle",
                excerpt=lead,
                skip_deep_fetch=True,
            ),
        ])
        assert res_paywall["comparison_scope"] == "headline_and_lead"
        desks_by_dom = {d["domain"]: d for d in res_paywall["desks"]}
        assert desks_by_dom["bbci.co.uk"]["scope"] == "full_body"
        assert desks_by_dom["premiumtimesng.com"]["scope"] == "full_body"
        assert desks_by_dom["ft.com"]["scope"] == "headline_and_lead"

        dangote_row = next(e for e in res_paywall["entities"] if e["entity"] == "Dangote Refinery")
        assert dangote_row["cells"]["ft.com"]["status"] == "not_comparable"
        assert dangote_row["cells"]["bbci.co.uk"]["status"] in ("mentioned", "foregrounded")
        assert dangote_row["omission_flagged"] is False

        # Case B: Add a 3rd full-body desk that genuinely omits Dangote Refinery -> flagged!
        res_real_omission = compute_framing_matrix([
            FramingArticleInput(
                article_id=1, domain="bbci.co.uk", outlet_name="BBC News",
                region="europe", title="Central Bank of Nigeria holds policy rate",
                body_text=deep_para,
            ),
            FramingArticleInput(
                article_id=2, domain="premiumtimesng.com", outlet_name="Premium Times",
                region="africa", title="CBN holds policy rate in Abuja",
                body_text=deep_para,
            ),
            FramingArticleInput(
                article_id=3, domain="ft.com", outlet_name="Financial Times",
                region="europe", title="Central Bank of Nigeria pauses rate cycle",
                excerpt=lead,
                skip_deep_fetch=True,
            ),
            FramingArticleInput(
                article_id=4, domain="theguardian.com", outlet_name="The Guardian",
                region="europe", title="Central Bank of Nigeria pauses rate cycle",
                body_text=deep_without_dangote,
            ),
        ])
        dangote_row_2 = next(e for e in res_real_omission["entities"] if e["entity"] == "Dangote Refinery")
        assert dangote_row_2["cells"]["ft.com"]["status"] == "not_comparable"
        assert dangote_row_2["cells"]["theguardian.com"]["status"] == "omitted"
        assert dangote_row_2["omission_flagged"] is True

    def test_entity_alias_normalization_and_regional_jsd_divergence(self):
        assert canonicalize_entity("Fed") == "Federal Reserve"
        assert canonicalize_entity("U.S.") == "United States"
        assert canonicalize_entity("UK") == "United Kingdom"
        assert canonicalize_entity("U.N.") == "United Nations"
        assert canonicalize_entity("EU") == "European Union"
        assert canonicalize_entity("Kiev") == "Kyiv"
        assert canonicalize_entity("CBN") == "Central Bank of Nigeria"

        # Identical canonical entities expressed with different aliases -> zero divergence!
        same = compute_framing_matrix([
            FramingArticleInput(
                article_id=1, domain="a.example", outlet_name="A", region="americas",
                title="Fed and U.S. officials brief U.N. on Kyiv aid",
                excerpt="The Fed coordinated with UK and EU envoys.",
            ),
            FramingArticleInput(
                article_id=2, domain="b.example", outlet_name="B", region="europe",
                title="Federal Reserve and United States officials brief United Nations on Kiev aid",
                excerpt="The Federal Reserve coordinated with United Kingdom and European Union envoys.",
            ),
        ])
        assert same["cluster_jsd_mean"] == pytest.approx(0.0, abs=1e-4)

        # Regional framing split: Africa desks foreground ECOWAS & Lagos; Europe foregrounds Brussels & NATO
        split = compute_framing_matrix([
            FramingArticleInput(
                article_id=1, domain="premiumtimesng.com", outlet_name="Premium Times", region="africa",
                title="ECOWAS trade summit opens in Lagos with Central Bank of Nigeria",
                excerpt="ECOWAS and Lagos port authorities discussed regional corridors.",
            ),
            FramingArticleInput(
                article_id=2, domain="bbci.co.uk", outlet_name="BBC News", region="europe",
                title="European Union energy ministers meet NATO delegates in Brussels",
                excerpt="Brussels diplomats reviewed NATO maritime patrols and European Union tariffs.",
            ),
        ])
        assert 0.0 < split["cluster_jsd_mean"] <= 1.0
        assert len(split["regional_divergence"]) == 1
        reg = split["regional_divergence"][0]
        assert reg["region_a"] == "africa" and reg["region_b"] == "europe"
        assert reg["jsd"] > 0.3
        assert "ECOWAS" in reg["only_in_a"]
        assert "NATO" in reg["only_in_b"]

    def test_unit_normalized_quantitative_discrepancies_and_interval_compatibility(self):
        # Verify parser handles currencies, scales, %, intervals
        parsed = extract_quantitative_mentions(
            "Federal Reserve committed $1.2B while European Union pledged €450M and 42% voted yes; "
            "at least 40 killed and about 350 troops deployed."
        )
        by_unit = {m.unit_class: m for m in parsed}
        assert by_unit["currency_usd"].normalized == pytest.approx(1.2e9)
        assert by_unit["currency_eur"].normalized == pytest.approx(4.5e8)
        assert by_unit["percent"].normalized == pytest.approx(42.0)
        assert by_unit["casualties_killed"].low_bound == 40.0
        assert math.isinf(by_unit["casualties_killed"].high_bound)
        assert by_unit["personnel"].low_bound == pytest.approx(315.0)
        assert by_unit["personnel"].high_bound == pytest.approx(385.0)

        # Disjoint clash: 14 killed vs 22 killed AND $1.2B vs $450M -> BOTH flagged;
        # compatible intervals ("at least 40" vs "48") and distinct currency (€450M vs $1.2B) NOT falsely flagged!
        clash = compute_framing_matrix([
            FramingArticleInput(
                article_id=1, domain="bbc.co.uk", outlet_name="BBC", region="europe",
                title="Kaduna market explosion leaves 14 killed",
                excerpt="World Bank pledged $1.2B for Kaduna reconstruction as about 350 troops secured roads.",
            ),
            FramingArticleInput(
                article_id=2, domain="aljazeera.com", outlet_name="Al Jazeera", region="middle-east",
                title="Kaduna market explosion leaves 22 killed",
                excerpt="World Bank pledged $450M for Kaduna reconstruction as 360 troops secured roads.",
            ),
        ])
        discs = {(d["unit_class"], d["anchor"]): d for d in clash["numeric_discrepancies"]}
        assert ("casualties_killed", "Kaduna") in discs
        assert discs[("casualties_killed", "Kaduna")]["relative_spread"] == pytest.approx((22 - 14) / 22, abs=1e-3)
        assert ("currency_usd", "World Bank") in discs
        assert discs[("currency_usd", "World Bank")]["relative_spread"] == pytest.approx((1.2e9 - 4.5e8) / 1.2e9, abs=1e-3)
        # "about 350 troops" ([315, 385]) overlaps "360 troops" -> must NOT be flagged!
        assert all(d["unit_class"] != "personnel" for d in clash["numeric_discrepancies"])

        # Compatible lower-bound interval ("at least 40" vs "48") and distinct currencies
        compat = compute_framing_matrix([
            FramingArticleInput(
                article_id=1, domain="a.example", outlet_name="A",
                title="Kaduna blast kills at least 40",
                excerpt="European Union offered €450M in aid.",
            ),
            FramingArticleInput(
                article_id=2, domain="b.example", outlet_name="B",
                title="Kaduna blast kills 48",
                excerpt="European Union cited $1.2B global fund.",
            ),
        ])
        assert compat["numeric_discrepancies"] == []

    def test_hedging_index_spread_bounds_and_polarity(self):
        hedged = compute_hedging_index(
            "Officials allegedly claimed an unconfirmed strike could reportedly appear to have hit the depot."
        )
        assertive = compute_hedging_index(
            "Investigators confirmed, proved, established, and officially verified the strike."
        )
        assert 0.5 < hedged <= 1.0
        assert -1.0 <= assertive < -0.5
        assert compute_hedging_index("") == 0.0

        # Base-2 JSD sanity check: identical distributions -> 0, disjoint -> 1
        assert compute_jsd_base2({"a": 1.0, "b": 0.0}, {"a": 1.0, "b": 0.0}, ["a", "b"]) == pytest.approx(0.0)
        assert compute_jsd_base2({"a": 1.0, "b": 0.0}, {"a": 0.0, "b": 1.0}, ["a", "b"]) == pytest.approx(1.0)


# =============================================================================
# 4. Offline-Verifiable Ed25519 + RFC 9162 Merkle Receipts (crypto_receipt.py)
# =============================================================================


class TestCryptoReceiptEngine:
    def test_jcs_canonicalization_rules(self):
        obj = {"z": 1.0, "a": -0.0, "m": [2.0, 0.75, True, None, "café"]}
        canon = canonicalize_json(obj)
        assert canon == '{"a":0,"m":[2,0.75,true,null,"café"],"z":1}'

        with pytest.raises(ValueError):
            canonicalize_json({"bad": float("nan")})
        with pytest.raises(ValueError):
            canonicalize_json({"bad": float("inf")})

    def test_rfc_9162_domain_separation_odd_leaf_split_and_inclusion_proofs(self):
        # Empty tree -> SHA256(b"")
        assert compute_merkle_root([]) == hashlib.sha256(b"").hexdigest()

        # Verify leaf domain separation (0x00) vs internal node (0x01)
        h0 = compute_leaf_hash("article", "article:1", {"domain": "bbci.co.uk"})
        h1 = compute_leaf_hash("article", "article:2", {"domain": "reuters.com"})
        h2 = compute_leaf_hash("coverage_health", "coverage_health", {"healthy_sources": 95, "degraded_sources": []})
        expected_h0 = hashlib.sha256(
            b"\x00" + canonicalize_json({"data": {"domain": "bbci.co.uk"}, "id": "article:1", "kind": "article"}).encode("utf-8")
        ).hexdigest()
        assert h0 == expected_h0

        # n == 1 -> leaf hash itself
        assert compute_merkle_root([h0]) == h0

        # n == 3 -> RFC 9162 split k=2: H(0x01 || H(0x01 || h0 || h1) || h2) (NO duplicate-last!)
        left_01 = hashlib.sha256(b"\x01" + bytes.fromhex(h0) + bytes.fromhex(h1)).digest()
        expected_root_3 = hashlib.sha256(b"\x01" + left_01 + bytes.fromhex(h2)).hexdigest()
        dup_last_wrong = hashlib.sha256(
            b"\x01" + left_01 + hashlib.sha256(b"\x01" + bytes.fromhex(h2) + bytes.fromhex(h2)).digest()
        ).hexdigest()
        assert compute_merkle_root([h0, h1, h2]) == expected_root_3
        assert expected_root_3 != dup_last_wrong

        # Exhaustive inclusion proof check for n = 1..9 across every leaf index
        all_leaves = [compute_leaf_hash("article", f"a:{i}", {"i": i}) for i in range(9)]
        for n in range(1, 10):
            subset = all_leaves[:n]
            root = compute_merkle_root(subset)
            for idx in range(n):
                proof = build_merkle_inclusion_proof(subset, idx)
                assert verify_merkle_inclusion_proof(subset[idx], proof, root) is True
                # Tampering with leaf hash MUST fail inclusion verification
                bad_leaf = compute_leaf_hash("article", f"a:{idx}", {"i": idx + 999})
                assert verify_merkle_inclusion_proof(bad_leaf, proof, root) is False

    def test_hkdf_key_derivation_key_loaders_and_jwks_format(self):
        k1 = derive_ed25519_private_key_from_secret("test-secret-key-alpha")
        k2 = derive_ed25519_private_key_from_secret("test-secret-key-alpha")
        k3 = derive_ed25519_private_key_from_secret("test-secret-key-beta")
        assert public_key_raw_bytes(k1) == public_key_raw_bytes(k2)
        assert public_key_raw_bytes(k1) != public_key_raw_bytes(k3)

        # Round-trip PEM, hex, and base64url loaders
        raw_priv = k1.private_bytes(
            encoding=serialization.Encoding.Raw,
            format=serialization.PrivateFormat.Raw,
            encryption_algorithm=serialization.NoEncryption(),
        )
        pem_priv = k1.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        ).decode("utf-8")

        for encoded in (raw_priv.hex(), b64url_encode(raw_priv), pem_priv):
            loaded = load_ed25519_private_key(encoded)
            assert public_key_raw_bytes(loaded) == public_key_raw_bytes(k1)

        jwks = build_issuer_jwks(k1)
        assert jwks["issuer"] == "ultra-news"
        assert jwks["schema_version"] == "ultranews-issuer-v1"
        assert len(jwks["keys"]) == 1
        jwk = jwks["keys"][0]
        assert jwk["kty"] == "OKP"
        assert jwk["crv"] == "Ed25519"
        assert jwk["alg"] == "EdDSA"
        assert jwk["use"] == "sig"
        assert jwk["kid"] == compute_key_id(public_key_raw_bytes(k1))
        assert len(b64url_decode(jwk["x"])) == 32

    def test_receipt_sign_verify_and_all_tamper_vectors_rejected(self):
        priv = Ed25519PrivateKey.generate()
        other_priv = Ed25519PrivateKey.generate()
        pub_b64 = b64url_encode(public_key_raw_bytes(priv))
        other_pub_b64 = b64url_encode(public_key_raw_bytes(other_priv))

        receipt = build_verification_receipt(
            subject_type="story",
            subject_id="cbn-holds-rate",
            story_slug="cbn-holds-rate",
            title="Central Bank of Nigeria holds policy rate steady",
            evaluated_at=datetime(2026, 12, 29, 20, 0, tzinfo=timezone.utc),
            epistemic={
                "belief": 0.7874,
                "disbelief": 0.0,
                "uncertainty": 0.2126,
                "conflict_k": 0.0,
                "effective_origins": 3.0,
                "projected_probability": 0.8937,
                "label": "Strong independent corroboration",
            },
            articles=[
                {
                    "article_id": 1,
                    "canonical_url": "https://bbci.co.uk/news/1",
                    "content_hash": "a" * 64,
                    "domain": "bbci.co.uk",
                    "outlet_name": "BBC News",
                    "published_at": "2026-12-29T18:00:00+00:00",
                    "is_syndicated": False,
                    "independence_group_id": "pub:bbci.co.uk",
                    "cascade_role": "true_origin",
                },
                {
                    "article_id": 2,
                    "canonical_url": "https://reuters.com/world/2",
                    "content_hash": "b" * 64,
                    "domain": "reuters.com",
                    "outlet_name": "Reuters",
                    "published_at": "2026-12-29T18:10:00+00:00",
                    "is_syndicated": False,
                    "independence_group_id": "pub:reuters.com",
                    "cascade_role": "independent_corroborator",
                },
            ],
            claims=[
                {
                    "claim_hash": "deadbeef1234",
                    "claim_text": "Central Bank of Nigeria held its policy rate steady.",
                    "status": "corroborated",
                    "expanded_status": "corroborated",
                    "belief": 0.7874,
                    "disbelief": 0.0,
                    "uncertainty": 0.2126,
                    "conflict_k": 0.0,
                }
            ],
            coverage_health={
                "healthy_sources": 93,
                "degraded_sources": ["Washington Post", "WHO News"],
            },
            private_key=priv,
        )

        # Coverage health MUST be attested in both payload and a dedicated Merkle leaf
        assert receipt["payload"]["coverage_health"] == {
            "healthy_sources": 93,
            "degraded_sources": ["WHO News", "Washington Post"],
        }
        health_leaves = [lf for lf in receipt["leaves"] if lf["kind"] == "coverage_health"]
        assert len(health_leaves) == 1
        assert health_leaves[0]["data"]["degraded_sources"] == ["WHO News", "Washington Post"]

        # 1. Valid verification
        ok = verify_receipt_bundle(receipt, public_key_b64url=pub_b64)
        assert ok["valid"] is True
        assert ok["merkle_valid"] is True
        assert ok["proof_hash_valid"] is True
        assert ok["signature_valid"] is True
        assert ok["leaf_count"] == 5
        assert ok["errors"] == []

        # 2. Tamper leaf data -> merkle_valid=False
        tampered_leaf = copy.deepcopy(receipt)
        tampered_leaf["leaves"][0]["data"]["domain"] = "evil.example"
        res_leaf = verify_receipt_bundle(tampered_leaf, public_key_b64url=pub_b64)
        assert res_leaf["valid"] is False
        assert res_leaf["merkle_valid"] is False

        # 3. Tamper payload coverage_health (hiding degraded feed) -> proof_hash & sig fail
        tampered_health = copy.deepcopy(receipt)
        tampered_health["payload"]["coverage_health"]["degraded_sources"] = []
        res_health = verify_receipt_bundle(tampered_health, public_key_b64url=pub_b64)
        assert res_health["valid"] is False
        assert res_health["proof_hash_valid"] is False
        assert res_health["signature_valid"] is False

        # 4. Attacker recomputes leaf_hash + merkle_root + proof_hash WITHOUT private key -> sig fails!
        forged = copy.deepcopy(receipt)
        forged["leaves"][0]["data"]["domain"] = "forged.example"
        forged["leaves"][0]["leaf_hash"] = compute_leaf_hash(
            forged["leaves"][0]["kind"], forged["leaves"][0]["id"], forged["leaves"][0]["data"]
        )
        new_root = compute_merkle_root([lf["leaf_hash"] for lf in forged["leaves"]])
        forged["merkle_root"] = new_root
        forged["payload"]["merkle_root"] = new_root
        forged["proof_hash"] = hashlib.sha256(canonicalize_json(forged["payload"]).encode("utf-8")).hexdigest()
        res_forged = verify_receipt_bundle(forged, public_key_b64url=pub_b64)
        assert res_forged["merkle_valid"] is True
        assert res_forged["proof_hash_valid"] is True
        assert res_forged["signature_valid"] is False
        assert res_forged["valid"] is False

        # 5. Wrong public key -> signature_valid=False
        res_wrong_key = verify_receipt_bundle(receipt, public_key_b64url=other_pub_b64)
        assert res_wrong_key["valid"] is False
        assert res_wrong_key["signature_valid"] is False

        # 6. Malformed input never raises
        res_bad = verify_receipt_bundle({})
        assert res_bad["valid"] is False
        assert len(res_bad["errors"]) > 0


# =============================================================================
# 5. Django ORM Boundary Adapters Integration (@pytest.mark.django_db)
# =============================================================================


@pytest.mark.django_db
def test_django_orm_boundary_adapters_end_to_end():
    from django.utils import timezone as dj_tz

    from core.models import Article, Source, Story, StoryClaim

    now = dj_tz.now()
    s_bbc = Source.objects.create(
        name="BBC News",
        url="https://feeds.bbci.co.uk/news/v7-test.xml",
        publisher_domain="bbci.co.uk",
        region="europe",
        parent_organization="BBC",
        source_role=Source.SourceRole.MAJOR_NEWSROOM,
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    s_ap = Source.objects.create(
        name="AP News",
        url="https://apnews.com/v7-test.xml",
        publisher_domain="apnews.com",
        region="global",
        parent_organization="Associated Press",
        source_role=Source.SourceRole.WIRE_SERVICE,
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    s_reprint = Source.objects.create(
        name="Local Wire Carrier",
        url="https://localcarrier.example/v7-test.xml",
        publisher_domain="localcarrier.example",
        region="americas",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )
    s_pt = Source.objects.create(
        name="Premium Times",
        url="https://premiumtimesng.com/v7-test.xml",
        publisher_domain="premiumtimesng.com",
        region="africa",
        trust_tier=Source.TrustTier.AUTO_PUBLISH,
    )

    story = Story.objects.create(
        title="Central Bank of Nigeria holds policy rate at 27%",
        slug="cbn-holds-rate-v7-test",
        first_seen_at=now,
        source_count=4,
        independent_count=4,
    )

    a1 = Article.objects.create(
        source=s_ap,
        story=story,
        title="ABUJA (AP) — Central Bank of Nigeria holds rate at 27%",
        url="https://apnews.com/article/v7-cbn-1",
        excerpt="ABUJA (AP) — Policymakers kept the benchmark rate steady at 27% on Tuesday.",
        content_hash="1" * 64,
        published_date=now,
        wire_credit="AP",
        is_syndicated=False,
        independence_group_id="wire:ap",
    )
    a2 = Article.objects.create(
        source=s_reprint,
        story=story,
        title="Central Bank of Nigeria holds rate at 27%",
        url="https://localcarrier.example/v7-cbn-2",
        excerpt="ABUJA (AP) — Policymakers kept the benchmark rate steady at 27% on Tuesday.",
        content_hash="2" * 64,
        published_date=now + timedelta(minutes=6),
        wire_credit="AP",
        is_syndicated=True,
        independence_group_id="wire:ap",
    )
    a3 = Article.objects.create(
        source=s_bbc,
        story=story,
        title="CBN pauses tightening cycle in Abuja at 27%",
        url="https://bbci.co.uk/news/v7-cbn-3",
        excerpt="Analysts in London confirmed the Central Bank of Nigeria left rates unchanged at 27%.",
        content_hash="3" * 64,
        published_date=now + timedelta(minutes=18),
        independence_group_id="pub:bbci.co.uk",
    )
    a4 = Article.objects.create(
        source=s_pt,
        story=story,
        title="Abuja monetary committee retains 27% rate amid Lagos market rally",
        url="https://premiumtimesng.com/v7-cbn-4",
        excerpt="Lagos commercial lenders welcomed the Central Bank of Nigeria decision on Tuesday.",
        content_hash="4" * 64,
        published_date=now + timedelta(minutes=25),
        independence_group_id="pub:premiumtimesng.com",
    )
    StoryClaim.objects.create(
        story=story,
        claim_hash="abc123def456",
        claim_text="Central Bank of Nigeria kept benchmark rate at 27%",
        status=StoryClaim.LegacyStatus.CORROBORATED,
        expanded_status=StoryClaim.ExpandedStatus.CORROBORATED,
    )

    # 1. Cascade adapter
    cascade = build_story_cascade(story)
    assert cascade["schema_version"] == "cascade-v1"
    assert cascade["true_origin_article_id"] == a1.id
    assert cascade["collapsed_wire_count"] == 1
    assert cascade["independent_origin_count"] == 3
    by_id = {n["article_id"]: n for n in cascade["nodes"]}
    assert by_id[a2.id]["cascade_role"] == "syndicated_wire_copy"
    assert by_id[a2.id]["parent_article_id"] == a1.id

    # 2. Epistemics adapter
    ep = evaluate_story_epistemics(story)
    assert ep["effective_origins"] == 3.0
    assert ep["belief"] > 0.70
    assert ep["conflict_k"] == 0.0
    assert ep["label"] == "Strong independent corroboration"

    # 3. Framing adapter (reprint a2 excluded automatically!)
    framing = build_story_framing_matrix(story)
    assert framing["schema_version"] == "framing-v1"
    desk_domains = {d["domain"] for d in framing["desks"]}
    assert desk_domains == {"apnews.com", "bbci.co.uk", "premiumtimesng.com"}
    assert "localcarrier.example" not in desk_domains

    # 4. Receipt adapter + JWKS offline verification
    receipt = build_story_receipt(
        story,
        coverage_health={"healthy_sources": 100, "degraded_sources": ["Test Failing Feed"]},
    )
    jwks = get_issuer_jwks()
    jwk_pub = jwks["keys"][0]["x"]
    ver = verify_receipt_bundle(receipt, public_key_b64url=jwk_pub)
    assert ver["valid"] is True
    assert ver["merkle_valid"] is True
    assert ver["proof_hash_valid"] is True
    assert ver["signature_valid"] is True
    assert receipt["payload"]["coverage_health"]["degraded_sources"] == ["Test Failing Feed"]
    assert a3.id and a4.id
