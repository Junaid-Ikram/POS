import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  Notification,
  dialog,
  nativeImage,
  safeStorage,
  shell,
  ipcMain,
  type IpcMainInvokeEvent
} from 'electron';
import { execFile } from 'node:child_process';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { DesktopUpdateManager, type UpdateSettings } from './updater/update-manager.ts';
import {
  generateDeviceIdentity,
  verifyOfflineLicense,
  verifyLeaseCertificate,
  getLeaseStatusSummary,
  buildOfflineActivationRequest,
  verifyOfflineActivationBundle,
  buildAirgapLeaseChallenge,
  verifyAirgapExtensionPin,
  renderQrCodeSvg,
  EntitlementChecker,
  type OfflineVerificationResult,
  type SignedLicenseArtifact,
  type SignedLeaseArtifact,
  type LeaseStatusSummary,
  type TrustedPublicKey
} from '../../../packages/licensing-client/src/index.ts';
import { DatabaseManager } from '../../../packages/database/src/connection.ts';
import {
  inspectVaultContainerHeader,
  type SecurityViolationType
} from '../../../packages/database/src/encrypted-storage.ts';
import { ProductRepository } from '../../../packages/database/src/repositories/product.repository.ts';
import {
  parseSpreadsheetBuffer,
  generateSampleProductTemplateXlsx,
  generateSampleProductTemplateCsv
} from '../../../packages/database/src/services/spreadsheet-codec.ts';
import {
  autoMapProductColumns,
  mapRawRowsToNormalizedProductRows,
  type NormalizedImportProductRow,
  type ProductColumnMapping,
  type BulkImportPreviewOptions,
  type BulkImportCommitOptions
} from '../../../packages/database/src/services/bulk-product-import.ts';
import { InventoryRepository } from '../../../packages/database/src/repositories/inventory.repository.ts';
import { SaleRepository } from '../../../packages/database/src/repositories/sale.repository.ts';
import { ShiftRepository } from '../../../packages/database/src/repositories/shift.repository.ts';
import { CustomerRepository } from '../../../packages/database/src/repositories/customer.repository.ts';
import { ReportRepository } from '../../../packages/database/src/repositories/report.repository.ts';
import { SettingsRepository } from '../../../packages/database/src/repositories/settings.repository.ts';
import { SyncOutboxRepository } from '../../../packages/database/src/repositories/sync-outbox.repository.ts';
import { OperationsRepository } from '../../../packages/database/src/repositories/operations.repository.ts';
import { TradeOperationsRepository } from '../../../packages/database/src/repositories/trade-operations.repository.ts';
import { HardwareManager } from '../../../packages/hardware/src/hardware-manager.ts';
import {
  getLicenseDefaultReceiptConfig,
  type CreateSaleDTO,
  type OpenShiftDTO,
  type CloseShiftDTO,
  type CashMovementDTO,
  type CustomerPaymentDTO,
  type StockAdjustmentDTO,
  type RestockPurchaseDTO
} from '../../../packages/shared-types/src/index.ts';
import { DesktopLicenseCache } from './storage/license-cache.ts';
import { PosSecureVaultManager } from './storage/secure-vault.ts';
import {
  DEFAULT_PRODUCTION_AUTHORITY_URL,
  verifyAndRenewOnlineLicense,
  type OnlineLicenseRefreshResult
} from './licensing/online-license-verifier.ts';
import {
  PosDiagnosticManager,
  applyAuthoritativeCellPatch,
  applyAuthoritativeRepairWithPostPullMerge,
  type SubmitCustomerIssueDTO
} from './diagnostics/diagnostic-manager.ts';
import {
  LanSyncDaemon,
  SyncWorker,
  LamportClock,
  discoverLicenseAuthorityUrl,
  verifyAuthorityHttpUrl,
  enqueueLocalStateBackfill
} from '../../../packages/sync-engine/src/index.ts';

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let appTray: Tray | null = null;
let updateManager: DesktopUpdateManager | null = null;
let activeDbFilePath: string = '';
let isQuittingApp = false;
let lanDaemon: LanSyncDaemon | null = null;
let syncWorker: SyncWorker | null = null;
let lamportClock: LamportClock = new LamportClock();
let secureVault: PosSecureVaultManager | null = null;
let diagnosticManager: PosDiagnosticManager | null = null;
let lastKnownAuthorityOnline: boolean = false;

function getDataDir(): string {
  const dir = app.isPackaged
    ? app.getPath('userData')
    : (process.env.APPDATA ? path.join(process.env.APPDATA, 'Billmate POS') : process.cwd());
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getLogFilePath(): string {
  const logDir = path.join(getDataDir(), 'logs');
  if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
  }
  return path.join(logDir, 'app.log');
}

function writeAppLog(level: 'INFO' | 'WARN' | 'ERROR', message: string, meta?: unknown): void {
  try {
    const logPath = getLogFilePath();
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 5 * 1024 * 1024) {
      const rotated = `${logPath}.1`;
      try {
        if (fs.existsSync(rotated)) fs.unlinkSync(rotated);
        fs.renameSync(logPath, rotated);
      } catch { /* ignore */ }
    }
    const line = `[${new Date().toISOString()}] [${level}] ${message}${meta ? ` | ${typeof meta === 'string' ? meta : JSON.stringify(meta)}` : ''}\n`;
    fs.appendFileSync(logPath, line, 'utf-8');
  } catch { /* non-fatal */ }
}

process.on('uncaughtException', (err) => {
  writeAppLog('ERROR', 'Uncaught Exception in Main Process', { message: err?.message, stack: err?.stack });
  diagnosticManager?.submitIssueReport({
    source: 'AUTO_RUNTIME',
    category: 'RUNTIME_ERROR',
    severity: 'CRITICAL',
    affectedModule: 'ELECTRON_MAIN',
    title: `Unhandled Main Process Exception: ${(err?.message || 'Unknown Error').slice(0, 90)}`,
    description: 'Automatically captured unhandled main-process runtime exception.',
    errorMessage: err?.message,
    errorStack: err?.stack
  }).catch(() => {});
});

process.on('unhandledRejection', (reason: any) => {
  writeAppLog('ERROR', 'Unhandled Promise Rejection in Main Process', { reason: reason?.message || String(reason) });
  diagnosticManager?.submitIssueReport({
    source: 'AUTO_RUNTIME',
    category: 'RUNTIME_ERROR',
    severity: 'HIGH',
    affectedModule: 'ELECTRON_MAIN_ASYNC',
    title: `Unhandled Main Promise Rejection: ${String(reason?.message || reason || 'Async Error').slice(0, 90)}`,
    description: 'Automatically captured unhandled asynchronous rejection in main process.',
    errorMessage: reason?.message || String(reason),
    errorStack: reason?.stack
  }).catch(() => {});
});

function resolveAppIconPath(): string | undefined {
  const resDir = process.resourcesPath || '';
  const exeDir = path.dirname(process.execPath || '');
  const candidates = [
    resDir ? path.join(resDir, 'billmate-pos.ico') : '',
    exeDir ? path.join(exeDir, `billmate-app-icon-${app.getVersion()}.ico`) : '',
    exeDir ? path.join(exeDir, 'billmate-pos.ico') : '',
    path.join(__dirname, '../build/icon.ico'),
    resDir ? path.join(resDir, 'billmate-pos.png') : '',
    path.join(__dirname, '../build/icon.png'),
    path.join(__dirname, '../dist/logo.png'),
    path.join(__dirname, '../renderer/public/logo.png')
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

function resolveAppIconImage(): Electron.NativeImage | undefined {
  const resDir = process.resourcesPath || '';
  const candidates = [
    resDir ? path.join(resDir, 'billmate-pos.png') : '',
    resDir ? path.join(resDir, 'billmate-pos.ico') : '',
    path.join(__dirname, '../build/icon.png'),
    path.join(__dirname, '../dist/logo.png'),
    path.join(__dirname, '../renderer/public/logo.png'),
    path.join(__dirname, '../build/icon.ico')
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) {
        const img = nativeImage.createFromBuffer(fs.readFileSync(c));
        if (!img.isEmpty()) return img;
      }
    } catch { /* next */ }
  }
  return undefined;
}

/**
 * Self-heals existing Windows Desktop & Start Menu .lnk shortcuts so any shortcut
 * still bound to an old cached Electron executable icon is updated to point directly
 * to the unpacked Billmate POS multi-resolution .ico file, then refreshes Explorer's icon cache.
 */
function refreshWindowsShortcutIcons(): void {
  if (process.platform !== 'win32') return;
  try {
    const icoSource = resolveAppIconPath();
    if (!icoSource || !icoSource.toLowerCase().endsWith('.ico')) return;

    // Copy to userData with versioned name so even non-elevated runs have a writable, cache-busted .ico path
    const userIcoPath = path.join(getDataDir(), `billmate-pos-icon-v${app.getVersion()}.ico`);
    if (!fs.existsSync(userIcoPath) || fs.statSync(userIcoPath).size !== fs.statSync(icoSource).size) {
      fs.copyFileSync(icoSource, userIcoPath);
    }

    const candidateShortcuts = [
      path.join(app.getPath('desktop'), 'Billmate POS.lnk'),
      process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'Desktop', 'Billmate POS.lnk') : '',
      process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'OneDrive', 'Desktop', 'Billmate POS.lnk') : '',
      process.env.PUBLIC ? path.join(process.env.PUBLIC, 'Desktop', 'Billmate POS.lnk') : '',
      process.env.APPDATA
        ? path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Billmate POS.lnk')
        : ''
    ].filter(Boolean);

    let updatedAny = false;
    for (const lnkPath of new Set(candidateShortcuts)) {
      if (!fs.existsSync(lnkPath)) continue;
      try {
        const existing = shell.readShortcutLink(lnkPath);
        if (!existing.icon || !existing.icon.toLowerCase().endsWith('.ico') || !fs.existsSync(existing.icon)) {
          const ok = shell.writeShortcutLink(lnkPath, 'update', {
            target: existing.target || process.execPath,
            cwd: existing.cwd || path.dirname(existing.target || process.execPath),
            args: existing.args || '',
            description: existing.description || 'Billmate POS - Commercial Point-of-Sale Terminal',
            icon: userIcoPath,
            iconIndex: 0,
            appUserModelId: 'com.billmate.pos'
          });
          if (ok) updatedAny = true;
        }
      } catch {
        // Public desktop may require elevation if installed per-machine; installer handles elevated case
      }
    }

    if (updatedAny && process.env.SystemRoot) {
      const ie4uinit = path.join(process.env.SystemRoot, 'System32', 'ie4uinit.exe');
      if (fs.existsSync(ie4uinit)) {
        execFile(ie4uinit, ['-show'], () => {});
      }
    }
  } catch {
    // Non-fatal
  }
}

// Initial Bootstrap Public Key embedded in binary
const BOOTSTRAP_PUBLIC_KEYS: Record<string, TrustedPublicKey> = {
  'bmt_key_2026_01': {
    publicKey: 'GikYi0JRvLTg4beqk6Pd7XRcekmttamtruDu2h4FdlA',
    status: 'ACTIVE'
  },
  'bmt_key_2027_01': {
    publicKey: 'qvU-xmwUMy_5kvrjBpqn6Vm10gT-pNMGdMJoMu4aD18',
    status: 'ACTIVE'
  }
};

const licenseCache = new DesktopLicenseCache(undefined, safeStorage);
const persistentDeviceId = licenseCache.getOrSetDeviceId();
const localDevice = generateDeviceIdentity(persistentDeviceId);

function ensureSecureVault(): PosSecureVaultManager {
  if (!secureVault) {
    secureVault = new PosSecureVaultManager(getDataDir(), safeStorage);
  }
  return secureVault;
}

function recordGlobalSecurityViolation(params: {
  violationType: SecurityViolationType | string;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  message: string;
  details?: Record<string, unknown>;
}): void {
  const ctx = getActiveLicenseContext();
  writeAppLog('WARN', `Security Event [${params.violationType}]: ${params.message}`, params.details);

  try {
    ensureSecureVault().enqueueOutOfBandSecurityViolation({
      licenseId: ctx.licenseId,
      businessId: ctx.businessId,
      terminalId: localDevice.deviceId,
      appVersion: app.getVersion() || '1.0.0',
      violationType: params.violationType,
      severity: params.severity || 'HIGH',
      message: params.message,
      details: params.details || {}
    });
  } catch { /* non-fatal */ }

  try {
    if (dbManager && params.violationType !== 'INTERRUPTED_RESTORE_RECOVERED') {
      dbManager.recordSecurityViolation({
        violationType: params.violationType as SecurityViolationType,
        severity: params.severity || 'HIGH',
        message: params.message,
        details: params.details || {},
        licenseId: ctx.licenseId,
        businessId: ctx.businessId,
        terminalId: localDevice.deviceId
      });
    }
  } catch { /* DB may not be mounted if live vault itself was tampered */ }

  diagnosticManager?.flushTelemetryToAuthority().catch(() => {});
}

export type BusinessType =
  | 'restaurant'
  | 'grocery'
  | 'boutique'
  | 'pharmacy'
  | 'computer_laptop'
  | 'electronics_appliances'
  | 'electrical_sanitary'
  | 'solar_inverter'
  | 'trade_electronics'
  | 'general_retail';

const TRADE_ROLES = ['ADMIN', 'MANAGER', 'SALES_EXEC', 'CASHIER', 'STOREKEEPER', 'RECOVERY_OFFICER'];

export const BUSINESS_TYPE_ROLES: Record<BusinessType, string[]> = {
  restaurant: ['ADMIN', 'MANAGER', 'CASHIER', 'WAITER', 'KITCHEN', 'CHEF'],
  grocery: ['ADMIN', 'MANAGER', 'CASHIER', 'STOCK_CLERK'],
  boutique: ['ADMIN', 'MANAGER', 'CASHIER', 'TAILOR'],
  pharmacy: ['ADMIN', 'MANAGER', 'PHARMACIST', 'CASHIER'],
  computer_laptop: TRADE_ROLES,
  electronics_appliances: TRADE_ROLES,
  electrical_sanitary: TRADE_ROLES,
  solar_inverter: TRADE_ROLES,
  trade_electronics: TRADE_ROLES,
  general_retail: ['ADMIN', 'MANAGER', 'CASHIER', 'STOCK_CLERK']
};

function getActiveLicenseContext(): {
  licenseId: string;
  businessId: string;
  businessName: string;
  businessType: BusinessType;
  artifact: SignedLicenseArtifact | null;
} {
  const artifact = licenseCache.getLicense();
  const licenseId = artifact?.payload?.license_id || '';
  const businessId = artifact?.payload?.business_id || '';
  const businessName = artifact?.payload?.business_name || '';
  const features = artifact?.payload?.features || [];
  const explicitType = String(artifact?.payload?.business_type || '').toLowerCase();

  let businessType: BusinessType = 'general_retail';
  if (features.includes('computer_laptop') || features.some((f) => f.startsWith('computer_laptop:'))) {
    businessType = 'computer_laptop';
  } else if (features.includes('electronics_appliances') || features.some((f) => f.startsWith('electronics_appliances:'))) {
    businessType = 'electronics_appliances';
  } else if (features.includes('electrical_sanitary') || features.some((f) => f.startsWith('electrical_sanitary:'))) {
    businessType = 'electrical_sanitary';
  } else if (features.includes('solar_inverter') || features.some((f) => f.startsWith('solar_inverter:'))) {
    businessType = 'solar_inverter';
  } else if (
    explicitType === 'computer_laptop' ||
    explicitType === 'electronics_appliances' ||
    explicitType === 'electrical_sanitary' ||
    explicitType === 'solar_inverter' ||
    explicitType === 'restaurant' ||
    explicitType === 'grocery' ||
    explicitType === 'boutique' ||
    explicitType === 'pharmacy' ||
    explicitType === 'trade_electronics' ||
    explicitType === 'general_retail'
  ) {
    businessType = explicitType as BusinessType;
  } else if (features.includes('restaurant') || features.some((f) => f.startsWith('restaurant:'))) {
    businessType = 'restaurant';
  } else if (features.includes('grocery') || features.some((f) => f.startsWith('grocery:'))) {
    businessType = 'grocery';
  } else if (features.includes('boutique') || features.some((f) => f.startsWith('boutique:'))) {
    businessType = 'boutique';
  } else if (features.includes('pharmacy') || features.some((f) => f.startsWith('pharmacy:'))) {
    businessType = 'pharmacy';
  } else if (features.includes('trade_electronics') || features.some((f) => f.startsWith('trade_electronics:'))) {
    businessType = 'trade_electronics';
  }

  return {
    licenseId,
    businessId,
    businessName,
    businessType,
    artifact
  };
}


// -------------------------------------------------------------
// Database & Hardware Initialization
// -------------------------------------------------------------
let dbManager: DatabaseManager;
let productRepo: ProductRepository;
let invRepo: InventoryRepository;
let saleRepo: SaleRepository;
let shiftRepo: ShiftRepository;
let customerRepo: CustomerRepository;
let reportRepo: ReportRepository;
let settingsRepo: SettingsRepository;
let outboxRepo: SyncOutboxRepository;
let opsRepo: OperationsRepository;
let tradeRepo: TradeOperationsRepository;
let hardwareManager: HardwareManager;

function resolveActiveStoreId(requestedStoreId?: string): string {
  const { licenseId, businessId } = getActiveLicenseContext();
  const rawDb = dbManager.getRawDb();
  if (requestedStoreId) {
    const row = licenseId
      ? (rawDb.prepare('SELECT id FROM stores WHERE id = ? AND license_id = ?').get(requestedStoreId, licenseId) as any)
      : (rawDb.prepare('SELECT id FROM stores WHERE id = ?').get(requestedStoreId) as any);
    if (row?.id) return row.id;
  }
  if (licenseId) {
    const licStore = rawDb.prepare(
      'SELECT id FROM stores WHERE license_id = ? ORDER BY is_headquarters DESC, created_at ASC LIMIT 1'
    ).get(licenseId) as any;
    if (licStore?.id) return licStore.id;
  }
  return requestedStoreId || businessId || 'store_default';
}

function bindRepositoriesToDbManager() {
  const rawDb = dbManager.getRawDb();
  productRepo = new ProductRepository(rawDb);
  invRepo = new InventoryRepository(rawDb);
  saleRepo = new SaleRepository(dbManager);
  shiftRepo = new ShiftRepository(rawDb);
  customerRepo = new CustomerRepository(rawDb);
  reportRepo = new ReportRepository(rawDb);
  settingsRepo = new SettingsRepository(rawDb);
  outboxRepo = new SyncOutboxRepository(rawDb);
  opsRepo = new OperationsRepository(rawDb, invRepo, saleRepo);
  tradeRepo = new TradeOperationsRepository(dbManager);
}

function startSyncDaemonsForActiveVault() {
  try { syncWorker?.stop(); } catch { /* ignore */ }
  try { lanDaemon?.stop(); } catch { /* ignore */ }
  syncWorker = null;
  lanDaemon = null;

  try {
    const rawDb = dbManager.getRawDb();
    const activeTerminalId = persistentDeviceId || `till_${Date.now().toString(36)}`;
    const activeLic = licenseCache.getLicense();
    const licenseId = activeLic?.payload?.license_id || '';
    const activeStore = licenseId
      ? (rawDb.prepare('SELECT id, name FROM stores WHERE license_id = ? LIMIT 1').get(licenseId) as any)
      : null;
    const storeId = activeStore?.id || activeLic?.payload?.business_id || 'store_default';
    const maxDevices = activeLic?.payload?.max_devices || 10;
    const authorityUrl = getAuthorityUrl();
    const syncToken = licenseCache.getSyncToken() || undefined;

    if (licenseId && activeStore?.id) {
      try {
        enqueueLocalStateBackfill(rawDb, licenseId, storeId);
      } catch (bfErr: any) {
        console.warn('[SyncEngine] Initial backfill notice:', bfErr.message);
      }
    }

    const notifyUiReplicated = (response: any) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pos:sync:replicated', response);
      }
      diagnosticManager?.flushTelemetryToAuthority().catch(() => {});
    };

    lanDaemon = new LanSyncDaemon(rawDb, {
      terminalId: activeTerminalId,
      deviceName: activeLic?.payload?.device_binding?.device_name || `Counter Terminal (${activeTerminalId.slice(0, 8)})`,
      storeId,
      licenseId,
      authorityUrl,
      httpPort: 5175,
      udpPort: 51750,
      maxDevices,
      onReplicated: notifyUiReplicated
    });
    lanDaemon.start()
      .then(() => {
        syncWorker?.setContext({ localHttpPort: lanDaemon?.getHttpPort() });
      })
      .catch((err) => console.warn('[MeshDaemon] Startup notice:', err.message));

    syncWorker = new SyncWorker(rawDb, {
      terminalId: activeTerminalId,
      storeId,
      licenseId,
      syncToken,
      localHttpPort: 5175,
      cloudSyncUrl: authorityUrl,
      clock: lamportClock,
      pollIntervalMs: 2000,
      onReplicated: notifyUiReplicated
    });
    syncWorker.start();

    resolveReachableAuthorityUrl().catch(() => {});
  } catch (syncErr: any) {
    console.warn('[SyncEngine] Daemon initialization notice:', syncErr.message);
  }
}

