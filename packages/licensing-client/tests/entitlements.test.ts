import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EntitlementChecker } from '../src/entitlements/checker.ts';
import type { LicensePayload } from '../src/types.ts';

describe('Entitlement & Quota Evaluator (Client)', () => {
  const proPayload: LicensePayload = {
    schema_version: 1,
    license_id: 'lic_pro',
    license_key: 'BMT-7K4P-92XM-Q8TR',
    product: 'billmate',
    customer_id: 'cust_1',
    business_id: 'biz_1',
    plan: 'professional',
    status: 'ACTIVE',
    issued_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 86400000 * 365).toISOString(),
    max_devices: 5,
    max_branches: 2,
    max_users: 10,
    features: ['pos', 'inventory', 'reports', 'multi_counter', 'pharmacy'],
    offline_grace_days: 30
  };

  it('should correctly evaluate enabled and disabled features', () => {
    const checker = new EntitlementChecker(proPayload);
    assert.equal(checker.hasFeature('pos'), true);
    assert.equal(checker.hasFeature('pharmacy'), true);
    assert.equal(checker.hasFeature('restaurant'), false);
  });

  it('should grant all features under enterprise plan', () => {
    const enterprisePayload: LicensePayload = {
      ...proPayload,
      plan: 'enterprise',
      features: ['pos']
    };
    const checker = new EntitlementChecker(enterprisePayload);
    assert.equal(checker.hasFeature('restaurant'), true);
  });

  it('should enforce device limits correctly', () => {
    const checker = new EntitlementChecker(proPayload);
    assert.equal(checker.canRegisterDevice(0), true);
    assert.equal(checker.canRegisterDevice(4), true);
    assert.equal(checker.canRegisterDevice(5), false);
  });

  it('should enforce branch and user limits', () => {
    const checker = new EntitlementChecker(proPayload);
    assert.equal(checker.canCreateBranch(1), true);
    assert.equal(checker.canCreateBranch(2), false);
    assert.equal(checker.canAddUser(9), true);
    assert.equal(checker.canAddUser(10), false);
  });
});
