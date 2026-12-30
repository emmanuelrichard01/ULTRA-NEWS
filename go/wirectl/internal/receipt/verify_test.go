package receipt

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"
)

// Exact golden vector generated directly by backend/core/services/crypto_receipt.py
// (HKDF-derived Ed25519 key, 6 leaves, UTF-8 em-dash + unescaped "<Global & Regional>",
// whole floats 3.0 & 0.0 -> 3 & 0 in JCS).
const pythonGoldenJWKS = `{"issuer": "ultra-news", "schema_version": "ultranews-issuer-v1", "keys": [{"kid": "630ba8c1729f4be2", "kty": "OKP", "crv": "Ed25519", "x": "uT97vh5HGvUiBsA-P6CukWERT2RgdH7ats7DUiZUjmE", "use": "sig", "alg": "EdDSA"}]}`

const pythonGoldenReceipt = `{"schema_version": "ultranews-receipt-v1", "receipt_id": "rcpt_6bfa81c0a5095c05", "issued_at": "2026-12-29T20:00:00+00:00", "methodology_version": "evidence-graph-v1", "key_id": "630ba8c1729f4be2", "signature_algorithm": "Ed25519", "merkle_root": "c9a82fd7658b966faa9f4ebee847839a60f01f03926c5e0993100e9ae70de430", "proof_hash": "6bfa81c0a5095c058434108796c611a5a25f9144cd1e337ea045c7d1a1501a76", "signature": "BSrAFzxZcG-CVY5YJ613PERgfQYW7T1Fd7YUKFozkS8Lwbt_njumcQSCORxux28AxdfyeX3mcdcGXfAnRTrPDw", "public_key": "uT97vh5HGvUiBsA-P6CukWERT2RgdH7ats7DUiZUjmE", "issuer_jwks_url": "/api/v1/.well-known/ultranews-issuer.json", "payload": {"schema_version": "ultranews-receipt-v1", "subject_type": "story", "subject_id": "42", "story_slug": "central-bank-rate-decision-2026", "title": "Central Banks Coordinate Emergency Liquidity Facility \u2014 <Global & Regional>", "evaluated_at": "2026-12-29T20:00:00+00:00", "methodology_version": "evidence-graph-v1", "epistemic": {"belief": 0.8125, "disbelief": 0.0, "uncertainty": 0.1875, "conflict_k": 0.0412, "effective_origins": 3.0, "projected_probability": 0.9063, "label": "Corroborated across independent desks"}, "coverage_health": {"healthy_sources": 99, "degraded_sources": ["boj.or.jp", "wto.org"]}, "merkle_root": "c9a82fd7658b966faa9f4ebee847839a60f01f03926c5e0993100e9ae70de430", "leaf_count": 6}, "leaves": [{"kind": "article", "id": "article:101", "data": {"canonical_url": "https://www.reuters.com/markets/rates-2026-12-29/", "content_hash": "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90", "domain": "reuters.com", "outlet_name": "Reuters", "published_at": "2026-12-29T19:15:00+00:00", "is_syndicated": false, "independence_group_id": "reuters.com", "cascade_role": "true_origin"}, "leaf_hash": "c4c81cc47976d16239e4c12e97007b151a462fd3f8d139704ae9a95212c0c29e"}, {"kind": "article", "id": "article:102", "data": {"canonical_url": "https://www.ft.com/content/liquidity-facility", "content_hash": "f0e1d2c3b4a5968778695a4b3c2d1e0ff0e1d2c3b4a5968778695a4b3c2d1e0f", "domain": "ft.com", "outlet_name": "Financial Times", "published_at": "2026-12-29T19:28:00+00:00", "is_syndicated": false, "independence_group_id": "nikkei", "cascade_role": "independent_corroborator"}, "leaf_hash": "60c0fc888d1699b556894e0aaf17ac03de818aab3e4a6699b23563a7dd4ea72b"}, {"kind": "article", "id": "article:103", "data": {"canonical_url": "https://www.ecb.europa.eu/press/pr/date/2026/html/pr261229.en.html", "content_hash": "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff", "domain": "ecb.europa.eu", "outlet_name": "European Central Bank", "published_at": "2026-12-29T19:31:00+00:00", "is_syndicated": false, "independence_group_id": "ecb.europa.eu", "cascade_role": "primary_origin"}, "leaf_hash": "0b640519104ebac686f4019d0d3b6e7b12d79f86252b8072c484e075c18280d6"}, {"kind": "claim", "id": "claim:c998877665544332", "data": {"claim_hash": "c998877665544332", "claim_text": "Swap lines opened at 25 bps over OIS.", "status": "corroborated", "expanded_status": "corroborated", "belief": 0.85, "disbelief": 0.0, "uncertainty": 0.15, "conflict_k": 0.0}, "leaf_hash": "a9c879e33d847ddea3da3cbe1a9af9054363c41e2b4294b2f86a9a6d026ac32a"}, {"kind": "coverage_health", "id": "coverage_health", "data": {"healthy_sources": 99, "degraded_sources": ["boj.or.jp", "wto.org"]}, "leaf_hash": "ab3795f2c4e81d8b593777e7e99e848e410fca2cadb751837c17a7570bfc1cd0"}, {"kind": "epistemic", "id": "epistemic", "data": {"belief": 0.8125, "disbelief": 0.0, "uncertainty": 0.1875, "conflict_k": 0.0412, "effective_origins": 3.0, "projected_probability": 0.9063, "label": "Corroborated across independent desks"}, "leaf_hash": "7a7b6d55df281c5d38c9da3d9c14fbf35a2d9d33fe3c7220b59eee93bac26bc4"}]}`

