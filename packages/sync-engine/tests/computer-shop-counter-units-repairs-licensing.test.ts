import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { DatabaseManager } from '../../database/src/connection.ts';
import { TradeOperationsRepository } from '../../database/src/repositories/trade-operations.repository.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { SaleRepository } from '../../database/src/repositories/sale.repository.ts';
import { SyncOutboxRepository } from '../../database/src/repositories/sync-outbox.repository.ts';
import { InboundReplayer } from '../src/inbound-replayer.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';
import {
  resolveFeaturesForBusinessType,
  SELECTABLE_BUSINESS_TYPES,
  isTradeBusinessType
} from '../../licensing-core/src/features/business-type-mapping.ts';
import { LicenseAuthorityService } from '../../licensing-core/src/server/license-service.ts';
import { EntitlementService } from '../../../apps/desktop-pos/renderer/src/services/entitlement.ts';

function createTempDb(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(dir, 'pos.db');
  const manager = new DatabaseManager(dbPath);
  const db = manager.getRawDb();
  return { dir, dbPath, manager, db };
}

function seedStoreAndProduct(manager: DatabaseManager, storeId: string) {
  const db = manager.getRawDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO stores (id, name, code, vertical, license_id, business_id, city, is_headquarters, created_at, updated_at)
     VALUES (?, 'Apex Laptops & PC', 'STR-COMP', 'TRADE_ELECTRONICS', 'lic_comp_1', 'biz_comp_1', 'Lahore', 1, ?, ?)`
  ).run(storeId, now, now);

  db.prepare(
    `INSERT OR IGNORE INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
     VALUES
      ('usr_admin', ?, 'lic_comp_1', 'biz_comp_1', 'admin', 'Junaid Admin', 'hash', 'salt', 'ADMIN', 1, ?, ?),
      ('usr_sales', ?, 'lic_comp_1', 'biz_comp_1', 'ali_sales', 'Ali Salesman', 'hash', 'salt', 'SALES_EXEC', 1, ?, ?),
      ('usr_cashier', ?, 'lic_comp_1', 'biz_comp_1', 'sara_cash', 'Sara Cashier', 'hash', 'salt', 'CASHIER', 1, ?, ?)`
  ).run(storeId, now, now, storeId, now, now, storeId, now, now);

  const prodRepo = new ProductRepository(db);
  const product = prodRepo.createProduct({
    storeId,
    name: 'Lenovo ThinkPad T14 Gen 4 (i7 / 16GB / 512GB)',
    sku: 'LAP-T14-G4',
    barcode: '8961000012345',
    costPriceCents: 18500000,
    sellingPriceCents: 22500000,
    initialStock: 0,
    unit: 'PIECE',
    serialTrackingEnabled: true,
    warrantyDays: 365
  });
  return product;
}

test('1. Licensing Authority splits 4 independent trade business types & reassigns legacy trade_electronics without data loss', () => {
  assert.ok(SELECTABLE_BUSINESS_TYPES.includes('computer_laptop'));
  assert.ok(SELECTABLE_BUSINESS_TYPES.includes('electronics_appliances'));
  assert.ok(SELECTABLE_BUSINESS_TYPES.includes('electrical_sanitary'));
  assert.ok(SELECTABLE_BUSINESS_TYPES.includes('solar_inverter'));
  assert.ok(!SELECTABLE_BUSINESS_TYPES.includes('trade_electronics' as any));

  for (const t of ['computer_laptop', 'electronics_appliances', 'electrical_sanitary', 'solar_inverter'] as const) {
    assert.equal(isTradeBusinessType(t), true);
    const feats = resolveFeaturesForBusinessType(t);
    assert.ok(feats.includes(t));
    assert.ok(feats.includes('trade_electronics'));
  }

  const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'billmate-auth-rebind-'));
  try {
    const svc = new LicenseAuthorityService(authDir);
    const customer = svc.createCustomer({
      name: 'Legacy Tech Owner',
      email: 'owner@legacytech.pk',
      phone: '+923001112233',
      city: 'Lahore'
    });
    const biz = svc.createBusiness({
      customerId: customer.id,
      name: 'Legacy Tech Center',
      vertical: 'trade_electronics'
    });
    const { license } = svc.createLicense({
      customerId: customer.id,
      businessId: biz.id,
      plan: 'enterprise',
      features: [...resolveFeaturesForBusinessType('trade_electronics'), 'fbr_integration'],
      maxDevices: 3,
      maxBranches: 1,
      validDays: 365,
      offlineLeaseDays: 14
    });

    const updatedBiz = svc.updateBusiness(biz.id, { vertical: 'computer_laptop' });
    assert.equal(updatedBiz.vertical, 'computer_laptop');

    const updatedLic = svc.getAllLicenses().find((l: any) => l.id === license.id)!;
    assert.ok(updatedLic.features.includes('computer_laptop'));
    assert.ok(updatedLic.features.includes('trade_electronics'));
    assert.ok(updatedLic.features.includes('fbr_integration'));
    assert.equal(updatedLic.id, license.id);

    // Regression: Outlet initially created with 'grocery' vertical, then issued a 'computer_laptop' license
    const nxtBiz = svc.createBusiness({
      customerId: customer.id,
      name: 'NXTGEN Store',
      vertical: 'grocery'
    });
    const nxtIssued = svc.createLicense({
      customerId: customer.id,
      businessId: nxtBiz.id,
      businessType: 'computer_laptop',
      plan: 'professional',
      features: resolveFeaturesForBusinessType('computer_laptop'),
      maxDevices: 2,
      maxBranches: 1,
      maxUsers: 5,
      expiresAt: new Date(Date.now() + 365 * 86400000).toISOString()
    });
    assert.equal(nxtIssued.signedArtifact.payload.business_type, 'computer_laptop');
    assert.ok(nxtIssued.signedArtifact.payload.features.includes('computer_laptop'));
    assert.ok(!nxtIssued.signedArtifact.payload.features.includes('grocery'));

    const nxtActivated = svc.activateDevice({
      licenseKey: nxtIssued.license.licenseKey,
      deviceId: 'dev_nxtgen_01',
      deviceName: 'Omen',
      platform: 'win32',
      appVersion: '1.0.5'
    });
    assert.equal(nxtActivated.licenseArtifact.payload.business_type, 'computer_laptop');
    assert.equal(EntitlementService.isFeatureLicensed(nxtActivated.licenseArtifact.payload, 'trade_electronics'), true);
    assert.equal(EntitlementService.isFeatureLicensed(nxtActivated.licenseArtifact.payload, 'grocery'), false);

    // Regression: Reassigning an already-issued 'grocery' license to 'computer_laptop' via updateLicense
    // hot-refreshes the signed artifact on heartbeat without data loss
    const groceryBiz = svc.createBusiness({
      customerId: customer.id,
      name: 'Accidental Grocery Outlet',
      vertical: 'grocery'
    });
    const groceryLic = svc.createLicense({
      customerId: customer.id,
      businessId: groceryBiz.id,
      businessType: 'grocery',
      plan: 'professional',
      features: resolveFeaturesForBusinessType('grocery'),
      maxDevices: 2,
      maxBranches: 1,
      maxUsers: 5,
      expiresAt: new Date(Date.now() + 365 * 86400000).toISOString()
    });
    svc.activateDevice({
      licenseKey: groceryLic.license.licenseKey,
      deviceId: 'dev_rebind_01',
      deviceName: 'Counter PC',
      platform: 'win32',
      appVersion: '1.0.5'
    });
    svc.updateLicense(groceryLic.license.id, { businessType: 'computer_laptop' });
    const hb = svc.validateHeartbeat(groceryLic.license.id, 'dev_rebind_01');
    assert.equal(hb.licenseArtifact?.payload.business_type, 'computer_laptop');
    assert.ok(hb.licenseArtifact?.payload.features.includes('computer_laptop'));
    assert.ok(!hb.licenseArtifact?.payload.features.includes('grocery'));
    assert.equal(EntitlementService.isFeatureLicensed(hb.licenseArtifact?.payload, 'trade_electronics'), true);
  } finally {
    fs.rmSync(authDir, { recursive: true, force: true });
  }
});

test('2. Full Computer Shop Workflow: Display vs Backroom, Barcode Lookup, Salesman->Cashier Draft, Double-Sell Block, Admin-Only Refund, 3rd-Party Repairs & Multi-Terminal Sync', () => {
  const t1 = createTempDb('billmate-comp-t1-');
  const t2 = createTempDb('billmate-comp-t2-');

  try {
    const storeId = 'store_comp_1';
    const laptop = seedStoreAndProduct(t1.manager, storeId);
    seedStoreAndProduct(t2.manager, storeId);

    const trade1 = new TradeOperationsRepository(t1.manager);
    const saleRepo1 = new SaleRepository(t1.manager);
    const outbox1 = new SyncOutboxRepository(t1.db);
    const replayer2 = new InboundReplayer(t2.db);
    const trade2 = new TradeOperationsRepository(t2.manager);
    const saleRepo2 = new SaleRepository(t2.manager);

    // A. Stock-In 2 laptops: 1 IN_STOCK (backroom) and 1 ON_DISPLAY (ready for sale)
    const stockInBackroom = trade1.recordStockInWithSerials({
      storeId,
      userId: 'usr_admin',
      productId: laptop.id,
      quantity: 1,
      unitCostCents: 18500000,
      supplierName: 'Lenovo PK',
      purchaseRef: 'GRN-101',
      serialNumbers: ['MFR-SN-BACKROOM-001'],
      initialStatus: 'IN_STOCK',
      autoGenerateUnitBarcodes: true,
      warrantyDays: 365
    });
    const backroomUnit = stockInBackroom.registeredUnits[0];
    assert.ok(backroomUnit.unitCode.startsWith('UNT-'));
    assert.equal(backroomUnit.unitBarcode.length, 13);
    assert.equal(backroomUnit.status, 'IN_STOCK');

    const stockInDisplay = trade1.recordStockInWithSerials({
      storeId,
      userId: 'usr_admin',
      productId: laptop.id,
      quantity: 1,
      unitCostCents: 18500000,
      supplierName: 'Lenovo PK',
      purchaseRef: 'GRN-102',
      serialNumbers: ['MFR-SN-DISPLAY-002'],
      initialStatus: 'ON_DISPLAY',
      autoGenerateUnitBarcodes: true,
      warrantyDays: 365
    });
    const displayUnit = stockInDisplay.registeredUnits[0];
    assert.equal(displayUnit.status, 'ON_DISPLAY');
    assert.notEqual(displayUnit.unitBarcode, backroomUnit.unitBarcode);

    // B. Visibility: Salesman sees ONLY ON_DISPLAY units & cost price is stripped; Admin sees both
    const salesmanView = trade1.listSerialRegistry({ storeId, onlyDisplay: true, hideCostPrice: true });
    assert.equal(salesmanView.length, 1);
    assert.equal(salesmanView[0].serialNumber, 'MFR-SN-DISPLAY-002');
    assert.equal(salesmanView[0].unitCostCents, undefined);

    const adminView = trade1.listSerialRegistry({ storeId, status: 'ALL', hideCostPrice: false });
    assert.equal(adminView.length, 2);
    assert.equal(adminView[0].unitCostCents, 18500000);

    // Admin can toggle IN_STOCK -> ON_DISPLAY -> IN_STOCK
    trade1.updateUnitStatus({ storeId, unitId: backroomUnit.id, status: 'ON_DISPLAY' });
    assert.equal(trade1.lookupUnitByBarcodeOrSerial(backroomUnit.unitBarcode, storeId)?.status, 'ON_DISPLAY');
    trade1.updateUnitStatus({ storeId, unitId: backroomUnit.id, status: 'IN_STOCK' });
    assert.equal(trade1.lookupUnitByBarcodeOrSerial(backroomUnit.unitBarcode, storeId)?.status, 'IN_STOCK');

    // C. Salesman cannot add backroom IN_STOCK unit to a Draft Sale
    assert.throws(
      () =>
        trade1.createDraftSale({
          storeId,
          customerName: 'Test Buyer',
          salesmanId: 'usr_sales',
          salesmanName: 'Ali Salesman',
          items: [
            {
              productId: laptop.id,
              name: laptop.name,
              quantity: 1,
              unitPriceCents: 22500000,
              serialNumbers: ['MFR-SN-BACKROOM-001']
            }
          ]
        }),
      /not marked ON DISPLAY/i
    );

    // D. Salesman creates Draft Sale for ON_DISPLAY unit -> unit becomes RESERVED
    const draft = trade1.createDraftSale({
      storeId,
      customerName: 'Hamza Tariq',
      customerPhone: '03001234567',
      salesmanId: 'usr_sales',
      salesmanName: 'Ali Salesman',
      paymentPreference: 'FULL_PAYMENT',
      items: [
        {
          productId: laptop.id,
          name: laptop.name,
          quantity: 1,
          unitPriceCents: 22500000,
          serialNumbers: [displayUnit.serialNumber],
          warrantyDays: 365
        }
      ]
    });
    assert.equal(draft.status, 'PENDING_CASHIER');
    assert.equal(trade1.lookupUnitByBarcodeOrSerial(displayUnit.unitBarcode, storeId)?.status, 'RESERVED');

    // E. Cashier finalizes Draft Sale -> records BOTH salesmanName and cashierName + signs invoice
    const finalized = trade1.finalizeDraftSaleAtCashier({
      draftId: draft.id,
      storeId,
      cashierId: 'usr_cashier',
      cashierName: 'Sara Cashier',
      paymentMode: 'FULL_PAYMENT',
      paymentMethod: PaymentMethod.CASH,
      licenseKey: 'BMT-COMP-TEST-0001'
    });
    assert.ok(finalized.sale.invoiceNumber);
    assert.ok(finalized.signatureSeal.sealCode.startsWith('SIG-'));

    const savedSale = saleRepo1.getSaleDetails(finalized.sale.id)!;
    assert.equal(savedSale.salesmanName, 'Ali Salesman');
    assert.equal(savedSale.cashierName, 'Sara Cashier');

    const soldUnitLookup = trade1.lookupUnitByBarcodeOrSerial(displayUnit.unitBarcode, storeId)!;
    assert.equal(soldUnitLookup.status, 'SOLD');
    assert.equal(soldUnitLookup.alreadySold, true);
    assert.equal(soldUnitLookup.soldBySalesmanName, 'Ali Salesman');
    assert.equal(soldUnitLookup.soldByCashierName, 'Sara Cashier');
    assert.equal(soldUnitLookup.warrantyStatus, 'ACTIVE');
    assert.ok(soldUnitLookup.warrantyRemainingDays >= 364);

    // F. DOUBLE-SELL BLOCK
    assert.throws(
      () =>
        trade1.createSignedCommercialInvoice({
          storeId,
          userId: 'usr_cashier',
          userName: 'Sara Cashier',
          newCustomer: { name: 'Second Buyer', phone: '03000000001' },
          paymentMode: 'FULL_PAYMENT',
          paymentMethod: PaymentMethod.CASH,
          items: [
            {
              productId: laptop.id,
              quantity: 1,
              unitPriceCents: 22500000,
              serialNumbers: [displayUnit.serialNumber]
            }
          ]
        }),
      /DOUBLE-SELL BLOCKED/i
    );

    // G. Invoice Seal Verification via 1D Seal Code AND QR Compact Token + Full Enriched Dossier + Cashier RBAC
    const sealByBarcode = trade1.verifyInvoiceOffline(finalized.signatureSeal.sealCode, storeId);
    assert.equal(sealByBarcode.isAuthentic, true);
    assert.ok(sealByBarcode.dossier, 'Seal verification must return enriched local document dossier');
    assert.equal(sealByBarcode.dossier.salesmanName, 'Ali Salesman');
    assert.equal(sealByBarcode.dossier.cashierName, 'Sara Cashier');
    assert.equal(sealByBarcode.dossier.items.length, 1);
    assert.equal(sealByBarcode.dossier.items[0].warrantySelected, true);
    assert.equal(sealByBarcode.dossier.items[0].warrantyStatus, 'ACTIVE');
    assert.equal(sealByBarcode.dossier.items[0].units[0].serialNumber, displayUnit.serialNumber);

    const sealByQr = trade1.verifyInvoiceOffline(finalized.signatureSeal.compactToken, storeId);
    assert.equal(sealByQr.isAuthentic, true);
    assert.equal(sealByQr.dossier.invoiceNumber, finalized.sale.invoiceNumber);

    // G2. Walk-in invoice WITHOUT manually typed serial -> AUTOMATICALLY binds physical unit & 13-digit warranty sticker barcode (`27...`)!
    const noWarrantySale = trade1.createSignedCommercialInvoice({
      storeId,
      userId: 'usr_cashier',
      userName: 'Sara Cashier',
      paymentMode: 'FULL_PAYMENT',
      paymentMethod: PaymentMethod.CASH,
      licenseKey: 'BMT-COMP-TEST-0001',
      items: [
        {
          productId: laptop.id,
          quantity: 1,
          unitPriceCents: 6000000,
          warrantyDays: 0,
          technicalNote: 'ThinkPad Refurb — Sold As-Is Without Warranty'
        }
      ]
    });
    assert.equal(noWarrantySale.warrantyStickers.length, 1, 'Must auto-bind a physical warranty sticker barcode even when serial was not manually typed');
    const autoBoundSticker = noWarrantySale.warrantyStickers[0];
    assert.equal(autoBoundSticker.unitBarcode.length, 13);
    assert.ok(autoBoundSticker.unitBarcode.startsWith('27'));

    // Scanning the physical laptop warranty sticker barcode directly on Seal Verifier resolves the signed invoice & marks exact device match!
    const verifiedViaPhysicalSticker = trade1.verifyInvoiceOffline(autoBoundSticker.unitBarcode, storeId) as any;
    assert.equal(verifiedViaPhysicalSticker.isAuthentic, true);
    assert.equal(verifiedViaPhysicalSticker.dossier.invoiceNumber, noWarrantySale.sale.invoiceNumber);
    assert.equal(verifiedViaPhysicalSticker.matchedByDeviceUnit.unitBarcode, autoBoundSticker.unitBarcode);

    const verifiedNoWarranty = trade1.verifyInvoiceOffline(noWarrantySale.signatureSeal.sealCode, storeId);
    assert.equal(verifiedNoWarranty.isAuthentic, true);
    assert.equal(verifiedNoWarranty.isVoidedOrRefunded, false);
    assert.equal(verifiedNoWarranty.dossier.anyNoWarranty, true);
    assert.equal(verifiedNoWarranty.dossier.allNoWarranty, true);
    assert.equal(verifiedNoWarranty.dossier.items[0].warrantyDays, 0);
    assert.equal(verifiedNoWarranty.dossier.items[0].warrantySelected, false);
    assert.equal(verifiedNoWarranty.dossier.items[0].warrantyStatus, 'NO_WARRANTY');
    assert.equal(verifiedNoWarranty.dossier.items[0].units.length, 1, 'Dossier line item must display bound physical unit sticker');
    assert.equal(verifiedNoWarranty.dossier.items[0].units[0].unitBarcode, autoBoundSticker.unitBarcode);
    assert.equal(verifiedNoWarranty.dossier.canAdminRefund, true);

    // Physical Device Identity Check (`verifyPhysicalDeviceAgainstSale`) catches device-swap fraud!
    const exactMatchCheck = trade1.verifyPhysicalDeviceAgainstSale({
      saleId: noWarrantySale.sale.id,
      scannedCode: autoBoundSticker.unitBarcode,
      storeId
    });
    assert.equal(exactMatchCheck.matched, true);
    assert.equal(exactMatchCheck.verdict, 'EXACT_DEVICE_MATCH');

    const swappedOtherInvoiceCheck = trade1.verifyPhysicalDeviceAgainstSale({
      saleId: noWarrantySale.sale.id,
      scannedCode: displayUnit.unitBarcode, // Sold on `finalized.sale.id`, NOT `noWarrantySale.sale.id`!
      storeId
    });
    assert.equal(swappedOtherInvoiceCheck.matched, false);
    assert.equal(swappedOtherInvoiceCheck.verdict, 'BELONGS_TO_DIFFERENT_INVOICE');

    const unknownFakeStickerCheck = trade1.verifyPhysicalDeviceAgainstSale({
      saleId: noWarrantySale.sale.id,
      scannedCode: '2799999999998',
      storeId
    });
    assert.equal(unknownFakeStickerCheck.matched, false);
    assert.equal(unknownFakeStickerCheck.verdict, 'UNKNOWN_STICKER_OR_SERIAL');

    const noWarrantyItemId = verifiedNoWarranty.dossier.items[0].saleItemId;
    const stockBeforeNoWarRefund = Number(
      (t1.db.prepare('SELECT current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL').get(storeId, laptop.id) as any)?.current_stock || 0
    );

    // Cashier is blocked from refunding via Seal Verifier
    assert.throws(
      () =>
        trade1.processAdminInvoiceRefundFromSeal({
          saleId: noWarrantySale.sale.id,
          storeId,
          callerUserId: 'usr_cashier',
          callerRole: 'CASHIER',
          reason: 'Cashier tried refunding',
          acknowledgeNoWarrantyOverride: true,
          scannedDeviceCodes: [autoBoundSticker.unitBarcode],
          items: [{ saleItemId: noWarrantyItemId, quantity: 1, disposition: 'IN_STOCK' }]
        }),
      /ACCESS DENIED/i
    );

    // Admin MUST explicitly acknowledge No-Warranty Override when warrantyDays === 0
    assert.throws(
      () =>
        trade1.processAdminInvoiceRefundFromSeal({
          saleId: noWarrantySale.sale.id,
          storeId,
          callerUserId: 'usr_admin',
          callerRole: 'ADMIN',
          reason: 'Admin refund without ticking override',
          acknowledgeNoWarrantyOverride: false,
          scannedDeviceCodes: [autoBoundSticker.unitBarcode],
          items: [{ saleItemId: noWarrantyItemId, quantity: 1, disposition: 'IN_STOCK' }]
        }),
      /NO WARRANTY ALERT/i
    );

    // Admin refund WITHOUT scanning physical device warranty sticker is BLOCKED!
    assert.throws(
      () =>
        trade1.processAdminInvoiceRefundFromSeal({
          saleId: noWarrantySale.sale.id,
          storeId,
          callerUserId: 'usr_admin',
          callerRole: 'ADMIN',
          reason: 'Admin tried refunding without scanning physical laptop sticker',
          acknowledgeNoWarrantyOverride: true,
          scannedDeviceCodes: [],
          items: [{ saleItemId: noWarrantyItemId, quantity: 1, disposition: 'UNDER_REPAIR' }]
        }),
      /PHYSICAL DEVICE VERIFICATION REQUIRED/i
    );

    // Admin refund with a SWAPPED laptop sticker from another invoice is BLOCKED (`DEVICE MISMATCH BLOCKED`)!
    assert.throws(
      () =>
        trade1.processAdminInvoiceRefundFromSeal({
          saleId: noWarrantySale.sale.id,
          storeId,
          callerUserId: 'usr_admin',
          callerRole: 'ADMIN',
          reason: 'Customer brought a different laptop sticker',
          acknowledgeNoWarrantyOverride: true,
          scannedDeviceCodes: [displayUnit.unitBarcode],
          items: [{ saleItemId: noWarrantyItemId, quantity: 1, disposition: 'UNDER_REPAIR' }]
        }),
      /DEVICE MISMATCH BLOCKED/i
    );

    // Admin approves exception refund AFTER scanning exact matching physical laptop sticker (`autoBoundSticker.unitBarcode`) with UNDER_REPAIR disposition!
    const adminSealRefund = trade1.processAdminInvoiceRefundFromSeal({
      saleId: noWarrantySale.sale.id,
      storeId,
      callerUserId: 'usr_admin',
      callerName: 'Main Admin',
      callerRole: 'ADMIN',
      refundMethod: 'CASH',
      reason: 'Goodwill exception return — faulty display sent to repair',
      acknowledgeNoWarrantyOverride: true,
      scannedDeviceCodes: [autoBoundSticker.unitBarcode],
      items: [{ saleItemId: noWarrantyItemId, quantity: 1, disposition: 'UNDER_REPAIR' }]
    });
    assert.equal(adminSealRefund.newStatus, 'REFUNDED');
    assert.equal(adminSealRefund.totalRefundCents, 6000000);
    assert.equal(trade1.lookupUnitByBarcodeOrSerial(autoBoundSticker.unitBarcode, storeId)?.status, 'UNDER_REPAIR');

    const stockAfterUnderRepairRefund = Number(
      (t1.db.prepare('SELECT current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL').get(storeId, laptop.id) as any)?.current_stock || 0
    );
    assert.equal(stockAfterUnderRepairRefund, stockBeforeNoWarRefund, 'UNDER_REPAIR return must not inflate sellable stock');

    // Re-verifying the refunded invoice seal marks REVOKED_INVOICE while preserving signatureVerified + REFUNDED dossier + blocks double refund!
    const reVerifiedAfterRefund = trade1.verifyInvoiceOffline(noWarrantySale.signatureSeal.sealCode, storeId) as any;
    assert.equal(reVerifiedAfterRefund.isAuthentic, false);
    assert.equal(reVerifiedAfterRefund.tamperCode, 'REVOKED_INVOICE');
    assert.equal(reVerifiedAfterRefund.signatureVerified, true);
    assert.equal(reVerifiedAfterRefund.isVoidedOrRefunded, true);
    assert.equal(reVerifiedAfterRefund.dossier.saleStatus, 'REFUNDED');
    assert.equal(reVerifiedAfterRefund.dossier.canAdminRefund, false);
    assert.equal(reVerifiedAfterRefund.dossier.totalRefundedCents, 6000000);
    assert.equal(reVerifiedAfterRefund.dossier.refundHistory.length, 1);

    assert.throws(
      () =>
        trade1.processAdminInvoiceRefundFromSeal({
          saleId: noWarrantySale.sale.id,
          storeId,
          callerUserId: 'usr_admin',
          callerRole: 'ADMIN',
          reason: 'Second refund attempt',
          acknowledgeNoWarrantyOverride: true,
          items: [{ saleItemId: noWarrantyItemId, quantity: 1, disposition: 'IN_STOCK' }]
        }),
      /already been fully refunded/i
    );

    const computerLicense = { features: resolveFeaturesForBusinessType('computer_laptop'), business_type: 'computer_laptop' };
    const sanitaryLicense = { features: resolveFeaturesForBusinessType('electrical_sanitary'), business_type: 'electrical_sanitary' };
    assert.equal(
      EntitlementService.canUserAccessAdminTab(computerLicense, { role: 'CASHIER' }, 'TRADE_SEAL_VERIFIER'),
      true
    );
    // Duplicate generic grocery INVENTORY and thermal HARDWARE tabs are hidden on trade/computer licenses
    assert.equal(EntitlementService.canUserAccessAdminTab(computerLicense, { role: 'ADMIN' }, 'INVENTORY'), false);
    assert.equal(EntitlementService.canUserAccessAdminTab(computerLicense, { role: 'ADMIN' }, 'HARDWARE'), false);
    assert.equal(EntitlementService.canUserAccessAdminTab(computerLicense, { role: 'ADMIN' }, 'TRADE_REPAIRS'), true);
    assert.equal(EntitlementService.canUserAccessAdminTab(sanitaryLicense, { role: 'ADMIN' }, 'TRADE_REPAIRS'), false);
    assert.equal(EntitlementService.canUserAccessAdminTab(sanitaryLicense, { role: 'ADMIN' }, 'TRADE_UNITS'), false);

    // Structured laptop specs & modelNumber search
    const prodRepoSearch = new ProductRepository(t1.db);
    prodRepoSearch.updateProduct(laptop.id, {
      modelNumber: 'T14-G4-21HD',
      technicalSpecs: 'Lenovo • Brand New (Box Pack) • Core i7-1365U • 16GB DDR5 • 512GB NVMe • 14" FHD+ IPS'
    });
    const bySpec = prodRepoSearch.listAll({ storeId, search: '16GB DDR5' });
    assert.equal(bySpec.length, 1);
    assert.equal(bySpec[0].id, laptop.id);
    const byModel = prodRepoSearch.search('T14-G4-21HD', 50, storeId);
    assert.equal(byModel.length, 1);
    assert.equal(EntitlementService.canViewCostPrice({ role: 'SALES_EXEC' }), false);
    assert.equal(EntitlementService.canViewCostPrice({ role: 'ADMIN' }), true);

    // H. Admin-only Refund & Return with disposition choice
    assert.throws(
      () =>
        trade1.processAdminUnitReturnAndRefund({
          storeId,
          unitId: displayUnit.id,
          disposition: 'IN_STOCK',
          reason: 'Unauthorized attempt',
          callerUserId: 'usr_sales',
          callerRole: 'SALES_EXEC'
        }),
      /ACCESS DENIED/i
    );

    const refundRes = trade1.processAdminUnitReturnAndRefund({
      storeId,
      unitId: displayUnit.id,
      disposition: 'IN_STOCK',
      reason: 'Customer upgraded to different model',
      callerUserId: 'usr_admin',
      callerRole: 'ADMIN'
    });
    assert.equal(refundRes.disposition, 'IN_STOCK');
    assert.equal(trade1.lookupUnitByBarcodeOrSerial(displayUnit.unitBarcode, storeId)?.status, 'IN_STOCK');

    // I. 3rd-Party Customer Repairs with scannable barcode & issue description
    const ticket = trade1.createRepairTicket({
      storeId,
      customerName: 'Usman Raza',
      customerPhone: '03219998877',
      deviceName: 'HP EliteBook 840 G7',
      manufacturerSerial: 'HP-SN-8842',
      issueDescription: 'No power / motherboard charging IC burnt',
      quantity: 2,
      thirdPartyVendor: 'Hafeez Center Lab #9',
      thirdPartyCostCents: 650000,
      customerChargeCents: 1100000,
      advancePaidCents: 300000,
      sentToThirdPartyNow: true,
      userId: 'usr_sales',
      userName: 'Ali Salesman'
    });
    assert.equal(ticket.repairBarcode.length, 13);
    assert.equal(ticket.status, 'SENT_TO_THIRD_PARTY');
    assert.equal(ticket.quantity, 2);

    const scannedBySalesman = trade1.lookupRepairByBarcode(ticket.repairBarcode, storeId, { hideCostPrice: true })!;
    assert.equal(scannedBySalesman.issueDescription, 'No power / motherboard charging IC burnt');
    assert.equal(scannedBySalesman.thirdPartyCostCents, undefined);

    const scannedByAdmin = trade1.lookupRepairByBarcode(ticket.repairBarcode, storeId, { hideCostPrice: false })!;
    assert.equal(scannedByAdmin.thirdPartyCostCents, 650000);
    assert.equal(scannedByAdmin.customerChargeCents, 1100000);

    const delivered = trade1.updateRepairTicket({
      storeId,
      ticketId: ticket.id,
      status: 'DELIVERED_TO_CUSTOMER',
      customerReceived: true,
      addCustomerPaymentCents: 800000
    });
    assert.equal(delivered.customerReceived, true);
    assert.equal(delivered.status, 'DELIVERED_TO_CUSTOMER');
    assert.equal(delivered.customerPaidCents, 1100000);

    // J. Multi-Terminal Sync Replay to Terminal 2
    const pending = t1.db
      .prepare(`SELECT * FROM sync_outbox WHERE status = 'PENDING' ORDER BY created_at ASC`)
      .all() as any[];
    const envelopes = pending.map((row: any, idx: number) => ({
      id: row.id || row.event_id,
      originTerminalId: 'TERM-1',
      originStoreId: storeId,
      licenseId: 'lic_comp_1',
      entityType: row.entity_type,
      entityId: row.entity_id,
      changeType: row.change_type || row.operation || 'UPSERT',
      payload: JSON.parse(row.payload_json),
      lamportTimestamp: row.lamport_timestamp || (Date.now() + idx),
      nonce: `nonce_${row.id || idx}`,
      createdAt: row.created_at
    }));
    const batchRes = replayer2.processBatch(envelopes as any);
    assert.equal(batchRes.failedCount, 0, `Sync errors: ${(batchRes.errors || []).join('; ')}`);

    const t2Sale = saleRepo2.getSaleDetails(finalized.sale.id)!;
    assert.equal(t2Sale.salesmanName, 'Ali Salesman');
    assert.equal(t2Sale.cashierName, 'Sara Cashier');

    const t2Repair = trade2.lookupRepairByBarcode(ticket.repairBarcode, storeId)!;
    assert.equal(t2Repair.issueDescription, 'No power / motherboard charging IC burnt');
    assert.equal(t2Repair.customerReceived, true);
  } finally {
    t1.manager.close();
    t2.manager.close();
    fs.rmSync(t1.dir, { recursive: true, force: true });
    fs.rmSync(t2.dir, { recursive: true, force: true });
  }
});
