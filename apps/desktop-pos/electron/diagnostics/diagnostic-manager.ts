import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { verifySignature, type TrustedPublicKey } from '../../../../packages/licensing-client/src/index.ts';
import type { DatabaseManager } from '../../../../packages/database/src/connection.ts';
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
  };
  private recentBreadcrumbs: Array<{ ts: string; action: string; meta?: Record<string, unknown> }> = [];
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
            changed = true;
          }
          if (changed) {
            ctx.onIssuesUpdated?.();
          }

          // Fulfill explicitly signed, time-limited, read-only remote table inspection grants
          const pendingGrants = pollJson?.data?.pendingDiagnosticGrants || [];
          for (const grant of pendingGrants) {
            await this.verifyAndFulfillRemoteDiagnosticGrant(grant, baseUrl, headers);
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
    const trustedKey = ctx.trustedKeys[grantArtifact.kid];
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

    dbMgr.appendIntegrityAudit('REMOTE_DIAGNOSTIC_GRANT_FULFILLED', 'DIAGNOSTIC_GRANT', p.grantId, {
      issuedBy: p.issuedBy,
      reason: p.reason,
      inspectedTables: Object.keys(inspectedTables),
      expiresAt: p.expiresAt
    });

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
        tables: inspectedTables
      }),
      signal: AbortSignal.timeout(6000)
    });

    return resp.ok;
  }
}
