//! Independent `ultranews-receipt-v1` cryptographic verification and signing.
//!
//! Verifies all 6 canonical byte-parity rules:
//! 1. Schema (`ultranews-receipt-v1`) and algorithm (`Ed25519`) validation.
//! 2. Per-leaf RFC 9162 digest recomputation: `SHA256(0x00 || utf8(JCS({kind, id?, data})))`.
//! 3. RFC 9162 §2.1.1 split-promote Merkle root (`0x01 || L || R`, no duplicate-last)
//!    cross-checked against BOTH top-level `merkle_root` and signed `payload.merkle_root`
//!    plus `payload.leaf_count`.
//! 4. Canonical payload digest: `proof_hash = SHA256(utf8(JCS(payload)))`.
//! 5. Public key binding: `key_id == SHA256(raw_32B_pub)[:16]`, strictly pinned to issuer
//!    JWKS (`/.well-known/ultranews-issuer.json`) whenever a JWKS is supplied.
//! 6. Strict Ed25519 signature verification (`verify_strict`, rejecting small-order keys
//!    and malleable signatures) over `utf8(JCS(payload))`.

use crate::jcs;
use crate::merkle::{self, InclusionProof, MerkleError};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fmt;

/// Expected receipt wire schema version.
pub const RECEIPT_SCHEMA_VERSION: &str = "ultranews-receipt-v1";

/// Expected issuer JWKS schema version.
pub const ISSUER_JWKS_SCHEMA_VERSION: &str = "ultranews-issuer-v1";

/// Default issuer JWKS discovery path.
pub const DEFAULT_ISSUER_JWKS_URL: &str = "/api/v1/.well-known/ultranews-issuer.json";

/// Single Merkle leaf committed inside a `VerificationReceipt`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReceiptLeaf {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<Value>,
    pub data: Value,
    #[serde(default)]
    pub leaf_hash: String,
}

impl ReceiptLeaf {
    /// Build the exact `{ kind, id?, data }` JSON object hashed into `leaf_hash`.
    pub fn canonical_input(&self) -> Value {
        let mut obj = Map::with_capacity(3);
        obj.insert("data".to_string(), self.data.clone());
        if let Some(id) = &self.id {
            obj.insert("id".to_string(), id.clone());
        }
        obj.insert("kind".to_string(), Value::String(self.kind.clone()));
        Value::Object(obj)
    }

    /// Recompute this leaf's RFC 9162 domain-separated hash `SHA256(0x00 || JCS({kind, id?, data}))`.
    pub fn compute_hash(&self) -> Result<String, MerkleError> {
        let canonical = jcs::canonicalize_json(&self.canonical_input())?;
        Ok(merkle::leaf_hash(&canonical))
    }

    /// Construct a new leaf and immediately populate its RFC 9162 `leaf_hash`.
    pub fn new(kind: impl Into<String>, id: impl Into<String>, data: Value) -> Result<Self, MerkleError> {
        let mut leaf = Self {
            kind: kind.into(),
            id: Some(Value::String(id.into())),
            data,
            leaf_hash: String::new(),
        };
        leaf.leaf_hash = leaf.compute_hash()?;
        Ok(leaf)
    }
}

/// Complete `ultranews-receipt-v1` offline-verifiable receipt bundle.
///
/// `payload` is intentionally stored as a `serde_json::Value` so arbitrary forward-compatible
/// fields are preserved verbatim during RFC 8785 JCS canonicalization.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VerificationReceipt {
    #[serde(default)]
    pub schema_version: String,
    #[serde(default)]
    pub receipt_id: String,
    #[serde(default)]
    pub issued_at: String,
    #[serde(default)]
    pub methodology_version: String,
    #[serde(default)]
    pub key_id: String,
    #[serde(default)]
    pub signature_algorithm: String,
    #[serde(default)]
    pub merkle_root: String,
    #[serde(default)]
    pub proof_hash: String,
    #[serde(default)]
    pub signature: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub public_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issuer_jwks_url: Option<String>,
    pub payload: Value,
    #[serde(default)]
    pub leaves: Vec<ReceiptLeaf>,
}

