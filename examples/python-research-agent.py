#!/usr/bin/env python3
"""
python-research-agent.py — Production Research Agent Recipe using `ultranews` Python SDK.

Demonstrates an epistemic-aware investigative agent workflow:
  1. Pulls a story dossier (by `--slug`, top story from `--region` briefing, or `--demo` fixture).
  2. Audits Hierarchical Subjective Logic epistemics `(b, d, u, K)`:
       - Verifies simplex conservation (`b + d + u == 1.0`).
       - Distinguishes early-reporting ignorance (`u >= 0.45`) from active cross-desk
         factual contradiction (`conflict_k >= 0.25`, immune to Zadeh's paradox).
       - Separates independent original reporting origins from collapsed wire reprints.
  3. Verifies the story's `ultranews-receipt-v1` Ed25519 + RFC 9162 Merkle proof offline
     against `/.well-known/ultranews-issuer.json` before emitting a citable research brief.

Usage:
    # Run deterministic offline demonstration (exercises full epistemic + Ed25519 receipt pipeline):
    python3 examples/python-research-agent.py --demo

    # Audit the top corroborated story on the live global Wire Room:
    python3 examples/python-research-agent.py --region global

    # Audit a specific story slug on the live Wire Room:
    python3 examples/python-research-agent.py --slug some-story-slug
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[1]
_SDK_PYTHON_DIR = _REPO_ROOT / "sdk" / "python"
if str(_SDK_PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(_SDK_PYTHON_DIR))

from ultranews import (
    DEFAULT_BASE_URL,
    RECEIPT_SCHEMA_VERSION,
    UltraNewsClient,
    UltraNewsError,
    canonicalize_json,
    compute_leaf_hash,
    compute_merkle_root,
    verify_receipt_offline,
)

CONFLICT_DISPUTE_THRESHOLD = 0.25
HIGH_UNCERTAINTY_THRESHOLD = 0.45


def classify_epistemic_posture(epistemic: dict[str, Any]) -> dict[str, Any]:
    """
    Evaluate Subjective Logic `(b, d, u, K)` to determine whether an autonomous
    research agent may assert consensus, must disclose active cross-newsroom
    contradiction, or must flag uncorroborated uncertainty.
    """
    b = float(epistemic.get("belief", 0.0))
    d = float(epistemic.get("disbelief", 0.0))
    u = float(epistemic.get("uncertainty", 1.0))
    k = float(epistemic.get("conflict_k", 0.0))
    eff = float(epistemic.get("effective_origins", 0.0))
    simplex_sum = round(b + d + u, 6)

    if k >= CONFLICT_DISPUTE_THRESHOLD:
        gate = "DISPUTED_HOLD"
        guidance = (
            f"Active cross-desk contradiction (conflict_k={k:.3f} >= {CONFLICT_DISPUTE_THRESHOLD}). "
            "Do NOT synthesize a single consensus claim; cite competing reporting origins side by side."
        )
    elif u >= HIGH_UNCERTAINTY_THRESHOLD or eff < 2.0:
        gate = "PROVISIONAL_DEVELOPING"
        guidance = (
            f"High remaining epistemic uncertainty (u={u:.3f}, effective_origins={eff:.2f}). "
            "Attribute statements explicitly to originating desk(s) without presenting as settled fact."
        )
    elif b >= 0.60 and d < 0.15:
        gate = "CORROBORATED_CONSENSUS"
        guidance = (
            f"Strong independent corroboration (b={b:.3f}, u={u:.3f}, K={k:.3f} across "
            f"{eff:.2f} effective origins). Safe for attributed synthesis."
        )
    else:
        gate = "MIXED_EVIDENCE"
        guidance = (
            f"Moderate/mixed evidence (b={b:.3f}, d={d:.3f}, u={u:.3f}, K={k:.3f}). "
            "Preserve per-claim qualifiers and primary-source distinctions."
        )

    return {
        "gate": gate,
        "belief": b,
        "disbelief": d,
        "uncertainty": u,
        "conflict_k": k,
        "effective_origins": eff,
        "simplex_conserved": abs(simplex_sum - 1.0) <= 1e-3,
        "guidance": guidance,
    }


def _build_demo_bundle() -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    """Build a realistic corroborated story dossier + signed Ed25519 receipt + JWKS for `--demo`."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    priv = Ed25519PrivateKey.from_private_bytes(
        hashlib.sha256(b"ultranews-research-agent-demo-key").digest()
    )
    pub_bytes = priv.public_key().public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    pub_b64url = base64.urlsafe_b64encode(pub_bytes).decode("ascii").rstrip("=")
    kid = hashlib.sha256(pub_bytes).hexdigest()[:16]

    epistemic = {
        "belief": 0.74,
        "disbelief": 0.04,
        "uncertainty": 0.22,
        "conflict_k": 0.06,
        "effective_origins": 3.25,
        "projected_probability": 0.85,
        "label": "Strong independent corroboration",
        "methodology": "subjective-logic-abf-cbf-v1",
    }

    raw_leaves = [
        {
            "kind": "article",
            "id": "art:501",
            "data": {
                "canonical_url": "https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.mp261229.en.html",
                "content_hash": hashlib.sha256(b"ecb-primary-release").hexdigest(),
                "independence_group_id": "origin:ecb.europa.eu",
                "published_at": "2026-12-29T13:15:00Z",
                "stance": "supports",
            },
        },
        {
            "kind": "article",
            "id": "art:502",
            "data": {
                "canonical_url": "https://www.reuters.com/markets/europe/ecb-holds-deposit-rate-2026-12-29/",
                "content_hash": hashlib.sha256(b"reuters-dispatch").hexdigest(),
                "independence_group_id": "origin:reuters.com",
                "published_at": "2026-12-29T13:18:00Z",
                "stance": "supports",
            },
        },
        {
            "kind": "article",
            "id": "art:503",
            "data": {
                "canonical_url": "https://www.ft.com/content/ecb-december-policy-decision",
                "content_hash": hashlib.sha256(b"ft-analysis").hexdigest(),
                "independence_group_id": "origin:ft.com",
                "published_at": "2026-12-29T13:26:00Z",
                "stance": "supports",
            },
        },
        {
            "kind": "coverage_health",
            "id": "corpus:health",
            "data": {"healthy_sources": 101, "degraded_sources": ["who.int"]},
        },
    ]
    leaves = [
        {**leaf, "leaf_hash": compute_leaf_hash(canonicalize_json(leaf))}
        for leaf in raw_leaves
    ]
    merkle_root = compute_merkle_root([leaf["leaf_hash"] for leaf in leaves])

    payload = {
        "schema_version": RECEIPT_SCHEMA_VERSION,
        "subject_type": "story",
        "subject_id": "ecb-holds-benchmark-deposit-facility",
        "story_slug": "ecb-holds-benchmark-deposit-facility",
        "title": "ECB holds benchmark deposit facility steady while revising inflation path",
        "evaluated_at": "2026-12-29T14:00:00Z",
        "methodology_version": "evidence-graph-v1",
        "epistemic": epistemic,
        "coverage_health": {"healthy_sources": 101, "degraded_sources": ["who.int"]},
        "merkle_root": merkle_root,
        "leaf_count": len(leaves),
    }
    canonical_bytes = canonicalize_json(payload).encode("utf-8")
    proof_hash = hashlib.sha256(canonical_bytes).hexdigest()
    sig_b64url = base64.urlsafe_b64encode(priv.sign(canonical_bytes)).decode("ascii").rstrip("=")

    receipt = {
        "schema_version": RECEIPT_SCHEMA_VERSION,
        "receipt_id": f"rcpt_{proof_hash[:16]}",
        "issued_at": "2026-12-29T14:00:00Z",
        "methodology_version": "evidence-graph-v1",
        "key_id": kid,
        "signature_algorithm": "Ed25519",
        "merkle_root": merkle_root,
        "proof_hash": proof_hash,
        "signature": sig_b64url,
        "public_key": pub_b64url,
        "issuer_jwks_url": "/api/v1/.well-known/ultranews-issuer.json",
        "payload": payload,
        "leaves": leaves,
    }
    jwks = {
        "issuer": "ultra-news",
        "schema_version": "ultranews-issuer-v1",
        "keys": [
            {
                "kid": kid,
                "kty": "OKP",
                "crv": "Ed25519",
                "x": pub_b64url,
                "use": "sig",
                "alg": "EdDSA",
            }
        ],
    }
    dossier = {
        "slug": "ecb-holds-benchmark-deposit-facility",
        "title": payload["title"],
        "status": "corroborated",
        "independent_count": 5,
        "original_reporting_count": 3,
        "wire_reprints": 2,
        "source_count": 5,
        "proof_hash": proof_hash,
        "epistemic": epistemic,
        "ai_summary": {
            "consensus_lead": (
                "The Governing Council kept the deposit facility unchanged following its primary "
                "monetary-policy release, independently corroborated by Reuters and Financial Times "
                "(with 2 downstream syndicated wire pickups collapsed)."
            ),
        },
        "verification_receipt": receipt,
    }
    return dossier, receipt, jwks


