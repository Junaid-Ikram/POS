import * as crypto from 'node:crypto';
import { canonicalizeJson } from '../../../licensing-client/src/canonicalization/jcs.ts';
import type { LicensePayload, SignedLicenseArtifact, LeasePayload, SignedLeaseArtifact } from '../../../licensing-client/src/types.ts';
import type { GeneratedKeypair } from '../types.ts';

/**
 * Generates a new Ed25519 keypair for the License Authority.
 * Kept exclusively within the License Authority server boundary.
 */
export function generateEd25519Keypair(kid: string): GeneratedKeypair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem'
    },
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem'
    }
  });

  const pubDer = crypto.createPublicKey(publicKey).export({ type: 'spki', format: 'der' });
  const rawPubKey = pubDer.subarray(pubDer.length - 32);
  const publicKeyBase64Url = rawPubKey.toString('base64url');

  return {
    kid,
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
    publicKeyBase64Url
  };
}

/**
 * Signs a license payload using the Authority's Ed25519 private key.
 * Strictly canonicalizes the payload with RFC 8785 before signing.
 */
export function signLicense(
  payload: LicensePayload,
  privateKeyPemOrDer: string | Buffer,
  kid: string
): SignedLicenseArtifact {
  const canonicalJson = canonicalizeJson(payload);
  const dataBytes = Buffer.from(canonicalJson, 'utf-8');

  const privateKey = crypto.createPrivateKey(privateKeyPemOrDer);
  const signatureBytes = crypto.sign(null, dataBytes, privateKey);
  const signatureBase64Url = signatureBytes.toString('base64url');

  return {
    header: {
      alg: 'Ed25519',
      kid,
      typ: 'BILLMATE-LICENSE-V1'
    },
    payload,
    signature: signatureBase64Url
  };
}

/**
 * Signs a rolling lease certificate using the Authority's Ed25519 private key.
 * Allows POS to operate offline within the 14-day lease window.
 */
export function signLease(
  payload: LeasePayload,
  privateKeyPemOrDer: string | Buffer,
  kid: string
): SignedLeaseArtifact {
  const canonicalJson = canonicalizeJson(payload);
  const dataBytes = Buffer.from(canonicalJson, 'utf-8');

  const privateKey = crypto.createPrivateKey(privateKeyPemOrDer);
  const signatureBytes = crypto.sign(null, dataBytes, privateKey);
  const signatureBase64Url = signatureBytes.toString('base64url');

  return {
    header: {
      alg: 'Ed25519',
      kid,
      typ: 'BILLMATE-LEASE-V1'
    },
    payload,
    signature: signatureBase64Url
  };
}
