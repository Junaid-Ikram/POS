import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MigrationRunner } from '../../database-schema/src/migrations/runner.ts';
import { getSqliteSchemaSql } from '../../database-schema/src/index.ts';
import { seedPakistanRetailDatabase } from '../../database-schema/src/seeds/pakistan-retail-seed.ts';
import {
  CURRENT_DB_SCHEMA_VERSION,
  DatabaseSecurityViolationError,
  decryptVaultContainer,
  deriveIntegrityHmacKey,
  deriveMachineBoundVaultKey,
  encryptVaultContainer,
  isEncryptedVaultBuffer,
  isPlaintextSqliteBuffer,
  normalizeSqliteBufferForMemoryDeserialize,
  shredAndRemoveFileSync,
  writeFileAtomicSync,
  type DatabaseSecurityOptions,
  type EncryptedVaultHeader,
  type SecurityViolationType
} from './encrypted-storage.ts';

export class DatabaseManager {
  private rawSqlite: DatabaseSync;
  private proxiedDb: DatabaseSync;
  private readonly dbPath: string;
  private readonly isMemoryOnly: boolean;
  private securityOptions: DatabaseSecurityOptions;
  private encryptionKey: Buffer;
  private integrityHmacKey: Buffer;
  private dbIdentityId: string = '';
  private vaultSequence: number = 0;
  private vaultCreatedAt: string = new Date().toISOString();
  private isInternalMutation: boolean = false;
  private isClosed: boolean = false;

  constructor(dbPath: string = ':memory:', securityOptions: DatabaseSecurityOptions = {}) {
    this.dbPath = dbPath;
    this.isMemoryOnly = !dbPath || dbPath === ':memory:';
    this.securityOptions = { ...securityOptions };
    this.encryptionKey =
      securityOptions.encryptionKey && securityOptions.encryptionKey.length === 32
        ? Buffer.from(securityOptions.encryptionKey)
        : deriveMachineBoundVaultKey(this.isMemoryOnly ? ':memory:' : path.resolve(dbPath));
    this.integrityHmacKey = deriveIntegrityHmacKey(this.encryptionKey);

    let recoveredInterruptedRestore = false;
    let migratedLegacyPlaintext = false;

    if (this.isMemoryOnly) {
      this.rawSqlite = new DatabaseSync(':memory:');
    } else {
      recoveredInterruptedRestore = this.recoverInterruptedRestoreIfPresent();
      const loaded = this.openOrMigrateDiskVault();
      this.rawSqlite = loaded.db;
      migratedLegacyPlaintext = loaded.migratedLegacyPlaintext;
    }

    this.isInternalMutation = true;
    try {
      this.configurePragmas();
      this.runInitialMigrations();
      this.initializeOrVerifyVaultIdentity(migratedLegacyPlaintext || recoveredInterruptedRestore);
      if (recoveredInterruptedRestore) {
        this.recordBackupAuditInternal({
          actionType: 'INTERRUPTED_RESTORE_RECOVERED',
          status: 'SUCCESS',
          reason: 'crash-rollback-recovery',
          details: { dbPath: this.dbPath }
        });
        this.appendIntegrityAuditInternal(
          'INTERRUPTED_RESTORE_RECOVERED',
          'DATABASE_VAULT',
          this.dbIdentityId,
          { recoveredAt: new Date().toISOString() }
        );
        this.refreshFinancialSealInternal();
      }
    } finally {
      this.isInternalMutation = false;
    }

    this.proxiedDb = this.createWriteTrackingProxy(this.rawSqlite);

    if (!this.isMemoryOnly) {
      this.flushToDisk();
    }
  }

  private recoverInterruptedRestoreIfPresent(): boolean {
    const journalPath = `${this.dbPath}.restore_journal.json`;
    const rollbackPath = `${this.dbPath}.pre_restore_rollback`;
    const stagedPath = `${this.dbPath}.restore_staged`;

    if (!fs.existsSync(journalPath)) {
      return false;
    }

    try {
      if (fs.existsSync(rollbackPath)) {
        const rollbackBytes = fs.readFileSync(rollbackPath);
        writeFileAtomicSync(this.dbPath, rollbackBytes);
      }
      if (fs.existsSync(stagedPath)) {
        try { fs.unlinkSync(stagedPath); } catch { /* ignore */ }
      }
      if (fs.existsSync(rollbackPath)) {
        try { fs.unlinkSync(rollbackPath); } catch { /* ignore */ }
      }
      if (fs.existsSync(journalPath)) {
        try { fs.unlinkSync(journalPath); } catch { /* ignore */ }
      }
      this.securityOptions.onSecurityEvent?.({
        violationType: 'INTERRUPTED_RESTORE_RECOVERED',
        severity: 'MEDIUM',
        message: 'Recovered database cleanly from an interrupted restoration operation using pre-restore rollback journal.',
        details: { dbPath: this.dbPath }
      });
      return true;
    } catch {
      return false;
    }
  }

  private openOrMigrateDiskVault(): { db: DatabaseSync; migratedLegacyPlaintext: boolean } {
    if (!fs.existsSync(this.dbPath) || fs.statSync(this.dbPath).size === 0) {
      this.dbIdentityId = this.securityOptions.dbIdentityId || `dbid_${crypto.randomUUID().replace(/-/g, '')}`;
      this.vaultCreatedAt = new Date().toISOString();
      return { db: new DatabaseSync(':memory:'), migratedLegacyPlaintext: false };
    }

    const fileBuf = fs.readFileSync(this.dbPath);

    if (isEncryptedVaultBuffer(fileBuf)) {
      try {
        const { header, sqliteBytes } = decryptVaultContainer(fileBuf, this.encryptionKey, {
          expectedLicenseId: this.securityOptions.licenseId || undefined,
          expectedBusinessId: this.securityOptions.businessId || undefined,
          expectedVaultTypes: ['LIVE_DB', 'INTERNAL_SNAPSHOT']
        });
        const normalizedBytes = normalizeSqliteBufferForMemoryDeserialize(sqliteBytes);
        const memDb = new DatabaseSync(':memory:');
        memDb.deserialize(normalizedBytes);
        const qc = memDb.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
        if (!qc || qc.quick_check !== 'ok') {
          memDb.close();
          throw new DatabaseSecurityViolationError(
            'DB_TAMPER_DETECTED',
            `Decrypted database failed internal B-tree integrity check: ${qc?.quick_check || 'corrupted'}.`
          );
        }
        this.dbIdentityId = header.dbIdentityId || this.securityOptions.dbIdentityId || `dbid_${crypto.randomUUID().replace(/-/g, '')}`;
        this.vaultSequence = header.sequence || 0;
        this.vaultCreatedAt = header.createdAt || new Date().toISOString();
        return { db: memDb, migratedLegacyPlaintext: false };
      } catch (err: any) {
        if (err instanceof DatabaseSecurityViolationError) {
          this.securityOptions.onSecurityEvent?.({
            violationType: err.violationType,
            severity: err.severity,
            message: err.message,
            details: err.details
          });
        }
        throw err;
      }
    }

    if (isPlaintextSqliteBuffer(fileBuf)) {
      if (this.securityOptions.rejectUnencryptedExisting) {
        const violation = new DatabaseSecurityViolationError(
          'DB_UNENCRYPTED_SUBSTITUTION',
          'Unauthorized unencrypted SQLite file substitution detected at protected vault path.',
          { dbPath: this.dbPath }
        );
        this.securityOptions.onSecurityEvent?.({
          violationType: violation.violationType,
          severity: violation.severity,
          message: violation.message,
          details: violation.details
        });
        throw violation;
      }

      // Transparent migration from legacy plaintext SQLite (including folding any pending -wal frames)
      let migratedBytes: Buffer;
      const legacyDb = new DatabaseSync(this.dbPath);
      try {
        try {
          legacyDb.exec('PRAGMA wal_checkpoint(TRUNCATE);');
          legacyDb.exec('PRAGMA journal_mode = DELETE;');
        } catch {
          // Non-WAL or read-only legacy file; normalizeSqliteBufferForMemoryDeserialize handles header bytes 18-19
        }
        migratedBytes = normalizeSqliteBufferForMemoryDeserialize(legacyDb.serialize());
      } finally {
        legacyDb.close();
      }

      // Securely shred legacy WAL/SHM sidecar files so no plaintext pages remain on disk
      shredAndRemoveFileSync(`${this.dbPath}-wal`);
      shredAndRemoveFileSync(`${this.dbPath}-shm`);
      shredAndRemoveFileSync(`${this.dbPath}-journal`);

      const memDb = new DatabaseSync(':memory:');
      memDb.deserialize(migratedBytes);
      this.dbIdentityId = this.securityOptions.dbIdentityId || `dbid_${crypto.randomUUID().replace(/-/g, '')}`;
      this.vaultCreatedAt = new Date().toISOString();
      return { db: memDb, migratedLegacyPlaintext: true };
    }

    const tamperErr = new DatabaseSecurityViolationError(
      'DB_TAMPER_DETECTED',
      'Database file format is unrecognized or has been externally tampered with.',
      { dbPath: this.dbPath, sizeBytes: fileBuf.length }
    );
    this.securityOptions.onSecurityEvent?.({
      violationType: tamperErr.violationType,
      severity: tamperErr.severity,
      message: tamperErr.message,
      details: tamperErr.details
    });
    throw tamperErr;
  }