function rehydrateDatabaseFromValidatedBytes(
  sqliteBytes: Uint8Array,
  meta: { reason: string; sourceName: string }
) {
  if (!dbManager) {
    throw new Error('Active database vault is not mounted.');
  }
  try { syncWorker?.stop(); } catch { /* ignore */ }
  try { lanDaemon?.stop(); } catch { /* ignore */ }

  dbManager.atomicRestoreFromValidatedBytes(sqliteBytes, meta);
  bindRepositoriesToDbManager();
  startSyncDaemonsForActiveVault();
  writeAppLog('INFO', 'Encrypted database vault restored atomically', meta);
}

function switchOrInitDatabaseVault(explicitLicenseId?: string, explicitBusinessId?: string, explicitBusinessName?: string) {
  const vault = ensureSecureVault();
  const ctx = getActiveLicenseContext();
  const targetLicenseId = explicitLicenseId !== undefined ? explicitLicenseId : ctx.licenseId;
  const targetBusinessId = explicitBusinessId !== undefined ? explicitBusinessId : ctx.businessId;
  const targetBusinessName = explicitBusinessName !== undefined ? explicitBusinessName : ctx.businessName;

  const creds = vault.resolveVaultCredentials(targetLicenseId, targetBusinessId);
  if (dbManager && activeDbFilePath === creds.dbPath) {
    dbManager.updateLicenseBinding(targetLicenseId, targetBusinessId, targetBusinessName);
    return;
  }

  try { syncWorker?.stop(); } catch { /* ignore */ }
  try { lanDaemon?.stop(); } catch { /* ignore */ }
  try { dbManager?.close(); } catch { /* ignore */ }

  if (targetLicenseId) {
    vault.migrateLegacyPlaintextDatabaseIfApplicable(targetLicenseId);
  }

  activeDbFilePath = creds.dbPath;
  dbManager = new DatabaseManager(creds.dbPath, {
    encryptionKey: creds.encryptionKey,
    licenseId: targetLicenseId,
    businessId: targetBusinessId,
    businessName: targetBusinessName,
    dbIdentityId: creds.dbIdentityId,
    terminalId: localDevice.deviceId,
    appVersion: app.getVersion() || '1.0.0',
    rejectUnencryptedExisting: creds.vaultInitialized,
    onSecurityEvent: (ev) => {
      recordGlobalSecurityViolation({
        violationType: ev.violationType,
        severity: ev.severity,
        message: ev.message,
        details: ev.details
      });
    }
  });

  vault.markVaultInitialized(targetLicenseId, dbManager.getDbIdentityId());
  bindRepositoriesToDbManager();

  const rawDb = dbManager.getRawDb();
  let savedHwConfig: any = {
    printerType: 'VIRTUAL',
    paperSize: '80MM',
    autoKickDrawer: true,
    drawerPin: 0,
    customerDisplayEnabled: true
  };
  try {
    const hwRow = rawDb.prepare(`SELECT val FROM sync_node_state WHERE key = 'hardware_config'`).get() as any;
    const rawJson = hwRow?.val || hwRow?.value_text;
    if (rawJson) {
      savedHwConfig = { ...savedHwConfig, ...JSON.parse(rawJson) };
    }
  } catch { /* ignore */ }
  hardwareManager = new HardwareManager(savedHwConfig);

  startSyncDaemonsForActiveVault();
}

function initDatabase() {
  switchOrInitDatabaseVault();

  diagnosticManager = new PosDiagnosticManager({
    getDbManager: () => dbManager || null,
    getSecureVault: () => ensureSecureVault(),
    getContext: () => {
      const ctx = getActiveLicenseContext();
      return {
        licenseId: ctx.licenseId,
        businessId: ctx.businessId,
        businessName: ctx.businessName,
        storeId: dbManager ? resolveActiveStoreId() : (ctx.businessId || 'store_default'),
        terminalId: localDevice.deviceId,
        appVersion: app.getVersion() || '1.0.0',
        authorityUrl: getAuthorityUrl(),
        syncToken: licenseCache.getSyncToken(),
        logFilePath: getLogFilePath(),
        trustedKeys: licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS),
        getSyncSummary: () => syncWorker?.getStatusSummary() || { pendingOutboxCount: 0, activePeersCount: 0, isMeshConnected: false },
        captureWindowScreenshot: async () => {
          if (!mainWindow || mainWindow.isDestroyed()) return null;
          const img = await mainWindow.webContents.capturePage();
          const resized = img.resize({ width: 1024 });
          return `data:image/jpeg;base64,${resized.toJPEG(72).toString('base64')}`;
        },
        onIssuesUpdated: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('pos:sync:replicated', { issuesUpdated: true });
          }
        },
        onTrustSyncedPublicKeys: (keys) => {
          const current = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
          licenseCache.saveTrustStore({ ...current, ...keys });
        },
        applyAuthoritativeDatabaseRepair: (repairParams) => {
          const applied = applyAuthoritativeRepairWithPostPullMerge({
            getDbManager: () => dbManager,
            repairId: repairParams.repairId,
            sqliteBytes: repairParams.sqliteBytes,
            preserveRecentTransactions: repairParams.preserveRecentTransactions,
            sourceGrantPulledAt: repairParams.sourceGrantPulledAt,
            reason: repairParams.reason,
            issuedBy: repairParams.issuedBy,
            createSafetySnapshot: (reasonTag) => {
              try {
                return updateManager ? updateManager.createDatabaseBackup(reasonTag) : null;
              } catch {
                return null;
              }
            },
            performAtomicSwap: (bytes, meta) => {
              rehydrateDatabaseFromValidatedBytes(bytes, meta);
            }
          });
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('pos:sync:replicated', {
              restored: true,
              authorityRepairId: repairParams.repairId
            });
          }
          return applied;
        },
        applyAuthoritativeInlineCellPatch: (patchParams) => {
          const applied = applyAuthoritativeCellPatch({
            getDbManager: () => dbManager,
            repairId: patchParams.repairId,
            mutations: patchParams.mutations,
            reason: patchParams.reason,
            issuedBy: patchParams.issuedBy,
            createSafetySnapshot: (reasonTag) => {
              try {
                return updateManager ? updateManager.createDatabaseBackup(reasonTag) : null;
              } catch {
                return null;
              }
            },
            onAfterPatchApplied: () => {
              try {
                const licId = getActiveLicenseContext().licenseId;
                const stId = resolveActiveStoreId();
                if (licId && stId) {
                  enqueueLocalStateBackfill(dbManager.getRawDb(), licId, stId);
                  syncWorker?.notifyOutboxAvailable();
                }
              } catch { /* ignore */ }
            }
          });
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('pos:sync:replicated', {
              restored: true,
              authorityRepairId: patchParams.repairId
            });
          }
          return applied;
        }
      };
    }
  });

  // Periodic background diagnostic, remote DB pull & signed repair poll every 12s
  setInterval(() => {
    diagnosticManager?.flushTelemetryToAuthority().catch(() => {});
  }, 12000);
}

function enqueueSyncEvent(entityType: string, entityId: string, changeType: string, payload: any): void {
  try {
    const now = new Date().toISOString();
    dbManager.getRawDb().prepare(`
      INSERT INTO sync_outbox (
        id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      entityType,
      entityId,
      changeType,
      JSON.stringify(payload),
      now,
      now
    );
    syncWorker?.notifyOutboxAvailable();
  } catch (e: any) {
    console.warn('[SyncEngine] Outbox enqueue notice:', e.message);
  }
}

function updateSyncEngineStoreContext(
  storeId: string,
  maxDevs?: number,
  licenseId?: string,
  authorityUrl?: string,
  syncToken?: string
) {
  if (lanDaemon) {
    if (storeId) lanDaemon.setStoreId(storeId);
    if (maxDevs) lanDaemon.setMaxDevices(maxDevs);
    if (licenseId !== undefined) lanDaemon.setLicenseId(licenseId);
    if (authorityUrl !== undefined) lanDaemon.setAuthorityUrl(authorityUrl);
  }
  if (syncWorker) {
    syncWorker.setContext({
      storeId: storeId || undefined,
      licenseId,
      syncToken,
      localHttpPort: lanDaemon?.getHttpPort(),
      cloudSyncUrl: authorityUrl
    });
  }
}

function isLegacyLocalhostUrl(urlStr?: string | null): boolean {
  if (!urlStr) return false;
  try {
    const parsed = new URL(urlStr.trim());
    const h = parsed.hostname.toLowerCase();
    return (h === 'localhost' || h === '127.0.0.1' || h === '::1') && (parsed.port === '4000' || !parsed.port);
  } catch {
    return /^https?:\/\/(localhost|127\.0\.0\.1)(:4000)?\/?$/i.test(urlStr.trim());
  }
}

function getAuthorityUrl(): string {
  const saved = licenseCache.getAuthorityUrl();
  if (saved) {
    // Migrate legacy localhost:4000 cache in packaged installations directly to the production Cloud VPS URL
    if (app.isPackaged && isLegacyLocalhostUrl(saved) && !process.env.BILLMATE_AUTHORITY_URL) {
      licenseCache.saveAuthorityUrl(DEFAULT_PRODUCTION_AUTHORITY_URL);
      return DEFAULT_PRODUCTION_AUTHORITY_URL;
    }
    return saved;
  }
  return process.env.BILLMATE_AUTHORITY_URL || DEFAULT_PRODUCTION_AUTHORITY_URL;
}

/**
 * Resolves a reachable Authority Server URL automatically:
 * - If a configured Cloud/LAN URL is reachable, uses it.
 * - If defaulting to localhost:4000 (or previous LAN IP changed) and unreachable,
 *   automatically scans Wi-Fi & direct LAN cable interfaces, then falls back to the production Cloud VPS!
 */
async function resolveReachableAuthorityUrl(preferredUrl?: string): Promise<string> {
  let candidate = (preferredUrl && preferredUrl.trim()) || getAuthorityUrl();
  if (!candidate.startsWith('http://') && !candidate.startsWith('https://')) {
    candidate = `http://${candidate}`;
  }
  candidate = candidate.replace(/\/+$/, '');

  if (await verifyAuthorityHttpUrl(candidate, 900)) {
    return candidate;
  }

  let isLocalOrPrivate = true;
  let isLoopback = false;
  try {
    const host = new URL(candidate).hostname.toLowerCase();
    isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    isLocalOrPrivate =
      isLoopback ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  } catch { /* fallback */ }

  if (isLocalOrPrivate) {
    const discovered = await discoverLicenseAuthorityUrl(2400);
    if (discovered) {
      licenseCache.saveAuthorityUrl(discovered);
      lanDaemon?.setAuthorityUrl(discovered);
      syncWorker?.setContext({ cloudSyncUrl: discovered });
      return discovered;
    }

    // If stuck on a dead legacy localhost:4000 dev server, auto-failover to live production VPS
    if (isLoopback && candidate !== DEFAULT_PRODUCTION_AUTHORITY_URL) {
      if (await verifyAuthorityHttpUrl(DEFAULT_PRODUCTION_AUTHORITY_URL, 2000)) {
        licenseCache.saveAuthorityUrl(DEFAULT_PRODUCTION_AUTHORITY_URL);
        lanDaemon?.setAuthorityUrl(DEFAULT_PRODUCTION_AUTHORITY_URL);
        syncWorker?.setContext({ cloudSyncUrl: DEFAULT_PRODUCTION_AUTHORITY_URL });
        return DEFAULT_PRODUCTION_AUTHORITY_URL;
      }
    }
  }

  return candidate;
}

function createSplashWindow() {
  try {
    const iconImg = resolveAppIconImage();
    splashWindow = new BrowserWindow({
      width: 440,
      height: 300,
      frame: false,
      resizable: false,
      movable: true,
      center: true,
      alwaysOnTop: true,
      skipTaskbar: false,
      backgroundColor: '#070b14',
      icon: iconImg || resolveAppIconPath(),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    if (process.env.VITE_DEV_SERVER_URL) {
      const base = process.env.VITE_DEV_SERVER_URL.replace(/\/+$/, '');
      splashWindow.loadURL(`${base}/splash.html`).catch(() => {});
    } else {
      const distSplash = path.join(__dirname, '../dist/splash.html');
      const publicSplash = path.join(__dirname, '../renderer/public/splash.html');
      if (fs.existsSync(distSplash)) {
        splashWindow.loadFile(distSplash).catch(() => {});
      } else if (fs.existsSync(publicSplash)) {
        splashWindow.loadFile(publicSplash).catch(() => {});
      }
    }
  } catch (err: any) {
    writeAppLog('WARN', 'Splash window initialization skipped', err?.message);
  }
}

function createSystemTray() {
  try {
    const baseImg = resolveAppIconImage();
    if (!baseImg) return;
    const trayImg = baseImg.resize({ width: 16, height: 16 });
    appTray = new Tray(trayImg);
    appTray.setToolTip('Billmate POS — Commercial Terminal');

    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Open Billmate POS',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
          }
        }
      },
      {
        label: 'Check for Software Updates',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
            mainWindow.webContents.send('pos:updates:openModal');
          }
          updateManager?.checkForUpdates({ manual: true }).catch(() => {});
        }
      },
      {
        label: 'Sync Terminal Now',
        click: () => {
          syncWorker?.syncOnce().catch(() => {});
        }
      },
      { type: 'separator' },
      {
        label: 'Quit Billmate POS',
        click: () => {
          isQuittingApp = true;
          app.quit();
        }
      }
    ]);

    appTray.setContextMenu(contextMenu);
    appTray.on('click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
  } catch (err: any) {
    writeAppLog('WARN', 'System tray initialization skipped', err?.message);
  }
}

function initUpdateManager() {
  updateManager = new DesktopUpdateManager({
    currentVersion: app.getVersion() || '1.0.0',
    userDataDir: getDataDir(),
    getAuthorityUrl: () => getAuthorityUrl(),
    resolveAuthorityUrl: () => resolveReachableAuthorityUrl(),
    getTrustedPublicKeys: () => licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS),
    onTrustSyncedPublicKeys: (keys) => {
      const current = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
      licenseCache.saveTrustStore({ ...current, ...keys });
    },
    getDatabasePath: () => activeDbFilePath || null,
    getBackupsDir: () => ensureSecureVault().getLicenseBackupsDir(getActiveLicenseContext().licenseId),
    getActiveLicenseIdentity: () => {
      const ctx = getActiveLicenseContext();
      return {
        licenseId: ctx.licenseId,
        businessId: ctx.businessId,
        businessName: ctx.businessName,
        dbIdentityId: dbManager?.getDbIdentityId(),
        terminalId: localDevice.deviceId
      };
    },
    createEncryptedSnapshot: (destPath: string, reason: string) => {
      if (!dbManager) throw new Error('Database vault is not open.');
      return dbManager.createEncryptedSnapshotFile(destPath, reason);
    },
    verifyAndDecryptSnapshot: (snapshotPath: string) => {
      if (!dbManager) throw new Error('Database vault is not open.');
      return dbManager.verifyAndDecryptInternalSnapshot(snapshotPath);
    },
    serializeDatabaseForExport: () => {
      if (!dbManager) throw new Error('Database vault is not open.');
      return dbManager.serializeForAuthorizedExport();
    },
    restoreFromValidatedBytes: (sqliteBytes: Uint8Array, meta) => {
      rehydrateDatabaseFromValidatedBytes(sqliteBytes, meta);
    },
    onSecurityViolation: (ev) => {
      recordGlobalSecurityViolation(ev);
    },
    onBackupTelemetry: (ev) => {
      try {
        dbManager?.recordBackupAudit({
          actionType: ev.actionType,
          backupId: ev.backupId,
          reason: ev.reason,
          sizeBytes: ev.sizeBytes,
          sha256: ev.sha256,
          status: ev.status,
          details: ev.details
        });
      } catch { /* non-fatal */ }
      diagnosticManager?.flushTelemetryToAuthority().catch(() => {});
    },
    onStatusChanged: (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pos:updates:status', status);
      }
    },
    onProgress: (prog) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pos:updates:progress', prog);
      }
    },
    onNotifyAvailable: (release) => {
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: `Billmate POS v${release.version} Available`,
            body: release.releaseNotes?.summary || 'A verified software update is ready to download.',
            icon: resolveAppIconImage()
          }).show();
        }
      } catch { /* ignore */ }
    },
    onQuitForInstall: () => {
      isQuittingApp = true;
      app.quit();
    }
  });
  updateManager.startLifecycle();
}

function createWindow() {
  const preloadPath = fs.existsSync(path.join(__dirname, 'preload.cjs'))
    ? path.join(__dirname, 'preload.cjs')
    : path.join(__dirname, 'preload.js');

  const splashShownAt = Date.now();
  const iconImg = resolveAppIconImage();

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    frame: false,
    show: false,
    title: 'Billmate POS',
    icon: iconImg || resolveAppIconPath(),
    backgroundColor: '#0c1017',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.setMenuBarVisibility(false);

  mainWindow.on('maximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pos:window:maximized', true);
    }
  });

  mainWindow.on('unmaximize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pos:window:maximized', false);
    }
  });

  mainWindow.once('ready-to-show', () => {
    const elapsed = Date.now() - splashShownAt;
    const delay = Math.max(0, 650 - elapsed);
    setTimeout(() => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
        splashWindow = null;
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    }, delay);
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const distPath = path.join(__dirname, '../dist/index.html');
    if (fs.existsSync(distPath)) {
      mainWindow.loadFile(distPath);
    } else {
      mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
    }
  }
}

// -------------------------------------------------------------
// Strict Online License Verification, Key Pinning & Revocation/404 Lockdown
// -------------------------------------------------------------
let lastOnlineLicenseRefresh: OnlineLicenseRefreshResult | null = null;

async function syncTrustStoreWithAuthority(): Promise<void> {
  try {
    const authorityUrl = getAuthorityUrl();
    const response = await fetch(`${authorityUrl}/api/v1/licensing/public-keys`, {
      signal: AbortSignal.timeout(3000)
    });
    if (response.ok) {
      const data = await response.json();
      if (data.success && data.data && Object.keys(data.data).length > 0) {
        licenseCache.saveTrustStore(data.data, true);
      }
    }
  } catch {
    // Offline mode: gracefully retain local trust store
  }
}

