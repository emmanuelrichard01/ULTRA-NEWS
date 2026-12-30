//! `ultranews-proof` CLI — Offline cryptographic verifier and epistemic auditor for
//! Ultra News `ultranews-receipt-v1` bundles.
//!
//! Exit codes:
//! - `0`: Verification / self-test / inclusion proof succeeded.
//! - `1`: Usage, file I/O, or JSON decoding error.
//! - `2`: Receipt cryptographic verification or epistemic audit FAILED (invalid/tampered).

#![forbid(unsafe_code)]

use serde::Serialize;
use serde_json::json;
use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::ExitCode;
use ultranews_proof::epistemics::{
    audit_receipt_epistemics, compute_epistemic_opinion, EpistemicAuditReport, EvidenceInput,
};
use ultranews_proof::jcs::canonicalize_json;
use ultranews_proof::merkle::{
    audit_proof, leaf_hash, merkle_root, verify_inclusion_proof, EMPTY_TREE_ROOT,
};
use ultranews_proof::verify::{
    inclusion_proof_for_receipt, jwks_from_seed, sign_receipt, verify_receipt, IssuerJwks,
    KeySource, ReceiptLeaf, VerificationReceipt, VerificationReport, RECEIPT_SCHEMA_VERSION,
};

const EXIT_OK: u8 = 0;
const EXIT_USAGE_OR_IO: u8 = 1;
const EXIT_INVALID: u8 = 2;

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "-h" | "--help" | "help") {
        print_usage();
        return ExitCode::from(EXIT_OK);
    }
    if matches!(args[0].as_str(), "-V" | "--version") {
        println!("ultranews-proof {}", env!("CARGO_PKG_VERSION"));
        return ExitCode::from(EXIT_OK);
    }

    match args[0].as_str() {
        "verify" => run_verify(&args[1..]),
        "inclusion" => run_inclusion(&args[1..]),
        "self-test" => run_self_test(&args[1..]),
        unknown => {
            eprintln!("error: unknown subcommand {unknown:?}\n");
            print_usage();
            ExitCode::from(EXIT_USAGE_OR_IO)
        }
    }
}

fn print_usage() {
    eprintln!(
        "\
ultranews-proof {version} — Offline ultranews-receipt-v1 cryptographic verifier & epistemic auditor

USAGE:
    ultranews-proof verify <receipt.json> [--jwks <jwks.json>] [--audit-epistemics] [--json]
    ultranews-proof inclusion <receipt.json> --leaf <index>
    ultranews-proof self-test [--json]

EXIT CODES:
    0   Cryptographically valid (and epistemic audit passed when requested)
    1   CLI usage, file I/O, or JSON syntax error
    2   Receipt invalid, tampered, or failed epistemic audit",
        version = env!("CARGO_PKG_VERSION")
    );
}

#[derive(Serialize)]
struct VerifyCliOutput {
    verification: VerificationReport,
    #[serde(skip_serializing_if = "Option::is_none")]
    epistemic_audit: Option<EpistemicAuditReport>,
}