  private configurePragmas(): void {
    // Keep journal & temp tables strictly in process memory so zero plaintext WAL/SHM/TEMP pages ever hit disk
    this.rawSqlite.exec(`
      PRAGMA journal_mode = MEMORY;
      PRAGMA temp_store = MEMORY;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
    `);
  }

  private runInitialMigrations(): void {
    const runner = new MigrationRunner(this.rawSqlite as any);
    runner.runMigrations([
      {
        version: 1,
        name: 'initial_core_schema',
        upSql: getSqliteSchemaSql()
      },
      {
        version: 2,
        name: 'license_staff_isolation_and_custom_roles',
        upSql: `
          PRAGMA foreign_keys = OFF;
          ALTER TABLE stores ADD COLUMN license_id TEXT NOT NULL DEFAULT '';
          ALTER TABLE stores ADD COLUMN business_id TEXT NOT NULL DEFAULT '';
          CREATE INDEX IF NOT EXISTS idx_stores_license ON stores(license_id);

          CREATE TABLE IF NOT EXISTS users_isolated (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              license_id TEXT NOT NULL DEFAULT '',
              business_id TEXT NOT NULL DEFAULT '',
              username TEXT NOT NULL,
              full_name TEXT NOT NULL,
              email TEXT,
              phone TEXT,
              pin_hash TEXT NOT NULL,
              password_hash TEXT,
              salt TEXT NOT NULL,
              role TEXT NOT NULL,
              is_active INTEGER NOT NULL DEFAULT 1,
              requires_pin_change INTEGER NOT NULL DEFAULT 0,
              is_initial_seed INTEGER NOT NULL DEFAULT 0,
              permissions_json TEXT NOT NULL DEFAULT '[]',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE RESTRICT
          );
          INSERT OR IGNORE INTO users_isolated (id, store_id, license_id, business_id, username, full_name, email, phone, pin_hash, password_hash, salt, role, is_active, requires_pin_change, is_initial_seed, permissions_json, created_at, updated_at)
          SELECT id, store_id, '', '', username, full_name, email, phone, pin_hash, password_hash, salt, role, is_active, requires_pin_change, is_initial_seed, permissions_json, created_at, updated_at FROM users;
          DROP TABLE users;
          ALTER TABLE users_isolated RENAME TO users;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_users_license_username ON users(license_id, username);
          CREATE INDEX IF NOT EXISTS idx_users_license_pin ON users(license_id, pin_hash);

          CREATE TABLE IF NOT EXISTS custom_roles (
              id TEXT PRIMARY KEY,
              license_id TEXT NOT NULL,
              store_id TEXT NOT NULL,
              name TEXT NOT NULL,
              description TEXT,
              is_system_role INTEGER NOT NULL DEFAULT 0,
              permissions_json TEXT NOT NULL DEFAULT '[]',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (store_id) REFERENCES stores(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_custom_roles_license ON custom_roles(license_id);
          PRAGMA foreign_keys = ON;
        `
      },
      {
        version: 3,
        name: 'vertical_modules_store_isolation_and_sync_tables',
        upSql: `
          ALTER TABLE categories ADD COLUMN store_id TEXT DEFAULT NULL;
          ALTER TABLE brands ADD COLUMN store_id TEXT DEFAULT NULL;
          ALTER TABLE tax_rates ADD COLUMN store_id TEXT DEFAULT NULL;
          ALTER TABLE suppliers ADD COLUMN store_id TEXT DEFAULT NULL;

          ALTER TABLE products ADD COLUMN rack_location TEXT DEFAULT NULL;
          ALTER TABLE products ADD COLUMN wholesale_price_cents INTEGER DEFAULT NULL;
          ALTER TABLE products ADD COLUMN serial_tracking_enabled INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE products ADD COLUMN warranty_days INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE products ADD COLUMN bundle_promo_json TEXT DEFAULT NULL;
          ALTER TABLE products ADD COLUMN bulk_tier_json TEXT DEFAULT NULL;
          ALTER TABLE products ADD COLUMN near_expiry_discount_pct REAL NOT NULL DEFAULT 0;
          ALTER TABLE products ADD COLUMN fabric TEXT DEFAULT NULL;

          ALTER TABLE sales ADD COLUMN fbr_invoice_number TEXT DEFAULT NULL;
          ALTER TABLE sales ADD COLUMN fbr_qr_data TEXT DEFAULT NULL;
          ALTER TABLE sales ADD COLUMN order_mode TEXT DEFAULT 'WALK_IN';
          ALTER TABLE sales ADD COLUMN delivery_info_json TEXT DEFAULT NULL;

          ALTER TABLE sale_items ADD COLUMN notes TEXT DEFAULT NULL;
          ALTER TABLE sale_items ADD COLUMN serial_number TEXT DEFAULT NULL;
          ALTER TABLE sale_items ADD COLUMN warranty_days INTEGER NOT NULL DEFAULT 0;

          CREATE TABLE IF NOT EXISTS restaurant_floors (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              name TEXT NOT NULL,
              sort_order INTEGER NOT NULL DEFAULT 0,
              is_active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_restaurant_floors_store ON restaurant_floors(store_id);

          CREATE TABLE IF NOT EXISTS restaurant_tables (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              floor_id TEXT NOT NULL,
              number TEXT NOT NULL,
              capacity INTEGER NOT NULL DEFAULT 4,
              status TEXT NOT NULL DEFAULT 'AVAILABLE',
              active_order_id TEXT,
              guest_count INTEGER,
              waiter_name TEXT,
              seated_at TEXT,
              merged_with_table_id TEXT,
              is_active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_restaurant_tables_store ON restaurant_tables(store_id, floor_id);

          CREATE TABLE IF NOT EXISTS kot_orders (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              table_id TEXT NOT NULL,
              table_number TEXT NOT NULL,
              order_mode TEXT NOT NULL DEFAULT 'DINE_IN',
              waiter_id TEXT,
              waiter_name TEXT,
              guest_count INTEGER NOT NULL DEFAULT 1,
              status TEXT NOT NULL DEFAULT 'OPEN',
              items_json TEXT NOT NULL DEFAULT '[]',
              notes TEXT,
              delivery_info_json TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_kot_orders_store_status ON kot_orders(store_id, status);

          CREATE TABLE IF NOT EXISTS purchase_orders (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              po_number TEXT NOT NULL,
              vendor_id TEXT NOT NULL,
              vendor_name TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'ORDERED',
              items_json TEXT NOT NULL DEFAULT '[]',
              total_cents INTEGER NOT NULL DEFAULT 0,
              notes TEXT,
              created_at TEXT NOT NULL,
              received_at TEXT,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_purchase_orders_store ON purchase_orders(store_id);

          CREATE TABLE IF NOT EXISTS sizing_charts (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              name TEXT NOT NULL,
              category TEXT,
              unit TEXT NOT NULL DEFAULT 'INCHES',
              columns_json TEXT NOT NULL DEFAULT '[]',
              rows_json TEXT NOT NULL DEFAULT '[]',
              is_active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_sizing_charts_store ON sizing_charts(store_id);

          CREATE INDEX IF NOT EXISTS idx_products_store_active ON products(store_id, is_active);
          CREATE INDEX IF NOT EXISTS idx_customers_store_active ON customers(store_id, is_active);
          CREATE INDEX IF NOT EXISTS idx_sales_store_created ON sales(store_id, created_at);
        `
      },
      {
        version: 4,
        name: 'pos_charges_taxes_and_receipt_customization',
        upSql: `
          ALTER TABLE store_settings ADD COLUMN pos_charges_json TEXT NOT NULL DEFAULT '[]';
          ALTER TABLE store_settings ADD COLUMN receipt_config_json TEXT NOT NULL DEFAULT '{}';
          ALTER TABLE store_settings ADD COLUMN round_to_nearest_rupee INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE store_settings ADD COLUMN allow_cashier_toggle_charges INTEGER NOT NULL DEFAULT 1;

          ALTER TABLE sales ADD COLUMN pos_charges_cents INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE sales ADD COLUMN charges_json TEXT NOT NULL DEFAULT '[]';
        `
      },
      {
        version: 5,
        name: 'security_conflicts_diagnostics_and_airgap',
        upSql: `
          ALTER TABLE store_settings ADD COLUMN prevent_local_oversell INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE store_settings ADD COLUMN terminal_safety_buffer_qty REAL NOT NULL DEFAULT 0;

          ALTER TABLE sales ADD COLUMN origin_terminal_id TEXT DEFAULT NULL;
          ALTER TABLE sales ADD COLUMN created_offline INTEGER NOT NULL DEFAULT 0;

          ALTER TABLE sale_items ADD COLUMN stock_before_qty REAL DEFAULT NULL;
          ALTER TABLE sale_items ADD COLUMN stock_after_qty REAL DEFAULT NULL;

          CREATE TABLE IF NOT EXISTS vault_identity (
              id INTEGER PRIMARY KEY CHECK (id = 1),
              db_identity_id TEXT NOT NULL,
              license_id TEXT NOT NULL DEFAULT '',
              business_id TEXT NOT NULL DEFAULT '',
              financial_seal_hmac TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS integrity_audit_chain (
              seq INTEGER PRIMARY KEY AUTOINCREMENT,
              prev_hash TEXT NOT NULL,
              entry_hash TEXT NOT NULL,
              event_type TEXT NOT NULL,
              actor_id TEXT,
              terminal_id TEXT,
              entity_type TEXT NOT NULL,
              entity_id TEXT NOT NULL,
              summary_json TEXT NOT NULL DEFAULT '{}',
              created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_integrity_audit_type ON integrity_audit_chain(event_type, created_at);

          CREATE TABLE IF NOT EXISTS security_violation_events (
              id TEXT PRIMARY KEY,
              license_id TEXT NOT NULL DEFAULT '',
              business_id TEXT NOT NULL DEFAULT '',
              terminal_id TEXT NOT NULL DEFAULT '',
              violation_type TEXT NOT NULL,
              severity TEXT NOT NULL DEFAULT 'HIGH',
              message TEXT NOT NULL,
              details_json TEXT NOT NULL DEFAULT '{}',
              sync_status TEXT NOT NULL DEFAULT 'PENDING',
              created_at TEXT NOT NULL,
              reported_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_security_violations_sync ON security_violation_events(sync_status, created_at);

          CREATE TABLE IF NOT EXISTS backup_audit_history (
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
              sync_status TEXT NOT NULL DEFAULT 'PENDING',
              created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_backup_audit_sync ON backup_audit_history(sync_status, created_at);

          CREATE TABLE IF NOT EXISTS inventory_conflicts (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              license_id TEXT NOT NULL DEFAULT '',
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
              recommended_resolution TEXT NOT NULL,
              admin_decision TEXT,
              resolution_action TEXT,
              resolved_stock_qty REAL,
              resolution_notes TEXT,
              resolved_by_user_id TEXT,
              resolved_by_name TEXT,
              resolved_at TEXT,
              sync_report_status TEXT NOT NULL DEFAULT 'PENDING',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_inventory_conflicts_store_status ON inventory_conflicts(store_id, status, updated_at);
          CREATE INDEX IF NOT EXISTS idx_inventory_conflicts_product ON inventory_conflicts(store_id, product_id, variant_id);

          CREATE TABLE IF NOT EXISTS inventory_conflict_audit (
              id TEXT PRIMARY KEY,
              conflict_id TEXT NOT NULL,
              store_id TEXT NOT NULL,
              action_type TEXT NOT NULL,
              actor_user_id TEXT,
              actor_name TEXT,
              terminal_id TEXT,
              stock_before REAL,
              stock_after REAL,
              decision_summary TEXT NOT NULL,
              snapshot_json TEXT NOT NULL DEFAULT '{}',
              entry_hash TEXT NOT NULL DEFAULT '',
              created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_conflict_audit_conflict ON inventory_conflict_audit(conflict_id, created_at);

          CREATE TABLE IF NOT EXISTS transaction_execution_traces (
              trace_id TEXT PRIMARY KEY,
              operation_type TEXT NOT NULL,
              invoice_number TEXT,
              sale_id TEXT,
              store_id TEXT,
              terminal_id TEXT,
              stage TEXT NOT NULL,
              stages_json TEXT NOT NULL DEFAULT '[]',
              error_message TEXT,
              metadata_json TEXT NOT NULL DEFAULT '{}',
              started_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_tx_traces_invoice ON transaction_execution_traces(invoice_number, sale_id);
          CREATE INDEX IF NOT EXISTS idx_tx_traces_updated ON transaction_execution_traces(updated_at);

          CREATE TABLE IF NOT EXISTS support_issue_reports (
              id TEXT PRIMARY KEY,
              report_code TEXT NOT NULL,
              source TEXT NOT NULL DEFAULT 'MANUAL',
              license_id TEXT NOT NULL DEFAULT '',
              business_id TEXT NOT NULL DEFAULT '',
              business_name TEXT NOT NULL DEFAULT '',
              store_id TEXT NOT NULL DEFAULT '',
              terminal_id TEXT NOT NULL DEFAULT '',
              app_version TEXT NOT NULL DEFAULT '1.0.0',
              os_info TEXT NOT NULL DEFAULT '',
              category TEXT NOT NULL,
              severity TEXT NOT NULL DEFAULT 'MEDIUM',
              affected_module TEXT NOT NULL DEFAULT 'GENERAL',
              related_invoice_id TEXT,
              related_transaction_id TEXT,
              title TEXT NOT NULL,
              description TEXT NOT NULL,
              error_message TEXT,
              error_stack TEXT,
              consent_level_json TEXT NOT NULL DEFAULT '{}',
              db_snapshot_json TEXT,
              diagnostic_logs_text TEXT,
              screenshot_data_url TEXT,
              steps_breadcrumbs_json TEXT NOT NULL DEFAULT '[]',
              sync_state_json TEXT NOT NULL DEFAULT '{}',
              network_online INTEGER NOT NULL DEFAULT 0,
              status TEXT NOT NULL DEFAULT 'NEW',
              authority_response TEXT,
              authority_requested_diagnostics INTEGER NOT NULL DEFAULT 0,
              authority_updated_at TEXT,
              transmission_status TEXT NOT NULL DEFAULT 'QUEUED',
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_support_issues_tx ON support_issue_reports(transmission_status, created_at);
          CREATE INDEX IF NOT EXISTS idx_support_issues_license ON support_issue_reports(license_id, created_at);
        `
      },
      {
        version: 6,
        name: 'trade_electronics_installments_defaulters_paper_designer_and_ed25519_invoice_signatures',
        upSql: `
          ALTER TABLE products ADD COLUMN model_number TEXT DEFAULT NULL;
          ALTER TABLE products ADD COLUMN technical_specs TEXT DEFAULT NULL;
          ALTER TABLE products ADD COLUMN trade_subvertical TEXT DEFAULT NULL;

          ALTER TABLE store_settings ADD COLUMN trade_subvertical TEXT NOT NULL DEFAULT 'SOLAR_ELECTRONICS';
          ALTER TABLE store_settings ADD COLUMN paper_invoice_config_json TEXT NOT NULL DEFAULT '{}';
          ALTER TABLE store_settings ADD COLUMN defaulter_settings_json TEXT NOT NULL DEFAULT '{}';

          CREATE TABLE IF NOT EXISTS product_serials (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              product_id TEXT NOT NULL,
              variant_id TEXT,
              serial_number TEXT NOT NULL,
              secondary_imei TEXT,
              status TEXT NOT NULL DEFAULT 'IN_STOCK', -- IN_STOCK, SOLD, DISPATCHED, RETURNED, RMA_WARRANTY
              purchase_ref TEXT,
              supplier_name TEXT,
              unit_cost_cents INTEGER NOT NULL DEFAULT 0,
              sale_id TEXT,
              challan_id TEXT,
              customer_id TEXT,
              customer_name TEXT,
              warranty_days INTEGER NOT NULL DEFAULT 0,
              warranty_expires_at TEXT,
              notes TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS idx_product_serials_unique ON product_serials(store_id, serial_number);
          CREATE INDEX IF NOT EXISTS idx_product_serials_product ON product_serials(store_id, product_id, status);
          CREATE INDEX IF NOT EXISTS idx_product_serials_sale ON product_serials(sale_id);

          CREATE TABLE IF NOT EXISTS commercial_documents (
              id TEXT PRIMARY KEY,
              doc_number TEXT NOT NULL,
              doc_type TEXT NOT NULL, -- QUOTATION, DELIVERY_CHALLAN, SITE_RETURN
              store_id TEXT NOT NULL,
              customer_id TEXT,
              customer_name TEXT NOT NULL,
              customer_phone TEXT,
              customer_cnic TEXT,
              customer_address TEXT,
              project_title TEXT,
              status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN, ACCEPTED, CONVERTED, DISPATCHED, PARTIAL_RETURN, CLOSED, CANCELLED
              valid_until TEXT,
              items_json TEXT NOT NULL DEFAULT '[]',
              subtotal_cents INTEGER NOT NULL DEFAULT 0,
              discount_cents INTEGER NOT NULL DEFAULT 0,
              tax_cents INTEGER NOT NULL DEFAULT 0,
              total_cents INTEGER NOT NULL DEFAULT 0,
              converted_sale_id TEXT,
              notes TEXT,
              terms_text TEXT,
              created_by_user_id TEXT,
              created_by_name TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_commercial_docs_store ON commercial_documents(store_id, doc_type, created_at);
          CREATE INDEX IF NOT EXISTS idx_commercial_docs_number ON commercial_documents(doc_number);

          CREATE TABLE IF NOT EXISTS installment_contracts (
              id TEXT PRIMARY KEY,
              contract_number TEXT NOT NULL UNIQUE,
              store_id TEXT NOT NULL,
              sale_id TEXT NOT NULL,
              invoice_number TEXT NOT NULL,
              customer_id TEXT NOT NULL,
              customer_name TEXT NOT NULL,
              customer_phone TEXT NOT NULL,
              customer_cnic TEXT,
              customer_address TEXT,
              customer_occupation TEXT,
              cash_price_cents INTEGER NOT NULL,
              markup_pct REAL NOT NULL DEFAULT 0,
              markup_cents INTEGER NOT NULL DEFAULT 0,
              total_contract_cents INTEGER NOT NULL,
              down_payment_cents INTEGER NOT NULL DEFAULT 0,
              financed_principal_cents INTEGER NOT NULL,
              total_paid_cents INTEGER NOT NULL DEFAULT 0,
              remaining_balance_cents INTEGER NOT NULL,
              late_fees_accrued_cents INTEGER NOT NULL DEFAULT 0,
              tenure_count INTEGER NOT NULL,
              frequency TEXT NOT NULL DEFAULT 'MONTHLY', -- MONTHLY, BIWEEKLY, WEEKLY, CUSTOM
              start_date TEXT NOT NULL,
              next_due_date TEXT,
              guarantor1_json TEXT NOT NULL DEFAULT '{}',
              guarantor2_json TEXT NOT NULL DEFAULT '{}',
              status TEXT NOT NULL DEFAULT 'ACTIVE', -- ACTIVE, COMPLETED, OVERDUE, DEFAULTER, CANCELLED
              is_blacklisted INTEGER NOT NULL DEFAULT 0,
              recovery_notes TEXT,
              promised_payment_date TEXT,
              created_by_user_id TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_installment_contracts_store ON installment_contracts(store_id, status, next_due_date);
          CREATE INDEX IF NOT EXISTS idx_installment_contracts_customer ON installment_contracts(customer_id);
          CREATE INDEX IF NOT EXISTS idx_installment_contracts_sale ON installment_contracts(sale_id);

          CREATE TABLE IF NOT EXISTS installment_schedules (
              id TEXT PRIMARY KEY,
              contract_id TEXT NOT NULL,
              store_id TEXT NOT NULL,
              sequence_no INTEGER NOT NULL,
              due_date TEXT NOT NULL,
              amount_cents INTEGER NOT NULL,
              paid_cents INTEGER NOT NULL DEFAULT 0,
              late_fee_cents INTEGER NOT NULL DEFAULT 0,
              status TEXT NOT NULL DEFAULT 'UPCOMING', -- UPCOMING, PARTIAL, PAID, OVERDUE
              paid_at TEXT,
              last_whatsapp_reminder_at TEXT,
              last_reminder_channel TEXT,
              reminder_count INTEGER NOT NULL DEFAULT 0,
              notes TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              FOREIGN KEY (contract_id) REFERENCES installment_contracts(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_installment_schedules_contract ON installment_schedules(contract_id, sequence_no);
          CREATE INDEX IF NOT EXISTS idx_installment_schedules_due ON installment_schedules(store_id, status, due_date);

          CREATE TABLE IF NOT EXISTS installment_payments (
              id TEXT PRIMARY KEY,
              receipt_number TEXT NOT NULL UNIQUE,
              contract_id TEXT NOT NULL,
              schedule_id TEXT,
              store_id TEXT NOT NULL,
              customer_id TEXT NOT NULL,
              amount_cents INTEGER NOT NULL,
              method TEXT NOT NULL DEFAULT 'CASH',
              reference_number TEXT,
              balance_after_cents INTEGER NOT NULL,
              received_by_user_id TEXT,
              received_by_name TEXT,
              notes TEXT,
              seal_code TEXT,
              compact_token TEXT,
              created_at TEXT NOT NULL,
              FOREIGN KEY (contract_id) REFERENCES installment_contracts(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_installment_payments_contract ON installment_payments(contract_id, created_at);

          CREATE TABLE IF NOT EXISTS store_invoice_signing_keys (
              key_id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              license_id TEXT NOT NULL DEFAULT '',
              business_id TEXT NOT NULL DEFAULT '',
              public_key_pem TEXT NOT NULL,
              public_key_raw_b64url TEXT NOT NULL,
              private_key_pem TEXT NOT NULL,
              authority_cert_b64url TEXT,
              is_active INTEGER NOT NULL DEFAULT 1,
              created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_invoice_keys_store ON store_invoice_signing_keys(store_id, is_active);

          CREATE TABLE IF NOT EXISTS invoice_signatures (
              id TEXT PRIMARY KEY,
              store_id TEXT NOT NULL,
              doc_kind TEXT NOT NULL DEFAULT 'SALE', -- SALE, QUOTATION, DELIVERY_CHALLAN, EMI_RECEIPT
              ref_id TEXT NOT NULL,
              invoice_number TEXT NOT NULL,
              key_id TEXT NOT NULL,
              public_key_raw_b64url TEXT NOT NULL,
              prev_chain_hash TEXT NOT NULL,
              chain_hash TEXT NOT NULL,
              payload_sha256 TEXT NOT NULL,
              signature_b64url TEXT NOT NULL,
              seal_code TEXT NOT NULL,
              compact_token TEXT NOT NULL,
              verification_url TEXT NOT NULL,
              qr_svg TEXT NOT NULL,
              canonical_payload_json TEXT NOT NULL,
              is_revoked INTEGER NOT NULL DEFAULT 0,
              sync_status TEXT NOT NULL DEFAULT 'PENDING',
              signed_at TEXT NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS idx_invoice_signatures_ref ON invoice_signatures(doc_kind, ref_id);
          CREATE INDEX IF NOT EXISTS idx_invoice_signatures_inv ON invoice_signatures(invoice_number);
          CREATE INDEX IF NOT EXISTS idx_invoice_signatures_seal ON invoice_signatures(seal_code);
        `
      },
      {
        version: 7,
        name: 'trade_unit_tracking_drafts_repairs',
        upSql: `
          ALTER TABLE product_serials ADD COLUMN unit_code TEXT;
          ALTER TABLE product_serials ADD COLUMN unit_barcode TEXT;
          ALTER TABLE product_serials ADD COLUMN imported_at TEXT;
          ALTER TABLE product_serials ADD COLUMN sold_at TEXT;
          ALTER TABLE product_serials ADD COLUMN sold_by_salesman_id TEXT;
          ALTER TABLE product_serials ADD COLUMN sold_by_salesman_name TEXT;
          ALTER TABLE product_serials ADD COLUMN sold_by_cashier_id TEXT;
          ALTER TABLE product_serials ADD COLUMN sold_by_cashier_name TEXT;
          ALTER TABLE product_serials ADD COLUMN returned_at TEXT;
          ALTER TABLE product_serials ADD COLUMN return_reason TEXT;
          ALTER TABLE product_serials ADD COLUMN return_disposition TEXT;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_product_serials_unit_barcode ON product_serials(store_id, unit_barcode) WHERE unit_barcode IS NOT NULL;
          CREATE INDEX IF NOT EXISTS idx_product_serials_unit_code ON product_serials(store_id, unit_code);

          CREATE TABLE IF NOT EXISTS trade_draft_sales (
              id TEXT PRIMARY KEY,
              draft_number TEXT NOT NULL UNIQUE,
              store_id TEXT NOT NULL,
              salesman_id TEXT NOT NULL,
              salesman_name TEXT NOT NULL,
              customer_id TEXT,
              customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
              customer_phone TEXT,
              customer_cnic TEXT,
              customer_address TEXT,
              items_json TEXT NOT NULL DEFAULT '[]',
              subtotal_cents INTEGER NOT NULL DEFAULT 0,
              discount_cents INTEGER NOT NULL DEFAULT 0,
              tax_cents INTEGER NOT NULL DEFAULT 0,
              total_cents INTEGER NOT NULL DEFAULT 0,
              payment_preference TEXT NOT NULL DEFAULT 'FULL_PAYMENT',
              installment_draft_json TEXT,
              notes TEXT,
              status TEXT NOT NULL DEFAULT 'PENDING_CASHIER', -- PENDING_CASHIER, COMPLETED, CANCELLED
              final_sale_id TEXT,
              final_invoice_number TEXT,
              cashier_id TEXT,
              cashier_name TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              completed_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_trade_draft_sales_store ON trade_draft_sales(store_id, status, created_at);

          CREATE TABLE IF NOT EXISTS repair_tickets (
              id TEXT PRIMARY KEY,
              ticket_number TEXT NOT NULL UNIQUE,
              repair_barcode TEXT NOT NULL UNIQUE,
              store_id TEXT NOT NULL,
              customer_id TEXT,
              customer_name TEXT NOT NULL,
              customer_phone TEXT NOT NULL DEFAULT '',
              device_name TEXT NOT NULL,
              manufacturer_serial TEXT,
              issue_description TEXT NOT NULL,
              quantity INTEGER NOT NULL DEFAULT 1,
              third_party_vendor TEXT,
              third_party_phone TEXT,
              status TEXT NOT NULL DEFAULT 'RECEIVED_FROM_CUSTOMER', -- RECEIVED_FROM_CUSTOMER, SENT_TO_THIRD_PARTY, REPAIRED_READY, DELIVERED_TO_CUSTOMER, UNREPAIRABLE_RETURNED
              third_party_cost_cents INTEGER NOT NULL DEFAULT 0,
              customer_charge_cents INTEGER NOT NULL DEFAULT 0,
              advance_paid_cents INTEGER NOT NULL DEFAULT 0,
              customer_paid_cents INTEGER NOT NULL DEFAULT 0,
              customer_received INTEGER NOT NULL DEFAULT 0,
              sent_at TEXT,
              returned_from_vendor_at TEXT,
              delivered_at TEXT,
              notes TEXT,
              created_by_user_id TEXT,
              created_by_name TEXT,
              created_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_repair_tickets_store ON repair_tickets(store_id, status, created_at);
          CREATE INDEX IF NOT EXISTS idx_repair_tickets_barcode ON repair_tickets(repair_barcode);
        `
      }
    ]);
  }

