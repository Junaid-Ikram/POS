import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { CustomerRepository } from '../src/repositories/customer.repository.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';

describe('Database: Customer & Khata Udhaar Management (TSK-304)', () => {
  it('should create customer profile with credit limit and update contact details', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const custRepo = new CustomerRepository(dbManager.getRawDb());

    const created = custRepo.createCustomer({
      storeId: 'store_lahore_main',
      name: 'Malik Zafar Iqbal',
      phone: '0301-7788990',
      cnic: '35201-9988776-5',
      address: 'Shop # 12, Anarkali Bazaar, Lahore',
      creditLimitCents: 10000000 // Rs. 100,000
    });

    assert.ok(created.id.startsWith('cust_'));
    assert.strictEqual(created.name, 'Malik Zafar Iqbal');
    assert.strictEqual(created.creditLimitCents, 10000000);
    assert.strictEqual(created.currentBalanceCents, 0);

    // Update customer credit limit
    const updated = custRepo.updateCustomer(created.id, {
      creditLimitCents: 15000000
    });
    assert.strictEqual(updated.creditLimitCents, 15000000);

    dbManager.close();
  });

  it('should maintain accurate Khata debit/credit ledger upon receiving debt payment', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const custRepo = new CustomerRepository(dbManager.getRawDb());

    // Rasheed starts with Rs. 12,500 (1,250,000 cents) balance from seed
    const rasheed = custRepo.findByPhone('0300-1234567');
    assert.ok(rasheed);
    assert.strictEqual(rasheed?.currentBalanceCents, 1250000);

    // Record partial debt payment of Rs. 5,000 (500,000 cents)
    const payRes = custRepo.recordPayment({
      customerId: rasheed!.id,
      storeId: 'store_lahore_main',
      userId: 'user_cashier_01',
      amountCents: 500000,
      method: PaymentMethod.CASH,
      referenceNumber: 'RCP-UDHAAR-01',
      notes: 'Cash payment received from Haji Rasheed'
    });

    assert.strictEqual(payRes.customer.currentBalanceCents, 750000); // Rs. 7,500 remaining
    assert.strictEqual(payRes.ledgerEntry.creditCents, 500000);
    assert.strictEqual(payRes.ledgerEntry.balanceAfterCents, 750000);

    // Inspect ledger entries
    const ledger = custRepo.getCustomerLedgerEntries(rasheed!.id);
    assert.ok(ledger.length >= 1);
    assert.strictEqual(ledger[0].creditCents, 500000);

    dbManager.close();
  });
});
