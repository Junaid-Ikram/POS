import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { verifySignature, type TrustedPublicKey } from '../../../../packages/licensing-client/src/index.ts';
import type { DatabaseManager } from '../../../../packages/database/src/connection.ts';
import { normalizeSqliteBufferForMemoryDeserialize } from '../../../../packages/database/src/encrypted-storage.ts';
import type { PosSecureVaultManager } from '../storage/secure-vault.ts';

export type DiagnosticIssueCategory =
  | 'MISSING_BILL'
  | 'INVENTORY_DISCREPANCY'
  | 'PAYMENT_MISMATCH'
  | 'SYNC_CONFLICT'
  | 'DATABASE_BACKUP'
  | 'LICENSING_LEASE'
  | 'HARDWARE_PRINTER'
  | 'RUNTIME_ERROR'
  | 'OTHER';

export interface DiagnosticConsentConfig {
  includeBasicErrorInfo: boolean;
  includeDetailedLogs: boolean;
  includeDbStateSnapshot: boolean;
  includeScreenshot: boolean;
  consentAccepted: boolean;
}

export interface SubmitCustomerIssueDTO {
  source?: 'MANUAL' | 'AUTO_RUNTIME';
  category: DiagnosticIssueCategory;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  affectedModule?: string;
  relatedInvoiceId?: string;
  relatedTransactionId?: string;
  title: string;
  description: string;
  errorMessage?: string;
  errorStack?: string;
  screenshotDataUrl?: string;
  captureLiveWindowScreenshot?: boolean;
  consent?: Partial<DiagnosticConsentConfig>;
}

const ALLOWED_REMOTE_DIAGNOSTIC_TABLES = new Set<string>([
  'stores',
  'store_settings',
  'sales',
  'sale_items',
  'sale_payments',
  'products',
  'product_variants',
  'inventory_levels',
  'inventory_movements',
  'inventory_conflicts',
  'inventory_conflict_audit',
  'sync_outbox',
  'sync_inbox',
  'transaction_execution_traces',
  'backup_audit_history',
  'integrity_audit_chain',
  'vault_identity'
]);

const SENSITIVE_KEY_PATTERN = /(password|pin_hash|salt|secret|token|private_key|cnic|encryption_key|wrapped_seed)/i;

export function redactSensitiveDiagnosticData(input: any, depth: number = 0): any {
  if (depth > 8 || input === null || input === undefined) return input;
  if (typeof input === 'string') {
    // Redact Bearer tokens or base64 secrets in log strings
    return input
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/(sync_token|pin_hash|password)[=:"'\s]+[^\s"',}]+/gi, '$1=[REDACTED]');
  }
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveDiagnosticData(item, depth + 1));
  }
  if (typeof input === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveDiagnosticData(v, depth + 1);
      }
    }
    return out;
  }
  return input;
}

export function applyAuthoritativeRepairWithPostPullMerge(params: {
  getDbManager: () => DatabaseManager;
  repairId: string;
  sqliteBytes: Uint8Array;
  preserveRecentTransactions: boolean;
  sourceGrantPulledAt: string | null;
  reason: string;
  issuedBy: string;
  createSafetySnapshot?: (reasonTag: string) => { id?: string; filePath?: string } | null;
  performAtomicSwap: (sqliteBytes: Uint8Array, meta: { reason: string; sourceName: string }) => void;
}): { safetySnapshotId?: string; mergedNewSalesCount: number } {
  const beforeDb = params.getDbManager().getRawDb();

  let safetySnapshotId: string | undefined;
  if (params.createSafetySnapshot) {
    const snap = params.createSafetySnapshot(`pre-authority-repair-${params.repairId}`);
    if (snap?.id) safetySnapshotId = snap.id;
  }

  // Capture any live sales rung up AFTER the Super Admin pulled the database snapshot
  const capturedPostPullSales: Array<{
    sale: Record<string, any>;
    cashSession: Record<string, any> | null;
    items: Record<string, any>[];
    payments: Record<string, any>[];
    movements: Record<string, any>[];
  }> = [];

  if (params.preserveRecentTransactions && params.sourceGrantPulledAt) {
    try {
      const recentSales = beforeDb
        .prepare('SELECT * FROM sales WHERE created_at > ? ORDER BY created_at ASC')
        .all(params.sourceGrantPulledAt) as Record<string, any>[];

      for (const s of recentSales) {
        const cashSession = s.session_id
          ? ((beforeDb.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(s.session_id) as Record<string, any>) || null)
          : null;
        const items = beforeDb.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(s.id) as Record<string, any>[];
        const payments = beforeDb.prepare('SELECT * FROM sale_payments WHERE sale_id = ?').all(s.id) as Record<string, any>[];
        const movements = beforeDb
          .prepare('SELECT * FROM inventory_movements WHERE reference_id = ?')
          .all(s.id) as Record<string, any>[];
        capturedPostPullSales.push({ sale: s, cashSession, items, payments, movements });
      }
    } catch {
      // Non-fatal if schema differed prior to swap
    }
  }

  // Sanitize sync cursors & stale outbox/inbox in an isolated staging DB before swapping so
  // repaired columns edited in DB Browser for SQLite cleanly re-seed as the authoritative baseline
  // without replaying stale pre-repair outbox rows or getting skipped by old Lamport/updated_at timestamps.
  let preparedSqliteBytes: Uint8Array = params.sqliteBytes;
  const repairNowIso = new Date().toISOString();
  const stageDb = new DatabaseSync(':memory:');
  try {
    stageDb.deserialize(normalizeSqliteBufferForMemoryDeserialize(params.sqliteBytes));
    try { stageDb.exec('DELETE FROM sync_outbox;'); } catch { /* ignore */ }
    try { stageDb.exec('DELETE FROM sync_inbox;'); } catch { /* ignore */ }
    try {
      stageDb.exec(`
        DELETE FROM sync_node_state
        WHERE key LIKE 'central_push_rowid_%'
           OR key LIKE 'central_pull_seq_%'
           OR key LIKE 'peer_push_rowid_%'
           OR key LIKE 'peer_pull_seq_%'
           OR key LIKE 'peer_pull_inbox_seq_%';
      `);
    } catch { /* ignore */ }
    for (const tbl of ['stores', 'store_settings', 'products', 'product_variants', 'customers']) {
      try {
        stageDb.prepare(`UPDATE ${tbl} SET updated_at = ?`).run(repairNowIso);
      } catch { /* optional column/table */ }
    }
    preparedSqliteBytes = stageDb.serialize();
  } finally {
    stageDb.close();
  }

  // Perform crash-journaled atomic swap of the Super Admin's repaired SQLite database
  params.performAtomicSwap(preparedSqliteBytes, {
    reason: 'authority-remote-repair',
    sourceName: params.repairId
  });

  const afterMgr = params.getDbManager();
  let mergedNewSalesCount = 0;

  const insertRowDynamic = (db: any, tableName: string, row: Record<string, any>) => {
    const tableCols = (db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>).map((c) => c.name);
    const keys = Object.keys(row).filter((k) => tableCols.includes(k));
    if (keys.length === 0) return;
    const placeholders = keys.map(() => '?').join(', ');
    const sql = `INSERT OR IGNORE INTO ${tableName} (${keys.join(', ')}) VALUES (${placeholders})`;
    db.prepare(sql).run(...keys.map((k) => row[k]));
  };

  if (capturedPostPullSales.length > 0) {
    afterMgr.runTransaction((db) => {
      for (const bundle of capturedPostPullSales) {
        const alreadyExists = db.prepare('SELECT 1 FROM sales WHERE id = ?').get(bundle.sale.id);
        if (alreadyExists) continue;

        if (bundle.cashSession) {
          insertRowDynamic(db, 'cash_sessions', bundle.cashSession);
        }
        insertRowDynamic(db, 'sales', bundle.sale);
        for (const item of bundle.items) {
          insertRowDynamic(db, 'sale_items', item);
          const qty = Number(item.quantity || 0);
          if (qty > 0 && bundle.sale.store_id && item.product_id) {
            db.prepare(
              'UPDATE inventory_levels SET current_stock = current_stock - ?, updated_at = ? WHERE store_id = ? AND product_id = ? AND variant_id IS ?'
            ).run(qty, repairNowIso, bundle.sale.store_id, item.product_id, item.variant_id || null);

            if (item.variant_id) {
              const sumRow = db
                .prepare('SELECT COALESCE(SUM(current_stock), 0) as total FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NOT NULL')
                .get(bundle.sale.store_id, item.product_id) as { total?: number };
              db.prepare(
                'UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE store_id = ? AND product_id = ? AND variant_id IS NULL'
              ).run(Number(sumRow?.total || 0), repairNowIso, bundle.sale.store_id, item.product_id);
            }
          }
        }
        for (const pay of bundle.payments) {
          insertRowDynamic(db, 'sale_payments', pay);
        }
        for (const mov of bundle.movements) {
          insertRowDynamic(db, 'inventory_movements', mov);
        }

        // Also broadcast this merged post-pull live sale via sync_outbox so any sibling terminal
        // that was offline during the edit window converges to the exact same post-repair stock & sales!
        try {
          db.prepare(`
            INSERT OR IGNORE INTO sync_outbox (
              id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at
            ) VALUES (?, 'SALE', ?, 'CREATE', ?, 'PENDING', 0, NULL, ?, ?)
          `).run(
            `sync_postrepair_${params.repairId}_${bundle.sale.id}`,
            bundle.sale.id,
            JSON.stringify({
              ...bundle.sale,
              items: bundle.items,
              payments: bundle.payments,
              isHistoricalBackfill: false,
              deductStockOnReplay: true
            }),
            bundle.sale.created_at || repairNowIso,
            repairNowIso
          );
        } catch {
          // Non-fatal if minimal test schema lacks sync_outbox
        }

        mergedNewSalesCount++;
      }
    });
  }

  afterMgr.appendIntegrityAudit('AUTHORITY_REMOTE_DB_REPAIR_APPLIED', 'DATABASE_VAULT', params.repairId, {
    issuedBy: params.issuedBy,
    reason: params.reason,
    mergedNewSalesCount,
    safetySnapshotId: safetySnapshotId || null
  });

  return { safetySnapshotId, mergedNewSalesCount };
}