  private computeCurrentFinancialSealHmac(): string {
    const vi = this.rawSqlite.prepare('SELECT db_identity_id, license_id, business_id FROM vault_identity WHERE id = 1').get() as any;
    const salesAgg = this.rawSqlite
      .prepare('SELECT COUNT(*) as cnt, COALESCE(SUM(total_cents), 0) as totalSum, COALESCE(SUM(paid_cents), 0) as paidSum FROM sales')
      .get() as any;
    const stockAgg = this.rawSqlite
      .prepare('SELECT COUNT(*) as cnt, COALESCE(ROUND(SUM(current_stock) * 1000), 0) as stockMilli FROM inventory_levels')
      .get() as any;
    const chainTail = this.rawSqlite
      .prepare('SELECT seq, entry_hash FROM integrity_audit_chain ORDER BY seq DESC LIMIT 1')
      .get() as any;

    const canonical = [
      vi?.db_identity_id || this.dbIdentityId,
      vi?.license_id || '',
      vi?.business_id || '',
      String(salesAgg?.cnt || 0),
      String(salesAgg?.totalSum || 0),
      String(salesAgg?.paidSum || 0),
      String(stockAgg?.cnt || 0),
      String(stockAgg?.stockMilli || 0),
      String(chainTail?.seq || 0),
      String(chainTail?.entry_hash || 'GENESIS')
    ].join('|');

    return crypto.createHmac('sha256', this.integrityHmacKey).update(canonical).digest('hex');
  }

