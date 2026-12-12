import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

export const BMT_VAULT_MAGIC = 'BMTENC01';
const BMT_VAULT_MAGIC_BUF = Buffer.from(BMT_VAULT_MAGIC, 'utf-8');
const SQLITE_PLAINTEXT_MAGIC = 'SQLite format 3';
export const CURRENT_DB_SCHEMA_VERSION = 5;

export type SecurityViolationType =
  | 'DB_TAMPER_DETECTED'
  | 'DB_UNENCRYPTED_SUBSTITUTION'
  | 'DB_LICENSE_MISMATCH'
  | 'INTEGRITY_CHAIN_BROKEN'
  | 'BACKUP_WRONG_PASSWORD'
  | 'BACKUP_TAMPERED'
  | 'BACKUP_LICENSE_MISMATCH'
  | 'BACKUP_SCHEMA_INCOMPATIBLE'
  | 'BACKUP_CORRUPTED'
  | 'OFFLINE_PIN_INVALID'
  | 'OFFLINE_PIN_REPLAYED'
  | 'OFFLINE_PIN_WRONG_TERMINAL'
  | 'CLOCK_MANIPULATION_DETECTED'
  | 'UNAUTHORIZED_DIAGNOSTIC_ACCESS';

export class DatabaseSecurityViolationError extends Error {
  public readonly violationType: SecurityViolationType;
  public readonly severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  public readonly details: Record<string, unknown>;

  constructor(
    violationType: SecurityViolationType,
    message: string,
    details: Record<string, unknown> = {},
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' = 'CRITICAL'
  ) {
    super(message);
    this.name = 'DatabaseSecurityViolationError';
    this.violationType = violationType;
    this.severity = severity;
    this.details = details;
  }
}

export interface EncryptedVaultHeader {
  format: 'BMTENC01';
  version: 1;
  vaultType: 'LIVE_DB' | 'INTERNAL_SNAPSHOT' | 'PASSWORD_EXPORT';
  kdf: 'DEK_DIRECT' | 'SCRYPT_PASSWORD_V1';
  licenseId: string;
  businessId: string;
  businessName?: string;
  dbIdentityId: string;
  schemaVersion: number;
  appVersion: string;
  terminalId?: string;
  reason?: string;
  sequence: number;
  payloadSha256: string;
  payloadSizeBytes: number;
  createdAt: string;
  updatedAt: string;
  scryptParams?: {
    N: number;
    r: number;
    p: number;
    saltHex: string;
    keyCheckHash: string;
  };
}

export interface DatabaseSecurityOptions {
  /**
   * 32-byte AES-256 key derived from DPAPI-sealed keyring + HKDF.
   * When omitted (e.g. standalone unit tests), a deterministic machine-bound HKDF key is used.
   */
  encryptionKey?: Buffer;
  licenseId?: string;
  businessId?: string;
  businessName?: string;
  dbIdentityId?: string;
  terminalId?: string;
  appVersion?: string;
  /**
   * When true, opening a raw unencrypted SQLite file at dbPath is rejected as an unauthorized
   * external file substitution rather than auto-migrating.
   */
  rejectUnencryptedExisting?: boolean;
  /**
   * Hook invoked whenever a security violation or crash-recovery event is detected.
   */
  onSecurityEvent?: (event: {
    violationType: SecurityViolationType | 'INTERRUPTED_RESTORE_RECOVERED';
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    message: string;
    details: Record<string, unknown>;
  }) => void;
}

/**
 * Derives a machine-bound 32-byte fallback AES-256 key via HKDF-SHA256 when no explicit
 * DPAPI-wrapped key is injected (such as headless repository tests). Never persisted on disk.
 */
export function deriveMachineBoundVaultKey(scopeContext: string = 'default'): Buffer {
  let username = 'pos_user';
  try {
    username = os.userInfo().username;
  } catch {
    // Fallback in restricted sandboxes
  }
  const cpuModel = os.cpus()?.[0]?.model || 'generic_cpu';
  const ikm = `${os.hostname()}|${os.platform()}|${os.arch()}|${cpuModel}|${username}`;
  const salt = crypto.createHash('sha256').update(`BMT_MACHINE_SALT_V1:${scopeContext}`).digest();
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(ikm, 'utf-8'), salt, Buffer.from('BMT_SQLITE_VAULT_DEK_V1', 'utf-8'), 32));
}

