import type { LicensePayload } from '../types.ts';

/**
 * Evaluates feature flags, tier limits, and device/branch quotas.
 */
export class EntitlementChecker {
  private payload: LicensePayload;

  constructor(payload: LicensePayload) {
    this.payload = payload;
  }

  public hasFeature(featureCode: string): boolean {
    if (this.payload.plan === 'enterprise') {
      return true;
    }
    if (this.payload.features.includes(featureCode)) {
      return true;
    }
    // Vertical prefix resolution:
    // e.g., if checking "restaurant:tables" and features has "restaurant"
    const prefix = featureCode.includes(':') ? featureCode.split(':')[0] : null;
    if (prefix && this.payload.features.includes(prefix)) {
      return true;
    }
    // Reverse resolution: if checking "restaurant" and features has any "restaurant:*"
    if (!featureCode.includes(':')) {
      const hasSubFeature = this.payload.features.some((f) => f.startsWith(`${featureCode}:`));
      if (hasSubFeature) return true;
    }
    return false;
  }

  public canRegisterDevice(currentActiveDeviceCount: number): boolean {
    return currentActiveDeviceCount < this.payload.max_devices;
  }

  public canCreateBranch(currentBranchCount: number): boolean {
    return currentBranchCount < this.payload.max_branches;
  }

  public canAddBranch(currentBranchCount: number): boolean {
    return this.canCreateBranch(currentBranchCount);
  }

  public canAddUser(currentUserCount: number): boolean {
    return currentUserCount < this.payload.max_users;
  }

  public getOfflineGraceDays(): number {
    return this.payload.offline_grace_days || 30;
  }

  public getPayload(): LicensePayload {
    return this.payload;
  }
}
