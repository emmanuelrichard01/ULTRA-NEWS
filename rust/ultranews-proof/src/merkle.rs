//! RFC 9162 domain-separated SHA-256 Merkle tree, payload commitment, and inclusion proofs.
//!
//! Implements the exact `ultranews-receipt-v1` hashing and tree rules:
//! - Leaf hash: `lowercase_hex(SHA256(0x00 || utf8(JCS({ kind, id, data }))))`
//! - Internal node hash: `lowercase_hex(SHA256(0x01 || left_32B || right_32B))`
//! - Odd-node split (RFC 9162 §2.1.1): `k = largest power of 2 strictly less than n`,
//!   recursing on `[0..k]` and `[k..n]` with zero duplicate-last padding
//! - Empty tree (`n == 0`): `SHA256(b"")`
//! - Single leaf (`n == 1`): `leaves[0]`
//! - Payload commitment (`proof_hash`): `lowercase_hex(SHA256(utf8(JCS(payload))))`
//! - RFC 9162 §2.1.3 Merkle inclusion (audit) proof generation and structural verification.

use crate::jcs::{self, JcsError};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::fmt;

/// Domain separation byte for Merkle leaf nodes (RFC 9162 §2.1).
pub const LEAF_PREFIX: u8 = 0x00;

/// Domain separation byte for Merkle interior nodes (RFC 9162 §2.1).
pub const NODE_PREFIX: u8 = 0x01;

/// SHA-256 of the empty byte slice (`""`), used as the RFC 9162 empty-tree root.
pub const EMPTY_TREE_ROOT: &str =
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/// Errors returned by Merkle tree construction or inclusion-proof verification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MerkleError {
    /// A hex digest was not a valid 64-character (32-byte) SHA-256 hex string.
    InvalidHashHex { value: String },
    /// Requested leaf index is out of bounds for the tree size.
    LeafIndexOutOfBounds { index: usize, tree_size: usize },
    /// Inclusion proof cannot be built or verified against an empty tree.
    EmptyTree,
    /// JCS canonicalization failed (e.g. non-finite float in leaf or payload).
    Jcs(JcsError),
}

impl fmt::Display for MerkleError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidHashHex { value } => {
                write!(f, "invalid 32-byte SHA-256 hex digest: {value:?}")
            }
            Self::LeafIndexOutOfBounds { index, tree_size } => {
                write!(f, "leaf index {index} out of bounds for tree size {tree_size}")
            }
            Self::EmptyTree => write!(f, "cannot build or verify an inclusion proof for an empty tree"),
            Self::Jcs(err) => write!(f, "canonical JSON error: {err}"),
        }
    }
}

impl std::error::Error for MerkleError {}

impl From<JcsError> for MerkleError {
    fn from(err: JcsError) -> Self {
        Self::Jcs(err)
    }
}

/// Which side the sibling hash occupies when combining `SHA256(0x01 || left || right)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SiblingPosition {
    Left,
    Right,
}

/// A single sibling step along a bottom-up RFC 9162 Merkle inclusion proof path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditStep {
    #[serde(alias = "side")]
    pub position: SiblingPosition,
    pub hash: String,
}

/// Self-contained RFC 9162 §2.1.3 Merkle inclusion proof for a single leaf.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InclusionProof {
    pub leaf_index: usize,
    pub tree_size: usize,
    pub leaf_hash: String,
    pub merkle_root: String,
    pub path: Vec<AuditStep>,
}

/// Compute lowercase 64-character SHA-256 hex digest of arbitrary bytes.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex::encode(digest)
}

/// Compute raw 32-byte SHA-256 digest of arbitrary bytes.
pub fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    let digest = Sha256::digest(bytes);
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// Compute the RFC 9162 domain-separated leaf hash `SHA256(0x00 || utf8(canonical_json))`.
pub fn leaf_hash(canonical_json: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update([LEAF_PREFIX]);
    hasher.update(canonical_json.as_bytes());
    hex::encode(hasher.finalize())
}

/// Canonicalize `{ kind, id, data }` with JCS and return its RFC 9162 leaf hash.
pub fn leaf_hash_for_entry(kind: &str, id: &str, data: &Value) -> Result<String, MerkleError> {
    let mut obj = Map::with_capacity(3);
    obj.insert("data".to_string(), data.clone());
    obj.insert("id".to_string(), Value::String(id.to_string()));
    obj.insert("kind".to_string(), Value::String(kind.to_string()));
    let canonical = jcs::canonicalize_json(&Value::Object(obj))?;
    Ok(leaf_hash(&canonical))
}

