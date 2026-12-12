import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseManager } from '../../database/src/connection.ts';
import { InboundReplayer } from '../src/inbound-replayer.ts';
import type { SyncEnvelope } from '../src/types.ts';

describe('Inbound Replication Journal & Idempotent Processing', () => {
  let dbManager: DatabaseManager;
  let replayer: InboundReplayer;

  beforeEach(() => {
    dbManager = new DatabaseManager(':memory:');
    replayer = new InboundReplayer(dbManager.getRawDb());

    // Seed test store
    dbManager.getRawDb().prepare(`
      INSERT INTO stores (id, name, code, vertical, address, city, created_at, updated_at)
      VALUES ('store_lahore_01', 'Lahore Branch', 'LHR01', 'GENERAL_RETAIL', 'Main Blvd', 'Lahore', '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
    `).run();

    // Seed test user
    dbManager.getRawDb().prepare(`
      INSERT INTO users (id, store_id, username, full_name, email, role, pin_hash, salt, is_active, created_at, updated_at)
      VALUES ('user_replicated', 'store_lahore_01', 'cashier_rep', 'Cashier Replicated', 'rep@example.com', 'CASHIER', 'hash', 'salt123', 1, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
    `).run();

    // Seed test product
    dbManager.getRawDb().prepare(`
      INSERT INTO products (id, store_id, name, sku, barcode, unit, cost_price_cents, selling_price_cents, is_active, created_at, updated_at)
      VALUES ('prod_rice', 'store_lahore_01', 'Basmati Rice 1kg', 'SKU-RICE', '89640001', 'PIECE', 20000, 25000, 1, '2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z');
    `).run();
  });

  it('should replay a sale and record it in sales and sync_inbox tables', () => {
    const saleEnvelope: SyncEnvelope = {
      id: 'env_sale_001',
      originTerminalId: 'till_02',
      originStoreId: 'store_lahore_01',
      entityType: 'SALE',
      entityId: 'sale_001',
      changeType: 'INSERT',
      lamportTimestamp: 1,
      nonce: 'n1',
      createdAt: new Date().toISOString(),
      payload: {
        id: 'sale_001',
        invoiceNumber: 'INV-T2-001',
        storeId: 'store_lahore_01',
        registerId: 'till_02',
        subtotalCents: 25000,
        discountCents: 0,
        taxCents: 0,
        totalCents: 25000,
        items: [
          {
            id: 'item_001',
            productId: 'prod_rice',
            name: 'Basmati Rice 1kg',
            sku: 'SKU-RICE',
            quantity: 1,
            unitPriceCents: 25000,
            unitCostCents: 20000
          }
        ],
        payments: [
          {
            id: 'pay_001',
            method: 'CASH',
            amountCents: 25000,
            changeCents: 0
          }
        ]
      }
    };

    const res = replayer.processBatch([saleEnvelope]);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.acceptedCount, 1);
    assert.strictEqual(res.duplicateCount, 0);

    // Verify row in sales table
    const saleRow = dbManager.getRawDb().prepare('SELECT * FROM sales WHERE id = ?').get('sale_001') as any;
    assert.ok(saleRow);
    assert.strictEqual(saleRow.invoice_number, 'INV-T2-001');
    assert.strictEqual(saleRow.total_cents, 25000);

    // Verify row in sync_inbox table
    const inboxRow = dbManager.getRawDb().prepare('SELECT * FROM sync_inbox WHERE id = ?').get('env_sale_001') as any;
    assert.ok(inboxRow);
    assert.strictEqual(inboxRow.origin_terminal_id, 'till_02');

    // Send the SAME envelope again — must be detected as duplicate!
    const resDuplicate = replayer.processBatch([saleEnvelope]);
    assert.strictEqual(resDuplicate.acceptedCount, 0);
    assert.strictEqual(resDuplicate.duplicateCount, 1);
  });

  it('should replay an inventory delta and update stock levels correctly', () => {
    // Initial stock setup: 50 units
    dbManager.getRawDb().prepare(`
      INSERT INTO inventory_levels (id, store_id, product_id, current_stock, updated_at)
      VALUES ('inv_1', 'store_lahore_01', 'prod_rice', 50, '2026-10-01T00:00:00Z');
    `).run();

    const deltaEnvelope: SyncEnvelope = {
      id: 'env_delta_001',
      originTerminalId: 'till_02',
      originStoreId: 'store_lahore_01',
      entityType: 'INVENTORY_DELTA',
      entityId: 'prod_rice',
      changeType: 'DELTA',
      lamportTimestamp: 2,
      nonce: 'n2',
      createdAt: new Date().toISOString(),
      payload: {
        storeId: 'store_lahore_01',
        productId: 'prod_rice',
        deltaQty: -3,
        reason: 'Till 2 Cash Sale',
        referenceId: 'sale_002'
      }
    };

    const res = replayer.processBatch([deltaEnvelope]);
    assert.strictEqual(res.success, true);
    assert.strictEqual(res.acceptedCount, 1);

    // Verify inventory level is now 50 - 3 = 47
    const invRow = dbManager.getRawDb().prepare('SELECT current_stock FROM inventory_levels WHERE product_id = ?').get('prod_rice') as any;
    assert.strictEqual(invRow.current_stock, 47);

    // Verify inventory movement was recorded
    const imRow = dbManager.getRawDb().prepare('SELECT * FROM inventory_movements WHERE product_id = ?').get('prod_rice') as any;
    assert.ok(imRow);
    assert.strictEqual(imRow.balance_after, 47);
  });
});
