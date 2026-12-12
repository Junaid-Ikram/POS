import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface RelaySyncEnvelope {
  id: string;
  originTerminalId: string;
  originStoreId: string;
  entityType: string;
  entityId: string;
  changeType: string;
  payload: any;
  lamportTimestamp: number;
  nonce?: string;
  createdAt: string;
  seq?: number;
}

export interface RelayPushResult {
  success: boolean;
  acceptedCount: number;
  duplicateCount: number;
  processedIds: string[];
  latestSeq: number;
}

export interface RelayPullResult {
  success: boolean;
  envelopes: RelaySyncEnvelope[];
  latestSeq: number;
  hasStoreConfigured: boolean;
}

/**
 * Central License-Isolated Sync Relay Store.
 * Runs on the 24/7 License Authority Server (or local authority server during testing)
 * so terminals under the same license synchronize across ANY network (LAN, Wi-Fi, or Internet).
 */
export class CentralSyncRelay {
  private db: DatabaseSync;

  constructor(storagePath?: string) {
    let dbFile = ':memory:';
    if (storagePath === ':memory:') {
      dbFile = ':memory:';
    } else {
      const baseDir = storagePath || path.join(process.cwd(), '.billmate-authority-data');
      if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
      }
      dbFile = path.join(baseDir, 'sync-relay.db');
    }

    this.db = new DatabaseSync(dbFile);
    this.initializeSchema();
  }

  private initializeSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS tenant_sync_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        license_id TEXT NOT NULL,
        store_id TEXT NOT NULL,
        origin_terminal_id TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        change_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        lamport_timestamp INTEGER NOT NULL DEFAULT 0,
        nonce TEXT,
        created_at TEXT NOT NULL,
        received_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tenant_sync_license_seq
        ON tenant_sync_log(license_id, seq ASC);

      CREATE INDEX IF NOT EXISTS idx_tenant_sync_license_entity
        ON tenant_sync_log(license_id, entity_type);
    `);
  }

  public pushEnvelopes(
    licenseId: string,
    defaultStoreId: string,
    originTerminalId: string,
    envelopes: RelaySyncEnvelope[]
  ): RelayPushResult {
    let acceptedCount = 0;
    let duplicateCount = 0;
    const processedIds: string[] = [];
    const now = new Date().toISOString();

    const checkStmt = this.db.prepare('SELECT seq FROM tenant_sync_log WHERE id = ?');
    const insertStmt = this.db.prepare(`
      INSERT INTO tenant_sync_log (
        id, license_id, store_id, origin_terminal_id, entity_type, entity_id,
        change_type, payload_json, lamport_timestamp, nonce, created_at, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      for (const env of envelopes) {
        if (!env || !env.id || !env.entityType) continue;

        const existing = checkStmt.get(env.id) as any;
        if (existing) {
          duplicateCount++;
          processedIds.push(env.id);
          continue;
        }

        const payloadStr = typeof env.payload === 'string'
          ? env.payload
          : JSON.stringify(env.payload ?? {});

        insertStmt.run(
          env.id,
          licenseId,
          env.originStoreId || defaultStoreId,
          env.originTerminalId || originTerminalId,
          env.entityType,
          env.entityId || env.id,
          env.changeType || 'UPSERT',
          payloadStr,
          env.lamportTimestamp || 0,
          env.nonce || null,
          env.createdAt || now,
          now
        );

        acceptedCount++;
        processedIds.push(env.id);
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      try { this.db.exec('ROLLBACK;'); } catch { /* ignore */ }
      throw err;
    }

    const latestSeq = this.getLatestSeq(licenseId);
    return {
      success: true,
      acceptedCount,
      duplicateCount,
      processedIds,
      latestSeq
    };
  }

  public pullEnvelopes(
    licenseId: string,
    sinceSeq: number = 0,
    limit: number = 500
  ): RelayPullResult {
    const safeLimit = Math.min(Math.max(1, limit || 500), 2000);
    const rows = this.db.prepare(`
      SELECT * FROM tenant_sync_log
      WHERE license_id = ? AND seq > ?
      ORDER BY seq ASC
      LIMIT ?
    `).all(licenseId, sinceSeq, safeLimit) as any[];

    const envelopes: RelaySyncEnvelope[] = rows.map((r) => {
      let parsedPayload: any;
      try {
        parsedPayload = JSON.parse(r.payload_json);
      } catch {
        parsedPayload = r.payload_json;
      }

      return {
        seq: r.seq,
        id: r.id,
        originTerminalId: r.origin_terminal_id,
        originStoreId: r.store_id,
        entityType: r.entity_type,
        entityId: r.entity_id,
        changeType: r.change_type,
        payload: parsedPayload,
        lamportTimestamp: r.lamport_timestamp,
        nonce: r.nonce || '',
        createdAt: r.created_at
      };
    });

    const latestSeq = rows.length > 0
      ? rows[rows.length - 1].seq
      : this.getLatestSeq(licenseId);

    const hasStoreConfigured = this.hasOnboardedStore(licenseId);

    return {
      success: true,
      envelopes,
      latestSeq,
      hasStoreConfigured
    };
  }

  public getLatestSeq(licenseId: string): number {
    const row = this.db.prepare(`
      SELECT COALESCE(MAX(seq), 0) as maxSeq
      FROM tenant_sync_log
      WHERE license_id = ?
    `).get(licenseId) as any;
    return row?.maxSeq || 0;
  }

  public hasOnboardedStore(licenseId: string): boolean {
    const storeRow = this.db.prepare(`
      SELECT 1 FROM tenant_sync_log
      WHERE license_id = ? AND entity_type = 'STORE'
      LIMIT 1
    `).get(licenseId);
    const userRow = this.db.prepare(`
      SELECT 1 FROM tenant_sync_log
      WHERE license_id = ? AND entity_type = 'USER'
      LIMIT 1
    `).get(licenseId);
    return Boolean(storeRow && userRow);
  }

  public getRelayStats(): {
    totalEnvelopes: number;
    totalLicensesSynced: number;
    tenants: Array<{ licenseId: string; envelopeCount: number; latestSeq: number; lastReceivedAt: string; hasStoreConfigured: boolean }>;
  } {
    const totals = this.db.prepare(`
      SELECT COUNT(*) as totalEnvelopes, COUNT(DISTINCT license_id) as totalLicensesSynced
      FROM tenant_sync_log
    `).get() as any;

    const tenantRows = this.db.prepare(`
      SELECT
        license_id as licenseId,
        COUNT(*) as envelopeCount,
        MAX(seq) as latestSeq,
        MAX(received_at) as lastReceivedAt
      FROM tenant_sync_log
      GROUP BY license_id
      ORDER BY latestSeq DESC
      LIMIT 50
    `).all() as any[];

    return {
      totalEnvelopes: totals?.totalEnvelopes || 0,
      totalLicensesSynced: totals?.totalLicensesSynced || 0,
      tenants: tenantRows.map((t) => ({
        licenseId: t.licenseId,
        envelopeCount: t.envelopeCount,
        latestSeq: t.latestSeq,
        lastReceivedAt: t.lastReceivedAt,
        hasStoreConfigured: this.hasOnboardedStore(t.licenseId)
      }))
    };
  }

  public clearLicenseData(licenseId: string): void {
    if (!licenseId) return;
    this.db.prepare(`DELETE FROM tenant_sync_log WHERE license_id = ?`).run(licenseId);
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // Ignore if already closed
    }
  }
}
