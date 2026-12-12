import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { computeHardwareProfileHash } from '../../../../packages/licensing-client/src/index.ts';
import {
  deriveMachineBoundVaultKey,
  hardenWindowsDirectoryAcl,
  isEncryptedVaultBuffer,
  isPlaintextSqliteBuffer,
  normalizeSqliteBufferForMemoryDeserialize,
  shredAndRemoveFileSync,
  writeFileAtomicSync,
  type SecurityViolationType
} from '../../../../packages/database/src/encrypted-storage.ts';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface KeyringEntry {
  scopeKey: string;
  licenseId: string;
  businessId: string;
  dbIdentityId: string;
  wrappedSeedBase64: string;
  wrappedViaDpapi: boolean;
  vaultInitialized: boolean;
  createdAt: string;
  updatedAt: string;
}

interface KeyringState {
  version: 1;
  entries: Record<string, KeyringEntry>;
}

export interface QueuedSecurityViolation {
  id: string;
  licenseId: string;
  businessId: string;
  terminalId: string;
  appVersion: string;
  violationType: SecurityViolationType | string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  message: string;
  details: Record<string, unknown>;
  createdAt: string;
  reportedAt?: string;
}

/**
 * Seals and unseals sensitive JSON blobs using Windows DPAPI (Electron safeStorage) when available,
 * combined with an outer hardware-bound AES-256-GCM authenticated envelope so tampering is always detected.
 */
export class SealedEnvelopeCodec {
  private readonly envelopeKey: Buffer;
  private readonly safeStorage?: SafeStorageLike;

  constructor(scopeNamespace: string, safeStorage?: SafeStorageLike) {
    this.safeStorage = safeStorage;
    const hwHash = computeHardwareProfileHash();
    this.envelopeKey = deriveMachineBoundVaultKey(`${scopeNamespace}:${hwHash}`);
  }

  public sealObject(value: unknown): Buffer {
    const json = JSON.stringify(value);
    let innerPayload: Buffer;
    let modeByte = 0x01; // 0x01 = machine HKDF AES-256-GCM, 0x02 = Windows DPAPI + machine HKDF AES-256-GCM

    if (this.safeStorage) {
      try {
        if (this.safeStorage.isEncryptionAvailable()) {
          innerPayload = this.safeStorage.encryptString(json);
          modeByte = 0x02;
        } else {
          innerPayload = Buffer.from(json, 'utf-8');
        }
      } catch {
        innerPayload = Buffer.from(json, 'utf-8');
      }
    } else {
      innerPayload = Buffer.from(json, 'utf-8');
    }

    const header = Buffer.from([0x42, 0x4d, 0x53, 0x4c, 0x01, modeByte]); // "BMSL" v1 + mode
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.envelopeKey, iv);
    cipher.setAAD(header);
    const enc = Buffer.concat([cipher.update(innerPayload), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([header, iv, tag, enc]);
  }

  public unsealObject<T>(buf: Buffer): T {
    if (!buf || buf.length < 34 || buf.toString('utf-8', 0, 4) !== 'BMSL') {
      throw new Error('Sealed envelope magic header is invalid or tampered.');
    }
    const modeByte = buf[5];
    const header = buf.subarray(0, 6);
    const iv = buf.subarray(6, 18);
    const tag = buf.subarray(18, 34);
    const ciphertext = buf.subarray(34);

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.envelopeKey, iv);
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    const innerPayload = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

    if (modeByte === 0x02) {
      if (!this.safeStorage || !this.safeStorage.isEncryptionAvailable()) {
        throw new Error('Windows DPAPI safeStorage is required to unseal this protected keyring.');
      }
      const decryptedJson = this.safeStorage.decryptString(innerPayload);
      return JSON.parse(decryptedJson) as T;
    }

    return JSON.parse(innerPayload.toString('utf-8')) as T;
  }
}

export class PosSecureVaultManager {
  private readonly baseDataDir: string;
  private readonly vaultsRootDir: string;
  private readonly keyringFilePath: string;
  private readonly securityOutboxPath: string;
  private readonly codec: SealedEnvelopeCodec;
  private readonly safeStorage?: SafeStorageLike;
  private readonly hardwareHash: string;

  constructor(baseDataDir: string, safeStorage?: SafeStorageLike) {
    this.baseDataDir = baseDataDir;
    this.vaultsRootDir = path.join(baseDataDir, 'vaults');
    this.keyringFilePath = path.join(this.vaultsRootDir, 'vault-keyring.sealed');
    this.securityOutboxPath = path.join(this.vaultsRootDir, 'security-violations.sealed');
    this.safeStorage = safeStorage;
    this.hardwareHash = computeHardwareProfileHash();
    this.codec = new SealedEnvelopeCodec('BMT_POS_VAULT_KEYRING_V1', safeStorage);

    if (!fs.existsSync(this.vaultsRootDir)) {
      fs.mkdirSync(this.vaultsRootDir, { recursive: true });
      hardenWindowsDirectoryAcl(this.vaultsRootDir);
    }
  }

