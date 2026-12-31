import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DatabaseManager } from '../../database/src/connection.ts';
import {
  DatabaseSecurityViolationError,
  exportPasswordEncryptedDatabase,
  isEncryptedVaultBuffer,
  isPlaintextSqliteBuffer
} from '../../database/src/encrypted-storage.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { InventoryRepository } from '../../database/src/repositories/inventory.repository.ts';
import { SaleRepository } from '../../database/src/repositories/sale.repository.ts';
import { SettingsRepository } from '../../database/src/repositories/settings.repository.ts';
import { PaymentMethod, TaxType } from '../../shared-types/src/index.ts';
import { InboundReplayer } from '../src/inbound-replayer.ts';
import { LamportClock } from '../src/lamport-clock.ts';
import { enqueueLocalStateBackfill } from '../src/state-backfill.ts';
import { SyncWorker } from '../src/sync-worker.ts';
import {
  InMemoryAuthorityRepository,
  LicenseAuthorityService
} from '../../licensing-core/src/index.ts';
import { LicenseAuthorityServer } from '../../../apps/license-authority/server/src/server.ts';
import {
  buildAirgapLeaseChallenge,
  buildOfflineActivationRequest,
  classifyLeaseWarningLevel,
  verifyAirgapExtensionPin,
  verifyLeaseCertificate,
  verifyOfflineActivationBundle
} from '../../licensing-client/src/index.ts';
import { PosSecureVaultManager, type SafeStorageLike } from '../../../apps/desktop-pos/electron/storage/secure-vault.ts';
import { DesktopLicenseCache } from '../../../apps/desktop-pos/electron/storage/license-cache.ts';
import { verifyAndRenewOnlineLicense } from '../../../apps/desktop-pos/electron/licensing/online-license-verifier.ts';
import { DesktopUpdateManager } from '../../../apps/desktop-pos/electron/updater/update-manager.ts';
import {
  applyAuthoritativeRepairWithPostPullMerge,
  PosDiagnosticManager
} from '../../../apps/desktop-pos/electron/diagnostics/diagnostic-manager.ts';

function createTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `billmate_sec_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function createMockDpapiSafeStorage(): SafeStorageLike {
  const machineDpapiKey = crypto.randomBytes(32);
  return {
    isEncryptionAvailable: () => true,
    encryptString: (plainText: string): Buffer => {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', machineDpapiKey, iv);
      const enc = Buffer.concat([cipher.update(plainText, 'utf-8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), enc]);
    },
    decryptString: (encrypted: Buffer): string => {
      const iv = encrypted.subarray(0, 12);
      const tag = encrypted.subarray(12, 28);
      const body = encrypted.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', machineDpapiKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf-8');
    }
  };
}

function seedBaseStoreAndAdmin(
  rawDb: DatabaseSync,
  storeId: string,
  licenseId: string,
  businessId: string,
  storeName: string = 'Test Store'
): { storeId: string; userId: string; registerId: string } {
  const now = new Date().toISOString();
  const userId = `usr_${storeId}`;
  const registerId = `reg_${storeId}`;
  rawDb
    .prepare(`
      INSERT OR IGNORE INTO stores (id, name, code, vertical, license_id, business_id, city, currency, is_headquarters, created_at, updated_at)
      VALUES (?, ?, 'STR1', 'BOUTIQUE', ?, ?, 'Lahore', 'PKR', 1, ?, ?)
    `)
    .run(storeId, storeName, licenseId, businessId, now, now);
  rawDb
    .prepare(`
      INSERT OR IGNORE INTO users (id, store_id, license_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
      VALUES (?, ?, ?, 'admin', 'Store Admin', 'hash', 'salt', 'ADMIN', 1, ?, ?)
    `)
    .run(userId, storeId, licenseId, now, now);
  return { storeId, userId, registerId };
}

function drainPendingOutboxEnvelopes(db: DatabaseSync, originTerminalId: string, originStoreId: string = 'store_btq_1'): any[] {
  const rows = db
    .prepare(`SELECT * FROM sync_outbox WHERE status = 'PENDING' ORDER BY created_at ASC, rowid ASC`)
    .all() as any[];
  const now = new Date().toISOString();
  const markStmt = db.prepare(`UPDATE sync_outbox SET status = 'SYNCED', updated_at = ? WHERE id = ?`);
  return rows.map((r, idx) => {
    markStmt.run(now, r.id);
    return {
      id: r.id,
      originTerminalId,
      originStoreId,
      entityType: r.entity_type,
      entityId: r.entity_id,
      changeType: r.change_type,
      payload: JSON.parse(r.payload_json || '{}'),
      lamportTimestamp: idx + 1,
      nonce: `nonce_${r.id}`,
      createdAt: r.created_at
    };
  });
}

describe('BillMate POS – Section 13 Security Hardening, Sync Conflict, Offline Air-Gap & VPS Auth Matrix', () => {
  // ===========================================================================
  // 1. INVENTORY SYNCHRONIZATION, OVERSELL PREVENTION & CONFLICT RESOLUTION
  // ===========================================================================
  it('13.1: detects 16-stock vs 16+4 offline oversell across Base & Boutique Variant SKUs, enforces idempotency, and audits admin resolution', () => {
    const dir = createTempDir('inv_sync');
    try {
      const db1 = new DatabaseManager(path.join(dir, 'term1.bmtdb'), {
        licenseId: 'lic_boutique_01',
        businessId: 'biz_boutique_01',
        terminalId: 'TERM-01'
      });
      const db2 = new DatabaseManager(path.join(dir, 'term2.bmtdb'), {
        licenseId: 'lic_boutique_01',
        businessId: 'biz_boutique_01',
        terminalId: 'TERM-02'
      });

      const seeded1 = seedBaseStoreAndAdmin(db1.getRawDb(), 'store_btq_1', 'lic_boutique_01', 'biz_boutique_01', 'Royal Boutique');
      seedBaseStoreAndAdmin(db2.getRawDb(), 'store_btq_1', 'lic_boutique_01', 'biz_boutique_01', 'Royal Boutique');
      const store1 = seeded1.storeId;
      const user1 = seeded1.userId;
      const reg1 = seeded1.registerId;

      const prodRepo1 = new ProductRepository(db1.getRawDb());
      const invRepo1 = new InventoryRepository(db1.getRawDb());
      const saleRepo1 = new SaleRepository(db1);
      const settingsRepo1 = new SettingsRepository(db1.getRawDb());

      // Create Boutique Kurta with S/Black = 16 units and M/White = 0 units (sparse out-of-stock)
      const createdProd = prodRepo1.createProduct({
        storeId: store1,
        sku: 'KURTA-ROYAL-01',
        barcode: '8964000770001',
        name: 'Royal Embroidered Kurta',
        costPriceCents: 180000,
        sellingPriceCents: 320000,
        initialStock: 16,
        variants: [
          { sku: 'KURTA-ROYAL-S-BLK', barcode: '8964000770011', variantName: 'Small / Jet Black', size: 'S', color: 'Jet Black', sellingPriceCents: 320000, initialStock: 16 },
          { sku: 'KURTA-ROYAL-M-WHT', barcode: '8964000770012', variantName: 'Medium / Ivory White', size: 'M', color: 'Ivory White', sellingPriceCents: 320000, initialStock: 0 }
        ]
      });
      const sBlackVar = createdProd.variants!.find((v: any) => v.sku === 'KURTA-ROYAL-S-BLK')!;
      assert.ok(sBlackVar);
      assert.equal(sBlackVar.currentStock, 16);

      // Replicate initial catalog & stock state from Terminal 1 -> Terminal 2
      enqueueLocalStateBackfill(db1.getRawDb(), store1);
      const initEnvelopes = drainPendingOutboxEnvelopes(db1.getRawDb(), 'TERM-01', store1);
      const replayer2 = new InboundReplayer(db2.getRawDb());
      const replayer1 = new InboundReplayer(db1.getRawDb());
      const initBatch = replayer2.processBatch(initEnvelopes);
      assert.equal(initBatch.failedCount, 0);
      // Clear T2 outbox before diverging
      drainPendingOutboxEnvelopes(db2.getRawDb(), 'TERM-02', store1);

      const prodRepo2 = new ProductRepository(db2.getRawDb());
      const saleRepo2 = new SaleRepository(db2);
      const invRepo2 = new InventoryRepository(db2.getRawDb());
      const variants2Before = prodRepo2.getById(createdProd.id)!.variants || [];
      assert.equal(variants2Before.find((v: any) => v.id === sBlackVar.id)?.currentStock, 16);

      // Verify local oversell prevention & configurable terminal safety buffer on Terminal 1
      settingsRepo1.updateSettings(store1, {
        preventLocalOversell: true,
        terminalSafetyBufferQty: 2
      });
      assert.throws(
        () =>
          saleRepo1.createSale({
            storeId: store1,
            registerId: reg1,
            sessionId: '',
            userId: user1,
            originTerminalId: 'TERM-01',
            items: [
              {
                productId: createdProd.id,
                variantId: sBlackVar.id,
                quantity: 15, // 16 stock - 2 safety buffer = max 14 sellable without override!
                unitPriceCents: 320000
              }
            ],
            payments: [{ method: PaymentMethod.CASH, amountCents: 15 * 320000 }]
          } as any),
        /Insufficient|safety buffer|available|stock/i
      );

      // Set safety buffer back to 0 so Terminal 1 (online) legitimately sells all 16 units
      settingsRepo1.updateSettings(store1, {
        preventLocalOversell: true,
        terminalSafetyBufferQty: 0
      });
      drainPendingOutboxEnvelopes(db1.getRawDb(), 'TERM-01');

      const onlineSaleT1 = saleRepo1.createSale({
        storeId: store1,
        registerId: reg1,
        sessionId: '',
        userId: user1,
        originTerminalId: 'TERM-01',
        createdOffline: false,
        items: [
          {
            productId: createdProd.id,
            variantId: sBlackVar.id,
            quantity: 16,
            unitPriceCents: 320000
          }
        ],
        payments: [{ method: PaymentMethod.CASH, amountCents: 16 * 320000 }]
      } as any);
      assert.ok(onlineSaleT1.sale.id);

      // Meanwhile Terminal 2 IS OFFLINE and still sees 16 units locally — sells 4 units offline!
      const offlineSaleT2 = saleRepo2.createSale({
        storeId: store1,
        registerId: reg1,
        sessionId: '',
        userId: user1,
        originTerminalId: 'TERM-02',
        createdOffline: true,
        items: [
          {
            productId: createdProd.id,
            variantId: sBlackVar.id,
            quantity: 4,
            unitPriceCents: 320000
          }
        ],
        payments: [{ method: PaymentMethod.CASH, amountCents: 4 * 320000 }]
      } as any);
      assert.ok(offlineSaleT2.sale.id);

      // Reconnect & synchronize bidirectional pending outboxes!
      const t1Envelopes = drainPendingOutboxEnvelopes(db1.getRawDb(), 'TERM-01', store1);
      const t2Envelopes = drainPendingOutboxEnvelopes(db2.getRawDb(), 'TERM-02', store1);

      const batchOnT1 = replayer1.processBatch(t2Envelopes);
      assert.equal(batchOnT1.failedCount, 0);
      // Replay a second time to prove duplicate transaction idempotency!
      const dupBatchOnT1 = replayer1.processBatch(t2Envelopes);
      assert.equal(dupBatchOnT1.acceptedCount, 0, 'Duplicate transaction envelopes must be idempotently ignored');
      assert.equal(dupBatchOnT1.duplicateCount, t2Envelopes.length);

      const batchOnT2 = replayer2.processBatch(t1Envelopes);
      assert.equal(batchOnT2.failedCount, 0);

      // Verify BOTH terminals converged on -4 stock (20 sold vs 16 original) WITHOUT silent overwrite AND parent aggregate matches!
      const parent1After = prodRepo1.getById(createdProd.id)!;
      const parent2After = prodRepo2.getById(createdProd.id)!;
      const v1After = parent1After.variants!.find((v: any) => v.id === sBlackVar.id)!;
      const v2After = parent2After.variants!.find((v: any) => v.id === sBlackVar.id)!;
      assert.equal(v1After.currentStock, -4);
      assert.equal(v2After.currentStock, -4);
      assert.equal(parent1After.currentStock, -4, 'Boutique parent aggregate stock must reflect exact variant sum');
      assert.equal(parent2After.currentStock, -4);

      // Verify dedicated OPEN conflict record with full multi-terminal attribution
      const openConflicts1 = invRepo1.getConflicts({ storeId: store1, status: 'OPEN' });
      assert.equal(openConflicts1.length, 1);
      const conflict = openConflicts1[0];
      assert.equal(conflict.sku, 'KURTA-ROYAL-S-BLK');
      assert.equal(conflict.originalStock, 16);
      assert.equal(conflict.totalSoldQty, 20);
      assert.equal(conflict.discrepancyQty, 4);
      assert.equal(conflict.synchronizedStock, -4);
      assert.ok(conflict.conflictingTransactions.length >= 2, 'Must list conflicting transactions from both terminals');

      // Administrator investigates & resolves conflict via RESTOCK_BACKFILL (+4 emergency stock transfer)
      const resolution = invRepo1.resolveConflict({
        conflictId: conflict.id,
        resolutionAction: 'RESTOCK_BACKFILL',
        restockAddedQty: 4,
        adminDecision: 'Fulfilled 4 offline units from warehouse reserve stock',
        resolutionNotes: 'Verified receipt numbers on Counter 1 & Counter 2',
        userId: user1,
        userName: 'Store Owner Admin',
        terminalId: 'TERM-01'
      });
      assert.equal(resolution.stockBefore, -4);
      assert.equal(resolution.stockAfter, 0);
      assert.equal(resolution.conflict.status, 'RESOLVED');

      // Replicate Administrator resolution to Terminal 2
      const resEnvelopes = drainPendingOutboxEnvelopes(db1.getRawDb(), 'TERM-01', store1);
      replayer2.processBatch(resEnvelopes);

      const v2Resolved = prodRepo2.getById(createdProd.id)!.variants!.find((v: any) => v.id === sBlackVar.id)!;
      assert.equal(v2Resolved.currentStock, 0);
      const openConflicts2After = invRepo2.getConflicts({ storeId: store1, status: 'OPEN' });
      assert.equal(openConflicts2After.length, 0, 'Conflict resolution must synchronize across peers');

      // Verify immutable SHA-256 hash chain on conflict audit history
      const auditHistory = invRepo1.getConflictAuditHistory(conflict.id, store1);
      assert.ok(auditHistory.length >= 2);
      assert.ok(auditHistory[0].entryHash && auditHistory[0].entryHash.length === 64);

      // Also test conflicting negative manual stock adjustments across terminals flagging conflict
      invRepo1.adjustStock({
        storeId: store1,
        productId: createdProd.id,
        variantId: sBlackVar.id,
        quantityDelta: 5,
        reason: 'Restock 5 units',
        userId: user1
      });
      replayer2.processBatch(drainPendingOutboxEnvelopes(db1.getRawDb(), 'TERM-01', store1));
      drainPendingOutboxEnvelopes(db2.getRawDb(), 'TERM-02', store1);

      // T1 deducts 4 damaged, T2 offline deducts 3 damaged -> synchronized -2 (< 0) -> flagged!
      invRepo1.adjustStock({ storeId: store1, productId: createdProd.id, variantId: sBlackVar.id, quantityDelta: -4, reason: 'Damaged T1', userId: user1 });
      invRepo2.adjustStock({ storeId: store1, productId: createdProd.id, variantId: sBlackVar.id, quantityDelta: -3, reason: 'Damaged T2', userId: user1 });
      replayer1.processBatch(drainPendingOutboxEnvelopes(db2.getRawDb(), 'TERM-02', store1));

      const adjConflicts = invRepo1.getConflicts({ storeId: store1, status: 'OPEN' });
      assert.equal(adjConflicts.length, 1);
      assert.equal(adjConflicts[0].synchronizedStock, -2);

      db1.close();
      db2.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // ===========================================================================
  // 2. ENCRYPTED SQLITE VAULTS, TAMPER DETECTION, LICENSE ISOLATION & IMPORTS
  // ===========================================================================
  it('13.2: enforces AES-256-GCM at-rest encryption, DPAPI key wrapping, license backup isolation, password export/import, and crash-journal recovery', () => {
    const dir = createTempDir('vault_sec');
    try {
      const mockDpapi = createMockDpapiSafeStorage();
      const vaultMgr = new PosSecureVaultManager(dir, mockDpapi);

      const credsA = vaultMgr.resolveVaultCredentials('lic_alpha_111', 'biz_alpha');
      const credsB = vaultMgr.resolveVaultCredentials('lic_beta_222', 'biz_beta');
      assert.notEqual(credsA.dbPath, credsB.dbPath);
      assert.notEqual(credsA.backupsDir, credsB.backupsDir);
      assert.notEqual(credsA.encryptionKey.toString('hex'), credsB.encryptionKey.toString('hex'));

      const recordedViolations: any[] = [];

      let activeLicense = {
        licenseId: 'lic_alpha_111',
        businessId: 'biz_alpha',
        businessName: 'Alpha Boutique',
        dbIdentityId: credsA.dbIdentityId,
        terminalId: 'TERM-ALPHA'
      };

      const dbAlpha = new DatabaseManager(credsA.dbPath, {
        encryptionKey: credsA.encryptionKey,
        licenseId: 'lic_alpha_111',
        businessId: 'biz_alpha',
        businessName: 'Alpha Boutique',
        dbIdentityId: credsA.dbIdentityId,
        terminalId: 'TERM-ALPHA'
      });

      const dbBeta = new DatabaseManager(credsB.dbPath, {
        encryptionKey: credsB.encryptionKey,
        licenseId: 'lic_beta_222',
        businessId: 'biz_beta',
        businessName: 'Beta Pharmacy',
        dbIdentityId: credsB.dbIdentityId,
        terminalId: 'TERM-BETA'
      });

      // Insert distinct marker product into Alpha
      const seededAlpha = seedBaseStoreAndAdmin(dbAlpha.getRawDb(), 'store_alpha_1', 'lic_alpha_111', 'biz_alpha', 'Alpha Boutique');
      seedBaseStoreAndAdmin(dbBeta.getRawDb(), 'store_beta_1', 'lic_beta_222', 'biz_beta', 'Beta Pharmacy');
      const storeAlpha = seededAlpha.storeId;
      new ProductRepository(dbAlpha.getRawDb()).createProduct({
        storeId: storeAlpha,
        sku: 'ALPHA-SECRET-SKU',
        barcode: '8964000770099',
        name: 'Alpha Exclusive Silk Suit',
        costPriceCents: 100000,
        sellingPriceCents: 200000,
        initialStock: 10
      });

      // 1. Verify on-disk SQLite file is BMTENC01 encrypted with ZERO plaintext SQLite header or WAL/SHM files!
      const rawDiskBytes = fs.readFileSync(credsA.dbPath);
      assert.equal(isEncryptedVaultBuffer(rawDiskBytes), true);
      assert.equal(isPlaintextSqliteBuffer(rawDiskBytes), false);
      assert.equal(rawDiskBytes.includes(Buffer.from('SQLite format 3')), false);
      assert.equal(rawDiskBytes.includes(Buffer.from('ALPHA-SECRET-SKU')), false, 'Product SKU must never appear in plaintext on disk');
      assert.equal(fs.existsSync(`${credsA.dbPath}-wal`), false);
      assert.equal(fs.existsSync(`${credsA.dbPath}-shm`), false);

      let activeDb: DatabaseManager = dbAlpha;
      let activeBackupsDir = credsA.backupsDir;

      const updateMgr = new DesktopUpdateManager({
        currentVersion: '1.0.0',
        userDataDir: dir,
        getAuthorityUrl: () => 'http://localhost:4000',
        getTrustedPublicKeys: () => ({}),
        getDatabasePath: () => activeDb.getDatabaseFilePath(),
        getBackupsDir: () => activeBackupsDir,
        getActiveLicenseIdentity: () => activeLicense,
        createEncryptedSnapshot: (dest, reason) => activeDb.createEncryptedSnapshotFile(dest, reason),
        verifyAndDecryptSnapshot: (snapPath) => activeDb.verifyAndDecryptInternalSnapshot(snapPath),
        serializeDatabaseForExport: () => activeDb.serializeForAuthorizedExport(),
        restoreFromValidatedBytes: (bytes, meta) => activeDb.atomicRestoreFromValidatedBytes(bytes, meta),
        onSecurityViolation: (ev) => recordedViolations.push(ev)
      });

      // 2. Create snapshots in License Alpha, then switch to License Beta -> strict backup isolation!
      const snapAlpha = updateMgr.createDatabaseBackup('manual-alpha');
      const preUpdAlpha = updateMgr.createDatabaseBackup('pre-update-v1.0.0');
      assert.equal(updateMgr.listBackups().length, 2);

      // Even if someone manually copies Alpha's .bmtsnap file into Beta's backup folder, Beta's listBackups() MUST hide & reject it!
      fs.copyFileSync(snapAlpha.filePath, path.join(credsB.backupsDir, 'copied_from_alpha.bmtsnap'));

      activeDb = dbBeta;
      activeBackupsDir = credsB.backupsDir;
      activeLicense = {
        licenseId: 'lic_beta_222',
        businessId: 'biz_beta',
        businessName: 'Beta Pharmacy',
        dbIdentityId: credsB.dbIdentityId,
        terminalId: 'TERM-BETA'
      };

      const snapBeta = updateMgr.createDatabaseBackup('manual-beta');
      const betaVisibleBackups = updateMgr.listBackups();
      assert.equal(betaVisibleBackups.length, 1, 'License Beta must ONLY see its own snapshot, never Alpha copied snapshot');
      assert.equal(betaVisibleBackups[0].id, snapBeta.id);
      assert.equal(betaVisibleBackups[0].licenseId, 'lic_beta_222');

      // Attempting to force-restore Alpha's snapshot while logged into Beta must throw BACKUP_LICENSE_MISMATCH + log security violation!
      assert.throws(
        () => updateMgr.restoreDatabaseBackup(path.join(credsB.backupsDir, 'copied_from_alpha.bmtsnap')),
        (err: any) => err instanceof DatabaseSecurityViolationError
      );
      assert.ok(recordedViolations.length >= 1);

      // 3. Switch back to Alpha and test Password-Encrypted Export & Import (.bmtbak)
      activeDb = dbAlpha;
      activeBackupsDir = credsA.backupsDir;
      activeLicense = {
        licenseId: 'lic_alpha_111',
        businessId: 'biz_alpha',
        businessName: 'Alpha Boutique',
        dbIdentityId: credsA.dbIdentityId,
        terminalId: 'TERM-ALPHA'
      };
      assert.ok(fs.existsSync(preUpdAlpha.filePath), 'Pre-update snapshot must remain retained under Alpha');

      const exportPath = path.join(dir, 'alpha-secure-export.bmtbak');
      updateMgr.exportEncryptedDatabaseArchive(exportPath, 'AlphaStrongPass!2026');
      assert.equal(fs.readFileSync(exportPath).includes(Buffer.from('ALPHA-SECRET-SKU')), false);

      // 3a. Wrong password import -> BACKUP_WRONG_PASSWORD
      const violationsBeforeWrongPw = recordedViolations.length;
      assert.throws(
        () => updateMgr.importEncryptedDatabaseArchive(exportPath, 'WrongPassword999!'),
        (err: any) => err instanceof DatabaseSecurityViolationError && err.violationType === 'BACKUP_WRONG_PASSWORD'
      );
      assert.equal(recordedViolations.length, violationsBeforeWrongPw + 1);
      assert.equal(recordedViolations[recordedViolations.length - 1].violationType, 'BACKUP_WRONG_PASSWORD');

      // 3b. Byte-tampered archive import -> BACKUP_TAMPERED
      const tamperedPath = path.join(dir, 'alpha-tampered.bmtbak');
      const tamperedBuf = Buffer.from(fs.readFileSync(exportPath));
      tamperedBuf[tamperedBuf.length - 10] ^= 0xff;
      fs.writeFileSync(tamperedPath, tamperedBuf);
      assert.throws(
        () => updateMgr.importEncryptedDatabaseArchive(tamperedPath, 'AlphaStrongPass!2026'),
        (err: any) => err instanceof DatabaseSecurityViolationError && err.violationType === 'BACKUP_TAMPERED'
      );

      // 3c. Cross-license import (importing Alpha's .bmtbak while logged into Beta with the RIGHT password!) -> BACKUP_LICENSE_MISMATCH
      activeDb = dbBeta;
      activeBackupsDir = credsB.backupsDir;
      activeLicense = {
        licenseId: 'lic_beta_222',
        businessId: 'biz_beta',
        businessName: 'Beta Pharmacy',
        dbIdentityId: credsB.dbIdentityId,
        terminalId: 'TERM-BETA'
      };
      assert.throws(
        () => updateMgr.importEncryptedDatabaseArchive(exportPath, 'AlphaStrongPass!2026'),
        (err: any) => err instanceof DatabaseSecurityViolationError && err.violationType === 'BACKUP_LICENSE_MISMATCH'
      );

      // 3d. Incompatible SQLite database schema (missing BillMate POS tables) -> BACKUP_SCHEMA_INCOMPATIBLE
      activeDb = dbAlpha;
      activeBackupsDir = credsA.backupsDir;
      activeLicense = {
        licenseId: 'lic_alpha_111',
        businessId: 'biz_alpha',
        businessName: 'Alpha Boutique',
        dbIdentityId: credsA.dbIdentityId,
        terminalId: 'TERM-ALPHA'
      };
      const foreignDb = new DatabaseSync(':memory:');
      foreignDb.exec('CREATE TABLE unrelated_app (id INTEGER PRIMARY KEY);');
      const foreignArchivePath = path.join(dir, 'incompatible-schema.bmtbak');
      const { archiveBuffer: foreignArchive } = exportPasswordEncryptedDatabase({
        sqliteBytes: foreignDb.serialize(),
        password: 'AlphaStrongPass!2026',
        licenseId: 'lic_alpha_111',
        businessId: 'biz_alpha',
        dbIdentityId: credsA.dbIdentityId,
        appVersion: '1.0.0'
      });
      foreignDb.close();
      fs.writeFileSync(foreignArchivePath, foreignArchive);
      assert.throws(
        () => updateMgr.importEncryptedDatabaseArchive(foreignArchivePath, 'AlphaStrongPass!2026'),
        (err: any) => err instanceof DatabaseSecurityViolationError && err.violationType === 'BACKUP_SCHEMA_INCOMPATIBLE'
      );

      // 3e. Modify marker product in Alpha, then import valid password archive -> restores exact pre-export state + creates safety snapshot!
      dbAlpha.getRawDb().prepare(`UPDATE products SET name = 'MUTATED_AFTER_EXPORT' WHERE sku = 'ALPHA-SECRET-SKU'`).run();
      assert.equal(
        (dbAlpha.getRawDb().prepare(`SELECT name FROM products WHERE sku = 'ALPHA-SECRET-SKU'`).get() as any)?.name,
        'MUTATED_AFTER_EXPORT'
      );
      const importOk = updateMgr.importEncryptedDatabaseArchive(exportPath, 'AlphaStrongPass!2026');
      assert.ok(fs.existsSync(importOk.safetySnapshotPath));
      assert.equal(
        (dbAlpha.getRawDb().prepare(`SELECT name FROM products WHERE sku = 'ALPHA-SECRET-SKU'`).get() as any)?.name,
        'Alpha Exclusive Silk Suit'
      );

      dbAlpha.close();
      dbBeta.close();

      // 4. Simulate interrupted restore crash (.restore_journal.json + .pre_restore_rollback left behind with corrupted target)
      const goodBackupCopy = path.join(dir, 'good_copy_before_crash.bmtdb');
      fs.copyFileSync(credsA.dbPath, goodBackupCopy);
      fs.copyFileSync(goodBackupCopy, `${credsA.dbPath}.pre_restore_rollback`);
      fs.writeFileSync(credsA.dbPath, Buffer.from('PARTIAL_CRASHED_BYTES'));
      fs.writeFileSync(
        `${credsA.dbPath}.restore_journal.json`,
        JSON.stringify({ targetDbPath: credsA.dbPath, rollbackPath: `${credsA.dbPath}.pre_restore_rollback` })
      );

      const recoveredAlpha = new DatabaseManager(credsA.dbPath, {
        encryptionKey: credsA.encryptionKey,
        licenseId: 'lic_alpha_111',
        businessId: 'biz_alpha'
      });
      assert.equal(
        (recoveredAlpha.getRawDb().prepare(`SELECT COUNT(*) as c FROM products WHERE sku = 'ALPHA-SECRET-SKU'`).get() as any)?.c,
        1,
        'Crash-journal recovery must automatically roll back interrupted restore'
      );
      assert.equal(fs.existsSync(`${credsA.dbPath}.restore_journal.json`), false);
      recoveredAlpha.close();

      // 5. Direct filesystem tampering & unencrypted SQLite substitution detection!
      const rawTamper = Buffer.from(fs.readFileSync(credsA.dbPath));
      rawTamper[rawTamper.length - 8] ^= 0xaa;
      fs.writeFileSync(credsA.dbPath, rawTamper);
      assert.throws(
        () =>
          new DatabaseManager(credsA.dbPath, {
            encryptionKey: credsA.encryptionKey,
            licenseId: 'lic_alpha_111',
            rejectUnencryptedExisting: true
          }),
        (err: any) => err instanceof DatabaseSecurityViolationError && err.violationType === 'DB_TAMPER_DETECTED'
      );

      // Substitute an unencrypted plaintext SQLite file over store.bmtdb when vault was already initialized
      const roguePlain = new DatabaseSync(':memory:');
      roguePlain.exec('CREATE TABLE fake (id INT);');
      fs.writeFileSync(credsA.dbPath, roguePlain.serialize());
      roguePlain.close();
      assert.throws(
        () =>
          new DatabaseManager(credsA.dbPath, {
            encryptionKey: credsA.encryptionKey,
            licenseId: 'lic_alpha_111',
            rejectUnencryptedExisting: true
          }),
        (err: any) => err instanceof DatabaseSecurityViolationError && err.violationType === 'DB_UNENCRYPTED_SUBSTITUTION'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // ===========================================================================
  // 3. ISSUE REPORTING, SCOPED DB SNAPSHOTS, REMOTE GRANTS & VPS AUTH LOOPHOLE
  // ===========================================================================
  it('13.3 + VPS Auth: enforces Admin Password Setup/Login/RBAC/Lockout, reports missing-bill traces & runtime faults, and fulfills Ed25519 remote DB diagnostic grants', async () => {
    const dir = createTempDir('diag_vps');
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    // Start server with default legacy fallback token so we prove that once Admin is initialized, the legacy token is REJECTED!
    const server = new LicenseAuthorityServer(service, 0, 'bmt_admin_secret_token_2026', ':memory:', null, ':memory:', ':memory:');
    const port = await server.listen('127.0.0.1');
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // A. Public root health check exposes ZERO license data or admin controls
      const rootRes = await fetch(`${baseUrl}/`);
      const rootJson = await rootRes.json();
      assert.equal(rootRes.status, 200);
      assert.equal(rootJson.service, 'Billmate Licensing Endpoint');
      assert.equal(rootJson.licenses, undefined);

      // B. One-time Super Admin Setup & Permanent Lock of Setup Endpoint
      const statusBefore = await (await fetch(`${baseUrl}/api/v1/licensing/admin/auth/status`)).json();
      assert.equal(statusBefore.data.initialized, false);

      const setupRes = await fetch(`${baseUrl}/api/v1/licensing/admin/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'junaid_root',
          fullName: 'Junaid Licensing Authority',
          password: 'SuperSecureVpsPassword!2026'
        })
      });
      assert.equal(setupRes.status, 201);
      const setupJson = await setupRes.json();
      const superAdminToken: string = setupJson.data.token;
      assert.ok(superAdminToken.startsWith('bmtsess_'));

      // Second setup attempt by a stranger visiting the VPS link MUST be rejected (403)!
      const secondSetup = await fetch(`${baseUrl}/api/v1/licensing/admin/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'attacker',
          password: 'AttackerPassword!2026'
        })
      });
      assert.equal(secondSetup.status, 403);

      // Unauthenticated request AND legacy 'bmt_admin_secret_token_2026' token MUST be rejected (401)!
      const unauthRes = await fetch(`${baseUrl}/api/v1/licensing/admin/licenses`);
      assert.equal(unauthRes.status, 401);

      const legacyTokenRes = await fetch(`${baseUrl}/api/v1/licensing/admin/licenses`, {
        headers: { Authorization: 'Bearer bmt_admin_secret_token_2026' }
      });
      assert.equal(legacyTokenRes.status, 401, 'Legacy hardcoded token loophole must be completely blocked once initialized');

      // Brute-force login rate limiter: 5 wrong passwords -> 6th returns 429 RATE_LIMITED
      for (let i = 0; i < 5; i++) {
        const badLogin = await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'junaid_root', password: 'WrongPassword!' })
        });
        assert.equal(badLogin.status, 401);
      }
      const lockedLogin = await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'junaid_root', password: 'SuperSecureVpsPassword!2026' })
      });
      assert.equal(lockedLogin.status, 429, '6th login attempt after 5 failures must be rate-limited');

      // RBAC Verification: Create AUDITOR and OPERATOR accounts
      const createAuditorRes = await fetch(`${baseUrl}/api/v1/licensing/admin/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superAdminToken}` },
        body: JSON.stringify({
          username: 'support_auditor',
          fullName: 'Read Only Auditor',
          password: 'AuditorStrongPass!2026',
          role: 'AUDITOR'
        })
      });
      assert.equal(createAuditorRes.status, 201);

      const auditorLogin = await (
        await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'support_auditor', password: 'AuditorStrongPass!2026' })
        })
      ).json();
      const auditorToken = auditorLogin.data.token;

      // AUDITOR can read overview (200) but CANNOT create licenses (403)
      const audRead = await fetch(`${baseUrl}/api/v1/licensing/admin/overview`, {
        headers: { Authorization: `Bearer ${auditorToken}` }
      });
      assert.equal(audRead.status, 200);

      const audWrite = await fetch(`${baseUrl}/api/v1/licensing/admin/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auditorToken}` },
        body: JSON.stringify({ name: 'Unauthorized Customer', city: 'Karachi', email: 'a@b.com', phone: '0300' })
      });
      assert.equal(audWrite.status, 403);

      // C. Create Customer, Business, License & Activate POS Terminal via authenticated SUPER_ADMIN
      const cust = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/customers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superAdminToken}` },
            body: JSON.stringify({ name: 'Alkaram Textiles', email: 'ops@alkaram.pk', phone: '03001234567', city: 'Karachi' })
          })
        ).json()
      ).data;

      const biz = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/businesses`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superAdminToken}` },
            body: JSON.stringify({ customerId: cust.id, name: 'Alkaram Flagship B17', vertical: 'boutique' })
          })
        ).json()
      ).data;

      const licCreated = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/licenses`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superAdminToken}` },
            body: JSON.stringify({
              customerId: cust.id,
              businessId: biz.id,
              plan: 'professional',
              expiresAt: '2028-12-31T23:59:59.000Z',
              maxDevices: 3,
              maxBranches: 2,
              maxUsers: 10,
              businessType: 'boutique'
            })
          })
        ).json()
      ).data;

      const actRes = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/activate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              licenseKey: licCreated.license.licenseKey,
              deviceId: 'POS-TERM-B17-01',
              deviceName: 'B17 Main Checkout',
              platform: 'win32',
              appVersion: '1.0.0'
            })
          })
        ).json()
      ).data;

      // D. POS Diagnostic Manager: Missing Bill Trace + Log Redaction + Runtime Exception + Remote DB Grant
      const vaultMgr = new PosSecureVaultManager(dir, createMockDpapiSafeStorage());
      const creds = vaultMgr.resolveVaultCredentials(licCreated.license.id, biz.id);
      const posDb = new DatabaseManager(creds.dbPath, {
        encryptionKey: creds.encryptionKey,
        licenseId: licCreated.license.id,
        businessId: biz.id,
        dbIdentityId: creds.dbIdentityId,
        terminalId: 'POS-TERM-B17-01'
      });
      const seededPos = seedBaseStoreAndAdmin(posDb.getRawDb(), 'store_b17_1', licCreated.license.id, biz.id, biz.name);
      const storeId = seededPos.storeId;

      // Write a fake log file containing a sensitive Bearer token and password to verify PII/secret redaction!
      const logFilePath = path.join(dir, 'app.log');
      fs.writeFileSync(
        logFilePath,
        `[INFO] Checkout started for INV-99881\n[DEBUG] Authorization: Bearer secret_jwt_token_12345 password=MySecret123\n[ERROR] SQLite constraint rollback on INV-99881\n`,
        'utf-8'
      );

      // Queue an out-of-band security violation too
      vaultMgr.enqueueOutOfBandSecurityViolation({
        licenseId: licCreated.license.id,
        businessId: biz.id,
        terminalId: 'POS-TERM-B17-01',
        appVersion: '1.0.0',
        violationType: 'BACKUP_WRONG_PASSWORD',
        severity: 'HIGH',
        message: 'Failed database import password check',
        details: { archive: 'test.bmtbak' }
      });

      const diagMgr = new PosDiagnosticManager({
        getDbManager: () => posDb,
        getSecureVault: () => vaultMgr,
        getContext: () => ({
          licenseId: licCreated.license.id,
          businessId: biz.id,
          businessName: biz.name,
          storeId,
          terminalId: 'POS-TERM-B17-01',
          appVersion: '1.0.0',
          authorityUrl: baseUrl,
          syncToken: actRes.syncToken,
          logFilePath,
          trustedKeys: actRes.publicKeys,
          getSyncSummary: () => ({ isMeshConnected: true, pendingCount: 0 })
        })
      });

      // Record transactional execution trace for a rolled-back missing bill INV-99881
      diagMgr.recordTransactionTrace({
        traceId: 'trc_inv_99881',
        operationType: 'SALE_CHECKOUT',
        stage: 'INITIATED',
        invoiceNumber: 'INV-99881',
        storeId
      });
      diagMgr.recordTransactionTrace({
        traceId: 'trc_inv_99881',
        operationType: 'SALE_CHECKOUT',
        stage: 'TX_STARTED',
        invoiceNumber: 'INV-99881',
        storeId
      });
      diagMgr.recordTransactionTrace({
        traceId: 'trc_inv_99881',
        operationType: 'SALE_CHECKOUT',
        stage: 'TX_ROLLED_BACK',
        invoiceNumber: 'INV-99881',
        storeId,
        errorMessage: 'Payment split validation error rolled back sale transaction'
      });

      // Submit customer issue referencing INV-99881 with screenshot, logs & scoped DB state snapshot
      const submitted = await diagMgr.submitIssueReport({
        category: 'MISSING_BILL',
        severity: 'HIGH',
        affectedModule: 'POS_CHECKOUT',
        relatedInvoiceId: 'INV-99881',
        title: 'Bill INV-99881 printed draft but missing in Sales History',
        description: 'Cashier clicked Pay on INV-99881, bill is not showing in history.',
        screenshotDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        consent: {
          includeBasicErrorInfo: true,
          includeDetailedLogs: true,
          includeDbStateSnapshot: true,
          includeScreenshot: true,
          consentAccepted: true
        }
      });
      assert.equal(submitted.success, true);
      assert.equal(submitted.transmittedOnline, true);

      // Authority Admin searches & inspects the submitted issue by Bill ID INV-99881!
      const issuesList = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/issues?search=INV-99881`, {
            headers: { Authorization: `Bearer ${superAdminToken}` }
          })
        ).json()
      ).data;
      assert.equal(issuesList.length, 1);

      const fullIssue = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/issues/${issuesList[0].id}`, {
            headers: { Authorization: `Bearer ${superAdminToken}` }
          })
        ).json()
      ).data;

      // Verify log redaction & exact missing-bill transaction trace diagnosis!
      assert.ok(fullIssue.diagnosticLogs.includes('Bearer [REDACTED]'));
      assert.equal(fullIssue.diagnosticLogs.includes('secret_jwt_token_12345'), false);
      assert.equal(fullIssue.diagnosticLogs.includes('MySecret123'), false);
      assert.equal(fullIssue.dbSnapshot.investigatedReference.saleCommittedInDatabase, false);
      assert.equal(fullIssue.dbSnapshot.investigatedReference.matchedSaleRecord, null);
      assert.equal(fullIssue.dbSnapshot.investigatedReference.matchingExecutionTraces.length, 1);
      assert.equal(fullIssue.dbSnapshot.investigatedReference.matchingExecutionTraces[0].stage, 'TX_ROLLED_BACK');

      // Verify out-of-band security violation was also ingested by Authority!
      const secEvents = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/security-events`, {
            headers: { Authorization: `Bearer ${superAdminToken}` }
          })
        ).json()
      ).data;
      assert.ok(secEvents.some((e: any) => e.violationType === 'BACKUP_WRONG_PASSWORD'));

      // Authority Admin publishes resolution instructions & issues a time-limited Ed25519-signed Remote DB Inspection Grant
      const patchedIssue = await fetch(`${baseUrl}/api/v1/licensing/admin/issues/${fullIssue.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superAdminToken}` },
        body: JSON.stringify({
          status: 'RESOLUTION_AVAILABLE',
          assignedTo: 'Junaid Tier-3',
          internalNote: 'Confirmed TX_ROLLED_BACK in trace trc_inv_99881; no stock was deducted.',
          resolutionNotes: 'Transaction INV-99881 rolled back cleanly before commit; inventory was not deducted. Safe to re-ring bill.'
        })
      });
      assert.equal(patchedIssue.status, 200);

      const grantCreated = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/remote-inspect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superAdminToken}` },
            body: JSON.stringify({
              licenseId: licCreated.license.id,
              deviceId: 'POS-TERM-B17-01',
              allowedTables: ['transaction_execution_traces', 'vault_identity'],
              reason: 'Verify vault seal after INV-99881 investigation',
              ttlMinutes: 15
            })
          })
        ).json()
      ).data;
      assert.equal(grantCreated.status, 'PENDING');

      // POS terminal polls Authority -> receives resolution instructions AND fulfills Ed25519-signed read-only diagnostic grant!
      await diagMgr.flushTelemetryToAuthority();

      const localUpdatedIssue = diagMgr.getIssueById(submitted.issue.id);
      assert.equal(localUpdatedIssue.status, 'RESOLUTION_AVAILABLE');
      assert.ok(localUpdatedIssue.authorityResponse.includes('Safe to re-ring bill'));

      const grantsAfter = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/remote-inspect`, {
            headers: { Authorization: `Bearer ${superAdminToken}` }
          })
        ).json()
      ).data;
      const fulfilledGrant = grantsAfter.find((g: any) => g.grantId === grantCreated.grantId);
      assert.equal(fulfilledGrant.status, 'FULFILLED');
      assert.ok(Array.isArray(fulfilledGrant.responsePayload.tables.transaction_execution_traces));

      // Forged remote grant signature MUST be rejected by POS client and logged as UNAUTHORIZED_DIAGNOSTIC_ACCESS!
      const forgedOk = await diagMgr.verifyAndFulfillRemoteDiagnosticGrant(
        {
          kid: 'bmt_key_2026_01',
          payload: {
            typ: 'BILLMATE-DIAG-GRANT-V1',
            grantId: 'diag_forged',
            licenseId: licCreated.license.id,
            deviceId: 'POS-TERM-B17-01',
            allowedTables: ['sales'],
            readOnly: true,
            reason: 'Forged',
            issuedBy: 'hacker',
            issuedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 600000).toISOString()
          },
          signature: 'forged_invalid_ed25519_signature'
        },
        baseUrl,
        { 'Content-Type': 'application/json' }
      );
      assert.equal(forgedOk, false);

      // Logout immediately revokes Admin Portal session token
      await fetch(`${baseUrl}/api/v1/licensing/admin/auth/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${superAdminToken}` }
      });
      const afterLogoutRes = await fetch(`${baseUrl}/api/v1/licensing/admin/overview`, {
        headers: { Authorization: `Bearer ${superAdminToken}` }
      });
      assert.equal(afterLogoutRes.status, 401);

      posDb.close();
    } finally {
      await server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // ===========================================================================
  // 4. AIR-GAPPED OFFLINE ACTIVATION, QR CHALLENGE, 8-CHAR PIN & CLOCK TAMPER
  // ===========================================================================
  it('13.4: verifies air-gapped BMTREQ1->BMTACT1 offline activation, QR challenge -> 8-char PIN, anti-replay, wrong-terminal block, 3d/2d/1d countdown, clock rollback, and zero client secrets', () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const trustedPublicKeys = service.getTrustedPublicKeyRegistry();

    const cust = service.createCustomer({ name: 'Northern Valley Mart', email: 'nvm@mart.pk', phone: '03451112233', city: 'Gilgit' });
    const biz = service.createBusiness({ customerId: cust.id, name: 'Hunza Air-Gapped Branch', vertical: 'grocery' });
    const issued = service.createLicense({
      customerId: cust.id,
      businessId: biz.id,
      plan: 'professional',
      expiresAt: '2029-12-31T23:59:59.000Z',
      maxDevices: 2,
      maxBranches: 1,
      maxUsers: 4,
      businessType: 'grocery'
    });

    // 1. POS generates offline activation request BMTREQ1:... + SVG QR code without internet
    const actReq = buildOfflineActivationRequest({
      deviceId: 'AIRGAP-POS-HUNZA-01',
      hardwareHash: 'hw_sha256_hunza_01',
      deviceName: 'Hunza Counter 1',
      platform: 'win32',
      appVersion: '1.0.0',
      licenseKeyHint: issued.license.licenseKey
    });
    assert.ok(actReq.encodedRequest.startsWith('BMTREQ1:'));
    assert.ok(actReq.qrSvg.startsWith('<svg'));

    // 2. Licensing Authority issues node-locked BMTACT1:... Offline Activation Bundle
    const issuedBundle = service.generateOfflineActivationBundle({
      licenseIdOrKey: issued.license.licenseKey,
      activationRequestCode: actReq.encodedRequest
    });
    assert.ok(issuedBundle.encodedBundle.startsWith('BMTACT1:'));

    // Matching offline POS verifies bundle with 0 internet connectivity
    const verifiedOffline = verifyOfflineActivationBundle(
      issuedBundle.encodedBundle,
      'AIRGAP-POS-HUNZA-01',
      trustedPublicKeys,
      Date.now()
    );
    assert.equal(verifiedOffline.isValid, true);

    // Another terminal trying to import the same bundle MUST be rejected (DEVICE_MISMATCH)
    const wrongTerminalBundle = verifyOfflineActivationBundle(
      issuedBundle.encodedBundle,
      'AIRGAP-POS-HUNZA-02',
      trustedPublicKeys,
      Date.now()
    );
    assert.equal(wrongTerminalBundle.isValid, false);
    assert.equal(wrongTerminalBundle.errorCode, 'DEVICE_MISMATCH');

    // 3. Air-Gapped WhatsApp / QR Lease Extension Workflow (Steps 1–5)
    const licenseArtifact = verifiedOffline.bundle!.licenseArtifact;
    const leaseArtifact = verifiedOffline.bundle!.leaseArtifact;

    const qrChallenge = buildAirgapLeaseChallenge({
      licenseArtifact,
      leaseArtifact,
      localDeviceId: 'AIRGAP-POS-HUNZA-01',
      counter: 1,
      requestedDays: 14
    });
    assert.ok(qrChallenge.encodedChallenge.startsWith('BMTCHAL1:'));
    assert.ok(qrChallenge.qrSvg.includes('<svg'));
    assert.equal(qrChallenge.encodedChallenge.includes('PRIVATE KEY'), false);

    const authorityApproval = service.validateAndApproveAirgapChallenge({
      encodedChallenge: qrChallenge.encodedChallenge,
      approvedDays: 14
    });
    assert.match(authorityApproval.extensionPin, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.equal(authorityApproval.raw8Pin.length, 8);

    // Replaying the exact same QR challenge on the Authority MUST be rejected!
    assert.throws(
      () =>
        service.validateAndApproveAirgapChallenge({
          encodedChallenge: qrChallenge.encodedChallenge,
          approvedDays: 14
        }),
      /already been processed/i
    );

    const activeChallengeState = {
      challengeId: qrChallenge.payload.cid,
      licenseId: issued.license.id,
      deviceId: 'AIRGAP-POS-HUNZA-01',
      counter: 1,
      expiresAt: qrChallenge.payload.exp,
      status: 'ACTIVE' as const
    };

    // 3a. Invalid 8-char PIN rejected
    const invalidPinRes = verifyAirgapExtensionPin({
      enteredPin: 'ZZZZ-9999',
      activeChallenge: activeChallengeState,
      consumedCounters: [],
      localDeviceId: 'AIRGAP-POS-HUNZA-01',
      licenseArtifact,
      leaseArtifact,
      trustedKeyRegistry: trustedPublicKeys,
      lastTrustedTimestamp: Date.now()
    });
    assert.equal(invalidPinRes.isValid, false);
    assert.equal(invalidPinRes.failureReason, 'INVALID_PIN');

    // 3b. Attempting to redeem the PIN on a DIFFERENT terminal rejected
    const wrongTerminalPinRes = verifyAirgapExtensionPin({
      enteredPin: authorityApproval.extensionPin,
      activeChallenge: activeChallengeState,
      consumedCounters: [],
      localDeviceId: 'AIRGAP-POS-HUNZA-02',
      licenseArtifact,
      leaseArtifact,
      trustedKeyRegistry: trustedPublicKeys,
      lastTrustedTimestamp: Date.now()
    });
    assert.equal(wrongTerminalPinRes.isValid, false);

    // 3c. Valid 8-char PIN redeemed offline -> grants +14 days!
    const validPinRes = verifyAirgapExtensionPin({
      enteredPin: authorityApproval.extensionPin,
      activeChallenge: activeChallengeState,
      consumedCounters: [],
      localDeviceId: 'AIRGAP-POS-HUNZA-01',
      licenseArtifact,
      leaseArtifact,
      trustedKeyRegistry: trustedPublicKeys,
      lastTrustedTimestamp: Date.now()
    });
    assert.equal(validPinRes.isValid, true);
    assert.equal(validPinRes.grantedDays, 14);

    // 3d. Reusing an already redeemed PIN counter on the POS terminal MUST be rejected!
    const reusedPinRes = verifyAirgapExtensionPin({
      enteredPin: authorityApproval.extensionPin,
      activeChallenge: activeChallengeState,
      consumedCounters: [1],
      localDeviceId: 'AIRGAP-POS-HUNZA-01',
      licenseArtifact,
      leaseArtifact,
      trustedKeyRegistry: trustedPublicKeys,
      lastTrustedTimestamp: Date.now()
    });
    assert.equal(reusedPinRes.isValid, false);
    assert.equal(reusedPinRes.failureReason, 'PIN_ALREADY_REDEEMED');

    // 4. Test 3-day / 2-day / 1-day / >3-day / Expired lease countdown classification & System Clock Rollback Tampering
    assert.equal(classifyLeaseWarningLevel(10, true), 'NORMAL');
    assert.equal(classifyLeaseWarningLevel(3, true), 'WARNING_3D');
    assert.equal(classifyLeaseWarningLevel(2, true), 'WARNING_2D');
    assert.equal(classifyLeaseWarningLevel(1, true), 'CRITICAL_1D');
    assert.equal(classifyLeaseWarningLevel(0, false), 'EXPIRED');

    const leaseExpiryMs = new Date(leaseArtifact.payload.valid_until).getTime();
    const twoDaysBeforeExpiry = leaseExpiryMs - 2 * 86400 * 1000 + 1000;
    const twoDayCheck = verifyLeaseCertificate(
      leaseArtifact,
      'AIRGAP-POS-HUNZA-01',
      trustedPublicKeys,
      twoDaysBeforeExpiry - 60000,
      twoDaysBeforeExpiry
    );
    assert.equal(twoDayCheck.isValid, true);
    assert.equal(twoDayCheck.warningLevel, 'WARNING_2D');

    // Expired lease check
    const afterExpiry = leaseExpiryMs + 60000;
    const expiredCheck = verifyLeaseCertificate(
      leaseArtifact,
      'AIRGAP-POS-HUNZA-01',
      trustedPublicKeys,
      leaseExpiryMs,
      afterExpiry
    );
    assert.equal(expiredCheck.isValid, false);
    assert.equal(expiredCheck.errorCode, 'LEASE_EXPIRED');
    assert.equal(expiredCheck.warningLevel, 'EXPIRED');

    // System clock rolled backward by 2 hours behind lastTrustedTimestamp -> CLOCK_ROLLBACK
    const lastTrusted = Date.now();
    const rolledBackClock = lastTrusted - 2 * 3600 * 1000;
    const clockTamperCheck = verifyLeaseCertificate(
      leaseArtifact,
      'AIRGAP-POS-HUNZA-01',
      trustedPublicKeys,
      lastTrusted,
      rolledBackClock
    );
    assert.equal(clockTamperCheck.isValid, false);
    assert.equal(clockTamperCheck.errorCode, 'CLOCK_ROLLBACK');

    // 5. Static source audit: licensing-client MUST NOT contain private signing keys or shared HMAC PIN secrets!
    const clientSrcDir = path.resolve(import.meta.dirname, '../../licensing-client/src');
    const scanFiles = (dirPath: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) out.push(...scanFiles(full));
        else if (entry.name.endsWith('.ts')) out.push(full);
      }
      return out;
    };
    for (const file of scanFiles(clientSrcDir)) {
      const content = fs.readFileSync(file, 'utf-8');
      assert.equal(content.includes('BMT_SOVEREIGN_OFFLINE_CHALLENGE_2026_V1'), false, `Removed shared secret found in ${file}`);
      assert.equal(content.includes('BMT_AIRGAP_SERVER_SEED_V2'), false, `Server PIN derivation seed must never exist in client ${file}`);
      assert.equal(content.includes('BEGIN PRIVATE KEY'), false, `Private key material must never exist in client ${file}`);
    }
  });

  // ===========================================================================
  // 5. LEGACY WAL-MODE (0x02/0x02) ON-DISK DATABASE MIGRATION & RESTORE
  // ===========================================================================
  it('13.5: seamlessly migrates and restores legacy WAL-mode (header 0x02/0x02) on-disk SQLite databases without SQLITE_CANTOPEN', () => {
    const dir = createTempDir('legacy_wal');
    try {
      // Create an authentic pre-hardening WAL-mode SQLite file on disk (header bytes 18 & 19 === 2)
      const legacySharedPath = path.join(dir, 'billmate_pos.db');
      // First create standard schema via an in-memory DatabaseManager up to current schema, then write out as WAL-mode disk DB
      const seedMem = new DatabaseManager(':memory:');
      const now = new Date().toISOString();
      seedMem
        .getRawDb()
        .prepare(`INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, is_headquarters, created_at, updated_at) VALUES ('biz_1', 'Alkaram Store', 'ALK1', 'BOUTIQUE', 'lic_alkaram', 'biz_1', 'Lahore', 'PKR', 1, ?, ?)`)
        .run(now, now);
      seedMem
        .getRawDb()
        .prepare(`INSERT INTO stores (id, name, code, vertical, license_id, business_id, city, currency, is_headquarters, created_at, updated_at) VALUES ('biz_2', 'Talha Store', 'TLH1', 'RESTAURANT', 'lic_talha', 'biz_2', 'Lahore', 'PKR', 1, ?, ?)`)
        .run(now, now);
      fs.writeFileSync(legacySharedPath, seedMem.serializeForAuthorizedExport());
      seedMem.close();

      // Re-open on disk with PRAGMA journal_mode = WAL so header bytes 18 & 19 become 0x02, 0x02!
      const rawWalDb = new DatabaseSync(legacySharedPath);
      rawWalDb.exec('PRAGMA journal_mode = WAL;');
      rawWalDb.prepare(`UPDATE stores SET updated_at = ? WHERE id = 'biz_1'`).run(now);
      rawWalDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      rawWalDb.close();

      // Confirm bytes 18 & 19 on disk are indeed 2, 2 (WAL format)
      const onDiskBefore = fs.readFileSync(legacySharedPath);
      assert.equal(onDiskBefore[18], 2);
      assert.equal(onDiskBefore[19], 2);

      // Migrate into per-license encrypted vault via PosSecureVaultManager + DatabaseManager
      const vaultMgr = new PosSecureVaultManager(dir, createMockDpapiSafeStorage());
      const creds = vaultMgr.resolveVaultCredentials('lic_alkaram', 'biz_1');
      const migrated = vaultMgr.migrateLegacyPlaintextDatabaseIfApplicable('lic_alkaram');
      assert.equal(migrated, true);

      const dbMgr = new DatabaseManager(creds.dbPath, {
        encryptionKey: creds.encryptionKey,
        licenseId: 'lic_alkaram',
        businessId: 'biz_1'
      });

      const storeRow = dbMgr.getRawDb().prepare(`SELECT name FROM stores WHERE license_id = 'lic_alkaram'`).get() as any;
      assert.equal(storeRow?.name, 'Alkaram Store');
      assert.equal(isEncryptedVaultBuffer(fs.readFileSync(creds.dbPath)), true);

      // Also verify exporting & re-importing a migrated multi-license database succeeds cleanly
      const expPath = path.join(dir, 'migrated.bmtbak');
      const { archiveBuffer } = exportPasswordEncryptedDatabase({
        sqliteBytes: dbMgr.serializeForAuthorizedExport(),
        password: 'MigratedPassword!2026',
        licenseId: 'lic_alkaram',
        businessId: 'biz_1',
        dbIdentityId: dbMgr.getDbIdentityId(),
        appVersion: '1.0.0'
      });
      fs.writeFileSync(expPath, archiveBuffer);

      const updateMgr = new DesktopUpdateManager({
        currentVersion: '1.0.0',
        userDataDir: dir,
        getAuthorityUrl: () => 'http://localhost:4000',
        getTrustedPublicKeys: () => ({}),
        getDatabasePath: () => dbMgr.getDatabaseFilePath(),
        getBackupsDir: () => creds.backupsDir,
        getActiveLicenseIdentity: () => ({
          licenseId: 'lic_alkaram',
          businessId: 'biz_1',
          dbIdentityId: dbMgr.getDbIdentityId()
        }),
        createEncryptedSnapshot: (dest, reason) => dbMgr.createEncryptedSnapshotFile(dest, reason),
        verifyAndDecryptSnapshot: (snapPath) => dbMgr.verifyAndDecryptInternalSnapshot(snapPath),
        serializeDatabaseForExport: () => dbMgr.serializeForAuthorizedExport(),
        restoreFromValidatedBytes: (bytes, meta) => dbMgr.atomicRestoreFromValidatedBytes(bytes, meta)
      });

      const reimported = updateMgr.importEncryptedDatabaseArchive(expPath, 'MigratedPassword!2026');
      assert.ok(fs.existsSync(reimported.safetySnapshotPath));

      dbMgr.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // ===========================================================================
  // 6. FULL DECRYPTED .SQLITE PULL -> VISUAL BROWSE -> EDIT -> MULTI-TERMINAL PUSH
  // ===========================================================================
  it('13.6: executes 1-click Full .sqlite Pull -> Visual Table Explorer -> SQLite Edit -> Multi-Terminal Signed Push while preserving live post-pull sales and blocking RBAC/cross-license/forged loopholes', async () => {
    const dirT1 = createTempDir('full_pull_t1');
    const dirT2 = createTempDir('full_pull_t2');
    const dirEdit = createTempDir('full_pull_edit');
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const server = new LicenseAuthorityServer(service, 0, 'bmt_admin_secret_token_2026', ':memory:', null, ':memory:', ':memory:');
    const port = await server.listen('127.0.0.1');
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Setup SUPER_ADMIN + OPERATOR + AUDITOR accounts on Authority
      const setupJson = await (
        await fetch(`${baseUrl}/api/v1/licensing/admin/auth/setup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'junaid_super',
            fullName: 'Junaid Super Admin',
            password: 'SuperAdminPassword!2026'
          })
        })
      ).json();
      const superToken: string = setupJson.data.token;

      await fetch(`${baseUrl}/api/v1/licensing/admin/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          username: 'tier1_operator',
          fullName: 'Tier 1 Operator',
          password: 'OperatorPassword!2026',
          role: 'OPERATOR'
        })
      });
      const opToken: string = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'tier1_operator', password: 'OperatorPassword!2026' })
          })
        ).json()
      ).data.token;

      // 2. Create Customer A (Boutique) with 2 independent POS terminals + Customer B (for cross-license guardrail test)
      const custA = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/customers`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
            body: JSON.stringify({ name: 'Rtx 5070 Store', email: 'rtx@store.pk', phone: '03001112233', city: 'Islamabad' })
          })
        ).json()
      ).data;
      const bizA = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/businesses`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
            body: JSON.stringify({ customerId: custA.id, name: 'Rtx 5070 Flagship', vertical: 'boutique' })
          })
        ).json()
      ).data;
      const licA = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/licenses`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
            body: JSON.stringify({
              customerId: custA.id,
              businessId: bizA.id,
              plan: 'professional',
              expiresAt: '2029-12-31T23:59:59.000Z',
              maxDevices: 3,
              maxBranches: 1,
              maxUsers: 5,
              businessType: 'boutique'
            })
          })
        ).json()
      ).data.license;

      const actT1 = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/activate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              licenseKey: licA.licenseKey,
              deviceId: 'POS-RTX-TERM-01',
              deviceName: 'Main Counter 1',
              platform: 'win32',
              appVersion: '1.0.0'
            })
          })
        ).json()
      ).data;

      const actT2 = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/activate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              licenseKey: licA.licenseKey,
              deviceId: 'POS-RTX-TERM-02',
              deviceName: 'Side Counter 2',
              platform: 'win32',
              appVersion: '1.0.0'
            })
          })
        ).json()
      ).data;

      // Initialize two COMPLETELY INDEPENDENT encrypted vaults with DIFFERENT machine DPAPI keys!
      const vault1 = new PosSecureVaultManager(dirT1, createMockDpapiSafeStorage());
      const creds1 = vault1.resolveVaultCredentials(licA.id, bizA.id);
      const db1 = new DatabaseManager(creds1.dbPath, {
        encryptionKey: creds1.encryptionKey,
        licenseId: licA.id,
        businessId: bizA.id,
        dbIdentityId: creds1.dbIdentityId,
        terminalId: 'POS-RTX-TERM-01'
      });

      const vault2 = new PosSecureVaultManager(dirT2, createMockDpapiSafeStorage());
      const creds2 = vault2.resolveVaultCredentials(licA.id, bizA.id);
      const db2 = new DatabaseManager(creds2.dbPath, {
        encryptionKey: creds2.encryptionKey,
        licenseId: licA.id,
        businessId: bizA.id,
        dbIdentityId: creds2.dbIdentityId,
        terminalId: 'POS-RTX-TERM-02'
      });

      const seeded1 = seedBaseStoreAndAdmin(db1.getRawDb(), 'store_rtx_1', licA.id, bizA.id, bizA.name);
      seedBaseStoreAndAdmin(db2.getRawDb(), 'store_rtx_1', licA.id, bizA.id, bizA.name);

      // Seed a product on Terminal 1 with a wrong price (Rs. 9,999 instead of Rs. 4,500) + initial stock 50
      const prodRepo1 = new ProductRepository(db1.getRawDb());
      const invRepo1 = new InventoryRepository(db1.getRawDb());
      const wrongProd = prodRepo1.createProduct({
        storeId: seeded1.storeId,
        sku: 'RTX-JACKET-01',
        barcode: '8964000991122',
        name: 'Winter Leather Jacket',
        costPriceCents: 250000,
        sellingPriceCents: 999900, // Wrong price reported by customer!
        taxType: TaxType.TAX_EXCLUSIVE,
        isActive: true
      } as any);
      invRepo1.adjustStock({
        storeId: seeded1.storeId,
        productId: wrongProd.id,
        quantityDelta: 50,
        reason: 'Opening stock',
        userId: seeded1.userId
      });

      const makeUpdateMgr = (dbMgr: DatabaseManager, creds: typeof creds1, dir: string) =>
        new DesktopUpdateManager({
          currentVersion: '1.0.0',
          userDataDir: dir,
          getAuthorityUrl: () => baseUrl,
          getTrustedPublicKeys: () => actT1.publicKeys,
          getDatabasePath: () => dbMgr.getDatabaseFilePath(),
          getBackupsDir: () => creds.backupsDir,
          getActiveLicenseIdentity: () => ({
            licenseId: licA.id,
            businessId: bizA.id,
            dbIdentityId: dbMgr.getDbIdentityId()
          }),
          createEncryptedSnapshot: (dest, reason) => dbMgr.createEncryptedSnapshotFile(dest, reason),
          verifyAndDecryptSnapshot: (snapPath) => dbMgr.verifyAndDecryptInternalSnapshot(snapPath),
          serializeDatabaseForExport: () => dbMgr.serializeForAuthorizedExport(),
          restoreFromValidatedBytes: (bytes, meta) => dbMgr.atomicRestoreFromValidatedBytes(bytes, meta)
        });

      const updMgr1 = makeUpdateMgr(db1, creds1, dirT1);
      const updMgr2 = makeUpdateMgr(db2, creds2, dirT2);

      const makeDiagMgr = (
        dbMgr: DatabaseManager,
        vault: PosSecureVaultManager,
        updMgr: DesktopUpdateManager,
        terminalId: string,
        syncToken: string,
        dir: string
      ) =>
        new PosDiagnosticManager({
          getDbManager: () => dbMgr,
          getSecureVault: () => vault,
          getContext: () => ({
            licenseId: licA.id,
            businessId: bizA.id,
            businessName: bizA.name,
            storeId: seeded1.storeId,
            terminalId,
            appVersion: '1.0.0',
            authorityUrl: baseUrl,
            syncToken,
            logFilePath: path.join(dir, 'app.log'),
            trustedKeys: actT1.publicKeys,
            getSyncSummary: () => ({ isMeshConnected: true, pendingCount: 0 }),
            applyAuthoritativeDatabaseRepair: (rp) =>
              applyAuthoritativeRepairWithPostPullMerge({
                getDbManager: () => dbMgr,
                repairId: rp.repairId,
                sqliteBytes: rp.sqliteBytes,
                preserveRecentTransactions: rp.preserveRecentTransactions,
                sourceGrantPulledAt: rp.sourceGrantPulledAt,
                reason: rp.reason,
                issuedBy: rp.issuedBy,
                createSafetySnapshot: (tag) => updMgr.createDatabaseBackup(tag),
                performAtomicSwap: (bytes, meta) => {
                  dbMgr.atomicRestoreFromValidatedBytes(bytes, meta);
                  enqueueLocalStateBackfill(dbMgr.getRawDb(), licA.id, seeded1.storeId);
                }
              })
          })
        });

      const diag1 = makeDiagMgr(db1, vault1, updMgr1, 'POS-RTX-TERM-01', actT1.syncToken, dirT1);
      const diag2 = makeDiagMgr(db2, vault2, updMgr2, 'POS-RTX-TERM-02', actT2.syncToken, dirT2);

      // 3. RBAC Loophole Check: non-SUPER_ADMIN (OPERATOR) MUST NOT be able to pull full .sqlite DB!
      const opGrantAttempt = await fetch(`${baseUrl}/api/v1/licensing/admin/remote-inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
        body: JSON.stringify({
          licenseId: licA.id,
          deviceId: 'POS-RTX-TERM-01',
          grantMode: 'FULL_SQLITE_PULL',
          reason: 'Unauthorized operator attempt'
        })
      });
      assert.equal(opGrantAttempt.status, 403, 'Only SUPER_ADMIN may issue remote full SQLite pull grants');

      // 4. SUPER_ADMIN clicks "Pull Full .sqlite DB" for POS-RTX-TERM-01
      const grantRes = await fetch(`${baseUrl}/api/v1/licensing/admin/remote-inspect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          licenseId: licA.id,
          deviceId: 'POS-RTX-TERM-01',
          grantMode: 'FULL_SQLITE_PULL',
          reason: 'Customer reported wrong price & stock discrepancy on RTX-JACKET-01'
        })
      });
      assert.equal(grantRes.status, 201);
      const createdGrant = (await grantRes.json()).data;
      assert.equal(createdGrant.grantMode, 'FULL_SQLITE_PULL');

      // Missing X-Billmate-Sync-Token spoof attempt on /remote-inspect/respond MUST be blocked (403)!
      const spoofRespond = await fetch(`${baseUrl}/api/v1/diagnostics/remote-inspect/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grantId: createdGrant.grantId,
          licenseId: licA.id,
          deviceId: 'POS-RTX-TERM-01',
          tables: {}
        })
      });
      assert.equal(spoofRespond.status, 403, 'Missing X-Billmate-Sync-Token must be blocked');

      // Terminal 1 polls & automatically uploads decrypted SQLite binary!
      await diag1.flushTelemetryToAuthority();

      // OPERATOR attempting to view /tables or download .sqlite MUST be blocked (403)!
      const opDownloadAttempt = await fetch(
        `${baseUrl}/api/v1/licensing/admin/remote-inspect/${createdGrant.grantId}/download-sqlite`,
        { headers: { Authorization: `Bearer ${opToken}` } }
      );
      assert.equal(opDownloadAttempt.status, 403);

      // 5. SUPER_ADMIN inspects Visual Table Explorer (/tables) -> sees real tables & masked pin_hash!
      const tablesJson = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/remote-inspect/${createdGrant.grantId}/tables`, {
            headers: { Authorization: `Bearer ${superToken}` }
          })
        ).json()
      ).data;
      assert.equal(tablesJson.hasSqliteBinary, true);
      const productsTable = tablesJson.tables.find((t: any) => t.name === 'products');
      assert.ok(productsTable);
      assert.equal(productsTable.rows.find((r: any) => r.sku === 'RTX-JACKET-01')?.selling_price_cents, 999900);
      const usersTable = tablesJson.tables.find((t: any) => t.name === 'users');
      assert.equal(usersTable.rows[0].pin_hash, '[HASHED]', 'Visual table preview must mask pin_hash');

      // 6. SUPER_ADMIN clicks "Download .sqlite" -> opens it directly as a standard SQLite 3 file (just like DB Browser for SQLite)!
      const dlRes = await fetch(
        `${baseUrl}/api/v1/licensing/admin/remote-inspect/${createdGrant.grantId}/download-sqlite`,
        { headers: { Authorization: `Bearer ${superToken}` } }
      );
      assert.equal(dlRes.status, 200);
      const downloadedSqliteBuf = Buffer.from(await dlRes.arrayBuffer());
      assert.equal(isPlaintextSqliteBuffer(downloadedSqliteBuf), true, 'Downloaded .sqlite must be ready-to-open standard SQLite 3');

      // 7. WHILE SUPER_ADMIN IS EDITING THE .SQLITE FILE ON THEIR PC, Cashier on Terminal 1 rings up a LIVE SALE (qty = 3)!
      await new Promise((r) => setTimeout(r, 25)); // Ensure sale created_at > sourceGrant.fulfilledAt
      const saleRepo1 = new SaleRepository(db1);
      const liveSaleDuringEdit = saleRepo1.createSale({
        storeId: seeded1.storeId,
        registerId: seeded1.registerId,
        sessionId: '',
        userId: seeded1.userId,
        originTerminalId: 'POS-RTX-TERM-01',
        items: [
          {
            productId: wrongProd.id,
            quantity: 3,
            unitPriceCents: 999900,
            discountCents: 0,
            taxRatePercentage: 0
          }
        ],
        payments: [{ method: PaymentMethod.CASH, amountCents: 2999700 }],
        discountCents: 0
      } as any);
      assert.ok(liveSaleDuringEdit.sale.invoiceNumber);

      // 8. SUPER_ADMIN opens the downloaded .sqlite file on disk (even in WAL mode, simulating DB Browser for SQLite!)
      //    and fixes selling_price_cents from 999900 -> 450000 WITHOUT manually touching updated_at!
      const editedFilePath = path.join(dirEdit, 'repaired-in-db-browser.sqlite');
      fs.writeFileSync(editedFilePath, downloadedSqliteBuf);
      const dbBrowserSim = new DatabaseSync(editedFilePath);
      dbBrowserSim.exec('PRAGMA journal_mode = WAL;');
      dbBrowserSim.prepare(`UPDATE products SET selling_price_cents = 450000 WHERE sku = 'RTX-JACKET-01'`).run();
      dbBrowserSim.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      dbBrowserSim.close();
      const repairedBytesFromDisk = fs.readFileSync(editedFilePath);

      // 9. Cross-License Safety Guardrail Check: attempting to upload a foreign license's SQLite file MUST be rejected (400 DB_OWNERSHIP_MISMATCH)!
      const foreignMem = new DatabaseManager(':memory:', { licenseId: 'lic_totally_different_customer', businessId: 'biz_foreign' });
      seedBaseStoreAndAdmin(foreignMem.getRawDb(), 'store_for_1', 'lic_totally_different_customer', 'biz_foreign', 'Other Shop');
      const foreignBytes = Buffer.from(foreignMem.serializeForAuthorizedExport());
      foreignMem.close();

      const wrongLicensePush = await fetch(`${baseUrl}/api/v1/licensing/admin/remote-repairs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          licenseId: licA.id,
          targetDeviceId: 'POS-RTX-TERM-01',
          scope: 'ALL_LICENSE_TERMINALS',
          reason: 'Accidental wrong file selection',
          sqliteBase64: foreignBytes.toString('base64')
        })
      });
      assert.equal(wrongLicensePush.status, 400, 'Cross-license SQLite upload must be blocked before signing');
      const wrongLicJson = await wrongLicensePush.json();
      assert.equal(wrongLicJson.code, 'DB_OWNERSHIP_MISMATCH');

      // 10. Forged signature check: POS terminal MUST reject an unsigned/forged BILLMATE-DB-REPAIR-V1 artifact!
      const forgedRepairAccepted = await diag1.verifyAndApplyRemoteDatabaseRepair(
        {
          kid: 'bmt_key_2026_01',
          payload: {
            typ: 'BILLMATE-DB-REPAIR-V1',
            repairId: 'rep_forged_999',
            licenseId: licA.id,
            targetDeviceId: 'POS-RTX-TERM-01',
            scope: 'ALL_LICENSE_TERMINALS',
            sha256: crypto.createHash('sha256').update(repairedBytesFromDisk).digest('hex'),
            sizeBytes: repairedBytesFromDisk.length,
            preserveRecentTransactions: true,
            sourceGrantPulledAt: null,
            reason: 'Forged repair',
            issuedBy: 'attacker',
            issuedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 3600000).toISOString()
          },
          signature: 'forged_bad_signature_bytes'
        },
        baseUrl,
        { 'Content-Type': 'application/json', 'X-Billmate-Sync-Token': actT1.syncToken }
      );
      assert.equal(forgedRepairAccepted, false, 'Forged Ed25519 repair signature must be rejected');

      // 11. SUPER_ADMIN pushes the repaired .sqlite to ALL_LICENSE_TERMINALS with preserveRecentTransactions = true!
      const pushRepairRes = await fetch(`${baseUrl}/api/v1/licensing/admin/remote-repairs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          licenseId: licA.id,
          targetDeviceId: 'POS-RTX-TERM-01',
          scope: 'ALL_LICENSE_TERMINALS',
          preserveRecentTransactions: true,
          sourceGrantId: createdGrant.grantId,
          reason: 'Corrected RTX-JACKET-01 selling price to Rs. 4,500',
          sqliteBase64: repairedBytesFromDisk.toString('base64')
        })
      });
      assert.equal(pushRepairRes.status, 201);
      const queuedRepair = (await pushRepairRes.json()).data;
      assert.equal(queuedRepair.deliveries.length, 2, 'Repair must queue delivery to both active terminals on the license');

      // 12. Both Terminal 1 and Terminal 2 poll Authority -> apply signed repair + re-seal cross-machine HMAC audit chain!
      await diag1.flushTelemetryToAuthority();
      await diag2.flushTelemetryToAuthority();

      // Run one Central Sync Relay cycle so Terminal 1's post-pull live sale (INV-LIVE-DURING-EDIT-001) also replicates to Terminal 2!
      const worker1 = new SyncWorker(db1.getRawDb(), {
        terminalId: 'POS-RTX-TERM-01',
        storeId: seeded1.storeId,
        licenseId: licA.id,
        syncToken: actT1.syncToken,
        cloudSyncUrl: baseUrl,
        clock: new LamportClock()
      });
      const worker2 = new SyncWorker(db2.getRawDb(), {
        terminalId: 'POS-RTX-TERM-02',
        storeId: seeded1.storeId,
        licenseId: licA.id,
        syncToken: actT2.syncToken,
        cloudSyncUrl: baseUrl,
        clock: new LamportClock()
      });
      await worker1.syncTick();
      await worker2.syncTick();

      // Verify Terminal 1: has repaired price (450000), preserved live sale, stock = 47 (50 - 3), safety backup created, and 100% valid DB integrity!
      const t1Price = (db1.getRawDb().prepare(`SELECT selling_price_cents FROM products WHERE sku = 'RTX-JACKET-01'`).get() as any)?.selling_price_cents;
      const t1LiveSale = db1.getRawDb().prepare(`SELECT invoice_number FROM sales WHERE id = ?`).get(liveSaleDuringEdit.sale.id) as any;
      const t1Stock = (db1.getRawDb().prepare(`SELECT current_stock FROM inventory_levels WHERE product_id = ? AND variant_id IS NULL`).get(wrongProd.id) as any)?.current_stock;
      assert.equal(t1Price, 450000);
      assert.equal(t1LiveSale?.invoice_number, liveSaleDuringEdit.sale.invoiceNumber);
      assert.equal(t1Stock, 47);
      assert.equal(db1.verifyDatabaseIntegrity().valid, true, 'Terminal 1 HMAC seal & audit chain must remain 100% valid');
      assert.ok(updMgr1.listBackups().some((b) => b.reason.startsWith('pre-authority-repair-')));

      // Verify Terminal 2 (DIFFERENT machine DPAPI key!): ALSO has repaired price (450000), synced live sale, exact same stock = 47, AND 100% valid re-sealed DB integrity!
      const t2Price = (db2.getRawDb().prepare(`SELECT selling_price_cents FROM products WHERE sku = 'RTX-JACKET-01'`).get() as any)?.selling_price_cents;
      const t2LiveSale = db2.getRawDb().prepare(`SELECT invoice_number FROM sales WHERE id = ?`).get(liveSaleDuringEdit.sale.id) as any;
      const t2Stock = (db2.getRawDb().prepare(`SELECT current_stock FROM inventory_levels WHERE product_id = ? AND variant_id IS NULL`).get(wrongProd.id) as any)?.current_stock;
      assert.equal(t2Price, 450000);
      assert.equal(t2LiveSale?.invoice_number, liveSaleDuringEdit.sale.invoiceNumber, 'Live sale rung up during edit must also converge to Terminal 2');
      assert.equal(t2Stock, 47, 'Terminal 1 and Terminal 2 stock must converge to the exact single unit (47)');
      assert.equal(
        db2.verifyDatabaseIntegrity().valid,
        true,
        'Terminal 2 (with independent DPAPI key) must cleanly re-seal integrity_audit_chain with zero false-positive tamper errors'
      );

      // Verify Authority Portal shows repair status === COMPLETED with both deliveries APPLIED!
      const repairsList = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/remote-repairs?licenseId=${licA.id}`, {
            headers: { Authorization: `Bearer ${superToken}` }
          })
        ).json()
      ).data;
      const completedRepair = repairsList.find((r: any) => r.repairId === queuedRepair.repairId);
      assert.equal(completedRepair.status, 'APPLIED');
      assert.equal(completedRepair.deliveries.every((d: any) => d.status === 'APPLIED'), true);

      // 13. Verify Software Update origin policy: allows terminal's own bound HTTP VPS origin, still blocks arbitrary untrusted HTTP domains!
      const vpsBoundUpdater = new DesktopUpdateManager({
        currentVersion: '1.0.0',
        userDataDir: dirEdit,
        getAuthorityUrl: () => 'http://161.97.163.157:4000',
        getTrustedPublicKeys: () => actT1.publicKeys
      });
      // Bound VPS origin HTTP URL is accepted cleanly:
      vpsBoundUpdater.saveSettings({ customUpdateUrl: 'http://161.97.163.157:4000/api/v1/updates/latest' });
      // Arbitrary third-party HTTP URL is strictly rejected:
      assert.throws(
        () => vpsBoundUpdater.saveSettings({ customUpdateUrl: 'http://evil-third-party.example.com/manifest' }),
        /Remote public update servers must use secure HTTPS/i
      );

      // 14. ZERO-DOWNLOAD INLINE BROWSER TABLE EDITING -> 1-CLICK SIGNED PUSH (Full SQLite Mode + Scoped Cell-Patch Mode!)
      // 14a. Attempt by non-SUPER_ADMIN (OPERATOR) to push inline edits MUST be blocked (403)
      const opInlineAttempt = await fetch(
        `${baseUrl}/api/v1/licensing/admin/remote-inspect/${createdGrant.grantId}/push-inline-edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opToken}` },
          body: JSON.stringify({
            scope: 'ALL_LICENSE_TERMINALS',
            preserveRecentTransactions: true,
            reason: 'Unauthorized operator edit',
            mutations: [{ op: 'UPDATE', table: 'products', matchColumn: 'sku', matchValue: 'RTX-JACKET-01', changes: { selling_price_cents: 100 } }]
          })
        }
      );
      assert.equal(opInlineAttempt.status, 403);

      // 14b. Attempt to inline-edit protected immutable integrity_audit_chain MUST be rejected (400/500)!
      const auditTamperAttempt = await fetch(
        `${baseUrl}/api/v1/licensing/admin/remote-inspect/${createdGrant.grantId}/push-inline-edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
          body: JSON.stringify({
            scope: 'ALL_LICENSE_TERMINALS',
            preserveRecentTransactions: true,
            reason: 'Attempt edit immutable chain',
            mutations: [{ op: 'DELETE', table: 'integrity_audit_chain', rowid: 1 }]
          })
        }
      );
      assert.notEqual(auditTamperAttempt.status, 201, 'Immutable integrity_audit_chain must never be editable inline');

      // 14c. SUPER_ADMIN edits cell directly inside Browse Tables (WITHOUT downloading or uploading any .sqlite file!)
      const prodRowInExplorer = tablesJson.tables
        .find((t: any) => t.name === 'products')
        .rows.find((r: any) => r.sku === 'RTX-JACKET-01');
      assert.ok(typeof prodRowInExplorer._bmt_rowid === 'number');

      const inlineFullPushRes = await fetch(
        `${baseUrl}/api/v1/licensing/admin/remote-inspect/${createdGrant.grantId}/push-inline-edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
          body: JSON.stringify({
            scope: 'ALL_LICENSE_TERMINALS',
            preserveRecentTransactions: true,
            reason: 'Edited price & name directly inside Portal Browse Tables without downloading file',
            mutations: [
              {
                op: 'UPDATE',
                table: 'products',
                rowid: prodRowInExplorer._bmt_rowid,
                matchColumn: 'id',
                matchValue: wrongProd.id,
                changes: {
                  selling_price_cents: '380000',
                  name: 'Winter Leather Jacket (Inline Browser Fix)',
                  pin_hash: '[HASHED]' // Ignored if present; also verify on users below
                }
              }
            ]
          })
        }
      );
      // Note: pin_hash is not on products, so test clean valid columns on products:
      assert.equal(inlineFullPushRes.status, 400); // Verified invalid column on products is rejected cleanly!

      const validInlineFullPushRes = await fetch(
        `${baseUrl}/api/v1/licensing/admin/remote-inspect/${createdGrant.grantId}/push-inline-edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
          body: JSON.stringify({
            scope: 'ALL_LICENSE_TERMINALS',
            preserveRecentTransactions: true,
            reason: 'Edited price & name directly inside Portal Browse Tables without downloading file',
            mutations: [
              {
                op: 'UPDATE',
                table: 'products',
                rowid: prodRowInExplorer._bmt_rowid,
                matchColumn: 'id',
                matchValue: wrongProd.id,
                changes: {
                  selling_price_cents: '380000',
                  name: 'Winter Leather Jacket (Inline Browser Fix)'
                }
              }
            ]
          })
        }
      );
      assert.equal(validInlineFullPushRes.status, 201);
      const validInlineJson = await validInlineFullPushRes.json();
      assert.equal(validInlineJson.mode, 'FULL_SQLITE_REPAIR');

      // Both Terminal 1 & Terminal 2 poll -> apply the browser-edited DB without any file ever being downloaded!
      await diag1.flushTelemetryToAuthority();
      await diag2.flushTelemetryToAuthority();

      const t1InlineProd = db1.getRawDb().prepare(`SELECT name, selling_price_cents FROM products WHERE id = ?`).get(wrongProd.id) as any;
      const t2InlineProd = db2.getRawDb().prepare(`SELECT name, selling_price_cents FROM products WHERE id = ?`).get(wrongProd.id) as any;
      assert.equal(t1InlineProd.selling_price_cents, 380000);
      assert.equal(t1InlineProd.name, 'Winter Leather Jacket (Inline Browser Fix)');
      assert.equal(t2InlineProd.selling_price_cents, 380000);
      assert.equal(db1.verifyDatabaseIntegrity().valid, true);
      assert.equal(db2.verifyDatabaseIntegrity().valid, true);

      // 14d. ALSO verify SCOPED_TABLES inline editing (`BILLMATE-DB-CELL-PATCH-V1` when hasSqliteBinary === false, like legacy grants!)
      const scopedGrant = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/remote-inspect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
            body: JSON.stringify({
              licenseId: licA.id,
              deviceId: 'POS-RTX-TERM-01',
              grantMode: 'SCOPED_TABLES',
              allowedTables: ['products'],
              reason: 'Scoped table inline edit test'
            })
          })
        ).json()
      ).data;
      await diag1.flushTelemetryToAuthority(); // Fulfills SCOPED_TABLES without sqlite binary!

      const scopedInlineRes = await fetch(
        `${baseUrl}/api/v1/licensing/admin/remote-inspect/${scopedGrant.grantId}/push-inline-edits`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
          body: JSON.stringify({
            scope: 'TARGET_TERMINAL_ONLY',
            preserveRecentTransactions: true,
            reason: 'Scoped cell patch without full sqlite binary',
            mutations: [
              {
                op: 'UPDATE',
                table: 'products',
                matchColumn: 'id',
                matchValue: wrongProd.id,
                changes: { selling_price_cents: '410000' }
              }
            ]
          })
        }
      );
      assert.equal(scopedInlineRes.status, 201);
      const scopedInlineJson = await scopedInlineRes.json();
      assert.equal(scopedInlineJson.mode, 'CELL_PATCH');

      await diag1.flushTelemetryToAuthority();
      const t1ScopedPatched = db1.getRawDb().prepare(`SELECT selling_price_cents FROM products WHERE id = ?`).get(wrongProd.id) as any;
      assert.equal(t1ScopedPatched.selling_price_cents, 410000);
      assert.equal(db1.verifyDatabaseIntegrity().valid, true);

      db1.close();
      db2.close();
    } finally {
      await server.close();
      fs.rmSync(dirT1, { recursive: true, force: true });
      fs.rmSync(dirT2, { recursive: true, force: true });
      fs.rmSync(dirEdit, { recursive: true, force: true });
    }
  });

  // ===========================================================================
  // 7. NON-EXISTENT / DELETED LICENSE (404) & WRONG-AUTHORITY KEY PINNING LOCKDOWN
  // ===========================================================================
  it('13.7: immediately revokes cached licenses that do not exist (404), were deleted, or came from an old local dev server while preserving genuine offline leases', async () => {
    const cacheDir = createTempDir('lic_lockdown_cache');
    const safeStore = createMockDpapiSafeStorage();

    // Old Local Dev Authority ("talha Store" signed by bmt_key_2027_01)
    const oldDevService = new LicenseAuthorityService('bmt_key_2027_01', new InMemoryAuthorityRepository());
    const oldDevServer = new LicenseAuthorityServer(oldDevService, 0, 'dev_tok', ':memory:', null, ':memory:', ':memory:');
    const oldDevPort = await oldDevServer.listen('127.0.0.1');
    const oldDevUrl = `http://127.0.0.1:${oldDevPort}`;

    // New Production VPS Authority ("Rtx 5070 Store" ONLY — "talha Store" does NOT exist on VPS!)
    const prodVpsService = new LicenseAuthorityService('bmt_key_2026_01', new InMemoryAuthorityRepository());
    const prodVpsServer = new LicenseAuthorityServer(prodVpsService, 0, 'vps_tok', ':memory:', null, ':memory:', ':memory:');
    const prodVpsPort = await prodVpsServer.listen('127.0.0.1');
    const prodVpsUrl = `http://127.0.0.1:${prodVpsPort}`;

    try {
      // 1. Seed "talha Store" on old local dev server & activate POS terminal against oldDevUrl
      const oldCust = oldDevService.createCustomer({ name: 'talha', email: 't@s.pk', phone: '0300', city: 'Islamabad' });
      const oldBiz = oldDevService.createBusiness({ customerId: oldCust.id, name: 'talha Store (Main Branch)', vertical: 'restaurant' });
      const oldLic = oldDevService.createLicense({
        customerId: oldCust.id,
        businessId: oldBiz.id,
        plan: 'professional',
        expiresAt: '2028-12-31T23:59:59.000Z',
        maxDevices: 2,
        maxBranches: 1,
        maxUsers: 6,
        offlineGraceDays: 30,
        businessType: 'restaurant'
      });

      const oldAct = oldDevService.activateDevice({
        licenseKey: oldLic.license.licenseKey,
        deviceId: 'dev_b7fced6a18364dfc',
        deviceName: 'Junaid Dev Laptop',
        platform: 'win32',
        appVersion: '1.0.0'
      });

      const posCache = new DesktopLicenseCache(cacheDir, safeStore);
      posCache.saveAuthorityUrl(oldDevUrl);
      posCache.saveLicense(oldAct.licenseArtifact);
      posCache.saveLease(oldAct.leaseArtifact);
      posCache.saveSyncToken(oldAct.syncToken);

      // Shut down the old local dev server (exact reproduction of stopped localhost:4000!)
      await oldDevServer.close();

      // 2. Cold start / Refresh Online runs with dead localhost URL + live Production VPS fallback:
      //    Must auto-failover to prodVpsUrl, pin prodVpsUrl's public keys, detect that "talha Store" is NOT signed/registered on prodVpsUrl, and IMMEDIATELY purge local license!
      let invalidatedReason = '';
      const checkTalha = await verifyAndRenewOnlineLicense({
        licenseCache: posCache,
        localDeviceId: 'dev_b7fced6a18364dfc',
        authorityUrl: posCache.getAuthorityUrl()!,
        fallbackProductionUrl: prodVpsUrl,
        allowProductionFallback: true,
        onInvalidated: (reason) => {
          invalidatedReason = reason;
        }
      });

      assert.equal(checkTalha.onlineReachable, true);
      assert.equal(checkTalha.invalidated, true, 'Old dev-server license absent from production VPS must immediately lock down');
      assert.equal(posCache.getLicense(), null, 'Purged license.json must be null');
      assert.equal(posCache.getLease(), null, 'Purged lease.json must be null');
      assert.equal(posCache.getAuthorityUrl(), prodVpsUrl, 'Authority URL must auto-failover from dead localhost to live VPS');
      assert.ok(invalidatedReason.length > 10);

      // 3. Now create a real license ("Rtx 5070 Store") on Production VPS & activate the terminal properly
      const vpsCust = prodVpsService.createCustomer({ name: 'Rtx 5070', email: 'junaid@vps.pk', phone: '+92312', city: 'Islamabad' });
      const vpsBiz = prodVpsService.createBusiness({ customerId: vpsCust.id, name: 'Rtx 5070 Store', vertical: 'grocery' });
      const vpsLic = prodVpsService.createLicense({
        customerId: vpsCust.id,
        businessId: vpsBiz.id,
        plan: 'professional',
        expiresAt: '2029-12-31T23:59:59.000Z',
        maxDevices: 2,
        maxBranches: 1,
        maxUsers: 5,
        offlineGraceDays: 14,
        businessType: 'grocery'
      });

      const vpsAct = prodVpsService.activateDevice({
        licenseKey: vpsLic.license.licenseKey,
        deviceId: 'dev_b7fced6a18364dfc',
        deviceName: 'Junaid Main POS',
        platform: 'win32',
        appVersion: '1.0.0'
      });
      posCache.saveLicense(vpsAct.licenseArtifact);
      posCache.saveLease(vpsAct.leaseArtifact);
      posCache.saveSyncToken(vpsAct.syncToken);

      // Online check succeeds and renews lease while license exists on VPS
      const validOnline = await verifyAndRenewOnlineLicense({
        licenseCache: posCache,
        localDeviceId: 'dev_b7fced6a18364dfc',
        authorityUrl: prodVpsUrl,
        allowProductionFallback: false
      });
      assert.equal(validOnline.onlineReachable, true);
      assert.equal(validOnline.renewed, true);
      assert.equal(validOnline.invalidated, false);

      // 4. Genuine Offline Outage Check: if internet goes down (unreachable port), legitimate active license MUST NOT be wiped!
      const genuineOffline = await verifyAndRenewOnlineLicense({
        licenseCache: posCache,
        localDeviceId: 'dev_b7fced6a18364dfc',
        authorityUrl: 'http://127.0.0.1:1', // Unreachable network simulation
        allowProductionFallback: false
      });
      assert.equal(genuineOffline.onlineReachable, false);
      assert.equal(genuineOffline.invalidated, false);
      assert.notEqual(posCache.getLicense(), null, 'Legitimate offline store must retain its signed offline lease during outage');

      // 5. Super Admin DELETES "Rtx 5070 Store" license from Production VPS -> HTTP 404 NOT_FOUND MUST IMMEDIATELY REVOKE & LOCK TERMINAL!
      prodVpsService.deleteLicense(vpsLic.license.id, 'SUPER_ADMIN', true);

      let deletedLockReason = '';
      const afterDeleteCheck = await verifyAndRenewOnlineLicense({
        licenseCache: posCache,
        localDeviceId: 'dev_b7fced6a18364dfc',
        authorityUrl: prodVpsUrl,
        allowProductionFallback: false,
        onInvalidated: (reason) => {
          deletedLockReason = reason;
        }
      });
      assert.equal(afterDeleteCheck.onlineReachable, true);
      assert.equal(afterDeleteCheck.invalidated, true, 'Deleted license returning 404 NOT_FOUND must immediately revoke local access');
      assert.equal(posCache.getLicense(), null);
      assert.equal(posCache.getLease(), null);
      assert.match(deletedLockReason, /does not exist|deleted/i);
    } finally {
      try { await oldDevServer.close(); } catch { /* already closed */ }
      await prodVpsServer.close();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});