export function applyAuthoritativeCellPatch(params: {
  getDbManager: () => DatabaseManager;
  repairId: string;
  mutations: Array<{
    op: 'UPDATE' | 'DELETE';
    table: string;
    matchColumn?: string;
    matchValue?: string | number | null;
    changes?: Record<string, string | number | null>;
  }>;
  reason: string;
  issuedBy: string;
  createSafetySnapshot?: (reasonTag: string) => { id?: string; filePath?: string } | null;
  onAfterPatchApplied?: () => void;
}): { safetySnapshotId?: string; patchedRowCount: number } {
  const BLOCKED_TABLES = new Set(['integrity_audit_chain', 'schema_migrations']);
  const IDENT_RE = /^[a-zA-Z0-9_]+$/;
  const dbMgr = params.getDbManager();

  let safetySnapshotId: string | undefined;
  if (params.createSafetySnapshot) {
    const snap = params.createSafetySnapshot(`pre-authority-patch-${params.repairId}`);
    if (snap?.id) safetySnapshotId = snap.id;
  }

  let patchedRowCount = 0;
  const nowIso = new Date().toISOString();

  dbMgr.runTransaction((db) => {
    for (const mut of params.mutations || []) {
      if (!mut || !IDENT_RE.test(mut.table || '') || mut.table.startsWith('sqlite_') || BLOCKED_TABLES.has(mut.table)) {
        throw new Error(`Table "${mut?.table || ''}" is not permitted in remote cell patch.`);
      }
      const colInfo = db.prepare(`PRAGMA table_info(${mut.table})`).all() as Array<{ name: string; type?: string }>;
      if (colInfo.length === 0) continue;
      const validCols = new Map(colInfo.map((c) => [c.name, (c.type || '').toUpperCase()]));

      if (!mut.matchColumn || !IDENT_RE.test(mut.matchColumn) || !validCols.has(mut.matchColumn)) {
        throw new Error(`Invalid matchColumn "${mut.matchColumn || ''}" on table "${mut.table}".`);
      }

      const whereSql = mut.matchValue === null ? `${mut.matchColumn} IS NULL` : `${mut.matchColumn} = ?`;
      const whereArgs = mut.matchValue === null ? [] : [mut.matchValue!];

      if (mut.op === 'DELETE') {
        const delRes = db.prepare(`DELETE FROM ${mut.table} WHERE ${whereSql}`).run(...whereArgs);
        patchedRowCount += Number(delRes.changes || 0);
        continue;
      }

      const setClauses: string[] = [];
      const setValues: Array<string | number | null> = [];
      const rawChanges = mut.changes || {};

      for (const [col, rawVal] of Object.entries(rawChanges)) {
        if (col === '_bmt_rowid') continue;
        if (!IDENT_RE.test(col) || !validCols.has(col)) continue;
        if (rawVal === '[HASHED]' || rawVal === '[REDACTED]') continue;
        const colType = validCols.get(col) || '';
        let coerced: string | number | null = rawVal as any;
        if (rawVal !== null && typeof rawVal === 'string') {
          if (rawVal.trim().toUpperCase() === 'NULL') {
            coerced = null;
          } else if (/(INT|REAL|NUMERIC|FLOAT|DOUBLE)/.test(colType) && rawVal.trim() !== '' && !Number.isNaN(Number(rawVal))) {
            coerced = Number(rawVal);
          }
        }
        setClauses.push(`${col} = ?`);
        setValues.push(coerced);
      }

      if (setClauses.length === 0) continue;
      if (validCols.has('updated_at') && !Object.prototype.hasOwnProperty.call(rawChanges, 'updated_at')) {
        setClauses.push('updated_at = ?');
        setValues.push(nowIso);
      }

      const updRes = db
        .prepare(`UPDATE ${mut.table} SET ${setClauses.join(', ')} WHERE ${whereSql}`)
        .run(...setValues, ...whereArgs);
      patchedRowCount += Number(updRes.changes || 0);
    }

    // Clear seed_ outbox markers so re-backfill can broadcast updated catalog/settings cleanly
    try {
      db.exec(`DELETE FROM sync_outbox WHERE id LIKE 'seed_%';`);
      db.exec(`
        DELETE FROM sync_node_state
        WHERE key LIKE 'central_push_rowid_%'
           OR key LIKE 'peer_push_rowid_%';
      `);
    } catch { /* ignore */ }
  });

  dbMgr.appendIntegrityAudit('AUTHORITY_REMOTE_CELL_PATCH_APPLIED', 'DATABASE_VAULT', params.repairId, {
    issuedBy: params.issuedBy,
    reason: params.reason,
    patchedRowCount,
    safetySnapshotId: safetySnapshotId || null
  });

  params.onAfterPatchApplied?.();
  return { safetySnapshotId, patchedRowCount };
}

