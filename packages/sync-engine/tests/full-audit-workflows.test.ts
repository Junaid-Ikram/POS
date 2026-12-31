import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseManager } from '../../database/src/connection.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { InventoryRepository } from '../../database/src/repositories/inventory.repository.ts';
import { SaleRepository } from '../../database/src/repositories/sale.repository.ts';
import { SettingsRepository } from '../../database/src/repositories/settings.repository.ts';
import { ReportRepository } from '../../database/src/repositories/report.repository.ts';
import { OperationsRepository } from '../../database/src/repositories/operations.repository.ts';
import { PaymentMethod, TaxType, getLicenseDefaultReceiptConfig, resolveReceiptPaperWidthMm } from '../../shared-types/src/index.ts';
import { CartEngine } from '../../domain/src/cart.ts';
import { ReceiptFormatter } from '../../hardware/src/escpos/receipt-formatter.ts';
import { enqueueLocalStateBackfill } from '../src/state-backfill.ts';
import {
  InMemoryAuthorityRepository,
  LicenseAuthorityService,
  CentralSyncRelay
} from '../../licensing-core/src/index.ts';
import { LicenseAuthorityServer } from '../../../apps/license-authority/server/src/server.ts';
import {
  verifyOfflineLicense,
  buildAirgapLeaseChallenge,
  verifyAirgapExtensionPin
} from '../../licensing-client/src/index.ts';
import { InboundReplayer } from '../src/inbound-replayer.ts';
import { LanSyncDaemon } from '../src/lan-daemon.ts';
import { SyncWorker } from '../src/sync-worker.ts';
import { LamportClock } from '../src/lamport-clock.ts';
import { probeTcpPortOpen, scanLocalSubnetsForTcpPort, getLocalIpv4Interfaces } from '../src/network-discovery.ts';
import { EntitlementService } from '../../../apps/desktop-pos/renderer/src/services/entitlement.ts';
import { DesktopUpdateManager } from '../../../apps/desktop-pos/electron/updater/update-manager.ts';

function createTempDbPath(prefix: string): string {
  return path.join(os.tmpdir(), `billmate_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.db`);
}

