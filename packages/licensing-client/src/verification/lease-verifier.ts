import type {
  SignedLeaseArtifact,
  LeasePayload,
  LeaseStatusSummary,
  LeaseWarningLevel,
  TrustedPublicKey,
  LicensingErrorCode
} from '../types.ts';
import { verifySignature } from './verifier.ts';

export interface LeaseVerificationResult {
  isValid: boolean;
  payload?: LeasePayload;
  daysRemaining?: number;
  hoursRemaining?: number;
  isGraceWarning?: boolean;
  warningLevel?: LeaseWarningLevel;
  errorCode?: LicensingErrorCode | 'LEASE_EXPIRED' | 'LEASE_CORRUPT';
  errorMessage?: string;
}

export function classifyLeaseWarningLevel(daysRemaining: number, isValid: boolean): LeaseWarningLevel {
  if (!isValid || daysRemaining <= 0) return 'EXPIRED';
  if (daysRemaining === 1) return 'CRITICAL_1D';
  if (daysRemaining === 2) return 'WARNING_2D';
  if (daysRemaining <= 3) return 'WARNING_3D';
  return 'NORMAL';
}

/**
 * Validates a rolling signed lease artifact against the trusted authority public key,
 * local hardware identity, and monotonic clock protection.
 */
export function verifyLeaseCertificate(
  rawArtifactOrObject: string | SignedLeaseArtifact,
  localDeviceId: string,
  trustedKeyRegistry: Record<string, TrustedPublicKey>,
  lastTrustedTimestamp: number = 0,
  referenceNowMs: number = Date.now()
): LeaseVerificationResult {
  let artifact: SignedLeaseArtifact;

  if (typeof rawArtifactOrObject === 'string') {
    try {
      artifact = JSON.parse(rawArtifactOrObject);
    } catch {
      return {
        isValid: false,
        warningLevel: 'EXPIRED',
        errorCode: 'LEASE_CORRUPT',
        errorMessage: 'Corrupt lease certificate artifact format.'
      };
    }
  } else {
    artifact = rawArtifactOrObject;
  }

  if (
    !artifact ||
    !artifact.header ||
    artifact.header.alg !== 'Ed25519' ||
    artifact.header.typ !== 'BILLMATE-LEASE-V1'
  ) {
    return {
      isValid: false,
      warningLevel: 'EXPIRED',
      errorCode: 'INVALID_HEADER',
      errorMessage: 'Invalid lease certificate header or unsupported algorithm.'
    };
  }

  const trustedKey = trustedKeyRegistry[artifact.header.kid];
  if (!trustedKey) {
    return {
      isValid: false,
      warningLevel: 'EXPIRED',
      errorCode: 'UNKNOWN_KEY',
      errorMessage: `Unknown lease signing key ID: ${artifact.header.kid}`
    };
  }

  if (trustedKey.status !== 'ACTIVE' && trustedKey.status !== 'RETIRING') {
    return {
      isValid: false,
      warningLevel: 'EXPIRED',
      errorCode: 'KEY_COMPROMISED',
      errorMessage: 'The signing key used for this lease certificate has been retired or compromised.'
    };
  }

  const isSigValid = verifySignature(artifact.payload, artifact.signature, trustedKey.publicKey);
  if (!isSigValid) {
    return {
      isValid: false,
      warningLevel: 'EXPIRED',
      errorCode: 'SIGNATURE_INVALID',
      errorMessage: 'Cryptographic signature verification failed. Lease certificate has been tampered with.'
    };
  }

  if (artifact.payload.device_id !== localDeviceId) {
    return {
      isValid: false,
      warningLevel: 'EXPIRED',
      errorCode: 'DEVICE_MISMATCH',
      errorMessage: `Lease certificate is bound to terminal "${artifact.payload.device_id}", not this device (${localDeviceId}).`
    };
  }

  const now = referenceNowMs;

  // Monotonic clock rollback protection: reject if system clock was rolled back > 5 minutes behind sealed trusted anchor
  if (lastTrustedTimestamp > 0 && now < lastTrustedTimestamp - 300000) {
    return {
      isValid: false,
      warningLevel: 'EXPIRED',
      errorCode: 'CLOCK_ROLLBACK',
      errorMessage: 'System clock has been set backward. Correct the Windows date/time or connect online to re-synchronize.'
    };
  }

  // Evaluate expiration against MAX(now, lastTrustedTimestamp) so small clock rollbacks or restarts never extend remaining time!
  const effectiveNow = Math.max(now, lastTrustedTimestamp || 0);
  const validUntilMs = new Date(artifact.payload.valid_until).getTime();
  const diffMs = validUntilMs - effectiveNow;

  if (diffMs <= 0) {
    return {
      isValid: false,
      payload: artifact.payload,
      daysRemaining: 0,
      hoursRemaining: 0,
      isGraceWarning: false,
      warningLevel: 'EXPIRED',
      errorCode: 'LEASE_EXPIRED',
      errorMessage: `Offline authorization expired on ${new Date(artifact.payload.valid_until).toLocaleString()}. Connect to the internet or use Air-Gapped QR Lease Extension.`
    };
  }

  const daysRemaining = Math.max(1, Math.ceil(diffMs / 86400000));
  const hoursRemaining = Math.max(1, Math.ceil(diffMs / 3600000));
  const isGraceWarning = daysRemaining <= 3;

  return {
    isValid: true,
    payload: artifact.payload,
    daysRemaining,
    hoursRemaining,
    isGraceWarning,
    warningLevel: classifyLeaseWarningLevel(daysRemaining, true)
  };
}

