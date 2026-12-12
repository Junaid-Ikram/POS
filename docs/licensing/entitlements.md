# Feature Entitlements & Tiered Capabilities — Billmate

## 1. Purpose
This document defines the entitlement catalog, plan tiers, numerical resource limits, and enforcement rules for **Billmate POS**.

## 2. Standard Subscription Plans & Feature Matrix

| Feature Entitlement Code | Starter Plan | Standard Plan | Professional Plan | Enterprise Plan |
| :--- | :---: | :---: | :---: | :---: |
| `pos` (Core Fast Checkout) | ✅ | ✅ | ✅ | ✅ |
| `inventory` (Stock Ledgers) | Basic | ✅ | ✅ | ✅ |
| `reports` (Standard Sales Reports)| ✅ | ✅ | ✅ | ✅ |
| `purchasing` (Purchase Orders & Suppliers) | ❌ | ✅ | ✅ | ✅ |
| `multi_counter` (LAN Counter Mesh) | ❌ | ❌ | ✅ | ✅ |
| `cloud_sync` (Automated Cloud Outbox) | ❌ | ✅ | ✅ | ✅ |
| `pharmacy` (Batch, Expiry, FIFO) | ❌ | ❌ | Add-on | ✅ |
| `grocery` (Weight Scales, Scale Barcodes)| ❌ | ❌ | Add-on | ✅ |
| `restaurant` (Tables, Floor Plan, KDS) | ❌ | ❌ | Add-on | ✅ |
| `boutique` (Matrix Variants Size/Color)| ❌ | ❌ | Add-on | ✅ |
| `fbr_integration` (Fiscal Gateway) | ❌ | ❌ | Add-on | ✅ |
| **Max Devices (Registers)** | 1 | 2 | 5 | Unlimited / Custom |
| **Max Branches (Locations)** | 1 | 1 | 2 | Unlimited / Custom |
| **Max Cashier Users** | 2 | 5 | 15 | Unlimited / Custom |

## 3. Entitlement Evaluation Engine

In `@billmate/licensing/entitlements`:

```typescript
export class EntitlementChecker {
  constructor(private payload: LicensePayload) {}

  public hasFeature(featureCode: string): boolean {
    if (this.payload.plan === 'enterprise') return true;
    return this.payload.features.includes(featureCode);
  }

  public canRegisterDevice(currentDeviceCount: number): boolean {
    return currentDeviceCount < this.payload.max_devices;
  }

  public canCreateBranch(currentBranchCount: number): boolean {
    return currentBranchCount < this.payload.max_branches;
  }

  public getOfflineGraceDays(): number {
    return this.payload.offline_grace_days || 30;
  }
}
```

## 4. Enforcement Boundaries
1. **Desktop POS (Client-Side Guarding)**: Gating UI navigation and hardware modules (e.g. hiding restaurant floor map if `restaurant` entitlement is absent).
2. **Cloud Backend (Server-Side Authorization)**: Strict middleware rejecting API calls for un-entitled features (e.g. rejecting `/api/v1/sync/*` if `cloud_sync` is false in the verified database license record).
