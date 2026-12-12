import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { PaymentMethod } from '../../shared-types/src/index.ts';
import { PaymentEngine } from '../src/payments.ts';

describe('Domain: Split Payment & Reconciliation Engine', () => {
  it('should reconcile exact cash payment', () => {
    const res = PaymentEngine.reconcilePayments(150000, [
      { method: PaymentMethod.CASH, amountCents: 150000 }
    ]);
    assert.strictEqual(res.isFullyPaid, true);
    assert.strictEqual(res.changeDueCents, 0);
    assert.strictEqual(res.remainingDueCents, 0);
    assert.strictEqual(res.errors.length, 0);
  });

  it('should calculate exact change on cash overpayment', () => {
    // Payable Rs. 1,250.00, Customer tenders Rs. 1,500.00 cash -> Change Rs. 250.00
    const res = PaymentEngine.reconcilePayments(125000, [
      { method: PaymentMethod.CASH, amountCents: 150000 }
    ]);
    assert.strictEqual(res.isFullyPaid, true);
    assert.strictEqual(res.changeDueCents, 25000);
    assert.strictEqual(res.remainingDueCents, 0);
  });

  it('should reconcile multi-tender split payment (Cash + Card + JazzCash)', () => {
    // Total Rs. 6,500.00 = Rs. 2,000 Cash + Rs. 3,500 JazzCash + Rs. 1,000 Card
    const res = PaymentEngine.reconcilePayments(650000, [
      { method: PaymentMethod.CASH, amountCents: 200000 },
      { method: PaymentMethod.JAZZCASH_QR, amountCents: 350000 },
      { method: PaymentMethod.CARD_1LINK, amountCents: 100000 }
    ]);
    assert.strictEqual(res.isFullyPaid, true);
    assert.strictEqual(res.totalPaidCents, 650000);
    assert.strictEqual(res.changeDueCents, 0);
    assert.strictEqual(res.errors.length, 0);
  });

  it('should enforce customer credit limit on Udhaar sales', () => {
    // Credit Limit: Rs. 10,000 (1,000,000 cents), Current Balance: Rs. 8,000 (800,000 cents)
    // Attempting Rs. 3,000 Udhaar -> Total would be Rs. 11,000 (Exceeds limit by Rs. 1,000)
    const res = PaymentEngine.reconcilePayments(
      300000,
      [{ method: PaymentMethod.UDHAAR_CREDIT, amountCents: 300000 }],
      { creditLimitCents: 1000000, currentBalanceCents: 800000 }
    );
    assert.strictEqual(res.isFullyPaid, false);
    assert.ok(res.errors.some((e) => e.includes('Credit limit exceeded')));
  });
});