export class PosDiagnosticManager {
  private getDbManager: () => DatabaseManager | null;
  private getSecureVault: () => PosSecureVaultManager;
  private getContext: () => {
    licenseId: string;
    businessId: string;
    businessName: string;
    storeId: string;
    terminalId: string;
    appVersion: string;
    authorityUrl: string;
    syncToken: string | null;
    logFilePath: string;
    trustedKeys: Record<string, TrustedPublicKey>;
    getSyncSummary: () => any;
    captureWindowScreenshot?: () => Promise<string | null>;
    onIssuesUpdated?: () => void;
    onTrustSyncedPublicKeys?: (keys: Record<string, TrustedPublicKey>) => void;
    applyAuthoritativeDatabaseRepair?: (params: {
      repairId: string;
      sqliteBytes: Buffer;
      preserveRecentTransactions: boolean;
      sourceGrantPulledAt: string | null;
      reason: string;
      issuedBy: string;
    }) => { safetySnapshotId?: string; mergedNewSalesCount: number };
    applyAuthoritativeInlineCellPatch?: (params: {
      repairId: string;
      mutations: Array<{
        op: 'UPDATE' | 'DELETE';
        table: string;
        matchColumn?: string;
        matchValue?: string | number | null;
        changes?: Record<string, string | number | null>;
      }>;
      reason: string;
      issuedBy: string;
    }) => { safetySnapshotId?: string; patchedRowCount: number };
  };
  private recentBreadcrumbs: Array<{ ts: string; action: string; meta?: Record<string, unknown> }> = [];
  private appliedRepairIds: Set<string> = new Set();
  private isFlushing = false;

  constructor(params: {
    getDbManager: () => DatabaseManager | null;
    getSecureVault: () => PosSecureVaultManager;
    getContext: PosDiagnosticManager['getContext'];
  }) {
    this.getDbManager = params.getDbManager;
    this.getSecureVault = params.getSecureVault;
    this.getContext = params.getContext;
  }

  public recordBreadcrumb(action: string, meta?: Record<string, unknown>): void {
    this.recentBreadcrumbs.push({
      ts: new Date().toISOString(),
      action,
      meta: meta ? redactSensitiveDiagnosticData(meta) : undefined
    });
    if (this.recentBreadcrumbs.length > 60) {
      this.recentBreadcrumbs.splice(0, this.recentBreadcrumbs.length - 60);
    }
  }

