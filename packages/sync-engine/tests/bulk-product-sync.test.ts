import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseManager } from '../../database/src/connection.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { SyncOutboxRepository } from '../../database/src/repositories/sync-outbox.repository.ts';
import {
  generateSampleProductTemplateXlsx,
  parseSpreadsheetBuffer,
  autoMapProductColumns,
  mapRawRowsToNormalizedProductRows
} from '../../database/src/index.ts';
import { InboundReplayer } from '../src/inbound-replayer.ts';

describe('Multi-Terminal Replication of Bulk File-Imported & Barcode-Scanned Products', () => {
  it('replicates bulk-imported .xlsx products, auto-created categories/brands, and restock deltas to Peer Terminal 2', () => {
    const dbTerm1 = new DatabaseManager(':memory:');
    const dbTerm2 = new DatabaseManager(':memory:');
    dbTerm1.seedDemoData();
    dbTerm2.seedDemoData();

    const prodRepo1 = new ProductRepository(dbTerm1.getRawDb());
    const outboxRepo1 = new SyncOutboxRepository(dbTerm1.getRawDb());
    const prodRepo2 = new ProductRepository(dbTerm2.getRawDb());
    const replayer2 = new InboundReplayer(dbTerm2.getRawDb());
    const storeId = 'store_lahore_main';

    // Clear initial seed outbox if any
    dbTerm1.getRawDb().exec('DELETE FROM sync_outbox;');

    // 1. Terminal 1 imports the Excel (.xlsx) template containing 3 products & new categories/brands
    const xlsxBuf = generateSampleProductTemplateXlsx('GROCERY');
    const parsed = parseSpreadsheetBuffer(xlsxBuf, 'products.xlsx');
    const mapping = autoMapProductColumns(parsed.headers);
    const rows = mapRawRowsToNormalizedProductRows(parsed.rows, mapping);

    const commitRes = prodRepo1.commitBulkImport(rows, {
      storeId,
      duplicateStrategy: 'REJECT_DUPLICATES',
      source: 'FILE_IMPORT'
    });
    assert.equal(commitRes.succeededCount, 3);
    assert.equal(commitRes.failedCount, 0);

    // 2. Terminal 1 also scans an existing imported barcode ('8964000100101') in UPDATE_EXISTING restock mode (+5 units)
    const restockRes = prodRepo1.commitBulkImport(
      [
        {
          ...rows[0],
          sellingPrice: '1800',
          stockQty: '5'
        }
      ],
      {
        storeId,
        duplicateStrategy: 'UPDATE_EXISTING',
        duplicateStockMode: 'ADD_TO_EXISTING',
        source: 'BARCODE_SCANNER'
      }
    );
    assert.equal(restockRes.succeededCount, 1);
    assert.equal(prodRepo1.findByBarcode('8964000100101', storeId)?.currentStock, 50); // 45 + 5

    // 3. Replay all pending sync_outbox envelopes from Terminal 1 onto Terminal 2
    const pending = outboxRepo1.getPendingRecords(200);
    assert.ok(pending.length >= 6, 'Outbox must contain categories, brands, products, and inventory delta');

    let lamport = 1;
    for (const rec of pending) {
      replayer2.applyEnvelope({
        id: rec.id,
        originTerminalId: 'term_01',
        originStoreId: storeId,
        entityType: rec.entityType as any,
        entityId: rec.entityId,
        changeType: rec.changeType as any,
        lamportTimestamp: lamport++,
        nonce: `n_${lamport}`,
        createdAt: rec.createdAt,
        payload: JSON.parse(rec.payloadJson)
      });
    }

    // 4. Verify Terminal 2 immediately resolves all 3 imported barcodes with exact synchronized stock & updated price
    const syncedRiceOnTerm2 = prodRepo2.findByBarcode('8964000100101', storeId);
    const syncedMilkOnTerm2 = prodRepo2.findByBarcode('8964000100102', storeId);
    const syncedTeaOnTerm2 = prodRepo2.findByBarcode('8964000100103', storeId);

    assert.ok(syncedRiceOnTerm2, 'Terminal 2 must resolve bulk-imported barcode 8964000100101');
    assert.equal(syncedRiceOnTerm2?.name, 'Super Kernel Basmati Rice 5kg');
    assert.equal(syncedRiceOnTerm2?.sellingPriceCents, 180000);
    assert.equal(syncedRiceOnTerm2?.currentStock, 50);

    assert.ok(syncedMilkOnTerm2);
    assert.equal(syncedMilkOnTerm2?.currentStock, 120);

    assert.ok(syncedTeaOnTerm2);
    assert.equal(syncedTeaOnTerm2?.currentStock, 60);

    dbTerm1.close();
    dbTerm2.close();
  });
});
