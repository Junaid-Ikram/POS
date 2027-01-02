/**
 * Billmate Licensing Client — Core Type Definitions (Safe for Distribution)
 */

export type KeyStatus = 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED';
export type LicensePlan = 'starter' | 'standard' | 'professional' | 'enterprise';
export type LicenseStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';
export type BillingCycle = 'MONTHLY' | 'YEARLY' | 'LIFETIME';

export interface LicenseHeader {
  alg: 'Ed25519';
  kid: string;
  typ: 'BILLMATE-LICENSE-V1';
}

export interface DeviceBinding {
  device_id: string;
  device_name: string;
  activated_at: string;
}

export interface AirgapVerifierSlot {
  d7: string;
  d14: string;
  d30: string;
}

export interface LicensePayload {
  schema_version: number;
  license_id: string;
  license_key: string;
  product: 'billmate';
  customer_id: string;
  customer_name?: string;
  business_id: string;
  business_name?: string;
  business_type?: string;
  city?: string;
  plan: LicensePlan;
  billing_cycle?: BillingCycle;
  status: LicenseStatus;
  issued_at: string;
  expires_at: string;
  max_devices: number;
  max_branches: number;
  max_users: number;
  features: string[];
  offline_grace_days: number;
  device_binding?: DeviceBinding;
  airgap_verifiers?: Record<string, AirgapVerifierSlot>;
  notes?: string;
}

export interface SignedLicenseArtifact {
  header: LicenseHeader;
  payload: LicensePayload;
  signature: string; // Base64URL encoded 64-byte Ed25519 signature
}

export interface TrustedPublicKey {
  publicKey: string; // Base64URL or PEM representation
  status: 'ACTIVE' | 'RETIRING';
  kid?: string;
  algorithm?: string;
  validFrom?: string;
  validUntil?: string;
}

export type LicensingErrorCode =
  | 'NO_LICENSE'
  | 'INVALID_HEADER'
  | 'UNKNOWN_KEY'
  | 'KEY_COMPROMISED'
  | 'SIGNATURE_INVALID'
  | 'DEVICE_MISMATCH'
  | 'EXPIRED'
  | 'CLOCK_ROLLBACK'
  | 'LICENSE_REVOKED'
  | 'LICENSE_SUSPENDED'
  | 'LEASE_EXPIRED'
  | 'LEASE_CORRUPT';

export interface OfflineVerificationResult {
  isValid: boolean;
  errorCode?: LicensingErrorCode;
  errorMessage?: string;
  payload?: LicensePayload;
  clockGraceActive?: boolean;
}

export interface LeaseHeader {
  alg: 'Ed25519';
  kid: string;
  typ: 'BILLMATE-LEASE-V1';
}

export interface LeasePayload {
  license_id: string;
  device_id: string;
  lease_id: string;
  issued_at: string;
  valid_until: string;
  grace_days: number;
  max_offline_hours: number;
  nonce: string;
  airgap_verifiers?: Record<string, AirgapVerifierSlot>;
}

export type LeaseWarningLevel = 'NORMAL' | 'WARNING_3D' | 'WARNING_2D' | 'CRITICAL_1D' | 'EXPIRED';

export interface SignedLeaseArtifact {
  header: LeaseHeader;
  payload: LeasePayload;
  signature: string; // Base64URL encoded 64-byte Ed25519 signature
}

export interface LeaseStatusSummary {
  isValid: boolean;
  validUntil: string | null;
  issuedAt: string | null;
  daysRemaining: number;
  hoursRemaining: number;
  isGraceWarning: boolean;
  warningLevel?: LeaseWarningLevel;
  source?: 'SIGNED_LEASE' | 'AIRGAP_EXTENSION';
  isOfflineOperating?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface RenewLeaseDTO {
  licenseId: string;
  deviceId: string;
  nonce?: string;
}

export interface DeviceIdentity {
  deviceId: string;
  stableProfileHash: string;
  platform: string;
  hostname: string;
  osRelease: string;
}

export interface ActivateDeviceDTO {
  licenseKey: string;
  deviceId: string;
  deviceName: string;
  platform?: string;
  appVersion?: string;
}