const DEFAULT_VERTICAL_CATEGORIES: Record<string, Array<{ name: string; code: string; desc: string }>> = {
  PHARMACY: [
    { name: 'Medicines & Antibiotics (Oral)', code: 'MED_ORAL', desc: 'Tablets, capsules and oral antibiotics' },
    { name: 'Syrups, Drops & Suspensions', code: 'MED_SYRUP', desc: 'Liquid formulations and pediatric drops' },
    { name: 'Injections & Vaccines', code: 'MED_INJ', desc: 'Injectables and cold-chain temperature vaccines' },
    { name: 'Surgical & Medical Devices', code: 'MED_SURG', desc: 'Bandages, cannulas, syringes, diagnostic kits' },
    { name: 'Baby Care & Nutrition', code: 'BABY_CARE', desc: 'Infant formula, diapers and baby wellness' },
    { name: 'OTC & General Healthcare', code: 'MED_OTC', desc: 'Over-the-counter pain relief and supplements' }
  ],
  GROCERY: [
    { name: 'Grains, Flour & Pulses', code: 'GRAINS_PULSES', desc: 'Atta, chawal, daal, sugar' },
    { name: 'Dairy, Bakery & Eggs', code: 'DAIRY_BAKERY', desc: 'Fresh milk, yogurt, butter, bread' },
    { name: 'Beverages, Tea & Juices', code: 'BEVERAGES', desc: 'Packaged tea, soft drinks, mineral water' },
    { name: 'Spices, Oils & Condiments', code: 'SPICES_OIL', desc: 'Cooking oils, recipe spices, salt' },
    { name: 'Snacks & Confectionery', code: 'SNACKS', desc: 'Biscuits, chips, chocolates' },
    { name: 'Personal & Household Care', code: 'HOUSEHOLD', desc: 'Soaps, detergents, cleaning essentials' }
  ],
  BOUTIQUE: [
    { name: 'Ready-to-Wear Stitched (Women)', code: 'STITCHED_WOMEN', desc: 'Pret, kurti, formal 3-piece suites' },
    { name: 'Unstitched Fabric (Lawn & Silk)', code: 'UNSTITCHED', desc: 'Unstitched seasonal fabric' },
    { name: 'Men Shalwar Kameez & Kurtas', code: 'MEN_WEAR', desc: 'Men formal and casual wear' },
    { name: 'Footwear & Khussas', code: 'FOOTWEAR', desc: 'Traditional and casual footwear' },
    { name: 'Accessories & Shawls', code: 'ACCESSORIES', desc: 'Dupattas, shawls, bags' }
  ],
  RESTAURANT: [
    { name: 'Fast Food & Burgers', code: 'FAST_FOOD', desc: 'Burgers, sandwiches, fries' },
    { name: 'Traditional Karahi & Handi', code: 'DESI_MAINS', desc: 'Chicken/Mutton karahi and curries' },
    { name: 'Barbecue & Tandoor', code: 'BBQ_TANDOOR', desc: 'Seekh kabab, tikka, naan, roti' },
    { name: 'Hot & Cold Beverages', code: 'CAFE_BEV', desc: 'Chai, green tea, cold drinks' },
    { name: 'Desserts & Sweets', code: 'DESSERTS', desc: 'Kheer, gulab jamun, ice cream' }
  ],
  COMPUTER_LAPTOP: [
    { name: 'Laptops & Notebooks', code: 'LAPTOPS', desc: 'Business laptops, gaming notebooks & ultrabooks' },
    { name: 'Desktop PCs & Workstations', code: 'DESKTOPS', desc: 'Custom PC builds, towers & mini PCs' },
    { name: 'Graphics Cards (GPUs) & CPUs', code: 'GPU_CPU', desc: 'NVIDIA/AMD GPUs, Intel/Ryzen processors & motherboards' },
    { name: 'Monitors & Displays', code: 'MONITORS', desc: 'IPS, OLED & high-refresh gaming monitors' },
    { name: 'RAM, SSDs & Storage', code: 'RAM_STORAGE', desc: 'DDR4/DDR5 memory, NVMe SSDs & HDDs' },
    { name: 'Peripherals & Accessories', code: 'PERIPHERALS', desc: 'Keyboards, mice, headsets, chargers & docks' }
  ],
  ELECTRONICS_APPLIANCES: [
    { name: 'Air Conditioners (Inverter AC)', code: 'INVERTER_AC', desc: 'Split & floor-standing DC inverter air conditioners' },
    { name: 'LED & Smart TVs', code: 'SMART_TV', desc: '4K QLED, UHD & Smart LED televisions' },
    { name: 'Refrigerators & Deep Freezers', code: 'FRIDGE_FREEZER', desc: 'Inverter refrigerators, dispensers & deep freezers' },
    { name: 'Washing Machines & Dryers', code: 'WASHERS', desc: 'Automatic front/top-load washers & spinners' },
    { name: 'Kitchen & Home Appliances', code: 'HOME_APPL', desc: 'Microwaves, ovens, geysers, fans & irons' }
  ],
  ELECTRICAL_SANITARY: [
    { name: 'Electrical Cables & Wires', code: 'ELEC_CABLES', desc: 'Copper coils, power cables & flexible wiring' },
    { name: 'Breakers, DB Boxes & Switchgear', code: 'SWITCHGEAR', desc: 'MCB/MCCB breakers, distribution boards & sockets' },
    { name: 'LED Lighting & Ceiling Fans', code: 'LIGHT_FANS', desc: 'Panel lights, floodlights & inverter fans' },
    { name: 'PPRC / uPVC Pipes & Fittings', code: 'PIPES_FIT', desc: 'Water supply & drainage pipes, elbows, valves & tees' },
    { name: 'Sanitary Ware, Taps & Water Pumps', code: 'SANITARY_PUMPS', desc: 'Mixers, basins, tanks & domestic water motors' }
  ],
  SOLAR_INVERTER: [
    { name: 'Solar PV Panels', code: 'SOLAR_PANELS', desc: 'Tier-1 N-Type / Bifacial solar modules' },
    { name: 'Hybrid & On-Grid Inverters', code: 'SOLAR_INV', desc: 'Single-phase & three-phase IP65 solar inverters' },
    { name: 'Lithium & Tubular Batteries', code: 'BATTERIES', desc: 'LiFePO4 wall/rack batteries & deep-cycle banks' },
    { name: 'Mounting Structures & DC Cables', code: 'SOLAR_BOS', desc: 'L2/L3 galvanized frames, PV DC wire & MC4 connectors' },
    { name: 'Solar Breakers, SPD & Earthing', code: 'SOLAR_PROT', desc: 'DC breakers, surge arrestors, changeovers & earthing kits' }
  ],
  TRADE_ELECTRONICS: [
    { name: 'Computers, Laptops & Components', code: 'COMPUTERS_IT', desc: 'Laptops, GPUs, monitors, SSDs & custom PC hardware' },
    { name: 'Home Appliances & Electronics', code: 'APPLIANCES', desc: 'Inverter ACs, LED TVs, refrigerators & washing machines' },
    { name: 'Solar Panels, Inverters & Batteries', code: 'SOLAR_EPC', desc: 'Tier-1 PV panels, hybrid inverters, lithium & tubular batteries' },
    { name: 'Electrical Cables, Breakers & Switchgear', code: 'ELEC_SUPPLIES', desc: 'Copper cables, DB boxes, breakers, lighting & switches' },
    { name: 'Sanitary, Pipes, Fittings & Pumps', code: 'SANITARY_PIPES', desc: 'PPRC/uPVC pipes, bathroom fittings, water motors & tanks' }
  ],
  GENERAL_RETAIL: [
    { name: 'Consumer Electronics & Gadgets', code: 'ELECTRONICS', desc: 'Mobile accessories, chargers, cables' },
    { name: 'Stationery & Office Supplies', code: 'STATIONERY', desc: 'Notebooks, pens, paper' },
    { name: 'Personal Care & Beauty', code: 'BEAUTY', desc: 'Cosmetics, skincare, perfumes' },
    { name: 'Home & Kitchen Essentials', code: 'HOME_GOODS', desc: 'Kitchenware, home appliances' }
  ]
};

function reconcileStoreVerticalOnLicenseRefresh(): void {
  if (!dbManager) return;
  try {
    const ctx = getActiveLicenseContext();
    if (!ctx.licenseId) return;
    const dbVert =
      ctx.businessType === 'pharmacy' ? 'PHARMACY' :
      ctx.businessType === 'grocery' ? 'GROCERY' :
      ctx.businessType === 'boutique' ? 'BOUTIQUE' :
      ctx.businessType === 'restaurant' ? 'RESTAURANT' :
      (ctx.businessType === 'computer_laptop' ||
       ctx.businessType === 'electronics_appliances' ||
       ctx.businessType === 'electrical_sanitary' ||
       ctx.businessType === 'solar_inverter' ||
       ctx.businessType === 'trade_electronics') ? 'TRADE_ELECTRONICS' :
      'GENERAL_RETAIL';
    const catKey =
      ctx.businessType === 'computer_laptop' ? 'COMPUTER_LAPTOP' :
      ctx.businessType === 'electronics_appliances' ? 'ELECTRONICS_APPLIANCES' :
      ctx.businessType === 'electrical_sanitary' ? 'ELECTRICAL_SANITARY' :
      ctx.businessType === 'solar_inverter' ? 'SOLAR_INVERTER' :
      dbVert;
    const targetCats = DEFAULT_VERTICAL_CATEGORIES[catKey] || DEFAULT_VERTICAL_CATEGORIES.GENERAL_RETAIL;

    dbManager.runTransaction((db) => {
      const stores = db.prepare('SELECT id, vertical FROM stores WHERE license_id = ?').all(ctx.licenseId) as any[];
      const now = new Date().toISOString();
      for (const st of stores) {
        if (st.vertical !== dbVert) {
          db.prepare('UPDATE stores SET vertical = ?, updated_at = ? WHERE id = ?').run(dbVert, now, st.id);
        }
        const targetIds = new Set(targetCats.map((c) => `cat_${c.code.toLowerCase()}_${String(st.id).slice(-6)}`));
        const hasTargetAlready = db
          .prepare('SELECT COUNT(*) as cnt FROM categories WHERE store_id = ? AND id = ?')
          .get(st.id, Array.from(targetIds)[0] || '') as any;
        if (!hasTargetAlready?.cnt) {
          // Prune unused auto-seeded categories from a previous vertical ONLY when they have 0 products
          const existingAutoCats = db
            .prepare(`SELECT id FROM categories WHERE store_id = ? AND id LIKE 'cat_%'`)
            .all(st.id) as any[];
          for (const ec of existingAutoCats) {
            if (!targetIds.has(ec.id)) {
              const used = db.prepare('SELECT COUNT(*) as cnt FROM products WHERE category_id = ?').get(ec.id) as any;
              if (!used?.cnt) {
                db.prepare('DELETE FROM categories WHERE id = ?').run(ec.id);
              }
            }
          }
          for (const cat of targetCats) {
            const catId = `cat_${cat.code.toLowerCase()}_${String(st.id).slice(-6)}`;
            db.prepare(`
              INSERT OR IGNORE INTO categories (id, store_id, name, code, description, sort_order, is_active, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)
            `).run(catId, st.id, cat.name, `${cat.code}_${String(st.id).slice(-6)}`, cat.desc, now, now);
          }
        }
      }
    });
  } catch {
    // Non-fatal reconciliation
  }
}

async function attemptLeaseRenewal(customAuthorityUrl?: string): Promise<OnlineLicenseRefreshResult> {
  if (customAuthorityUrl && customAuthorityUrl.trim()) {
    let clean = customAuthorityUrl.trim();
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
      clean = `http://${clean}`;
    }
    clean = clean.replace(/\/+$/, '');
    licenseCache.saveAuthorityUrl(clean);
    lanDaemon?.setAuthorityUrl(clean);
    syncWorker?.setContext({ cloudSyncUrl: clean });
  }

  const result = await verifyAndRenewOnlineLicense({
    licenseCache,
    localDeviceId: localDevice.deviceId,
    authorityUrl: getAuthorityUrl(),
    fallbackProductionUrl: DEFAULT_PRODUCTION_AUTHORITY_URL,
    allowProductionFallback: true,
    discoverLanUrl: () => discoverLicenseAuthorityUrl(2000),
    onAuthorityUrlChanged: (newUrl) => {
      lanDaemon?.setAuthorityUrl(newUrl);
      syncWorker?.setContext({ cloudSyncUrl: newUrl });
    },
    onInvalidated: (reason, errorCode) => {
      writeAppLog('WARN', `Online Authority invalidated local license [${errorCode}]: ${reason}`);
      recordGlobalSecurityViolation({
        violationType: 'LICENSE_INVALIDATED_BY_AUTHORITY',
        severity: 'HIGH',
        message: reason,
        details: { errorCode, authorityUrl: getAuthorityUrl() }
      });
      // Switch away from any previously mounted tenant vault immediately
      try {
        switchOrInitDatabaseVault('', '', '');
      } catch { /* ignore */ }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pos:license:revoked', {
          reason,
          errorCode
        });
      }
    },
    onArtifactRefreshed: (artifact, syncToken) => {
      reconcileStoreVerticalOnLicenseRefresh();
      updateSyncEngineStoreContext(
        resolveActiveStoreId(artifact.payload.business_id),
        artifact.payload.max_devices,
        artifact.payload.license_id,
        getAuthorityUrl(),
        syncToken
      );
    }
  });

  lastKnownAuthorityOnline = result.onlineReachable;
  lastOnlineLicenseRefresh = result;
  return result;
}

// Continuous background license & lease verification daemon: check every 45 seconds
setInterval(() => {
  if (licenseCache.getLicense()) {
    attemptLeaseRenewal().catch(() => {});
  }
}, 45 * 1000);

// -------------------------------------------------------------
// 1. IPC Handlers for Licensing (Client-Side + Online Enforcement)
// -------------------------------------------------------------

ipcMain.handle('pos:getLicenseStatus', async (): Promise<OfflineVerificationResult> => {
  const cachedBefore = licenseCache.getLicense();
  if (!cachedBefore) {
    return { isValid: false, errorCode: 'NO_LICENSE', errorMessage: 'Application not activated.' };
  }

  // Always verify online against Authority Server whenever reachable (enforces 404 deleted, 403 revoked, & key pinning!)
  const onlineCheck = await attemptLeaseRenewal().catch(() => null);

  // If online verification purged a deleted / non-existent / revoked / wrong-server license, lock immediately!
  const cachedLicense = licenseCache.getLicense();
  if (!cachedLicense || onlineCheck?.invalidated) {
    return {
      isValid: false,
      errorCode: (onlineCheck?.statusCode as any) || 'LICENSE_REVOKED',
      errorMessage:
        onlineCheck?.message ||
        'License does not exist or has been revoked on the License Authority Server.'
    };
  }

  const trustStore = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
  const lastTrustedTs = licenseCache.getLastTrustedTimestamp();

  // 1. Primary node-locked license verification (plan entitlements, max devices, long-term calendar expiry)
  const licenseResult = verifyOfflineLicense(
    cachedLicense,
    localDevice.deviceId,
    trustStore,
    lastTrustedTs
  );

  if (!licenseResult.isValid) {
    if (licenseResult.errorCode === 'CLOCK_ROLLBACK') {
      recordGlobalSecurityViolation({
        violationType: 'CLOCK_MANIPULATION_DETECTED',
        severity: 'CRITICAL',
        message: licenseResult.errorMessage || 'System clock rollback detected during license verification.',
        details: { lastTrustedTs, currentSystemNow: Date.now() }
      });
    }
    return licenseResult;
  }

  // 2. Rolling 14-day signed lease certificate + tamper-sealed air-gapped extension verification
  const airgapExt = licenseCache.getValidAirgapExtension(cachedLicense.payload.license_id, localDevice.deviceId);
  const cachedLease = licenseCache.getLease();
  if (!cachedLease && !airgapExt) {
    const refreshRes = await attemptLeaseRenewal().catch(() => null);
    if (!refreshRes?.renewed) {
      return {
        isValid: false,
        errorCode: 'LEASE_EXPIRED',
        errorMessage: 'Offline authorization period has expired. Connect terminal to the internet or use Air-Gapped WhatsApp / QR Lease Extension.'
      };
    }
  }

  const leaseSummary = getLeaseStatusSummary(
    licenseCache.getLease(),
    localDevice.deviceId,
    trustStore,
    lastTrustedTs,
    airgapExt
  );
  if (!leaseSummary.isValid) {
    if (leaseSummary.errorCode === 'CLOCK_ROLLBACK') {
      recordGlobalSecurityViolation({
        violationType: 'CLOCK_MANIPULATION_DETECTED',
        severity: 'CRITICAL',
        message: leaseSummary.errorMessage || 'System clock rollback detected during lease verification.',
        details: { lastTrustedTs, currentSystemNow: Date.now() }
      });
    }
    return {
      isValid: false,
      errorCode: (leaseSummary.errorCode as any) || 'LEASE_EXPIRED',
      errorMessage: leaseSummary.errorMessage || 'Offline authorization expired.'
    };
  }

  // Record verified monotonic timestamp
  licenseCache.recordTrustedTimestamp(Date.now());

  return licenseResult;
});

function redeemOfflineExtensionPinInternal(providedPin: string) {
  const cachedLicense = licenseCache.getLicense();
  if (!cachedLicense) {
    return { success: false, error: 'No activated license found on this terminal.' };
  }
  const licenseId = cachedLicense.payload.license_id;
  const cachedLease = licenseCache.getLease();
  const trustStore = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
  const lastTrustedTs = licenseCache.getLastTrustedTimestamp();
  const airgapState = licenseCache.getAirgapState(licenseId, localDevice.deviceId);

  const verification = verifyAirgapExtensionPin({
    enteredPin: providedPin,
    activeChallenge: airgapState.activeChallenge,
    consumedCounters: airgapState.consumedCounters,
    localDeviceId: localDevice.deviceId,
    licenseArtifact: cachedLicense,
    leaseArtifact: cachedLease,
    trustedKeyRegistry: trustStore,
    lastTrustedTimestamp: lastTrustedTs
  });

  if (!verification.isValid) {
    if (airgapState.activeChallenge && airgapState.activeChallenge.status === 'ACTIVE') {
      airgapState.activeChallenge.failedAttempts = (airgapState.activeChallenge.failedAttempts || 0) + 1;
      if (airgapState.activeChallenge.failedAttempts >= 5) {
        airgapState.activeChallenge.status = 'LOCKED_OUT';
      }
      licenseCache.saveAirgapState(airgapState);
    }

    const violationCode: SecurityViolationType =
      verification.failureReason === 'PIN_ALREADY_REDEEMED'
        ? 'OFFLINE_PIN_REPLAYED'
        : verification.failureReason === 'TERMINAL_MISMATCH' || verification.failureReason === 'LICENSE_MISMATCH'
        ? 'OFFLINE_PIN_WRONG_TERMINAL'
        : verification.failureReason === 'CLOCK_ROLLBACK'
        ? 'CLOCK_MANIPULATION_DETECTED'
        : 'OFFLINE_PIN_INVALID';

    recordGlobalSecurityViolation({
      violationType: violationCode,
      severity: 'HIGH',
      message: verification.errorMessage || 'Rejected invalid offline lease extension PIN.',
      details: {
        failureReason: verification.failureReason,
        challengeId: airgapState.activeChallenge?.challengeId,
        counter: airgapState.activeChallenge?.counter,
        failedAttempts: airgapState.activeChallenge?.failedAttempts
      }
    });

    return {
      success: false,
      failureReason: verification.failureReason,
      error: verification.errorMessage,
      challenge: airgapState.activeChallenge
        ? {
            ...airgapState.activeChallenge,
            qrSvg: renderQrCodeSvg(airgapState.activeChallenge.encodedChallenge, { pixelSize: 236 })
          }
        : null
    };
  }

  const nowIso = new Date().toISOString();
  const extRecord = {
    licenseId,
    deviceId: localDevice.deviceId,
    challengeId: verification.challengeId!,
    counter: verification.counter!,
    grantedDays: verification.grantedDays!,
    validUntilIso: verification.validUntilIso!,
    grantedAtIso: nowIso
  };

  if (!airgapState.consumedCounters.includes(verification.counter!)) {
    airgapState.consumedCounters.push(verification.counter!);
  }
  if (airgapState.activeChallenge) {
    airgapState.activeChallenge.status = 'REDEEMED';
  }
  airgapState.activeExtension = extRecord;
  airgapState.extensionHistory = [...(airgapState.extensionHistory || []), extRecord].slice(-50);
  licenseCache.saveAirgapState(airgapState);
  licenseCache.recordTrustedTimestamp(Date.now());

  try {
    dbManager?.appendIntegrityAudit('OFFLINE_AIRGAP_LEASE_EXTENDED', 'LICENSE_LEASE', verification.challengeId!, {
      counter: verification.counter,
      grantedDays: verification.grantedDays,
      validUntil: verification.validUntilIso
    });
  } catch { /* ignore */ }

  return {
    success: true,
    grantedDays: verification.grantedDays,
    validUntil: verification.validUntilIso,
    counter: verification.counter,
    challengeId: verification.challengeId
  };
}

ipcMain.handle('pos:licensing:emergencyUnlock', async (_event: IpcMainInvokeEvent, code: string) => {
  return redeemOfflineExtensionPinInternal(code);
});

ipcMain.handle('pos:licensing:redeemAirgapPin', async (_event: IpcMainInvokeEvent, code: string) => {
  return redeemOfflineExtensionPinInternal(code);
});

ipcMain.handle(
  'pos:licensing:getOrCreateAirgapChallenge',
  async (_event: IpcMainInvokeEvent, opts?: { requestedDays?: 7 | 14 | 30; forceNew?: boolean }) => {
    const cachedLicense = licenseCache.getLicense();
    if (!cachedLicense) {
      return { success: false, error: 'Activate a commercial license on this terminal first.' };
    }
    const licenseId = cachedLicense.payload.license_id;
    const cachedLease = licenseCache.getLease();
    const state = licenseCache.getAirgapState(licenseId, localDevice.deviceId);
    const nowMs = Date.now();
    const reqDays: 7 | 14 | 30 = opts?.requestedDays === 7 || opts?.requestedDays === 30 ? opts.requestedDays : 14;

    const existing = state.activeChallenge;
    const existingValid =
      !opts?.forceNew &&
      existing &&
      existing.status === 'ACTIVE' &&
      existing.failedAttempts < 5 &&
      !state.consumedCounters.includes(existing.counter) &&
      new Date(existing.expiresAt).getTime() > nowMs;

    if (existingValid && existing) {
      return {
        success: true,
        challenge: {
          ...existing,
          qrSvg: renderQrCodeSvg(existing.encodedChallenge, { pixelSize: 236 })
        }
      };
    }

    const nextCounter = Math.max(state.monotonicCounter, ...state.consumedCounters, 0) + 1;
    const built = buildAirgapLeaseChallenge({
      licenseArtifact: cachedLicense,
      leaseArtifact: cachedLease,
      localDeviceId: localDevice.deviceId,
      counter: nextCounter,
      requestedDays: reqDays,
      nowMs
    });

    const persisted = {
      challengeId: built.payload.cid,
      licenseId,
      businessId: cachedLicense.payload.business_id,
      businessName: cachedLicense.payload.business_name || 'Licensed Store',
      deviceId: localDevice.deviceId,
      counter: nextCounter,
      currentLeaseValidUntil: built.payload.lseExp,
      licenseExpiresAt: built.payload.licExp,
      requestedDays: reqDays,
      nonce: built.payload.n,
      createdAt: built.payload.iat,
      expiresAt: built.payload.exp,
      failedAttempts: 0,
      status: 'ACTIVE' as const,
      encodedChallenge: built.encodedChallenge
    };

    state.monotonicCounter = nextCounter;
    state.activeChallenge = persisted;
    licenseCache.saveAirgapState(state);

    return {
      success: true,
      challenge: {
        ...persisted,
        qrSvg: built.qrSvg
      }
    };
  }
);