fn run_verify(args: &[String]) -> ExitCode {
    let mut receipt_path: Option<PathBuf> = None;
    let mut jwks_path: Option<PathBuf> = None;
    let mut json_output = false;
    let mut strict_epistemic = false;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--jwks" => {
                i += 1;
                if i >= args.len() {
                    eprintln!("error: --jwks requires a file path");
                    return ExitCode::from(EXIT_USAGE_OR_IO);
                }
                jwks_path = Some(PathBuf::from(&args[i]));
            }
            "--json" => json_output = true,
            "--audit-epistemics" => strict_epistemic = true,
            "-h" | "--help" => {
                print_usage();
                return ExitCode::from(EXIT_OK);
            }
            flag if flag.starts_with('-') => {
                eprintln!("error: unknown flag {flag:?} for `verify`");
                return ExitCode::from(EXIT_USAGE_OR_IO);
            }
            positional => {
                if receipt_path.is_some() {
                    eprintln!("error: unexpected extra positional argument {positional:?}");
                    return ExitCode::from(EXIT_USAGE_OR_IO);
                }
                receipt_path = Some(PathBuf::from(positional));
            }
        }
        i += 1;
    }

    let Some(path) = receipt_path else {
        eprintln!("error: missing <receipt.json> argument");
        return ExitCode::from(EXIT_USAGE_OR_IO);
    };

    let receipt: VerificationReceipt = match read_json_file(&path, "receipt") {
        Ok(r) => r,
        Err(msg) => {
            eprintln!("error: {msg}");
            return ExitCode::from(EXIT_USAGE_OR_IO);
        }
    };

    let jwks: Option<IssuerJwks> = match jwks_path {
        Some(p) => match read_json_file(&p, "JWKS") {
            Ok(j) => Some(j),
            Err(msg) => {
                eprintln!("error: {msg}");
                return ExitCode::from(EXIT_USAGE_OR_IO);
            }
        },
        None => None,
    };

    let report = verify_receipt(&receipt, jwks.as_ref());
    let audit = if strict_epistemic || receipt.payload.get("epistemic").is_some() {
        Some(audit_receipt_epistemics(&receipt, 0.0005))
    } else {
        None
    };

    let epistemic_ok = match (&audit, strict_epistemic) {
        (Some(a), true) => {
            a.declared_invariants_valid && a.matches_declared.unwrap_or(a.evidence_leaves_found == 0)
        }
        _ => true,
    };

    let overall_ok = report.valid && epistemic_ok;

    if json_output {
        let payload = VerifyCliOutput {
            verification: report,
            epistemic_audit: audit,
        };
        match serde_json::to_string_pretty(&payload) {
            Ok(text) => println!("{text}"),
            Err(err) => {
                eprintln!("error: failed to serialize output: {err}");
                return ExitCode::from(EXIT_USAGE_OR_IO);
            }
        }
    } else {
        print_human_verify(&report, audit.as_ref(), overall_ok);
    }

    if overall_ok {
        ExitCode::from(EXIT_OK)
    } else {
        ExitCode::from(EXIT_INVALID)
    }
}

fn print_human_verify(
    report: &VerificationReport,
    audit: Option<&EpistemicAuditReport>,
    overall_ok: bool,
) {
    let verdict = if overall_ok { "VALID" } else { "INVALID" };
    let trust = match report.key_source {
        KeySource::TrustedJwks => "trusted JWKS",
        KeySource::EmbeddedPublicKey => "embedded public_key (unpinned)",
        KeySource::None => "none",
    };

    println!("Verification : {verdict}");
    println!("Key ID       : {} ({trust})", report.key_id);
    println!("Leaves       : {} ({})", report.leaf_count, check_mark(report.leaves_valid));
    println!(
        "Merkle Root  : {} ({})",
        report.computed_merkle_root,
        check_mark(report.merkle_valid)
    );
    println!(
        "Proof Hash   : {} ({})",
        report.computed_proof_hash,
        check_mark(report.proof_hash_valid)
    );
    println!(
        "Ed25519 Sig  : {}",
        if report.signature_valid { "VERIFIED" } else { "FAILED" }
    );

    if let Some(a) = audit {
        if let Some(recomp) = &a.recomputed {
            println!(
                "Epistemics   : b={:.4} d={:.4} u={:.4} K={:.4} eff={:.2} [{}]",
                recomp.belief,
                recomp.disbelief,
                recomp.uncertainty,
                recomp.conflict_k,
                recomp.effective_origins,
                recomp.label
            );
            if let (Some(matched), Some(delta)) = (a.matches_declared, a.max_delta) {
                println!(
                    "Epistemic Δ  : max_delta={delta:.4} (match={matched}, tol={:.4})",
                    a.tolerance
                );
            }
        } else if a.declared_present {
            println!(
                "Epistemics   : declared invariants {}",
                if a.declared_invariants_valid { "OK" } else { "FAILED" }
            );
        }
    }

    for warn in &report.warnings {
        println!("warning: {warn}");
    }
    for err in &report.errors {
        println!("error  : {err}");
    }
    if let Some(a) = audit {
        for err in &a.errors {
            println!("epistemic error: {err}");
        }
    }
}

fn check_mark(ok: bool) -> &'static str {
    if ok {
        "OK"
    } else {
        "FAILED"
    }
}

#[derive(Serialize)]
struct InclusionCliOutput {
    leaf_index: usize,
    tree_size: usize,
    leaf_kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    leaf_id: Option<serde_json::Value>,
    leaf_hash: String,
    merkle_root: String,
    verified_against_receipt_root: bool,
    path: Vec<ultranews_proof::AuditStep>,
}

