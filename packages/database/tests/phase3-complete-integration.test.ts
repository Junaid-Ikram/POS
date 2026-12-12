import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { ProductRepository } from '../src/repositories/product.repository.ts';
import { InventoryRepository } from '../src/repositories/inventory.repository.ts';
import { CustomerRepository } from '../src/repositories/customer.repository.ts';
import { ShiftRepository } from '../src/repositories/shift.repository.ts';
import { SaleRepository } from '../src/repositories/sale.repository.ts';
import { ReportRepository } from '../src/repositories/report.repository.ts';
import { SettingsRepository } from '../src/repositories/settings.repository.ts';
import { PaymentMethod, UnitOfMeasure } from '../../shared-types/src/index.ts';

describe('Phase 3: POS Operations & Store Management — Full Lifecycle Integration (TSK-311)', () => {
  it('should execute end-to-end store operations lifecycle cleanly', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();

    const rawDb = dbManager.getRawDb();
    const productRepo = new ProductRepository(rawDb);
    const invRepo = new InventoryRepository(rawDb);
    const customerRepo = new CustomerRepository(rawDb);
    const shiftRepo = new ShiftRepository(rawDb);
    const saleRepo = new SaleRepository(dbManager);
    const reportRepo = new ReportRepository(rawDb);
    const settingsRepo = new SettingsRepository(rawDb);

    const storeId = 'store_lahore_main';

    // 1. Product Catalog: Create item with variant and stock
    const kurti = productRepo.createProduct({
      storeId,
      name: 'Gul Ahmed Embroidered Lawn Kurti',
      sku: 'GUL-KURTI-2026',
      barcode: '8964000889900',
      unit: UnitOfMeasure.PIECE,
      costPriceCents: 250000,
      sellingPriceCents: 450000,
      taxRateId: 'tax_gst_standard',
      lowStockThreshold: 5,
      initialStock: 10
    });
    assert.ok(kurti.id.startsWith('prod_'));

    // 2. Inventory & GRN: Restock Panadol batches
    const grn = invRepo.restockPurchase({
      storeId,
      userId: 'user_admin_01',
      invoiceNumber: 'GRN-PHARMA-990',
      items: [
        {
          productId: 'prod_panadol_500',
          batchNumber: 'LOT-2028-JAN',
          expiryDate: '2028-01-31',
          quantity: 50,
          unitCostCents: 39000
        }
      ]
    });
    assert.strictEqual(grn.itemsProcessed, 1);

    // 3. Customer & Khata: Create credit customer
    const customer = customerRepo.createCustomer({
      storeId,
      name: 'Chaudhry Nisar Ahmad',
      phone: '0300-8889999',
      cnic: '35201-1122334-9',
      creditLimitCents: 5000000 // Rs. 50,000
    });
    assert.strictEqual(customer.currentBalanceCents, 0);

    // 4. Shift Management: Open Cashier Shift
    const shift = shiftRepo.openShift({
      storeId,
      registerId: 'REG-01',
      userId: 'user_cashier_01',
      openingFloatCents: 1000000 // Rs. 10,000 opening float
    });
    assert.strictEqual(shift.status, 'OPEN');

    // 5. Sale Transaction: Split tender (Cash + Customer Udhaar)
    // Buy: 1 Kurti (Rs. 4,500 = 450,000 cents + 18% GST = 531,000 cents)
    const saleResult = saleRepo.createSale({
      storeId,
      registerId: 'REG-01',
      sessionId: shift.id,
      userId: 'user_cashier_01',
      customerId: customer.id,
      items: [
        { productId: kurti.id, quantity: 1, unitPriceCents: 450000 }
      ],
      payments: [
        { method: PaymentMethod.CASH, amountCents: 200000 }, // Rs. 2,000 cash
        { method: PaymentMethod.UDHAAR_CREDIT, amountCents: 331000 } // Rs. 3,310 Udhaar
      ]
    });

    assert.strictEqual(saleResult.sale.status, 'COMPLETED');
    assert.strictEqual(saleResult.sale.totalCents, 531000);

    // Kurti stock should be 9
    const kurtiLookup = productRepo.findByBarcode('8964000889900');
    assert.strictEqual(kurtiLookup?.currentStock, 9);

    // Customer balance should be Rs. 3,310
    const custAfterSale = customerRepo.getById(customer.id);
    assert.strictEqual(custAfterSale?.currentBalanceCents, 331000);

    // 6. Return & Refund Workflow: Return Kurti and reverse debt
    const saleDetails = saleRepo.getSaleDetails(saleResult.sale.id);
    const saleItemId = saleDetails.items[0].id;

    const refundRes = saleRepo.refundSale({
      saleId: saleResult.sale.id,
      userId: 'user_admin_01',
      items: [{ saleItemId, productId: kurti.id, quantity: 1, restock: true }],
      refundMethod: PaymentMethod.UDHAAR_CREDIT,
      reason: 'Customer exchanged size'
    });

    assert.strictEqual(refundRes.refundedSale.status, 'REFUNDED');

    // Stock should be restored to 10
    const kurtiRestored = productRepo.findByBarcode('8964000889900');
    assert.strictEqual(kurtiRestored?.currentStock, 10);

    // Customer balance should be restored to 0
    const custAfterRefund = customerRepo.getById(customer.id);
    assert.strictEqual(custAfterRefund?.currentBalanceCents, 0);

    // 7. Store Settings & Shift Mode: Small Store Direct Mode
    const settings = settingsRepo.updateSettings(storeId, {
      name: 'Al-Madina Express Mini Mart',
      shiftMode: 'DISABLED'
    });
    assert.strictEqual(settings.shiftMode, 'DISABLED');

    // 8. Analytics & Reporting
    const valuation = reportRepo.getInventoryValuation(storeId);
    assert.ok(valuation.totalUnitsInStock > 0);
    assert.ok(valuation.totalCostValueCents > 0);

    dbManager.close();
  });
});