ipcMain.handle(
  'pos:licensing:getOfflineActivationRequest',
  async (_event: IpcMainInvokeEvent, opts?: { deviceName?: string; licenseKeyHint?: string }) => {
    const built = buildOfflineActivationRequest({
      deviceId: localDevice.deviceId,
      hardwareHash: localDevice.stableProfileHash,
      deviceName: opts?.deviceName || localDevice.hostname || 'POS Terminal',
      platform: localDevice.platform,
      osRelease: localDevice.osRelease,
      appVersion: app.getVersion() || '1.0.0',
      licenseKeyHint: opts?.licenseKeyHint
    });
    return {
      success: true,
      ...built
    };
  }
);

function applyVerifiedOfflineActivationBundle(rawBundleText: string) {
  const trustStore = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
  const lastTrustedTs = licenseCache.getLastTrustedTimestamp();
  const verified = verifyOfflineActivationBundle(rawBundleText, localDevice.deviceId, trustStore, lastTrustedTs);
  if (!verified.isValid || !verified.bundle) {
    recordGlobalSecurityViolation({
      violationType: 'OFFLINE_PIN_INVALID',
      severity: 'HIGH',
      message: verified.errorMessage || 'Rejected invalid offline terminal activation bundle.',
      details: { errorCode: verified.errorCode }
    });
    return { success: false, error: verified.errorMessage || 'Offline activation bundle verification failed.' };
  }

  const { licenseArtifact, leaseArtifact, syncToken } = verified.bundle;
  licenseCache.saveLicense(licenseArtifact);
  licenseCache.saveLease(leaseArtifact);
  if (syncToken) {
    licenseCache.saveSyncToken(syncToken);
  }
  licenseCache.recordTrustedTimestamp(Date.now());

  // Switch immediately to the isolated encrypted SQLite vault for this license!
  switchOrInitDatabaseVault(
    licenseArtifact.payload.license_id,
    licenseArtifact.payload.business_id,
    licenseArtifact.payload.business_name
  );

  try {
    dbManager?.appendIntegrityAudit('OFFLINE_TERMINAL_ACTIVATED', 'LICENSE', licenseArtifact.payload.license_id, {
      bundleId: verified.bundle.bundleId,
      deviceId: localDevice.deviceId
    });
  } catch { /* ignore */ }

  return {
    success: true,
    payload: licenseArtifact.payload
  };
}

ipcMain.handle('pos:licensing:activateOfflineBundle', async (_event: IpcMainInvokeEvent, rawBundleText: string) => {
  return applyVerifiedOfflineActivationBundle(rawBundleText);
});

ipcMain.handle('pos:licensing:importOfflineActivationFile', async () => {
  if (!mainWindow) return { success: false, error: 'Main window is not initialized.' };
  const openRes = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Signed Billmate Offline Activation Bundle',
    properties: ['openFile'],
    filters: [
      { name: 'Billmate Activation Bundle', extensions: ['billmate-activation', 'json', 'txt'] }
    ]
  });
  if (openRes.canceled || openRes.filePaths.length === 0) {
    return { success: false, canceled: true };
  }
  const content = fs.readFileSync(openRes.filePaths[0], 'utf-8');
  return applyVerifiedOfflineActivationBundle(content);
});

ipcMain.handle('pos:licensing:updateArtifact', async (_event: IpcMainInvokeEvent, artifact: SignedLicenseArtifact, syncToken?: string) => {
  if (!artifact?.payload || !artifact?.signature) {
    return { success: false, error: 'Malformed artifact' };
  }
  const trustStore = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
  const res = verifyOfflineLicense(artifact, localDevice.deviceId, trustStore, licenseCache.getLastTrustedTimestamp());
  if (!res.isValid) {
    return { success: false, error: res.errorMessage };
  }
  licenseCache.saveLicense(artifact);
  if (syncToken) {
    licenseCache.saveSyncToken(syncToken);
  }
  switchOrInitDatabaseVault(
    artifact.payload.license_id,
    artifact.payload.business_id,
    artifact.payload.business_name
  );
  updateSyncEngineStoreContext(
    resolveActiveStoreId(artifact.payload.business_id),
    artifact.payload.max_devices,
    artifact.payload.license_id,
    getAuthorityUrl(),
    syncToken
  );
  return { success: true, payload: res.payload };
});

ipcMain.handle('pos:licensing:getLeaseStatus', async () => {
  const trustStore = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
  const lastTrustedTs = licenseCache.getLastTrustedTimestamp();
  const cachedLicense = licenseCache.getLicense();
  const cachedLease = licenseCache.getLease();
  const airgapExt = cachedLicense
    ? licenseCache.getValidAirgapExtension(cachedLicense.payload.license_id, localDevice.deviceId)
    : null;
  const summary = getLeaseStatusSummary(cachedLease, localDevice.deviceId, trustStore, lastTrustedTs, airgapExt);
  return {
    ...summary,
    isOfflineOperating: !lastKnownAuthorityOnline,
    authorityUrl: getAuthorityUrl(),
    licenseKey: cachedLicense?.payload?.license_key || null,
    businessName: cachedLicense?.payload?.business_name || null,
    licenseId: cachedLicense?.payload?.license_id || null,
    lastRefresh: lastOnlineLicenseRefresh
  };
});

ipcMain.handle('pos:licensing:renewLeaseNow', async (_event: IpcMainInvokeEvent, customAuthorityUrl?: string) => {
  const refresh = await attemptLeaseRenewal(customAuthorityUrl);
  const trustStore = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
  const lastTrustedTs = licenseCache.getLastTrustedTimestamp();
  const cachedLicense = licenseCache.getLicense();
  const cachedLease = licenseCache.getLease();
  const airgapExt = cachedLicense
    ? licenseCache.getValidAirgapExtension(cachedLicense.payload.license_id, localDevice.deviceId)
    : null;
  return {
    success: refresh.renewed,
    refresh,
    leaseSummary: {
      ...getLeaseStatusSummary(cachedLease, localDevice.deviceId, trustStore, lastTrustedTs, airgapExt),
      isOfflineOperating: !refresh.onlineReachable,
      authorityUrl: refresh.authorityUrl,
      licenseKey: cachedLicense?.payload?.license_key || null,
      businessName: cachedLicense?.payload?.business_name || null,
      licenseId: cachedLicense?.payload?.license_id || null,
      lastRefresh: refresh
    }
  };
});

ipcMain.handle('pos:licensing:deactivateLocal', async (_event: IpcMainInvokeEvent, reason?: string) => {
  const prev = licenseCache.getLicense();
  licenseCache.clearLicense();
  try {
    switchOrInitDatabaseVault('', '', '');
  } catch { /* ignore */ }
  const msg =
    reason ||
    `Local license ${prev?.payload?.license_key || ''} disconnected from this terminal. Activate a commercial license to continue.`;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pos:license:revoked', {
      reason: msg,
      errorCode: 'MANUAL_DEACTIVATION'
    });
  }
  return { success: true };
});

ipcMain.handle('pos:getDeviceInfo', async () => {
  return localDevice;
});

ipcMain.handle('pos:licensing:getAuthorityUrl', async () => {
  return getAuthorityUrl();
});

ipcMain.handle('pos:licensing:checkServerHealth', async (_event: IpcMainInvokeEvent, url?: string) => {
  let target = (url && url.trim()) || getAuthorityUrl();
  if (!target.startsWith('http://') && !target.startsWith('https://')) {
    target = `http://${target}`;
  }
  target = target.replace(/\/+$/, '');
  const reachable = await verifyAuthorityHttpUrl(target, 1200);
  if (reachable) {
    licenseCache.saveAuthorityUrl(target);
    lanDaemon?.setAuthorityUrl(target);
    syncWorker?.setContext({ cloudSyncUrl: target });
  }
  return { reachable, url: target };
});

ipcMain.handle('pos:licensing:discoverServer', async () => {
  // 1. Always prefer the configured Cloud VPS / non-localhost Authority URL first when reachable
  const current = getAuthorityUrl();
  const primaryCloudTarget = isLegacyLocalhostUrl(current) ? DEFAULT_PRODUCTION_AUTHORITY_URL : current;
  if (await verifyAuthorityHttpUrl(primaryCloudTarget, 1800)) {
    licenseCache.saveAuthorityUrl(primaryCloudTarget);
    lanDaemon?.setAuthorityUrl(primaryCloudTarget);
    syncWorker?.setContext({ cloudSyncUrl: primaryCloudTarget });
    return { success: true, reachable: true, url: primaryCloudTarget };
  }

  // 2. If Cloud VPS is unreachable (offline LAN deployment), scan local LAN / Wi-Fi / direct cable
  const discovered = await discoverLicenseAuthorityUrl(2400);
  if (discovered && (!app.isPackaged || !isLegacyLocalhostUrl(discovered))) {
    licenseCache.saveAuthorityUrl(discovered);
    lanDaemon?.setAuthorityUrl(discovered);
    syncWorker?.setContext({ cloudSyncUrl: discovered });
    return { success: true, reachable: true, url: discovered };
  }

  return { success: false, reachable: false, url: primaryCloudTarget };
});

ipcMain.handle('pos:licensing:setAuthorityUrl', async (_event: IpcMainInvokeEvent, url: string) => {
  if (url && typeof url === 'string') {
    let cleanUrl = url.trim();
    if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
      cleanUrl = `http://${cleanUrl}`;
    }
    cleanUrl = cleanUrl.replace(/\/+$/, '');
    licenseCache.saveAuthorityUrl(cleanUrl);
    lanDaemon?.setAuthorityUrl(cleanUrl);
    syncWorker?.setContext({ cloudSyncUrl: cleanUrl });
    return { success: true, url: cleanUrl };
  }
  return { success: false, error: 'Invalid URL' };
});

ipcMain.handle('pos:activateLicense', async (event: IpcMainInvokeEvent, activationCode: string, deviceName: string, customAuthorityUrl?: string) => {
  let attemptedUrl = customAuthorityUrl || getAuthorityUrl();
  try {
    // Automatically discover server over Wi-Fi / LAN cable if default localhost:4000 is not running on this device!
    const authorityUrl = await resolveReachableAuthorityUrl(customAuthorityUrl);
    attemptedUrl = authorityUrl;

    const res = await fetch(`${authorityUrl}/api/v1/licensing/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        licenseKey: activationCode.trim().toUpperCase(),
        deviceId: localDevice.deviceId,
        deviceName: deviceName || localDevice.hostname,
        platform: localDevice.platform,
        appVersion: app.getVersion() || '1.0.3'
      }),
      signal: AbortSignal.timeout(7000)
    });

    const json = await res.json();
    if (!res.ok || !json.success) {
      return { success: false, error: json.error || 'Activation failed on License Authority.' };
    }

    const artifact: SignedLicenseArtifact = json.data.licenseArtifact;
    const leaseArtifact: SignedLeaseArtifact | undefined = json.data.leaseArtifact;
    const issuedSyncToken: string | undefined = json.data.syncToken;

    // Sync Authority Server's public keys BEFORE offline Ed25519 signature verification so fresh 24/7 servers work immediately!
    let currentTrust = licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS);
    if (json.data.publicKeys && typeof json.data.publicKeys === 'object') {
      currentTrust = { ...currentTrust, ...json.data.publicKeys };
      licenseCache.saveTrustStore(currentTrust);
    } else {
      try {
        const pkRes = await fetch(`${authorityUrl}/api/v1/licensing/public-keys`);
        if (pkRes.ok) {
          const pkJson = await pkRes.json();
          if (pkJson.success && pkJson.data) {
            currentTrust = { ...currentTrust, ...pkJson.data };
            licenseCache.saveTrustStore(currentTrust);
          }
        }
      } catch { /* fallback to existing trust store */ }
    }

    const lastTrustedTs = licenseCache.getLastTrustedTimestamp();

    const verifyResult = verifyOfflineLicense(
      artifact,
      localDevice.deviceId,
      currentTrust,
      lastTrustedTs
    );

    if (!verifyResult.isValid) {
      return { success: false, error: `Invalid license signature: ${verifyResult.errorMessage}` };
    }

    licenseCache.saveLicense(artifact);
    licenseCache.saveAuthorityUrl(authorityUrl);
    if (leaseArtifact) {
      licenseCache.saveLease(leaseArtifact);
    }
    if (issuedSyncToken) {
      licenseCache.saveSyncToken(issuedSyncToken);
    }
    licenseCache.recordTrustedTimestamp(Date.now());
    lastKnownAuthorityOnline = true;

    // Switch to dedicated encrypted per-license SQLite vault BEFORE syncing or onboarding!
    switchOrInitDatabaseVault(
      artifact.payload.license_id,
      artifact.payload.business_id,
      artifact.payload.business_name
    );

    // Update Sync Engine (both Central Relay & LAN Mesh) with license & business identity
    const existingLicStore = dbManager.getRawDb()
      .prepare('SELECT id FROM stores WHERE license_id = ? LIMIT 1')
      .get(artifact.payload.license_id) as any;
    const targetStoreId = existingLicStore?.id || artifact.payload.business_id || 'store_default';
    updateSyncEngineStoreContext(
      targetStoreId,
      artifact.payload.max_devices,
      artifact.payload.license_id,
      authorityUrl,
      issuedSyncToken
    );

    // Seed any local records ONLY if this license already has a local store, then IMMEDIATELY pull existing
    // business setup (Store, Settings, Admin/Cashier Users, Products, Sales) from Central Server & LAN Peers
    // so a secondary terminal joining an existing license skips onboarding completely!
    try {
      if (existingLicStore?.id) {
        enqueueLocalStateBackfill(dbManager.getRawDb(), artifact.payload.license_id, existingLicStore.id);
      }
      if (syncWorker) {
        await syncWorker.bootstrapPullNow(true);
      }
    } catch (bootErr: any) {
      console.warn('[SyncEngine] Post-activation bootstrap sync notice:', bootErr.message);
    }

    return { success: true, payload: verifyResult.payload, authorityUrl, syncToken: issuedSyncToken };
  } catch (err: any) {
    const causeCode = err?.cause?.code || err?.code || '';
    const isLocalhost = attemptedUrl.includes('localhost') || attemptedUrl.includes('127.0.0.1');
    if (isLocalhost) {
      return {
        success: false,
        attemptedUrl,
        error: `Could not find a License Server on this PC or local network (${attemptedUrl}). Enter your Main Server IP below (e.g. http://192.168.1.14:4000) or verify Wi-Fi AP Isolation / Windows Firewall allows TCP port 4000.`
      };
    }
    return {
      success: false,
      attemptedUrl,
      error: `Cannot reach License Server at ${attemptedUrl} (${causeCode || err.message}). Check that the server is running on System 1, Windows Firewall allows TCP port 4000, and router Wi-Fi Client/AP Isolation is disabled.`
    };
  }
});

// -------------------------------------------------------------
// 2. IPC Handlers for Store Onboarding & Setup Wizard
// -------------------------------------------------------------

ipcMain.handle('pos:onboarding:getStatus', async () => {
  const { licenseId, businessId, businessType, artifact } = getActiveLicenseContext();
  const rawDb = dbManager.getRawDb();

  // If no license is active, onboarding cannot complete
  if (!licenseId || !artifact) {
    return {
      isConfigured: false,
      storeCount: 0,
      userCount: 0,
      licenseActive: false,
      businessType: 'general_retail'
    };
  }

  let storeCount = (rawDb.prepare(
    'SELECT COUNT(*) as cnt FROM stores WHERE license_id = ?'
  ).get(licenseId) as any)?.cnt || 0;
  let userCount = (rawDb.prepare(
    'SELECT COUNT(*) as cnt FROM users WHERE license_id = ? AND is_active = 1'
  ).get(licenseId) as any)?.cnt || 0;

  // If local DB has not yet received onboarding records for THIS license, perform an immediate pull from
  // Central Server Relay & LAN/Wi-Fi Peers before deciding whether onboarding is needed!
  if ((storeCount === 0 || userCount === 0) && syncWorker) {
    try {
      updateSyncEngineStoreContext(
        businessId || 'store_default',
        artifact.payload.max_devices,
        licenseId,
        getAuthorityUrl(),
        licenseCache.getSyncToken() || undefined
      );
      await syncWorker.bootstrapPullNow(true);
      storeCount = (rawDb.prepare(
        'SELECT COUNT(*) as cnt FROM stores WHERE license_id = ?'
      ).get(licenseId) as any)?.cnt || 0;
      userCount = (rawDb.prepare(
        'SELECT COUNT(*) as cnt FROM users WHERE license_id = ? AND is_active = 1'
      ).get(licenseId) as any)?.cnt || 0;
    } catch {
      // Offline / first terminal setup: proceed to onboarding wizard
    }
  }

  return {
    isConfigured: storeCount > 0 && userCount > 0,
    storeCount,
    userCount,
    licenseActive: true,
    businessType
  };
});