func TestVerifyPythonGoldenVectorBitForBit(t *testing.T) {
	t.Parallel()

	jwks, err := ParseJWKS([]byte(pythonGoldenJWKS))
	if err != nil {
		t.Fatalf("ParseJWKS failed: %v", err)
	}

	// Verify with JWKS pinning
	res := VerifyReceiptBytes([]byte(pythonGoldenReceipt), jwks)
	if !res.Valid {
		t.Fatalf("expected Python golden receipt to verify bit-for-bit, got errors: %v", res.Errors)
	}
	if res.LeavesChecked != 6 || !res.MerkleValid || !res.ProofHashValid || !res.SignatureValid || res.KeySource != "jwks" {
		t.Fatalf("unexpected verification result fields: %+v", res)
	}

	// Verify offline with embedded public key (nil JWKS)
	resEmbedded := VerifyReceiptBytes([]byte(pythonGoldenReceipt), nil)
	if !resEmbedded.Valid || resEmbedded.KeySource != "embedded" {
		t.Fatalf("expected embedded-key offline verification to pass, got: %+v", resEmbedded)
	}
}

func TestCanonicalizeJSONParityRules(t *testing.T) {
	t.Parallel()

	raw := `{"z": 1.0, "a": -0.0, "html": "<a & b> — Jøsang", "nested": {"b": 0.7500, "a": [true, null, false]}}`
	got, err := CanonicalizeRawJSON([]byte(raw))
	if err != nil {
		t.Fatalf("CanonicalizeRawJSON: %v", err)
	}
	want := `{"a":0,"html":"<a & b> — Jøsang","nested":{"a":[true,null,false],"b":0.75},"z":1}`
	if string(got) != want {
		t.Fatalf("JCS mismatch:\n got: %s\nwant: %s", string(got), want)
	}
}

