/**
 * ULTRA-NEWS V7 — Zero-Dependency Browser WebCrypto Offline Receipt Verifier
 *
 * Verifies cryptographic VerificationReceipt bundles directly inside the user's
 * browser (or Node.js 20+ runtime) using standard `globalThis.crypto.subtle`,
 * with exact byte-for-byte parity against `backend/core/services/crypto_receipt.py`:
 *
 *   1. RFC 8785 (JCS) deterministic UTF-8 key-sorted JSON serialization.
 *   2. RFC 9162 domain-separated SHA-256 Merkle tree:
 *        - Leaf digest:     SHA-256(0x00 || UTF8(JCS({ kind, id, data })))
 *        - Internal digest: SHA-256(0x01 || left_32B || right_32B)
 *        - Empty tree:      SHA-256("")
 *        - Odd-count split: largest power of two k < n (never duplicates last leaf)
 *   3. Canonical payload proof hash:
 *        - proof_hash = SHA-256(UTF8(JCS(receipt.payload)))
 *   4. RFC 8037 OKP Ed25519 signature over UTF8(JCS(receipt.payload)), pinned
 *      to issuer JWKS (`/.well-known/ultranews-issuer.json`) when supplied,
 *      with graceful fallback when a runtime lacks WebCrypto Ed25519 support.
 */

import type { IssuerJwk, IssuerJwks, VerificationReceipt } from './types';

export interface Ed25519VerificationResult {
  supported: boolean;
  valid: boolean | null;
}

export type SignatureVerificationStatus =
  | 'verified'
  | 'invalid'
  | 'unsupported'
  | 'no_key';

export interface LocalReceiptVerification {
  /**
   * True when every leaf hash, the RFC 9162 Merkle root, and the canonical
   * payload `proof_hash` all match AND the Ed25519 signature either verified
   * cleanly (`signatureStatus === 'verified'`) or could not be executed solely
   * because the host runtime lacks WebCrypto Ed25519 (`'unsupported'`).
   *
   * Always false on any hash mismatch, invalid signature, key-ID mismatch,
   * or missing/untrusted issuer key (`'no_key'`).
   */
  ok: boolean;
  leavesChecked: number;
  merkleMatch: boolean;
  proofHashMatch: boolean;
  signatureStatus: SignatureVerificationStatus;
  details: string[];
}

const textEncoder = new TextEncoder();
const HEX_64_RE = /^[0-9a-f]{64}$/i;

// ==========================================================================
// Internal Encoding & SubtleCrypto Helpers
// ==========================================================================

function getSubtleCrypto(): SubtleCrypto | null {
  const subtle = globalThis.crypto?.subtle;
  return subtle && typeof subtle.digest === 'function' ? subtle : null;
}