/**
 * Derives a separate 32-byte HMAC key from the vault DEK for internal row-chain & financial seals.
 */
export function deriveIntegrityHmacKey(vaultKey: Buffer): Buffer {
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      vaultKey,
      Buffer.from('BMT_INTEGRITY_SEAL_SALT_V1', 'utf-8'),
      Buffer.from('BMT_ROW_CHAIN_HMAC_V1', 'utf-8'),
      32
    )
  );
}

export function isEncryptedVaultBuffer(buf: Buffer): boolean {
  if (buf.length < 40) return false;
  return buf.subarray(0, 8).equals(BMT_VAULT_MAGIC_BUF);
}

export function isPlaintextSqliteBuffer(buf: Buffer | Uint8Array): boolean {
  if (!buf || buf.byteLength < 16) return false;
  const view = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, 16);
  return view.toString('utf-8', 0, 15) === SQLITE_PLAINTEXT_MAGIC;
}

/**
 * Normalizes a serialized SQLite database buffer before calling `DatabaseSync.prototype.deserialize()` on `:memory:`.
 * Legacy on-disk SQLite files opened with `PRAGMA journal_mode = WAL` retain `write_version = 2` and `read_version = 2`
 * at header offsets 18 and 19 (SQLite File Format Spec §1.3.2). Deserializing a `0x02/0x02` buffer into `:memory:`
 * causes SQLite to attempt opening a disk `-shm`/`-wal` file and fail with `SQLITE_CANTOPEN (14): unable to open database file`.
 * Setting offsets 18 and 19 to `0x01` cleanly transitions the checkpointed image to standard in-memory journal format.
 */
export function normalizeSqliteBufferForMemoryDeserialize(sqliteBytes: Buffer | Uint8Array): Buffer {
  const buf = Buffer.from(sqliteBytes);
  if (buf.length >= 100 && isPlaintextSqliteBuffer(buf) && (buf[18] === 2 || buf[19] === 2)) {
    buf[18] = 1;
    buf[19] = 1;
  }
  return buf;
}

/**
 * Reads the unencrypted header metadata from a BMTENC01 container without trusting it yet.
 * Callers MUST pass the buffer through decryptVaultContainer() before trusting header fields
 * for security decisions, as decryptVaultContainer() verifies the AES-256-GCM AAD tag over the header.
 */
export function inspectVaultContainerHeader(fileBufferOrPath: Buffer | string): EncryptedVaultHeader | null {
  try {
    let buf: Buffer;
    if (typeof fileBufferOrPath === 'string') {
      if (!fs.existsSync(fileBufferOrPath)) return null;
      const fd = fs.openSync(fileBufferOrPath, 'r');
      try {
        const prefix = Buffer.alloc(12);
        const bytesRead = fs.readSync(fd, prefix, 0, 12, 0);
        if (bytesRead < 12 || !prefix.subarray(0, 8).equals(BMT_VAULT_MAGIC_BUF)) return null;
        const headerLen = prefix.readUInt32BE(8);
        if (headerLen <= 0 || headerLen > 256 * 1024) return null;
        const headerBuf = Buffer.alloc(headerLen);
        const hRead = fs.readSync(fd, headerBuf, 0, headerLen, 12);
        if (hRead !== headerLen) return null;
        return JSON.parse(headerBuf.toString('utf-8')) as EncryptedVaultHeader;
      } finally {
        fs.closeSync(fd);
      }
    } else {
      buf = fileBufferOrPath;
      if (!isEncryptedVaultBuffer(buf)) return null;
      const headerLen = buf.readUInt32BE(8);
      if (headerLen <= 0 || headerLen > 256 * 1024 || buf.length < 12 + headerLen + 28) return null;
      const headerJson = buf.subarray(12, 12 + headerLen).toString('utf-8');
      return JSON.parse(headerJson) as EncryptedVaultHeader;
    }
  } catch {
    return null;
  }
}

