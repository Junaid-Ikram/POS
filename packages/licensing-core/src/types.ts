/**
 * Billmate License Authority — Private Core Types (Owner System Only)
 */

export * from '../../licensing-client/src/types.ts';

export interface GeneratedKeypair {
  kid: string;
  publicKeyPem: string;
  privateKeyPem: string;
  publicKeyBase64Url: string;
}

export interface SigningKeyRecord {
  kid: string;
  publicKeyPem: string;
  privateKeyPemEncrypted?: string;
  publicKeyBase64Url: string;
  status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED';
  createdAt: string;
  activatedAt: string;
  retiredAt?: string;
}

export interface StoredLicenseRecord {
  id: string;
  licenseKey: string;
  customerId: string;
  businessId: string;
  plan: 'starter' | 'standard' | 'professional' | 'enterprise';
  billingCycle: 'MONTHLY' | 'YEARLY' | 'LIFETIME';
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED';
  issuedAt: string;
  expiresAt: string;
  maxDevices: number;
  maxBranches: number;
  maxUsers: number;
  features: string[];
  offlineGraceDays: number;
  kid: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  createdAt: string;
}

export interface BusinessRecord {
  id: string;
  customerId: string;
  name: string;
  vertical: 'grocery' | 'general_retail' | 'pharmacy' | 'boutique' | 'restaurant' | 'trade_electronics';
  createdAt: string;
}

export interface LicenseDeviceRecord {
  id: string;
  licenseId: string;
  deviceId: string;
  deviceName: string;
  platform?: string;
  appVersion?: string;
  syncToken?: string;
  isActive: boolean;
  activatedAt: string;
  lastSeenAt: string;
}

export interface AuditLogRecord {
  id: string;
  timestamp: string;
  actor: string;
  eventType: string;
  licenseId?: string;
  deviceId?: string;
  details?: Record<string, unknown>;
}

export interface CreateCustomerDTO {
  name: string;
  email: string;
  phone: string;
  city: string;
}

export interface UpdateCustomerDTO {
  name?: string;
  email?: string;
  phone?: string;
  city?: string;
}

export interface CreateBusinessDTO {
  customerId: string;
  name: string;
  vertical: 'grocery' | 'general_retail' | 'pharmacy' | 'boutique' | 'restaurant' | 'trade_electronics';
}

export interface UpdateBusinessDTO {
  name?: string;
  vertical?: 'grocery' | 'general_retail' | 'pharmacy' | 'boutique' | 'restaurant' | 'trade_electronics';
}

export interface CreateLicenseDTO {
  customerId: string;
  businessId: string;
  businessType?: 'restaurant' | 'grocery' | 'boutique' | 'pharmacy' | 'trade_electronics' | 'general_retail';
  plan: 'starter' | 'standard' | 'professional' | 'enterprise';
  billingCycle?: 'MONTHLY' | 'YEARLY' | 'LIFETIME';
  expiresAt: string;
  maxDevices: number;
  maxBranches: number;
  maxUsers: number;
  features?: string[];
  optionalAddons?: string[];
  offlineGraceDays?: number;
  notes?: string;
}

export interface UpdateLicenseDTO {
  plan?: 'starter' | 'standard' | 'professional' | 'enterprise';
  billingCycle?: 'MONTHLY' | 'YEARLY' | 'LIFETIME';
  expiresAt?: string;
  maxDevices?: number;
  maxBranches?: number;
  maxUsers?: number;
  features?: string[];
  businessType?: 'restaurant' | 'grocery' | 'boutique' | 'pharmacy' | 'trade_electronics' | 'general_retail';
  optionalAddons?: string[];
  offlineGraceDays?: number;
  notes?: string;
}

