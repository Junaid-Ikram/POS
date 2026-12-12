import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { DatabaseManager } from '../../database/src/connection.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { SaleRepository } from '../../database/src/repositories/sale.repository.ts';
import { SettingsRepository } from '../../database/src/repositories/settings.repository.ts';
import { CustomerRepository } from '../../database/src/repositories/customer.repository.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';
import { LicenseAuthorityService } from '../../licensing-core/src/server/license-service.ts';
import { InMemoryAuthorityRepository } from '../../licensing-core/src/database/in-memory-repository.ts';
import { LicenseAuthorityServer } from '../../../apps/license-authority/server/src/server.ts';
import {
  SyncWorker,
  LanSyncDaemon,
  LamportClock,
  enqueueLocalStateBackfill
} from '../src/index.ts';

function hashPin(pin: string, salt: string): string {
  return crypto.pbkdf2Sync(pin, salt, 10000, 32, 'sha256').toString('hex');
}

describe('Multi-Terminal Same-License Full Sync & Zero-Repeat Onboarding (E2E)', () => {
  const serversToClose: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (serversToClose.length > 0) {
      const fn = serversToClose.pop();
      if (fn) await fn();
    }
  });

  it('Device 2 joining same license via Central Server skips onboarding and syncs users/PINs, products, settings & sales across any network', async () => {
    // 1. Start Central License & Sync Server (simulating separate 24/7 server on another network)
    const authService = new LicenseAuthorityService('bmt_key_2026_01', new InMemoryAuthorityRepository());
    const authorityServer = new LicenseAuthorityServer(authService, 0, 'test_admin_token', ':memory:');
    const port = await authorityServer.listen('127.0.0.1');
    const centralUrl = `http://127.0.0.1:${port}`;
    serversToClose.push(() => authorityServer.close());

    // 2. Issue Commercial License (maxDevices: 2)
    const customer = authService.createCustomer({
      name: 'Junaid Ikram',
      email: 'junaid@example.com',
      phone: '03001234567',
      city: 'Lahore'
    });
    const business = authService.createBusiness({
      customerId: customer.id,
      name: 'Ikram Mart',
      vertical: 'grocery'
    });
    const { license } = authService.createLicense({
      customerId: customer.id,
      businessId: business.id,
      businessType: 'grocery',
      plan: 'professional',
      maxDevices: 2,
      maxBranches: 1,
      maxUsers: 5,
      expiresAt: new Date(Date.now() + 365 * 86400000).toISOString()
    });

    // 3. Device 1 activates license, completes onboarding, creates Admin + Cashier, Products, Settings & Sale
    const act1Res = await fetch(`${centralUrl}/api/v1/licensing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey: license.licenseKey,
        deviceId: 'dev_laptop_01',
        deviceName: 'Main Laptop Till 1',
        platform: 'win32',
        appVersion: '1.0.0'
      })
    });
    const act1Json = await act1Res.json();
    assert.equal(act1Json.success, true);

    const db1 = new DatabaseManager(':memory:');
    const raw1 = db1.getRawDb();
    const now = new Date().toISOString();
    const storeId = business.id;
    const licenseId = license.id;

    // Simulate Device 1 Onboarding (Store + Settings + Admin [PIN 1234] + Cashier [PIN 5678])
    raw1.prepare(`
      INSERT INTO stores (id, name, code, vertical, license_id, business_id, phone, address, city, currency, is_headquarters, created_at, updated_at)
      VALUES (?, ?, 'IKRM', 'GROCERY', ?, ?, '03001234567', 'Main Market', 'Lahore', 'PKR', 1, ?, ?)
    `).run(storeId, 'Ikram Mart', licenseId, business.id, now, now);

    raw1.prepare(`
      INSERT INTO store_settings (store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, created_at, updated_at)
      VALUES (?, 'DISABLED', 'Ikram Mart Official', 'Shukriya!', 1, ?, ?)
    `).run(storeId, now, now);

    const adminSalt = crypto.randomBytes(16).toString('hex');
    const adminHash = hashPin('1234', adminSalt);
    raw1.prepare(`
      INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
      VALUES ('usr_admin_1', ?, ?, ?, 'admin', 'Junaid Admin', ?, ?, 'ADMIN', 1, '["*"]', ?, ?)
    `).run(storeId, licenseId, business.id, adminHash, adminSalt, now, now);

    const cashierSalt = crypto.randomBytes(16).toString('hex');
    const cashierHash = hashPin('5678', cashierSalt);
    raw1.prepare(`
      INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
      VALUES ('usr_cashier_1', ?, ?, ?, 'cashier1', 'Ali Cashier', ?, ?, 'CASHIER', 1, '["pos:checkout"]', ?, ?)
    `).run(storeId, licenseId, business.id, cashierHash, cashierSalt, now, now);

    // Seed onboarding state to outbox (same as main.ts pos:onboarding:complete)
    enqueueLocalStateBackfill(raw1, licenseId, storeId);

    // Device 1 creates a product, updates settings, creates a customer, and processes a sale
    const prodRepo1 = new ProductRepository(raw1);
    const createdProd = prodRepo1.createProduct({
      storeId,
      name: 'Mechanical Keyboard',
      sku: 'SKU-KB-01',
      barcode: '896400009999',
      unit: 'PIECE' as any,
      costPriceCents: 10000,
      sellingPriceCents: 15000,
      initialStock: 24
    });

    const settingsRepo1 = new SettingsRepository(raw1);
    settingsRepo1.updateSettings(storeId, { receiptFooter: 'Thank you from Ikram Mart!' });

    const custRepo1 = new CustomerRepository(raw1);
    const createdCust = custRepo1.createCustomer({
      storeId,
      name: 'Bilal Ahmed',
      phone: '03219876543',
      creditLimitCents: 50000
    });

    // Open session & record sale of 4 keyboards on Device 1 (stock: 24 -> 20)
    raw1.prepare(`
      INSERT INTO cash_sessions (id, store_id, register_id, user_id, opened_at, status, opening_float_cents, created_at, updated_at)
      VALUES ('sess_1', ?, 'REG-01', 'usr_cashier_1', ?, 'OPEN', 0, ?, ?)
    `).run(storeId, now, now, now);

    const saleRepo1 = new SaleRepository(db1);
    saleRepo1.createSale({
      storeId,
      registerId: 'REG-01',
      sessionId: 'sess_1',
      userId: 'usr_cashier_1',
      customerId: createdCust.id,
      items: [{ productId: createdProd.id, quantity: 4 }],
      payments: [{ method: PaymentMethod.CASH, amountCents: 60000 }]
    });

    // Device 1 SyncWorker pushes everything to the Central Server (NO LAN peers configured!)
    const worker1 = new SyncWorker(raw1, {
      terminalId: 'dev_laptop_01',
      storeId,
      licenseId,
      cloudSyncUrl: centralUrl,
      clock: new LamportClock()
    });
    await worker1.syncOnce();

    // 4. Device 2 (completely separate machine & database, no LAN connection needed!) activates SAME license
    const act2Res = await fetch(`${centralUrl}/api/v1/licensing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey: license.licenseKey,
        deviceId: 'dev_pc_02',
        deviceName: 'Counter Till 2',
        platform: 'win32',
        appVersion: '1.0.0'
      })
    });
    const act2Json = await act2Res.json();
    assert.equal(act2Json.success, true);

    const db2 = new DatabaseManager(':memory:');
    const raw2 = db2.getRawDb();
    const worker2 = new SyncWorker(raw2, {
      terminalId: 'dev_pc_02',
      storeId: act2Json.data.licenseArtifact.payload.business_id,
      licenseId: act2Json.data.licenseArtifact.payload.license_id,
      cloudSyncUrl: centralUrl,
      clock: new LamportClock()
    });

    // Post-activation bootstrap pull on Device 2
    const pulledCount = await worker2.bootstrapPullNow(false);
    assert.ok(pulledCount >= 5, `Expected Device 2 to pull initial business records, got ${pulledCount}`);

    // Verify REQUIREMENT: No Repeat Onboarding!
    const d2StoreCount = (raw2.prepare('SELECT COUNT(*) as cnt FROM stores WHERE license_id = ?').get(licenseId) as any).cnt;
    const d2UserCount = (raw2.prepare('SELECT COUNT(*) as cnt FROM users WHERE license_id = ? AND is_active = 1').get(licenseId) as any).cnt;
    const isConfiguredOnDevice2 = d2StoreCount > 0 && d2UserCount > 0;
    assert.equal(isConfiguredOnDevice2, true, 'Device 2 MUST detect existing onboarding and skip StoreOnboardingWizard');
    assert.equal(d2UserCount, 2, 'Both Admin and Cashier accounts from Device 1 must exist on Device 2');

    // Verify REQUIREMENT: Existing Admin (1234) and Cashier (5678) PIN credentials work on Device 2!
    const d2Admin = raw2.prepare('SELECT * FROM users WHERE license_id = ? AND username = ?').get(licenseId, 'admin') as any;
    assert.ok(d2Admin);
    assert.equal(hashPin('1234', d2Admin.salt), d2Admin.pin_hash, 'Admin PIN 1234 must authenticate on Device 2');

    const d2Cashier = raw2.prepare('SELECT * FROM users WHERE license_id = ? AND username = ?').get(licenseId, 'cashier1') as any;
    assert.ok(d2Cashier);
    assert.equal(hashPin('5678', d2Cashier.salt), d2Cashier.pin_hash, 'Cashier PIN 5678 must authenticate on Device 2');

    // Verify REQUIREMENT: Products, Stock Levels (24 - 4 = 20), Settings, Customers & Sales synced to Device 2!
    const prodRepo2 = new ProductRepository(raw2);
    const d2Keyboard = prodRepo2.findByBarcode('896400009999');
    assert.ok(d2Keyboard, 'Product added on Device 1 must be present in Device 2 POS catalog');
    assert.equal(d2Keyboard.name, 'Mechanical Keyboard');
    assert.equal(d2Keyboard.currentStock, 20, 'Stock on Device 2 must reflect Device 1 sale (24 - 4 = 20)');

    const settingsRepo2 = new SettingsRepository(raw2);
    const d2Settings = settingsRepo2.getSettings(storeId);
    assert.equal(d2Settings.name, 'Ikram Mart');
    assert.equal(d2Settings.receiptFooter, 'Thank you from Ikram Mart!');

    const d2SalesCount = (raw2.prepare('SELECT COUNT(*) as cnt FROM sales WHERE store_id = ?').get(storeId) as any).cnt;
    assert.equal(d2SalesCount, 1, 'Device 1 sale must appear on Device 2');

    // 5. Verify Bi-Directional Sync: Device 2 rings up a sale of 3 keyboards (20 -> 17) -> syncs back to Device 1!
    const saleRepo2 = new SaleRepository(db2);
    raw2.prepare(`
      INSERT OR IGNORE INTO cash_sessions (id, store_id, register_id, user_id, opened_at, status, opening_float_cents, created_at, updated_at)
      VALUES ('sess_2', ?, 'REG-02', 'usr_cashier_1', ?, 'OPEN', 0, ?, ?)
    `).run(storeId, now, now, now);

    saleRepo2.createSale({
      storeId,
      registerId: 'REG-02',
      sessionId: 'sess_2',
      userId: 'usr_cashier_1',
      items: [{ productId: createdProd.id, quantity: 3 }],
      payments: [{ method: PaymentMethod.CASH, amountCents: 45000 }]
    });

    await worker2.syncOnce();
    await worker1.syncOnce();

    const d1KeyboardAfter = prodRepo1.findByBarcode('896400009999');
    assert.equal(d1KeyboardAfter?.currentStock, 17, 'Device 1 stock must update to 17 after Device 2 sale');

    // 6. Verify Strict License Isolation: Another license cannot pull Ikram Mart's sync stream
    const otherCust = authService.createCustomer({ name: 'Other', email: 'o@e.com', phone: '03110000000', city: 'Karachi' });
    const otherBiz = authService.createBusiness({ customerId: otherCust.id, name: 'Other Shop', vertical: 'pharmacy' });
    const { license: otherLic } = authService.createLicense({
      customerId: otherCust.id,
      businessId: otherBiz.id,
      businessType: 'pharmacy',
      plan: 'starter',
      maxDevices: 1,
      maxBranches: 1,
      maxUsers: 2,
      expiresAt: new Date(Date.now() + 365 * 86400000).toISOString()
    });
    await fetch(`${centralUrl}/api/v1/licensing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey: otherLic.licenseKey,
        deviceId: 'dev_rogue_99',
        deviceName: 'Other Till',
        platform: 'win32',
        appVersion: '1.0.0'
      })
    });

    // Attempting to pull license 1's stream using dev_rogue_99 must fail with 403
    const crossTenantPull = await fetch(`${centralUrl}/api/v1/sync/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseId: license.id, deviceId: 'dev_rogue_99', sinceSeq: 0 })
    });
    assert.equal(crossTenantPull.status, 403);
  });

  it('Syncs directly peer-to-peer over local LAN / cable even when Central Server is unreachable', async () => {
    const db1 = new DatabaseManager(':memory:');
    const raw1 = db1.getRawDb();
    const now = new Date().toISOString();
    const licenseId = 'lic_lan_offline_test';
    const storeId = 'biz_lan_01';

    raw1.prepare(`
      INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, is_headquarters, created_at, updated_at)
      VALUES (?, 'Offline LAN Pharmacy', 'OLP1', 'PHARMACY', ?, ?, 'Islamabad', 'PKR', 1, ?, ?)
    `).run(storeId, licenseId, storeId, now, now);

    const salt = crypto.randomBytes(16).toString('hex');
    const pinHash = hashPin('4321', salt);
    raw1.prepare(`
      INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
      VALUES ('usr_pharm_admin', ?, ?, ?, 'admin', 'Dr. Sara', ?, ?, 'ADMIN', 1, '["*"]', ?, ?)
    `).run(storeId, licenseId, storeId, pinHash, salt, now, now);

    enqueueLocalStateBackfill(raw1, licenseId, storeId);

    const daemon1 = new LanSyncDaemon(raw1, {
      terminalId: 'till_lan_1',
      deviceName: 'Main Till',
      storeId,
      licenseId,
      httpPort: 0,
      udpPort: 0
    });
    await daemon1.start();
    serversToClose.push(() => daemon1.stop());

    const db2 = new DatabaseManager(':memory:');
    const raw2 = db2.getRawDb();
    // Register peer 1 in Device 2's peer table (simulating UDP/ARP LAN discovery)
    raw2.prepare(`
      INSERT INTO sync_peers (terminal_id, device_name, lan_ip, port, is_master, last_heartbeat, sync_status)
      VALUES ('till_lan_1', 'Main Till', '127.0.0.1', ?, 1, ?, 'ONLINE')
    `).run(daemon1.getHttpPort(), now);

    const worker2 = new SyncWorker(raw2, {
      terminalId: 'till_lan_2',
      storeId,
      licenseId,
      // No cloudSyncUrl — 100% offline LAN cable / Wi-Fi peer pull!
      clock: new LamportClock()
    });
    await worker2.syncOnce();

    const d2Store = raw2.prepare('SELECT * FROM stores WHERE license_id = ?').get(licenseId) as any;
    const d2Admin = raw2.prepare('SELECT * FROM users WHERE license_id = ? AND username = ?').get(licenseId, 'admin') as any;
    assert.ok(d2Store);
    assert.equal(d2Store.name, 'Offline LAN Pharmacy');
    assert.ok(d2Admin);
    assert.equal(hashPin('4321', d2Admin.salt), d2Admin.pin_hash);
  });
});