export function encryptVaultContainer(
  sqliteBytes: Uint8Array,
  key: Buffer,
  headerInput: Omit<EncryptedVaultHeader, 'format' | 'version' | 'payloadSha256' | 'payloadSizeBytes'>
): Buffer {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM vault encryption key must be exactly 32 bytes.');
  }
  const payloadBuf = Buffer.from(sqliteBytes.buffer, sqliteBytes.byteOffset, sqliteBytes.byteLength);
  const payloadSha256 = crypto.createHash('sha256').update(payloadBuf).digest('hex');

  const fullHeader: EncryptedVaultHeader = {
    format: 'BMTENC01',
    version: 1,
    ...headerInput,
    payloadSha256,
    payloadSizeBytes: payloadBuf.length
  };

  const headerBuf = Buffer.from(JSON.stringify(fullHeader), 'utf-8');
  const headerLenBuf = Buffer.alloc(4);
  headerLenBuf.writeUInt32BE(headerBuf.length, 0);

  const aad = Buffer.concat([BMT_VAULT_MAGIC_BUF, headerLenBuf, headerBuf]);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);

  const ciphertext = Buffer.concat([cipher.update(payloadBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return Buffer.concat([aad, iv, authTag, ciphertext]);
}

export function decryptVaultContainer(
  fileBuffer: Buffer,
  key: Buffer,
  expectations?: {
    expectedLicenseId?: string;
    expectedBusinessId?: string;
    expectedVaultTypes?: EncryptedVaultHeader['vaultType'][];
    tamperViolationType?: SecurityViolationType;
    licenseMismatchViolationType?: SecurityViolationType;
  }
): { header: EncryptedVaultHeader; sqliteBytes: Buffer } {
  const tamperCode = expectations?.tamperViolationType || 'DB_TAMPER_DETECTED';
  const mismatchCode = expectations?.licenseMismatchViolationType || 'DB_LICENSE_MISMATCH';

  if (!isEncryptedVaultBuffer(fileBuffer)) {
    throw new DatabaseSecurityViolationError(
      tamperCode,
      'Container header is invalid or missing BMTENC01 magic signature.',
      { bufferLength: fileBuffer.length }
    );
  }

  const headerLen = fileBuffer.readUInt32BE(8);
  if (headerLen <= 0 || headerLen > 256 * 1024 || fileBuffer.length < 12 + headerLen + 28) {
    throw new DatabaseSecurityViolationError(
      tamperCode,
      'Encrypted database container header length is corrupted or truncated.',
      { headerLen, bufferLength: fileBuffer.length }
    );
  }

  const aadEnd = 12 + headerLen;
  const aad = fileBuffer.subarray(0, aadEnd);
  let header: EncryptedVaultHeader;
  try {
    header = JSON.parse(fileBuffer.subarray(12, aadEnd).toString('utf-8')) as EncryptedVaultHeader;
  } catch {
    throw new DatabaseSecurityViolationError(tamperCode, 'Encrypted container metadata JSON is malformed.');
  }

  const iv = fileBuffer.subarray(aadEnd, aadEnd + 12);
  const authTag = fileBuffer.subarray(aadEnd + 12, aadEnd + 28);
  const ciphertext = fileBuffer.subarray(aadEnd + 28);

  let decrypted: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new DatabaseSecurityViolationError(
      tamperCode,
      'Cryptographic integrity check failed (AES-256-GCM authentication tag mismatch). File has been modified, corrupted, or belongs to a different encryption key.',
      {
        headerLicenseId: header.licenseId,
        headerBusinessId: header.businessId,
        headerDbIdentityId: header.dbIdentityId,
        vaultType: header.vaultType
      }
    );
  }

  const actualSha = crypto.createHash('sha256').update(decrypted).digest('hex');
  if (actualSha !== header.payloadSha256) {
    throw new DatabaseSecurityViolationError(
      tamperCode,
      'Decrypted database payload SHA-256 digest does not match authenticated header.',
      { expectedSha: header.payloadSha256, actualSha }
    );
  }

  if (!isPlaintextSqliteBuffer(decrypted)) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_CORRUPTED',
      'Decrypted payload is not a valid SQLite 3 database image.'
    );
  }

  if (
    expectations?.expectedVaultTypes &&
    expectations.expectedVaultTypes.length > 0 &&
    !expectations.expectedVaultTypes.includes(header.vaultType)
  ) {
    throw new DatabaseSecurityViolationError(
      tamperCode,
      `Unexpected vault container type "${header.vaultType}".`,
      { vaultType: header.vaultType, expected: expectations.expectedVaultTypes }
    );
  }

  if (
    expectations?.expectedLicenseId &&
    header.licenseId &&
    header.licenseId !== expectations.expectedLicenseId
  ) {
    throw new DatabaseSecurityViolationError(
      mismatchCode,
      `Database ownership mismatch: archive belongs to license "${header.licenseId}" and cannot be opened under license "${expectations.expectedLicenseId}".`,
      {
        archiveLicenseId: header.licenseId,
        activeLicenseId: expectations.expectedLicenseId,
        archiveBusinessId: header.businessId
      }
    );
  }

  if (
    expectations?.expectedBusinessId &&
    header.businessId &&
    header.businessId !== expectations.expectedBusinessId
  ) {
    throw new DatabaseSecurityViolationError(
      mismatchCode,
      `Business isolation mismatch: archive belongs to business "${header.businessId}" and cannot be opened under business "${expectations.expectedBusinessId}".`,
      {
        archiveBusinessId: header.businessId,
        activeBusinessId: expectations.expectedBusinessId,
        archiveLicenseId: header.licenseId
      }
    );
  }

  return { header, sqliteBytes: decrypted };
}