ipcMain.handle('pos:onboarding:complete', async (event: IpcMainInvokeEvent, payload: {
  storeId?: string;
  storeName: string;
  storeCode?: string;
  vertical: string;
  city: string;
  phone?: string;
  address?: string;
  shiftMode: string;
  adminFullName: string;
  adminUsername: string;
  adminPin: string;
  cashierFullName?: string;
  cashierUsername?: string;
  cashierPin?: string;
}) => {
  const { licenseId, businessId, businessType, artifact } = getActiveLicenseContext();
  const effectiveLicenseId = licenseId || 'default_license';

  const onboardingResult = dbManager.runTransaction((db) => {
    // Use license-unique store ID if businessId was already bound to an older license on this PC
    let storeId = payload.storeId || businessId || `store_${Date.now()}`;
    const existingOtherLic = db.prepare('SELECT license_id FROM stores WHERE id = ?').get(storeId) as any;
    if (existingOtherLic && existingOtherLic.license_id && existingOtherLic.license_id !== effectiveLicenseId) {
      storeId = `${storeId}_${effectiveLicenseId.slice(-6)}`;
    }

    const storeCode = (payload.storeCode || payload.storeName.substring(0, 4)).toUpperCase();
    const now = new Date().toISOString();
    const effectiveShiftMode = payload.shiftMode || 'DISABLED';

    // 1. Insert Store Profile scoped to license (conflict-safe)
    db.prepare(`
      INSERT INTO stores (id, name, code, vertical, license_id, business_id, phone, address, city, currency, is_headquarters, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PKR', 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        vertical = excluded.vertical,
        license_id = excluded.license_id,
        business_id = excluded.business_id,
        city = excluded.city,
        updated_at = excluded.updated_at
    `).run(
      storeId,
      payload.storeName.trim(),
      storeCode,
      payload.vertical || 'GENERAL_RETAIL',
      effectiveLicenseId,
      businessId,
      payload.phone || '',
      payload.address || '',
      payload.city || 'Lahore',
      now,
      now
    );

    // 2. Insert Store Operational Settings with License-Specific Bill Format
    const initialReceiptCfg = getLicenseDefaultReceiptConfig(
      payload.vertical || businessType,
      artifact?.payload?.features
    );
    db.prepare(`
      INSERT INTO store_settings (store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, receipt_config_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(store_id) DO UPDATE SET
        shift_mode = excluded.shift_mode,
        receipt_header = excluded.receipt_header,
        receipt_config_json = CASE WHEN store_settings.receipt_config_json IS NULL OR store_settings.receipt_config_json = '{}' THEN excluded.receipt_config_json ELSE store_settings.receipt_config_json END,
        updated_at = excluded.updated_at
    `).run(
      storeId,
      effectiveShiftMode,
      payload.storeName.trim(),
      'Thank you for your business! Items returnable within 7 days with receipt.',
      initialReceiptCfg.enableBarcodePrinting ? 1 : 0,
      JSON.stringify(initialReceiptCfg),
      now,
      now
    );

    // 3. Insert Standard Tax Rates scoped to store
    const taxRates = [
      { id: `tax_fbr_gst_18_${storeId.slice(-6)}`, name: 'FBR Standard GST (18%)', code: `FBR_GST_18_${storeId.slice(-6)}`, jurisdiction: 'Federal FBR', basisPoints: 1800, type: 'TAX_EXCLUSIVE' },
      { id: `tax_pra_service_16_${storeId.slice(-6)}`, name: 'PRA Provincial Tax (16%)', code: `PRA_16_${storeId.slice(-6)}`, jurisdiction: 'Punjab PRA', basisPoints: 1600, type: 'TAX_INCLUSIVE' },
      { id: `tax_exempt_0_${storeId.slice(-6)}`, name: 'Zero-Rated / Tax Exempt', code: `EXEMPT_0_${storeId.slice(-6)}`, jurisdiction: 'National', basisPoints: 0, type: 'EXEMPT' }
    ];

    for (const t of taxRates) {
      db.prepare(`
        INSERT OR IGNORE INTO tax_rates (id, store_id, name, code, jurisdiction, rate_basis_points, tax_type, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(t.id, storeId, t.name, t.code, t.jurisdiction, t.basisPoints, t.type, now, now);
    }

    // 4. Insert Default Vertical Taxonomy / Categories scoped to storeId
    const mappedCategoryKey =
      businessType === 'computer_laptop' ? 'COMPUTER_LAPTOP' :
      businessType === 'electronics_appliances' ? 'ELECTRONICS_APPLIANCES' :
      businessType === 'electrical_sanitary' ? 'ELECTRICAL_SANITARY' :
      businessType === 'solar_inverter' ? 'SOLAR_INVERTER' :
      payload.vertical;
    const categories = DEFAULT_VERTICAL_CATEGORIES[mappedCategoryKey] || DEFAULT_VERTICAL_CATEGORIES[payload.vertical] || DEFAULT_VERTICAL_CATEGORIES.GENERAL_RETAIL;
    for (const cat of categories) {
      const catId = `cat_${cat.code.toLowerCase()}_${storeId.slice(-6)}`;
      db.prepare(`
        INSERT OR IGNORE INTO categories (id, store_id, name, code, description, sort_order, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)
      `).run(catId, storeId, cat.name, `${cat.code}_${storeId.slice(-6)}`, cat.desc, now, now);
    }

    // 4b. Seed Default Restaurant Dining Floors & Tables on brand-new RESTAURANT onboarding so Waiters/Cashiers can seat guests immediately
    if (payload.vertical === 'RESTAURANT' || businessType === 'restaurant') {
      const existingFloorCount = (db.prepare('SELECT COUNT(*) as cnt FROM restaurant_floors WHERE store_id = ?').get(storeId) as any)?.cnt || 0;
      if (existingFloorCount === 0) {
        const defaultFloors = [
          {
            id: `flr_main_${storeId.slice(-6)}`,
            name: 'Main Dining Hall',
            sortOrder: 0,
            tables: [
              { num: 'Table 01', cap: 4 },
              { num: 'Table 02', cap: 4 },
              { num: 'Table 03', cap: 2 },
              { num: 'Table 04', cap: 6 },
              { num: 'Table 05', cap: 4 },
              { num: 'Table 06', cap: 8 }
            ]
          },
          {
            id: `flr_family_${storeId.slice(-6)}`,
            name: 'Family & VIP Hall',
            sortOrder: 1,
            tables: [
              { num: 'Family 01', cap: 6 },
              { num: 'Family 02', cap: 8 },
              { num: 'VIP 01', cap: 10 }
            ]
          }
        ];

        for (const fl of defaultFloors) {
          db.prepare(`
            INSERT OR IGNORE INTO restaurant_floors (id, store_id, name, sort_order, is_active, created_at, updated_at)
            VALUES (?, ?, ?, ?, 1, ?, ?)
          `).run(fl.id, storeId, fl.name, fl.sortOrder, now, now);

          for (let ti = 0; ti < fl.tables.length; ti++) {
            const tb = fl.tables[ti];
            const tbId = `tbl_${fl.sortOrder + 1}_${ti + 1}_${storeId.slice(-6)}`;
            db.prepare(`
              INSERT OR IGNORE INTO restaurant_tables (
                id, store_id, floor_id, number, capacity, status, active_order_id, guest_count, waiter_name, seated_at, is_active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'AVAILABLE', NULL, NULL, NULL, NULL, 1, ?, ?)
            `).run(tbId, storeId, fl.id, tb.num, tb.cap, now, now);
          }
        }
      }
    }

    // 5. Create Administrator Account scoped to license
    const adminId = `usr_admin_${Date.now()}`;
    const adminSalt = crypto.randomBytes(16).toString('hex');
    const adminPinHash = crypto.pbkdf2Sync(payload.adminPin.trim(), adminSalt, 10000, 32, 'sha256').toString('hex');

    db.prepare(`
      INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ADMIN', 1, ?, ?, ?)
    `).run(
      adminId,
      storeId,
      effectiveLicenseId,
      businessId,
      (payload.adminUsername || 'admin').trim().toLowerCase(),
      payload.adminFullName.trim(),
      adminPinHash,
      adminSalt,
      JSON.stringify(['*']),
      now,
      now
    );

    // 6. Optional First Cashier Account scoped to license
    let cashierUser = null;
    if (payload.cashierFullName && payload.cashierPin) {
      const cashierId = `usr_cashier_${Date.now()}`;
      const cashierSalt = crypto.randomBytes(16).toString('hex');
      const cashierPinHash = crypto.pbkdf2Sync(payload.cashierPin.trim(), cashierSalt, 10000, 32, 'sha256').toString('hex');
      const isTradeType =
        businessType === 'computer_laptop' ||
        businessType === 'electronics_appliances' ||
        businessType === 'electrical_sanitary' ||
        businessType === 'solar_inverter' ||
        businessType === 'trade_electronics';
      const cashierRole =
        businessType === 'pharmacy'
          ? 'PHARMACIST'
          : isTradeType
            ? 'SALES_EXEC'
            : 'CASHIER';
      const defaultCashierPerms =
        cashierRole === 'SALES_EXEC'
          ? [
              'trade:invoicing',
              'trade:quotations',
              'trade:installments_create',
              'trade:installments_collect',
              'trade:whatsapp_reminders',
              'trade:verify_invoice',
              'customer:view_khata',
              'customer:record_payment',
              'inventory:view_stock',
              'pos:reprint_receipt'
            ]
          : ['sale:*', 'shift:open', 'shift:close'];

      db.prepare(`
        INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(
        cashierId,
        storeId,
        effectiveLicenseId,
        businessId,
        (payload.cashierUsername || 'cashier1').trim().toLowerCase(),
        payload.cashierFullName.trim(),
        cashierPinHash,
        cashierSalt,
        cashierRole,
        JSON.stringify(defaultCashierPerms),
        now,
        now
      );

      cashierUser = {
        id: cashierId,
        username: (payload.cashierUsername || 'cashier1').trim().toLowerCase(),
        fullName: payload.cashierFullName.trim(),
        role: cashierRole
      };
    }

    return {
      success: true,
      storeId,
      adminUser: {
        id: adminId,
        username: (payload.adminUsername || 'admin').trim().toLowerCase(),
        fullName: payload.adminFullName.trim(),
        role: 'ADMIN',
        storeId,
        permissions: ['*']
      },
      cashierUser
    };
  });

  if (onboardingResult?.success && onboardingResult?.storeId) {
    if ((payload.shiftMode || 'DISABLED') === 'DISABLED' && onboardingResult.adminUser?.id) {
      const regId = `REG-${localDevice.deviceId.slice(-4).toUpperCase()}`;
      shiftRepo.ensureDefaultOpenShift(onboardingResult.storeId, regId, onboardingResult.adminUser.id);
    }
    updateSyncEngineStoreContext(
      onboardingResult.storeId,
      undefined,
      effectiveLicenseId,
      getAuthorityUrl(),
      licenseCache.getSyncToken() || undefined
    );
    try {
      enqueueLocalStateBackfill(dbManager.getRawDb(), effectiveLicenseId, onboardingResult.storeId);
      await syncWorker?.syncOnce();
    } catch (syncErr: any) {
      console.warn('[SyncEngine] Post-onboarding sync notice:', syncErr.message);
    }
  }

  return onboardingResult;
});

// -------------------------------------------------------------
// 3. IPC Handlers for Staff & Operator Management
// -------------------------------------------------------------

ipcMain.handle('pos:auth:getUsers', async () => {
  const { licenseId } = getActiveLicenseContext();
  if (!licenseId) return [];
  const users = dbManager.getRawDb().prepare(`
    SELECT id, store_id as storeId, username, full_name as fullName, role, is_active as isActive, phone, email, permissions_json as permissionsJson
    FROM users
    WHERE license_id = ? AND is_active = 1
  `).all(licenseId);
  return users;
});

ipcMain.handle('pos:auth:loginWithPin', async (event: IpcMainInvokeEvent, userId: string, pin: string) => {
  const { licenseId } = getActiveLicenseContext();
  const user = dbManager.getRawDb().prepare(`
    SELECT * FROM users
    WHERE id = ? AND license_id = ? AND is_active = 1
  `).get(userId, licenseId) as any;
  if (!user) {
    return { success: false, error: 'Operator not found for active license.' };
  }

  const computedHash = crypto.pbkdf2Sync(pin, user.salt, 10000, 32, 'sha256').toString('hex');
  if (computedHash !== user.pin_hash) {
    return { success: false, error: 'Incorrect PIN.' };
  }

  return {
    success: true,
    user: {
      id: user.id,
      username: user.username,
      fullName: user.full_name,
      role: user.role,
      storeId: user.store_id,
      licenseId: user.license_id || licenseId,
      permissions: JSON.parse(user.permissions_json || '[]')
    }
  };
});

ipcMain.handle('pos:auth:createUser', async (event: IpcMainInvokeEvent, dto: {
  storeId: string;
  username: string;
  fullName: string;
  role: string;
  pin: string;
  phone?: string;
  email?: string;
  permissions?: string[];
  callerRole?: string;
}) => {
  const { licenseId, businessType, businessId, artifact } = getActiveLicenseContext();
  if (!licenseId || !artifact) {
    return { success: false, error: 'Cannot create user: No active commercial license configured.' };
  }

  const callerUpper = String(dto.callerRole || 'ADMIN').toUpperCase();
  const isCallerAdmin = callerUpper === 'ADMIN' || callerUpper === 'OWNER' || callerUpper === 'BRANCH_ADMIN';
  if (!isCallerAdmin && callerUpper !== 'MANAGER') {
    return { success: false, error: 'Access denied: Only Administrators or Managers can create staff accounts.' };
  }
  if (!isCallerAdmin && dto.role.trim().toUpperCase() === 'ADMIN') {
    return { success: false, error: 'Privilege escalation blocked: Managers cannot create Administrator accounts.' };
  }

  // Enforce license max_users quota
  const checker = new EntitlementChecker(artifact.payload);
  const currentActiveUsers = (dbManager.getRawDb().prepare(
    'SELECT COUNT(*) as cnt FROM users WHERE license_id = ? AND is_active = 1'
  ).get(licenseId) as any)?.cnt || 0;
  if (!checker.canAddUser(currentActiveUsers)) {
    return {
      success: false,
      error: `Staff quota reached: Your '${artifact.payload.plan.toUpperCase()}' license permits up to ${artifact.payload.max_users} active staff accounts. Upgrade your license to add more operators.`
    };
  }

  const roleUpper = dto.role.trim().toUpperCase();
  const permittedBuiltIn = BUSINESS_TYPE_ROLES[businessType] || ['ADMIN', 'CASHIER'];

  // Check if it's an allowed built-in role OR a registered custom role
  const isBuiltIn = permittedBuiltIn.includes(roleUpper);
  const isCustomRole = dbManager.getRawDb().prepare('SELECT id, permissions_json FROM custom_roles WHERE license_id = ? AND name = ?').get(licenseId, dto.role.trim()) as any;

  if (!isBuiltIn && !isCustomRole) {
    return {
      success: false,
      error: `Security violation: Role '${dto.role}' is not permitted for business type '${businessType}'. Permitted roles are: ${permittedBuiltIn.join(', ')}.`
    };
  }

  // Check unique username for this license
  const existing = dbManager.getRawDb().prepare('SELECT id FROM users WHERE license_id = ? AND username = ?').get(licenseId, dto.username.trim().toLowerCase());
  if (existing) {
    return { success: false, error: `Username '${dto.username}' already exists for this business license.` };
  }

  // Ensure storeId resolves to an existing store for this license
  const rawDb = dbManager.getRawDb();
  const matchedStore = (dto.storeId ? rawDb.prepare('SELECT id FROM stores WHERE id = ?').get(dto.storeId) : null) as any
    || (rawDb.prepare('SELECT id FROM stores WHERE license_id = ? LIMIT 1').get(licenseId) as any);
  const effectiveStoreId = matchedStore?.id || dto.storeId || businessId;

  const userId = `usr_${Date.now()}`;
  const salt = crypto.randomBytes(16).toString('hex');
  const pinHash = crypto.pbkdf2Sync(dto.pin.trim(), salt, 10000, 32, 'sha256').toString('hex');
  const now = new Date().toISOString();

  let permissions: string[];
  if (dto.permissions && dto.permissions.length > 0) {
    permissions = dto.permissions;
  } else if (isCustomRole) {
    permissions = JSON.parse(isCustomRole.permissions_json || '[]');
  } else if (roleUpper === 'ADMIN') {
    permissions = ['*'];
  } else if (roleUpper === 'MANAGER') {
    permissions = ['pos:*', 'inventory:*', 'reports:*', 'shift:*', 'customer:*'];
  } else if (roleUpper === 'WAITER') {
    permissions = ['restaurant:floor_tables', 'restaurant:take_orders'];
  } else if (roleUpper === 'KITCHEN' || roleUpper === 'CHEF') {
    permissions = ['restaurant:kds_view', 'restaurant:prep_status'];
  } else if (roleUpper === 'PHARMACIST') {
    permissions = ['pos:checkout', 'pos:apply_discount', 'pos:reprint_receipt', 'inventory:view_stock', 'pharmacy:batch_check', 'pharmacy:dispense_rx', 'shift:open_close'];
  } else if (roleUpper === 'STOCK_CLERK') {
    permissions = ['products:manage', 'inventory:view_stock', 'inventory:adjust_stock', 'inventory:grn_restock', 'purchasing:vendor_grn'];
  } else if (roleUpper === 'TAILOR') {
    permissions = ['pos:checkout', 'pos:reprint_receipt', 'boutique:alteration_notes', 'boutique:size_guide', 'inventory:view_stock'];
  } else if (roleUpper === 'SALES_EXEC') {
    permissions = ['trade:invoicing', 'trade:quotations', 'trade:installments_create', 'trade:installments_collect', 'trade:whatsapp_reminders', 'trade:verify_invoice', 'customer:view_khata', 'customer:record_payment', 'inventory:view_stock', 'pos:reprint_receipt'];
  } else if (roleUpper === 'STOREKEEPER') {
    permissions = ['products:manage', 'inventory:view_stock', 'inventory:adjust_stock', 'inventory:grn_restock', 'purchasing:vendor_grn', 'trade:stock_in_out', 'trade:serial_warranty', 'trade:verify_invoice'];
  } else if (roleUpper === 'RECOVERY_OFFICER') {
    permissions = ['trade:installments_collect', 'trade:defaulters_manage', 'trade:whatsapp_reminders', 'trade:verify_invoice', 'customer:view_khata', 'customer:record_payment'];
  } else {
    // CASHIER / default
    permissions = ['pos:checkout', 'pos:apply_discount', 'pos:reprint_receipt', 'customer:view_khata', 'customer:record_payment', 'shift:open_close', 'shift:cash_in_out'];
  }

  const finalRole = isBuiltIn ? roleUpper : dto.role.trim();
  const permsJson = JSON.stringify(permissions);

  rawDb.prepare(`
    INSERT INTO users (id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, phone, email, permissions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
  `).run(
    userId,
    effectiveStoreId,
    licenseId,
    businessId,
    dto.username.trim().toLowerCase(),
    dto.fullName.trim(),
    pinHash,
    salt,
    finalRole,
    dto.phone || null,
    dto.email || null,
    permsJson,
    now,
    now
  );

  enqueueSyncEvent('USER', userId, 'INSERT', {
    id: userId,
    storeId: effectiveStoreId,
    licenseId,
    businessId,
    username: dto.username.trim().toLowerCase(),
    fullName: dto.fullName.trim(),
    pinHash,
    salt,
    role: finalRole,
    isActive: true,
    phone: dto.phone || null,
    email: dto.email || null,
    permissionsJson: permsJson,
    createdAt: now,
    updatedAt: now
  });

  return { success: true, userId };
});

ipcMain.handle('pos:auth:updateUser', async (event: IpcMainInvokeEvent, id: string, dto: {
  fullName?: string;
  role?: string;
  isActive?: boolean;
  phone?: string;
  email?: string;
  permissions?: string[];
}) => {
  const { licenseId, businessType } = getActiveLicenseContext();
  if (dto.role) {
    const roleUpper = dto.role.trim().toUpperCase();
    const permittedBuiltIn = BUSINESS_TYPE_ROLES[businessType] || ['ADMIN', 'CASHIER'];
    const isBuiltIn = permittedBuiltIn.includes(roleUpper);
    const isCustomRole = dbManager.getRawDb().prepare('SELECT id FROM custom_roles WHERE license_id = ? AND name = ?').get(licenseId, dto.role.trim());

    if (!isBuiltIn && !isCustomRole) {
      return {
        success: false,
        error: `Security violation: Role '${dto.role}' is not permitted for business type '${businessType}'. Permitted roles are: ${permittedBuiltIn.join(', ')}.`
      };
    }
  }

  const now = new Date().toISOString();
  const rawDb = dbManager.getRawDb();
  rawDb.prepare(`
    UPDATE users
    SET full_name = COALESCE(?, full_name),
        role = COALESCE(?, role),
        is_active = COALESCE(?, is_active),
        phone = COALESCE(?, phone),
        email = COALESCE(?, email),
        permissions_json = COALESCE(?, permissions_json),
        updated_at = ?
    WHERE id = ? AND license_id = ?
  `).run(
    dto.fullName || null,
    dto.role ? dto.role.trim() : null,
    dto.isActive !== undefined ? (dto.isActive ? 1 : 0) : null,
    dto.phone || null,
    dto.email || null,
    dto.permissions ? JSON.stringify(dto.permissions) : null,
    now,
    id,
    licenseId
  );

  const updatedRow = rawDb.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
  if (updatedRow) {
    enqueueSyncEvent('USER', id, 'UPDATE', updatedRow);
  }
  return { success: true };
});

ipcMain.handle('pos:auth:resetPin', async (event: IpcMainInvokeEvent, userId: string, newPin: string, callerRole?: string) => {
  const { licenseId } = getActiveLicenseContext();
  const rawDb = dbManager.getRawDb();
  const targetUser = rawDb.prepare('SELECT role FROM users WHERE id = ? AND license_id = ?').get(userId, licenseId) as any;
  if (!targetUser) {
    return { success: false, error: 'User not found.' };
  }
  const callerUpper = String(callerRole || 'ADMIN').toUpperCase();
  const isCallerAdmin = callerUpper === 'ADMIN' || callerUpper === 'OWNER' || callerUpper === 'BRANCH_ADMIN';
  if (!isCallerAdmin && callerUpper !== 'MANAGER') {
    return { success: false, error: 'Access denied: Insufficient permissions to reset operator PINs.' };
  }
  if (!isCallerAdmin && (targetUser.role === 'ADMIN' || targetUser.role === 'OWNER')) {
    return { success: false, error: 'Privilege escalation blocked: Only an Administrator can reset an Administrator PIN.' };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const pinHash = crypto.pbkdf2Sync(newPin.trim(), salt, 10000, 32, 'sha256').toString('hex');
  const now = new Date().toISOString();
  rawDb.prepare(`
    UPDATE users
    SET pin_hash = ?, salt = ?, updated_at = ?
    WHERE id = ? AND license_id = ?
  `).run(pinHash, salt, now, userId, licenseId);

  const updatedRow = rawDb.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
  if (updatedRow) {
    enqueueSyncEvent('USER', userId, 'UPDATE', updatedRow);
  }
  return { success: true };
});

ipcMain.handle('pos:auth:deleteUser', async (event: IpcMainInvokeEvent, userId: string, callerRole?: string) => {
  const { licenseId } = getActiveLicenseContext();
  const rawDb = dbManager.getRawDb();
  const targetUser = rawDb.prepare('SELECT role FROM users WHERE id = ? AND license_id = ?').get(userId, licenseId) as any;
  if (!targetUser) {
    return { success: false, error: 'User not found.' };
  }
  if (targetUser.role === 'ADMIN' || targetUser.role === 'OWNER') {
    const adminCount = (rawDb.prepare(`SELECT COUNT(*) as cnt FROM users WHERE license_id = ? AND is_active = 1 AND role IN ('ADMIN', 'OWNER')`).get(licenseId) as any)?.cnt || 0;
    if (adminCount <= 1) {
      return { success: false, error: 'Cannot delete the primary Store Administrator account.' };
    }
    const callerUpper = String(callerRole || 'ADMIN').toUpperCase();
    if (callerUpper !== 'ADMIN' && callerUpper !== 'OWNER') {
      return { success: false, error: 'Only an Administrator can remove another Administrator.' };
    }
  }
  rawDb.prepare('UPDATE users SET is_active = 0, updated_at = ? WHERE id = ? AND license_id = ?').run(new Date().toISOString(), userId, licenseId);
  enqueueSyncEvent('USER', userId, 'DELETE', { id: userId, isActive: false });
  return { success: true };
});

// Custom Roles Handlers
ipcMain.handle('pos:roles:list', async () => {
  const { licenseId, businessType } = getActiveLicenseContext();
  const builtIn = BUSINESS_TYPE_ROLES[businessType] || ['ADMIN', 'CASHIER'];
  const custom = dbManager.getRawDb().prepare(`
    SELECT id, name, description, is_system_role as isSystemRole, permissions_json as permissionsJson
    FROM custom_roles
    WHERE license_id = ?
  `).all(licenseId);

  return {
    businessType,
    builtInRoles: builtIn,
    customRoles: custom
  };
});

ipcMain.handle('pos:roles:create', async (event: IpcMainInvokeEvent, dto: {
  storeId?: string;
  name: string;
  description?: string;
  permissions: string[];
}) => {
  const { licenseId, businessType, artifact } = getActiveLicenseContext();
  if (!licenseId) {
    return { success: false, error: 'Cannot create role without an active license.' };
  }

  const roleName = dto.name.trim();
  if (!roleName) {
    return { success: false, error: 'Role name is required.' };
  }

  // Prevent shadowing built-in system roles
  const builtIn = BUSINESS_TYPE_ROLES[businessType] || [];
  if (builtIn.includes(roleName.toUpperCase())) {
    return { success: false, error: `'${roleName}' is a reserved system role name for ${businessType}.` };
  }

  // Verify unique role name in this license
  const existing = dbManager.getRawDb().prepare('SELECT id FROM custom_roles WHERE license_id = ? AND name = ?').get(licenseId, roleName);
  if (existing) {
    return { success: false, error: `Role '${roleName}' already exists in this business.` };
  }

  // Security validation: verify permissions don't exceed active license's features
  const features = artifact?.payload?.features || [];
  for (const perm of dto.permissions) {
    const domain = perm.split(':')[0];
    if (domain === 'restaurant' && !features.includes('restaurant') && !features.some((f) => f.startsWith('restaurant:'))) {
      return { success: false, error: `Cannot assign permission '${perm}': Restaurant features are not entitled under this license.` };
    }
    if (domain === 'pharmacy' && !features.includes('pharmacy') && !features.some((f) => f.startsWith('pharmacy:'))) {
      return { success: false, error: `Cannot assign permission '${perm}': Pharmacy features are not entitled under this license.` };
    }
  }

  const roleId = `role_${Date.now()}`;
  const now = new Date().toISOString();
  const rawDb = dbManager.getRawDb();
  const matchedStore = (dto.storeId ? rawDb.prepare('SELECT id FROM stores WHERE id = ?').get(dto.storeId) : null) as any
    || (rawDb.prepare('SELECT id FROM stores WHERE license_id = ? LIMIT 1').get(licenseId) as any);
  const storeId = matchedStore?.id || dto.storeId || 'store_default';
  const permsJson = JSON.stringify(dto.permissions);

  rawDb.prepare(`
    INSERT INTO custom_roles (id, license_id, store_id, name, description, is_system_role, permissions_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
  `).run(roleId, licenseId, storeId, roleName, dto.description || '', permsJson, now, now);

  enqueueSyncEvent('CUSTOM_ROLE', roleId, 'INSERT', {
    id: roleId,
    licenseId,
    storeId,
    name: roleName,
    description: dto.description || '',
    isSystemRole: false,
    permissionsJson: permsJson,
    createdAt: now,
    updatedAt: now
  });

  return { success: true, roleId };
});

ipcMain.handle('pos:roles:delete', async (event: IpcMainInvokeEvent, roleId: string) => {
  const { licenseId } = getActiveLicenseContext();
  dbManager.getRawDb().prepare('DELETE FROM custom_roles WHERE id = ? AND license_id = ?').run(roleId, licenseId);
  enqueueSyncEvent('CUSTOM_ROLE', roleId, 'DELETE', { id: roleId });
  return { success: true };
});

// -------------------------------------------------------------
// 3. IPC Handlers for Products, Variants, Sizing, & Branches
// -------------------------------------------------------------

ipcMain.handle('pos:branches:list', async () => {
  const { licenseId } = getActiveLicenseContext();
  if (!licenseId) return [];
  const rows = dbManager.getRawDb().prepare(`
    SELECT id, name, code, vertical, phone, address, city, is_headquarters as isHeadquarters, created_at as createdAt
    FROM stores
    WHERE license_id = ?
    ORDER BY is_headquarters DESC, created_at ASC
  `).all(licenseId);
  return rows;
});

ipcMain.handle('pos:branches:create', async (_event: IpcMainInvokeEvent, dto: {
  name: string;
  code?: string;
  city?: string;
  phone?: string;
  address?: string;
}) => {
  const { licenseId, businessId, artifact } = getActiveLicenseContext();
  if (!licenseId || !artifact) {
    return { success: false, error: 'No active license found.' };
  }
  const checker = new EntitlementChecker(artifact.payload);
  if (!checker.hasFeature('multi_branch') && artifact.payload.max_branches <= 1) {
    return {
      success: false,
      error: 'Multi-Branch expansion requires the Multi-Branch add-on or Enterprise plan.'
    };
  }
  const rawDb = dbManager.getRawDb();
  const branchCount = (rawDb.prepare('SELECT COUNT(*) as cnt FROM stores WHERE license_id = ?').get(licenseId) as any)?.cnt || 0;
  if (!checker.canCreateBranch(branchCount)) {
    return {
      success: false,
      error: `Branch quota reached: Your license allows up to ${artifact.payload.max_branches} outlet(s).`
    };
  }

  const hqStore = rawDb.prepare(`
    SELECT s.vertical, ss.receipt_config_json, ss.pos_charges_json, ss.receipt_footer, ss.enable_barcode_printing
    FROM stores s
    LEFT JOIN store_settings ss ON s.id = ss.store_id
    WHERE s.license_id = ?
    ORDER BY s.is_headquarters DESC LIMIT 1
  `).get(licenseId) as any;
  const branchId = `store_br_${Date.now().toString(36)}`;
  const code = (dto.code || `${dto.name.substring(0, 3).toUpperCase()}-${branchCount + 1}`).toUpperCase();
  const now = new Date().toISOString();
  const vertical = hqStore?.vertical || 'GENERAL_RETAIL';
  const inheritedReceiptCfgJson =
    hqStore?.receipt_config_json && hqStore.receipt_config_json !== '{}'
      ? hqStore.receipt_config_json
      : JSON.stringify(getLicenseDefaultReceiptConfig(vertical, artifact?.payload?.features));
  const inheritedPosChargesJson = hqStore?.pos_charges_json || '[]';
  const inheritedFooter = hqStore?.receipt_footer || 'Thank you for shopping!';
  const inheritedBarcode = hqStore?.enable_barcode_printing !== undefined ? hqStore.enable_barcode_printing : 1;

  rawDb.prepare(`
    INSERT INTO stores (id, name, code, vertical, license_id, business_id, phone, address, city, currency, is_headquarters, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PKR', 0, ?, ?)
  `).run(branchId, dto.name.trim(), code, vertical, licenseId, businessId, dto.phone || '', dto.address || '', dto.city || 'Lahore', now, now);

  rawDb.prepare(`
    INSERT INTO store_settings (store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, pos_charges_json, receipt_config_json, created_at, updated_at)
    VALUES (?, 'MULTIPLE_CASHIERS', ?, ?, ?, ?, ?, ?, ?)
  `).run(branchId, dto.name.trim(), inheritedFooter, inheritedBarcode, inheritedPosChargesJson, inheritedReceiptCfgJson, now, now);

  enqueueSyncEvent('STORE', branchId, 'INSERT', {
    id: branchId,
    name: dto.name.trim(),
    code,
    vertical,
    licenseId,
    businessId,
    phone: dto.phone || '',
    address: dto.address || '',
    city: dto.city || 'Lahore',
    isHeadquarters: false,
    createdAt: now,
    updatedAt: now
  });
  enqueueSyncEvent('STORE_SETTINGS', branchId, 'INSERT', {
    storeId: branchId,
    shiftMode: 'MULTIPLE_CASHIERS',
    receiptHeader: dto.name.trim(),
    receiptFooter: 'Thank you for shopping!',
    enableBarcodePrinting: true,
    createdAt: now,
    updatedAt: now
  });

  return { success: true, branch: { id: branchId, name: dto.name.trim(), code, city: dto.city || 'Lahore', isHeadquarters: 0 } };
});

ipcMain.handle('pos:products:lookupBarcode', async (event: IpcMainInvokeEvent, barcode: string, storeId?: string) => {
  return productRepo.findByBarcode(barcode, resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:products:search', async (event: IpcMainInvokeEvent, query: string, limit: number = 500, storeId?: string) => {
  return productRepo.search(query, limit, resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:products:getById', async (event: IpcMainInvokeEvent, productId: string) => {
  return productRepo.getById(productId);
});

ipcMain.handle('pos:products:listAll', async (event: IpcMainInvokeEvent, filters?: any) => {
  const effectiveStoreId = resolveActiveStoreId(filters?.storeId);
  return productRepo.listAll({ ...(filters || {}), storeId: effectiveStoreId });
});

ipcMain.handle('pos:products:create', async (event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = productRepo.createProduct({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:update', async (event: IpcMainInvokeEvent, id: string, dto: any) => {
  try {
    const res = productRepo.updateProduct(id, dto);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:delete', async (event: IpcMainInvokeEvent, id: string) => {
  try {
    productRepo.deleteProduct(id);
    syncWorker?.notifyOutboxAvailable();
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:addVariant', async (event: IpcMainInvokeEvent, productId: string, variantDto: any) => {
  try {
    const res = productRepo.addVariant(productId, variantDto);
    syncWorker?.notifyOutboxAvailable();
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:deleteVariant', async (event: IpcMainInvokeEvent, productId: string, variantId: string) => {
  try {
    const res = productRepo.deleteVariant(productId, variantId);
    syncWorker?.notifyOutboxAvailable();
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:updateVariantStock', async (event: IpcMainInvokeEvent, productId: string, variantId: string, newStock: number) => {
  try {
    const res = productRepo.updateVariantStock(productId, variantId, newStock);
    syncWorker?.notifyOutboxAvailable();
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:bulkUpdateVariantStock', async (event: IpcMainInvokeEvent, productId: string, updates: any) => {
  try {
    const res = productRepo.bulkUpdateVariantStock(productId, updates);
    syncWorker?.notifyOutboxAvailable();
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:parseImportFile', async (_event: IpcMainInvokeEvent, payload?: {
  fileName?: string;
  base64Data?: string;
  openDialog?: boolean;
}) => {
  try {
    let fileName = payload?.fileName || '';
    let fileBytes: Buffer | null = null;

    if (payload?.base64Data) {
      fileBytes = Buffer.from(payload.base64Data, 'base64');
    } else if (payload?.openDialog) {
      const pick = await dialog.showOpenDialog(mainWindow || undefined as any, {
        title: 'Select Excel or CSV Product File to Import',
        properties: ['openFile'],
        filters: [
          { name: 'Spreadsheets (*.xlsx, *.xls, *.csv)', extensions: ['xlsx', 'xls', 'csv'] },
          { name: 'Excel Workbooks (*.xlsx, *.xls)', extensions: ['xlsx', 'xls'] },
          { name: 'CSV Files (*.csv)', extensions: ['csv'] }
        ]
      });
      if (pick.canceled || !pick.filePaths[0]) {
        return { success: false, canceled: true };
      }
      const chosenPath = pick.filePaths[0];
      fileName = path.basename(chosenPath);
      fileBytes = fs.readFileSync(chosenPath);
    }

    if (!fileBytes) {
      return { success: false, error: 'No spreadsheet file data received.' };
    }

    const parsed = parseSpreadsheetBuffer(fileBytes, fileName || 'products.csv');
    if (parsed.headers.length === 0) {
      return { success: false, error: 'The selected file contains no column headers or rows.' };
    }
    const suggestedMapping = autoMapProductColumns(parsed.headers);
    const initialRows = mapRawRowsToNormalizedProductRows(parsed.rows, suggestedMapping);
    const effectiveStoreId = resolveActiveStoreId();
    const initialPreview = productRepo.previewBulkImport(initialRows, { storeId: effectiveStoreId });

    return {
      success: true,
      fileName,
      format: parsed.format,
      sheetName: parsed.sheetName,
      headers: parsed.headers,
      rawRows: parsed.rows,
      suggestedMapping,
      preview: initialPreview
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to parse product import file.' };
  }
});

ipcMain.handle('pos:products:previewBulkImport', async (_event: IpcMainInvokeEvent, payload: {
  rows?: NormalizedImportProductRow[];
  rawRows?: Array<{ sourceRowNumber: number; values: Record<string, string> }>;
  mapping?: ProductColumnMapping;
  options?: BulkImportPreviewOptions;
}) => {
  try {
    const effectiveStoreId = resolveActiveStoreId(payload?.options?.storeId);
    const normalizedRows =
      Array.isArray(payload?.rows)
        ? payload.rows
        : mapRawRowsToNormalizedProductRows(payload?.rawRows || [], payload?.mapping || {});
    const summary = productRepo.previewBulkImport(normalizedRows, {
      ...(payload?.options || {}),
      storeId: effectiveStoreId
    });
    return { success: true, summary };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to validate bulk product import.' };
  }
});

ipcMain.handle('pos:products:commitBulkImport', async (_event: IpcMainInvokeEvent, payload: {
  rows: NormalizedImportProductRow[];
  options?: BulkImportCommitOptions;
}) => {
  try {
    const effectiveStoreId = resolveActiveStoreId(payload?.options?.storeId);
    const result = productRepo.commitBulkImport(payload?.rows || [], {
      ...(payload?.options || {}),
      storeId: effectiveStoreId
    });
    if (result.succeededCount > 0) {
      syncWorker?.notifyOutboxAvailable();
    }
    return { success: true, result };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to commit bulk products.' };
  }
});

ipcMain.handle('pos:products:downloadImportTemplate', async (_event: IpcMainInvokeEvent, payload?: {
  format?: 'xlsx' | 'csv';
  vertical?: string;
}) => {
  try {
    const fmt = payload?.format === 'csv' ? 'csv' : 'xlsx';
    const ctx = getActiveLicenseContext();
    const effectiveVertical = payload?.vertical || ctx.businessType || 'GENERAL_RETAIL';
    const defaultFileName =
      fmt === 'xlsx'
        ? 'Billmate_Product_Import_Sample.xlsx'
        : 'Billmate_Product_Import_Sample.csv';

    const saveRes = await dialog.showSaveDialog(mainWindow || undefined as any, {
      title: `Save Sample Product Import Template (.${fmt})`,
      defaultPath: path.join(app.getPath('downloads'), defaultFileName),
      filters:
        fmt === 'xlsx'
          ? [{ name: 'Excel Workbook (*.xlsx)', extensions: ['xlsx'] }]
          : [{ name: 'CSV Spreadsheet (*.csv)', extensions: ['csv'] }]
    });

    if (saveRes.canceled || !saveRes.filePath) {
      return { success: false, canceled: true };
    }

    if (fmt === 'xlsx') {
      const xlsxBuf = generateSampleProductTemplateXlsx(effectiveVertical);
      fs.writeFileSync(saveRes.filePath, xlsxBuf);
    } else {
      const csvText = generateSampleProductTemplateCsv(effectiveVertical);
      fs.writeFileSync(saveRes.filePath, csvText, 'utf8');
    }

    return {
      success: true,
      savedPath: saveRes.filePath,
      fileName: path.basename(saveRes.filePath)
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save sample template.' };
  }
});

ipcMain.handle('pos:sizing:list', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return productRepo.getSizingCharts(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:sizing:save', async (_event: IpcMainInvokeEvent, chartDto: any) => {
  try {
    const resolvedStoreId = resolveActiveStoreId(chartDto?.storeId);
    const saved = productRepo.saveSizingChart(resolvedStoreId, { ...chartDto, storeId: resolvedStoreId });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: saved };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:sizing:delete', async (_event: IpcMainInvokeEvent, chartId: string) => {
  try {
    productRepo.deleteSizingChart(chartId);
    syncWorker?.notifyOutboxAvailable();
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:categories:list', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return productRepo.getCategories(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:categories:create', async (event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = productRepo.createCategory({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:brands:list', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return productRepo.getBrands(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:brands:create', async (event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = productRepo.createBrand({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:taxes:list', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return productRepo.getTaxRates(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:taxes:create', async (event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = productRepo.createTaxRate({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:taxes:update', async (_event: IpcMainInvokeEvent, id: string, dto: any) => {
  try {
    const res = productRepo.updateTaxRate(id, dto || {});
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:taxes:delete', async (_event: IpcMainInvokeEvent, id: string) => {
  try {
    const res = productRepo.deleteTaxRate(id);
    syncWorker?.notifyOutboxAvailable();
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:products:getLowStock', async (event: IpcMainInvokeEvent, threshold?: number, storeId?: string) => {
  return productRepo.getLowStockAlerts(threshold, resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:products:generateBarcode', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  try {
    const barcode = productRepo.generateUniqueBarcode(resolveActiveStoreId(storeId));
    return { success: true, barcode };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to generate unique barcode.' };
  }
});

ipcMain.handle('pos:products:assignGeneratedBarcode', async (_event: IpcMainInvokeEvent, productId: string, storeId?: string) => {
  try {
    const updated = productRepo.assignGeneratedBarcodeToProduct(productId, resolveActiveStoreId(storeId));
    syncWorker?.notifyOutboxAvailable();
    return { success: true, product: updated, barcode: updated.barcode };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to assign barcode to product.' };
  }
});

// -------------------------------------------------------------
// 3b. IPC Handlers for Inventory & GRN Operations
// -------------------------------------------------------------

ipcMain.handle('pos:inventory:adjustStock', async (event: IpcMainInvokeEvent, dto: StockAdjustmentDTO) => {
  try {
    const res = invRepo.adjustStock({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:inventory:restockPurchase', async (event: IpcMainInvokeEvent, dto: RestockPurchaseDTO) => {
  try {
    const res = invRepo.restockPurchase({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:inventory:transferStock', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = invRepo.transferStockBetweenStores({
      ...dto,
      fromStoreId: resolveActiveStoreId(dto?.fromStoreId)
    });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:inventory:getBatches', async (event: IpcMainInvokeEvent, filters?: any) => {
  return invRepo.getBatches({ ...(filters || {}), storeId: resolveActiveStoreId(filters?.storeId) });
});

ipcMain.handle('pos:inventory:getExpiryAlerts', async (_event: IpcMainInvokeEvent, storeId?: string, warningDays?: number) => {
  return invRepo.getExpiryNotifications(resolveActiveStoreId(storeId), warningDays ?? 30);
});

ipcMain.handle('pos:inventory:getMovementLedger', async (event: IpcMainInvokeEvent, productId?: string, limit?: number, storeId?: string) => {
  return invRepo.getMovementLedger(productId, limit, resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:inventory:setBatchRecallStatus', async (event: IpcMainInvokeEvent, batchId: string, isRecalled: boolean, reason?: string) => {
  try {
    const res = invRepo.setBatchRecallStatus(batchId, isRecalled, reason);
    syncWorker?.notifyOutboxAvailable();
    return { success: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:inventory:getConflicts', async (_event: IpcMainInvokeEvent, filters?: any) => {
  return invRepo.getConflicts({
    ...(filters || {}),
    storeId: resolveActiveStoreId(filters?.storeId)
  });
});

ipcMain.handle('pos:inventory:getConflictAuditHistory', async (_event: IpcMainInvokeEvent, conflictId?: string, storeId?: string) => {
  return invRepo.getConflictAuditHistory(conflictId, resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:inventory:updateConflictStatus', async (_event: IpcMainInvokeEvent, conflictId: string, status: 'OPEN' | 'UNDER_REVIEW', actor?: any) => {
  try {
    const updated = invRepo.updateConflictStatus(conflictId, status, {
      ...(actor || {}),
      terminalId: localDevice.deviceId
    });
    return { success: true, data: updated };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:inventory:resolveConflict', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = invRepo.resolveConflict({
      ...dto,
      terminalId: localDevice.deviceId
    });
    dbManager?.appendIntegrityAudit('INVENTORY_CONFLICT_RESOLVED', 'INVENTORY_CONFLICT', dto.conflictId, {
      resolutionAction: dto.resolutionAction,
      stockBefore: res.stockBefore,
      stockAfter: res.stockAfter
    }, dto.userId, localDevice.deviceId);
    syncWorker?.notifyOutboxAvailable();
    diagnosticManager?.flushTelemetryToAuthority().catch(() => {});
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

// -------------------------------------------------------------
// 4. IPC Handlers for Shifts & Cash Drawer
// -------------------------------------------------------------

ipcMain.handle('pos:shifts:getCurrent', async (event: IpcMainInvokeEvent, storeId: string, registerId: string) => {
  return shiftRepo.getCurrentOpenShift(resolveActiveStoreId(storeId), registerId);
});

ipcMain.handle('pos:shifts:ensureDefault', async (_event: IpcMainInvokeEvent, storeId: string, registerId: string, userId: string) => {
  const shift = shiftRepo.ensureDefaultOpenShift(resolveActiveStoreId(storeId), registerId, userId);
  syncWorker?.notifyOutboxAvailable();
  return { success: true, shift };
});

ipcMain.handle('pos:shifts:openShift', async (event: IpcMainInvokeEvent, dto: OpenShiftDTO) => {
  try {
    const shift = shiftRepo.openShift({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, shift };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:shifts:closeShift', async (event: IpcMainInvokeEvent, dto: CloseShiftDTO) => {
  try {
    const shift = shiftRepo.closeShift(dto);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, shift };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:shifts:addCashMovement', async (event: IpcMainInvokeEvent, dto: CashMovementDTO) => {
  try {
    const mov = shiftRepo.addCashMovement(dto);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, movement: mov };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

// -------------------------------------------------------------
// 5. IPC Handlers for Atomic Sales & Checkout
// -------------------------------------------------------------

ipcMain.handle('pos:sales:createSale', async (event: IpcMainInvokeEvent, dto: CreateSaleDTO) => {
  const traceId = `trc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const effectiveStoreId = resolveActiveStoreId(dto?.storeId);
  diagnosticManager?.recordTransactionTrace({
    traceId,
    operationType: 'SALE_CHECKOUT',
    stage: 'INITIATED',
    storeId: effectiveStoreId,
    metadata: { itemCount: dto?.items?.length || 0, registerId: dto?.registerId }
  });

  try {
    diagnosticManager?.recordTransactionTrace({
      traceId,
      operationType: 'SALE_CHECKOUT',
      stage: 'TX_STARTED',
      storeId: effectiveStoreId
    });
    const result = saleRepo.createSale({
      ...dto,
      storeId: effectiveStoreId,
      originTerminalId: localDevice.deviceId,
      createdOffline: !lastKnownAuthorityOnline
    });
    diagnosticManager?.recordTransactionTrace({
      traceId,
      operationType: 'SALE_CHECKOUT',
      stage: 'TX_COMMITTED',
      invoiceNumber: result.sale.invoiceNumber,
      saleId: result.sale.id,
      storeId: effectiveStoreId,
      metadata: { totalCents: result.sale.totalCents, paidCents: result.sale.paidCents }
    });
    syncWorker?.notifyOutboxAvailable();
    diagnosticManager?.recordTransactionTrace({
      traceId,
      operationType: 'SALE_CHECKOUT',
      stage: 'OUTBOX_ENQUEUED',
      invoiceNumber: result.sale.invoiceNumber,
      saleId: result.sale.id,
      storeId: effectiveStoreId
    });
    return { success: true, data: result };
  } catch (err: any) {
    diagnosticManager?.recordTransactionTrace({
      traceId,
      operationType: 'SALE_CHECKOUT',
      stage: 'TX_ROLLED_BACK',
      storeId: effectiveStoreId,
      errorMessage: err?.message
    });
    // Auto-report unexpected database/runtime failures (exclude normal cashier insufficient-stock / validation prompts)
    const msg = String(err?.message || '');
    if (!/Insufficient|Payment reconciliation|locked due to an unresolved/i.test(msg)) {
      diagnosticManager?.submitIssueReport({
        source: 'AUTO_RUNTIME',
        category: 'MISSING_BILL',
        severity: 'HIGH',
        affectedModule: 'SALE_CHECKOUT',
        relatedTransactionId: traceId,
        title: `Failed Bill-Generation Transaction: ${msg.slice(0, 80)}`,
        description: 'Checkout transaction threw an unexpected runtime/database error and was rolled back.',
        errorMessage: msg,
        errorStack: err?.stack
      }).catch(() => {});
    }
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:sales:getById', async (event: IpcMainInvokeEvent, saleId: string) => {
  return saleRepo.findById(saleId);
});

ipcMain.handle('pos:sales:getDetails', async (event: IpcMainInvokeEvent, saleId: string) => {
  return saleRepo.getSaleDetails(saleId);
});

ipcMain.handle('pos:sales:search', async (event: IpcMainInvokeEvent, filters?: any) => {
  return saleRepo.searchSalesHistory({ ...(filters || {}), storeId: resolveActiveStoreId(filters?.storeId) });
});

ipcMain.handle('pos:sales:refund', async (event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = saleRepo.refundSale({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

// -------------------------------------------------------------
// 6. IPC Handlers for Customers & Udhaar Credit Ledger
// -------------------------------------------------------------

ipcMain.handle('pos:customers:search', async (event: IpcMainInvokeEvent, query: string, storeId?: string) => {
  const q = `%${query.trim()}%`;
  const sid = resolveActiveStoreId(storeId);
  const rows = dbManager.getRawDb().prepare(`
    SELECT id, name, phone, cnic, credit_limit_cents as creditLimitCents,
           current_balance_cents as currentBalanceCents, loyalty_points as loyaltyPoints
    FROM customers
    WHERE is_active = 1 AND store_id = ? AND (name LIKE ? OR phone LIKE ? OR cnic LIKE ?)
    LIMIT 20
  `).all(sid, q, q, q);
  return rows;
});

ipcMain.handle('pos:customers:listAll', async (_event: IpcMainInvokeEvent, search?: string, limitOrStoreId?: number | string, storeId?: string) => {
  const limit = typeof limitOrStoreId === 'number' ? limitOrStoreId : 200;
  const effectiveStoreId = typeof limitOrStoreId === 'string' ? limitOrStoreId : storeId;
  return customerRepo.listAll(search, limit, resolveActiveStoreId(effectiveStoreId));
});

ipcMain.handle('pos:customers:create', async (event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = customerRepo.createCustomer({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:customers:update', async (event: IpcMainInvokeEvent, id: string, dto: any) => {
  try {
    const res = customerRepo.updateCustomer(id, dto);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:customers:getById', async (event: IpcMainInvokeEvent, id: string) => {
  return customerRepo.getById(id);
});

ipcMain.handle('pos:customers:getLedger', async (event: IpcMainInvokeEvent, customerId: string, limit?: number) => {
  return customerRepo.getCustomerLedgerEntries(customerId, limit);
});

ipcMain.handle('pos:customers:recordPayment', async (event: IpcMainInvokeEvent, dto: CustomerPaymentDTO) => {
  try {
    const res = customerRepo.recordPayment({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

// -------------------------------------------------------------
// 7. IPC Handlers for Reports & Analytics
// -------------------------------------------------------------

ipcMain.handle('pos:reports:dailySummary', async (event: IpcMainInvokeEvent, storeId?: string, startDate?: string, endDate?: string) => {
  return reportRepo.getDailySalesSummary(resolveActiveStoreId(storeId), startDate, endDate);
});

ipcMain.handle('pos:reports:productPerformance', async (event: IpcMainInvokeEvent, storeId?: string, limit?: number) => {
  return reportRepo.getProductPerformance(resolveActiveStoreId(storeId), limit);
});

ipcMain.handle('pos:reports:hourlyVelocity', async (_event: IpcMainInvokeEvent, storeId?: string, range?: '1D' | 'TODAY' | '7D' | '30D') => {
  const normalizedRange: '1D' | '7D' | '30D' = range === 'TODAY' || range === '1D' ? '1D' : range === '30D' ? '30D' : '7D';
  return reportRepo.getHourlyVelocity(resolveActiveStoreId(storeId), normalizedRange);
});

ipcMain.handle('pos:reports:udhaarAging', async (event: IpcMainInvokeEvent, storeId?: string) => {
  return reportRepo.getUdhaarAgingReport(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:reports:inventoryValuation', async (event: IpcMainInvokeEvent, storeId?: string) => {
  return reportRepo.getInventoryValuation(resolveActiveStoreId(storeId));
});

// -------------------------------------------------------------
// 8. IPC Handlers for Store Settings & Shift Mode
// -------------------------------------------------------------

ipcMain.handle('pos:settings:get', async (event: IpcMainInvokeEvent, storeId?: string) => {
  const { businessType, artifact } = getActiveLicenseContext();
  const data = settingsRepo.getSettings(resolveActiveStoreId(storeId));
  if (!data.receiptConfig?.isCustomizedByBusiness) {
    const licDefault = getLicenseDefaultReceiptConfig(
      businessType || data.vertical,
      artifact?.payload?.features
    );
    return {
      ...data,
      receiptConfig: {
        ...licDefault,
        ...data.receiptConfig,
        // Keep license-specific defaults unless explicitly saved by business
        ...(data.receiptConfig?.isCustomizedByBusiness ? {} : {
          businessVertical: licDefault.businessVertical,
          receiptTitle: licDefault.receiptTitle,
          fontFamily: licDefault.fontFamily,
          dividerStyle: licDefault.dividerStyle,
          contentDensity: licDefault.contentDensity,
          showOrderType: licDefault.showOrderType,
          showItemSku: licDefault.showItemSku,
          showLineNumbers: licDefault.showLineNumbers,
          invoiceLabel: licDefault.invoiceLabel,
          cashierLabel: licDefault.cashierLabel,
          customerLabel: licDefault.customerLabel,
          itemColumnLabel: licDefault.itemColumnLabel,
          totalLabel: licDefault.totalLabel
        })
      }
    };
  }
  return data;
});

ipcMain.handle('pos:settings:update', async (event: IpcMainInvokeEvent, storeId: string, dto: any) => {
  try {
    const { businessType } = getActiveLicenseContext();
    const res = settingsRepo.updateSettings(resolveActiveStoreId(storeId), {
      ...dto,
      vertical: dto?.vertical || businessType?.toUpperCase() || undefined
    });
    if (res?.receiptConfig?.paperSize && hardwareManager) {
      const hwSize = res.receiptConfig.paperSize === '58MM' ? '58MM' : '80MM';
      try {
        hardwareManager.reconfigure({ paperSize: hwSize });
      } catch { /* ignore */ }
    }
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

// -------------------------------------------------------------
// 9. IPC Handlers for Physical Hardware
// -------------------------------------------------------------

ipcMain.handle('pos:hardware:getConfig', async () => {
  return hardwareManager.getConfig();
});

ipcMain.handle('pos:hardware:saveConfig', async (_event: IpcMainInvokeEvent, config: any) => {
  try {
    const updated = hardwareManager.reconfigure(config || {});
    dbManager.getRawDb().prepare(`
      INSERT INTO sync_node_state (key, value_text, updated_at)
      VALUES ('hardware_config', ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_text = excluded.value_text, updated_at = excluded.updated_at
    `).run(JSON.stringify(updated), new Date().toISOString());
    return { success: true, config: updated };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:hardware:printReceipt', async (event: IpcMainInvokeEvent, receiptData: any) => {
  try {
    const res = await hardwareManager.printReceipt(receiptData);
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle(
  'pos:hardware:printBarcodeStickers',
  async (
    _event: IpcMainInvokeEvent,
    payload: {
      htmlDocument: string;
      silent?: boolean;
      printerName?: string;
      pageWidthMm?: number;
      pageHeightMm?: number;
    }
  ) => {
    try {
      if (!payload?.htmlDocument) {
        return { success: false, error: 'Missing sticker layout HTML document.' };
      }
      const printWin = new BrowserWindow({
        show: false,
        width: 720,
        height: 540,
        webPreferences: {
          sandbox: true
        }
      });

      const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(payload.htmlDocument)}`;
      await printWin.loadURL(dataUrl);
      // Brief layout settle before triggering OS print spooler
      await new Promise((r) => setTimeout(r, 120));

      const printOptions: Electron.WebContentsPrintOptions = {
        silent: Boolean(payload.silent && payload.printerName),
        printBackground: true,
        margins: { marginType: 'none' }
      };
      if (payload.printerName && payload.printerName.trim()) {
        printOptions.deviceName = payload.printerName.trim();
      }
      if (payload.pageWidthMm && payload.pageHeightMm) {
        printOptions.pageSize = {
          width: Math.round(payload.pageWidthMm * 1000),
          height: Math.round(payload.pageHeightMm * 1000)
        };
      }

      const printResult = await new Promise<{ success: boolean; error?: string }>((resolve) => {
        printWin.webContents.print(printOptions, (ok, failureReason) => {
          if (!ok && failureReason && !/cancel/i.test(failureReason)) {
            resolve({ success: false, error: failureReason });
          } else {
            resolve({ success: ok, ...(failureReason ? { canceled: /cancel/i.test(failureReason) } : {}) } as any);
          }
        });
      });

      setTimeout(() => {
        try {
          if (!printWin.isDestroyed()) printWin.close();
        } catch {
          /* ignore */
        }
      }, 600);

      return printResult;
    } catch (err: any) {
      return { success: false, error: err?.message || 'Barcode sticker print job failed.' };
    }
  }
);

ipcMain.handle('pos:hardware:listPrinters', async () => {
  try {
    if (!mainWindow || mainWindow.isDestroyed()) return [];
    const printers = await mainWindow.webContents.getPrintersAsync();
    return Array.isArray(printers) ? printers : [];
  } catch {
    return [];
  }
});

ipcMain.handle('pos:hardware:testPrint', async (event: IpcMainInvokeEvent, storeName?: string) => {
  try {
    const res = await hardwareManager.testPrint(storeName);
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:hardware:kickDrawer', async (event: IpcMainInvokeEvent, pin?: 0 | 1) => {
  try {
    const res = await hardwareManager.testKickDrawer(pin);
    return res;
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:hardware:getScaleWeight', async () => {
  return hardwareManager.getScale().getCurrentReading();
});

ipcMain.handle('pos:hardware:injectScaleWeight', async (event: IpcMainInvokeEvent, weightKg: number) => {
  return hardwareManager.getScale().injectWeight(weightKg);
});

ipcMain.handle('pos:hardware:updateCustomerDisplay', async (event: IpcMainInvokeEvent, type: string, payload: any) => {
  const vfd = hardwareManager.getDisplay();
  if (type === 'TOTAL') {
    vfd.showTotal(payload.totalStr);
  } else if (type === 'CHANGE') {
    vfd.showChange(payload.changeStr);
  } else if (type === 'ITEM') {
    vfd.showItem(payload.name, payload.priceStr);
  } else if (type === 'THANK_YOU') {
    vfd.showThankYou();
  }
  return { success: true, lines: vfd.getLastRenderedLines() };
});

// -------------------------------------------------------------
// 10. IPC Handlers for Restaurant, Purchasing & Parked Sales
// -------------------------------------------------------------

ipcMain.handle('pos:restaurant:getFloors', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return opsRepo.getFloors(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:restaurant:saveFloor', async (_event: IpcMainInvokeEvent, floorDto: any) => {
  try {
    const floor = opsRepo.createFloor(floorDto.name, resolveActiveStoreId(floorDto?.storeId));
    syncWorker?.notifyOutboxAvailable();
    return { success: true, floor };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:restaurant:deleteFloor', async (_event: IpcMainInvokeEvent, floorId: string) => {
  opsRepo.deleteFloor(floorId);
  syncWorker?.notifyOutboxAvailable();
  return { success: true };
});

ipcMain.handle('pos:restaurant:getTables', async (_event: IpcMainInvokeEvent, floorId?: string, storeId?: string) => {
  return opsRepo.getTables(floorId, resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:restaurant:saveTable', async (_event: IpcMainInvokeEvent, tableDto: any) => {
  try {
    const table = opsRepo.createTable({ ...tableDto, storeId: resolveActiveStoreId(tableDto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, table };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:restaurant:deleteTable', async (_event: IpcMainInvokeEvent, tableId: string) => {
  opsRepo.deleteTable(tableId);
  syncWorker?.notifyOutboxAvailable();
  return { success: true };
});

ipcMain.handle('pos:restaurant:updateTableStatus', async (_event: IpcMainInvokeEvent, tableId: string, status: string) => {
  const table = opsRepo.updateTableStatus(tableId, status);
  syncWorker?.notifyOutboxAvailable();
  return { success: true, table };
});

ipcMain.handle('pos:restaurant:createKOT', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const kotOrder = opsRepo.openTableOrder({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, kotOrder };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:restaurant:getTableOrder', async (_event: IpcMainInvokeEvent, tableId: string) => {
  return opsRepo.getTableOrder(tableId);
});

ipcMain.handle('pos:restaurant:mergeTables', async (_event: IpcMainInvokeEvent, sourceTableId: string, targetTableId: string) => {
  try {
    const mergedOrder = opsRepo.mergeTables(sourceTableId, targetTableId);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, order: mergedOrder };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:restaurant:settleTable', async (_event: IpcMainInvokeEvent, tableId: string, paymentMethod?: any, userId?: string) => {
  try {
    const regId = `REG-${localDevice.deviceId.slice(-4).toUpperCase()}`;
    const settled = opsRepo.settleTable(tableId, paymentMethod, userId, regId);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, ...settled };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:restaurant:getKOTQueue', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return opsRepo.getActiveKOTs(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:restaurant:getKOTHistory', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return opsRepo.getKOTHistory(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:restaurant:updateKOTStatus', async (_event: IpcMainInvokeEvent, orderId: string, status: string) => {
  try {
    const order = opsRepo.updateKOTStatus(orderId, status);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, order };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:purchasing:getVendors', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return opsRepo.getVendors(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:purchasing:createVendor', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const vendor = opsRepo.createVendor({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, vendor };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:purchasing:deleteVendor', async (_event: IpcMainInvokeEvent, vendorId: string) => {
  opsRepo.deleteVendor(vendorId);
  syncWorker?.notifyOutboxAvailable();
  return { success: true };
});

ipcMain.handle('pos:purchasing:getPurchaseOrders', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return opsRepo.getPurchaseOrders(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:purchasing:createPurchaseOrder', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const purchaseOrder = opsRepo.createPurchaseOrder({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, purchaseOrder };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:purchasing:receivePurchaseOrder', async (_event: IpcMainInvokeEvent, poId: string, userId?: string) => {
  try {
    const purchaseOrder = opsRepo.receivePurchaseOrder(poId, userId);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, purchaseOrder };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:parked:list', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  return opsRepo.getParkedSales(resolveActiveStoreId(storeId));
});

ipcMain.handle('pos:parked:save', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const parked = opsRepo.saveParkedSale({ ...dto, storeId: resolveActiveStoreId(dto?.storeId) });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, parked };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('pos:parked:delete', async (_event: IpcMainInvokeEvent, id: string) => {
  opsRepo.deleteParkedSale(id);
  syncWorker?.notifyOutboxAvailable();
  return { success: true };
});

ipcMain.handle('pos:system:clearAllData', async () => {
  licenseCache.clearAllCache();
  // Switch away from previously authenticated license vault so zero business data or backups remain accessible!
  switchOrInitDatabaseVault('', '', '');
  updateSyncEngineStoreContext('', 10, '', getAuthorityUrl(), undefined);
  return { success: true };
});

// -------------------------------------------------------------
// 11. Custom Frameless Window Controls, System Preferences, Backups & Updates
// -------------------------------------------------------------

ipcMain.handle('pos:window:minimize', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
  return { success: true };
});

ipcMain.handle('pos:window:toggleMaximize', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return { maximized: false };
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return { maximized: false };
  }
  mainWindow.maximize();
  return { maximized: true };
});

ipcMain.handle('pos:window:isMaximized', () => {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized());
});

ipcMain.handle('pos:window:close', () => {
  isQuittingApp = true;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  return { success: true };
});

ipcMain.handle('pos:system:getAppInfo', async () => {
  const integrity = dbManager
    ? dbManager.verifyDatabaseIntegrity()
    : { valid: true, reason: undefined as string | undefined };
  return {
    name: 'Billmate POS',
    version: app.getVersion() || '1.0.0',
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    deviceId: localDevice.deviceId,
    dbIdentityId: dbManager?.getDbIdentityId() || 'vault_uninitialized',
    vaultProtection: 'AES-256-GCM + Windows DPAPI Keyring',
    vaultIntegrityStatus: integrity.valid ? 'Verified (HMAC Seal + Audit Hash Chain)' : `Alert: ${integrity.reason || 'Check Required'}`,
    dbPath: 'Protected Encrypted Vault (AES-256-GCM)',
    logPath: 'Protected Diagnostic Ring Buffer (PII Redacted)',
    authorityUrl: getAuthorityUrl()
  };
});

ipcMain.handle('pos:system:getStartupSettings', async () => {
  const prefPath = path.join(getDataDir(), 'startup-preferences.json');
  let savedOpenAtLogin: boolean | null = null;
  try {
    if (fs.existsSync(prefPath)) {
      const parsed = JSON.parse(fs.readFileSync(prefPath, 'utf-8'));
      if (typeof parsed.openAtLogin === 'boolean') savedOpenAtLogin = parsed.openAtLogin;
    }
  } catch { /* ignore */ }

  let osOpenAtLogin = false;
  try {
    osOpenAtLogin = Boolean(app.getLoginItemSettings().openAtLogin);
  } catch { /* ignore */ }

  return {
    openAtLogin: savedOpenAtLogin !== null ? savedOpenAtLogin : osOpenAtLogin
  };
});

ipcMain.handle('pos:system:setStartupSettings', async (_event: IpcMainInvokeEvent, dto: { openAtLogin: boolean }) => {
  const openAtLogin = Boolean(dto?.openAtLogin);
  const prefPath = path.join(getDataDir(), 'startup-preferences.json');
  fs.writeFileSync(prefPath, JSON.stringify({ openAtLogin, updatedAt: new Date().toISOString() }, null, 2), 'utf-8');
  try {
    if (app.isPackaged || process.platform === 'win32') {
      app.setLoginItemSettings({
        openAtLogin,
        path: process.execPath
      });
    }
  } catch (err: any) {
    writeAppLog('WARN', 'Failed to update OS login item settings', err?.message);
  }
  return { success: true, openAtLogin };
});

ipcMain.handle('pos:system:listBackups', async () => {
  return updateManager ? updateManager.listBackups() : [];
});

ipcMain.handle('pos:system:createBackup', async (_event: IpcMainInvokeEvent, reason?: string) => {
  try {
    if (!updateManager) throw new Error('Backup manager is not initialized.');
    const backup = updateManager.createDatabaseBackup(reason || 'manual');
    return { success: true, backup };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Backup creation failed.' };
  }
});

ipcMain.handle('pos:system:restoreBackup', async (_event: IpcMainInvokeEvent, backupIdOrPath: string) => {
  try {
    if (!updateManager) throw new Error('Backup manager is not initialized.');
    const res = updateManager.restoreDatabaseBackup(backupIdOrPath);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pos:sync:replicated', { restored: true });
    }
    return { success: true, ...res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Backup restore failed.' };
  }
});

ipcMain.handle('pos:system:exportBackupDialog', async (_event: IpcMainInvokeEvent, password?: string) => {
  try {
    if (!updateManager || !mainWindow) throw new Error('Window not ready.');
    if (!password || password.trim().length < 8) {
      return { success: false, error: 'An export encryption password of at least 8 characters is required.' };
    }
    const ctx = getActiveLicenseContext();
    if (!ctx.licenseId) {
      return { success: false, error: 'Activate a business license before exporting a database backup.' };
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeBiz = (ctx.businessName || 'store').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 24);
    const defaultName = `billmate-${safeBiz}-${stamp}.bmtbak`;

    const saveRes = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Password-Encrypted Billmate POS Backup (.bmtbak)',
      defaultPath: defaultName,
      filters: [{ name: 'Billmate Encrypted Backup Archive', extensions: ['bmtbak'] }]
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { success: false, canceled: true };
    }
    const exported = updateManager.exportEncryptedDatabaseArchive(saveRes.filePath, password);
    return { success: true, exportedPath: exported.exportedPath, sha256: exported.sha256 };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Encrypted export failed.' };
  }
});

ipcMain.handle('pos:system:selectBackupArchiveForImport', async () => {
  try {
    if (!mainWindow) throw new Error('Window not ready.');
    const openRes = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Password-Encrypted Billmate Backup (.bmtbak)',
      properties: ['openFile'],
      filters: [{ name: 'Billmate Encrypted Backup Archive', extensions: ['bmtbak'] }]
    });
    if (openRes.canceled || openRes.filePaths.length === 0) {
      return { success: false, canceled: true };
    }
    const filePath = openRes.filePaths[0];
    const stat = fs.statSync(filePath);
    const headerPreview = inspectVaultContainerHeader(filePath);
    return {
      success: true,
      filePath,
      fileName: path.basename(filePath),
      sizeBytes: stat.size,
      headerPreview: headerPreview
        ? {
            createdAt: headerPreview.createdAt,
            appVersion: headerPreview.appVersion,
            businessName: headerPreview.businessName
          }
        : null
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Could not inspect selected archive.' };
  }
});

ipcMain.handle('pos:system:importBackupArchive', async (_event: IpcMainInvokeEvent, filePath: string, password: string) => {
  try {
    if (!updateManager) throw new Error('Backup manager is not initialized.');
    const restored = updateManager.importEncryptedDatabaseArchive(filePath, password);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pos:sync:replicated', { restored: true });
    }
    return { success: true, ...restored };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Encrypted backup verification failed.' };
  }
});

// -------------------------------------------------------------
// Customer Issue Reporting & Remote Diagnostics IPC Handlers
// -------------------------------------------------------------
ipcMain.handle('pos:diagnostics:submitIssue', async (_event: IpcMainInvokeEvent, dto: SubmitCustomerIssueDTO) => {
  if (!diagnosticManager) return { success: false, error: 'Diagnostic manager not initialized.' };
  return diagnosticManager.submitIssueReport(dto);
});

ipcMain.handle('pos:diagnostics:listIssues', async () => {
  return diagnosticManager ? diagnosticManager.listLocalIssues() : [];
});

ipcMain.handle('pos:diagnostics:previewDbSnapshot', async (_event: IpcMainInvokeEvent, opts?: any) => {
  return diagnosticManager ? diagnosticManager.buildScopedDatabaseSnapshot(opts) : null;
});

ipcMain.handle('pos:diagnostics:flushNow', async () => {
  const ok = await diagnosticManager?.flushTelemetryToAuthority();
  return { success: Boolean(ok) };
});

ipcMain.handle('pos:diagnostics:captureRuntimeError', async (_event: IpcMainInvokeEvent, payload: any) => {
  if (!diagnosticManager) return { success: false };
  return diagnosticManager.submitIssueReport({
    source: 'AUTO_RUNTIME',
    category: payload?.category || 'RUNTIME_ERROR',
    severity: 'HIGH',
    affectedModule: payload?.affectedModule || 'RENDERER_UI',
    title: payload?.title || 'Unhandled Application Runtime Exception',
    description: payload?.description || 'Automatically captured unhandled runtime exception in POS interface.',
    errorMessage: payload?.errorMessage,
    errorStack: payload?.errorStack
  });
});

ipcMain.handle('pos:updates:getStatus', async () => {
  return updateManager?.getStatus() || null;
});

ipcMain.handle('pos:updates:getSettings', async () => {
  return updateManager?.getSettings() || null;
});

ipcMain.handle('pos:updates:saveSettings', async (_event: IpcMainInvokeEvent, partial: Partial<UpdateSettings>) => {
  try {
    if (!updateManager) throw new Error('Update manager is not initialized.');
    return { success: true, settings: updateManager.saveSettings(partial) };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to save update settings.' };
  }
});

ipcMain.handle('pos:updates:check', async (_event: IpcMainInvokeEvent, manual: boolean = true) => {
  if (!updateManager) return null;
  return updateManager.checkForUpdates({ manual });
});

ipcMain.handle('pos:updates:download', async () => {
  if (!updateManager) return null;
  return updateManager.downloadUpdate();
});

ipcMain.handle('pos:updates:cancelDownload', async () => {
  updateManager?.cancelDownload();
  return { success: true };
});

ipcMain.handle('pos:updates:install', async (_event: IpcMainInvokeEvent, silent?: boolean) => {
  try {
    if (!updateManager) throw new Error('Update manager is not initialized.');
    const res = await updateManager.installUpdate({ silent });
    return { success: true, ...res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Update installation failed.' };
  }
});

ipcMain.handle('pos:updates:postpone', async (_event: IpcMainInvokeEvent, hours: number = 24) => {
  if (!updateManager) return null;
  return { success: true, settings: updateManager.postponeUpdate(hours) };
});

ipcMain.handle('pos:updates:skipVersion', async (_event: IpcMainInvokeEvent, version: string | null) => {
  if (!updateManager) return null;
  return { success: true, settings: updateManager.skipVersion(version) };
});

ipcMain.handle('pos:updates:getHistory', async () => {
  try {
    if (!updateManager) return { success: true, history: [] };
    const history = await updateManager.getReleaseHistory();
    return { success: true, history };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to load release history.', history: [] };
  }
});




// -------------------------------------------------------------
// In-Store LAN Mesh Synchronization IPC Handlers
// -------------------------------------------------------------
ipcMain.handle('pos:sync:getStatus', async () => {
  if (syncWorker) {
    return syncWorker.getStatusSummary();
  }
  return {
    pendingOutboxCount: 0,
    activePeersCount: 0,
    lastSyncTimestamp: null,
    isMeshConnected: false
  };
});

ipcMain.handle('pos:sync:getPeers', async () => {
  if (lanDaemon) {
    return lanDaemon.getActivePeers();
  }
  return [];
});

ipcMain.handle('pos:sync:triggerNow', async () => {
  if (syncWorker) {
    await syncWorker.syncOnce();
    return { success: true };
  }
  return { success: false, error: 'Sync engine not initialized' };
});

// -------------------------------------------------------------
// Trade, Electronics, Solar, Computers & Sanitary Operations IPC
// -------------------------------------------------------------

async function ensureAuthorityCertForStoreKey(storeId?: string): Promise<void> {
  try {
    const ctx = getActiveLicenseContext();
    if (!ctx.licenseId || !ctx.artifact) return;
    const keyRow = tradeRepo.ensureStoreInvoiceSigningKey(storeId);
    if (keyRow.authority_cert_b64url) return;
    const syncToken = licenseCache.getSyncToken() || '';
    const authUrl = getAuthorityUrl().replace(/\/+$/, '');
    const res = await fetch(`${authUrl}/api/v1/licensing/invoice-key/certify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(syncToken ? { 'X-Billmate-Sync-Token': syncToken } : {})
      },
      body: JSON.stringify({
        licenseId: ctx.licenseId,
        deviceId: localDevice.deviceId,
        syncToken,
        storeKeyId: keyRow.key_id,
        storePublicKeyRawBase64Url: keyRow.public_key_raw_b64url
      })
    });
    if (res.ok) {
      const json = await res.json();
      if (json?.data?.authorityCertificateBase64Url) {
        tradeRepo.saveAuthorityKeyCertificate(storeId, keyRow.key_id, json.data.authorityCertificateBase64Url);
      }
    }
  } catch {
    // Offline terminal — local Ed25519 signing continues 100% offline without interruption
  }
}

ipcMain.handle('pos:trade:getConfig', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  const sid = resolveActiveStoreId(storeId);
  await ensureAuthorityCertForStoreKey(sid);
  return tradeRepo.getTradeConfig(sid);
});

ipcMain.handle('pos:trade:saveConfig', async (_event: IpcMainInvokeEvent, storeId: string | undefined, patch: any) => {
  const sid = resolveActiveStoreId(storeId);
  // Business type is strictly controlled by the Licensing Authority and cannot be altered by the store
  const safePatch = patch && typeof patch === 'object' ? { ...patch } : {};
  delete safePatch.tradeSubvertical;
  const res = tradeRepo.saveTradeConfig(sid, safePatch);
  syncWorker?.notifyOutboxAvailable();
  return { success: true, data: res };
});

ipcMain.handle('pos:trade:stockIn', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.recordStockInWithSerials({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Stock-In failed.' };
  }
});

ipcMain.handle('pos:trade:stockOut', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.recordStockOutOrDispatch({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Stock-Out / Dispatch failed.' };
  }
});

ipcMain.handle('pos:trade:listSerials', async (_event: IpcMainInvokeEvent, filters?: any) => {
  const sid = resolveActiveStoreId(filters?.storeId);
  return tradeRepo.listSerialRegistry({ ...(filters || {}), storeId: sid });
});

ipcMain.handle('pos:trade:lookupUnit', async (_event: IpcMainInvokeEvent, query: string, storeId?: string, opts?: any) => {
  const sid = resolveActiveStoreId(storeId);
  return tradeRepo.lookupUnitByBarcodeOrSerial(query, sid, opts || {});
});

ipcMain.handle('pos:trade:updateUnitStatus', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.updateUnitStatus({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update unit status.' };
  }
});

ipcMain.handle('pos:trade:refundUnit', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.processAdminUnitReturnAndRefund({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to process unit return/refund.' };
  }
});

ipcMain.handle('pos:trade:refundVerifiedInvoice', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.processAdminInvoiceRefundFromSeal({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to process verified invoice refund.' };
  }
});

ipcMain.handle('pos:trade:verifyDeviceOnSale', async (_event: IpcMainInvokeEvent, dto: { saleId: string; scannedCode: string; storeId?: string }) => {
  const sid = resolveActiveStoreId(dto?.storeId);
  return tradeRepo.verifyPhysicalDeviceAgainstSale({
    saleId: dto?.saleId,
    scannedCode: dto?.scannedCode,
    storeId: sid
  });
});

ipcMain.handle('pos:trade:createDraftSale', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.createDraftSale({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create draft sale.' };
  }
});

ipcMain.handle('pos:trade:listDraftSales', async (_event: IpcMainInvokeEvent, filters?: any) => {
  const sid = resolveActiveStoreId(filters?.storeId);
  return tradeRepo.listDraftSales({ ...(filters || {}), storeId: sid });
});

ipcMain.handle('pos:trade:cancelDraftSale', async (_event: IpcMainInvokeEvent, draftId: string, storeId?: string) => {
  try {
    const sid = resolveActiveStoreId(storeId);
    const res = tradeRepo.cancelDraftSale(draftId, sid);
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to cancel draft sale.' };
  }
});

ipcMain.handle('pos:trade:finalizeDraftSale', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const ctx = getActiveLicenseContext();
    await ensureAuthorityCertForStoreKey(sid);
    const res = tradeRepo.finalizeDraftSaleAtCashier({
      ...dto,
      storeId: sid,
      licenseKey: ctx.artifact?.payload?.license_key || ctx.licenseId,
      authorityBaseUrl: getAuthorityUrl()
    });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to finalize draft sale.' };
  }
});

ipcMain.handle('pos:trade:createRepairTicket', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.createRepairTicket({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create repair ticket.' };
  }
});

ipcMain.handle('pos:trade:listRepairTickets', async (_event: IpcMainInvokeEvent, filters?: any) => {
  const sid = resolveActiveStoreId(filters?.storeId);
  return tradeRepo.listRepairTickets({ ...(filters || {}), storeId: sid });
});

ipcMain.handle('pos:trade:lookupRepair', async (_event: IpcMainInvokeEvent, code: string, storeId?: string, opts?: any) => {
  const sid = resolveActiveStoreId(storeId);
  return tradeRepo.lookupRepairByBarcode(code, sid, opts || {});
});

ipcMain.handle('pos:trade:updateRepairTicket', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const res = tradeRepo.updateRepairTicket({ ...dto, storeId: sid });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update repair ticket.' };
  }
});

ipcMain.handle('pos:trade:createDocument', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const ctx = getActiveLicenseContext();
    await ensureAuthorityCertForStoreKey(sid);
    const res = tradeRepo.createCommercialDocument({
      ...dto,
      storeId: sid,
      licenseKey: ctx.artifact?.payload?.license_key || ctx.licenseId,
      authorityBaseUrl: getAuthorityUrl()
    });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create document.' };
  }
});

ipcMain.handle('pos:trade:listDocuments', async (_event: IpcMainInvokeEvent, filters?: any) => {
  const sid = resolveActiveStoreId(filters?.storeId);
  return tradeRepo.listCommercialDocuments({ ...(filters || {}), storeId: sid });
});

ipcMain.handle('pos:trade:createInvoice', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const sid = resolveActiveStoreId(dto?.storeId);
    const ctx = getActiveLicenseContext();
    await ensureAuthorityCertForStoreKey(sid);
    const res = tradeRepo.createSignedCommercialInvoice({
      ...dto,
      storeId: sid,
      licenseKey: ctx.artifact?.payload?.license_key || ctx.licenseId,
      authorityBaseUrl: getAuthorityUrl()
    });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to create signed invoice.' };
  }
});

ipcMain.handle('pos:trade:convertQuotation', async (_event: IpcMainInvokeEvent, quotationId: string, opts: any) => {
  try {
    const sid = resolveActiveStoreId(opts?.storeId);
    const ctx = getActiveLicenseContext();
    await ensureAuthorityCertForStoreKey(sid);
    const res = tradeRepo.convertQuotationToInvoice(quotationId, {
      ...opts,
      storeId: sid,
      licenseKey: ctx.artifact?.payload?.license_key || ctx.licenseId,
      authorityBaseUrl: getAuthorityUrl()
    });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to convert quotation.' };
  }
});

ipcMain.handle('pos:trade:listContracts', async (_event: IpcMainInvokeEvent, filters?: any) => {
  const sid = resolveActiveStoreId(filters?.storeId);
  return tradeRepo.listInstallmentContracts({ ...(filters || {}), storeId: sid });
});

ipcMain.handle('pos:trade:getContract', async (_event: IpcMainInvokeEvent, idOrInv: string) => {
  return tradeRepo.getInstallmentContractById(idOrInv);
});

ipcMain.handle('pos:trade:collectInstallment', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const ctx = getActiveLicenseContext();
    const res = tradeRepo.collectInstallmentPayment({
      ...dto,
      licenseKey: ctx.artifact?.payload?.license_key || ctx.licenseId,
      authorityBaseUrl: getAuthorityUrl()
    });
    syncWorker?.notifyOutboxAvailable();
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to record installment payment.' };
  }
});

ipcMain.handle('pos:trade:updateDefaulterMeta', async (_event: IpcMainInvokeEvent, dto: any) => {
  try {
    const res = tradeRepo.updateDefaulterRecoveryMeta(dto);
    return { success: true, data: res };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Failed to update recovery notes.' };
  }
});

ipcMain.handle('pos:trade:getDefaultersQueue', async (_event: IpcMainInvokeEvent, storeId?: string) => {
  const sid = resolveActiveStoreId(storeId);
  return tradeRepo.getDefaultersAndWhatsAppQueue(sid);
});

ipcMain.handle('pos:trade:openWhatsAppReminder', async (_event: IpcMainInvokeEvent, payload: {
  url: string;
  scheduleId?: string;
  channel?: 'CUSTOMER' | 'GUARANTOR';
}) => {
  try {
    if (payload?.url && /^https:\/\/(web\.whatsapp\.com|wa\.me)\//i.test(payload.url)) {
      await shell.openExternal(payload.url);
    }
    if (payload?.scheduleId) {
      tradeRepo.markWhatsAppReminderDispatched(payload.scheduleId, payload.channel || 'CUSTOMER');
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Could not launch WhatsApp Web.' };
  }
});

ipcMain.handle('pos:trade:getDocumentSignature', async (_event: IpcMainInvokeEvent, docKind: string, refIdOrInv: string) => {
  return tradeRepo.getSignatureForDocument(docKind, refIdOrInv);
});

ipcMain.handle('pos:trade:verifyInvoice', async (_event: IpcMainInvokeEvent, query: string, storeId?: string) => {
  const sid = resolveActiveStoreId(storeId);
  const trustedPubKeys = Object.values(licenseCache.getTrustStore(BOOTSTRAP_PUBLIC_KEYS)).map(
    (k: TrustedPublicKey) => k.publicKey
  );
  return tradeRepo.verifyInvoiceOffline(query, sid, trustedPubKeys);
});

ipcMain.handle('pos:trade:printA4Html', async (_event: IpcMainInvokeEvent, payload: { html: string; silent?: boolean; printerName?: string; landscape?: boolean }) => {
  try {
    const printWin = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: { sandbox: true }
    });
    const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(payload.html)}`;
    await printWin.loadURL(dataUrl);
    await new Promise<void>((resolve, reject) => {
      printWin.webContents.print(
        {
          silent: Boolean(payload.silent),
          printBackground: true,
          deviceName: payload.printerName || undefined,
          landscape: Boolean(payload.landscape),
          margins: { marginType: 'none' }
        },
        (success, failureReason) => {
          printWin.close();
          if (!success && failureReason && failureReason !== 'Print job canceled') {
            reject(new Error(failureReason));
          } else {
            resolve();
          }
        }
      );
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Print failed.' };
  }
});

// App Lifecycle
if (process.platform === 'win32') {
  app.setAppUserModelId('com.billmate.pos');
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  writeAppLog('INFO', `Billmate POS v${app.getVersion()} starting up`, {
    packaged: app.isPackaged,
    deviceId: localDevice.deviceId
  });
  createSplashWindow();
  try {
    initDatabase();
    initUpdateManager();
    createWindow();
    createSystemTray();
    refreshWindowsShortcutIcons();
  } catch (startupErr: any) {
    writeAppLog('ERROR', 'Fatal startup initialization error', {
      message: startupErr?.message,
      stack: startupErr?.stack
    });
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
      splashWindow = null;
    }
    dialog.showErrorBox(
      'Billmate POS — Secure Vault Initialization Alert',
      `Billmate POS could not open the local encrypted database vault:\n\n${startupErr?.message || 'Unknown database error'}\n\nIf the database file was externally modified, restore an authorized backup or contact the Licensing Authority.`
    );
    app.quit();
    return;
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  isQuittingApp = true;
  writeAppLog('INFO', 'Graceful shutdown initiated');
  try { updateManager?.stopLifecycle(); } catch { /* ignore */ }
  try { syncWorker?.stop(); } catch { /* ignore */ }
  try { lanDaemon?.stop(); } catch { /* ignore */ }
  try {
    if (appTray) {
      appTray.destroy();
      appTray = null;
    }
  } catch { /* ignore */ }
  try { dbManager?.close(); } catch { /* ignore */ }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || isQuittingApp) {
    app.quit();
  }
});
