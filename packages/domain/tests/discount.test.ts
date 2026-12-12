import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DiscountType } from '../../shared-types/src/index.ts';
import { DiscountEngine } from '../src/discount.ts';

describe('Domain: Discount Engine', () => {
  it('should calculate percentage line discounts', () => {
    // Rs. 500.00 * 2 = Rs. 1,000.00, 10% discount = Rs. 100.00
    const res = DiscountEngine.calculateLineDiscount(50000, 2, DiscountType.PERCENTAGE, 10);
    assert.strictEqual(res.discountCents, 10000);
    assert.strictEqual(res.discountedAmountCents, 90000);
    assert.strictEqual(res.isCapped, false);
  });

  it('should calculate fixed amount line discounts', () => {
    // Rs. 250.00, 1 qty, flat Rs. 50.00 discount = Rs. 200.00
    const res = DiscountEngine.calculateLineDiscount(25000, 1, DiscountType.FIXED_AMOUNT, 5000);
    assert.strictEqual(res.discountCents, 5000);
    assert.strictEqual(res.discountedAmountCents, 20000);
  });

  it('should cap discount to prevent selling below minimum price floor', () => {
    // Selling price Rs. 1,000.00, minimum price Rs. 800.00, attempt 30% discount (Rs. 300.00)
    // Discount must be capped at max Rs. 200.00!
    const res = DiscountEngine.calculateLineDiscount(
      100000,
      1,
      DiscountType.PERCENTAGE,
      30,
      80000
    );
    assert.strictEqual(res.discountCents, 20000);
    assert.strictEqual(res.discountedAmountCents, 80000);
    assert.strictEqual(res.isCapped, true);
  });

  it('should allocate transaction discount proportionally with exact penny match', () => {
    const lines = [
      { id: 'item1', amountCents: 30000 }, // 30% of cart
      { id: 'item2', amountCents: 70000 }  // 70% of cart
    ]; // Total = 100,000

    // Flat Rs. 150.00 (15,000 cents) cart discount
    const allocation = DiscountEngine.allocateTransactionDiscount(
      lines,
      DiscountType.FIXED_AMOUNT,
      15000
    );

    assert.strictEqual(allocation.get('item1'), 4500); // 30% of 15,000
    assert.strictEqual(allocation.get('item2'), 10500); // 70% of 15,000
    assert.strictEqual((allocation.get('item1') || 0) + (allocation.get('item2') || 0), 15000);
  });
});
