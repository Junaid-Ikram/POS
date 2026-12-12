import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { SaleRepository } from '../src/repositories/sale.repository.ts';
import { ShiftRepository } from '../src/repositories/shift.repository.ts';
import { SyncOutboxRepository } from '../src/repositories/sync-outbox.repository.ts';
import { PaymentMethod, SyncStatus } from '../../shared-types/src/index.ts';

describe('Database: Atomic Sale Transaction Engine & Rollback Verification', () => {
  it('should execute a full multi-item split-tender sale atomically in 1 transaction', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();

    const shiftRepo = new ShiftRepository(dbManager.getRawDb());
    const saleRepo = new SaleRepository(dbManager);
    const outboxRepo = new SyncOutboxRepository(dbManager.getRawDb());

    // 1. Open shift
    const shift = shiftRepo.openShift({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      userId: 'user_cashier_01',
      openingFloatCents: 1000000 // Rs. 10,000
    });

    // 2. Perform Sale:
    // Item 1: Nestle MilkPak 1L (Qty: 2, Selling: Rs. 280.00 each = Rs. 560.00 = 56,000 cents + 18% GST = 66,080 cents)
    // Item 2: Panadol 500mg with Batch LOT-2026-DEC (Qty: 1, Selling: Rs. 450.00 = 45,000 cents, Tax Exempt)
    // Total Payable = 66,080 + 45,000 = 111,080 cents (Rs. 1,110.80)
    // Payment: Split tender (Rs. 600.00 Cash + Rs. 510.80 Card)
    const saleResult = saleRepo.createSale({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      sessionId: shift.id,
      userId: 'user_cashier_01',
      items: [
        {
          productId: 'prod_milkpak_1l',
          quantity: 2,
          unitPriceCents: 28000
        },
        {
          productId: 'prod_panadol_500',
          batchId: 'batch_panadol_01',
          quantity: 1,
          unitPriceCents: 45000
        }
      ],
      payments: [
        { method: PaymentMethod.CASH, amountCents: 60000 },
        { method: PaymentMethod.CARD_1LINK, amountCents: 51080 }
      ]
    });

    assert.ok(saleResult.sale.id);
    assert.strictEqual(saleResult.sale.status, 'COMPLETED');
    assert.strictEqual(saleResult.sale.itemsCount, 3);
    assert.strictEqual(saleResult.sale.totalCents, 111080);
    assert.strictEqual(saleResult.changeDueCents, 0);

    // 3. Verify Stock Decrement
    const milkStock = (dbManager.getRawDb() as any).prepare('SELECT current_stock FROM inventory_levels WHERE product_id = ?').get('prod_milkpak_1l');
    assert.strictEqual(milkStock.current_stock, 118); // 120 initial - 2 sold

    // 4. Verify Batch Decrement (Panadol Batch LOT-2026-DEC)
    const batch = (dbManager.getRawDb() as any).prepare('SELECT remaining_qty FROM product_batches WHERE id = ?').get('batch_panadol_01');
    assert.strictEqual(batch.remaining_qty, 24); // 25 initial - 1 sold

    // 5. Verify Immutable Inventory Movement Records
    const movements = (dbManager.getRawDb() as any).prepare('SELECT * FROM inventory_movements WHERE reference_id = ?').all(saleResult.sale.id);
    assert.strictEqual(movements.length, 2);
    assert.strictEqual(movements[0].type, 'SALE');

    // 6. Verify Shift Updated Running Totals
    const updatedShift = shiftRepo.getById(shift.id)!;
    assert.strictEqual(updatedShift.totalSalesCents, 111080);
    assert.strictEqual(updatedShift.totalCashSalesCents, 60000);
    assert.strictEqual(updatedShift.totalCardSalesCents, 51080);

    // 7. Verify Atomic Sync Outbox Enqueue
    const pendingOutbox = outboxRepo.getPendingRecords();
    assert.ok(pendingOutbox.some((o) => o.entityId === saleResult.sale.id));

    dbManager.close();
  });

  it('should completely roll back transaction when an error occurs mid-sale', () => {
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

    const initialSalesCount = (dbManager.getRawDb() as any).prepare('SELECT count(*) as count FROM sales').get().count;
    const initialMilkStock = (dbManager.getRawDb() as any).prepare('SELECT current_stock FROM inventory_levels WHERE product_id = ?').get('prod_milkpak_1l').current_stock;

    // Attempt sale with invalid / non-existent product ID to trigger mid-transaction throw
    assert.throws(
      () => {
        saleRepo.createSale({
          storeId: 'store_lahore_main',
          registerId: 'REG-01',
          sessionId: shift.id,
          userId: 'user_cashier_01',
          items: [
            { productId: 'prod_milkpak_1l', quantity: 1, unitPriceCents: 28000 },
            { productId: 'non_existent_product_xyz', quantity: 1, unitPriceCents: 1000 }
          ],
          payments: [{ method: PaymentMethod.CASH, amountCents: 30000 }]
        });
      },
      /Product not found/
    );

    // Confirm complete rollback: No sales added, stock untouched!
    const postSalesCount = (dbManager.getRawDb() as any).prepare('SELECT count(*) as count FROM sales').get().count;
    const postMilkStock = (dbManager.getRawDb() as any).prepare('SELECT current_stock FROM inventory_levels WHERE product_id = ?').get('prod_milkpak_1l').current_stock;

    assert.strictEqual(postSalesCount, initialSalesCount);
    assert.strictEqual(postMilkStock, initialMilkStock);

    dbManager.close();
  });
});
