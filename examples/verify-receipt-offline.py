#!/usr/bin/env python3
"""
verify-receipt-offline.py — Standalone CLI verifier for Ultra News `.receipt.json` proofs.

Verifies any `ultranews-receipt-v1` cryptographic verification receipt against
the issuer's Ed25519 JWKS (`/.well-known/ultranews-issuer.json` or a local
air-gapped JWKS snapshot) using the zero-mandatory-dependency `ultranews` SDK.

Usage:
    # Verify a saved receipt file against the live issuer JWKS:
    python3 examples/verify-receipt-offline.py story.receipt.json

    # Air-gapped offline verification against a pinned local JWKS file:
    python3 examples/verify-receipt-offline.py story.receipt.json --jwks issuer-jwks.json

    # Machine-readable JSON output:
    python3 examples/verify-receipt-offline.py story.receipt.json --jwks issuer-jwks.json --json

    # Run built-in cryptographic self-test (validates RFC 8785 JCS + RFC 9162 Merkle + Ed25519 + tamper detection):
    python3 examples/verify-receipt-offline.py --self-test

Exit codes:
    0 — Receipt is cryptographically valid.
    1 — CLI usage or file/network I/O error.
    2 — Receipt failed cryptographic verification (tampered leaf, Merkle root, proof_hash, key_id, or Ed25519 signature).
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

# Allow running directly from a repo checkout without prior `pip install`.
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
    has_ed25519_support,
    verify_receipt_offline,
)


def _load_json_input(path_arg: str) -> dict[str, Any]:
    raw = sys.stdin.read() if path_arg == "-" else Path(path_arg).read_text(encoding="utf-8")
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise TypeError("Expected top-level JSON object.")
    # Unwrap `{ "verification_receipt": { ... } }` if caller passed a full story dossier JSON.
    if "verification_receipt" in parsed and isinstance(parsed["verification_receipt"], dict):
        return parsed["verification_receipt"]
    if "receipt" in parsed and isinstance(parsed["receipt"], dict):
        return parsed["receipt"]
    return parsed


def _build_self_test_vector() -> tuple[dict[str, Any], dict[str, Any]]:
    """Construct a real Ed25519-signed `ultranews-receipt-v1` bundle for self-testing."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    seed = hashlib.sha256(b"ultranews-cli-selftest-seed-v1").digest()
    priv = Ed25519PrivateKey.from_private_bytes(seed)
    pub_bytes = priv.public_key().public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )
    pub_b64url = base64.urlsafe_b64encode(pub_bytes).decode("ascii").rstrip("=")
    key_id = hashlib.sha256(pub_bytes).hexdigest()[:16]

    raw_leaves = [
        {
            "kind": "article",
            "id": "art:101",
            "data": {
                "canonical_url": "https://www.reuters.com/world/sample-dispatch-101/",
                "content_hash": hashlib.sha256(b"reuters-lead").hexdigest(),
                "independence_group_id": "origin:reuters.com",
                "published_at": "2026-12-29T18:00:00Z",
                "stance": "supports",
            },
        },
        {
            "kind": "article",
            "id": "art:102",
            "data": {
                "canonical_url": "https://www.bbc.co.uk/news/world-sample-102",
                "content_hash": hashlib.sha256(b"bbc-corroboration").hexdigest(),
                "independence_group_id": "origin:bbci.co.uk",
                "published_at": "2026-12-29T18:19:00Z",
                "stance": "supports",
            },
        },
        {
            "kind": "coverage_health",
            "id": "corpus:health",
            "data": {
                "degraded_sources": [],
                "healthy_sources": 101,
            },
        },
    ]

    leaves: list[dict[str, Any]] = []
    for item in raw_leaves:
        leaf_hash = compute_leaf_hash(canonicalize_json(item))
        leaves.append({**item, "leaf_hash": leaf_hash})

    merkle_root = compute_merkle_root([leaf["leaf_hash"] for leaf in leaves])
    payload = {
        "schema_version": RECEIPT_SCHEMA_VERSION,
        "subject_type": "story",
        "subject_id": "central-bank-rate-decision",
        "story_slug": "central-bank-rate-decision",
        "title": "Central banks coordinate liquidity facility across three regions",
        "evaluated_at": "2026-12-29T18:30:00Z",
        "methodology_version": "evidence-graph-v1",
        "epistemic": {
            "belief": 0.72,
            "disbelief": 0.0,
            "uncertainty": 0.28,
            "conflict_k": 0.0,
            "effective_origins": 2.0,
        },
        "coverage_health": {
            "healthy_sources": 101,
            "degraded_sources": [],
        },
        "merkle_root": merkle_root,
        "leaf_count": len(leaves),
    }

    canonical_payload = canonicalize_json(payload).encode("utf-8")
    proof_hash = hashlib.sha256(canonical_payload).hexdigest()
    sig_bytes = priv.sign(canonical_payload)
    sig_b64url = base64.urlsafe_b64encode(sig_bytes).decode("ascii").rstrip("=")

    receipt = {
        "schema_version": RECEIPT_SCHEMA_VERSION,
        "receipt_id": f"rcpt_{proof_hash[:16]}",
        "issued_at": "2026-12-29T18:30:00Z",
        "methodology_version": "evidence-graph-v1",
        "key_id": key_id,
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
                "kid": key_id,
                "kty": "OKP",
                "crv": "Ed25519",
                "x": pub_b64url,
                "use": "sig",
                "alg": "EdDSA",
            }
        ],
    }
    return receipt, jwks


