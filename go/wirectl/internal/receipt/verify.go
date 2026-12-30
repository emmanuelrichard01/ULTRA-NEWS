// Package receipt implements zero-dependency offline cryptographic verification
// for ultranews-receipt-v1 bundles using Go stdlib crypto/sha256 and crypto/ed25519,
// RFC 8785 Canonical JSON (JCS), and RFC 9162 §2.1.1 domain-separated binary
// Merkle trees — maintaining 100% bit-for-bit parity across Python, TypeScript,
// Rust, and Go.
package receipt

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/bits"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/emmanuelrichard01/ultra-news/go/wirectl/internal/ssrf"
)

const (
	// ReceiptSchemaVersion is the locked 4-language wire schema identifier.
	ReceiptSchemaVersion = "ultranews-receipt-v1"
	// IssuerJWKSSchemaVersion identifies Ultra News RFC 8037 OKP Ed25519 keysets.
	IssuerJWKSSchemaVersion = "ultranews-issuer-v1"
	// MaxJWKSBytes bounds remote JWKS fetches to 1 MiB.
	MaxJWKSBytes = 1 << 20
)

// IssuerJWK represents one RFC 8037 OKP Ed25519 public key entry inside an IssuerJWKS.
type IssuerJWK struct {
	Kid    string `json:"kid"`
	Kty    string `json:"kty"`
	Crv    string `json:"crv"`
	X      string `json:"x"`
	Use    string `json:"use,omitempty"`
	Alg    string `json:"alg,omitempty"`
	Status string `json:"status,omitempty"`
}

// IssuerJWKS represents the /.well-known/ultranews-issuer.json keyset document.
type IssuerJWKS struct {
	Issuer        string      `json:"issuer"`
	SchemaVersion string      `json:"schema_version,omitempty"`
	Keys          []IssuerJWK `json:"keys"`
}

// ProofStep represents one sibling node in an RFC 9162 §2.1.3 Merkle inclusion proof.
type ProofStep struct {
	Side string `json:"side"` // "left" or "right"
	Hash string `json:"hash"` // 64-char lowercase SHA-256 hex
}

// VerificationResult reports the step-by-step outcome of auditing a receipt bundle.
type VerificationResult struct {
	Valid              bool     `json:"valid"`
	SchemaValid        bool     `json:"schema_valid"`
	LeavesChecked      int      `json:"leaves_checked"`
	LeavesValid        bool     `json:"leaves_valid"`
	MerkleValid        bool     `json:"merkle_valid"`
	ProofHashValid     bool     `json:"proof_hash_valid"`
	KeyIDValid         bool     `json:"key_id_valid"`
	SignatureValid     bool     `json:"signature_valid"`
	KeySource          string   `json:"key_source"` // "jwks", "embedded", or "none"
	ReceiptID          string   `json:"receipt_id,omitempty"`
	KeyID              string   `json:"key_id,omitempty"`
	StorySlug          string   `json:"story_slug,omitempty"`
	ComputedMerkleRoot string   `json:"computed_merkle_root,omitempty"`
	ComputedProofHash  string   `json:"computed_proof_hash,omitempty"`
	Errors             []string `json:"errors,omitempty"`
}

// DecodeJSONStrict decodes raw JSON while preserving exact numeric tokens via
// json.Number so large integers and whole floats normalize losslessly in JCS.
func DecodeJSONStrict(raw []byte) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var val any
	if err := dec.Decode(&val); err != nil {
		return nil, err
	}
	var extra any
	if err := dec.Decode(&extra); err != io.EOF {
		return nil, errors.New("trailing data after top-level JSON value")
	}
	return val, nil
}

// CanonicalizeRawJSON parses raw JSON and re-serializes it according to RFC 8785 (JCS).
func CanonicalizeRawJSON(raw []byte) ([]byte, error) {
	val, err := DecodeJSONStrict(raw)
	if err != nil {
		return nil, err
	}
	return CanonicalizeJSON(val)
}

