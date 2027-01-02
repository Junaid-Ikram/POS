import * as crypto from 'node:crypto';
import { generateActivationCode } from '../format/generator.ts';
import { generateEd25519Keypair, signLicense, signLease } from '../signing/signer.ts';
import { canonicalizeJson } from '../../../licensing-client/src/canonicalization/jcs.ts';
import { resolveFeaturesForBusinessType, type BusinessType } from '../features/business-type-mapping.ts';
import type {
  ActivateDeviceDTO,
  AuditLogRecord,
  BusinessRecord,
  CreateBusinessDTO,
  CreateCustomerDTO,
  CreateLicenseDTO,
  CustomerRecord,
  GeneratedKeypair,
  LicenseDeviceRecord,
  StoredLicenseRecord,
  UpdateBusinessDTO,
  UpdateCustomerDTO,
  UpdateLicenseDTO
} from '../types.ts';
import {
  CROCKFORD_ALPHABET,
  DeviceSeatLimitExceededError,
  LicensingError,
  computeAirgapPinCommitmentHash,
  encodeOfflineActivationBundle,
  parseAirgapLeaseChallenge,
  parseOfflineActivationRequest,
  signStoreInvoiceKeyCertificate,
  type AirgapExtensionTierDays,
  type AirgapLeaseChallengePayload,
  type AirgapVerifierSlot,
  type LicensePayload,
  type OfflineActivationBundle,
  type SignedLicenseArtifact,
  type LeasePayload,
  type SignedLeaseArtifact,
  type TrustedPublicKey
} from '../../../licensing-client/src/index.ts';
import { PersistentAuthorityRepository } from '../database/persistent-repository.ts';
import type { LicenseAuthorityRepository } from '../database/repository.ts';