function derivePasswordKeys(
  password: string,
  salt: Buffer,
  params: { N: number; r: number; p: number } = { N: 16384, r: 8, p: 1 }
): { encKey: Buffer; keyCheckHash: string } {
  const normalized = password.normalize('NFKC');
  const dk = crypto.scryptSync(normalized, salt, 64, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 64 * 1024 * 1024
  });
  const encKey = Buffer.from(dk.subarray(0, 32));
  const verifierPart = dk.subarray(32, 64);
  const keyCheckHash = crypto
    .createHash('sha256')
    .update('BMT_PW_VERIFIER_V1:')
    .update(verifierPart)
    .digest('hex');
  return { encKey, keyCheckHash };
}

/**
 * Exports a serialized SQLite database into a password-encrypted, AEAD-authenticated .bmtbak archive.
 */
export function exportPasswordEncryptedDatabase(params: {
  sqliteBytes: Uint8Array;
  password: string;
  licenseId: string;
  businessId: string;
  businessName?: string;
  dbIdentityId: string;
  schemaVersion?: number;
  appVersion: string;
  terminalId?: string;
}): { archiveBuffer: Buffer; header: EncryptedVaultHeader } {
  if (!params.password || params.password.trim().length < 8) {
    throw new Error('Export password must be at least 8 characters long.');
  }
  if (!params.licenseId) {
    throw new Error('Cannot export database without an active authenticated license identity.');
  }

  const salt = crypto.randomBytes(32);
  const scryptCfg = { N: 16384, r: 8, p: 1 };
  const { encKey, keyCheckHash } = derivePasswordKeys(params.password, salt, scryptCfg);
  const now = new Date().toISOString();

  const archiveBuffer = encryptVaultContainer(params.sqliteBytes, encKey, {
    vaultType: 'PASSWORD_EXPORT',
    kdf: 'SCRYPT_PASSWORD_V1',
    licenseId: params.licenseId,
    businessId: params.businessId || '',
    businessName: params.businessName,
    dbIdentityId: params.dbIdentityId,
    schemaVersion: params.schemaVersion ?? CURRENT_DB_SCHEMA_VERSION,
    appVersion: params.appVersion,
    terminalId: params.terminalId,
    reason: 'password-export',
    sequence: 1,
    createdAt: now,
    updatedAt: now,
    scryptParams: {
      ...scryptCfg,
      saltHex: salt.toString('hex'),
      keyCheckHash
    }
  });

  const header = inspectVaultContainerHeader(archiveBuffer)!;
  return { archiveBuffer, header };
}

/**
 * Validates, decrypts, and verifies schema & ownership of a password-encrypted .bmtbak archive
 * inside an isolated temporary in-memory SQLite instance BEFORE touching the active database.
 */