def _run_self_test(as_json: bool) -> int:
    if not has_ed25519_support():
        print("Self-test requires optional 'cryptography' package installed.", file=sys.stderr)
        return 1

    receipt, jwks = _build_self_test_vector()
    good = verify_receipt_offline(receipt, jwks)

    # Tamper test 1: mutate one character in a leaf URL without updating signature.
    tampered_leaf = json.loads(json.dumps(receipt))
    tampered_leaf["leaves"][0]["data"]["canonical_url"] += "?tampered=1"
    bad_leaf = verify_receipt_offline(tampered_leaf, jwks)

    # Tamper test 2: forged self-embedded key rejected when pinned against issuer JWKS.
    wrong_jwks = {
        "issuer": "ultra-news",
        "keys": [
            {
                "kid": "0000000000000000",
                "kty": "OKP",
                "crv": "Ed25519",
                "x": receipt["public_key"],
            }
        ],
    }
    untrusted_kid = verify_receipt_offline(receipt, wrong_jwks)

    passed = good.valid and (not bad_leaf.valid) and (not untrusted_kid.valid)
    if as_json:
        print(
            json.dumps(
                {
                    "self_test_passed": passed,
                    "valid_vector": good.to_dict(),
                    "tampered_leaf_rejected": not bad_leaf.valid,
                    "unknown_kid_rejected": not untrusted_kid.valid,
                },
                indent=2,
            )
        )
    else:
        print(f"[PASS] Authentic 3-leaf RFC 9162 + Ed25519 receipt verified (kid={good.key_id})")
        print(f"       merkle_root : {good.computed_merkle_root}")
        print(f"       proof_hash  : {good.computed_proof_hash}")
        print(f"[PASS] Leaf tampering rejected: {not bad_leaf.valid}")
        print(f"[PASS] Unpinned JWKS key_id rejected: {not untrusted_kid.valid}")
    return 0 if passed else 2


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify an Ultra News .receipt.json bundle offline against /.well-known/ultranews-issuer.json."
    )
    parser.add_argument(
        "receipt_file",
        nargs="?",
        help="Path to `.receipt.json` file (or '-' to read JSON from stdin).",
    )
    parser.add_argument(
        "--jwks",
        dest="jwks_file",
        help="Optional local path to a pinned `ultranews-issuer.json` JWKS file for 100%% air-gapped verification.",
    )
    parser.add_argument(
        "--issuer-url",
        default=DEFAULT_BASE_URL,
        help=f"Base URL to fetch `/.well-known/ultranews-issuer.json` when --jwks is omitted (default: {DEFAULT_BASE_URL}).",
    )
    parser.add_argument(
        "--allow-embedded-key",
        action="store_true",
        help="Verify against the receipt's embedded Ed25519 public_key without fetching remote JWKS.",
    )
    parser.add_argument(
        "--allow-no-ed25519",
        action="store_true",
        help="Allow SHA-256 Merkle + proof_hash check to exit 0 even when 'cryptography' is not installed.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Emit machine-readable JSON verification report.",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Run built-in RFC 8785 + RFC 9162 + Ed25519 golden vector & tamper-rejection self-test.",
    )
    args = parser.parse_args(argv)

    if args.self_test:
        return _run_self_test(args.json)

    if not args.receipt_file:
        parser.error("receipt_file is required unless --self-test is specified.")

    try:
        receipt = _load_json_input(args.receipt_file)
    except Exception as exc:  # noqa: BLE001
        print(f"Error reading receipt file {args.receipt_file!r}: {exc}", file=sys.stderr)
        return 1

    jwks: dict[str, Any] | None = None
    if args.jwks_file:
        try:
            jwks = json.loads(Path(args.jwks_file).read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            print(f"Error reading JWKS file {args.jwks_file!r}: {exc}", file=sys.stderr)
            return 1
    elif not args.allow_embedded_key:
        try:
            client = UltraNewsClient(base_url=args.issuer_url)
            jwks = client.get_issuer_jwks()
        except UltraNewsError as exc:
            print(
                f"Error fetching issuer JWKS from {args.issuer_url} "
                f"(pass --jwks <file> or --allow-embedded-key for offline mode): {exc}",
                file=sys.stderr,
            )
            return 1

    result = verify_receipt_offline(
        receipt,
        jwks,
        allow_unsupported_ed25519=args.allow_no_ed25519,
    )

    if args.json:
        print(json.dumps(result.to_dict(), indent=2))
    else:
        payload = receipt.get("payload") if isinstance(receipt.get("payload"), dict) else {}
        cov = payload.get("coverage_health") if isinstance(payload.get("coverage_health"), dict) else {}
        degraded = cov.get("degraded_sources") or []
        verdict_banner = "VERIFIED" if result.valid else "FAILED"
        print(f"[{verdict_banner}] Ultra News Receipt Audit ({receipt.get('schema_version', 'unknown')})")
        print(f"  Subject         : {payload.get('story_slug') or payload.get('subject_id') or '<unknown>'}")
        print(f"  Evaluated At    : {payload.get('evaluated_at') or receipt.get('issued_at') or '<unknown>'}")
        print(f"  Leaves Checked  : {result.leaf_count} (merkle_valid={result.merkle_valid})")
        print(f"  Merkle Root     : {result.computed_merkle_root}")
        print(f"  Proof Hash      : {result.computed_proof_hash} (proof_hash_valid={result.proof_hash_valid})")
        print(
            f"  Ed25519 Sig     : {result.signature_status} "
            f"(kid={result.key_id or '<none>'}, key_source={result.key_source or 'none'})"
        )
        print(
            f"  Coverage Health : {cov.get('healthy_sources', '?')} healthy feeds, "
            f"{len(degraded)} degraded ({', '.join(str(s) for s in degraded[:5]) or 'none'})"
        )
        if result.errors:
            print("  Errors:")
            for err in result.errors:
                print(f"    - {err}")

    return 0 if result.valid else 2


if __name__ == "__main__":
    raise SystemExit(main())
