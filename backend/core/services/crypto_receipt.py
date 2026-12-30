"""
Offline-Verifiable Ed25519 + RFC 9162 Merkle Verification Receipts (`ultranews-receipt-v1`).

Produces compact, deterministic, offline-verifiable cryptographic attestations of
what Ultra News observed, which feeds were healthy or degraded, and what
Hierarchical Subjective Logic ``(b, d, u, K)`` supported a story or claim at
timestamp ``T`` — verifiable across Python, TypeScript (browser WebCrypto), Rust,
and Go with 100% bit-for-bit parity:

  1. **Canonical JSON (RFC 8785 JCS parity)**: UTF-8, lexicographically sorted
     keys, compact ``separators=(",", ":")``, ``-0.0 -> 0``, whole finite floats
     ``1.0 -> 1`` matching JS ``JSON.stringify`` / RFC 8785.
  2. **RFC 9162 Domain-Separated SHA-256 Merkle Tree**:
     - Leaf hash: ``SHA256(0x00 || utf8(JCS({"kind": kind, "id": id, "data": data})))``
     - Internal node: ``SHA256(0x01 || left_32B || right_32B)``
     - Odd-node split: RFC 9162 §2.1.1 ``k = largest power of 2 < n`` (NO
       duplicate-last leaf malleability; empty tree = ``SHA256(b"")``).
  3. **Payload Commitment & Ed25519 Signature**:
     - ``canonical_bytes = utf8(JCS(payload))`` (where ``payload`` embeds
       ``merkle_root``, ``leaf_count``, ``epistemic``, and ``coverage_health``)
     - ``proof_hash = lowercase_hex(SHA256(canonical_bytes))``
     - ``signature = base64url_nopad(Ed25519.Sign(canonical_bytes))``
     - ``key_id = lowercase_hex(SHA256(raw_32B_public_key))[:16]``
  4. **Zero-Config Asymmetric Key Derivation**:
     - Loads ``settings.RECEIPT_ED25519_PRIVATE_KEY`` (PEM, 64-char hex, or
       base64/base64url 32-byte seed) when configured; otherwise deterministically
       derives a valid 32-byte Ed25519 seed via
       ``HKDF-SHA256(ikm=SECRET_KEY, salt=b"ultranews-receipt-v1", info=b"ed25519-signing-key")``.
       Publishing the resulting Ed25519 public key in JWKS leaks ZERO bits of
       ``SECRET_KEY``.

Clean Architecture boundary: all JCS, Merkle tree, inclusion-proof, Ed25519
signing, and stateless verification functions are pure Python with ZERO Django
ORM imports. Settings/ORM access is isolated to the thin boundary adapters at
the bottom of the module.
"""
from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import math
import os
from collections.abc import Mapping, Sequence
from datetime import datetime, timezone
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

RECEIPT_SCHEMA_VERSION = "ultranews-receipt-v1"
ISSUER_SCHEMA_VERSION = "ultranews-issuer-v1"
ISSUER_NAME = "ultra-news"
ISSUER_JWKS_URL = "/api/v1/.well-known/ultranews-issuer.json"
DEFAULT_METHODOLOGY_VERSION = "evidence-graph-v1"
HKDF_SALT = b"ultranews-receipt-v1"
HKDF_INFO = b"ed25519-signing-key"


# ---------------------------------------------------------------------------
# Base64URL helpers (unpadded RFC 4648 §5)
# ---------------------------------------------------------------------------


def b64url_encode(data: bytes) -> str:
    """Encode raw bytes as unpadded base64url ASCII."""
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def b64url_decode(encoded: str) -> bytes:
    """Decode padded or unpadded base64url ASCII to raw bytes."""
    text = (encoded or "").strip()
    if not text:
        raise ValueError("Empty base64url input.")
    pad_len = (-len(text)) % 4
    return base64.urlsafe_b64decode(text + ("=" * pad_len))


# ---------------------------------------------------------------------------
# RFC 8785 / JS JSON.stringify Canonical JSON (JCS)
# ---------------------------------------------------------------------------