func TestRFC9162MerkleSplitPromoteAndInclusionProofs(t *testing.T) {
	t.Parallel()

	// Empty tree == SHA256("")
	emptyRoot, err := ComputeMerkleRoot(nil)
	if err != nil {
		t.Fatalf("ComputeMerkleRoot(nil): %v", err)
	}
	if emptyRoot != "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" {
		t.Fatalf("unexpected empty Merkle root: %s", emptyRoot)
	}

	// Test tree sizes n = 1..9 (covering odd & non-power-of-two splits 3, 5, 6, 7, 9)
	for n := 1; n <= 9; n++ {
		leaves := make([]string, n)
		for i := 0; i < n; i++ {
			h, err := ComputeLeafHash("article", i, true, map[string]any{"idx": i})
			if err != nil {
				t.Fatalf("ComputeLeafHash: %v", err)
			}
			leaves[i] = h
		}
		root, err := ComputeMerkleRoot(leaves)
		if err != nil {
			t.Fatalf("ComputeMerkleRoot(n=%d): %v", n, err)
		}
		if n == 1 && root != leaves[0] {
			t.Fatalf("single-leaf tree root must equal leaves[0], got %s != %s", root, leaves[0])
		}

		// Verify O(log N) inclusion proof for every leaf position 0..n-1
		for idx := 0; idx < n; idx++ {
			proof, err := BuildInclusionProof(leaves, idx)
			if err != nil {
				t.Fatalf("BuildInclusionProof(n=%d, idx=%d): %v", n, idx, err)
			}
			ok, err := VerifyInclusionProof(leaves[idx], proof, root)
			if err != nil || !ok {
				t.Fatalf("VerifyInclusionProof(n=%d, idx=%d) failed: ok=%v err=%v", n, idx, ok, err)
			}
			if n > 1 {
				// Tampering leaf hash must fail inclusion check
				otherIdx := (idx + 1) % n
				badOK, _ := VerifyInclusionProof(leaves[otherIdx], proof, root)
				if badOK {
					t.Fatalf("expected swapped leaf at n=%d idx=%d to fail inclusion proof", n, idx)
				}
			}
		}
	}
}

func TestTamperDetectionAndJWKSPinning(t *testing.T) {
	t.Parallel()

	jwks, err := ParseJWKS([]byte(pythonGoldenJWKS))
	if err != nil {
		t.Fatalf("ParseJWKS: %v", err)
	}

	// 1. Tamper leaf content ("outlet_name": "Reuters" -> "Tampered Desk")
	tamperedLeaf := strings.Replace(pythonGoldenReceipt, `"outlet_name": "Reuters"`, `"outlet_name": "Tampered Desk"`, 1)
	res1 := VerifyReceiptBytes([]byte(tamperedLeaf), jwks)
	if res1.Valid || res1.LeavesValid || res1.MerkleValid {
		t.Fatalf("expected tampered leaf to fail verification, got: %+v", res1)
	}

	// 2. Tamper payload belief ("0.8125" -> "0.9999")
	tamperedPayload := strings.Replace(pythonGoldenReceipt, `"belief": 0.8125`, `"belief": 0.9999`, 1)
	res2 := VerifyReceiptBytes([]byte(tamperedPayload), jwks)
	if res2.Valid || res2.ProofHashValid || res2.SignatureValid {
		t.Fatalf("expected tampered payload to fail proof_hash and signature, got: %+v", res2)
	}

	// 3. Untrusted self-signed receipt rejected when pinned against official JWKS
	roguePub, roguePriv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatalf("GenerateKey: %v", err)
	}
	rogueKid := ComputeKeyID(roguePub)
	payload := map[string]any{
		"schema_version": ReceiptSchemaVersion,
		"subject_type":   "story",
		"subject_id":     "999",
		"title":          "Forged Story",
		"merkle_root":    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
		"leaf_count":     0,
	}
	canonBytes, _ := CanonicalizeJSON(payload)
	pDigest := sha256.Sum256(canonBytes)
	pHash := hex.EncodeToString(pDigest[:])
	sig := ed25519.Sign(roguePriv, canonBytes)

	forged := map[string]any{
		"schema_version":      ReceiptSchemaVersion,
		"receipt_id":          "rcpt_forged",
		"key_id":              rogueKid,
		"signature_algorithm": "Ed25519",
		"merkle_root":         "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
		"proof_hash":          pHash,
		"signature":           base64.RawURLEncoding.EncodeToString(sig),
		"public_key":          base64.RawURLEncoding.EncodeToString(roguePub),
		"payload":             payload,
		"leaves":              []any{},
	}
	forgedBytes, _ := json.Marshal(forged)

	// Self-consistent without JWKS, but MUST FAIL when pinned against official issuer JWKS!
	if !VerifyReceiptBytes(forgedBytes, nil).Valid {
		t.Fatal("expected self-signed test bundle to be structurally self-consistent without JWKS")
	}
	pinnedRes := VerifyReceiptBytes(forgedBytes, jwks)
	if pinnedRes.Valid {
		t.Fatalf("expected JWKS-pinned verifier to reject unknown key_id %q", rogueKid)
	}
}
