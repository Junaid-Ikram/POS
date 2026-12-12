import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { InventoryRepository } from '../src/repositories/inventory.repository.ts';

describe('Database: Inventory Operations & GRN Restocking (TSK-302 & TSK-303)', () => {
  it('should adjust stock for damage/expiry and log audit movement ledger', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const invRepo = new InventoryRepository(dbManager.getRawDb());

    // 1. Initial stock of MilkPak is 120
    const res = invRepo.adjustStock({
      storeId: 'store_lahore_main',
      productId: 'prod_milkpak_1l',
      quantityDelta: -5,
      reason: 'Damaged carton during unloading',
      userId: 'user_admin_01'
    });

    assert.strictEqual(res.newStock, 115);
    assert.ok(res.movementId.startsWith('mov_'));

    // Check inventory level updated
    const level = dbManager.getRawDb().prepare(`SELECT current_stock FROM inventory_levels WHERE product_id = 'prod_milkpak_1l'`).get() as any;
    assert.strictEqual(level.current_stock, 115);

    // Check movement ledger
    const movements = invRepo.getMovementLedger('prod_milkpak_1l', 10);
    assert.ok(movements.length > 0);
    const damageMov = movements.find((m) => m.reason === 'Damaged carton during unloading');
    assert.ok(damageMov);
    assert.strictEqual(damageMov.type, 'DAMAGE');
    assert.strictEqual(damageMov.quantity, -5);
    assert.strictEqual(damageMov.balance_after, 115);

    dbManager.close();
  });

  it('should process Goods Received Note (GRN) restocking and create pharmacy batches with expiry alerts', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const invRepo = new InventoryRepository(dbManager.getRawDb());

    // Panadol starts with 45 stock
    const grnRes = invRepo.restockPurchase({
      storeId: 'store_lahore_main',
      userId: 'user_admin_01',
      invoiceNumber: 'GRN-2026-001',
      items: [
        {
          productId: 'prod_panadol_500',
          batchNumber: 'LOT-2027-DEC',
          expiryDate: '2027-12-31',
          quantity: 100,
          unitCostCents: 39500
        }
      ],
      notes: 'Monthly pharmaceutical shipment'
    });

    assert.strictEqual(grnRes.itemsProcessed, 1);

    // Stock should now be 145
    const level = dbManager.getRawDb().prepare(`SELECT current_stock FROM inventory_levels WHERE product_id = 'prod_panadol_500'`).get() as any;
    assert.strictEqual(level.current_stock, 145);

    // Check batches
    const batches = invRepo.getBatches({ productId: 'prod_panadol_500' });
    assert.ok(batches.length >= 3);
    const newBatch = batches.find((b) => b.batchNumber === 'LOT-2027-DEC');
    assert.ok(newBatch);
    assert.strictEqual(newBatch.remainingQty, 100);
    assert.strictEqual(newBatch.status, 'HEALTHY');

    dbManager.close();
  });
});
