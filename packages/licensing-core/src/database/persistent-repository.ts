import * as fs from 'node:fs';
import * as path from 'node:path';
import type { LicenseAuthorityRepository } from './repository.ts';
import type {
  AuditLogRecord,
  BusinessRecord,
  CustomerRecord,
  GeneratedKeypair,
  LicenseDeviceRecord,
  StoredLicenseRecord
} from '../types.ts';

interface PersistedState {
  keys: (GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' })[];
  licenses: StoredLicenseRecord[];
  devices: LicenseDeviceRecord[];
  customers: CustomerRecord[];
  businesses: BusinessRecord[];
  auditLogs: AuditLogRecord[];
}

export class PersistentAuthorityRepository implements LicenseAuthorityRepository {
  private filePath: string;
  private state: PersistedState;

  constructor(customStorageDir?: string) {
    const baseDir = customStorageDir || path.join(process.cwd(), '.billmate-authority-data');
    if (!fs.existsSync(baseDir)) {
      fs.mkdirSync(baseDir, { recursive: true });
    }
    this.filePath = path.join(baseDir, 'authority-db.json');
    this.state = this.loadState();
  }

  private loadState(): PersistedState {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        return JSON.parse(raw);
      }
    } catch {
      // Fallback on clean state
    }
    return {
      keys: [],
      licenses: [],
      devices: [],
      customers: [],
      businesses: [],
      auditLogs: []
    };
  }

  private flush(): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8');
    try {
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf-8');
      try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    }
  }

  public async saveKey(key: GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }): Promise<void> {
    const idx = this.state.keys.findIndex((k) => k.kid === key.kid);
    if (idx >= 0) {
      this.state.keys[idx] = key;
    } else {
      this.state.keys.push(key);
    }
    this.flush();
  }

  public async getKey(kid: string): Promise<(GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' }) | undefined> {
    return this.state.keys.find((k) => k.kid === kid);
  }

  public async getAllKeys(): Promise<(GeneratedKeypair & { status: 'ACTIVE' | 'RETIRING' | 'RETIRED' | 'COMPROMISED' })[]> {
    return [...this.state.keys];
  }

  public async saveLicense(license: StoredLicenseRecord): Promise<void> {
    const idx = this.state.licenses.findIndex((l) => l.id === license.id);
    if (idx >= 0) {
      this.state.licenses[idx] = license;
    } else {
      this.state.licenses.push(license);
    }
    this.flush();
  }

  public async deleteLicense(id: string): Promise<void> {
    this.state.licenses = this.state.licenses.filter((l) => l.id !== id);
    this.flush();
  }

  public async getLicenseById(id: string): Promise<StoredLicenseRecord | undefined> {
    return this.state.licenses.find((l) => l.id === id);
  }

  public async getLicenseByKey(licenseKey: string): Promise<StoredLicenseRecord | undefined> {
    return this.state.licenses.find((l) => l.licenseKey === licenseKey);
  }

  public async getAllLicenses(): Promise<StoredLicenseRecord[]> {
    return [...this.state.licenses];
  }

  public async saveDevice(device: LicenseDeviceRecord): Promise<void> {
    const idx = this.state.devices.findIndex(
      (d) => d.licenseId === device.licenseId && d.deviceId === device.deviceId
    );
    if (idx >= 0) {
      this.state.devices[idx] = device;
    } else {
      this.state.devices.push(device);
    }
    this.flush();
  }

  public async deleteDevicesForLicense(licenseId: string): Promise<void> {
    this.state.devices = this.state.devices.filter((d) => d.licenseId !== licenseId);
    this.flush();
  }

  public async getDevice(licenseId: string, deviceId: string): Promise<LicenseDeviceRecord | undefined> {
    return this.state.devices.find(
      (d) => d.licenseId === licenseId && d.deviceId === deviceId
    );
  }

  public async getDevicesForLicense(licenseId: string): Promise<LicenseDeviceRecord[]> {
    return this.state.devices.filter((d) => d.licenseId === licenseId);
  }

  public async getAllDevices(): Promise<LicenseDeviceRecord[]> {
    return [...this.state.devices];
  }

  public getState(): PersistedState {
    return this.state;
  }

  public async saveCustomer(customer: CustomerRecord): Promise<void> {
    const idx = this.state.customers.findIndex((c) => c.id === customer.id);
    if (idx >= 0) {
      this.state.customers[idx] = customer;
    } else {
      this.state.customers.push(customer);
    }
    this.flush();
  }

  public async deleteCustomer(customerId: string): Promise<void> {
    this.state.customers = this.state.customers.filter((c) => c.id !== customerId);
    this.flush();
  }

  public async getAllCustomers(): Promise<CustomerRecord[]> {
    return [...this.state.customers];
  }

  public async saveBusiness(business: BusinessRecord): Promise<void> {
    const idx = this.state.businesses.findIndex((b) => b.id === business.id);
    if (idx >= 0) {
      this.state.businesses[idx] = business;
    } else {
      this.state.businesses.push(business);
    }
    this.flush();
  }

  public async deleteBusiness(businessId: string): Promise<void> {
    this.state.businesses = this.state.businesses.filter((b) => b.id !== businessId);
    this.flush();
  }

  public async getAllBusinesses(): Promise<BusinessRecord[]> {
    return [...this.state.businesses];
  }

  public async appendAuditLog(log: AuditLogRecord): Promise<void> {
    this.state.auditLogs.push(log);
    this.flush();
  }

  public async getAuditLogs(): Promise<AuditLogRecord[]> {
    return [...this.state.auditLogs].reverse();
  }
}