def _normalize_for_jcs(value: Any) -> Any:
    """Recursively normalize Python values to RFC 8785 / JS-parity JSON primitives."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"Non-finite float cannot be serialized in JCS: {value!r}")
        if value == 0.0:
            return 0
        if value.is_integer() and abs(value) < 1e21:
            return int(value)
        return value
    if isinstance(value, str):
        return value
    if isinstance(value, datetime):
        dt = value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat()
    if isinstance(value, Mapping):
        # Deterministic key sort matching UTF-8 / ASCII / JS Object.keys().sort()
        return {
            str(k): _normalize_for_jcs(value[k])
            for k in sorted(value.keys(), key=lambda x: str(x))
        }
    if isinstance(value, (list, tuple)):
        return [_normalize_for_jcs(v) for v in value]
    return str(value)


def canonicalize_json(value: Any) -> str:
    """
    Serialize ``value`` to deterministic canonical JSON (RFC 8785 parity):
      - UTF-8 (``ensure_ascii=False``)
      - Sorted object keys
      - Compact ``separators=(",", ":")``
      - Whole finite floats normalized to integers (``1.0 -> 1``, ``-0.0 -> 0``)
    """
    normalized = _normalize_for_jcs(value)
    return json.dumps(
        normalized,
        ensure_ascii=False,
        separators=(",", ":"),
        allow_nan=False,
        sort_keys=False,  # Keys already sorted deterministically in _normalize_for_jcs
    )


# ---------------------------------------------------------------------------
# RFC 9162 Domain-Separated Binary SHA-256 Merkle Tree
# ---------------------------------------------------------------------------


def compute_leaf_hash(kind: str, leaf_id: str, data: Any) -> str:
    """
    Compute RFC 9162 domain-separated leaf hash:
        ``lowercase_hex(SHA256(0x00 || utf8(JCS({"kind": kind, "id": leaf_id, "data": data}))))``
    """
    canonical = canonicalize_json({"kind": kind, "id": leaf_id, "data": data}).encode("utf-8")
    return hashlib.sha256(b"\x00" + canonical).hexdigest()


def _mth_bytes(nodes: Sequence[bytes]) -> bytes:
    n = len(nodes)
    if n == 0:
        return hashlib.sha256(b"").digest()
    if n == 1:
        return nodes[0]
    # RFC 9162 §2.1.1: k = largest power of two strictly less than n
    k = 1 << ((n - 1).bit_length() - 1)
    left = _mth_bytes(nodes[:k])
    right = _mth_bytes(nodes[k:])
    return hashlib.sha256(b"\x01" + left + right).digest()


def compute_merkle_root(leaf_hashes_hex: Sequence[str]) -> str:
    """
    Compute RFC 9162 §2.1.1 binary SHA-256 Merkle Tree Head over lowercase hex
    leaf hashes (split-promote rule, NO duplicate-last).
    """
    if not leaf_hashes_hex:
        return hashlib.sha256(b"").hexdigest()
    raw_leaves = [bytes.fromhex(h) for h in leaf_hashes_hex]
    for leaf in raw_leaves:
        if len(leaf) != 32:
            raise ValueError(f"Expected 32-byte SHA-256 leaf hash, got {len(leaf)} bytes.")
    return _mth_bytes(raw_leaves).hex()


def build_merkle_inclusion_proof(
    leaf_hashes_hex: Sequence[str],
    leaf_index: int,
) -> list[dict[str, str]]:
    """
    Build an RFC 9162 §2.1.3 Merkle inclusion proof path for ``leaf_index``.

    Each step is ``{"side": "left" | "right", "hash": "<64-hex>"}`` ordered from
    leaf level up to the root so any verifier can recompute the root in
    ``O(log N)`` hashes.
    """
    n = len(leaf_hashes_hex)
    if n == 0 or leaf_index < 0 or leaf_index >= n:
        raise IndexError(f"leaf_index {leaf_index} out of range for {n} leaves.")

    raw_leaves = [bytes.fromhex(h) for h in leaf_hashes_hex]

    def _path(nodes: Sequence[bytes], idx: int) -> list[dict[str, str]]:
        m = len(nodes)
        if m <= 1:
            return []
        k = 1 << ((m - 1).bit_length() - 1)
        if idx < k:
            sub = _path(nodes[:k], idx)
            sibling = _mth_bytes(nodes[k:])
            sub.append({"side": "right", "hash": sibling.hex()})
            return sub
        sub = _path(nodes[k:], idx - k)
        sibling = _mth_bytes(nodes[:k])
        sub.append({"side": "left", "hash": sibling.hex()})
        return sub

    return _path(raw_leaves, leaf_index)


def verify_merkle_inclusion_proof(
    leaf_hash_hex: str,
    proof: Sequence[Mapping[str, str]],
    expected_root_hex: str,
) -> bool:
    """Verify an RFC 9162 Merkle inclusion proof against ``expected_root_hex``."""
    try:
        current = bytes.fromhex(leaf_hash_hex)
        if len(current) != 32:
            return False
        for step in proof:
            sibling = bytes.fromhex(str(step["hash"]))
            if len(sibling) != 32:
                return False
            side = str(step["side"])
            if side == "left":
                current = hashlib.sha256(b"\x01" + sibling + current).digest()
            elif side == "right":
                current = hashlib.sha256(b"\x01" + current + sibling).digest()
            else:
                return False
        return current.hex() == expected_root_hex.lower()
    except (ValueError, KeyError, TypeError):
        return False


# ---------------------------------------------------------------------------
# Ed25519 key derivation, loading, and JWKS formatting
# ---------------------------------------------------------------------------


def derive_ed25519_private_key_from_secret(secret_key: str) -> Ed25519PrivateKey:
    """
    Deterministically derive a 32-byte Ed25519 private key from ``secret_key``
    via HKDF-SHA256. Publishing the corresponding Ed25519 public key leaks zero
    bits of ``secret_key``.
    """
    if not secret_key:
        raise ValueError("Cannot derive Ed25519 key from empty secret.")
    hkdf = HKDF(
        algorithm=hashes.SHA256(),
        length=32,
        salt=HKDF_SALT,
        info=HKDF_INFO,
    )
    seed = hkdf.derive(secret_key.encode("utf-8"))
    return Ed25519PrivateKey.from_private_bytes(seed)


def load_ed25519_private_key(raw_key: str) -> Ed25519PrivateKey:
    """
    Load an Ed25519 private key from PEM, 64-character hex seed, or
    base64/base64url 32-byte seed.
    """
    text = (raw_key or "").strip()
    if not text:
        raise ValueError("Empty Ed25519 private key string.")
    if "BEGIN" in text:
        loaded = serialization.load_pem_private_key(text.encode("utf-8"), password=None)
        if not isinstance(loaded, Ed25519PrivateKey):
            raise ValueError("PEM key is not an Ed25519 private key.")
        return loaded
    # 64-char hex 32-byte seed
    if len(text) == 64:
        try:
            raw = bytes.fromhex(text)
            if len(raw) == 32:
                return Ed25519PrivateKey.from_private_bytes(raw)
        except ValueError:
            pass
    # Base64URL or standard Base64 32-byte seed
    try:
        raw = b64url_decode(text)
        if len(raw) == 32:
            return Ed25519PrivateKey.from_private_bytes(raw)
    except ValueError:
        pass
    try:
        pad = (-len(text)) % 4
        raw = base64.b64decode(text + ("=" * pad))
        if len(raw) == 32:
            return Ed25519PrivateKey.from_private_bytes(raw)
    except ValueError:
        pass
    raise ValueError("Unsupported Ed25519 private key format (expected PEM, 64-hex, or 32B base64url).")


def public_key_raw_bytes(private_key: Ed25519PrivateKey) -> bytes:
    """Return the raw 32-byte Ed25519 public key."""
    return private_key.public_key().public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw,
    )


def compute_key_id(raw_pub_bytes: bytes) -> str:
    """Compute canonical ``key_id`` = first 16 lowercase hex chars of SHA-256(pub_bytes)."""
    return hashlib.sha256(raw_pub_bytes).hexdigest()[:16]


def build_issuer_jwks(private_key: Ed25519PrivateKey) -> dict[str, Any]:
    """Pure JWKS builder returning an RFC 8037 OKP Ed25519 keyset."""
    raw_pub = public_key_raw_bytes(private_key)
    kid = compute_key_id(raw_pub)
    return {
        "issuer": ISSUER_NAME,
        "schema_version": ISSUER_SCHEMA_VERSION,
        "keys": [
            {
                "kid": kid,
                "kty": "OKP",
                "crv": "Ed25519",
                "x": b64url_encode(raw_pub),
                "use": "sig",
                "alg": "EdDSA",
            }
        ],
    }


# ---------------------------------------------------------------------------
# Pure receipt construction & stateless offline verification
# ---------------------------------------------------------------------------


def _normalize_coverage_health(coverage_health: Mapping[str, Any] | None) -> dict[str, Any]:
    if not coverage_health:
        return {"healthy_sources": 0, "degraded_sources": []}
    healthy = int(coverage_health.get("healthy_sources", 0) or 0)
    degraded_raw = coverage_health.get("degraded_sources") or []
    degraded = sorted({str(x).strip() for x in degraded_raw if str(x).strip()})
    return {
        "healthy_sources": max(0, healthy),
        "degraded_sources": degraded,
    }


def _normalize_epistemic_summary(epistemic: Mapping[str, Any] | None) -> dict[str, Any]:
    if not epistemic:
        return {
            "belief": 0.0,
            "disbelief": 0.0,
            "uncertainty": 1.0,
            "conflict_k": 0.0,
            "effective_origins": 0.0,
            "projected_probability": 0.5,
            "label": "Unobserved on wire",
        }
    return {
        "belief": round(float(epistemic.get("belief", 0.0) or 0.0), 4),
        "disbelief": round(float(epistemic.get("disbelief", 0.0) or 0.0), 4),
        "uncertainty": round(float(epistemic.get("uncertainty", 1.0) or 0.0), 4),
        "conflict_k": round(float(epistemic.get("conflict_k", 0.0) or 0.0), 4),
        "effective_origins": round(float(epistemic.get("effective_origins", 0.0) or 0.0), 4),
        "projected_probability": round(
            float(
                epistemic.get(
                    "projected_probability",
                    float(epistemic.get("belief", 0.0) or 0.0)
                    + 0.5 * float(epistemic.get("uncertainty", 1.0) or 0.0),
                )
            ),
            4,
        ),
        "label": str(epistemic.get("label") or ""),
    }


def _iso_utc(dt: datetime | str | None) -> str:
    if isinstance(dt, str) and dt.strip():
        return dt.strip()
    if isinstance(dt, datetime):
        aware = dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
        return aware.astimezone(timezone.utc).isoformat()
    return datetime.now(timezone.utc).isoformat()


def build_verification_receipt(
    *,
    subject_type: str = "story",
    subject_id: str,
    title: str,
    story_slug: str | None = None,
    evaluated_at: datetime | str | None = None,
    methodology_version: str = DEFAULT_METHODOLOGY_VERSION,
    epistemic: Mapping[str, Any] | None = None,
    articles: Sequence[Mapping[str, Any]] = (),
    claims: Sequence[Mapping[str, Any]] = (),
    coverage_health: Mapping[str, Any] | None = None,
    private_key: Ed25519PrivateKey | None = None,
) -> dict[str, Any]:
    """
    Build a signed, offline-verifiable ``ultranews-receipt-v1`` bundle.

    Commits:
      - ``coverage_health`` (both ``healthy_sources`` and ``degraded_sources``)
        inside BOTH a Merkle leaf AND ``payload`` so negative coverage is
        cryptographically attested.
      - ``epistemic`` Subjective Logic ``(b, d, u, K)`` inside BOTH a Merkle leaf
        AND ``payload``.
      - Every article evidence leaf (URL, content_hash, domain, timestamp,
        syndication/cascade lineage) and claim leaf.
    """
    key = private_key if private_key is not None else _resolve_signing_key()
    raw_pub = public_key_raw_bytes(key)
    key_id = compute_key_id(raw_pub)
    pub_b64url = b64url_encode(raw_pub)
    eval_ts = _iso_utc(evaluated_at)

    norm_health = _normalize_coverage_health(coverage_health)
    norm_epistemic = _normalize_epistemic_summary(epistemic)

    raw_leaf_specs: list[tuple[str, str, dict[str, Any]]] = [
        ("coverage_health", "coverage_health", norm_health),
        ("epistemic", "epistemic", norm_epistemic),
    ]

    for idx, art in enumerate(articles or ()):
        art_id = str(
            art.get("article_id")
            if art.get("article_id") is not None
            else (art.get("id") if art.get("id") is not None else idx)
        )
        leaf_data: dict[str, Any] = {
            "canonical_url": str(art.get("canonical_url") or art.get("url") or ""),
            "content_hash": str(art.get("content_hash") or ""),
            "domain": str(art.get("domain") or art.get("publisher_domain") or "").lower(),
            "outlet_name": str(art.get("outlet_name") or art.get("outlet") or ""),
            "published_at": str(art.get("published_at") or ""),
            "is_syndicated": bool(art.get("is_syndicated", False)),
            "independence_group_id": str(art.get("independence_group_id") or ""),
            "cascade_role": str(art.get("cascade_role") or ""),
        }
        # Commit epistemic provenance fields when supplied so independent offline
        # verifiers (e.g., Rust `ultranews-proof`) can recompute (b, d, u, K)
        # straight from the signed Merkle leaves without trusting the server.
        for opt_key in (
            "parent_organization",
            "source_role",
            "source_type",
            "evidence_class",
            "stance",
            "wire_credit",
        ):
            opt_val = art.get(opt_key)
            if isinstance(opt_val, str) and opt_val.strip():
                leaf_data[opt_key] = opt_val.strip()
        if art.get("is_retracted"):
            leaf_data["is_retracted"] = True
        raw_rel = art.get("reliability")
        if raw_rel is not None:
            with contextlib.suppress(TypeError, ValueError):
                leaf_data["reliability"] = round(float(raw_rel), 4)
        raw_leaf_specs.append(("article", f"article:{art_id}", leaf_data))

    for idx, cl in enumerate(claims or ()):
        c_hash = str(cl.get("claim_hash") or f"idx-{idx}")
        raw_leaf_specs.append((
            "claim",
            f"claim:{c_hash}",
            {
                "claim_hash": c_hash,
                "claim_text": str(cl.get("claim_text") or ""),
                "status": str(cl.get("status") or ""),
                "expanded_status": str(cl.get("expanded_status") or ""),
                "belief": round(float(cl.get("belief", 0.0) or 0.0), 4),
                "disbelief": round(float(cl.get("disbelief", 0.0) or 0.0), 4),
                "uncertainty": round(float(cl.get("uncertainty", 1.0) or 0.0), 4),
                "conflict_k": round(float(cl.get("conflict_k", 0.0) or 0.0), 4),
            },
        ))

    # Deterministic leaf order: sorted by (kind, id)
    raw_leaf_specs.sort(key=lambda spec: (spec[0], spec[1]))

    leaves: list[dict[str, Any]] = []
    leaf_hashes: list[str] = []
    for kind, lid, data in raw_leaf_specs:
        l_hash = compute_leaf_hash(kind, lid, data)
        leaf_hashes.append(l_hash)
        leaves.append({
            "kind": kind,
            "id": lid,
            "data": data,
            "leaf_hash": l_hash,
        })

    merkle_root = compute_merkle_root(leaf_hashes)

    payload: dict[str, Any] = {
        "schema_version": RECEIPT_SCHEMA_VERSION,
        "subject_type": str(subject_type or "story"),
        "subject_id": str(subject_id or ""),
        "story_slug": story_slug,
        "title": str(title or ""),
        "evaluated_at": eval_ts,
        "methodology_version": str(methodology_version or DEFAULT_METHODOLOGY_VERSION),
        "epistemic": norm_epistemic,
        "coverage_health": norm_health,
        "merkle_root": merkle_root,
        "leaf_count": len(leaves),
    }

    canonical_bytes = canonicalize_json(payload).encode("utf-8")
    proof_hash = hashlib.sha256(canonical_bytes).hexdigest()
    signature_bytes = key.sign(canonical_bytes)
    signature_b64url = b64url_encode(signature_bytes)

    return {
        "schema_version": RECEIPT_SCHEMA_VERSION,
        "receipt_id": f"rcpt_{proof_hash[:16]}",
        "issued_at": eval_ts,
        "methodology_version": str(methodology_version or DEFAULT_METHODOLOGY_VERSION),
        "key_id": key_id,
        "signature_algorithm": "Ed25519",
        "merkle_root": merkle_root,
        "proof_hash": proof_hash,
        "signature": signature_b64url,
        "public_key": pub_b64url,
        "issuer_jwks_url": ISSUER_JWKS_URL,
        "payload": payload,
        "leaves": leaves,
    }


def verify_receipt_bundle(
    receipt_dict: Mapping[str, Any],
    public_key_b64url: str | None = None,
) -> dict[str, Any]:
    """
    Statelessly verify an ``ultranews-receipt-v1`` bundle (zero DB calls, never
    raises on malformed or tampered input).

    Verifies:
      1. Every leaf hash via ``SHA256(0x00 || utf8(JCS({kind, id, data})))``.
      2. RFC 9162 Merkle root against BOTH ``receipt.merkle_root`` AND
         ``payload.merkle_root`` (plus ``payload.leaf_count``).
      3. ``proof_hash == SHA256(utf8(JCS(payload)))``.
      4. ``key_id == SHA256(raw_32B_pub)[:16]`` (when present).
      5. Ed25519 signature over ``utf8(JCS(payload))``.
    """
    errors: list[str] = []
    if not isinstance(receipt_dict, Mapping):
        return {
            "valid": False,
            "merkle_valid": False,
            "proof_hash_valid": False,
            "signature_valid": False,
            "key_id": "",
            "leaf_count": 0,
            "errors": ["Receipt must be a JSON object."],
        }

    key_id = str(receipt_dict.get("key_id") or "")
    payload = receipt_dict.get("payload")
    leaves = receipt_dict.get("leaves")

    if not isinstance(payload, Mapping):
        errors.append("Missing or invalid 'payload' object.")
    if not isinstance(leaves, list):
        errors.append("Missing or invalid 'leaves' array.")
        leaves = []

    # 1 & 2. Recompute leaf hashes and RFC 9162 Merkle root
    merkle_valid = True
    recomputed_leaf_hashes: list[str] = []
    for idx, leaf in enumerate(leaves):
        if not isinstance(leaf, Mapping):
            merkle_valid = False
            errors.append(f"Leaf {idx} is not an object.")
            continue
        kind = leaf.get("kind")
        lid = leaf.get("id")
        data = leaf.get("data")
        claimed_hash = str(leaf.get("leaf_hash") or "").lower()
        if not isinstance(kind, str) or not isinstance(lid, str) or not claimed_hash:
            merkle_valid = False
            errors.append(f"Leaf {idx} missing required fields (kind, id, leaf_hash).")
            continue
        try:
            expected_leaf = compute_leaf_hash(kind, lid, data)
        except (ValueError, TypeError) as exc:
            merkle_valid = False
            errors.append(f"Leaf {idx} failed JCS canonicalization: {exc}")
            continue
        if expected_leaf != claimed_hash:
            merkle_valid = False
            errors.append(f"Leaf {idx} ({lid}) hash mismatch.")
        recomputed_leaf_hashes.append(expected_leaf)

    if merkle_valid:
        try:
            recomputed_root = compute_merkle_root(recomputed_leaf_hashes)
        except ValueError as exc:
            merkle_valid = False
            recomputed_root = ""
            errors.append(f"Merkle root computation failed: {exc}")

        claimed_root = str(receipt_dict.get("merkle_root") or "").lower()
        payload_root = str(payload.get("merkle_root") or "").lower() if isinstance(payload, Mapping) else ""
        payload_leaf_count = payload.get("leaf_count") if isinstance(payload, Mapping) else None

        if recomputed_root != claimed_root:
            merkle_valid = False
            errors.append("Top-level merkle_root does not match recomputed Merkle tree.")
        if isinstance(payload, Mapping) and recomputed_root != payload_root:
            merkle_valid = False
            errors.append("payload.merkle_root does not match recomputed Merkle tree.")
        if isinstance(payload, Mapping) and payload_leaf_count != len(leaves):
            merkle_valid = False
            errors.append("payload.leaf_count does not match len(leaves).")

    # 3. Recompute proof_hash = SHA256(utf8(JCS(payload)))
    proof_hash_valid = False
    canonical_bytes = b""
    if isinstance(payload, Mapping):
        try:
            canonical_bytes = canonicalize_json(payload).encode("utf-8")
            recomputed_proof = hashlib.sha256(canonical_bytes).hexdigest()
            claimed_proof = str(receipt_dict.get("proof_hash") or "").lower()
            if recomputed_proof == claimed_proof and len(claimed_proof) == 64:
                proof_hash_valid = True
            else:
                errors.append("proof_hash does not match SHA-256 of canonical payload.")
        except (ValueError, TypeError) as exc:
            errors.append(f"Payload failed JCS canonicalization: {exc}")

    # 4 & 5. Verify Ed25519 signature + key_id binding
    signature_valid = False
    pub_b64 = public_key_b64url or str(receipt_dict.get("public_key") or "")
    sig_b64 = str(receipt_dict.get("signature") or "")

    if not pub_b64:
        errors.append("No Ed25519 public key provided or embedded in receipt.")
    elif not sig_b64:
        errors.append("Missing Ed25519 signature.")
    elif canonical_bytes:
        try:
            raw_pub = b64url_decode(pub_b64)
            if len(raw_pub) != 32:
                errors.append(f"Invalid Ed25519 public key length: {len(raw_pub)} bytes.")
            else:
                expected_kid = compute_key_id(raw_pub)
                if key_id and key_id.lower() != expected_kid:
                    errors.append("key_id does not match SHA-256 prefix of public key.")
                else:
                    if not key_id:
                        key_id = expected_kid
                    raw_sig = b64url_decode(sig_b64)
                    if len(raw_sig) != 64:
                        errors.append(f"Invalid Ed25519 signature length: {len(raw_sig)} bytes.")
                    else:
                        pub_obj = Ed25519PublicKey.from_public_bytes(raw_pub)
                        pub_obj.verify(raw_sig, canonical_bytes)
                        signature_valid = True
        except InvalidSignature:
            errors.append("Ed25519 signature verification failed.")
        except ValueError as exc:
            errors.append(f"Malformed key or signature encoding: {exc}")

    valid = merkle_valid and proof_hash_valid and signature_valid and not errors
    return {
        "valid": valid,
        "merkle_valid": merkle_valid,
        "proof_hash_valid": proof_hash_valid,
        "signature_valid": signature_valid,
        "key_id": key_id,
        "leaf_count": len(leaves),
        "errors": errors,
    }


# ---------------------------------------------------------------------------
# Boundary adapters (Django settings & ORM models -> pure cryptographic core)
# ---------------------------------------------------------------------------


def _resolve_signing_key() -> Ed25519PrivateKey:
    """
    Load the configured Ed25519 signing key from Django settings/env, falling
    back to deterministic HKDF-SHA256 derivation from ``SECRET_KEY``.
    """
    configured = ""
    secret = ""
    try:
        from django.conf import settings as dj_settings

        if dj_settings.configured:
            configured = str(getattr(dj_settings, "RECEIPT_ED25519_PRIVATE_KEY", "") or "").strip()
            secret = str(getattr(dj_settings, "SECRET_KEY", "") or "").strip()
    except Exception:
        # Allow standalone non-Django execution in pure unit tests or CLI scripts.
        pass

    if not configured:
        configured = os.environ.get("RECEIPT_ED25519_PRIVATE_KEY", "").strip()
    if configured:
        return load_ed25519_private_key(configured)

    if not secret:
        secret = os.environ.get("SECRET_KEY", "").strip() or "ultranews-dev-fallback-key"
    return derive_ed25519_private_key_from_secret(secret)


def get_issuer_jwks(*, private_key: Ed25519PrivateKey | None = None) -> dict[str, Any]:
    """Return the issuer's RFC 8037 OKP Ed25519 JWKS document."""
    key = private_key if private_key is not None else _resolve_signing_key()
    return build_issuer_jwks(key)