  private refreshFinancialSealInternal(): void {
    try {
      const seal = this.computeCurrentFinancialSealHmac();
      const now = new Date().toISOString();
      this.rawSqlite
        .prepare('UPDATE vault_identity SET financial_seal_hmac = ?, updated_at = ? WHERE id = 1')
        .run(seal, now);
    } catch {
      // Table may not exist during very early migration bootstrap
    }
  }

  private initializeOrVerifyVaultIdentity(recomputeInitialSeal: boolean): void {
    const existing = this.rawSqlite.prepare('SELECT * FROM vault_identity WHERE id = 1').get() as any;
    const inferredStore = this.rawSqlite
      .prepare(`SELECT license_id, business_id FROM stores WHERE license_id != '' ORDER BY is_headquarters DESC, created_at ASC LIMIT 1`)
      .get() as any;

    const effectiveLic = this.securityOptions.licenseId || existing?.license_id || inferredStore?.license_id || '';
    const effectiveBiz = this.securityOptions.businessId || existing?.business_id || inferredStore?.business_id || '';
    const now = new Date().toISOString();

    if (!existing) {
      if (!this.dbIdentityId) {
        this.dbIdentityId = this.securityOptions.dbIdentityId || `dbid_${crypto.randomUUID().replace(/-/g, '')}`;
      }
      this.rawSqlite
        .prepare(`
          INSERT INTO vault_identity (id, db_identity_id, license_id, business_id, financial_seal_hmac, created_at, updated_at)
          VALUES (1, ?, ?, ?, '', ?, ?)
        `)
        .run(this.dbIdentityId, effectiveLic, effectiveBiz, now, now);
      this.appendIntegrityAuditInternal('VAULT_INITIALIZED', 'DATABASE_VAULT', this.dbIdentityId, {
        licenseId: effectiveLic,
        businessId: effectiveBiz
      });
      this.refreshFinancialSealInternal();
      return;
    }

    this.dbIdentityId = existing.db_identity_id || this.dbIdentityId || `dbid_${crypto.randomUUID().replace(/-/g, '')}`;

    // Verify ownership inside SQLite matches expected license if configured
    if (
      this.securityOptions.licenseId &&
      existing.license_id &&
      existing.license_id !== this.securityOptions.licenseId
    ) {
      const mismatch = new DatabaseSecurityViolationError(
        'DB_LICENSE_MISMATCH',
        `Vault internal license "${existing.license_id}" does not match active license "${this.securityOptions.licenseId}".`,
        { vaultLicenseId: existing.license_id, expectedLicenseId: this.securityOptions.licenseId }
      );
      this.securityOptions.onSecurityEvent?.({
        violationType: mismatch.violationType,
        severity: mismatch.severity,
        message: mismatch.message,
        details: mismatch.details
      });
      throw mismatch;
    }

    if (!existing.license_id && effectiveLic) {
      this.rawSqlite
        .prepare('UPDATE vault_identity SET license_id = ?, business_id = ?, updated_at = ? WHERE id = 1')
        .run(effectiveLic, effectiveBiz, now);
      this.refreshFinancialSealInternal();
      return;
    }

    if (recomputeInitialSeal || !existing.financial_seal_hmac) {
      this.refreshFinancialSealInternal();
      return;
    }

    // Verify both financial seal HMAC and append-only audit hash chain
    const integrityCheck = this.verifyDatabaseIntegrity();
    if (!integrityCheck.valid) {
      this.recordSecurityViolationInternal({
        violationType: 'INTEGRITY_CHAIN_BROKEN',
        severity: 'CRITICAL',
        message: integrityCheck.reason || 'Internal financial or audit hash-chain verification failed.',
        details: {
          brokenAtSeq: integrityCheck.brokenAtSeq,
          financialSealValid: integrityCheck.financialSealValid
        }
      });
      this.securityOptions.onSecurityEvent?.({
        violationType: 'INTEGRITY_CHAIN_BROKEN',
        severity: 'CRITICAL',
        message: integrityCheck.reason || 'Internal financial or audit hash-chain verification failed.',
        details: {
          brokenAtSeq: integrityCheck.brokenAtSeq,
          financialSealValid: integrityCheck.financialSealValid
        }
      });
    }
  }

