import * as crypto from 'node:crypto';
import { CROCKFORD_ALPHABET } from '../format/validator.ts';
import { renderQrCodeSvg } from '../qr/qr-svg.ts';
import type {
  AirgapVerifierSlot,
  SignedLeaseArtifact,
  SignedLicenseArtifact,
  TrustedPublicKey
} from '../types.ts';
import { verifyOfflineLicense, verifySignature } from '../verification/verifier.ts';
import { verifyLeaseCertificate } from '../verification/lease-verifier.ts';

export const OFFLINE_ACT_REQ_PREFIX = 'BMTREQ1:';
export const OFFLINE_ACT_BUNDLE_PREFIX = 'BMTACT1:';
export const AIRGAP_CHALLENGE_PREFIX = 'BMTCHAL1:';

export type AirgapExtensionTierDays = 7 | 14 | 30;

export interface OfflineTerminalActivationRequest {
  v: 1;
  typ: 'BMT_OFFLINE_ACT_REQ';
  requestId: string;
  deviceId: string;
  hardwareHash: string;
  deviceName: string;
  platform: string;
  osRelease?: string;
  appVersion: string;
  licenseKeyHint?: string;
  nonce: string;
  requestedAt: string;
}

export interface OfflineActivationBundle {
  v: 1;
  typ: 'BMT_OFFLINE_ACT_BUNDLE';
  bundleId: string;
  issuedAt: string;
  licenseArtifact: SignedLicenseArtifact;
  leaseArtifact: SignedLeaseArtifact;
  syncToken?: string;
}

export interface AirgapLeaseChallengePayload {
  v: 1;
  cid: string;
  lid: string;
  bid: string;
  bname: string;
  did: string;
  cnt: number;
  lseExp: string;
  licExp: string;
  reqDays: AirgapExtensionTierDays;
  n: string;
  iat: string;
  exp: string;
  sigAnchor: string;
}

export type AirgapPinFailureReason =
  | 'NO_ACTIVE_CHALLENGE'
  | 'INVALID_PIN_FORMAT'
  | 'INVALID_PIN'
  | 'PIN_ALREADY_REDEEMED'
  | 'CHALLENGE_EXPIRED'
  | 'CHALLENGE_LOCKED_OUT'
  | 'TERMINAL_MISMATCH'
  | 'LICENSE_MISMATCH'
  | 'SIGNATURE_INVALID'
  | 'CLOCK_ROLLBACK'
  | 'LICENSE_EXPIRED';

export interface AirgapPinVerificationResult {
  isValid: boolean;
  grantedDays?: AirgapExtensionTierDays;
  validUntilIso?: string;
  counter?: number;
  challengeId?: string;
  failureReason?: AirgapPinFailureReason;
  errorMessage?: string;
}

/**
 * Normalizes a human-entered 8-character Crockford Base32 extension PIN (e.g. "k7m9-4p2x" -> "K7M9-4P2X").
 */
