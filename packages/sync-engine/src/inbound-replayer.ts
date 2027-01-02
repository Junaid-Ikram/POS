import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { SyncInboxRepository } from '../../database/src/repositories/sync-inbox.repository.ts';
import type { SyncEnvelope, SyncBatchResponse, InventoryDeltaPayload } from './types.ts';
import { InventoryDeltaResolver } from './inventory-delta-resolver.ts';

export class InboundReplayer {
  private db: DatabaseSync;
  private inboxRepo: SyncInboxRepository;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.inboxRepo = new SyncInboxRepository(db);
  }

  /**
   * Processes a batch of incoming envelopes with full idempotency and transactional ACID guarantees.
   */
  public processBatch(envelopes: SyncEnvelope[]): SyncBatchResponse {
    let acceptedCount = 0;
    let duplicateCount = 0;
    let failedCount = 0;
    const errors: string[] = [];
    const processedIds: string[] = [];

    for (const envelope of envelopes) {
      if (!envelope || !envelope.id) continue;

      if (this.inboxRepo.isAlreadyProcessed(envelope.id)) {
        duplicateCount++;
        processedIds.push(envelope.id);
        continue;
      }

      try {
        this.applyEnvelope(envelope);
        acceptedCount++;
        processedIds.push(envelope.id);
      } catch (err: any) {
        failedCount++;
        errors.push(`Failed envelope ${envelope.id} (${envelope.entityType}): ${err.message}`);
      }
    }

    return {
      success: failedCount === 0,
      acceptedCount,
      duplicateCount,
      failedCount,
      errors: errors.length > 0 ? errors : undefined,
      processedIds
    };
  }

  /**
   * Applies an individual envelope inside an atomic SQLite transaction.
   */
  public applyEnvelope(envelope: SyncEnvelope): void {
    this.db.exec('BEGIN IMMEDIATE;');
    this.db.exec('PRAGMA defer_foreign_keys = ON;');
    try {
      switch (envelope.entityType) {
        case 'STORE':
          this.replayStore(envelope);
          break;
        case 'STORE_SETTINGS':
        case 'SETTINGS':
          this.replayStoreSettings(envelope);
          break;
        case 'CUSTOM_ROLE':
          this.replayCustomRole(envelope);
          break;
        case 'USER':
          this.replayUser(envelope);
          break;
        case 'TAX_RATE':
          this.replayTaxRate(envelope);
          break;
        case 'CATEGORY':
          this.replayCategory(envelope);
          break;
        case 'BRAND':
          this.replayBrand(envelope);
          break;
        case 'PRODUCT':
          this.replayProduct(envelope);
          break;
        case 'PRODUCT_VARIANT':
          this.replayProductVariant(envelope);
          break;
        case 'PRODUCT_BATCH':
          this.replayProductBatch(envelope);
          break;
        case 'INVENTORY_DELTA':
        case 'INVENTORY':
          this.replayInventoryDelta(envelope);
          break;
        case 'CUSTOMER':
          this.replayCustomer(envelope);
          break;
        case 'CUSTOMER_LEDGER':
          this.replayCustomerLedger(envelope);
          break;
        case 'SALE':
          this.replaySale(envelope);
          break;
        case 'REFUND':
          this.replayRefund(envelope);
          break;
        case 'CASH_SESSION':
          this.replayCashSession(envelope);
          break;
        case 'CASH_MOVEMENT':
          this.replayCashMovement(envelope);
          break;
        case 'PARKED_SALE':
          this.replayParkedSale(envelope);
          break;
        case 'RESTAURANT_FLOOR':
          this.replayRestaurantFloor(envelope);
          break;
        case 'RESTAURANT_TABLE':
          this.replayRestaurantTable(envelope);
          break;
        case 'RESTAURANT_KOT':
          this.replayRestaurantKot(envelope);
          break;
        case 'SUPPLIER':
          this.replaySupplier(envelope);
          break;
        case 'PURCHASE_ORDER':
          this.replayPurchaseOrder(envelope);
          break;
        case 'SIZING_CHART':
          this.replaySizingChart(envelope);
          break;
        case 'TENANT_KV':
          this.replayTenantKv(envelope);
          break;
        case 'INVENTORY_CONFLICT_RESOLUTION':
          this.replayInventoryConflictResolution(envelope);
          break;
        case 'PRODUCT_SERIAL':
          this.replayProductSerial(envelope);
          break;
        case 'COMMERCIAL_DOCUMENT':
          this.replayCommercialDocument(envelope);
          break;
        case 'INSTALLMENT_CONTRACT':
          this.replayInstallmentContract(envelope);
          break;
        case 'INSTALLMENT_SCHEDULE':
          this.replayInstallmentSchedule(envelope);
          break;
        case 'INSTALLMENT_PAYMENT':
          this.replayInstallmentPayment(envelope);
          break;
        case 'INVOICE_SIGNATURE':
          this.replayInvoiceSignature(envelope);
          break;
        case 'INVOICE_SIGNING_PUBKEY':
          this.replayInvoiceSigningPubkey(envelope);
          break;
        case 'TRADE_DRAFT_SALE':
          this.replayTradeDraftSale(envelope);
          break;
        case 'REPAIR_TICKET':
          this.replayRepairTicket(envelope);
          break;
        default:
          break;
      }

      // Record in sync_inbox so it is NEVER applied twice
      this.inboxRepo.recordProcessed({
        id: envelope.id,
        originTerminalId: envelope.originTerminalId || 'remote',
        originStoreId: envelope.originStoreId || 'store_default',
        entityType: envelope.entityType,
        entityId: envelope.entityId || envelope.id,
        changeType: envelope.changeType || 'UPSERT',
        payloadJson: typeof envelope.payload === 'string' ? envelope.payload : JSON.stringify(envelope.payload ?? {}),
        lamportTimestamp: envelope.lamportTimestamp || 0
      });

      this.db.exec('COMMIT;');
    } catch (err) {
      try { this.db.exec('ROLLBACK;'); } catch { /* ignore */ }
      throw err;
    }
  }

  private parsePayload(envelope: SyncEnvelope): any {
    if (typeof envelope.payload === 'string') {
      try { return JSON.parse(envelope.payload); } catch { return null; }
    }
    return envelope.payload;
  }

  /**
   * Causal / Timestamp Conflict Guard:
   * Prevents a delayed older offline packet from overwriting a newer local edit.
   */
  private isStaleUpdate(entityType: string, entityId: string, envelope: SyncEnvelope, existingUpdatedAt?: string | null): boolean {
    if (!entityId) return false;

    // 1. Check highest witnessed Lamport timestamp for this entity in sync_inbox
    if (envelope.lamportTimestamp && envelope.lamportTimestamp > 0) {
      const prevInbox = this.db.prepare(`
        SELECT MAX(lamport_timestamp) as maxLamport
        FROM sync_inbox
        WHERE entity_type = ? AND entity_id = ?
      `).get(entityType, entityId) as any;
      if (prevInbox?.maxLamport && envelope.lamportTimestamp < prevInbox.maxLamport) {
        return true;
      }
    }

    // 2. Compare ISO updated_at timestamps when both are valid dates and local row was modified more recently
    const payload = this.parsePayload(envelope);
    const incomingIso = payload?.updatedAt || payload?.updated_at || envelope.createdAt;
    if (existingUpdatedAt && incomingIso) {
      const localMs = new Date(existingUpdatedAt).getTime();
      const incomingMs = new Date(incomingIso).getTime();
      if (!Number.isNaN(localMs) && !Number.isNaN(incomingMs) && incomingMs + 500 < localMs) {
        return true;
      }
    }

    return false;
  }

  private ensureStoreExists(storeId: string, licenseId: string = '', businessId: string = '', nameHint: string = 'Synced Store'): void {
    if (!storeId) return;
    const existing = this.db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId);
    if (existing) return;

    const now = new Date().toISOString();
    const baseCode = `STR-${storeId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || '001'}`;
    const codeCollision = this.db.prepare('SELECT id FROM stores WHERE code = ?').get(baseCode);
    const safeCode = codeCollision ? `${baseCode}-${Math.random().toString(36).slice(2, 5).toUpperCase()}` : baseCode;

    this.db.prepare(`
      INSERT INTO stores (
        id, name, code, vertical, license_id, business_id, phone, address, city, currency, is_headquarters, created_at, updated_at
      ) VALUES (?, ?, ?, 'GENERAL_RETAIL', ?, ?, '', '', 'Lahore', 'PKR', 1, ?, ?)
    `).run(storeId, nameHint, safeCode, licenseId, businessId || storeId, now, now);
  }

  private resolveSafeUserId(preferredUserId?: string, storeId?: string, licenseId: string = ''): string {
    if (preferredUserId) {
      const exists = this.db.prepare('SELECT id FROM users WHERE id = ?').get(preferredUserId);
      if (exists) return preferredUserId;
    }
    const anyUser = this.db.prepare('SELECT id FROM users LIMIT 1').get() as any;
    if (anyUser?.id) return anyUser.id;

    // Create system replication operator if no user has arrived yet
    const fallbackStoreId = storeId || 'store_default';
    this.ensureStoreExists(fallbackStoreId, licenseId, fallbackStoreId);
    const fallbackId = preferredUserId || `usr_sync_${fallbackStoreId.slice(-8)}`;
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT OR IGNORE INTO users (
        id, store_id, license_id, business_id, username, full_name, pin_hash, salt, role, is_active, permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'Synced Operator', '0000', 'sync_salt', 'CASHIER', 0, '[]', ?, ?)
    `).run(fallbackId, fallbackStoreId, licenseId, fallbackStoreId, `sync_op_${fallbackId.slice(-6)}`, now, now);
    return fallbackId;
  }

  private replayStore(envelope: SyncEnvelope): void {
    const store = this.parsePayload(envelope);
    if (!store) return;
    const id = store.id || store.storeId || envelope.entityId;
    if (!id) return;

    const now = new Date().toISOString();
    let code = (store.code || id.slice(0, 8)).toUpperCase();
    const conflictingCode = this.db.prepare('SELECT id FROM stores WHERE code = ? AND id != ?').get(code, id) as any;
    if (conflictingCode) {
      code = `${code}-${id.slice(-4).toUpperCase()}`;
    }

    this.db.prepare(`
      INSERT INTO stores (
        id, name, code, vertical, license_id, business_id, phone, address, city,
        currency, tax_registration_number, is_headquarters, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        code = excluded.code,
        vertical = excluded.vertical,
        license_id = CASE WHEN excluded.license_id != '' THEN excluded.license_id ELSE stores.license_id END,
        business_id = CASE WHEN excluded.business_id != '' THEN excluded.business_id ELSE stores.business_id END,
        phone = COALESCE(excluded.phone, stores.phone),
        address = COALESCE(excluded.address, stores.address),
        city = excluded.city,
        currency = excluded.currency,
        tax_registration_number = COALESCE(excluded.tax_registration_number, stores.tax_registration_number),
        updated_at = excluded.updated_at
    `).run(
      id,
      store.name || 'My Store',
      code,
      store.vertical || 'GENERAL_RETAIL',
      store.licenseId ?? store.license_id ?? envelope.licenseId ?? '',
      store.businessId ?? store.business_id ?? id,
      store.phone ?? '',
      store.address ?? '',
      store.city || 'Lahore',
      store.currency || 'PKR',
      store.taxRegistrationNumber ?? store.tax_registration_number ?? null,
      store.isHeadquarters !== undefined ? (store.isHeadquarters ? 1 : 0) : 1,
      store.createdAt || store.created_at || envelope.createdAt || now,
      store.updatedAt || store.updated_at || now
    );
  }

  private replayStoreSettings(envelope: SyncEnvelope): void {
    const s = this.parsePayload(envelope);
    if (!s) return;
    const storeId = s.storeId || s.store_id || envelope.entityId || envelope.originStoreId;
    if (!storeId) return;

    this.ensureStoreExists(storeId, s.licenseId || envelope.licenseId || '', s.businessId || storeId, s.name || 'Synced Store');
    const now = new Date().toISOString();

    // Update store profile fields if included in settings update
    if (s.name || s.phone !== undefined || s.address !== undefined || s.city || s.vertical || s.taxRegistrationNumber !== undefined) {
      this.db.prepare(`
        UPDATE stores
        SET name = COALESCE(?, name),
            phone = COALESCE(?, phone),
            address = COALESCE(?, address),
            city = COALESCE(?, city),
            vertical = COALESCE(?, vertical),
            tax_registration_number = COALESCE(?, tax_registration_number),
            updated_at = ?
        WHERE id = ?
      `).run(
        s.name || null,
        s.phone !== undefined ? s.phone : null,
        s.address !== undefined ? s.address : null,
        s.city || null,
        s.vertical || null,
        s.taxRegistrationNumber !== undefined ? s.taxRegistrationNumber : null,
        now,
        storeId
      );
    }

    const hasTaxField = s.defaultTaxRateId !== undefined || s.default_tax_rate_id !== undefined || s.defaultTaxRateIdCleared !== undefined;
    const resolvedDefaultTaxId = s.defaultTaxRateIdCleared ? null : ((s.defaultTaxRateId ?? s.default_tax_rate_id) || null);
    const posChargesJson = Array.isArray(s.posCharges)
      ? JSON.stringify(s.posCharges)
      : (typeof s.pos_charges_json === 'string' ? s.pos_charges_json : null);
    const receiptConfigJson = s.receiptConfig && typeof s.receiptConfig === 'object'
      ? JSON.stringify(s.receiptConfig)
      : (typeof s.receipt_config_json === 'string' ? s.receipt_config_json : null);

    const preventLocalOversell = s.preventLocalOversell !== undefined
      ? (s.preventLocalOversell ? 1 : 0)
      : (s.prevent_local_oversell !== undefined ? Number(s.prevent_local_oversell) : 1);
    const terminalSafetyBufferQty = s.terminalSafetyBufferQty !== undefined
      ? Number(s.terminalSafetyBufferQty || 0)
      : (s.terminal_safety_buffer_qty !== undefined ? Number(s.terminal_safety_buffer_qty || 0) : 0);

    const tradeSubvertical = s.tradeSubvertical ?? s.trade_subvertical ?? 'SOLAR_ELECTRONICS';
    const paperInvoiceConfigJson =
      s.paperInvoiceConfig && typeof s.paperInvoiceConfig === 'object'
        ? JSON.stringify(s.paperInvoiceConfig)
        : typeof s.paperInvoiceConfigJson === 'string'
          ? s.paperInvoiceConfigJson
          : typeof s.paper_invoice_config_json === 'string'
            ? s.paper_invoice_config_json
            : null;
    const defaulterSettingsJson =
      s.defaulterSettings && typeof s.defaulterSettings === 'object'
        ? JSON.stringify(s.defaulterSettings)
        : typeof s.defaulterSettingsJson === 'string'
          ? s.defaulterSettingsJson
          : typeof s.defaulter_settings_json === 'string'
            ? s.defaulter_settings_json
            : null;

    this.db.prepare(`
      INSERT INTO store_settings (
        store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, default_tax_rate_id,
        pos_charges_json, receipt_config_json, round_to_nearest_rupee, allow_cashier_toggle_charges,
        prevent_local_oversell, terminal_safety_buffer_qty,
        trade_subvertical, paper_invoice_config_json, defaulter_settings_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, '[]'), COALESCE(?, '{}'), ?, ?, ?, ?, ?, COALESCE(?, '{}'), COALESCE(?, '{}'), ?, ?)
      ON CONFLICT(store_id) DO UPDATE SET
        shift_mode = COALESCE(excluded.shift_mode, store_settings.shift_mode),
        receipt_header = COALESCE(excluded.receipt_header, store_settings.receipt_header),
        receipt_footer = COALESCE(excluded.receipt_footer, store_settings.receipt_footer),
        enable_barcode_printing = COALESCE(excluded.enable_barcode_printing, store_settings.enable_barcode_printing),
        default_tax_rate_id = CASE WHEN ? = 1 THEN excluded.default_tax_rate_id ELSE store_settings.default_tax_rate_id END,
        pos_charges_json = CASE WHEN ? IS NOT NULL THEN excluded.pos_charges_json ELSE store_settings.pos_charges_json END,
        receipt_config_json = CASE WHEN ? IS NOT NULL THEN excluded.receipt_config_json ELSE store_settings.receipt_config_json END,
        round_to_nearest_rupee = COALESCE(excluded.round_to_nearest_rupee, store_settings.round_to_nearest_rupee),
        allow_cashier_toggle_charges = COALESCE(excluded.allow_cashier_toggle_charges, store_settings.allow_cashier_toggle_charges),
        prevent_local_oversell = COALESCE(excluded.prevent_local_oversell, store_settings.prevent_local_oversell),
        terminal_safety_buffer_qty = COALESCE(excluded.terminal_safety_buffer_qty, store_settings.terminal_safety_buffer_qty),
        trade_subvertical = CASE WHEN ? IS NOT NULL THEN excluded.trade_subvertical ELSE store_settings.trade_subvertical END,
        paper_invoice_config_json = CASE WHEN ? IS NOT NULL THEN excluded.paper_invoice_config_json ELSE store_settings.paper_invoice_config_json END,
        defaulter_settings_json = CASE WHEN ? IS NOT NULL THEN excluded.defaulter_settings_json ELSE store_settings.defaulter_settings_json END,
        updated_at = excluded.updated_at
    `).run(
      storeId,
      s.shiftMode || s.shift_mode || 'MULTIPLE_CASHIERS',
      s.receiptHeader ?? s.receipt_header ?? null,
      s.receiptFooter ?? s.receipt_footer ?? null,
      s.enableBarcodePrinting !== undefined
        ? (s.enableBarcodePrinting ? 1 : 0)
        : (s.enable_barcode_printing !== undefined ? Number(s.enable_barcode_printing) : 1),
      resolvedDefaultTaxId,
      posChargesJson,
      receiptConfigJson,
      s.roundToNearestRupee !== undefined ? (s.roundToNearestRupee ? 1 : 0) : (s.round_to_nearest_rupee !== undefined ? Number(s.round_to_nearest_rupee) : 0),
      s.allowCashierToggleCharges !== undefined ? (s.allowCashierToggleCharges ? 1 : 0) : (s.allow_cashier_toggle_charges !== undefined ? Number(s.allow_cashier_toggle_charges) : 1),
      preventLocalOversell,
      terminalSafetyBufferQty,
      tradeSubvertical,
      paperInvoiceConfigJson,
      defaulterSettingsJson,
      s.createdAt || s.created_at || envelope.createdAt || now,
      s.updatedAt || s.updated_at || now,
      hasTaxField ? 1 : 0,
      posChargesJson,
      receiptConfigJson,
      s.tradeSubvertical ?? s.trade_subvertical ?? null,
      paperInvoiceConfigJson,
      defaulterSettingsJson
    );
  }

  private replayCustomRole(envelope: SyncEnvelope): void {
    const role = this.parsePayload(envelope);
    const roleId = role?.id || envelope.entityId;
    if (!roleId) return;

    if (envelope.changeType === 'DELETE') {
      this.db.prepare('DELETE FROM custom_roles WHERE id = ?').run(roleId);
      return;
    }

    if (!role) return;
    const storeId = role.storeId || role.store_id || envelope.originStoreId || 'store_default';
    const licenseId = role.licenseId || role.license_id || envelope.licenseId || '';
    this.ensureStoreExists(storeId, licenseId, storeId);

    const now = new Date().toISOString();
    const permsJson = typeof role.permissionsJson === 'string'
      ? role.permissionsJson
      : typeof role.permissions_json === 'string'
        ? role.permissions_json
        : JSON.stringify(role.permissions || []);

    this.db.prepare(`
      INSERT INTO custom_roles (
        id, license_id, store_id, name, description, is_system_role, permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        permissions_json = excluded.permissions_json,
        updated_at = excluded.updated_at
    `).run(
      roleId,
      licenseId,
      storeId,
      role.name,
      role.description || '',
      role.isSystemRole || role.is_system_role ? 1 : 0,
      permsJson,
      role.createdAt || role.created_at || envelope.createdAt || now,
      role.updatedAt || role.updated_at || now
    );
  }

  private replayUser(envelope: SyncEnvelope): void {
    const u = this.parsePayload(envelope);
    const id = u?.id || envelope.entityId;
    if (!id) return;

    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE') {
      this.db.prepare('UPDATE users SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
      return;
    }

    if (!u) return;
    const storeId = u.storeId || u.store_id || envelope.originStoreId || 'store_default';
    const licenseId = u.licenseId ?? u.license_id ?? envelope.licenseId ?? '';
    const businessId = u.businessId ?? u.business_id ?? storeId;
    const username = (u.username || `user_${id.slice(-6)}`).trim().toLowerCase();

    this.ensureStoreExists(storeId, licenseId, businessId);

    const permsJson = typeof u.permissionsJson === 'string'
      ? u.permissionsJson
      : typeof u.permissions_json === 'string'
        ? u.permissions_json
        : JSON.stringify(u.permissions || []);

    const isActive = u.isActive !== undefined
      ? (u.isActive ? 1 : 0)
      : (u.is_active !== undefined ? Number(u.is_active) : 1);

    // Check if another user row already holds (license_id, username) with a different id
    const collision = this.db.prepare(
      'SELECT id, updated_at FROM users WHERE license_id = ? AND username = ? AND id != ?'
    ).get(licenseId, username, id) as any;

    if (collision) {
      if (this.isStaleUpdate('USER', collision.id, envelope, collision.updated_at)) {
        return;
      }
      // Update existing user record with latest credentials & status so login works seamlessly
      this.db.prepare(`
        UPDATE users
        SET full_name = ?,
            email = ?,
            phone = ?,
            pin_hash = COALESCE(?, pin_hash),
            salt = COALESCE(?, salt),
            role = ?,
            is_active = ?,
            permissions_json = ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        u.fullName || u.full_name || username,
        u.email ?? null,
        u.phone ?? null,
        u.pinHash || u.pin_hash || null,
        u.salt || null,
        u.role || 'CASHIER',
        isActive,
        permsJson,
        u.updatedAt || u.updated_at || now,
        collision.id
      );
      return;
    }

    // Partial update if pin_hash isn't sent on a profile-only update
    const existingById = this.db.prepare('SELECT pin_hash, salt, updated_at FROM users WHERE id = ?').get(id) as any;
    if (existingById && this.isStaleUpdate('USER', id, envelope, existingById.updated_at)) {
      return;
    }
    const pinHash = u.pinHash || u.pin_hash || existingById?.pin_hash;
    const salt = u.salt || existingById?.salt;
    if (!pinHash || !salt) return;

    this.db.prepare(`
      INSERT INTO users (
        id, store_id, license_id, business_id, username, full_name, email, phone,
        pin_hash, password_hash, salt, role, is_active, requires_pin_change, is_initial_seed,
        permissions_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        store_id = excluded.store_id,
        license_id = CASE WHEN excluded.license_id != '' THEN excluded.license_id ELSE users.license_id END,
        business_id = CASE WHEN excluded.business_id != '' THEN excluded.business_id ELSE users.business_id END,
        username = excluded.username,
        full_name = excluded.full_name,
        email = excluded.email,
        phone = excluded.phone,
        pin_hash = excluded.pin_hash,
        salt = excluded.salt,
        role = excluded.role,
        is_active = excluded.is_active,
        permissions_json = excluded.permissions_json,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      licenseId,
      businessId,
      username,
      u.fullName || u.full_name || username,
      u.email ?? null,
      u.phone ?? null,
      pinHash,
      u.passwordHash ?? u.password_hash ?? null,
      salt,
      u.role || 'CASHIER',
      isActive,
      u.requiresPinChange || u.requires_pin_change ? 1 : 0,
      u.isInitialSeed || u.is_initial_seed ? 1 : 0,
      permsJson,
      u.createdAt || u.created_at || envelope.createdAt || now,
      u.updatedAt || u.updated_at || now
    );
  }

  private replayTaxRate(envelope: SyncEnvelope): void {
    const t = this.parsePayload(envelope);
    if (!t) return;
    const id = t.id || envelope.entityId;
    if (!id) return;

    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE') {
      this.db.prepare('UPDATE products SET tax_rate_id = NULL, updated_at = ? WHERE tax_rate_id = ?').run(now, id);
      this.db.prepare('UPDATE store_settings SET default_tax_rate_id = NULL, updated_at = ? WHERE default_tax_rate_id = ?').run(now, id);
      this.db.prepare('UPDATE tax_rates SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
      return;
    }

    let code = t.code || `TAX-${id.slice(-6).toUpperCase()}`;
    const codeConflict = this.db.prepare('SELECT id FROM tax_rates WHERE code = ? AND id != ?').get(code, id);
    if (codeConflict) {
      code = `${code}-${id.slice(-4).toUpperCase()}`;
    }

    this.db.prepare(`
      INSERT INTO tax_rates (
        id, name, code, jurisdiction, rate_basis_points, tax_type, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        rate_basis_points = excluded.rate_basis_points,
        tax_type = excluded.tax_type,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      t.name || 'Tax Rate',
      code,
      t.jurisdiction || 'PK',
      t.rateBasisPoints ?? t.rate_basis_points ?? 0,
      t.taxType || t.tax_type || 'EXEMPT',
      t.isActive !== undefined ? (t.isActive ? 1 : 0) : (t.is_active !== undefined ? Number(t.is_active) : 1),
      t.createdAt || t.created_at || envelope.createdAt || now,
      t.updatedAt || t.updated_at || now
    );
  }

  private replayCategory(envelope: SyncEnvelope): void {
    const c = this.parsePayload(envelope);
    if (!c) return;
    const id = c.id || envelope.entityId;
    if (!id) return;

    const now = new Date().toISOString();
    let code = c.code || `CAT-${id.slice(-6).toUpperCase()}`;
    const codeConflict = this.db.prepare('SELECT id FROM categories WHERE code = ? AND id != ?').get(code, id);
    if (codeConflict) {
      code = `${code}-${id.slice(-4).toUpperCase()}`;
    }

    this.db.prepare(`
      INSERT INTO categories (
        id, name, code, parent_id, description, default_tax_rate_id, sort_order, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      c.name || 'General',
      code,
      c.parentId ?? c.parent_id ?? null,
      c.description ?? null,
      null,
      c.sortOrder ?? c.sort_order ?? 0,
      c.isActive !== undefined ? (c.isActive ? 1 : 0) : (c.is_active !== undefined ? Number(c.is_active) : 1),
      c.createdAt || c.created_at || envelope.createdAt || now,
      c.updatedAt || c.updated_at || now
    );
  }

  private replayBrand(envelope: SyncEnvelope): void {
    const b = this.parsePayload(envelope);
    if (!b) return;
    const id = b.id || envelope.entityId;
    if (!id) return;

    const now = new Date().toISOString();
    let code = b.code || `BRD-${id.slice(-6).toUpperCase()}`;
    const codeConflict = this.db.prepare('SELECT id FROM brands WHERE code = ? AND id != ?').get(code, id);
    if (codeConflict) {
      code = `${code}-${id.slice(-4).toUpperCase()}`;
    }

    this.db.prepare(`
      INSERT INTO brands (
        id, name, code, manufacturer, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        manufacturer = excluded.manufacturer,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      b.name || 'General Brand',
      code,
      b.manufacturer ?? null,
      b.isActive !== undefined ? (b.isActive ? 1 : 0) : (b.is_active !== undefined ? Number(b.is_active) : 1),
      b.createdAt || b.created_at || envelope.createdAt || now,
      b.updatedAt || b.updated_at || now
    );
  }

  private replayProduct(envelope: SyncEnvelope): void {
    const prod = this.parsePayload(envelope);
    const id = prod?.id || envelope.entityId;
    if (!id) return;

    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE' || prod?.isActive === false || prod?.is_active === 0) {
      const existing = this.db.prepare('SELECT id FROM products WHERE id = ?').get(id);
      if (existing) {
        this.db.prepare('UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
      }
      return;
    }

    if (!prod) return;
    const storeId = prod.storeId || prod.store_id || envelope.originStoreId || 'store_default';
    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);

    // Ensure optional FK references exist or resolve cleanly
    let categoryId = prod.categoryId ?? prod.category_id ?? null;
    if (categoryId) {
      const catExists = this.db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
      if (!catExists) {
        const safeCatCode = `CAT-${String(categoryId).replace(/[^a-zA-Z0-9]/g, '').slice(-8).toUpperCase()}`;
        this.db.prepare(`
          INSERT OR IGNORE INTO categories (id, name, code, is_active, created_at, updated_at)
          VALUES (?, ?, ?, 1, ?, ?)
        `).run(categoryId, prod.categoryName || 'Synced Category', safeCatCode, now, now);
      }
    }

    let brandId = prod.brandId ?? prod.brand_id ?? null;
    if (brandId) {
      const brandExists = this.db.prepare('SELECT id FROM brands WHERE id = ?').get(brandId);
      if (!brandExists) {
        const safeBrandCode = `BRD-${String(brandId).replace(/[^a-zA-Z0-9]/g, '').slice(-8).toUpperCase()}`;
        this.db.prepare(`
          INSERT OR IGNORE INTO brands (id, name, code, is_active, created_at, updated_at)
          VALUES (?, ?, ?, 1, ?, ?)
        `).run(brandId, prod.brandName || 'Synced Brand', safeBrandCode, now, now);
      }
    }

    let taxRateId = prod.taxRateId ?? prod.tax_rate_id ?? null;
    if (taxRateId) {
      const taxExists = this.db.prepare('SELECT id FROM tax_rates WHERE id = ?').get(taxRateId);
      if (!taxExists) taxRateId = null;
    }

    const existingProd = this.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (existingProd && this.isStaleUpdate('PRODUCT', id, envelope, existingProd.updated_at)) {
      return;
    }

    let sku = (prod.sku || existingProd?.sku || `SKU-${id.slice(-6).toUpperCase()}`).trim();
    const skuCollision = this.db.prepare('SELECT id FROM products WHERE sku = ? AND id != ?').get(sku, id) as any;
    if (skuCollision) {
      sku = `${sku}-${id.slice(-4).toUpperCase()}`;
    }

    const barcode = (prod.barcode || existingProd?.barcode || sku).trim();
    const name = (prod.name || existingProd?.name || 'Synced Item').trim();
    const bundlePromoStr = prod.bundlePromo ? JSON.stringify(prod.bundlePromo) : (prod.bundle_promo_json ?? existingProd?.bundle_promo_json ?? null);
    const bulkTierStr = prod.bulkTier ? JSON.stringify(prod.bulkTier) : (prod.bulk_tier_json ?? existingProd?.bulk_tier_json ?? null);

    this.db.prepare(`
      INSERT INTO products (
        id, store_id, category_id, brand_id, tax_rate_id, name, urdu_name, description, sku, barcode,
        additional_barcodes_json, unit, cost_price_cents, selling_price_cents, wholesale_price_cents, min_price_cents,
        has_variants, has_batches, is_controlled_medicine, requires_prescription, is_weighing_scale,
        rack_location, serial_tracking_enabled, warranty_days, bundle_promo_json, bulk_tier_json,
        near_expiry_discount_pct, fabric, model_number, technical_specs, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category_id = COALESCE(excluded.category_id, products.category_id),
        brand_id = COALESCE(excluded.brand_id, products.brand_id),
        tax_rate_id = COALESCE(excluded.tax_rate_id, products.tax_rate_id),
        name = excluded.name,
        urdu_name = COALESCE(excluded.urdu_name, products.urdu_name),
        description = COALESCE(excluded.description, products.description),
        sku = excluded.sku,
        barcode = excluded.barcode,
        unit = excluded.unit,
        cost_price_cents = excluded.cost_price_cents,
        selling_price_cents = excluded.selling_price_cents,
        wholesale_price_cents = COALESCE(excluded.wholesale_price_cents, products.wholesale_price_cents),
        min_price_cents = COALESCE(excluded.min_price_cents, products.min_price_cents),
        has_variants = excluded.has_variants,
        has_batches = excluded.has_batches,
        is_controlled_medicine = excluded.is_controlled_medicine,
        requires_prescription = excluded.requires_prescription,
        is_weighing_scale = excluded.is_weighing_scale,
        rack_location = COALESCE(excluded.rack_location, products.rack_location),
        serial_tracking_enabled = excluded.serial_tracking_enabled,
        warranty_days = excluded.warranty_days,
        bundle_promo_json = COALESCE(excluded.bundle_promo_json, products.bundle_promo_json),
        bulk_tier_json = COALESCE(excluded.bulk_tier_json, products.bulk_tier_json),
        near_expiry_discount_pct = excluded.near_expiry_discount_pct,
        fabric = COALESCE(excluded.fabric, products.fabric),
        model_number = COALESCE(excluded.model_number, products.model_number),
        technical_specs = COALESCE(excluded.technical_specs, products.technical_specs),
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      categoryId,
      brandId,
      taxRateId,
      name,
      prod.urduName ?? prod.urdu_name ?? existingProd?.urdu_name ?? null,
      prod.description ?? existingProd?.description ?? null,
      sku,
      barcode,
      prod.additionalBarcodesJson ?? prod.additional_barcodes_json ?? '[]',
      prod.unit || existingProd?.unit || 'PIECE',
      prod.costPriceCents ?? prod.cost_price_cents ?? existingProd?.cost_price_cents ?? 0,
      prod.sellingPriceCents ?? prod.selling_price_cents ?? existingProd?.selling_price_cents ?? 0,
      prod.wholesalePriceCents ?? prod.wholesale_price_cents ?? existingProd?.wholesale_price_cents ?? null,
      prod.minPriceCents ?? prod.min_price_cents ?? existingProd?.min_price_cents ?? null,
      prod.hasVariants ?? prod.has_variants ? 1 : (existingProd?.has_variants ?? 0),
      prod.hasBatches ?? prod.has_batches ? 1 : (existingProd?.has_batches ?? 0),
      prod.isControlledMedicine ?? prod.is_controlled_medicine ? 1 : (existingProd?.is_controlled_medicine ?? 0),
      prod.requiresPrescription ?? prod.requires_prescription ? 1 : (existingProd?.requires_prescription ?? 0),
      prod.isWeighingScale ?? prod.is_weighing_scale ? 1 : (existingProd?.is_weighing_scale ?? 0),
      prod.rackLocation ?? prod.rack_location ?? existingProd?.rack_location ?? null,
      prod.serialTrackingEnabled ?? prod.serial_tracking_enabled ? 1 : (existingProd?.serial_tracking_enabled ?? 0),
      prod.warrantyDays ?? prod.warranty_days ?? existingProd?.warranty_days ?? 0,
      bundlePromoStr,
      bulkTierStr,
      prod.nearExpiryDiscountPct ?? prod.near_expiry_discount_pct ?? existingProd?.near_expiry_discount_pct ?? 0,
      prod.fabric ?? existingProd?.fabric ?? null,
      prod.modelNumber ?? prod.model_number ?? existingProd?.model_number ?? null,
      prod.technicalSpecs ?? prod.technical_specs ?? existingProd?.technical_specs ?? null,
      prod.isActive !== undefined ? (prod.isActive ? 1 : 0) : (prod.is_active !== undefined ? Number(prod.is_active) : 1),
      prod.createdAt || prod.created_at || envelope.createdAt || now,
      prod.updatedAt || prod.updated_at || now
    );

    // Ensure base inventory_levels row exists on receiving terminal
    const existingInv = this.db.prepare(
      'SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL'
    ).get(storeId, id) as any;

    const initialStock = prod.currentStock ?? prod.current_stock ?? prod.initialStock ?? 0;
    const reorderPoint = prod.lowStockThreshold ?? prod.reorderPoint ?? prod.reorder_point ?? 10;

    if (!existingInv) {
      this.db.prepare(`
        INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
        VALUES (?, ?, ?, NULL, ?, ?, 20, ?)
      `).run(
        `inv_${id.slice(-12)}`,
        storeId,
        id,
        initialStock,
        reorderPoint,
        now
      );
    } else if (prod.lowStockThreshold !== undefined || prod.reorderPoint !== undefined || prod.reorder_point !== undefined) {
      // Never silently overwrite existing current_stock from a PRODUCT metadata update envelope;
      // stock mutations after initial creation flow strictly via SALE, REFUND, and INVENTORY_DELTA.
      this.db.prepare(`
        UPDATE inventory_levels SET reorder_point = ?, updated_at = ? WHERE id = ?
      `).run(reorderPoint, now, existingInv.id);
    }

    // Sync variants if attached
    if (Array.isArray(prod.variants)) {
      const activeIds = new Set<string>();
      for (const v of prod.variants) {
        if (v?.id) activeIds.add(v.id);
        this.upsertVariantRecord(id, storeId, v, prod.costPriceCents ?? prod.cost_price_cents ?? 0, now);
      }
      if (envelope.changeType === 'UPDATE') {
        const localVars = this.db.prepare('SELECT id FROM product_variants WHERE product_id = ? AND is_active = 1').all(id) as any[];
        for (const lv of localVars) {
          if (activeIds.size > 0 && !activeIds.has(lv.id)) {
            this.db.prepare('UPDATE product_variants SET is_active = 0, updated_at = ? WHERE id = ?').run(now, lv.id);
            this.db.prepare('DELETE FROM inventory_levels WHERE product_id = ? AND variant_id = ?').run(id, lv.id);
          }
        }
      }
      this.recomputeParentVariantAggregate(storeId, id, now);
    }
  }

  private upsertVariantRecord(productId: string, storeId: string, v: any, fallbackCostCents: number, now: string): void {
    const vId = v.id || `var_${productId.slice(-6)}_${(v.sku || v.variantName || 'v').replace(/[^a-zA-Z0-9]/g, '')}`;
    let vSku = (v.sku || `VSKU-${vId.slice(-6)}`).trim();
    const skuCollision = this.db.prepare('SELECT id FROM product_variants WHERE sku = ? AND id != ?').get(vSku, vId);
    if (skuCollision) vSku = `${vSku}-${vId.slice(-4)}`;

    let vBarcode = (v.barcode || vSku).trim();
    const bcCollision = this.db.prepare('SELECT id FROM product_variants WHERE barcode = ? AND id != ?').get(vBarcode, vId);
    if (bcCollision) vBarcode = `${vBarcode}-${vId.slice(-4)}`;

    const attrsJson = typeof v.attributesJson === 'string'
      ? v.attributesJson
      : typeof v.attributes_json === 'string'
        ? v.attributes_json
        : JSON.stringify({ size: v.size, color: v.color, colorHex: v.colorHex });

    this.db.prepare(`
      INSERT INTO product_variants (
        id, product_id, sku, barcode, variant_name, attributes_json, cost_price_cents, selling_price_cents, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        variant_name = excluded.variant_name,
        attributes_json = excluded.attributes_json,
        cost_price_cents = excluded.cost_price_cents,
        selling_price_cents = excluded.selling_price_cents,
        updated_at = excluded.updated_at
    `).run(
      vId,
      productId,
      vSku,
      vBarcode,
      v.variantName || v.variant_name || 'Variant',
      attrsJson,
      v.costPriceCents ?? v.cost_price_cents ?? fallbackCostCents,
      v.sellingPriceCents ?? v.selling_price_cents ?? 0,
      now,
      now
    );

    const vInv = this.db.prepare(
      'SELECT id FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id = ?'
    ).get(storeId, productId, vId) as any;

    const vStock = v.currentStock ?? v.current_stock ?? v.initialStock ?? 0;
    if (!vInv) {
      // Only seed initial stock when creating the variant row for the first time; subsequent stock mutations use SALE / REFUND / INVENTORY_DELTA
      this.db.prepare(`
        INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
        VALUES (?, ?, ?, ?, ?, 5, 10, ?)
      `).run(`inv_${vId.slice(-12)}`, storeId, productId, vId, vStock, now);
    }
  }

  private replayProductVariant(envelope: SyncEnvelope): void {
    const v = this.parsePayload(envelope);
    if (!v || !v.productId) return;
    const storeId = v.storeId || envelope.originStoreId || 'store_default';
    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE') {
      this.db.prepare('UPDATE product_variants SET is_active = 0, updated_at = ? WHERE id = ?').run(now, v.id || envelope.entityId);
      return;
    }
    this.upsertVariantRecord(v.productId, storeId, v, v.costPriceCents || 0, now);
  }

  private replayProductBatch(envelope: SyncEnvelope): void {
    const b = this.parsePayload(envelope);
    if (!b) return;
    const id = b.id || envelope.entityId;
    const productId = b.productId || b.product_id;
    if (!id || !productId) return;

    const prodExists = this.db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!prodExists) return;

    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO product_batches (
        id, product_id, variant_id, batch_number, mfg_date, expiry_date, cost_price_cents,
        initial_qty, remaining_qty, is_recalled, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        remaining_qty = excluded.remaining_qty,
        is_recalled = excluded.is_recalled,
        updated_at = excluded.updated_at
    `).run(
      id,
      productId,
      b.variantId ?? b.variant_id ?? null,
      b.batchNumber || b.batch_number || 'BATCH-01',
      b.mfgDate ?? b.mfg_date ?? null,
      b.expiryDate || b.expiry_date || now,
      b.costPriceCents ?? b.cost_price_cents ?? 0,
      b.initialQty ?? b.initial_qty ?? b.quantity ?? 0,
      b.remainingQty ?? b.remaining_qty ?? b.quantity ?? 0,
      b.isRecalled || b.is_recalled ? 1 : 0,
      b.createdAt || b.created_at || envelope.createdAt || now,
      b.updatedAt || b.updated_at || now
    );
  }

  private replayInventoryDelta(envelope: SyncEnvelope): void {
    const raw = this.parsePayload(envelope);
    if (!raw) return;

    const productId = raw.productId || raw.product_id || envelope.entityId;
    const storeId = raw.storeId || raw.store_id || envelope.originStoreId || 'store_default';
    if (!productId || !storeId) return;

    const prodExists = this.db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
    if (!prodExists) return;

    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);
    const variantId = raw.variantId ?? raw.variant_id ?? null;
    const deltaQty = Number(raw.deltaQty ?? raw.quantityDelta ?? 0);
    const now = new Date().toISOString();

    // Idempotency check against duplicate adjustment envelopes arriving over both LAN mesh and Central Relay
    const dedupRef = raw.referenceId || null;
    if (dedupRef && String(dedupRef).startsWith('mov_') || (dedupRef && String(dedupRef).startsWith('vadj_'))) {
      const alreadyApplied = this.db
        .prepare('SELECT id FROM inventory_movements WHERE reference_id = ? AND store_id = ? AND product_id = ? AND variant_id IS ? LIMIT 1')
        .get(dedupRef, storeId, productId, variantId);
      if (alreadyApplied) {
        return;
      }
    }

    const row = this.db.prepare(`
      SELECT id, current_stock FROM inventory_levels
      WHERE store_id = ? AND product_id = ? AND variant_id IS ?
    `).get(storeId, productId, variantId) as any;

    const currentStock = row ? row.current_stock : 0;
    const deltaObj: InventoryDeltaPayload = {
      storeId,
      productId,
      variantId: variantId || undefined,
      deltaQty,
      reason: raw.reason || 'Replicated stock adjustment',
      referenceId: raw.referenceId || envelope.id,
      userId: raw.userId
    };
    const newStock = raw.deltaQty !== undefined || raw.quantityDelta !== undefined
      ? InventoryDeltaResolver.applyDelta(currentStock, deltaObj)
      : (raw.newStock ?? currentStock);

    if (row) {
      this.db.prepare(`
        UPDATE inventory_levels
        SET current_stock = ?, updated_at = ?
        WHERE id = ?
      `).run(newStock, now, row.id);
    } else {
      this.db.prepare(`
        INSERT INTO inventory_levels (
          id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at
        ) VALUES (?, ?, ?, ?, ?, 10, 50, ?)
      `).run(
        `inv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        storeId,
        productId,
        variantId,
        newStock,
        now
      );
    }

    if (variantId) {
      const sumRow = this.db.prepare(`
        SELECT COALESCE(SUM(il.current_stock), 0) as total
        FROM inventory_levels il
        JOIN product_variants pv ON il.variant_id = pv.id
        WHERE il.store_id = ? AND il.product_id = ? AND pv.is_active = 1
      `).get(storeId, productId) as any;
      this.db.prepare(`
        UPDATE inventory_levels
        SET current_stock = ?, updated_at = ?
        WHERE store_id = ? AND product_id = ? AND variant_id IS NULL
      `).run(Number(sumRow?.total || 0), now, storeId, productId);
    }

    if (raw.batchId && deltaQty !== 0) {
      this.db.prepare(`
        UPDATE product_batches
        SET remaining_qty = MAX(0, remaining_qty + ?), updated_at = ?
        WHERE id = ?
      `).run(deltaQty, now, raw.batchId);
    }

    if (raw.unitCostCents !== undefined && raw.unitCostCents > 0) {
      this.db.prepare('UPDATE products SET cost_price_cents = ?, updated_at = ? WHERE id = ?')
        .run(raw.unitCostCents, now, productId);
    }

    const effectiveUserId = this.resolveSafeUserId(raw.userId, storeId, envelope.licenseId || '');

    this.db.prepare(`
      INSERT INTO inventory_movements (
        id, store_id, product_id, variant_id, batch_id, type,
        quantity, balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `im_${envelope.id.slice(-10)}_${Math.random().toString(36).substring(2, 6)}`,
      storeId,
      productId,
      variantId,
      raw.batchId || null,
      deltaQty < 0 ? 'SALE' : 'PURCHASE',
      Math.abs(deltaQty),
      newStock,
      raw.unitCostCents || 0,
      raw.referenceId || envelope.id,
      raw.reason || 'Replicated stock adjustment',
      effectiveUserId,
      now
    );

    if (newStock < 0 && deltaQty < 0) {
      this.detectAndRecordInventoryConflict({
        storeId,
        licenseId: envelope.licenseId || '',
        productId,
        variantId,
        synchronizedStock: newStock,
        triggerEnvelope: envelope,
        triggerReason: raw.reason || 'Conflicting offline stock adjustment'
      });
    }
  }

  private replayCustomer(envelope: SyncEnvelope): void {
    const cust = this.parsePayload(envelope);
    const id = cust?.id || envelope.entityId;
    if (!id || !cust) return;

    const storeId = cust.storeId || cust.store_id || envelope.originStoreId || 'store_default';
    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);
    const now = new Date().toISOString();

    const existing = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as any;
    if (existing && this.isStaleUpdate('CUSTOMER', id, envelope, existing.updated_at)) {
      return;
    }

    this.db.prepare(`
      INSERT INTO customers (
        id, store_id, name, phone, email, cnic, address, city,
        credit_limit_cents, current_balance_cents, loyalty_points, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        phone = excluded.phone,
        email = excluded.email,
        cnic = excluded.cnic,
        address = excluded.address,
        city = excluded.city,
        credit_limit_cents = excluded.credit_limit_cents,
        current_balance_cents = CASE WHEN ? = 1 THEN excluded.current_balance_cents ELSE customers.current_balance_cents END,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      cust.name || existing?.name || 'Walk-in Customer',
      cust.phone || existing?.phone || '',
      cust.email ?? existing?.email ?? null,
      cust.cnic ?? existing?.cnic ?? null,
      cust.address ?? existing?.address ?? null,
      cust.city || existing?.city || 'Lahore',
      cust.creditLimitCents ?? cust.credit_limit_cents ?? existing?.credit_limit_cents ?? 0,
      cust.currentBalanceCents ?? cust.current_balance_cents ?? existing?.current_balance_cents ?? 0,
      cust.loyaltyPoints ?? cust.loyalty_points ?? existing?.loyalty_points ?? 0,
      cust.isActive !== undefined ? (cust.isActive ? 1 : 0) : (cust.is_active !== undefined ? Number(cust.is_active) : 1),
      cust.createdAt || cust.created_at || envelope.createdAt || now,
      cust.updatedAt || cust.updated_at || now,
      cust.currentBalanceCents !== undefined || cust.current_balance_cents !== undefined ? 1 : 0
    );
  }

  private replayCustomerLedger(envelope: SyncEnvelope): void {
    const entry = this.parsePayload(envelope);
    const id = entry?.id || envelope.entityId;
    if (!entry || !id) return;

    const existing = this.db.prepare('SELECT id FROM customer_ledger WHERE id = ?').get(id);
    if (existing) return;

    const customerId = entry.customerId || entry.customer_id;
    if (!customerId) return;
    const custExists = this.db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId);
    if (!custExists) return;

    const storeId = entry.storeId || entry.store_id || envelope.originStoreId || 'store_default';
    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);
    const userId = this.resolveSafeUserId(entry.userId || entry.user_id, storeId, envelope.licenseId || '');

    const debitCents = entry.debitCents ?? entry.debit_cents ?? (entry.transactionType === 'DEBIT' ? entry.amountCents || 0 : 0);
    const creditCents = entry.creditCents ?? entry.credit_cents ?? (entry.transactionType !== 'DEBIT' ? (entry.amountCents ?? 0) : 0);
    const balanceAfterCents = entry.balanceAfterCents ?? entry.balance_after_cents ?? 0;

    this.db.prepare(`
      INSERT INTO customer_ledger (
        id, customer_id, store_id, debit_cents, credit_cents, balance_after_cents,
        reference_type, reference_id, notes, user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      customerId,
      storeId,
      debitCents,
      creditCents,
      balanceAfterCents,
      entry.referenceType || entry.reference_type || entry.transactionType || 'PAYMENT',
      entry.referenceId ?? entry.reference_id ?? null,
      entry.notes ?? null,
      userId,
      entry.createdAt || entry.created_at || envelope.createdAt || new Date().toISOString()
    );

    this.db.prepare('UPDATE customers SET current_balance_cents = ?, updated_at = ? WHERE id = ?')
      .run(balanceAfterCents, new Date().toISOString(), customerId);
  }

  private replaySale(envelope: SyncEnvelope): void {
    const sale = this.parsePayload(envelope);
    const saleId = sale?.id || sale?.saleId || envelope.entityId;
    if (!sale || !saleId) return;

    const existing = this.db.prepare('SELECT id FROM sales WHERE id = ?').get(saleId);
    if (existing) return;

    const now = new Date().toISOString();
    const storeId = sale.storeId || sale.store_id || envelope.originStoreId || 'store_default';
    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);

    const registerId = sale.registerId || sale.register_id || envelope.originTerminalId || 'REG-PEER';
    const userId = this.resolveSafeUserId(sale.userId || sale.user_id, storeId, envelope.licenseId || '');
    const sessionId = sale.sessionId || sale.session_id || `session_${storeId}_replicated`;
    const createdAt = sale.createdAt || sale.created_at || envelope.createdAt || now;

    // Ensure referenced cash_session exists
    this.db.prepare(`
      INSERT OR IGNORE INTO cash_sessions (
        id, store_id, register_id, user_id, opening_float_cents, status, opened_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, 'OPEN', ?, ?, ?)
    `).run(sessionId, storeId, registerId, userId, createdAt, createdAt, createdAt);

    let customerId = sale.customerId || sale.customer_id || null;
    if (customerId) {
      const custExists = this.db.prepare('SELECT id FROM customers WHERE id = ?').get(customerId);
      if (!custExists) customerId = null;
    }

    let invoiceNumber = sale.invoiceNumber || sale.invoice_number || `INV-${saleId.slice(-6)}`;
    const invCollision = this.db.prepare('SELECT id FROM sales WHERE invoice_number = ?').get(invoiceNumber);
    if (invCollision) {
      invoiceNumber = `${invoiceNumber}-${saleId.slice(-4)}`;
    }

    const totalCents = sale.totalCents ?? sale.total_cents ?? sale.grandTotalCents ?? 0;
    const posChargesCents = sale.posChargesCents ?? sale.pos_charges_cents ?? 0;
    const chargesJson = Array.isArray(sale.appliedCharges)
      ? JSON.stringify(sale.appliedCharges)
      : (typeof sale.charges_json === 'string' ? sale.charges_json : '[]');
    const originTerminalId = sale.originTerminalId || sale.origin_terminal_id || envelope.originTerminalId || registerId;
    const createdOffline = Boolean(sale.createdOffline ?? sale.created_offline);
    const orderMode = sale.orderMode || sale.order_mode || (sale.tableId || sale.tableNumber ? 'DINE_IN' : 'WALK_IN');
    const rawDeliv = typeof sale.delivery_info_json === 'string'
      ? (() => { try { return JSON.parse(sale.delivery_info_json); } catch { return null; } })()
      : (sale.deliveryInfo || null);
    const mergedDeliv = (rawDeliv || sale.tableId || sale.tableNumber || sale.waiterId || sale.waiterName || sale.kotOrderId || sale.salesmanId || sale.salesmanName || sale.cashierId || sale.cashierName || sale.draftSaleId || sale.draftNumber)
      ? JSON.stringify({
          ...(rawDeliv && typeof rawDeliv === 'object' ? rawDeliv : {}),
          ...(sale.tableId ? { tableId: sale.tableId } : {}),
          ...(sale.tableNumber ? { tableNumber: sale.tableNumber } : {}),
          ...(sale.waiterId ? { waiterId: sale.waiterId } : {}),
          ...(sale.waiterName ? { waiterName: sale.waiterName } : {}),
          ...(sale.kotOrderId ? { kotOrderId: sale.kotOrderId } : {}),
          ...(sale.salesmanId ? { salesmanId: sale.salesmanId } : {}),
          ...(sale.salesmanName ? { salesmanName: sale.salesmanName } : {}),
          ...(sale.cashierId ? { cashierId: sale.cashierId } : {}),
          ...(sale.cashierName ? { cashierName: sale.cashierName } : {}),
          ...(sale.draftSaleId ? { draftSaleId: sale.draftSaleId } : {}),
          ...(sale.draftNumber ? { draftNumber: sale.draftNumber } : {})
        })
      : null;

    // 1. Insert Sales Header
    this.db.prepare(`
      INSERT INTO sales (
        id, invoice_number, store_id, register_id, session_id, user_id, customer_id,
        status, order_mode, delivery_info_json, subtotal_cents, discount_cents, tax_cents, pos_charges_cents, charges_json, total_cents,
        rounded_cents, paid_cents, change_cents, notes, items_count, origin_terminal_id, created_offline,
        sync_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?, ?)
    `).run(
      saleId,
      invoiceNumber,
      storeId,
      registerId,
      sessionId,
      userId,
      customerId,
      sale.status || 'COMPLETED',
      orderMode,
      mergedDeliv,
      sale.subtotalCents ?? sale.subtotal_cents ?? totalCents,
      sale.discountCents ?? sale.discount_cents ?? 0,
      sale.taxCents ?? sale.tax_cents ?? 0,
      posChargesCents,
      chargesJson,
      totalCents,
      sale.roundedCents ?? sale.rounded_cents ?? 0,
      sale.paidCents ?? sale.paid_cents ?? totalCents,
      sale.changeCents ?? sale.change_cents ?? 0,
      sale.notes || null,
      Array.isArray(sale.items) ? sale.items.length : (sale.itemsCount ?? sale.items_count ?? 1),
      originTerminalId,
      createdOffline ? 1 : 0,
      createdAt,
      sale.updatedAt || sale.updated_at || createdAt
    );

    const isHistoricalBackfill = Boolean(sale.isHistoricalBackfill);

    // 2. Insert Sale Items & Deduct Stock (for live sales)
    if (Array.isArray(sale.items)) {
      for (const item of sale.items) {
        const productId = item.productId || item.product_id;
        if (!productId) continue;

        // Ensure product exists so sale_items FK holds even if out-of-order
        const prodRow = this.db.prepare('SELECT id FROM products WHERE id = ?').get(productId);
        if (!prodRow) {
          const stubSku = (item.sku || `SKU-${productId.slice(-6)}`).trim();
          this.db.prepare(`
            INSERT OR IGNORE INTO products (
              id, store_id, sku, barcode, name, unit, cost_price_cents, selling_price_cents, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'PIECE', ?, ?, 1, ?, ?)
          `).run(
            productId,
            storeId,
            stubSku,
            item.barcode || stubSku,
            item.productName || item.name || 'Item',
            item.unitCostCents || 0,
            item.unitPriceCents || 0,
            createdAt,
            createdAt
          );
        }

        const variantId = item.variantId || item.variant_id || null;
        let batchId = item.batchId || item.batch_id || null;
        if (batchId) {
          const batchExists = this.db.prepare('SELECT id FROM product_batches WHERE id = ?').get(batchId);
          if (!batchExists) batchId = null;
        }

        let taxRateId = item.taxRateId || item.tax_rate_id || null;
        if (taxRateId) {
          const taxExists = this.db.prepare('SELECT id FROM tax_rates WHERE id = ?').get(taxRateId);
          if (!taxExists) taxRateId = null;
        }

        const qty = Number(item.quantity || 1);
        const unitPrice = item.unitPriceCents ?? item.unit_price_cents ?? 0;

        this.db.prepare(`
          INSERT OR IGNORE INTO sale_items (
            id, sale_id, product_id, variant_id, batch_id, product_name, sku, barcode,
            quantity, unit_cost_cents, unit_price_cents, discount_type, discount_value,
            discount_cents, tax_rate_id, tax_rate_basis_points, tax_cents, total_cents,
            stock_before_qty, stock_after_qty, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          item.id || `item_${saleId.slice(-8)}_${Math.random().toString(36).substring(2, 6)}`,
          saleId,
          productId,
          variantId,
          batchId,
          item.productName || item.product_name || item.name || 'Item',
          item.sku || '',
          item.barcode || item.sku || 'N/A',
          qty,
          item.unitCostCents ?? item.unit_cost_cents ?? 0,
          unitPrice,
          item.discountType ?? item.discount_type ?? 'FIXED',
          item.discountValue ?? item.discount_value ?? 0,
          item.discountCents ?? item.discount_cents ?? 0,
          taxRateId,
          item.taxRateBasisPoints ?? item.tax_rate_basis_points ?? 0,
          item.taxCents ?? item.tax_cents ?? 0,
          item.totalCents ?? item.total_cents ?? item.netAmountCents ?? Math.round(unitPrice * qty),
          item.stockBeforeQty ?? item.stock_before_qty ?? null,
          item.stockAfterQty ?? item.stock_after_qty ?? null,
          createdAt
        );

        // Deduct stock on peer terminals when sale comes from live replication (skip if explicit INVENTORY_DELTA or historical backfill)
        if (!isHistoricalBackfill && sale.deductStockOnReplay) {
          const invRow = this.db.prepare(
            'SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?'
          ).get(storeId, productId, variantId) as any;

          const preReplayStock = invRow ? Number(invRow.current_stock || 0) : 0;
          const updatedStock = preReplayStock - qty;

          if (invRow) {
            this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?')
              .run(updatedStock, now, invRow.id);
          } else {
            this.db.prepare(`
              INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
              VALUES (?, ?, ?, ?, ?, 10, 20, ?)
            `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, storeId, productId, variantId, updatedStock, now);
          }

          if (variantId) {
            this.recomputeParentVariantAggregate(storeId, productId, now);
          }

          if (batchId) {
            this.db.prepare('UPDATE product_batches SET remaining_qty = MAX(0, remaining_qty - ?), updated_at = ? WHERE id = ?')
              .run(qty, now, batchId);
          }

          // Write immutable movement ledger entry on receiving terminal so stock history shows every terminal's sales
          this.db.prepare(`
            INSERT INTO inventory_movements (
              id, store_id, product_id, variant_id, batch_id, type,
              quantity, balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
            ) VALUES (?, ?, ?, ?, ?, 'SALE', ?, ?, ?, ?, ?, ?, ?)
          `).run(
            `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
            storeId,
            productId,
            variantId,
            batchId,
            -qty,
            updatedStock,
            item.unitCostCents ?? item.unit_cost_cents ?? 0,
            saleId,
            `Synced Sale ${invoiceNumber} from ${originTerminalId}${createdOffline ? ' (Offline)' : ''}`,
            userId,
            createdAt
          );

          // Detect multi-terminal overselling conflict (never silently clamp or overwrite!)
          if (updatedStock < 0) {
            this.detectAndRecordInventoryConflict({
              storeId,
              licenseId: envelope.licenseId || '',
              productId,
              variantId,
              synchronizedStock: updatedStock,
              triggerEnvelope: envelope,
              triggerSaleId: saleId,
              triggerReason: `Multi-terminal oversell on ${invoiceNumber}`
            });
          }
        }
      }
    }

    // 3. Insert Sale Payments
    if (Array.isArray(sale.payments)) {
      for (const payment of sale.payments) {
        this.db.prepare(`
          INSERT OR IGNORE INTO sale_payments (
            id, sale_id, method, amount_cents, reference_number, change_cents, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          payment.id || `pay_${saleId.slice(-8)}_${Math.random().toString(36).substring(2, 6)}`,
          saleId,
          payment.method || payment.paymentMethod || 'CASH',
          payment.amountCents ?? payment.amount_cents ?? 0,
          payment.referenceNumber ?? payment.reference_number ?? payment.reference ?? null,
          payment.changeCents ?? payment.change_cents ?? 0,
          payment.createdAt || payment.created_at || createdAt
        );
      }
    }

    // 4. Replicate Udhaar Customer Balance if live credit sale
    if (!isHistoricalBackfill && customerId && sale.udhaarAmountCents && sale.udhaarAmountCents > 0) {
      const cust = this.db.prepare('SELECT current_balance_cents FROM customers WHERE id = ?').get(customerId) as any;
      if (cust) {
        const nextBal = (cust.current_balance_cents || 0) + sale.udhaarAmountCents;
        this.db.prepare('UPDATE customers SET current_balance_cents = ?, updated_at = ? WHERE id = ?')
          .run(nextBal, now, customerId);
      }
    }
  }

  private replayRefund(envelope: SyncEnvelope): void {
    const ref = this.parsePayload(envelope);
    const saleId = ref?.saleId || envelope.entityId;
    if (!ref || !saleId) return;

    const saleRow = this.db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as any;
    if (!saleRow) return;

    const now = new Date().toISOString();
    const newStatus = ref.newStatus || 'REFUNDED';
    if (ref.refundRecord && typeof ref.refundRecord === 'object') {
      let deliveryMeta: any = {};
      try {
        if (saleRow.delivery_info_json) deliveryMeta = JSON.parse(saleRow.delivery_info_json) || {};
      } catch {
        deliveryMeta = {};
      }
      const priorRefunds: any[] = Array.isArray(deliveryMeta.tradeRefunds) ? deliveryMeta.tradeRefunds : [];
      if (!priorRefunds.some((r) => r.refundId && r.refundId === ref.refundRecord.refundId)) {
        deliveryMeta = {
          ...deliveryMeta,
          tradeRefunds: [...priorRefunds, ref.refundRecord]
        };
      }
      this.db
        .prepare('UPDATE sales SET status = ?, delivery_info_json = ?, updated_at = ? WHERE id = ?')
        .run(newStatus, JSON.stringify(deliveryMeta), now, saleId);
    } else {
      this.db.prepare('UPDATE sales SET status = ?, updated_at = ? WHERE id = ?').run(newStatus, now, saleId);
    }

    if (newStatus === 'REFUNDED') {
      try {
        this.db.prepare(`UPDATE invoice_signatures SET is_revoked = 1 WHERE doc_kind = 'SALE' AND ref_id = ?`).run(saleId);
      } catch { /* ignore if minimal schema */ }
    }

    if (!ref.isHistoricalBackfill && Array.isArray(ref.items)) {
      for (const ret of ref.items) {
        if (ret.restock && ret.productId) {
          const invRow = this.db.prepare(
            'SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?'
          ).get(saleRow.store_id, ret.productId, ret.variantId || null) as any;

          if (invRow) {
            this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?')
              .run(invRow.current_stock + (ret.quantity || 0), now, invRow.id);
          }
          if (ret.variantId) {
            this.recomputeParentVariantAggregate(saleRow.store_id, ret.productId, now);
          }
          if (ret.batchId) {
            this.db.prepare('UPDATE product_batches SET remaining_qty = remaining_qty + ?, updated_at = ? WHERE id = ?')
              .run(ret.quantity || 0, now, ret.batchId);
          }
        }
      }
    }

    if (!ref.isHistoricalBackfill && saleRow.customer_id && ref.totalRefundCents > 0) {
      const cust = this.db.prepare('SELECT current_balance_cents FROM customers WHERE id = ?').get(saleRow.customer_id) as any;
      if (cust) {
        const nextBal = Math.max(0, (cust.current_balance_cents || 0) - ref.totalRefundCents);
        this.db.prepare('UPDATE customers SET current_balance_cents = ?, updated_at = ? WHERE id = ?')
          .run(nextBal, now, saleRow.customer_id);
      }
    }
  }

  private replayTenantKv(envelope: SyncEnvelope): void {
    const kv = this.parsePayload(envelope);
    if (!kv || !kv.key) return;
    const valStr = typeof kv.value === 'string' ? kv.value : JSON.stringify(kv.value ?? null);
    this.db.prepare(`
      INSERT INTO sync_node_state (key, val) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET val = excluded.val
    `).run(kv.key, valStr);
  }

  private recomputeParentVariantAggregate(storeId: string, productId: string, now: string): void {
    const activeVarCount = (this.db
      .prepare('SELECT COUNT(*) as cnt FROM product_variants WHERE product_id = ? AND is_active = 1')
      .get(productId) as any)?.cnt || 0;
    if (activeVarCount === 0) return;

    const sumRow = this.db.prepare(`
      SELECT COALESCE(SUM(il.current_stock), 0) as total
      FROM inventory_levels il
      JOIN product_variants pv ON il.variant_id = pv.id
      WHERE il.store_id = ? AND il.product_id = ? AND pv.is_active = 1
    `).get(storeId, productId) as any;

    const total = Number(sumRow?.total || 0);
    const parentRow = this.db
      .prepare('SELECT id FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL')
      .get(storeId, productId) as any;

    if (parentRow) {
      this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(total, now, parentRow.id);
    } else {
      this.db.prepare(`
        INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
        VALUES (?, ?, ?, NULL, ?, 10, 20, ?)
      `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, storeId, productId, total, now);
    }
  }

  private detectAndRecordInventoryConflict(params: {
    storeId: string;
    licenseId: string;
    productId: string;
    variantId: string | null;
    synchronizedStock: number;
    triggerEnvelope: SyncEnvelope;
    triggerSaleId?: string;
    triggerReason?: string;
  }): void {
    const hasConflictsTable = this.db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='inventory_conflicts'`)
      .get();
    if (!hasConflictsTable) return;

    const now = new Date().toISOString();
    const prod = this.db.prepare('SELECT name, sku FROM products WHERE id = ?').get(params.productId) as any;
    const variant = params.variantId
      ? (this.db.prepare('SELECT variant_name, sku FROM product_variants WHERE id = ?').get(params.variantId) as any)
      : null;

    const productName = prod?.name || 'Unknown Product';
    const variantName = variant?.variant_name || null;
    const sku = variant?.sku || prod?.sku || 'SKU';

    // Gather all completed sales involving this product/variant in this store to display complete per-terminal lineage
    const contributingSales = this.db.prepare(`
      SELECT
        s.id as saleId,
        s.invoice_number as invoiceNumber,
        COALESCE(s.origin_terminal_id, s.register_id, 'LOCAL') as terminalId,
        s.register_id as registerId,
        s.created_offline as createdOffline,
        s.created_at as timestamp,
        si.quantity as quantity,
        si.stock_before_qty as stockBeforeOnTerminal,
        si.stock_after_qty as stockAfterOnTerminal,
        si.unit_price_cents as unitPriceCents
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      WHERE s.store_id = ?
        AND si.product_id = ?
        AND si.variant_id IS ?
        AND s.status = 'COMPLETED'
      ORDER BY s.created_at ASC
      LIMIT 30
    `).all(params.storeId, params.productId, params.variantId) as any[];

    // Also include negative adjustments if conflict was triggered by conflicting stock adjustment
    const negativeMovements = this.db.prepare(`
      SELECT id, type, quantity, balance_after, reference_id, reason, created_at
      FROM inventory_movements
      WHERE store_id = ? AND product_id = ? AND variant_id IS ? AND type != 'SALE' AND quantity < 0
      ORDER BY created_at DESC
      LIMIT 10
    `).all(params.storeId, params.productId, params.variantId) as any[];

    const txRecords = contributingSales.map((s) => ({
      transactionId: s.saleId,
      invoiceNumber: s.invoiceNumber,
      type: 'SALE',
      terminalId: s.terminalId,
      registerId: s.registerId,
      wasOffline: Boolean(s.createdOffline),
      quantity: Number(s.quantity || 0),
      stockBeforeOnTerminal: s.stockBeforeOnTerminal !== null && s.stockBeforeOnTerminal !== undefined ? Number(s.stockBeforeOnTerminal) : null,
      stockAfterOnTerminal: s.stockAfterOnTerminal !== null && s.stockAfterOnTerminal !== undefined ? Number(s.stockAfterOnTerminal) : null,
      unitPriceCents: Number(s.unitPriceCents || 0),
      timestamp: s.timestamp
    }));

    for (const m of negativeMovements) {
      txRecords.push({
        transactionId: m.id,
        invoiceNumber: m.reference_id || 'STOCK-ADJ',
        type: m.type || 'ADJUSTMENT',
        terminalId: params.triggerEnvelope.originTerminalId || 'TERMINAL',
        registerId: 'ADMIN',
        wasOffline: false,
        quantity: Math.abs(Number(m.quantity || 0)),
        stockBeforeOnTerminal: Number(m.balance_after || 0) + Math.abs(Number(m.quantity || 0)),
        stockAfterOnTerminal: Number(m.balance_after || 0),
        unitPriceCents: 0,
        timestamp: m.created_at
      });
    }

    const totalSoldQty = txRecords.reduce((acc, r) => acc + Number(r.quantity || 0), 0);
    const discrepancyQty = Math.abs(params.synchronizedStock);
    const originalStock = Math.max(0, totalSoldQty + params.synchronizedStock);
    const distinctTerminals = new Set(txRecords.map((t) => t.terminalId)).size;
    const offlineSales = txRecords.filter((t) => t.wasOffline);

    const recommendedResolution = offlineSales.length > 0
      ? `Oversold by ${discrepancyQty} unit(s) across ${Math.max(2, distinctTerminals)} terminals (${totalSoldQty} sold vs ${originalStock} available; ${offlineSales.length} offline transaction(s)). Verify physical shelf stock, then either record an emergency supplier backfill (+${discrepancyQty} units) or refund/reverse offline invoice ${offlineSales[offlineSales.length - 1].invoiceNumber}.`
      : `Discrepancy of ${discrepancyQty} unit(s) detected (${totalSoldQty} depleted vs ${originalStock} available across terminals). Perform a physical shelf recount or supplier restock reconciliation.`;

    const existingOpen = this.db.prepare(`
      SELECT id FROM inventory_conflicts
      WHERE store_id = ? AND product_id = ? AND variant_id IS ? AND status IN ('OPEN', 'UNDER_REVIEW')
      LIMIT 1
    `).get(params.storeId, params.productId, params.variantId) as { id: string } | undefined;

    const storeLicRow = this.db.prepare('SELECT license_id FROM stores WHERE id = ?').get(params.storeId) as any;
    const effectiveLicenseId = params.licenseId || storeLicRow?.license_id || '';

    let conflictId: string;
    let auditAction: 'CONFLICT_DETECTED' | 'CONFLICT_UPDATED';

    if (existingOpen?.id) {
      conflictId = existingOpen.id;
      auditAction = 'CONFLICT_UPDATED';
      this.db.prepare(`
        UPDATE inventory_conflicts
        SET original_stock = ?,
            total_sold_qty = ?,
            discrepancy_qty = ?,
            synchronized_stock = ?,
            conflicting_transactions_json = ?,
            recommended_resolution = ?,
            sync_report_status = 'PENDING',
            updated_at = ?
        WHERE id = ?
      `).run(
        originalStock,
        totalSoldQty,
        discrepancyQty,
        params.synchronizedStock,
        JSON.stringify(txRecords),
        recommendedResolution,
        now,
        conflictId
      );
    } else {
      // Deterministic conflict ID per (store, product, variant, first conflicting sale window) so terminals share a consistent conflict reference when possible
      const seed = `${params.storeId}:${params.productId}:${params.variantId || 'base'}:${txRecords[0]?.transactionId || now}`;
      conflictId = `cnf_${crypto.createHash('sha256').update(seed).digest('hex').slice(0, 16)}`;
      auditAction = 'CONFLICT_DETECTED';
      this.db.prepare(`
        INSERT INTO inventory_conflicts (
          id, store_id, license_id, product_id, variant_id, product_name, variant_name, sku,
          original_stock, total_sold_qty, discrepancy_qty, synchronized_stock,
          conflicting_transactions_json, status, recommended_resolution, sync_report_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, 'PENDING', ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          original_stock = excluded.original_stock,
          total_sold_qty = excluded.total_sold_qty,
          discrepancy_qty = excluded.discrepancy_qty,
          synchronized_stock = excluded.synchronized_stock,
          conflicting_transactions_json = excluded.conflicting_transactions_json,
          recommended_resolution = excluded.recommended_resolution,
          status = 'OPEN',
          sync_report_status = 'PENDING',
          updated_at = excluded.updated_at
      `).run(
        conflictId,
        params.storeId,
        effectiveLicenseId,
        params.productId,
        params.variantId,
        productName,
        variantName,
        sku,
        originalStock,
        totalSoldQty,
        discrepancyQty,
        params.synchronizedStock,
        JSON.stringify(txRecords),
        recommendedResolution,
        now,
        now
      );
    }

    const prevAudit = this.db
      .prepare('SELECT entry_hash FROM inventory_conflict_audit ORDER BY rowid DESC LIMIT 1')
      .get() as { entry_hash?: string } | undefined;
    const prevHash = prevAudit?.entry_hash || 'GENESIS_CONFLICT_AUDIT';
    const summary = `${auditAction}: ${productName}${variantName ? ` (${variantName})` : ''} oversold by ${discrepancyQty} (${totalSoldQty} sold vs ${originalStock} available; sync stock ${params.synchronizedStock})`;
    const snapJson = JSON.stringify({
      originalStock,
      totalSoldQty,
      discrepancyQty,
      synchronizedStock: params.synchronizedStock,
      triggerEnvelopeId: params.triggerEnvelope.id,
      triggerOriginTerminalId: params.triggerEnvelope.originTerminalId
    });
    const entryHash = crypto
      .createHash('sha256')
      .update([prevHash, conflictId, auditAction, '', String(params.synchronizedStock), summary, snapJson, now].join('|'))
      .digest('hex');

    this.db.prepare(`
      INSERT INTO inventory_conflict_audit (
        id, conflict_id, store_id, action_type, actor_user_id, actor_name, terminal_id,
        stock_before, stock_after, decision_summary, snapshot_json, entry_hash, created_at
      ) VALUES (?, ?, ?, ?, NULL, 'Sync Conflict Detector', ?, NULL, ?, ?, ?, ?, ?)
    `).run(
      `caud_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      conflictId,
      params.storeId,
      auditAction,
      params.triggerEnvelope.originTerminalId || null,
      params.synchronizedStock,
      summary,
      snapJson,
      entryHash,
      now
    );
  }

  private replayInventoryConflictResolution(envelope: SyncEnvelope): void {
    const payload = this.parsePayload(envelope);
    if (!payload) return;

    const hasConflictsTable = this.db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='inventory_conflicts'`)
      .get();
    if (!hasConflictsTable) return;

    const now = new Date().toISOString();
    const storeId = payload.storeId || envelope.originStoreId || 'store_default';
    const productId = payload.productId;
    const variantId = payload.variantId || null;

    // Match either exact conflictId or open conflict for the same (storeId, productId, variantId)
    let target = payload.conflictId
      ? (this.db.prepare('SELECT id, synchronized_stock FROM inventory_conflicts WHERE id = ?').get(payload.conflictId) as any)
      : null;

    if (!target && productId) {
      target = this.db
        .prepare(`
          SELECT id, synchronized_stock FROM inventory_conflicts
          WHERE store_id = ? AND product_id = ? AND variant_id IS ? AND status IN ('OPEN', 'UNDER_REVIEW')
          LIMIT 1
        `)
        .get(storeId, productId, variantId) as any;
    }

    if (!target) return;

    this.db.prepare(`
      UPDATE inventory_conflicts
      SET status = 'RESOLVED',
          synchronized_stock = COALESCE(?, synchronized_stock),
          admin_decision = ?,
          resolution_action = ?,
          resolved_stock_qty = ?,
          resolution_notes = ?,
          resolved_by_user_id = ?,
          resolved_by_name = ?,
          resolved_at = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      payload.resolvedStockQty ?? null,
      payload.adminDecision || 'Resolved on peer terminal',
      payload.resolutionAction || 'PHYSICAL_RECOUNT',
      payload.resolvedStockQty ?? null,
      payload.resolutionNotes || null,
      payload.resolvedByUserId || null,
      payload.resolvedByName || 'Administrator',
      payload.resolvedAt || now,
      now,
      target.id
    );

    const prevAudit = this.db
      .prepare('SELECT entry_hash FROM inventory_conflict_audit ORDER BY rowid DESC LIMIT 1')
      .get() as { entry_hash?: string } | undefined;
    const prevHash = prevAudit?.entry_hash || 'GENESIS_CONFLICT_AUDIT';
    const summary = `Replicated Resolution [${payload.resolutionAction || 'RESOLVED'}]: ${payload.adminDecision || 'Resolved'}`;
    const snapJson = JSON.stringify(payload);
    const entryHash = crypto
      .createHash('sha256')
      .update([prevHash, target.id, 'CONFLICT_RESOLVED', String(target.synchronized_stock ?? ''), String(payload.resolvedStockQty ?? ''), summary, snapJson, now].join('|'))
      .digest('hex');

    this.db.prepare(`
      INSERT INTO inventory_conflict_audit (
        id, conflict_id, store_id, action_type, actor_user_id, actor_name, terminal_id,
        stock_before, stock_after, decision_summary, snapshot_json, entry_hash, created_at
      ) VALUES (?, ?, ?, 'CONFLICT_RESOLVED', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `caud_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      target.id,
      storeId,
      payload.resolvedByUserId || null,
      payload.resolvedByName || 'Administrator',
      envelope.originTerminalId || null,
      target.synchronized_stock ?? null,
      payload.resolvedStockQty ?? null,
      summary,
      snapJson,
      entryHash,
      payload.resolvedAt || now
    );
  }

  private replayCashSession(envelope: SyncEnvelope): void {
    const cs = this.parsePayload(envelope);
    const id = cs?.id || envelope.entityId;
    if (!cs || !id) return;
    const storeId = cs.storeId || cs.store_id || envelope.originStoreId || 'store_default';
    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);
    const userId = this.resolveSafeUserId(cs.userId || cs.user_id, storeId, envelope.licenseId || '');
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO cash_sessions (
        id, store_id, register_id, user_id, opened_at, closed_at, status, opening_float_cents,
        total_sales_cents, total_cash_sales_cents, total_card_sales_cents, total_digital_sales_cents,
        total_udhaar_sales_cents, total_cash_in_cents, total_cash_out_cents, expected_cash_cents,
        counted_cash_cents, variance_cents, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        closed_at = COALESCE(excluded.closed_at, cash_sessions.closed_at),
        status = excluded.status,
        total_sales_cents = MAX(cash_sessions.total_sales_cents, excluded.total_sales_cents),
        total_cash_sales_cents = MAX(cash_sessions.total_cash_sales_cents, excluded.total_cash_sales_cents),
        total_card_sales_cents = MAX(cash_sessions.total_card_sales_cents, excluded.total_card_sales_cents),
        total_digital_sales_cents = MAX(cash_sessions.total_digital_sales_cents, excluded.total_digital_sales_cents),
        total_udhaar_sales_cents = MAX(cash_sessions.total_udhaar_sales_cents, excluded.total_udhaar_sales_cents),
        total_cash_in_cents = MAX(cash_sessions.total_cash_in_cents, excluded.total_cash_in_cents),
        total_cash_out_cents = MAX(cash_sessions.total_cash_out_cents, excluded.total_cash_out_cents),
        expected_cash_cents = excluded.expected_cash_cents,
        counted_cash_cents = COALESCE(excluded.counted_cash_cents, cash_sessions.counted_cash_cents),
        variance_cents = COALESCE(excluded.variance_cents, cash_sessions.variance_cents),
        notes = COALESCE(excluded.notes, cash_sessions.notes),
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      cs.registerId || cs.register_id || 'REG-01',
      userId,
      cs.openedAt || cs.opened_at || now,
      cs.closedAt ?? cs.closed_at ?? null,
      cs.status || 'OPEN',
      cs.openingFloatCents ?? cs.opening_float_cents ?? 0,
      cs.totalSalesCents ?? cs.total_sales_cents ?? 0,
      cs.totalCashSalesCents ?? cs.total_cash_sales_cents ?? 0,
      cs.totalCardSalesCents ?? cs.total_card_sales_cents ?? 0,
      cs.totalDigitalSalesCents ?? cs.total_digital_sales_cents ?? 0,
      cs.totalUdhaarSalesCents ?? cs.total_udhaar_sales_cents ?? 0,
      cs.totalCashInCents ?? cs.total_cash_in_cents ?? 0,
      cs.totalCashOutCents ?? cs.total_cash_out_cents ?? 0,
      cs.expectedCashCents ?? cs.expected_cash_cents ?? 0,
      cs.countedCashCents ?? cs.counted_cash_cents ?? null,
      cs.varianceCents ?? cs.variance_cents ?? null,
      cs.notes ?? null,
      cs.createdAt || cs.created_at || now,
      cs.updatedAt || cs.updated_at || now
    );
  }

  private replayCashMovement(envelope: SyncEnvelope): void {
    const cm = this.parsePayload(envelope);
    const id = cm?.id || envelope.entityId;
    const sessionId = cm?.sessionId || cm?.session_id;
    if (!cm || !id || !sessionId) return;
    const sess = this.db.prepare('SELECT store_id FROM cash_sessions WHERE id = ?').get(sessionId) as any;
    if (!sess) return;
    const userId = this.resolveSafeUserId(cm.userId || cm.user_id, sess.store_id, envelope.licenseId || '');

    this.db.prepare(`
      INSERT OR IGNORE INTO cash_movements (id, session_id, user_id, type, amount_cents, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      sessionId,
      userId,
      cm.type || 'CASH_IN',
      cm.amountCents ?? cm.amount_cents ?? 0,
      cm.reason || 'Cash movement',
      cm.createdAt || cm.created_at || new Date().toISOString()
    );
  }

  private replayParkedSale(envelope: SyncEnvelope): void {
    const pk = this.parsePayload(envelope);
    const id = pk?.id || envelope.entityId;
    if (!id) return;
    if (envelope.changeType === 'DELETE' || pk?.deleted) {
      this.db.prepare('DELETE FROM parked_sales WHERE id = ?').run(id);
      return;
    }
    if (!pk) return;
    const storeId = pk.storeId || pk.store_id || envelope.originStoreId || 'store_default';
    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);
    const userId = this.resolveSafeUserId(pk.userId || pk.user_id, storeId, envelope.licenseId || '');
    const now = new Date().toISOString();
    const payloadJson = typeof pk.payloadJson === 'string'
      ? pk.payloadJson
      : typeof pk.payload_json === 'string'
        ? pk.payload_json
        : JSON.stringify({ items: pk.items || [], customer: pk.customer || null, notes: pk.notes || '' });

    this.db.prepare(`
      INSERT INTO parked_sales (id, store_id, register_id, user_id, label, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        label = excluded.label,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      pk.registerId || pk.register_id || 'REG-01',
      userId,
      pk.label || id,
      payloadJson,
      pk.createdAt || pk.created_at || now,
      pk.updatedAt || pk.updated_at || now
    );
  }

  private replayRestaurantFloor(envelope: SyncEnvelope): void {
    const fl = this.parsePayload(envelope);
    const id = fl?.id || envelope.entityId;
    if (!id) return;
    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE' || fl?.isActive === false || fl?.is_active === 0) {
      this.db.prepare('UPDATE restaurant_floors SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
      return;
    }
    if (!fl) return;
    const storeId = fl.storeId || fl.store_id || envelope.originStoreId || 'store_default';
    this.db.prepare(`
      INSERT INTO restaurant_floors (id, store_id, name, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        sort_order = excluded.sort_order,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(id, storeId, fl.name || 'Main Floor', fl.sortOrder ?? fl.sort_order ?? 0, fl.createdAt || fl.created_at || now, fl.updatedAt || fl.updated_at || now);
  }

  private replayRestaurantTable(envelope: SyncEnvelope): void {
    const tb = this.parsePayload(envelope);
    const id = tb?.id || envelope.entityId;
    if (!id) return;
    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE' || tb?.isActive === false || tb?.is_active === 0) {
      this.db.prepare('UPDATE restaurant_tables SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
      return;
    }
    if (!tb) return;
    const existing = this.db.prepare('SELECT updated_at FROM restaurant_tables WHERE id = ?').get(id) as any;
    if (existing && this.isStaleUpdate('RESTAURANT_TABLE', id, envelope, existing.updated_at)) return;

    const storeId = tb.storeId || tb.store_id || envelope.originStoreId || 'store_default';
    const floorId = tb.floorId || tb.floor_id || 'floor_default';
    this.ensureStoreExists(storeId, envelope.licenseId || '', storeId);
    this.db.prepare(`
      INSERT OR IGNORE INTO restaurant_floors (id, store_id, name, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, 'Main Dining Hall', 0, 1, ?, ?)
    `).run(floorId, storeId, now, now);

    this.db.prepare(`
      INSERT INTO restaurant_tables (
        id, store_id, floor_id, number, capacity, status, active_order_id, guest_count, waiter_name, seated_at, merged_with_table_id, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        floor_id = excluded.floor_id,
        number = excluded.number,
        capacity = excluded.capacity,
        status = excluded.status,
        active_order_id = excluded.active_order_id,
        guest_count = excluded.guest_count,
        waiter_name = excluded.waiter_name,
        seated_at = excluded.seated_at,
        merged_with_table_id = excluded.merged_with_table_id,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      floorId,
      tb.number || tb.tableNumber || 'T-01',
      tb.capacity || tb.seats || 4,
      tb.status || 'AVAILABLE',
      tb.activeOrderId ?? tb.active_order_id ?? null,
      tb.guestCount ?? tb.guest_count ?? null,
      tb.waiterName ?? tb.activeWaiterName ?? tb.waiter_name ?? null,
      tb.seatedAt ?? tb.seated_at ?? null,
      tb.mergedWithTableId ?? tb.merged_with_table_id ?? null,
      tb.createdAt || tb.created_at || now,
      tb.updatedAt || tb.updated_at || now
    );
  }

  private replayRestaurantKot(envelope: SyncEnvelope): void {
    const kot = this.parsePayload(envelope);
    const id = kot?.id || envelope.entityId;
    if (!kot || !id) return;
    const existing = this.db.prepare('SELECT updated_at FROM kot_orders WHERE id = ?').get(id) as any;
    if (existing && this.isStaleUpdate('RESTAURANT_KOT', id, envelope, existing.updated_at)) return;

    const now = new Date().toISOString();
    const storeId = kot.storeId || kot.store_id || envelope.originStoreId || 'store_default';
    const itemsJson = typeof kot.items_json === 'string' ? kot.items_json : JSON.stringify(kot.items || []);
    const delivJson = kot.delivery_info_json ?? (kot.deliveryInfo ? JSON.stringify(kot.deliveryInfo) : null);

    this.db.prepare(`
      INSERT INTO kot_orders (
        id, store_id, table_id, table_number, order_mode, waiter_id, waiter_name, guest_count, status, items_json, notes, delivery_info_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        table_id = excluded.table_id,
        table_number = excluded.table_number,
        order_mode = excluded.order_mode,
        waiter_id = excluded.waiter_id,
        waiter_name = excluded.waiter_name,
        guest_count = excluded.guest_count,
        status = excluded.status,
        items_json = excluded.items_json,
        notes = excluded.notes,
        delivery_info_json = excluded.delivery_info_json,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      kot.tableId || kot.table_id || 'tbl_counter',
      kot.tableNumber || kot.tableName || kot.table_number || 'T-01',
      kot.orderMode || kot.order_mode || 'DINE_IN',
      kot.waiterId ?? kot.waiter_id ?? null,
      kot.waiterName ?? kot.waiter_name ?? 'Staff',
      kot.guestCount ?? kot.guest_count ?? 1,
      kot.status || 'OPEN',
      itemsJson,
      kot.notes ?? null,
      delivJson,
      kot.createdAt || kot.created_at || now,
      kot.updatedAt || kot.updated_at || now
    );
  }

  private replaySupplier(envelope: SyncEnvelope): void {
    const sp = this.parsePayload(envelope);
    const id = sp?.id || envelope.entityId;
    if (!id) return;
    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE' || sp?.isActive === false || sp?.is_active === 0) {
      this.db.prepare('UPDATE suppliers SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
      return;
    }
    if (!sp) return;
    const storeId = sp.storeId || sp.store_id || envelope.originStoreId || null;
    this.db.prepare(`
      INSERT INTO suppliers (
        id, store_id, name, company_name, phone, email, tax_number, address, city, payment_terms_days, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        company_name = excluded.company_name,
        phone = excluded.phone,
        email = excluded.email,
        tax_number = excluded.tax_number,
        city = excluded.city,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      sp.name || 'Supplier',
      sp.contactPerson || sp.company_name || sp.name || 'Supplier',
      sp.phone || '',
      sp.email ?? null,
      sp.ntn ?? sp.tax_number ?? null,
      sp.address ?? null,
      sp.city || 'Lahore',
      sp.paymentTermsDays ?? sp.payment_terms_days ?? 30,
      sp.createdAt || sp.created_at || now,
      sp.updatedAt || sp.updated_at || now
    );
  }

  private replayPurchaseOrder(envelope: SyncEnvelope): void {
    const po = this.parsePayload(envelope);
    const id = po?.id || envelope.entityId;
    if (!po || !id) return;
    const now = new Date().toISOString();
    const storeId = po.storeId || po.store_id || envelope.originStoreId || 'store_default';
    const itemsJson = typeof po.items_json === 'string' ? po.items_json : JSON.stringify(po.items || []);

    this.db.prepare(`
      INSERT INTO purchase_orders (
        id, store_id, po_number, vendor_id, vendor_name, status, items_json, total_cents, notes, created_at, received_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        items_json = excluded.items_json,
        total_cents = excluded.total_cents,
        received_at = COALESCE(excluded.received_at, purchase_orders.received_at),
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      po.poNumber || po.po_number || `PO-${id.slice(-6)}`,
      po.vendorId || po.vendor_id || 'vnd_default',
      po.vendorName || po.vendor_name || 'Supplier',
      po.status || 'ORDERED',
      itemsJson,
      po.totalCents ?? po.total_cents ?? 0,
      po.notes ?? null,
      po.createdAt || po.created_at || now,
      po.receivedAt ?? po.received_at ?? null,
      po.updatedAt || po.updated_at || now
    );
  }

  private replaySizingChart(envelope: SyncEnvelope): void {
    const sc = this.parsePayload(envelope);
    const id = sc?.id || envelope.entityId;
    if (!id) return;
    const now = new Date().toISOString();
    if (envelope.changeType === 'DELETE' || sc?.isActive === false || sc?.is_active === 0) {
      this.db.prepare('UPDATE sizing_charts SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
      return;
    }
    if (!sc) return;
    const storeId = sc.storeId || sc.store_id || envelope.originStoreId || 'store_default';
    const colsJson = typeof sc.columns_json === 'string' ? sc.columns_json : JSON.stringify(sc.columns || []);
    const rowsJson = typeof sc.rows_json === 'string' ? sc.rows_json : JSON.stringify(sc.rows || []);

    this.db.prepare(`
      INSERT INTO sizing_charts (id, store_id, name, category, unit, columns_json, rows_json, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        category = excluded.category,
        unit = excluded.unit,
        columns_json = excluded.columns_json,
        rows_json = excluded.rows_json,
        is_active = excluded.is_active,
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      sc.name || 'Size Guide',
      sc.category || 'General',
      sc.unit || 'INCHES',
      colsJson,
      rowsJson,
      sc.createdAt || sc.created_at || now,
      sc.updatedAt || sc.updated_at || now
    );
  }

  private replayProductSerial(envelope: SyncEnvelope): void {
    const sr = this.parsePayload(envelope);
    const id = sr?.id || envelope.entityId;
    if (!sr || !id) return;
    const now = new Date().toISOString();
    const storeId = sr.storeId || sr.store_id || envelope.originStoreId || 'store_default';
    const serialNumber = String(sr.serialNumber || sr.serial_number || '').trim();
    const productId = sr.productId || sr.product_id;
    if (!serialNumber || !productId) return;

    this.db.prepare(`
      INSERT INTO product_serials (
        id, store_id, product_id, variant_id, serial_number, unit_code, unit_barcode, status,
        purchase_ref, supplier_name, unit_cost_cents, imported_at, sale_id, challan_id,
        customer_id, customer_name, sold_at, sold_by_salesman_id, sold_by_salesman_name,
        sold_by_cashier_id, sold_by_cashier_name, returned_at, return_reason, return_disposition,
        warranty_days, warranty_expires_at, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(store_id, serial_number) DO UPDATE SET
        unit_code = COALESCE(excluded.unit_code, product_serials.unit_code),
        unit_barcode = COALESCE(excluded.unit_barcode, product_serials.unit_barcode),
        status = excluded.status,
        imported_at = COALESCE(excluded.imported_at, product_serials.imported_at),
        sale_id = COALESCE(excluded.sale_id, product_serials.sale_id),
        challan_id = COALESCE(excluded.challan_id, product_serials.challan_id),
        customer_id = COALESCE(excluded.customer_id, product_serials.customer_id),
        customer_name = COALESCE(excluded.customer_name, product_serials.customer_name),
        sold_at = COALESCE(excluded.sold_at, product_serials.sold_at),
        sold_by_salesman_id = COALESCE(excluded.sold_by_salesman_id, product_serials.sold_by_salesman_id),
        sold_by_salesman_name = COALESCE(excluded.sold_by_salesman_name, product_serials.sold_by_salesman_name),
        sold_by_cashier_id = COALESCE(excluded.sold_by_cashier_id, product_serials.sold_by_cashier_id),
        sold_by_cashier_name = COALESCE(excluded.sold_by_cashier_name, product_serials.sold_by_cashier_name),
        returned_at = COALESCE(excluded.returned_at, product_serials.returned_at),
        return_reason = COALESCE(excluded.return_reason, product_serials.return_reason),
        return_disposition = COALESCE(excluded.return_disposition, product_serials.return_disposition),
        warranty_days = excluded.warranty_days,
        warranty_expires_at = COALESCE(excluded.warranty_expires_at, product_serials.warranty_expires_at),
        notes = COALESCE(excluded.notes, product_serials.notes),
        updated_at = excluded.updated_at
    `).run(
      id,
      storeId,
      productId,
      sr.variantId ?? sr.variant_id ?? null,
      serialNumber,
      sr.unitCode ?? sr.unit_code ?? null,
      sr.unitBarcode ?? sr.unit_barcode ?? null,
      sr.status || 'IN_STOCK',
      sr.purchaseRef ?? sr.purchase_ref ?? null,
      sr.supplierName ?? sr.supplier_name ?? null,
      sr.unitCostCents ?? sr.unit_cost_cents ?? 0,
      sr.importedAt ?? sr.imported_at ?? sr.createdAt ?? sr.created_at ?? now,
      sr.saleId ?? sr.sale_id ?? null,
      sr.challanId ?? sr.challan_id ?? null,
      sr.customerId ?? sr.customer_id ?? null,
      sr.customerName ?? sr.customer_name ?? null,
      sr.soldAt ?? sr.sold_at ?? null,
      sr.soldBySalesmanId ?? sr.sold_by_salesman_id ?? null,
      sr.soldBySalesmanName ?? sr.sold_by_salesman_name ?? null,
      sr.soldByCashierId ?? sr.sold_by_cashier_id ?? null,
      sr.soldByCashierName ?? sr.sold_by_cashier_name ?? null,
      sr.returnedAt ?? sr.returned_at ?? null,
      sr.returnReason ?? sr.return_reason ?? null,
      sr.returnDisposition ?? sr.return_disposition ?? null,
      sr.warrantyDays ?? sr.warranty_days ?? 0,
      sr.warrantyExpiresAt ?? sr.warranty_expires_at ?? null,
      sr.notes ?? null,
      sr.createdAt || sr.created_at || now,
      sr.updatedAt || sr.updated_at || now
    );
  }

  private replayCommercialDocument(envelope: SyncEnvelope): void {
    const cd = this.parsePayload(envelope);
    const id = cd?.id || envelope.entityId;
    if (!cd || !id) return;
    const now = new Date().toISOString();
    const storeId = cd.storeId || cd.store_id || envelope.originStoreId || 'store_default';
    const itemsJson = typeof cd.items_json === 'string' ? cd.items_json : JSON.stringify(cd.items || []);

    this.db.prepare(`
      INSERT INTO commercial_documents (
        id, doc_number, doc_type, store_id, customer_id, customer_name, customer_phone,
        customer_cnic, customer_address, project_title, status, valid_until, items_json,
        subtotal_cents, discount_cents, tax_cents, total_cents, converted_sale_id,
        notes, terms_text, created_by_user_id, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        items_json = excluded.items_json,
        total_cents = excluded.total_cents,
        converted_sale_id = COALESCE(excluded.converted_sale_id, commercial_documents.converted_sale_id),
        notes = COALESCE(excluded.notes, commercial_documents.notes),
        updated_at = excluded.updated_at
    `).run(
      id,
      cd.docNumber || cd.doc_number || `DOC-${id.slice(-6)}`,
      cd.docType || cd.doc_type || 'QUOTATION',
      storeId,
      cd.customerId ?? cd.customer_id ?? null,
      cd.customerName || cd.customer_name || 'Valued Client',
      cd.customerPhone ?? cd.customer_phone ?? null,
      cd.customerCnic ?? cd.customer_cnic ?? null,
      cd.customerAddress ?? cd.customer_address ?? null,
      cd.projectTitle ?? cd.project_title ?? null,
      cd.status || 'OPEN',
      cd.validUntil ?? cd.valid_until ?? null,
      itemsJson,
      cd.subtotalCents ?? cd.subtotal_cents ?? 0,
      cd.discountCents ?? cd.discount_cents ?? 0,
      cd.taxCents ?? cd.tax_cents ?? 0,
      cd.totalCents ?? cd.total_cents ?? 0,
      cd.convertedSaleId ?? cd.converted_sale_id ?? null,
      cd.notes ?? null,
      cd.termsText ?? cd.terms_text ?? null,
      cd.createdByUserId ?? cd.created_by_user_id ?? null,
      cd.createdByName ?? cd.created_by_name ?? 'Staff',
      cd.createdAt || cd.created_at || now,
      cd.updatedAt || cd.updated_at || now
    );
  }

  private replayInstallmentContract(envelope: SyncEnvelope): void {
    const ic = this.parsePayload(envelope);
    const id = ic?.id || envelope.entityId;
    if (!ic || !id) return;
    const now = new Date().toISOString();
    const storeId = ic.storeId || ic.store_id || envelope.originStoreId || 'store_default';
    const g1Json = typeof ic.guarantor1_json === 'string' ? ic.guarantor1_json : JSON.stringify(ic.guarantor1 || {});
    const g2Json = typeof ic.guarantor2_json === 'string' ? ic.guarantor2_json : JSON.stringify(ic.guarantor2 || {});

    this.db.prepare(`
      INSERT INTO installment_contracts (
        id, contract_number, store_id, sale_id, invoice_number, customer_id, customer_name,
        customer_phone, customer_cnic, customer_address, customer_occupation,
        cash_price_cents, markup_pct, markup_cents, total_contract_cents, down_payment_cents,
        financed_principal_cents, total_paid_cents, remaining_balance_cents, late_fees_accrued_cents,
        tenure_count, frequency, start_date, next_due_date, guarantor1_json, guarantor2_json,
        status, is_blacklisted, recovery_notes, promised_payment_date, created_by_user_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        total_paid_cents = excluded.total_paid_cents,
        remaining_balance_cents = excluded.remaining_balance_cents,
        late_fees_accrued_cents = excluded.late_fees_accrued_cents,
        next_due_date = excluded.next_due_date,
        status = excluded.status,
        is_blacklisted = excluded.is_blacklisted,
        recovery_notes = COALESCE(excluded.recovery_notes, installment_contracts.recovery_notes),
        promised_payment_date = excluded.promised_payment_date,
        updated_at = excluded.updated_at
    `).run(
      id,
      ic.contractNumber || ic.contract_number || `EMI-${id.slice(-6)}`,
      storeId,
      ic.saleId || ic.sale_id || '',
      ic.invoiceNumber || ic.invoice_number || '',
      ic.customerId || ic.customer_id || '',
      ic.customerName || ic.customer_name || 'Customer',
      ic.customerPhone || ic.customer_phone || '',
      ic.customerCnic ?? ic.customer_cnic ?? null,
      ic.customerAddress ?? ic.customer_address ?? null,
      ic.customerOccupation ?? ic.customer_occupation ?? null,
      ic.cashPriceCents ?? ic.cash_price_cents ?? 0,
      ic.markupPct ?? ic.markup_pct ?? 0,
      ic.markupCents ?? ic.markup_cents ?? 0,
      ic.totalContractCents ?? ic.total_contract_cents ?? 0,
      ic.downPaymentCents ?? ic.down_payment_cents ?? 0,
      ic.financedPrincipalCents ?? ic.financed_principal_cents ?? ic.financedCents ?? 0,
      ic.totalPaidCents ?? ic.total_paid_cents ?? ic.downPaymentCents ?? 0,
      ic.remainingBalanceCents ?? ic.remaining_balance_cents ?? ic.financedCents ?? 0,
      ic.lateFeesAccruedCents ?? ic.late_fees_accrued_cents ?? 0,
      ic.tenureCount ?? ic.tenure_count ?? 1,
      ic.frequency || 'MONTHLY',
      ic.startDate || ic.start_date || now.slice(0, 10),
      ic.nextDueDate ?? ic.next_due_date ?? null,
      g1Json,
      g2Json,
      ic.status || 'ACTIVE',
      ic.isBlacklisted || ic.is_blacklisted ? 1 : 0,
      ic.recoveryNotes ?? ic.recovery_notes ?? null,
      ic.promisedPaymentDate ?? ic.promised_payment_date ?? null,
      ic.createdByUserId ?? ic.created_by_user_id ?? null,
      ic.createdAt || ic.created_at || now,
      ic.updatedAt || ic.updated_at || now
    );

    if (Array.isArray(ic.schedules)) {
      for (let i = 0; i < ic.schedules.length; i++) {
        const sch = ic.schedules[i];
        const schId = sch.id || `emis_${id.slice(-10)}_${sch.sequenceNo || sch.sequence_no || sch.seq || i + 1}`;
        this.db.prepare(`
          INSERT INTO installment_schedules (
            id, contract_id, store_id, sequence_no, due_date, amount_cents, paid_cents,
            late_fee_cents, status, paid_at, last_whatsapp_reminder_at, last_reminder_channel,
            reminder_count, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            paid_cents = excluded.paid_cents,
            late_fee_cents = excluded.late_fee_cents,
            status = excluded.status,
            paid_at = COALESCE(excluded.paid_at, installment_schedules.paid_at),
            last_whatsapp_reminder_at = COALESCE(excluded.last_whatsapp_reminder_at, installment_schedules.last_whatsapp_reminder_at),
            reminder_count = MAX(installment_schedules.reminder_count, excluded.reminder_count),
            updated_at = excluded.updated_at
        `).run(
          schId,
          id,
          storeId,
          sch.sequenceNo ?? sch.sequence_no ?? sch.seq ?? i + 1,
          sch.dueDate || sch.due_date || now.slice(0, 10),
          sch.amountCents ?? sch.amount_cents ?? 0,
          sch.paidCents ?? sch.paid_cents ?? 0,
          sch.lateFeeCents ?? sch.late_fee_cents ?? 0,
          sch.status || 'UPCOMING',
          sch.paidAt ?? sch.paid_at ?? null,
          sch.lastWhatsappReminderAt ?? sch.last_whatsapp_reminder_at ?? null,
          sch.lastReminderChannel ?? sch.last_reminder_channel ?? null,
          sch.reminderCount ?? sch.reminder_count ?? 0,
          sch.createdAt || sch.created_at || now,
          sch.updatedAt || sch.updated_at || now
        );
      }
    }
  }

  private replayInstallmentSchedule(envelope: SyncEnvelope): void {
    const sch = this.parsePayload(envelope);
    const id = sch?.id || envelope.entityId;
    if (!sch || !id) return;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE installment_schedules
      SET paid_cents = COALESCE(?, paid_cents),
          late_fee_cents = COALESCE(?, late_fee_cents),
          status = COALESCE(?, status),
          paid_at = COALESCE(?, paid_at),
          last_whatsapp_reminder_at = COALESCE(?, last_whatsapp_reminder_at),
          last_reminder_channel = COALESCE(?, last_reminder_channel),
          reminder_count = COALESCE(?, reminder_count),
          updated_at = ?
      WHERE id = ?
    `).run(
      sch.paidCents ?? sch.paid_cents ?? null,
      sch.lateFeeCents ?? sch.late_fee_cents ?? null,
      sch.status ?? null,
      sch.paidAt ?? sch.paid_at ?? null,
      sch.lastWhatsappReminderAt ?? sch.last_whatsapp_reminder_at ?? null,
      sch.lastReminderChannel ?? sch.last_reminder_channel ?? null,
      sch.reminderCount ?? sch.reminder_count ?? null,
      sch.updatedAt || sch.updated_at || now,
      id
    );
  }

  private replayInstallmentPayment(envelope: SyncEnvelope): void {
    const ep = this.parsePayload(envelope);
    const id = ep?.id || envelope.entityId;
    if (!ep || !id) return;
    const now = new Date().toISOString();
    const storeId = ep.storeId || ep.store_id || envelope.originStoreId || 'store_default';

    this.db.prepare(`
      INSERT OR IGNORE INTO installment_payments (
        id, receipt_number, contract_id, schedule_id, store_id, customer_id, amount_cents,
        method, reference_number, balance_after_cents, received_by_user_id, received_by_name,
        seal_code, compact_token, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      ep.receiptNumber || ep.receipt_number || `RCP-${id.slice(-6)}`,
      ep.contractId || ep.contract_id || '',
      ep.scheduleId ?? ep.schedule_id ?? null,
      storeId,
      ep.customerId || ep.customer_id || '',
      ep.amountCents ?? ep.amount_cents ?? 0,
      ep.method || 'CASH',
      ep.referenceNumber ?? ep.reference_number ?? null,
      ep.balanceAfterCents ?? ep.balance_after_cents ?? 0,
      ep.receivedByUserId ?? ep.received_by_user_id ?? null,
      ep.receivedByName ?? ep.received_by_name ?? 'Staff',
      ep.sealCode ?? ep.seal_code ?? null,
      ep.compactToken ?? ep.compact_token ?? null,
      ep.notes ?? null,
      ep.createdAt || ep.created_at || now
    );

    if (ep.updatedContract) {
      this.replayInstallmentContract({
        ...envelope,
        entityType: 'INSTALLMENT_CONTRACT',
        entityId: ep.updatedContract.id,
        payload: { ...ep.updatedContract, schedules: ep.updatedSchedules || [] }
      });
    }
  }

  private replayInvoiceSignature(envelope: SyncEnvelope): void {
    const isg = this.parsePayload(envelope);
    const id = isg?.id || envelope.entityId;
    if (!isg || !id || !isg.invoiceNumber || !isg.compactToken) return;
    const now = new Date().toISOString();
    const storeId = isg.storeId || isg.store_id || envelope.originStoreId || 'store_default';

    this.db.prepare(`
      INSERT INTO invoice_signatures (
        id, store_id, doc_kind, ref_id, invoice_number, key_id, public_key_raw_b64url,
        prev_chain_hash, chain_hash, payload_sha256, signature_b64url, seal_code,
        compact_token, verification_url, qr_svg, canonical_payload_json, is_revoked, sync_status, signed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', ?)
      ON CONFLICT(doc_kind, ref_id) DO UPDATE SET
        is_revoked = excluded.is_revoked,
        compact_token = excluded.compact_token,
        seal_code = excluded.seal_code,
        payload_sha256 = excluded.payload_sha256
    `).run(
      id,
      storeId,
      isg.docKind || isg.doc_kind || 'SALE',
      isg.refId || isg.ref_id || id,
      isg.invoiceNumber || isg.invoice_number,
      isg.keyId || isg.key_id || '',
      isg.publicKeyRawBase64Url || isg.public_key_raw_b64url || '',
      isg.prevChainHash || isg.prev_chain_hash || 'GENESIS',
      isg.chainHash || isg.chain_hash || '',
      isg.payloadSha256 || isg.payload_sha256 || '',
      isg.signatureBase64Url || isg.signature_b64url || '',
      isg.sealCode || isg.seal_code || '',
      isg.compactToken || isg.compact_token,
      isg.verificationUrl || isg.verification_url || '',
      isg.qrSvg || isg.qr_svg || '',
      isg.canonicalPayloadJson || isg.canonical_payload_json || '{}',
      isg.isRevoked || isg.is_revoked ? 1 : 0,
      isg.signedAt || isg.signed_at || now
    );

    if (isg.keyId && (isg.publicKeyRawBase64Url || isg.public_key_raw_b64url)) {
      this.db.prepare(`
        INSERT OR IGNORE INTO store_invoice_signing_keys (
          key_id, store_id, license_id, business_id, public_key_pem, public_key_raw_b64url,
          private_key_pem, authority_cert_b64url, is_active, created_at
        ) VALUES (?, ?, ?, ?, '', ?, '', NULL, 0, ?)
      `).run(
        isg.keyId,
        storeId,
        isg.licenseId || envelope.licenseId || '',
        isg.businessId || storeId,
        isg.publicKeyRawBase64Url || isg.public_key_raw_b64url,
        isg.signedAt || isg.signed_at || now
      );
    }
  }

  private replayInvoiceSigningPubkey(envelope: SyncEnvelope): void {
    const pk = this.parsePayload(envelope);
    const keyId = pk?.keyId || pk?.key_id || envelope.entityId;
    const pubB64 = pk?.publicKeyRawBase64Url || pk?.public_key_raw_b64url;
    if (!keyId || !pubB64) return;
    const now = new Date().toISOString();
    const storeId = pk.storeId || pk.store_id || envelope.originStoreId || 'store_default';

    // Store peer terminal's public key ONLY (is_active = 0 unless this terminal owns private_key_pem)
    this.db.prepare(`
      INSERT INTO store_invoice_signing_keys (
        key_id, store_id, license_id, business_id, public_key_pem, public_key_raw_b64url,
        private_key_pem, authority_cert_b64url, is_active, created_at
      ) VALUES (?, ?, ?, ?, '', ?, '', ?, 0, ?)
      ON CONFLICT(key_id) DO UPDATE SET
        public_key_raw_b64url = excluded.public_key_raw_b64url,
        authority_cert_b64url = COALESCE(excluded.authority_cert_b64url, store_invoice_signing_keys.authority_cert_b64url)
    `).run(
      keyId,
      storeId,
      pk.licenseId || pk.license_id || envelope.licenseId || '',
      pk.businessId || pk.business_id || storeId,
      pubB64,
      pk.authorityCertBase64Url || pk.authority_cert_b64url || null,
      pk.createdAt || pk.created_at || now
    );
  }

  private replayTradeDraftSale(envelope: SyncEnvelope): void {
    const dr = this.parsePayload(envelope);
    const id = dr?.id || envelope.entityId;
    if (!dr || !id) return;
    const now = new Date().toISOString();
    const storeId = dr.storeId || dr.store_id || envelope.originStoreId || 'store_default';
    const itemsJson = typeof dr.items_json === 'string' ? dr.items_json : JSON.stringify(dr.items || []);
    const instJson =
      typeof dr.installment_draft_json === 'string'
        ? dr.installment_draft_json
        : dr.installmentDraft
          ? JSON.stringify(dr.installmentDraft)
          : null;

    this.db.prepare(`
      INSERT INTO trade_draft_sales (
        id, draft_number, store_id, salesman_id, salesman_name, customer_id, customer_name,
        customer_phone, customer_cnic, customer_address, items_json, subtotal_cents, discount_cents,
        tax_cents, total_cents, payment_preference, installment_draft_json, notes, status,
        final_sale_id, final_invoice_number, cashier_id, cashier_name, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        items_json = excluded.items_json,
        subtotal_cents = excluded.subtotal_cents,
        discount_cents = excluded.discount_cents,
        tax_cents = excluded.tax_cents,
        total_cents = excluded.total_cents,
        status = excluded.status,
        final_sale_id = COALESCE(excluded.final_sale_id, trade_draft_sales.final_sale_id),
        final_invoice_number = COALESCE(excluded.final_invoice_number, trade_draft_sales.final_invoice_number),
        cashier_id = COALESCE(excluded.cashier_id, trade_draft_sales.cashier_id),
        cashier_name = COALESCE(excluded.cashier_name, trade_draft_sales.cashier_name),
        completed_at = COALESCE(excluded.completed_at, trade_draft_sales.completed_at),
        updated_at = excluded.updated_at
    `).run(
      id,
      dr.draftNumber || dr.draft_number || `DRF-${id.slice(-6)}`,
      storeId,
      dr.salesmanId || dr.salesman_id || 'usr_sales',
      dr.salesmanName || dr.salesman_name || 'Salesman',
      dr.customerId ?? dr.customer_id ?? null,
      dr.customerName || dr.customer_name || 'Walk-in Customer',
      dr.customerPhone ?? dr.customer_phone ?? null,
      dr.customerCnic ?? dr.customer_cnic ?? null,
      dr.customerAddress ?? dr.customer_address ?? null,
      itemsJson,
      dr.subtotalCents ?? dr.subtotal_cents ?? 0,
      dr.discountCents ?? dr.discount_cents ?? 0,
      dr.taxCents ?? dr.tax_cents ?? 0,
      dr.totalCents ?? dr.total_cents ?? 0,
      dr.paymentPreference || dr.payment_preference || 'FULL_PAYMENT',
      instJson,
      dr.notes ?? null,
      dr.status || 'PENDING_CASHIER',
      dr.finalSaleId ?? dr.final_sale_id ?? null,
      dr.finalInvoiceNumber ?? dr.final_invoice_number ?? null,
      dr.cashierId ?? dr.cashier_id ?? null,
      dr.cashierName ?? dr.cashier_name ?? null,
      dr.createdAt || dr.created_at || now,
      dr.updatedAt || dr.updated_at || now,
      dr.completedAt ?? dr.completed_at ?? null
    );
  }

  private replayRepairTicket(envelope: SyncEnvelope): void {
    const rt = this.parsePayload(envelope);
    const id = rt?.id || envelope.entityId;
    if (!rt || !id) return;
    const now = new Date().toISOString();
    const storeId = rt.storeId || rt.store_id || envelope.originStoreId || 'store_default';

    this.db.prepare(`
      INSERT INTO repair_tickets (
        id, ticket_number, repair_barcode, store_id, customer_id, customer_name, customer_phone,
        device_name, manufacturer_serial, issue_description, quantity, third_party_vendor, third_party_phone,
        status, third_party_cost_cents, customer_charge_cents, advance_paid_cents, customer_paid_cents,
        customer_received, sent_at, returned_from_vendor_at, delivered_at, notes,
        created_by_user_id, created_by_name, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        issue_description = excluded.issue_description,
        quantity = excluded.quantity,
        third_party_vendor = excluded.third_party_vendor,
        third_party_phone = excluded.third_party_phone,
        status = excluded.status,
        third_party_cost_cents = excluded.third_party_cost_cents,
        customer_charge_cents = excluded.customer_charge_cents,
        advance_paid_cents = excluded.advance_paid_cents,
        customer_paid_cents = excluded.customer_paid_cents,
        customer_received = excluded.customer_received,
        sent_at = COALESCE(excluded.sent_at, repair_tickets.sent_at),
        returned_from_vendor_at = COALESCE(excluded.returned_from_vendor_at, repair_tickets.returned_from_vendor_at),
        delivered_at = COALESCE(excluded.delivered_at, repair_tickets.delivered_at),
        notes = excluded.notes,
        updated_at = excluded.updated_at
    `).run(
      id,
      rt.ticketNumber || rt.ticket_number || `RPR-${id.slice(-6)}`,
      rt.repairBarcode || rt.repair_barcode || `28${id.replace(/\D/g, '').padEnd(11, '0').slice(0, 11)}`,
      storeId,
      rt.customerId ?? rt.customer_id ?? null,
      rt.customerName || rt.customer_name || 'Customer',
      rt.customerPhone ?? rt.customer_phone ?? '',
      rt.deviceName || rt.device_name || 'Device',
      rt.manufacturerSerial ?? rt.manufacturer_serial ?? null,
      rt.issueDescription || rt.issue_description || 'Repair',
      rt.quantity ?? 1,
      rt.thirdPartyVendor ?? rt.third_party_vendor ?? null,
      rt.thirdPartyPhone ?? rt.third_party_phone ?? null,
      rt.status || 'RECEIVED_FROM_CUSTOMER',
      rt.thirdPartyCostCents ?? rt.third_party_cost_cents ?? 0,
      rt.customerChargeCents ?? rt.customer_charge_cents ?? 0,
      rt.advancePaidCents ?? rt.advance_paid_cents ?? 0,
      rt.customerPaidCents ?? rt.customer_paid_cents ?? 0,
      rt.customerReceived || rt.customer_received ? 1 : 0,
      rt.sentAt ?? rt.sent_at ?? null,
      rt.returnedFromVendorAt ?? rt.returned_from_vendor_at ?? null,
      rt.deliveredAt ?? rt.delivered_at ?? null,
      rt.notes ?? null,
      rt.createdByUserId ?? rt.created_by_user_id ?? null,
      rt.createdByName ?? rt.created_by_name ?? 'Staff',
      rt.createdAt || rt.created_at || now,
      rt.updatedAt || rt.updated_at || now
    );
  }
}