/// Compute `proof_hash = lowercase_hex(SHA256(utf8(JCS(payload))))` per `ultranews-receipt-v1`.
pub fn proof_hash(payload: &Value) -> Result<String, MerkleError> {
    let canonical = jcs::canonicalize_bytes(payload)?;
    Ok(sha256_hex(&canonical))
}

/// Compute the RFC 9162 §2.1.1 Merkle tree head (root) over pre-hashed 64-char hex leaves.
///
/// Uses largest-power-of-two-strictly-less-than-`n` splitting (`0x01 || L || R`) with NO
/// duplicate-last padding.
pub fn merkle_root(leaf_hashes_hex: &[String]) -> Result<String, MerkleError> {
    if leaf_hashes_hex.is_empty() {
        return Ok(EMPTY_TREE_ROOT.to_string());
    }
    let decoded = decode_leaf_hashes(leaf_hashes_hex)?;
    Ok(hex::encode(mth_bytes(&decoded)))
}

/// Generate a verifiable RFC 9162 §2.1.3.1 inclusion (audit) proof for `leaf_hashes_hex[index]`.
pub fn audit_proof(
    leaf_hashes_hex: &[String],
    index: usize,
) -> Result<InclusionProof, MerkleError> {
    let tree_size = leaf_hashes_hex.len();
    if tree_size == 0 {
        return Err(MerkleError::EmptyTree);
    }
    if index >= tree_size {
        return Err(MerkleError::LeafIndexOutOfBounds { index, tree_size });
    }

    let decoded = decode_leaf_hashes(leaf_hashes_hex)?;
    let root = mth_bytes(&decoded);
    let mut path = Vec::new();
    build_audit_path(&decoded, index, &mut path);

    Ok(InclusionProof {
        leaf_index: index,
        tree_size,
        leaf_hash: hex::encode(decoded[index]),
        merkle_root: hex::encode(root),
        path,
    })
}

/// Verify an RFC 9162 §2.1.3.2 Merkle inclusion proof against `expected_root_hex`.
///
/// Enforces BOTH mathematical bit-position orientation (derived strictly from `leaf_index` and
/// `tree_size` per RFC 9162 §2.1.3.2) AND agreement with each step's declared `position` so a
/// forged orientation label cannot pass verification.
pub fn verify_inclusion_proof(
    proof: &InclusionProof,
    expected_root_hex: &str,
) -> Result<bool, MerkleError> {
    if proof.tree_size == 0 {
        return Err(MerkleError::EmptyTree);
    }
    if proof.leaf_index >= proof.tree_size {
        return Err(MerkleError::LeafIndexOutOfBounds {
            index: proof.leaf_index,
            tree_size: proof.tree_size,
        });
    }

    let expected_root = decode_hash_32(expected_root_hex)?;
    let declared_root = decode_hash_32(&proof.merkle_root)?;
    if declared_root != expected_root {
        return Ok(false);
    }

    let mut acc = decode_hash_32(&proof.leaf_hash)?;
    let mut fn_idx = proof.leaf_index;
    let mut sn = proof.tree_size - 1;

    for step in &proof.path {
        if sn == 0 {
            // Proof contains superfluous steps beyond the root.
            return Ok(false);
        }
        let sibling = decode_hash_32(&step.hash)?;
        let expected_left = (fn_idx & 1) == 1 || fn_idx == sn;
        let expected_pos = if expected_left {
            SiblingPosition::Left
        } else {
            SiblingPosition::Right
        };
        if step.position != expected_pos {
            return Ok(false);
        }

        if expected_left {
            acc = hash_children(&sibling, &acc);
            while (fn_idx & 1) == 0 && fn_idx != 0 {
                fn_idx >>= 1;
                sn >>= 1;
            }
        } else {
            acc = hash_children(&acc, &sibling);
        }
        fn_idx >>= 1;
        sn >>= 1;
    }

    Ok(sn == 0 && acc == expected_root)
}

/// Largest power of two strictly less than `n` (requires `n >= 2`).
#[inline]
fn largest_pow2_lt(n: usize) -> usize {
    debug_assert!(n >= 2);
    1usize << (n - 1).ilog2()
}

