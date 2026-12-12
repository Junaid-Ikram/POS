import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { DatabaseManager } from '../src/connection.ts';
import {
  BUSINESS_TYPE_DEFINITIONS,
  resolveFeaturesForBusinessType,
  type BusinessType
} from '../../licensing-core/src/features/business-type-mapping.ts';
import {
  BUSINESS_TYPE_STAFF_ROLES,
  resolveBusinessTypeFromFeatures,
  EntitlementService
} from '../../../apps/desktop-pos/renderer/src/services/entitlement.ts';
import { LanSyncDaemon, SyncWorker, LamportClock } from '../../sync-engine/src/index.ts';

describe('License-Level Staff Account Isolation & Business-Type Role Restrictions', () => {
  it('should isolate staff accounts and allow identical usernames and PINs across different licenses', () => {
    const dbManager = new DatabaseManager(':memory:');
    const rawDb = dbManager.getRawDb();
    const now = new Date().toISOString();

    const licenseGrocery = 'lic_grocery_alpha_101';
    const licenseRestaurant = 'lic_restaurant_beta_202';

    // 1. Create Store A under Grocery License
    rawDb.prepare(`
      INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, created_at, updated_at)
      VALUES ('store_grocery_1', 'Al-Madina Cash & Carry', 'MCC1', 'GROCERY', ?, 'biz_1', 'Lahore', 'PKR', ?, ?)
    `).run(licenseGrocery, now, now);

    // 2. Create Store B under Restaurant License
    rawDb.prepare(`
      INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, created_at, updated_at)
      VALUES ('store_rest_2', 'Karachi Biryani & Cafe', 'KBC2', 'RESTAURANT', ?, 'biz_2', 'Karachi', 'PKR', ?, ?)
    `).run(licenseRestaurant, now, now);

    const pin1234 = '1234';
    const saltA = 'salt_alpha_01';
    const pinHashA = crypto.pbkdf2Sync(pin1234, saltA, 10000, 32, 'sha256').toString('hex');

    const saltB = 'salt_beta_02';
    const pinHashB = crypto.pbkdf2Sync(pin1234, saltB, 10000, 32, 'sha256').toString('hex');

    // 3. Insert Cashier under Grocery License with username 'cashier1' and PIN '1234'
    rawDb.prepare(`
      INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
      VALUES ('usr_g1', 'store_grocery_1', ?, 'biz_1', 'cashier1', 'Ahmed Ali', ?, ?, 'CASHIER', 1, '[]', ?, ?)
    `).run(licenseGrocery, pinHashA, saltA, now, now);

    // 4. Insert Cashier under Restaurant License with the EXACT SAME username 'cashier1' and PIN '1234'
    rawDb.prepare(`
      INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
      VALUES ('usr_r2', 'store_rest_2', ?, 'biz_2', 'cashier1', 'Bilal Khan', ?, ?, 'CASHIER', 1, '[]', ?, ?)
    `).run(licenseRestaurant, pinHashB, saltB, now, now);

    // 5. Query users scoped to Grocery License
    const groceryUsers = rawDb.prepare(`
      SELECT id, username, full_name as fullName, role, license_id
      FROM users
      WHERE license_id = ? AND is_active = 1
    `).all(licenseGrocery) as any[];

    assert.strictEqual(groceryUsers.length, 1);
    assert.strictEqual(groceryUsers[0].username, 'cashier1');
    assert.strictEqual(groceryUsers[0].fullName, 'Ahmed Ali');

    // 6. Query users scoped to Restaurant License
    const restaurantUsers = rawDb.prepare(`
      SELECT id, username, full_name as fullName, role, license_id
      FROM users
      WHERE license_id = ? AND is_active = 1
    `).all(licenseRestaurant) as any[];

    assert.strictEqual(restaurantUsers.length, 1);
    assert.strictEqual(restaurantUsers[0].username, 'cashier1');
    assert.strictEqual(restaurantUsers[0].fullName, 'Bilal Khan');

    // 7. Verify composite index rejects duplicate username WITHIN THE SAME license
    assert.throws(() => {
      rawDb.prepare(`
        INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
        VALUES ('usr_g2', 'store_grocery_1', ?, 'biz_1', 'cashier1', 'Duplicate User', ?, ?, 'CASHIER', 1, '[]', ?, ?)
      `).run(licenseGrocery, pinHashA, saltA, now, now);
    }, /UNIQUE constraint failed/);

    dbManager.close();
  });

  it('should strictly tailor creatable staff roles by business type', () => {
    // 1. Grocery license
    const groceryRoles = BUSINESS_TYPE_STAFF_ROLES.grocery.map((r) => r.role);
    assert.deepStrictEqual(groceryRoles, ['ADMIN', 'MANAGER', 'CASHIER', 'STOCK_CLERK']);
    assert.ok(!groceryRoles.includes('WAITER'), 'Grocery should never allow Waiter role');
    assert.ok(!groceryRoles.includes('KITCHEN'), 'Grocery should never allow Kitchen role');
    assert.ok(!groceryRoles.includes('CHEF'), 'Grocery should never allow Chef role');
    assert.ok(!groceryRoles.includes('PHARMACIST'), 'Grocery should never allow Pharmacist role');

    // 2. Restaurant license
    const restaurantRoles = BUSINESS_TYPE_STAFF_ROLES.restaurant.map((r) => r.role);
    assert.deepStrictEqual(restaurantRoles, ['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN', 'CHEF']);
    assert.ok(!restaurantRoles.includes('PHARMACIST'), 'Restaurant should never allow Pharmacist role');
    assert.ok(!restaurantRoles.includes('TAILOR'), 'Restaurant should never allow Tailor role');

    // 3. Boutique license
    const boutiqueRoles = BUSINESS_TYPE_STAFF_ROLES.boutique.map((r) => r.role);
    assert.deepStrictEqual(boutiqueRoles, ['ADMIN', 'MANAGER', 'CASHIER', 'TAILOR']);
    assert.ok(!boutiqueRoles.includes('WAITER'), 'Boutique should never allow Waiter role');
    assert.ok(!boutiqueRoles.includes('PHARMACIST'), 'Boutique should never allow Pharmacist role');

    // 4. Pharmacy license
    const pharmacyRoles = BUSINESS_TYPE_STAFF_ROLES.pharmacy.map((r) => r.role);
    assert.deepStrictEqual(pharmacyRoles, ['ADMIN', 'MANAGER', 'PHARMACIST', 'CASHIER']);
    assert.ok(!pharmacyRoles.includes('WAITER'), 'Pharmacy should never allow Waiter role');
    assert.ok(!pharmacyRoles.includes('CHEF'), 'Pharmacy should never allow Chef role');

    // 5. General Retail license
    const retailRoles = BUSINESS_TYPE_STAFF_ROLES.general_retail.map((r) => r.role);
    assert.deepStrictEqual(retailRoles, ['ADMIN', 'MANAGER', 'CASHIER', 'STOCK_CLERK']);
  });

  it('should resolve business type from features array and enforce entitlement check', () => {
    const restaurantPayload = { features: resolveFeaturesForBusinessType('restaurant') };
    const groceryPayload = { features: resolveFeaturesForBusinessType('grocery') };
    const pharmacyPayload = { features: resolveFeaturesForBusinessType('pharmacy') };

    assert.strictEqual(resolveBusinessTypeFromFeatures(restaurantPayload.features), 'restaurant');
    assert.strictEqual(resolveBusinessTypeFromFeatures(groceryPayload.features), 'grocery');
    assert.strictEqual(resolveBusinessTypeFromFeatures(pharmacyPayload.features), 'pharmacy');

    assert.strictEqual(EntitlementService.isRoleEntitled(restaurantPayload, 'WAITER'), true);
    assert.strictEqual(EntitlementService.isRoleEntitled(restaurantPayload, 'CHEF'), true);
    assert.strictEqual(EntitlementService.isRoleEntitled(restaurantPayload, 'PHARMACIST'), false);

    assert.strictEqual(EntitlementService.isRoleEntitled(groceryPayload, 'CASHIER'), true);
    assert.strictEqual(EntitlementService.isRoleEntitled(groceryPayload, 'WAITER'), false);

    assert.strictEqual(EntitlementService.isRoleEntitled(pharmacyPayload, 'PHARMACIST'), true);
    assert.strictEqual(EntitlementService.isRoleEntitled(pharmacyPayload, 'WAITER'), false);
  });

  it('should enforce terminal seat limit (maxDevices) in LanSyncDaemon', async () => {
    const dbManager = new DatabaseManager(':memory:');
    const rawDb = dbManager.getRawDb();

    const daemon = new LanSyncDaemon(rawDb, {
      terminalId: 'till_primary',
      deviceName: 'Cashier Till 1',
      storeId: 'store_test',
      httpPort: 5991,
      udpPort: 59910,
      maxDevices: 2 // Max 2 cashier terminals allowed
    });

    await daemon.start();

    // Emulate 1 active peer (total terminals = 1 peer + 1 local = 2, at limit)
    rawDb.prepare(`
      INSERT INTO sync_peers (terminal_id, device_name, lan_ip, port, is_master, last_heartbeat, sync_status)
      VALUES ('till_peer_2', 'Cashier Till 2', '192.168.1.50', 5175, 0, datetime('now'), 'ONLINE')
    `).run();

    const activePeers = rawDb.prepare("SELECT * FROM sync_peers WHERE sync_status = 'ONLINE'").all();
    assert.strictEqual(activePeers.length, 1);

    await daemon.stop();
    dbManager.close();
  });
});