// CanonicalizeJSON serializes an arbitrary Go JSON value into deterministic
// RFC 8785 (JCS) UTF-8 bytes with exact parity against Python's canonicalize_json,
// JavaScript's JSON.stringify, and Rust's jcs::canonicalize_json:
//   - Object keys sorted lexicographically by Unicode code point (UTF-8 byte order).
//   - Compact "," and ":" separators with zero whitespace.
//   - Raw unescaped UTF-8 characters (no HTML escaping of '<', '>', '&').
//   - Finite numbers formatted per RFC 8785 / ES6 (-0.0 -> 0, whole floats 1.0 -> 1).
func CanonicalizeJSON(v any) ([]byte, error) {
	var buf bytes.Buffer
	if err := writeCanonical(&buf, v); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

func writeCanonical(buf *bytes.Buffer, v any) error {
	switch val := v.(type) {
	case nil:
		buf.WriteString("null")
		return nil
	case bool:
		if val {
			buf.WriteString("true")
		} else {
			buf.WriteString("false")
		}
		return nil
	case string:
		writeJCSString(buf, val)
		return nil
	case json.Number:
		s, err := formatJSONNumber(string(val))
		if err != nil {
			return err
		}
		buf.WriteString(s)
		return nil
	case float64:
		s, err := formatFloat64JCS(val)
		if err != nil {
			return err
		}
		buf.WriteString(s)
		return nil
	case float32:
		s, err := formatFloat64JCS(float64(val))
		if err != nil {
			return err
		}
		buf.WriteString(s)
		return nil
	case int:
		buf.WriteString(strconv.Itoa(val))
		return nil
	case int64:
		buf.WriteString(strconv.FormatInt(val, 10))
		return nil
	case uint64:
		buf.WriteString(strconv.FormatUint(val, 10))
		return nil
	case []any:
		buf.WriteByte('[')
		for i, item := range val {
			if i > 0 {
				buf.WriteByte(',')
			}
			if err := writeCanonical(buf, item); err != nil {
				return err
			}
		}
		buf.WriteByte(']')
		return nil
	case map[string]any:
		keys := make([]string, 0, len(val))
		for k := range val {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		buf.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				buf.WriteByte(',')
			}
			writeJCSString(buf, k)
			buf.WriteByte(':')
			if err := writeCanonical(buf, val[k]); err != nil {
				return err
			}
		}
		buf.WriteByte('}')
		return nil
	default:
		// Marshal structured Go types via json.Marshal -> DecodeJSONStrict fallback.
		encoded, err := json.Marshal(val)
		if err != nil {
			return err
		}
		decoded, err := DecodeJSONStrict(encoded)
		if err != nil {
			return err
		}
		return writeCanonical(buf, decoded)
	}
}

func writeJCSString(buf *bytes.Buffer, s string) {
	buf.WriteByte('"')
	for i := 0; i < len(s); {
		b := s[i]
		if b < utf8.RuneSelf {
			switch b {
			case '"':
				buf.WriteString(`\"`)
			case '\\':
				buf.WriteString(`\\`)
			case '\b':
				buf.WriteString(`\b`)
			case '\t':
				buf.WriteString(`\t`)
			case '\n':
				buf.WriteString(`\n`)
			case '\f':
				buf.WriteString(`\f`)
			case '\r':
				buf.WriteString(`\r`)
			default:
				if b < 0x20 {
					buf.WriteString(`\u00`)
					const hexDigits = "0123456789abcdef"
					buf.WriteByte(hexDigits[b>>4])
					buf.WriteByte(hexDigits[b&0x0f])
				} else {
					// Emit raw ASCII byte (including '<', '>', '&' without HTML escaping!).
					buf.WriteByte(b)
				}
			}
			i++
			continue
		}
		r, width := utf8.DecodeRuneInString(s[i:])
		buf.WriteRune(r)
		i += width
	}
	buf.WriteByte('"')
}

func formatJSONNumber(tok string) (string, error) {
	trimmed := strings.TrimSpace(tok)
	if trimmed == "" {
		return "", errors.New("empty JSON number")
	}
	// Preserve exact integer tokens (including >53-bit integers) when there is no
	// fractional dot or exponent.
	if !strings.ContainsAny(trimmed, ".eE") {
		if trimmed == "-0" {
			return "0", nil
		}
		if _, err := strconv.ParseInt(trimmed, 10, 64); err == nil {
			return trimmed, nil
		}
	}
	f, err := strconv.ParseFloat(trimmed, 64)
	if err != nil {
		return "", fmt.Errorf("invalid JSON number %q: %w", tok, err)
	}
	return formatFloat64JCS(f)
}

