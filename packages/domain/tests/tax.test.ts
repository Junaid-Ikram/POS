import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { TaxType } from '../../shared-types/src/index.ts';
import { TaxEngine } from '../src/tax.ts';

describe('Domain: Dynamic Tax Engine', () => {
  it('should return 0 tax for exempt items', () => {
    const res = TaxEngine.calculateLineTax(10000, 2, {
      rateBasisPoints: 1800,
      taxType: TaxType.EXEMPT
    });
    assert.strictEqual(res.basePriceCents, 20000);
    assert.strictEqual(res.taxCents, 0);
    assert.strictEqual(res.totalCents, 20000);
  });

  it('should calculate Tax Exclusive correctly (e.g. GST 18%)', () => {
    // Unit price Rs. 100.00 (10,000 cents), qty 1, GST 18% (1800 bps)
    const res = TaxEngine.calculateLineTax(10000, 1, {
      rateBasisPoints: 1800,
      taxType: TaxType.TAX_EXCLUSIVE
    });
    assert.strictEqual(res.basePriceCents, 10000);
    assert.strictEqual(res.taxCents, 1800);
    assert.strictEqual(res.totalCents, 11800);
  });

  it('should calculate Tax Inclusive correctly (e.g. PRA Punjab 16%)', () => {
    // Total Rs. 116.00 inclusive of 16% PRA: Base = 116 / 1.16 = 100, Tax = 16
    const res = TaxEngine.calculateLineTax(11600, 1, {
      rateBasisPoints: 1600,
      taxType: TaxType.TAX_INCLUSIVE
    });
    assert.strictEqual(res.basePriceCents, 10000);
    assert.strictEqual(res.taxCents, 1600);
    assert.strictEqual(res.totalCents, 11600);
  });

  it('should handle fractional quantities correctly (e.g. 1.345 kg of meat)', () => {
    // Rs. 850.00 / kg (85,000 cents), qty 1.345 kg = gross Rs. 1,143.25 (114325 cents)
    const res = TaxEngine.calculateLineTax(85000, 1.345, {
      rateBasisPoints: 1800,
      taxType: TaxType.TAX_EXCLUSIVE
    });
    assert.strictEqual(res.basePriceCents, 114325);
    // 114325 * 0.18 = 20578.5 -> rounds to 20579 cents
    assert.strictEqual(res.taxCents, 20579);
    assert.strictEqual(res.totalCents, 114325 + 20579);
  });
});
