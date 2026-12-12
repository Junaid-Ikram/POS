import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { DatabaseManager } from '../src/connection.ts';
import { SettingsRepository } from '../src/repositories/settings.repository.ts';

describe('Database: Store Settings & Shift Mode Configuration (TSK-308 & TSK-309)', () => {
  it('should retrieve default store settings and seed shift mode', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const settingsRepo = new SettingsRepository(dbManager.getRawDb());

    const settings = settingsRepo.getSettings('store_lahore_main');
    assert.strictEqual(settings.storeId, 'store_lahore_main');
    assert.strictEqual(settings.currency, 'PKR');
    assert.strictEqual(settings.shiftMode, 'MULTIPLE_CASHIERS');
    assert.ok(settings.receiptHeader.includes('Al-Madina'));

    dbManager.close();
  });

  it('should update store profile and toggle shift mode to DISABLED for small store operation', () => {
    const dbManager = new DatabaseManager(':memory:');
    dbManager.seedDemoData();
    const settingsRepo = new SettingsRepository(dbManager.getRawDb());

    const updated = settingsRepo.updateSettings('store_lahore_main', {
      name: 'Khan Brothers Mini Mart',
      shiftMode: 'DISABLED',
      receiptFooter: 'No return without bill. Have a nice day!'
    });

    assert.strictEqual(updated.name, 'Khan Brothers Mini Mart');
    assert.strictEqual(updated.shiftMode, 'DISABLED');
    assert.strictEqual(updated.receiptFooter, 'No return without bill. Have a nice day!');

    // Check persistence
    const reloaded = settingsRepo.getSettings('store_lahore_main');
    assert.strictEqual(reloaded.shiftMode, 'DISABLED');
    assert.strictEqual(reloaded.name, 'Khan Brothers Mini Mart');

    dbManager.close();
  });
});
