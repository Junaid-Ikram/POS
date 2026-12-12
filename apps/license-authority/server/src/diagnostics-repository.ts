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

export class AuthorityDiagnosticsRepository {
  private db: DatabaseSync;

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

    this.db = new DatabaseSync(resolved);
    this.initSchema();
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
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_diag_grants ON authority_remote_diagnostic_grants(license_id, device_id, status);
    `);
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
    const autoCategory = this.inferAutomaticCategory(dto);

    // Duplicate detection within same license for identical invoice or identical runtime error message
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

    // Gather sibling terminal snapshots under the same license for cross-terminal diagnostic comparison!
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

  public getTerminalPollPayload(licenseId: string, deviceId: string): {
    issueUpdates: any[];
    pendingDiagnosticGrants: any[];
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

    const grantRows = this.db
      .prepare(`
        SELECT signed_grant_json FROM authority_remote_diagnostic_grants
        WHERE license_id = ? AND device_id = ? AND status = 'PENDING' AND expires_at >= ?
        ORDER BY created_at ASC LIMIT 5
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
      pendingDiagnosticGrants: grantRows.map((g) => JSON.parse(g.signed_grant_json))
    };
  }

  public ingestSecurityViolations(events: any[], fallbackCtx: { licenseId?: string; businessId?: string; terminalId?: string; clientIp?: string }): number {
    const now = new Date().toISOString();
    let count = 0;
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO authority_security_violations (
        id, license_id, business_id, terminal_id, app_version, violation_type,
        severity, message, details_json, client_ip, created_at, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const ev of events) {
      if (!ev || !ev.violationType) continue;
      stmt.run(
        ev.id || `sec_${crypto.randomBytes(8).toString('hex')}`,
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

  public ingestSyncConflicts(conflicts: any[], fallbackCtx: { licenseId?: string; businessId?: string; terminalId?: string }): number {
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

  public ingestBackupEvents(events: any[], fallbackCtx: { licenseId?: string; businessId?: string; dbIdentityId?: string; terminalId?: string }): number {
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

  public saveRemoteDiagnosticGrant(signedGrant: { kid: string; payload: any; signature: string }): any {
    const p = signedGrant.payload;
    this.db
      .prepare(`
        INSERT INTO authority_remote_diagnostic_grants (
          grant_id, license_id, device_id, allowed_tables_json, read_only, reason,
          issued_by, kid, signed_grant_json, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
      `)
      .run(
        p.grantId,
        p.licenseId,
        p.deviceId,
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
    this.db
      .prepare(`
        UPDATE authority_remote_diagnostic_grants
        SET status = 'FULFILLED',
            fulfilled_at = ?,
            response_payload_json = ?
        WHERE grant_id = ?
      `)
      .run(new Date().toISOString(), JSON.stringify(responsePayload || {}), grantId);
    return true;
  }

  public getRemoteDiagnosticGrant(grantId: string): any | null {
    const r = this.db.prepare('SELECT * FROM authority_remote_diagnostic_grants WHERE grant_id = ?').get(grantId) as any;
    if (!r) return null;
    return {
      grantId: r.grant_id,
      licenseId: r.license_id,
      deviceId: r.device_id,
      allowedTables: JSON.parse(r.allowed_tables_json || '[]'),
      readOnly: Boolean(r.read_only),
      reason: r.reason,
      issuedBy: r.issued_by,
      status: r.status,
      expiresAt: r.expires_at,
      fulfilledAt: r.fulfilled_at,
      responsePayload: r.response_payload_json ? JSON.parse(r.response_payload_json) : null,
      createdAt: r.created_at
    };
  }

  public listRemoteDiagnosticGrants(licenseId?: string): any[] {
    const rows = licenseId
      ? (this.db.prepare('SELECT * FROM authority_remote_diagnostic_grants WHERE license_id = ? ORDER BY created_at DESC LIMIT 100').all(licenseId) as any[])
      : (this.db.prepare('SELECT * FROM authority_remote_diagnostic_grants ORDER BY created_at DESC LIMIT 100').all() as any[]);
    return rows.map((r) => ({
      grantId: r.grant_id,
      licenseId: r.license_id,
      deviceId: r.device_id,
      allowedTables: JSON.parse(r.allowed_tables_json || '[]'),
      readOnly: Boolean(r.read_only),
      reason: r.reason,
      issuedBy: r.issued_by,
      status: r.status,
      expiresAt: r.expires_at,
      fulfilledAt: r.fulfilled_at,
      responsePayload: r.response_payload_json ? JSON.parse(r.response_payload_json) : null,
      createdAt: r.created_at
    }));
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

  public close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }
}
