import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { ProductRepository } from '../src/repositories/product.repository.ts';

describe('Database: Performance Benchmarks (NFR-1 Barcode Lookup < 15ms)', () => {
  it('should resolve barcode lookup in less than 15ms on indexed SQLite table', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();

    // Populate 1,000 synthetic products into SQLite
    const rawDb = dbManager.getRawDb();
    const insertStmt = rawDb.prepare(`
      INSERT INTO products (
        id, store_id, sku, barcode, name, unit, cost_price_cents, selling_price_cents, is_active, created_at, updated_at
      ) VALUES (?, 'store_lahore_main', ?, ?, ?, 'PIECE', 10000, 15000, 1, '2026-01-01', '2026-01-01')
    `);

    rawDb.exec('BEGIN IMMEDIATE;');
    for (let i = 1; i <= 1000; i++) {
      const pad = i.toString().padStart(6, '0');
      insertStmt.run(`syn_prod_${i}`, `SKU-${pad}`, `8960000${pad}`, `Synthetic Product Item ${i}`);
    }
    rawDb.exec('COMMIT;');

    const prodRepo = new ProductRepository(rawDb);

    // Warmup
    prodRepo.findByBarcode('8960000000500');

    // Benchmark 100 consecutive random barcode lookups
    const start = performance.now();
    const iterations = 100;

    for (let i = 1; i <= iterations; i++) {
      const randomIdx = Math.floor(1 + Math.random() * 999).toString().padStart(6, '0');
      const found = prodRepo.findByBarcode(`8960000${randomIdx}`);
      assert.ok(found);
    }

    const elapsed = performance.now() - start;
    const avgLatencyMs = elapsed / iterations;

    // NFR-1 Target SLA: < 15ms per lookup (Typically < 0.1ms with SQLite B-Tree index)
    assert.ok(avgLatencyMs < 15, `Barcode lookup average latency ${avgLatencyMs.toFixed(3)}ms exceeded 15ms target!`);

    dbManager.close();
  });
});
