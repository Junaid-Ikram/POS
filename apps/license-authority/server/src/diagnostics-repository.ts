import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type SupportIssueStatus =
  | 'NEW'
  | 'UNDER_INVESTIGATION'
  | 'AWAITING_CUSTOMER_RESPONSE'
  | 'AWAITING_DIAGNOSTIC_DATA'
  | 'IDENTIFIED'
  | 'RESOLUTION_AVAILABLE'
  | 'RESOLVED'
  | 'CLOSED';

function normalizeSqliteBufferForMemory(raw: Buffer | Uint8Array): Buffer {
  const buf = Buffer.from(raw);
  if (buf.length < 100 || buf.toString('utf-8', 0, 15) !== 'SQLite format 3') {
    const err: any = new Error('Uploaded file is not a valid decrypted SQLite 3 database ("SQLite format 3" header missing).');
    err.code = 'INVALID_SQLITE_FILE';
    throw err;
  }
  if (buf[18] === 2 || buf[19] === 2) {
    buf[18] = 1;
    buf[19] = 1;
  }
  return buf;
}

export class AuthorityDiagnosticsRepository {
  private db: DatabaseSync;
  private isMemoryOnly: boolean;
  private blobsDir: string | null = null;
  private memoryBlobs: Map<string, Buffer> = new Map();

  constructor(storagePath?: string) {
    let resolved = storagePath;
    if (!resolved) {
      const baseDir = process.env.APPDATA
        ? path.join(process.env.APPDATA, 'Billmate License Authority')
        : path.join(os.homedir(), '.billmate-authority');
      if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
      }
      resolved = path.join(baseDir, 'authority-diagnostics.db');
    }

    this.isMemoryOnly = resolved === ':memory:';
    if (!this.isMemoryOnly) {
      this.blobsDir = path.join(path.dirname(resolved), 'diagnostic-blobs');
      if (!fs.existsSync(this.blobsDir)) {
        fs.mkdirSync(this.blobsDir, { recursive: true });
      }
    }

