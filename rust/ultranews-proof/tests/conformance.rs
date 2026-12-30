//! Comprehensive cross-language conformance, security, and CLI integration tests for
//! `ultranews-proof` (`ultranews-receipt-v1` + Hierarchical Subjective Logic).

#![forbid(unsafe_code)]

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use ultranews_proof::epistemics::{
    audit_receipt_epistemics, compute_empirical_bayes_reliability, compute_epistemic_opinion,
    EvidenceInput,
};
use ultranews_proof::jcs::canonicalize_json;
use ultranews_proof::merkle::{
    audit_proof, leaf_hash, merkle_root, proof_hash, verify_inclusion_proof, AuditStep,
    InclusionProof, MerkleError, SiblingPosition, EMPTY_TREE_ROOT,
};
use ultranews_proof::verify::{
    derive_key_id, encode_base64url_nopad, inclusion_proof_for_receipt, jwks_from_seed,
    sign_receipt, verify_receipt, IssuerJwks, KeySource, ReceiptLeaf, VerificationReceipt,
    RECEIPT_SCHEMA_VERSION,
};

/// Verbatim receipt signed by Python `backend/core/services/crypto_receipt.py` using
/// RFC 8032 test seed #1 (`9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60`).
/// Contains whole floats (`0.0`), UTF-8 symbols (`—`, `€`), and 6 leaves (non-power-of-two).
const PYTHON_GOLDEN_RECEIPT_JSON: &str = r#"{
  "schema_version": "ultranews-receipt-v1",
  "receipt_id": "rcpt_5c98cf49b345c8e8",
  "issued_at": "2026-12-29T20:00:00+00:00",
  "methodology_version": "evidence-graph-v1",
  "key_id": "21fe31dfa154a261",
  "signature_algorithm": "Ed25519",
  "merkle_root": "6ac965e52c54dd865fe06a0b6f353c1f0c55ac769ae111403b405f449e0d5135",
  "proof_hash": "5c98cf49b345c8e8e5379a4e5df0617a5a82081e0ac655495833ba09d6a3591f",
  "signature": "asff0cSpryzjpLch94Jcvqg1CEjdhcCh4_XZWT4FFKURIK1JH6xMYftTKbq5Ia0sKxBllJcffdX3PZRYNeICAQ",
  "public_key": "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
  "issuer_jwks_url": "/api/v1/.well-known/ultranews-issuer.json",
  "payload": {
    "schema_version": "ultranews-receipt-v1",
    "subject_type": "story",
    "subject_id": "ecb-holds-rates-2026-12",
    "story_slug": "ecb-holds-rates-2026-12",
    "title": "ECB holds benchmark rate at 2.5% — €100B liquidity line",
    "evaluated_at": "2026-12-29T20:00:00+00:00",
    "methodology_version": "evidence-graph-v1",
    "epistemic": {
      "belief": 0.9333,
      "disbelief": 0.0,
      "uncertainty": 0.0667,
      "conflict_k": 0.0,
      "effective_origins": 4.25,
      "projected_probability": 0.9667,
      "label": "Strong independent corroboration"
    },
    "coverage_health": {
      "healthy_sources": 98,
      "degraded_sources": [
        "washingtonpost-world",
        "who-news"
      ]
    },
    "merkle_root": "6ac965e52c54dd865fe06a0b6f353c1f0c55ac769ae111403b405f449e0d5135",
    "leaf_count": 6
  },
  "leaves": [
    {
      "kind": "article",
      "id": "article:101",
      "data": {
        "canonical_url": "https://reuters.com/ecb-2026",
        "content_hash": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "domain": "reuters.com",
        "outlet_name": "Reuters",
        "published_at": "2026-12-29T19:00:00Z",
        "is_syndicated": false,
        "independence_group_id": "wire:reuters",
        "cascade_role": "true_origin"
      },
      "leaf_hash": "17f22dee3dbc018bf5b8efd11918f3869e6f8b5c35e4bef72f30e4f575414e43"
    },
    {
      "kind": "article",
      "id": "article:102",
      "data": {
        "canonical_url": "https://local1.example/ecb",
        "content_hash": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "domain": "local1.example",
        "outlet_name": "Local 1",
        "published_at": "2026-12-29T19:10:00Z",
        "is_syndicated": true,
        "independence_group_id": "wire:reuters",
        "cascade_role": "syndicated_wire_copy"
      },
      "leaf_hash": "9e9912631ebc7e824d00eca4ac390b102370c956294007e5a60325cd5d59c666"
    },
    {
      "kind": "article",
      "id": "article:103",
      "data": {
        "canonical_url": "https://bbc.co.uk/news/ecb",
        "content_hash": "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        "domain": "bbc.co.uk",
        "outlet_name": "BBC News",
        "published_at": "2026-12-29T19:15:00Z",
        "is_syndicated": false,
        "independence_group_id": "pub:bbc.co.uk",
        "cascade_role": "independent_corroborator"
      },
      "leaf_hash": "9bf687bc9efba0ff8f0998280bd4fbb06f9b7d14943302239c2abe1ce7a5e5cf"
    },
    {
      "kind": "claim",
      "id": "claim:c1",
      "data": {
        "claim_hash": "c1",
        "claim_text": "ECB held rates steady at 2.5%",
        "status": "corroborated",
        "expanded_status": "corroborated",
        "belief": 0.9,
        "disbelief": 0.0,
        "uncertainty": 0.1,
        "conflict_k": 0.0
      },
      "leaf_hash": "2d24fac1389e9e13db8b57407957976586c965120f3c266496a242dd70db5622"
    },
    {
      "kind": "coverage_health",
      "id": "coverage_health",
      "data": {
        "healthy_sources": 98,
        "degraded_sources": [
          "washingtonpost-world",
          "who-news"
        ]
      },
      "leaf_hash": "6889a2995784abe83c1a2365aa5c112e5ab9a0300a4b362896d4d193e7e352d9"
    },
    {
      "kind": "epistemic",
      "id": "epistemic",
      "data": {
        "belief": 0.9333,
        "disbelief": 0.0,
        "uncertainty": 0.0667,
        "conflict_k": 0.0,
        "effective_origins": 4.25,
        "projected_probability": 0.9667,
        "label": "Strong independent corroboration"
      },
      "leaf_hash": "ec670c8a0138ba830b9edbd5123b8c8912d45ccc59cf335873cfe7339ce61858"
    }
  ]
}"#;