  /**
   * Records fine-grained transaction execution lifecycle stages (INITIATED -> TX_STARTED -> TX_COMMITTED / TX_ROLLED_BACK -> OUTBOX_ENQUEUED)
   * so missing-bill or inventory-mismatch reports show exact execution evidence.
   */
  public recordTransactionTrace(params: {
    traceId: string;
    operationType: 'SALE_CHECKOUT' | 'REFUND' | 'INVENTORY_ADJUSTMENT' | 'BACKUP_RESTORE' | 'SYNC_BATCH';
    stage: 'INITIATED' | 'TX_STARTED' | 'INVENTORY_UPDATED' | 'TX_COMMITTED' | 'TX_ROLLED_BACK' | 'FAILED' | 'OUTBOX_ENQUEUED';
    invoiceNumber?: string;
    saleId?: string;
    storeId?: string;
    errorMessage?: string;
    metadata?: Record<string, unknown>;
  }): void {
    this.recordBreadcrumb(`${params.operationType}:${params.stage}`, {
      traceId: params.traceId,
      invoiceNumber: params.invoiceNumber,
      saleId: params.saleId,
      error: params.errorMessage
    });

    const dbMgr = this.getDbManager();
    if (!dbMgr) return;
    try {
      const rawDb = dbMgr.getRawDb();
      const ctx = this.getContext();
      const now = new Date().toISOString();
      const existing = rawDb
        .prepare('SELECT stages_json, invoice_number, sale_id FROM transaction_execution_traces WHERE trace_id = ?')
        .get(params.traceId) as any;

      let stages: Array<{ stage: string; at: string; error?: string }> = [];
      if (existing?.stages_json) {
        try { stages = JSON.parse(existing.stages_json); } catch { stages = []; }
      }
      stages.push({
        stage: params.stage,
        at: now,
        ...(params.errorMessage ? { error: params.errorMessage } : {})
      });

      if (existing) {
        rawDb
          .prepare(`
            UPDATE transaction_execution_traces
            SET stage = ?,
                invoice_number = COALESCE(?, invoice_number),
                sale_id = COALESCE(?, sale_id),
                stages_json = ?,
                error_message = COALESCE(?, error_message),
                metadata_json = COALESCE(?, metadata_json),
                updated_at = ?
            WHERE trace_id = ?
          `)
          .run(
            params.stage,
            params.invoiceNumber || null,
            params.saleId || null,
            JSON.stringify(stages),
            params.errorMessage || null,
            params.metadata ? JSON.stringify(redactSensitiveDiagnosticData(params.metadata)) : null,
            now,
            params.traceId
          );
      } else {
        rawDb
          .prepare(`
            INSERT INTO transaction_execution_traces (
              trace_id, operation_type, invoice_number, sale_id, store_id, terminal_id,
              stage, stages_json, error_message, metadata_json, started_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            params.traceId,
            params.operationType,
            params.invoiceNumber || null,
            params.saleId || null,
            params.storeId || ctx.storeId,
            ctx.terminalId,
            params.stage,
            JSON.stringify(stages),
            params.errorMessage || null,
            JSON.stringify(redactSensitiveDiagnosticData(params.metadata || {})),
            now,
            now
          );
      }
    } catch {
      // Non-fatal diagnostic trace write
    }
  }

  /**
   * Builds a consistent, appropriately scoped, PII-redacted database diagnostic snapshot
   * without uploading the entire live SQLite database.
   */
  public buildScopedDatabaseSnapshot(options?: {
    relatedInvoiceId?: string;
    relatedTransactionId?: string;
  }): Record<string, unknown> {
    const dbMgr = this.getDbManager();
    const ctx = this.getContext();
    if (!dbMgr) {
      return {
        capturedAt: new Date().toISOString(),
        status: 'DATABASE_NOT_MOUNTED',
        terminalId: ctx.terminalId
      };
    }

    const rawDb = dbMgr.getRawDb();
    const integrity = dbMgr.verifyDatabaseIntegrity();
    const refInvoice = options?.relatedInvoiceId?.trim() || '';
    const refTx = options?.relatedTransactionId?.trim() || '';

    // 1. Transaction lifecycle traces (proves whether bill generation initiated, committed, or rolled back!)
    let targetTraces: any[] = [];
    if (refInvoice || refTx) {
      targetTraces = rawDb
        .prepare(`
          SELECT * FROM transaction_execution_traces
          WHERE invoice_number = ? OR sale_id = ? OR trace_id = ?
          ORDER BY updated_at DESC LIMIT 10
        `)
        .all(refInvoice, refTx || refInvoice, refTx || refInvoice) as any[];
    }
    const recentTraces = rawDb
      .prepare('SELECT * FROM transaction_execution_traces ORDER BY updated_at DESC LIMIT 15')
      .all() as any[];

    // 2. Target sale / invoice verification (if invoice or sale ID supplied)
    let matchedSaleRecord: any = null;
    let matchedSaleItems: any[] = [];
    let matchedSaleMovements: any[] = [];
    let matchedOutboxEnvelopes: any[] = [];

    if (refInvoice || refTx) {
      matchedSaleRecord = rawDb
        .prepare(`
          SELECT id, invoice_number, store_id, register_id, status, subtotal_cents, discount_cents,
                 tax_cents, pos_charges_cents, total_cents, paid_cents, change_cents, items_count,
                 origin_terminal_id, created_offline, sync_status, created_at, updated_at
          FROM sales
          WHERE invoice_number = ? OR id = ?
          LIMIT 1
        `)
        .get(refInvoice || refTx, refTx || refInvoice) as any;

      const lookupSaleId = matchedSaleRecord?.id || refTx || refInvoice;
      matchedSaleItems = rawDb
        .prepare(`
          SELECT id, sale_id, product_id, variant_id, product_name, sku, quantity, unit_price_cents,
                 total_cents, stock_before_qty, stock_after_qty, created_at
          FROM sale_items WHERE sale_id = ?
        `)
        .all(lookupSaleId) as any[];

      matchedSaleMovements = rawDb
        .prepare(`
          SELECT id, product_id, variant_id, type, quantity, balance_after, reference_id, reason, created_at
          FROM inventory_movements WHERE reference_id = ?
        `)
        .all(lookupSaleId) as any[];

      matchedOutboxEnvelopes = rawDb
        .prepare(`
          SELECT id, entity_type, entity_id, change_type, status, attempts, last_error, created_at, updated_at
          FROM sync_outbox WHERE entity_id = ?
        `)
        .all(lookupSaleId) as any[];
    }

    // 3. Recent sales & outbox health summary
    const recentSales = rawDb
      .prepare(`
        SELECT id, invoice_number, status, total_cents, paid_cents, items_count, origin_terminal_id, created_offline, sync_status, created_at
        FROM sales WHERE store_id = ? ORDER BY created_at DESC LIMIT 12
      `)
      .all(ctx.storeId) as any[];

    const outboxStats = rawDb
      .prepare(`
        SELECT status, entity_type, COUNT(*) as count, MAX(last_error) as sample_error
        FROM sync_outbox GROUP BY status, entity_type
      `)
      .all() as any[];

    const openConflicts = rawDb
      .prepare(`
        SELECT id, product_id, variant_id, product_name, variant_name, sku, original_stock, total_sold_qty, discrepancy_qty, synchronized_stock, status, updated_at
        FROM inventory_conflicts WHERE store_id = ? AND status != 'RESOLVED' LIMIT 20
      `)
      .all(ctx.storeId) as any[];

    const tableCounts = {
      stores: (rawDb.prepare('SELECT COUNT(*) as c FROM stores').get() as any)?.c || 0,
      products: (rawDb.prepare('SELECT COUNT(*) as c FROM products WHERE store_id = ?').get(ctx.storeId) as any)?.c || 0,
      sales: (rawDb.prepare('SELECT COUNT(*) as c FROM sales WHERE store_id = ?').get(ctx.storeId) as any)?.c || 0,
      pendingOutbox: (rawDb.prepare(`SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'PENDING'`).get() as any)?.c || 0,
      failedOutbox: (rawDb.prepare(`SELECT COUNT(*) as c FROM sync_outbox WHERE status = 'FAILED'`).get() as any)?.c || 0,
      openInventoryConflicts: openConflicts.length
    };

    return redactSensitiveDiagnosticData({
      capturedAt: new Date().toISOString(),
      dbIdentityId: dbMgr.getDbIdentityId(),
      licenseId: ctx.licenseId,
      businessId: ctx.businessId,
      storeId: ctx.storeId,
      terminalId: ctx.terminalId,
      databaseIntegrity: integrity,
      tableCounts,
      investigatedReference:
        refInvoice || refTx
          ? {
              queriedInvoiceId: refInvoice || null,
              queriedTransactionId: refTx || null,
              saleCommittedInDatabase: Boolean(matchedSaleRecord),
              matchedSaleRecord: matchedSaleRecord || null,
              matchedSaleItems,
              inventoryMovementsRecorded: matchedSaleMovements.length > 0,
              matchedSaleMovements,
              syncOutboxRecords: matchedOutboxEnvelopes,
              matchingExecutionTraces: targetTraces
            }
          : null,
      recentExecutionTraces: recentTraces.map((t) => ({
        ...t,
        stages: (() => {
          try { return JSON.parse(t.stages_json || '[]'); } catch { return []; }
        })()
      })),
      recentSalesSummary: recentSales,
      syncOutboxBreakdown: outboxStats,
      openInventoryConflicts: openConflicts
    });
  }

  public readRedactedLogTail(maxLines: number = 120): string {
    try {
      const logPath = this.getContext().logFilePath;
      if (!logPath || !fs.existsSync(logPath)) return '';
      const raw = fs.readFileSync(logPath, 'utf-8');
      const lines = raw.split(/\r?\n/).filter(Boolean).slice(-maxLines);
      return redactSensitiveDiagnosticData(lines.join('\n'));
    } catch {
      return '';
    }
  }

  public async submitIssueReport(dto: SubmitCustomerIssueDTO): Promise<{
    success: boolean;
    issue?: any;
    transmittedOnline?: boolean;
    error?: string;
  }> {
    const dbMgr = this.getDbManager();
    const ctx = this.getContext();
    if (!dbMgr) {
      return { success: false, error: 'Local database vault is not initialized.' };
    }

    const isAuto = dto.source === 'AUTO_RUNTIME';
    const consent: DiagnosticConsentConfig = {
      includeBasicErrorInfo: true,
      includeDetailedLogs: isAuto ? true : Boolean(dto.consent?.includeDetailedLogs ?? true),
      includeDbStateSnapshot: isAuto ? true : Boolean(dto.consent?.includeDbStateSnapshot ?? true),
      includeScreenshot: isAuto ? false : Boolean(dto.consent?.includeScreenshot ?? Boolean(dto.screenshotDataUrl || dto.captureLiveWindowScreenshot)),
      consentAccepted: isAuto ? true : Boolean(dto.consent?.consentAccepted ?? true)
    };

    let screenshotUrl: string | null = null;
    if (consent.includeScreenshot) {
      if (dto.screenshotDataUrl) {
        screenshotUrl = dto.screenshotDataUrl;
      } else if (dto.captureLiveWindowScreenshot && ctx.captureWindowScreenshot) {
        screenshotUrl = await ctx.captureWindowScreenshot().catch(() => null);
      }
    }

    const dbSnapshot = consent.includeDbStateSnapshot
      ? this.buildScopedDatabaseSnapshot({
          relatedInvoiceId: dto.relatedInvoiceId,
          relatedTransactionId: dto.relatedTransactionId
        })
      : null;

    const logsText = consent.includeDetailedLogs ? this.readRedactedLogTail(120) : null;
    const osInfo = `${os.platform()} ${os.release()} (${os.arch()})`;
    const now = new Date().toISOString();
    const id = `iss_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    const reportCode = `RPT-${Date.now().toString(36).toUpperCase().slice(-5)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const syncState = ctx.getSyncSummary() || {};

    const rawDb = dbMgr.getRawDb();
    rawDb
      .prepare(`
        INSERT INTO support_issue_reports (
          id, report_code, source, license_id, business_id, business_name, store_id, terminal_id,
          app_version, os_info, category, severity, affected_module, related_invoice_id, related_transaction_id,
          title, description, error_message, error_stack, consent_level_json, db_snapshot_json,
          diagnostic_logs_text, screenshot_data_url, steps_breadcrumbs_json, sync_state_json,
          network_online, status, transmission_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', 'QUEUED', ?, ?)
      `)
      .run(
        id,
        reportCode,
        dto.source || 'MANUAL',
        ctx.licenseId,
        ctx.businessId,
        ctx.businessName,
        ctx.storeId,
        ctx.terminalId,
        ctx.appVersion,
        osInfo,
        dto.category || 'OTHER',
        dto.severity || (isAuto ? 'HIGH' : 'MEDIUM'),
        dto.affectedModule || dto.category || 'POS',
        dto.relatedInvoiceId?.trim() || null,
        dto.relatedTransactionId?.trim() || null,
        dto.title.trim(),
        dto.description.trim(),
        dto.errorMessage ? redactSensitiveDiagnosticData(dto.errorMessage) : null,
        dto.errorStack ? redactSensitiveDiagnosticData(dto.errorStack) : null,
        JSON.stringify(consent),
        dbSnapshot ? JSON.stringify(dbSnapshot) : null,
        logsText,
        screenshotUrl,
        JSON.stringify(this.recentBreadcrumbs.slice(-30)),
        JSON.stringify(redactSensitiveDiagnosticData(syncState)),
        syncState?.isMeshConnected ? 1 : 0,
        now,
        now
      );

    dbMgr.appendIntegrityAudit('ISSUE_REPORT_CREATED', 'SUPPORT_ISSUE', id, {
      reportCode,
      source: dto.source || 'MANUAL',
      category: dto.category
    });

    const transmitted = await this.flushTelemetryToAuthority().catch(() => false);
    const saved = this.getIssueById(id);

    return {
      success: true,
      issue: saved,
      transmittedOnline: transmitted
    };
  }

  public listLocalIssues(): any[] {
    const dbMgr = this.getDbManager();
    const ctx = this.getContext();
    if (!dbMgr) return [];
    const rows = dbMgr
      .getRawDb()
      .prepare(`
        SELECT id, report_code, source, license_id, business_name, terminal_id, app_version,
               category, severity, affected_module, related_invoice_id, related_transaction_id,
               title, description, error_message, status, authority_response,
               authority_requested_diagnostics, authority_updated_at, transmission_status,
               created_at, updated_at
        FROM support_issue_reports
        WHERE license_id = ? OR license_id = ''
        ORDER BY created_at DESC
        LIMIT 100
      `)
      .all(ctx.licenseId) as any[];

    return rows.map((r) => ({
      id: r.id,
      reportCode: r.report_code,
      source: r.source,
      licenseId: r.license_id,
      businessName: r.business_name,
      terminalId: r.terminal_id,
      appVersion: r.app_version,
      category: r.category,
      severity: r.severity,
      affectedModule: r.affected_module,
      relatedInvoiceId: r.related_invoice_id,
      relatedTransactionId: r.related_transaction_id,
      title: r.title,
      description: r.description,
      errorMessage: r.error_message,
      status: r.status,
      authorityResponse: r.authority_response,
      authorityRequestedDiagnostics: Boolean(r.authority_requested_diagnostics),
      authorityUpdatedAt: r.authority_updated_at,
      transmissionStatus: r.transmission_status,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public getIssueById(id: string): any | null {
    const dbMgr = this.getDbManager();
    if (!dbMgr) return null;
    const r = dbMgr.getRawDb().prepare('SELECT * FROM support_issue_reports WHERE id = ?').get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      reportCode: r.report_code,
      source: r.source,
      licenseId: r.license_id,
      businessId: r.business_id,
      businessName: r.business_name,
      terminalId: r.terminal_id,
      appVersion: r.app_version,
      osInfo: r.os_info,
      category: r.category,
      severity: r.severity,
      affectedModule: r.affected_module,
      relatedInvoiceId: r.related_invoice_id,
      relatedTransactionId: r.related_transaction_id,
      title: r.title,
      description: r.description,
      errorMessage: r.error_message,
      status: r.status,
      authorityResponse: r.authority_response,
      authorityRequestedDiagnostics: Boolean(r.authority_requested_diagnostics),
      authorityUpdatedAt: r.authority_updated_at,
      transmissionStatus: r.transmission_status,
      dbSnapshot: r.db_snapshot_json ? JSON.parse(r.db_snapshot_json) : null,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  /**
   * Transmits pending customer issues, security violations, inventory conflicts, and backup audit events
   * to the Central Licensing Authority, and polls issue status updates & Ed25519-signed remote diagnostic grants.
   */
  public async flushTelemetryToAuthority(): Promise<boolean> {
    if (this.isFlushing) return false;
    this.isFlushing = true;

    try {
      const ctx = this.getContext();
      const baseUrl = (ctx.authorityUrl || '').replace(/\/+$/, '');
      if (!baseUrl) return false;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-Billmate-Device': ctx.terminalId
      };
      if (ctx.syncToken) {
        headers['X-Billmate-Sync-Token'] = ctx.syncToken;
      }

      let anySucceeded = false;

      // 1. Flush out-of-band sealed security violations (captures tamper rejections even when DB was blocked!)
      const vault = this.getSecureVault();
      const outOfBandSec = vault.getQueuedSecurityViolations();
      if (outOfBandSec.length > 0) {
        const res = await fetch(`${baseUrl}/api/v1/diagnostics/security-events`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            licenseId: ctx.licenseId,
            businessId: ctx.businessId,
            terminalId: ctx.terminalId,
            events: outOfBandSec
          }),
          signal: AbortSignal.timeout(4500)
        });
        if (res.ok) {
          vault.markSecurityViolationsReported(outOfBandSec.map((e) => e.id));
          anySucceeded = true;
        }
      }

      const dbMgr = this.getDbManager();
      if (!dbMgr) return anySucceeded;
      const rawDb = dbMgr.getRawDb();

      // 2. Flush DB-recorded security violations
      const dbSecRows = rawDb
        .prepare(`SELECT * FROM security_violation_events WHERE sync_status = 'PENDING' ORDER BY created_at ASC LIMIT 50`)
        .all() as any[];
      if (dbSecRows.length > 0) {
        const res = await fetch(`${baseUrl}/api/v1/diagnostics/security-events`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            licenseId: ctx.licenseId,
            businessId: ctx.businessId,
            terminalId: ctx.terminalId,
            events: dbSecRows.map((r) => ({
              id: r.id,
              licenseId: r.license_id || ctx.licenseId,
              businessId: r.business_id || ctx.businessId,
              terminalId: r.terminal_id || ctx.terminalId,
              appVersion: ctx.appVersion,
              violationType: r.violation_type,
              severity: r.severity,
              message: r.message,
              details: redactSensitiveDiagnosticData(JSON.parse(r.details_json || '{}')),
              createdAt: r.created_at
            }))
          }),
          signal: AbortSignal.timeout(4500)
        });
        if (res.ok) {
          const now = new Date().toISOString();
          const stmt = rawDb.prepare(`UPDATE security_violation_events SET sync_status = 'REPORTED', reported_at = ? WHERE id = ?`);
          for (const r of dbSecRows) stmt.run(now, r.id);
          anySucceeded = true;
        }
      }

      // 3. Flush queued customer & runtime issue reports
      const queuedIssues = rawDb
        .prepare(`SELECT * FROM support_issue_reports WHERE transmission_status = 'QUEUED' ORDER BY created_at ASC LIMIT 20`)
        .all() as any[];
      for (const iss of queuedIssues) {
        const res = await fetch(`${baseUrl}/api/v1/diagnostics/issues`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: iss.id,
            reportCode: iss.report_code,
            source: iss.source,
            licenseId: iss.license_id || ctx.licenseId,
            businessId: iss.business_id || ctx.businessId,
            businessName: iss.business_name || ctx.businessName,
            storeId: iss.store_id || ctx.storeId,
            terminalId: iss.terminal_id || ctx.terminalId,
            dbIdentityId: dbMgr.getDbIdentityId(),
            appVersion: iss.app_version,
            osInfo: iss.os_info,
            category: iss.category,
            severity: iss.severity,
            affectedModule: iss.affected_module,
            relatedInvoiceId: iss.related_invoice_id,
            relatedTransactionId: iss.related_transaction_id,
            title: iss.title,
            description: iss.description,
            errorMessage: iss.error_message,
            errorStack: iss.error_stack,
            consentLevel: JSON.parse(iss.consent_level_json || '{}'),
            dbSnapshot: iss.db_snapshot_json ? JSON.parse(iss.db_snapshot_json) : null,
            diagnosticLogs: iss.diagnostic_logs_text,
            screenshotDataUrl: iss.screenshot_data_url,
            stepsBreadcrumbs: JSON.parse(iss.steps_breadcrumbs_json || '[]'),
            syncState: JSON.parse(iss.sync_state_json || '{}'),
            networkOnline: true,
            createdAt: iss.created_at
          }),
          signal: AbortSignal.timeout(6000)
        });
        if (res.ok) {
          rawDb
            .prepare(`UPDATE support_issue_reports SET transmission_status = 'SENT', updated_at = ? WHERE id = ?`)
            .run(new Date().toISOString(), iss.id);
          anySucceeded = true;
        }
      }

      // 4. Flush multi-terminal inventory conflict telemetry
      const pendingConflicts = rawDb
        .prepare(`SELECT * FROM inventory_conflicts WHERE sync_report_status = 'PENDING' LIMIT 30`)
        .all() as any[];
      if (pendingConflicts.length > 0) {
        const res = await fetch(`${baseUrl}/api/v1/diagnostics/conflicts`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            licenseId: ctx.licenseId,
            businessId: ctx.businessId,
            terminalId: ctx.terminalId,
            conflicts: pendingConflicts.map((c) => ({
              id: c.id,
              storeId: c.store_id,
              licenseId: c.license_id || ctx.licenseId,
              productId: c.product_id,
              variantId: c.variant_id,
              productName: c.product_name,
              variantName: c.variant_name,
              sku: c.sku,
              originalStock: c.original_stock,
              totalSoldQty: c.total_sold_qty,
              discrepancyQty: c.discrepancy_qty,
              synchronizedStock: c.synchronized_stock,
              conflictingTransactions: JSON.parse(c.conflicting_transactions_json || '[]'),
              status: c.status,
              recommendedResolution: c.recommended_resolution,
              adminDecision: c.admin_decision,
              resolutionAction: c.resolution_action,
              resolvedStockQty: c.resolved_stock_qty,
              resolvedByName: c.resolved_by_name,
              resolvedAt: c.resolved_at,
              createdAt: c.created_at,
              updatedAt: c.updated_at
            }))
          }),
          signal: AbortSignal.timeout(4500)
        });
        if (res.ok) {
          const stmt = rawDb.prepare(`UPDATE inventory_conflicts SET sync_report_status = 'REPORTED' WHERE id = ?`);
          for (const c of pendingConflicts) stmt.run(c.id);
          anySucceeded = true;
        }
      }

      // 5. Flush backup & recovery telemetry metadata
      const pendingBackups = rawDb
        .prepare(`SELECT * FROM backup_audit_history WHERE sync_status = 'PENDING' LIMIT 40`)
        .all() as any[];
      if (pendingBackups.length > 0) {
        const res = await fetch(`${baseUrl}/api/v1/diagnostics/backups`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            licenseId: ctx.licenseId,
            businessId: ctx.businessId,
            dbIdentityId: dbMgr.getDbIdentityId(),
            terminalId: ctx.terminalId,
            events: pendingBackups.map((b) => ({
              id: b.id,
              licenseId: b.license_id || ctx.licenseId,
              businessId: b.business_id || ctx.businessId,
              dbIdentityId: b.db_identity_id || dbMgr.getDbIdentityId(),
              terminalId: b.terminal_id || ctx.terminalId,
              actionType: b.action_type,
              backupId: b.backup_id,
              reason: b.reason,
              appVersion: b.app_version,
              sizeBytes: b.size_bytes,
              sha256: b.sha256,
              status: b.status,
              details: redactSensitiveDiagnosticData(JSON.parse(b.details_json || '{}')),
              createdAt: b.created_at
            }))
          }),
          signal: AbortSignal.timeout(4500)
        });
        if (res.ok) {
          const stmt = rawDb.prepare(`UPDATE backup_audit_history SET sync_status = 'REPORTED' WHERE id = ?`);
          for (const b of pendingBackups) stmt.run(b.id);
          anySucceeded = true;
        }
      }

      // 6. Poll Authority issue updates & Ed25519-signed time-limited remote diagnostic grants
      if (ctx.licenseId) {
        const pollRes = await fetch(
          `${baseUrl}/api/v1/diagnostics/terminal-poll?licenseId=${encodeURIComponent(ctx.licenseId)}&deviceId=${encodeURIComponent(ctx.terminalId)}`,
          { headers, signal: AbortSignal.timeout(4500) }
        );
        if (pollRes.ok) {
          const pollJson = await pollRes.json();
          const issueUpdates = pollJson?.data?.issueUpdates || [];
          let changed = false;
          for (const upd of issueUpdates) {
            const existingLocal = rawDb
              .prepare('SELECT related_invoice_id, related_transaction_id, authority_requested_diagnostics FROM support_issue_reports WHERE id = ?')
              .get(upd.id) as any;

            if (upd.requestedExtraDiagnostics && existingLocal && !existingLocal.authority_requested_diagnostics) {
              // Automatically capture a fresh scoped DB snapshot and queue re-transmission!
              const freshSnap = this.buildScopedDatabaseSnapshot({
                relatedInvoiceId: existingLocal.related_invoice_id || undefined,
                relatedTransactionId: existingLocal.related_transaction_id || undefined
              });
              rawDb
                .prepare(`
                  UPDATE support_issue_reports
                  SET status = COALESCE(?, status),
                      authority_response = COALESCE(?, authority_response),
                      authority_requested_diagnostics = 1,
                      db_snapshot_json = ?,
                      diagnostic_logs_text = ?,
                      transmission_status = 'QUEUED',
                      authority_updated_at = ?,
                      updated_at = ?
                  WHERE id = ?
                `)
                .run(
                  upd.status || null,
                  upd.resolutionNotes || null,
                  freshSnap ? JSON.stringify(freshSnap) : null,
                  this.readRedactedLogTail(120),
                  upd.updatedAt || new Date().toISOString(),
                  new Date().toISOString(),
                  upd.id
                );
            } else {
              rawDb
                .prepare(`
                  UPDATE support_issue_reports
                  SET status = COALESCE(?, status),
                      authority_response = COALESCE(?, authority_response),
                      authority_requested_diagnostics = ?,
                      authority_updated_at = ?,
                      updated_at = ?
                  WHERE id = ?
                `)
                .run(
                  upd.status || null,
                  upd.resolutionNotes || null,
                  upd.requestedExtraDiagnostics ? 1 : 0,
                  upd.updatedAt || new Date().toISOString(),
                  new Date().toISOString(),
                  upd.id
                );
            }
            changed = true;
          }
          if (changed) {
            ctx.onIssuesUpdated?.();
          }

          // Fulfill explicitly signed, time-limited remote diagnostic or full SQLite pull grants
          const pendingGrants = pollJson?.data?.pendingDiagnosticGrants || [];
          for (const grant of pendingGrants) {
            await this.verifyAndFulfillRemoteDiagnosticGrant(grant, baseUrl, headers);
          }

          // Apply explicitly signed, SHA-256-verified authoritative database repair packages
          const pendingRepairs = pollJson?.data?.pendingDbRepairs || [];
          for (const repair of pendingRepairs) {
            await this.verifyAndApplyRemoteDatabaseRepair(repair, baseUrl, headers);
          }
          anySucceeded = true;
        }
      }

      return anySucceeded;
    } catch {
      return false;
    } finally {
      this.isFlushing = false;
    }
  }

  /**
   * Verifies an Ed25519-signed time-limited read-only diagnostic grant from the Licensing Authority
   * and returns ONLY whitelisted, PII-redacted read-only rows while logging a local audit entry.
   */
  public async verifyAndFulfillRemoteDiagnosticGrant(
    grantArtifact: { kid: string; payload: any; signature: string },
    baseUrl: string,
    headers: Record<string, string>
  ): Promise<boolean> {
    const dbMgr = this.getDbManager();
    const ctx = this.getContext();
    if (!dbMgr || !grantArtifact?.payload || !grantArtifact?.signature) return false;

    const p = grantArtifact.payload;
    let trustedKey = ctx.trustedKeys[grantArtifact.kid];
    if (!trustedKey) {
      try {
        const pkRes = await fetch(`${baseUrl}/api/v1/licensing/public-keys`, { signal: AbortSignal.timeout(4000) });
        if (pkRes.ok) {
          const pkJson = await pkRes.json();
          if (pkJson?.data) {
            ctx.onTrustSyncedPublicKeys?.(pkJson.data);
            trustedKey = pkJson.data[grantArtifact.kid];
          }
        }
      } catch {
        // Ignore network refresh failure
      }
    }
    if (
      !trustedKey ||
      (trustedKey.status !== 'ACTIVE' && trustedKey.status !== 'RETIRING') ||
      !verifySignature(p, grantArtifact.signature, trustedKey.publicKey)
    ) {
      dbMgr.recordSecurityViolation({
        violationType: 'UNAUTHORIZED_DIAGNOSTIC_ACCESS',
        severity: 'CRITICAL',
        message: 'Rejected remote diagnostic inspection grant with invalid Ed25519 signature.',
        details: { grantId: p?.grantId, kid: grantArtifact.kid }
      });
      return false;
    }

    if (
      p.typ !== 'BILLMATE-DIAG-GRANT-V1' ||
      p.licenseId !== ctx.licenseId ||
      p.deviceId !== ctx.terminalId ||
      p.readOnly !== true
    ) {
      dbMgr.recordSecurityViolation({
        violationType: 'UNAUTHORIZED_DIAGNOSTIC_ACCESS',
        severity: 'HIGH',
        message: 'Rejected remote diagnostic grant failing scope or read-only invariant.',
        details: { grantId: p.grantId, targetLicense: p.licenseId, targetDevice: p.deviceId, readOnly: p.readOnly }
      });
      return false;
    }

    const expMs = new Date(p.expiresAt).getTime();
    if (!Number.isFinite(expMs) || Date.now() > expMs) {
      return false;
    }

    const rawDb = dbMgr.getRawDb();
    const inspectedTables: Record<string, unknown[]> = {};
    const requestedTables: string[] = Array.isArray(p.allowedTables) ? p.allowedTables : [];

    for (const tbl of requestedTables) {
      if (!ALLOWED_REMOTE_DIAGNOSTIC_TABLES.has(tbl)) {
        continue;
      }
      try {
        const rows = rawDb.prepare(`SELECT * FROM ${tbl} ORDER BY rowid DESC LIMIT 80`).all() as any[];
        inspectedTables[tbl] = redactSensitiveDiagnosticData(rows);
      } catch {
        inspectedTables[tbl] = [];
      }
    }

    let sqliteBase64: string | undefined;
    let sqliteSha256: string | undefined;
    if (p.grantMode === 'FULL_SQLITE_PULL') {
      const exportedBytes = Buffer.from(dbMgr.serializeForAuthorizedExport());
      sqliteSha256 = crypto.createHash('sha256').update(exportedBytes).digest('hex');
      sqliteBase64 = exportedBytes.toString('base64');
    }

    dbMgr.appendIntegrityAudit(
      p.grantMode === 'FULL_SQLITE_PULL' ? 'REMOTE_FULL_DB_EXPORT_FULFILLED' : 'REMOTE_DIAGNOSTIC_GRANT_FULFILLED',
      'DIAGNOSTIC_GRANT',
      p.grantId,
      {
        issuedBy: p.issuedBy,
        grantMode: p.grantMode || 'SCOPED_TABLES',
        reason: p.reason,
        inspectedTables: Object.keys(inspectedTables),
        expiresAt: p.expiresAt
      }
    );

    const resp = await fetch(`${baseUrl}/api/v1/diagnostics/remote-inspect/respond`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        grantId: p.grantId,
        licenseId: ctx.licenseId,
        deviceId: ctx.terminalId,
        dbIdentityId: dbMgr.getDbIdentityId(),
        fulfilledAt: new Date().toISOString(),
        databaseIntegrity: dbMgr.verifyDatabaseIntegrity(),
        tables: inspectedTables,
        ...(sqliteBase64 ? { sqliteBase64, sqliteSha256 } : {})
      }),
      signal: AbortSignal.timeout(30000)
    });

    return resp.ok;
  }

  /**
   * Verifies an Ed25519-signed `BILLMATE-DB-REPAIR-V1` package from the Central Licensing Authority,
   * downloads the repaired SQLite binary over authenticated `X-Billmate-Sync-Token`, validates SHA-256 integrity,
   * creates a local safety backup, atomically applies the repair (optionally merging post-pull live sales),
   * and acknowledges completion back to the Authority.
   */
  public async verifyAndApplyRemoteDatabaseRepair(
    repairArtifact: { kid: string; payload: any; signature: string },
    baseUrl: string,
    headers: Record<string, string>
  ): Promise<boolean> {
    const dbMgr = this.getDbManager();
    const ctx = this.getContext();
    if (!dbMgr || !repairArtifact?.payload || !repairArtifact?.signature) {
      return false;
    }

    const p = repairArtifact.payload;
    if (!p?.repairId || this.appliedRepairIds.has(p.repairId)) {
      return false;
    }

    let trustedKey = ctx.trustedKeys[repairArtifact.kid];
    if (!trustedKey) {
      // Refresh public key registry once in case Authority rotated keys
      try {
        const pkRes = await fetch(`${baseUrl}/api/v1/licensing/public-keys`, { signal: AbortSignal.timeout(4000) });
        if (pkRes.ok) {
          const pkJson = await pkRes.json();
          if (pkJson?.data) {
            ctx.onTrustSyncedPublicKeys?.(pkJson.data);
            trustedKey = pkJson.data[repairArtifact.kid];
          }
        }
      } catch {
        // Ignore network refresh failure
      }
    }

    if (
      !trustedKey ||
      (trustedKey.status !== 'ACTIVE' && trustedKey.status !== 'RETIRING') ||
      !verifySignature(p, repairArtifact.signature, trustedKey.publicKey)
    ) {
      dbMgr.recordSecurityViolation({
        violationType: 'UNAUTHORIZED_DIAGNOSTIC_ACCESS',
        severity: 'CRITICAL',
        message: 'Rejected remote database repair package with invalid Ed25519 signature.',
        details: { repairId: p?.repairId, kid: repairArtifact.kid }
      });
      return false;
    }

    const matchesDeviceScope =
      p.scope === 'ALL_LICENSE_TERMINALS' || p.targetDeviceId === ctx.terminalId;

    const isFullRepair = p.typ === 'BILLMATE-DB-REPAIR-V1';
    const isCellPatch = p.typ === 'BILLMATE-DB-CELL-PATCH-V1';

    if (
      (!isFullRepair && !isCellPatch) ||
      p.licenseId !== ctx.licenseId ||
      !matchesDeviceScope
    ) {
      dbMgr.recordSecurityViolation({
        violationType: 'UNAUTHORIZED_DIAGNOSTIC_ACCESS',
        severity: 'CRITICAL',
        message: 'Rejected remote database repair package failing license or terminal scope binding.',
        details: { repairId: p?.repairId, typ: p?.typ, targetLicense: p?.licenseId, targetDevice: p?.targetDeviceId, scope: p?.scope }
      });
      return false;
    }

    const expMs = new Date(p.expiresAt).getTime();
    if (!Number.isFinite(expMs) || Date.now() > expMs) {
      return false;
    }

    if (isCellPatch) {
      try {
        const mutationsJson = JSON.stringify(p.mutations || []);
        const actualSha = crypto.createHash('sha256').update(mutationsJson, 'utf-8').digest('hex').toLowerCase();
        if (actualSha !== String(p.sha256 || '').toLowerCase()) {
          throw new Error('Cell patch mutations failed SHA-256 integrity verification.');
        }

        const patchHandler = ctx.applyAuthoritativeInlineCellPatch;
        const applied = patchHandler
          ? patchHandler({
              repairId: p.repairId,
              mutations: p.mutations || [],
              reason: p.reason,
              issuedBy: p.issuedBy
            })
          : applyAuthoritativeCellPatch({
              getDbManager: () => dbMgr,
              repairId: p.repairId,
              mutations: p.mutations || [],
              reason: p.reason,
              issuedBy: p.issuedBy
            });

        this.appliedRepairIds.add(p.repairId);
        await fetch(`${baseUrl}/api/v1/diagnostics/remote-repair/ack`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            repairId: p.repairId,
            licenseId: ctx.licenseId,
            deviceId: ctx.terminalId,
            status: 'APPLIED',
            mergedNewSalesCount: 0,
            safetySnapshotId: applied.safetySnapshotId
          }),
          signal: AbortSignal.timeout(8000)
        });
        return true;
      } catch (patchErr: any) {
        await fetch(`${baseUrl}/api/v1/diagnostics/remote-repair/ack`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            repairId: p.repairId,
            licenseId: ctx.licenseId,
            deviceId: ctx.terminalId,
            status: 'FAILED',
            errorMessage: patchErr?.message || 'Inline cell patch application failed.'
          }),
          signal: AbortSignal.timeout(6000)
        }).catch(() => {});
        return false;
      }
    }

    if (!ctx.applyAuthoritativeDatabaseRepair) {
      return false;
    }

    try {
      const dlRes = await fetch(
        `${baseUrl}/api/v1/diagnostics/remote-repair/${encodeURIComponent(p.repairId)}/payload?licenseId=${encodeURIComponent(ctx.licenseId)}&deviceId=${encodeURIComponent(ctx.terminalId)}`,
        { headers, signal: AbortSignal.timeout(30000) }
      );
      if (!dlRes.ok) return false;
      const dlJson = await dlRes.json();
      const sqliteBase64 = dlJson?.data?.sqliteBase64;
      if (!sqliteBase64 || typeof sqliteBase64 !== 'string') return false;

      const sqliteBuf = Buffer.from(sqliteBase64, 'base64');
      const actualSha256 = crypto.createHash('sha256').update(sqliteBuf).digest('hex').toLowerCase();
      if (actualSha256 !== String(p.sha256 || '').toLowerCase()) {
        dbMgr.recordSecurityViolation({
          violationType: 'DB_TAMPER_DETECTED',
          severity: 'CRITICAL',
          message: 'Rejected remote database repair binary failing signed SHA-256 digest match.',
          details: { repairId: p.repairId, expectedSha256: p.sha256, actualSha256 }
        });
        await fetch(`${baseUrl}/api/v1/diagnostics/remote-repair/ack`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            repairId: p.repairId,
            licenseId: ctx.licenseId,
            deviceId: ctx.terminalId,
            status: 'FAILED',
            errorMessage: 'SHA-256 mismatch against signed repair manifest.'
          }),
          signal: AbortSignal.timeout(6000)
        }).catch(() => {});
        return false;
      }

      const applied = ctx.applyAuthoritativeDatabaseRepair({
        repairId: p.repairId,
        sqliteBytes: sqliteBuf,
        preserveRecentTransactions: p.preserveRecentTransactions !== false,
        sourceGrantPulledAt: p.sourceGrantPulledAt || null,
        reason: p.reason,
        issuedBy: p.issuedBy
      });

      this.appliedRepairIds.add(p.repairId);

      await fetch(`${baseUrl}/api/v1/diagnostics/remote-repair/ack`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          repairId: p.repairId,
          licenseId: ctx.licenseId,
          deviceId: ctx.terminalId,
          status: 'APPLIED',
          mergedNewSalesCount: applied.mergedNewSalesCount,
          safetySnapshotId: applied.safetySnapshotId
        }),
        signal: AbortSignal.timeout(8000)
      });

      return true;
    } catch (err: any) {
      await fetch(`${baseUrl}/api/v1/diagnostics/remote-repair/ack`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          repairId: p.repairId,
          licenseId: ctx.licenseId,
          deviceId: ctx.terminalId,
          status: 'FAILED',
          errorMessage: err?.message || 'Local repair application failed.'
        }),
        signal: AbortSignal.timeout(6000)
      }).catch(() => {});
      return false;
    }
  }
}