func formatFloat64JCS(f float64) (string, error) {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return "", fmt.Errorf("non-finite float %v cannot be serialized in JCS", f)
	}
	if f == 0 {
		return "0", nil
	}
	abs := math.Abs(f)
	if math.Trunc(f) == f && abs < 1e21 {
		return strconv.FormatFloat(f, 'f', 0, 64), nil
	}
	if abs >= 1e-6 && abs < 1e21 {
		return strconv.FormatFloat(f, 'f', -1, 64), nil
	}
	// RFC 8785 §3.2.2.3 / ECMAScript scientific notation without leading zero on exponent.
	raw := strconv.FormatFloat(f, 'e', -1, 64)
	eIdx := strings.IndexByte(raw, 'e')
	if eIdx < 0 {
		return raw, nil
	}
	mantissa := raw[:eIdx+2] // includes 'e+' or 'e-'
	expDigits := strings.TrimLeft(raw[eIdx+2:], "0")
	if expDigits == "" {
		expDigits = "0"
	}
	return mantissa + expDigits, nil
}

// ComputeLeafHashFromCanonical computes SHA256(0x00 || canonicalJSON) as lowercase 64-hex.
func ComputeLeafHashFromCanonical(canonicalJSON []byte) string {
	h := sha256.New()
	h.Write([]byte{0x00})
	h.Write(canonicalJSON)
	return hex.EncodeToString(h.Sum(nil))
}

// ComputeLeafHash canonicalizes {kind, id?, data} via JCS and returns its RFC 9162 leaf hash.
func ComputeLeafHash(kind string, id any, hasID bool, data any) (string, error) {
	obj := make(map[string]any, 3)
	obj["kind"] = kind
	obj["data"] = data
	if hasID {
		obj["id"] = id
	}
	canonical, err := CanonicalizeJSON(obj)
	if err != nil {
		return "", err
	}
	return ComputeLeafHashFromCanonical(canonical), nil
}

// ComputeMerkleRoot computes the RFC 9162 §2.1.1 binary SHA-256 Merkle Tree Head
// over 64-character hex leaf hashes using the largest-power-of-two split rule
// (never duplicating odd leaves):
//   - n == 0: SHA256("")
//   - n == 1: leaves[0]
//   - n >= 2: SHA256(0x01 || MTH(leaves[0:k]) || MTH(leaves[k:n])), k = max 2^m < n
func ComputeMerkleRoot(leafHashesHex []string) (string, error) {
	if len(leafHashesHex) == 0 {
		empty := sha256.Sum256(nil)
		return hex.EncodeToString(empty[:]), nil
	}

	nodes := make([][32]byte, len(leafHashesHex))
	for i, h := range leafHashesHex {
		parsed, err := parseDigest32(h)
		if err != nil {
			return "", fmt.Errorf("leaf %d: %w", i, err)
		}
		nodes[i] = parsed
	}

	root := mthBytes(nodes)
	return hex.EncodeToString(root[:]), nil
}

func mthBytes(nodes [][32]byte) [32]byte {
	n := len(nodes)
	if n == 0 {
		return sha256.Sum256(nil)
	}
	if n == 1 {
		return nodes[0]
	}
	k := largestPow2LessThan(n)
	left := mthBytes(nodes[:k])
	right := mthBytes(nodes[k:])

	var buf [65]byte
	buf[0] = 0x01
	copy(buf[1:33], left[:])
	copy(buf[33:65], right[:])
	return sha256.Sum256(buf[:])
}

func largestPow2LessThan(n int) int {
	return 1 << (bits.Len(uint(n-1)) - 1)
}

// BuildInclusionProof generates an RFC 9162 §2.1.3 O(log N) Merkle inclusion proof path.
func BuildInclusionProof(leafHashesHex []string, leafIndex int) ([]ProofStep, error) {
	n := len(leafHashesHex)
	if n == 0 || leafIndex < 0 || leafIndex >= n {
		return nil, fmt.Errorf("leaf index %d out of range for %d leaves", leafIndex, n)
	}
	nodes := make([][32]byte, n)
	for i, h := range leafHashesHex {
		parsed, err := parseDigest32(h)
		if err != nil {
			return nil, fmt.Errorf("leaf %d: %w", i, err)
		}
		nodes[i] = parsed
	}
	return buildInclusionPath(nodes, leafIndex), nil
}