  public getScopeSlug(licenseId?: string): string {
    const trimmed = (licenseId || '').trim();
    if (!trimmed) {
      return 'bootstrap_unactivated';
    }
    const digest = crypto.createHash('sha256').update(`BMT_LICENSE_SCOPE_V1:${trimmed}`).digest('hex').slice(0, 20);
    return `lic_${digest}`;
  }

  public getLicenseVaultDir(licenseId?: string): string {
    const dir = path.join(this.vaultsRootDir, this.getScopeSlug(licenseId));
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  public getLicenseBackupsDir(licenseId?: string): string {
    const dir = path.join(this.getLicenseVaultDir(licenseId), 'backups');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  public getLicenseDbPath(licenseId?: string): string {
    return path.join(this.getLicenseVaultDir(licenseId), 'store.bmtdb');
  }

  private loadKeyring(): KeyringState {
    if (!fs.existsSync(this.keyringFilePath)) {
      return { version: 1, entries: {} };
    }
    const raw = fs.readFileSync(this.keyringFilePath);
    return this.codec.unsealObject<KeyringState>(raw);
  }

  private saveKeyring(state: KeyringState): void {
    const sealed = this.codec.sealObject(state);
    writeFileAtomicSync(this.keyringFilePath, sealed);
  }

  private wrapSeedBytes(seed: Buffer): { wrappedBase64: string; viaDpapi: boolean } {
    const hex = seed.toString('hex');
    if (this.safeStorage) {
      try {
        if (this.safeStorage.isEncryptionAvailable()) {
          const dpapiBuf = this.safeStorage.encryptString(hex);
          return { wrappedBase64: dpapiBuf.toString('base64'), viaDpapi: true };
        }
      } catch {
        // Fallback to outer sealed keyring encryption
      }
    }
    return { wrappedBase64: seed.toString('base64'), viaDpapi: false };
  }

  private unwrapSeedBytes(entry: KeyringEntry): Buffer {
    if (entry.wrappedViaDpapi) {
      if (!this.safeStorage || !this.safeStorage.isEncryptionAvailable()) {
        throw new Error('DPAPI safeStorage unavailable to unwrap per-license database encryption key.');
      }
      const hex = this.safeStorage.decryptString(Buffer.from(entry.wrappedSeedBase64, 'base64'));
      return Buffer.from(hex, 'hex');
    }
    return Buffer.from(entry.wrappedSeedBase64, 'base64');
  }

  /**
   * Resolves (or initializes) the isolated 32-byte AES-256-GCM DEK and permanent dbIdentityId
   * for the specified license & business.
   */
  public resolveVaultCredentials(licenseId: string = '', businessId: string = ''): {
    dbPath: string;
    backupsDir: string;
    encryptionKey: Buffer;
    dbIdentityId: string;
    vaultInitialized: boolean;
  } {
    const scopeKey = this.getScopeSlug(licenseId);
    const state = this.loadKeyring();
    let entry = state.entries[scopeKey];
    const now = new Date().toISOString();

    if (!entry) {
      const randomSeed = crypto.randomBytes(32);
      const wrapped = this.wrapSeedBytes(randomSeed);
      entry = {
        scopeKey,
        licenseId,
        businessId,
        dbIdentityId: `dbid_${crypto.randomUUID().replace(/-/g, '')}`,
        wrappedSeedBase64: wrapped.wrappedBase64,
        wrappedViaDpapi: wrapped.viaDpapi,
        vaultInitialized: false,
        createdAt: now,
        updatedAt: now
      };
      state.entries[scopeKey] = entry;
      this.saveKeyring(state);
    } else if (businessId && !entry.businessId) {
      entry.businessId = businessId;
      entry.updatedAt = now;
      this.saveKeyring(state);
    }

    const rawSeed = this.unwrapSeedBytes(entry);
    const derivedDek = Buffer.from(
      crypto.hkdfSync(
        'sha256',
        rawSeed,
        Buffer.from(`BMT_DEK_SALT_V1:${this.hardwareHash}:${scopeKey}`, 'utf-8'),
        Buffer.from(`BMT_PER_LICENSE_SQLITE_DEK_V1:${licenseId || 'bootstrap'}`, 'utf-8'),
        32
      )
    );

    return {
      dbPath: this.getLicenseDbPath(licenseId),
      backupsDir: this.getLicenseBackupsDir(licenseId),
      encryptionKey: derivedDek,
      dbIdentityId: entry.dbIdentityId,
      vaultInitialized: entry.vaultInitialized
    };
  }

  public markVaultInitialized(licenseId: string = '', dbIdentityId?: string): void {
    const scopeKey = this.getScopeSlug(licenseId);
    const state = this.loadKeyring();
    const entry = state.entries[scopeKey];
    if (entry) {
      entry.vaultInitialized = true;
      if (dbIdentityId) {
        entry.dbIdentityId = dbIdentityId;
      }
      entry.updatedAt = new Date().toISOString();
      this.saveKeyring(state);
    }
  }

  /**
   * Transparently migrates a legacy plaintext single-file billmate_pos.db into its matching license's
   * isolated vault path before encrypted DatabaseManager opens it, then shreds the plaintext file.
   */
  public migrateLegacyPlaintextDatabaseIfApplicable(activeLicenseId: string): boolean {
    if (!activeLicenseId) return false;
    const targetDbPath = this.getLicenseDbPath(activeLicenseId);
    if (fs.existsSync(targetDbPath)) {
      return false;
    }

    const legacyCandidates = [
      path.join(this.baseDataDir, 'billmate_pos.db'),
      path.join(this.baseDataDir, 'billmate_pos_dev.db')
    ];

    for (const candidate of legacyCandidates) {
      if (!fs.existsSync(candidate)) continue;
      try {
        const prefix = Buffer.alloc(16);
        const fd = fs.openSync(candidate, 'r');
        try {
          fs.readSync(fd, prefix, 0, 16, 0);
        } finally {
          fs.closeSync(fd);
        }

        if (!isPlaintextSqliteBuffer(prefix) && !isEncryptedVaultBuffer(prefix)) {
          continue;
        }

        if (isPlaintextSqliteBuffer(prefix)) {
          const inspectDb = new DatabaseSync(candidate);
          let matchesLicense = false;
          let foreignCount = 0;
          let checkpointedImage: Buffer | null = null;
          try {
            try {
              inspectDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
            } catch { /* ignore */ }
            const hasStores = inspectDb
              .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='stores'`)
              .get() as any;
            if (hasStores) {
              const matchRow = inspectDb
                .prepare('SELECT COUNT(*) as cnt FROM stores WHERE license_id = ?')
                .get(activeLicenseId) as any;
              const foreignRow = inspectDb
                .prepare(`SELECT COUNT(*) as cnt FROM stores WHERE license_id != '' AND license_id != ?`)
                .get(activeLicenseId) as any;
              matchesLicense = Number(matchRow?.cnt || 0) > 0;
              foreignCount = Number(foreignRow?.cnt || 0);
            }
            if (matchesLicense) {
              checkpointedImage = normalizeSqliteBufferForMemoryDeserialize(inspectDb.serialize());
            }
          } finally {
            inspectDb.close();
          }

          if (!matchesLicense || !checkpointedImage) {
            continue;
          }

          // Write normalized checkpointed image into targetDbPath so DatabaseManager immediately encrypts it on boot
          writeFileAtomicSync(targetDbPath, checkpointedImage);

          // If no other license's data lived in that shared legacy file, securely shred the legacy plaintext DB & WAL/SHM
          if (foreignCount === 0) {
            shredAndRemoveFileSync(candidate);
            shredAndRemoveFileSync(`${candidate}-wal`);
            shredAndRemoveFileSync(`${candidate}-shm`);
          }
          return true;
        }
      } catch {
        // Non-fatal migration check
      }
    }
    return false;
  }

  /**
   * Appends a security violation to the out-of-band sealed disk outbox so tamper events are
   * reliably reported to the Central Licensing Authority even when the live SQLite vault was rejected!
   */
  public enqueueOutOfBandSecurityViolation(
    event: Omit<QueuedSecurityViolation, 'id' | 'createdAt'>
  ): QueuedSecurityViolation {
    const list = this.getQueuedSecurityViolations();
    const record: QueuedSecurityViolation = {
      id: `sec_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
      createdAt: new Date().toISOString(),
      ...event
    };
    list.push(record);
    // Cap ring buffer at 500 un-transmitted events
    const trimmed = list.slice(-500);
    writeFileAtomicSync(this.securityOutboxPath, this.codec.sealObject(trimmed));
    return record;
  }

  public getQueuedSecurityViolations(): QueuedSecurityViolation[] {
    try {
      if (!fs.existsSync(this.securityOutboxPath)) return [];
      return this.codec.unsealObject<QueuedSecurityViolation[]>(fs.readFileSync(this.securityOutboxPath)) || [];
    } catch {
      return [];
    }
  }

  public markSecurityViolationsReported(ids: string[]): void {
    if (!ids.length) return;
    const idSet = new Set(ids);
    const remaining = this.getQueuedSecurityViolations().filter((v) => !idSet.has(v.id));
    writeFileAtomicSync(this.securityOutboxPath, this.codec.sealObject(remaining));
  }
}