    this.db = new DatabaseSync(resolved);
    this.initSchema();
  }

  private saveBinaryBlob(blobKey: string, data: Buffer): void {
    const safeKey = blobKey.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (this.isMemoryOnly || !this.blobsDir) {
      this.memoryBlobs.set(safeKey, Buffer.from(data));
      return;
    }
    const targetPath = path.join(this.blobsDir, `${safeKey}.sqlite`);
    const tmpPath = `${targetPath}.tmp_${Date.now()}`;
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, targetPath);
  }

  private readBinaryBlob(blobKey: string): Buffer | null {
    const safeKey = blobKey.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (this.isMemoryOnly || !this.blobsDir) {
      return this.memoryBlobs.get(safeKey) || null;
    }
    const targetPath = path.join(this.blobsDir, `${safeKey}.sqlite`);
    if (!fs.existsSync(targetPath)) return null;
    return fs.readFileSync(targetPath);
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS authority_support_issues (
        id TEXT PRIMARY KEY,
        report_code TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'MANUAL',
        license_id TEXT NOT NULL DEFAULT '',
        business_id TEXT NOT NULL DEFAULT '',
        business_name TEXT NOT NULL DEFAULT '',
        store_id TEXT NOT NULL DEFAULT '',
        terminal_id TEXT NOT NULL DEFAULT '',
        db_identity_id TEXT NOT NULL DEFAULT '',
        app_version TEXT NOT NULL DEFAULT '1.0.0',
        os_info TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL,
        auto_category TEXT,
        severity TEXT NOT NULL DEFAULT 'MEDIUM',
        affected_module TEXT NOT NULL DEFAULT 'POS',
        related_invoice_id TEXT,
        related_transaction_id TEXT,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        error_message TEXT,
        error_stack TEXT,
        consent_level_json TEXT NOT NULL DEFAULT '{}',
        db_snapshot_json TEXT,
        diagnostic_logs TEXT,
        screenshot_data_url TEXT,
        steps_breadcrumbs_json TEXT NOT NULL DEFAULT '[]',
        sync_state_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'NEW',
        assigned_to TEXT,
        internal_notes TEXT,
        resolution_notes TEXT,
        requested_extra_diagnostics INTEGER NOT NULL DEFAULT 0,
        duplicate_of_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_issues_filter ON authority_support_issues(license_id, status, category, severity, created_at);
      CREATE INDEX IF NOT EXISTS idx_auth_issues_invoice ON authority_support_issues(related_invoice_id, related_transaction_id, report_code);

      CREATE TABLE IF NOT EXISTS authority_issue_timeline (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL,
        actor TEXT NOT NULL,
        event_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        is_internal INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_issue_timeline ON authority_issue_timeline(issue_id, created_at);

      CREATE TABLE IF NOT EXISTS authority_security_violations (
        id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL DEFAULT '',
        business_id TEXT NOT NULL DEFAULT '',
        terminal_id TEXT NOT NULL DEFAULT '',
        app_version TEXT NOT NULL DEFAULT '1.0.0',
        violation_type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'HIGH',
        message TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        client_ip TEXT,
        created_at TEXT NOT NULL,
        received_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_sec_violations ON authority_security_violations(license_id, violation_type, received_at);

      CREATE TABLE IF NOT EXISTS authority_deleted_security_violations (
        id TEXT PRIMARY KEY,
        deleted_by TEXT NOT NULL,
        deleted_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS authority_deleted_support_issues (
        id TEXT PRIMARY KEY,
        deleted_by TEXT NOT NULL,
        deleted_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS authority_sync_conflicts (
        id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL DEFAULT '',
        business_id TEXT NOT NULL DEFAULT '',
        store_id TEXT NOT NULL DEFAULT '',
        terminal_id TEXT NOT NULL DEFAULT '',
        product_id TEXT NOT NULL,
        variant_id TEXT,
        product_name TEXT NOT NULL,
        variant_name TEXT,
        sku TEXT NOT NULL,
        original_stock REAL NOT NULL,
        total_sold_qty REAL NOT NULL,
        discrepancy_qty REAL NOT NULL,
        synchronized_stock REAL NOT NULL,
        conflicting_transactions_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'OPEN',
        recommended_resolution TEXT,
        admin_decision TEXT,
        resolution_action TEXT,
        resolved_stock_qty REAL,
        resolved_by_name TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_conflicts ON authority_sync_conflicts(license_id, status, updated_at);

      CREATE TABLE IF NOT EXISTS authority_backup_telemetry (
        id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL DEFAULT '',
        business_id TEXT NOT NULL DEFAULT '',
        db_identity_id TEXT NOT NULL DEFAULT '',
        terminal_id TEXT NOT NULL DEFAULT '',
        action_type TEXT NOT NULL,
        backup_id TEXT,
        reason TEXT,
        app_version TEXT,
        size_bytes INTEGER,
        sha256 TEXT,
        status TEXT NOT NULL DEFAULT 'SUCCESS',
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_backups ON authority_backup_telemetry(license_id, created_at);

      CREATE TABLE IF NOT EXISTS authority_remote_diagnostic_grants (
        grant_id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        grant_mode TEXT NOT NULL DEFAULT 'FULL_SQLITE_PULL',
        allowed_tables_json TEXT NOT NULL,
        read_only INTEGER NOT NULL DEFAULT 1,
        reason TEXT NOT NULL,
        issued_by TEXT NOT NULL,
        kid TEXT NOT NULL,
        signed_grant_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING',
        expires_at TEXT NOT NULL,
        fulfilled_at TEXT,
        response_payload_json TEXT,
        has_sqlite_binary INTEGER NOT NULL DEFAULT 0,
        sqlite_size_bytes INTEGER,
        sqlite_sha256 TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_diag_grants ON authority_remote_diagnostic_grants(license_id, device_id, status);

      CREATE TABLE IF NOT EXISTS authority_remote_db_repairs (
        repair_id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL,
        target_device_id TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'ALL_LICENSE_TERMINALS',
        source_grant_id TEXT,
        sha256 TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        preserve_recent_tx INTEGER NOT NULL DEFAULT 1,
        reason TEXT NOT NULL,
        issued_by TEXT NOT NULL,
        kid TEXT NOT NULL,
        signed_repair_json TEXT NOT NULL,
        table_counts_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'QUEUED',
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_db_repairs ON authority_remote_db_repairs(license_id, status, created_at);

      CREATE TABLE IF NOT EXISTS authority_remote_db_repair_deliveries (
        id TEXT PRIMARY KEY,
        repair_id TEXT NOT NULL,
        license_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'QUEUED',
        merged_new_sales_count INTEGER NOT NULL DEFAULT 0,
        safety_snapshot_id TEXT,
        error_message TEXT,
        applied_at TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(repair_id, device_id)
      );
      CREATE INDEX IF NOT EXISTS idx_auth_repair_deliv ON authority_remote_db_repair_deliveries(license_id, device_id, status);

      CREATE TABLE IF NOT EXISTS authority_store_invoice_keys (
        key_id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL,
        business_id TEXT NOT NULL,
        public_key_raw_b64url TEXT NOT NULL,
        authority_cert_b64url TEXT,
        registered_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_store_inv_keys ON authority_store_invoice_keys(business_id, license_id);

      CREATE TABLE IF NOT EXISTS authority_signed_invoices (
        id TEXT PRIMARY KEY,
        license_id TEXT NOT NULL DEFAULT '',
        business_id TEXT NOT NULL DEFAULT '',
        invoice_number TEXT NOT NULL,
        doc_kind TEXT NOT NULL DEFAULT 'SALE',
        key_id TEXT NOT NULL,
        public_key_raw_b64url TEXT NOT NULL,
        prev_chain_hash TEXT NOT NULL,
        chain_hash TEXT NOT NULL,
        payload_sha256 TEXT NOT NULL,
        seal_code TEXT NOT NULL,
        compact_token TEXT NOT NULL,
        is_revoked INTEGER NOT NULL DEFAULT 0,
        signed_at TEXT NOT NULL,
        received_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_signed_inv_num ON authority_signed_invoices(invoice_number, business_id);
      CREATE INDEX IF NOT EXISTS idx_auth_signed_inv_seal ON authority_signed_invoices(seal_code);
    `);

    // Seamless online migration for pre-existing VPS databases
    const alterCols = [
      `ALTER TABLE authority_remote_diagnostic_grants ADD COLUMN grant_mode TEXT NOT NULL DEFAULT 'SCOPED_TABLES'`,
      `ALTER TABLE authority_remote_diagnostic_grants ADD COLUMN has_sqlite_binary INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE authority_remote_diagnostic_grants ADD COLUMN sqlite_size_bytes INTEGER`,
      `ALTER TABLE authority_remote_diagnostic_grants ADD COLUMN sqlite_sha256 TEXT`
    ];
    for (const sql of alterCols) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists
      }
    }
  }

  private inferAutomaticCategory(dto: any): string {
    const text = `${dto.title || ''} ${dto.description || ''} ${dto.errorMessage || ''}`.toLowerCase();
    if (/bill|invoice|receipt|sale.*missing|history/.test(text)) return 'BILLING';
    if (/stock|inventory|oversold|quantity|variant|batch/.test(text)) return 'INVENTORY';
    if (/sync|outbox|mesh|terminal|peer/.test(text)) return 'SYNCHRONIZATION';
    if (/license|lease|pin|qr|activate|clock/.test(text)) return 'LICENSING';
    if (/sqlite|database|backup|restore|tamper|corrupt/.test(text)) return 'DATABASE_INTEGRITY';
    return dto.category || 'GENERAL';
  }

  public ingestCustomerIssue(dto: any): { id: string; reportCode: string; duplicateOfId: string | null } {
    const now = new Date().toISOString();
    const id = dto.id || `iss_${crypto.randomBytes(8).toString('hex')}`;
    const reportCode = dto.reportCode || `RPT-${Date.now().toString(36).toUpperCase().slice(-5)}`;

    const tombstoned = this.db
      .prepare('SELECT 1 FROM authority_deleted_support_issues WHERE id = ? OR id = ? LIMIT 1')
      .get(id, reportCode);
    if (tombstoned) {
      return { id, reportCode, duplicateOfId: null };
    }

    const autoCategory = this.inferAutomaticCategory(dto);

    let duplicateOfId: string | null = null;
    if (dto.licenseId && (dto.relatedInvoiceId || dto.errorMessage)) {
      const dup = this.db
        .prepare(`
          SELECT id FROM authority_support_issues
          WHERE license_id = ? AND id != ?
            AND (
              (? IS NOT NULL AND related_invoice_id = ?)
              OR (? IS NOT NULL AND error_message = ? AND category = ?)
            )
          ORDER BY created_at ASC LIMIT 1
        `)
        .get(
          dto.licenseId,
          id,
          dto.relatedInvoiceId || null,
          dto.relatedInvoiceId || '',
          dto.errorMessage || null,
          dto.errorMessage || '',
          dto.category || 'OTHER'
        ) as { id?: string } | undefined;
      if (dup?.id) duplicateOfId = dup.id;
    }

    const existing = this.db.prepare('SELECT id FROM authority_support_issues WHERE id = ?').get(id);
    this.db
      .prepare(`
        INSERT INTO authority_support_issues (
          id, report_code, source, license_id, business_id, business_name, store_id, terminal_id,
          db_identity_id, app_version, os_info, category, auto_category, severity, affected_module,
          related_invoice_id, related_transaction_id, title, description, error_message, error_stack,
          consent_level_json, db_snapshot_json, diagnostic_logs, screenshot_data_url,
          steps_breadcrumbs_json, sync_state_json, status, duplicate_of_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          db_snapshot_json = COALESCE(excluded.db_snapshot_json, authority_support_issues.db_snapshot_json),
          diagnostic_logs = COALESCE(excluded.diagnostic_logs, authority_support_issues.diagnostic_logs),
          screenshot_data_url = COALESCE(excluded.screenshot_data_url, authority_support_issues.screenshot_data_url),
          requested_extra_diagnostics = 0,
          updated_at = excluded.updated_at
      `)
      .run(
        id,
        reportCode,
        dto.source || 'MANUAL',
        dto.licenseId || '',
        dto.businessId || '',
        dto.businessName || '',
        dto.storeId || '',
        dto.terminalId || '',
        dto.dbIdentityId || '',
        dto.appVersion || '1.0.0',
        dto.osInfo || '',
        dto.category || 'OTHER',
        autoCategory,
        dto.severity || 'MEDIUM',
        dto.affectedModule || 'POS',
        dto.relatedInvoiceId || null,
        dto.relatedTransactionId || null,
        dto.title || 'Customer Issue Report',
        dto.description || '',
        dto.errorMessage || null,
        dto.errorStack || null,
        JSON.stringify(dto.consentLevel || {}),
        dto.dbSnapshot ? JSON.stringify(dto.dbSnapshot) : null,
        dto.diagnosticLogs || null,
        dto.screenshotDataUrl || null,
        JSON.stringify(dto.stepsBreadcrumbs || []),
        JSON.stringify(dto.syncState || {}),
        duplicateOfId,
        dto.createdAt || now,
        now
      );

    if (!existing) {
      this.appendIssueTimeline(
        id,
        `TERMINAL_${dto.terminalId || 'POS'}`,
        'ISSUE_SUBMITTED',
        `Report ${reportCode} submitted (${dto.source || 'MANUAL'} • ${dto.category || 'OTHER'} • ${dto.severity || 'MEDIUM'})${duplicateOfId ? ` [Possible duplicate of ${duplicateOfId}]` : ''}`,
        false
      );
    }

    return { id, reportCode, duplicateOfId };
  }

  public appendIssueTimeline(
    issueId: string,
    actor: string,
    eventType: string,
    summary: string,
    isInternal: boolean = false
  ): void {
    this.db
      .prepare(`
        INSERT INTO authority_issue_timeline (id, issue_id, actor, event_type, summary, is_internal, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        `itl_${crypto.randomBytes(8).toString('hex')}`,
        issueId,
        actor,
        eventType,
        summary,
        isInternal ? 1 : 0,
        new Date().toISOString()
      );
  }

  public listIssues(filters?: {
    licenseId?: string;
    businessId?: string;
    terminalId?: string;
    category?: string;
    severity?: string;
    status?: string;
    search?: string;
  }): any[] {
    const clauses: string[] = [];
    const params: any[] = [];

    if (filters?.licenseId) {
      clauses.push('license_id = ?');
      params.push(filters.licenseId);
    }
    if (filters?.businessId) {
      clauses.push('business_id = ?');
      params.push(filters.businessId);
    }
    if (filters?.terminalId) {
      clauses.push('terminal_id = ?');
      params.push(filters.terminalId);
    }
    if (filters?.category && filters.category !== 'ALL') {
      clauses.push('(category = ? OR auto_category = ?)');
      params.push(filters.category, filters.category);
    }
    if (filters?.severity && filters.severity !== 'ALL') {
      clauses.push('severity = ?');
      params.push(filters.severity);
    }
    if (filters?.status && filters.status !== 'ALL') {
      clauses.push('status = ?');
      params.push(filters.status);
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      clauses.push(
        '(report_code LIKE ? OR id LIKE ? OR related_invoice_id LIKE ? OR related_transaction_id LIKE ? OR title LIKE ? OR business_name LIKE ? OR terminal_id LIKE ?)'
      );
      params.push(q, q, q, q, q, q, q);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`
        SELECT id, report_code, source, license_id, business_id, business_name, store_id, terminal_id,
               db_identity_id, app_version, os_info, category, auto_category, severity, affected_module,
               related_invoice_id, related_transaction_id, title, description, error_message,
               status, assigned_to, internal_notes, resolution_notes, requested_extra_diagnostics,
               duplicate_of_id, (screenshot_data_url IS NOT NULL) as has_screenshot,
               (db_snapshot_json IS NOT NULL) as has_db_snapshot, (diagnostic_logs IS NOT NULL) as has_logs,
               created_at, updated_at
        FROM authority_support_issues
        ${whereSql}
        ORDER BY updated_at DESC
        LIMIT 250
      `)
      .all(...params) as any[];

    return rows.map((r) => ({
      id: r.id,
      reportCode: r.report_code,
      source: r.source,
      licenseId: r.license_id,
      businessId: r.business_id,
      businessName: r.business_name,
      storeId: r.store_id,
      terminalId: r.terminal_id,
      dbIdentityId: r.db_identity_id,
      appVersion: r.app_version,
      osInfo: r.os_info,
      category: r.category,
      autoCategory: r.auto_category,
      severity: r.severity,
      affectedModule: r.affected_module,
      relatedInvoiceId: r.related_invoice_id,
      relatedTransactionId: r.related_transaction_id,
      title: r.title,
      description: r.description,
      errorMessage: r.error_message,
      status: r.status,
      assignedTo: r.assigned_to,
      internalNotes: r.internal_notes,
      resolutionNotes: r.resolution_notes,
      requestedExtraDiagnostics: Boolean(r.requested_extra_diagnostics),
      duplicateOfId: r.duplicate_of_id,
      hasScreenshot: Boolean(r.has_screenshot),
      hasDbSnapshot: Boolean(r.has_db_snapshot),
      hasLogs: Boolean(r.has_logs),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public getIssueFullDetails(issueId: string): any | null {
    const r = this.db.prepare('SELECT * FROM authority_support_issues WHERE id = ? OR report_code = ?').get(issueId, issueId) as any;
    if (!r) return null;

    const timeline = this.db
      .prepare('SELECT * FROM authority_issue_timeline WHERE issue_id = ? ORDER BY created_at ASC')
      .all(r.id) as any[];

    const peerSnapshots = r.license_id
      ? (this.db
          .prepare(`
            SELECT id, report_code, terminal_id, db_identity_id, app_version, db_snapshot_json, created_at
            FROM authority_support_issues
            WHERE license_id = ? AND terminal_id != ? AND db_snapshot_json IS NOT NULL
            ORDER BY created_at DESC LIMIT 4
          `)
          .all(r.license_id, r.terminal_id) as any[])
      : [];

    return {
      id: r.id,
      reportCode: r.report_code,
      source: r.source,
      licenseId: r.license_id,
      businessId: r.business_id,
      businessName: r.business_name,
      storeId: r.store_id,
      terminalId: r.terminal_id,
      dbIdentityId: r.db_identity_id,
      appVersion: r.app_version,
      osInfo: r.os_info,
      category: r.category,
      autoCategory: r.auto_category,
      severity: r.severity,
      affectedModule: r.affected_module,
      relatedInvoiceId: r.related_invoice_id,
      relatedTransactionId: r.related_transaction_id,
      title: r.title,
      description: r.description,
      errorMessage: r.error_message,
      errorStack: r.error_stack,
      consentLevel: JSON.parse(r.consent_level_json || '{}'),
      dbSnapshot: r.db_snapshot_json ? JSON.parse(r.db_snapshot_json) : null,
      diagnosticLogs: r.diagnostic_logs,
      screenshotDataUrl: r.screenshot_data_url,
      stepsBreadcrumbs: JSON.parse(r.steps_breadcrumbs_json || '[]'),
      syncState: JSON.parse(r.sync_state_json || '{}'),
      status: r.status,
      assignedTo: r.assigned_to,
      internalNotes: r.internal_notes,
      resolutionNotes: r.resolution_notes,
      requestedExtraDiagnostics: Boolean(r.requested_extra_diagnostics),
      duplicateOfId: r.duplicate_of_id,
      timeline: timeline.map((t) => ({
        id: t.id,
        actor: t.actor,
        eventType: t.event_type,
        summary: t.summary,
        isInternal: Boolean(t.is_internal),
        createdAt: t.created_at
      })),
      peerTerminalSnapshots: peerSnapshots.map((p) => ({
        issueId: p.id,
        reportCode: p.report_code,
        terminalId: p.terminal_id,
        dbIdentityId: p.db_identity_id,
        appVersion: p.app_version,
        createdAt: p.created_at,
        dbSnapshot: JSON.parse(p.db_snapshot_json || '{}')
      })),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  public updateIssueByAdmin(
    issueId: string,
    dto: {
      status?: SupportIssueStatus;
      assignedTo?: string;
      internalNote?: string;
      resolutionNotes?: string;
      requestExtraDiagnostics?: boolean;
    },
    actor: string
  ): any {
    const existing = this.db.prepare('SELECT * FROM authority_support_issues WHERE id = ?').get(issueId) as any;
    if (!existing) throw new Error('Issue report not found.');

    const now = new Date().toISOString();
    const mergedInternalNotes = dto.internalNote
      ? `${existing.internal_notes ? `${existing.internal_notes}\n` : ''}[${now}] ${actor}: ${dto.internalNote.trim()}`
      : existing.internal_notes;

    const nextStatus =
      dto.status ||
      (dto.requestExtraDiagnostics ? 'AWAITING_DIAGNOSTIC_DATA' : existing.status);

    this.db
      .prepare(`
        UPDATE authority_support_issues
        SET status = ?,
            assigned_to = COALESCE(?, assigned_to),
            internal_notes = ?,
            resolution_notes = COALESCE(?, resolution_notes),
            requested_extra_diagnostics = ?,
            updated_at = ?
        WHERE id = ?
      `)
      .run(
        nextStatus,
        dto.assignedTo !== undefined ? dto.assignedTo : null,
        mergedInternalNotes || null,
        dto.resolutionNotes !== undefined ? dto.resolutionNotes : null,
        dto.requestExtraDiagnostics !== undefined ? (dto.requestExtraDiagnostics ? 1 : 0) : existing.requested_extra_diagnostics,
        now,
        issueId
      );

    if (dto.status && dto.status !== existing.status) {
      this.appendIssueTimeline(issueId, actor, 'STATUS_CHANGED', `Status updated from ${existing.status} to ${dto.status}`, false);
    }
    if (dto.assignedTo !== undefined && dto.assignedTo !== existing.assigned_to) {
      this.appendIssueTimeline(issueId, actor, 'ASSIGNED', `Assigned to ${dto.assignedTo || 'Unassigned'}`, true);
    }
    if (dto.internalNote) {
      this.appendIssueTimeline(issueId, actor, 'INTERNAL_NOTE', dto.internalNote.trim(), true);
    }
    if (dto.resolutionNotes) {
      this.appendIssueTimeline(issueId, actor, 'RESOLUTION_PUBLISHED', `Customer resolution instructions sent: ${dto.resolutionNotes.trim()}`, false);
    }
    if (dto.requestExtraDiagnostics) {
      this.appendIssueTimeline(issueId, actor, 'DIAGNOSTICS_REQUESTED', 'Requested additional database state snapshot from customer POS terminal.', false);
    }

    return this.getIssueFullDetails(issueId);
  }

  public deleteSupportIssue(
    idOrReportCode: string,
    deletedBy: string = 'SUPER_ADMIN'
  ): { deleted: boolean; record: any | null } {
    const clean = String(idOrReportCode || '').trim();
    if (!clean) return { deleted: false, record: null };

    const row = this.db
      .prepare('SELECT id, report_code, license_id, terminal_id, category, severity, title FROM authority_support_issues WHERE id = ? OR report_code = ? LIMIT 1')
      .get(clean, clean) as any;
    if (!row) {
      return { deleted: false, record: null };
    }

    const now = new Date().toISOString();
    this.db.prepare('DELETE FROM authority_issue_timeline WHERE issue_id = ?').run(row.id);
    this.db.prepare('DELETE FROM authority_support_issues WHERE id = ?').run(row.id);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO authority_deleted_support_issues (id, deleted_by, deleted_at) VALUES (?, ?, ?)`
      )
      .run(row.id, deletedBy, now);
    if (row.report_code && row.report_code !== row.id) {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO authority_deleted_support_issues (id, deleted_by, deleted_at) VALUES (?, ?, ?)`
        )
        .run(row.report_code, deletedBy, now);
    }

    return {
      deleted: true,
      record: {
        id: row.id,
        reportCode: row.report_code,
        licenseId: row.license_id,
        terminalId: row.terminal_id,
        category: row.category,
        severity: row.severity,
        title: row.title
      }
    };
  }

  public bulkDeleteSupportIssues(
    ids: string[],
    deletedBy: string = 'SUPER_ADMIN'
  ): { deletedCount: number; deletedIds: string[] } {
    const uniqueIds = Array.from(
      new Set((ids || []).map((id) => String(id || '').trim()).filter(Boolean))
    );
    const deletedIds: string[] = [];
    for (const id of uniqueIds) {
      const res = this.deleteSupportIssue(id, deletedBy);
      if (res.deleted && res.record?.id) {
        deletedIds.push(res.record.id);
      }
    }
    return { deletedCount: deletedIds.length, deletedIds };
  }

  public getTerminalPollPayload(licenseId: string, deviceId: string): {
    issueUpdates: any[];
    pendingDiagnosticGrants: any[];
    pendingDbRepairs: any[];
  } {
    const issueRows = this.db
      .prepare(`
        SELECT id, status, resolution_notes, requested_extra_diagnostics, updated_at
        FROM authority_support_issues
        WHERE license_id = ? AND (terminal_id = ? OR terminal_id = '')
        ORDER BY updated_at DESC LIMIT 50
      `)
      .all(licenseId, deviceId) as any[];

    const nowIso = new Date().toISOString();
    this.db
      .prepare(`UPDATE authority_remote_diagnostic_grants SET status = 'EXPIRED' WHERE status = 'PENDING' AND expires_at < ?`)
      .run(nowIso);
    this.db
      .prepare(`UPDATE authority_remote_db_repairs SET status = 'EXPIRED', updated_at = ? WHERE status = 'QUEUED' AND expires_at < ?`)
      .run(nowIso, nowIso);

    const grantRows = this.db
      .prepare(`
        SELECT signed_grant_json FROM authority_remote_diagnostic_grants
        WHERE license_id = ? AND device_id = ? AND status = 'PENDING' AND expires_at >= ?
        ORDER BY created_at ASC LIMIT 5
      `)
      .all(licenseId, deviceId, nowIso) as any[];

    const repairRows = this.db
      .prepare(`
        SELECT r.signed_repair_json
        FROM authority_remote_db_repair_deliveries d
        JOIN authority_remote_db_repairs r ON d.repair_id = r.repair_id
        WHERE d.license_id = ? AND d.device_id = ? AND d.status = 'QUEUED' AND r.expires_at >= ?
        ORDER BY r.created_at ASC LIMIT 3
      `)
      .all(licenseId, deviceId, nowIso) as any[];

    return {
      issueUpdates: issueRows.map((r) => ({
        id: r.id,
        status: r.status,
        resolutionNotes: r.resolution_notes,
        requestedExtraDiagnostics: Boolean(r.requested_extra_diagnostics),
        updatedAt: r.updated_at
      })),
      pendingDiagnosticGrants: grantRows.map((g) => JSON.parse(g.signed_grant_json)),
      pendingDbRepairs: repairRows.map((r) => JSON.parse(r.signed_repair_json))
    };
  }

  public ingestSecurityViolations(
    events: any[],
    fallbackCtx: { licenseId?: string; businessId?: string; terminalId?: string; clientIp?: string }
  ): number {
    const now = new Date().toISOString();
    let count = 0;
    const isTombstonedStmt = this.db.prepare(
      'SELECT 1 FROM authority_deleted_security_violations WHERE id = ?'
    );
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO authority_security_violations (
        id, license_id, business_id, terminal_id, app_version, violation_type,
        severity, message, details_json, client_ip, created_at, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ev of events) {
      if (!ev || !ev.violationType) continue;
      const evId = ev.id || `sec_${crypto.randomBytes(8).toString('hex')}`;
      if (ev.id && isTombstonedStmt.get(ev.id)) {
        continue;
      }
      stmt.run(
        evId,
        ev.licenseId || fallbackCtx.licenseId || '',
        ev.businessId || fallbackCtx.businessId || '',
        ev.terminalId || fallbackCtx.terminalId || '',
        ev.appVersion || '1.0.0',
        ev.violationType,
        ev.severity || 'HIGH',
        ev.message || ev.violationType,
        JSON.stringify(ev.details || {}),
        fallbackCtx.clientIp || null,
        ev.createdAt || now,
        now
      );
      count++;
    }
    return count;
  }

  public listSecurityViolations(licenseId?: string): any[] {
    // Strictly read-only query: viewing/reading security violations NEVER mutates or deletes records
    const rows = licenseId
      ? (this.db.prepare('SELECT * FROM authority_security_violations WHERE license_id = ? ORDER BY received_at DESC LIMIT 200').all(licenseId) as any[])
      : (this.db.prepare('SELECT * FROM authority_security_violations ORDER BY received_at DESC LIMIT 200').all() as any[]);
    return rows.map((r) => ({
      id: r.id,
      licenseId: r.license_id,
      businessId: r.business_id,
      terminalId: r.terminal_id,
      appVersion: r.app_version,
      violationType: r.violation_type,
      severity: r.severity,
      message: r.message,
      details: JSON.parse(r.details_json || '{}'),
      clientIp: r.client_ip,
      createdAt: r.created_at,
      receivedAt: r.received_at
    }));
  }

  public deleteSecurityViolation(id: string, deletedBy: string): { deleted: boolean; record: any | null } {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { deleted: false, record: null };

    const existing = this.db
      .prepare('SELECT * FROM authority_security_violations WHERE id = ?')
      .get(cleanId) as any;
    if (!existing) {
      return { deleted: false, record: null };
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT OR REPLACE INTO authority_deleted_security_violations (id, deleted_by, deleted_at) VALUES (?, ?, ?)'
      )
      .run(cleanId, deletedBy || 'SUPER_ADMIN', now);
    const res = this.db
      .prepare('DELETE FROM authority_security_violations WHERE id = ?')
      .run(cleanId);

    return {
      deleted: Number(res.changes || 0) > 0,
      record: {
        id: existing.id,
        licenseId: existing.license_id,
        terminalId: existing.terminal_id,
        violationType: existing.violation_type,
        severity: existing.severity,
        message: existing.message
      }
    };
  }

  public bulkDeleteSecurityViolations(ids: string[], deletedBy: string): { deletedCount: number; deletedIds: string[] } {
    const deletedIds: string[] = [];
    for (const rawId of ids || []) {
      const out = this.deleteSecurityViolation(rawId, deletedBy);
      if (out.deleted) {
        deletedIds.push(String(rawId).trim());
      }
    }
    return {
      deletedCount: deletedIds.length,
      deletedIds
    };
  }

  public ingestSyncConflicts(
    conflicts: any[],
    fallbackCtx: { licenseId?: string; businessId?: string; terminalId?: string }
  ): number {
    const now = new Date().toISOString();
    let count = 0;
    const stmt = this.db.prepare(`
      INSERT INTO authority_sync_conflicts (
        id, license_id, business_id, store_id, terminal_id, product_id, variant_id,
        product_name, variant_name, sku, original_stock, total_sold_qty, discrepancy_qty,
        synchronized_stock, conflicting_transactions_json, status, recommended_resolution,
        admin_decision, resolution_action, resolved_stock_qty, resolved_by_name, resolved_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        total_sold_qty = excluded.total_sold_qty,
        discrepancy_qty = excluded.discrepancy_qty,
        synchronized_stock = excluded.synchronized_stock,
        conflicting_transactions_json = excluded.conflicting_transactions_json,
        status = excluded.status,
        admin_decision = COALESCE(excluded.admin_decision, authority_sync_conflicts.admin_decision),
        resolution_action = COALESCE(excluded.resolution_action, authority_sync_conflicts.resolution_action),
        resolved_stock_qty = COALESCE(excluded.resolved_stock_qty, authority_sync_conflicts.resolved_stock_qty),
        resolved_by_name = COALESCE(excluded.resolved_by_name, authority_sync_conflicts.resolved_by_name),
        resolved_at = COALESCE(excluded.resolved_at, authority_sync_conflicts.resolved_at),
        updated_at = excluded.updated_at
    `);

    for (const c of conflicts) {
      if (!c || !c.id) continue;
      stmt.run(
        c.id,
        c.licenseId || fallbackCtx.licenseId || '',
        c.businessId || fallbackCtx.businessId || '',
        c.storeId || '',
        fallbackCtx.terminalId || '',
        c.productId,
        c.variantId || null,
        c.productName || 'Product',
        c.variantName || null,
        c.sku || 'SKU',
        Number(c.originalStock || 0),
        Number(c.totalSoldQty || 0),
        Number(c.discrepancyQty || 0),
        Number(c.synchronizedStock || 0),
        JSON.stringify(c.conflictingTransactions || []),
        c.status || 'OPEN',
        c.recommendedResolution || null,
        c.adminDecision || null,
        c.resolutionAction || null,
        c.resolvedStockQty ?? null,
        c.resolvedByName || null,
        c.resolvedAt || null,
        c.createdAt || now,
        c.updatedAt || now
      );
      count++;
    }
    return count;
  }

  public listSyncConflicts(licenseId?: string): any[] {
    const rows = licenseId
      ? (this.db.prepare('SELECT * FROM authority_sync_conflicts WHERE license_id = ? ORDER BY updated_at DESC LIMIT 200').all(licenseId) as any[])
      : (this.db.prepare('SELECT * FROM authority_sync_conflicts ORDER BY updated_at DESC LIMIT 200').all() as any[]);
    return rows.map((r) => ({
      id: r.id,
      licenseId: r.license_id,
      businessId: r.business_id,
      storeId: r.store_id,
      terminalId: r.terminal_id,
      productId: r.product_id,
      variantId: r.variant_id,
      productName: r.product_name,
      variantName: r.variant_name,
      sku: r.sku,
      originalStock: r.original_stock,
      totalSoldQty: r.total_sold_qty,
      discrepancyQty: r.discrepancy_qty,
      synchronizedStock: r.synchronized_stock,
      conflictingTransactions: JSON.parse(r.conflicting_transactions_json || '[]'),
      status: r.status,
      recommendedResolution: r.recommended_resolution,
      adminDecision: r.admin_decision,
      resolutionAction: r.resolution_action,
      resolvedStockQty: r.resolved_stock_qty,
      resolvedByName: r.resolved_by_name,
      resolvedAt: r.resolved_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public ingestBackupEvents(
    events: any[],
    fallbackCtx: { licenseId?: string; businessId?: string; dbIdentityId?: string; terminalId?: string }
  ): number {
    const now = new Date().toISOString();
    let count = 0;
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO authority_backup_telemetry (
        id, license_id, business_id, db_identity_id, terminal_id, action_type,
        backup_id, reason, app_version, size_bytes, sha256, status, details_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const b of events) {
      if (!b || !b.actionType) continue;
      stmt.run(
        b.id || `bkt_${crypto.randomBytes(8).toString('hex')}`,
        b.licenseId || fallbackCtx.licenseId || '',
        b.businessId || fallbackCtx.businessId || '',
        b.dbIdentityId || fallbackCtx.dbIdentityId || '',
        b.terminalId || fallbackCtx.terminalId || '',
        b.actionType,
        b.backupId || null,
        b.reason || null,
        b.appVersion || '1.0.0',
        b.sizeBytes ?? null,
        b.sha256 || null,
        b.status || 'SUCCESS',
        JSON.stringify(b.details || {}),
        b.createdAt || now
      );
      count++;
    }
    return count;
  }

  public listBackupTelemetry(licenseId?: string): any[] {
    const rows = licenseId
      ? (this.db.prepare('SELECT * FROM authority_backup_telemetry WHERE license_id = ? ORDER BY created_at DESC LIMIT 200').all(licenseId) as any[])
      : (this.db.prepare('SELECT * FROM authority_backup_telemetry ORDER BY created_at DESC LIMIT 200').all() as any[]);
    return rows.map((r) => ({
      id: r.id,
      licenseId: r.license_id,
      businessId: r.business_id,
      dbIdentityId: r.db_identity_id,
      terminalId: r.terminal_id,
      actionType: r.action_type,
      backupId: r.backup_id,
      reason: r.reason,
      appVersion: r.app_version,
      sizeBytes: r.size_bytes,
      sha256: r.sha256,
      status: r.status,
      details: JSON.parse(r.details_json || '{}'),
      createdAt: r.created_at
    }));
  }

  // ===========================================================================
  // Remote Full Decrypted SQLite Pull & Visual Table Explorer
  // ===========================================================================

  public saveRemoteDiagnosticGrant(signedGrant: { kid: string; payload: any; signature: string }): any {
    const p = signedGrant.payload;
    this.db
      .prepare(`
        INSERT INTO authority_remote_diagnostic_grants (
          grant_id, license_id, device_id, grant_mode, allowed_tables_json, read_only, reason,
          issued_by, kid, signed_grant_json, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
      `)
      .run(
        p.grantId,
        p.licenseId,
        p.deviceId,
        p.grantMode || 'FULL_SQLITE_PULL',
        JSON.stringify(p.allowedTables || []),
        p.readOnly ? 1 : 0,
        p.reason,
        p.issuedBy,
        signedGrant.kid,
        JSON.stringify(signedGrant),
        p.expiresAt,
        p.issuedAt
      );
    return this.getRemoteDiagnosticGrant(p.grantId);
  }

  public fulfillRemoteDiagnosticGrant(grantId: string, responsePayload: any): boolean {
    const existing = this.db
      .prepare('SELECT * FROM authority_remote_diagnostic_grants WHERE grant_id = ?')
      .get(grantId) as any;
    if (!existing) return false;

    let hasSqlite = 0;
    let sqliteSize: number | null = null;
    let sqliteSha256: string | null = null;

    if (typeof responsePayload?.sqliteBase64 === 'string' && responsePayload.sqliteBase64.length > 0) {
      const rawBuf = Buffer.from(responsePayload.sqliteBase64, 'base64');
      const normalized = normalizeSqliteBufferForMemory(rawBuf);
      sqliteSha256 = crypto.createHash('sha256').update(normalized).digest('hex');
      if (responsePayload.sqliteSha256 && responsePayload.sqliteSha256.toLowerCase() !== sqliteSha256) {
        // Note: if WAL bytes 18-19 were normalized from 2->1, verify against rawBuf hash first
        const rawSha = crypto.createHash('sha256').update(rawBuf).digest('hex');
        if (responsePayload.sqliteSha256.toLowerCase() !== rawSha) {
          throw new Error('Uploaded SQLite image failed SHA-256 transport integrity check.');
        }
      }
      this.saveBinaryBlob(`grant_${grantId}`, normalized);
      hasSqlite = 1;
      sqliteSize = normalized.length;
    }

    // Strip huge sqliteBase64 from JSON column so SQLite row stays fast & compact
    const cleanMetaPayload = { ...responsePayload };
    delete cleanMetaPayload.sqliteBase64;

    this.db
      .prepare(`
        UPDATE authority_remote_diagnostic_grants
        SET status = 'FULFILLED',
            fulfilled_at = ?,
            response_payload_json = ?,
            has_sqlite_binary = ?,
            sqlite_size_bytes = ?,
            sqlite_sha256 = ?
        WHERE grant_id = ?
      `)
      .run(
        new Date().toISOString(),
        JSON.stringify(cleanMetaPayload || {}),
        hasSqlite,
        sqliteSize,
        sqliteSha256,
        grantId
      );
    return true;
  }

  private mapGrantRow(r: any) {
    return {
      grantId: r.grant_id,
      licenseId: r.license_id,
      deviceId: r.device_id,
      grantMode: r.grant_mode || 'SCOPED_TABLES',
      allowedTables: JSON.parse(r.allowed_tables_json || '[]'),
      readOnly: Boolean(r.read_only),
      reason: r.reason,
      issuedBy: r.issued_by,
      status: r.status,
      expiresAt: r.expires_at,
      fulfilledAt: r.fulfilled_at,
      hasSqliteBinary: Boolean(r.has_sqlite_binary),
      sqliteSizeBytes: r.sqlite_size_bytes ?? null,
      sqliteSha256: r.sqlite_sha256 ?? null,
      responsePayload: r.response_payload_json ? JSON.parse(r.response_payload_json) : null,
      createdAt: r.created_at
    };
  }

  public getRemoteDiagnosticGrant(grantId: string): any | null {
    const r = this.db.prepare('SELECT * FROM authority_remote_diagnostic_grants WHERE grant_id = ?').get(grantId) as any;
    return r ? this.mapGrantRow(r) : null;
  }

  public listRemoteDiagnosticGrants(licenseId?: string): any[] {
    const rows = licenseId
      ? (this.db.prepare('SELECT * FROM authority_remote_diagnostic_grants WHERE license_id = ? ORDER BY created_at DESC LIMIT 100').all(licenseId) as any[])
      : (this.db.prepare('SELECT * FROM authority_remote_diagnostic_grants ORDER BY created_at DESC LIMIT 100').all() as any[]);
    return rows.map((r) => this.mapGrantRow(r));
  }

  public getGrantSqliteBuffer(grantId: string): { buffer: Buffer; grant: any } | null {
    const grant = this.getRemoteDiagnosticGrant(grantId);
    if (!grant || !grant.hasSqliteBinary) return null;
    const buf = this.readBinaryBlob(`grant_${grantId}`);
    if (!buf) return null;
    return { buffer: buf, grant };
  }

  /**
   * Builds a clean, structured spreadsheet-style table preview for the Authority Portal UI
   * so Super Admin can browse AND inline-edit real columns & rows visually without downloading any file.
   */
  public inspectGrantTablesStructured(grantId: string): {
    grantId: string;
    hasSqliteBinary: boolean;
    sqliteSizeBytes: number | null;
    dbIdentityId: string | null;
    databaseIntegrity: any;
    tables: Array<{
      name: string;
      totalCount: number;
      primaryKeyColumn: string | null;
      editable: boolean;
      columns: string[];
      rows: Record<string, unknown>[];
    }>;
  } | null {
    const NON_EDITABLE_SYSTEM_TABLES = new Set(['integrity_audit_chain', 'schema_migrations']);
    const inferPk = (cols: string[], pragmaCols?: Array<{ name: string; pk?: number }>): string | null => {
      const pragmaPk = pragmaCols?.find((c) => Number(c.pk || 0) === 1)?.name;
      if (pragmaPk) return pragmaPk;
      for (const candidate of ['id', 'trace_id', 'grant_id', 'repair_id', 'store_id', 'key', 'seq']) {
        if (cols.includes(candidate)) return candidate;
      }
      return cols[0] || null;
    };

    const grant = this.getRemoteDiagnosticGrant(grantId);
    if (!grant) return null;

    if (grant.hasSqliteBinary) {
      const buf = this.readBinaryBlob(`grant_${grantId}`);
      if (buf) {
        const mem = new DatabaseSync(':memory:');
        try {
          mem.deserialize(normalizeSqliteBufferForMemory(buf));
          const tblRows = mem
            .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`)
            .all() as Array<{ name: string }>;

          const tables: Array<{
            name: string;
            totalCount: number;
            primaryKeyColumn: string | null;
            editable: boolean;
            columns: string[];
            rows: Record<string, unknown>[];
          }> = [];
          for (const { name } of tblRows) {
            if (!/^[a-zA-Z0-9_]+$/.test(name)) continue;
            try {
              const cnt = Number((mem.prepare(`SELECT COUNT(*) as c FROM ${name}`).get() as any)?.c || 0);
              const colInfo = mem.prepare(`PRAGMA table_info(${name})`).all() as Array<{ name: string; pk?: number }>;
              const columns = colInfo.map((c) => c.name);
              const primaryKeyColumn = inferPk(columns, colInfo);
              let rawRows: Record<string, unknown>[];
              try {
                rawRows = mem
                  .prepare(`SELECT rowid AS _bmt_rowid, * FROM ${name} ORDER BY rowid DESC LIMIT 200`)
                  .all() as Record<string, unknown>[];
              } catch {
                rawRows = mem.prepare(`SELECT * FROM ${name} LIMIT 200`).all() as Record<string, unknown>[];
              }
              const safeRows = rawRows.map((row) => {
                const copy: Record<string, unknown> = {};
                for (const [k, v] of Object.entries(row)) {
                  copy[k] = /^(pin_hash|password_hash|salt)$/i.test(k) && v ? '[HASHED]' : v;
                }
                return copy;
              });
              tables.push({
                name,
                totalCount: cnt,
                primaryKeyColumn,
                editable: !NON_EDITABLE_SYSTEM_TABLES.has(name),
                columns,
                rows: safeRows
              });
            } catch {
              // Skip unreadable virtual/system table
            }
          }
          return {
            grantId,
            hasSqliteBinary: true,
            sqliteSizeBytes: grant.sqliteSizeBytes,
            dbIdentityId: grant.responsePayload?.dbIdentityId || null,
            databaseIntegrity: grant.responsePayload?.databaseIntegrity || { valid: true },
            tables
          };
        } finally {
          mem.close();
        }
      }
    }

    // Fallback for SCOPED_TABLES JSON payload (still supports inline cell editing via BILLMATE-DB-CELL-PATCH-V1!)
    const rawTables = grant.responsePayload?.tables || {};
    const tables = Object.entries(rawTables).map(([name, rowsVal]) => {
      const rows = Array.isArray(rowsVal) ? (rowsVal as Record<string, unknown>[]) : [];
      const columns = rows.length > 0 ? Object.keys(rows[0]).filter((c) => c !== '_bmt_rowid') : [];
      const primaryKeyColumn = inferPk(columns);
      return {
        name,
        totalCount: rows.length,
        primaryKeyColumn,
        editable: !NON_EDITABLE_SYSTEM_TABLES.has(name) && Boolean(primaryKeyColumn),
        columns,
        rows
      };
    });

    return {
      grantId,
      hasSqliteBinary: false,
      sqliteSizeBytes: null,
      dbIdentityId: grant.responsePayload?.dbIdentityId || null,
      databaseIntegrity: grant.responsePayload?.databaseIntegrity || null,
      tables
    };
  }

  /**
   * Applies inline row/cell edits submitted directly from the Portal's Browse Tables editor:
   * - If the grant holds a full decrypted .sqlite image (`hasSqliteBinary === true`), mutates the SQLite
   *   database directly on the VPS inside an ACID transaction, validates `PRAGMA quick_check` + license ownership,
   *   updates the stored grant snapshot so Browse Tables shows the saved edits immediately, and returns the
   *   validated full SQLite bytes ready to sign as `BILLMATE-DB-REPAIR-V1`.
   * - If the grant holds a scoped JSON table preview (`hasSqliteBinary === false`), validates & sanitizes the
   *   parameterized row mutations, updates the stored JSON preview, and returns `mode: 'CELL_PATCH'` ready to
   *   sign as `BILLMATE-DB-CELL-PATCH-V1`.
   */
  public applyInlineMutationsToGrant(
    grantId: string,
    rawMutations: Array<{
      op: 'UPDATE' | 'DELETE';
      table: string;
      rowid?: number;
      matchColumn?: string;
      matchValue?: string | number | null;
      changes?: Record<string, string | number | null>;
    }>
  ):
    | {
        mode: 'FULL_SQLITE_REPAIR';
        grant: any;
        normalizedBytes: Buffer;
        sha256: string;
        sizeBytes: number;
        tableCounts: Record<string, number>;
        appliedCount: number;
      }
    | {
        mode: 'CELL_PATCH';
        grant: any;
        sanitizedMutations: Array<{
          op: 'UPDATE' | 'DELETE';
          table: string;
          matchColumn: string;
          matchValue: string | number | null;
          changes?: Record<string, string | number | null>;
        }>;
        appliedCount: number;
      } {
    const BLOCKED_TABLES = new Set(['integrity_audit_chain', 'schema_migrations']);
    const IDENT_RE = /^[a-zA-Z0-9_]+$/;

    const grant = this.getRemoteDiagnosticGrant(grantId);
    if (!grant) {
      const err: any = new Error(`Diagnostic grant '${grantId}' not found.`);
      err.code = 'GRANT_NOT_FOUND';
      throw err;
    }
    if (!Array.isArray(rawMutations) || rawMutations.length === 0) {
      const err: any = new Error('At least one cell edit or row deletion is required.');
      err.code = 'EMPTY_MUTATIONS';
      throw err;
    }

    if (grant.hasSqliteBinary) {
      const buf = this.readBinaryBlob(`grant_${grantId}`);
      if (!buf) {
        const err: any = new Error('Stored SQLite image could not be loaded for this grant.');
        err.code = 'SQLITE_BINARY_NOT_AVAILABLE';
        throw err;
      }

      const mem = new DatabaseSync(':memory:');
      let mutatedBytes: Buffer;
      let appliedCount = 0;
      const nowIso = new Date().toISOString();

      try {
        mem.deserialize(normalizeSqliteBufferForMemory(buf));
        mem.exec('BEGIN IMMEDIATE;');
        try {
          for (const mut of rawMutations) {
            if (!mut || !IDENT_RE.test(mut.table || '') || mut.table.startsWith('sqlite_') || BLOCKED_TABLES.has(mut.table)) {
              throw new Error(`Table "${mut?.table || ''}" cannot be modified inline.`);
            }
            const colInfo = mem.prepare(`PRAGMA table_info(${mut.table})`).all() as Array<{ name: string; type?: string }>;
            if (colInfo.length === 0) {
              throw new Error(`Table "${mut.table}" does not exist in customer SQLite database.`);
            }
            const validCols = new Map(colInfo.map((c) => [c.name, (c.type || '').toUpperCase()]));

            const hasValidRowId = typeof mut.rowid === 'number' && Number.isFinite(mut.rowid);
            const hasValidMatchCol = Boolean(mut.matchColumn && IDENT_RE.test(mut.matchColumn) && validCols.has(mut.matchColumn));
            if (!hasValidRowId && !hasValidMatchCol) {
              throw new Error(`Row identifier (rowid or valid primary key) is required to update "${mut.table}".`);
            }

            const whereSql = hasValidRowId
              ? 'rowid = ?'
              : mut.matchValue === null
                ? `${mut.matchColumn} IS NULL`
                : `${mut.matchColumn} = ?`;
            const whereArgs = hasValidRowId
              ? [mut.rowid!]
              : mut.matchValue === null
                ? []
                : [mut.matchValue!];

            if (mut.op === 'DELETE') {
              const delRes = mem.prepare(`DELETE FROM ${mut.table} WHERE ${whereSql}`).run(...whereArgs);
              appliedCount += Number(delRes.changes || 0);
              continue;
            }

            const rawChanges = mut.changes || {};
            const setClauses: string[] = [];
            const setValues: Array<string | number | null> = [];

            for (const [col, rawVal] of Object.entries(rawChanges)) {
              if (col === '_bmt_rowid') continue;
              if (!IDENT_RE.test(col) || !validCols.has(col)) {
                throw new Error(`Column "${col}" does not exist on table "${mut.table}".`);
              }
              // Never overwrite a masked password/PIN hash with the UI placeholder '[HASHED]' or '[REDACTED]'
              if (rawVal === '[HASHED]' || rawVal === '[REDACTED]') {
                continue;
              }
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

            const updRes = mem
              .prepare(`UPDATE ${mut.table} SET ${setClauses.join(', ')} WHERE ${whereSql}`)
              .run(...setValues, ...whereArgs);
            appliedCount += Number(updRes.changes || 0);
          }
          mem.exec('COMMIT;');
        } catch (txErr) {
          try { mem.exec('ROLLBACK;'); } catch { /* ignore */ }
          throw txErr;
        }
        mutatedBytes = Buffer.from(mem.serialize());
      } finally {
        mem.close();
      }

      const validated = this.validateUploadedRepairSqlite(mutatedBytes, grant.licenseId);
      // Persist updated SQLite image back onto the grant so reopening Browse Tables reflects the edits right away!
      this.saveBinaryBlob(`grant_${grantId}`, validated.normalizedBytes);
      this.db
        .prepare('UPDATE authority_remote_diagnostic_grants SET sqlite_size_bytes = ?, sqlite_sha256 = ? WHERE grant_id = ?')
        .run(validated.sizeBytes, validated.sha256, grantId);

      return {
        mode: 'FULL_SQLITE_REPAIR',
        grant,
        normalizedBytes: validated.normalizedBytes,
        sha256: validated.sha256,
        sizeBytes: validated.sizeBytes,
        tableCounts: validated.tableCounts,
        appliedCount
      };
    }

    // Scoped JSON preview mode (no full .sqlite binary stored on grant -> validate & build signed BILLMATE-DB-CELL-PATCH-V1)
    const sanitizedMutations: Array<{
      op: 'UPDATE' | 'DELETE';
      table: string;
      matchColumn: string;
      matchValue: string | number | null;
      changes?: Record<string, string | number | null>;
    }> = [];

    const updatedPayload = grant.responsePayload ? JSON.parse(JSON.stringify(grant.responsePayload)) : { tables: {} };
    if (!updatedPayload.tables) updatedPayload.tables = {};

    for (const mut of rawMutations) {
      if (!mut || !IDENT_RE.test(mut.table || '') || mut.table.startsWith('sqlite_') || BLOCKED_TABLES.has(mut.table)) {
        throw new Error(`Table "${mut?.table || ''}" cannot be modified inline.`);
      }
      if (!mut.matchColumn || !IDENT_RE.test(mut.matchColumn) || mut.matchValue === undefined || mut.matchValue === '') {
        throw new Error(`Primary key column is required to patch table "${mut.table}".`);
      }

      if (mut.op === 'DELETE') {
        sanitizedMutations.push({
          op: 'DELETE',
          table: mut.table,
          matchColumn: mut.matchColumn,
          matchValue: mut.matchValue
        });
        if (Array.isArray(updatedPayload.tables[mut.table])) {
          updatedPayload.tables[mut.table] = updatedPayload.tables[mut.table].filter(
            (r: any) => String(r?.[mut.matchColumn!]) !== String(mut.matchValue)
          );
        }
        continue;
      }

      const cleanChanges: Record<string, string | number | null> = {};
      for (const [col, rawVal] of Object.entries(mut.changes || {})) {
        if (col === '_bmt_rowid') continue;
        if (!IDENT_RE.test(col)) {
          throw new Error(`Invalid column identifier "${col}".`);
        }
        if (rawVal === '[HASHED]' || rawVal === '[REDACTED]') continue;
        if (typeof rawVal === 'string' && rawVal.trim().toUpperCase() === 'NULL') {
          cleanChanges[col] = null;
        } else if (typeof rawVal === 'string' && rawVal.trim() !== '' && /^-?\d+(\.\d+)?$/.test(rawVal.trim()) && /(_cents|_qty|_stock|_count|_points|^is_|^has_|^prevent_)/.test(col)) {
          cleanChanges[col] = Number(rawVal.trim());
        } else {
          cleanChanges[col] = rawVal as any;
        }
      }
      if (Object.keys(cleanChanges).length === 0) continue;

      sanitizedMutations.push({
        op: 'UPDATE',
        table: mut.table,
        matchColumn: mut.matchColumn,
        matchValue: mut.matchValue,
        changes: cleanChanges
      });

      if (Array.isArray(updatedPayload.tables[mut.table])) {
        updatedPayload.tables[mut.table] = updatedPayload.tables[mut.table].map((r: any) =>
          String(r?.[mut.matchColumn!]) === String(mut.matchValue) ? { ...r, ...cleanChanges } : r
        );
      }
    }

    if (sanitizedMutations.length === 0) {
      throw new Error('No valid editable cell changes were submitted.');
    }

    this.db
      .prepare('UPDATE authority_remote_diagnostic_grants SET response_payload_json = ? WHERE grant_id = ?')
      .run(JSON.stringify(updatedPayload), grantId);

    return {
      mode: 'CELL_PATCH',
      grant,
      sanitizedMutations,
      appliedCount: sanitizedMutations.length
    };
  }

  // ===========================================================================
  // Authoritative Repaired SQLite Validation & Multi-Terminal Push Delivery
  // ===========================================================================

  public validateUploadedRepairSqlite(
    rawSqliteBuffer: Buffer,
    expectedLicenseId: string
  ): {
    normalizedBytes: Buffer;
    sha256: string;
    sizeBytes: number;
    tableCounts: Record<string, number>;
  } {
    const normalizedBytes = normalizeSqliteBufferForMemory(rawSqliteBuffer);
    const sandbox = new DatabaseSync(':memory:');
    try {
      sandbox.deserialize(normalizedBytes);
      const qc = sandbox.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
      if (!qc || qc.quick_check !== 'ok') {
        const err: any = new Error(`Uploaded SQLite database failed PRAGMA quick_check (${qc?.quick_check || 'corrupted'}).`);
        err.code = 'SQLITE_CORRUPT';
        throw err;
      }

      const requiredTables = ['stores', 'products', 'sales'];
      for (const reqTbl of requiredTables) {
        const exists = sandbox
          .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`)
          .get(reqTbl) as any;
        if (!exists) {
          const err: any = new Error(`Uploaded SQLite database is missing core BillMate POS table "${reqTbl}".`);
          err.code = 'INVALID_BILLMATE_SCHEMA';
          throw err;
        }
      }

      // Guardrail: prevent accidentally uploading Customer A's .sqlite file to Customer B's license!
      const hasVaultId = sandbox
        .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='vault_identity'`)
        .get() as any;
      if (hasVaultId) {
        const vi = sandbox.prepare('SELECT license_id FROM vault_identity WHERE id = 1').get() as any;
        if (vi?.license_id && vi.license_id !== expectedLicenseId) {
          const err: any = new Error(
            `Safety Block: Uploaded SQLite file belongs to license "${vi.license_id}", not target license "${expectedLicenseId}". Upload aborted to prevent cross-business overwrite.`
          );
          err.code = 'DB_OWNERSHIP_MISMATCH';
          throw err;
        }
      } else {
        const matchStore = sandbox
          .prepare('SELECT COUNT(*) as c FROM stores WHERE license_id = ?')
          .get(expectedLicenseId) as any;
        const foreignStore = sandbox
          .prepare(`SELECT license_id FROM stores WHERE license_id != '' AND license_id != ? LIMIT 1`)
          .get(expectedLicenseId) as any;
        if (Number(matchStore?.c || 0) === 0 && foreignStore?.license_id) {
          const err: any = new Error(
            `Safety Block: Uploaded SQLite file stores belong to license "${foreignStore.license_id}", not "${expectedLicenseId}".`
          );
          err.code = 'DB_OWNERSHIP_MISMATCH';
          throw err;
        }
      }

      const tableCounts: Record<string, number> = {};
      for (const t of ['stores', 'products', 'sales', 'customers', 'users']) {
        try {
          tableCounts[t] = Number((sandbox.prepare(`SELECT COUNT(*) as c FROM ${t}`).get() as any)?.c || 0);
        } catch {
          tableCounts[t] = 0;
        }
      }

      const sha256 = crypto.createHash('sha256').update(normalizedBytes).digest('hex');
      return {
        normalizedBytes,
        sha256,
        sizeBytes: normalizedBytes.length,
        tableCounts
      };
    } finally {
      sandbox.close();
    }
  }

  public saveRemoteDbRepair(params: {
    signedRepair: { kid: string; payload: any; signature: string };
    normalizedSqliteBytes?: Buffer;
    targetDeviceIds: string[];
    tableCounts: Record<string, number>;
    sourceGrantId?: string;
  }): any {
    const p = params.signedRepair.payload;
    const now = new Date().toISOString();
    if (params.normalizedSqliteBytes) {
      this.saveBinaryBlob(`repair_${p.repairId}`, params.normalizedSqliteBytes);
    }

    this.db
      .prepare(`
        INSERT INTO authority_remote_db_repairs (
          repair_id, license_id, target_device_id, scope, source_grant_id, sha256, size_bytes,
          preserve_recent_tx, reason, issued_by, kid, signed_repair_json, table_counts_json,
          status, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?)
      `)
      .run(
        p.repairId,
        p.licenseId,
        p.targetDeviceId,
        p.scope,
        params.sourceGrantId || null,
        p.sha256,
        p.sizeBytes,
        p.preserveRecentTransactions ? 1 : 0,
        p.reason,
        p.issuedBy,
        params.signedRepair.kid,
        JSON.stringify(params.signedRepair),
        JSON.stringify(params.tableCounts || {}),
        p.expiresAt,
        p.issuedAt,
        now
      );

    const uniqueDevices = Array.from(new Set(params.targetDeviceIds.filter(Boolean)));
    const delivStmt = this.db.prepare(`
      INSERT OR REPLACE INTO authority_remote_db_repair_deliveries (
        id, repair_id, license_id, device_id, status, updated_at
      ) VALUES (?, ?, ?, ?, 'QUEUED', ?)
    `);
    for (const devId of uniqueDevices) {
      delivStmt.run(`rdel_${crypto.randomBytes(8).toString('hex')}`, p.repairId, p.licenseId, devId, now);
    }

    return this.getRemoteDbRepair(p.repairId);
  }

  public getRepairPayloadForTerminal(
    repairId: string,
    licenseId: string,
    deviceId: string
  ): { signedRepair: any; sqliteBase64: string } | null {
    const deliv = this.db
      .prepare(`
        SELECT r.signed_repair_json, r.expires_at
        FROM authority_remote_db_repair_deliveries d
        JOIN authority_remote_db_repairs r ON d.repair_id = r.repair_id
        WHERE d.repair_id = ? AND d.license_id = ? AND d.device_id = ?
      `)
      .get(repairId, licenseId, deviceId) as any;
    if (!deliv) return null;
    if (new Date(deliv.expires_at).getTime() < Date.now()) return null;

    const buf = this.readBinaryBlob(`repair_${repairId}`);
    if (!buf) return null;

    return {
      signedRepair: JSON.parse(deliv.signed_repair_json),
      sqliteBase64: buf.toString('base64')
    };
  }

  public acknowledgeRemoteDbRepair(params: {
    repairId: string;
    licenseId: string;
    deviceId: string;
    status: 'APPLIED' | 'FAILED';
    mergedNewSalesCount?: number;
    safetySnapshotId?: string;
    errorMessage?: string;
  }): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(`
        UPDATE authority_remote_db_repair_deliveries
        SET status = ?,
            merged_new_sales_count = ?,
            safety_snapshot_id = ?,
            error_message = ?,
            applied_at = CASE WHEN ? = 'APPLIED' THEN ? ELSE applied_at END,
            updated_at = ?
        WHERE repair_id = ? AND license_id = ? AND device_id = ?
      `)
      .run(
        params.status,
        Number(params.mergedNewSalesCount || 0),
        params.safetySnapshotId || null,
        params.errorMessage || null,
        params.status,
        now,
        now,
        params.repairId,
        params.licenseId,
        params.deviceId
      );
    if (res.changes === 0) return false;

    const counts = this.db
      .prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN status = 'APPLIED' THEN 1 ELSE 0 END) as applied,
          SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed
        FROM authority_remote_db_repair_deliveries
        WHERE repair_id = ?
      `)
      .get(params.repairId) as any;

    let parentStatus = 'PARTIALLY_APPLIED';
    if (Number(counts?.applied || 0) === Number(counts?.total || 0)) {
      parentStatus = 'APPLIED';
    } else if (Number(counts?.failed || 0) > 0 && Number(counts?.applied || 0) === 0) {
      parentStatus = 'FAILED';
    }

    this.db
      .prepare('UPDATE authority_remote_db_repairs SET status = ?, updated_at = ? WHERE repair_id = ?')
      .run(parentStatus, now, params.repairId);
    return true;
  }

  private mapRepairRow(r: any): any {
    const deliveries = this.db
      .prepare('SELECT * FROM authority_remote_db_repair_deliveries WHERE repair_id = ? ORDER BY device_id ASC')
      .all(r.repair_id) as any[];
    return {
      repairId: r.repair_id,
      licenseId: r.license_id,
      targetDeviceId: r.target_device_id,
      scope: r.scope,
      sourceGrantId: r.source_grant_id,
      sha256: r.sha256,
      sizeBytes: r.size_bytes,
      preserveRecentTransactions: Boolean(r.preserve_recent_tx),
      reason: r.reason,
      issuedBy: r.issued_by,
      status: r.status,
      tableCounts: JSON.parse(r.table_counts_json || '{}'),
      expiresAt: r.expires_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      deliveries: deliveries.map((d) => ({
        deviceId: d.device_id,
        status: d.status,
        mergedNewSalesCount: d.merged_new_sales_count,
        safetySnapshotId: d.safety_snapshot_id,
        errorMessage: d.error_message,
        appliedAt: d.applied_at,
        updatedAt: d.updated_at
      }))
    };
  }

  public getRemoteDbRepair(repairId: string): any | null {
    const r = this.db.prepare('SELECT * FROM authority_remote_db_repairs WHERE repair_id = ?').get(repairId) as any;
    return r ? this.mapRepairRow(r) : null;
  }

  public listRemoteDbRepairs(licenseId?: string): any[] {
    const rows = licenseId
      ? (this.db.prepare('SELECT * FROM authority_remote_db_repairs WHERE license_id = ? ORDER BY created_at DESC LIMIT 50').all(licenseId) as any[])
      : (this.db.prepare('SELECT * FROM authority_remote_db_repairs ORDER BY created_at DESC LIMIT 50').all() as any[]);
    return rows.map((r) => this.mapRepairRow(r));
  }

  public getDiagnosticsSummaryCounts(): {
    openIssuesCount: number;
    criticalIssuesCount: number;
    securityViolationsCount: number;
    openSyncConflictsCount: number;
    backupEventsCount: number;
  } {
    const openIssues = (this.db.prepare(`SELECT COUNT(*) as c FROM authority_support_issues WHERE status NOT IN ('RESOLVED', 'CLOSED')`).get() as any)?.c || 0;
    const critIssues = (this.db.prepare(`SELECT COUNT(*) as c FROM authority_support_issues WHERE severity IN ('HIGH', 'CRITICAL') AND status NOT IN ('RESOLVED', 'CLOSED')`).get() as any)?.c || 0;
    const secViolations = (this.db.prepare('SELECT COUNT(*) as c FROM authority_security_violations').get() as any)?.c || 0;
    const openConflicts = (this.db.prepare(`SELECT COUNT(*) as c FROM authority_sync_conflicts WHERE status != 'RESOLVED'`).get() as any)?.c || 0;
    const backups = (this.db.prepare('SELECT COUNT(*) as c FROM authority_backup_telemetry').get() as any)?.c || 0;
    return {
      openIssuesCount: openIssues,
      criticalIssuesCount: critIssues,
      securityViolationsCount: secViolations,
      openSyncConflictsCount: openConflicts,
      backupEventsCount: backups
    };
  }

  public registerStoreInvoiceKey(params: {
    keyId: string;
    licenseId: string;
    businessId: string;
    publicKeyRawBase64Url: string;
    authorityCertBase64Url?: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO authority_store_invoice_keys (
          key_id, license_id, business_id, public_key_raw_b64url, authority_cert_b64url, registered_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(key_id) DO UPDATE SET
          public_key_raw_b64url = excluded.public_key_raw_b64url,
          authority_cert_b64url = COALESCE(excluded.authority_cert_b64url, authority_store_invoice_keys.authority_cert_b64url)
      `)
      .run(
        params.keyId,
        params.licenseId,
        params.businessId,
        params.publicKeyRawBase64Url,
        params.authorityCertBase64Url || null,
        now
      );
  }

  public getRegisteredStoreInvoiceKey(keyId?: string, businessId?: string): any | null {
    if (keyId) {
      const hit = this.db.prepare('SELECT * FROM authority_store_invoice_keys WHERE key_id = ?').get(keyId) as any;
      if (hit) return hit;
    }
    if (businessId) {
      return (
        (this.db
          .prepare('SELECT * FROM authority_store_invoice_keys WHERE business_id = ? ORDER BY registered_at DESC LIMIT 1')
          .get(businessId) as any) || null
      );
    }
    return null;
  }

  public ingestSignedInvoiceSeal(payload: any, fallbackCtx?: { licenseId?: string; businessId?: string }): void {
    if (!payload?.invoiceNumber || !payload?.compactToken || !payload?.sealCode) return;
    const now = new Date().toISOString();
    const id = payload.id || `ainv_${crypto.randomBytes(8).toString('hex')}`;
    this.db
      .prepare(`
        INSERT INTO authority_signed_invoices (
          id, license_id, business_id, invoice_number, doc_kind, key_id, public_key_raw_b64url,
          prev_chain_hash, chain_hash, payload_sha256, seal_code, compact_token, is_revoked, signed_at, received_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          compact_token = excluded.compact_token,
          seal_code = excluded.seal_code,
          payload_sha256 = excluded.payload_sha256,
          is_revoked = excluded.is_revoked,
          received_at = excluded.received_at
      `)
      .run(
        id,
        payload.licenseId || fallbackCtx?.licenseId || '',
        payload.businessId || fallbackCtx?.businessId || '',
        String(payload.invoiceNumber),
        String(payload.docKind || 'SALE'),
        String(payload.keyId || ''),
        String(payload.publicKeyRawBase64Url || ''),
        String(payload.prevChainHash || 'GENESIS'),
        String(payload.chainHash || ''),
        String(payload.payloadSha256 || ''),
        String(payload.sealCode),
        String(payload.compactToken),
        payload.isRevoked ? 1 : 0,
        String(payload.signedAt || now),
        now
      );
  }

  public findSignedInvoiceByQuery(queryOrSealOrInv: string, businessId?: string): any | null {
    const clean = String(queryOrSealOrInv || '').trim();
    if (!clean) return null;
    if (businessId) {
      return (
        (this.db
          .prepare(
            `SELECT * FROM authority_signed_invoices
             WHERE business_id = ? AND (UPPER(seal_code) = UPPER(?) OR UPPER(invoice_number) = UPPER(?))
             ORDER BY signed_at DESC LIMIT 1`
          )
          .get(businessId, clean, clean) as any) || null
      );
    }
    return (
      (this.db
        .prepare(
          `SELECT * FROM authority_signed_invoices
           WHERE UPPER(seal_code) = UPPER(?) OR UPPER(invoice_number) = UPPER(?)
           ORDER BY signed_at DESC LIMIT 1`
        )
        .get(clean, clean) as any) || null
    );
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }
}
