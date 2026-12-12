import * as crypto from 'node:crypto';
import { canonicalizeJson } from '../canonicalization/jcs.ts';
import type {
  LicensePayload,
  OfflineVerificationResult,
  SignedLicenseArtifact,
  TrustedPublicKey
} from '../types.ts';

// SPKI header for Ed25519 public key (RFC 8410: 1.3.101.112)
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/**
 * Converts a raw 32-byte Base64URL public key into a crypto.KeyObject
 */
export function parsePublicKey(pubKeyInput: string | Buffer): crypto.KeyObject {
  if (typeof pubKeyInput === 'string' && pubKeyInput.includes('-----BEGIN PUBLIC KEY-----')) {
    return crypto.createPublicKey(pubKeyInput);
  }

  let rawBytes: Buffer;
  if (typeof pubKeyInput === 'string') {
    rawBytes = Buffer.from(pubKeyInput, 'base64url');
  } else {
    rawBytes = pubKeyInput;
  }

  if (rawBytes.length === 32) {
    const spkiDer = Buffer.concat([ED25519_SPKI_PREFIX, rawBytes]);
    return crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });
  }

  return crypto.createPublicKey({ key: rawBytes, format: 'der', type: 'spki' });
}

/**
 * Cryptographically verifies an Ed25519 signature over canonical JSON payload.
 */
export function verifySignature(
  payload: any,
  signatureBase64Url: string,
  publicKey: crypto.KeyObject | string | Buffer
): boolean {
  try {
    const canonicalJson = canonicalizeJson(payload);
    const dataBytes = Buffer.from(canonicalJson, 'utf-8');
    const signatureBytes = Buffer.from(signatureBase64Url, 'base64url');

    if (signatureBytes.length !== 64) {
      return false;
    }

    const keyObj = typeof publicKey === 'object' && 'type' in publicKey
      ? (publicKey as crypto.KeyObject)
      : parsePublicKey(publicKey);

    return crypto.verify(null, dataBytes, keyObj, signatureBytes);
  } catch {
    return false;
  }
}

/**
 * Full offline verification pipeline for Desktop POS startup.
 */
export function verifyOfflineLicense(
  rawArtifactOrObject: string | SignedLicenseArtifact,
  localDeviceId: string,
  trustedKeyRegistry: Record<string, TrustedPublicKey>,
  lastTrustedTimestamp: number
): OfflineVerificationResult {
  let artifact: SignedLicenseArtifact;
  if (typeof rawArtifactOrObject === 'string') {
    try {
      artifact = JSON.parse(rawArtifactOrObject);
    } catch {
      return { isValid: false, errorCode: 'INVALID_HEADER', errorMessage: 'Corrupt license artifact format.' };
    }
  } else {
    artifact = rawArtifactOrObject;
  }

  if (!artifact.header || artifact.header.alg !== 'Ed25519' || artifact.header.typ !== 'BILLMATE-LICENSE-V1') {
    return { isValid: false, errorCode: 'INVALID_HEADER', errorMessage: 'Invalid license header or unsupported algorithm.' };
  }

  const trustedKey = trustedKeyRegistry[artifact.header.kid];
  if (!trustedKey) {
    return { isValid: false, errorCode: 'UNKNOWN_KEY', errorMessage: `Unknown signing key ID: ${artifact.header.kid}` };
  }
  if (trustedKey.status !== 'ACTIVE' && trustedKey.status !== 'RETIRING') {
    return { isValid: false, errorCode: 'KEY_COMPROMISED', errorMessage: 'The signing key used for this license has been retired or compromised.' };
  }

  const isSigValid = verifySignature(artifact.payload, artifact.signature, trustedKey.publicKey);
  if (!isSigValid) {
    return { isValid: false, errorCode: 'SIGNATURE_INVALID', errorMessage: 'Cryptographic signature verification failed. License has been tampered with.' };
  }

  if (artifact.payload.device_binding && artifact.payload.device_binding.device_id !== localDeviceId) {
    return {
      isValid: false,
      errorCode: 'DEVICE_MISMATCH',
      errorMessage: `License is registered to terminal "${artifact.payload.device_binding.device_name}" (${artifact.payload.device_binding.device_id}), not this machine.`
    };
  }

  const now = Date.now();
  if (now < lastTrustedTimestamp - 3600000) {
    return {
      isValid: false,
      errorCode: 'CLOCK_ROLLBACK',
      errorMessage: 'System clock has been set backward. Please correct system time or connect online to sync.',
      clockGraceActive: true
    };
  }

  const expiryTime = new Date(artifact.payload.expires_at).getTime();
  if (now > expiryTime) {
    return {
      isValid: false,
      errorCode: 'EXPIRED',
      errorMessage: `License expired on ${new Date(artifact.payload.expires_at).toLocaleDateString()}.`
    };
  }

  if (artifact.payload.status !== 'ACTIVE') {
    return {
      isValid: false,
      errorCode: 'SIGNATURE_INVALID',
      errorMessage: `License status is ${artifact.payload.status}.`
    };
  }

  return {
    isValid: true,
    payload: artifact.payload
  };
}