const PYTHON_GOLDEN_JWKS_JSON: &str = r#"{
  "issuer": "ultra-news",
  "schema_version": "ultranews-issuer-v1",
  "keys": [
    {
      "kid": "21fe31dfa154a261",
      "kty": "OKP",
      "crv": "Ed25519",
      "x": "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
      "use": "sig",
      "alg": "EdDSA"
    }
  ]
}"#;

fn golden_receipt() -> VerificationReceipt {
    serde_json::from_str(PYTHON_GOLDEN_RECEIPT_JSON).expect("valid golden receipt JSON")
}

fn golden_jwks() -> IssuerJwks {
    serde_json::from_str(PYTHON_GOLDEN_JWKS_JSON).expect("valid golden JWKS JSON")
}

#[test]
fn verifies_python_signed_golden_receipt_bit_for_bit() {
    let receipt = golden_receipt();
    let jwks = golden_jwks();

    // Verify with trusted JWKS.
    let report = verify_receipt(&receipt, Some(&jwks));
    assert!(report.valid, "expected valid report, errors={:?}", report.errors);
    assert!(report.schema_valid);
    assert!(report.leaves_valid);
    assert!(report.merkle_valid);
    assert!(report.proof_hash_valid);
    assert!(report.key_id_valid);
    assert!(report.signature_valid);
    assert_eq!(report.key_source, KeySource::TrustedJwks);
    assert_eq!(report.key_id, "21fe31dfa154a261");
    assert_eq!(report.leaf_count, 6);
    assert_eq!(
        report.computed_merkle_root,
        "6ac965e52c54dd865fe06a0b6f353c1f0c55ac769ae111403b405f449e0d5135"
    );
    assert_eq!(
        report.computed_proof_hash,
        "5c98cf49b345c8e8e5379a4e5df0617a5a82081e0ac655495833ba09d6a3591f"
    );
    assert!(report.errors.is_empty());
    assert!(report.warnings.is_empty());

    // Verify our own Rust signer produces the EXACT same signature, key_id, proof_hash, and merkle_root
    // from the same RFC 8032 seed #1.
    let seed: [u8; 32] =
        hex::decode("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
            .unwrap()
            .try_into()
            .unwrap();
    let mut resigned = receipt.clone();
    resigned.signature.clear();
    resigned.proof_hash.clear();
    resigned.merkle_root.clear();
    resigned.key_id.clear();
    sign_receipt(&mut resigned, &seed).unwrap();
    assert_eq!(resigned.key_id, receipt.key_id);
    assert_eq!(resigned.merkle_root, receipt.merkle_root);
    assert_eq!(resigned.proof_hash, receipt.proof_hash);
    assert_eq!(resigned.signature, receipt.signature);

    // Every single leaf has a valid RFC 9162 inclusion proof against the receipt root.
    for idx in 0..receipt.leaves.len() {
        let proof = inclusion_proof_for_receipt(&receipt, idx).unwrap();
        assert!(verify_inclusion_proof(&proof, &receipt.merkle_root).unwrap());
    }
}

#[test]
fn verifies_embedded_public_key_with_unpinned_warning() {
    let receipt = golden_receipt();
    let report = verify_receipt(&receipt, None);
    assert!(report.valid);
    assert_eq!(report.key_source, KeySource::EmbeddedPublicKey);
    assert!(!report.warnings.is_empty());
}

#[test]
fn rejects_every_tampering_vector() {
    let base = golden_receipt();
    let jwks = golden_jwks();

    // 1. Tamper leaf data.
    let mut r = base.clone();
    r.leaves[0].data["domain"] = json!("evil.example");
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.leaves_valid && !rep.merkle_valid);

    // 2. Tamper leaf_hash directly.
    let mut r = base.clone();
    r.leaves[1].leaf_hash = "0".repeat(64);
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.leaves_valid && !rep.merkle_valid);

    // 3. Tamper top-level merkle_root.
    let mut r = base.clone();
    r.merkle_root = "f".repeat(64);
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.merkle_valid);

    // 4. Tamper payload.merkle_root.
    let mut r = base.clone();
    r.payload["merkle_root"] = json!("f".repeat(64));
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.merkle_valid && !rep.proof_hash_valid && !rep.signature_valid);

    // 5. Tamper payload.leaf_count.
    let mut r = base.clone();
    r.payload["leaf_count"] = json!(5);
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.merkle_valid && !rep.signature_valid);

    // 6. Tamper payload title (even keeping merkle_root intact).
    let mut r = base.clone();
    r.payload["title"] = json!("Tampered title");
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.proof_hash_valid && !rep.signature_valid);

    // 7. Tamper proof_hash.
    let mut r = base.clone();
    r.proof_hash = "a".repeat(64);
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.proof_hash_valid);

    // 8. Flip 1 bit in signature.
    let mut r = base.clone();
    let mut sig_bytes = ultranews_proof::verify::decode_base64url_fixed::<64>(&r.signature).unwrap();
    sig_bytes[0] ^= 0x01;
    r.signature = encode_base64url_nopad(&sig_bytes);
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.signature_valid);

    // 9. Padded base64url signature must be rejected.
    let mut r = base.clone();
    r.signature.push_str("==");
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.signature_valid);

    // 10. Wrong key_id.
    let mut r = base.clone();
    r.key_id = "0000000000000000".to_string();
    let rep = verify_receipt(&r, None);
    assert!(!rep.valid && !rep.key_id_valid);

    // 11. Unsupported schema_version & signature_algorithm.
    let mut r = base.clone();
    r.schema_version = "ultranews-receipt-v99".to_string();
    r.signature_algorithm = "RS256".to_string();
    let rep = verify_receipt(&r, Some(&jwks));
    assert!(!rep.valid && !rep.schema_valid);
}