export function verifyAndDecryptPasswordExport(params: {
  archiveBuffer: Buffer;
  password: string;
  expectedLicenseId: string;
  expectedBusinessId?: string;
  maxSupportedSchemaVersion?: number;
}): { header: EncryptedVaultHeader; sqliteBytes: Buffer } {
  const { archiveBuffer, password, expectedLicenseId, expectedBusinessId } = params;
  const maxSchema = params.maxSupportedSchemaVersion ?? CURRENT_DB_SCHEMA_VERSION;

  if (!archiveBuffer || archiveBuffer.length < 64) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_CORRUPTED',
      'Selected backup file is empty or truncated.',
      { byteLength: archiveBuffer?.length || 0 }
    );
  }

  if (isPlaintextSqliteBuffer(archiveBuffer)) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_TAMPERED',
      'Unencrypted raw SQLite files are rejected. Only authenticated password-encrypted .bmtbak archives may be imported.',
      { reason: 'PLAINTEXT_SQLITE_REJECTED' }
    );
  }

  const prelimHeader = inspectVaultContainerHeader(archiveBuffer);
  if (!prelimHeader) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_CORRUPTED',
      'Selected file is not a valid Billmate encrypted database archive (.bmtbak).'
    );
  }

  if (prelimHeader.vaultType !== 'PASSWORD_EXPORT' || prelimHeader.kdf !== 'SCRYPT_PASSWORD_V1' || !prelimHeader.scryptParams) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_TAMPERED',
      'Archive key-derivation metadata is invalid or not an exported password archive.',
      { vaultType: prelimHeader.vaultType, kdf: prelimHeader.kdf }
    );
  }

  if (!password || password.length === 0) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_WRONG_PASSWORD',
      'Export password is required to decrypt this backup.',
      { archiveLicenseId: prelimHeader.licenseId },
      'MEDIUM'
    );
  }

  let salt: Buffer;
  try {
    salt = Buffer.from(prelimHeader.scryptParams.saltHex, 'hex');
    if (salt.length < 16) throw new Error('Invalid salt');
  } catch {
    throw new DatabaseSecurityViolationError('BACKUP_TAMPERED', 'Archive cryptographic salt is corrupted.');
  }

  const { encKey, keyCheckHash } = derivePasswordKeys(password, salt, {
    N: prelimHeader.scryptParams.N || 16384,
    r: prelimHeader.scryptParams.r || 8,
    p: prelimHeader.scryptParams.p || 1
  });

  // Check password verifier first so legitimate typos report BACKUP_WRONG_PASSWORD while tampered ciphertext/headers report BACKUP_TAMPERED
  const expectedCheckBuf = Buffer.from(prelimHeader.scryptParams.keyCheckHash || '', 'hex');
  const actualCheckBuf = Buffer.from(keyCheckHash, 'hex');
  if (
    expectedCheckBuf.length !== actualCheckBuf.length ||
    !crypto.timingSafeEqual(expectedCheckBuf, actualCheckBuf)
  ) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_WRONG_PASSWORD',
      'Incorrect backup password. Decryption denied.',
      {
        archiveLicenseId: prelimHeader.licenseId,
        archiveBusinessId: prelimHeader.businessId,
        archiveCreatedAt: prelimHeader.createdAt
      },
      'HIGH'
    );
  }

  // Decrypt and verify full AES-256-GCM AAD tag over header + ciphertext AND verify license/business ownership
  const { header, sqliteBytes } = decryptVaultContainer(archiveBuffer, encKey, {
    expectedLicenseId,
    expectedBusinessId,
    expectedVaultTypes: ['PASSWORD_EXPORT'],
    tamperViolationType: 'BACKUP_TAMPERED',
    licenseMismatchViolationType: 'BACKUP_LICENSE_MISMATCH'
  });

  if (header.schemaVersion > maxSchema) {
    throw new DatabaseSecurityViolationError(
      'BACKUP_SCHEMA_INCOMPATIBLE',
      `Backup was created by a newer database schema (v${header.schemaVersion}) than supported by this application (v${maxSchema}). Update Billmate POS first.`,
      { archiveSchemaVersion: header.schemaVersion, supportedSchemaVersion: maxSchema },
      'MEDIUM'
    );
  }

  // Deep SQLite structural, integrity & inner-table ownership verification inside isolated :memory: sandbox
  const normalizedBytes = normalizeSqliteBufferForMemoryDeserialize(sqliteBytes);
  const sandboxDb = new DatabaseSync(':memory:');
  try {
    sandboxDb.deserialize(normalizedBytes);
    const qc = sandboxDb.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
    if (!qc || qc.quick_check !== 'ok') {
      throw new DatabaseSecurityViolationError(
        'BACKUP_CORRUPTED',
        `SQLite internal B-tree integrity check failed: ${qc?.quick_check || 'unknown corruption'}.`
      );
    }

    const migTableRow = sandboxDb
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('schema_migrations', '_migrations') LIMIT 1`)
      .get() as { name?: string } | undefined;
    const hasStores = sandboxDb
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='stores'`)
      .get() as any;
    if (!migTableRow?.name || !hasStores) {
      throw new DatabaseSecurityViolationError(
        'BACKUP_SCHEMA_INCOMPATIBLE',
        'Database image is missing required Billmate POS core tables (schema_migrations / stores).'
      );
    }

    const maxMigRow = sandboxDb.prepare(`SELECT MAX(version) as maxVer FROM ${migTableRow.name}`).get() as any;
    if (Number(maxMigRow?.maxVer || 0) > maxSchema) {
      throw new DatabaseSecurityViolationError(
        'BACKUP_SCHEMA_INCOMPATIBLE',
        `Internal SQLite migration version (${maxMigRow?.maxVer}) exceeds application schema version (${maxSchema}).`
      );
    }

    if (expectedLicenseId) {
      const hasVaultIdentity = sandboxDb
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='vault_identity'`)
        .get() as any;
      if (hasVaultIdentity) {
        const vi = sandboxDb.prepare('SELECT license_id, business_id FROM vault_identity WHERE id = 1').get() as any;
        if (vi?.license_id && vi.license_id !== expectedLicenseId) {
          throw new DatabaseSecurityViolationError(
            'BACKUP_LICENSE_MISMATCH',
            `Internal vault identity belongs to license "${vi.license_id}" rather than "${expectedLicenseId}".`,
            { innerLicenseId: vi.license_id, expectedLicenseId }
          );
        }
        if (expectedBusinessId && vi?.business_id && vi.business_id !== expectedBusinessId) {
          throw new DatabaseSecurityViolationError(
            'BACKUP_LICENSE_MISMATCH',
            `Internal vault identity belongs to business "${vi.business_id}" rather than "${expectedBusinessId}".`,
            { innerBusinessId: vi.business_id, expectedBusinessId }
          );
        }
      } else {
        const matchingStores = sandboxDb
          .prepare('SELECT COUNT(*) as cnt FROM stores WHERE license_id = ?')
          .get(expectedLicenseId) as any;
        const foreignStores = sandboxDb
          .prepare(`SELECT license_id FROM stores WHERE license_id != '' AND license_id != ? LIMIT 1`)
          .get(expectedLicenseId) as any;
        if (Number(matchingStores?.cnt || 0) === 0 && foreignStores?.license_id) {
          throw new DatabaseSecurityViolationError(
            'BACKUP_LICENSE_MISMATCH',
            `Internal store records belong to unauthorized license "${foreignStores.license_id}".`,
            { innerLicenseId: foreignStores.license_id, expectedLicenseId }
          );
        }
      }
    }
  } finally {
    try {
      sandboxDb.close();
    } catch {
      // Ignore sandbox close errors
    }
  }

  return { header, sqliteBytes: normalizedBytes };
}

/**
 * Atomically writes a buffer to targetPath using a sibling temp file + rename.
 */
export function writeFileAtomicSync(targetPath: string, data: Buffer): void {
  const dir = path.dirname(targetPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}`;
  fs.writeFileSync(tmpPath, data);
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

/**
 * Overwrites and removes legacy plaintext SQLite / WAL / SHM files so plaintext records cannot linger.
 */
export function shredAndRemoveFileSync(filePath: string): void {
  try {
    if (!fs.existsSync(filePath)) return;
    const stat = fs.statSync(filePath);
    if (stat.isFile() && stat.size > 0 && stat.size <= 64 * 1024 * 1024) {
      const zeros = Buffer.alloc(Math.min(stat.size, 65536), 0);
      const fd = fs.openSync(filePath, 'r+');
      try {
        let offset = 0;
        while (offset < stat.size) {
          const toWrite = Math.min(zeros.length, stat.size - offset);
          fs.writeSync(fd, zeros, 0, toWrite, offset);
          offset += toWrite;
        }
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
    }
    fs.unlinkSync(filePath);
  } catch {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Best-effort cleanup
    }
  }
}

/**
 * Applies restrictive NTFS ACLs on Windows vault directories (SYSTEM, Administrators, and current Windows user only).
 */
export function hardenWindowsDirectoryAcl(dirPath: string): boolean {
  if (process.platform !== 'win32') return false;
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    const username = os.userInfo().username;
    if (!username) return false;
    execFileSync(
      'icacls.exe',
      [
        dirPath,
        '/inheritance:r',
        '/grant:r',
        '*S-1-5-18:(OI)(CI)F',
        '*S-1-5-32-544:(OI)(CI)F',
        `${username}:(OI)(CI)F`
      ],
      { stdio: 'ignore', timeout: 3000, windowsHide: true }
    );
    return true;
  } catch {
    return false;
  }
}