func buildInclusionPath(nodes [][32]byte, idx int) []ProofStep {
	m := len(nodes)
	if m <= 1 {
		return nil
	}
	k := largestPow2LessThan(m)
	if idx < k {
		sub := buildInclusionPath(nodes[:k], idx)
		sib := mthBytes(nodes[k:])
		return append(sub, ProofStep{Side: "right", Hash: hex.EncodeToString(sib[:])})
	}
	sub := buildInclusionPath(nodes[k:], idx-k)
	sib := mthBytes(nodes[:k])
	return append(sub, ProofStep{Side: "left", Hash: hex.EncodeToString(sib[:])})
}

// VerifyInclusionProof verifies an RFC 9162 Merkle inclusion proof against expectedRootHex.
func VerifyInclusionProof(leafHashHex string, proof []ProofStep, expectedRootHex string) (bool, error) {
	cur, err := parseDigest32(leafHashHex)
	if err != nil {
		return false, err
	}
	expected, err := parseDigest32(expectedRootHex)
	if err != nil {
		return false, err
	}

	var buf [65]byte
	buf[0] = 0x01
	for i, step := range proof {
		sib, err := parseDigest32(step.Hash)
		if err != nil {
			return false, fmt.Errorf("proof step %d: %w", i, err)
		}
		switch step.Side {
		case "left":
			copy(buf[1:33], sib[:])
			copy(buf[33:65], cur[:])
		case "right":
			copy(buf[1:33], cur[:])
			copy(buf[33:65], sib[:])
		default:
			return false, fmt.Errorf("proof step %d: invalid side %q", i, step.Side)
		}
		cur = sha256.Sum256(buf[:])
	}
	return cur == expected, nil
}

// ComputeKeyID returns the canonical 16-hex-character key_id from a 32-byte raw Ed25519 public key.
func ComputeKeyID(rawPubKey []byte) string {
	digest := sha256.Sum256(rawPubKey)
	return hex.EncodeToString(digest[:])[:16]
}

// DecodeBase64URL decodes unpadded or padded base64url (or standard base64) strings.
func DecodeBase64URL(s string) ([]byte, error) {
	trimmed := strings.TrimSpace(s)
	if trimmed == "" {
		return nil, errors.New("empty base64url value")
	}
	normalized := strings.NewReplacer("+", "-", "/", "_").Replace(trimmed)
	normalized = strings.TrimRight(normalized, "=")
	return base64.RawURLEncoding.DecodeString(normalized)
}

func normalizeB64URL(s string) string {
	trimmed := strings.TrimSpace(s)
	normalized := strings.NewReplacer("+", "-", "/", "_").Replace(trimmed)
	return strings.TrimRight(normalized, "=")
}

func parseDigest32(hexStr string) ([32]byte, error) {
	var out [32]byte
	clean := strings.ToLower(strings.TrimSpace(hexStr))
	if len(clean) != 64 {
		return out, fmt.Errorf("expected 64-char SHA-256 hex digest, got %d chars", len(clean))
	}
	raw, err := hex.DecodeString(clean)
	if err != nil || len(raw) != 32 {
		return out, fmt.Errorf("invalid hexadecimal SHA-256 digest %q", hexStr)
	}
	copy(out[:], raw)
	return out, nil
}

// LoadJWKS loads an IssuerJWKS document either from a local file path or an
// http:// / https:// URL (using an SSRF-protected HTTP client when httpClient is nil).
func LoadJWKS(ctx context.Context, pathOrURL string, httpClient *http.Client) (*IssuerJWKS, error) {
	target := strings.TrimSpace(pathOrURL)
	if target == "" {
		return nil, errors.New("empty JWKS path or URL")
	}

	var raw []byte
	if strings.HasPrefix(target, "http://") || strings.HasPrefix(target, "https://") {
		client := httpClient
		if client == nil {
			client = ssrf.NewHTTPClient(8 * time.Second)
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
		if err != nil {
			return nil, fmt.Errorf("build JWKS request: %w", err)
		}
		req.Header.Set("Accept", "application/json")
		req.Header.Set("User-Agent", "UltraNews-WireCtl/1.0")
		resp, err := client.Do(req)
		if err != nil {
			return nil, fmt.Errorf("fetch JWKS %q: %w", target, err)
		}
		defer func() { _ = resp.Body.Close() }()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("fetch JWKS %q: HTTP %d", target, resp.StatusCode)
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, MaxJWKSBytes+1))
		if err != nil {
			return nil, fmt.Errorf("read JWKS body: %w", err)
		}
		if len(data) > MaxJWKSBytes {
			return nil, fmt.Errorf("JWKS response exceeds %d-byte limit", MaxJWKSBytes)
		}
		raw = data
	} else {
		data, err := os.ReadFile(target)
		if err != nil {
			return nil, fmt.Errorf("read JWKS file %q: %w", target, err)
		}
		raw = data
	}

	return ParseJWKS(raw)
}