#[test]
fn enforces_jwks_pinning_and_rejects_small_order_keys() {
    let receipt = golden_receipt();

    // Unknown kid in trusted JWKS MUST NOT fall back to receipt's valid embedded public_key!
    let other_jwks = jwks_from_seed(&[0x99u8; 32]);
    let rep = verify_receipt(&receipt, Some(&other_jwks));
    assert!(!rep.valid);
    assert!(!rep.signature_valid);
    assert_eq!(rep.key_source, KeySource::None);

    // Conflicting embedded public_key vs trusted JWKS must fail.
    let mut conflicting = receipt.clone();
    let other_pub = other_jwks.keys[0].x.clone();
    conflicting.public_key = Some(other_pub);
    let rep = verify_receipt(&conflicting, Some(&golden_jwks()));
    assert!(!rep.valid);
    assert!(!rep.signature_valid);

    // Small-order Ed25519 identity point [1, 0, ..., 0] must be rejected by verify_strict.
    let mut identity_pub = [0u8; 32];
    identity_pub[0] = 1;
    let mut small_order_receipt = receipt.clone();
    small_order_receipt.public_key = Some(encode_base64url_nopad(&identity_pub));
    small_order_receipt.key_id = derive_key_id(&identity_pub);
    let rep = verify_receipt(&small_order_receipt, None);
    assert!(!rep.valid);
    assert!(!rep.signature_valid);
}

