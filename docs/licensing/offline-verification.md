# Offline License Verification & Startup Validation — Billmate

## 1. Purpose
This document specifies the exact offline verification algorithm executed by the **Billmate Desktop POS** Main process during application startup.

## 2. Startup Verification Pipeline

```mermaid
graph TD
    Start[Application Boot / Main Process Init] --> LoadArtifact[Load Local .billmate-license Artifact from SQLite]
    LoadArtifact --> HasArtifact{Artifact Exists?}
    HasArtifact -->|No| ShowActivation[Display Activation Screen]
    HasArtifact -->|Yes| ParseEnvelope[Parse JSON Envelope]
    ParseEnvelope --> VerifyAlg{Header alg == 'Ed25519'?}
    VerifyAlg -->|No| Reject[Invalid License: Unsupported Alg]
    VerifyAlg -->|Yes| LookupKey{kid in Trusted Public Key Registry?}
    LookupKey -->|No| Reject[Invalid License: Unknown Signing Key]
    LookupKey -->|Yes| CheckKidStatus{Key Status == ACTIVE / RETIRING?}
    CheckKidStatus -->|No| Reject[Invalid License: Key Compromised/Retired]
    CheckKidStatus -->|Yes| VerifySig[Execute Ed25519 Signature Verification]
    VerifySig -->|Invalid Signature| Reject[Invalid License: Cryptographic Signature Tampered]
    VerifySig -->|Valid Signature| CheckBinding{device_binding.device_id matches Local Device ID?}
    CheckBinding -->|No| Reject[Invalid License: Bound to Different Device]
    CheckBinding -->|Yes| CheckClock[Check System Clock vs last_trusted_timestamp]
    CheckClock -->|Rollback Detected| EnterGrace[Clock Anomaly State: 72hr Grace Period]
    CheckClock -->|Clock Normal| CheckExpiry{Current Date <= expires_at?}
    CheckExpiry -->|Expired| ShowExpired[Display License Expired Screen]
    CheckExpiry -->|Valid| AllowStartup[Unlock Full POS Workstation UI]
```

## 3. Step-by-Step Verification Algorithm

```typescript
export interface OfflineVerificationResult {
  isValid: boolean;
  errorCode?: 'NO_LICENSE' | 'INVALID_HEADER' | 'UNKNOWN_KEY' | 'KEY_COMPROMISED' | 'SIGNATURE_INVALID' | 'DEVICE_MISMATCH' | 'EXPIRED' | 'CLOCK_ROLLBACK';
  errorMessage?: string;
  payload?: LicensePayload;
  entitlements?: Record<string, boolean | number>;
}

export function verifyOfflineLicense(
  rawArtifact: string,
  localDeviceId: string,
  trustedKeys: Record<string, { publicKey: string; status: string }>,
  lastTrustedTime: number
): OfflineVerificationResult {
  // Step 1: Parse envelope
  let envelope: SignedLicenseArtifact;
  try {
    envelope = JSON.parse(rawArtifact);
  } catch {
    return { isValid: false, errorCode: 'INVALID_HEADER', errorMessage: 'Corrupt license format.' };
  }

  // Step 2: Validate header
  if (envelope.header.alg !== 'Ed25519') {
    return { isValid: false, errorCode: 'INVALID_HEADER', errorMessage: 'Unsupported algorithm.' };
  }

  // Step 3: Check Key ID
  const trustedKey = trustedKeys[envelope.header.kid];
  if (!trustedKey) {
    return { isValid: false, errorCode: 'UNKNOWN_KEY', errorMessage: 'Unknown signing key identifier.' };
  }
  if (trustedKey.status !== 'ACTIVE' && trustedKey.status !== 'RETIRING') {
    return { isValid: false, errorCode: 'KEY_COMPROMISED', errorMessage: 'Signing key has been revoked.' };
  }

  // Step 4: Verify Ed25519 signature
  const pubKeyBytes = Buffer.from(trustedKey.publicKey, 'base64url');
  const isSigValid = verifyLicenseSignature(envelope.payload, envelope.signature, pubKeyBytes);
  if (!isSigValid) {
    return { isValid: false, errorCode: 'SIGNATURE_INVALID', errorMessage: 'Signature check failed. License has been tampered with.' };
  }

  // Step 5: Check device binding
  if (envelope.payload.device_binding && envelope.payload.device_binding.device_id !== localDeviceId) {
    return { isValid: false, errorCode: 'DEVICE_MISMATCH', errorMessage: 'License is registered to a different terminal.' };
  }

  // Step 6: Clock rollback detection
  const now = Date.now();
  if (now < lastTrustedTime - 3600000) { // 1 hour tolerance for timezone shifts
    return { isValid: false, errorCode: 'CLOCK_ROLLBACK', errorMessage: 'System clock tampering detected.' };
  }

  // Step 7: Expiration check
  const expiryTime = new Date(envelope.payload.expires_at).getTime();
  if (now > expiryTime) {
    return { isValid: false, errorCode: 'EXPIRED', errorMessage: `License expired on ${envelope.payload.expires_at}.` };
  }

  return {
    isValid: true,
    payload: envelope.payload
  };
}
```

## 4. Clock Rollback & Anomaly Tolerance
- If the system clock moves backwards by $> 1\text{ hour}$ compared to the last recorded transaction timestamp, the application logs a `CLOCK_ANOMALY` audit event.
- Instead of immediately terminating the session (which could harm a store during legitimate BIOS battery replacement), the POS enters a **72-hour Clock Grace Period**, prompting the manager to connect online to resync the system clock.