/// Single RFC 8037 OKP Ed25519 key entry in an Ultra News issuer JWKS document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssuerJwk {
    pub kid: String,
    pub kty: String,
    pub crv: String,
    pub x: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub r#use: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alg: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub valid_from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub valid_until: Option<String>,
}

/// Issuer JWKS keyset served at `/.well-known/ultranews-issuer.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssuerJwks {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub issuer: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schema_version: Option<String>,
    pub keys: Vec<IssuerJwk>,
}

/// Where the Ed25519 verifying key was sourced from during verification.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeySource {
    /// Key was matched by `kid` inside a caller-supplied trusted issuer JWKS.
    TrustedJwks,
    /// Key was taken from the receipt's self-embedded `public_key` field (unpinned trust).
    EmbeddedPublicKey,
    /// No usable public key was found.
    None,
}

/// Structured audit report returned by [`verify_receipt`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VerificationReport {
    pub valid: bool,
    pub schema_valid: bool,
    pub leaves_valid: bool,
    pub merkle_valid: bool,
    pub proof_hash_valid: bool,
    pub key_id_valid: bool,
    pub signature_valid: bool,
    pub key_source: KeySource,
    pub key_id: String,
    pub leaf_count: usize,
    pub computed_merkle_root: String,
    pub computed_proof_hash: String,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

/// Errors encountered when signing or constructing a receipt or inclusion proof.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReceiptError {
    PayloadNotObject,
    Merkle(MerkleError),
}

impl fmt::Display for ReceiptError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PayloadNotObject => write!(f, "receipt payload must be a JSON object"),
            Self::Merkle(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for ReceiptError {}

impl From<MerkleError> for ReceiptError {
    fn from(err: MerkleError) -> Self {
        Self::Merkle(err)
    }
}

/// Derive the canonical 16-hex-character `key_id` (`SHA256(raw_32B_pub)[:16]`).
pub fn derive_key_id(raw_public_key: &[u8; 32]) -> String {
    let digest = merkle::sha256_hex(raw_public_key);
    digest[..16].to_string()
}

/// Encode raw bytes as unpadded RFC 4648 §5 base64url.
pub fn encode_base64url_nopad(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Decode strictly unpadded base64url into an exact-length byte array.
pub fn decode_base64url_fixed<const N: usize>(input: &str) -> Result<[u8; N], String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("base64url value is empty".to_string());
    }
    if trimmed.contains('=') {
        return Err("base64url value must be unpadded (no '=' characters)".to_string());
    }
    let decoded = URL_SAFE_NO_PAD
        .decode(trimmed)
        .map_err(|err| format!("invalid base64url encoding: {err}"))?;
    if decoded.len() != N {
        return Err(format!(
            "expected {N} raw bytes after base64url decoding, got {}",
            decoded.len()
        ));
    }
    let mut out = [0u8; N];
    out.copy_from_slice(&decoded);
    Ok(out)
}

/// Build an [`IssuerJwks`] containing the public Ed25519 key derived from a 32-byte seed.
pub fn jwks_from_seed(seed: &[u8; 32]) -> IssuerJwks {
    let signing_key = SigningKey::from_bytes(seed);
    let raw_pub = signing_key.verifying_key().to_bytes();
    let kid = derive_key_id(&raw_pub);
    IssuerJwks {
        issuer: Some("ultra-news".to_string()),
        schema_version: Some(ISSUER_JWKS_SCHEMA_VERSION.to_string()),
        keys: vec![IssuerJwk {
            kid,
            kty: "OKP".to_string(),
            crv: "Ed25519".to_string(),
            x: encode_base64url_nopad(&raw_pub),
            r#use: Some("sig".to_string()),
            alg: Some("EdDSA".to_string()),
            status: Some("active".to_string()),
            valid_from: None,
            valid_until: None,
        }],
    }
}