#[test]
fn verifies_empty_and_single_leaf_receipts() {
    let seed = [0x11u8; 32];
    let jwks = jwks_from_seed(&seed);

    // 0 leaves -> EMPTY_TREE_ROOT
    let mut empty_rcpt = VerificationReceipt {
        schema_version: RECEIPT_SCHEMA_VERSION.to_string(),
        receipt_id: "rcpt-empty".to_string(),
        issued_at: "2026-12-29T20:00:00Z".to_string(),
        methodology_version: "evidence-graph-v1".to_string(),
        key_id: String::new(),
        signature_algorithm: "Ed25519".to_string(),
        merkle_root: String::new(),
        proof_hash: String::new(),
        signature: String::new(),
        public_key: None,
        issuer_jwks_url: None,
        payload: json!({"subject_type": "story", "subject_id": "empty"}),
        leaves: vec![],
    };
    sign_receipt(&mut empty_rcpt, &seed).unwrap();
    assert_eq!(empty_rcpt.merkle_root, EMPTY_TREE_ROOT);
    assert!(verify_receipt(&empty_rcpt, Some(&jwks)).valid);

    // 1 leaf -> merkle_root == leaves[0].leaf_hash
    let leaf0 = ReceiptLeaf::new("coverage_health", "ch", json!({"healthy_sources": 103})).unwrap();
    let mut one_rcpt = empty_rcpt.clone();
    one_rcpt.leaves = vec![leaf0.clone()];
    sign_receipt(&mut one_rcpt, &seed).unwrap();
    assert_eq!(one_rcpt.merkle_root, leaf0.leaf_hash);
    assert!(verify_receipt(&one_rcpt, Some(&jwks)).valid);
    let proof0 = inclusion_proof_for_receipt(&one_rcpt, 0).unwrap();
    assert!(proof0.path.is_empty());
    assert!(verify_inclusion_proof(&proof0, &one_rcpt.merkle_root).unwrap());
}

