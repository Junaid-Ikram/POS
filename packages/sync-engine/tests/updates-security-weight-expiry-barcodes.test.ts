import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseManager } from '../../database/src/connection.ts';
import { ProductRepository } from '../../database/src/repositories/product.repository.ts';
import { InventoryRepository } from '../../database/src/repositories/inventory.repository.ts';
import { SaleRepository } from '../../database/src/repositories/sale.repository.ts';
import { ShiftRepository } from '../../database/src/repositories/shift.repository.ts';
import { PaymentMethod } from '../../shared-types/src/index.ts';
import {
  BarcodeParser,
  computeEan13CheckDigit,
  encodeBarcodeBars,
  generateValidEan13Barcode,
  isValidEan13,
  renderBarcodeSvgMarkup
} from '../../domain/src/index.ts';
import {
  InMemoryAuthorityRepository,
  LicenseAuthorityService
} from '../../licensing-core/src/index.ts';
import { LicenseAuthorityServer } from '../../../apps/license-authority/server/src/server.ts';
import { DesktopUpdateManager } from '../../../apps/desktop-pos/electron/updater/update-manager.ts';

function createTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `billmate_feat7_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe('7-Part Required Updates: Updater, Violations Delete, Weight Scale, Expiry Alerts, Barcodes & EXE Download', () => {
  it('1 & 7. Streaming binary .exe update upload, Ed25519 update-fetch + download verification, and SUPER_ADMIN-only .exe download', async () => {
    const updatesDir = createTempDir('authority_updates');
    const posUserDataDir = createTempDir('pos_userdata');
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const server = new LicenseAuthorityServer(
      service,
      0,
      'bmt_admin_secret_token_2026',
      ':memory:',
      updatesDir,
      ':memory:',
      ':memory:'
    );
    const port = await server.listen('127.0.0.1');
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Setup SUPER_ADMIN + create OPERATOR + AUDITOR accounts
      const setupRes = await fetch(`${baseUrl}/api/v1/licensing/admin/auth/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'junaid_super',
          fullName: 'Junaid Super Admin',
          password: 'SuperAdminPassword!2026'
        })
      });
      assert.equal(setupRes.status, 201);
      const superToken = (await setupRes.json()).data.token as string;

      await fetch(`${baseUrl}/api/v1/licensing/admin/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          username: 'ops_user',
          fullName: 'Operator Staff',
          password: 'OperatorPassword!2026',
          role: 'OPERATOR'
        })
      });
      const operatorToken = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'ops_user', password: 'OperatorPassword!2026' })
          })
        ).json()
      ).data.token as string;

      await fetch(`${baseUrl}/api/v1/licensing/admin/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          username: 'aud_user',
          fullName: 'Read Only Auditor',
          password: 'AuditorPassword!2026',
          role: 'AUDITOR'
        })
      });
      const auditorToken = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'aud_user', password: 'AuditorPassword!2026' })
          })
        ).json()
      ).data.token as string;

      // 2. Stream a realistic multi-megabyte .exe binary via POST /admin/updates/upload-binary (zero base64 JSON!)
      const fakeExePayload = Buffer.concat([
        Buffer.from('MZ_BILLMATE_NSIS_INSTALLER_HEADER_V1.0.1_'),
        crypto.randomBytes(256 * 1024) // 256 KB binary stream
      ]);
      const expectedSha256 = crypto.createHash('sha256').update(fakeExePayload).digest('hex');

      // OPERATOR must be denied publishing updates (403)
      const opUploadAttempt = await fetch(
        `${baseUrl}/api/v1/licensing/admin/updates/upload-binary?version=1.0.1&channel=stable&fileName=${encodeURIComponent('Billmate POS Setup 1.0.1.exe')}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${operatorToken}`,
            'Content-Type': 'application/octet-stream'
          },
          body: fakeExePayload
        }
      );
      assert.equal(opUploadAttempt.status, 403);

      // SUPER_ADMIN streams binary release v1.0.1
      const uploadRes = await fetch(
        `${baseUrl}/api/v1/licensing/admin/updates/upload-binary?version=1.0.1&channel=stable&fileName=${encodeURIComponent('Billmate POS Setup 1.0.1.exe')}&summary=${encodeURIComponent('Streaming OTA update & sticker printing')}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${superToken}`,
            'Content-Type': 'application/octet-stream'
          },
          body: fakeExePayload
        }
      );
      assert.equal(uploadRes.status, 201);
      const uploadJson = await uploadRes.json();
      assert.equal(uploadJson.data.version, '1.0.1');
      assert.equal(uploadJson.data.sha256, expectedSha256);
      assert.equal(uploadJson.data.hasInstallerBinary, true);

      // 3. Verify Requirement 7: EXE Download strictly restricted to SUPER_ADMIN
      const unauthInfo = await fetch(`${baseUrl}/api/v1/licensing/admin/installer/info`);
      assert.equal(unauthInfo.status, 401);
      const unauthDl = await fetch(`${baseUrl}/api/v1/licensing/admin/installer/download`);
      assert.equal(unauthDl.status, 401);

      const audDl = await fetch(`${baseUrl}/api/v1/licensing/admin/installer/download`, {
        headers: { Authorization: `Bearer ${auditorToken}` }
      });
      assert.equal(audDl.status, 403);

      const opDl = await fetch(`${baseUrl}/api/v1/licensing/admin/installer/download`, {
        headers: { Authorization: `Bearer ${operatorToken}` }
      });
      assert.equal(opDl.status, 403);

      const superInfoRes = await fetch(`${baseUrl}/api/v1/licensing/admin/installer/info`, {
        headers: { Authorization: `Bearer ${superToken}` }
      });
      assert.equal(superInfoRes.status, 200);
      const superInfoJson = await superInfoRes.json();
      assert.equal(superInfoJson.data.available, true);
      assert.equal(superInfoJson.data.version, '1.0.1');
      assert.equal(superInfoJson.data.sha256, expectedSha256);

      const superDlRes = await fetch(`${baseUrl}/api/v1/licensing/admin/installer/download?version=1.0.1`, {
        headers: { Authorization: `Bearer ${superToken}` }
      });
      assert.equal(superDlRes.status, 200);
      assert.equal(superDlRes.headers.get('x-billmate-sha256'), expectedSha256);
      const downloadedBytes = Buffer.from(await superDlRes.arrayBuffer());
      assert.equal(downloadedBytes.length, fakeExePayload.length);
      assert.equal(
        crypto.createHash('sha256').update(downloadedBytes).digest('hex'),
        expectedSha256,
        'Downloaded SUPER_ADMIN .exe binary must match exact SHA-256 checksum'
      );

      // 4. Verify Requirement 1: DesktopUpdateManager end-to-end checkForUpdates (with failover) + downloadUpdate + Ed25519 & SHA-256 verification
      const updateMgr = new DesktopUpdateManager({
        currentVersion: '1.0.0',
        userDataDir: posUserDataDir,
        getAuthorityUrl: () => baseUrl,
        // Even if an old unreachable custom URL was left saved, failover to bound Authority URL must succeed!
        resolveAuthorityUrl: async () => baseUrl,
        getTrustedPublicKeys: () => service.getTrustedPublicKeyRegistry()
      });
      updateMgr.saveSettings({ customUpdateUrl: 'http://127.0.0.1:59999' });

      const checkSnap = await updateMgr.checkForUpdates({ manual: true });
      assert.equal(checkSnap.phase, 'available');
      assert.equal(checkSnap.updateAvailable, true);
      assert.equal(checkSnap.latestVersion, '1.0.1');
      assert.equal(checkSnap.verifiedSignature, true);
      assert.equal(checkSnap.feedEndpointUrl, baseUrl);

      const dlSnap = await updateMgr.downloadUpdate();
      assert.equal(dlSnap.phase, 'downloaded');
      assert.equal(dlSnap.verifiedSha256, true);
      assert.equal(dlSnap.verifiedSignature, true);
      assert.ok(dlSnap.stagedInstallerPath && fs.existsSync(dlSnap.stagedInstallerPath));
      const stagedSha = crypto
        .createHash('sha256')
        .update(fs.readFileSync(dlSnap.stagedInstallerPath!))
        .digest('hex');
      assert.equal(stagedSha, expectedSha256);
    } finally {
      await server.close();
      fs.rmSync(updatesDir, { recursive: true, force: true });
      fs.rmSync(posUserDataDir, { recursive: true, force: true });
    }
  });

  it('2. Security violations NEVER auto-delete on read/view, reject OPERATOR/AUDITOR deletes, and delete ONLY on explicit SUPER_ADMIN action with tombstone protection', async () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const server = new LicenseAuthorityServer(
      service,
      0,
      'bmt_admin_secret_token_2026',
      ':memory:',
      null,
      ':memory:',
      ':memory:'
    );
    const port = await server.listen('127.0.0.1');
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const superToken = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/auth/setup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: 'super_sec',
              fullName: 'Root Security Admin',
              password: 'RootSecurityPass!2026'
            })
          })
        ).json()
      ).data.token as string;

      await fetch(`${baseUrl}/api/v1/licensing/admin/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          username: 'operator_sec',
          fullName: 'Support Operator',
          password: 'OperatorSecPass!2026',
          role: 'OPERATOR'
        })
      });
      const operatorToken = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'operator_sec', password: 'OperatorSecPass!2026' })
          })
        ).json()
      ).data.token as string;

      // Report 3 security violations from POS terminals
      for (const id of ['sec_test_1', 'sec_test_2', 'sec_test_3']) {
        const rep = await fetch(`${baseUrl}/api/v1/diagnostics/security-events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id,
            terminalId: 'dev_terminal_01',
            appVersion: '1.0.0',
            violationType: 'LICENSE_INVALIDATED_BY_AUTHORITY',
            severity: 'HIGH',
            message: `Violation ${id}`
          })
        });
        assert.ok(rep.status === 200 || rep.status === 201);
      }

      // Read/View security violations 3 consecutive times -> MUST NEVER auto-delete or mutate!
      for (let readPass = 0; readPass < 3; readPass++) {
        const listRes = await fetch(`${baseUrl}/api/v1/licensing/admin/security-events`, {
          headers: { Authorization: `Bearer ${superToken}` }
        });
        assert.equal(listRes.status, 200);
        const rows = (await listRes.json()).data as any[];
        assert.equal(rows.length, 3, `Security violations must NOT auto-delete on read pass #${readPass + 1}`);
      }

      // OPERATOR cannot delete security violations (403 FORBIDDEN)
      const opDel = await fetch(`${baseUrl}/api/v1/licensing/admin/security-events/sec_test_1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${operatorToken}` }
      });
      assert.equal(opDel.status, 403);

      // SUPER_ADMIN explicitly deletes single violation sec_test_1
      const singleDel = await fetch(`${baseUrl}/api/v1/licensing/admin/security-events/sec_test_1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${superToken}` }
      });
      assert.equal(singleDel.status, 200);

      const afterSingle = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/security-events`, {
            headers: { Authorization: `Bearer ${superToken}` }
          })
        ).json()
      ).data as any[];
      assert.equal(afterSingle.length, 2);
      assert.equal(afterSingle.some((r) => r.id === 'sec_test_1'), false);

      // Duplicate telemetry retry from an offline terminal trying to re-send deleted sec_test_1 MUST be blocked by tombstone!
      await fetch(`${baseUrl}/api/v1/diagnostics/security-events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'sec_test_1',
          terminalId: 'dev_terminal_01',
          appVersion: '1.0.0',
          violationType: 'LICENSE_INVALIDATED_BY_AUTHORITY',
          severity: 'HIGH',
          message: 'Delayed retry of deleted violation'
        })
      });
      const afterRetry = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/security-events`, {
            headers: { Authorization: `Bearer ${superToken}` }
          })
        ).json()
      ).data as any[];
      assert.equal(afterRetry.length, 2, 'Deleted violation ID must stay tombstoned against telemetry retries');

      // SUPER_ADMIN bulk-deletes remaining 2 violations
      const bulkDel = await fetch(`${baseUrl}/api/v1/licensing/admin/security-events/bulk-delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({ ids: ['sec_test_2', 'sec_test_3'] })
      });
      assert.equal(bulkDel.status, 200);
      const bulkJson = await bulkDel.json();
      assert.equal(bulkJson.data.deletedCount, 2);

      const finalRows = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/security-events`, {
            headers: { Authorization: `Bearer ${superToken}` }
          })
        ).json()
      ).data as any[];
      assert.equal(finalRows.length, 0);
    } finally {
      await server.close();
    }
  });

  it('3, 4, 5 & 6. Grocery weight modes (1 kg, 500 g, Custom Weight), Product Expiry persistence & notifications, On-Demand EAN-13 generation, and Vector SVG sticker rendering', () => {
    const dbMgr = new DatabaseManager(':memory:');
    dbMgr.seedDemoData();
    const rawDb = dbMgr.getRawDb();
    // Clear demo default store tax so weight unit prices map 1:1 to payable cents in this unit test
    rawDb.prepare('UPDATE store_settings SET default_tax_rate_id = NULL').run();
    const prodRepo = new ProductRepository(rawDb);
    const invRepo = new InventoryRepository(rawDb);
    const saleRepo = new SaleRepository(dbMgr);
    const shiftRepo = new ShiftRepository(rawDb);

    try {
      const storeRow = rawDb.prepare('SELECT id FROM stores LIMIT 1').get() as { id: string };
      const userRow = rawDb.prepare('SELECT id FROM users LIMIT 1').get() as { id: string };
      const storeId = storeRow.id;
      const userId = userRow.id;
      const shift = shiftRepo.ensureDefaultOpenShift(storeId, 'REG-01', userId);

      // --- Feature 5: On-Demand Unique EAN-13 Barcode Generation ---
      const generatedCodes = new Set<string>();
      for (let i = 0; i < 25; i++) {
        const bc = prodRepo.generateUniqueBarcode(storeId);
        assert.equal(bc.length, 13, 'Generated barcode must be 13 digits');
        assert.equal(isValidEan13(bc), true, 'Generated barcode must pass modulo-10 EAN-13 checksum');
        assert.equal(BarcodeParser.validateEAN13Checksum(bc), true);
        const parsed = BarcodeParser.parse(bc);
        assert.equal(parsed.type, 'STANDARD_EAN13', 'Must parse as standard product EAN-13, not scale PLU');
        assert.equal(generatedCodes.has(bc), false, 'Every generated barcode must be unique');
        generatedCodes.add(bc);
      }

      // Create an unbarcoded loose commodity (barcode initially equals SKU) then assign a generated barcode on demand!
      const looseWheat = prodRepo.createProduct({
        storeId,
        sku: 'SKU-WHEAT-LOOSE',
        barcode: 'SKU-WHEAT-LOOSE',
        name: 'Chakki Whole Wheat Atta (Loose)',
        unit: 'KG' as any,
        isWeighingScale: true,
        costPriceCents: 11500,
        sellingPriceCents: 14000,
        initialStock: 50
      } as any);
      const linkedWheat = prodRepo.assignGeneratedBarcodeToProduct(looseWheat.id, storeId);
      assert.equal(linkedWheat.barcode.length, 13);
      assert.equal(isValidEan13(linkedWheat.barcode), true);
      const foundByNewBc = prodRepo.findByBarcode(linkedWheat.barcode, storeId);
      assert.ok(foundByNewBc);
      assert.equal(foundByNewBc!.id, looseWheat.id);

      // --- Feature 6: Vector SVG Barcode Sticker Rendering (EAN-13 & Code-128B) ---
      const eanSvg = renderBarcodeSvgMarkup(linkedWheat.barcode, { height: 40, showText: true });
      assert.ok(eanSvg.startsWith('<svg') && eanSvg.endsWith('</svg>'));
      assert.ok(eanSvg.includes('<rect'), 'EAN-13 SVG must contain crisp vector bar rects');
      assert.equal(encodeBarcodeBars(linkedWheat.barcode).format, 'EAN13');
      assert.equal(encodeBarcodeBars(linkedWheat.barcode).modules.length, 95, 'Standard EAN-13 has 95 modules');

      const code128Svg = renderBarcodeSvgMarkup('SKU-RICE-500G', { height: 36, showText: true });
      assert.ok(code128Svg.includes('SKU-RICE-500G'));
      assert.equal(encodeBarcodeBars('SKU-RICE-500G').format, 'CODE128B');

      // --- Feature 3: Weight Modes (1 kg fixed, 500 g fixed, Custom Weight 0.750 kg) ---
      const rice1Kg = prodRepo.createProduct({
        storeId,
        sku: 'GRC-RICE-1KG',
        barcode: prodRepo.generateUniqueBarcode(storeId),
        name: 'Super Basmati Rice 1kg Pack',
        unit: 'KG' as any,
        isWeighingScale: false,
        costPriceCents: 28000,
        sellingPriceCents: 35000, // Rs. 350 per 1 kg
        initialStock: 20
      } as any);

      const spice500g = prodRepo.createProduct({
        storeId,
        sku: 'GRC-HALDI-500G',
        barcode: prodRepo.generateUniqueBarcode(storeId),
        name: 'Pure Turmeric Powder 500g',
        unit: '500G' as any,
        isWeighingScale: false,
        costPriceCents: 18000,
        sellingPriceCents: 24000, // Rs. 240 per 500 g pack
        initialStock: 15
      } as any);

      // Sell 2 x 1kg rice (Rs. 700), 1 x 500g turmeric (Rs. 240), and 0.750 kg (750 g) loose wheat @ Rs. 140/kg (= Rs. 105) -> Total Rs. 1,045
      const expectedTotalCents = 2 * 35000 + 1 * 24000 + Math.round(0.75 * 14000);
      assert.equal(expectedTotalCents, 104500);

      const weightSale = saleRepo.createSale({
        storeId,
        registerId: 'REG-01',
        sessionId: shift.id,
        userId,
        items: [
          { productId: rice1Kg.id, quantity: 2, unitPriceCents: 35000 },
          { productId: spice500g.id, quantity: 1, unitPriceCents: 24000 },
          { productId: looseWheat.id, quantity: 0.75, unitPriceCents: 14000 }
        ],
        payments: [{ method: PaymentMethod.CASH, amountCents: expectedTotalCents }]
      } as any);
      assert.equal(weightSale.sale.totalCents, 104500);

      // Verify exact stock deductions including fractional kg on loose wheat (50 - 0.75 = 49.25 kg)
      assert.equal(prodRepo.getById(rice1Kg.id)!.currentStock, 18);
      assert.equal(prodRepo.getById(spice500g.id)!.currentStock, 14);
      assert.equal(Number(prodRepo.getById(looseWheat.id)!.currentStock.toFixed(3)), 49.25);

      // --- Feature 4: Product Expiry Persistence & End-to-End Notifications ---
      const fmtLocalYmd = (offsetDays: number) => {
        const d = new Date();
        d.setDate(d.getDate() + offsetDays);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };

      const expiredMilk = prodRepo.createProduct({
        storeId,
        sku: 'EXP-MILK-01',
        barcode: prodRepo.generateUniqueBarcode(storeId),
        name: 'Fresh Pasteurized Milk 1L',
        unit: 'PIECE' as any,
        costPriceCents: 18000,
        sellingPriceCents: 22000,
        initialStock: 12,
        hasBatches: true,
        batches: [{ batchNumber: 'LOT-MILK-OLD', expiryDate: fmtLocalYmd(-2), quantity: 12, costPriceCents: 18000 }]
      } as any);
      assert.equal((expiredMilk as any).expiryStatus, 'EXPIRED');
      assert.equal(expiredMilk.batches?.length, 1, 'ProductRepository.createProduct must persist batches in product_batches');

      const criticalBread = prodRepo.createProduct({
        storeId,
        sku: 'EXP-BREAD-01',
        barcode: prodRepo.generateUniqueBarcode(storeId),
        name: 'Artisan Bran Bread',
        unit: 'PIECE' as any,
        costPriceCents: 11000,
        sellingPriceCents: 15000,
        initialStock: 8,
        expiryDate: fmtLocalYmd(4)
      } as any);
      assert.equal((criticalBread as any).expiryStatus, 'EXPIRING_CRITICAL');

      const soonJuice = prodRepo.createProduct({
        storeId,
        sku: 'EXP-JUICE-01',
        barcode: prodRepo.generateUniqueBarcode(storeId),
        name: 'Organic Mango Nectar',
        unit: 'PIECE' as any,
        costPriceCents: 20000,
        sellingPriceCents: 28000,
        initialStock: 25,
        expiryDate: fmtLocalYmd(20)
      } as any);
      assert.equal((soonJuice as any).expiryStatus, 'EXPIRING_SOON');

      const healthyHoney = prodRepo.createProduct({
        storeId,
        sku: 'EXP-HONEY-01',
        barcode: prodRepo.generateUniqueBarcode(storeId),
        name: 'Sidr Mountain Honey',
        unit: 'PIECE' as any,
        costPriceCents: 120000,
        sellingPriceCents: 165000,
        initialStock: 10,
        expiryDate: fmtLocalYmd(180)
      } as any);
      assert.equal((healthyHoney as any).expiryStatus, 'HEALTHY');

      const notif = invRepo.getExpiryNotifications(storeId, 30);
      const ourSkus = new Set(['EXP-MILK-01', 'EXP-BREAD-01', 'EXP-JUICE-01', 'EXP-HONEY-01']);
      const scopedAlerts = notif.alerts.filter((a) => ourSkus.has(a.productSku));
      assert.equal(scopedAlerts.length, 3, 'Must trigger alerts for Expired, <=7d, and <=30d, while excluding 180d healthy stock');
      assert.equal(scopedAlerts.find((a) => a.productSku === 'EXP-MILK-01')?.status, 'EXPIRED');
      assert.equal(scopedAlerts.find((a) => a.productSku === 'EXP-BREAD-01')?.status, 'EXPIRING_CRITICAL');
      assert.equal(scopedAlerts.find((a) => a.productSku === 'EXP-JUICE-01')?.status, 'EXPIRING_SOON');

      // Update expiredMilk with a fresh batch date via updateProduct -> must clear EXPIRED status immediately!
      const updatedMilk = prodRepo.updateProduct(expiredMilk.id, {
        hasBatches: true,
        batches: [{ batchNumber: 'LOT-MILK-FRESH', expiryDate: fmtLocalYmd(90), quantity: 12 }]
      } as any);
      assert.equal((updatedMilk as any).expiryStatus, 'HEALTHY');

      const notifAfterRestock = invRepo.getExpiryNotifications(storeId, 30);
      assert.equal(
        notifAfterRestock.alerts.some((a) => a.productSku === 'EXP-MILK-01'),
        false,
        'Updated fresh batch must immediately clear the expiry notification'
      );

      // Verify computeEan13CheckDigit determinism (sum for 896400010010 = 47 -> check digit = 3)
      assert.equal(computeEan13CheckDigit('896400010010'), '3');
      assert.equal(generateValidEan13Barcode('8964', '00010010'), '8964000100103');
      assert.equal(BarcodeParser.validateEAN13Checksum('8964000100103'), true);
    } finally {
      dbMgr.close();
    }
  });

  it('8. Customer Issue Reports NEVER auto-delete on read, reject OPERATOR deletes, and support SUPER_ADMIN single & bulk deletion with tombstone protection', async () => {
    const repo = new InMemoryAuthorityRepository();
    const service = new LicenseAuthorityService('bmt_key_2026_01', repo);
    const server = new LicenseAuthorityServer(
      service,
      0,
      'bmt_admin_secret_token_2026',
      ':memory:',
      null,
      ':memory:',
      ':memory:'
    );
    const port = await server.listen('127.0.0.1');
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const superToken = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/auth/setup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              username: 'super_issues',
              fullName: 'Root Issues Admin',
              password: 'RootIssuesPass!2026'
            })
          })
        ).json()
      ).data.token as string;

      await fetch(`${baseUrl}/api/v1/licensing/admin/auth/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({
          username: 'operator_issues',
          fullName: 'Support Operator',
          password: 'OperatorIssuesPass!2026',
          role: 'OPERATOR'
        })
      });
      const operatorToken = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'operator_issues', password: 'OperatorIssuesPass!2026' })
          })
        ).json()
      ).data.token as string;

      // Submit 3 customer / runtime diagnostic issue reports
      const codes = ['RPT-ISSUE-01', 'RPT-ISSUE-02', 'RPT-ISSUE-03'];
      for (let i = 0; i < codes.length; i++) {
        const res = await fetch(`${baseUrl}/api/v1/diagnostics/issues`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: `iss_test_${i + 1}`,
            reportCode: codes[i],
            terminalId: 'dev_terminal_01',
            businessName: 'Talha Store',
            appVersion: '1.0.0',
            category: i === 0 ? 'RUNTIME_ERROR' : 'MISSING_BILL',
            severity: 'HIGH',
            title: `Test Issue ${codes[i]}`,
            description: `Description for ${codes[i]}`
          })
        });
        assert.ok(res.status === 200 || res.status === 201);
      }

      // Reading/viewing customer issues must NEVER auto-delete
      for (let pass = 0; pass < 2; pass++) {
        const listRes = await fetch(`${baseUrl}/api/v1/licensing/admin/issues`, {
          headers: { Authorization: `Bearer ${superToken}` }
        });
        assert.equal(listRes.status, 200);
        const rows = (await listRes.json()).data as any[];
        assert.equal(rows.length, 3);
      }

      // OPERATOR cannot delete customer issues (403)
      const opDel = await fetch(`${baseUrl}/api/v1/licensing/admin/issues/iss_test_1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${operatorToken}` }
      });
      assert.equal(opDel.status, 403);

      // SUPER_ADMIN deletes single issue iss_test_1
      const singleDel = await fetch(`${baseUrl}/api/v1/licensing/admin/issues/iss_test_1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${superToken}` }
      });
      assert.equal(singleDel.status, 200);

      // Delayed offline telemetry retry of deleted iss_test_1 / RPT-ISSUE-01 MUST be blocked by tombstone
      await fetch(`${baseUrl}/api/v1/diagnostics/issues`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'iss_test_1',
          reportCode: 'RPT-ISSUE-01',
          terminalId: 'dev_terminal_01',
          appVersion: '1.0.0',
          category: 'RUNTIME_ERROR',
          severity: 'HIGH',
          title: 'Zombie Retry',
          description: 'Should stay tombstoned'
        })
      });

      const afterSingle = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/issues`, {
            headers: { Authorization: `Bearer ${superToken}` }
          })
        ).json()
      ).data as any[];
      assert.equal(afterSingle.length, 2, 'Deleted customer issue must stay tombstoned against telemetry retries');
      assert.equal(afterSingle.some((r) => r.id === 'iss_test_1' || r.reportCode === 'RPT-ISSUE-01'), false);

      // SUPER_ADMIN bulk-deletes remaining 2 issues
      const bulkDel = await fetch(`${baseUrl}/api/v1/licensing/admin/issues/bulk-delete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
        body: JSON.stringify({ ids: ['iss_test_2', 'iss_test_3'] })
      });
      assert.equal(bulkDel.status, 200);
      assert.equal((await bulkDel.json()).data.deletedCount, 2);

      const finalIssues = (
        await (
          await fetch(`${baseUrl}/api/v1/licensing/admin/issues`, {
            headers: { Authorization: `Bearer ${superToken}` }
          })
        ).json()
      ).data as any[];
      assert.equal(finalIssues.length, 0);
    } finally {
      await server.close();
    }
  });

  it('9. Pharmacy multi-variant medicines (mg strengths, Tablets/Syrups/Injections, per-variant batch & expiry dates, barcode lookup, expiry alerts, and variant-scoped POS dispensing)', () => {
    const dbMgr = new DatabaseManager(':memory:');
    dbMgr.seedDemoData();
    const rawDb = dbMgr.getRawDb();
    rawDb.prepare('UPDATE store_settings SET default_tax_rate_id = NULL').run();
    const prodRepo = new ProductRepository(rawDb);
    const invRepo = new InventoryRepository(rawDb);
    const saleRepo = new SaleRepository(dbMgr);
    const shiftRepo = new ShiftRepository(rawDb);

    try {
      const storeRow = rawDb.prepare('SELECT id FROM stores LIMIT 1').get() as any;
      const userRow = rawDb.prepare('SELECT id FROM users LIMIT 1').get() as any;
      const storeId = storeRow.id;
      const userId = userRow.id;
      const shift = shiftRepo.openShift({
        storeId,
        registerId: 'REG-PHARM-01',
        userId,
        openingFloatCents: 100000
      });

      const fmtLocalYmd = (offsetDays: number) => {
        const d = new Date();
        d.setDate(d.getDate() + offsetDays);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };

      const bcCaps = prodRepo.generateUniqueBarcode(storeId);
      const bcSyrup = prodRepo.generateUniqueBarcode(storeId);
      const bcInj = prodRepo.generateUniqueBarcode(storeId);

      // Register Amoxil with 3 distinct medicine variants:
      // 1) 250mg Capsules (Healthy +180d, stock 20, Rs. 320)
      // 2) 125mg/5ml Syrup (90ml) (Expiring Critical +5d, stock 15, Rs. 260)
      // 3) 500mg Injection (EXPIRED -3d, stock 10, Rs. 450)
      const amoxil = prodRepo.createProduct({
        storeId,
        sku: 'MED-AMOXIL-MULTI',
        barcode: prodRepo.generateUniqueBarcode(storeId),
        name: 'Amoxil (Amoxicillin)',
        unit: 'BOX' as any,
        costPriceCents: 22000,
        sellingPriceCents: 32000,
        isControlledMedicine: false,
        requiresPrescription: true,
        hasVariants: true,
        hasBatches: true,
        variants: [
          {
            sku: 'MED-AMOXIL-250CAP',
            barcode: bcCaps,
            variantName: '250mg Capsules (20 Caps)',
            dosageForm: 'Capsules',
            strength: '250mg',
            packSize: '20 Caps',
            unit: 'BOX',
            batchNumber: 'LOT-AMX-CAP-01',
            expiryDate: fmtLocalYmd(180),
            costPriceCents: 22000,
            sellingPriceCents: 32000,
            initialStock: 20
          },
          {
            sku: 'MED-AMOXIL-125SYR',
            barcode: bcSyrup,
            variantName: '125mg/5ml Syrup (90ml)',
            dosageForm: 'Syrup',
            strength: '125mg/5ml',
            packSize: '90ml',
            unit: 'BOTTLE',
            batchNumber: 'LOT-AMX-SYR-02',
            expiryDate: fmtLocalYmd(5),
            costPriceCents: 18000,
            sellingPriceCents: 26000,
            initialStock: 15
          },
          {
            sku: 'MED-AMOXIL-500INJ',
            barcode: bcInj,
            variantName: '500mg Injection (1 Vial)',
            dosageForm: 'Injection',
            strength: '500mg',
            packSize: '1 Vial',
            unit: 'BOX',
            batchNumber: 'LOT-AMX-INJ-EXP',
            expiryDate: fmtLocalYmd(-3),
            costPriceCents: 32000,
            sellingPriceCents: 45000,
            initialStock: 10
          }
        ]
      } as any);

      assert.equal(amoxil.currentStock, 45, 'Parent medicine aggregate stock must equal 20 + 15 + 10 = 45');
      assert.equal(amoxil.variants?.length, 3);
      const vCaps = amoxil.variants!.find((v) => v.sku === 'MED-AMOXIL-250CAP')!;
      const vSyrup = amoxil.variants!.find((v) => v.sku === 'MED-AMOXIL-125SYR')!;
      const vInj = amoxil.variants!.find((v) => v.sku === 'MED-AMOXIL-500INJ')!;

      assert.equal(vCaps.expiryStatus, 'HEALTHY');
      assert.equal(vCaps.strength, '250mg');
      assert.equal(vCaps.dosageForm, 'Capsules');
      assert.equal(vSyrup.expiryStatus, 'EXPIRING_CRITICAL');
      assert.equal(vSyrup.dosageForm, 'Syrup');
      assert.equal(vInj.expiryStatus, 'EXPIRED');

      // Direct barcode scan on each variant returns variant-scoped batch & expiry status
      const scannedSyrup = prodRepo.findByBarcode(bcSyrup, storeId)!;
      assert.equal((scannedSyrup as any).variantId, vSyrup.id);
      assert.equal((scannedSyrup as any).expiryStatus, 'EXPIRING_CRITICAL');
      assert.equal(scannedSyrup.sellingPriceCents, 26000);

      const scannedInj = prodRepo.findByBarcode(bcInj, storeId)!;
      assert.equal((scannedInj as any).variantId, vInj.id);
      assert.equal((scannedInj as any).expiryStatus, 'EXPIRED');

      // Expiry notifications include variant name & SKU
      const notif = invRepo.getExpiryNotifications(storeId, 30);
      const syrupAlert = notif.alerts.find((a) => a.productSku === 'MED-AMOXIL-125SYR');
      const injAlert = notif.alerts.find((a) => a.productSku === 'MED-AMOXIL-500INJ');
      const capsAlert = notif.alerts.find((a) => a.productSku === 'MED-AMOXIL-250CAP');
      assert.ok(syrupAlert && syrupAlert.status === 'EXPIRING_CRITICAL');
      assert.ok(syrupAlert!.productName.includes('125mg/5ml Syrup'));
      assert.ok(injAlert && injAlert.status === 'EXPIRED');
      assert.equal(capsAlert, undefined, 'Healthy +180d variant must not trigger an expiry warning');

      // Attempting to sell the EXPIRED 500mg Injection variant MUST be strictly blocked!
      assert.throws(
        () =>
          saleRepo.createSale({
            storeId,
            registerId: 'REG-PHARM-01',
            sessionId: shift.id,
            userId,
            items: [{ productId: amoxil.id, variantId: vInj.id, quantity: 1, unitPriceCents: 45000 }],
            payments: [{ method: PaymentMethod.CASH, amountCents: 45000 }]
          } as any),
        /expired/i,
        'POS must block selling an expired medicine variant'
      );

      // Selling healthy 250mg Capsules (2 boxes @ Rs. 320) + near-expiry 125mg/5ml Syrup (1 bottle @ Rs. 260) MUST succeed even though sibling 500mg Injection is expired!
      const totalCents = 2 * 32000 + 1 * 26000; // Rs. 900.00
      const pharmSale = saleRepo.createSale({
        storeId,
        registerId: 'REG-PHARM-01',
        sessionId: shift.id,
        userId,
        notes: 'Rx/Doctor Ref: Dr. Ahmed #RX-901',
        items: [
          { productId: amoxil.id, variantId: vCaps.id, batchId: vCaps.batchId, quantity: 2, unitPriceCents: 32000 },
          { productId: amoxil.id, variantId: vSyrup.id, batchId: vSyrup.batchId, quantity: 1, unitPriceCents: 26000 }
        ],
        payments: [{ method: PaymentMethod.CASH, amountCents: totalCents }]
      } as any);
      assert.equal(pharmSale.sale.totalCents, 90000);

      // Verify per-variant stock, per-variant batch remainingQty, and parent aggregate stock (45 - 3 = 42)
      const refreshed = prodRepo.getById(amoxil.id)!;
      assert.equal(refreshed.currentStock, 42);
      assert.equal(refreshed.variants!.find((v) => v.id === vCaps.id)!.currentStock, 18);
      assert.equal(refreshed.variants!.find((v) => v.id === vSyrup.id)!.currentStock, 14);
      assert.equal(refreshed.variants!.find((v) => v.id === vInj.id)!.currentStock, 10);

      const batchesAfter = invRepo.getBatches({ storeId, productId: amoxil.id });
      assert.equal(batchesAfter.find((b) => b.variantId === vCaps.id)!.remainingQty, 18);
      assert.equal(batchesAfter.find((b) => b.variantId === vSyrup.id)!.remainingQty, 14);
      assert.equal(batchesAfter.find((b) => b.variantId === vInj.id)!.remainingQty, 10);
    } finally {
      dbMgr.close();
    }
  });
});
