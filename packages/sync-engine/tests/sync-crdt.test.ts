import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LamportClock } from '../src/lamport-clock.ts';
import { InventoryDeltaResolver } from '../src/inventory-delta-resolver.ts';
import { SyncAuth } from '../src/auth.ts';

describe('Lamport Logical Clock & Causality', () => {
  it('should monotonically tick local logical time', () => {
    const clock = new LamportClock(10);
    assert.strictEqual(clock.getTime(), 10);
    assert.strictEqual(clock.tick(), 11);
    assert.strictEqual(clock.tick(), 12);
  });

  it('should advance clock past incoming peer timestamps on witness', () => {
    const localClock = new LamportClock(5);
    // Peer arrives with timestamp 15
    const updated = localClock.witness(15);
    assert.strictEqual(updated, 16);
    assert.strictEqual(localClock.getTime(), 16);
  });
});

describe('Inventory Delta CRDT Commutative Aggregation', () => {
  it('should commute additions and subtractions identically regardless of order', () => {
    const initialStock = 100;
    const delta1 = { storeId: 's1', productId: 'p1', deltaQty: -5, reason: 'Sale T1', referenceId: 's1' };
    const delta2 = { storeId: 's1', productId: 'p1', deltaQty: -3, reason: 'Sale T2', referenceId: 's2' };
    const delta3 = { storeId: 's1', productId: 'p1', deltaQty: +20, reason: 'Restock', referenceId: 'po1' };

    // Order A: 1 -> 2 -> 3
    const resultA = InventoryDeltaResolver.aggregateDeltas(initialStock, [delta1, delta2, delta3]);

    // Order B: 3 -> 1 -> 2
    const resultB = InventoryDeltaResolver.aggregateDeltas(initialStock, [delta3, delta1, delta2]);

    // Order C: 2 -> 3 -> 1
    const resultC = InventoryDeltaResolver.aggregateDeltas(initialStock, [delta2, delta3, delta1]);

    assert.strictEqual(resultA, 112);
    assert.strictEqual(resultB, 112);
    assert.strictEqual(resultC, 112);
  });
});

describe('Peer HMAC Signature & Tamper Detection', () => {
  const secretKey = 'super_secret_master_license_key_hmac';
  const payload = JSON.stringify({ saleId: 'sale_999', totalCents: 15000 });

  it('should generate valid signature that passes verification', () => {
    const sig = SyncAuth.signPayload(payload, secretKey);
    assert.strictEqual(typeof sig, 'string');
    assert.strictEqual(SyncAuth.verifySignature(payload, sig, secretKey), true);
  });

  it('should reject tampered payload or incorrect secret', () => {
    const sig = SyncAuth.signPayload(payload, secretKey);
    const tamperedPayload = JSON.stringify({ saleId: 'sale_999', totalCents: 500 });
    assert.strictEqual(SyncAuth.verifySignature(tamperedPayload, sig, secretKey), false);
    assert.strictEqual(SyncAuth.verifySignature(payload, sig, 'wrong_key'), false);
  });
});

