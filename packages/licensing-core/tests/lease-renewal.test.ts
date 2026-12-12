import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import * as http from 'node:http';
import { LicenseAuthorityService } from '../src/server/license-service.ts';
import { InMemoryAuthorityRepository } from '../src/database/in-memory-repository.ts';
import { LicenseAuthorityServer } from '../../../apps/license-authority/server/src/server.ts';
import { verifyLeaseCertificate } from '../../licensing-client/src/verification/lease-verifier.ts';

function httpRequest(options: http.RequestOptions, body?: any): Promise<{ statusCode: number; data: any }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve({
            statusCode: res.statusCode || 500,
            data: data ? JSON.parse(data) : {}
          });
        } catch (e) {
          resolve({ statusCode: res.statusCode || 500, data });
        }
      });
    });
    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

describe('License Authority — Rolling 14-Day Lease Renewal Engine', () => {
  it('should issue initial lease on device activation and allow renewal', () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('test_kid', repo);

    // Create customer and license
    const customer = service.createCustomer({
      name: 'Al-Madina Hypermarket',
      email: 'contact@almadina.pk',
      phone: '+923001234567',
      city: 'Lahore'
    });

    const business = service.createBusiness({
      customerId: customer.id,
      name: 'Al-Madina Hypermarket Branch 1',
      vertical: 'general_retail'
    });

    const created = service.createLicense({
      customerId: customer.id,
      businessId: business.id,
      plan: 'professional',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 5,
      maxBranches: 1,
      maxUsers: 5,
      features: ['pos:billing', 'inventory:advanced'],
      offlineGraceDays: 14
    });

    // 1. Activate device
    const activation = service.activateDevice({
      licenseKey: created.license.licenseKey,
      deviceId: 'dev_terminal_01',
      deviceName: 'Cashier 1 Terminal'
    });

    assert.ok(activation.licenseArtifact, 'License artifact should exist');
    assert.ok(activation.leaseArtifact, 'Initial lease artifact should exist');
    assert.strictEqual(activation.leaseArtifact.payload.device_id, 'dev_terminal_01');
    assert.strictEqual(activation.leaseArtifact.payload.grace_days, 14);

    // Verify initial lease artifact with registry
    const registry = service.getTrustedPublicKeyRegistry();
    const verifyInitial = verifyLeaseCertificate(activation.leaseArtifact, 'dev_terminal_01', registry, 0);
    assert.strictEqual(verifyInitial.isValid, true);
    assert.strictEqual(verifyInitial.daysRemaining, 14);

    // 2. Renew lease
    const renewedLease = service.renewLease(created.license.id, 'dev_terminal_01');
    assert.ok(renewedLease);
    assert.strictEqual(renewedLease.payload.license_id, created.license.id);
    assert.strictEqual(renewedLease.payload.device_id, 'dev_terminal_01');

    const verifyRenewed = verifyLeaseCertificate(renewedLease, 'dev_terminal_01', registry, 0);
    assert.strictEqual(verifyRenewed.isValid, true);
    assert.strictEqual(verifyRenewed.daysRemaining, 14);
  });

  it('should refuse lease renewal if license is REVOKED', () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('test_kid', repo);

    const customer = service.createCustomer({
      name: 'Revoked Store',
      email: 'revoked@store.pk',
      phone: '+923001234568',
      city: 'Karachi'
    });

    const business = service.createBusiness({
      customerId: customer.id,
      name: 'Revoked Store Main',
      vertical: 'general_retail'
    });

    const created = service.createLicense({
      customerId: customer.id,
      businessId: business.id,
      plan: 'starter',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 1,
      maxBranches: 1,
      maxUsers: 2,
      features: ['pos:billing'],
      offlineGraceDays: 14
    });

    service.activateDevice({
      licenseKey: created.license.licenseKey,
      deviceId: 'dev_terminal_revoked',
      deviceName: 'Cashier Terminal'
    });

    // Admin revokes the license on the VPS
    service.setLicenseStatus(created.license.id, 'REVOKED');

    // Terminal attempts lease renewal
    assert.throws(
      () => {
        service.renewLease(created.license.id, 'dev_terminal_revoked');
      },
      (err: any) => {
        return err.code === 'LICENSE_REVOKED';
      }
    );
  });

  it('should refuse lease renewal if device has been deactivated', () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('test_kid', repo);

    const customer = service.createCustomer({
      name: 'Deactivated Device Store',
      email: 'deact@store.pk',
      phone: '+923001234569',
      city: 'Islamabad'
    });

    const business = service.createBusiness({
      customerId: customer.id,
      name: 'Deactivated Device Store Main',
      vertical: 'general_retail'
    });

    const created = service.createLicense({
      customerId: customer.id,
      businessId: business.id,
      plan: 'starter',
      expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
      maxDevices: 2,
      maxBranches: 1,
      maxUsers: 3,
      features: ['pos:billing'],
      offlineGraceDays: 14
    });

    service.activateDevice({
      licenseKey: created.license.licenseKey,
      deviceId: 'dev_terminal_old',
      deviceName: 'Old Terminal'
    });

    // Device is deactivated by admin
    service.deactivateDevice(created.license.id, 'dev_terminal_old');

    // Terminal attempts lease renewal
    assert.throws(
      () => {
        service.renewLease(created.license.id, 'dev_terminal_old');
      },
      (err: any) => {
        return err.code === 'DEVICE_DEACTIVATED';
      }
    );
  });

  it('should support HTTP POST /api/v1/licensing/lease/renew', async () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('test_kid', repo);
    const server = new LicenseAuthorityServer(service, 0, 'test-admin-secret');
    const port = await server.listen();

    try {
      const customer = service.createCustomer({
        name: 'HTTP Test Store',
        email: 'test@http.pk',
        phone: '+923001234570',
        city: 'Rawalpindi'
      });

      const business = service.createBusiness({
        customerId: customer.id,
        name: 'HTTP Test Store Main',
        vertical: 'general_retail'
      });

      const created = service.createLicense({
        customerId: customer.id,
        businessId: business.id,
        plan: 'professional',
        expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
        maxDevices: 3,
        maxBranches: 1,
        maxUsers: 5,
        features: ['pos:billing'],
        offlineGraceDays: 14
      });

      service.activateDevice({
        licenseKey: created.license.licenseKey,
        deviceId: 'dev_http_01',
        deviceName: 'Cashier 1'
      });

      // 1. Successful renewal over HTTP
      const res = await httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/api/v1/licensing/lease/renew',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        },
        { licenseId: created.license.id, deviceId: 'dev_http_01' }
      );

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.data.success, true);
      assert.ok(res.data.data.leaseArtifact);
      assert.strictEqual(res.data.data.leaseArtifact.payload.device_id, 'dev_http_01');

      // 2. Revocation blocks renewal with HTTP 403
      service.setLicenseStatus(created.license.id, 'REVOKED');

      const revokedRes = await httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/api/v1/licensing/lease/renew',
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        },
        { licenseId: created.license.id, deviceId: 'dev_http_01' }
      );

      assert.strictEqual(revokedRes.statusCode, 403);
      assert.strictEqual(revokedRes.data.success, false);
      assert.strictEqual(revokedRes.data.code, 'LICENSE_REVOKED');
    } finally {
      await server.close();
    }
  });
});