/**
 * Computes the complete lease countdown & warning state for POS headers and lockout screens,
 * incorporating any validated, tamper-sealed air-gapped lease extension if newer than the signed lease.
 */
export function getLeaseStatusSummary(
  artifact: SignedLeaseArtifact | null,
  localDeviceId: string,
  trustedKeyRegistry: Record<string, TrustedPublicKey>,
  lastTrustedTimestamp: number = 0,
  activeAirgapExtension?: { validUntilIso: string; grantedAtIso: string } | null,
  referenceNowMs: number = Date.now()
): LeaseStatusSummary {
  // Check clock rollback even if relying on air-gapped extension
  if (lastTrustedTimestamp > 0 && referenceNowMs < lastTrustedTimestamp - 300000) {
    return {
      isValid: false,
      validUntil: artifact?.payload?.valid_until || activeAirgapExtension?.validUntilIso || null,
      issuedAt: artifact?.payload?.issued_at || activeAirgapExtension?.grantedAtIso || null,
      daysRemaining: 0,
      hoursRemaining: 0,
      isGraceWarning: false,
      warningLevel: 'EXPIRED',
      errorCode: 'CLOCK_ROLLBACK',
      errorMessage: 'System clock has been set backward. Correct system time or synchronize online.'
    };
  }

  const effectiveNow = Math.max(referenceNowMs, lastTrustedTimestamp || 0);
  const baseResult = artifact
    ? verifyLeaseCertificate(artifact, localDeviceId, trustedKeyRegistry, lastTrustedTimestamp, referenceNowMs)
    : null;

  const baseValidUntilMs = artifact?.payload?.valid_until ? new Date(artifact.payload.valid_until).getTime() : 0;
  const extValidUntilMs = activeAirgapExtension?.validUntilIso ? new Date(activeAirgapExtension.validUntilIso).getTime() : 0;

  if (extValidUntilMs > effectiveNow && (!baseResult?.isValid || extValidUntilMs > baseValidUntilMs)) {
    const diffMs = extValidUntilMs - effectiveNow;
    const daysRemaining = Math.max(1, Math.ceil(diffMs / 86400000));
    const hoursRemaining = Math.max(1, Math.ceil(diffMs / 3600000));
    return {
      isValid: true,
      validUntil: activeAirgapExtension!.validUntilIso,
      issuedAt: activeAirgapExtension!.grantedAtIso,
      daysRemaining,
      hoursRemaining,
      isGraceWarning: daysRemaining <= 3,
      warningLevel: classifyLeaseWarningLevel(daysRemaining, true),
      source: 'AIRGAP_EXTENSION'
    };
  }

  if (!artifact || !baseResult) {
    return {
      isValid: false,
      validUntil: null,
      issuedAt: null,
      daysRemaining: 0,
      hoursRemaining: 0,
      isGraceWarning: false,
      warningLevel: 'EXPIRED',
      source: 'SIGNED_LEASE',
      errorCode: 'LEASE_EXPIRED',
      errorMessage: 'No active lease certificate found.'
    };
  }

  return {
    isValid: baseResult.isValid,
    validUntil: baseResult.payload?.valid_until || artifact.payload?.valid_until || null,
    issuedAt: baseResult.payload?.issued_at || artifact.payload?.issued_at || null,
    daysRemaining: baseResult.daysRemaining ?? 0,
    hoursRemaining: baseResult.hoursRemaining ?? 0,
    isGraceWarning: baseResult.isGraceWarning ?? false,
    warningLevel: baseResult.warningLevel || classifyLeaseWarningLevel(baseResult.daysRemaining ?? 0, baseResult.isValid),
    source: 'SIGNED_LEASE',
    errorCode: baseResult.errorCode,
    errorMessage: baseResult.errorMessage
  };
}
