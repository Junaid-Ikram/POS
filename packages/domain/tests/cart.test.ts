import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DiscountType, TaxType } from '../../shared-types/src/index.ts';
import { CartEngine } from '../src/cart.ts';

describe('Domain: Cart State Machine & Calculations', () => {
  it('should compute cart subtotals, line discounts, transaction discount, and tax', () => {
    const rawItems = [
      {
        id: 'line1',
        productId: 'prod_milk',
        name: 'Nestle MilkPak 1L',
        sku: 'MILK-01',
        barcode: '8964000123456',
        quantity: 2,
        unitCostCents: 22000,
        unitPriceCents: 27000, // Rs. 270 * 2 = Rs. 540 (54,000 cents)
        discountType: DiscountType.PERCENTAGE,
        discountValue: 10, // 10% line discount = Rs. 54 (5,400 cents) -> Net = 48,600
        taxRate: { rateBasisPoints: 1800, taxType: TaxType.TAX_EXCLUSIVE } // 18% GST
      },
      {
        id: 'line2',
        productId: 'prod_bread',
        name: 'Dawn Plain Bread Large',
        sku: 'BREAD-01',
        barcode: '8964000654321',
        quantity: 1,
        unitCostCents: 12000,
        unitPriceCents: 16000, // Rs. 160 (16,000 cents)
        taxRate: { rateBasisPoints: 0, taxType: TaxType.EXEMPT } // Tax Exempt
      }
    ];

    // Gross Subtotal = 54,000 + 16,000 = 70,000
    // Line Discounts = 5,400
    // Apply 5% transaction-level discount
    const cart = CartEngine.calculateCart(rawItems, DiscountType.PERCENTAGE, 5);

    assert.strictEqual(cart.grossSubtotalCents, 70000);
    assert.strictEqual(cart.lineDiscountsCents, 5400);
    assert.ok(cart.transactionDiscountCents > 0);
    assert.ok(cart.totalTaxCents > 0);
    assert.ok(cart.grandTotalCents > 0);
    assert.strictEqual(cart.itemCount, 3);
  });
});