export class LicenseAuthorityService {
  private repository: LicenseAuthorityRepository;
  private keys: Map<string, GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }> = new Map();
  private licenses: Map<string, StoredLicenseRecord> = new Map();
  private licenseKeysIndex: Map<string, string> = new Map();
  private devices: Map<string, LicenseDeviceRecord> = new Map();
  private customers: Map<string, CustomerRecord> = new Map();
  private businesses: Map<string, BusinessRecord> = new Map();
  private auditLogs: AuditLogRecord[] = [];
  private redeemedChallengeIds: Set<string> = new Set();
  private highestApprovedAirgapCounter: Map<string, number> = new Map();
  private activeKid: string;

  constructor(initialKid: string = 'bmt_key_2026_01', repository?: LicenseAuthorityRepository) {
    this.repository = repository || new PersistentAuthorityRepository();
    this.activeKid = initialKid;

    // Load persisted state
    this.initializeFromRepository(initialKid);
  }

  private initializeFromRepository(initialKid: string): void {
    // 1. Hydrate state from repository if available
    if ((this.repository as any).getState) {
      const state = (this.repository as any).getState();
      for (const k of state.keys || []) {
        this.keys.set(k.kid, k);
      }
      for (const lic of state.licenses || []) {
        this.licenses.set(lic.id, lic);
        this.licenseKeysIndex.set(lic.licenseKey, lic.id);
      }
      for (const dev of state.devices || []) {
        this.devices.set(`${dev.licenseId}:${dev.deviceId}`, dev);
      }
      for (const cust of state.customers || []) {
        this.customers.set(cust.id, cust);
      }
      for (const biz of state.businesses || []) {
        this.businesses.set(biz.id, biz);
      }
      if (state.auditLogs) {
        this.auditLogs = [...state.auditLogs];
        for (const entry of this.auditLogs) {
          if (entry.eventType === 'AIRGAP_EXTENSION_APPROVED' && entry.licenseId && entry.deviceId) {
            const cid = String(entry.details?.challengeId || '');
            const cnt = Number(entry.details?.counter || 0);
            if (cid) this.redeemedChallengeIds.add(cid);
            if (cnt > 0) {
              const dk = `${entry.licenseId}:${entry.deviceId}`;
              this.highestApprovedAirgapCounter.set(dk, Math.max(this.highestApprovedAirgapCounter.get(dk) || 0, cnt));
            }
          }
        }
      }
    }

    // 2. Preserve the latest ACTIVE signing key across server restarts (fixes key rotation revert)
    let persistedActiveKid: string | null = null;
    for (const k of this.keys.values()) {
      if (k.status === 'ACTIVE') {
        persistedActiveKid = k.kid;
      }
    }

    if (persistedActiveKid) {
      this.activeKid = persistedActiveKid;
    } else if (this.keys.size === 0 || !this.keys.has(initialKid)) {
      const initialKeypair = generateEd25519Keypair(initialKid);
      this.keys.set(initialKid, { ...initialKeypair, status: 'ACTIVE' });
      this.repository.saveKey({ ...initialKeypair, status: 'ACTIVE' });
      this.activeKid = initialKid;
    }
  }

  private deriveDeviceSyncToken(licenseId: string, deviceId: string): string {
    const activeKey = this.keys.get(this.activeKid) || Array.from(this.keys.values())[0];
    const secretMaterial = activeKey?.privateKeyPem || 'billmate_sync_authority_secret';
    return crypto
      .createHmac('sha256', secretMaterial)
      .update(`sync_token_v1:${licenseId}:${deviceId}`)
      .digest('hex');
  }

  private resolveAuthorityAirgapSecretMaterial(): string {
    const rootKey = this.keys.get('bmt_key_2026_01') || Array.from(this.keys.values())[0];
    if (!rootKey?.privateKeyPem) {
      throw new LicensingError('Authority private key material unavailable for air-gap derivation.', 'KEY_UNAVAILABLE');
    }
    return rootKey.privateKeyPem;
  }

  /**
   * Derives an 8-character (XXXX-XXXX) Crockford Base32 offline extension PIN on the Authority Server ONLY
   * using server-held private key material. Never exported to or reproducible by licensing-client.
   */
  public deriveServerAirgapExtensionPin(
    licenseId: string,
    deviceId: string,
    counter: number,
    daysTier: AirgapExtensionTierDays
  ): { raw8: string; formatted: string } {
    const masterSecret = this.resolveAuthorityAirgapSecretMaterial();
    const deviceSeed = crypto
      .createHmac('sha256', masterSecret)
      .update(`BMT_AIRGAP_SERVER_SEED_V2:${licenseId.trim()}:${deviceId.trim()}`)
      .digest();

    const pinDigest = crypto
      .createHmac('sha256', deviceSeed)
      .update(`BMT_AIRGAP_PIN_SLOT_V2:${licenseId.trim()}:${deviceId.trim()}:${counter}:${daysTier}`)
      .digest();

    let raw8 = '';
    for (let i = 0; i < 8; i++) {
      const word = pinDigest.readUInt16BE(i * 2);
      raw8 += CROCKFORD_ALPHABET[word % CROCKFORD_ALPHABET.length];
    }
    return {
      raw8,
      formatted: `${raw8.slice(0, 4)}-${raw8.slice(4, 8)}`
    };
  }

  /**
   * Builds the one-way SHA-256 commitment table embedded inside Ed25519-signed license & lease artifacts
   * so an air-gapped POS terminal can verify an 8-character PIN offline with zero shared secrets.
   */
  private buildAirgapVerifierTable(
    licenseId: string,
    deviceId: string,
    maxSlots: number = 48
  ): Record<string, AirgapVerifierSlot> {
    const table: Record<string, AirgapVerifierSlot> = {};
    for (let counter = 1; counter <= maxSlots; counter++) {
      const p7 = this.deriveServerAirgapExtensionPin(licenseId, deviceId, counter, 7).raw8;
      const p14 = this.deriveServerAirgapExtensionPin(licenseId, deviceId, counter, 14).raw8;
      const p30 = this.deriveServerAirgapExtensionPin(licenseId, deviceId, counter, 30).raw8;
      table[String(counter)] = {
        d7: computeAirgapPinCommitmentHash(licenseId, deviceId, counter, 7, p7),
        d14: computeAirgapPinCommitmentHash(licenseId, deviceId, counter, 14, p14),
        d30: computeAirgapPinCommitmentHash(licenseId, deviceId, counter, 30, p30)
      };
    }
    return table;
  }


  public getTrustedPublicKeyRegistry(): Record<string, TrustedPublicKey> {
    const registry: Record<string, TrustedPublicKey> = {};
    for (const [kid, keyRecord] of this.keys.entries()) {
      if (keyRecord.status === 'ACTIVE' || keyRecord.status === 'RETIRING') {
        registry[kid] = {
          publicKey: keyRecord.publicKeyBase64Url,
          status: keyRecord.status
        };
      }
    }
    return registry;
  }

  /**
   * Counter-certifies a licensed business's Ed25519 Invoice Signing Public Key so any smartphone
   * or offline terminal verifying a signed A4 paper invoice can cryptographically confirm the
   * store key belongs to a genuine Billmate-licensed merchant.
   */
  public certifyStoreInvoiceSigningKey(params: {
    licenseId: string;
    deviceId: string;
    syncToken?: string;
    storeKeyId: string;
    storePublicKeyRawBase64Url: string;
  }): { licenseKey: string; businessId: string; authorityKeyId: string; authorityCertificateBase64Url: string } {
    this.authorizeSyncDevice(params.licenseId, params.deviceId, params.syncToken);
    const lic = this.licenses.get(params.licenseId);
    if (!lic) {
      throw new LicensingError('License not found for key certification.', 'NOT_FOUND');
    }
    const activeKey = this.keys.get(this.activeKid) || Array.from(this.keys.values())[0];
    if (!activeKey?.privateKeyPem) {
      throw new LicensingError('Authority active signing key unavailable.', 'NO_ACTIVE_KEY');
    }
    const cert = signStoreInvoiceKeyCertificate({
      authorityPrivateKeyPem: activeKey.privateKeyPem,
      licenseKey: lic.licenseKey,
      businessId: lic.businessId,
      storeKeyId: params.storeKeyId,
      storePublicKeyRawBase64Url: params.storePublicKeyRawBase64Url
    });
    return {
      licenseKey: lic.licenseKey,
      businessId: lic.businessId,
      authorityKeyId: activeKey.kid,
      authorityCertificateBase64Url: cert
    };
  }

  public createLicense(dto: CreateLicenseDTO, actor: string = 'SYSTEM_ADMIN'): {
    license: StoredLicenseRecord;
    signedArtifact: SignedLicenseArtifact;
  } {
    const licenseId = `lic_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const licenseKey = generateActivationCode();
    const now = new Date().toISOString();

    // Dynamically resolve customer & business — MUST exist, never hardcode
    const customer = this.customers.get(dto.customerId);
    if (!customer) {
      throw new LicensingError(`Customer record '${dto.customerId}' not found. Cannot issue license without a valid customer.`, 'CUSTOMER_NOT_FOUND');
    }
    const business = this.businesses.get(dto.businessId);
    if (!business) {
      throw new LicensingError(`Business record '${dto.businessId}' not found. Cannot issue license without a valid business/outlet.`, 'BUSINESS_NOT_FOUND');
    }

    // If an explicit businessType is chosen when issuing the license, bind the outlet's vertical to it
    // so business.vertical, payload.business_type, and payload.features never diverge!
    if (dto.businessType) {
      const normalizedType = dto.businessType.toLowerCase() as BusinessType;
      if (business.vertical !== normalizedType) {
        const prevVertical = business.vertical;
        business.vertical = normalizedType;
        this.businesses.set(business.id, business);
        this.repository.saveBusiness(business);
        this.logEvent(actor, 'BUSINESS_TYPE_REASSIGNED', licenseId, undefined, {
          businessId: business.id,
          previousVertical: prevVertical,
          newVertical: normalizedType
        });
      }
    }

    // Auto-resolve features (or merge with explicit businessType if features didn't match it)
    const effectiveBusinessType = ((dto.businessType || business.vertical || 'general_retail').toLowerCase()) as BusinessType;
    let finalFeatures = dto.features;
    if (!finalFeatures || finalFeatures.length === 0) {
      finalFeatures = resolveFeaturesForBusinessType(effectiveBusinessType, dto.optionalAddons || []);
    } else if (dto.businessType && !finalFeatures.includes(effectiveBusinessType)) {
      const preservedAddonIds = ['fbr_integration', 'multi_branch', 'purchasing'];
      const extraAddons = Array.from(new Set([...(dto.optionalAddons || []), ...finalFeatures.filter((f) => preservedAddonIds.includes(f))]));
      finalFeatures = resolveFeaturesForBusinessType(effectiveBusinessType, extraAddons);
    }

    const storedRecord: StoredLicenseRecord = {
      id: licenseId,
      licenseKey,
      customerId: dto.customerId,
      businessId: dto.businessId,
      plan: dto.plan,
      billingCycle: dto.billingCycle || 'YEARLY',
      status: 'ACTIVE',
      issuedAt: now,
      expiresAt: dto.expiresAt,
      maxDevices: dto.maxDevices,
      maxBranches: dto.maxBranches,
      maxUsers: dto.maxUsers,
      features: finalFeatures,
      offlineGraceDays: dto.offlineGraceDays || 30,
      kid: this.activeKid,
      notes: dto.notes,
      createdAt: now,
      updatedAt: now
    };

    this.licenses.set(licenseId, storedRecord);
    this.licenseKeysIndex.set(licenseKey, licenseId);
    this.repository.saveLicense(storedRecord);

    const activeKey = this.keys.get(this.activeKid);
    if (!activeKey) {
      throw new LicensingError('No active signing key configured.', 'NO_ACTIVE_KEY');
    }

    const payload: LicensePayload = {
      schema_version: 1,
      license_id: storedRecord.id,
      license_key: storedRecord.licenseKey,
      product: 'billmate',
      customer_id: storedRecord.customerId,
      customer_name: customer.name,
      business_id: storedRecord.businessId,
      business_name: business.name,
      business_type: business.vertical,
      city: customer.city,
      plan: storedRecord.plan,
      billing_cycle: storedRecord.billingCycle,
      status: storedRecord.status,
      issued_at: storedRecord.issuedAt,
      expires_at: storedRecord.expiresAt,
      max_devices: storedRecord.maxDevices,
      max_branches: storedRecord.maxBranches,
      max_users: storedRecord.maxUsers,
      features: storedRecord.features,
      offline_grace_days: storedRecord.offlineGraceDays,
      notes: storedRecord.notes
    };

    const signedArtifact = signLicense(payload, activeKey.privateKeyPem, this.activeKid);

    this.logEvent(actor, 'LICENSE_CREATED', licenseId, undefined, { plan: dto.plan, key: licenseKey });

    return {
      license: storedRecord,
      signedArtifact
    };
  }

  public activateDevice(dto: ActivateDeviceDTO, actor: string = 'CLIENT_ACTIVATION'): {
    licenseArtifact: SignedLicenseArtifact;
    leaseArtifact: SignedLeaseArtifact;
    deviceRecord: LicenseDeviceRecord;
    syncToken: string;
  } {
    const licenseId = this.licenseKeysIndex.get(dto.licenseKey);
    if (!licenseId) {
      throw new LicensingError('Invalid activation key. Please check the code and try again.', 'INVALID_LICENSE_KEY');
    }

    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError('License record not found.', 'LICENSE_NOT_FOUND');
    }

    if (license.status !== 'ACTIVE') {
      throw new LicensingError(`This license is currently ${license.status.toLowerCase()}.`, 'LICENSE_INACTIVE');
    }

    const deviceKey = `${licenseId}:${dto.deviceId}`;
    const existingDevice = this.devices.get(deviceKey);

    let activeOtherDevicesCount = 0;
    for (const [key, dev] of this.devices.entries()) {
      if (key.startsWith(`${licenseId}:`) && dev.isActive && dev.deviceId !== dto.deviceId) {
        activeOtherDevicesCount++;
      }
    }

    if (activeOtherDevicesCount >= license.maxDevices) {
      throw new DeviceSeatLimitExceededError(license.maxDevices, activeOtherDevicesCount);
    }


    const now = new Date().toISOString();
    const syncToken = this.deriveDeviceSyncToken(licenseId, dto.deviceId);
    const deviceRecord: LicenseDeviceRecord = existingDevice || {
      id: `dev_rec_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      licenseId,
      deviceId: dto.deviceId,
      deviceName: dto.deviceName,
      platform: dto.platform,
      appVersion: dto.appVersion,
      syncToken,
      isActive: true,
      activatedAt: now,
      lastSeenAt: now
    };

    deviceRecord.deviceName = dto.deviceName || deviceRecord.deviceName;
    deviceRecord.syncToken = syncToken;
    deviceRecord.lastSeenAt = now;
    deviceRecord.isActive = true;
    this.devices.set(deviceKey, deviceRecord);
    this.repository.saveDevice(deviceRecord);

    const activeKey = this.keys.get(license.kid) || this.keys.get(this.activeKid);
    if (!activeKey) {
      throw new LicensingError('Signing key not available.', 'KEY_UNAVAILABLE');
    }

    // Dynamically resolve customer & business — MUST exist, never hardcode
    const customer = this.customers.get(license.customerId);
    if (!customer) {
      throw new LicensingError(`Customer record '${license.customerId}' not found. Cannot activate device without a valid customer.`, 'CUSTOMER_NOT_FOUND');
    }
    const business = this.businesses.get(license.businessId);
    if (!business) {
      throw new LicensingError(`Business record '${license.businessId}' not found. Cannot activate device without a valid business/outlet.`, 'BUSINESS_NOT_FOUND');
    }

    const airgapVerifiers = this.buildAirgapVerifierTable(licenseId, dto.deviceId, 48);

    const payload: LicensePayload = {
      schema_version: 1,
      license_id: license.id,
      license_key: license.licenseKey,
      product: 'billmate',
      customer_id: license.customerId,
      customer_name: customer.name,
      business_id: license.businessId,
      business_name: business.name,
      business_type: business.vertical,
      city: customer.city,
      plan: license.plan,
      billing_cycle: license.billingCycle,
      status: license.status,
      issued_at: license.issuedAt,
      expires_at: license.expiresAt,
      max_devices: license.maxDevices,
      max_branches: license.maxBranches,
      max_users: license.maxUsers,
      features: license.features,
      offline_grace_days: license.offlineGraceDays,
      device_binding: {
        device_id: dto.deviceId,
        device_name: dto.deviceName,
        activated_at: deviceRecord.activatedAt
      },
      airgap_verifiers: airgapVerifiers
    };

    const licenseArtifact = signLicense(payload, activeKey.privateKeyPem, activeKey.kid);

    // Generate rolling signed lease certificate (14 days by default)
    const graceDays = license.offlineGraceDays || 14;
    const issuedAt = new Date();
    const validUntil = new Date(issuedAt.getTime() + graceDays * 86400000);
    const leasePayload: LeasePayload = {
      license_id: licenseId,
      device_id: dto.deviceId,
      lease_id: `lse_${crypto.randomBytes(8).toString('hex')}`,
      issued_at: issuedAt.toISOString(),
      valid_until: validUntil.toISOString(),
      grace_days: graceDays,
      max_offline_hours: graceDays * 24,
      nonce: crypto.randomBytes(16).toString('hex'),
      airgap_verifiers: airgapVerifiers
    };
    const leaseArtifact = signLease(leasePayload, activeKey.privateKeyPem, activeKey.kid);

    this.logEvent(actor, 'DEVICE_ACTIVATED', licenseId, dto.deviceId, { deviceName: dto.deviceName });

    return {
      licenseArtifact,
      leaseArtifact,
      deviceRecord,
      syncToken
    };
  }

  public renewLease(licenseId: string, deviceId: string, clientNonce?: string): SignedLeaseArtifact {
    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError('License not found on this License Authority.', 'NOT_FOUND');
    }

    const nowMs = Date.now();
    if (license.status === 'ACTIVE' && new Date(license.expiresAt).getTime() <= nowMs) {
      license.status = 'EXPIRED';
      this.repository.saveLicense(license);
    }

    if (license.status === 'REVOKED') {
      throw new LicensingError('License has been revoked by the authority.', 'LICENSE_REVOKED');
    }
    if (license.status === 'SUSPENDED') {
      throw new LicensingError('License has been suspended.', 'LICENSE_SUSPENDED');
    }
    if (license.status === 'EXPIRED' || new Date(license.expiresAt).getTime() <= nowMs) {
      throw new LicensingError('License subscription has expired.', 'LICENSE_EXPIRED');
    }

    const deviceKey = `${licenseId}:${deviceId}`;
    const dev = this.devices.get(deviceKey);
    if (!dev || !dev.isActive) {
      throw new LicensingError('Device is not registered or is deactivated.', 'DEVICE_DEACTIVATED');
    }

    // Update lastSeenAt
    dev.lastSeenAt = new Date(nowMs).toISOString();
    this.repository.saveDevice(dev);

    const activeKey = this.keys.get(this.activeKid);
    if (!activeKey) {
      throw new LicensingError(`Active signing key ${this.activeKid} not found.`, 'INTERNAL_ERROR');
    }

    const graceDays = license.offlineGraceDays || 14;
    const issuedAt = new Date(nowMs);
    const clampedValidUntilMs = Math.min(
      new Date(license.expiresAt).getTime(),
      issuedAt.getTime() + graceDays * 86400000
    );
    const validUntil = new Date(clampedValidUntilMs);

    const payload: LeasePayload = {
      license_id: licenseId,
      device_id: deviceId,
      lease_id: `lse_${crypto.randomBytes(8).toString('hex')}`,
      issued_at: issuedAt.toISOString(),
      valid_until: validUntil.toISOString(),
      grace_days: graceDays,
      max_offline_hours: graceDays * 24,
      nonce: clientNonce || crypto.randomBytes(16).toString('hex'),
      airgap_verifiers: this.buildAirgapVerifierTable(licenseId, deviceId, 48)
    };

    const leaseArtifact = signLease(payload, activeKey.privateKeyPem, activeKey.kid);

    this.logEvent('CLIENT_LEASE_RENEWAL', 'LEASE_RENEWED', licenseId, deviceId, {
      leaseId: payload.lease_id,
      validUntil: payload.valid_until
    });

    return leaseArtifact;
  }

  public deactivateDevice(licenseId: string, deviceId: string, actor: string = 'SYSTEM_ADMIN'): boolean {
    const deviceKey = `${licenseId}:${deviceId}`;
    const dev = this.devices.get(deviceKey);
    if (dev) {
      dev.isActive = false;
      this.repository.saveDevice(dev);
      this.logEvent(actor, 'DEVICE_DEACTIVATED', licenseId, deviceId);
      return true;
    }
    return false;
  }

  public validateHeartbeat(licenseId: string, deviceId: string): {
    status: string;
    validatedUntil: string;
    requiresArtifactUpdate: boolean;
    plan: 'starter' | 'standard' | 'professional' | 'enterprise';
    maxDevices: number;
    maxBranches: number;
    maxUsers: number;
    features: string[];
    expiresAt: string;
    syncToken?: string;
    licenseArtifact?: SignedLicenseArtifact;
  } {
    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError('License not found.', 'NOT_FOUND');
    }

    const nowMs = Date.now();
    let effectiveStatus = license.status;
    if (effectiveStatus === 'ACTIVE' && new Date(license.expiresAt).getTime() < nowMs) {
      effectiveStatus = 'EXPIRED';
      license.status = 'EXPIRED';
      this.repository.saveLicense(license);
    }

    const deviceKey = `${licenseId}:${deviceId}`;
    const dev = this.devices.get(deviceKey);
    let syncToken: string | undefined;
    let updatedArtifact: SignedLicenseArtifact | undefined;

    if (dev) {
      if (!dev.isActive) {
        return {
          status: 'REVOKED',
          validatedUntil: new Date(nowMs).toISOString(),
          requiresArtifactUpdate: false,
          plan: license.plan,
          maxDevices: license.maxDevices,
          maxBranches: license.maxBranches,
          maxUsers: license.maxUsers,
          features: license.features,
          expiresAt: license.expiresAt
        };
      }
      dev.lastSeenAt = new Date().toISOString();
      if (!dev.syncToken) {
        dev.syncToken = this.deriveDeviceSyncToken(licenseId, deviceId);
      }
      syncToken = dev.syncToken;
      this.repository.saveDevice(dev);

      // Re-sign updated artifact if plan/seats/features were upgraded by admin
      const customer = this.customers.get(license.customerId);
      const business = this.businesses.get(license.businessId);
      const activeKey = this.keys.get(this.activeKid) || this.keys.get(license.kid);
      if (customer && business && activeKey && effectiveStatus === 'ACTIVE') {
        updatedArtifact = signLicense({
          schema_version: 1,
          license_id: license.id,
          license_key: license.licenseKey,
          product: 'billmate',
          customer_id: license.customerId,
          customer_name: customer.name,
          business_id: license.businessId,
          business_name: business.name,
          business_type: business.vertical,
          city: customer.city,
          plan: license.plan,
          billing_cycle: license.billingCycle,
          status: effectiveStatus,
          issued_at: license.issuedAt,
          expires_at: license.expiresAt,
          max_devices: license.maxDevices,
          max_branches: license.maxBranches,
          max_users: license.maxUsers,
          features: license.features,
          offline_grace_days: license.offlineGraceDays,
          device_binding: {
            device_id: dev.deviceId,
            device_name: dev.deviceName,
            activated_at: dev.activatedAt
          },
          airgap_verifiers: this.buildAirgapVerifierTable(license.id, dev.deviceId, 48)
        }, activeKey.privateKeyPem, activeKey.kid);
      }
    }

    const next30Days = new Date(nowMs + 86400000 * 30).toISOString();

    return {
      status: effectiveStatus,
      validatedUntil: next30Days,
      requiresArtifactUpdate: Boolean(updatedArtifact),
      plan: license.plan,
      maxDevices: license.maxDevices,
      maxBranches: license.maxBranches,
      maxUsers: license.maxUsers,
      features: license.features,
      expiresAt: license.expiresAt,
      syncToken,
      licenseArtifact: updatedArtifact
    };
  }

  /**
   * Validates that a terminal device is actively authorized under a valid, non-revoked license
   * before allowing Central Sync Relay push/pull operations.
   */
  public authorizeSyncDevice(licenseId: string, deviceId: string, providedSyncToken?: string): {
    licenseId: string;
    businessId: string;
  } {
    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError('License not found.', 'NOT_FOUND');
    }
    if (license.status !== 'ACTIVE') {
      throw new LicensingError(`License is ${license.status}. Synchronization denied.`, `LICENSE_${license.status}`);
    }
    if (new Date(license.expiresAt).getTime() < Date.now()) {
      throw new LicensingError('License has expired. Synchronization denied.', 'LICENSE_EXPIRED');
    }

    const deviceKey = `${licenseId}:${deviceId}`;
    const dev = this.devices.get(deviceKey);
    if (!dev || !dev.isActive) {
      throw new LicensingError('Terminal device is not activated for this license.', 'DEVICE_UNAUTHORIZED');
    }

    if (providedSyncToken && dev.syncToken) {
      const providedBuf = Buffer.from(providedSyncToken.trim(), 'utf-8');
      const expectedBuf = Buffer.from(dev.syncToken, 'utf-8');
      if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
        throw new LicensingError('Invalid device sync authentication token.', 'DEVICE_UNAUTHORIZED');
      }
    }

    dev.lastSeenAt = new Date().toISOString();
    this.repository.saveDevice(dev);

    return {
      licenseId: license.id,
      businessId: license.businessId
    };
  }

  public setLicenseStatus(
    licenseId: string,
    status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED',
    actor: string = 'SYSTEM_ADMIN'
  ): void {
    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError('License not found.', 'NOT_FOUND');
    }
    const previousStatus = license.status;
    license.status = status;
    license.updatedAt = new Date().toISOString();
    this.repository.saveLicense(license);
    this.logEvent(actor, `LICENSE_STATUS_CHANGED`, licenseId, undefined, { from: previousStatus, to: status });
  }

  public rotateSigningKey(newKid: string, actor: string = 'SYSTEM_ADMIN'): GeneratedKeypair {
    const currentKey = this.keys.get(this.activeKid);
    if (currentKey) {
      currentKey.status = 'RETIRING';
      this.repository.saveKey(currentKey);
    }

    const newKeypair = generateEd25519Keypair(newKid);
    this.keys.set(newKid, { ...newKeypair, status: 'ACTIVE' });
    this.repository.saveKey({ ...newKeypair, status: 'ACTIVE' });
    this.activeKid = newKid;

    this.logEvent(actor, 'KEY_ROTATED', undefined, undefined, { newKid, previousKid: currentKey?.kid });
    return newKeypair;
  }

  public getDashboardOverview() {
    let activeLicenses = 0;
    let expiringSoon = 0;
    let expired = 0;
    let revoked = 0;
    const now = Date.now();
    const thirtyDaysAhead = now + 86400000 * 30;

    for (const lic of this.licenses.values()) {
      if (lic.status === 'REVOKED') revoked++;
      else if (lic.status === 'EXPIRED') expired++;
      else if (lic.status === 'ACTIVE') {
        activeLicenses++;
        const exp = new Date(lic.expiresAt).getTime();
        if (exp > now && exp <= thirtyDaysAhead) {
          expiringSoon++;
        }
      }
    }

    let activeDevices = 0;
    for (const dev of this.devices.values()) {
      if (dev.isActive) activeDevices++;
    }

    return {
      totalLicenses: this.licenses.size,
      activeLicenses,
      expiringSoon,
      expired,
      revoked,
      activeDevices,
      totalCustomers: this.customers.size,
      totalBusinesses: this.businesses.size,
      activeSigningKey: this.activeKid
    };
  }

  public getAllLicenses(): StoredLicenseRecord[] {
    return Array.from(this.licenses.values());
  }

  public getLicenseById(licenseId: string): StoredLicenseRecord | undefined {
    return this.licenses.get(licenseId);
  }

  public getAllDevices(): LicenseDeviceRecord[] {
    return Array.from(this.devices.values());
  }

  public getDevicesForLicense(licenseId: string): LicenseDeviceRecord[] {
    const result: LicenseDeviceRecord[] = [];
    for (const [key, dev] of this.devices.entries()) {
      if (key.startsWith(`${licenseId}:`)) {
        result.push(dev);
      }
    }
    return result;
  }

  public getAllCustomers(): CustomerRecord[] {
    return Array.from(this.customers.values());
  }

  public createCustomer(dto: CreateCustomerDTO, actor: string = 'SYSTEM_ADMIN'): CustomerRecord {
    const id = `cust_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const now = new Date().toISOString();
    const customer: CustomerRecord = {
      id,
      name: (dto.name || '').trim(),
      email: (dto.email || '').trim(),
      phone: (dto.phone || '').trim(),
      city: (dto.city || 'Lahore').trim(),
      createdAt: now
    };
    this.customers.set(id, customer);
    this.repository.saveCustomer(customer);
    this.logEvent(actor, 'CUSTOMER_CREATED', undefined, undefined, { customerId: id, name: customer.name });
    return customer;
  }

  public getAllBusinesses(): BusinessRecord[] {
    return Array.from(this.businesses.values());
  }

  public createBusiness(dto: CreateBusinessDTO, actor: string = 'SYSTEM_ADMIN'): BusinessRecord {
    const id = `biz_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const now = new Date().toISOString();
    const business: BusinessRecord = {
      id,
      customerId: dto.customerId,
      name: dto.name.trim(),
      vertical: dto.vertical,
      createdAt: now
    };
    this.businesses.set(id, business);
    this.repository.saveBusiness(business);
    this.logEvent(actor, 'BUSINESS_CREATED', undefined, undefined, { businessId: id, name: business.name });
    return business;
  }

  public updateCustomer(customerId: string, dto: UpdateCustomerDTO, actor: string = 'SYSTEM_ADMIN'): CustomerRecord {
    const existing = this.customers.get(customerId);
    if (!existing) {
      throw new LicensingError(`Customer '${customerId}' not found.`, 'CUSTOMER_NOT_FOUND');
    }
    if (dto.name !== undefined) existing.name = dto.name.trim();
    if (dto.email !== undefined) existing.email = dto.email.trim();
    if (dto.phone !== undefined) existing.phone = dto.phone.trim();
    if (dto.city !== undefined) existing.city = dto.city.trim();

    this.customers.set(customerId, existing);
    this.repository.saveCustomer(existing);
    this.logEvent(actor, 'CUSTOMER_UPDATED', undefined, undefined, { customerId, name: existing.name });
    return existing;
  }

  public deleteLicense(licenseId: string, actor: string = 'SYSTEM_ADMIN', force: boolean = false): boolean {
    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError(`License '${licenseId}' not found.`, 'NOT_FOUND');
    }
    if (license.status === 'ACTIVE' && !force) {
      throw new LicensingError(
        'Cannot delete an ACTIVE license without revoking it first (or confirming forced revocation).',
        'LICENSE_ACTIVE'
      );
    }

    for (const key of Array.from(this.devices.keys())) {
      if (key.startsWith(`${licenseId}:`)) {
        this.devices.delete(key);
      }
    }
    this.repository.deleteDevicesForLicense?.(licenseId);
    this.licenseKeysIndex.delete(license.licenseKey);
    this.licenses.delete(licenseId);
    this.repository.deleteLicense?.(licenseId);
    this.logEvent(actor, 'LICENSE_DELETED', licenseId, undefined, { licenseKey: license.licenseKey, forced: force });
    return true;
  }

  public deleteCustomer(
    customerId: string,
    actor: string = 'SYSTEM_ADMIN',
    force: boolean = false
  ): { deleted: boolean; deletedLicenseIds: string[] } {
    const customer = this.customers.get(customerId);
    if (!customer) {
      throw new LicensingError(`Customer '${customerId}' not found.`, 'CUSTOMER_NOT_FOUND');
    }
    const custLicenses = Array.from(this.licenses.values()).filter((l) => l.customerId === customerId);
    const activeCount = custLicenses.filter((l) => l.status === 'ACTIVE').length;
    if (activeCount > 0 && !force) {
      throw new LicensingError(
        `Customer "${customer.name}" has ${activeCount} active commercial license(s). Revoke the license(s) first or confirm cascade revocation & deletion.`,
        'CUSTOMER_HAS_ACTIVE_LICENSES'
      );
    }

    const deletedLicenseIds: string[] = [];
    for (const lic of custLicenses) {
      this.deleteLicense(lic.id, actor, true);
      deletedLicenseIds.push(lic.id);
    }

    for (const [bizId, biz] of Array.from(this.businesses.entries())) {
      if (biz.customerId === customerId) {
        this.businesses.delete(bizId);
        this.repository.deleteBusiness?.(bizId);
      }
    }
    this.customers.delete(customerId);
    this.repository.deleteCustomer?.(customerId);
    this.logEvent(actor, 'CUSTOMER_DELETED', undefined, undefined, {
      customerId,
      customerName: customer.name,
      deletedLicenseCount: deletedLicenseIds.length,
      forced: force
    });
    return { deleted: true, deletedLicenseIds };
  }

  public updateBusiness(businessId: string, dto: UpdateBusinessDTO, actor: string = 'SYSTEM_ADMIN'): BusinessRecord {
    const existing = this.businesses.get(businessId);
    if (!existing) {
      throw new LicensingError(`Business outlet '${businessId}' not found.`, 'BUSINESS_NOT_FOUND');
    }
    const prevVertical = existing.vertical;
    if (dto.name !== undefined) existing.name = dto.name.trim();
    if (dto.vertical !== undefined) existing.vertical = dto.vertical;

    this.businesses.set(businessId, existing);
    this.repository.saveBusiness(existing);

    // Zero-data-loss business type reassignment: propagate new business type features to bound licenses
    if (dto.vertical !== undefined && dto.vertical !== prevVertical) {
      const now = new Date().toISOString();
      const preservedAddonIds = ['fbr_integration', 'multi_branch', 'purchasing'];
      for (const lic of this.licenses.values()) {
        if (lic.businessId === businessId) {
          const existingAddons = (lic.features || []).filter((f) => preservedAddonIds.includes(f));
          lic.features = resolveFeaturesForBusinessType(existing.vertical as BusinessType, existingAddons);
          lic.updatedAt = now;
          this.licenses.set(lic.id, lic);
          this.repository.saveLicense(lic);
          this.logEvent(actor, 'BUSINESS_TYPE_REASSIGNED', lic.id, undefined, {
            businessId,
            previousVertical: prevVertical,
            newVertical: existing.vertical
          });
        }
      }
    }

    this.logEvent(actor, 'BUSINESS_UPDATED', undefined, undefined, { businessId, name: existing.name, vertical: existing.vertical });
    return existing;
  }

  public deleteBusiness(
    businessId: string,
    actor: string = 'SYSTEM_ADMIN',
    force: boolean = false
  ): { deleted: boolean; deletedLicenseIds: string[] } {
    const business = this.businesses.get(businessId);
    if (!business) {
      throw new LicensingError(`Business outlet '${businessId}' not found.`, 'BUSINESS_NOT_FOUND');
    }
    const bizLicenses = Array.from(this.licenses.values()).filter((l) => l.businessId === businessId);
    const activeCount = bizLicenses.filter((l) => l.status === 'ACTIVE').length;
    if (activeCount > 0 && !force) {
      throw new LicensingError(
        `Outlet "${business.name}" is bound to ${activeCount} active license(s). Revoke the license(s) first or confirm cascade revocation & deletion.`,
        'BUSINESS_HAS_ACTIVE_LICENSES'
      );
    }

    const deletedLicenseIds: string[] = [];
    for (const lic of bizLicenses) {
      this.deleteLicense(lic.id, actor, true);
      deletedLicenseIds.push(lic.id);
    }

    this.businesses.delete(businessId);
    this.repository.deleteBusiness?.(businessId);
    this.logEvent(actor, 'BUSINESS_DELETED', undefined, undefined, {
      businessId,
      businessName: business.name,
      deletedLicenseCount: deletedLicenseIds.length,
      forced: force
    });
    return { deleted: true, deletedLicenseIds };
  }

  public updateLicense(licenseId: string, dto: UpdateLicenseDTO, actor: string = 'SYSTEM_ADMIN'): StoredLicenseRecord {
    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError('License not found.', 'NOT_FOUND');
    }
    if (dto.plan !== undefined) license.plan = dto.plan;
    if (dto.billingCycle !== undefined) license.billingCycle = dto.billingCycle;
    if (dto.expiresAt !== undefined) {
      license.expiresAt = dto.expiresAt;
      if (license.status === 'EXPIRED' && new Date(dto.expiresAt).getTime() > Date.now()) {
        license.status = 'ACTIVE';
      }
    }
    if (dto.maxDevices !== undefined) license.maxDevices = Math.max(1, Number(dto.maxDevices));
    if (dto.maxBranches !== undefined) license.maxBranches = Math.max(1, Number(dto.maxBranches));
    if (dto.maxUsers !== undefined) license.maxUsers = Math.max(1, Number(dto.maxUsers));
    if (dto.offlineGraceDays !== undefined) license.offlineGraceDays = Math.max(1, Number(dto.offlineGraceDays));
    if (dto.notes !== undefined) license.notes = dto.notes;

    if (dto.businessType) {
      const normalizedType = dto.businessType.toLowerCase() as BusinessType;
      const preservedAddonIds = ['fbr_integration', 'multi_branch', 'purchasing'];
      const addons =
        dto.optionalAddons !== undefined
          ? dto.optionalAddons
          : (dto.features || license.features || []).filter((f) => preservedAddonIds.includes(f));
      license.features =
        dto.features && dto.features.length > 0 && dto.features.includes(normalizedType)
          ? dto.features
          : resolveFeaturesForBusinessType(normalizedType, addons);
      const boundBiz = this.businesses.get(license.businessId);
      if (boundBiz && boundBiz.vertical !== normalizedType) {
        const prevVertical = boundBiz.vertical;
        boundBiz.vertical = normalizedType;
        this.businesses.set(boundBiz.id, boundBiz);
        this.repository.saveBusiness(boundBiz);
        this.logEvent(actor, 'BUSINESS_TYPE_REASSIGNED', licenseId, undefined, {
          businessId: boundBiz.id,
          previousVertical: prevVertical,
          newVertical: normalizedType
        });
      }
    } else if (dto.features && dto.features.length > 0) {
      license.features = dto.features;
    }

    license.updatedAt = new Date().toISOString();
    this.licenses.set(licenseId, license);
    this.repository.saveLicense(license);
    this.logEvent(actor, 'LICENSE_UPDATED', licenseId, undefined, {
      plan: license.plan,
      maxDevices: license.maxDevices,
      maxBranches: license.maxBranches,
      maxUsers: license.maxUsers,
      expiresAt: license.expiresAt
    });
    return license;
  }

  /**
   * Generates a complete Ed25519-signed, node-locked Offline Terminal Activation Bundle (.billmate-activation / BMTACT1:...)
   * for air-gapped POS installations that have zero internet access.
   */
  public generateOfflineActivationBundle(
    dto: {
      licenseIdOrKey: string;
      activationRequestCode?: string;
      deviceId?: string;
      deviceName?: string;
      platform?: string;
      appVersion?: string;
    },
    actor: string = 'SYSTEM_ADMIN'
  ): {
    bundle: OfflineActivationBundle;
    encodedBundle: string;
    deviceRecord: LicenseDeviceRecord;
  } {
    const cleanRef = (dto.licenseIdOrKey || '').trim();
    const resolvedLicenseId = this.licenses.has(cleanRef)
      ? cleanRef
      : this.licenseKeysIndex.get(cleanRef.toUpperCase());
    if (!resolvedLicenseId) {
      throw new LicensingError('License ID or Activation Key not found.', 'LICENSE_NOT_FOUND');
    }
    const license = this.licenses.get(resolvedLicenseId)!;

    let deviceId = dto.deviceId?.trim() || '';
    let deviceName = dto.deviceName?.trim() || 'Offline POS Terminal';
    let platform = dto.platform || 'win32';
    let appVersion = dto.appVersion || '1.0.0';

    if (dto.activationRequestCode && dto.activationRequestCode.trim()) {
      const parsedReq = parseOfflineActivationRequest(dto.activationRequestCode.trim());
      deviceId = parsedReq.deviceId;
      deviceName = dto.deviceName?.trim() || parsedReq.deviceName || 'Offline POS Terminal';
      platform = parsedReq.platform || platform;
      appVersion = parsedReq.appVersion || appVersion;
    }

    if (!deviceId) {
      throw new LicensingError(
        'Terminal Device ID or Offline Activation Request Code (BMTREQ1:...) is required to bind an offline terminal.',
        'MISSING_DEVICE_ID'
      );
    }

    const activated = this.activateDevice(
      {
        licenseKey: license.licenseKey,
        deviceId,
        deviceName,
        platform,
        appVersion
      },
      actor
    );

    const bundle: OfflineActivationBundle = {
      v: 1,
      typ: 'BMT_OFFLINE_ACT_BUNDLE',
      bundleId: `act_${crypto.randomBytes(8).toString('hex')}`,
      issuedAt: new Date().toISOString(),
      licenseArtifact: activated.licenseArtifact,
      leaseArtifact: activated.leaseArtifact,
      syncToken: activated.syncToken
    };

    const encodedBundle = encodeOfflineActivationBundle(bundle);
    this.logEvent(actor, 'OFFLINE_ACTIVATION_BUNDLE_ISSUED', license.id, deviceId, {
      bundleId: bundle.bundleId,
      deviceName
    });

    return {
      bundle,
      encodedBundle,
      deviceRecord: activated.deviceRecord
    };
  }

  /**
   * Validates an Air-Gapped WhatsApp / QR Lease Extension Challenge (BMTCHAL1:...) on the Licensing Authority,
   * enforces license status, business identity, terminal registration, expiration, and single-use anti-replay,
   * and issues the challenge-bound 8-character extension PIN (XXXX-XXXX).
   */
  public validateAndApproveAirgapChallenge(
    dto: {
      encodedChallenge: string;
      approvedDays?: AirgapExtensionTierDays;
      notes?: string;
    },
    actor: string = 'SYSTEM_ADMIN'
  ): {
    approved: true;
    extensionPin: string;
    raw8Pin: string;
    grantedDays: AirgapExtensionTierDays;
    challenge: AirgapLeaseChallengePayload;
    businessName: string;
    customerName: string;
    terminalName: string;
    estimatedValidUntil: string;
  } {
    let challenge: AirgapLeaseChallengePayload;
    try {
      challenge = parseAirgapLeaseChallenge(dto.encodedChallenge);
    } catch (err: any) {
      throw new LicensingError(err?.message || 'Invalid QR challenge payload.', 'INVALID_CHALLENGE');
    }

    const nowMs = Date.now();
    const chalExpMs = new Date(challenge.exp).getTime();
    if (!Number.isFinite(chalExpMs) || nowMs > chalExpMs) {
      throw new LicensingError('This offline QR challenge has expired. Ask the store owner to generate a new QR code.', 'CHALLENGE_EXPIRED');
    }

    const license = this.licenses.get(challenge.lid);
    if (!license) {
      throw new LicensingError(`License "${challenge.lid}" was not found on this Authority.`, 'LICENSE_NOT_FOUND');
    }
    if (license.status !== 'ACTIVE') {
      throw new LicensingError(`License is currently ${license.status} and is ineligible for an offline lease extension.`, 'LICENSE_INACTIVE');
    }
    if (new Date(license.expiresAt).getTime() <= nowMs) {
      throw new LicensingError('Master commercial license subscription has expired.', 'LICENSE_EXPIRED');
    }

    if (challenge.bid && challenge.bid !== license.businessId) {
      throw new LicensingError('Challenge business identity does not match the registered business for this license.', 'BUSINESS_MISMATCH');
    }

    const deviceKey = `${license.id}:${challenge.did}`;
    const device = this.devices.get(deviceKey);
    if (!device) {
      throw new LicensingError(`Terminal "${challenge.did}" is not registered under license "${license.id}".`, 'TERMINAL_NOT_REGISTERED');
    }
    if (!device.isActive) {
      throw new LicensingError(`Terminal "${device.deviceName}" (${challenge.did}) has been deactivated and is ineligible for renewal.`, 'DEVICE_DEACTIVATED');
    }

    // Anti-replay checks: reject reused challengeId OR stale/replayed counter
    if (this.redeemedChallengeIds.has(challenge.cid)) {
      throw new LicensingError(`Challenge "${challenge.cid}" has already been processed and cannot be reused.`, 'CHALLENGE_ALREADY_USED');
    }
    const highestCnt = this.highestApprovedAirgapCounter.get(deviceKey) || 0;
    if (challenge.cnt <= highestCnt) {
      throw new LicensingError(
        `Challenge counter #${challenge.cnt} has already been superseded (highest approved: #${highestCnt}). Ask the store owner for the latest QR code.`,
        'CHALLENGE_COUNTER_REPLAYED'
      );
    }
    if (challenge.cnt > 48) {
      throw new LicensingError('Offline air-gap verifier slots (48) exhausted for this lease epoch. Issue a fresh Offline Activation Bundle.', 'SLOTS_EXHAUSTED');
    }

    const grantedDays: AirgapExtensionTierDays =
      dto.approvedDays === 7 || dto.approvedDays === 14 || dto.approvedDays === 30
        ? dto.approvedDays
        : (challenge.reqDays === 7 || challenge.reqDays === 30 ? challenge.reqDays : 14);

    const derived = this.deriveServerAirgapExtensionPin(license.id, challenge.did, challenge.cnt, grantedDays);

    this.redeemedChallengeIds.add(challenge.cid);
    this.highestApprovedAirgapCounter.set(deviceKey, challenge.cnt);
    device.lastSeenAt = new Date(nowMs).toISOString();
    this.repository.saveDevice(device);

    const customer = this.customers.get(license.customerId);
    const business = this.businesses.get(license.businessId);
    const estimatedValidUntil = new Date(
      Math.min(new Date(license.expiresAt).getTime(), nowMs + grantedDays * 86400 * 1000)
    ).toISOString();

    this.logEvent(actor, 'AIRGAP_EXTENSION_APPROVED', license.id, challenge.did, {
      challengeId: challenge.cid,
      counter: challenge.cnt,
      grantedDays,
      estimatedValidUntil,
      notes: dto.notes || ''
    });

    return {
      approved: true,
      extensionPin: derived.formatted,
      raw8Pin: derived.raw8,
      grantedDays,
      challenge,
      businessName: business?.name || challenge.bname || 'Registered Business',
      customerName: customer?.name || 'Customer',
      terminalName: device.deviceName,
      estimatedValidUntil
    };
  }

  /**
   * Signs a time-limited remote database diagnostic inspection or full decrypted SQLite pull grant
   * with the Authority's active Ed25519 private key.
   */
  public signDiagnosticInspectionGrant(
    params: {
      grantId: string;
      licenseId: string;
      deviceId: string;
      grantMode?: 'FULL_SQLITE_PULL' | 'SCOPED_TABLES';
      allowedTables: string[];
      reason: string;
      readOnly?: boolean;
      ttlMinutes?: number;
    },
    actor: string = 'SYSTEM_ADMIN'
  ): {
    kid: string;
    payload: {
      typ: 'BILLMATE-DIAG-GRANT-V1';
      grantId: string;
      licenseId: string;
      deviceId: string;
      grantMode: 'FULL_SQLITE_PULL' | 'SCOPED_TABLES';
      allowedTables: string[];
      readOnly: boolean;
      reason: string;
      issuedBy: string;
      issuedAt: string;
      expiresAt: string;
    };
    signature: string;
  } {
    const activeKey = this.keys.get(this.activeKid) || Array.from(this.keys.values())[0];
    if (!activeKey) {
      throw new LicensingError('No active Ed25519 signing key available.', 'SIGNING_KEY_MISSING');
    }
    const now = Date.now();
    const ttlMs = Math.min(180, Math.max(1, Number(params.ttlMinutes || 30))) * 60 * 1000;
    const grantMode: 'FULL_SQLITE_PULL' | 'SCOPED_TABLES' =
      params.grantMode === 'SCOPED_TABLES' ? 'SCOPED_TABLES' : 'FULL_SQLITE_PULL';
    const payload = {
      typ: 'BILLMATE-DIAG-GRANT-V1' as const,
      grantId: params.grantId,
      licenseId: params.licenseId,
      deviceId: params.deviceId,
      grantMode,
      allowedTables: params.allowedTables,
      readOnly: true,
      reason: params.reason,
      issuedBy: actor,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString()
    };
    const canonical = canonicalizeJson(payload);
    const sig = crypto
      .sign(null, Buffer.from(canonical, 'utf-8'), crypto.createPrivateKey(activeKey.privateKeyPem))
      .toString('base64url');

    this.logEvent(actor, 'REMOTE_DIAGNOSTIC_GRANT_ISSUED', params.licenseId, params.deviceId, {
      grantId: params.grantId,
      grantMode,
      allowedTables: params.allowedTables,
      readOnly: true,
      expiresAt: payload.expiresAt,
      reason: params.reason
    });

    return {
      kid: activeKey.kid,
      payload,
      signature: sig
    };
  }

  /**
   * Signs an authoritative database repair package (`BILLMATE-DB-REPAIR-V1`) with the Authority's active Ed25519 private key.
   * Target POS terminals verify this cryptographic signature + SHA-256 payload hash before creating a safety backup and swapping their encrypted vault.
   */
  public signDatabaseRepairPackage(
    params: {
      repairId: string;
      licenseId: string;
      targetDeviceId: string;
      scope: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
      sha256: string;
      sizeBytes: number;
      preserveRecentTransactions?: boolean;
      sourceGrantPulledAt?: string;
      reason: string;
      ttlHours?: number;
    },
    actor: string = 'SYSTEM_ADMIN'
  ): {
    kid: string;
    payload: {
      typ: 'BILLMATE-DB-REPAIR-V1';
      repairId: string;
      licenseId: string;
      targetDeviceId: string;
      scope: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
      sha256: string;
      sizeBytes: number;
      preserveRecentTransactions: boolean;
      sourceGrantPulledAt: string | null;
      reason: string;
      issuedBy: string;
      issuedAt: string;
      expiresAt: string;
    };
    signature: string;
  } {
    const activeKey = this.keys.get(this.activeKid) || Array.from(this.keys.values())[0];
    if (!activeKey) {
      throw new LicensingError('No active Ed25519 signing key available.', 'SIGNING_KEY_MISSING');
    }
    const license = this.licenses.get(params.licenseId);
    if (!license) {
      throw new LicensingError(`License '${params.licenseId}' not found.`, 'LICENSE_NOT_FOUND');
    }

    const now = Date.now();
    const ttlMs = Math.min(168, Math.max(1, Number(params.ttlHours || 48))) * 3600 * 1000;
    const payload = {
      typ: 'BILLMATE-DB-REPAIR-V1' as const,
      repairId: params.repairId,
      licenseId: params.licenseId,
      targetDeviceId: params.targetDeviceId,
      scope: params.scope,
      sha256: params.sha256.toLowerCase(),
      sizeBytes: params.sizeBytes,
      preserveRecentTransactions: params.preserveRecentTransactions !== false,
      sourceGrantPulledAt: params.sourceGrantPulledAt || null,
      reason: params.reason,
      issuedBy: actor,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString()
    };

    const canonical = canonicalizeJson(payload);
    const sig = crypto
      .sign(null, Buffer.from(canonical, 'utf-8'), crypto.createPrivateKey(activeKey.privateKeyPem))
      .toString('base64url');

    this.logEvent(actor, 'REMOTE_DB_REPAIR_ISSUED', params.licenseId, params.targetDeviceId, {
      repairId: params.repairId,
      scope: params.scope,
      sha256: payload.sha256,
      sizeBytes: payload.sizeBytes,
      preserveRecentTransactions: payload.preserveRecentTransactions,
      reason: params.reason
    });

    return {
      kid: activeKey.kid,
      payload,
      signature: sig
    };
  }

  /**
   * Signs an authoritative inline table cell-patch package (`BILLMATE-DB-CELL-PATCH-V1`) when Super Admin
   * edits rows directly inside the Portal's Browse Tables view without downloading/uploading a .sqlite file
   * (including on scoped table snapshots where no raw .sqlite binary was uploaded).
   */
  public signDatabaseCellPatchPackage(
    params: {
      repairId: string;
      licenseId: string;
      targetDeviceId: string;
      scope: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
      mutations: Array<{
        op: 'UPDATE' | 'DELETE';
        table: string;
        rowid?: number;
        matchColumn?: string;
        matchValue?: string | number | null;
        changes?: Record<string, string | number | null>;
      }>;
      reason: string;
      ttlHours?: number;
    },
    actor: string = 'SYSTEM_ADMIN'
  ): {
    kid: string;
    payload: {
      typ: 'BILLMATE-DB-CELL-PATCH-V1';
      repairId: string;
      licenseId: string;
      targetDeviceId: string;
      scope: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
      sha256: string;
      sizeBytes: number;
      mutations: Array<{
        op: 'UPDATE' | 'DELETE';
        table: string;
        rowid?: number;
        matchColumn?: string;
        matchValue?: string | number | null;
        changes?: Record<string, string | number | null>;
      }>;
      reason: string;
      issuedBy: string;
      issuedAt: string;
      expiresAt: string;
    };
    signature: string;
  } {
    const activeKey = this.keys.get(this.activeKid) || Array.from(this.keys.values())[0];
    if (!activeKey) {
      throw new LicensingError('No active Ed25519 signing key available.', 'SIGNING_KEY_MISSING');
    }
    const license = this.licenses.get(params.licenseId);
    if (!license) {
      throw new LicensingError(`License '${params.licenseId}' not found.`, 'LICENSE_NOT_FOUND');
    }

    const mutationsJson = JSON.stringify(params.mutations);
    const sha256 = crypto.createHash('sha256').update(mutationsJson, 'utf-8').digest('hex');
    const sizeBytes = Buffer.byteLength(mutationsJson, 'utf-8');
    const now = Date.now();
    const ttlMs = Math.min(168, Math.max(1, Number(params.ttlHours || 48))) * 3600 * 1000;

    const payload = {
      typ: 'BILLMATE-DB-CELL-PATCH-V1' as const,
      repairId: params.repairId,
      licenseId: params.licenseId,
      targetDeviceId: params.targetDeviceId,
      scope: params.scope,
      sha256,
      sizeBytes,
      mutations: params.mutations,
      reason: params.reason,
      issuedBy: actor,
      issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString()
    };

    const canonical = canonicalizeJson(payload);
    const sig = crypto
      .sign(null, Buffer.from(canonical, 'utf-8'), crypto.createPrivateKey(activeKey.privateKeyPem))
      .toString('base64url');

    this.logEvent(actor, 'REMOTE_DB_INLINE_PATCH_ISSUED', params.licenseId, params.targetDeviceId, {
      repairId: params.repairId,
      scope: params.scope,
      mutationCount: params.mutations.length,
      sha256,
      reason: params.reason
    });

    return {
      kid: activeKey.kid,
      payload,
      signature: sig
    };
  }

  public generateEmergencyUnlockCode(
    licenseId: string,
    deviceId: string,
    actor: string = 'SYSTEM_ADMIN',
    counter: number = 1,
    daysTier: AirgapExtensionTierDays = 7
  ): {
    code: string;
    validDateUtc: string;
    expiresInHours: number;
    counter: number;
    grantedDays: number;
  } {
    const license = this.licenses.get(licenseId);
    if (!license) {
      throw new LicensingError('License not found.', 'NOT_FOUND');
    }
    const validDateUtc = new Date().toISOString().slice(0, 10);
    const derived = this.deriveServerAirgapExtensionPin(licenseId, deviceId, counter, daysTier);
    this.logEvent(actor, 'EMERGENCY_UNLOCK_ISSUED', licenseId, deviceId, {
      validDateUtc,
      counter,
      grantedDays: daysTier
    });
    return {
      code: derived.formatted,
      validDateUtc,
      expiresInHours: daysTier * 24,
      counter,
      grantedDays: daysTier
    };
  }


  public getAllSigningKeys() {
    return Array.from(this.keys.values()).map((k) => ({
      kid: k.kid,
      publicKeyPem: k.publicKeyPem,
      publicKeyBase64Url: k.publicKeyBase64Url,
      status: k.status
    }));
  }

  public signUpdateRelease(
    manifestPayload: Record<string, unknown>,
    actor?: string
  ): { kid: string; signature: string } {
    const activeKey = this.keys.get(this.activeKid) || Array.from(this.keys.values())[0];
    if (!activeKey) {
      throw new LicensingError('No active Ed25519 signing key available.', 'SIGNING_KEY_MISSING');
    }
    const canonical = canonicalizeJson(manifestPayload);
    const privateKey = crypto.createPrivateKey(activeKey.privateKeyPem);
    const sig = crypto.sign(null, Buffer.from(canonical, 'utf-8'), privateKey).toString('base64url');
    if (actor) {
      this.logEvent(actor, 'UPDATE_RELEASE_PUBLISHED', undefined, undefined, {
        version: manifestPayload.version,
        channel: manifestPayload.channel,
        sha256: manifestPayload.sha256,
        kid: activeKey.kid
      });
    }
    return {
      kid: activeKey.kid,
      signature: sig
    };
  }

  public getAuditLogs(): AuditLogRecord[] {
    return [...this.auditLogs].reverse();
  }

  public recordAuditEvent(
    actor: string,
    eventType: string,
    licenseId?: string,
    deviceId?: string,
    details?: Record<string, unknown>
  ): void {
    this.logEvent(actor, eventType, licenseId, deviceId, details);
  }

  private logEvent(
    actor: string,
    eventType: string,
    licenseId?: string,
    deviceId?: string,
    details?: Record<string, unknown>
  ): void {
    const log: AuditLogRecord = {
      id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      timestamp: new Date().toISOString(),
      actor,
      eventType,
      licenseId,
      deviceId,
      details
    };
    this.auditLogs.push(log);
    this.repository.appendAuditLog(log);
  }
}
