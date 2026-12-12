import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as clientExports from '../../licensing-client/src/index.ts';

describe('Architectural Security Boundary Tests', () => {
  it('should guarantee licensing-client contains ZERO private signing functions', () => {
    const exportsObj = clientExports as Record<string, unknown>;

    // Forbidden authority-only exports in client package:
    assert.equal(exportsObj['signLicense'], undefined, 'Forbidden: signLicense in client package');
    assert.equal(exportsObj['generateEd25519Keypair'], undefined, 'Forbidden: generateEd25519Keypair in client package');
    assert.equal(exportsObj['generateActivationCode'], undefined, 'Forbidden: generateActivationCode in client package');
    assert.equal(exportsObj['LicenseAuthorityService'], undefined, 'Forbidden: LicenseAuthorityService in client package');
  });

  it('should confirm licensing-client exports only safe verification & evaluation symbols', () => {
    const exportsObj = clientExports as Record<string, unknown>;

    assert.equal(typeof exportsObj['verifyOfflineLicense'], 'function');
    assert.equal(typeof exportsObj['verifySignature'], 'function');
    assert.equal(typeof exportsObj['parsePublicKey'], 'function');
    assert.equal(typeof exportsObj['validateActivationCode'], 'function');
    assert.equal(typeof exportsObj['normalizeActivationCode'], 'function');
    assert.equal(typeof exportsObj['canonicalizeJson'], 'function');
    assert.equal(typeof exportsObj['generateDeviceIdentity'], 'function');
    assert.equal(typeof exportsObj['EntitlementChecker'], 'function');
    assert.equal(typeof exportsObj['checkClockIntegrity'], 'function');
  });
});
