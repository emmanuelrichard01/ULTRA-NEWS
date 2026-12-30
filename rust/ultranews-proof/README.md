# `ultranews-proof`

Independent, `#![forbid(unsafe_code)]`, memory-safe Rust library and CLI binary for offline cryptographic verification of Ultra News **`ultranews-receipt-v1`** verification receipts and independent recomputation of **Hierarchical Subjective Logic `(b, d, u, K)`** from committed evidence leaves.

OSINT researchers, newsrooms, and AI agents can audit any Ultra News receipt completely offline without trusting the Ultra News Python server.

## Cryptographic & Epistemic Guarantees

1. **Zero `unsafe` code**: Crate-level `#![forbid(unsafe_code)]` across library, CLI, and integration tests.
2. **Exact 5-Runtime Byte-Parity (`ultranews-receipt-v1`)** across Python, Browser TypeScript WebCrypto, Rust (`ultranews-proof`), Go 1.24 (`wirectl`), and Cloudflare Edge Shield (`workers/edge-shield`):
   - **RFC 8785 JCS Canonical JSON (`src/jcs.rs`)**: UTF-8 without ASCII escaping, lexicographically sorted keys, compact `,`/`:`, `-0.0 -> 0`, whole finite floats `1.0 -> 1`.
   - **RFC 9162 Domain-Separated SHA-256 Merkle Tree (`src/merkle.rs`)**:
     - Leaf hash: `lowercase_hex(SHA256(0x00 || utf8(JCS({ kind, id, data }))))`
     - Internal node: `lowercase_hex(SHA256(0x01 || left_32B || right_32B))`
     - Odd-node rule (RFC 9162 §2.1.1): `k = largest power of 2 < n` split-promote (no duplicate-last malleability; empty tree = `SHA256(b"")`)
     - Structural RFC 9162 §2.1.3 Merkle inclusion proof generation (`audit_proof`) & verification (`verify_inclusion_proof`).
   - **Payload Commitment & Strict Ed25519 Verification (`src/verify.rs`)**:
     - `canonical_bytes = utf8(JCS(payload))`
     - `proof_hash = lowercase_hex(SHA256(canonical_bytes))`
     - `key_id = lowercase_hex(SHA256(raw_32B_pub))[:16]`
     - Strict Ed25519 verification (`ed25519_dalek::VerifyingKey::verify_strict`, rejecting small-order public keys and malleable signatures) over `canonical_bytes`.
     - Strict JWKS pinning when `--jwks` is supplied (unknown `kid` or embedded key mismatch fails immediately without fallback).
3. **Independent Hierarchical Subjective Logic Auditor (`src/epistemics.rs`)**:
   - Recomputes `(b, d, u, K)` directly from committed per-article epistemic provenance fields inside Merkle leaves (`parent_organization`, `source_role`, `source_type`, `evidence_class`, `stance`, `wire_credit`, `is_retracted`, `reliability`) — verified against live production receipts with **`max_delta: 0.0`**.
   - Shafer discounting `α = clamp(α_class * α_cascade * α_org * α_rel, 0, 0.95)`.
   - Intra-group idempotent **Averaging Belief Fusion (ABF)** (50 syndicated wire reprints never shrink uncertainty `u`).
   - Inter-group order-independent **Cumulative Belief Fusion (CBF)**.
   - Exact binary-frame **Dempster Conflict Mass** `K = 1 - [∏(b_g + u_g) + ∏(d_g + u_g) - ∏(u_g)]` (never divides by `1 - K`, immune to Zadeh's paradox).
   - Conservative single non-primary organization ceiling (`belief <= 0.55`, `uncertainty >= 0.45`).

> Full architectural context: [`README.md`](../../README.md) · [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).

## Build & Test

```bash
cd rust/ultranews-proof
cargo test
cargo clippy --all-targets -- -D warnings
cargo build --release
```

## CLI Usage

### Verify a receipt offline

```bash
# Pinned against Ultra News issuer JWKS (/.well-known/ultranews-issuer.json)
ultranews-proof verify receipt.json --jwks ultranews-issuer.json

# Machine-readable JSON output + strict epistemic recomputation audit
ultranews-proof verify receipt.json --jwks ultranews-issuer.json --audit-epistemics --json
```

Exit codes:
- `0` — Cryptographically valid (and epistemic audit passed when `--audit-epistemics` is set).
- `1` — CLI usage, file I/O, or JSON syntax error.
- `2` — Receipt invalid, tampered, untrusted key, or failed epistemic audit.

### Generate a verifiable RFC 9162 Merkle inclusion proof for a single leaf

```bash
ultranews-proof inclusion receipt.json --leaf 0
```

### Run built-in golden vector & Subjective Logic self-test

```bash
ultranews-proof self-test
ultranews-proof self-test --json
```

## Library Example

```rust
use ultranews_proof::{verify_receipt, audit_receipt_epistemics, IssuerJwks, VerificationReceipt};

fn audit(receipt_json: &str, jwks_json: &str) -> Result<bool, Box<dyn std::error::Error>> {
    let receipt: VerificationReceipt = serde_json::from_str(receipt_json)?;
    let jwks: IssuerJwks = serde_json::from_str(jwks_json)?;

    let crypto_report = verify_receipt(&receipt, Some(&jwks));
    let epistemic_report = audit_receipt_epistemics(&receipt, 0.0005);

    Ok(crypto_report.valid && epistemic_report.declared_invariants_valid)
}
```