  private createWriteTrackingProxy(targetDb: DatabaseSync): DatabaseSync {
    const READ_ONLY_SQL_RE = /^\s*(SELECT\b|EXPLAIN\b|PRAGMA\s+[a-z0-9_]+\s*;?\s*$)/i;

    const onWriteCompleted = () => {
      if (this.isInternalMutation || this.isClosed) return;
      if (!targetDb.isTransaction) {
        this.isInternalMutation = true;
        try {
          this.refreshFinancialSealInternal();
          this.flushToDisk();
        } finally {
          this.isInternalMutation = false;
        }
      }
    };

    return new Proxy(targetDb, {
      get: (target, prop, receiver) => {
        if (prop === 'exec') {
          return (sql: string) => {
            const res = target.exec(sql);
            if (!READ_ONLY_SQL_RE.test(sql)) {
              onWriteCompleted();
            }
            return res;
          };
        }
        if (prop === 'prepare') {
          return (sql: string) => {
            const stmt = target.prepare(sql);
            if (READ_ONLY_SQL_RE.test(sql)) {
              return stmt;
            }
            return new Proxy(stmt, {
              get: (stTarget, stProp) => {
                if (stProp === 'run') {
                  return (...args: any[]) => {
                    const res = (stTarget.run as any)(...args);
                    onWriteCompleted();
                    return res;
                  };
                }
                const val = (stTarget as any)[stProp];
                return typeof val === 'function' ? val.bind(stTarget) : val;
              }
            });
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
  }

  public flushToDisk(): void {
    if (this.isMemoryOnly || this.isClosed || this.rawSqlite.isTransaction) {
      return;
    }

    const vi = this.rawSqlite
      .prepare('SELECT db_identity_id, license_id, business_id FROM vault_identity WHERE id = 1')
      .get() as any;

    const licenseId = this.securityOptions.licenseId || vi?.license_id || '';
    const businessId = this.securityOptions.businessId || vi?.business_id || '';
    const dbIdentityId = vi?.db_identity_id || this.dbIdentityId || `dbid_${crypto.randomUUID().replace(/-/g, '')}`;
    this.vaultSequence += 1;

    const serialized = this.rawSqlite.serialize();
    const encryptedContainer = encryptVaultContainer(serialized, this.encryptionKey, {
      vaultType: 'LIVE_DB',
      kdf: 'DEK_DIRECT',
      licenseId,
      businessId,
      businessName: this.securityOptions.businessName,
      dbIdentityId,
      schemaVersion: CURRENT_DB_SCHEMA_VERSION,
      appVersion: this.securityOptions.appVersion || '1.0.0',
      terminalId: this.securityOptions.terminalId,
      sequence: this.vaultSequence,
      createdAt: this.vaultCreatedAt,
      updatedAt: new Date().toISOString()
    });

    writeFileAtomicSync(this.dbPath, encryptedContainer);
  }

  public getDbIdentityId(): string {
    return this.dbIdentityId;
  }

  public getDatabaseFilePath(): string {
    return this.dbPath;
  }

  public getLicenseContext(): { licenseId: string; businessId: string; dbIdentityId: string } {
    const vi = this.rawSqlite
      .prepare('SELECT db_identity_id, license_id, business_id FROM vault_identity WHERE id = 1')
      .get() as any;
    return {
      licenseId: this.securityOptions.licenseId || vi?.license_id || '',
      businessId: this.securityOptions.businessId || vi?.business_id || '',
      dbIdentityId: vi?.db_identity_id || this.dbIdentityId
    };
  }

  public updateLicenseBinding(licenseId: string, businessId: string, businessName?: string): void {
    this.securityOptions.licenseId = licenseId;
    this.securityOptions.businessId = businessId;
    if (businessName !== undefined) {
      this.securityOptions.businessName = businessName;
    }
    this.isInternalMutation = true;
    try {
      this.rawSqlite
        .prepare('UPDATE vault_identity SET license_id = ?, business_id = ?, updated_at = ? WHERE id = 1')
        .run(licenseId, businessId, new Date().toISOString());
      this.appendIntegrityAuditInternal('LICENSE_BOUND', 'DATABASE_VAULT', this.dbIdentityId, {
        licenseId,
        businessId
      });
      this.refreshFinancialSealInternal();
      this.flushToDisk();
    } finally {
      this.isInternalMutation = false;
    }
  }

  /**
   * Produces an authenticated, encrypted internal snapshot container (.bmtsnap) bound to this license & DB identity.
   */
  public createEncryptedSnapshotFile(destPath: string, reason: string = 'manual'): {
    header: EncryptedVaultHeader;
    sha256: string;
    sizeBytes: number;
  } {
    this.isInternalMutation = true;
    try {
      this.refreshFinancialSealInternal();
    } finally {
      this.isInternalMutation = false;
    }

    const ctx = this.getLicenseContext();
    const now = new Date().toISOString();
    const serialized = this.rawSqlite.serialize();
    const container = encryptVaultContainer(serialized, this.encryptionKey, {
      vaultType: 'INTERNAL_SNAPSHOT',
      kdf: 'DEK_DIRECT',
      licenseId: ctx.licenseId,
      businessId: ctx.businessId,
      businessName: this.securityOptions.businessName,
      dbIdentityId: ctx.dbIdentityId,
      schemaVersion: CURRENT_DB_SCHEMA_VERSION,
      appVersion: this.securityOptions.appVersion || '1.0.0',
      terminalId: this.securityOptions.terminalId,
      reason,
      sequence: this.vaultSequence,
      createdAt: now,
      updatedAt: now
    });

    writeFileAtomicSync(destPath, container);
    const sha256 = crypto.createHash('sha256').update(container).digest('hex');

    this.recordBackupAudit({
      actionType: 'SNAPSHOT_CREATED',
      backupId: path.basename(destPath),
      reason,
      sizeBytes: container.length,
      sha256,
      status: 'SUCCESS'
    });

    const header: EncryptedVaultHeader = {
      format: 'BMTENC01',
      version: 1,
      vaultType: 'INTERNAL_SNAPSHOT',
      kdf: 'DEK_DIRECT',
      licenseId: ctx.licenseId,
      businessId: ctx.businessId,
      businessName: this.securityOptions.businessName,
      dbIdentityId: ctx.dbIdentityId,
      schemaVersion: CURRENT_DB_SCHEMA_VERSION,
      appVersion: this.securityOptions.appVersion || '1.0.0',
      terminalId: this.securityOptions.terminalId,
      reason,
      sequence: this.vaultSequence,
      payloadSha256: crypto.createHash('sha256').update(serialized).digest('hex'),
      payloadSizeBytes: serialized.byteLength,
      createdAt: now,
      updatedAt: now
    };

    return { header, sha256, sizeBytes: container.length };
  }

  /**
   * Decrypts and validates an internal snapshot file (.bmtsnap) or legacy .db snapshot against the active license.
   */
  public verifyAndDecryptInternalSnapshot(snapshotPath: string): {
    sqliteBytes: Buffer;
    header: EncryptedVaultHeader | null;
  } {
    if (!fs.existsSync(snapshotPath)) {
      throw new DatabaseSecurityViolationError('BACKUP_CORRUPTED', 'Selected snapshot file does not exist.');
    }
    const buf = fs.readFileSync(snapshotPath);
    const ctx = this.getLicenseContext();

    if (isEncryptedVaultBuffer(buf)) {
      const res = decryptVaultContainer(buf, this.encryptionKey, {
        expectedLicenseId: ctx.licenseId || undefined,
        expectedBusinessId: ctx.businessId || undefined,
        expectedVaultTypes: ['INTERNAL_SNAPSHOT', 'LIVE_DB'],
        tamperViolationType: 'BACKUP_TAMPERED',
        licenseMismatchViolationType: 'BACKUP_LICENSE_MISMATCH'
      });

      const normalizedResBytes = normalizeSqliteBufferForMemoryDeserialize(res.sqliteBytes);
      const testDb = new DatabaseSync(':memory:');
      try {
        testDb.deserialize(normalizedResBytes);
        const qc = testDb.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
        if (!qc || qc.quick_check !== 'ok') {
          throw new DatabaseSecurityViolationError('BACKUP_CORRUPTED', 'Snapshot failed SQLite quick_check.');
        }
      } finally {
        testDb.close();
      }
      return { sqliteBytes: normalizedResBytes, header: res.header };
    }

    if (isPlaintextSqliteBuffer(buf)) {
      const normalizedPlain = normalizeSqliteBufferForMemoryDeserialize(buf);
      const testDb = new DatabaseSync(':memory:');
      try {
        testDb.deserialize(normalizedPlain);
        const qc = testDb.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
        if (!qc || qc.quick_check !== 'ok') {
          throw new DatabaseSecurityViolationError('BACKUP_CORRUPTED', 'Legacy SQLite snapshot failed quick_check.');
        }
        if (ctx.licenseId) {
          const hasStores = testDb
            .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='stores'`)
            .get() as any;
          if (hasStores) {
            const matching = testDb
              .prepare('SELECT COUNT(*) as cnt FROM stores WHERE license_id = ?')
              .get(ctx.licenseId) as any;
            const mismatch = testDb
              .prepare(`SELECT license_id FROM stores WHERE license_id != '' AND license_id != ? LIMIT 1`)
              .get(ctx.licenseId) as any;
            if (Number(matching?.cnt || 0) === 0 && mismatch?.license_id) {
              throw new DatabaseSecurityViolationError(
                'BACKUP_LICENSE_MISMATCH',
                `Legacy snapshot belongs to license "${mismatch.license_id}" rather than "${ctx.licenseId}".`
              );
            }
          }
        }
      } finally {
        testDb.close();
      }
      return { sqliteBytes: normalizedPlain, header: null };
    }

    throw new DatabaseSecurityViolationError(
      'BACKUP_CORRUPTED',
      'Selected file is neither an authenticated Billmate snapshot nor a valid SQLite image.'
    );
  }

  /**
   * Performs a crash-safe, journaled restoration of pre-validated SQLite bytes onto the disk vault
   * and rehydrates the active in-memory SQLite engine.
   */
  public atomicRestoreFromValidatedBytes(
    sqliteBytes: Uint8Array,
    meta?: { reason?: string; sourceName?: string }
  ): void {
    const journalPath = `${this.dbPath}.restore_journal.json`;
    const rollbackPath = `${this.dbPath}.pre_restore_rollback`;
    const stagedPath = `${this.dbPath}.restore_staged`;

    if (!this.isMemoryOnly) {
      // 1. Persist pre-restore rollback image + journal marker BEFORE touching live vault
      if (fs.existsSync(this.dbPath)) {
        fs.copyFileSync(this.dbPath, rollbackPath);
      }
      fs.writeFileSync(
        journalPath,
        JSON.stringify({
          targetDbPath: this.dbPath,
          rollbackPath,
          reason: meta?.reason || 'restore',
          startedAt: new Date().toISOString()
        }),
        'utf-8'
      );
    }

    // 2. Hydrate & migrate new in-memory database completely BEFORE closing old handle
    const normalizedRestoreBytes = normalizeSqliteBufferForMemoryDeserialize(sqliteBytes);
    const nextMemDb = new DatabaseSync(':memory:');
    nextMemDb.deserialize(normalizedRestoreBytes);
    nextMemDb.exec(`
      PRAGMA journal_mode = MEMORY;
      PRAGMA temp_store = MEMORY;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
    `);
    const qc = nextMemDb.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
    if (!qc || qc.quick_check !== 'ok') {
      nextMemDb.close();
      if (!this.isMemoryOnly) {
        try { if (fs.existsSync(journalPath)) fs.unlinkSync(journalPath); } catch { /* ignore */ }
        try { if (fs.existsSync(rollbackPath)) fs.unlinkSync(rollbackPath); } catch { /* ignore */ }
      }
      throw new DatabaseSecurityViolationError('BACKUP_CORRUPTED', 'Restored image failed post-load quick_check.');
    }

    // Swap active engine
    const oldDb = this.rawSqlite;
    this.rawSqlite = nextMemDb;
    this.isInternalMutation = true;
    try {
      this.runInitialMigrations();
      this.resealIntegrityAuditChainInternal();
      this.initializeOrVerifyVaultIdentity(true);
      this.recordBackupAuditInternal({
        actionType: 'SNAPSHOT_RESTORED',
        backupId: meta?.sourceName || 'validated-archive',
        reason: meta?.reason || 'restore',
        sizeBytes: sqliteBytes.byteLength,
        sha256: crypto.createHash('sha256').update(sqliteBytes).digest('hex'),
        status: 'SUCCESS'
      });
      this.appendIntegrityAuditInternal('DATABASE_RESTORED', 'DATABASE_VAULT', this.dbIdentityId, {
        sourceName: meta?.sourceName || 'validated-archive',
        reason: meta?.reason || 'restore'
      });
      this.refreshFinancialSealInternal();
    } finally {
      this.isInternalMutation = false;
    }

    this.proxiedDb = this.createWriteTrackingProxy(this.rawSqlite);

    if (!this.isMemoryOnly) {
      // 3. Stage encrypted vault to disk and commit rename atomically, then clear journal
      const ctx = this.getLicenseContext();
      this.vaultSequence += 1;
      const finalBytes = this.rawSqlite.serialize();
      const encrypted = encryptVaultContainer(finalBytes, this.encryptionKey, {
        vaultType: 'LIVE_DB',
        kdf: 'DEK_DIRECT',
        licenseId: ctx.licenseId,
        businessId: ctx.businessId,
        businessName: this.securityOptions.businessName,
        dbIdentityId: ctx.dbIdentityId,
        schemaVersion: CURRENT_DB_SCHEMA_VERSION,
        appVersion: this.securityOptions.appVersion || '1.0.0',
        terminalId: this.securityOptions.terminalId,
        sequence: this.vaultSequence,
        createdAt: this.vaultCreatedAt,
        updatedAt: new Date().toISOString()
      });

      fs.writeFileSync(stagedPath, encrypted);
      fs.renameSync(stagedPath, this.dbPath);

      try { if (fs.existsSync(journalPath)) fs.unlinkSync(journalPath); } catch { /* ignore */ }
      try { if (fs.existsSync(rollbackPath)) fs.unlinkSync(rollbackPath); } catch { /* ignore */ }
    }

    try {
      oldDb.close();
    } catch {
      // Ignore old handle close
    }
  }

  public serializeForAuthorizedExport(): Uint8Array {
    this.isInternalMutation = true;
    try {
      this.refreshFinancialSealInternal();
    } finally {
      this.isInternalMutation = false;
    }
    return this.rawSqlite.serialize();
  }

  public getEncryptionKey(): Buffer {
    return Buffer.from(this.encryptionKey);
  }

  private resealIntegrityAuditChainInternal(): void {
    try {
      const rows = this.rawSqlite
        .prepare('SELECT * FROM integrity_audit_chain ORDER BY seq ASC')
        .all() as any[];
      let prevHash = 'GENESIS_00000000000000000000000000000000';
      const updateStmt = this.rawSqlite.prepare(
        'UPDATE integrity_audit_chain SET prev_hash = ?, entry_hash = ? WHERE seq = ?'
      );
      for (const r of rows) {
        const canonical = `${prevHash}|${r.event_type}|${r.entity_type}|${r.entity_id}|${r.actor_id || ''}|${r.terminal_id || ''}|${r.summary_json}|${r.created_at}`;
        const entryHash = crypto.createHmac('sha256', this.integrityHmacKey).update(canonical).digest('hex');
        updateStmt.run(prevHash, entryHash, r.seq);
        prevHash = entryHash;
      }
    } catch {
      // Non-fatal if table not yet initialized
    }
  }

  private appendIntegrityAuditInternal(
    eventType: string,
    entityType: string,
    entityId: string,
    summary: Record<string, unknown>,
    actorId?: string,
    terminalId?: string
  ): string {
    const tail = this.rawSqlite
      .prepare('SELECT entry_hash FROM integrity_audit_chain ORDER BY seq DESC LIMIT 1')
      .get() as { entry_hash?: string } | undefined;
    const prevHash = tail?.entry_hash || 'GENESIS_00000000000000000000000000000000';
    const createdAt = new Date().toISOString();
    const summaryJson = JSON.stringify(summary || {});
    const canonical = `${prevHash}|${eventType}|${entityType}|${entityId}|${actorId || ''}|${terminalId || this.securityOptions.terminalId || ''}|${summaryJson}|${createdAt}`;
    const entryHash = crypto.createHmac('sha256', this.integrityHmacKey).update(canonical).digest('hex');

    this.rawSqlite
      .prepare(`
        INSERT INTO integrity_audit_chain (prev_hash, entry_hash, event_type, actor_id, terminal_id, entity_type, entity_id, summary_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        prevHash,
        entryHash,
        eventType,
        actorId || null,
        terminalId || this.securityOptions.terminalId || null,
        entityType,
        entityId,
        summaryJson,
        createdAt
      );
    return entryHash;
  }

  public appendIntegrityAudit(
    eventType: string,
    entityType: string,
    entityId: string,
    summary: Record<string, unknown> = {},
    actorId?: string,
    terminalId?: string
  ): string {
    this.isInternalMutation = true;
    try {
      const hash = this.appendIntegrityAuditInternal(eventType, entityType, entityId, summary, actorId, terminalId);
      this.refreshFinancialSealInternal();
      this.flushToDisk();
      return hash;
    } finally {
      this.isInternalMutation = false;
    }
  }

  public verifyDatabaseIntegrity(): {
    valid: boolean;
    quickCheck: string;
    chainEntries: number;
    brokenAtSeq?: number;
    financialSealValid: boolean;
    reason?: string;
  } {
    const qcRow = this.rawSqlite.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
    const quickCheck = qcRow?.quick_check || 'failed';
    if (quickCheck !== 'ok') {
      return {
        valid: false,
        quickCheck,
        chainEntries: 0,
        financialSealValid: false,
        reason: `SQLite quick_check failed: ${quickCheck}`
      };
    }

    const rows = this.rawSqlite
      .prepare('SELECT * FROM integrity_audit_chain ORDER BY seq ASC')
      .all() as any[];

    let expectedPrev = 'GENESIS_00000000000000000000000000000000';
    for (const r of rows) {
      if (r.prev_hash !== expectedPrev) {
        return {
          valid: false,
          quickCheck,
          chainEntries: rows.length,
          brokenAtSeq: r.seq,
          financialSealValid: false,
          reason: `Audit hash chain link broken at seq ${r.seq} (prev_hash mismatch).`
        };
      }
      const canonical = `${r.prev_hash}|${r.event_type}|${r.entity_type}|${r.entity_id}|${r.actor_id || ''}|${r.terminal_id || ''}|${r.summary_json}|${r.created_at}`;
      const computed = crypto.createHmac('sha256', this.integrityHmacKey).update(canonical).digest('hex');
      if (computed !== r.entry_hash) {
        return {
          valid: false,
          quickCheck,
          chainEntries: rows.length,
          brokenAtSeq: r.seq,
          financialSealValid: false,
          reason: `Audit hash chain HMAC forged or modified at seq ${r.seq}.`
        };
      }
      expectedPrev = r.entry_hash;
    }

    const vi = this.rawSqlite.prepare('SELECT financial_seal_hmac FROM vault_identity WHERE id = 1').get() as any;
    const computedSeal = this.computeCurrentFinancialSealHmac();
    const financialSealValid = Boolean(vi?.financial_seal_hmac) && vi.financial_seal_hmac === computedSeal;

    if (!financialSealValid) {
      return {
        valid: false,
        quickCheck,
        chainEntries: rows.length,
        financialSealValid: false,
        reason: 'Financial & inventory HMAC seal mismatch detected.'
      };
    }

    return {
      valid: true,
      quickCheck,
      chainEntries: rows.length,
      financialSealValid: true
    };
  }

  private recordSecurityViolationInternal(params: {
    violationType: SecurityViolationType;
    severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    message: string;
    details?: Record<string, unknown>;
    licenseId?: string;
    businessId?: string;
    terminalId?: string;
  }): string {
    const id = `sec_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const ctx = this.getLicenseContext();
    const now = new Date().toISOString();
    this.rawSqlite
      .prepare(`
        INSERT INTO security_violation_events (
          id, license_id, business_id, terminal_id, violation_type, severity, message, details_json, sync_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
      `)
      .run(
        id,
        params.licenseId ?? ctx.licenseId,
        params.businessId ?? ctx.businessId,
        params.terminalId ?? this.securityOptions.terminalId ?? '',
        params.violationType,
        params.severity || 'HIGH',
        params.message,
        JSON.stringify(params.details || {}),
        now
      );
    return id;
  }

  public recordSecurityViolation(params: {
    violationType: SecurityViolationType;
    severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    message: string;
    details?: Record<string, unknown>;
    licenseId?: string;
    businessId?: string;
    terminalId?: string;
  }): string {
    this.isInternalMutation = true;
    try {
      const id = this.recordSecurityViolationInternal(params);
      this.appendIntegrityAuditInternal('SECURITY_VIOLATION', 'SECURITY_EVENT', id, {
        violationType: params.violationType,
        severity: params.severity || 'HIGH'
      });
      this.refreshFinancialSealInternal();
      this.flushToDisk();
      return id;
    } finally {
      this.isInternalMutation = false;
    }
  }

  private recordBackupAuditInternal(params: {
    actionType: string;
    backupId?: string;
    reason?: string;
    appVersion?: string;
    sizeBytes?: number;
    sha256?: string;
    status: 'SUCCESS' | 'REJECTED' | 'FAILED';
    details?: Record<string, unknown>;
  }): string {
    const id = `bka_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const ctx = this.getLicenseContext();
    const now = new Date().toISOString();
    this.rawSqlite
      .prepare(`
        INSERT INTO backup_audit_history (
          id, license_id, business_id, db_identity_id, terminal_id, action_type,
          backup_id, reason, app_version, size_bytes, sha256, status, details_json, sync_status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
      `)
      .run(
        id,
        ctx.licenseId,
        ctx.businessId,
        ctx.dbIdentityId,
        this.securityOptions.terminalId || '',
        params.actionType,
        params.backupId || null,
        params.reason || null,
        params.appVersion || this.securityOptions.appVersion || '1.0.0',
        params.sizeBytes ?? null,
        params.sha256 || null,
        params.status,
        JSON.stringify(params.details || {}),
        now
      );
    return id;
  }

  public recordBackupAudit(params: {
    actionType: string;
    backupId?: string;
    reason?: string;
    appVersion?: string;
    sizeBytes?: number;
    sha256?: string;
    status: 'SUCCESS' | 'REJECTED' | 'FAILED';
    details?: Record<string, unknown>;
  }): string {
    this.isInternalMutation = true;
    try {
      const id = this.recordBackupAuditInternal(params);
      this.appendIntegrityAuditInternal(params.actionType, 'BACKUP_ARCHIVE', params.backupId || id, {
        status: params.status,
        reason: params.reason
      });
      this.refreshFinancialSealInternal();
      this.flushToDisk();
      return id;
    } finally {
      this.isInternalMutation = false;
    }
  }

  public seedDemoData(): void {
    seedPakistanRetailDatabase(this.proxiedDb as any);
  }

  public getRawDb(): DatabaseSync {
    return this.proxiedDb;
  }

  /**
   * Executes a callback within an atomic ACID SQLite transaction.
   * Automatically refreshes the HMAC financial seal on commit and flushes the encrypted vault atomically,
   * or rolls back completely if any exception occurs.
   */
  public runTransaction<T>(action: (db: DatabaseSync) => T): T {
    this.rawSqlite.exec('BEGIN IMMEDIATE;');
    try {
      const result = action(this.proxiedDb);
      this.isInternalMutation = true;
      try {
        this.refreshFinancialSealInternal();
      } finally {
        this.isInternalMutation = false;
      }
      this.rawSqlite.exec('COMMIT;');
      this.flushToDisk();
      return result;
    } catch (err) {
      try {
        this.rawSqlite.exec('ROLLBACK;');
      } catch {
        // Rollback attempt
      }
      throw err;
    }
  }

  public close(): void {
    if (this.isClosed) return;
    try {
      if (!this.isMemoryOnly && !this.rawSqlite.isTransaction) {
        this.isInternalMutation = true;
        try {
          this.refreshFinancialSealInternal();
        } finally {
          this.isInternalMutation = false;
        }
        this.flushToDisk();
      }
    } catch {
      // Best-effort flush before close
    }
    this.isClosed = true;
    this.rawSqlite.close();
  }
}
