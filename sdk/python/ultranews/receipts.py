"""
Offline cryptographic verification for Ultra News ``ultranews-receipt-v1`` bundles.

Implements exact 4-language byte parity (Python, TypeScript, Rust, Go) using only
the Python standard library for RFC 8785 Canonical JSON (JCS) and RFC 9162 SHA-256
Merkle trees, with optional ``cryptography`` support for Ed25519 verification and
graceful status reporting when ``cryptography`` is absent.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import json
import math
import re
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass, field
from typing import Any

RECEIPT_SCHEMA_VERSION = "ultranews-receipt-v1"
_HEX_64_RE = re.compile(r"^[0-9a-f]{64}$")
_SAFE_JS_INT_MAX = 9_007_199_254_740_991  # 2**53 - 1


def has_ed25519_support() -> bool:
    """Return True when the optional ``cryptography`` package is importable."""
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import (  # noqa: F401
            Ed25519PublicKey,
        )

        return True
    except Exception:  # noqa: BLE001
        return False


def _decode_base64url(raw: str) -> bytes | None:
    cleaned = raw.strip()
    if not cleaned:
        return None
    normalized = cleaned.replace("-", "+").replace("_", "/")
    if len(normalized) % 4 == 1:
        return None
    padded = normalized + ("=" * ((4 - len(normalized) % 4) % 4))
    try:
        return base64.b64decode(padded, validate=True)
    except (binascii.Error, ValueError):
        return None


def _normalize_b64url_unpadded(raw: str) -> str:
    return raw.strip().replace("+", "-").replace("/", "_").rstrip("=")


def canonicalize_json(value: Any) -> str:
    """
    Serialize ``value`` according to RFC 8785 JSON Canonicalization Scheme (JCS):

      - UTF-8 output (``ensure_ascii=False``) with compact ``,`` and ``:`` separators.
      - Object keys ordered by UTF-16 code units (``key.encode('utf-16-be')``),
        matching ECMAScript ``JSON.stringify`` / ``Array.prototype.sort`` across BMP
        and astral Unicode planes.
      - Whole finite floats (``1.0``, ``-0.0``) serialized as plain integers (``1``, ``0``).
      - Rejects ``NaN`` and ``±Infinity`` with ``ValueError``.
    """
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if math.isnan(value) or math.isinf(value):
            raise ValueError(f"Cannot canonicalize non-finite float in JCS: {value!r}")
        if value == 0.0:
            return "0"
        if value.is_integer() and -_SAFE_JS_INT_MAX <= int(value) <= _SAFE_JS_INT_MAX:
            return str(int(value))
        return json.dumps(value, allow_nan=False)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonicalize_json(item) for item in value) + "]"
    if isinstance(value, Mapping):
        str_items = [(str(k), v) for k, v in value.items()]
        str_items.sort(key=lambda pair: pair[0].encode("utf-16-be"))
        rendered = [
            f"{json.dumps(k, ensure_ascii=False)}:{canonicalize_json(v)}"
            for k, v in str_items
        ]
        return "{" + ",".join(rendered) + "}"
    raise TypeError(f"Unsupported type for JCS canonicalization: {type(value).__name__}")


def compute_leaf_hash(canonical_json: str) -> str:
    """
    Compute RFC 9162 domain-separated Merkle leaf hash:
    ``SHA-256(0x00 || UTF8(canonical_json))`` as lowercase 64-character hex.
    """
    return hashlib.sha256(b"\x00" + canonical_json.encode("utf-8")).hexdigest()


def _merkle_subtree(leaves: Sequence[bytes]) -> bytes:
    n = len(leaves)
    if n == 1:
        return leaves[0]
    # Largest power of two strictly less than n (RFC 9162 §2.1.1).
    split = 1 << ((n - 1).bit_length() - 1)
    left = _merkle_subtree(leaves[:split])
    right = _merkle_subtree(leaves[split:])
    return hashlib.sha256(b"\x01" + left + right).digest()


def compute_merkle_root(leaf_hashes_hex: Sequence[str]) -> str:
    """
    Compute RFC 9162 §2.1.1 binary SHA-256 Merkle root over 64-char hex leaf digests:

      - ``n == 0``: ``SHA-256(b"")``
      - ``n == 1``: ``leaf_hashes_hex[0]`` (normalized lowercase)
      - ``n >= 2``: ``SHA-256(0x01 || MTH(0..k) || MTH(k..n))`` where ``k = max 2^m < n``
    """
    if not leaf_hashes_hex:
        return hashlib.sha256(b"").hexdigest()

    raw_leaves: list[bytes] = []
    for item in leaf_hashes_hex:
        if not isinstance(item, str):
            raise TypeError("Each Merkle leaf digest must be a hex string.")
        cleaned = item.strip().lower()
        if not _HEX_64_RE.match(cleaned):
            raise ValueError(f"Invalid 32-byte SHA-256 leaf digest: {item[:24]!r}")
        raw_leaves.append(bytes.fromhex(cleaned))

    if len(raw_leaves) == 1:
        return raw_leaves[0].hex()
    return _merkle_subtree(raw_leaves).hex()


def verify_ed25519_signature(
    message_bytes: bytes,
    signature_b64url: str,
    public_key_b64url: str,
    *,
    _disable_cryptography: bool = False,
) -> tuple[bool, bool | None]:
    """
    Verify an Ed25519 signature over ``message_bytes``.

    Returns ``(supported, valid)``:
      - ``(True, True)``  when ``cryptography`` verified the signature cleanly.
      - ``(True, False)`` when ``cryptography`` is available and key/signature is invalid.
      - ``(False, None)`` when ``cryptography`` is not installed in the runtime.
    """
    if _disable_cryptography:
        return False, None
    try:
        from cryptography.exceptions import InvalidSignature
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    except Exception:  # noqa: BLE001
        return False, None

    pub_bytes = _decode_base64url(public_key_b64url)
    sig_bytes = _decode_base64url(signature_b64url)
    if pub_bytes is None or len(pub_bytes) != 32:
        return True, False
    if sig_bytes is None or len(sig_bytes) != 64:
        return True, False

    try:
        pub_key = Ed25519PublicKey.from_public_bytes(pub_bytes)
        pub_key.verify(sig_bytes, message_bytes)
        return True, True
    except InvalidSignature:
        return True, False
    except Exception:  # noqa: BLE001
        return True, False


@dataclass(frozen=True)
class ReceiptVerificationResult:
    """
    Complete offline cryptographic audit verdict for an ``ultranews-receipt-v1`` bundle.

    Supports both attribute access (``result.valid``) and mapping access
    (``result["valid"]`` / ``result.to_dict()``) for ergonomic scripting.
    """

    valid: bool
    merkle_valid: bool
    proof_hash_valid: bool
    signature_valid: bool | None
    signature_status: str  # "verified" | "invalid" | "unsupported" | "no_key"
    ed25519_available: bool
    key_source: str | None  # "jwks" | "embedded" | None
    key_id: str
    leaf_count: int
    computed_merkle_root: str
    computed_proof_hash: str
    errors: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def __getitem__(self, key: str) -> Any:
        return getattr(self, key)


def _find_jwk(jwks: Mapping[str, Any], key_id: str) -> Mapping[str, Any] | None:
    keys = jwks.get("keys")
    if not isinstance(keys, Sequence):
        return None
    target = key_id.strip().lower()
    for entry in keys:
        if not isinstance(entry, Mapping):
            continue
        kid = str(entry.get("kid") or "").strip().lower()
        if (
            kid == target
            and entry.get("kty") == "OKP"
            and entry.get("crv") == "Ed25519"
            and isinstance(entry.get("x"), str)
            and entry["x"].strip()
        ):
            return entry
    return None


def verify_receipt_offline(
    receipt: Mapping[str, Any],
    jwks: Mapping[str, Any] | None = None,
    *,
    allow_unsupported_ed25519: bool = False,
    _disable_cryptography: bool = False,
) -> ReceiptVerificationResult:
    """
    Verify an ``ultranews-receipt-v1`` bundle completely offline:

      1. Re-canonicalizes and hashes every leaf: ``SHA-256(0x00 || UTF8(JCS({kind, id, data})))``.
      2. Recomputes the RFC 9162 §2.1.1 Merkle root and checks top-level and payload commitments.
      3. Recomputes ``proof_hash = SHA-256(UTF8(JCS(payload)))``.
      4. Resolves the Ed25519 public key (strictly pinned to ``jwks`` when provided,
         never falling back to an untrusted embedded key if ``key_id`` is missing from ``jwks``),
         checks ``key_id == SHA-256(raw_pub)[:16]``, and verifies the Ed25519 signature.

    If ``cryptography`` is not installed, SHA-256 leaf, Merkle root, ``proof_hash``, and
    ``key_id`` fingerprint checks still run in pure stdlib and ``signature_status`` is
    reported gracefully as ``"unsupported"`` (``ed25519_available=False``).
    """
    errors: list[str] = []
    crypto_available = False if _disable_cryptography else has_ed25519_support()

    if not isinstance(receipt, Mapping) or not isinstance(receipt.get("payload"), Mapping):
        return ReceiptVerificationResult(
            valid=False,
            merkle_valid=False,
            proof_hash_valid=False,
            signature_valid=False if crypto_available else None,
            signature_status="invalid",
            ed25519_available=crypto_available,
            key_source=None,
            key_id="",
            leaf_count=0,
            computed_merkle_root="",
            computed_proof_hash="",
            errors=["Receipt bundle must be a mapping containing a 'payload' object."],
        )

    schema_version = receipt.get("schema_version")
    schema_ok = schema_version in (None, "", RECEIPT_SCHEMA_VERSION)
    if not schema_ok:
        errors.append(
            f"Unsupported receipt schema_version {schema_version!r} (expected {RECEIPT_SCHEMA_VERSION!r})."
        )

    payload: Mapping[str, Any] = receipt["payload"]
    raw_leaves = receipt.get("leaves")
    leaves: Sequence[ Any] = raw_leaves if isinstance(raw_leaves, Sequence) and not isinstance(raw_leaves, (str, bytes)) else []

    recomputed_hashes: list[str] = []
    all_leaves_ok = True
    for idx, leaf in enumerate(leaves):
        if not isinstance(leaf, Mapping):
            all_leaves_ok = False
            errors.append(f"Leaf[{idx}] is not a JSON object.")
            continue
        leaf_obj: dict[str, Any] = {
            "kind": leaf.get("kind"),
            "data": leaf.get("data"),
        }
        if "id" in leaf:
            leaf_obj["id"] = leaf.get("id")
        try:
            computed_leaf_hash = compute_leaf_hash(canonicalize_json(leaf_obj))
            recomputed_hashes.append(computed_leaf_hash)
            declared_leaf_hash = str(leaf.get("leaf_hash") or "").strip().lower()
            if not declared_leaf_hash or declared_leaf_hash != computed_leaf_hash:
                all_leaves_ok = False
                errors.append(
                    f"Leaf[{idx}] ({leaf.get('kind')}:{leaf.get('id')}) hash mismatch: "
                    f"expected {declared_leaf_hash or '<empty>'}, computed {computed_leaf_hash}."
                )
        except Exception as exc:  # noqa: BLE001
            all_leaves_ok = False
            errors.append(f"Leaf[{idx}] canonicalization failed: {exc}")

    computed_merkle_root = ""
    merkle_valid = False
    try:
        computed_merkle_root = compute_merkle_root(recomputed_hashes)
        declared_root = str(receipt.get("merkle_root") or "").strip().lower()
        payload_root_raw = payload.get("merkle_root")
        payload_root = (
            payload_root_raw.strip().lower() if isinstance(payload_root_raw, str) else None
        )
        payload_leaf_count = payload.get("leaf_count")
        checked_leaf_count = (
            payload_leaf_count
            if isinstance(payload_leaf_count, int) and not isinstance(payload_leaf_count, bool)
            else None
        )

        if not declared_root or declared_root != computed_merkle_root:
            errors.append(
                f"Merkle root mismatch: receipt declares {declared_root or '<empty>'}, "
                f"computed {computed_merkle_root}."
            )
        if payload_root is not None and payload_root != computed_merkle_root:
            errors.append(
                f"Payload merkle_root ({payload_root}) does not match computed Merkle root ({computed_merkle_root})."
            )
        if checked_leaf_count is not None and checked_leaf_count != len(leaves):
            errors.append(
                f"Payload leaf_count ({checked_leaf_count}) does not match leaves length ({len(leaves)})."
            )

        merkle_valid = (
            all_leaves_ok
            and bool(declared_root)
            and declared_root == computed_merkle_root
            and (payload_root is None or payload_root == computed_merkle_root)
            and (checked_leaf_count is None or checked_leaf_count == len(leaves))
        )
    except Exception as exc:  # noqa: BLE001
        merkle_valid = False
        errors.append(f"Merkle root computation failed: {exc}")

    canonical_payload_bytes: bytes | None = None
    computed_proof_hash = ""
    proof_hash_valid = False
    try:
        canonical_payload_bytes = canonicalize_json(payload).encode("utf-8")
        computed_proof_hash = hashlib.sha256(canonical_payload_bytes).hexdigest()
        declared_proof_hash = str(receipt.get("proof_hash") or "").strip().lower()
        proof_hash_valid = bool(declared_proof_hash) and declared_proof_hash == computed_proof_hash
        if not proof_hash_valid:
            errors.append(
                f"proof_hash mismatch: receipt declares {declared_proof_hash or '<empty>'}, "
                f"computed {computed_proof_hash}."
            )
    except Exception as exc:  # noqa: BLE001
        proof_hash_valid = False
        errors.append(f"Payload canonicalization failed: {exc}")

    key_id = str(receipt.get("key_id") or "").strip().lower()
    raw_embedded = receipt.get("public_key")
    embedded_key = raw_embedded.strip() if isinstance(raw_embedded, str) and raw_embedded.strip() else None

    resolved_pub_b64url: str | None = None
    key_source: str | None = None
    signature_status = "no_key"
    signature_valid: bool | None = False

    if jwks is not None:
        matched_jwk = _find_jwk(jwks, key_id) if key_id else None
        if matched_jwk is None:
            signature_status = "no_key"
            signature_valid = False
            errors.append(
                f"Key ID {key_id!r} was not found in the supplied issuer JWKS."
                if key_id
                else "Receipt is missing 'key_id' required for JWKS key lookup."
            )
        elif embedded_key and _normalize_b64url_unpadded(embedded_key) != _normalize_b64url_unpadded(
            str(matched_jwk["x"])
        ):
            signature_status = "invalid"
            signature_valid = False
            errors.append(f"Embedded public_key conflicts with trusted JWKS entry for kid {key_id!r}.")
        else:
            resolved_pub_b64url = str(matched_jwk["x"]).strip()
            key_source = "jwks"
    elif embedded_key:
        resolved_pub_b64url = embedded_key
        key_source = "embedded"
    else:
        signature_status = "no_key"
        signature_valid = False
        errors.append("No issuer JWKS or embedded public_key available to verify Ed25519 signature.")

    if resolved_pub_b64url and canonical_payload_bytes is not None:
        pub_bytes = _decode_base64url(resolved_pub_b64url)
        sig_str = str(receipt.get("signature") or "").strip()
        sig_bytes = _decode_base64url(sig_str)
        alg = str(receipt.get("signature_algorithm") or "").strip().lower()

        if alg and alg not in ("ed25519", "eddsa"):
            signature_status = "invalid"
            signature_valid = False
            errors.append(f"Unsupported signature_algorithm {receipt.get('signature_algorithm')!r}.")
        elif pub_bytes is None or len(pub_bytes) != 32:
            signature_status = "invalid"
            signature_valid = False
            errors.append("Ed25519 public key must decode to exactly 32 bytes.")
        else:
            derived_kid = hashlib.sha256(pub_bytes).hexdigest()[:16]
            if key_id and derived_kid != key_id:
                signature_status = "invalid"
                signature_valid = False
                errors.append(
                    f"Key ID {key_id!r} does not match SHA-256 fingerprint {derived_kid!r} of public key."
                )
            elif sig_bytes is None or len(sig_bytes) != 64:
                signature_status = "invalid"
                signature_valid = False
                errors.append("Ed25519 signature must decode to exactly 64 bytes.")
            else:
                supported, verified = verify_ed25519_signature(
                    canonical_payload_bytes,
                    sig_str,
                    resolved_pub_b64url,
                    _disable_cryptography=_disable_cryptography,
                )
                if not supported:
                    signature_status = "unsupported"
                    signature_valid = None
                    if not allow_unsupported_ed25519:
                        errors.append(
                            "Optional 'cryptography' package is not installed; SHA-256 Merkle & proof_hash "
                            "checked in stdlib, but Ed25519 signature could not be cryptographically verified."
                        )
                elif verified:
                    signature_status = "verified"
                    signature_valid = True
                else:
                    signature_status = "invalid"
                    signature_valid = False
                    errors.append("Ed25519 cryptographic signature check failed.")

    sig_passes = signature_status == "verified" or (
        allow_unsupported_ed25519 and signature_status == "unsupported"
    )
    overall_valid = schema_ok and merkle_valid and proof_hash_valid and sig_passes

    return ReceiptVerificationResult(
        valid=overall_valid,
        merkle_valid=merkle_valid,
        proof_hash_valid=proof_hash_valid,
        signature_valid=signature_valid,
        signature_status=signature_status,
        ed25519_available=crypto_available,
        key_source=key_source,
        key_id=key_id,
        leaf_count=len(leaves),
        computed_merkle_root=computed_merkle_root,
        computed_proof_hash=computed_proof_hash,
        errors=errors,
    )
