import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateEd25519Keypair, signLicense } from '../src/signing/signer.ts';
import { verifyOfflineLicense } from '../../licensing-client/src/verification/verifier.ts';
import type { LicensePayload, TrustedPublicKey } from '../../licensing-client/src/types.ts';

describe('Attack & Tampering Simulation Matrix (Core + Client Verification)', () => {
  const keypair = generateEd25519Keypair('bmt_key_secure_01');
  const rogueKeypair = generateEd25519Keypair('bmt_key_rogue_99');

  const trustedRegistry: Record<string, TrustedPublicKey> = {
    [keypair.kid]: {
      publicKey: keypair.publicKeyBase64Url,
      status: 'ACTIVE'
    }
  };

  const basePayload: LicensePayload = {
    schema_version: 1,
    license_id: 'lic_legit_001',
    license_key: 'BMT-7K4P-92XM-Q8TR',
    product: 'billmate',
    customer_id: 'cust_abc',
    business_id: 'biz_abc',
    plan: 'starter',
    status: 'ACTIVE',
    issued_at: new Date(Date.now() - 3600000).toISOString(),
    expires_at: new Date(Date.now() + 86400000 * 30).toISOString(),
    max_devices: 1,
    max_branches: 1,
    max_users: 2,
    features: ['pos', 'inventory'],
    offline_grace_days: 30,
    device_binding: {
      device_id: 'dev_original_pos',
      device_name: 'Counter 1',
      activated_at: new Date().toISOString()
    }
  };

  it('Attack 1: should reject license with modified expires_at', () => {
    const artifact = signLicense(basePayload, keypair.privateKeyPem, keypair.kid);
    const tampered = JSON.parse(JSON.stringify(artifact));
    tampered.payload.expires_at = '2099-12-31T23:59:59.000Z';

    const result = verifyOfflineLicense(JSON.stringify(tampered), 'dev_original_pos', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'SIGNATURE_INVALID');
  });

  it('Attack 2: should reject license with escalated plan (starter -> enterprise)', () => {
    const artifact = signLicense(basePayload, keypair.privateKeyPem, keypair.kid);
    const tampered = JSON.parse(JSON.stringify(artifact));
    tampered.payload.plan = 'enterprise';

    const result = verifyOfflineLicense(JSON.stringify(tampered), 'dev_original_pos', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'SIGNATURE_INVALID');
  });

  it('Attack 3: should reject license with forged max_devices (1 -> 100)', () => {
    const artifact = signLicense(basePayload, keypair.privateKeyPem, keypair.kid);
    const tampered = JSON.parse(JSON.stringify(artifact));
    tampered.payload.max_devices = 100;

    const result = verifyOfflineLicense(JSON.stringify(tampered), 'dev_original_pos', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'SIGNATURE_INVALID');
  });

  it('Attack 4: should reject license with injected premium features', () => {
    const artifact = signLicense(basePayload, keypair.privateKeyPem, keypair.kid);
    const tampered = JSON.parse(JSON.stringify(artifact));
    tampered.payload.features.push('pharmacy', 'restaurant', 'multi_counter');

    const result = verifyOfflineLicense(JSON.stringify(tampered), 'dev_original_pos', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'SIGNATURE_INVALID');
  });

  it('Attack 5: should reject license signed with rogue key not in trust registry', () => {
    const rogueArtifact = signLicense(basePayload, rogueKeypair.privateKeyPem, rogueKeypair.kid);

    const result = verifyOfflineLicense(JSON.stringify(rogueArtifact), 'dev_original_pos', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'UNKNOWN_KEY');
  });

  it('Attack 6: should reject legitimate license copied to an unauthorized terminal', () => {
    const artifact = signLicense(basePayload, keypair.privateKeyPem, keypair.kid);

    const result = verifyOfflineLicense(JSON.stringify(artifact), 'dev_cloned_counter_2', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'DEVICE_MISMATCH');
  });

  it('Attack 7: should reject expired license', () => {
    const expiredPayload = {
      ...basePayload,
      expires_at: new Date(Date.now() - 86400000).toISOString()
    };
    const artifact = signLicense(expiredPayload, keypair.privateKeyPem, keypair.kid);

    const result = verifyOfflineLicense(JSON.stringify(artifact), 'dev_original_pos', trustedRegistry, Date.now() - 1000);
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'EXPIRED');
  });

  it('Attack 8: should reject license with corrupted signature bytes', () => {
    const artifact = signLicense(basePayload, keypair.privateKeyPem, keypair.kid);
    const tampered = JSON.parse(JSON.stringify(artifact));
    tampered.signature = 'z' + tampered.signature.slice(1);

    const result = verifyOfflineLicense(JSON.stringify(tampered), 'dev_original_pos', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'SIGNATURE_INVALID');
  });
});
