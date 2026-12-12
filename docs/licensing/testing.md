# Licensing Testing Strategy & Attack Simulation — Billmate

## 1. Purpose
This document specifies the automated test suites, cryptographic test vectors, tampering simulations, and negative edge case tests for **Billmate Licensing**.

## 2. Mandatory Attack & Tampering Test Suites

Every build must run the automated attack matrix in `packages/licensing/tests/`:

```typescript
describe('License Cryptographic Tamper Tests', () => {
  // 1. Expiration Tampering
  it('should reject license when expires_at is modified forward', () => {
    const valid = createTestLicense({ expires_at: '2027-01-01' });
    valid.payload.expires_at = '2099-01-01'; // Attacker attempts lifetime extension
    const result = verifyOfflineLicense(JSON.stringify(valid), 'dev_1', testKeys, Date.now());
    expect(result.isValid).toBe(false);
    expect(result.errorCode).toBe('SIGNATURE_INVALID');
  });

  // 2. Plan Privilege Escalation
  it('should reject license when plan is escalated from starter to enterprise', () => {
    const valid = createTestLicense({ plan: 'starter' });
    valid.payload.plan = 'enterprise'; // Attacker attempts feature unlock
    const result = verifyOfflineLicense(JSON.stringify(valid), 'dev_1', testKeys, Date.now());
    expect(result.isValid).toBe(false);
    expect(result.errorCode).toBe('SIGNATURE_INVALID');
  });

  // 3. Device Seat Expansion
  it('should reject license when max_devices is modified from 1 to 100', () => {
    const valid = createTestLicense({ max_devices: 1 });
    valid.payload.max_devices = 100; // Attacker attempts seat expansion
    const result = verifyOfflineLicense(JSON.stringify(valid), 'dev_1', testKeys, Date.now());
    expect(result.isValid).toBe(false);
    expect(result.errorCode).toBe('SIGNATURE_INVALID');
  });

  // 4. Feature Flag Injection
  it('should reject license when pharmacy feature is added without signature', () => {
    const valid = createTestLicense({ features: ['pos'] });
    valid.payload.features.push('pharmacy');
    const result = verifyOfflineLicense(JSON.stringify(valid), 'dev_1', testKeys, Date.now());
    expect(result.isValid).toBe(false);
    expect(result.errorCode).toBe('SIGNATURE_INVALID');
  });

  // 5. Unknown or Malicious Key ID
  it('should reject license signed with unknown or attacker kid', () => {
    const valid = createTestLicense({});
    valid.header.kid = 'attacker_rogue_key';
    const result = verifyOfflineLicense(JSON.stringify(valid), 'dev_1', testKeys, Date.now());
    expect(result.isValid).toBe(false);
    expect(result.errorCode).toBe('UNKNOWN_KEY');
  });

  // 6. Device Identity Spoofing
  it('should reject valid license imported onto an un-registered device ID', () => {
    const valid = createTestLicense({ device_id: 'dev_registered' });
    const result = verifyOfflineLicense(JSON.stringify(valid), 'dev_cloned_pc', testKeys, Date.now());
    expect(result.isValid).toBe(false);
    expect(result.errorCode).toBe('DEVICE_MISMATCH');
  });
});
```

## 3. Performance & Stress SLA
- Verification of signed `.billmate-license` executes in $< 1.5\text{ms}$ on low-end dual-core test hardware.
- Memory usage for key registry and signature verifier is $< 5\text{MB}$.
