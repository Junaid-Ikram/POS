import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { InventoryEngine } from '../src/inventory.ts';
import type { ProductBatch } from '../../shared-types/src/index.ts';

describe('Domain: FIFO Inventory & Batch Depletion Engine', () => {
  it('should deplete stock from earliest expiring batches first', () => {
    const batches: ProductBatch[] = [
      {
        id: 'batch_2027_06',
        productId: 'prod_panadol',
        batchNumber: 'LOT-B2',
        expiryDate: '2027-06-30', // Later expiry
        costPriceCents: 3500, // Rs. 35.00
        initialQty: 100,
        remainingQty: 50,
        isRecalled: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01'
      },
      {
        id: 'batch_2026_12',
        productId: 'prod_panadol',
        batchNumber: 'LOT-A1',
        expiryDate: '2026-12-31', // Earliest expiry!
        costPriceCents: 3000, // Rs. 30.00
        initialQty: 50,
        remainingQty: 20,
        isRecalled: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01'
      }
    ];

    // Request 30 units:
    // Should take all 20 from LOT-A1 (cost Rs. 30 = 60000 cents)
    // + 10 from LOT-B2 (cost Rs. 35 = 35000 cents)
    // Total COGS = 95,000 cents
    const res = InventoryEngine.allocateFIFOBatches(batches, 30);

    assert.strictEqual(res.isFullyFulfilled, true);
    assert.strictEqual(res.fulfilledQuantity, 30);
    assert.strictEqual(res.allocations.length, 2);

    assert.strictEqual(res.allocations[0].batchId, 'batch_2026_12');
    assert.strictEqual(res.allocations[0].depletedQuantity, 20);

    assert.strictEqual(res.allocations[1].batchId, 'batch_2027_06');
    assert.strictEqual(res.allocations[1].depletedQuantity, 10);

    assert.strictEqual(res.totalCogsCents, 60000 + 35000);
  });
});
