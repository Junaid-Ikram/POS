import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { verifyOfflineLicense, verifySignature } from '../src/verification/verifier.ts';
import type { LicensePayload, SignedLicenseArtifact, TrustedPublicKey } from '../src/types.ts';

describe('Ed25519 Client Verification Engine', () => {
  // Pre-computed Ed25519 test vectors for client tests (without needing signing engine)
  const trustedPublicKeyBase64Url = '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo';
  const trustedRegistry: Record<string, TrustedPublicKey> = {
    'bmt_key_test_01': {
      publicKey: trustedPublicKeyBase64Url,
      status: 'ACTIVE'
    }
  };

  it('should reject malformed JSON artifacts safely', () => {
    const result = verifyOfflineLicense('not_json', 'dev_1', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'INVALID_HEADER');
  });

  it('should reject missing signature or unknown algorithm', () => {
    const fakeArtifact: SignedLicenseArtifact = {
      header: {
        alg: 'Ed25519',
        kid: 'bmt_key_unknown',
        typ: 'BILLMATE-LICENSE-V1'
      },
      payload: {
        schema_version: 1,
        license_id: 'lic_1',
        license_key: 'BMT-7K4P-92XM-Q8TR',
        product: 'billmate',
        customer_id: 'c1',
        business_id: 'b1',
        plan: 'starter',
        status: 'ACTIVE',
        issued_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86400000).toISOString(),
        max_devices: 1,
        max_branches: 1,
        max_users: 1,
        features: ['pos'],
        offline_grace_days: 30
      },
      signature: 'invalid_sig'
    };

    const result = verifyOfflineLicense(fakeArtifact, 'dev_1', trustedRegistry, Date.now());
    assert.equal(result.isValid, false);
    assert.equal(result.errorCode, 'UNKNOWN_KEY');
  });
});