def _attr_or_key(obj: Any, key: str, default: Any = "") -> Any:
    if isinstance(obj, Mapping):
        return obj.get(key, default)
    return getattr(obj, key, default)


def build_story_receipt(
    story: Any,
    articles: Sequence[Any] | None = None,
    claims: Sequence[Any] | None = None,
    coverage_health: Mapping[str, Any] | None = None,
    *,
    epistemic: Mapping[str, Any] | None = None,
    evaluated_at: datetime | str | None = None,
    private_key: Ed25519PrivateKey | None = None,
) -> dict[str, Any]:
    """
    Boundary adapter building an offline-verifiable ``ultranews-receipt-v1``
    cryptographic receipt for a Story (accepting Django ORM models or plain dicts).

    Defers heavy ``content``, ``embedding``, and ``search_vector`` columns when
    querying ``story.articles`` and always commits ``coverage_health`` inside
    the Merkle tree and signed payload.
    """
    if articles is None:
        if story is not None and hasattr(story, "articles"):
            qs = story.articles
            if hasattr(qs, "select_related"):
                qs = qs.select_related("source")
            if hasattr(qs, "defer"):
                qs = qs.defer("content", "embedding", "search_vector")
            if hasattr(qs, "order_by"):
                qs = qs.order_by("published_date", "id")
            articles = list(qs)
        else:
            articles = []

    if claims is None:
        if story is not None and hasattr(story, "claims"):
            cqs = story.claims
            if hasattr(cqs, "order_by"):
                cqs = cqs.order_by("claim_hash", "id")
            claims = list(cqs)
        else:
            claims = []

    story_title_for_stance = str(_attr_or_key(story, "title", "") or "") if story is not None else ""
    from core.services.epistemics import _extract_article_evidence_input

    # Adapt articles to clean leaf dicts
    article_dicts: list[dict[str, Any]] = []
    for idx, art in enumerate(articles):
        src = _attr_or_key(art, "source", None)
        pub_dt = _attr_or_key(art, "published_date", None) or _attr_or_key(art, "published_at", None)
        pub_iso = pub_dt.isoformat() if hasattr(pub_dt, "isoformat") else str(pub_dt or "")
        domain = (
            str(_attr_or_key(art, "publisher_domain", "") or _attr_or_key(art, "domain", "")).strip()
            or str(_attr_or_key(src, "publisher_domain", "") or _attr_or_key(src, "independence_key", "")).strip()
        ).lower()
        outlet = (
            str(_attr_or_key(art, "outlet_name", "") or _attr_or_key(art, "outlet", "")).strip()
            or str(_attr_or_key(src, "name", "")).strip()
            or domain
        )
        art_id = _attr_or_key(art, "id", None)
        if art_id is None:
            art_id = _attr_or_key(art, "article_id", idx)
        ev_in = _extract_article_evidence_input(art, claim_text=story_title_for_stance)
        art_dict: dict[str, Any] = {
            "article_id": art_id,
            "canonical_url": str(_attr_or_key(art, "canonical_url", "") or _attr_or_key(art, "url", "") or ""),
            "content_hash": str(_attr_or_key(art, "content_hash", "") or ""),
            "domain": domain or ev_in.domain,
            "outlet_name": outlet or ev_in.outlet_name,
            "published_at": pub_iso,
            "is_syndicated": ev_in.is_syndicated,
            "independence_group_id": ev_in.independence_group_id,
            "cascade_role": ev_in.cascade_role,
            "source_role": ev_in.source_role,
            "source_type": ev_in.source_type,
            "evidence_class": ev_in.evidence_class,
            "stance": ev_in.stance,
        }
        if ev_in.parent_organization:
            art_dict["parent_organization"] = ev_in.parent_organization
        if ev_in.wire_credit:
            art_dict["wire_credit"] = ev_in.wire_credit
        if ev_in.is_retracted:
            art_dict["is_retracted"] = True
        if ev_in.reliability is not None:
            art_dict["reliability"] = ev_in.reliability
        article_dicts.append(art_dict)

    # Adapt claims to clean leaf dicts
    claim_dicts: list[dict[str, Any]] = []
    for idx, cl in enumerate(claims):
        c_hash = str(_attr_or_key(cl, "claim_hash", "") or f"claim-{idx}")
        claim_dicts.append({
            "claim_hash": c_hash,
            "claim_text": str(_attr_or_key(cl, "claim_text", "") or ""),
            "status": str(_attr_or_key(cl, "status", "") or ""),
            "expanded_status": str(_attr_or_key(cl, "expanded_status", "") or ""),
            "belief": float(_attr_or_key(cl, "belief", 0.0) or 0.0),
            "disbelief": float(_attr_or_key(cl, "disbelief", 0.0) or 0.0),
            "uncertainty": float(_attr_or_key(cl, "uncertainty", 1.0) or 0.0),
            "conflict_k": float(_attr_or_key(cl, "conflict_k", 0.0) or 0.0),
        })

    # Resolve epistemic summary (explicit > Story fields > computed on the fly)
    epistemic_dict: Mapping[str, Any] | None = epistemic
    if epistemic_dict is None and story is not None:
        has_story_epistemic = (
            _attr_or_key(story, "effective_origins", 0.0)
            or _attr_or_key(story, "belief", 0.0)
            or _attr_or_key(story, "disbelief", 0.0)
        )
        if has_story_epistemic:
            b = float(_attr_or_key(story, "belief", 0.0) or 0.0)
            d = float(_attr_or_key(story, "disbelief", 0.0) or 0.0)
            u = float(_attr_or_key(story, "uncertainty", 1.0) or 0.0)
            k = float(_attr_or_key(story, "conflict_k", 0.0) or 0.0)
            eff = float(_attr_or_key(story, "effective_origins", 0.0) or 0.0)
            epistemic_dict = {
                "belief": b,
                "disbelief": d,
                "uncertainty": u,
                "conflict_k": k,
                "effective_origins": eff,
                "projected_probability": b + 0.5 * u,
                "label": str(_attr_or_key(story, "epistemic_label", "") or ""),
            }
        elif articles:
            from core.services.epistemics import evaluate_story_epistemics

            epistemic_dict = evaluate_story_epistemics(story, articles=articles)

    story_slug = str(_attr_or_key(story, "slug", "") or "") if story is not None else ""
    story_title = str(_attr_or_key(story, "title", "") or "") if story is not None else ""
    subject_id = story_slug or str(_attr_or_key(story, "id", "unknown") if story is not None else "unknown")

    return build_verification_receipt(
        subject_type="story",
        subject_id=subject_id,
        title=story_title,
        story_slug=story_slug or None,
        evaluated_at=evaluated_at,
        methodology_version=DEFAULT_METHODOLOGY_VERSION,
        epistemic=epistemic_dict,
        articles=article_dicts,
        claims=claim_dicts,
        coverage_health=coverage_health,
        private_key=private_key,
    )
