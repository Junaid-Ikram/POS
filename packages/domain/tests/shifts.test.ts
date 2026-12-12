import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { ShiftEngine } from '../src/shifts.ts';

describe('Domain: Cash Drawer & Shift Reconciliation Engine', () => {
  it('should compute exact expected cash and zero variance on balanced drawer', () => {
    // Opening Float: Rs. 5,000 (500000 cents)
    // Cash Sales: Rs. 25,000 (2500000 cents)
    // Cash In: Rs. 1,000 (100000 cents)
    // Cash Out: Rs. 500 (50000 cents)
    // Expected = 5000 + 25000 + 1000 - 500 = Rs. 30,500 (3,050,000 cents)
    const summary = ShiftEngine.computeShiftReconciliation(
      500000,
      2500000,
      1000000,
      500000,
      200000,
      100000,
      50000,
      3050000 // Counted exactly 30,500
    );

    assert.strictEqual(summary.expectedCashInDrawerCents, 3050000);
    assert.strictEqual(summary.countedCashCents, 3050000);
    assert.strictEqual(summary.cashVarianceCents, 0);
    assert.strictEqual(summary.isOver, false);
    assert.strictEqual(summary.isShort, false);
  });

  it('should compute cash shortage variance correctly', () => {
    // Expected: Rs. 30,500, Counted: Rs. 30,000 -> Shortage of Rs. 500 (-50,000 cents)
    const summary = ShiftEngine.computeShiftReconciliation(
      500000,
      2500000,
      0,
      0,
      0,
      0,
      0,
      2950000
    );

    assert.strictEqual(summary.expectedCashInDrawerCents, 3000000);
    assert.strictEqual(summary.cashVarianceCents, -50000);
    assert.strictEqual(summary.isShort, true);
    assert.strictEqual(summary.isOver, false);
  });
});
