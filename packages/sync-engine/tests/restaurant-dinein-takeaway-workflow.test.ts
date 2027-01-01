import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseManager } from '../../database/src/connection.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { InventoryRepository } from '../../database/src/repositories/inventory.repository.ts';
import { SaleRepository } from '../../database/src/repositories/sale.repository.ts';
import { OperationsRepository } from '../../database/src/repositories/operations.repository.ts';
import { PaymentMethod, UnitOfMeasure } from '../../shared-types/src/index.ts';
import { InboundReplayer } from '../src/inbound-replayer.ts';
import {
  EntitlementService,
  resolveBusinessTypeFromFeatures
} from '../../../apps/desktop-pos/renderer/src/services/entitlement.ts';
import {
  InMemoryAuthorityRepository,
  LicenseAuthorityService
} from '../../licensing-core/src/index.ts';

function createTempDbPath(prefix: string): string {
  return path.join(
    os.tmpdir(),
    `billmate_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.db`
  );
}

function replicatePendingOutbox(
  sourceRawDb: any,
  replayer: InboundReplayer,
  licenseId: string,
  storeId: string,
  originTerminalId: string
): number {
  const rows = sourceRawDb
    .prepare(`SELECT * FROM sync_outbox WHERE status = 'PENDING' ORDER BY created_at ASC`)
    .all() as any[];

  const envelopes = rows.map((row, idx) => ({
    id: row.id || row.event_id,
    originStoreId: storeId,
    originTerminalId,
    licenseId,
    entityType: row.entity_type,
    entityId: row.entity_id,
    changeType: row.change_type || row.operation || 'UPSERT',
    payload: JSON.parse(row.payload_json),
    lamportTimestamp: Date.now() + idx,
    nonce: `nonce_${row.id || idx}`,
    createdAt: row.created_at
  }));
  const res = replayer.processBatch(envelopes as any);
  if (!res.success) {
    throw new Error(`Replication batch failed: ${(res.errors || []).join('; ')}`);
  }
  for (const row of rows) {
    sourceRawDb.prepare(`UPDATE sync_outbox SET status = 'SENT' WHERE id = ?`).run(row.id);
  }
  return rows.length;
}

