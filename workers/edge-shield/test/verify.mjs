import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  canonicalizeJson,
  computeLeafHash,
  computeMerkleRoot,
  resolveCachePolicy,
  verifyReceiptAtEdge,
} from "../src/index.js";

// 1. Verify route caching & bypass policy
assert.equal(resolveCachePolicy(new URL("https://edge.test/api/v1/stream")), null);
assert.equal(resolveCachePolicy(new URL("https://edge.test/api/v1/admin/editorial")), null);
assert.equal(resolveCachePolicy(new URL("https://edge.test/api/v1/ask")), null);
assert.deepEqual(
  resolveCachePolicy(new URL("https://edge.test/api/v1/.well-known/ultranews-issuer.json")),
  { ttl: 3600, swr: 86400, r2Key: "issuer-jwks.json" }
);
assert.deepEqual(
  resolveCachePolicy(new URL("https://edge.test/api/v1/track-record?days=30&region=global&min_sample=5")),
  { ttl: 300, swr: 1800, r2Key: "track-record-30d.json" }
);

// 2. Verify JCS float parity
assert.equal(canonicalizeJson({ b: 1.0, a: -0.0, c: [0.5, 2.0] }), '{"a":0,"b":1,"c":[0.5,2]}');

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const PYTHON_BIN =
  process.env.PYTHON_BIN ||
  [
    join(homedir(), ".venvs/ultranews/bin/python"),
    join(process.cwd(), "backend/.venv/bin/python"),
    "python3",
  ].find((p) => p === "python3" || existsSync(p));

// 3. Live cross-language parity: Python crypto_receipt.py signs -> Edge Shield Worker verifies!
const raw = execFileSync(
  PYTHON_BIN,
  [
    "-c",
    `
import json, sys
sys.path.insert(0, "backend")
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from core.services.crypto_receipt import build_verification_receipt, get_issuer_jwks

pk = Ed25519PrivateKey.generate()
receipt = build_verification_receipt(
    subject_type="story",
    subject_id="edge-parity-1",
    story_slug="edge-parity-story",
    title="Central bank holds benchmark rate steady",
    evaluated_at="2026-12-29T20:00:00Z",
    epistemic={"belief": 0.72, "disbelief": 0.0, "uncertainty": 0.28, "conflict_k": 0.0, "effective_origins": 3.0},
    articles=[
        {"id": 1, "url": "https://reuters.com/a", "domain": "reuters.com", "published_at": "2026-12-29T18:00:00Z", "content_hash": "abc123", "cascade_role": "true_origin"},
        {"id": 2, "url": "https://bbc.co.uk/b", "domain": "bbc.co.uk", "published_at": "2026-12-29T18:15:00Z", "content_hash": "def456", "cascade_role": "independent_corroborator"},
        {"id": 3, "url": "https://apnews.com/c", "domain": "apnews.com", "published_at": "2026-12-29T18:22:00Z", "content_hash": "ghi789", "cascade_role": "independent_corroborator"},
    ],
    claims=[{"id": 10, "claim": "Benchmark rate held at 4.5%", "status": "corroborated", "belief": 0.72, "conflict_k": 0.0}],
    coverage_health={"healthy_sources": 101, "degraded_sources": ["who.int"]},
    private_key=pk,
)
print(json.dumps({"receipt": receipt, "jwks": get_issuer_jwks(private_key=pk)}))
`,
  ],
  { cwd: process.cwd(), encoding: "utf8" }
);

const { receipt, jwks } = JSON.parse(raw);
const verified = await verifyReceiptAtEdge(receipt, jwks);
assert.equal(verified.valid, true, `Expected valid receipt, got errors: ${verified.errors.join("; ")}`);
assert.equal(verified.merkle_valid, true);
assert.equal(verified.proof_hash_valid, true);
assert.equal(verified.signature_valid, true);
assert.equal(verified.verified_at_edge, true);

// 4. Tamper test: mutating a single digit in epistemic belief must fail verification!
const tampered = structuredClone(receipt);
tampered.payload.epistemic.belief = 0.99;
const tamperedResult = await verifyReceiptAtEdge(tampered, jwks);
assert.equal(tamperedResult.valid, false);
assert.equal(tamperedResult.proof_hash_valid, false);
assert.equal(tamperedResult.signature_valid, false);

// 5. Leaf-hash parity check
const recomputedLeaf0 = await computeLeafHash(receipt.leaves[0]);
assert.equal(recomputedLeaf0, receipt.leaves[0].leaf_hash);
const recomputedRoot = await computeMerkleRoot(receipt.leaves.map((l) => l.leaf_hash));
assert.equal(recomputedRoot, receipt.merkle_root);

console.log("ALL CLOUDFLARE EDGE SHIELD TESTS PASSED (incl. Python -> Edge Ed25519 + RFC 9162 parity!)");
