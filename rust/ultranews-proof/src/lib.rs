//! # `ultranews-proof`
//!
//! Independent, `#![forbid(unsafe_code)]`, memory-safe Rust library and CLI for:
//!
//! 1. **Cryptographic Verification (`ultranews-receipt-v1`)**:
//!    - RFC 8785 JSON Canonicalization Scheme ([`jcs`]) with cross-language float parity
//!      across Python, TypeScript, Rust, and Go.
//!    - RFC 9162 domain-separated SHA-256 Merkle trees, split-promote odd-node hashing
//!      (`0x00` leaves, `0x01` internal nodes, zero duplicate-last padding), payload
//!      commitment digests, and verifiable Merkle inclusion proofs ([`merkle`]).
//!    - Strict Ed25519 signature verification (`verify_strict`), `key_id` binding
//!      (`SHA256(raw_32B_pub)[:16]`), and issuer JWKS trust pinning ([`verify`]).
//! 2. **Independent Epistemic Auditing ([`epistemics`])**:
//!    - Hierarchical Subjective Logic `(b, d, u, K)` with Shafer discounting, idempotent
//!      Averaging Belief Fusion (ABF), order-independent Cumulative Belief Fusion (CBF),
//!      exact binary-frame Dempster Conflict Mass `K` (immune to Zadeh's paradox), and the
//!      conservative single non-primary source ceiling (`b <= 0.55`).
//!
//! OSINT researchers, newsrooms, and AI agents can audit any Ultra News verification
//! receipt completely offline without trusting the Ultra News Python server.

#![forbid(unsafe_code)]

pub mod epistemics;
pub mod jcs;
pub mod merkle;
pub mod verify;

pub use epistemics::{
    audit_receipt_epistemics, compute_epistemic_opinion, compute_epistemic_opinion_with_params,
    EpistemicAuditReport, EpistemicOpinion, EvidenceInput, OriginContribution,
};
pub use jcs::{canonicalize_bytes, canonicalize_json, JcsError};
pub use merkle::{
    audit_proof, leaf_hash, leaf_hash_for_entry, merkle_root, proof_hash, verify_inclusion_proof,
    AuditStep, InclusionProof, MerkleError, SiblingPosition, EMPTY_TREE_ROOT,
};
pub use verify::{
    derive_key_id, inclusion_proof_for_receipt, jwks_from_seed, sign_receipt, verify_receipt,
    IssuerJwk, IssuerJwks, KeySource, ReceiptError, ReceiptLeaf, VerificationReceipt,
    VerificationReport, RECEIPT_SCHEMA_VERSION,
};