export function normalizeEightCharExtensionPin(rawInput: string): {
  validFormat: boolean;
  raw8: string;
  formatted: string;
} {
  const cleaned = String(rawInput || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');

  if (cleaned.length !== 8) {
    return { validFormat: false, raw8: cleaned, formatted: cleaned };
  }
  for (let i = 0; i < cleaned.length; i++) {
    if (!CROCKFORD_ALPHABET.includes(cleaned[i])) {
      return { validFormat: false, raw8: cleaned, formatted: cleaned };
    }
  }
  return {
    validFormat: true,
    raw8: cleaned,
    formatted: `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`
  };
}

/**
 * Public one-way SHA-256 commitment function used to verify an 8-character extension PIN
 * against the Ed25519-signed airgap_verifiers commitment table inside the terminal's license/lease artifact.
 * Contains ZERO secret keys and cannot generate a valid PIN.
 */
export function computeAirgapPinCommitmentHash(
  licenseId: string,
  deviceId: string,
  counter: number,
  daysTier: AirgapExtensionTierDays,
  raw8Pin: string
): string {
  return crypto
    .createHash('sha256')
    .update(`BMT_COMMIT_V2|${licenseId.trim()}|${deviceId.trim()}|${counter}|${daysTier}|${raw8Pin.trim().toUpperCase()}`)
    .digest('hex')
    .slice(0, 20);
}

/**
 * Computes a non-secret challenge anchor proving possession of the terminal's signed artifact signature.
 */
export function computeAirgapChallengeAnchor(params: {
  licenseId: string;
  deviceId: string;
  counter: number;
  nonce: string;
  artifactSignature: string;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      `BMT_CHAL_ANCHOR_V2|${params.licenseId}|${params.deviceId}|${params.counter}|${params.nonce}|${String(
        params.artifactSignature || ''
      ).slice(0, 32)}`
    )
    .digest('hex')
    .slice(0, 16);
}

/**
 * Builds an Offline Terminal Activation Request + QR SVG for an unactivated air-gapped POS machine.
 */
export function buildOfflineActivationRequest(params: {
  deviceId: string;
  hardwareHash: string;
  deviceName: string;
  platform: string;
  osRelease?: string;
  appVersion: string;
  licenseKeyHint?: string;
}): {
  request: OfflineTerminalActivationRequest;
  encodedRequest: string;
  qrSvg: string;
} {
  const request: OfflineTerminalActivationRequest = {
    v: 1,
    typ: 'BMT_OFFLINE_ACT_REQ',
    requestId: `req_${crypto.randomBytes(6).toString('hex')}`,
    deviceId: params.deviceId,
    hardwareHash: params.hardwareHash,
    deviceName: params.deviceName || 'POS Counter Terminal',
    platform: params.platform || 'win32',
    osRelease: params.osRelease,
    appVersion: params.appVersion || '1.0.0',
    licenseKeyHint: params.licenseKeyHint?.trim() || undefined,
    nonce: crypto.randomBytes(8).toString('hex'),
    requestedAt: new Date().toISOString()
  };

  const b64 = Buffer.from(JSON.stringify(request), 'utf-8').toString('base64url');
  const encodedRequest = `${OFFLINE_ACT_REQ_PREFIX}${b64}`;
  const qrSvg = renderQrCodeSvg(encodedRequest, { pixelSize: 220 });

  return { request, encodedRequest, qrSvg };
}

export function parseOfflineActivationRequest(rawInput: string): OfflineTerminalActivationRequest {
  const trimmed = String(rawInput || '').trim();
  let jsonStr = trimmed;
  if (trimmed.startsWith(OFFLINE_ACT_REQ_PREFIX)) {
    jsonStr = Buffer.from(trimmed.slice(OFFLINE_ACT_REQ_PREFIX.length), 'base64url').toString('utf-8');
  }
  const parsed = JSON.parse(jsonStr) as OfflineTerminalActivationRequest;
  if (parsed?.typ !== 'BMT_OFFLINE_ACT_REQ' || !parsed.deviceId || !parsed.hardwareHash) {
    throw new Error('Invalid Offline Terminal Activation Request code.');
  }
  return parsed;
}

export function encodeOfflineActivationBundle(bundle: OfflineActivationBundle): string {
  const b64 = Buffer.from(JSON.stringify(bundle), 'utf-8').toString('base64url');
  return `${OFFLINE_ACT_BUNDLE_PREFIX}${b64}`;
}

export function parseOfflineActivationBundle(rawInput: string | OfflineActivationBundle): OfflineActivationBundle {
  if (typeof rawInput === 'object' && rawInput !== null) {
    if (rawInput.typ !== 'BMT_OFFLINE_ACT_BUNDLE' || !rawInput.licenseArtifact || !rawInput.leaseArtifact) {
      throw new Error('Malformed Offline Activation Bundle object.');
    }
    return rawInput;
  }

  const trimmed = String(rawInput || '').trim();
  let jsonStr = trimmed;
  if (trimmed.startsWith(OFFLINE_ACT_BUNDLE_PREFIX)) {
    jsonStr = Buffer.from(trimmed.slice(OFFLINE_ACT_BUNDLE_PREFIX.length), 'base64url').toString('utf-8');
  }
  const parsed = JSON.parse(jsonStr) as OfflineActivationBundle;
  if (parsed?.typ !== 'BMT_OFFLINE_ACT_BUNDLE' || !parsed.licenseArtifact || !parsed.leaseArtifact) {
    throw new Error('Selected file or code is not a valid Billmate Offline Activation Bundle (BMTACT1).');
  }
  return parsed;
}

/**
 * Cryptographically verifies a node-locked Offline Terminal Activation Bundle on an air-gapped POS machine.
 * Enforces Ed25519 signatures on BOTH the license artifact and initial lease artifact, and enforces hardware device_id binding.
 */
export function verifyOfflineActivationBundle(
  rawBundle: string | OfflineActivationBundle,
  localDeviceId: string,
  trustedKeyRegistry: Record<string, TrustedPublicKey>,
  lastTrustedTimestamp: number = 0
): {
  isValid: boolean;
  bundle?: OfflineActivationBundle;
  errorCode?: string;
  errorMessage?: string;
} {
  let bundle: OfflineActivationBundle;
  try {
    bundle = parseOfflineActivationBundle(rawBundle);
  } catch (err: any) {
    return {
      isValid: false,
      errorCode: 'INVALID_BUNDLE_FORMAT',
      errorMessage: err?.message || 'Invalid offline activation bundle format.'
    };
  }

  if (!bundle.licenseArtifact?.payload?.device_binding?.device_id) {
    return {
      isValid: false,
      errorCode: 'UNBOUND_ARTIFACT_REJECTED',
      errorMessage: 'Offline activation requires a terminal-bound activation bundle issued specifically for this POS Terminal ID.'
    };
  }

  const licRes = verifyOfflineLicense(
    bundle.licenseArtifact,
    localDeviceId,
    trustedKeyRegistry,
    lastTrustedTimestamp
  );
  if (!licRes.isValid) {
    return {
      isValid: false,
      errorCode: licRes.errorCode || 'LICENSE_INVALID',
      errorMessage: licRes.errorMessage || 'Offline license signature or hardware binding verification failed.'
    };
  }

  const leaseRes = verifyLeaseCertificate(
    bundle.leaseArtifact,
    localDeviceId,
    trustedKeyRegistry,
    lastTrustedTimestamp
  );
  if (!leaseRes.isValid) {
    return {
      isValid: false,
      errorCode: leaseRes.errorCode || 'LEASE_INVALID',
      errorMessage: leaseRes.errorMessage || 'Offline initial lease certificate verification failed.'
    };
  }

  if (bundle.leaseArtifact.payload.license_id !== bundle.licenseArtifact.payload.license_id) {
    return {
      isValid: false,
      errorCode: 'BUNDLE_LICENSE_MISMATCH',
      errorMessage: 'Activation bundle lease certificate does not match license identity.'
    };
  }

  return {
    isValid: true,
    bundle
  };
}

/**
 * Generates an Air-Gapped Lease Extension QR Challenge (Step 1 of WhatsApp / QR Lease Extension).
 * Contains zero secret keys or sensitive credentials.
 */
export function buildAirgapLeaseChallenge(params: {
  licenseArtifact: SignedLicenseArtifact;
  leaseArtifact?: SignedLeaseArtifact | null;
  localDeviceId: string;
  counter: number;
  requestedDays?: AirgapExtensionTierDays;
  challengeValidityHours?: number;
  nowMs?: number;
}): {
  payload: AirgapLeaseChallengePayload;
  encodedChallenge: string;
  qrSvg: string;
} {
  const nowMs = params.nowMs ?? Date.now();
  const validityHours = params.challengeValidityHours ?? 48;
  const nonce = crypto.randomBytes(6).toString('hex');
  const lid = params.licenseArtifact.payload.license_id;
  const bid = params.licenseArtifact.payload.business_id;
  const bname = (params.licenseArtifact.payload.business_name || 'Retail Store').slice(0, 32);
  const lseExp = params.leaseArtifact?.payload?.valid_until || new Date(nowMs).toISOString();
  const licExp = params.licenseArtifact.payload.expires_at;
  const sigRef = params.leaseArtifact?.signature || params.licenseArtifact.signature;

  const payload: AirgapLeaseChallengePayload = {
    v: 1,
    cid: `chl_${crypto.randomBytes(5).toString('hex')}`,
    lid,
    bid,
    bname,
    did: params.localDeviceId,
    cnt: params.counter,
    lseExp,
    licExp,
    reqDays: params.requestedDays || 14,
    n: nonce,
    iat: new Date(nowMs).toISOString(),
    exp: new Date(nowMs + validityHours * 3600 * 1000).toISOString(),
    sigAnchor: computeAirgapChallengeAnchor({
      licenseId: lid,
      deviceId: params.localDeviceId,
      counter: params.counter,
      nonce,
      artifactSignature: sigRef
    })
  };

  const b64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const encodedChallenge = `${AIRGAP_CHALLENGE_PREFIX}${b64}`;
  const qrSvg = renderQrCodeSvg(encodedChallenge, { pixelSize: 236 });

  return { payload, encodedChallenge, qrSvg };
}

export function parseAirgapLeaseChallenge(rawChallenge: string): AirgapLeaseChallengePayload {
  const trimmed = String(rawChallenge || '').trim();
  let jsonStr = trimmed;
  if (trimmed.startsWith(AIRGAP_CHALLENGE_PREFIX)) {
    jsonStr = Buffer.from(trimmed.slice(AIRGAP_CHALLENGE_PREFIX.length), 'base64url').toString('utf-8');
  }
  const parsed = JSON.parse(jsonStr) as AirgapLeaseChallengePayload;
  if (
    parsed?.v !== 1 ||
    !parsed.cid ||
    !parsed.lid ||
    !parsed.did ||
    !Number.isInteger(parsed.cnt) ||
    parsed.cnt < 1 ||
    !parsed.n ||
    !parsed.exp
  ) {
    throw new Error('Malformed or incomplete Air-Gapped Lease Extension Challenge.');
  }
  return parsed;
}

/**
 * Verifies an 8-character (XXXX-XXXX) offline lease extension PIN completely offline with ZERO client-side signing secrets.
 * Authenticity is anchored in the Ed25519-signed airgap_verifiers commitment table inside the terminal's license/lease artifact.
 */
export function verifyAirgapExtensionPin(params: {
  enteredPin: string;
  activeChallenge: {
    challengeId: string;
    licenseId: string;
    deviceId: string;
    counter: number;
    expiresAt: string;
    failedAttempts?: number;
    status: 'ACTIVE' | 'REDEEMED' | 'EXPIRED' | 'LOCKED_OUT';
  } | null;
  consumedCounters: number[];
  localDeviceId: string;
  licenseArtifact: SignedLicenseArtifact | null;
  leaseArtifact: SignedLeaseArtifact | null;
  trustedKeyRegistry: Record<string, TrustedPublicKey>;
  lastTrustedTimestamp: number;
  nowMs?: number;
}): AirgapPinVerificationResult {
  const nowMs = params.nowMs ?? Date.now();

  // 1. Monotonic clock manipulation guard
  if (params.lastTrustedTimestamp > 0 && nowMs + 5 * 60 * 1000 < params.lastTrustedTimestamp) {
    return {
      isValid: false,
      failureReason: 'CLOCK_ROLLBACK',
      errorMessage: 'System clock rollback detected. Correct the Windows system date/time before redeeming an offline extension code.'
    };
  }

  // 2. Verify Ed25519 signature & device binding on underlying license artifact
  if (!params.licenseArtifact) {
    return {
      isValid: false,
      failureReason: 'LICENSE_MISMATCH',
      errorMessage: 'No activated license found on this terminal.'
    };
  }

  const licKey = params.trustedKeyRegistry[params.licenseArtifact.header?.kid];
  if (
    !licKey ||
    (licKey.status !== 'ACTIVE' && licKey.status !== 'RETIRING') ||
    !verifySignature(params.licenseArtifact.payload, params.licenseArtifact.signature, licKey.publicKey)
  ) {
    return {
      isValid: false,
      failureReason: 'SIGNATURE_INVALID',
      errorMessage: 'Local license artifact failed Ed25519 signature verification.'
    };
  }

  if (
    params.licenseArtifact.payload.device_binding &&
    params.licenseArtifact.payload.device_binding.device_id !== params.localDeviceId
  ) {
    return {
      isValid: false,
      failureReason: 'TERMINAL_MISMATCH',
      errorMessage: 'License artifact is bound to a different terminal hardware identity.'
    };
  }

  const masterExpiryMs = new Date(params.licenseArtifact.payload.expires_at).getTime();
  if (nowMs > masterExpiryMs) {
    return {
      isValid: false,
      failureReason: 'LICENSE_EXPIRED',
      errorMessage: 'Master commercial license subscription has expired and cannot be extended via offline lease renewal.'
    };
  }

  // Extract Ed25519-authenticated verifier table (prefer latest valid signed lease, fallback to signed license)
  let verifiers: Record<string, AirgapVerifierSlot> | undefined = undefined;
  if (params.leaseArtifact) {
    const leaseKey = params.trustedKeyRegistry[params.leaseArtifact.header?.kid];
    if (
      leaseKey &&
      (leaseKey.status === 'ACTIVE' || leaseKey.status === 'RETIRING') &&
      verifySignature(params.leaseArtifact.payload, params.leaseArtifact.signature, leaseKey.publicKey) &&
      params.leaseArtifact.payload.device_id === params.localDeviceId &&
      params.leaseArtifact.payload.license_id === params.licenseArtifact.payload.license_id
    ) {
      verifiers = params.leaseArtifact.payload.airgap_verifiers;
    }
  }
  if (!verifiers) {
    verifiers = params.licenseArtifact.payload.airgap_verifiers;
  }

  if (!verifiers || Object.keys(verifiers).length === 0) {
    return {
      isValid: false,
      failureReason: 'SIGNATURE_INVALID',
      errorMessage: 'This license artifact does not contain air-gapped verifier commitments. Re-issue or refresh activation bundle from Licensing Authority.'
    };
  }

  // 3. Normalize 8-character PIN format first
  const norm = normalizeEightCharExtensionPin(params.enteredPin);
  if (!norm.validFormat) {
    return {
      isValid: false,
      failureReason: 'INVALID_PIN_FORMAT',
      errorMessage: 'Offline extension PIN must be exactly 8 alphanumeric characters (e.g. K7M9-4P2X).'
    };
  }

  const activeLicenseId = params.licenseArtifact.payload.license_id;

  // 4. Detect replay of ANY previously redeemed PIN across consumedCounters (even if a newer challenge was subsequently opened!)
  const tiers: Array<{ days: AirgapExtensionTierDays; field: keyof AirgapVerifierSlot }> = [
    { days: 7, field: 'd7' },
    { days: 14, field: 'd14' },
    { days: 30, field: 'd30' }
  ];

  for (const usedCounter of params.consumedCounters || []) {
    const usedSlot = verifiers[String(usedCounter)];
    if (!usedSlot) continue;
    for (const t of tiers) {
      const expectedHex = usedSlot[t.field];
      if (!expectedHex) continue;
      const candidateHex = computeAirgapPinCommitmentHash(
        activeLicenseId,
        params.localDeviceId,
        usedCounter,
        t.days,
        norm.raw8
      );
      if (
        expectedHex.length === candidateHex.length &&
        crypto.timingSafeEqual(Buffer.from(expectedHex, 'utf-8'), Buffer.from(candidateHex, 'utf-8'))
      ) {
        return {
          isValid: false,
          failureReason: 'PIN_ALREADY_REDEEMED',
          errorMessage: 'This 8-character offline extension PIN has already been redeemed and cannot be reused. Generate a fresh QR challenge.'
        };
      }
    }
  }

  // 5. Validate active challenge state
  const chal = params.activeChallenge;
  if (!chal) {
    return {
      isValid: false,
      failureReason: 'NO_ACTIVE_CHALLENGE',
      errorMessage: 'Generate an offline QR challenge on this terminal first before entering an extension PIN.'
    };
  }

  if (chal.status === 'REDEEMED') {
    return {
      isValid: false,
      failureReason: 'PIN_ALREADY_REDEEMED',
      errorMessage: 'The current offline challenge has already been redeemed. Generate a fresh QR challenge for future extensions.'
    };
  }

  if (chal.status === 'LOCKED_OUT' || Number(chal.failedAttempts || 0) >= 5) {
    return {
      isValid: false,
      failureReason: 'CHALLENGE_LOCKED_OUT',
      errorMessage: 'Too many invalid PIN attempts on this challenge. Generate a new offline QR challenge.'
    };
  }

  if (chal.deviceId !== params.localDeviceId) {
    return {
      isValid: false,
      failureReason: 'TERMINAL_MISMATCH',
      errorMessage: 'Active challenge belongs to a different POS terminal identity.'
    };
  }

  if (chal.licenseId !== activeLicenseId) {
    return {
      isValid: false,
      failureReason: 'LICENSE_MISMATCH',
      errorMessage: 'Active challenge belongs to a different business license.'
    };
  }

  const chalExpMs = new Date(chal.expiresAt).getTime();
  if (!Number.isFinite(chalExpMs) || nowMs > chalExpMs) {
    return {
      isValid: false,
      failureReason: 'CHALLENGE_EXPIRED',
      errorMessage: 'This offline QR challenge has expired (48-hour window exceeded). Generate a new QR challenge.'
    };
  }

  const slot = verifiers[String(chal.counter)];
  if (!slot) {
    return {
      isValid: false,
      failureReason: 'CHALLENGE_EXPIRED',
      errorMessage: `Offline extension slot #${chal.counter} exhausted. Connect online or import a refreshed activation bundle.`
    };
  }

  // 6. Verify commitment match against exact active challenge counter
  for (const t of tiers) {
    const expectedHex = slot[t.field];
    if (!expectedHex) continue;
    const actualHex = computeAirgapPinCommitmentHash(
      activeLicenseId,
      params.localDeviceId,
      chal.counter,
      t.days,
      norm.raw8
    );
    if (
      expectedHex.length === actualHex.length &&
      crypto.timingSafeEqual(Buffer.from(expectedHex, 'utf-8'), Buffer.from(actualHex, 'utf-8'))
    ) {
      // Cap extended lease validity so it never exceeds master commercial license expires_at
      const rawExtendedUntilMs = Math.min(masterExpiryMs, nowMs + t.days * 86400 * 1000);
      return {
        isValid: true,
        grantedDays: t.days,
        validUntilIso: new Date(rawExtendedUntilMs).toISOString(),
        counter: chal.counter,
        challengeId: chal.challengeId
      };
    }
  }

  return {
    isValid: false,
    failureReason: 'INVALID_PIN',
    errorMessage: 'Invalid offline extension PIN for this terminal and challenge. Verify the QR challenge sent to the Licensing Authority.'
  };
}