/**
 * Copy a Uint8Array view into an exact-length standalone ArrayBuffer so
 * WebCrypto calls are immune to `byteOffset` slices and `SharedArrayBuffer`
 * typing edge cases under TypeScript 5+.
 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.trim().toLowerCase();
  if (normalized.length === 0 || normalized.length % 2 !== 0 || !/^[0-9a-f]+$/.test(normalized)) {
    throw new Error(`Invalid hexadecimal digest: "${hex.slice(0, 24)}"`);
  }
  const out = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < out.byteLength; i += 1) {
    out[i] = parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64UrlToBytes(input: string): Uint8Array | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Accept standard base64url (unpadded or padded) and standard base64.
  const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLen);

  try {
    if (typeof globalThis.atob === 'function') {
      const binary = globalThis.atob(padded);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    }
    // Node.js fallback if global atob is absent.
    const BufferCtor = (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer;
    if (BufferCtor) {
      return new Uint8Array(BufferCtor.from(padded, 'base64'));
    }
    return null;
  } catch {
    return null;
  }
}

async function sha256Bytes(bytes: Uint8Array): Promise<Uint8Array> {
  const subtle = getSubtleCrypto();
  if (!subtle) {
    throw new Error('WebCrypto subtle API is unavailable in this runtime context.');
  }
  const digest = await subtle.digest('SHA-256', toArrayBuffer(bytes));
  return new Uint8Array(digest);
}

function isUnsupportedAlgorithmError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; message?: string };
  if (err.name === 'NotSupportedError') return true;
  if (err.name === 'DataError' || err.name === 'InvalidAccessError') return false;
  const msg = (err.message || '').toLowerCase();
  return (
    msg.includes('not supported') ||
    msg.includes('unrecognized algorithm') ||
    msg.includes('unknown algorithm') ||
    msg.includes('unsupported algorithm') ||
    msg.includes('algorithm: unrecognized name')
  );
}

function largestPowerOfTwoLessThan(n: number): number {
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

// ==========================================================================
// Public Cryptographic Primitives
// ==========================================================================

/**
 * RFC 8785 (JCS) deterministic JSON canonicalization:
 * - Object keys sorted strictly by UTF-16 code unit order (never locale-dependent).
 * - Compact separators (no whitespace).
 * - UTF-8 characters preserved unescaped (matching Python `ensure_ascii=False`).
 * - Finite numbers formatted via ECMAScript `JSON.stringify` (`-0 -> 0`, `1.0 -> 1`).
 * - Keys with `undefined`, `function`, or `symbol` values are omitted in objects
 *   and serialized as `null` in arrays, matching JSON semantics.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`Cannot canonicalize non-finite number: ${String(value)}`);
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }

  if (typeof value === 'string') {
    return JSON.stringify(value);
  }

  if (typeof value === 'bigint') {
    return value.toString(10);
  }

  if (Array.isArray(value)) {
    const items = value.map((item) => {
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
        return 'null';
      }
      return canonicalizeJson(item);
    });
    return `[${items.join(',')}]`;
  }

  if (typeof value === 'object') {
    const maybeSerializable = value as { toJSON?: () => unknown };
    if (typeof maybeSerializable.toJSON === 'function') {
      return canonicalizeJson(maybeSerializable.toJSON());
    }

    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => {
        const entry = record[key];
        return (
          entry !== undefined &&
          typeof entry !== 'function' &&
          typeof entry !== 'symbol'
        );
      })
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    const entries = keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }

  return 'null';
}

/**
 * Compute lowercase 64-char hex SHA-256 digest of raw bytes using WebCrypto.
 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return bytesToHex(await sha256Bytes(bytes));
}

/**
 * Compute an RFC 9162 domain-separated Merkle leaf hash:
 *   SHA-256(0x00 || UTF8(canonicalJson))
 */
export async function computeLeafHash(canonicalJson: string): Promise<string> {
  const payloadBytes = textEncoder.encode(canonicalJson);
  const prefixed = new Uint8Array(1 + payloadBytes.byteLength);
  prefixed[0] = 0x00;
  prefixed.set(payloadBytes, 1);
  return sha256Hex(prefixed);
}

async function computeSubtreeRoot(
  leaves: Uint8Array[],
  start: number,
  end: number
): Promise<Uint8Array> {
  const count = end - start;
  if (count === 1) {
    return leaves[start];
  }
  const split = largestPowerOfTwoLessThan(count);
  const [left, right] = await Promise.all([
    computeSubtreeRoot(leaves, start, start + split),
    computeSubtreeRoot(leaves, start + split, end),
  ]);
  const combined = new Uint8Array(1 + left.byteLength + right.byteLength);
  combined[0] = 0x01;
  combined.set(left, 1);
  combined.set(right, 1 + left.byteLength);
  return sha256Bytes(combined);
}

/**
 * Compute an RFC 9162 §2.1.1 binary SHA-256 Merkle tree root over hex leaf digests:
 *   - 0 leaves: SHA-256(empty bytes)
 *   - 1 leaf:   leaves[0] (lowercase hex)
 *   - n >= 2:   SHA-256(0x01 || MTH(D[0:k]) || MTH(D[k:n])) where k = max 2^m < n
 */
export async function computeMerkleRoot(leafHashesHex: string[]): Promise<string> {
  if (leafHashesHex.length === 0) {
    return sha256Hex(new Uint8Array(0));
  }

  const leafBytes = leafHashesHex.map((hex) => {
    const trimmed = hex.trim().toLowerCase();
    if (!HEX_64_RE.test(trimmed)) {
      throw new Error(`Invalid 32-byte SHA-256 leaf hash: "${hex.slice(0, 24)}"`);
    }
    return hexToBytes(trimmed);
  });

  if (leafBytes.length === 1) {
    return bytesToHex(leafBytes[0]);
  }

  const rootBytes = await computeSubtreeRoot(leafBytes, 0, leafBytes.length);
  return bytesToHex(rootBytes);
}

