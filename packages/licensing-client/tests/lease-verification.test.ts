import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import * as crypto from 'node:crypto';
import {
  verifyLeaseCertificate,
  getLeaseStatusSummary
} from '../src/verification/lease-verifier.ts';
import { canonicalizeJson } from '../src/canonicalization/jcs.ts';
import type { SignedLeaseArtifact, LeasePayload, TrustedPublicKey } from '../src/types.ts';

function createMockKeypair() {
  return crypto.generateKeyPairSync('ed25519');
}

function signMockLease(payload: LeasePayload, privateKey: crypto.KeyObject, kid: string): SignedLeaseArtifact {
  const canonical = canonicalizeJson(payload);
  const sig = crypto.sign(null, Buffer.from(canonical, 'utf-8'), privateKey);
  return {
    header: {
      alg: 'Ed25519',
      kid,
      typ: 'BILLMATE-LEASE-V1'
    },
    payload,
    signature: sig.toString('base64url')
  };
}

describe('14-Day Rolling Offline Lease Lockdown Verification', () => {
  const { publicKey, privateKey } = createMockKeypair();
  const rawPub = publicKey.export({ type: 'spki', format: 'der' }).subarray(12);
  const kid = 'test_key_01';
  const trustedRegistry: Record<string, TrustedPublicKey> = {
    [kid]: {
      kid,
      algorithm: 'Ed25519',
      publicKey: rawPub.toString('base64url'),
      status: 'ACTIVE',
      validFrom: '2026-01-01T00:00:00Z',
      validUntil: '2030-01-01T00:00:00Z'
    }
  };

  const deviceId = 'dev_pos_terminal_01';

  it('should verify a valid rolling lease and confirm active state', () => {
    const validUntil = new Date(Date.now() + 10 * 86400000).toISOString();
    const payload: LeasePayload = {
      license_id: 'lic_abc123',
      device_id: deviceId,
      lease_id: 'lse_001',
      issued_at: new Date().toISOString(),
      valid_until: validUntil,
      grace_days: 14,
      max_offline_hours: 336,
      nonce: 'nonce_123'
    };

    const artifact = signMockLease(payload, privateKey, kid);
    const result = verifyLeaseCertificate(artifact, deviceId, trustedRegistry, Date.now() - 1000);

    assert.strictEqual(result.isValid, true);
    assert.strictEqual(result.daysRemaining, 10);
    assert.strictEqual(result.isGraceWarning, false);
  });

  it('should flag grace warning when <= 3 days remain', () => {
    // 2 days remaining
    const validUntil = new Date(Date.now() + 2 * 86400000).toISOString();
    const payload: LeasePayload = {
      license_id: 'lic_abc123',
      device_id: deviceId,
      lease_id: 'lse_002',
      issued_at: new Date(Date.now() - 12 * 86400000).toISOString(),
      valid_until: validUntil,
      grace_days: 14,
      max_offline_hours: 336,
      nonce: 'nonce_456'
    };

    const artifact = signMockLease(payload, privateKey, kid);
    const result = verifyLeaseCertificate(artifact, deviceId, trustedRegistry, Date.now() - 1000);

    assert.strictEqual(result.isValid, true);
    assert.strictEqual(result.isGraceWarning, true);
    assert.strictEqual(result.daysRemaining, 2);
  });

  it('should reject lease when valid_until is exceeded (offline lease expired)', () => {
    // Expired 1 hour ago
    const validUntil = new Date(Date.now() - 3600000).toISOString();
    const payload: LeasePayload = {
      license_id: 'lic_abc123',
      device_id: deviceId,
      lease_id: 'lse_003',
      issued_at: new Date(Date.now() - 15 * 86400000).toISOString(),
      valid_until: validUntil,
      grace_days: 14,
      max_offline_hours: 336,
      nonce: 'nonce_789'
    };

    const artifact = signMockLease(payload, privateKey, kid);
    const result = verifyLeaseCertificate(artifact, deviceId, trustedRegistry, Date.now() - 5000);

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.errorCode, 'LEASE_EXPIRED');
    assert.strictEqual(result.daysRemaining, 0);
  });

  it('should reject tampered valid_until timestamp', () => {
    const validUntil = new Date(Date.now() + 10 * 86400000).toISOString();
    const payload: LeasePayload = {
      license_id: 'lic_abc123',
      device_id: deviceId,
      lease_id: 'lse_004',
      issued_at: new Date().toISOString(),
      valid_until: validUntil,
      grace_days: 14,
      max_offline_hours: 336,
      nonce: 'nonce_tamper'
    };

    const artifact = signMockLease(payload, privateKey, kid);
    // Malicious attacker tries to extend valid_until by 100 days
    artifact.payload.valid_until = new Date(Date.now() + 100 * 86400000).toISOString();

    const result = verifyLeaseCertificate(artifact, deviceId, trustedRegistry, Date.now());

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.errorCode, 'SIGNATURE_INVALID');
  });

  it('should reject lease bound to another terminal', () => {
    const payload: LeasePayload = {
      license_id: 'lic_abc123',
      device_id: 'other_terminal_99',
      lease_id: 'lse_005',
      issued_at: new Date().toISOString(),
      valid_until: new Date(Date.now() + 10 * 86400000).toISOString(),
      grace_days: 14,
      max_offline_hours: 336,
      nonce: 'nonce_other'
    };

    const artifact = signMockLease(payload, privateKey, kid);
    const result = verifyLeaseCertificate(artifact, deviceId, trustedRegistry, Date.now());

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.errorCode, 'DEVICE_MISMATCH');
  });

  it('should detect clock rollback tampering', () => {
    const payload: LeasePayload = {
      license_id: 'lic_abc123',
      device_id: deviceId,
      lease_id: 'lse_006',
      issued_at: new Date().toISOString(),
      valid_until: new Date(Date.now() + 10 * 86400000).toISOString(),
      grace_days: 14,
      max_offline_hours: 336,
      nonce: 'nonce_clock'
    };

    const artifact = signMockLease(payload, privateKey, kid);
    // Clock moved back by 5 days (lastTrustedTimestamp was 5 days in the future compared to now)
    const futureRecordedTimestamp = Date.now() + 5 * 86400000;
    const result = verifyLeaseCertificate(artifact, deviceId, trustedRegistry, futureRecordedTimestamp);

    assert.strictEqual(result.isValid, false);
    assert.strictEqual(result.errorCode, 'CLOCK_ROLLBACK');
  });

  it('should generate accurate LeaseStatusSummary for UI components', () => {
    const validUntil = new Date(Date.now() + 1 * 86400000).toISOString();
    const payload: LeasePayload = {
      license_id: 'lic_abc123',
      device_id: deviceId,
      lease_id: 'lse_007',
      issued_at: new Date(Date.now() - 13 * 86400000).toISOString(),
      valid_until: validUntil,
      grace_days: 14,
      max_offline_hours: 336,
      nonce: 'nonce_summary'
    };

    const artifact = signMockLease(payload, privateKey, kid);
    const summary = getLeaseStatusSummary(artifact, deviceId, trustedRegistry, Date.now() - 1000);

    assert.strictEqual(summary.isValid, true);
    assert.strictEqual(summary.daysRemaining, 1);
    assert.strictEqual(summary.isGraceWarning, true);
    assert.strictEqual(summary.validUntil, validUntil);
  });
});