// ParseJWKS parses either a full JWKS {"keys":[...]} or a single OKP JWK object.
func ParseJWKS(raw []byte) (*IssuerJWKS, error) {
	var jwks IssuerJWKS
	if err := json.Unmarshal(raw, &jwks); err != nil {
		return nil, fmt.Errorf("invalid JWKS JSON: %w", err)
	}
	if len(jwks.Keys) > 0 {
		return &jwks, nil
	}
	// Graceful support for single-key JWK responses (e.g. /api/v1/receipts/public-key).
	var single IssuerJWK
	if err := json.Unmarshal(raw, &single); err == nil && single.Kty != "" && single.X != "" {
		return &IssuerJWKS{Keys: []IssuerJWK{single}}, nil
	}
	return &jwks, nil
}

// VerifyReceiptFile reads a receipt JSON file from disk and verifies it offline.
func VerifyReceiptFile(path string, jwks *IssuerJWKS) (*VerificationResult, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read receipt %q: %w", path, err)
	}
	return VerifyReceiptBytes(raw, jwks), nil
}

// VerifyReceiptBytes performs complete stateless offline verification of an
// ultranews-receipt-v1 JSON bundle:
//  1. Validates schema_version ("ultranews-receipt-v1") and signature_algorithm ("Ed25519").
//  2. Re-canonicalizes and SHA-256 hashes every leaf: SHA256(0x00 || UTF8(JCS({kind, id?, data}))).
//  3. Recomputes the RFC 9162 §2.1.1 Merkle root and checks top-level + payload commitments.
//  4. Recomputes canonical payload proof_hash = SHA256(UTF8(JCS(payload))).
//  5. Resolves the Ed25519 public key (strictly pinned to JWKS when provided), verifies
//     key_id == SHA256(raw_32B_pub)[:16], and verifies Ed25519 over UTF8(JCS(payload)).
func VerifyReceiptBytes(raw []byte, jwks *IssuerJWKS) *VerificationResult {
	res := &VerificationResult{
		KeySource: "none",
	}

	decoded, err := DecodeJSONStrict(raw)
	if err != nil {
		res.Errors = append(res.Errors, fmt.Sprintf("invalid receipt JSON: %v", err))
		return res
	}
	rootMap, ok := decoded.(map[string]any)
	if !ok {
		res.Errors = append(res.Errors, "receipt top-level value must be a JSON object")
		return res
	}

	res.ReceiptID = asString(rootMap["receipt_id"])
	res.KeyID = strings.ToLower(strings.TrimSpace(asString(rootMap["key_id"])))

	schemaVer := strings.TrimSpace(asString(rootMap["schema_version"]))
	sigAlg := strings.TrimSpace(asString(rootMap["signature_algorithm"]))
	schemaOK := schemaVer == ReceiptSchemaVersion
	if !schemaOK {
		res.Errors = append(res.Errors, fmt.Sprintf("unsupported schema_version %q (expected %q)", schemaVer, ReceiptSchemaVersion))
	}
	algOK := sigAlg == "Ed25519" || strings.EqualFold(sigAlg, "eddsa")
	if !algOK {
		res.Errors = append(res.Errors, fmt.Sprintf("unsupported signature_algorithm %q (expected \"Ed25519\")", sigAlg))
	}

	payloadRaw, hasPayload := rootMap["payload"]
	payloadMap, payloadIsObj := payloadRaw.(map[string]any)
	if !hasPayload || !payloadIsObj {
		res.Errors = append(res.Errors, "receipt is missing a valid payload JSON object")
		return res
	}

	if slug := asString(payloadMap["story_slug"]); slug != "" {
		res.StorySlug = slug
	} else {
		res.StorySlug = asString(rootMap["story_slug"])
	}
	if pSchema := strings.TrimSpace(asString(payloadMap["schema_version"])); pSchema != "" && pSchema != ReceiptSchemaVersion {
		schemaOK = false
		res.Errors = append(res.Errors, fmt.Sprintf("payload schema_version %q does not match %q", pSchema, ReceiptSchemaVersion))
	}
	res.SchemaValid = schemaOK && algOK

	// Step 2: Recompute every RFC 9162 leaf hash from {kind, id?, data}.
	var rawLeaves []any
	if leavesVal, exists := rootMap["leaves"]; exists && leavesVal != nil {
		slice, ok := leavesVal.([]any)
		if !ok {
			res.Errors = append(res.Errors, "receipt leaves field must be a JSON array")
			return res
		}
		rawLeaves = slice
	}

	recomputedHashes := make([]string, 0, len(rawLeaves))
	allLeavesOK := true
	for idx, item := range rawLeaves {
		leafObj, ok := item.(map[string]any)
		if !ok {
			allLeavesOK = false
			res.Errors = append(res.Errors, fmt.Sprintf("leaf #%d is not a JSON object", idx))
			continue
		}
		kindVal := asString(leafObj["kind"])
		idVal, hasID := leafObj["id"]
		dataVal := leafObj["data"]

		computedLeafHash, err := ComputeLeafHash(kindVal, idVal, hasID, dataVal)
		if err != nil {
			allLeavesOK = false
			res.Errors = append(res.Errors, fmt.Sprintf("leaf #%d canonicalization failed: %v", idx, err))
			continue
		}
		recomputedHashes = append(recomputedHashes, computedLeafHash)
		res.LeavesChecked++

		declaredLeafHash := strings.ToLower(strings.TrimSpace(asString(leafObj["leaf_hash"])))
		if declaredLeafHash == "" || declaredLeafHash != computedLeafHash {
			allLeavesOK = false
			res.Errors = append(res.Errors, fmt.Sprintf("leaf #%d (%s:%v) hash mismatch: computed %s != declared %s",
				idx, kindVal, idVal, computedLeafHash, declaredLeafHash))
		}
	}
	res.LeavesValid = allLeavesOK

	// Step 3: Recompute RFC 9162 Merkle root & verify top-level and payload binding.
	merkleRoot, err := ComputeMerkleRoot(recomputedHashes)
	if err != nil {
		res.Errors = append(res.Errors, fmt.Sprintf("Merkle root computation failed: %v", err))
	} else {
		res.ComputedMerkleRoot = merkleRoot
		declaredRoot := strings.ToLower(strings.TrimSpace(asString(rootMap["merkle_root"])))
		topRootOK := declaredRoot != "" && declaredRoot == merkleRoot
		if !topRootOK {
			res.Errors = append(res.Errors, fmt.Sprintf("top-level merkle_root mismatch: computed %s != declared %s", merkleRoot, declaredRoot))
		}

		payloadRootOK := true
		if pRootVal, exists := payloadMap["merkle_root"]; exists && pRootVal != nil {
			pRoot := strings.ToLower(strings.TrimSpace(asString(pRootVal)))
			if pRoot != merkleRoot {
				payloadRootOK = false
				res.Errors = append(res.Errors, fmt.Sprintf("payload.merkle_root (%s) does not match recomputed Merkle root (%s)", pRoot, merkleRoot))
			}
		}

		leafCountOK := true
		if pCountVal, exists := payloadMap["leaf_count"]; exists && pCountVal != nil {
			pCount, countOK := asInt(pCountVal)
			if !countOK || pCount != len(rawLeaves) {
				leafCountOK = false
				res.Errors = append(res.Errors, fmt.Sprintf("payload.leaf_count (%v) does not match leaves length (%d)", pCountVal, len(rawLeaves)))
			}
		}

		res.MerkleValid = allLeavesOK && topRootOK && payloadRootOK && leafCountOK
	}

	// Step 4: Recompute canonical payload proof_hash = SHA256(UTF8(JCS(payload))).
	canonicalPayload, err := CanonicalizeJSON(payloadMap)
	if err != nil {
		res.Errors = append(res.Errors, fmt.Sprintf("payload JCS canonicalization failed: %v", err))
		return res
	}
	proofDigest := sha256.Sum256(canonicalPayload)
	computedProofHash := hex.EncodeToString(proofDigest[:])
	res.ComputedProofHash = computedProofHash

	declaredProofHash := strings.ToLower(strings.TrimSpace(asString(rootMap["proof_hash"])))
	if declaredProofHash != "" && declaredProofHash == computedProofHash {
		res.ProofHashValid = true
	} else {
		res.Errors = append(res.Errors, fmt.Sprintf("proof_hash mismatch: computed %s != declared %s", computedProofHash, declaredProofHash))
	}

	// Step 5: Resolve Ed25519 public key (strictly pinned to JWKS when provided),
	// verify key_id == SHA256(raw_pub)[:16], and verify Ed25519 signature over canonicalPayload.
	embeddedPub := strings.TrimSpace(asString(rootMap["public_key"]))
	var resolvedPubB64 string

	if jwks != nil {
		if res.KeyID == "" {
			res.Errors = append(res.Errors, "receipt is missing key_id required for JWKS lookup")
		} else if matched := findJWK(jwks, res.KeyID); matched == nil {
			res.Errors = append(res.Errors, fmt.Sprintf("issuer JWKS contains no OKP/Ed25519 key for kid %q", res.KeyID))
		} else if embeddedPub != "" && normalizeB64URL(embeddedPub) != normalizeB64URL(matched.X) {
			res.Errors = append(res.Errors, fmt.Sprintf("receipt embedded public_key conflicts with issuer JWKS key for kid %q", res.KeyID))
		} else {
			resolvedPubB64 = matched.X
			res.KeySource = "jwks"
		}
	} else if embeddedPub != "" {
		resolvedPubB64 = embeddedPub
		res.KeySource = "embedded"
	} else {
		res.Errors = append(res.Errors, "no issuer JWKS provided and receipt carries no embedded public_key")
	}

	if resolvedPubB64 != "" {
		pubBytes, err := DecodeBase64URL(resolvedPubB64)
		if err != nil || len(pubBytes) != ed25519.PublicKeySize {
			res.Errors = append(res.Errors, fmt.Sprintf("invalid Ed25519 public key (expected %d raw bytes)", ed25519.PublicKeySize))
		} else {
			derivedKid := ComputeKeyID(pubBytes)
			if res.KeyID == "" {
				res.Errors = append(res.Errors, "receipt is missing key_id")
			} else if derivedKid != res.KeyID {
				res.Errors = append(res.Errors, fmt.Sprintf("key_id mismatch: public key hashes to %q, receipt declares %q", derivedKid, res.KeyID))
			} else {
				res.KeyIDValid = true
			}

			sigB64 := strings.TrimSpace(asString(rootMap["signature"]))
			sigBytes, sigErr := DecodeBase64URL(sigB64)
			if sigErr != nil || len(sigBytes) != ed25519.SignatureSize {
				res.Errors = append(res.Errors, fmt.Sprintf("invalid Ed25519 signature encoding (expected %d raw bytes)", ed25519.SignatureSize))
			} else if ed25519.Verify(ed25519.PublicKey(pubBytes), canonicalPayload, sigBytes) {
				res.SignatureValid = true
			} else {
				res.Errors = append(res.Errors, "Ed25519 signature verification failed over canonical payload bytes")
			}
		}
	}

	res.Valid = res.SchemaValid && res.LeavesValid && res.MerkleValid && res.ProofHashValid && res.KeyIDValid && res.SignatureValid
	return res
}

func findJWK(jwks *IssuerJWKS, kid string) *IssuerJWK {
	target := strings.ToLower(strings.TrimSpace(kid))
	for i := range jwks.Keys {
		k := &jwks.Keys[i]
		if strings.ToLower(strings.TrimSpace(k.Kid)) == target &&
			k.Kty == "OKP" &&
			k.Crv == "Ed25519" &&
			strings.TrimSpace(k.X) != "" {
			return k
		}
	}
	return nil
}

func asString(v any) string {
	switch s := v.(type) {
	case string:
		return s
	default:
		return ""
	}
}

func asInt(v any) (int, bool) {
	switch n := v.(type) {
	case json.Number:
		if i, err := n.Int64(); err == nil {
			return int(i), true
		}
		if f, err := n.Float64(); err == nil && math.Trunc(f) == f {
			return int(f), true
		}
		return 0, false
	case float64:
		if math.Trunc(n) == n {
			return int(n), true
		}
		return 0, false
	case int:
		return n, true
	case int64:
		return int(n), true
	default:
		return 0, false
	}
}