def run_agent(*, base_url: str, region: str, slug: str | None, demo: bool, as_json: bool) -> int:
    if demo:
        dossier, receipt, jwks = _build_demo_bundle()
    else:
        client = UltraNewsClient(base_url=base_url)
        target_slug = slug
        if not target_slug:
            briefing = client.get_briefing(region=region, limit=5)
            items = briefing.get("items") or []
            if not items:
                print(f"No corroborated stories found in '{region}' briefing.", file=sys.stderr)
                return 1
            target_slug = str(items[0]["slug"])

        dossier = client.get_story(target_slug)
        receipt = dossier.get("verification_receipt") or client.get_story_receipt(target_slug)
        jwks = client.get_issuer_jwks()

    ind = int(dossier.get("independent_count") or 0)
    orig = int(dossier.get("original_reporting_count") or ind)
    reprints = int(dossier.get("wire_reprints") if dossier.get("wire_reprints") is not None else max(ind - orig, 0))

    raw_epistemic = dossier.get("epistemic")
    if not isinstance(raw_epistemic, dict):
        # Graceful synthesis for pre-V7 unbackfilled stories based on original reporting count.
        b_est = min(0.80, orig / (orig + 2.0)) if orig > 0 else 0.0
        raw_epistemic = {
            "belief": round(b_est, 4),
            "disbelief": 0.0,
            "uncertainty": round(1.0 - b_est, 4),
            "conflict_k": 0.0,
            "effective_origins": float(orig),
        }

    posture = classify_epistemic_posture(raw_epistemic)
    audit = verify_receipt_offline(receipt, jwks)

    report = {
        "story_slug": dossier.get("slug"),
        "title": dossier.get("title"),
        "status": dossier.get("status"),
        "provenance": {
            "independent_publishers": ind,
            "original_reporting_origins": orig,
            "collapsed_wire_reprints": reprints,
        },
        "epistemic_evaluation": posture,
        "cryptographic_receipt": audit.to_dict(),
    }

    if as_json:
        print(json.dumps(report, indent=2))
    else:
        lead = (dossier.get("ai_summary") or {}).get("consensus_lead") or dossier.get("summary") or ""
        print(f"=== Ultra News Research Agent Dossier: {dossier.get('title')} ===")
        print(f"Slug       : {dossier.get('slug')} ({dossier.get('status')})")
        print(f"Provenance : {orig} independent original origins ({reprints} wire reprints collapsed from {ind} outlets)")
        print(
            f"Epistemics : b={posture['belief']:.3f}, d={posture['disbelief']:.3f}, "
            f"u={posture['uncertainty']:.3f}, K={posture['conflict_k']:.3f} "
            f"[simplex_conserved={posture['simplex_conserved']}]"
        )
        print(f"Agent Gate : {posture['gate']} — {posture['guidance']}")
        print(
            f"Crypto Sig : valid={audit.valid} ({audit.signature_status}, "
            f"leaves={audit.leaf_count}, kid={audit.key_id}, source={audit.key_source})"
        )
        print(f"Proof Hash : sha256:{audit.computed_proof_hash}")
        if lead:
            print(f"\nConsensus Lead:\n  {lead}")

    return 0 if audit.valid else 2


def main() -> int:
    parser = argparse.ArgumentParser(description="Epistemic-aware Python research agent for Ultra News.")
    parser.add_argument("--base-url", default=DEFAULT_BASE_URL, help="Ultra News API base URL.")
    parser.add_argument("--region", default="global", help="Briefing region when --slug is omitted.")
    parser.add_argument("--slug", help="Specific story slug to investigate.")
    parser.add_argument("--demo", action="store_true", help="Run deterministic offline demo with real Ed25519 receipt.")
    parser.add_argument("--json", action="store_true", help="Emit JSON output.")
    args = parser.parse_args()

    try:
        return run_agent(
            base_url=args.base_url,
            region=args.region,
            slug=args.slug,
            demo=args.demo,
            as_json=args.json,
        )
    except UltraNewsError as exc:
        print(f"UltraNews API error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