fn run_inclusion(args: &[String]) -> ExitCode {
    let mut receipt_path: Option<PathBuf> = None;
    let mut leaf_index: Option<usize> = None;

    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--leaf" => {
                i += 1;
                if i >= args.len() {
                    eprintln!("error: --leaf requires a non-negative integer index");
                    return ExitCode::from(EXIT_USAGE_OR_IO);
                }
                match args[i].parse::<usize>() {
                    Ok(idx) => leaf_index = Some(idx),
                    Err(_) => {
                        eprintln!("error: invalid --leaf index {:?}", args[i]);
                        return ExitCode::from(EXIT_USAGE_OR_IO);
                    }
                }
            }
            "--json" => {}
            "-h" | "--help" => {
                print_usage();
                return ExitCode::from(EXIT_OK);
            }
            flag if flag.starts_with('-') => {
                eprintln!("error: unknown flag {flag:?} for `inclusion`");
                return ExitCode::from(EXIT_USAGE_OR_IO);
            }
            positional => {
                if receipt_path.is_some() {
                    eprintln!("error: unexpected extra positional argument {positional:?}");
                    return ExitCode::from(EXIT_USAGE_OR_IO);
                }
                receipt_path = Some(PathBuf::from(positional));
            }
        }
        i += 1;
    }

    let Some(path) = receipt_path else {
        eprintln!("error: missing <receipt.json> argument");
        return ExitCode::from(EXIT_USAGE_OR_IO);
    };
    let Some(idx) = leaf_index else {
        eprintln!("error: missing required --leaf <index> option");
        return ExitCode::from(EXIT_USAGE_OR_IO);
    };

    let receipt: VerificationReceipt = match read_json_file(&path, "receipt") {
        Ok(r) => r,
        Err(msg) => {
            eprintln!("error: {msg}");
            return ExitCode::from(EXIT_USAGE_OR_IO);
        }
    };

    let proof = match inclusion_proof_for_receipt(&receipt, idx) {
        Ok(p) => p,
        Err(err) => {
            eprintln!("error: {err}");
            return ExitCode::from(EXIT_USAGE_OR_IO);
        }
    };

    let verified_against_receipt_root = verify_inclusion_proof(&proof, &receipt.merkle_root)
        .unwrap_or(false)
        && receipt.leaves[idx].leaf_hash == proof.leaf_hash;

    let out = InclusionCliOutput {
        leaf_index: proof.leaf_index,
        tree_size: proof.tree_size,
        leaf_kind: receipt.leaves[idx].kind.clone(),
        leaf_id: receipt.leaves[idx].id.clone(),
        leaf_hash: proof.leaf_hash,
        merkle_root: proof.merkle_root,
        verified_against_receipt_root,
        path: proof.path,
    };

    match serde_json::to_string_pretty(&out) {
        Ok(text) => println!("{text}"),
        Err(err) => {
            eprintln!("error: failed to serialize inclusion proof: {err}");
            return ExitCode::from(EXIT_USAGE_OR_IO);
        }
    }

    if verified_against_receipt_root {
        ExitCode::from(EXIT_OK)
    } else {
        ExitCode::from(EXIT_INVALID)
    }
}

#[derive(Serialize)]
struct SelfTestCase {
    name: &'static str,
    passed: bool,
    detail: String,
}

#[derive(Serialize)]
struct SelfTestReport {
    passed: bool,
    checks: Vec<SelfTestCase>,
}