/**
 * Verify a raw Ed25519 signature over `messageBytes` using browser WebCrypto.
 *
 * Gracefully reports `{ supported: false, valid: null }` on older runtimes
 * that do not yet implement WebCrypto Ed25519 without throwing.
 */
export async function verifyEd25519Signature(
  messageBytes: Uint8Array,
  signatureB64Url: string,
  publicKeyB64Url: string
): Promise<Ed25519VerificationResult> {
  const subtle = getSubtleCrypto();
  if (!subtle || typeof subtle.importKey !== 'function' || typeof subtle.verify !== 'function') {
    return { supported: false, valid: null };
  }

  const pubBytes = base64UrlToBytes(publicKeyB64Url);
  const sigBytes = base64UrlToBytes(signatureB64Url);
  if (!pubBytes || pubBytes.byteLength !== 32) {
    return { supported: true, valid: false };
  }

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await subtle.importKey(
      'raw',
      toArrayBuffer(pubBytes),
      { name: 'Ed25519' },
      false,
      ['verify']
    );
  } catch (rawErr) {
    if (!isUnsupportedAlgorithmError(rawErr)) {
      return { supported: true, valid: false };
    }
    // Fallback attempt via JWK import for engines preferring OKP JWK format.
    try {
      const xNormalized = publicKeyB64Url
        .trim()
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      cryptoKey = await subtle.importKey(
        'jwk',
        { kty: 'OKP', crv: 'Ed25519', x: xNormalized, ext: true },
        { name: 'Ed25519' },
        false,
        ['verify']
      );
    } catch (jwkErr) {
      if (isUnsupportedAlgorithmError(jwkErr)) {
        return { supported: false, valid: null };
      }
      return { supported: true, valid: false };
    }
  }

  if (!sigBytes || sigBytes.byteLength !== 64) {
    return { supported: true, valid: false };
  }

  try {
    const valid = await subtle.verify(
      { name: 'Ed25519' },
      cryptoKey,
      toArrayBuffer(sigBytes),
      toArrayBuffer(messageBytes)
    );
    return { supported: true, valid: Boolean(valid) };
  } catch (verifyErr) {
    if (isUnsupportedAlgorithmError(verifyErr)) {
      return { supported: false, valid: null };
    }
    return { supported: true, valid: false };
  }
}

// ==========================================================================
// Full Offline Verification Receipt Auditor
// ==========================================================================

function findIssuerKey(jwks: IssuerJwks, keyId: string): IssuerJwk | null {
  if (!Array.isArray(jwks.keys)) return null;
  const target = keyId.trim().toLowerCase();
  return (
    jwks.keys.find(
      (k) =>
        typeof k.kid === 'string' &&
        k.kid.trim().toLowerCase() === target &&
        k.kty === 'OKP' &&
        k.crv === 'Ed25519' &&
        typeof k.x === 'string' &&
        k.x.trim().length > 0
    ) ?? null
  );
}