describe('Billmate Full Audit Fixes & Vertical Workflows E2E', () => {
  it('verifies fresh 24/7 Authority public-key sync, new-license onboarding flag, syncToken, and cryptographic emergency unlock', async () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const relay = new CentralSyncRelay(':memory:');

    // Simulate rotated signing key on a fresh 24/7 server
    const rotatedKey = service.rotateSigningKey('bmt_key_2027_02');
    const cust = service.createCustomer({ name: 'Tariq Pharmacy', email: 'tariq@pharmacy.pk', phone: '0300-1112233', city: 'Lahore' });
    const biz = service.createBusiness({ customerId: cust.id, name: 'Tariq Medicos', vertical: 'pharmacy' });
    const issued = service.createLicense({
      customerId: cust.id,
      businessId: biz.id,
      plan: 'professional',
      expiresAt: '2028-12-31T23:59:59.000Z',
      maxDevices: 2,
      maxBranches: 2,
      maxUsers: 5,
      businessType: 'pharmacy'
    });

    // Brand-new license must have hasStoreConfigured === false on Central Relay
    const initialPull = relay.pullEnvelopes(issued.license.id, 0);
    assert.equal(initialPull.hasStoreConfigured, false, 'Brand-new license must require first-time Admin setup');

    // Activate Terminal 1 and verify using publicKeys registry returned by server
    const act1 = service.activateDevice({
      licenseKey: issued.license.licenseKey,
      deviceId: 'dev_term_01',
      deviceName: 'Main Pharmacy Counter',
      platform: 'win32',
      appVersion: '1.0.0'
    });
    const publicKeys = service.getTrustedPublicKeyRegistry();
    const rotatedKid = typeof rotatedKey === 'string' ? rotatedKey : (rotatedKey as any).kid;
    assert.ok(act1.syncToken, 'Activation must issue HMAC syncToken');
    assert.ok(publicKeys[rotatedKid], 'Server public key registry must include rotated active key');
    const authRes = service.authorizeSyncDevice(issued.license.id, 'dev_term_01', act1.syncToken);
    assert.equal(authRes.licenseId, issued.license.id);
    assert.throws(() => service.authorizeSyncDevice(issued.license.id, 'dev_rogue', act1.syncToken), /not activated/);
    assert.throws(() => service.authorizeSyncDevice(issued.license.id, 'dev_term_01', 'forged_token'), /Invalid device sync authentication token/);

    const offlineVerify = verifyOfflineLicense(act1.licenseArtifact, 'dev_term_01', publicKeys, Date.now());
    assert.equal(offlineVerify.isValid, true, 'Fresh rotated server key must verify cleanly once synced');

    // Zero-client-secret Air-Gapped QR Challenge -> Authority Approval -> 8-Char XXXX-XXXX Extension PIN verification
    const chal = buildAirgapLeaseChallenge({
      licenseArtifact: act1.licenseArtifact,
      leaseArtifact: act1.leaseArtifact,
      localDeviceId: 'dev_term_01',
      counter: 1,
      requestedDays: 14
    });
    assert.ok(chal.qrSvg.startsWith('<svg'), 'Must generate pure-TS scannable SVG QR code');
    const approved = service.validateAndApproveAirgapChallenge({
      encodedChallenge: chal.encodedChallenge,
      approvedDays: 14
    });
    assert.match(approved.extensionPin, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const activeChalRecord = {
      challengeId: chal.payload.cid,
      licenseId: issued.license.id,
      deviceId: 'dev_term_01',
      counter: 1,
      expiresAt: chal.payload.exp,
      status: 'ACTIVE' as const
    };
    const validPinRes = verifyAirgapExtensionPin({
      enteredPin: approved.extensionPin,
      activeChallenge: activeChalRecord,
      consumedCounters: [],
      localDeviceId: 'dev_term_01',
      licenseArtifact: act1.licenseArtifact,
      leaseArtifact: act1.leaseArtifact,
      trustedKeyRegistry: publicKeys,
      lastTrustedTimestamp: Date.now()
    });
    assert.equal(validPinRes.isValid, true);
    assert.equal(validPinRes.grantedDays, 14);

    const invalidPinRes = verifyAirgapExtensionPin({
      enteredPin: '1234-5678',
      activeChallenge: activeChalRecord,
      consumedCounters: [],
      localDeviceId: 'dev_term_01',
      licenseArtifact: act1.licenseArtifact,
      leaseArtifact: act1.leaseArtifact,
      trustedKeyRegistry: publicKeys,
      lastTrustedTimestamp: Date.now()
    });
    assert.equal(invalidPinRes.isValid, false);

    const wrongTermRes = verifyAirgapExtensionPin({
      enteredPin: approved.extensionPin,
      activeChallenge: { ...activeChalRecord, deviceId: 'dev_other' },
      consumedCounters: [],
      localDeviceId: 'dev_other',
      licenseArtifact: act1.licenseArtifact,
      leaseArtifact: act1.leaseArtifact,
      trustedKeyRegistry: publicKeys,
      lastTrustedTimestamp: Date.now()
    });
    assert.equal(wrongTermRes.isValid, false);

    relay.close();
  });

  it('verifies shiftMode=DISABLED checkout, FBR fiscal stamping, Pharmacy FEFO & expired-batch block, and vertical fields', () => {
    const dbPath = createTempDbPath('verticals');
    const dbMgr = new DatabaseManager(dbPath);
    const rawDb = dbMgr.getRawDb();
    const now = new Date().toISOString();

    try {
      rawDb.prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES ('store_1', 'Al-Shifa Pharmacy', 'SHF1', 'PHARMACY', 'lic_1', 'biz_1', 'Lahore', 'PKR', 1, ?, ?)
      `).run(now, now);
      rawDb.prepare(`
        INSERT INTO users (id, store_id, license_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
        VALUES ('usr_1', 'store_1', 'lic_1', 'admin', 'Dr. Usman', 'hash', 'salt', 'ADMIN', 1, ?, ?)
      `).run(now, now);

      const prodRepo = new ProductRepository(rawDb);
      const invRepo = new InventoryRepository(rawDb);
      const saleRepo = new SaleRepository(dbMgr);

      // Create Pharmacy medicine with initialStock=20 + batchOnly=true (must NOT double count to 40!)
      const med = prodRepo.createProduct({
        storeId: 'store_1',
        sku: 'MED-AUG-625',
        barcode: '8964000111222',
        name: 'Augmentin 625mg',
        costPriceCents: 30000,
        sellingPriceCents: 45000,
        initialStock: 20,
        hasBatches: true,
        requiresPrescription: true,
        rackLocation: 'R-04',
        nearExpiryDiscountPct: 10
      });
      invRepo.restockPurchase({
        storeId: 'store_1',
        invoiceNumber: 'OPEN-1',
        userId: 'usr_1',
        batchOnly: true,
        items: [
          { productId: med.id, quantity: 8, unitCostCents: 30000, batchNumber: 'BAT-EARLY', expiryDate: '2027-03-01' },
          { productId: med.id, quantity: 12, unitCostCents: 30000, batchNumber: 'BAT-LATER', expiryDate: '2028-09-01' }
        ]
      });

      const afterInit = prodRepo.getById(med.id);
      assert.equal(afterInit?.currentStock, 20, 'batchOnly=true must prevent double-counting initialStock');
      assert.equal(afterInit?.rackLocation, 'R-04');
      assert.equal(afterInit?.requiresPrescription, true);

      // Checkout with empty sessionId (shiftMode = DISABLED) + FBR fiscal stamping + FEFO depletion
      const saleRes = saleRepo.createSale({
        storeId: 'store_1',
        registerId: 'REG-PH01',
        sessionId: '',
        userId: 'usr_1',
        enableFbrFiscal: true,
        items: [{ productId: med.id, quantity: 10, unitPriceCents: 45000, notes: 'Rx Dr. Kamran' }],
        payments: [{ method: PaymentMethod.CASH, amountCents: 500000 }]
      });

      assert.ok(saleRes.sale.fbrInvoiceNumber?.startsWith('FBR-'), 'FBR USIN must be generated when licensed');
      assert.ok(Array.isArray((saleRes.sale as any).items) && (saleRes.sale as any).items.length === 1, 'Returned sale must include items array');

      // Verify FEFO depleted all 8 from BAT-EARLY (remaining_qty = 0) and 2 from BAT-LATER (remaining_qty = 10)
      const earlyRow = rawDb.prepare(`SELECT remaining_qty FROM product_batches WHERE batch_number = 'BAT-EARLY'`).get() as any;
      const batches = invRepo.getBatches({ storeId: 'store_1', productId: med.id });
      const later = batches.find((b: any) => b.batchNumber === 'BAT-LATER');
      assert.equal(earlyRow?.remaining_qty, 0, 'Earliest expiry batch must deplete first (FEFO)');
      assert.equal(later?.remainingQty, 10, 'Remainder must deplete from next earliest batch');

      // Verify expired batch is blocked at checkout
      const expiredMed = prodRepo.createProduct({
        storeId: 'store_1',
        sku: 'MED-EXP-01',
        barcode: '8964000999888',
        name: 'Expired Syrup',
        costPriceCents: 10000,
        sellingPriceCents: 15000,
        initialStock: 5,
        hasBatches: true
      });
      invRepo.restockPurchase({
        storeId: 'store_1',
        invoiceNumber: 'EXP-1',
        userId: 'usr_1',
        batchOnly: true,
        items: [{ productId: expiredMed.id, quantity: 5, unitCostCents: 10000, batchNumber: 'BAT-OLD', expiryDate: '2022-01-01' }]
      });

      assert.throws(() => {
        saleRepo.createSale({
          storeId: 'store_1',
          registerId: 'REG-PH01',
          sessionId: '',
          userId: 'usr_1',
          items: [{ productId: expiredMed.id, quantity: 1, unitPriceCents: 15000 }],
          payments: [{ method: PaymentMethod.CASH, amountCents: 20000 }]
        });
      }, /Insufficient non-expired batch stock/);
    } finally {
      dbMgr.close();
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
    }
  });

  it('verifies Restaurant KOT/Merge/Settle, Purchasing PO->GRN, Parked Carts, Inter-Branch Transfer, and Lamport conflict guard', () => {
    const dbPath = createTempDbPath('ops');
    const dbMgr = new DatabaseManager(dbPath);
    const rawDb = dbMgr.getRawDb();
    const now = new Date().toISOString();

    try {
      rawDb.prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES ('store_hq', 'Bundu Khan HQ', 'BKHQ', 'RESTAURANT', 'lic_rest', 'biz_rest', 'Lahore', 'PKR', 1, ?, ?),
               ('store_br2', 'Bundu Khan DHA', 'BKDHA', 'RESTAURANT', 'lic_rest', 'biz_rest', 'Lahore', 'PKR', 0, ?, ?)
      `).run(now, now, now, now);
      rawDb.prepare(`
        INSERT INTO users (id, store_id, license_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
        VALUES ('usr_r1', 'store_hq', 'lic_rest', 'admin', 'Chef Manager', 'hash', 'salt', 'ADMIN', 1, ?, ?)
      `).run(now, now);

      const prodRepo = new ProductRepository(rawDb);
      const invRepo = new InventoryRepository(rawDb);
      const saleRepo = new SaleRepository(dbMgr);
      const opsRepo = new OperationsRepository(rawDb, invRepo, saleRepo);

      const item = prodRepo.createProduct({
        storeId: 'store_hq',
        sku: 'REST-KARAHI',
        barcode: '8964123456789',
        name: 'Mutton Karahi Full',
        costPriceCents: 200000,
        sellingPriceCents: 350000,
        initialStock: 30
      });

      // 1. Restaurant Floor -> Tables -> KOT -> Merge -> Settle
      const floor = opsRepo.createFloor('Family Hall', 'store_hq');
      const t1 = opsRepo.createTable({ floorId: floor.id, tableNumber: 'Table 01', seats: 4, storeId: 'store_hq' });
      const t2 = opsRepo.createTable({ floorId: floor.id, tableNumber: 'Table 02', seats: 6, storeId: 'store_hq' });

      opsRepo.openTableOrder({
        tableId: t1.id,
        waiterName: 'Ali',
        items: [{ productId: item.id, name: item.name, quantity: 1, unitPriceCents: 350000 }],
        storeId: 'store_hq'
      });
      opsRepo.openTableOrder({
        tableId: t2.id,
        waiterName: 'Ali',
        items: [{ productId: item.id, name: item.name, quantity: 2, unitPriceCents: 350000 }],
        storeId: 'store_hq'
      });

      const merged = opsRepo.mergeTables(t1.id, t2.id);
      assert.equal(merged.items.length, 2);
      const settled = opsRepo.settleTable(t2.id, PaymentMethod.CASH, 'usr_r1', 'REG-R1');
      assert.equal(settled.sale.totalCents, 1050000);

      // 2. Purchasing Vendor + PO + GRN Receive
      const vendor = opsRepo.createVendor({ storeId: 'store_hq', name: 'Fresh Meat Suppliers', phone: '0321-9998877' });
      const po = opsRepo.createPurchaseOrder({
        storeId: 'store_hq',
        vendorId: vendor.id,
        items: [{ productId: item.id, name: item.name, quantity: 10, unitCostCents: 200000 }]
      });
      const received = opsRepo.receivePurchaseOrder(po.id, 'usr_r1');
      assert.equal(received.status, 'RECEIVED');
      assert.equal(prodRepo.getById(item.id)?.currentStock, 37); // 30 - 3 sold + 10 received

      // 3. Inter-Branch Stock Transfer (HQ -> DHA Branch)
      const transfer = invRepo.transferStockBetweenStores({
        fromStoreId: 'store_hq',
        toStoreId: 'store_br2',
        productId: item.id,
        quantity: 7,
        userId: 'usr_r1'
      });
      assert.equal(transfer.sourceBalance, 30);
      assert.equal(transfer.targetBalance, 7);

      // 4. Lamport / Timestamp Conflict Guard in InboundReplayer
      const replayer = new InboundReplayer(rawDb);
      replayer.processBatch([
        {
          id: 'env_newer_price',
          originTerminalId: 'term_2',
          originStoreId: 'store_hq',
          licenseId: 'lic_rest',
          entityType: 'PRODUCT',
          entityId: item.id,
          changeType: 'UPDATE',
          lamportTimestamp: 500,
          nonce: 'n1',
          payload: { id: item.id, storeId: 'store_hq', sellingPriceCents: 380000, updatedAt: '2027-06-01T12:00:00.000Z' },
          createdAt: '2027-06-01T12:00:00.000Z'
        },
        {
          id: 'env_stale_price',
          originTerminalId: 'term_3',
          originStoreId: 'store_hq',
          licenseId: 'lic_rest',
          entityType: 'PRODUCT',
          entityId: item.id,
          changeType: 'UPDATE',
          lamportTimestamp: 100,
          nonce: 'n2',
          payload: { id: item.id, storeId: 'store_hq', sellingPriceCents: 190000, updatedAt: '2026-01-01T00:00:00.000Z' },
          createdAt: '2026-01-01T00:00:00.000Z'
        }
      ]);
      assert.equal(prodRepo.getById(item.id)?.sellingPriceCents, 380000, 'Stale timestamp update must not overwrite newer product price');
    } finally {
      dbMgr.close();
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
    }
  });

  it('verifies 3-terminal multi-hop LAN mesh relay (Term A -> Term B -> Term C via sync_inbox)', async () => {
    const pA = createTempDbPath('hopA');
    const pB = createTempDbPath('hopB');
    const pC = createTempDbPath('hopC');
    const dbA = new DatabaseManager(pA);
    const dbB = new DatabaseManager(pB);
    const dbC = new DatabaseManager(pC);

    const daemonA = new LanSyncDaemon(dbA.getRawDb(), {
      terminalId: 'term_A',
      deviceName: 'Till A',
      storeId: 'store_mesh',
      licenseId: 'lic_mesh_3',
      httpPort: 15281,
      udpPort: 55281,
      maxDevices: 3
    });
    const daemonB = new LanSyncDaemon(dbB.getRawDb(), {
      terminalId: 'term_B',
      deviceName: 'Till B',
      storeId: 'store_mesh',
      licenseId: 'lic_mesh_3',
      httpPort: 15282,
      udpPort: 55282,
      maxDevices: 3
    });
    const daemonC = new LanSyncDaemon(dbC.getRawDb(), {
      terminalId: 'term_C',
      deviceName: 'Till C',
      storeId: 'store_mesh',
      licenseId: 'lic_mesh_3',
      httpPort: 15283,
      udpPort: 55283,
      maxDevices: 3
    });

    try {
      await daemonA.start();
      await daemonB.start();
      await daemonC.start();

      // Register Till A on Till B, and Till C on Till B (multi-hop topology A <-> B <-> C)
      await fetch(`http://127.0.0.1:${daemonB.getHttpPort()}/mesh/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          terminalId: 'term_A',
          deviceName: 'Till A',
          storeId: 'store_mesh',
          licenseId: 'lic_mesh_3',
          lanIp: '127.0.0.1',
          port: daemonA.getHttpPort(),
          isMaster: true,
          version: '1.0.0',
          timestamp: Date.now()
        })
      });

      // Terminal A creates a store + product in its outbox
      const now = new Date().toISOString();
      dbA.getRawDb().prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES ('store_mesh', 'Mesh Mart', 'MM01', 'GROCERY', 'lic_mesh_3', 'Karachi', 'PKR', 1, ?, ?)
      `).run(now, now);
      dbA.getRawDb().prepare(`
        INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, created_at, updated_at)
        VALUES ('out_s1', 'STORE', 'store_mesh', 'INSERT', ?, 'PENDING', 0, ?, ?)
      `).run(JSON.stringify({ id: 'store_mesh', name: 'Mesh Mart', code: 'MM01', vertical: 'GROCERY', licenseId: 'lic_mesh_3', city: 'Karachi', createdAt: now, updatedAt: now }), now, now);

      const prodA = new ProductRepository(dbA.getRawDb()).createProduct({
        storeId: 'store_mesh',
        sku: 'MESH-TEA-01',
        barcode: '8964777888999',
        name: 'Tapal Danedar 900g',
        costPriceCents: 110000,
        sellingPriceCents: 135000,
        initialStock: 40
      });

      // Seed B's peer table directly via Worker A pushing to Peer B
      dbA.getRawDb().prepare(`
        INSERT OR REPLACE INTO sync_peers (terminal_id, device_name, lan_ip, port, is_master, last_heartbeat, sync_status)
        VALUES ('term_B', 'Till B', '127.0.0.1', ?, 0, ?, 'ONLINE')
      `).run(daemonB.getHttpPort(), now);

      const workerA = new SyncWorker(dbA.getRawDb(), {
        terminalId: 'term_A',
        storeId: 'store_mesh',
        licenseId: 'lic_mesh_3',
        localHttpPort: daemonA.getHttpPort(),
        clock: new LamportClock()
      });
      await workerA.syncOnce();

      // Verify Peer B received it
      assert.equal(new ProductRepository(dbB.getRawDb()).getById(prodA.id)?.name, 'Tapal Danedar 900g');

      // Now Worker C ONLY knows Peer B (multi-hop: C pulls A's events from B's sync_inbox!)
      dbC.getRawDb().prepare(`
        INSERT OR REPLACE INTO sync_peers (terminal_id, device_name, lan_ip, port, is_master, last_heartbeat, sync_status)
        VALUES ('term_B', 'Till B', '127.0.0.1', ?, 0, ?, 'ONLINE')
      `).run(daemonB.getHttpPort(), now);

      const workerC = new SyncWorker(dbC.getRawDb(), {
        terminalId: 'term_C',
        storeId: 'store_mesh',
        licenseId: 'lic_mesh_3',
        localHttpPort: daemonC.getHttpPort(),
        clock: new LamportClock()
      });
      await workerC.syncOnce();

      const syncedOnC = new ProductRepository(dbC.getRawDb()).getById(prodA.id);
      assert.equal(syncedOnC?.name, 'Tapal Danedar 900g', 'Terminal C must receive Terminal A data via Terminal B multi-hop relay');
      assert.equal(syncedOnC?.currentStock, 40);
    } finally {
      await daemonA.stop();
      await daemonB.stop();
      await daemonC.stop();
      dbA.close();
      dbB.close();
      dbC.close();
      for (const f of [pA, pB, pC]) {
        try { fs.unlinkSync(f); } catch { /* ignore */ }
      }
    }
  });

  it('verifies Operator Role Routing, Custom Role sign-in, RBAC tab boundaries, and Waiter BILLING -> KDS auto-settle', () => {
    const restLicense = {
      plan: 'professional',
      features: ['pos', 'inventory', 'purchasing', 'reports', 'customer_credit', 'restaurant']
    };
    const groceryLicense = {
      plan: 'professional',
      features: ['pos', 'inventory', 'purchasing', 'reports', 'customer_credit', 'grocery']
    };
    const pharmacyLicense = {
      plan: 'professional',
      features: ['pos', 'inventory', 'purchasing', 'reports', 'customer_credit', 'pharmacy']
    };

    // 1. Custom Business Role Sign-In Eligibility & Dynamic Routing
    const customRoles = [
      { id: 'cr_1', name: 'SENIOR_SUPERVISOR', permissionsJson: JSON.stringify(['pos:checkout', 'pos:process_refund', 'inventory:view_stock']) },
      { id: 'cr_2', name: 'EXPO_CHEF', permissionsJson: JSON.stringify(['restaurant:kds_view', 'restaurant:prep_status']) },
      { id: 'cr_3', name: 'CAPTAIN_WAITER', permissionsJson: JSON.stringify(['restaurant:floor_tables', 'restaurant:take_orders']) },
      { id: 'cr_4', name: 'RECEIVING_CLERK', permissionsJson: JSON.stringify(['inventory:view_stock', 'inventory:grn_restock']) }
    ];

    const supUser = { id: 'u1', role: 'SENIOR_SUPERVISOR', permissionsJson: customRoles[0].permissionsJson };
    const expoUser = { id: 'u2', role: 'EXPO_CHEF', permissionsJson: customRoles[1].permissionsJson };
    const captUser = { id: 'u3', role: 'CAPTAIN_WAITER', permissionsJson: customRoles[2].permissionsJson };
    const recvUser = { id: 'u4', role: 'RECEIVING_CLERK', permissionsJson: customRoles[3].permissionsJson };

    assert.equal(EntitlementService.isUserEntitledToLogin(groceryLicense, supUser, customRoles), true, 'Custom POS role must appear on Sign-In');
    assert.equal(EntitlementService.isUserEntitledToLogin(restLicense, expoUser, customRoles), true, 'Custom KDS role must appear on Restaurant Sign-In');
    assert.equal(EntitlementService.isUserEntitledToLogin(pharmacyLicense, expoUser, customRoles), false, 'Restaurant-only custom role must NOT appear on Pharmacy Sign-In');

    // 2. Built-in & Custom Post-Login Destination Routing
    assert.equal(EntitlementService.resolvePostLoginDestination(restLicense, { role: 'ADMIN' }).route, 'ADMIN_HUB');
    assert.equal(EntitlementService.resolvePostLoginDestination(restLicense, { role: 'MANAGER' }).route, 'ADMIN_HUB');
    assert.equal(EntitlementService.resolvePostLoginDestination(groceryLicense, { role: 'STOCK_CLERK' }).route, 'ADMIN_HUB');
    assert.equal(EntitlementService.resolvePostLoginDestination(restLicense, { role: 'CASHIER' }).route, 'ACTIVE_POS');
    assert.equal(EntitlementService.resolvePostLoginDestination(pharmacyLicense, { role: 'PHARMACIST' }).route, 'ACTIVE_POS');
    assert.equal(EntitlementService.resolvePostLoginDestination(restLicense, { role: 'WAITER' }).route, 'WAITER_FLOOR');
    assert.equal(EntitlementService.resolvePostLoginDestination(restLicense, { role: 'CHEF' }).route, 'KITCHEN_DISPLAY');
    assert.ok(EntitlementService.resolvePostLoginDestination(groceryLicense, { role: 'WAITER' }).error, 'Waiter blocked without Restaurant license');
    assert.ok(EntitlementService.resolvePostLoginDestination(pharmacyLicense, { role: 'CHEF' }).error, 'Chef blocked without Restaurant license');

    assert.equal(EntitlementService.resolvePostLoginDestination(groceryLicense, supUser).route, 'ACTIVE_POS');
    assert.equal(EntitlementService.resolvePostLoginDestination(restLicense, expoUser).route, 'KITCHEN_DISPLAY');
    assert.equal(EntitlementService.resolvePostLoginDestination(restLicense, captUser).route, 'WAITER_FLOOR');
    assert.equal(EntitlementService.resolvePostLoginDestination(groceryLicense, recvUser).route, 'ADMIN_HUB');

    // 3. RBAC Tab & Action Boundaries (Cashier F4 Privilege-Escalation Prevention)
    const cashier = { id: 'c1', role: 'CASHIER' };
    const manager = { id: 'm1', role: 'MANAGER' };
    const stockClerk = { id: 's1', role: 'STOCK_CLERK' };

    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, cashier, 'STAFF'), false, 'Cashier blocked from Staff Accounts');
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, cashier, 'SETTINGS'), false, 'Cashier blocked from Settings');
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, cashier, 'REPORTS'), false, 'Cashier blocked from Financial Reports');
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, cashier, 'PRODUCTS'), false, 'Cashier blocked from Product Catalog edits');
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, cashier, 'SALES'), true, 'Cashier allowed to view/reprint receipts');
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, cashier, 'CUSTOMERS'), true, 'Cashier allowed to view Khata');
    assert.equal(EntitlementService.hasPermission(cashier, 'pos:process_refund'), false, 'Cashier cannot issue refunds by default');
    assert.equal(EntitlementService.hasPermission(supUser, 'pos:process_refund'), true, 'Custom supervisor with pos:process_refund can issue refunds');

    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, manager, 'REPORTS'), true);
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, manager, 'STAFF'), true);
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, manager, 'SETTINGS'), false, 'Manager blocked from terminal/system Settings');

    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, stockClerk, 'INVENTORY'), true);
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, stockClerk, 'PURCHASING'), true);
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, stockClerk, 'PRODUCTS'), true);
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, stockClerk, 'SALES'), false);
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, stockClerk, 'STAFF'), false);
    assert.equal(EntitlementService.canUserAccessAdminTab(groceryLicense, stockClerk, 'REPORTS'), false);

    // 4. Waiter Request Bill ('BILLING') & Table Settlement ('AVAILABLE') Auto-Settling KDS Tickets
    const dbPath = createTempDbPath('rbac_kds');
    const dbMgr = new DatabaseManager(dbPath);
    const rawDb = dbMgr.getRawDb();
    const now = new Date().toISOString();

    try {
      rawDb.prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES ('store_kds', 'Salt n Pepper', 'SNP1', 'RESTAURANT', 'lic_snp', 'biz_snp', 'Lahore', 'PKR', 1, ?, ?)
      `).run(now, now);

      const invRepo = new InventoryRepository(rawDb);
      const saleRepo = new SaleRepository(dbMgr);
      const opsRepo = new OperationsRepository(rawDb, invRepo, saleRepo);

      const floor = opsRepo.createFloor('Main Dining', 'store_kds');
      const table = opsRepo.createTable({ floorId: floor.id, tableNumber: 'T-09', seats: 4, storeId: 'store_kds' });
      const kot = opsRepo.openTableOrder({
        tableId: table.id,
        waiterName: 'Hassan (Waiter)',
        items: [{ productId: 'prod_1', name: 'Chicken Handi', quantity: 1, unitPriceCents: 220000 }],
        storeId: 'store_kds'
      });

      // Waiter presses "Request Bill" -> table transitions to BILLING
      opsRepo.updateTableStatus(table.id, 'BILLING');
      const tablesAfterBill = opsRepo.getTables(floor.id, 'store_kds');
      assert.equal(tablesAfterBill.find((t: any) => t.id === table.id)?.status, 'BILLING');

      // Cashier settles table via POS Register -> table becomes AVAILABLE and KOT auto-settles off KDS
      opsRepo.updateTableStatus(table.id, 'AVAILABLE');
      const kotsAfterSettle = opsRepo.getActiveKOTs('store_kds');
      assert.equal(kotsAfterSettle.find((k: any) => k.id === kot.id), undefined, 'Settled table KOT must clear from active KDS queue');
      const allKots = opsRepo.getKOTHistory('store_kds');
      assert.equal(allKots.find((k: any) => k.id === kot.id)?.status, 'SETTLED');
    } finally {
      dbMgr.close();
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
    }
  });

  it('verifies License Authority HTTP DELETE customer/outlet/license conflict handling & force-cascade orphan cleanup', async () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const server = new LicenseAuthorityServer(service, 0, 'test_admin_secret', ':memory:');
    const port = await server.listen('127.0.0.1');
    const baseUrl = `http://127.0.0.1:${port}/api/v1/licensing`;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer test_admin_secret'
    };

    try {
      const cust = service.createCustomer({ name: 'Junaid Ikram', email: 'junaidikram@billmate.pk', phone: '03125156888', city: 'Islamabad' });
      const biz1 = service.createBusiness({ customerId: cust.id, name: 'Junaid Ikram Store (Main Branch)', vertical: 'grocery' });
      const biz2 = service.createBusiness({ customerId: cust.id, name: 'Main shop', vertical: 'grocery' });
      const { license } = service.createLicense({
        customerId: cust.id,
        businessId: biz1.id,
        plan: 'professional',
        expiresAt: '2028-12-31T23:59:59.000Z',
        maxDevices: 2,
        maxBranches: 2,
        maxUsers: 5,
        businessType: 'grocery'
      });

      const act = service.activateDevice({
        licenseKey: license.licenseKey,
        deviceId: 'dev_ji_01',
        deviceName: 'Till 1',
        platform: 'win32',
        appVersion: '1.0.0'
      });
      server.getSyncRelay().pushEnvelopes(license.id, biz1.id, 'dev_ji_01', [
        {
          id: 'env_ji_1',
          originTerminalId: 'dev_ji_01',
          originStoreId: biz1.id,
          entityType: 'STORE',
          entityId: biz1.id,
          changeType: 'INSERT',
          payload: { id: biz1.id, name: biz1.name },
          lamportTimestamp: 1,
          createdAt: new Date().toISOString()
        }
      ]);
      assert.ok(act.syncToken);

      // 1. Deleting unassigned outlet biz2 succeeds immediately (200)
      const delBiz2 = await fetch(`${baseUrl}/admin/businesses/${biz2.id}`, { method: 'DELETE', headers });
      assert.equal(delBiz2.status, 200);

      // 2. Deleting customer with ACTIVE license without force returns structured 409 CUSTOMER_HAS_ACTIVE_LICENSES (NOT 404!)
      const delBlocked = await fetch(`${baseUrl}/admin/customers/${cust.id}`, { method: 'DELETE', headers });
      const delBlockedJson = (await delBlocked.json()) as any;
      assert.equal(delBlocked.status, 409);
      assert.equal(delBlockedJson.code, 'CUSTOMER_HAS_ACTIVE_LICENSES');
      assert.equal(service.getAllCustomers().length, 1, 'Customer must remain intact when active license blocks unforced delete');

      // 3. Deleting customer with ?force=true revokes & removes license, devices, outlets, and sync relay envelopes cleanly!
      const delForced = await fetch(`${baseUrl}/admin/customers/${cust.id}?force=true`, { method: 'DELETE', headers });
      const delForcedJson = (await delForced.json()) as any;
      assert.equal(delForced.status, 200);
      assert.equal(delForcedJson.success, true);
      assert.equal(service.getAllCustomers().length, 0);
      assert.equal(service.getAllBusinesses().length, 0);
      assert.equal(service.getAllLicenses().length, 0, 'No orphaned licenses left behind');
      assert.equal(service.getAllDevices().length, 0, 'No orphaned terminal seats left behind');
      assert.equal(server.getSyncRelay().pullEnvelopes(license.id, 0).envelopes.length, 0, 'Sync relay envelopes purged');

      // 4. Outbound TCP port probe & /24 subnet scanner (zero-UDP discovery for Wi-Fi routers with broadcast filtering)
      const tcpOpen = await probeTcpPortOpen('127.0.0.1', port, 300);
      assert.equal(tcpOpen, true, 'probeTcpPortOpen must detect live Authority TCP port');
      const tcpClosed = await probeTcpPortOpen('127.0.0.1', 59999, 200);
      assert.equal(tcpClosed, false);
      assert.ok(Array.isArray(getLocalIpv4Interfaces()));
      const unusedScan = await scanLocalSubnetsForTcpPort(59998, 120, 64, true);
      assert.ok(Array.isArray(unusedScan));
    } finally {
      await server.close();
    }
  });

  it('verifies Boutique custom colour shades, sparse Size x Colour stock combinations, and update/bulk stock sync', () => {
    const dbPath = createTempDbPath('boutique_matrix_combos');
    const dbMgr = new DatabaseManager(dbPath);
    try {
      const now = new Date().toISOString();
      dbMgr.getRawDb().prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES ('store_btq', 'Alkaram Boutique', 'BTQ1', 'BOUTIQUE', 'lic_btq_1', 'Islamabad', 'PKR', 1, ?, ?)
      `).run(now, now);

      const prodRepo = new ProductRepository(dbMgr.getRawDb());

      // Create Kurta with ONLY Small/Black (5) and Medium/Pistachio Custom Shade (8)
      // Note: initialStock passed as 0 from default form state must NOT override variantStockSum (13)!
      const kurta = prodRepo.createProduct({
        storeId: 'store_btq',
        sku: 'KURTA-CUST',
        barcode: '896411223344',
        name: 'Custom Shade Embroidered Kurta',
        fabric: '100% Egyptian Cotton',
        costPriceCents: 180000,
        sellingPriceCents: 280000,
        initialStock: 0,
        hasVariants: true,
        variants: [
          {
            sku: 'KURTA-CUST-S-BLK',
            barcode: '896411223345',
            variantName: 'Small / Jet Black',
            size: 'Small',
            color: 'Jet Black',
            colorHex: '#111827',
            sellingPriceCents: 280000,
            initialStock: 5
          },
          {
            sku: 'KURTA-CUST-M-PIS',
            barcode: '896411223346',
            variantName: 'Medium / Pistachio Mist',
            size: 'Medium',
            color: 'Pistachio Mist',
            colorHex: '#93c572',
            sellingPriceCents: 280000,
            initialStock: 8
          }
        ]
      });

      assert.equal(kurta.currentStock, 13, 'Parent stock must equal exact sum of stocked combinations (5 + 8 = 13)');
      assert.equal(kurta.variants?.length, 2);
      const pistachioVar = kurta.variants?.find((v) => v.size === 'Medium' && v.color === 'Pistachio Mist');
      assert.ok(pistachioVar, 'Custom colour variant must exist');
      assert.equal(pistachioVar?.colorHex, '#93c572', 'Custom hex shade must persist and enrich cleanly');
      assert.equal(pistachioVar?.currentStock, 8);

      // Un-added combination (Small / Pistachio Mist) must NOT exist -> resolves to Out of Stock
      const unaddedCombo = kurta.variants?.find((v) => v.size === 'Small' && v.color === 'Pistachio Mist');
      assert.equal(unaddedCombo, undefined, 'Un-added Size x Colour combination must remain undefined (Out of Stock)');

      // Verify bulkUpdateVariantStock supports { variantId, currentStock } payload shape
      const afterBulk = prodRepo.bulkUpdateVariantStock(kurta.id, [
        { variantId: pistachioVar!.id, currentStock: 14 }
      ]);
      assert.equal(afterBulk.currentStock, 19, 'Parent stock must recompute to 5 + 14 = 19');

      // Verify updateProduct syncs added/updated/removed combinations
      const afterUpdate = prodRepo.updateProduct(kurta.id, {
        variants: [
          {
            id: pistachioVar!.id,
            sku: pistachioVar!.sku,
            barcode: pistachioVar!.barcode,
            variantName: 'Medium / Pistachio Mist',
            size: 'Medium',
            color: 'Pistachio Mist',
            colorHex: '#93c572',
            sellingPriceCents: 280000,
            currentStock: 10
          },
          {
            sku: 'KURTA-CUST-L-CHP',
            barcode: '896411223347',
            variantName: 'Large / Champagne Gold',
            size: 'Large',
            color: 'Champagne Gold',
            colorHex: '#d4af37',
            sellingPriceCents: 280000,
            currentStock: 6
          }
        ]
      });

      assert.equal(afterUpdate.variants?.length, 2, 'Removed S/Black variant must be deactivated and L/Champagne Gold added');
      assert.equal(afterUpdate.currentStock, 16, 'Updated parent stock must equal 10 + 6 = 16');
      assert.equal(afterUpdate.variants?.find((v) => v.color === 'Champagne Gold')?.colorHex, '#d4af37');
    } finally {
      dbMgr.close();
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
    }
  });

  it('enforces Size x Colour variant specificity on Boutique stock adjustments, GRNs, and ledger audit', () => {
    const dbPath = createTempDbPath('boutique_variant_adj');
    const dbMgr = new DatabaseManager(dbPath);
    try {
      const db = dbMgr.getRawDb();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES ('store_btq2', 'Velvet Loom', 'BTQ2', 'BOUTIQUE', 'lic_btq2', 'Islamabad', 'PKR', 1, ?, ?)
      `).run(now, now);
      db.prepare(`
        INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
        VALUES ('usr_btq_admin', 'store_btq2', 'lic_btq2', 'biz_btq2', 'admin', 'Boutique Admin', 'hash', 'salt', 'ADMIN', 1, ?, ?)
      `).run(now, now);

      const prodRepo = new ProductRepository(db);
      const invRepo = new InventoryRepository(db);

      const suit = prodRepo.createProduct({
        storeId: 'store_btq2',
        sku: 'SUIT-3PC',
        barcode: '896499887700',
        name: 'Embroidered Lawn Suit',
        unit: 'PIECE',
        costPriceCents: 320000,
        sellingPriceCents: 490000,
        variants: [
          {
            sku: 'SUIT-3PC-S-NVY',
            barcode: '896499887701',
            variantName: 'Small / Navy Blue',
            size: 'Small',
            color: 'Navy Blue',
            colorHex: '#1e3a8a',
            sellingPriceCents: 490000,
            initialStock: 4
          },
          {
            sku: 'SUIT-3PC-M-MRN',
            barcode: '896499887702',
            variantName: 'Medium / Maroon',
            size: 'Medium',
            color: 'Maroon',
            colorHex: '#7f1d1d',
            sellingPriceCents: 490000,
            initialStock: 6
          }
        ]
      });

      assert.equal(suit.currentStock, 10);
      const smallNavy = suit.variants!.find((v) => v.size === 'Small')!;
      const mediumMaroon = suit.variants!.find((v) => v.size === 'Medium')!;

      // 1. Generic stock adjustment without variantId MUST be rejected on variant products!
      assert.throws(
        () =>
          invRepo.adjustStock({
            storeId: 'store_btq2',
            userId: 'usr_btq_admin',
            productId: suit.id,
            quantityDelta: -1,
            reason: 'Damaged garment'
          }),
        /Size (&|and) Colour combination/i
      );

      // 2. Generic GRN restock without variantId MUST also be rejected!
      assert.throws(
        () =>
          invRepo.restockPurchase({
            storeId: 'store_btq2',
            userId: 'usr_btq_admin',
            invoiceNumber: 'GRN-FAIL-01',
            items: [{ productId: suit.id, quantity: 5, unitCostCents: 320000 }]
          }),
        /Size (&|and) Colour combination/i
      );

      // 3. Variant-specific adjustment updates ONLY that Size x Colour AND recomputes parent sum!
      const adjRes = invRepo.adjustStock({
        storeId: 'store_btq2',
        userId: 'usr_btq_admin',
        productId: suit.id,
        variantId: smallNavy.id,
        quantityDelta: -1,
        reason: 'Damaged cuff button'
      });
      assert.equal(adjRes.newStock, 3);

      // 4. Variant-specific GRN inward adds stock to Medium / Maroon and recomputes parent sum!
      invRepo.restockPurchase({
        storeId: 'store_btq2',
        userId: 'usr_btq_admin',
        invoiceNumber: 'GRN-OK-01',
        items: [
          {
            productId: suit.id,
            variantId: mediumMaroon.id,
            quantity: 5,
            unitCostCents: 320000
          }
        ]
      });

      const refreshed = prodRepo.getById(suit.id)!;
      assert.equal(refreshed.variants?.find((v) => v.id === smallNavy.id)?.currentStock, 3);
      assert.equal(refreshed.variants?.find((v) => v.id === mediumMaroon.id)?.currentStock, 11);
      assert.equal(refreshed.currentStock, 14, 'Parent aggregate stock must stay synced to 3 + 11 = 14');

      const ledger = invRepo.getMovementLedger(suit.id, 10, 'store_btq2');
      assert.ok(ledger.some((row) => row.variantName === 'Small / Navy Blue' && row.quantityDelta === -1));
      assert.ok(ledger.some((row) => row.variantName === 'Medium / Maroon' && row.quantityDelta === 5));
    } finally {
      dbMgr.close();
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
    }
  });

  it('verifies Ed25519-signed software updates, HTTP Range resume, tamper rejection, and pre-update SQLite backup/restore', async () => {
    const authorityService = new LicenseAuthorityService('bmt_key_2026_01', new InMemoryAuthorityRepository());
    const authorityServer = new LicenseAuthorityServer(authorityService, 0, 'test_admin_secret', ':memory:', null);
    const boundPort = await authorityServer.listen('127.0.0.1');
    const authorityUrl = `http://127.0.0.1:${boundPort}`;

    const tempUserDir = fs.mkdtempSync(path.join(os.tmpdir(), 'billmate_updater_test_'));
    const dbPath = path.join(tempUserDir, 'billmate_pos.db');
    let dbMgr = new DatabaseManager(dbPath);

    try {
      // Seed real store data in SQLite before update to verify zero data loss & backup/restore
      const now = new Date().toISOString();
      dbMgr.getRawDb().prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES ('store_upd', 'Alkaram Flagship', 'UPD1', 'BOUTIQUE', 'lic_upd', 'Lahore', 'PKR', 1, ?, ?)
      `).run(now, now);

      let spawnedInstaller: { path: string; args: string[] } | null = null;
      let quitRequested = false;

      const updateMgr = new DesktopUpdateManager({
        currentVersion: '1.0.0',
        userDataDir: tempUserDir,
        getAuthorityUrl: () => authorityUrl,
        getTrustedPublicKeys: () => authorityService.getTrustedPublicKeyRegistry(),
        getDatabasePath: () => dbPath,
        vacuumDatabaseInto: (dest) => {
          const escaped = dest.replace(/'/g, "''");
          dbMgr.getRawDb().exec(`VACUUM INTO '${escaped}';`);
        },
        reopenDatabaseAfterRestore: (source) => {
          dbMgr.close();
          for (const sfx of ['-wal', '-shm']) {
            if (fs.existsSync(`${dbPath}${sfx}`)) fs.unlinkSync(`${dbPath}${sfx}`);
          }
          fs.copyFileSync(source, dbPath);
          dbMgr = new DatabaseManager(dbPath);
        },
        onSpawnInstaller: (installerPath, args) => {
          spawnedInstaller = { path: installerPath, args };
        },
        onQuitForInstall: () => {
          quitRequested = true;
        }
      });

      // 1. Initial check against baseline v1.0.0 -> up-to-date
      const baselineStatus = await updateMgr.checkForUpdates({ manual: true });
      assert.equal(baselineStatus.phase, 'up-to-date');
      assert.equal(baselineStatus.updateAvailable, false);

      // 2. Publish signed v1.2.0 update binary via protected Admin endpoint
      const fakeInstallerPayload = Buffer.alloc(128 * 1024);
      for (let i = 0; i < fakeInstallerPayload.length; i++) {
        fakeInstallerPayload[i] = (i * 31 + 7) & 0xff;
      }

      const pubRes = await fetch(`${authorityUrl}/api/v1/licensing/admin/updates/publish`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer test_admin_secret'
        },
        body: JSON.stringify({
          version: '1.2.0',
          channel: 'stable',
          fileName: 'Billmate-POS-Setup-1.2.0.exe',
          fileBase64: fakeInstallerPayload.toString('base64'),
          releaseNotes: {
            summary: 'Signed v1.2.0 commercial update.',
            features: ['Faster checkout barcode lookup'],
            security: ['Ed25519 + SHA-256 package verification']
          }
        })
      });
      assert.equal(pubRes.status, 201);
      const pubJson = await pubRes.json();
      assert.equal(pubJson.success, true);
      assert.equal(pubJson.data.version, '1.2.0');

      // 3. Skip v1.2.0 -> automatic check suppresses, manual check still surfaces!
      updateMgr.skipVersion('1.2.0');
      const autoSkipped = await updateMgr.checkForUpdates({ manual: false });
      assert.equal(autoSkipped.updateAvailable, true);
      assert.equal(autoSkipped.suppressedByUser, true);

      const manualOverride = await updateMgr.checkForUpdates({ manual: true });
      assert.equal(manualOverride.phase, 'available');
      assert.equal(manualOverride.suppressedByUser, false);
      assert.equal(manualOverride.verifiedSignature, true);

      // 4. Simulate interrupted partial download (.part with first 40KB) and verify HTTP 206 Range resume!
      const partFile = path.join(updateMgr.getStagingDir(), 'Billmate-POS-Setup-1.2.0.exe.part');
      fs.writeFileSync(partFile, fakeInstallerPayload.subarray(0, 40 * 1024));

      const downloadedStatus = await updateMgr.downloadUpdate();
      assert.equal(downloadedStatus.phase, 'downloaded');
      assert.equal(downloadedStatus.verifiedSha256, true);
      assert.equal(downloadedStatus.verifiedSignature, true);
      assert.equal(downloadedStatus.progress?.resumedFromBytes, 40 * 1024, 'Must resume from partial .part byte offset via HTTP 206');
      assert.ok(downloadedStatus.stagedInstallerPath && fs.existsSync(downloadedStatus.stagedInstallerPath));

      // 5. Tamper check: corrupt 1 byte in staged installer before installUpdate -> TOCTOU guard must quarantine & reject!
      const stagedPath = downloadedStatus.stagedInstallerPath!;
      const tampered = fs.readFileSync(stagedPath);
      tampered[10] ^= 0xff;
      fs.writeFileSync(stagedPath, tampered);

      await assert.rejects(
        () => updateMgr.installUpdate({ silent: true }),
        /cryptographic verification/i
      );
      assert.equal(fs.existsSync(stagedPath), false, 'Tampered installer must be deleted immediately');

      // 6. Re-download clean verified package and run installUpdate -> creates pre-update SQLite backup & spawns installer
      await updateMgr.checkForUpdates({ manual: true });
      const cleanDl = await updateMgr.downloadUpdate();
      assert.equal(cleanDl.phase, 'downloaded');

      const installRes = await updateMgr.installUpdate({ silent: true });
      assert.equal(installRes.launched, true);
      assert.ok(installRes.backupPath && fs.existsSync(installRes.backupPath), 'Pre-update SQLite backup must be created');
      assert.ok(spawnedInstaller);
      assert.deepEqual((spawnedInstaller as any).args, ['/S']);

      // 7. Mutate database after backup, then roll back using restoreDatabaseBackup -> original store preserved!
      dbMgr.getRawDb().prepare(`UPDATE stores SET name = 'CORRUPTED_NAME' WHERE id = 'store_upd'`).run();
      assert.equal(
        (dbMgr.getRawDb().prepare(`SELECT name FROM stores WHERE id = 'store_upd'`).get() as any).name,
        'CORRUPTED_NAME'
      );

      updateMgr.restoreDatabaseBackup(installRes.backupPath!);
      const restoredRow = dbMgr.getRawDb().prepare(`SELECT name FROM stores WHERE id = 'store_upd'`).get() as any;
      assert.equal(restoredRow.name, 'Alkaram Flagship', 'Rollback restore must recover exact pre-update store data');
      void quitRequested;
    } finally {
      try { dbMgr.close(); } catch { /* ignore */ }
      await authorityServer.close();
      fs.rmSync(tempUserDir, { recursive: true, force: true });
    }
  });

  it('verifies POS Cart vs Receipt parity, Custom POS Charges (PKR 1), Custom Tax Config, Cash Change (5000 - 3000 = 2000), and Receipt Customization', () => {
    const dbPath1 = createTempDbPath('pos_billing_custom_t1');
    const dbPath2 = createTempDbPath('pos_billing_custom_t2');
    const dbMgr1 = new DatabaseManager(dbPath1);
    const dbMgr2 = new DatabaseManager(dbPath2);

    try {
      const now = new Date().toISOString();
      for (const mgr of [dbMgr1, dbMgr2]) {
        mgr.getRawDb().prepare(`
          INSERT INTO stores (id, name, code, vertical, license_id, city, currency, is_headquarters, created_at, updated_at)
          VALUES ('store_alkaram', 'Alkaram Store', 'B17', 'BOUTIQUE', 'lic_alkaram', 'Islamabad', 'PKR', 1, ?, ?)
        `).run(now, now);
        mgr.getRawDb().prepare(`
          INSERT INTO store_settings (store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, created_at, updated_at)
          VALUES ('store_alkaram', 'DISABLED', 'ALKARAM STORE', 'Thank you for your business!', 1, ?, ?)
        `).run(now, now);
        mgr.getRawDb().prepare(`
          INSERT INTO users (id, store_id, license_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
          VALUES ('usr_alkaram_admin', 'store_alkaram', 'lic_alkaram', 'admin', 'Store Admin', 'hash', 'salt', 'ADMIN', 1, ?, ?)
        `).run(now, now);
      }

      const prodRepo1 = new ProductRepository(dbMgr1.getRawDb());
      const settingsRepo1 = new SettingsRepository(dbMgr1.getRawDb());
      const saleRepo1 = new SaleRepository(dbMgr1);
      const reportRepo1 = new ReportRepository(dbMgr1.getRawDb());
      const replayer2 = new InboundReplayer(dbMgr2.getRawDb());
      const settingsRepo2 = new SettingsRepository(dbMgr2.getRawDb());
      const saleRepo2 = new SaleRepository(dbMgr2);

      // 1. Regression Check for Screenshot Discrepancy:
      // Add Boutique KURTA (S / Navy Blue) @ Rs. 2,800 with NO tax configured -> Cart & Sale MUST both be Rs. 2,800.00 (0 tax, 0 phantom change!)
      const kurta = prodRepo1.createProduct({
        storeId: 'store_alkaram',
        sku: 'KURTA',
        barcode: '8964972997275',
        name: 'KURTA',
        unit: 'PIECE' as any,
        costPriceCents: 180000,
        sellingPriceCents: 280000,
        fabric: '100% Egyptian Cotton',
        hasVariants: true,
        variants: [
          {
            sku: 'KURTA-S-NAV',
            barcode: '8964131107891',
            variantName: 'S / Navy Blue',
            size: 'S',
            color: 'Navy Blue',
            costPriceCents: 180000,
            sellingPriceCents: 280000,
            currentStock: 10
          }
        ]
      });
      const navyVariant = kurta.variants![0];

      const initialSettings = settingsRepo1.getSettings('store_alkaram');
      assert.equal(initialSettings.defaultTaxRateBasisPoints, 0);

      const uiCartNoTax = CartEngine.calculateCart(
        [
          {
            id: 'line_1',
            productId: kurta.id,
            variantId: navyVariant.id,
            name: 'KURTA (S / Navy Blue)',
            sku: navyVariant.sku,
            barcode: navyVariant.barcode,
            quantity: 1,
            unitCostCents: 180000,
            unitPriceCents: 280000,
            taxRate: { rateBasisPoints: 0, taxType: TaxType.EXEMPT }
          }
        ],
        undefined,
        undefined,
        initialSettings.roundToNearestRupee,
        initialSettings.posCharges
      );
      assert.equal(uiCartNoTax.calculatedItems[0].netAmountCents, 280000);
      assert.equal(uiCartNoTax.totalTaxCents, 0);
      assert.equal(uiCartNoTax.payableCents, 280000);

      const noTaxSaleRes = saleRepo1.createSale({
        storeId: 'store_alkaram',
        registerId: 'REG-4DFC',
        sessionId: '',
        userId: 'usr_alkaram_admin',
        items: [{ productId: kurta.id, variantId: navyVariant.id, quantity: 1, unitPriceCents: 280000 }],
        payments: [{ method: PaymentMethod.CASH, amountCents: uiCartNoTax.payableCents }]
      });
      assert.equal(noTaxSaleRes.sale.subtotalCents, 280000);
      assert.equal(noTaxSaleRes.sale.taxCents, 0, 'Must be 0 tax when no store/product tax is configured');
      assert.equal(noTaxSaleRes.sale.totalCents, 280000, 'DB total must match UI payable total');
      assert.equal(noTaxSaleRes.changeDueCents, 0, 'Zero phantom Rs. 448 change returned!');

      // 2. Cash Change Calculation Check: PKR 3,000 bill paid with PKR 5,000 cash -> PKR 2,000 change returned!
      const shawl = prodRepo1.createProduct({
        storeId: 'store_alkaram',
        sku: 'SHAWL-3000',
        barcode: '8964999903000',
        name: 'Pashmina Shawl',
        unit: 'PIECE' as any,
        costPriceCents: 200000,
        sellingPriceCents: 300000,
        initialStock: 10
      });

      const cashChangeSaleRes = saleRepo1.createSale({
        storeId: 'store_alkaram',
        registerId: 'REG-4DFC',
        sessionId: '',
        userId: 'usr_alkaram_admin',
        items: [{ productId: shawl.id, quantity: 1, unitPriceCents: 300000 }],
        payments: [{ method: PaymentMethod.CASH, amountCents: 500000 }]
      });
      assert.equal(cashChangeSaleRes.sale.totalCents, 300000, 'Total bill is PKR 3,000.00');
      assert.equal(cashChangeSaleRes.sale.paidCents, 500000, 'Customer paid PKR 5,000.00');
      assert.equal(cashChangeSaleRes.changeDueCents, 200000, 'Remaining PKR 2,000.00 returned as change');
      assert.equal(cashChangeSaleRes.sale.changeCents, 200000);

      // 3. Configure Custom Tax (5% Exclusive) + Custom POS Charge (Fixed PKR 1.00 = 100 cents) + Custom Receipt Template
      const customTax = prodRepo1.createTaxRate({
        storeId: 'store_alkaram',
        name: 'Retail GST 5%',
        rateBasisPoints: 500,
        taxType: TaxType.TAX_EXCLUSIVE
      });
      assert.equal(customTax.rateBasisPoints, 500);

      const updatedSettings = settingsRepo1.updateSettings('store_alkaram', {
        defaultTaxRateId: customTax.id,
        roundToNearestRupee: false,
        allowCashierToggleCharges: true,
        posCharges: [
          {
            id: 'chg_pos_fee_1',
            name: 'POS Service Fee',
            type: 'FIXED',
            value: 100, // PKR 1.00
            enabled: true
          }
        ],
        receiptConfig: {
          ...initialSettings.receiptConfig,
          receiptTitle: 'OFFICIAL CASH MEMO',
          taxLabel: 'GST (5%)',
          showPosChargesRow: true,
          showPaymentBreakdown: true,
          showChangeReturned: true,
          showItemSku: false
        }
      });

      assert.equal(updatedSettings.defaultTaxRateId, customTax.id);
      assert.equal(updatedSettings.defaultTaxRateBasisPoints, 500);
      assert.equal(updatedSettings.posCharges.length, 1);
      assert.equal(updatedSettings.receiptConfig.receiptTitle, 'OFFICIAL CASH MEMO');

      // Sell 1 × KURTA (Rs. 2,800) with 5% Tax (Rs. 140) + PKR 1 POS Fee (Rs. 1) = Rs. 2,941.00, paid with Rs. 5,000 cash -> Rs. 2,059.00 change!
      const uiCartWithCustomCharges = CartEngine.calculateCart(
        [
          {
            id: 'line_kurta_2',
            productId: kurta.id,
            variantId: navyVariant.id,
            name: 'KURTA (S / Navy Blue)',
            sku: navyVariant.sku,
            barcode: navyVariant.barcode,
            quantity: 1,
            unitCostCents: 180000,
            unitPriceCents: 280000,
            taxRate: {
              rateBasisPoints: updatedSettings.defaultTaxRateBasisPoints,
              taxType: updatedSettings.defaultTaxType
            }
          }
        ],
        undefined,
        undefined,
        updatedSettings.roundToNearestRupee,
        updatedSettings.posCharges
      );
      assert.equal(uiCartWithCustomCharges.totalTaxCents, 14000, '5% of Rs. 2,800 = Rs. 140.00');
      assert.equal(uiCartWithCustomCharges.totalPosChargesCents, 100, 'Custom POS Fee = PKR 1.00');
      assert.equal(uiCartWithCustomCharges.payableCents, 294100, 'UI Payable = Rs. 2,941.00');

      const taxedSaleRes = saleRepo1.createSale({
        storeId: 'store_alkaram',
        registerId: 'REG-4DFC',
        sessionId: '',
        userId: 'usr_alkaram_admin',
        items: [{ productId: kurta.id, variantId: navyVariant.id, quantity: 1, unitPriceCents: 280000 }],
        payments: [{ method: PaymentMethod.CASH, amountCents: 500000 }]
      });
      assert.equal(taxedSaleRes.sale.taxCents, 14000);
      assert.equal(taxedSaleRes.sale.posChargesCents, 100);
      assert.equal(taxedSaleRes.sale.totalCents, 294100, 'SaleRepository total matches CartEngine 100%');
      assert.equal(taxedSaleRes.changeDueCents, 205900, 'Rs. 5,000 - Rs. 2,941 = Rs. 2,059 change returned');
      assert.equal(taxedSaleRes.sale.appliedCharges?.[0]?.name, 'POS Service Fee');

      // Verify ESC/POS Thermal Receipt Formatter output honors customized template, POS fee, Cash Received & Change Returned
      const escPosBytes = ReceiptFormatter.format({
        storeName: 'ALKARAM STORE',
        invoiceNumber: taxedSaleRes.sale.invoiceNumber,
        createdAt: taxedSaleRes.sale.createdAt,
        cashierName: 'Admin',
        items: [
          {
            name: 'KURTA (S / Navy Blue)',
            sku: 'KURTA-S-NAV',
            quantity: 1,
            unitPriceCents: 280000,
            netAmountCents: 280000,
            totalCents: 294000
          }
        ],
        subtotalCents: 280000,
        discountCents: 0,
        taxCents: 14000,
        posChargesCents: 100,
        appliedCharges: taxedSaleRes.sale.appliedCharges,
        totalCents: 294100,
        paidCents: 500000,
        changeCents: 205900,
        payments: [{ method: 'CASH', amountCents: 500000 }],
        receiptConfig: updatedSettings.receiptConfig
      });
      const printedText = escPosBytes.toString('latin1');
      assert.ok(printedText.includes('OFFICIAL CASH MEMO'), 'Custom receipt title must print');
      assert.ok(printedText.includes('GST (5%):'), 'Custom tax label must print');
      assert.ok(printedText.includes('POS Service Fee:'), 'Custom POS charge must print');
      assert.ok(printedText.includes('Rs. 1.00'), 'PKR 1.00 POS charge amount must print');
      assert.ok(printedText.includes('Cash Tendered:'), 'Cash tendered line must print');
      assert.ok(printedText.includes('Rs. 5,000.00'), 'Tendered PKR 5,000.00 must print');
      assert.ok(printedText.includes('CHANGE RETURNED:'), 'Change returned label must print');
      assert.ok(printedText.includes('Rs. 2,059.00'), 'Change returned amount must print');
      assert.ok(!printedText.includes('SKU: KURTA-S-NAV'), 'Hidden SKU field must not print when showItemSku is false');

      // Verify Daily Summary Report reflects POS charges & net cash accurately
      const summary = reportRepo1.getDailySalesSummary('store_alkaram');
      assert.equal(summary.totalPosChargesCents, 100);
      assert.equal(summary.totalTaxCents, 14000);

      // Verify Sync Outbox -> Terminal 2 InboundReplayer convergence
      const outboxRows = dbMgr1.getRawDb().prepare(`SELECT * FROM sync_outbox ORDER BY rowid ASC`).all() as any[];
      const envelopes = outboxRows.map((r, i) => ({
        id: r.id,
        originTerminalId: 'dev_t1',
        originStoreId: 'store_alkaram',
        entityType: r.entity_type,
        entityId: r.entity_id,
        changeType: r.change_type,
        lamportTimestamp: i + 1,
        payload: JSON.parse(r.payload_json),
        createdAt: r.created_at
      }));
      const replayRes = replayer2.processBatch(envelopes as any);
      assert.equal(replayRes.failedCount, 0);

      const t2Settings = settingsRepo2.getSettings('store_alkaram');
      assert.equal(t2Settings.posCharges.length, 1);
      assert.equal(t2Settings.posCharges[0].value, 100);
      assert.equal(t2Settings.receiptConfig.receiptTitle, 'OFFICIAL CASH MEMO');

      const t2TaxedSale = saleRepo2.getSaleDetails(taxedSaleRes.sale.id);
      assert.ok(t2TaxedSale);
      assert.equal(t2TaxedSale.posChargesCents, 100);
      assert.equal(t2TaxedSale.changeCents, 205900);

      // Verify clearing defaultTaxRateId back to empty resets store default tax to 0%
      const clearedSettings = settingsRepo1.updateSettings('store_alkaram', { defaultTaxRateId: '' });
      assert.equal(clearedSettings.defaultTaxRateId, '');
      assert.equal(clearedSettings.defaultTaxRateBasisPoints, 0);
    } finally {
      dbMgr1.close();
      dbMgr2.close();
      try { fs.unlinkSync(dbPath1); } catch { /* ignore */ }
      try { fs.unlinkSync(dbPath2); } catch { /* ignore */ }
    }
  });

  it('verifies license-specific bill designs, business-wide persistence across branches/terminals, variable bill widths, and multi-item variant SKU rendering', () => {
    const dbPath1 = createTempDbPath('lic_bill_format_t1');
    const dbPath2 = createTempDbPath('lic_bill_format_t2');
    const dbMgr1 = new DatabaseManager(dbPath1);
    const dbMgr2 = new DatabaseManager(dbPath2);

    try {
      const now = new Date().toISOString();

      // 1. Verify each license vertical generates its own dedicated default bill template
      const btqDef = getLicenseDefaultReceiptConfig('boutique');
      const phmDef = getLicenseDefaultReceiptConfig('pharmacy');
      const rstDef = getLicenseDefaultReceiptConfig('restaurant');
      const grcDef = getLicenseDefaultReceiptConfig('grocery');
      assert.equal(btqDef.receiptTitle, 'BOUTIQUE CASH MEMO');
      assert.equal(btqDef.cashierLabel, 'Style Advisor');
      assert.equal(phmDef.receiptTitle, 'PHARMACY DISPENSING BILL');
      assert.equal(phmDef.cashierLabel, 'Pharmacist');
      assert.equal(rstDef.receiptTitle, 'GUEST CHECK');
      assert.equal(grcDef.receiptTitle, 'MART CASH RECEIPT');

      // 2. Seed a Boutique business with 2 branches under the SAME license ('lic_btq_biz') + a separate Pharmacy license ('lic_phm_biz')
      dbMgr1.getRawDb().prepare(`
        INSERT INTO stores (id, name, code, vertical, license_id, city, currency, is_headquarters, created_at, updated_at)
        VALUES
          ('store_btq_hq', 'Alkaram Flagship', 'B17', 'BOUTIQUE', 'lic_btq_biz', 'Islamabad', 'PKR', 1, ?, ?),
          ('store_btq_f7', 'Alkaram F-7 Outlet', 'F07', 'BOUTIQUE', 'lic_btq_biz', 'Islamabad', 'PKR', 0, ?, ?),
          ('store_phm_1', 'Sehat Pharmacy', 'PH1', 'PHARMACY', 'lic_phm_biz', 'Lahore', 'PKR', 1, ?, ?)
      `).run(now, now, now, now, now, now);

      for (const sid of ['store_btq_hq', 'store_btq_f7', 'store_phm_1']) {
        dbMgr1.getRawDb().prepare(`
          INSERT INTO store_settings (store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, created_at, updated_at)
          VALUES (?, 'DISABLED', ?, 'Thank you!', 1, ?, ?)
        `).run(sid, sid.toUpperCase(), now, now);
      }

      const settingsRepo1 = new SettingsRepository(dbMgr1.getRawDb());
      const prodRepo1 = new ProductRepository(dbMgr1.getRawDb());
      const saleRepo1 = new SaleRepository(dbMgr1);

      // Before customization, Boutique gets Boutique Cash Memo while Pharmacy gets Pharmacy Dispensing Bill
      assert.equal(settingsRepo1.getSettings('store_btq_hq').receiptConfig.receiptTitle, 'BOUTIQUE CASH MEMO');
      assert.equal(settingsRepo1.getSettings('store_phm_1').receiptConfig.receiptTitle, 'PHARMACY DISPENSING BILL');

      // 3. Save custom variable-size bill format (96mm custom width, custom fields, custom labels) for Boutique business
      const savedBtq = settingsRepo1.updateSettings('store_btq_hq', {
        receiptConfig: {
          ...settingsRepo1.getSettings('store_btq_hq').receiptConfig,
          paperSize: 'CUSTOM',
          customPaperWidthMm: 96,
          fontSizePx: 13,
          fontFamily: 'SERIF',
          receiptTitle: 'ALKARAM COUTURE MEMO',
          invoiceLabel: 'Couture Slip #',
          totalLabel: 'TOTAL PAYABLE',
          boutiqueExchangePolicyText: '10-day exchange with intact barcode tag only.',
          customFields: [
            { id: 'cf_1', label: 'Instagram', value: '@alkaram.b17', position: 'FOOTER', enabled: true },
            { id: 'cf_2', label: 'WhatsApp', value: '0300-9998877', position: 'HEADER', enabled: true }
          ]
        }
      });

      assert.equal(savedBtq.receiptConfig.isCustomizedByBusiness, true);
      assert.equal(resolveReceiptPaperWidthMm(savedBtq.receiptConfig), 96);

      // Branch 2 under the same Boutique license MUST receive this business format, while separate Pharmacy license remains untouched!
      const branch2Settings = settingsRepo1.getSettings('store_btq_f7');
      assert.equal(branch2Settings.receiptConfig.receiptTitle, 'ALKARAM COUTURE MEMO');
      assert.equal(branch2Settings.receiptConfig.customPaperWidthMm, 96);
      assert.equal(branch2Settings.receiptConfig.customFields.length, 2);
      assert.equal(settingsRepo1.getSettings('store_phm_1').receiptConfig.receiptTitle, 'PHARMACY DISPENSING BILL');

      // 4. Multi-Item Boutique Sale -> verifies each variant item preserves its distinct variant SKU, Size, Colour & Fabric + clean Easypaisa QR label
      const kurta = prodRepo1.createProduct({
        storeId: 'store_btq_hq',
        sku: 'KURTA',
        barcode: '8964000010001',
        name: 'KURTA',
        unit: 'PIECE' as any,
        costPriceCents: 180000,
        sellingPriceCents: 280000,
        fabric: '100% Egyptian Cotton',
        hasVariants: true,
        variants: [
          { sku: 'KURTA-XL-NAV', barcode: '8964000010101', variantName: 'XL / Navy Blue', size: 'XL', color: 'Navy Blue', costPriceCents: 180000, sellingPriceCents: 280000, currentStock: 10 },
          { sku: 'KURTA-S-BLK', barcode: '8964000010102', variantName: 'S / Jet Black', size: 'S', color: 'Jet Black', costPriceCents: 180000, sellingPriceCents: 280000, currentStock: 10 },
          { sku: 'KURTA-L-MAR', barcode: '8964000010103', variantName: 'L / Maroon', size: 'L', color: 'Maroon', costPriceCents: 180000, sellingPriceCents: 280000, currentStock: 10 }
        ]
      });

      const multiSale = saleRepo1.createSale({
        storeId: 'store_btq_hq',
        registerId: 'REG-4DFC',
        sessionId: '',
        userId: 'usr_btq_admin',
        items: [
          { productId: kurta.id, variantId: kurta.variants![0].id, quantity: 3, unitPriceCents: 280000 },
          { productId: kurta.id, variantId: kurta.variants![1].id, quantity: 1, unitPriceCents: 280000 },
          { productId: kurta.id, variantId: kurta.variants![2].id, quantity: 1, unitPriceCents: 280000 }
        ],
        payments: [{ method: PaymentMethod.EASYPAISA_QR, amountCents: 1400000 }]
      });

      const details = saleRepo1.getSaleDetails(multiSale.sale.id);
      assert.equal(details.items.length, 3);
      assert.equal(details.items[0].sku, 'KURTA-XL-NAV');
      assert.equal(details.items[0].size, 'XL');
      assert.equal(details.items[0].color, 'Navy Blue');
      assert.equal(details.items[0].fabric, '100% Egyptian Cotton');
      assert.equal(details.items[1].sku, 'KURTA-S-BLK');
      assert.equal(details.items[2].sku, 'KURTA-L-MAR');

      const formatted = ReceiptFormatter.format({
        storeName: 'ALKARAM STORE',
        invoiceNumber: details.invoiceNumber,
        createdAt: details.createdAt,
        cashierName: 'Alkaram',
        items: details.items,
        subtotalCents: details.subtotalCents,
        discountCents: details.discountCents,
        taxCents: details.taxCents,
        totalCents: details.totalCents,
        paidCents: details.paidCents,
        changeCents: details.changeCents,
        payments: details.payments,
        receiptConfig: savedBtq.receiptConfig
      }).toString('latin1');

      assert.ok(formatted.includes('ALKARAM COUTURE MEMO'));
      assert.ok(formatted.includes('Couture Slip #:'));
      assert.ok(formatted.includes('SKU: KURTA-XL-NAV'));
      assert.ok(formatted.includes('SKU: KURTA-S-BLK'));
      assert.ok(formatted.includes('SKU: KURTA-L-MAR'));
      assert.ok(formatted.includes('Fabric: 100% Egyptian Cotton'));
      assert.ok(formatted.includes('Easypaisa QR:'), 'Payment enum must format cleanly as Easypaisa QR:');
      assert.ok(formatted.includes('Instagram: @alkaram.b17'));
      assert.ok(formatted.includes('WhatsApp: 0300-9998877'));
      assert.ok(formatted.includes('10-day exchange with intact barcode tag only.'));

      // 5. Verify state backfill replicates saved business receiptConfig to newly joining Terminal 2
      dbMgr1.getRawDb().prepare('DELETE FROM sync_outbox').run();
      enqueueLocalStateBackfill(dbMgr1.getRawDb(), 'lic_btq_biz', 'store_btq_hq');
      const backfillRows = dbMgr1.getRawDb().prepare('SELECT * FROM sync_outbox ORDER BY rowid ASC').all() as any[];
      const replayer2 = new InboundReplayer(dbMgr2.getRawDb());
      const bfRes = replayer2.processBatch(
        backfillRows.map((r, i) => ({
          id: r.id,
          originTerminalId: 'dev_t1',
          originStoreId: 'store_btq_hq',
          entityType: r.entity_type,
          entityId: r.entity_id,
          changeType: r.change_type,
          lamportTimestamp: i + 1,
          payload: JSON.parse(r.payload_json),
          createdAt: r.created_at
        })) as any
      );
      assert.equal(bfRes.failedCount, 0);

      const settingsRepo2 = new SettingsRepository(dbMgr2.getRawDb());
      const t2Btq = settingsRepo2.getSettings('store_btq_hq');
      assert.equal(t2Btq.receiptConfig.receiptTitle, 'ALKARAM COUTURE MEMO');
      assert.equal(t2Btq.receiptConfig.customPaperWidthMm, 96);
      assert.equal(t2Btq.receiptConfig.isCustomizedByBusiness, true);
    } finally {
      dbMgr1.close();
      dbMgr2.close();
      try { fs.unlinkSync(dbPath1); } catch { /* ignore */ }
      try { fs.unlinkSync(dbPath2); } catch { /* ignore */ }
    }
  });
});
