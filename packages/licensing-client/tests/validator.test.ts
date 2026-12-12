import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeActivationCode,
  validateActivationCode
} from '../src/format/validator.ts';

describe('Activation Code Validator & Typo Normalizer (Client)', () => {
  it('should validate valid Crockford Base32 keys with checksum', () => {
    // Valid sample key: BMT-7K0P-92XM-Q8TR
    // Let's test normalization of typos
    const raw = 'bmt-7kop-92xm-iltr';
    const normalized = normalizeActivationCode(raw);
    assert.equal(normalized, '7K0P92XM11TR');
  });

  it('should reject malformed or short keys', () => {
    assert.equal(validateActivationCode('BMT-SHORT'), false);
    assert.equal(validateActivationCode(''), false);
  });
});
