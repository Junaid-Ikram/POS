import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LicenseAuthorityService } from '../src/server/license-service.ts';
import { InMemoryAuthorityRepository } from '../src/database/in-memory-repository.ts';
import { verifyOfflineLicense } from '../../licensing-client/src/verification/verifier.ts';
import { DeviceSeatLimitExceededError } from '../../licensing-client/src/errors/index.ts';

describe('License Authority Service — End-to-End Lifecycle (Core)', () => {
  const service = new LicenseAuthorityService('bmt_key_2026_01', new InMemoryAuthorityRepository());

  // Register test customers & businesses so createLicense can dynamically resolve names
  for (let i = 1; i <= 5; i++) {
    const custId = `cust_00${i}`;
    const bizId = `biz_00${i}`;
    service.createCustomer({ name: `Test Customer ${i}`, email: `test${i}@example.com`, phone: `+92300000000${i}`, city: 'Lahore' }, 'TEST_SETUP');
    service.createBusiness({ customerId: service.getAllCustomers().find(c => c.name === `Test Customer ${i}`)!.id, name: `Test Business ${i}`, vertical: 'general_retail' }, 'TEST_SETUP');
  }

  // Map test aliases to actual generated IDs
  const testCustomers = service.getAllCustomers().filter(c => c.name.startsWith('Test Customer'));
  const testBusinesses = service.getAllBusinesses().filter(b => b.name.startsWith('Test Business'));
  const custMap: Record<string, string> = {};
  const bizMap: Record<string, string> = {};
  testCustomers.forEach((c, i) => { custMap[`cust_00${i + 1}`] = c.id; });
  testBusinesses.forEach((b, i) => { bizMap[`biz_00${i + 1}`] = b.id; });

  it('should create a new license with a valid human activation code and signature', () => {
    const { license, signedArtifact } = service.createLicense({
      customerId: custMap['cust_001'],
      businessId: bizMap['biz_001'],
      plan: 'professional',
      billingCycle: 'YEARLY',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 2,
      maxBranches: 1,
      maxUsers: 5,
      features: ['pos', 'inventory', 'reports']
    });

    assert.ok(license.id.startsWith('lic_'));
    assert.match(license.licenseKey, /^BMT-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.equal(signedArtifact.header.kid, 'bmt_key_2026_01');
    assert.ok(signedArtifact.signature);
  });

  it('should activate a physical device seat and return a node-locked license', () => {
    const { license } = service.createLicense({
      customerId: custMap['cust_002'],
      businessId: bizMap['biz_002'],
      plan: 'standard',
      billingCycle: 'YEARLY',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 2,
      maxBranches: 1,
      maxUsers: 5,
      features: ['pos', 'inventory']
    });

    const activation = service.activateDevice({
      licenseKey: license.licenseKey,
      deviceId: 'dev_till_01',
      deviceName: 'Main Till'
    });

    assert.equal(activation.licenseArtifact.payload.device_binding?.device_id, 'dev_till_01');

    const registry = service.getTrustedPublicKeyRegistry();
    const result = verifyOfflineLicense(activation.licenseArtifact, 'dev_till_01', registry, Date.now() - 1000);
    assert.equal(result.isValid, true);
    assert.equal(result.payload?.plan, 'standard');
  });

  it('should enforce seat limits and allow reactivation after deactivating an old seat', () => {
    const { license } = service.createLicense({
      customerId: custMap['cust_003'],
      businessId: bizMap['biz_003'],
      plan: 'starter',
      billingCycle: 'YEARLY',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 1,
      maxBranches: 1,
      maxUsers: 2,
      features: ['pos']
    });

    service.activateDevice({
      licenseKey: license.licenseKey,
      deviceId: 'dev_first_pc',
      deviceName: 'PC 1'
    });

    assert.throws(
      () => {
        service.activateDevice({
          licenseKey: license.licenseKey,
          deviceId: 'dev_second_pc',
          deviceName: 'PC 2'
        });
      },
      (err: unknown) => err instanceof DeviceSeatLimitExceededError
    );

    const deactivated = service.deactivateDevice(license.id, 'dev_first_pc');
    assert.equal(deactivated, true);

    const activation2 = service.activateDevice({
      licenseKey: license.licenseKey,
      deviceId: 'dev_second_pc',
      deviceName: 'PC 2'
    });
    assert.equal(activation2.licenseArtifact.payload.device_binding?.device_id, 'dev_second_pc');
  });

  it('should support zero-downtime key rotation while preserving existing license verification', () => {
    const { signedArtifact: artifactK1 } = service.createLicense({
      customerId: custMap['cust_004'],
      businessId: bizMap['biz_004'],
      plan: 'professional',
      billingCycle: 'YEARLY',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 5,
      maxBranches: 2,
      maxUsers: 10,
      features: ['pos', 'inventory']
    });
    assert.equal(artifactK1.header.kid, 'bmt_key_2026_01');

    service.rotateSigningKey('bmt_key_2027_01');

    const { signedArtifact: artifactK2 } = service.createLicense({
      customerId: custMap['cust_005'],
      businessId: bizMap['biz_005'],
      plan: 'professional',
      billingCycle: 'YEARLY',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 5,
      maxBranches: 2,
      maxUsers: 10,
      features: ['pos', 'inventory']
    });
    assert.equal(artifactK2.header.kid, 'bmt_key_2027_01');

    const registry = service.getTrustedPublicKeyRegistry();
    assert.ok(registry['bmt_key_2026_01']);
    assert.equal(registry['bmt_key_2026_01'].status, 'RETIRING');
    assert.ok(registry['bmt_key_2027_01']);
    assert.equal(registry['bmt_key_2027_01'].status, 'ACTIVE');

    const verifyK1 = verifyOfflineLicense(artifactK1, 'any_dev', registry, Date.now() - 1000);
    assert.equal(verifyK1.isValid, true);

    const verifyK2 = verifyOfflineLicense(artifactK2, 'any_dev', registry, Date.now() - 1000);
    assert.equal(verifyK2.isValid, true);
  });
});