#[test]
fn inclusion_proof_deserializes_python_side_alias_and_rejects_malformed_paths() {
    let leaves: Vec<String> = (0..7)
        .map(|i| leaf_hash(&format!(r#"{{"id":"{i}"}}"#)))
        .collect();
    let root = merkle_root(&leaves).unwrap();
    let proof = audit_proof(&leaves, 5).unwrap();

    // Deserialize Python-style {"side": "...", "hash": "..."} steps.
    let py_step: AuditStep = serde_json::from_value(json!({
        "side": "left",
        "hash": proof.path[1].hash
    }))
    .unwrap();
    assert_eq!(py_step.position, SiblingPosition::Left);

    // Truncated path fails.
    let mut truncated = proof.clone();
    truncated.path.pop();
    assert!(!verify_inclusion_proof(&truncated, &root).unwrap());

    // Extra bogus step fails.
    let mut extra = proof.clone();
    extra.path.push(AuditStep {
        position: SiblingPosition::Right,
        hash: leaves[0].clone(),
    });
    assert!(!verify_inclusion_proof(&extra, &root).unwrap());

    // Out-of-bounds index errors cleanly.
    assert_eq!(
        audit_proof(&leaves, 7),
        Err(MerkleError::LeafIndexOutOfBounds {
            index: 7,
            tree_size: 7
        })
    );
    assert_eq!(audit_proof(&[], 0), Err(MerkleError::EmptyTree));
    assert!(verify_inclusion_proof(
        &InclusionProof {
            leaf_index: 0,
            tree_size: 0,
            leaf_hash: leaves[0].clone(),
            merkle_root: root.clone(),
            path: vec![],
        },
        &root
    )
    .is_err());
}

#[test]
fn subjective_logic_matches_python_epistemics_py_to_exact_4_decimals() {
    // Scenario 1 (OP1 from Python epistemics.py): wire reprint + independent + primary + Condé Nast siblings.
    let ev1 = vec![
        EvidenceInput {
            article_id: Some("101".to_string()),
            domain: "reuters.com".to_string(),
            outlet_name: "Reuters".to_string(),
            source_role: "wire_service".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "true_origin".to_string(),
            wire_credit: "Reuters".to_string(),
            reliability: Some(0.92),
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("102".to_string()),
            domain: "local1.example".to_string(),
            outlet_name: "Local 1".to_string(),
            evidence_class: "wire_reprint".to_string(),
            stance: "supports".to_string(),
            cascade_role: "syndicated_wire_copy".to_string(),
            wire_credit: "Reuters".to_string(),
            is_syndicated: true,
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("103".to_string()),
            domain: "bbc.co.uk".to_string(),
            outlet_name: "BBC News".to_string(),
            source_role: "major_newsroom".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "independent_corroborator".to_string(),
            reliability: Some(0.89),
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("104".to_string()),
            domain: "ecb.europa.eu".to_string(),
            outlet_name: "ECB".to_string(),
            source_role: "primary_institution".to_string(),
            source_type: "primary".to_string(),
            evidence_class: "primary".to_string(),
            stance: "supports".to_string(),
            cascade_role: "primary_origin".to_string(),
            reliability: Some(0.95),
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("105".to_string()),
            domain: "wired.com".to_string(),
            outlet_name: "Wired".to_string(),
            parent_organization: "Condé Nast".to_string(),
            evidence_class: "secondary_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "independent_corroborator".to_string(),
            reliability: Some(0.85),
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("106".to_string()),
            domain: "arstechnica.com".to_string(),
            outlet_name: "Ars Technica".to_string(),
            parent_organization: "Condé Nast".to_string(),
            evidence_class: "secondary_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "independent_corroborator".to_string(),
            reliability: Some(0.85),
            ..Default::default()
        },
    ];
    let op1 = compute_epistemic_opinion(&ev1);
    assert_eq!(op1.belief, 0.9333);
    assert_eq!(op1.disbelief, 0.0);
    assert_eq!(op1.uncertainty, 0.0667);
    assert_eq!(op1.conflict_k, 0.0);
    assert_eq!(op1.effective_origins, 4.25);
    assert_eq!(op1.projected_probability, 0.9667);
    assert_eq!(op1.label, "Strong independent corroboration");

    // Scenario 2 (OP_CONFLICT): 2-for vs 2-against active dispute.
    let ev_conflict = vec![
        EvidenceInput {
            domain: "reuters.com".to_string(),
            outlet_name: "Reuters".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            reliability: Some(0.90),
            ..Default::default()
        },
        EvidenceInput {
            domain: "apnews.com".to_string(),
            outlet_name: "AP".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            reliability: Some(0.90),
            ..Default::default()
        },
        EvidenceInput {
            domain: "bbc.co.uk".to_string(),
            outlet_name: "BBC".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "contradicts".to_string(),
            reliability: Some(0.88),
            ..Default::default()
        },
        EvidenceInput {
            domain: "aljazeera.com".to_string(),
            outlet_name: "Al Jazeera".to_string(),
            evidence_class: "secondary_reporting".to_string(),
            stance: "contradicts".to_string(),
            reliability: Some(0.80),
            ..Default::default()
        },
    ];
    let op_c = compute_epistemic_opinion(&ev_conflict);
    assert_eq!(op_c.belief, 0.5631);
    assert_eq!(op_c.disbelief, 0.3504);
    assert_eq!(op_c.uncertainty, 0.0865);
    assert_eq!(op_c.conflict_k, 0.8305);
    assert_eq!(op_c.effective_origins, 4.0);
    assert_eq!(op_c.projected_probability, 0.6064);
    assert_eq!(op_c.label, "Contested across independent desks");

    // Scenario 3 (OP_SINGLE): Single non-primary source strictly capped at b <= 0.55.
    let op_single = compute_epistemic_opinion(&[EvidenceInput {
        domain: "nytimes.com".to_string(),
        outlet_name: "NYT".to_string(),
        evidence_class: "firsthand_reporting".to_string(),
        stance: "supports".to_string(),
        reliability: Some(0.98),
        ..Default::default()
    }]);
    assert_eq!(op_single.belief, 0.55);
    assert_eq!(op_single.disbelief, 0.0);
    assert_eq!(op_single.uncertainty, 0.45);
    assert_eq!(op_single.projected_probability, 0.775);
    assert_eq!(op_single.label, "Single-source — high remaining uncertainty");

    // Scenario 4 (OP_SIBLING): Mixed-diacritic "Condé Nast" and "Conde Nast" collapse to 1 org!
    let op_sib = compute_epistemic_opinion(&[
        EvidenceInput {
            domain: "wired.com".to_string(),
            outlet_name: "Wired".to_string(),
            parent_organization: "Condé Nast".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            reliability: Some(0.90),
            ..Default::default()
        },
        EvidenceInput {
            domain: "arstechnica.com".to_string(),
            outlet_name: "Ars Technica".to_string(),
            parent_organization: "Conde Nast".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            reliability: Some(0.90),
            ..Default::default()
        },
    ]);
    assert_eq!(op_sib.belief, 0.55);
    assert_eq!(op_sib.uncertainty, 0.45);
    assert_eq!(op_sib.effective_origins, 1.25);
    assert_eq!(op_sib.origin_contributions[0].alpha, 0.765);
    assert_eq!(op_sib.origin_contributions[1].alpha, 0.1913);
}

#[test]
fn cbf_is_order_independent_across_all_24_permutations_and_cycle_safe() {
    let base = vec![
        EvidenceInput {
            domain: "reuters.com".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            reliability: Some(0.91),
            ..Default::default()
        },
        EvidenceInput {
            domain: "bbc.co.uk".to_string(),
            evidence_class: "secondary_reporting".to_string(),
            stance: "supports".to_string(),
            reliability: Some(0.84),
            ..Default::default()
        },
        EvidenceInput {
            domain: "aljazeera.com".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "contradicts".to_string(),
            reliability: Some(0.87),
            ..Default::default()
        },
        EvidenceInput {
            domain: "un.org".to_string(),
            source_role: "primary_institution".to_string(),
            evidence_class: "primary".to_string(),
            stance: "supports".to_string(),
            reliability: Some(0.95),
            ..Default::default()
        },
    ];
    let expected = compute_epistemic_opinion(&base);

    // Exhaustively check all 4! = 24 permutations.
    let mut indices = [0usize, 1, 2, 3];
    let mut perms = Vec::new();
    permute(&mut indices, 0, &mut perms);
    assert_eq!(perms.len(), 24);
    for p in perms {
        let reordered: Vec<EvidenceInput> = p.iter().map(|&i| base[i].clone()).collect();
        let op = compute_epistemic_opinion(&reordered);
        assert_eq!(op.belief, expected.belief);
        assert_eq!(op.disbelief, expected.disbelief);
        assert_eq!(op.uncertainty, expected.uncertainty);
        assert_eq!(op.conflict_k, expected.conflict_k);
        assert_eq!(op.effective_origins, expected.effective_origins);
    }

    // Cyclic parent_article_id graph must terminate safely without infinite loop.
    let cyclic = vec![
        EvidenceInput {
            article_id: Some("a".to_string()),
            parent_article_id: Some("b".to_string()),
            domain: "a.example".to_string(),
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("b".to_string()),
            parent_article_id: Some("a".to_string()),
            domain: "b.example".to_string(),
            ..Default::default()
        },
    ];
    let cyc_op = compute_epistemic_opinion(&cyclic);
    assert!((cyc_op.belief + cyc_op.disbelief + cyc_op.uncertainty - 1.0).abs() <= 1e-4);

    // Empirical-Bayes shrinkage & retracted zero-weight checks.
    assert!((compute_empirical_bayes_reliability(None, Some(0), Some(100)) - 0.55).abs() < 1e-9);
    assert_eq!(compute_empirical_bayes_reliability(Some(f64::NAN), None, None), 0.85);
    let retracted_only = compute_epistemic_opinion(&[EvidenceInput {
        domain: "retracted.example".to_string(),
        is_retracted: true,
        ..Default::default()
    }]);
    assert_eq!(retracted_only.belief, 0.0);
    assert_eq!(retracted_only.uncertainty, 1.0);
    assert_eq!(retracted_only.label, "Unobserved on wire");
}

fn permute(arr: &mut [usize], start: usize, out: &mut Vec<Vec<usize>>) {
    if start == arr.len() {
        out.push(arr.to_vec());
        return;
    }
    for i in start..arr.len() {
        arr.swap(start, i);
        permute(arr, start + 1, out);
        arr.swap(start, i);
    }
}

#[test]
fn epistemic_auditor_detects_leaf_payload_mismatch_and_simplex_violation() {
    let mut receipt = golden_receipt();
    // Corrupt epistemic leaf inside leaves[] so it disagrees with payload.epistemic.
    receipt.leaves[5].data["belief"] = json!(0.1234);
    let report = audit_receipt_epistemics(&receipt, 0.0005);
    assert!(!report.declared_invariants_valid);
    assert!(report
        .errors
        .iter()
        .any(|e| e.contains("committed epistemic leaf disagrees")));

    // Corrupt simplex sum b + d + u != 1.0.
    let mut bad_simplex = golden_receipt();
    bad_simplex.payload["epistemic"]["belief"] = json!(0.9);
    bad_simplex.payload["epistemic"]["uncertainty"] = json!(0.9);
    let report2 = audit_receipt_epistemics(&bad_simplex, 0.0005);
    assert!(!report2.declared_invariants_valid);
    assert!(report2
        .errors
        .iter()
        .any(|e| e.contains("simplex violation")));
}

#[test]
fn jcs_and_proof_hash_handle_unicode_and_float_edge_cases() {
    let payload = json!({
        "zero": 0.0,
        "neg_zero": -0.0,
        "one": 1.0,
        "frac": 0.5,
        "city": "Zürich"
    });
    let canonical = canonicalize_json(&payload).unwrap();
    assert_eq!(
        canonical,
        r#"{"city":"Zürich","frac":0.5,"neg_zero":0,"one":1,"zero":0}"#
    );
    let digest = proof_hash(&payload).unwrap();
    assert_eq!(digest.len(), 64);
}

fn temp_test_file(name: &str, content: &str) -> PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let path = std::env::temp_dir().join(format!("ultranews-proof-{pid}-{seq}-{name}"));
    fs::write(&path, content).expect("write temp fixture");
    path
}

#[test]
fn cli_end_to_end_verify_inclusion_and_self_test() {
    let bin = env!("CARGO_BIN_EXE_ultranews-proof");

    let rcpt_path = temp_test_file("valid_receipt.json", PYTHON_GOLDEN_RECEIPT_JSON);
    let jwks_path = temp_test_file("valid_jwks.json", PYTHON_GOLDEN_JWKS_JSON);

    // 1. `verify` valid Python-signed receipt with JWKS -> exit 0.
    let out_ok = Command::new(bin)
        .args(["verify", rcpt_path.to_str().unwrap(), "--jwks", jwks_path.to_str().unwrap(), "--json"])
        .output()
        .expect("run verify");
    assert_eq!(out_ok.status.code(), Some(0), "stderr: {}", String::from_utf8_lossy(&out_ok.stderr));
    let parsed: Value = serde_json::from_slice(&out_ok.stdout).expect("valid verify JSON");
    assert_eq!(parsed["verification"]["valid"], json!(true));
    assert_eq!(parsed["verification"]["key_source"], json!("trusted_jwks"));

    // 2. `verify` tampered receipt -> exit 2!
    let mut tampered = golden_receipt();
    tampered.payload["title"] = json!("Tampered Headline");
    let tampered_path = temp_test_file(
        "tampered_receipt.json",
        &serde_json::to_string_pretty(&tampered).unwrap(),
    );
    let out_bad = Command::new(bin)
        .args(["verify", tampered_path.to_str().unwrap(), "--jwks", jwks_path.to_str().unwrap()])
        .output()
        .expect("run verify on tampered");
    assert_eq!(out_bad.status.code(), Some(2));

    // 3. `inclusion` on leaf 2 -> exit 0 + verified RFC 9162 path!
    let out_inc = Command::new(bin)
        .args(["inclusion", rcpt_path.to_str().unwrap(), "--leaf", "2"])
        .output()
        .expect("run inclusion");
    assert_eq!(out_inc.status.code(), Some(0));
    let inc_json: Value = serde_json::from_slice(&out_inc.stdout).expect("valid inclusion JSON");
    assert_eq!(inc_json["verified_against_receipt_root"], json!(true));
    assert_eq!(inc_json["leaf_index"], json!(2));
    assert_eq!(inc_json["tree_size"], json!(6));

    // 4. `self-test --json` -> exit 0 + passed == true!
    let out_self = Command::new(bin)
        .args(["self-test", "--json"])
        .output()
        .expect("run self-test");
    assert_eq!(out_self.status.code(), Some(0));
    let self_json: Value = serde_json::from_slice(&out_self.stdout).expect("valid self-test JSON");
    assert_eq!(self_json["passed"], json!(true));

    let _ = fs::remove_file(rcpt_path);
    let _ = fs::remove_file(jwks_path);
    let _ = fs::remove_file(tampered_path);
}
