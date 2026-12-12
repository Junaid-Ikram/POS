import type { LicenseAuthorityRepository } from './repository.ts';
import type {
  AuditLogRecord,
  BusinessRecord,
  CustomerRecord,
  GeneratedKeypair,
  LicenseDeviceRecord,
  StoredLicenseRecord
} from '../types.ts';

export class InMemoryAuthorityRepository implements LicenseAuthorityRepository {
  private keys: Map<string, GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }> = new Map();
  private licenses: Map<string, StoredLicenseRecord> = new Map();
  private devices: Map<string, LicenseDeviceRecord> = new Map();
  private customers: Map<string, CustomerRecord> = new Map();
  private businesses: Map<string, BusinessRecord> = new Map();
  private auditLogs: AuditLogRecord[] = [];

  public getState() {
    return {
      keys: Array.from(this.keys.values()),
      licenses: Array.from(this.licenses.values()),
      devices: Array.from(this.devices.values()),
      customers: Array.from(this.customers.values()),
      businesses: Array.from(this.businesses.values()),
      auditLogs: [...this.auditLogs]
    };
  }

  // Signing Keys
  public async saveKey(key: GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }): Promise<void> {
    this.keys.set(key.kid, key);
  }

  public async getKey(kid: string): Promise<(GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }) | undefined> {
    return this.keys.get(kid);
  }

  public async getAllKeys(): Promise<(GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' })[]> {
    return Array.from(this.keys.values());
  }

  // Licenses
  public async saveLicense(license: StoredLicenseRecord): Promise<void> {
    this.licenses.set(license.id, license);
  }

  public async deleteLicense(id: string): Promise<void> {
    this.licenses.delete(id);
  }

  public async getLicenseById(id: string): Promise<StoredLicenseRecord | undefined> {
    return this.licenses.get(id);
  }

  public async getLicenseByKey(licenseKey: string): Promise<StoredLicenseRecord | undefined> {
    for (const lic of this.licenses.values()) {
      if (lic.licenseKey === licenseKey) return lic;
    }
    return undefined;
  }

  public async getAllLicenses(): Promise<StoredLicenseRecord[]> {
    return Array.from(this.licenses.values());
  }

  // Devices
  public async saveDevice(device: LicenseDeviceRecord): Promise<void> {
    this.devices.set(`${device.licenseId}:${device.deviceId}`, device);
  }

  public async deleteDevicesForLicense(licenseId: string): Promise<void> {
    for (const [key, dev] of this.devices.entries()) {
      if (dev.licenseId === licenseId) {
        this.devices.delete(key);
      }
    }
  }

  public async getDevice(licenseId: string, deviceId: string): Promise<LicenseDeviceRecord | undefined> {
    return this.devices.get(`${licenseId}:${deviceId}`);
  }

  public async getDevicesForLicense(licenseId: string): Promise<LicenseDeviceRecord[]> {
    return Array.from(this.devices.values()).filter((d) => d.licenseId === licenseId);
  }

  public async getAllDevices(): Promise<LicenseDeviceRecord[]> {
    return Array.from(this.devices.values());
  }

  // Customers & Businesses
  public async saveCustomer(customer: CustomerRecord): Promise<void> {
    this.customers.set(customer.id, customer);
  }

  public async deleteCustomer(customerId: string): Promise<void> {
    this.customers.delete(customerId);
  }

  public async getAllCustomers(): Promise<CustomerRecord[]> {
    return Array.from(this.customers.values());
  }

  public async saveBusiness(business: BusinessRecord): Promise<void> {
    this.businesses.set(business.id, business);
  }

  public async deleteBusiness(businessId: string): Promise<void> {
    this.businesses.delete(businessId);
  }

  public async getAllBusinesses(): Promise<BusinessRecord[]> {
    return Array.from(this.businesses.values());
  }

  // Audit Logs
  public async appendAuditLog(log: AuditLogRecord): Promise<void> {
    this.auditLogs.push(log);
  }

  public async getAuditLogs(): Promise<AuditLogRecord[]> {
    return [...this.auditLogs];
  }
}