fn hash_children(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update([NODE_PREFIX]);
    hasher.update(left);
    hasher.update(right);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn mth_bytes(leaves: &[[u8; 32]]) -> [u8; 32] {
    match leaves.len() {
        0 => sha256_bytes(b""),
        1 => leaves[0],
        n => {
            let k = largest_pow2_lt(n);
            let left = mth_bytes(&leaves[..k]);
            let right = mth_bytes(&leaves[k..]);
            hash_children(&left, &right)
        }
    }
}

fn build_audit_path(leaves: &[[u8; 32]], index: usize, out: &mut Vec<AuditStep>) {
    let n = leaves.len();
    if n <= 1 {
        return;
    }
    let k = largest_pow2_lt(n);
    if index < k {
        build_audit_path(&leaves[..k], index, out);
        let sibling = mth_bytes(&leaves[k..]);
        out.push(AuditStep {
            position: SiblingPosition::Right,
            hash: hex::encode(sibling),
        });
    } else {
        build_audit_path(&leaves[k..], index - k, out);
        let sibling = mth_bytes(&leaves[..k]);
        out.push(AuditStep {
            position: SiblingPosition::Left,
            hash: hex::encode(sibling),
        });
    }
}

fn decode_leaf_hashes(hashes: &[String]) -> Result<Vec<[u8; 32]>, MerkleError> {
    hashes.iter().map(|h| decode_hash_32(h)).collect()
}

pub(crate) fn decode_hash_32(hash_hex: &str) -> Result<[u8; 32], MerkleError> {
    if hash_hex.len() != 64 {
        return Err(MerkleError::InvalidHashHex {
            value: hash_hex.to_string(),
        });
    }
    let mut out = [0u8; 32];
    hex::decode_to_slice(hash_hex, &mut out).map_err(|_| MerkleError::InvalidHashHex {
        value: hash_hex.to_string(),
    })?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_and_single_leaf_roots() {
        assert_eq!(merkle_root(&[]).unwrap(), EMPTY_TREE_ROOT);
        let h0 = leaf_hash(r#"{"data":{},"id":"a","kind":"article"}"#);
        assert_eq!(merkle_root(std::slice::from_ref(&h0)).unwrap(), h0);
    }

    #[test]
    fn rfc9162_odd_node_split_no_duplicate_last() {
        let h0 = leaf_hash("leaf-0");
        let h1 = leaf_hash("leaf-1");
        let h2 = leaf_hash("leaf-2");
        let root3 = merkle_root(&[h0.clone(), h1.clone(), h2.clone()]).unwrap();

        // Manually compute H(0x01 || H(0x01 || h0 || h1) || h2)
        let b0 = decode_hash_32(&h0).unwrap();
        let b1 = decode_hash_32(&h1).unwrap();
        let b2 = decode_hash_32(&h2).unwrap();
        let left = hash_children(&b0, &b1);
        let expected = hex::encode(hash_children(&left, &b2));
        assert_eq!(root3, expected);

        // Must NOT equal duplicate-last H(0x01 || H(0x01 || h0 || h1) || H(0x01 || h2 || h2))
        let dup_right = hash_children(&b2, &b2);
        let dup_root = hex::encode(hash_children(&left, &dup_right));
        assert_ne!(root3, dup_root);
    }

    #[test]
    fn exhaustive_inclusion_proofs_for_tree_sizes_1_through_33() {
        for n in 1..=33 {
            let leaves: Vec<String> = (0..n).map(|i| leaf_hash(&format!("leaf-{i}"))).collect();
            let root = merkle_root(&leaves).unwrap();
            for idx in 0..n {
                let proof = audit_proof(&leaves, idx).unwrap();
                assert_eq!(proof.merkle_root, root);
                assert!(
                    verify_inclusion_proof(&proof, &root).unwrap(),
                    "valid proof failed for n={n}, idx={idx}"
                );

                // Tampered leaf hash must fail verification.
                let mut bad_leaf = proof.clone();
                bad_leaf.leaf_hash = leaf_hash("tampered");
                assert!(
                    !verify_inclusion_proof(&bad_leaf, &root).unwrap(),
                    "tampered leaf passed for n={n}, idx={idx}"
                );

                // Swapped sibling position must fail verification when path is non-empty.
                if !proof.path.is_empty() {
                    let mut bad_pos = proof.clone();
                    bad_pos.path[0].position = match bad_pos.path[0].position {
                        SiblingPosition::Left => SiblingPosition::Right,
                        SiblingPosition::Right => SiblingPosition::Left,
                    };
                    assert!(
                        !verify_inclusion_proof(&bad_pos, &root).unwrap(),
                        "swapped sibling position passed for n={n}, idx={idx}"
                    );
                }
            }
        }
    }
}
