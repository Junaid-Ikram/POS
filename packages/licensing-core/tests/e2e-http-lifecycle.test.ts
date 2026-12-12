import { describe, it, before, after } from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { LicenseAuthorityServer } from '../../../apps/license-authority/server/src/server.ts';
import { LicenseAuthorityService } from '../src/server/license-service.ts';
import { InMemoryAuthorityRepository } from '../src/database/in-memory-repository.ts';
import { DesktopLicenseCache } from '../../../apps/desktop-pos/electron/storage/license-cache.ts';
import {
  verifyOfflineLicense,
  type SignedLicenseArtifact,
  type TrustedPublicKey
} from '../../licensing-client/src/index.ts';

describe('Production Hardening — End-to-End Real HTTP Lifecycle & Security Test Suite', () => {
  let server: LicenseAuthorityServer;
  let serverUrl: string;
  let testCustomerId: string;
  let testBusinessId: string;
  const adminSecret = 'test_admin_token_xyz_2026';
  const testStorageDir = path.join(process.cwd(), '.test-pos-storage');

  before(async () => {
    // Start server on ephemeral port with clean in-memory repository
    const inMemoryService = new LicenseAuthorityService('bmt_key_2026_01', new InMemoryAuthorityRepository());
    server = new LicenseAuthorityServer(inMemoryService, 0, adminSecret);
    const port = await server.listen();
    // @ts-ignore
    const actualPort = (server as any).server.address().port;
    serverUrl = `http://127.0.0.1:${actualPort}`;

    // Create real merchant customer and business
    const custRes = await fetch(`${serverUrl}/api/v1/licensing/admin/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminSecret}`
      },
      body: JSON.stringify({
        name: 'Muhammad Tariq',
        email: 'tariq@almadina.pk',
        phone: '+92 300 1234567',
        city: 'Lahore'
      })
    });
    const custData = await custRes.json();
    testCustomerId = custData.data.id;

    const bizRes = await fetch(`${serverUrl}/api/v1/licensing/admin/businesses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminSecret}`
      },
      body: JSON.stringify({
        customerId: testCustomerId,
        name: 'Al-Madina Super Mart (Main Branch)',
        vertical: 'grocery'
      })
    });
    const bizData = await bizRes.json();
    testBusinessId = bizData.data.id;
  });

  after(async () => {
    await server.close();
    if (fs.existsSync(testStorageDir)) {
      fs.rmSync(testStorageDir, { recursive: true, force: true });
    }
  });

  it('TSK-HARD-002: should reject unauthenticated requests to Admin API with 401', async () => {
    const res = await fetch(`${serverUrl}/api/v1/licensing/admin/licenses`);
    assert.strictEqual(res.status, 401);
    const body = await res.json();
    assert.strictEqual(body.success, false);
    assert.strictEqual(body.code, 'UNAUTHORIZED');
  });

  it('TSK-HARD-002: should reject invalid admin bearer tokens with 401', async () => {
    const res = await fetch(`${serverUrl}/api/v1/licensing/admin/licenses`, {
      headers: { 'Authorization': 'Bearer wrong_token_attempt' }
    });
    assert.strictEqual(res.status, 401);
  });

  it('TSK-HARD-003: should enforce sliding-window rate limiting on activation attempts (429)', async () => {
    const testDeviceId = `brute_force_dev_${Date.now()}`;

    // 5 failed attempts allowed
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`${serverUrl}/api/v1/licensing/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseKey: 'BMT-INVALID-KEY-1234',
          deviceId: testDeviceId,
          deviceName: 'Attacker Terminal'
        })
      });
      assert.strictEqual(res.status, 400);
    }

    // 6th attempt must be blocked with 429 Too Many Requests
    const blockedRes = await fetch(`${serverUrl}/api/v1/licensing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey: 'BMT-INVALID-KEY-1234',
        deviceId: testDeviceId,
        deviceName: 'Attacker Terminal'
      })
    });
    assert.strictEqual(blockedRes.status, 429);
    const body = await blockedRes.json();
    assert.strictEqual(body.code, 'RATE_LIMITED');
  });

  it('TSK-HARD-001 & TSK-HARD-004: should execute full Create -> Activate -> Offline Persist lifecycle', async () => {
    // 1. Admin creates license over authenticated HTTP
    const createRes = await fetch(`${serverUrl}/api/v1/licensing/admin/licenses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminSecret}`
      },
      body: JSON.stringify({
        customerId: testCustomerId,
        businessId: testBusinessId,
        plan: 'professional',
        expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
        maxDevices: 2,
        maxBranches: 1,
        maxUsers: 5,
        features: ['pos', 'inventory', 'reports'],
        offlineGraceDays: 30
      })
    });

    assert.strictEqual(createRes.status, 201);
    const createBody = await createRes.json();
    const activationKey = createBody.data.license.licenseKey;
    assert.ok(activationKey.startsWith('BMT-'));

    // 2. Customer Desktop POS activates over public HTTP endpoint
    const activateRes = await fetch(`${serverUrl}/api/v1/licensing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey: activationKey,
        deviceId: 'pos_counter_till_01',
        deviceName: 'Main Till 1',
        platform: 'win32',
        appVersion: '1.0.0'
      })
    });

    assert.strictEqual(activateRes.status, 200);
    const activateBody = await activateRes.json();
    const returnedArtifact: SignedLicenseArtifact = activateBody.data.licenseArtifact;

    // 3. Desktop POS verifies and persists license on disk (TSK-HARD-004)
    const posCache = new DesktopLicenseCache(testStorageDir);
    const publicKeys = await (await fetch(`${serverUrl}/api/v1/licensing/public-keys`)).json();
    posCache.saveTrustStore(publicKeys.data);
    posCache.saveLicense(returnedArtifact);

    // 4. Simulate App Restart (Offline Mode)
    const loadedLicense = posCache.getLicense();
    assert.ok(loadedLicense !== null);

    const verifyResult = verifyOfflineLicense(
      loadedLicense,
      'pos_counter_till_01',
      posCache.getTrustStore({}),
      Date.now()
    );

    assert.strictEqual(verifyResult.isValid, true);
    assert.strictEqual(verifyResult.payload?.plan, 'professional');
    assert.strictEqual(verifyResult.payload?.device_binding?.device_id, 'pos_counter_till_01');
  });

  it('TSK-HARD-005: should handle Key Rotation with dynamic trust-store sync', async () => {
    // 1. Rotate signing key on Authority
    const rotateRes = await fetch(`${serverUrl}/api/v1/licensing/admin/keys/rotate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminSecret}`
      },
      body: JSON.stringify({ newKid: 'bmt_key_2027_01' })
    });
    assert.strictEqual(rotateRes.status, 200);

    // 2. Desktop POS syncs trust-store
    const keysRes = await fetch(`${serverUrl}/api/v1/licensing/public-keys`);
    const keysBody = await keysRes.json();
    const updatedTrustStore: Record<string, TrustedPublicKey> = keysBody.data;
    assert.ok(updatedTrustStore['bmt_key_2027_01']);
    assert.strictEqual(updatedTrustStore['bmt_key_2027_01'].status, 'ACTIVE');
    assert.strictEqual(updatedTrustStore['bmt_key_2026_01'].status, 'RETIRING');

    // 3. Authority issues new license with new key
    const newLicenseRes = await fetch(`${serverUrl}/api/v1/licensing/admin/licenses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminSecret}`
      },
      body: JSON.stringify({
        customerId: testCustomerId,
        businessId: testBusinessId,
        plan: 'enterprise',
        expiresAt: new Date(Date.now() + 86400000 * 365).toISOString(),
        maxDevices: 10,
        maxBranches: 5,
        maxUsers: 20,
        features: ['pos', 'inventory', 'pharmacy', 'restaurant'],
        offlineGraceDays: 30
      })
    });
    const newLicBody = await newLicenseRes.json();

    // 4. Verify new license with rotated key
    const verifyResult = verifyOfflineLicense(
      newLicBody.data.signedArtifact,
      'test_device',
      updatedTrustStore,
      Date.now()
    );
    assert.strictEqual(verifyResult.isValid, true);
    assert.strictEqual(verifyResult.payload?.plan, 'enterprise');
  });

  it('TSK-HARD-004: should detect on-disk tampering on cached license file', async () => {
    const posCache = new DesktopLicenseCache(testStorageDir);
    const validLicense = posCache.getLicense();
    assert.ok(validLicense !== null);

    // Attacker tampers with plan on disk (professional -> enterprise)
    const tamperedLicense: SignedLicenseArtifact = {
      ...validLicense,
      payload: {
        ...validLicense.payload,
        plan: 'enterprise'
      }
    };
    posCache.saveLicense(tamperedLicense);

    const reloaded = posCache.getLicense();
    assert.ok(reloaded !== null);

    const verifyResult = verifyOfflineLicense(
      reloaded,
      'pos_counter_till_01',
      posCache.getTrustStore({}),
      Date.now()
    );

    // Must be rejected with SIGNATURE_INVALID!
    assert.strictEqual(verifyResult.isValid, false);
    assert.strictEqual(verifyResult.errorCode, 'SIGNATURE_INVALID');
  });
});
