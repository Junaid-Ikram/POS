import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseManager } from '../../database/src/connection.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { SaleRepository } from '../../database/src/repositories/sale.repository.ts';
import { CustomerRepository } from '../../database/src/repositories/customer.repository.ts';
import { TradeOperationsRepository } from '../../database/src/repositories/trade-operations.repository.ts';
import { PaymentMethod, UnitOfMeasure } from '../../shared-types/src/index.ts';
import {
  InMemoryAuthorityRepository,
  LicenseAuthorityService
} from '../../licensing-core/src/index.ts';
import { LicenseAuthorityServer } from '../../../apps/license-authority/server/src/server.ts';
import {
  extractBmv1TokenFromInput,
  generateInvoiceSigningKeypair,
  signCommercialInvoice,
  verifySignedInvoiceToken
} from '../../licensing-client/src/index.ts';
import {
  EntitlementService,
  resolveBusinessTypeFromFeatures
} from '../../../apps/desktop-pos/renderer/src/services/entitlement.ts';
import { enqueueLocalStateBackfill } from '../src/state-backfill.ts';
import { InboundReplayer } from '../src/inbound-replayer.ts';

function createTempDbPath(prefix: string): string {
  return path.join(os.tmpdir(), `billmate_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.db`);
}

describe('Trade, Electronics, Solar, Computers & Sanitary Vertical E2E', () => {
  it('enforces vertical feature gating, inventory-first post-login routing, and trade staff roles', () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const cust = service.createCustomer({
      name: 'Apex Solar & IT Solutions',
      email: 'apex@solar.pk',
      phone: '0300-5551234',
      city: 'Islamabad'
    });
    const biz = service.createBusiness({
      customerId: cust.id,
      name: 'Apex Solar & Computers Blue Area',
      vertical: 'trade_electronics'
    });
    const issued = service.createLicense({
      customerId: cust.id,
      businessId: biz.id,
      plan: 'enterprise',
      expiresAt: '2029-12-31T23:59:59.000Z',
      maxDevices: 4,
      maxBranches: 2,
      maxUsers: 12,
      businessType: 'trade_electronics'
    });

    const act = service.activateDevice({
      licenseKey: issued.license.licenseKey,
      deviceId: 'dev_trade_01',
      deviceName: 'Showroom Desk 1',
      platform: 'win32',
      appVersion: '1.0.0'
    });

    const payload = act.licenseArtifact.payload;
    assert.equal(resolveBusinessTypeFromFeatures(payload.features), 'trade_electronics');
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'trade_electronics'), true);
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'installment_emi'), true);
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'whatsapp_reminders'), true);
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'paper_invoice_designer'), true);
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'signed_invoices_antiforgery'), true);

    // Cross-vertical isolation: must NOT expose pharmacy, restaurant, or boutique features
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'pharmacy'), false);
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'restaurant'), false);
    assert.equal(EntitlementService.isFeatureLicensed(payload, 'boutique'), false);

    // Inventory-first routing: every role in trade_electronics lands on ADMIN_HUB with its dedicated split tab
    const roleExpectedTab: Record<string, string> = {
      ADMIN: 'TRADE_INVOICING',
      MANAGER: 'TRADE_INVOICING',
      SALES_EXEC: 'TRADE_INVOICING',
      CASHIER: 'TRADE_SEAL_VERIFIER',
      STOREKEEPER: 'TRADE_STOCK_IN',
      RECOVERY_OFFICER: 'TRADE_DEFAULTERS'
    };
    for (const [role, expectedTab] of Object.entries(roleExpectedTab)) {
      const dest = EntitlementService.resolvePostLoginDestination(payload, { role, permissions: [] });
      assert.equal(dest.route, 'ADMIN_HUB', `Role ${role} must route to ADMIN_HUB`);
      assert.equal(EntitlementService.canUserAccessAdminTab(payload, { role, permissions: [] }, expectedTab), true);
    }
  });

  it('executes Stock-In/Out, Serial & Warranty Registry, Quotations, Cash & EMI Installment Sales, Defaulter Blocking, WhatsApp Reminders, Multi-Terminal Replication, and Ed25519 Anti-Forgery Verification', async () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const server = new LicenseAuthorityServer(service, 0);
    const port = await server.listen('127.0.0.1');
    const authorityUrl = `http://127.0.0.1:${port}`;

    const dbPath = createTempDbPath('trade_e2e_t1');
    const dbPathPeer = createTempDbPath('trade_e2e_t2');
    const dbManager = new DatabaseManager(dbPath);
    const dbManagerPeer = new DatabaseManager(dbPathPeer);

    try {
      const cust = service.createCustomer({
        name: 'Pak Solar & Electronics',
        email: 'owner@paksolar.pk',
        phone: '0321-9876543',
        city: 'Lahore'
      });
      const biz = service.createBusiness({
        customerId: cust.id,
        name: 'Pak Solar & Laptop Center',
        vertical: 'trade_electronics'
      });
      const issued = service.createLicense({
        customerId: cust.id,
        businessId: biz.id,
        plan: 'professional',
        expiresAt: '2029-12-31T23:59:59.000Z',
        maxDevices: 3,
        maxBranches: 1,
        maxUsers: 8,
        businessType: 'trade_electronics'
      });
      const act = service.activateDevice({
        licenseKey: issued.license.licenseKey,
        deviceId: 'dev_solar_01',
        deviceName: 'Billing & Inventory PC',
        platform: 'win32',
        appVersion: '1.0.0'
      });

      const rawDb = dbManager.getRawDb();
      const now = new Date().toISOString();
      const storeId = biz.id;

      rawDb.prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, business_id, address, city, phone, currency, is_headquarters, created_at, updated_at)
        VALUES (?, 'Pak Solar & Laptop Center', 'PSL01', 'TRADE_ELECTRONICS', ?, ?, 'Hall Road', 'Lahore', '042-37220011', 'PKR', 1, ?, ?)
      `).run(storeId, issued.license.id, storeId, now, now);

      rawDb.prepare(`
        INSERT INTO store_settings (store_id, created_at, updated_at) VALUES (?, ?, ?)
      `).run(storeId, now, now);

      rawDb.prepare(`
        INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
        VALUES ('usr_trade_admin', ?, ?, ?, 'admin', 'Junaid Admin', 'hash', 'salt', 'ADMIN', 1, '["*"]', ?, ?)
      `).run(storeId, issued.license.id, storeId, now, now);

      const productRepo = new ProductRepository(rawDb);
      const saleRepo = new SaleRepository(dbManager);
      const custRepo = new CustomerRepository(rawDb);
      const tradeRepo = new TradeOperationsRepository(dbManager);

      // 1. Configure Store Trade Profile & Defaulter Policy
      const savedCfg = tradeRepo.saveTradeConfig(storeId, {
        tradeSubvertical: 'SOLAR_SOLUTIONS',
        defaulterSettings: {
          gracePeriodDays: 3,
          defaulterThresholdDays: 10,
          defaulterMissedInstallmentsCount: 2,
          lateFeeEnabled: false,
          lateFeeType: 'PERCENTAGE',
          lateFeeValue: 0,
          blockNewCreditToDefaulters: true,
          upcomingReminderDaysBefore: 3
        },
        paperInvoiceConfig: {
          paperSize: 'A4',
          templateStyle: 'SOLAR_ENGINEERING',
          ntnNumber: 'NTN-8844221-7',
          bankName: 'Meezan Bank',
          ibanNumber: 'PK36MEZN0002010105559991'
        }
      });
      assert.equal(savedCfg.tradeSubvertical, 'SOLAR_SOLUTIONS');
      assert.equal(savedCfg.paperInvoiceConfig.templateStyle, 'SOLAR_ENGINEERING');

      // 2. Create Serial-Tracked Solar Inverter (5-Yr Warranty) & Trade-Unit Copper Cable Coil
      const inverter = productRepo.createProduct({
        storeId,
        sku: 'INV-NITROX-6KW',
        barcode: '8964001002003',
        name: 'Inverex Nitrox 6kW Hybrid Solar Inverter',
        unit: UnitOfMeasure.PIECE,
        costPriceCents: 28000000, // PKR 280,000
        sellingPriceCents: 32500000, // PKR 325,000
        serialTrackingEnabled: true,
        warrantyDays: 1825, // 5 Years
        modelNumber: 'NITROX-6KW-SP-48V',
        technicalSpecs: '6000W Dual MPPT, IP65 Waterproof, Pure Sinewave',
        initialStock: 0
      });
      assert.equal(inverter.modelNumber, 'NITROX-6KW-SP-48V');
      assert.equal(inverter.warrantyDays, 1825);

      const cableCoil = productRepo.createProduct({
        storeId,
        sku: 'CBL-DC-6MM',
        barcode: '8964001002010',
        name: '6mm Tin-Coated Solar DC Copper Cable Coil (90m)',
        unit: UnitOfMeasure.COIL,
        costPriceCents: 1800000, // PKR 18,000
        sellingPriceCents: 2200000, // PKR 22,000
        serialTrackingEnabled: false,
        warrantyDays: 3650,
        initialStock: 10
      });
      assert.equal(cableCoil.unit, 'COIL');

      // 3. Godown Stock-In with Serial Numbers + Duplicate Serial Rejection
      const stockInRes = tradeRepo.recordStockInWithSerials({
        storeId,
        userId: 'usr_trade_admin',
        productId: inverter.id,
        quantity: 3,
        unitCostCents: 28000000,
        purchaseRef: 'GRN-INVEREX-901',
        serialNumbers: ['SN-NX6K-0001', 'SN-NX6K-0002', 'SN-NX6K-0003']
      });
      assert.equal(stockInRes.newStock, 3);
      assert.equal(stockInRes.registeredSerials.length, 3);

      assert.throws(
        () =>
          tradeRepo.recordStockInWithSerials({
            storeId,
            userId: 'usr_trade_admin',
            productId: inverter.id,
            quantity: 1,
            unitCostCents: 28000000,
            serialNumbers: ['SN-NX6K-0001']
          }),
        /already registered in inventory/i
      );

      // 4. Site Project Dispatch (generates Delivery Challan DC-...) & Unused Material Site Return
      const dispatchRes = tradeRepo.recordStockOutOrDispatch({
        storeId,
        userId: 'usr_trade_admin',
        mode: 'PROJECT_DISPATCH',
        productId: cableCoil.id,
        quantity: 4,
        projectTitle: 'DHA Phase 6 10kW Site Installation',
        customerName: 'Brig. Kamran Residence'
      });
      assert.equal(dispatchRes.newStock, 6);
      assert.ok(dispatchRes.challan?.docNumber.startsWith('DC-'));

      const siteReturnRes = tradeRepo.recordStockOutOrDispatch({
        storeId,
        userId: 'usr_trade_admin',
        mode: 'SITE_RETURN_IN',
        productId: cableCoil.id,
        quantity: 1,
        projectTitle: 'DHA Phase 6 10kW Site Installation',
        notes: '1 unused coil returned from site'
      });
      assert.equal(siteReturnRes.newStock, 7);

      // 5. Certify Store Ed25519 Invoice Signing Key with Central License Authority
      const storeKey = tradeRepo.ensureStoreInvoiceSigningKey(storeId);
      const certRes = await fetch(`${authorityUrl}/api/v1/licensing/invoice-key/certify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          licenseId: issued.license.id,
          deviceId: 'dev_solar_01',
          syncToken: act.syncToken,
          storeKeyId: storeKey.key_id,
          storePublicKeyRawBase64Url: storeKey.public_key_raw_b64url
        })
      });
      const certJson = (await certRes.json()) as any;
      assert.equal(certJson.success, true);
      assert.ok(certJson.data.authorityCertificateBase64Url);
      tradeRepo.saveAuthorityKeyCertificate(storeId, storeKey.key_id, certJson.data.authorityCertificateBase64Url);

      // 6. Create BOQ Quotation & Convert 1-Click into Paid-in-Full Signed A4 Commercial Invoice
      const customerCash = custRepo.createCustomer({
        storeId,
        name: 'Engr. Usman Tariq',
        phone: '0301-4455667',
        cnic: '35202-1234567-1',
        address: 'Model Town Block C, Lahore',
        creditLimitCents: 100000000
      });

      const quoteOut = tradeRepo.createCommercialDocument({
        storeId,
        userId: 'usr_trade_admin',
        licenseKey: issued.license.licenseKey,
        authorityBaseUrl: authorityUrl,
        docType: 'QUOTATION',
        customerId: customerCash.id,
        customerName: customerCash.name,
        customerPhone: customerCash.phone,
        projectTitle: '6kW Hybrid Solar Upgrade',
        items: [
          {
            productId: inverter.id,
            sku: inverter.sku,
            name: inverter.name,
            unit: 'PIECE',
            quantity: 1,
            unitPriceCents: 32500000,
            serialNumber: 'SN-NX6K-0001',
            warrantyDays: 1825
          },
          {
            productId: cableCoil.id,
            sku: cableCoil.sku,
            name: cableCoil.name,
            unit: 'COIL',
            quantity: 1,
            unitPriceCents: 2200000,
            warrantyDays: 3650
          }
        ]
      });
      assert.ok(quoteOut.document.docNumber.startsWith('QTN-'));
      assert.ok(quoteOut.signatureSeal.sealCode.startsWith('SIG-'));

      const convertedCashInvoice = tradeRepo.convertQuotationToInvoice(quoteOut.document.id, {
        storeId,
        userId: 'usr_trade_admin',
        licenseKey: issued.license.licenseKey,
        paymentMode: 'FULL_PAYMENT',
        paymentMethod: PaymentMethod.BANK_TRANSFER,
        authorityBaseUrl: authorityUrl
      });
      assert.equal(convertedCashInvoice.sale.totalCents, 34700000); // PKR 347,000
      assert.ok(convertedCashInvoice.signatureSeal.sealCode.startsWith('SIG-'));
      assert.equal(productRepo.getById(inverter.id)?.currentStock, 2, 'Inverter stock must drop from 3 to 2');

      const soldSerials = tradeRepo.listSerialRegistry({ storeId, search: 'SN-NX6K-0001' });
      assert.equal(soldSerials.length, 1);
      assert.equal(soldSerials[0].status, 'SOLD');
      assert.ok(soldSerials[0].warranty_expires_at, 'Warranty expiry date must be computed on sale');

      // 7. Create 4-Month Installment (EMI) Signed Invoice with Down Payment, 10% Markup & 2 Guarantors
      const customerEmi = custRepo.createCustomer({
        storeId,
        name: 'Bilal Electronics Buyer',
        phone: '0333-7788990',
        cnic: '35201-9988776-5',
        address: 'Johar Town Block G, Lahore',
        creditLimitCents: 50000000
      });

      const emiSale = tradeRepo.createSignedCommercialInvoice({
        storeId,
        userId: 'usr_trade_admin',
        licenseKey: issued.license.licenseKey,
        customerId: customerEmi.id,
        items: [
          {
            productId: inverter.id,
            quantity: 1,
            unitPriceCents: 32500000, // PKR 325,000
            serialNumbers: ['SN-NX6K-0002'],
            warrantyDays: 1825
          }
        ],
        paymentMode: 'INSTALLMENT_PLAN',
        paymentMethod: PaymentMethod.CASH,
        installmentPlan: {
          downPaymentCents: 12500000, // PKR 125,000 Down Payment -> Principal Before Markup = PKR 200,000
          markupPct: 10, // 10% Markup on PKR 200,000 -> PKR 20,000 -> Total Financed = PKR 220,000 (Total Contract = PKR 345,000)
          tenureCount: 4, // 4 Monthly Installments of PKR 55,000 each
          frequency: 'MONTHLY',
          firstDueDate: '2027-02-15',
          guarantor1: {
            name: 'Haji Mehmood (Zamin 1)',
            phone: '0300-1122334',
            cnic: '35201-1111222-3',
            relation: 'Uncle',
            address: 'Township Lahore'
          },
          guarantor2: {
            name: 'Salman Rafiq (Zamin 2)',
            phone: '0345-6677889',
            cnic: '35201-3333444-5',
            relation: 'Colleague',
            address: 'Wapda Town Lahore'
          }
        },
        authorityBaseUrl: authorityUrl
      });

      assert.ok(emiSale.installmentContract, 'Installment contract must be created');
      assert.equal(emiSale.installmentContract.markupCents, 2000000);
      assert.equal(emiSale.installmentContract.totalContractCents, 34500000);
      assert.equal(emiSale.installmentContract.financedPrincipalCents, 22000000);
      assert.equal(emiSale.installmentContract.remainingBalanceCents, 22000000);
      assert.equal(emiSale.installmentContract.schedules.length, 4);
      assert.equal(emiSale.installmentContract.schedules[0].amountCents, 5500000);

      // 8. Collect Installment #1 (PKR 55,000) -> Signed Payment Receipt + Remaining Balance = PKR 165,000
      const paymentRes = tradeRepo.collectInstallmentPayment({
        contractId: emiSale.installmentContract.id,
        scheduleId: emiSale.installmentContract.schedules[0].id,
        amountCents: 5500000,
        method: 'RAAST',
        referenceNumber: 'RAAST-TX-77881',
        userId: 'usr_trade_admin',
        licenseKey: issued.license.licenseKey,
        authorityBaseUrl: authorityUrl
      });
      assert.ok(paymentRes.receiptNumber.startsWith('RCP-'));
      assert.ok(paymentRes.signatureSeal.sealCode.startsWith('SIG-'));
      assert.equal(paymentRes.contract.remainingBalanceCents, 16500000);
      assert.ok(paymentRes.whatsappReceiptUrl.startsWith('https://web.whatsapp.com/send?phone=923337788990'));

      // 9. Escalate Installment #2 to DEFAULTER & Verify Defaulter Queue + WhatsApp Links + New Credit Block
      const past25Days = new Date(Date.now() - 25 * 86_400_000).toISOString().slice(0, 10);
      rawDb
        .prepare('UPDATE installment_schedules SET due_date = ? WHERE id = ?')
        .run(past25Days, emiSale.installmentContract.schedules[1].id);

      const queue = tradeRepo.getDefaultersAndWhatsAppQueue(storeId);
      assert.equal(queue.defaulters.length, 1, 'Contract 25 days overdue (> 10d threshold) must escalate to DEFAULTER');
      assert.equal(queue.defaulters[0].status, 'DEFAULTER');
      assert.ok(queue.whatsappQueue.length >= 1);
      const dueReminder = queue.whatsappQueue.find((q) => q.contractId === emiSale.installmentContract.id)!;
      assert.ok(
        dueReminder.customerWhatsappUrl.startsWith('https://web.whatsapp.com/send?phone=923337788990&text='),
        'Customer WhatsApp Web URL must normalize 0333 -> 92333'
      );
      assert.ok(
        dueReminder.guarantorWhatsappUrl?.startsWith('https://web.whatsapp.com/send?phone=923001122334&text='),
        'Guarantor WhatsApp Web URL must normalize 0300 -> 92300'
      );

      // Mark WhatsApp reminder dispatched and verify audit counter
      tradeRepo.markWhatsAppReminderDispatched(dueReminder.scheduleId, 'CUSTOMER');
      const refreshedContract = tradeRepo.getInstallmentContractById(emiSale.installmentContract.id);
      assert.equal(refreshedContract.schedules[1].reminderCount, 1);
      assert.ok(refreshedContract.schedules[1].lastWhatsappReminderAt);

      // Attempting a new installment sale to this defaulter MUST be blocked without override
      assert.throws(
        () =>
          tradeRepo.createSignedCommercialInvoice({
            storeId,
            userId: 'usr_trade_admin',
            licenseKey: issued.license.licenseKey,
            customerId: customerEmi.id,
            items: [
              {
                productId: cableCoil.id,
                quantity: 1,
                unitPriceCents: 2200000
              }
            ],
            paymentMode: 'INSTALLMENT_PLAN',
            installmentPlan: {
              downPaymentCents: 500000,
              tenureCount: 2,
              frequency: 'MONTHLY'
            }
          }),
        /DEFAULTER BLOCK/i
      );

      // Admin override succeeds when explicitly authorized
      const overriddenSale = tradeRepo.createSignedCommercialInvoice({
        storeId,
        userId: 'usr_trade_admin',
        licenseKey: issued.license.licenseKey,
        customerId: customerEmi.id,
        allowDefaulterOverride: true,
        items: [
          {
            productId: cableCoil.id,
            quantity: 1,
            unitPriceCents: 2200000
          }
        ],
        paymentMode: 'INSTALLMENT_PLAN',
        installmentPlan: {
          downPaymentCents: 500000,
          tenureCount: 2,
          frequency: 'MONTHLY'
        },
        authorityBaseUrl: authorityUrl
      });
      assert.ok(overriddenSale.sale.id);

      // 10. Anti-Forgery / Anti-AI-Tamper Ed25519 Verification (Offline + Synced VPS Lookup + Refund Revocation)
      const authenticUrl = emiSale.signatureSeal.verificationUrl;
      const trustedAuthKeys = Object.values(service.getTrustedPublicKeyRegistry()).map((k) => k.publicKey);

      // 10a. Offline In-App Verifier checks Ed25519 signature + Authority key cert + local hash-chain ledger
      const offlineValid = tradeRepo.verifyInvoiceOffline(authenticUrl, storeId, trustedAuthKeys);
      assert.equal(offlineValid.isAuthentic, true);
      assert.equal(offlineValid.authorityCertifiedKey, true, 'Must confirm Authority counter-certificate on store key');
      assert.equal(offlineValid.localDatabaseMatch, true);
      assert.equal(offlineValid.localRecordStatus, 'VERIFIED_IN_LEDGER');

      // Also verify offline lookup by short 16-char human seal code (SIG-XXXX-XXXX-XXXX-XXXX)
      const offlineBySeal = tradeRepo.verifyInvoiceOffline(emiSale.signatureSeal.sealCode, storeId, trustedAuthKeys);
      assert.equal(offlineBySeal.isAuthentic, true);
      assert.equal(offlineBySeal.payload?.inv, emiSale.sale.invoiceNumber);

      // 10b. Push sync outbox to Central Authority Server AND replay onto Peer Terminal 2
      enqueueLocalStateBackfill(rawDb, issued.license.id, storeId);
      const outboxRows = rawDb.prepare('SELECT * FROM sync_outbox ORDER BY rowid ASC').all() as any[];
      const envelopes = outboxRows.map((r, idx) => ({
        id: r.id,
        licenseId: issued.license.id,
        originStoreId: storeId,
        originTerminalId: 'dev_solar_01',
        entityType: r.entity_type,
        entityId: r.entity_id,
        changeType: r.change_type,
        payload: JSON.parse(r.payload_json),
        lamportTimestamp: idx + 1,
        createdAt: r.created_at
      }));

      const pushRes = await fetch(`${authorityUrl}/api/v1/sync/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Billmate-Sync-Token': act.syncToken!
        },
        body: JSON.stringify({
          licenseId: issued.license.id,
          deviceId: 'dev_solar_01',
          storeId,
          envelopes
        })
      });
      assert.equal(pushRes.status, 200);

      // Replay onto Peer Terminal 2 and verify contracts, serials, settings & invoice seals replicated cleanly!
      const replayerPeer = new InboundReplayer(dbManagerPeer.getRawDb());
      const replayBatch = replayerPeer.processBatch(envelopes as any);
      assert.equal(replayBatch.failedCount, 0, `Peer replay errors: ${(replayBatch.errors || []).join('; ')}`);

      const peerTradeRepo = new TradeOperationsRepository(dbManagerPeer);
      const peerContracts = peerTradeRepo.listInstallmentContracts({ storeId });
      assert.equal(peerContracts.length, 2, 'Peer terminal must receive installment contracts & schedules');
      const peerSerials = peerTradeRepo.listSerialRegistry({ storeId, search: 'SN-NX6K-0001' });
      assert.equal(peerSerials[0]?.status, 'SOLD', 'Peer terminal must receive SOLD serial status & warranty');
      const peerVerifyBySeal = peerTradeRepo.verifyInvoiceOffline(emiSale.signatureSeal.sealCode, storeId, trustedAuthKeys);
      assert.equal(peerVerifyBySeal.isAuthentic, true, 'Peer terminal must verify invoice seal offline');

      // 10c. Public VPS Smartphone QR Verification Portal (HTML + Full QR URL + Short Seal Code Lookup)
      const htmlRes = await fetch(`${authorityUrl}/verify-invoice`);
      assert.equal(htmlRes.status, 200);
      const htmlText = await htmlRes.text();
      assert.ok(htmlText.includes('Billmate') && htmlText.includes('Invoice'));

      const onlineValidRes = await fetch(`${authorityUrl}/api/v1/public/verify-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: authenticUrl })
      });
      const onlineValidJson = (await onlineValidRes.json()) as any;
      assert.equal(onlineValidJson.success, true);
      assert.equal(onlineValidJson.data.isAuthentic, true);
      assert.equal(onlineValidJson.data.authorityCertifiedKey, true);
      assert.equal(onlineValidJson.data.serverLedgerRecorded, true);
      assert.equal(onlineValidJson.data.payload.tot, 34500000); // PKR 325,000 + PKR 20,000 markup = PKR 345,000

      // Public VPS lookup using ONLY the printed 16-char Seal Code (`SIG-...`)!
      const onlineShortSealRes = await fetch(
        `${authorityUrl}/api/v1/public/verify-invoice?seal=${encodeURIComponent(emiSale.signatureSeal.sealCode)}`
      );
      const onlineShortSealJson = (await onlineShortSealRes.json()) as any;
      assert.equal(onlineShortSealJson.data.isAuthentic, true);
      assert.equal(onlineShortSealJson.data.payload.inv, emiSale.sale.invoiceNumber);

      // 10d. Forgery Attack #1: AI / Photoshop / Payload Tampering (altering paid amount while keeping signature)
      const extractedToken = extractBmv1TokenFromInput(authenticUrl)!;
      const [, origPayloadB64, origSigB64] = extractedToken.split('.');
      const decodedPayload = JSON.parse(Buffer.from(origPayloadB64, 'base64url').toString('utf-8'));
      decodedPayload.pd = decodedPayload.tot; // Attacker claims full amount paid!
      decodedPayload.due = 0;
      const tamperedPayloadB64 = Buffer.from(JSON.stringify(decodedPayload), 'utf-8').toString('base64url');
      const tamperedToken = `BMV1.${tamperedPayloadB64}.${origSigB64}`;

      const offlineTampered = tradeRepo.verifyInvoiceOffline(tamperedToken, storeId, trustedAuthKeys);
      assert.equal(offlineTampered.isAuthentic, false);
      assert.equal(offlineTampered.tamperCode, 'ED25519_SIGNATURE_MISMATCH');

      const onlineTamperedRes = await fetch(`${authorityUrl}/api/v1/public/verify-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: tamperedToken })
      });
      const onlineTamperedJson = (await onlineTamperedRes.json()) as any;
      assert.equal(onlineTamperedJson.data.isAuthentic, false);
      assert.equal(onlineTamperedJson.data.tamperCode, 'ED25519_SIGNATURE_MISMATCH');

      // 10e. Forgery Attack #2: Rogue Keypair Attack (attacker signs fake invoice with their own newly generated Ed25519 keypair!)
      const rogueKey = generateInvoiceSigningKeypair(storeId);
      const rogueSigned = signCommercialInvoice({
        licenseKey: issued.license.licenseKey,
        businessId: storeId,
        storeName: 'Pak Solar & Laptop Center',
        invoiceNumber: emiSale.sale.invoiceNumber,
        issuedAt: new Date().toISOString(),
        customerName: 'Bilal Electronics Buyer',
        subtotalCents: 32500000,
        discountCents: 0,
        taxCents: 0,
        totalCents: 32500000,
        paidCents: 32500000,
        balanceDueCents: 0,
        items: [{ name: 'Inverex Nitrox 6kW', quantity: 1, unitPriceCents: 32500000 }],
        keyId: storeKey.key_id, // Spoofing legitimate store's keyId!
        privateKeyPem: rogueKey.privateKeyPem,
        publicKeyRawBase64Url: rogueKey.publicKeyRawBase64Url
      });

      const rogueLocalCheck = verifySignedInvoiceToken(rogueSigned.compactToken, {
        expectedStorePublicKeyRawBase64Url: storeKey.public_key_raw_b64url
      });
      assert.equal(rogueLocalCheck.isAuthentic, false);
      assert.equal(rogueLocalCheck.tamperCode, 'PUBKEY_REGISTRY_MISMATCH');

      const onlineRogueRes = await fetch(`${authorityUrl}/api/v1/public/verify-invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: rogueSigned.compactToken })
      });
      const onlineRogueJson = (await onlineRogueRes.json()) as any;
      assert.equal(onlineRogueJson.data.isAuthentic, false);
      assert.equal(onlineRogueJson.data.tamperCode, 'PUBKEY_REGISTRY_MISMATCH');

      // 10f. Refunding a Cash Invoice Automatically Revokes Its Ed25519 Seal (`REVOKED_INVOICE`) & Restocks Serial!
      const cashDetails = saleRepo.getSaleDetails(convertedCashInvoice.sale.id)!;
      saleRepo.refundSale({
        saleId: convertedCashInvoice.sale.id,
        userId: 'usr_trade_admin',
        items: cashDetails.items.map((it: any) => ({
          saleItemId: it.id,
          productId: it.productId,
          quantity: it.quantity,
          restock: true
        })),
        refundMethod: PaymentMethod.CASH,
        reason: 'Customer cancelled order before installation'
      });

      const afterRefundVerify = tradeRepo.verifyInvoiceOffline(
        convertedCashInvoice.signatureSeal.verificationUrl,
        storeId,
        trustedAuthKeys
      );
      assert.equal(afterRefundVerify.isAuthentic, false);
      assert.equal(afterRefundVerify.tamperCode, 'REVOKED_INVOICE');

      const restockedSerial = tradeRepo.listSerialRegistry({ storeId, search: 'SN-NX6K-0001' });
      assert.equal(restockedSerial[0]?.status, 'IN_STOCK', 'Refunded serial must return to IN_STOCK');
    } finally {
      await server.close();
      dbManager.close();
      dbManagerPeer.close();
      try {
        fs.rmSync(dbPath, { force: true });
        fs.rmSync(dbPathPeer, { force: true });
      } catch {
        // ignore cleanup error
      }
    }
  });
});