/// Populate leaf hashes, Merkle root, `payload.merkle_root`, `payload.leaf_count`,
/// `proof_hash`, `key_id`, `public_key`, and Ed25519 `signature` using a 32-byte Ed25519 seed.
///
/// Useful for golden-vector generation, self-tests, and cross-language conformance checks.
pub fn sign_receipt(
    receipt: &mut VerificationReceipt,
    seed: &[u8; 32],
) -> Result<(), ReceiptError> {
    if !receipt.payload.is_object() {
        return Err(ReceiptError::PayloadNotObject);
    }

    let mut leaf_hashes = Vec::with_capacity(receipt.leaves.len());
    for leaf in &mut receipt.leaves {
        let h = leaf.compute_hash()?;
        leaf.leaf_hash = h.clone();
        leaf_hashes.push(h);
    }

    let root = merkle::merkle_root(&leaf_hashes)?;
    let leaf_count = receipt.leaves.len();

    if let Some(map) = receipt.payload.as_object_mut() {
        map.entry("schema_version".to_string())
            .or_insert_with(|| Value::String(RECEIPT_SCHEMA_VERSION.to_string()));
        map.insert("merkle_root".to_string(), Value::String(root.clone()));
        map.insert("leaf_count".to_string(), Value::from(leaf_count as u64));
    }

    let canonical_payload_bytes =
        jcs::canonicalize_bytes(&receipt.payload).map_err(MerkleError::from)?;
    let p_hash = merkle::sha256_hex(&canonical_payload_bytes);

    let signing_key = SigningKey::from_bytes(seed);
    let raw_pub = signing_key.verifying_key().to_bytes();
    let sig = signing_key.sign(&canonical_payload_bytes);

    receipt.schema_version = RECEIPT_SCHEMA_VERSION.to_string();
    receipt.signature_algorithm = "Ed25519".to_string();
    receipt.key_id = derive_key_id(&raw_pub);
    receipt.public_key = Some(encode_base64url_nopad(&raw_pub));
    if receipt.issuer_jwks_url.is_none() {
        receipt.issuer_jwks_url = Some(DEFAULT_ISSUER_JWKS_URL.to_string());
    }
    receipt.merkle_root = root;
    receipt.proof_hash = p_hash;
    receipt.signature = encode_base64url_nopad(&sig.to_bytes());

    Ok(())
}

/// Generate a verifiable RFC 9162 inclusion proof for `receipt.leaves[leaf_index]`.
///
/// Always recomputes leaf hashes directly from each leaf's `{ kind, id?, data }` so the
/// proof reflects the committed content rather than trusting unverified `leaf_hash` fields.
pub fn inclusion_proof_for_receipt(
    receipt: &VerificationReceipt,
    leaf_index: usize,
) -> Result<InclusionProof, MerkleError> {
    let computed_hashes: Result<Vec<String>, MerkleError> =
        receipt.leaves.iter().map(ReceiptLeaf::compute_hash).collect();
    let hashes = computed_hashes?;
    merkle::audit_proof(&hashes, leaf_index)
}

