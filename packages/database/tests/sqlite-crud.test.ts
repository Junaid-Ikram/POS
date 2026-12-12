import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { ProductRepository } from '../src/repositories/product.repository.ts';
import { ShiftRepository } from '../src/repositories/shift.repository.ts';
import { CustomerRepository } from '../src/repositories/customer.repository.ts';
import { SyncOutboxRepository } from '../src/repositories/sync-outbox.repository.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';

describe('Database: SQLite Connection, Shift & Customer Management', () => {
  it('should initialize SQLite database and seed Pakistani retail data', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();

    const prodRepo = new ProductRepository(dbManager.getRawDb());
    const lookup = prodRepo.findByBarcode('8964000123456');

    assert.ok(lookup);
    assert.strictEqual(lookup.name, 'Nestle MilkPak 1 Litre');
    assert.strictEqual(lookup.sellingPriceCents, 28000);
    assert.strictEqual(lookup.taxRateBasisPoints, 1800);

    dbManager.close();
  });

  it('should handle complete shift lifecycle (open -> cash-in/out -> close with variance)', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();

    const shiftRepo = new ShiftRepository(dbManager.getRawDb());

    // 1. Open Shift with Rs. 5,000 float (500,000 cents)
    const shift = shiftRepo.openShift({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      userId: 'user_cashier_01',
      openingFloatCents: 500000,
      notes: 'Morning Shift'
    });

    assert.strictEqual(shift.status, 'OPEN');
    assert.strictEqual(shift.openingFloatCents, 500000);
    assert.strictEqual(shift.expectedCashCents, 500000);

    // 2. Add Cash In (Float addition of Rs. 1,000)
    shiftRepo.addCashMovement({
      sessionId: shift.id,
      userId: 'user_cashier_01',
      type: 'CASH_IN',
      amountCents: 100000,
      reason: 'Additional change from vault'
    });

    // 3. Add Cash Out (Petty cash of Rs. 200)
    shiftRepo.addCashMovement({
      sessionId: shift.id,
      userId: 'user_cashier_01',
      type: 'CASH_OUT',
      amountCents: 20000,
      reason: 'Cleaning supplies'
    });

    // 4. Close Shift (Expected: 5000 + 1000 - 200 = Rs. 5,800. Counted: Rs. 5,800)
    const closed = shiftRepo.closeShift({
      sessionId: shift.id,
      userId: 'user_cashier_01',
      countedCashCents: 580000,
      notes: 'Balanced drawer'
    });

    assert.strictEqual(closed.status, 'CLOSED');
    assert.strictEqual(closed.expectedCashCents, 580000);
    assert.strictEqual(closed.varianceCents, 0);

    dbManager.close();
  });

  it('should record customer Udhaar payments and maintain accurate balance ledger', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();

    const custRepo = new CustomerRepository(dbManager.getRawDb());

    // Haji Abdul Rasheed initial balance: Rs. 12,500 (1,250,000 cents)
    const cust = custRepo.getById('cust_rasheed_01');
    assert.ok(cust);
    assert.strictEqual(cust.currentBalanceCents, 1250000);

    // Customer pays Rs. 5,000 cash towards balance
    const result = custRepo.recordPayment({
      customerId: 'cust_rasheed_01',
      storeId: 'store_lahore_main',
      userId: 'user_cashier_01',
      amountCents: 500000,
      method: PaymentMethod.CASH,
      referenceNumber: 'RCPT-UDHAAR-001',
      notes: 'Partial payment via cash'
    });

    assert.strictEqual(result.customer.currentBalanceCents, 750000); // 12,500 - 5,000 = Rs. 7,500
    assert.strictEqual(result.ledgerEntry.creditCents, 500000);
    assert.strictEqual(result.ledgerEntry.balanceAfterCents, 750000);

    dbManager.close();
  });
});
