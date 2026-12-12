import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_RECEIPT_TEMPLATE_CONFIG,
  getLicenseDefaultReceiptConfig,
  normalizeBusinessVertical,
  SyncChangeType,
  SyncStatus,
  TaxType,
  type CustomPosCharge,
  type ReceiptTemplateConfig
} from '../../../shared-types/src/index.ts';

export interface StoreSettingsData {
  storeId: string;
  name: string;
  code: string;
  vertical: string;
  phone: string;
  address: string;
  city: string;
  currency: string;
  taxRegistrationNumber: string;
  shiftMode: 'DISABLED' | 'SINGLE_DAILY' | 'MULTIPLE_CASHIERS';
  receiptHeader: string;
  receiptFooter: string;
  enableBarcodePrinting: boolean;
  defaultTaxRateId: string;
  defaultTaxName: string;
  defaultTaxRateBasisPoints: number;
  defaultTaxType: TaxType;
  roundToNearestRupee: boolean;
  allowCashierToggleCharges: boolean;
  preventLocalOversell: boolean;
  terminalSafetyBufferQty: number;
  posCharges: CustomPosCharge[];
  receiptConfig: ReceiptTemplateConfig;
}

export class SettingsRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public getSettings(storeId?: string): StoreSettingsData {
    let store = storeId
      ? (this.db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId) as any)
      : null;

    if (!store) {
      store = this.db.prepare('SELECT * FROM stores ORDER BY created_at DESC LIMIT 1').get() as any;
    }

    const resolvedStoreId = store?.id || storeId || 'store_lahore_main';
    let settings = this.db.prepare('SELECT * FROM store_settings WHERE store_id = ?').get(resolvedStoreId) as any;

    if (!settings && store) {
      const now = new Date().toISOString();
      this.db.prepare(`
        INSERT OR IGNORE INTO store_settings (
          store_id, shift_mode, receipt_header, receipt_footer, enable_barcode_printing, default_tax_rate_id, created_at, updated_at
        ) VALUES (?, 'MULTIPLE_CASHIERS', ?, 'Thank you for shopping!', 1, NULL, ?, ?)
      `).run(resolvedStoreId, store.name, now, now);
      settings = this.db.prepare('SELECT * FROM store_settings WHERE store_id = ?').get(resolvedStoreId) as any;
    }

    let defaultTaxName = '';
    let defaultTaxRateBasisPoints = 0;
    let defaultTaxType: TaxType = TaxType.EXEMPT;
    const defaultTaxRateId = settings?.default_tax_rate_id || '';

    if (defaultTaxRateId) {
      const taxRow = this.db.prepare('SELECT * FROM tax_rates WHERE id = ? AND is_active = 1').get(defaultTaxRateId) as any;
      if (taxRow) {
        defaultTaxName = taxRow.name || 'Tax';
        defaultTaxRateBasisPoints = Number(taxRow.rate_basis_points || 0);
        defaultTaxType = (taxRow.tax_type as TaxType) || TaxType.TAX_EXCLUSIVE;
      }
    }

    let posCharges: CustomPosCharge[] = [];
    try {
      if (settings?.pos_charges_json) {
        const parsed = JSON.parse(settings.pos_charges_json);
        if (Array.isArray(parsed)) posCharges = parsed;
      }
    } catch {
      posCharges = [];
    }

    let savedReceiptCfg: Partial<ReceiptTemplateConfig> = {};
    try {
      if (settings?.receipt_config_json) {
        const parsed = JSON.parse(settings.receipt_config_json);
        if (parsed && typeof parsed === 'object') savedReceiptCfg = parsed;
      }
    } catch {
      savedReceiptCfg = {};
    }

    // If this outlet does not have a saved business receipt format yet, inherit any saved format from a sibling outlet under the same license_id
    if (!savedReceiptCfg.isCustomizedByBusiness && Object.keys(savedReceiptCfg).length === 0 && store?.license_id) {
      try {
        const siblingRow = this.db.prepare(`
          SELECT ss.receipt_config_json
          FROM store_settings ss
          JOIN stores s ON ss.store_id = s.id
          WHERE s.license_id = ? AND ss.receipt_config_json IS NOT NULL AND ss.receipt_config_json != '{}'
          ORDER BY ss.updated_at DESC
          LIMIT 1
        `).get(store.license_id) as any;
        if (siblingRow?.receipt_config_json) {
          const siblingCfg = JSON.parse(siblingRow.receipt_config_json);
          if (siblingCfg && typeof siblingCfg === 'object') {
            savedReceiptCfg = siblingCfg;
          }
        }
      } catch {
        // Ignore fallback lookup errors
      }
    }

    const licenseBaseline = getLicenseDefaultReceiptConfig(store?.vertical);
    const receiptConfig: ReceiptTemplateConfig = {
      ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
      ...licenseBaseline,
      ...savedReceiptCfg,
      businessVertical: normalizeBusinessVertical(savedReceiptCfg.businessVertical || store?.vertical)
    };

    return {
      storeId: resolvedStoreId,
      name: store?.name || 'My Store',
      code: store?.code || 'STR-01',
      vertical: store?.vertical || 'GENERAL_RETAIL',
      phone: store?.phone || '',
      address: store?.address || '',
      city: store?.city || 'Lahore',
      currency: store?.currency || 'PKR',
      taxRegistrationNumber: store?.tax_registration_number || '',
      shiftMode: (settings?.shift_mode as any) || 'MULTIPLE_CASHIERS',
      receiptHeader: settings?.receipt_header || store?.name || '',
      receiptFooter: settings?.receipt_footer || '',
      enableBarcodePrinting: settings ? Boolean(settings.enable_barcode_printing) : true,
      defaultTaxRateId,
      defaultTaxName,
      defaultTaxRateBasisPoints,
      defaultTaxType,
      roundToNearestRupee: Boolean(settings?.round_to_nearest_rupee),
      allowCashierToggleCharges: settings?.allow_cashier_toggle_charges !== undefined
        ? Boolean(settings.allow_cashier_toggle_charges)
        : true,
      preventLocalOversell: settings?.prevent_local_oversell !== undefined
        ? Boolean(settings.prevent_local_oversell)
        : true,
      terminalSafetyBufferQty: Number(settings?.terminal_safety_buffer_qty || 0),
      posCharges,
      receiptConfig
    };
  }

  public updateSettings(
    storeId: string,
    dto: Partial<StoreSettingsData> & { applyToAllBusinessBranches?: boolean }
  ): StoreSettingsData {
    const now = new Date().toISOString();
    const current = this.getSettings(storeId);
    const targetStoreId = current.storeId;
    const storeMeta = this.db.prepare('SELECT license_id, business_id, vertical FROM stores WHERE id = ?').get(targetStoreId) as any;
    const effectiveVertical = dto.vertical || storeMeta?.vertical || current.vertical;

    // 1. Update stores table
    this.db.prepare(`
      UPDATE stores
      SET name = COALESCE(?, name),
          code = COALESCE(?, code),
          phone = CASE WHEN ? = 1 THEN ? ELSE phone END,
          address = CASE WHEN ? = 1 THEN ? ELSE address END,
          city = COALESCE(?, city),
          vertical = COALESCE(?, vertical),
          tax_registration_number = CASE WHEN ? = 1 THEN ? ELSE tax_registration_number END,
          updated_at = ?
      WHERE id = ?
    `).run(
      dto.name || null,
      dto.code || null,
      dto.phone !== undefined ? 1 : 0,
      dto.phone ?? '',
      dto.address !== undefined ? 1 : 0,
      dto.address ?? '',
      dto.city || null,
      dto.vertical || null,
      dto.taxRegistrationNumber !== undefined ? 1 : 0,
      dto.taxRegistrationNumber ?? '',
      now,
      targetStoreId
    );

    const nextPosChargesJson = dto.posCharges !== undefined
      ? JSON.stringify(dto.posCharges)
      : JSON.stringify(current.posCharges);

    const mergedReceiptCfg: ReceiptTemplateConfig = dto.receiptConfig !== undefined
      ? {
          ...DEFAULT_RECEIPT_TEMPLATE_CONFIG,
          ...getLicenseDefaultReceiptConfig(effectiveVertical),
          ...current.receiptConfig,
          ...dto.receiptConfig,
          businessVertical: normalizeBusinessVertical(dto.receiptConfig.businessVertical || effectiveVertical),
          isCustomizedByBusiness: true
        }
      : current.receiptConfig;

    const nextReceiptConfigJson = JSON.stringify(mergedReceiptCfg);

    // 2. Update store_settings table (allowing default_tax_rate_id to be explicitly cleared to NULL!)
    this.db.prepare(`
      UPDATE store_settings
      SET shift_mode = COALESCE(?, shift_mode),
          receipt_header = COALESCE(?, receipt_header),
          receipt_footer = COALESCE(?, receipt_footer),
          enable_barcode_printing = COALESCE(?, enable_barcode_printing),
          default_tax_rate_id = CASE WHEN ? = 1 THEN ? ELSE default_tax_rate_id END,
          pos_charges_json = ?,
          receipt_config_json = ?,
          round_to_nearest_rupee = COALESCE(?, round_to_nearest_rupee),
          allow_cashier_toggle_charges = COALESCE(?, allow_cashier_toggle_charges),
          prevent_local_oversell = COALESCE(?, prevent_local_oversell),
          terminal_safety_buffer_qty = COALESCE(?, terminal_safety_buffer_qty),
          updated_at = ?
      WHERE store_id = ?
    `).run(
      dto.shiftMode || null,
      dto.receiptHeader !== undefined ? dto.receiptHeader : null,
      dto.receiptFooter !== undefined ? dto.receiptFooter : null,
      dto.enableBarcodePrinting !== undefined ? (dto.enableBarcodePrinting ? 1 : 0) : null,
      dto.defaultTaxRateId !== undefined ? 1 : 0,
      dto.defaultTaxRateId ? dto.defaultTaxRateId : null,
      nextPosChargesJson,
      nextReceiptConfigJson,
      dto.roundToNearestRupee !== undefined ? (dto.roundToNearestRupee ? 1 : 0) : null,
      dto.allowCashierToggleCharges !== undefined ? (dto.allowCashierToggleCharges ? 1 : 0) : null,
      dto.preventLocalOversell !== undefined ? (dto.preventLocalOversell ? 1 : 0) : null,
      dto.terminalSafetyBufferQty !== undefined ? Math.max(0, Number(dto.terminalSafetyBufferQty || 0)) : null,
      now,
      targetStoreId
    );

    // 2b. When saving a receipt design for this business, propagate the bill format across all branches under the same license_id unless explicitly opted out
    if (dto.receiptConfig !== undefined && dto.applyToAllBusinessBranches !== false && storeMeta?.license_id) {
      const siblingStores = this.db.prepare('SELECT id FROM stores WHERE license_id = ? AND id != ?').all(storeMeta.license_id, targetStoreId) as any[];
      for (const sib of siblingStores) {
        this.db.prepare(`
          UPDATE store_settings
          SET receipt_config_json = ?,
              enable_barcode_printing = ?,
              receipt_footer = COALESCE(?, receipt_footer),
              updated_at = ?
          WHERE store_id = ?
        `).run(
          nextReceiptConfigJson,
          mergedReceiptCfg.enableBarcodePrinting ? 1 : 0,
          dto.receiptFooter !== undefined ? dto.receiptFooter : null,
          now,
          sib.id
        );
        const sibUpdated = this.getSettings(sib.id);
        this.db.prepare(`
          INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
          VALUES (?, 'STORE_SETTINGS', ?, ?, ?, ?, 0, NULL, ?, ?)
        `).run(
          `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          sib.id,
          SyncChangeType.UPDATE,
          JSON.stringify({ ...sibUpdated, defaultTaxRateIdCleared: !sibUpdated.defaultTaxRateId, updatedAt: now }),
          SyncStatus.PENDING,
          now,
          now
        );
      }
    }

    const updated = this.getSettings(targetStoreId);

    // 3. Enqueue full merged StoreSettingsData to Sync Outbox
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'STORE_SETTINGS', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      targetStoreId,
      SyncChangeType.UPDATE,
      JSON.stringify({
        ...updated,
        defaultTaxRateIdCleared: !updated.defaultTaxRateId,
        updatedAt: now
      }),
      SyncStatus.PENDING,
      now,
      now
    );

    return updated;
  }
}
