# Cryptographic Standards & Verification — Billmate Licensing

## 1. Purpose
This document defines the cryptographic algorithms, mathematical foundations, signature generation procedures, and verification protocols for the **Billmate Licensing Subsystem**.

## 2. Selected Algorithm: Ed25519

Billmate standardizes exclusively on **Ed25519** (Edwards-curve Digital Signature Algorithm using Curve25519 and SHA-512):
- **Key Sizes**: 32-byte (256-bit) public keys; 64-byte private keys.
- **Signature Size**: Fixed 64-byte (512-bit) binary signatures.
- **Security Strength**: Equivalent to ~128-bit symmetric security; resilient against side-channel and timing attacks.
- **Performance**: High verification throughput ($> 50,000$ ops/sec on modern x86/ARM CPUs), allowing instantaneous offline startup in $< 1\text{ms}$.

## 3. Canonical Signing Pipeline

The exact bytes signed are computed through a strict pipeline:

```mermaid
graph LR
    PayloadObj[License Payload Object] --> JCS[RFC 8785 JSON Canonicalization]
    JCS --> UTF8Bytes[UTF-8 Encoded Byte Array]
    UTF8Bytes --> Ed25519Sign[Ed25519 Sign with Private Key]
    Ed25519Sign --> RawSig[64-Byte Binary Signature]
    RawSig --> Base64URL[Base64URL Encoding]
    Base64URL --> Envelope[Signed License Artifact Envelope]
```

### 3.1. Signing Procedure (Authority-Only)
```typescript
import * as ed from '@noble/curves/ed25519';
import { canonicalizeJson } from '../canonicalization';

export function signLicensePayload(payload: LicensePayload, privateKeyBytes: Uint8Array): string {
  // 1. Convert payload to RFC 8785 Canonical JSON string
  const canonicalJson = canonicalizeJson(payload);

  // 2. Encode canonical string to UTF-8 byte array
  const messageBytes = new TextEncoder().encode(canonicalJson);

  // 3. Compute Ed25519 digital signature
  const signatureBytes = ed.ed25519.sign(messageBytes, privateKeyBytes);

  // 4. Return as Base64URL string
  return Buffer.from(signatureBytes).toString('base64url');
}
```

### 3.2. Verification Procedure (Client & Server)
```typescript
export function verifyLicenseSignature(
  payload: LicensePayload,
  signatureBase64Url: string,
  publicKeyBytes: Uint8Array
): boolean {
  try {
    const canonicalJson = canonicalizeJson(payload);
    const messageBytes = new TextEncoder().encode(canonicalJson);
    const signatureBytes = Buffer.from(signatureBase64Url, 'base64url');

    if (signatureBytes.length !== 64) {
      return false;
    }

    return ed.ed25519.verify(signatureBytes, messageBytes, publicKeyBytes);
  } catch {
    return false;
  }
}
```

## 4. Key Identifiers & Algorithmic Agility
- The `header.kid` parameter links the license to a specific public key in the client's trusted key store.
- Unknown `kid` values cause immediate rejection.
- The `header.alg` must match `"Ed25519"`; any other algorithm (or `"none"`) is rejected immediately.

## 5. Security & Verification Invariants
1. **Verify Before Trust**: No field in `payload` (e.g. `expires_at`, `features`, `plan`) may be read or evaluated prior to signature verification returning `true`.
2. **Deterministic Canonicalization**: Modifying property order, adding extraneous whitespace, or changing number representation must alter the signature check result to `false`.