/// Independently verify an `ultranews-receipt-v1` cryptographic receipt bundle.
///
/// When `jwks` is `Some`, key resolution is strictly pinned to that JWKS: an unknown
/// `key_id` or a conflict between the receipt's embedded `public_key` and the JWKS key
/// fails verification immediately (never falling back to an untrusted embedded key).
pub fn verify_receipt(
    receipt: &VerificationReceipt,
    jwks: Option<&IssuerJwks>,
) -> VerificationReport {
    let mut errors: Vec<String> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    // 1. Schema & algorithm checks.
    let mut schema_valid = true;
    if receipt.schema_version != RECEIPT_SCHEMA_VERSION {
        schema_valid = false;
        errors.push(format!(
            "unsupported schema_version {:?} (expected {:?})",
            receipt.schema_version, RECEIPT_SCHEMA_VERSION
        ));
    }

    if !receipt.payload.is_object() {
        schema_valid = false;
        errors.push("receipt.payload must be a JSON object".to_string());
    } else if let Some(payload_schema) = receipt.payload.get("schema_version") {
        if payload_schema.as_str() != Some(RECEIPT_SCHEMA_VERSION) {
            schema_valid = false;
            errors.push(format!(
                "payload.schema_version mismatch: {payload_schema:?} (expected {:?})",
                RECEIPT_SCHEMA_VERSION
            ));
        }
    }

    let alg_lower = receipt.signature_algorithm.trim().to_ascii_lowercase();
    if alg_lower != "ed25519" && alg_lower != "eddsa" {
        schema_valid = false;
        errors.push(format!(
            "unsupported signature_algorithm {:?} (expected \"Ed25519\")",
            receipt.signature_algorithm
        ));
    }

    // 2. Per-leaf RFC 9162 hash recomputation.
    let mut leaves_valid = true;
    let mut recomputed_leaf_hashes = Vec::with_capacity(receipt.leaves.len());
    for (idx, leaf) in receipt.leaves.iter().enumerate() {
        match leaf.compute_hash() {
            Ok(computed) => {
                if leaf.leaf_hash != computed {
                    leaves_valid = false;
                    errors.push(format!(
                        "leaf[{idx}] ({}) hash mismatch: declared {:?}, computed {:?}",
                        leaf.kind, leaf.leaf_hash, computed
                    ));
                }
                recomputed_leaf_hashes.push(computed);
            }
            Err(err) => {
                leaves_valid = false;
                errors.push(format!("leaf[{idx}] ({}) canonicalization failed: {err}", leaf.kind));
            }
        }
    }

    // 3. RFC 9162 Merkle root + payload commitment checks.
    let computed_merkle_root = if recomputed_leaf_hashes.len() == receipt.leaves.len() {
        match merkle::merkle_root(&recomputed_leaf_hashes) {
            Ok(root) => root,
            Err(err) => {
                errors.push(format!("merkle root computation failed: {err}"));
                String::new()
            }
        }
    } else {
        String::new()
    };

    let top_root_ok = !computed_merkle_root.is_empty() && receipt.merkle_root == computed_merkle_root;
    if !top_root_ok {
        errors.push(format!(
            "merkle_root mismatch: declared {:?}, computed {:?}",
            receipt.merkle_root, computed_merkle_root
        ));
    }

    let payload_root_ok = match receipt.payload.get("merkle_root").and_then(Value::as_str) {
        Some(pr) if !computed_merkle_root.is_empty() && pr == computed_merkle_root => true,
        Some(pr) => {
            errors.push(format!(
                "payload.merkle_root mismatch: declared {:?}, computed {:?}",
                pr, computed_merkle_root
            ));
            false
        }
        None => {
            errors.push("payload.merkle_root is missing or not a string".to_string());
            false
        }
    };

    let payload_leaf_count_ok = match receipt.payload.get("leaf_count").and_then(Value::as_u64) {
        Some(count) if count == receipt.leaves.len() as u64 => true,
        Some(count) => {
            errors.push(format!(
                "payload.leaf_count ({count}) does not match receipt.leaves.len() ({})",
                receipt.leaves.len()
            ));
            false
        }
        None => {
            errors.push("payload.leaf_count is missing or not an unsigned integer".to_string());
            false
        }
    };

    let merkle_valid = leaves_valid && top_root_ok && payload_root_ok && payload_leaf_count_ok;

    // 4. Canonical payload proof_hash = SHA256(utf8(JCS(payload))).
    let canonical_payload_bytes = match jcs::canonicalize_bytes(&receipt.payload) {
        Ok(bytes) => Some(bytes),
        Err(err) => {
            errors.push(format!("payload JCS canonicalization failed: {err}"));
            None
        }
    };

    let computed_proof_hash = canonical_payload_bytes
        .as_deref()
        .map(merkle::sha256_hex)
        .unwrap_or_default();

    let proof_hash_valid =
        !computed_proof_hash.is_empty() && receipt.proof_hash == computed_proof_hash;
    if !proof_hash_valid {
        errors.push(format!(
            "proof_hash mismatch: declared {:?}, computed {:?}",
            receipt.proof_hash, computed_proof_hash
        ));
    }

    // 5. Public key resolution (JWKS-pinned when provided) & key_id binding check.
    let declared_kid = receipt.key_id.trim();
    if declared_kid.is_empty() {
        errors.push("receipt.key_id is missing".to_string());
    }

    let mut key_source = KeySource::None;
    let resolved_pub_b64: Option<String> = if let Some(issuer_jwks) = jwks {
        match find_jwk(issuer_jwks, declared_kid) {
            Some(jwk) => {
                // Reject mismatch if the receipt also carries an embedded public_key.
                if let Some(embedded) = receipt.public_key.as_deref().map(str::trim) {
                    if !embedded.is_empty() && embedded != jwk.x.trim() {
                        errors.push(format!(
                            "receipt embedded public_key conflicts with trusted JWKS key for kid {declared_kid:?}"
                        ));
                        None
                    } else {
                        key_source = KeySource::TrustedJwks;
                        Some(jwk.x.clone())
                    }
                } else {
                    key_source = KeySource::TrustedJwks;
                    Some(jwk.x.clone())
                }
            }
            None => {
                errors.push(format!(
                    "key_id {declared_kid:?} was not found among valid OKP Ed25519 keys in supplied JWKS"
                ));
                None
            }
        }
    } else if let Some(embedded) = receipt.public_key.as_deref().map(str::trim) {
        if embedded.is_empty() {
            errors.push("receipt.public_key is empty and no JWKS was supplied".to_string());
            None
        } else {
            key_source = KeySource::EmbeddedPublicKey;
            warnings.push(
                "verified against self-embedded public_key; pass --jwks from /.well-known/ultranews-issuer.json to pin issuer trust"
                    .to_string(),
            );
            Some(embedded.to_string())
        }
    } else {
        errors.push("no trusted JWKS or embedded public_key available for verification".to_string());
        None
    };

    let mut key_id_valid = false;
    let mut signature_valid = false;

    if let Some(pub_b64) = resolved_pub_b64 {
        match decode_base64url_fixed::<32>(&pub_b64) {
            Ok(raw_pub) => {
                let derived_kid = derive_key_id(&raw_pub);
                if !declared_kid.is_empty() && derived_kid == declared_kid {
                    key_id_valid = true;
                } else {
                    errors.push(format!(
                        "key_id mismatch: SHA256(public_key)[:16] is {:?}, receipt declares {:?}",
                        derived_kid, declared_kid
                    ));
                }

                // 6. Strict Ed25519 signature verification over utf8(JCS(payload)).
                match (
                    VerifyingKey::from_bytes(&raw_pub),
                    decode_base64url_fixed::<64>(&receipt.signature),
                    canonical_payload_bytes.as_deref(),
                ) {
                    (Ok(verifying_key), Ok(raw_sig), Some(msg_bytes)) => {
                        let sig = Signature::from_bytes(&raw_sig);
                        match verifying_key.verify_strict(msg_bytes, &sig) {
                            Ok(()) => signature_valid = true,
                            Err(err) => {
                                errors.push(format!("Ed25519 signature verification failed: {err}"));
                            }
                        }
                    }
                    (Err(err), _, _) => {
                        errors.push(format!("invalid Ed25519 public key point: {err}"));
                    }
                    (_, Err(err), _) => {
                        errors.push(format!("malformed Ed25519 signature: {err}"));
                    }
                    (_, _, None) => {
                        // Canonicalization failure already recorded above.
                    }
                }
            }
            Err(err) => {
                errors.push(format!("malformed Ed25519 public key: {err}"));
            }
        }
    }

    let valid = schema_valid
        && leaves_valid
        && merkle_valid
        && proof_hash_valid
        && key_id_valid
        && signature_valid
        && errors.is_empty();

    VerificationReport {
        valid,
        schema_valid,
        leaves_valid,
        merkle_valid,
        proof_hash_valid,
        key_id_valid,
        signature_valid,
        key_source,
        key_id: declared_kid.to_string(),
        leaf_count: receipt.leaves.len(),
        computed_merkle_root,
        computed_proof_hash,
        errors,
        warnings,
    }
}

fn find_jwk<'a>(jwks: &'a IssuerJwks, kid: &str) -> Option<&'a IssuerJwk> {
    if kid.is_empty() {
        return None;
    }
    jwks.keys.iter().find(|k| {
        if k.kid.trim() != kid || k.kty != "OKP" || k.crv != "Ed25519" {
            return false;
        }
        if let Some(use_field) = k.r#use.as_deref() {
            if use_field != "sig" {
                return false;
            }
        }
        if let Some(alg) = k.alg.as_deref() {
            let low = alg.to_ascii_lowercase();
            if low != "eddsa" && low != "ed25519" {
                return false;
            }
        }
        !k.x.trim().is_empty()
    })
}
