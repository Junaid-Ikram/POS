import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { SaleRepository } from '../src/repositories/sale.repository.ts';
import { ShiftRepository } from '../src/repositories/shift.repository.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';

describe('Database: Sales History & Returns / Refunds (TSK-305 & TSK-306)', () => {
  it('should search sales history and fetch full invoice line details', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const shiftRepo = new ShiftRepository(dbManager.getRawDb());
    const saleRepo = new SaleRepository(dbManager);

    const shift = shiftRepo.openShift({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      userId: 'user_cashier_01',
      openingFloatCents: 500000
    });

    // 1. Create a sale
    const createRes = saleRepo.createSale({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      sessionId: shift.id,
      userId: 'user_cashier_01',
      items: [
        { productId: 'prod_milkpak_1l', quantity: 2, unitPriceCents: 28000 }
      ],
      payments: [
        { method: PaymentMethod.CASH, amountCents: 66080 }
      ]
    });

    assert.ok(createRes.sale.id);

    // 2. Search sales history
    const history = saleRepo.searchSalesHistory();
    assert.ok(history.length >= 1);
    assert.strictEqual(history[0].id, createRes.sale.id);

    // 3. Get sale details
    const details = saleRepo.getSaleDetails(createRes.sale.id);
    assert.ok(details);
    assert.strictEqual(details.items.length, 1);
    assert.strictEqual(details.items[0].productId, 'prod_milkpak_1l');
    assert.strictEqual(details.items[0].quantity, 2);

    dbManager.close();
  });

  it('should execute atomic refund, restore inventory stock, and reverse customer debt ledger', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const shiftRepo = new ShiftRepository(dbManager.getRawDb());
    const saleRepo = new SaleRepository(dbManager);

    const shift = shiftRepo.openShift({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      userId: 'user_cashier_01',
      openingFloatCents: 500000
    });

    // MilkPak starts with 120 stock
    // Create an Udhaar sale for Haji Rasheed (cust_rasheed_01)
    const saleRes = saleRepo.createSale({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      sessionId: shift.id,
      userId: 'user_cashier_01',
      customerId: 'cust_rasheed_01',
      items: [
        { productId: 'prod_milkpak_1l', quantity: 10, unitPriceCents: 28000 } // Total payable Rs. 3,304 (330,400 cents)
      ],
      payments: [
        { method: PaymentMethod.UDHAAR_CREDIT, amountCents: 330400 }
      ]
    });

    const saleDetails = saleRepo.getSaleDetails(saleRes.sale.id);
    const saleItemId = saleDetails.items[0].id;

    // Stock should be 110
    const levelBeforeRefund = dbManager.getRawDb().prepare(`SELECT current_stock FROM inventory_levels WHERE product_id = 'prod_milkpak_1l'`).get() as any;
    assert.strictEqual(levelBeforeRefund.current_stock, 110);

    // Process partial refund of 4 MilkPaks
    const refundRes = saleRepo.refundSale({
      saleId: saleRes.sale.id,
      userId: 'user_admin_01',
      items: [
        {
          saleItemId,
          productId: 'prod_milkpak_1l',
          quantity: 4,
          restock: true
        }
      ],
      refundMethod: PaymentMethod.UDHAAR_CREDIT,
      reason: 'Customer returned 4 unopened packs'
    });

    assert.strictEqual(refundRes.refundedSale.status, 'PARTIALLY_REFUNDED');

    // Stock should be restored by 4 -> 114
    const levelAfterRefund = dbManager.getRawDb().prepare(`SELECT current_stock FROM inventory_levels WHERE product_id = 'prod_milkpak_1l'`).get() as any;
    assert.strictEqual(levelAfterRefund.current_stock, 114);

    // Customer ledger should have refund credit adjustment
    const ledger = dbManager.getRawDb().prepare(`SELECT * FROM customer_ledger WHERE customer_id = 'cust_rasheed_01' ORDER BY created_at DESC`).all() as any[];
    assert.ok(ledger.length >= 1);
    assert.strictEqual(ledger[0].reference_type, 'ADJUSTMENT');

    dbManager.close();
  });
});
