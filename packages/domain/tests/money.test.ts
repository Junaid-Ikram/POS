import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { Money } from '../src/money.ts';

describe('Domain: Money & Currency Calculations', () => {
  it('should convert decimal rupees to integer cents without floating point drift', () => {
    assert.strictEqual(Money.toCents(14.50), 1450);
    assert.strictEqual(Money.toCents(0.99), 99);
    assert.strictEqual(Money.toCents('Rs. 1,250.75'), 125075);
    assert.strictEqual(Money.toCents(100), 10000);
  });

  it('should convert integer cents to decimal rupees', () => {
    assert.strictEqual(Money.toRupees(1450), 14.5);
    assert.strictEqual(Money.toRupees(99), 0.99);
  });

  it('should format PKR currency with standard thousands separators', () => {
    assert.strictEqual(Money.formatPKR(145000), 'Rs. 1,450.00');
    assert.strictEqual(Money.formatPKR(5000000), 'Rs. 50,000.00');
    assert.strictEqual(Money.formatPKR(75), 'Rs. 0.75');
  });

  it('should perform cash rounding to the nearest Rupee correctly', () => {
    // Exact rupee
    assert.deepStrictEqual(Money.roundToNearestRupee(10000), { roundedCents: 10000, roundingDifferenceCents: 0 });

    // Under 50 paise rounds down
    assert.deepStrictEqual(Money.roundToNearestRupee(10040), { roundedCents: 10000, roundingDifferenceCents: -40 });

    // 50 paise and above rounds up
    assert.deepStrictEqual(Money.roundToNearestRupee(10050), { roundedCents: 10100, roundingDifferenceCents: 50 });
    assert.deepStrictEqual(Money.roundToNearestRupee(10080), { roundedCents: 10100, roundingDifferenceCents: 20 });
  });
});