function normalizeB64Url(value: string): string {
  return value.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Perform complete offline verification of a `VerificationReceipt` in-browser:
 *   1. Re-canonicalizes and SHA-256 hashes every leaf (`0x00 || JCS({ kind, id, data })`).
 *   2. Recomputes the RFC 9162 Merkle root and checks both top-level and payload binding.
 *   3. Recomputes `proof_hash = SHA-256(UTF8(JCS(payload)))`.
 *   4. Verifies `key_id` binding (`SHA-256(raw_pub_key)[:16]`) and Ed25519 signature.
 *
 * When `jwks` is supplied (from `/.well-known/ultranews-issuer.json`), key lookup
 * is strictly pinned to the issuer keyset — an unknown self-embedded `public_key`
 * is rejected as `'no_key'` rather than blindly trusted.
 */
export async function verifyReceiptLocally(
  receipt: VerificationReceipt,
  jwks?: IssuerJwks | null
): Promise<LocalReceiptVerification> {
  const details: string[] = [];

  if (!receipt || typeof receipt !== 'object' || !receipt.payload || typeof receipt.payload !== 'object') {
    return {
      ok: false,
      leavesChecked: 0,
      merkleMatch: false,
      proofHashMatch: false,
      signatureStatus: 'invalid',
      details: ['Receipt is missing a valid payload object.'],
    };
  }

  if (!getSubtleCrypto()) {
    return {
      ok: false,
      leavesChecked: 0,
      merkleMatch: false,
      proofHashMatch: false,
      signatureStatus: 'unsupported',
      details: ['WebCrypto (crypto.subtle) is unavailable in this browser context (requires HTTPS or localhost).'],
    };
  }

  // 1. Recompute every RFC 9162 leaf hash from { kind, id, data }.
  const leaves = Array.isArray(receipt.leaves) ? receipt.leaves : [];
  const recomputedLeafHashes: string[] = [];
  let allLeavesMatch = true;
  let leavesChecked = 0;

  for (let i = 0; i < leaves.length; i += 1) {
    const leaf = leaves[i];
    if (!leaf || typeof leaf !== 'object') {
      allLeavesMatch = false;
      details.push(`Leaf #${i} is malformed.`);
      continue;
    }

    const leafBody: Record<string, unknown> = {
      kind: leaf.kind,
      data: leaf.data,
    };
    if (leaf.id !== undefined) {
      leafBody.id = leaf.id;
    }

    let computed: string;
    try {
      computed = await computeLeafHash(canonicalizeJson(leafBody));
    } catch (err) {
      allLeavesMatch = false;
      details.push(
        `Leaf #${i} (${String(leaf.kind || 'unknown')}) failed canonicalization: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      continue;
    }

    recomputedLeafHashes.push(computed);
    leavesChecked += 1;

    const declared = (leaf.leaf_hash || '').trim().toLowerCase();
    if (!declared || declared !== computed) {
      allLeavesMatch = false;
      details.push(
        `Leaf #${i} (${String(leaf.kind)}:${String(leaf.id ?? '')}) hash mismatch.`
      );
    }
  }

  // 2. Recompute RFC 9162 Merkle root and check top-level + payload commitment.
  let merkleMatch = false;
  try {
    const recomputedRoot = await computeMerkleRoot(recomputedLeafHashes);
    const declaredRoot = (receipt.merkle_root || '').trim().toLowerCase();
    const payloadRoot =
      typeof receipt.payload.merkle_root === 'string'
        ? receipt.payload.merkle_root.trim().toLowerCase()
        : null;
    const payloadLeafCount =
      typeof receipt.payload.leaf_count === 'number'
        ? receipt.payload.leaf_count
        : null;

    const topRootOk = Boolean(declaredRoot) && recomputedRoot === declaredRoot;
    const payloadRootOk = payloadRoot === null || recomputedRoot === payloadRoot;
    const leafCountOk = payloadLeafCount === null || payloadLeafCount === leaves.length;

    merkleMatch = allLeavesMatch && topRootOk && payloadRootOk && leafCountOk;

    if (merkleMatch) {
      details.push(
        `Verified ${leavesChecked} Merkle ${leavesChecked === 1 ? 'leaf' : 'leaves'} (RFC 9162) matching root ${recomputedRoot.slice(0, 12)}…`
      );
    } else {
      if (!topRootOk) {
        details.push(
          `Merkle root mismatch (computed ${recomputedRoot.slice(0, 12)}…, expected ${(declaredRoot || 'missing').slice(0, 12)}…).`
        );
      }
      if (!payloadRootOk) {
        details.push('Payload merkle_root does not match recomputed Merkle root.');
      }
      if (!leafCountOk) {
        details.push(
          `Payload leaf_count (${payloadLeafCount}) does not match receipt leaves (${leaves.length}).`
        );
      }
    }
  } catch (err) {
    merkleMatch = false;
    details.push(
      `Merkle tree verification failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // 3. Recompute canonical payload proof_hash = SHA-256(UTF8(JCS(payload))).
  let canonicalBytes: Uint8Array | null = null;
  let proofHashMatch = false;
  try {
    const canonicalPayload = canonicalizeJson(receipt.payload);
    canonicalBytes = textEncoder.encode(canonicalPayload);
    const recomputedProofHash = await sha256Hex(canonicalBytes);
    const declaredProofHash = (receipt.proof_hash || '').trim().toLowerCase();
    proofHashMatch = Boolean(declaredProofHash) && recomputedProofHash === declaredProofHash;

    if (proofHashMatch) {
      details.push(`Payload SHA-256 proof_hash matched (${recomputedProofHash.slice(0, 12)}…).`);
    } else {
      details.push(
        `Payload proof_hash mismatch (computed ${recomputedProofHash.slice(0, 12)}…, expected ${(declaredProofHash || 'missing').slice(0, 12)}…).`
      );
    }
  } catch (err) {
    proofHashMatch = false;
    details.push(
      `Payload canonicalization failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // 4. Resolve Ed25519 public key (JWKS-pinned when provided) & verify signature.
  let signatureStatus: SignatureVerificationStatus = 'no_key';
  let resolvedPublicKey: string | null = null;
  let keySource: 'jwks' | 'embedded' | null = null;

  const keyId = (receipt.key_id || '').trim().toLowerCase();
  const embeddedKey =
    typeof receipt.public_key === 'string' && receipt.public_key.trim().length > 0
      ? receipt.public_key.trim()
      : null;

  if (jwks && Array.isArray(jwks.keys)) {
    const matchedJwk = keyId ? findIssuerKey(jwks, keyId) : null;
    if (!matchedJwk) {
      signatureStatus = 'no_key';
      details.push(
        keyId
          ? `Issuer JWKS does not contain an active or retired Ed25519 key for kid "${keyId}".`
          : 'Receipt is missing key_id for issuer JWKS lookup.'
      );
    } else if (
      embeddedKey &&
      normalizeB64Url(embeddedKey) !== normalizeB64Url(matchedJwk.x)
    ) {
      signatureStatus = 'invalid';
      details.push(
        `Receipt embedded public_key conflicts with issuer JWKS key for kid "${keyId}".`
      );
    } else {
      resolvedPublicKey = matchedJwk.x;
      keySource = 'jwks';
    }
  } else if (embeddedKey) {
    resolvedPublicKey = embeddedKey;
    keySource = 'embedded';
  } else {
    signatureStatus = 'no_key';
    details.push('No issuer JWKS or embedded Ed25519 public key available for signature verification.');
  }

  if (resolvedPublicKey && canonicalBytes) {
    const pubBytes = base64UrlToBytes(resolvedPublicKey);
    if (!pubBytes || pubBytes.byteLength !== 32) {
      signatureStatus = 'invalid';
      details.push('Ed25519 public key is malformed (expected 32 raw bytes).');
    } else {
      // Verify key_id binding: kid === SHA-256(raw_pub_bytes)[:16].
      const derivedKid = (await sha256Hex(pubBytes)).slice(0, 16);
      const declaredAlg = (receipt.signature_algorithm || '').trim().toLowerCase();
      if (declaredAlg && declaredAlg !== 'ed25519' && declaredAlg !== 'eddsa') {
        signatureStatus = 'invalid';
        details.push(
          `Unsupported signature algorithm "${receipt.signature_algorithm}" (expected Ed25519).`
        );
      } else if (keyId && derivedKid !== keyId) {
        signatureStatus = 'invalid';
        details.push(
          `Key ID mismatch (public key derives "${derivedKid}", receipt declares "${keyId}").`
        );
      } else if (!receipt.signature || !receipt.signature.trim()) {
        signatureStatus = 'invalid';
        details.push('Receipt is missing its Ed25519 signature.');
      } else {
        const sigResult = await verifyEd25519Signature(
          canonicalBytes,
          receipt.signature,
          resolvedPublicKey
        );
        if (!sigResult.supported) {
          signatureStatus = 'unsupported';
          details.push(
            'Browser WebCrypto runtime does not support Ed25519 verification; SHA-256 hashes verified locally.'
          );
        } else if (sigResult.valid) {
          signatureStatus = 'verified';
          details.push(
            keySource === 'jwks'
              ? `Ed25519 signature verified against issuer JWKS key "${keyId || derivedKid}".`
              : `Ed25519 signature verified against embedded public key "${keyId || derivedKid}" (fetch issuer JWKS to pin trust).`
          );
        } else {
          signatureStatus = 'invalid';
          details.push('Ed25519 signature is invalid for the canonical receipt payload.');
        }
      }
    }
  }

  const signatureAcceptable =
    signatureStatus === 'verified' || signatureStatus === 'unsupported';
  const ok = merkleMatch && proofHashMatch && signatureAcceptable;

  return {
    ok,
    leavesChecked,
    merkleMatch,
    proofHashMatch,
    signatureStatus,
    details,
  };
}