describe('Restaurant Dine-In & Takeaway End-to-End Lifecycle', () => {
  it('routes Restaurant roles properly: Cashier -> REGISTER, Waiter -> WAITER_FLOOR, Chef/Kitchen -> KITCHEN_DISPLAY', () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const cust = service.createCustomer({
      name: 'Salt & Spice Hospitality',
      email: 'ops@saltspice.pk',
      phone: '0300-1112233',
      city: 'Lahore'
    });
    const biz = service.createBusiness({
      customerId: cust.id,
      name: 'Salt & Spice Gulberg',
      vertical: 'restaurant'
    });
    const issued = service.createLicense({
      customerId: cust.id,
      businessId: biz.id,
      plan: 'enterprise',
      expiresAt: '2029-12-31T23:59:59.000Z',
      maxDevices: 5,
      maxBranches: 1,
      maxUsers: 15,
      businessType: 'restaurant'
    });
    const act = service.activateDevice({
      licenseKey: issued.license.licenseKey,
      deviceId: 'dev_rest_01',
      deviceName: 'Main Counter',
      platform: 'win32',
      appVersion: '1.0.3'
    });
    const payload = act.licenseArtifact.payload;

    assert.equal(resolveBusinessTypeFromFeatures(payload.features), 'restaurant');
    assert.equal(
      EntitlementService.resolvePostLoginDestination(payload, { role: 'CASHIER', permissions: ['pos:checkout'] }).route,
      'ACTIVE_POS'
    );
    assert.equal(
      EntitlementService.resolvePostLoginDestination(payload, { role: 'WAITER', permissions: ['restaurant:floor_tables'] }).route,
      'WAITER_FLOOR'
    );
    assert.equal(
      EntitlementService.resolvePostLoginDestination(payload, { role: 'CHEF', permissions: ['restaurant:kds_view'] }).route,
      'KITCHEN_DISPLAY'
    );
  });

  it('executes Takeaway direct via Cashier ID and full Dine-In Table -> Waiter KOT -> Chef Cooked -> Specific Waiter Alert -> Food Served -> Generate Bill -> Cashier Paid -> Sales History with Table # across multi-terminal sync', () => {
    const db1Path = createTempDbPath('rest_t1');
    const db2Path = createTempDbPath('rest_t2');
    const db1 = new DatabaseManager(db1Path);
    const db2 = new DatabaseManager(db2Path);

    try {
      const licenseId = 'lic_rest_e2e_01';
      const storeId = 'store_rest_01';
      const now = new Date().toISOString();

      for (const raw of [db1.getRawDb(), db2.getRawDb()]) {
        raw.prepare(`
          INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, is_headquarters, created_at, updated_at)
          VALUES (?, 'Karahi Palace', 'STR-KP1', 'RESTAURANT', ?, ?, 'Lahore', 1, ?, ?)
        `).run(storeId, licenseId, storeId, now, now);

        raw.prepare(`
          INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
          VALUES
            ('usr_cashier_1', ?, ?, ?, 'hamza', 'Hamza Cashier', 'hash', 'salt', 'CASHIER', 1, ?, ?),
            ('usr_waiter_a', ?, ?, ?, 'bilal', 'Bilal Waiter', 'hash', 'salt', 'WAITER', 1, ?, ?),
            ('usr_waiter_b', ?, ?, ?, 'usman', 'Usman Waiter', 'hash', 'salt', 'WAITER', 1, ?, ?),
            ('usr_chef_1', ?, ?, ?, 'chef', 'Ustad Chef', 'hash', 'salt', 'CHEF', 1, ?, ?)
        `).run(
          storeId, licenseId, storeId, now, now,
          storeId, licenseId, storeId, now, now,
          storeId, licenseId, storeId, now, now,
          storeId, licenseId, storeId, now, now
        );
      }

      const prodRepo1 = new ProductRepository(db1.getRawDb());
      const invRepo1 = new InventoryRepository(db1.getRawDb());
      const saleRepo1 = new SaleRepository(db1);
      const opsRepo1 = new OperationsRepository(db1.getRawDb(), invRepo1, saleRepo1);

      const invRepo2 = new InventoryRepository(db2.getRawDb());
      const saleRepo2 = new SaleRepository(db2);
      const opsRepo2 = new OperationsRepository(db2.getRawDb(), invRepo2, saleRepo2);
      const replayer1To2 = new InboundReplayer(db2.getRawDb());
      const replayer2To1 = new InboundReplayer(db1.getRawDb());

      const karahi = prodRepo1.createProduct({
        storeId,
        sku: 'REST-KARAHI-1',
        barcode: '8964000111222',
        name: 'Mutton Karahi Full',
        unit: UnitOfMeasure.PIECE,
        costPriceCents: 180000,
        sellingPriceCents: 320000,
        initialStock: 30
      });
      const naan = prodRepo1.createProduct({
        storeId,
        sku: 'REST-NAAN-1',
        barcode: '8964000111223',
        name: 'Garlic Roghni Naan',
        unit: UnitOfMeasure.PIECE,
        costPriceCents: 3500,
        sellingPriceCents: 10000,
        initialStock: 200
      });

      const mainFloor = opsRepo1.createFloor('Main Dining Hall', storeId);
      const table01 = opsRepo1.createTable({ floorId: mainFloor.id, tableNumber: 'Table 01', seats: 4, storeId });
      const table04 = opsRepo1.createTable({ floorId: mainFloor.id, tableNumber: 'Table 04', seats: 6, storeId });

      // Sync catalog + floor + tables from Terminal 1 (Cashier/Admin) to Terminal 2 (Waiter/Chef)
      replicatePendingOutbox(db1.getRawDb(), replayer1To2, licenseId, storeId, 'TERM-CASHIER');

      // -------------------------------------------------------------------------
      // PART A: Direct Takeaway Sale via Cashier ID (No Table Required)
      // -------------------------------------------------------------------------
      const takeawayRes = saleRepo1.createSale({
        storeId,
        registerId: 'REG-CASHIER-01',
        userId: 'usr_cashier_1',
        orderMode: 'TAKEAWAY',
        notes: 'Direct Takeaway (Cashier: Hamza Cashier)',
        items: [{ productId: karahi.id, quantity: 1, unitPriceCents: 320000 }],
        payments: [{ method: PaymentMethod.CASH, amountCents: 350000 }]
      });

      assert.equal(takeawayRes.sale.orderMode, 'TAKEAWAY');
      assert.equal(takeawayRes.sale.tableNumber, undefined);
      assert.equal(takeawayRes.changeDueCents, 30000);

      const takeawayHistory = saleRepo1.searchSalesHistory({ storeId, query: 'TAKEAWAY' });
      assert.equal(takeawayHistory.length, 1);
      assert.equal(takeawayHistory[0].orderMode, 'TAKEAWAY');
      assert.equal((takeawayHistory[0] as any).userName, 'Hamza Cashier');
      assert.equal(takeawayHistory[0].tableNumber, undefined);

      // -------------------------------------------------------------------------
      // PART B: Dine-In Full Lifecycle
      // 1. Waiter A clicks Table 04 -> adds food -> sends KOT to Kitchen (Chef)
      //    Waiter B clicks Table 01 -> adds food -> sends KOT to Kitchen (Chef)
      // -------------------------------------------------------------------------
      const kotWaiterA = opsRepo2.openTableOrder({
        storeId,
        tableId: table04.id,
        waiterId: 'usr_waiter_a',
        waiterName: 'Bilal Waiter',
        guestCount: 5,
        notes: 'Less oil',
        items: [
          { productId: karahi.id, name: karahi.name, quantity: 1, unitPriceCents: 320000, notes: 'Medium spicy' },
          { productId: naan.id, name: naan.name, quantity: 4, unitPriceCents: 10000 }
        ]
      });

      const kotWaiterB = opsRepo2.openTableOrder({
        storeId,
        tableId: table01.id,
        waiterId: 'usr_waiter_b',
        waiterName: 'Usman Waiter',
        guestCount: 2,
        items: [{ productId: naan.id, name: naan.name, quantity: 2, unitPriceCents: 10000 }]
      });

      assert.equal(kotWaiterA.status, 'SENT_TO_KITCHEN');
      assert.equal(kotWaiterA.tableName, 'Table 04');
      assert.equal(kotWaiterA.waiterId, 'usr_waiter_a');
      assert.equal(kotWaiterA.subtotalCents, 360000);

      // Sync KOTs from Waiter station (T2) to Cashier/Chef station (T1)
      replicatePendingOutbox(db2.getRawDb(), replayer2To1, licenseId, storeId, 'TERM-WAITER');

      const chefQueue = opsRepo1.getActiveKOTs(storeId);
      assert.equal(chefQueue.length, 2);

      // -------------------------------------------------------------------------
      // 2. Chef starts cooking Table 04, then marks it Cooked (READY_FOR_PICKUP)
      //    Verify targeted waiter attribution strictly targets Waiter A (Bilal)!
      // -------------------------------------------------------------------------
      opsRepo1.updateKOTStatus(kotWaiterA.id, 'PREPARING');
      const cookedOrder = opsRepo1.updateKOTStatus(kotWaiterA.id, 'READY_FOR_PICKUP');
      assert.equal(cookedOrder?.status, 'READY_FOR_PICKUP');
      assert.equal(cookedOrder?.waiterId, 'usr_waiter_a');

      replicatePendingOutbox(db1.getRawDb(), replayer1To2, licenseId, storeId, 'TERM-KDS');

      const activeOnWaiterTerminal = opsRepo2.getActiveKOTs(storeId);
      const readyForWaiterA = activeOnWaiterTerminal.filter(
        (k) => k.status === 'READY_FOR_PICKUP' && k.waiterId === 'usr_waiter_a'
      );
      const readyForWaiterB = activeOnWaiterTerminal.filter(
        (k) => k.status === 'READY_FOR_PICKUP' && k.waiterId === 'usr_waiter_b'
      );

      assert.equal(readyForWaiterA.length, 1, 'Requesting Waiter A must receive Ready notification for Table 04');
      assert.equal(readyForWaiterA[0].tableName, 'Table 04');
      assert.equal(readyForWaiterB.length, 0, 'Waiter B must NOT be alerted for Waiter A table');

      // Floor table metadata immediately exposes READY_FOR_PICKUP + waiter ID
      const floorTablesOnT2 = opsRepo2.getTables(undefined, storeId);
      const t04OnFloor = floorTablesOnT2.find((t) => t.id === table04.id);
      assert.equal(t04OnFloor?.status, 'OCCUPIED');
      assert.equal(t04OnFloor?.activeKotStatus, 'READY_FOR_PICKUP');
      assert.equal(t04OnFloor?.activeWaiterId, 'usr_waiter_a');

      // -------------------------------------------------------------------------
      // 3. Waiter A serves the food and marks KOT as SERVED
      //    Verify ticket leaves Chef's active KDS queue while remaining active on Table 04
      // -------------------------------------------------------------------------
      const servedOrder = opsRepo2.updateKOTStatus(kotWaiterA.id, 'SERVED');
      assert.equal(servedOrder?.status, 'SERVED');

      replicatePendingOutbox(db2.getRawDb(), replayer2To1, licenseId, storeId, 'TERM-WAITER');

      const chefQueueAfterServed = opsRepo1.getActiveKOTs(storeId);
      assert.equal(
        chefQueueAfterServed.some((k) => k.id === kotWaiterA.id),
        false,
        'Served KOT must be cleared from Chef KDS active queue'
      );
      assert.equal(chefQueueAfterServed.length, 1, 'Table 01 unserved KOT remains in Chef KDS queue');

      // Running add-on check: Table 04 orders 2 extra naans while dining -> re-enters Chef KDS with newlyAddedQty = 2!
      const addonOrder = opsRepo2.openTableOrder({
        storeId,
        tableId: table04.id,
        waiterId: 'usr_waiter_a',
        waiterName: 'Bilal Waiter',
        guestCount: 5,
        items: [
          { productId: karahi.id, name: karahi.name, quantity: 1, unitPriceCents: 320000 },
          { productId: naan.id, name: naan.name, quantity: 6, unitPriceCents: 10000 }
        ]
      });
      const naanLine = addonOrder.items.find((i: any) => i.productId === naan.id);
      assert.equal(naanLine.newlyAddedQty, 2);
      opsRepo2.updateKOTStatus(kotWaiterA.id, 'READY_FOR_PICKUP');
      opsRepo2.updateKOTStatus(kotWaiterA.id, 'SERVED');

      // -------------------------------------------------------------------------
      // 4. Waiter A clicks Generate Table Bill (BILL_REQUESTED -> Table BILLING)
      // -------------------------------------------------------------------------
      const billReqOrder = opsRepo2.updateKOTStatus(kotWaiterA.id, 'BILL_REQUESTED');
      assert.equal(billReqOrder?.status, 'BILL_REQUESTED');

      replicatePendingOutbox(db2.getRawDb(), replayer2To1, licenseId, storeId, 'TERM-WAITER');

      const cashierTables = opsRepo1.getTables(undefined, storeId);
      const t04Billing = cashierTables.find((t) => t.id === table04.id);
      assert.equal(t04Billing?.status, 'BILLING', 'Cashier terminal sees Table 04 in BILLING queue');
      assert.equal(t04Billing?.currentSubtotalCents, 380000);

      // -------------------------------------------------------------------------
      // 5. Bill gets paid at Cashier Register & Table freed
      //    Verify Cashier Sales History shows DINE_IN, Table 04, Waiter Bilal, and Cashier Hamza
      // -------------------------------------------------------------------------
      const tableOrderAtCashier = opsRepo1.getTableOrder(table04.id);
      assert.ok(tableOrderAtCashier);

      const dineInSaleRes = saleRepo1.createSale({
        storeId,
        registerId: 'REG-CASHIER-01',
        userId: 'usr_cashier_1',
        orderMode: 'DINE_IN',
        tableId: table04.id,
        tableNumber: 'Table 04',
        waiterId: tableOrderAtCashier.waiterId,
        waiterName: tableOrderAtCashier.waiterName,
        kotOrderId: tableOrderAtCashier.id,
        notes: `Dine-In Settlement (Table 04 • KOT ${tableOrderAtCashier.kotNumber} • Waiter: ${tableOrderAtCashier.waiterName})`,
        items: tableOrderAtCashier.items.map((it: any) => ({
          productId: it.productId,
          quantity: it.quantity,
          unitPriceCents: it.unitPriceCents
        })),
        payments: [{ method: PaymentMethod.CASH, amountCents: 400000 }]
      });
      opsRepo1.updateTableStatus(table04.id, 'AVAILABLE');

      assert.equal(dineInSaleRes.sale.orderMode, 'DINE_IN');
      assert.equal(dineInSaleRes.sale.tableNumber, 'Table 04');
      assert.equal(dineInSaleRes.sale.waiterName, 'Bilal Waiter');
      assert.equal(dineInSaleRes.changeDueCents, 20000);

      const freedTable = opsRepo1.getTables(undefined, storeId).find((t) => t.id === table04.id);
      assert.equal(freedTable?.status, 'AVAILABLE');
      assert.equal(Boolean(freedTable?.activeOrderId), false);

      // Search Sales History by Table Number ("Table 04") on Cashier Terminal 1
      const byTableSearchT1 = saleRepo1.searchSalesHistory({ storeId, query: 'Table 04' });
      assert.equal(byTableSearchT1.length, 1);
      assert.equal(byTableSearchT1[0].invoiceNumber, dineInSaleRes.sale.invoiceNumber);
      assert.equal(byTableSearchT1[0].orderMode, 'DINE_IN');
      assert.equal(byTableSearchT1[0].tableNumber, 'Table 04');
      assert.equal(byTableSearchT1[0].waiterName, 'Bilal Waiter');
      assert.equal((byTableSearchT1[0] as any).userName, 'Hamza Cashier');

      // Replicate settlement to Terminal 2 and verify identical Table # & Waiter attribution on peer terminal!
      replicatePendingOutbox(db1.getRawDb(), replayer1To2, licenseId, storeId, 'TERM-CASHIER');

      const byTableSearchT2 = saleRepo2.searchSalesHistory({ storeId, query: 'Table 04' });
      assert.equal(byTableSearchT2.length, 1);
      assert.equal(byTableSearchT2[0].orderMode, 'DINE_IN');
      assert.equal(byTableSearchT2[0].tableNumber, 'Table 04');
      assert.equal(byTableSearchT2[0].waiterName, 'Bilal Waiter');

      const fullDetailsT2 = saleRepo2.getSaleDetails(dineInSaleRes.sale.id);
      assert.equal(fullDetailsT2?.tableNumber, 'Table 04');
      assert.equal(fullDetailsT2?.waiterName, 'Bilal Waiter');
    } finally {
      db1.close();
      db2.close();
      for (const p of [db1Path, db2Path]) {
        try {
          if (fs.existsSync(p)) fs.unlinkSync(p);
          if (fs.existsSync(`${p}-wal`)) fs.unlinkSync(`${p}-wal`);
          if (fs.existsSync(`${p}-shm`)) fs.unlinkSync(`${p}-shm`);
        } catch {
          /* ignore */
        }
      }
    }
  });
});