fn run_self_test(args: &[String]) -> ExitCode {
    let mut json_output = false;
    for arg in args {
        match arg.as_str() {
            "--json" => json_output = true,
            "-h" | "--help" => {
                print_usage();
                return ExitCode::from(EXIT_OK);
            }
            flag => {
                eprintln!("error: unknown argument {flag:?} for `self-test`");
                return ExitCode::from(EXIT_USAGE_OR_IO);
            }
        }
    }

    let mut checks = Vec::new();

    // 1. RFC 8785 JCS canonicalization parity.
    let jcs_val = json!({
        "z": 1.0,
        "neg_zero": -0.0,
        "utf8": "Kyiv — €250",
        "a": { "b": 0.75, "a": 0.0 }
    });
    let jcs_out = canonicalize_json(&jcs_val).unwrap_or_default();
    let jcs_expected = r#"{"a":{"a":0,"b":0.75},"neg_zero":0,"utf8":"Kyiv — €250","z":1}"#;
    checks.push(SelfTestCase {
        name: "rfc8785_jcs_canonicalization",
        passed: jcs_out == jcs_expected,
        detail: format!("canonical={jcs_out}"),
    });

    // 2. RFC 9162 empty, odd-node split-promote Merkle root & inclusion proofs.
    let empty_ok = merkle_root(&[]).as_deref() == Ok(EMPTY_TREE_ROOT);
    let sample_leaves: Vec<String> = (0..5)
        .map(|n| leaf_hash(&format!(r#"{{"data":{{"n":{n}}},"id":"l{n}","kind":"article"}}"#)))
        .collect();
    let root5 = merkle_root(&sample_leaves).unwrap_or_default();
    let mut all_proofs_ok = empty_ok && root5.len() == 64;
    for idx in 0..sample_leaves.len() {
        let ok = audit_proof(&sample_leaves, idx)
            .and_then(|p| verify_inclusion_proof(&p, &root5))
            .unwrap_or(false);
        all_proofs_ok &= ok;
    }
    checks.push(SelfTestCase {
        name: "rfc9162_merkle_and_inclusion_proofs",
        passed: all_proofs_ok,
        detail: format!("5-leaf root={} (all 5 inclusion proofs verified)", &root5[..16.min(root5.len())]),
    });

    // 3. End-to-end Ed25519 receipt signing, JWKS-pinned verification, tamper rejection, & epistemic audit.
    let seed = [0x42u8; 32];
    let jwks = jwks_from_seed(&seed);
    let evidence = vec![
        EvidenceInput {
            article_id: Some("art-1".to_string()),
            domain: "reuters.com".to_string(),
            outlet_name: "Reuters".to_string(),
            source_role: "wire_service".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "true_origin".to_string(),
            reliability: Some(0.90),
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("art-2".to_string()),
            domain: "bbc.co.uk".to_string(),
            outlet_name: "BBC News".to_string(),
            source_role: "major_newsroom".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            cascade_role: "independent_corroborator".to_string(),
            reliability: Some(0.88),
            ..Default::default()
        },
        EvidenceInput {
            article_id: Some("art-3".to_string()),
            domain: "ecb.europa.eu".to_string(),
            outlet_name: "European Central Bank".to_string(),
            source_role: "primary_institution".to_string(),
            source_type: "primary".to_string(),
            evidence_class: "primary".to_string(),
            stance: "supports".to_string(),
            cascade_role: "primary_origin".to_string(),
            reliability: Some(0.95),
            ..Default::default()
        },
    ];
    let opinion = compute_epistemic_opinion(&evidence);

    let leaves = vec![
        ReceiptLeaf::new("article", "art-1", serde_json::to_value(&evidence[0]).unwrap()).unwrap(),
        ReceiptLeaf::new("article", "art-2", serde_json::to_value(&evidence[1]).unwrap()).unwrap(),
        ReceiptLeaf::new("article", "art-3", serde_json::to_value(&evidence[2]).unwrap()).unwrap(),
        ReceiptLeaf::new(
            "coverage_health",
            "coverage",
            json!({"healthy_sources": 98, "degraded_sources": ["washpost-world"]}),
        )
        .unwrap(),
    ];

    let mut receipt = VerificationReceipt {
        schema_version: RECEIPT_SCHEMA_VERSION.to_string(),
        receipt_id: "rcpt-selftest-001".to_string(),
        issued_at: "2026-12-29T20:00:00Z".to_string(),
        methodology_version: "v7.0-subjective-logic".to_string(),
        key_id: String::new(),
        signature_algorithm: "Ed25519".to_string(),
        merkle_root: String::new(),
        proof_hash: String::new(),
        signature: String::new(),
        public_key: None,
        issuer_jwks_url: None,
        payload: json!({
            "schema_version": RECEIPT_SCHEMA_VERSION,
            "subject_type": "story",
            "subject_id": "ecb-rate-decision-2026",
            "story_slug": "ecb-rate-decision-2026",
            "title": "ECB holds benchmark interest rate steady",
            "evaluated_at": "2026-12-29T20:00:00Z",
            "methodology_version": "v7.0-subjective-logic",
            "epistemic": serde_json::to_value(&opinion).unwrap(),
            "coverage_health": {
                "healthy_sources": 98,
                "degraded_sources": ["washpost-world"]
            }
        }),
        leaves,
    };
    sign_receipt(&mut receipt, &seed).unwrap();

    let report_valid = verify_receipt(&receipt, Some(&jwks));
    let mut tampered = receipt.clone();
    tampered.leaves[0].data["stance"] = json!("contradicts");
    let report_tampered = verify_receipt(&tampered, Some(&jwks));

    checks.push(SelfTestCase {
        name: "ed25519_jwks_verify_and_tamper_rejection",
        passed: report_valid.valid && !report_tampered.valid,
        detail: format!(
            "kid={} valid={} tampered_rejected={}",
            report_valid.key_id, report_valid.valid, !report_tampered.valid
        ),
    });

    let audit = audit_receipt_epistemics(&receipt, 1e-4);
    checks.push(SelfTestCase {
        name: "receipt_epistemic_recomputation_parity",
        passed: audit.declared_invariants_valid && audit.matches_declared == Some(true),
        detail: format!(
            "b={:.4} d={:.4} u={:.4} K={:.4} max_delta={:?}",
            opinion.belief, opinion.disbelief, opinion.uncertainty, opinion.conflict_k, audit.max_delta
        ),
    });

    // 4. Subjective Logic mathematical invariants (ABF idempotency + 0.55 ceiling + Zadeh K).
    let single_ap = vec![EvidenceInput {
        domain: "apnews.com".to_string(),
        outlet_name: "AP News".to_string(),
        evidence_class: "firsthand_reporting".to_string(),
        cascade_role: "true_origin".to_string(),
        wire_credit: "AP".to_string(),
        ..Default::default()
    }];
    let mut with_reprints = single_ap.clone();
    for k in 0..50 {
        with_reprints.push(EvidenceInput {
            domain: format!("mirror{k}.example"),
            outlet_name: format!("Mirror {k}"),
            evidence_class: "wire_reprint".to_string(),
            cascade_role: "syndicated_wire_copy".to_string(),
            wire_credit: "AP".to_string(),
            is_syndicated: true,
            ..Default::default()
        });
    }
    let op_one = compute_epistemic_opinion(&single_ap);
    let op_51 = compute_epistemic_opinion(&with_reprints);
    let abf_idempotent = op_one.belief == op_51.belief
        && op_one.uncertainty == op_51.uncertainty
        && op_one.belief <= 0.55;

    let zadeh = compute_epistemic_opinion(&[
        EvidenceInput {
            domain: "a.example".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "supports".to_string(),
            ..Default::default()
        },
        EvidenceInput {
            domain: "b.example".to_string(),
            evidence_class: "firsthand_reporting".to_string(),
            stance: "contradicts".to_string(),
            ..Default::default()
        },
    ]);
    let zadeh_ok = zadeh.conflict_k > 0.45
        && (zadeh.belief + zadeh.disbelief + zadeh.uncertainty - 1.0).abs() <= 1e-4;

    checks.push(SelfTestCase {
        name: "subjective_logic_invariants",
        passed: abf_idempotent && zadeh_ok,
        detail: format!(
            "abf_50x_idempotent={abf_idempotent} single_b={:.4}<=0.55 zadeh_K={:.4}",
            op_one.belief, zadeh.conflict_k
        ),
    });

    let all_passed = checks.iter().all(|c| c.passed);
    let report = SelfTestReport {
        passed: all_passed,
        checks,
    };

    if json_output {
        match serde_json::to_string_pretty(&report) {
            Ok(text) => println!("{text}"),
            Err(err) => {
                eprintln!("error: {err}");
                return ExitCode::from(EXIT_USAGE_OR_IO);
            }
        }
    } else {
        for c in &report.checks {
            println!(
                "[{}] {} — {}",
                if c.passed { "PASS" } else { "FAIL" },
                c.name,
                c.detail
            );
        }
        println!(
            "Self-test: {}",
            if all_passed { "ALL CHECKS PASSED" } else { "FAILED" }
        );
    }

    if all_passed {
        ExitCode::from(EXIT_OK)
    } else {
        ExitCode::from(EXIT_INVALID)
    }
}

fn read_json_file<T: serde::de::DeserializeOwned>(path: &PathBuf, label: &str) -> Result<T, String> {
    let raw = fs::read_to_string(path)
        .map_err(|err| format!("failed to read {label} file {}: {err}", path.display()))?;
    serde_json::from_str(&raw)
        .map_err(|err| format!("failed to parse {label} JSON {}: {err}", path.display()))
}
