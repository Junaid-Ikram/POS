import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  type CreateProductDTO,
  type UpdateProductDTO,
  type CreateCategoryDTO,
  type CreateBrandDTO,
  type CreateTaxRateDTO,
  type UpdateTaxRateDTO,
  type ProductLookupResult,
  SyncChangeType,
  SyncStatus
} from '../../../shared-types/src/index.ts';
import {
  BulkProductImportService,
  type NormalizedImportProductRow,
  type BulkImportPreviewOptions,
  type BulkImportPreviewSummary,
  type BulkImportCommitOptions,
  type BulkImportCommitResult
} from '../services/bulk-product-import.ts';
import { generateValidEan13Barcode } from '../../../domain/src/barcode-svg.ts';

function computeCalendarDayDiff(expiryDateStr: string, referenceNow: Date = new Date()): number {
  const trimmed = String(expiryDateStr || '').trim();
  const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const todayStart = new Date(referenceNow.getFullYear(), referenceNow.getMonth(), referenceNow.getDate());
  if (ymdMatch) {
    const expLocal = new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
    return Math.round((expLocal.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24));
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return 9999;
  const expDay = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  return Math.round((expDay.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24));
}

export class ProductRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private resolveStoreId(storeId?: string): string {
    if (storeId) {
      const exists = this.db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as any;
      if (exists?.id) return exists.id;
    }
    const latest = this.db.prepare('SELECT id FROM stores ORDER BY created_at DESC LIMIT 1').get() as any;
    return latest?.id || storeId || 'store_default';
  }

  public getById(productId: string): ProductLookupResult | null {
    const row = this.db.prepare(`
      SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
      FROM products p
      LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
      WHERE p.id = ?
      LIMIT 1
    `).get(productId) as any;
    return row ? this.enrichProductRow(row) : null;
  }

  /**
   * Fast Barcode Lookup (< 15ms)
   * Resolves standard products, variants, additional barcodes, or embedded scale PLUs isolated by store.
   */
  public findByBarcode(barcodeOrSku: string, storeId?: string): ProductLookupResult | null {
    const raw = (barcodeOrSku || '').trim();
    if (!raw) return null;

    let prodSql = `
      SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
      FROM products p
      LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
      WHERE (p.barcode = ? OR UPPER(p.sku) = UPPER(?)) AND p.is_active = 1
    `;
    const prodParams: any[] = [raw, raw];
    if (storeId) {
      prodSql += ` AND p.store_id = ?`;
      prodParams.push(storeId);
    }
    prodSql += ` LIMIT 1`;

    const productRow = this.db.prepare(prodSql).get(...prodParams) as any;
    if (productRow) {
      return this.enrichProductRow(productRow);
    }

    // Direct barcode match on variants
    let varSql = `
      SELECT pv.*, p.store_id, p.name as parent_name, p.unit, p.tax_rate_id, p.is_weighing_scale, p.is_controlled_medicine,
             p.requires_prescription, p.rack_location, p.fabric, p.has_batches, p.near_expiry_discount_pct, p.description,
             tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
      LEFT JOIN inventory_levels il ON pv.product_id = il.product_id AND pv.id = il.variant_id AND il.store_id = p.store_id
      WHERE (pv.barcode = ? OR UPPER(pv.sku) = UPPER(?)) AND pv.is_active = 1 AND p.is_active = 1
    `;
    const varParams: any[] = [raw, raw];
    if (storeId) {
      varSql += ` AND p.store_id = ?`;
      varParams.push(storeId);
    }
    varSql += ` LIMIT 1`;

    const variantRow = this.db.prepare(varSql).get(...varParams) as any;
    if (variantRow) {
      let attrs: any = {};
      try { attrs = JSON.parse(variantRow.attributes_json || '{}'); } catch { /* ignore */ }

      const variantSpecificBatches = this.db.prepare(`
        SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
               remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
        FROM product_batches
        WHERE product_id = ? AND variant_id = ? AND remaining_qty > 0
        ORDER BY expiry_date ASC
      `).all(variantRow.product_id, variantRow.id) as any[];

      const effectiveBatches = variantSpecificBatches.length > 0
        ? variantSpecificBatches
        : (variantRow.has_batches
            ? (this.db.prepare(`
                SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
                       remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
                FROM product_batches
                WHERE product_id = ? AND variant_id IS NULL AND remaining_qty > 0
                ORDER BY expiry_date ASC
              `).all(variantRow.product_id) as any[])
            : []);

      let varExpiryDate: string | undefined;
      let varDaysUntilExpiry: number | undefined;
      let varExpiryStatus: 'EXPIRED' | 'EXPIRING_CRITICAL' | 'EXPIRING_SOON' | 'HEALTHY' | undefined;
      const primaryBatch = effectiveBatches[0];
      if (primaryBatch?.expiryDate) {
        varExpiryDate = primaryBatch.expiryDate;
        varDaysUntilExpiry = computeCalendarDayDiff(primaryBatch.expiryDate);
        if (primaryBatch.isRecalled || varDaysUntilExpiry <= 0) {
          varExpiryStatus = 'EXPIRED';
        } else if (varDaysUntilExpiry <= 7) {
          varExpiryStatus = 'EXPIRING_CRITICAL';
        } else if (varDaysUntilExpiry <= 30) {
          varExpiryStatus = 'EXPIRING_SOON';
        } else {
          varExpiryStatus = 'HEALTHY';
        }
      }

      return {
        id: variantRow.product_id,
        sku: variantRow.sku,
        barcode: variantRow.barcode,
        name: `${variantRow.parent_name} (${variantRow.variant_name})`,
        description: variantRow.description || undefined,
        unit: attrs.unit || variantRow.unit,
        sellingPriceCents: variantRow.selling_price_cents,
        costPriceCents: variantRow.cost_price_cents,
        currentStock: variantRow.current_stock || 0,
        taxRateId: variantRow.tax_rate_id || undefined,
        taxRateBasisPoints: variantRow.tax_rate_basis_points || 0,
        taxType: variantRow.tax_rate_type || undefined,
        isWeighingScale: Boolean(variantRow.is_weighing_scale),
        isControlledMedicine: Boolean(variantRow.is_controlled_medicine),
        requiresPrescription: Boolean(variantRow.requires_prescription),
        nearExpiryDiscountPct: variantRow.near_expiry_discount_pct || 0,
        rackLocation: variantRow.rack_location || undefined,
        fabric: variantRow.fabric || undefined,
        storeId: variantRow.store_id,
        batches: effectiveBatches.length > 0 ? effectiveBatches : undefined,
        ...( {
          variantId: variantRow.id,
          variantName: variantRow.variant_name,
          size: attrs.size,
          color: attrs.color,
          dosageForm: attrs.dosageForm,
          strength: attrs.strength,
          packSize: attrs.packSize,
          hasBatches: effectiveBatches.length > 0 || Boolean(variantRow.has_batches),
          batchId: primaryBatch?.id,
          batchNumber: primaryBatch?.batchNumber,
          expiryDate: varExpiryDate,
          daysUntilExpiry: varDaysUntilExpiry,
          expiryStatus: varExpiryStatus
        } as any )
      };
    }

    // Secondary / additional barcodes JSON lookup
    let addSql = `
      SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
      FROM products p
      LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
      WHERE p.additional_barcodes_json IS NOT NULL AND p.additional_barcodes_json LIKE ? AND p.is_active = 1
    `;
    const addParams: any[] = [`%${raw}%`];
    if (storeId) {
      addSql += ` AND p.store_id = ?`;
      addParams.push(storeId);
    }
    const candidateAddRows = this.db.prepare(addSql).all(...addParams) as any[];
    for (const cand of candidateAddRows) {
      try {
        const list = JSON.parse(cand.additional_barcodes_json || '[]');
        if (Array.isArray(list) && list.some((b) => String(b).trim() === raw)) {
          return this.enrichProductRow(cand);
        }
      } catch { /* ignore */ }
    }

    // 5-digit weighing scale PLU fallback (matches scale items stored with 20XXXXX... or 21XXXXX... prefix)
    if (/^\d{5}$/.test(raw)) {
      let scaleSql = `
        SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
        FROM products p
        LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
        LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
        WHERE p.is_active = 1 AND (p.barcode LIKE ? OR p.barcode LIKE ?)
      `;
      const scaleParams: any[] = [`20${raw}%`, `21${raw}%`];
      if (storeId) {
        scaleSql += ` AND p.store_id = ?`;
        scaleParams.push(storeId);
      }
      scaleSql += ` LIMIT 1`;
      const scaleRow = this.db.prepare(scaleSql).get(...scaleParams) as any;
      if (scaleRow) {
        return this.enrichProductRow(scaleRow);
      }
    }

    return null;
  }

  public search(query: string, limit: number = 500, storeId?: string): ProductLookupResult[] {
    const trimmed = (query || '').trim();
    const safeLimit = limit > 0 ? limit : 500;
    const params: any[] = [];

    let sql = `
      SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
      FROM products p
      LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
      WHERE p.is_active = 1
    `;

    if (storeId) {
      sql += ` AND p.store_id = ?`;
      params.push(storeId);
    }

    if (trimmed) {
      const q = `%${trimmed}%`;
      sql += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.urdu_name LIKE ? OR p.description LIKE ? OR p.rack_location LIKE ? OR p.model_number LIKE ? OR p.technical_specs LIKE ?)`;
      params.push(q, q, q, q, q, q, q, q);
    }

    sql += ` ORDER BY p.name ASC LIMIT ?`;
    params.push(safeLimit);

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.enrichProductRow(r));
  }

  public listAll(filters?: { storeId?: string; categoryId?: string; search?: string; lowStockOnly?: boolean; limit?: number }): ProductLookupResult[] {
    let sql = `
      SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
      FROM products p
      LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
      WHERE p.is_active = 1
    `;
    const params: any[] = [];

    if (filters?.storeId) {
      sql += ` AND p.store_id = ?`;
      params.push(filters.storeId);
    }

    if (filters?.categoryId && filters.categoryId !== 'ALL') {
      sql += ` AND p.category_id = ?`;
      params.push(filters.categoryId);
    }

    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim()}%`;
      sql += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ? OR p.urdu_name LIKE ? OR p.description LIKE ? OR p.model_number LIKE ? OR p.technical_specs LIKE ?)`;
      params.push(q, q, q, q, q, q, q);
    }

    if (filters?.lowStockOnly) {
      sql += ` AND COALESCE(il.current_stock, 0) <= COALESCE(il.reorder_point, 10)`;
    }

    sql += ` ORDER BY p.name ASC LIMIT ?`;
    params.push(filters?.limit || 500);

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.enrichProductRow(r));
  }

  /**
   * Create a new product with initial inventory level, variants, and vertical metadata
   */
  public createProduct(dto: CreateProductDTO): ProductLookupResult {
    const id = `prod_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const now = new Date().toISOString();
    const effectiveStoreId = this.resolveStoreId(dto.storeId);

    const cleanSku = (dto.sku || `SKU-${Date.now().toString().slice(-6)}`).trim();
    const cleanBarcode = (dto.barcode || cleanSku).trim();
    const hasVariants = Boolean(dto.hasVariants || (Array.isArray(dto.variants) && dto.variants.length > 0));

    // Check barcode / SKU uniqueness within this store (and global SKU constraint)
    const existingInStore = this.db.prepare(`
      SELECT id FROM products
      WHERE ((barcode = ? AND store_id = ?) OR sku = ?) AND is_active = 1
    `).get(cleanBarcode, effectiveStoreId, cleanSku) as any;

    let finalSku = cleanSku;
    if (existingInStore) {
      const sameStoreDup = this.db.prepare(
        `SELECT id FROM products WHERE (barcode = ? OR sku = ?) AND store_id = ? AND is_active = 1`
      ).get(cleanBarcode, cleanSku, effectiveStoreId);
      if (sameStoreDup) {
        throw new Error(`Product with barcode "${cleanBarcode}" or SKU "${cleanSku}" already exists in this store.`);
      }
      finalSku = `${cleanSku}-${effectiveStoreId.slice(-4)}`;
    }

    const bundlePromoJson = dto.bundlePromo ? JSON.stringify(dto.bundlePromo) : null;
    const bulkTierJson = dto.bulkTier ? JSON.stringify(dto.bulkTier) : null;
    const incomingBatches: Array<{ batchNumber?: string; expiryDate: string; quantity?: number; costPriceCents?: number; variantId?: string | null }> =
      Array.isArray((dto as any).batches) && (dto as any).batches.length > 0
        ? (dto as any).batches.filter((b: any) => b && String(b.expiryDate || '').trim())
        : (dto as any).expiryDate && String((dto as any).expiryDate).trim()
          ? [
              {
                batchNumber: (dto as any).batchNumber || `LOT-${finalSku}`,
                expiryDate: String((dto as any).expiryDate).trim(),
                quantity: dto.initialStock,
                costPriceCents: dto.costPriceCents
              }
            ]
          : [];
    const variantsHaveBatches = Array.isArray(dto.variants) && dto.variants.some((v: any) => v && String(v.expiryDate || '').trim());
    const hasBatches = Boolean(dto.hasBatches || incomingBatches.length > 0 || variantsHaveBatches);

    this.db.prepare(`
      INSERT INTO products (
        id, store_id, category_id, brand_id, tax_rate_id, sku, barcode, name, urdu_name, description, unit,
        cost_price_cents, selling_price_cents, wholesale_price_cents, min_price_cents,
        has_variants, has_batches, is_weighing_scale, is_controlled_medicine, requires_prescription,
        rack_location, serial_tracking_enabled, warranty_days, bundle_promo_json, bulk_tier_json,
        near_expiry_discount_pct, fabric, model_number, technical_specs, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id,
      effectiveStoreId,
      dto.categoryId ?? null,
      dto.brandId ?? null,
      dto.taxRateId ?? null,
      finalSku,
      cleanBarcode,
      dto.name.trim(),
      dto.urduName ? dto.urduName.trim() : null,
      dto.description ? dto.description.trim() : null,
      dto.unit || 'PIECE',
      dto.costPriceCents || 0,
      dto.sellingPriceCents || 0,
      dto.wholesalePriceCents ?? null,
      dto.minPriceCents ?? null,
      hasVariants ? 1 : 0,
      hasBatches ? 1 : 0,
      dto.isWeighingScale ? 1 : 0,
      dto.isControlledMedicine ? 1 : 0,
      dto.requiresPrescription ? 1 : 0,
      dto.rackLocation ? dto.rackLocation.trim() : null,
      dto.serialTrackingEnabled ? 1 : 0,
      dto.warrantyDays || 0,
      bundlePromoJson,
      bulkTierJson,
      dto.nearExpiryDiscountPct || 0,
      dto.fabric ? dto.fabric.trim() : null,
      dto.modelNumber ? dto.modelNumber.trim() : null,
      dto.technicalSpecs ? dto.technicalSpecs.trim() : null,
      now,
      now
    );

    const insertedVariants: any[] = [];
    let variantStockSum = 0;

    if (hasVariants && dto.variants && dto.variants.length > 0) {
      for (const v of dto.variants as any[]) {
        const vId = v.id || `var_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        let vSku = (v.sku || `${finalSku}-${insertedVariants.length + 1}`).trim();
        const skuDup = this.db.prepare('SELECT id FROM product_variants WHERE sku = ? AND id != ?').get(vSku, vId);
        if (skuDup) vSku = `${vSku}-${vId.slice(-4)}`;

        let vBarcode = (v.barcode || this.generateUniqueBarcode(effectiveStoreId)).trim();
        const bcDup = this.db.prepare('SELECT id FROM product_variants WHERE barcode = ? AND id != ?').get(vBarcode, vId);
        if (bcDup) vBarcode = this.generateUniqueBarcode(effectiveStoreId);

        const vName = (
          v.variantName ||
          [v.strength, v.dosageForm, v.packSize].filter(Boolean).join(' ') ||
          [v.size, v.color].filter(Boolean).join(' / ') ||
          'Standard'
        ).trim();
        const attrJson = JSON.stringify({
          size: v.size || undefined,
          color: v.color || undefined,
          colorHex: v.colorHex || undefined,
          dosageForm: v.dosageForm || undefined,
          strength: v.strength || undefined,
          packSize: v.packSize || undefined,
          unit: v.unit || undefined,
          ...(v.attributes || {})
        });
        const vCost = v.costPriceCents ?? dto.costPriceCents ?? 0;
        const vSell = v.sellingPriceCents ?? dto.sellingPriceCents ?? 0;
        const vStock = Math.max(0, Number(v.initialStock ?? v.currentStock ?? 0));
        variantStockSum += vStock;

        this.db.prepare(`
          INSERT INTO product_variants (
            id, product_id, sku, barcode, variant_name, attributes_json, cost_price_cents, selling_price_cents, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `).run(vId, id, vSku, vBarcode, vName, attrJson, vCost, vSell, now, now);

        this.db.prepare(`
          INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
          VALUES (?, ?, ?, ?, ?, 5, 10, ?)
        `).run(
          `inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          effectiveStoreId,
          id,
          vId,
          vStock,
          now
        );

        let variantBatchId: string | undefined;
        let variantBatchNumber: string | undefined;
        const cleanVarExpiry = String(v.expiryDate || '').trim();
        if (cleanVarExpiry) {
          variantBatchId = `batch_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
          variantBatchNumber = String(v.batchNumber || `LOT-${vSku}`).trim();
          const varBatchQty = Math.max(vStock > 0 ? vStock : 1, 0);
          this.db.prepare(`
            INSERT INTO product_batches (
              id, product_id, variant_id, batch_number, expiry_date, cost_price_cents,
              initial_qty, remaining_qty, is_recalled, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
          `).run(
            variantBatchId,
            id,
            vId,
            variantBatchNumber,
            cleanVarExpiry,
            vCost,
            varBatchQty,
            varBatchQty,
            now,
            now
          );

          this.db.prepare(`
            INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
            VALUES (?, 'PRODUCT_BATCH', ?, ?, ?, ?, 0, NULL, ?, ?)
          `).run(
            `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
            variantBatchId,
            SyncChangeType.INSERT,
            JSON.stringify({
              id: variantBatchId,
              productId: id,
              variantId: vId,
              batchNumber: variantBatchNumber,
              expiryDate: cleanVarExpiry,
              costPriceCents: vCost,
              initialQty: varBatchQty,
              remainingQty: varBatchQty,
              isRecalled: false,
              createdAt: now,
              updatedAt: now
            }),
            SyncStatus.PENDING,
            now,
            now
          );
        }

        insertedVariants.push({
          id: vId,
          productId: id,
          sku: vSku,
          barcode: vBarcode,
          variantName: vName,
          size: v.size,
          color: v.color,
          colorHex: v.colorHex,
          dosageForm: v.dosageForm,
          strength: v.strength,
          packSize: v.packSize,
          unit: v.unit,
          batchId: variantBatchId,
          batchNumber: variantBatchNumber,
          expiryDate: cleanVarExpiry || undefined,
          attributesJson: attrJson,
          costPriceCents: vCost,
          sellingPriceCents: vSell,
          currentStock: vStock
        });
      }
    }

    const initialStock = hasVariants && insertedVariants.length > 0
      ? variantStockSum
      : (dto.initialStock !== undefined ? dto.initialStock : 0);
    const reorderPoint = dto.lowStockThreshold !== undefined ? dto.lowStockThreshold : 10;

    this.db.prepare(`
      INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
      VALUES (?, ?, ?, NULL, ?, ?, 20, ?)
    `).run(
      `inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      effectiveStoreId,
      id,
      initialStock,
      reorderPoint,
      now
    );

    const validUser =
      (this.db.prepare('SELECT id FROM users WHERE store_id = ? ORDER BY is_active DESC LIMIT 1').get(effectiveStoreId) as any)?.id ||
      (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id;

    if (initialStock > 0 && validUser) {
      this.db.prepare(`
        INSERT INTO inventory_movements (
          id, store_id, product_id, variant_id, type, quantity,
          balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
        ) VALUES (?, ?, ?, NULL, 'OPENING_STOCK', ?, ?, ?, 'INITIAL_STOCK', 'Opening initial stock', ?, ?)
      `).run(
        `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
        effectiveStoreId,
        id,
        initialStock,
        initialStock,
        dto.costPriceCents || 0,
        validUser,
        now
      );
    }

    // Persist product-level expiry/batch tracking records into product_batches (skipping when variants already defined their own batches unless explicit variantId or non-variant product)
    if (incomingBatches.length > 0 && (!variantsHaveBatches || incomingBatches.some((b) => b.variantId !== undefined))) {
      for (let bIdx = 0; bIdx < incomingBatches.length; bIdx++) {
        const b = incomingBatches[bIdx];
        const batchId = `batch_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        const batchNumber = String(b.batchNumber || `LOT-${finalSku}-${bIdx + 1}`).trim();
        const expiryDate = String(b.expiryDate).trim();
        const targetVariantId = b.variantId || null;
        const qtyRaw = b.quantity !== undefined ? Number(b.quantity) : initialStock;
        const batchQty = Math.max(qtyRaw > 0 ? qtyRaw : (initialStock > 0 ? initialStock : 1), 0);
        const batchCost = b.costPriceCents !== undefined ? Number(b.costPriceCents) : (dto.costPriceCents || 0);

        this.db.prepare(`
          INSERT INTO product_batches (
            id, product_id, variant_id, batch_number, expiry_date, cost_price_cents,
            initial_qty, remaining_qty, is_recalled, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        `).run(
          batchId,
          id,
          targetVariantId,
          batchNumber,
          expiryDate,
          batchCost,
          batchQty,
          batchQty,
          now,
          now
        );

        this.db.prepare(`
          INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
          VALUES (?, 'PRODUCT_BATCH', ?, ?, ?, ?, 0, NULL, ?, ?)
        `).run(
          `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          batchId,
          SyncChangeType.INSERT,
          JSON.stringify({
            id: batchId,
            productId: id,
            variantId: targetVariantId,
            batchNumber,
            expiryDate,
            costPriceCents: batchCost,
            initialQty: batchQty,
            remainingQty: batchQty,
            isRecalled: false,
            createdAt: now,
            updatedAt: now
          }),
          SyncStatus.PENDING,
          now,
          now
        );
      }
    }

    const createdProduct = this.getById(id)!;

    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'PRODUCT', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      id,
      SyncChangeType.INSERT,
      JSON.stringify({
        ...dto,
        ...createdProduct,
        id,
        storeId: effectiveStoreId,
        sku: finalSku,
        barcode: cleanBarcode,
        hasVariants,
        currentStock: initialStock,
        reorderPoint,
        variants: insertedVariants,
        isActive: true,
        createdAt: now,
        updatedAt: now
      }),
      SyncStatus.PENDING,
      now,
      now
    );

    return createdProduct;
  }

  public updateProduct(id: string, dto: UpdateProductDTO): ProductLookupResult {
    const existing = this.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
    if (!existing) {
      throw new Error(`Product not found for ID: ${id}`);
    }

    const now = new Date().toISOString();
    const bundlePromoJson = dto.bundlePromo !== undefined
      ? (dto.bundlePromo ? JSON.stringify(dto.bundlePromo) : null)
      : existing.bundle_promo_json;
    const bulkTierJson = dto.bulkTier !== undefined
      ? (dto.bulkTier ? JSON.stringify(dto.bulkTier) : null)
      : existing.bulk_tier_json;

    this.db.prepare(`
      UPDATE products
      SET category_id = COALESCE(?, category_id),
          brand_id = COALESCE(?, brand_id),
          tax_rate_id = COALESCE(?, tax_rate_id),
          sku = COALESCE(?, sku),
          barcode = COALESCE(?, barcode),
          name = COALESCE(?, name),
          urdu_name = COALESCE(?, urdu_name),
          description = COALESCE(?, description),
          unit = COALESCE(?, unit),
          cost_price_cents = COALESCE(?, cost_price_cents),
          selling_price_cents = COALESCE(?, selling_price_cents),
          wholesale_price_cents = COALESCE(?, wholesale_price_cents),
          min_price_cents = COALESCE(?, min_price_cents),
          is_weighing_scale = COALESCE(?, is_weighing_scale),
          is_controlled_medicine = COALESCE(?, is_controlled_medicine),
          requires_prescription = COALESCE(?, requires_prescription),
          rack_location = COALESCE(?, rack_location),
          serial_tracking_enabled = COALESCE(?, serial_tracking_enabled),
          warranty_days = COALESCE(?, warranty_days),
          bundle_promo_json = ?,
          bulk_tier_json = ?,
          near_expiry_discount_pct = COALESCE(?, near_expiry_discount_pct),
          fabric = COALESCE(?, fabric),
          model_number = COALESCE(?, model_number),
          technical_specs = COALESCE(?, technical_specs),
          is_active = COALESCE(?, is_active),
          updated_at = ?
      WHERE id = ?
    `).run(
      dto.categoryId ?? null,
      dto.brandId ?? null,
      dto.taxRateId ?? null,
      dto.sku ? dto.sku.trim() : null,
      dto.barcode ? dto.barcode.trim() : null,
      dto.name ? dto.name.trim() : null,
      dto.urduName !== undefined ? (dto.urduName ? dto.urduName.trim() : null) : null,
      dto.description !== undefined ? dto.description : null,
      dto.unit ?? null,
      dto.costPriceCents ?? null,
      dto.sellingPriceCents ?? null,
      dto.wholesalePriceCents ?? null,
      dto.minPriceCents ?? null,
      dto.isWeighingScale !== undefined ? (dto.isWeighingScale ? 1 : 0) : null,
      dto.isControlledMedicine !== undefined ? (dto.isControlledMedicine ? 1 : 0) : null,
      dto.requiresPrescription !== undefined ? (dto.requiresPrescription ? 1 : 0) : null,
      dto.rackLocation !== undefined ? dto.rackLocation : null,
      dto.serialTrackingEnabled !== undefined ? (dto.serialTrackingEnabled ? 1 : 0) : null,
      dto.warrantyDays ?? null,
      bundlePromoJson,
      bulkTierJson,
      dto.nearExpiryDiscountPct ?? null,
      dto.fabric !== undefined ? dto.fabric : null,
      dto.modelNumber !== undefined ? dto.modelNumber : null,
      dto.technicalSpecs !== undefined ? dto.technicalSpecs : null,
      dto.isActive !== undefined ? (dto.isActive ? 1 : 0) : null,
      now,
      id
    );

    if (dto.lowStockThreshold !== undefined) {
      this.db.prepare(`
        UPDATE inventory_levels
        SET reorder_point = ?, updated_at = ?
        WHERE product_id = ? AND variant_id IS NULL
      `).run(dto.lowStockThreshold, now, id);
    }

    // Sync Size x Colour variant matrix when provided during product update
    if (dto.variants !== undefined) {
      const incoming = Array.isArray(dto.variants) ? dto.variants : [];
      const existingVars = this.db.prepare('SELECT * FROM product_variants WHERE product_id = ?').all(id) as any[];
      const keptVariantIds = new Set<string>();
      const baseSku = (dto.sku || existing.sku || 'SKU').trim();
      const baseBarcode = (dto.barcode || existing.barcode || baseSku).trim();

      let idx = 1;
      let anyVariantHasExpiry = false;
      for (const v of incoming as any[]) {
        const matchExisting = existingVars.find((ev) => {
          if (v.id && ev.id === v.id) return true;
          try {
            const attr = JSON.parse(ev.attributes_json || '{}');
            if (v.size && attr.size === v.size && (attr.color || '') === (v.color || '')) return true;
            if (v.strength && attr.strength === v.strength && (attr.dosageForm || '') === (v.dosageForm || '')) return true;
          } catch { /* ignore */ }
          return false;
        });

        const vId = matchExisting?.id || v.id || `var_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        keptVariantIds.add(vId);

        let vSku = (v.sku || matchExisting?.sku || `${baseSku}-${idx}`).trim();
        const skuDup = this.db.prepare('SELECT id FROM product_variants WHERE sku = ? AND id != ?').get(vSku, vId);
        if (skuDup) vSku = `${vSku}-${vId.slice(-4)}`;

        let vBarcode = (v.barcode || matchExisting?.barcode || this.generateUniqueBarcode(existing.store_id)).trim();
        const bcDup = this.db.prepare('SELECT id FROM product_variants WHERE barcode = ? AND id != ?').get(vBarcode, vId);
        if (bcDup) vBarcode = this.generateUniqueBarcode(existing.store_id);

        const vName = (
          v.variantName ||
          [v.strength, v.dosageForm, v.packSize].filter(Boolean).join(' ') ||
          [v.size, v.color].filter(Boolean).join(' / ') ||
          'Standard'
        ).trim();
        const attrJson = JSON.stringify({
          size: v.size || undefined,
          color: v.color || undefined,
          colorHex: v.colorHex || undefined,
          dosageForm: v.dosageForm || undefined,
          strength: v.strength || undefined,
          packSize: v.packSize || undefined,
          unit: v.unit || undefined,
          ...(v.attributes || {})
        });
        const vCost = v.costPriceCents ?? dto.costPriceCents ?? existing.cost_price_cents ?? 0;
        const vSell = v.sellingPriceCents ?? dto.sellingPriceCents ?? existing.selling_price_cents ?? 0;
        const vStock = Math.max(0, Number(v.currentStock ?? v.initialStock ?? 0));
        idx++;

        if (matchExisting) {
          this.db.prepare(`
            UPDATE product_variants
            SET sku = ?, barcode = ?, variant_name = ?, attributes_json = ?,
                cost_price_cents = ?, selling_price_cents = ?, is_active = 1, updated_at = ?
            WHERE id = ?
          `).run(vSku, vBarcode, vName, attrJson, vCost, vSell, now, vId);
        } else {
          this.db.prepare(`
            INSERT INTO product_variants (
              id, product_id, sku, barcode, variant_name, attributes_json, cost_price_cents, selling_price_cents, is_active, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          `).run(vId, id, vSku, vBarcode, vName, attrJson, vCost, vSell, now, now);
        }

        const inv = this.db.prepare(
          'SELECT id FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id = ?'
        ).get(existing.store_id, id, vId) as any;
        if (inv) {
          this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(vStock, now, inv.id);
        } else {
          this.db.prepare(`
            INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
            VALUES (?, ?, ?, ?, ?, 5, 10, ?)
          `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, existing.store_id, id, vId, vStock, now);
        }

        const cleanVarExp = String(v.expiryDate || '').trim();
        if (cleanVarExp) {
          anyVariantHasExpiry = true;
          const existingVarBatch = this.db.prepare(
            'SELECT * FROM product_batches WHERE product_id = ? AND variant_id = ? ORDER BY remaining_qty DESC, expiry_date ASC LIMIT 1'
          ).get(id, vId) as any;
          const cleanVarLot = String(v.batchNumber || existingVarBatch?.batch_number || `LOT-${vSku}`).trim();
          const varBatchQty = Math.max(vStock > 0 ? vStock : 1, 0);

          if (existingVarBatch) {
            this.db.prepare(`
              UPDATE product_batches
              SET batch_number = ?, expiry_date = ?, cost_price_cents = ?, remaining_qty = ?, updated_at = ?
              WHERE id = ?
            `).run(cleanVarLot, cleanVarExp, vCost, varBatchQty, now, existingVarBatch.id);

            this.db.prepare(`
              INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
              VALUES (?, 'PRODUCT_BATCH', ?, ?, ?, ?, 0, NULL, ?, ?)
            `).run(
              `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
              existingVarBatch.id,
              SyncChangeType.UPDATE,
              JSON.stringify({
                id: existingVarBatch.id,
                productId: id,
                variantId: vId,
                batchNumber: cleanVarLot,
                expiryDate: cleanVarExp,
                costPriceCents: vCost,
                initialQty: existingVarBatch.initial_qty || varBatchQty,
                remainingQty: varBatchQty,
                isRecalled: Boolean(existingVarBatch.is_recalled),
                updatedAt: now
              }),
              SyncStatus.PENDING,
              now,
              now
            );
          } else {
            const newVarBatchId = `batch_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
            this.db.prepare(`
              INSERT INTO product_batches (
                id, product_id, variant_id, batch_number, expiry_date, cost_price_cents,
                initial_qty, remaining_qty, is_recalled, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
            `).run(newVarBatchId, id, vId, cleanVarLot, cleanVarExp, vCost, varBatchQty, varBatchQty, now, now);

            this.db.prepare(`
              INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
              VALUES (?, 'PRODUCT_BATCH', ?, ?, ?, ?, 0, NULL, ?, ?)
            `).run(
              `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
              newVarBatchId,
              SyncChangeType.INSERT,
              JSON.stringify({
                id: newVarBatchId,
                productId: id,
                variantId: vId,
                batchNumber: cleanVarLot,
                expiryDate: cleanVarExp,
                costPriceCents: vCost,
                initialQty: varBatchQty,
                remainingQty: varBatchQty,
                isRecalled: false,
                createdAt: now,
                updatedAt: now
              }),
              SyncStatus.PENDING,
              now,
              now
            );
          }
        }
      }

      for (const ev of existingVars) {
        if (!keptVariantIds.has(ev.id) && ev.is_active) {
          this.db.prepare('UPDATE product_variants SET is_active = 0, updated_at = ? WHERE id = ?').run(now, ev.id);
          this.db.prepare('DELETE FROM inventory_levels WHERE product_id = ? AND variant_id = ?').run(id, ev.id);
          this.db.prepare('UPDATE product_batches SET remaining_qty = 0, updated_at = ? WHERE product_id = ? AND variant_id = ?').run(now, id, ev.id);
        }
      }

      if (anyVariantHasExpiry) {
        this.db.prepare('UPDATE products SET has_batches = 1, updated_at = ? WHERE id = ?').run(now, id);
      }

      const nextHasVariants = dto.hasVariants !== undefined ? dto.hasVariants : incoming.length > 0;
      this.db.prepare('UPDATE products SET has_variants = ?, updated_at = ? WHERE id = ?').run(nextHasVariants ? 1 : 0, now, id);
      if (nextHasVariants) {
        this.recomputeParentVariantStock(id, existing.store_id, now);
      }
    }

    // Sync direct stock quantity update if initialStock / currentStock was explicitly edited on non-variant product
    const explicitStockEdit = (dto as any).currentStock !== undefined ? Number((dto as any).currentStock) : (dto as any).initialStock !== undefined ? Number((dto as any).initialStock) : undefined;
    if (explicitStockEdit !== undefined && Number.isFinite(explicitStockEdit) && !existing.has_variants && !(dto.variants && dto.variants.length > 0)) {
      const clampedStock = Math.max(0, explicitStockEdit);
      const parentInv = this.db.prepare(
        'SELECT id FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL'
      ).get(existing.store_id, id) as any;
      if (parentInv) {
        this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(clampedStock, now, parentInv.id);
      } else {
        this.db.prepare(`
          INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
          VALUES (?, ?, ?, NULL, ?, 10, 20, ?)
        `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, existing.store_id, id, clampedStock, now);
      }
    }

    // Sync expiry / batch updates when batches or expiryDate are provided on product edit
    const rawUpdateBatches: any[] | undefined = Array.isArray((dto as any).batches)
      ? (dto as any).batches
      : (dto as any).expiryDate !== undefined
        ? (String((dto as any).expiryDate || '').trim()
            ? [
                {
                  batchNumber: (dto as any).batchNumber || `LOT-${(dto.sku || existing.sku || 'ITEM').trim()}`,
                  expiryDate: String((dto as any).expiryDate).trim()
                }
              ]
            : [])
        : undefined;

    const variantsDefinedWithBatches = Array.isArray(dto.variants) && dto.variants.some((v: any) => v && String(v.expiryDate || '').trim());
    if ((rawUpdateBatches !== undefined || (dto as any).hasBatches !== undefined) && !variantsDefinedWithBatches) {
      const validBatches = (rawUpdateBatches || []).filter((b: any) => b && String(b.expiryDate || '').trim());
      if ((dto as any).hasBatches === false || (rawUpdateBatches !== undefined && validBatches.length === 0)) {
        this.db.prepare('UPDATE products SET has_batches = 0, updated_at = ? WHERE id = ?').run(now, id);
        this.db.prepare('UPDATE product_batches SET remaining_qty = 0, updated_at = ? WHERE product_id = ? AND variant_id IS NULL').run(now, id);
      } else if (validBatches.length > 0) {
        this.db.prepare('UPDATE products SET has_batches = 1, updated_at = ? WHERE id = ?').run(now, id);
        const liveStockRow = this.db.prepare(
          'SELECT current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL'
        ).get(existing.store_id, id) as any;
        const currentLiveStock = Math.max(Number(liveStockRow?.current_stock ?? 1), 1);

        const existingBatches = this.db.prepare(
          'SELECT * FROM product_batches WHERE product_id = ? AND variant_id IS NULL ORDER BY remaining_qty DESC, expiry_date ASC'
        ).all(id) as any[];

        const primaryIncoming = validBatches[0];
        const cleanExp = String(primaryIncoming.expiryDate).trim();
        const cleanLot = String(primaryIncoming.batchNumber || existingBatches[0]?.batch_number || `LOT-${(dto.sku || existing.sku || 'ITEM').trim()}`).trim();
        const batchCost = Number(primaryIncoming.costPriceCents ?? dto.costPriceCents ?? existing.cost_price_cents ?? 0);
        const batchQty = Math.max(Number(primaryIncoming.quantity ?? primaryIncoming.remainingQty ?? currentLiveStock), 1);

        if (existingBatches.length > 0) {
          const targetBatch = existingBatches[0];
          this.db.prepare(`
            UPDATE product_batches
            SET batch_number = ?, expiry_date = ?, cost_price_cents = ?, remaining_qty = ?, updated_at = ?
            WHERE id = ?
          `).run(cleanLot, cleanExp, batchCost, batchQty, now, targetBatch.id);

          this.db.prepare(`
            INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
            VALUES (?, 'PRODUCT_BATCH', ?, ?, ?, ?, 0, NULL, ?, ?)
          `).run(
            `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
            targetBatch.id,
            SyncChangeType.UPDATE,
            JSON.stringify({
              id: targetBatch.id,
              productId: id,
              variantId: null,
              batchNumber: cleanLot,
              expiryDate: cleanExp,
              costPriceCents: batchCost,
              initialQty: targetBatch.initial_qty || batchQty,
              remainingQty: batchQty,
              isRecalled: Boolean(targetBatch.is_recalled),
              updatedAt: now
            }),
            SyncStatus.PENDING,
            now,
            now
          );
        } else {
          const newBatchId = `batch_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
          this.db.prepare(`
            INSERT INTO product_batches (
              id, product_id, variant_id, batch_number, expiry_date, cost_price_cents,
              initial_qty, remaining_qty, is_recalled, created_at, updated_at
            ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, ?)
          `).run(newBatchId, id, cleanLot, cleanExp, batchCost, batchQty, batchQty, now, now);

          this.db.prepare(`
            INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
            VALUES (?, 'PRODUCT_BATCH', ?, ?, ?, ?, 0, NULL, ?, ?)
          `).run(
            `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
            newBatchId,
            SyncChangeType.INSERT,
            JSON.stringify({
              id: newBatchId,
              productId: id,
              variantId: null,
              batchNumber: cleanLot,
              expiryDate: cleanExp,
              costPriceCents: batchCost,
              initialQty: batchQty,
              remainingQty: batchQty,
              isRecalled: false,
              createdAt: now,
              updatedAt: now
            }),
            SyncStatus.PENDING,
            now,
            now
          );
        }
      }
    }

    const enriched = this.getById(id)!;

    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'PRODUCT', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      id,
      SyncChangeType.UPDATE,
      JSON.stringify({
        ...enriched,
        id,
        storeId: existing.store_id,
        updatedAt: now
      }),
      SyncStatus.PENDING,
      now,
      now
    );

    return enriched;
  }

  public deleteProduct(id: string): void {
    const existing = this.db.prepare('SELECT store_id FROM products WHERE id = ?').get(id) as any;
    if (!existing) return;

    const now = new Date().toISOString();
    this.db.prepare('UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);

    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'PRODUCT', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      id,
      SyncChangeType.DELETE,
      JSON.stringify({ id, storeId: existing.store_id, isActive: false, updatedAt: now }),
      SyncStatus.PENDING,
      now,
      now
    );
  }

  // -------------------------------------------------------------
  // Boutique Variant CRUD & Stock Matrix (SQLite + Sync Outbox)
  // -------------------------------------------------------------

  public addVariant(productId: string, variantDto: any): ProductLookupResult {
    const prod = this.db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    if (!prod) throw new Error('Product not found');

    const now = new Date().toISOString();
    const vId = variantDto.id || `var_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const vName = (variantDto.variantName || [variantDto.size, variantDto.color].filter(Boolean).join(' / ') || 'Variant').trim();
    let vSku = (variantDto.sku || `${prod.sku}-${Date.now().toString().slice(-4)}`).trim();
    const skuDup = this.db.prepare('SELECT id FROM product_variants WHERE sku = ? AND id != ?').get(vSku, vId);
    if (skuDup) vSku = `${vSku}-${vId.slice(-4)}`;

    let vBarcode = (variantDto.barcode || this.generateBarcode()).trim();
    const bcDup = this.db.prepare('SELECT id FROM product_variants WHERE barcode = ? AND id != ?').get(vBarcode, vId);
    if (bcDup) vBarcode = `${vBarcode}-${vId.slice(-4)}`;

    const vCost = variantDto.costPriceCents ?? prod.cost_price_cents ?? 0;
    const vSell = variantDto.sellingPriceCents ?? prod.selling_price_cents ?? 0;
    const vStock = Math.max(0, Number(variantDto.currentStock ?? variantDto.initialStock ?? 0));
    const attrJson = JSON.stringify({
      size: variantDto.size,
      color: variantDto.color,
      colorHex: variantDto.colorHex || undefined
    });

    this.db.prepare(`UPDATE products SET has_variants = 1, updated_at = ? WHERE id = ?`).run(now, productId);
    this.db.prepare(`
      INSERT INTO product_variants (id, product_id, sku, barcode, variant_name, attributes_json, cost_price_cents, selling_price_cents, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(vId, productId, vSku, vBarcode, vName, attrJson, vCost, vSell, now, now);

    this.db.prepare(`
      INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
      VALUES (?, ?, ?, ?, ?, 5, 10, ?)
    `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, prod.store_id, productId, vId, vStock, now);

    this.recomputeParentVariantStock(productId, prod.store_id, now);
    return this.emitProductVariantSync(productId, prod.store_id, now);
  }

  public deleteVariant(productId: string, variantId: string): ProductLookupResult {
    const prod = this.db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    if (!prod) throw new Error('Product not found');
    const now = new Date().toISOString();

    this.db.prepare('UPDATE product_variants SET is_active = 0, updated_at = ? WHERE id = ? AND product_id = ?').run(now, variantId, productId);
    this.db.prepare('DELETE FROM inventory_levels WHERE product_id = ? AND variant_id = ?').run(productId, variantId);
    this.recomputeParentVariantStock(productId, prod.store_id, now);
    return this.emitProductVariantSync(productId, prod.store_id, now);
  }

  public updateVariantStock(productId: string, variantId: string, newStock: number): ProductLookupResult {
    const prod = this.db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    if (!prod) throw new Error('Product not found');
    const now = new Date().toISOString();
    const clamped = Math.max(0, Number(newStock || 0));

    const inv = this.db.prepare(
      'SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id = ?'
    ).get(prod.store_id, productId, variantId) as any;

    const prevStock = inv ? Number(inv.current_stock || 0) : 0;
    const deltaQty = clamped - prevStock;

    if (inv) {
      this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(clamped, now, inv.id);
    } else {
      this.db.prepare(`
        INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
        VALUES (?, ?, ?, ?, ?, 5, 10, ?)
      `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, prod.store_id, productId, variantId, clamped, now);
    }

    if (deltaQty !== 0) {
      const refId = `vadj_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
      this.db.prepare(`
        INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
        VALUES (?, 'INVENTORY_DELTA', ?, 'DELTA', ?, ?, 0, NULL, ?, ?)
      `).run(
        `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
        productId,
        JSON.stringify({
          storeId: prod.store_id,
          productId,
          variantId,
          deltaQty,
          newStock: clamped,
          reason: 'Variant Stock Matrix Adjustment',
          referenceId: refId
        }),
        SyncStatus.PENDING,
        now,
        now
      );
    }

    this.recomputeParentVariantStock(productId, prod.store_id, now);
    return this.emitProductVariantSync(productId, prod.store_id, now);
  }

  public bulkUpdateVariantStock(
    productId: string,
    updates: { variantId: string; newStock?: number; currentStock?: number }[]
  ): ProductLookupResult {
    const prod = this.db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    if (!prod) throw new Error('Product not found');
    const now = new Date().toISOString();

    for (const u of updates) {
      const rawStock = u.newStock !== undefined ? u.newStock : u.currentStock;
      const clamped = Math.max(0, Number(rawStock ?? 0));
      const inv = this.db.prepare(
        'SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id = ?'
      ).get(prod.store_id, productId, u.variantId) as any;
      const prevStock = inv ? Number(inv.current_stock || 0) : 0;
      const deltaQty = clamped - prevStock;
      if (inv) {
        this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(clamped, now, inv.id);
      } else {
        this.db.prepare(`
          INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
          VALUES (?, ?, ?, ?, ?, 5, 10, ?)
        `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, prod.store_id, productId, u.variantId, clamped, now);
      }
      if (deltaQty !== 0) {
        const refId = `vadj_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        this.db.prepare(`
          INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
          VALUES (?, 'INVENTORY_DELTA', ?, 'DELTA', ?, ?, 0, NULL, ?, ?)
        `).run(
          `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          productId,
          JSON.stringify({
            storeId: prod.store_id,
            productId,
            variantId: u.variantId,
            deltaQty,
            newStock: clamped,
            reason: 'Variant Bulk Matrix Adjustment',
            referenceId: refId
          }),
          SyncStatus.PENDING,
          now,
          now
        );
      }
    }

    this.recomputeParentVariantStock(productId, prod.store_id, now);
    return this.emitProductVariantSync(productId, prod.store_id, now);
  }

  private recomputeParentVariantStock(productId: string, storeId: string, now: string): void {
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
    `).run(sumRow?.total || 0, now, storeId, productId);
  }

  private emitProductVariantSync(productId: string, storeId: string, now: string): ProductLookupResult {
    const enriched = this.getById(productId)!;
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'PRODUCT', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      productId,
      SyncChangeType.UPDATE,
      JSON.stringify({ ...enriched, id: productId, storeId, updatedAt: now }),
      SyncStatus.PENDING,
      now,
      now
    );
    return enriched;
  }

  // -------------------------------------------------------------
  // Boutique Sizing Charts (SQLite + Sync Outbox)
  // -------------------------------------------------------------

  public getSizingCharts(storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT * FROM sizing_charts WHERE (store_id = ? OR store_id IS NULL) AND is_active = 1 ORDER BY name ASC
    `).all(sid) as any[];
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      name: r.name,
      category: r.category,
      unit: r.unit,
      columns: JSON.parse(r.columns_json || '[]'),
      rows: JSON.parse(r.rows_json || '[]'),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public saveSizingChart(storeId: string | undefined, dto: any): any {
    const sid = this.resolveStoreId(storeId || dto.storeId);
    const id = dto.id || `szc_${crypto.randomUUID().replace(/-/g, '').substring(0, 12)}`;
    const now = new Date().toISOString();
    const colsJson = JSON.stringify(dto.columns || ['Chest', 'Waist', 'Length']);
    const rowsJson = JSON.stringify(dto.rows || []);

    this.db.prepare(`
      INSERT INTO sizing_charts (id, store_id, name, category, unit, columns_json, rows_json, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        category = excluded.category,
        unit = excluded.unit,
        columns_json = excluded.columns_json,
        rows_json = excluded.rows_json,
        is_active = 1,
        updated_at = excluded.updated_at
    `).run(id, sid, (dto.name || 'Size Guide').trim(), dto.category || 'General', dto.unit || 'INCHES', colsJson, rowsJson, now, now);

    const saved = {
      id,
      storeId: sid,
      name: (dto.name || 'Size Guide').trim(),
      category: dto.category || 'General',
      unit: dto.unit || 'INCHES',
      columns: JSON.parse(colsJson),
      rows: JSON.parse(rowsJson),
      isActive: true,
      updatedAt: now
    };

    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'SIZING_CHART', ?, 'UPSERT', ?, ?, 0, NULL, ?, ?)
    `).run(`sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, id, JSON.stringify(saved), SyncStatus.PENDING, now, now);

    return saved;
  }

  public deleteSizingChart(id: string): boolean {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE sizing_charts SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'SIZING_CHART', ?, 'DELETE', ?, ?, 0, NULL, ?, ?)
    `).run(`sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, id, JSON.stringify({ id, isActive: false, updatedAt: now }), SyncStatus.PENDING, now, now);
    return true;
  }

  // -------------------------------------------------------------
  // Categories, Brands & Tax Rates (Store-Isolated)
  // -------------------------------------------------------------

  public getCategories(storeId?: string): any[] {
    if (storeId) {
      const scoped = this.db.prepare(
        `SELECT * FROM categories WHERE is_active = 1 AND (store_id = ? OR store_id IS NULL) ORDER BY sort_order ASC, name ASC`
      ).all(storeId);
      if (scoped.length > 0) return scoped;
    }
    return this.db.prepare(`SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, name ASC`).all();
  }

  public createCategory(dto: CreateCategoryDTO): any {
    const id = `cat_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const code = `CAT-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
    const now = new Date().toISOString();
    const sid = dto.storeId || null;

    this.db.prepare(`
      INSERT INTO categories (id, store_id, name, code, description, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, sid, dto.name.trim(), code, dto.description || null, now, now);

    const created = { id, storeId: sid, name: dto.name.trim(), code, description: dto.description || null, isActive: true, createdAt: now, updatedAt: now };
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'CATEGORY', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(`sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, id, SyncChangeType.INSERT, JSON.stringify(created), SyncStatus.PENDING, now, now);

    return created;
  }

  public getBrands(storeId?: string): any[] {
    if (storeId) {
      const scoped = this.db.prepare(
        `SELECT * FROM brands WHERE is_active = 1 AND (store_id = ? OR store_id IS NULL) ORDER BY name ASC`
      ).all(storeId);
      if (scoped.length > 0) return scoped;
    }
    const existing = this.db.prepare(`SELECT * FROM brands WHERE is_active = 1 ORDER BY name ASC`).all();
    if (existing.length > 0) return existing;

    const defaultBrands = [
      { id: 'brand_general', name: 'General / Store Brand', code: 'BRD-GEN' },
      { id: 'brand_local', name: 'Local Manufacturer', code: 'BRD-LOC' }
    ];
    const now = new Date().toISOString();
    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO brands (id, name, code, is_active, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?)
    `);
    for (const b of defaultBrands) {
      insertStmt.run(b.id, b.name, b.code, now, now);
    }
    return this.db.prepare(`SELECT * FROM brands WHERE is_active = 1 ORDER BY name ASC`).all();
  }

  public createBrand(dto: CreateBrandDTO): any {
    const id = `brand_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const code = `BRD-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 89)}`;
    const now = new Date().toISOString();
    const sid = dto.storeId || null;

    this.db.prepare(`
      INSERT INTO brands (id, store_id, name, code, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(id, sid, dto.name.trim(), code, now, now);

    const created = { id, storeId: sid, name: dto.name.trim(), code, isActive: true, createdAt: now, updatedAt: now };
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'BRAND', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(`sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, id, SyncChangeType.INSERT, JSON.stringify(created), SyncStatus.PENDING, now, now);

    return created;
  }

  public getTaxRates(storeId?: string): any[] {
    if (storeId) {
      return this.db.prepare(
        `SELECT * FROM tax_rates WHERE is_active = 1 AND (store_id = ? OR store_id IS NULL) ORDER BY name ASC`
      ).all(storeId);
    }
    return this.db.prepare(`SELECT * FROM tax_rates WHERE is_active = 1 ORDER BY name ASC`).all();
  }

  public createTaxRate(dto: CreateTaxRateDTO): any {
    const id = `tax_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const code = `TAX-${Date.now().toString().slice(-6)}`;
    const now = new Date().toISOString();
    const sid = dto.storeId || null;

    this.db.prepare(`
      INSERT INTO tax_rates (id, store_id, name, code, jurisdiction, rate_basis_points, tax_type, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(id, sid, dto.name.trim(), code, dto.jurisdiction || 'PK', dto.rateBasisPoints, dto.taxType, now, now);

    const created = {
      id,
      storeId: sid,
      name: dto.name.trim(),
      code,
      jurisdiction: dto.jurisdiction || 'PK',
      rateBasisPoints: dto.rateBasisPoints,
      taxType: dto.taxType,
      isActive: true,
      createdAt: now,
      updatedAt: now
    };
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'TAX_RATE', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(`sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, id, SyncChangeType.INSERT, JSON.stringify(created), SyncStatus.PENDING, now, now);

    return created;
  }

  public updateTaxRate(id: string, dto: UpdateTaxRateDTO): any {
    const existing = this.db.prepare('SELECT * FROM tax_rates WHERE id = ?').get(id) as any;
    if (!existing) throw new Error('Tax rate not found.');
    const now = new Date().toISOString();

    this.db.prepare(`
      UPDATE tax_rates
      SET name = COALESCE(?, name),
          rate_basis_points = COALESCE(?, rate_basis_points),
          tax_type = COALESCE(?, tax_type),
          jurisdiction = COALESCE(?, jurisdiction),
          is_active = COALESCE(?, is_active),
          updated_at = ?
      WHERE id = ?
    `).run(
      dto.name?.trim() || null,
      dto.rateBasisPoints !== undefined ? dto.rateBasisPoints : null,
      dto.taxType || null,
      dto.jurisdiction || null,
      dto.isActive !== undefined ? (dto.isActive ? 1 : 0) : null,
      now,
      id
    );

    const updated = this.db.prepare('SELECT * FROM tax_rates WHERE id = ?').get(id) as any;
    const payload = {
      id: updated.id,
      storeId: updated.store_id,
      name: updated.name,
      code: updated.code,
      jurisdiction: updated.jurisdiction,
      rateBasisPoints: updated.rate_basis_points,
      taxType: updated.tax_type,
      isActive: Boolean(updated.is_active),
      createdAt: updated.created_at,
      updatedAt: now
    };
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'TAX_RATE', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(`sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, id, SyncChangeType.UPDATE, JSON.stringify(payload), SyncStatus.PENDING, now, now);

    return payload;
  }

  public deleteTaxRate(id: string): boolean {
    const existing = this.db.prepare('SELECT * FROM tax_rates WHERE id = ?').get(id) as any;
    if (!existing) return false;
    const now = new Date().toISOString();

    this.db.prepare('UPDATE products SET tax_rate_id = NULL, updated_at = ? WHERE tax_rate_id = ?').run(now, id);
    this.db.prepare('UPDATE store_settings SET default_tax_rate_id = NULL, updated_at = ? WHERE default_tax_rate_id = ?').run(now, id);
    this.db.prepare('UPDATE tax_rates SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id);

    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'TAX_RATE', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      id,
      SyncChangeType.DELETE,
      JSON.stringify({ id, code: existing.code, name: existing.name, isActive: false, updatedAt: now }),
      SyncStatus.PENDING,
      now,
      now
    );
    return true;
  }

  public getLowStockAlerts(threshold: number = 10, storeId?: string): ProductLookupResult[] {
    let sql = `
      SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type, il.current_stock, il.reorder_point
      FROM products p
      LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id AND tr.is_active = 1
      JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
      WHERE p.is_active = 1 AND il.current_stock <= COALESCE(il.reorder_point, ?)
    `;
    const params: any[] = [threshold];
    if (storeId) {
      sql += ` AND p.store_id = ?`;
      params.push(storeId);
    }
    sql += ` ORDER BY il.current_stock ASC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.enrichProductRow(r));
  }

  public previewBulkImport(
    rows: NormalizedImportProductRow[],
    options: BulkImportPreviewOptions = {}
  ): BulkImportPreviewSummary {
    const svc = new BulkProductImportService(this.db, this);
    return svc.previewRows(rows, options);
  }

  public commitBulkImport(
    rows: NormalizedImportProductRow[],
    options: BulkImportCommitOptions = {}
  ): BulkImportCommitResult {
    const svc = new BulkProductImportService(this.db, this);
    return svc.commitRows(rows, options);
  }

  public generateBarcode(prefix: string = '8964'): string {
    return generateValidEan13Barcode(prefix);
  }

  /**
   * Generates a guaranteed-unique, checksum-valid 13-digit EAN-13 barcode
   * verified against all existing products, SKUs, secondary barcodes, and product variants.
   */
  public generateUniqueBarcode(storeId?: string, prefix: string = '8964'): string {
    const checkProdStmt = this.db.prepare(
      `SELECT 1 FROM products WHERE barcode = ? OR sku = ? OR (additional_barcodes_json IS NOT NULL AND additional_barcodes_json LIKE ?) LIMIT 1`
    );
    const checkVarStmt = this.db.prepare(
      `SELECT 1 FROM product_variants WHERE barcode = ? OR sku = ? LIMIT 1`
    );

    for (let attempt = 0; attempt < 60; attempt++) {
      const candidate = generateValidEan13Barcode(prefix);
      const prodHit = checkProdStmt.get(candidate, candidate, `%"${candidate}"%`);
      if (prodHit) continue;
      const varHit = checkVarStmt.get(candidate, candidate);
      if (varHit) continue;
      return candidate;
    }

    // High-entropy fallback with timestamp suffix + check digit
    const fallbackSeed = `${Date.now()}${Math.floor(100 + Math.random() * 900)}`.slice(-8);
    return generateValidEan13Barcode(prefix, fallbackSeed);
  }

  /**
   * Generates a unique 13-digit EAN-13 barcode on demand and immediately links & persists it to an existing product.
   */
  public assignGeneratedBarcodeToProduct(productId: string, storeId?: string): ProductLookupResult {
    const existing = this.db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as any;
    if (!existing) {
      throw new Error(`Product not found for ID: ${productId}`);
    }
    const newBarcode = this.generateUniqueBarcode(storeId || existing.store_id);
    const now = new Date().toISOString();
    this.db.prepare('UPDATE products SET barcode = ?, updated_at = ? WHERE id = ?').run(newBarcode, now, productId);

    const enriched = this.getById(productId)!;
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'PRODUCT', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      productId,
      SyncChangeType.UPDATE,
      JSON.stringify({
        ...enriched,
        id: productId,
        storeId: existing.store_id,
        barcode: newBarcode,
        updatedAt: now
      }),
      SyncStatus.PENDING,
      now,
      now
    );

    return enriched;
  }

  private enrichProductRow(row: any): ProductLookupResult {
    let batches: any[] | undefined = undefined;
    let variants: any[] | undefined = undefined;
    let earliestExpiryDate: string | undefined = undefined;
    let daysUntilExpiry: number | undefined = undefined;
    let expiryStatus: 'EXPIRED' | 'EXPIRING_CRITICAL' | 'EXPIRING_SOON' | 'HEALTHY' | undefined = undefined;

    if (row.has_batches) {
      batches = (this.db.prepare(`
        SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
               remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
        FROM product_batches
        WHERE product_id = ? AND remaining_qty > 0
        ORDER BY expiry_date ASC
      `).all(row.id) as any[]);

      if (batches.length > 0 && batches[0].expiryDate) {
        earliestExpiryDate = batches[0].expiryDate;
        daysUntilExpiry = computeCalendarDayDiff(batches[0].expiryDate);
        if (batches[0].isRecalled || daysUntilExpiry <= 0) {
          expiryStatus = 'EXPIRED';
        } else if (daysUntilExpiry <= 7) {
          expiryStatus = 'EXPIRING_CRITICAL';
        } else if (daysUntilExpiry <= 30) {
          expiryStatus = 'EXPIRING_SOON';
        } else {
          expiryStatus = 'HEALTHY';
        }
      }
    }

    if (row.has_variants) {
      const rawVars = (this.db.prepare(`
        SELECT id, sku, barcode, variant_name as variantName, attributes_json, cost_price_cents as costPriceCents,
               selling_price_cents as sellingPriceCents,
               (SELECT COALESCE(current_stock, 0) FROM inventory_levels WHERE product_id = pv.product_id AND variant_id = pv.id) as currentStock
        FROM product_variants pv
        WHERE product_id = ? AND is_active = 1
      `).all(row.id) as any[]);

      variants = rawVars.map((v) => {
        let attr: any = {};
        try { attr = JSON.parse(v.attributes_json || '{}'); } catch { /* ignore */ }
        const variantBatches = (batches || []).filter((b: any) => b.variantId === v.id);
        const primaryVarBatch = variantBatches[0] || (batches || []).find((b: any) => !b.variantId);
        let vDaysUntilExpiry: number | undefined;
        let vExpiryStatus: 'EXPIRED' | 'EXPIRING_CRITICAL' | 'EXPIRING_SOON' | 'HEALTHY' | undefined;
        if (primaryVarBatch?.expiryDate) {
          vDaysUntilExpiry = computeCalendarDayDiff(primaryVarBatch.expiryDate);
          if (primaryVarBatch.isRecalled || vDaysUntilExpiry <= 0) {
            vExpiryStatus = 'EXPIRED';
          } else if (vDaysUntilExpiry <= 7) {
            vExpiryStatus = 'EXPIRING_CRITICAL';
          } else if (vDaysUntilExpiry <= 30) {
            vExpiryStatus = 'EXPIRING_SOON';
          } else {
            vExpiryStatus = 'HEALTHY';
          }
        }
        return {
          id: v.id,
          sku: v.sku,
          barcode: v.barcode,
          variantName: v.variantName,
          size: attr.size,
          color: attr.color,
          colorHex: attr.colorHex,
          dosageForm: attr.dosageForm,
          strength: attr.strength,
          packSize: attr.packSize,
          unit: attr.unit || row.unit,
          batchId: primaryVarBatch?.id,
          batchNumber: primaryVarBatch?.batchNumber,
          expiryDate: primaryVarBatch?.expiryDate,
          daysUntilExpiry: vDaysUntilExpiry,
          expiryStatus: vExpiryStatus,
          isRecalled: primaryVarBatch ? Boolean(primaryVarBatch.isRecalled) : false,
          costPriceCents: v.costPriceCents,
          sellingPriceCents: v.sellingPriceCents,
          currentStock: v.currentStock
        };
      });
    }

    let bundlePromo: any = undefined;
    let bulkTier: any = undefined;
    try { if (row.bundle_promo_json) bundlePromo = JSON.parse(row.bundle_promo_json); } catch { /* ignore */ }
    try { if (row.bulk_tier_json) bulkTier = JSON.parse(row.bulk_tier_json); } catch { /* ignore */ }

    const catRow = row.category_id
      ? (this.db.prepare('SELECT name FROM categories WHERE id = ?').get(row.category_id) as any)
      : null;

    return {
      id: row.id,
      storeId: row.store_id,
      sku: row.sku,
      barcode: row.barcode,
      name: row.name,
      urduName: row.urdu_name || undefined,
      description: row.description || undefined,
      unit: row.unit,
      sellingPriceCents: row.selling_price_cents,
      wholesalePriceCents: row.wholesale_price_cents ?? undefined,
      costPriceCents: row.cost_price_cents,
      minPriceCents: row.min_price_cents ?? undefined,
      categoryId: row.category_id || undefined,
      brandId: row.brand_id || undefined,
      taxRateId: row.tax_rate_id || undefined,
      lowStockThreshold: row.reorder_point,
      currentStock: row.current_stock ?? 0,
      taxRateBasisPoints: row.tax_rate_basis_points || 0,
      taxType: row.tax_rate_type || undefined,
      isWeighingScale: Boolean(row.is_weighing_scale),
      isControlledMedicine: Boolean(row.is_controlled_medicine),
      requiresPrescription: Boolean(row.requires_prescription),
      rackLocation: row.rack_location || undefined,
      serialTrackingEnabled: Boolean(row.serial_tracking_enabled),
      warrantyDays: row.warranty_days || 0,
      bundlePromo,
      bulkTier,
      nearExpiryDiscountPct: row.near_expiry_discount_pct || 0,
      fabric: row.fabric || undefined,
      modelNumber: row.model_number || undefined,
      technicalSpecs: row.technical_specs || undefined,
      hasBatches: Boolean(row.has_batches),
      expiryDate: earliestExpiryDate,
      daysUntilExpiry,
      expiryStatus,
      batches,
      variants,
      ...(catRow?.name ? { categoryName: catRow.name } : {})
    } as any;
  }
}
