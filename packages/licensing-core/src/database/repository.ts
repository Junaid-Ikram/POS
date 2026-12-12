import type {
  AuditLogRecord,
  BusinessRecord,
  CustomerRecord,
  LicenseDeviceRecord,
  SigningKeyRecord,
  StoredLicenseRecord
} from '../types.ts';
import type { GeneratedKeypair } from '../types.ts';

export interface LicenseAuthorityRepository {
  // Signing Keys
  saveKey(key: GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }): Promise<void>;
  getKey(kid: string): Promise<(GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }) | undefined>;
  getAllKeys(): Promise<(GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' })[]>;

  // Licenses
  saveLicense(license: StoredLicenseRecord): Promise<void>;
  deleteLicense?(id: string): Promise<void>;
  getLicenseById(id: string): Promise<StoredLicenseRecord | undefined>;
  getLicenseByKey(licenseKey: string): Promise<StoredLicenseRecord | undefined>;
  getAllLicenses(): Promise<StoredLicenseRecord[]>;

  // Devices
  saveDevice(device: LicenseDeviceRecord): Promise<void>;
  deleteDevicesForLicense?(licenseId: string): Promise<void>;
  getDevice(licenseId: string, deviceId: string): Promise<LicenseDeviceRecord | undefined>;
  getDevicesForLicense(licenseId: string): Promise<LicenseDeviceRecord[]>;
  getAllDevices(): Promise<LicenseDeviceRecord[]>;

  // Customers & Businesses
  saveCustomer(customer: CustomerRecord): Promise<void>;
  deleteCustomer?(customerId: string): Promise<void>;
  getAllCustomers(): Promise<CustomerRecord[]>;
  saveBusiness(business: BusinessRecord): Promise<void>;
  deleteBusiness?(businessId: string): Promise<void>;
  getAllBusinesses(): Promise<BusinessRecord[]>;

  // Audit Logs
  appendAuditLog(log: AuditLogRecord): Promise<void>;
  getAuditLogs(): Promise<AuditLogRecord[]>;
}
