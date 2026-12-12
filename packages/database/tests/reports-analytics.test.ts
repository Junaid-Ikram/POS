import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { ReportRepository } from '../src/repositories/report.repository.ts';
import { ShiftRepository } from '../src/repositories/shift.repository.ts';
import { SaleRepository } from '../src/repositories/sale.repository.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';

describe('Database: Reports & Analytics Engine (TSK-307)', () => {
  it('should compute accurate sales summary, product profit margins, and Udhaar debt aging', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();

    const shiftRepo = new ShiftRepository(dbManager.getRawDb());
    const saleRepo = new SaleRepository(dbManager);
    const reportRepo = new ReportRepository(dbManager.getRawDb());

    const shift = shiftRepo.openShift({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      userId: 'user_cashier_01',
      openingFloatCents: 500000
    });

    // 1. Perform 2 sales
    saleRepo.createSale({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      sessionId: shift.id,
      userId: 'user_cashier_01',
      items: [{ productId: 'prod_milkpak_1l', quantity: 5, unitPriceCents: 28000 }],
      payments: [{ method: PaymentMethod.CASH, amountCents: 165200 }]
    });

    saleRepo.createSale({
      storeId: 'store_lahore_main',
      registerId: 'REG-01',
      sessionId: shift.id,
      userId: 'user_cashier_01',
      customerId: 'cust_rasheed_01',
      items: [{ productId: 'prod_panadol_500', quantity: 2, unitPriceCents: 45000 }],
      payments: [{ method: PaymentMethod.UDHAAR_CREDIT, amountCents: 90000 }]
    });

    // 2. Test Daily Sales Summary
    const summary = reportRepo.getDailySalesSummary('store_lahore_main');
    assert.strictEqual(summary.totalInvoices, 2);
    assert.strictEqual(summary.totalNetSalesCents, 255200); // 165,200 + 90,000
    assert.strictEqual(summary.paymentBreakdown.cashCents, 165200);
    assert.strictEqual(summary.paymentBreakdown.udhaarCents, 90000);

    // 3. Test Product Performance
    const perf = reportRepo.getProductPerformance('store_lahore_main', 5);
    assert.ok(perf.length >= 2);
    const milkpak = perf.find((p) => p.productId === 'prod_milkpak_1l');
    assert.ok(milkpak);
    assert.strictEqual(milkpak?.quantitySold, 5);
    assert.ok(milkpak!.profitMarginPercent > 0);

    // 4. Test Udhaar Debt Aging
    const udhaarReport = reportRepo.getUdhaarAgingReport('store_lahore_main');
    assert.ok(udhaarReport.totalCustomersWithDebt >= 1);
    const rasheedDebt = udhaarReport.debtors.find((d) => d.name === 'Haji Abdul Rasheed');
    assert.ok(rasheedDebt);
    assert.ok(rasheedDebt!.currentBalanceCents > 0);

    // 5. Test Inventory Valuation
    const valuation = reportRepo.getInventoryValuation('store_lahore_main');
    assert.ok(valuation.totalUnitsInStock > 0);
    assert.ok(valuation.totalCostValueCents > 0);
    assert.ok(valuation.totalRetailValueCents > valuation.totalCostValueCents);
    assert.ok(valuation.potentialProfitCents > 0);

    dbManager.close();
  });
});
