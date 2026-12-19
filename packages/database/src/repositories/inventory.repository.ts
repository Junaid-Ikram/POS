import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  type StockAdjustmentDTO,
  type RestockPurchaseDTO,
  SyncChangeType,
  SyncStatus
} from '../../../shared-types/src/index.ts';

function computeLocalCalendarDayDiff(expiryDateStr: string, referenceNow: Date = new Date()): number {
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

export interface ProductExpiryAlertItem {
  batchId: string;
  productId: string;
  variantId?: string | null;
  variantName?: string | null;
  productName: string;
  productSku: string;
  barcode: string;
  unit: string;
  batchNumber: string;
  expiryDate: string;
  daysUntilExpiry: number;
  remainingQty: number;
  currentStock: number;
  isRecalled: boolean;
  status: 'EXPIRED' | 'EXPIRING_CRITICAL' | 'EXPIRING_SOON';
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
  message: string;
}

export interface ProductExpiryNotificationsPayload {
  summary: {
    totalAlerts: number;
    expiredCount: number;
    critical7DaysCount: number;
    expiringSoonCount: number;
    warningWindowDays: number;
    checkedAt: string;
  };
  alerts: ProductExpiryAlertItem[];
}

export class InventoryRepository {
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

  private recomputeParentVariantStockIfApplicable(storeId: string, productId: string, now: string): void {
    const prod = this.db.prepare('SELECT has_variants FROM products WHERE id = ?').get(productId) as any;
    const activeVarCount = (this.db.prepare('SELECT COUNT(*) as cnt FROM product_variants WHERE product_id = ? AND is_active = 1').get(productId) as any)?.cnt || 0;
    if (!prod?.has_variants && activeVarCount === 0) return;

    const sumRow = this.db.prepare(`
      SELECT COALESCE(SUM(il.current_stock), 0) as total
      FROM inventory_levels il
      JOIN product_variants pv ON il.variant_id = pv.id
      WHERE il.store_id = ? AND il.product_id = ? AND pv.is_active = 1
    `).get(storeId, productId) as any;

    const total = Number(sumRow?.total || 0);
    const parentRow = this.db.prepare(`
      SELECT id FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS NULL
    `).get(storeId, productId) as any;

    if (parentRow) {
      this.db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(total, now, parentRow.id);
    } else {
      this.db.prepare(`
        INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
        VALUES (?, ?, ?, NULL, ?, 10, 20, ?)
      `).run(`inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`, storeId, productId, total, now);
    }
  }

  /**
   * Adjust stock for a product or variant (Damage, Expiry, Physical Audit Count, Theft)
   */
  public adjustStock(dto: StockAdjustmentDTO): { newStock: number; newBalance: number; movementId: string } {
    const now = new Date().toISOString();
    const effectiveStoreId = this.resolveStoreId(dto.storeId);

    // Enforce Size x Colour specificity whenever a product manages variants
    const activeVarCount = (this.db.prepare(
      'SELECT COUNT(*) as cnt FROM product_variants WHERE product_id = ? AND is_active = 1'
    ).get(dto.productId) as any)?.cnt || 0;
    if (activeVarCount > 0 && !dto.variantId) {
      throw new Error('Please select a specific Size and Colour combination before adjusting stock for this apparel item.');
    }

    // 1. Fetch current stock level
    let invRow = this.db.prepare(`
      SELECT * FROM inventory_levels
      WHERE store_id = ? AND product_id = ? AND variant_id IS ?
    `).get(effectiveStoreId, dto.productId, dto.variantId || null) as any;

    if (!invRow) {
      const newInvId = `inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
      this.db.prepare(`
        INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
        VALUES (?, ?, ?, ?, 0, 10, 20, ?)
      `).run(newInvId, effectiveStoreId, dto.productId, dto.variantId || null, now);

      invRow = { id: newInvId, current_stock: 0 };
    }

    const currentStock = invRow.current_stock || 0;
    const newStock = Math.max(0, currentStock + dto.quantityDelta);

    // 2. Update stock level
    this.db.prepare(`
      UPDATE inventory_levels
      SET current_stock = ?, updated_at = ?
      WHERE id = ?
    `).run(newStock, now, invRow.id);

    if (dto.variantId) {
      this.recomputeParentVariantStockIfApplicable(effectiveStoreId, dto.productId, now);
    }

    // 3. If batch specified, adjust batch remaining quantity
    if (dto.batchId) {
      this.db.prepare(`
        UPDATE product_batches
        SET remaining_qty = MAX(0, remaining_qty + ?), updated_at = ?
        WHERE id = ?
      `).run(dto.quantityDelta, now, dto.batchId);
    }

    // 4. Log Movement Ledger
    const movementId = `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const movementType = dto.quantityDelta >= 0 ? 'ADJUSTMENT' : dto.reason.toUpperCase().includes('EXPIRE') ? 'EXPIRY' : dto.reason.toUpperCase().includes('DAMAGE') ? 'DAMAGE' : 'ADJUSTMENT';

    // Get unit cost & resolve valid user FK
    const prod = this.db.prepare('SELECT cost_price_cents FROM products WHERE id = ?').get(dto.productId) as any;
    const unitCostCents = prod ? prod.cost_price_cents : 0;
    const resolvedUser = (dto.userId && this.db.prepare('SELECT id FROM users WHERE id = ?').get(dto.userId))
      ? dto.userId
      : (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id;

    if (resolvedUser) {
      this.db.prepare(`
        INSERT INTO inventory_movements (
          id, store_id, product_id, variant_id, batch_id, type, quantity,
          balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'STOCK_ADJUSTMENT', ?, ?, ?)
      `).run(
        movementId,
        effectiveStoreId,
        dto.productId,
        dto.variantId || null,
        dto.batchId || null,
        movementType,
        dto.quantityDelta,
        newStock,
        unitCostCents,
        dto.reason,
        resolvedUser,
        now
      );
    }

    // 5. Outbox record (canonical INVENTORY_DELTA)
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'INVENTORY_DELTA', ?, 'DELTA', ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      dto.productId,
      JSON.stringify({
        storeId: effectiveStoreId,
        productId: dto.productId,
        variantId: dto.variantId || null,
        batchId: dto.batchId || null,
        deltaQty: dto.quantityDelta,
        newStock,
        reason: dto.reason,
        referenceId: movementId,
        userId: resolvedUser
      }),
      SyncStatus.PENDING,
      now,
      now
    );

    return { newStock, newBalance: newStock, movementId };
  }

  /**
   * Restock / Goods Received Note (GRN)
   */
  public restockPurchase(dto: RestockPurchaseDTO): { itemsProcessed: number } {
    const now = new Date().toISOString();
    const effectiveStoreId = this.resolveStoreId(dto.storeId);

    for (const item of dto.items) {
      const skipStockAddition = Boolean((dto as any).batchOnly || (item as any).batchOnly);

      const activeVarCount = (this.db.prepare(
        'SELECT COUNT(*) as cnt FROM product_variants WHERE product_id = ? AND is_active = 1'
      ).get(item.productId) as any)?.cnt || 0;
      if (activeVarCount > 0 && !item.variantId) {
        throw new Error('Please select a specific Size and Colour combination when receiving stock (GRN) for an apparel matrix product.');
      }

      // 1. Update Inventory Level
      let invRow = this.db.prepare(`
        SELECT * FROM inventory_levels
        WHERE store_id = ? AND product_id = ? AND variant_id IS ?
      `).get(effectiveStoreId, item.productId, item.variantId || null) as any;

      if (!invRow) {
        const newInvId = `inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        this.db.prepare(`
          INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
          VALUES (?, ?, ?, ?, ?, 10, 20, ?)
        `).run(newInvId, effectiveStoreId, item.productId, item.variantId || null, skipStockAddition ? 0 : item.quantity, now);
        invRow = { id: newInvId, current_stock: 0 };
      } else if (!skipStockAddition) {
        const newStock = invRow.current_stock + item.quantity;
        this.db.prepare(`
          UPDATE inventory_levels
          SET current_stock = ?, updated_at = ?
          WHERE id = ?
        `).run(newStock, now, invRow.id);
      }

      if (item.variantId && !skipStockAddition) {
        this.recomputeParentVariantStockIfApplicable(effectiveStoreId, item.productId, now);
      }

      // Update product cost price if changed
      this.db.prepare(`
        UPDATE products
        SET cost_price_cents = ?, updated_at = ?
        WHERE id = ?
      `).run(item.unitCostCents, now, item.productId);

      // 2. Create batch if pharmacy product
      let batchId: string | null = null;
      if (item.batchNumber && item.expiryDate) {
        this.db.prepare('UPDATE products SET has_batches = 1, updated_at = ? WHERE id = ?').run(now, item.productId);
        batchId = `batch_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        this.db.prepare(`
          INSERT INTO product_batches (
            id, product_id, variant_id, batch_number, expiry_date, cost_price_cents,
            initial_qty, remaining_qty, is_recalled, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        `).run(
          batchId,
          item.productId,
          item.variantId || null,
          item.batchNumber.trim(),
          item.expiryDate,
          item.unitCostCents,
          item.quantity,
          item.quantity,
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
            productId: item.productId,
            variantId: item.variantId || null,
            batchNumber: item.batchNumber.trim(),
            expiryDate: item.expiryDate,
            costPriceCents: item.unitCostCents,
            initialQty: item.quantity,
            remainingQty: item.quantity,
            isRecalled: false,
            createdAt: now,
            updatedAt: now
          }),
          SyncStatus.PENDING,
          now,
          now
        );
      }

      // 3. Log movement
      const movId = `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
      const currentBalance = (invRow.current_stock || 0) + item.quantity;
      const resolvedUser = (dto.userId && this.db.prepare('SELECT id FROM users WHERE id = ?').get(dto.userId))
        ? dto.userId
        : (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id;

      if (resolvedUser && !skipStockAddition) {
        this.db.prepare(`
          INSERT INTO inventory_movements (
            id, store_id, product_id, variant_id, batch_id, type, quantity,
            balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
          ) VALUES (?, ?, ?, ?, ?, 'PURCHASE', ?, ?, ?, ?, ?, ?, ?)
        `).run(
          movId,
          effectiveStoreId,
          item.productId,
          item.variantId || null,
          batchId,
          item.quantity,
          currentBalance,
          item.unitCostCents,
          dto.invoiceNumber || 'GRN',
          dto.notes || 'Goods Received Restock',
          resolvedUser,
          now
        );
      }

      if (!skipStockAddition) {
        this.db.prepare(`
          INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
          VALUES (?, 'INVENTORY_DELTA', ?, 'DELTA', ?, ?, 0, NULL, ?, ?)
        `).run(
          `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          item.productId,
          JSON.stringify({
            storeId: effectiveStoreId,
            productId: item.productId,
            variantId: item.variantId || null,
            deltaQty: item.quantity,
            unitCostCents: item.unitCostCents,
            reason: dto.notes || 'Goods Received Restock',
            referenceId: dto.invoiceNumber || movId,
            userId: resolvedUser
          }),
          SyncStatus.PENDING,
          now,
          now
        );
      }
    }

    return { itemsProcessed: dto.items.length };
  }

  /**
   * Inter-Branch Stock Transfer (Multi-Branch Enterprise Feature)
   */
  public transferStockBetweenStores(dto: {
    fromStoreId: string;
    toStoreId: string;
    productId: string;
    variantId?: string;
    quantity: number;
    userId?: string;
    notes?: string;
  }): { sourceBalance: number; targetBalance: number } {
    if (!dto.fromStoreId || !dto.toStoreId || dto.fromStoreId === dto.toStoreId) {
      throw new Error('Source and destination branches must be distinct valid outlets.');
    }
    if (dto.quantity <= 0) {
      throw new Error('Transfer quantity must be greater than zero.');
    }
    const outRes = this.adjustStock({
      storeId: dto.fromStoreId,
      productId: dto.productId,
      variantId: dto.variantId,
      quantityDelta: -dto.quantity,
      reason: dto.notes || `Inter-branch TRANSFER_OUT to ${dto.toStoreId}`,
      userId: dto.userId || ''
    });
    const inRes = this.adjustStock({
      storeId: dto.toStoreId,
      productId: dto.productId,
      variantId: dto.variantId,
      quantityDelta: dto.quantity,
      reason: dto.notes || `Inter-branch TRANSFER_IN from ${dto.fromStoreId}`,
      userId: dto.userId || ''
    });
    return { sourceBalance: outRes.newStock, targetBalance: inRes.newStock };
  }

  /**
   * Get Batches with Expiry Risk Analysis (Store-Isolated)
   */
  public getBatches(filters?: { storeId?: string; expiringWithinDays?: number; recalledOnly?: boolean; productId?: string; variantId?: string }): any[] {
    let sql = `
      SELECT pb.*, p.name as product_name, p.sku as product_sku, p.store_id,
             pv.variant_name as variant_name, pv.sku as variant_sku, pv.barcode as variant_barcode
      FROM product_batches pb
      JOIN products p ON pb.product_id = p.id
      LEFT JOIN product_variants pv ON pb.variant_id = pv.id
      WHERE pb.remaining_qty > 0 AND p.is_active = 1 AND (pb.variant_id IS NULL OR pv.is_active = 1)
    `;
    const params: any[] = [];

    if (filters?.storeId) {
      sql += ` AND p.store_id = ?`;
      params.push(filters.storeId);
    }

    if (filters?.productId) {
      sql += ` AND pb.product_id = ?`;
      params.push(filters.productId);
    }

    if (filters?.variantId) {
      sql += ` AND pb.variant_id = ?`;
      params.push(filters.variantId);
    }

    if (filters?.recalledOnly) {
      sql += ` AND pb.is_recalled = 1`;
    }

    sql += ` ORDER BY pb.expiry_date ASC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    const now = new Date();

    const mapped = rows.map((r) => {
      const diffDays = computeLocalCalendarDayDiff(r.expiry_date, now);

      let status: 'HEALTHY' | 'EXPIRING_SOON' | 'EXPIRED' = 'HEALTHY';
      if (diffDays <= 0) {
        status = 'EXPIRED';
      } else if (diffDays <= 90) {
        status = 'EXPIRING_SOON';
      }

      const displayProductName = r.variant_name ? `${r.product_name} (${r.variant_name})` : r.product_name;

      return {
        id: r.id,
        productId: r.product_id,
        variantId: r.variant_id || null,
        variantName: r.variant_name || null,
        productName: displayProductName,
        baseProductName: r.product_name,
        productSku: r.variant_sku || r.product_sku,
        barcode: r.variant_barcode || undefined,
        batchNumber: r.batch_number,
        expiryDate: r.expiry_date,
        costPriceCents: r.cost_price_cents,
        unitCostCents: r.cost_price_cents,
        initialQty: r.initial_qty,
        remainingQty: r.remaining_qty,
        quantity: r.remaining_qty,
        isRecalled: Boolean(r.is_recalled),
        daysUntilExpiry: diffDays,
        status
      };
    });

    if (filters?.expiringWithinDays !== undefined) {
      return mapped.filter((b) => b.daysUntilExpiry <= filters.expiringWithinDays!);
    }
    return mapped;
  }

  /**
   * Computes structured, store-isolated product expiry notifications across all active products & batches.
   * Categorizes into EXPIRED (<= 0 days), EXPIRING_CRITICAL (1..7 days), and EXPIRING_SOON (8..warningDays).
   */
  public getExpiryNotifications(storeId?: string, warningDays: number = 30): ProductExpiryNotificationsPayload {
    const safeWindow = Math.max(1, Number(warningDays) || 30);
    let sql = `
      SELECT pb.id as batch_id, pb.product_id, pb.variant_id, pb.batch_number, pb.expiry_date, pb.remaining_qty, pb.is_recalled,
             p.name as product_name, p.sku as product_sku, p.barcode, p.unit, p.store_id,
             pv.variant_name as variant_name, pv.sku as variant_sku, pv.barcode as variant_barcode,
             COALESCE(il.current_stock, pb.remaining_qty) as current_stock
      FROM product_batches pb
      JOIN products p ON pb.product_id = p.id
      LEFT JOIN product_variants pv ON pb.variant_id = pv.id
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND (il.variant_id IS pb.variant_id) AND il.store_id = p.store_id
      WHERE p.is_active = 1 AND pb.remaining_qty > 0 AND (pb.variant_id IS NULL OR pv.is_active = 1)
    `;
    const params: any[] = [];
    if (storeId) {
      sql += ` AND p.store_id = ?`;
      params.push(this.resolveStoreId(storeId));
    }
    sql += ` ORDER BY pb.expiry_date ASC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    const now = new Date();
    const alerts: ProductExpiryAlertItem[] = [];
    let expiredCount = 0;
    let critical7DaysCount = 0;
    let expiringSoonCount = 0;

    for (const r of rows) {
      if (!r.expiry_date) continue;
      // Skip items whose actual live store stock has reached 0
      const liveStock = Number(r.current_stock ?? r.remaining_qty ?? 0);
      if (liveStock <= 0 && Number(r.remaining_qty || 0) <= 0) continue;

      const diffDays = computeLocalCalendarDayDiff(r.expiry_date, now);
      if (diffDays > safeWindow && !r.is_recalled) continue;

      const displayProductName = r.variant_name ? `${r.product_name} (${r.variant_name})` : r.product_name;

      let status: 'EXPIRED' | 'EXPIRING_CRITICAL' | 'EXPIRING_SOON';
      let severity: 'CRITICAL' | 'HIGH' | 'MEDIUM';
      let message: string;

      if (r.is_recalled) {
        status = 'EXPIRED';
        severity = 'CRITICAL';
        expiredCount++;
        message = `${displayProductName} (Batch ${r.batch_number}) is quarantined / recalled.`;
      } else if (diffDays <= 0) {
        status = 'EXPIRED';
        severity = 'CRITICAL';
        expiredCount++;
        message =
          diffDays === 0
            ? `${displayProductName} expires TODAY (${r.expiry_date}).`
            : `${displayProductName} expired ${Math.abs(diffDays)} day(s) ago (${r.expiry_date}).`;
      } else if (diffDays <= 7) {
        status = 'EXPIRING_CRITICAL';
        severity = 'HIGH';
        critical7DaysCount++;
        message = `${displayProductName} expires in ${diffDays} day(s) (${r.expiry_date}).`;
      } else {
        status = 'EXPIRING_SOON';
        severity = 'MEDIUM';
        expiringSoonCount++;
        message = `${displayProductName} expires in ${diffDays} days (${r.expiry_date}).`;
      }

      alerts.push({
        batchId: r.batch_id,
        productId: r.product_id,
        variantId: r.variant_id || null,
        variantName: r.variant_name || null,
        productName: displayProductName,
        productSku: r.variant_sku || r.product_sku,
        barcode: r.variant_barcode || r.barcode || r.product_sku,
        unit: r.unit || 'PIECE',
        batchNumber: r.batch_number,
        expiryDate: r.expiry_date,
        daysUntilExpiry: diffDays,
        remainingQty: Number(r.remaining_qty || 0),
        currentStock: liveStock,
        isRecalled: Boolean(r.is_recalled),
        status,
        severity,
        message
      });
    }

    return {
      summary: {
        totalAlerts: alerts.length,
        expiredCount,
        critical7DaysCount,
        expiringSoonCount,
        warningWindowDays: safeWindow,
        checkedAt: now.toISOString()
      },
      alerts
    };
  }

  /**
   * Movement Ledger Audit (Supports filtering by productId OR storeId)
   */
  public getMovementLedger(productIdOrStoreId?: string, limit: number = 50, explicitStoreId?: string): any[] {
    let sql = `
      SELECT im.*, p.name as product_name, p.sku as product_sku,
             pv.variant_name as variant_name, pv.sku as variant_sku,
             u.full_name as user_name
      FROM inventory_movements im
      JOIN products p ON im.product_id = p.id
      LEFT JOIN product_variants pv ON im.variant_id = pv.id
      LEFT JOIN users u ON im.user_id = u.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (explicitStoreId) {
      sql += ` AND im.store_id = ?`;
      params.push(explicitStoreId);
    }

    if (productIdOrStoreId) {
      const isStore = this.db.prepare('SELECT 1 FROM stores WHERE id = ?').get(productIdOrStoreId);
      if (isStore || productIdOrStoreId.startsWith('store_') || productIdOrStoreId.startsWith('biz_')) {
        sql += ` AND im.store_id = ?`;
        params.push(productIdOrStoreId);
      } else {
        sql += ` AND im.product_id = ?`;
        params.push(productIdOrStoreId);
      }
    }

    sql += ` ORDER BY im.created_at DESC LIMIT ?`;
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      ...r,
      productName: r.product_name,
      productSku: r.product_sku,
      variantName: r.variant_name || undefined,
      variantSku: r.variant_sku || undefined,
      userName: r.user_name,
      movementType: r.type,
      quantityDelta: r.quantity,
      balanceAfter: r.balance_after,
      createdAt: r.created_at
    }));
  }

  /**
   * Set Batch Recall / Quarantine Status
   */
  public setBatchRecallStatus(batchId: string, isRecalled: boolean, reason?: string): boolean {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE product_batches
      SET is_recalled = ?, updated_at = ?
      WHERE id = ?
    `).run(isRecalled ? 1 : 0, now, batchId);

    const batch = this.db.prepare('SELECT * FROM product_batches WHERE id = ?').get(batchId) as any;
    if (batch) {
      const prod = this.db.prepare('SELECT store_id FROM products WHERE id = ?').get(batch.product_id) as any;
      const resolvedUser = (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id;
      if (isRecalled && prod?.store_id && resolvedUser) {
        const movId = `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        this.db.prepare(`
          INSERT INTO inventory_movements (
            id, store_id, product_id, variant_id, batch_id, type, quantity,
            balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
          ) VALUES (?, ?, ?, ?, ?, 'ADJUSTMENT', 0, ?, ?, 'BATCH_RECALL', ?, ?, ?)
        `).run(
          movId,
          prod.store_id,
          batch.product_id,
          batch.variant_id || null,
          batchId,
          batch.remaining_qty,
          batch.cost_price_cents,
          reason || 'DRAP / Manufacturer Batch Recall Quarantine',
          resolvedUser,
          now
        );
      }

      this.db.prepare(`
        INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
        VALUES (?, 'PRODUCT_BATCH', ?, ?, ?, ?, 0, NULL, ?, ?)
      `).run(
        `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
        batchId,
        SyncChangeType.UPDATE,
        JSON.stringify(batch),
        SyncStatus.PENDING,
        now,
        now
      );
    }
    return true;
  }

  // ===========================================================================
  // Multi-Terminal Inventory Synchronization Conflict Management & Audit Trail
  // ===========================================================================

  private appendConflictAuditRecord(params: {
    conflictId: string;
    storeId: string;
    actionType: 'CONFLICT_DETECTED' | 'CONFLICT_UPDATED' | 'STATUS_CHANGED' | 'CONFLICT_RESOLVED';
    actorUserId?: string;
    actorName?: string;
    terminalId?: string;
    stockBefore?: number;
    stockAfter?: number;
    decisionSummary: string;
    snapshot: Record<string, unknown>;
    createdAt: string;
  }): string {
    const id = `caud_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const prev = this.db
      .prepare('SELECT entry_hash FROM inventory_conflict_audit ORDER BY rowid DESC LIMIT 1')
      .get() as { entry_hash?: string } | undefined;
    const prevHash = prev?.entry_hash || 'GENESIS_CONFLICT_AUDIT';
    const snapshotJson = JSON.stringify(params.snapshot || {});
    const entryHash = crypto
      .createHash('sha256')
      .update(
        [
          prevHash,
          params.conflictId,
          params.actionType,
          String(params.stockBefore ?? ''),
          String(params.stockAfter ?? ''),
          params.decisionSummary,
          snapshotJson,
          params.createdAt
        ].join('|')
      )
      .digest('hex');

    this.db
      .prepare(`
        INSERT INTO inventory_conflict_audit (
          id, conflict_id, store_id, action_type, actor_user_id, actor_name, terminal_id,
          stock_before, stock_after, decision_summary, snapshot_json, entry_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        params.conflictId,
        params.storeId,
        params.actionType,
        params.actorUserId || null,
        params.actorName || null,
        params.terminalId || null,
        params.stockBefore ?? null,
        params.stockAfter ?? null,
        params.decisionSummary,
        snapshotJson,
        entryHash,
        params.createdAt
      );
    return id;
  }

  private mapConflictRow(r: any) {
    let conflictingTransactions: any[] = [];
    try {
      if (r.conflicting_transactions_json) {
        const parsed = JSON.parse(r.conflicting_transactions_json);
        if (Array.isArray(parsed)) conflictingTransactions = parsed;
      }
    } catch {
      conflictingTransactions = [];
    }

    const liveInv = this.db
      .prepare('SELECT current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?')
      .get(r.store_id, r.product_id, r.variant_id || null) as { current_stock?: number } | undefined;

    return {
      id: r.id,
      storeId: r.store_id,
      licenseId: r.license_id,
      productId: r.product_id,
      variantId: r.variant_id || null,
      productName: r.product_name,
      variantName: r.variant_name || null,
      sku: r.sku,
      originalStock: Number(r.original_stock || 0),
      totalSoldQty: Number(r.total_sold_qty || 0),
      discrepancyQty: Number(r.discrepancy_qty || 0),
      synchronizedStock: liveInv !== undefined ? Number(liveInv.current_stock || 0) : Number(r.synchronized_stock || 0),
      recordedConflictStock: Number(r.synchronized_stock || 0),
      conflictingTransactions,
      status: r.status as 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED',
      recommendedResolution: r.recommended_resolution,
      adminDecision: r.admin_decision || null,
      resolutionAction: r.resolution_action || null,
      resolvedStockQty: r.resolved_stock_qty !== null && r.resolved_stock_qty !== undefined ? Number(r.resolved_stock_qty) : null,
      resolutionNotes: r.resolution_notes || null,
      resolvedByUserId: r.resolved_by_user_id || null,
      resolvedByName: r.resolved_by_name || null,
      resolvedAt: r.resolved_at || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  public getConflicts(filters?: {
    storeId?: string;
    status?: 'OPEN' | 'UNDER_REVIEW' | 'RESOLVED' | 'ALL';
  }): any[] {
    const effectiveStoreId = filters?.storeId ? this.resolveStoreId(filters.storeId) : undefined;
    const clauses: string[] = [];
    const params: any[] = [];

    if (effectiveStoreId) {
      clauses.push('store_id = ?');
      params.push(effectiveStoreId);
    }
    if (filters?.status && filters.status !== 'ALL') {
      clauses.push('status = ?');
      params.push(filters.status);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`
        SELECT * FROM inventory_conflicts
        ${whereSql}
        ORDER BY CASE WHEN status = 'OPEN' THEN 0 WHEN status = 'UNDER_REVIEW' THEN 1 ELSE 2 END, updated_at DESC
      `)
      .all(...params) as any[];

    return rows.map((r) => this.mapConflictRow(r));
  }

  public getConflictById(conflictId: string): any | null {
    const row = this.db.prepare('SELECT * FROM inventory_conflicts WHERE id = ?').get(conflictId) as any;
    return row ? this.mapConflictRow(row) : null;
  }

  public getConflictAuditHistory(conflictId?: string, storeId?: string, limit: number = 100): any[] {
    const clauses: string[] = [];
    const params: any[] = [];
    if (conflictId) {
      clauses.push('conflict_id = ?');
      params.push(conflictId);
    }
    if (storeId) {
      clauses.push('store_id = ?');
      params.push(this.resolveStoreId(storeId));
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`
        SELECT * FROM inventory_conflict_audit
        ${whereSql}
        ORDER BY created_at DESC, rowid DESC
        LIMIT ?
      `)
      .all(...params, limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      conflictId: r.conflict_id,
      storeId: r.store_id,
      actionType: r.action_type,
      actorUserId: r.actor_user_id,
      actorName: r.actor_name,
      terminalId: r.terminal_id,
      stockBefore: r.stock_before,
      stockAfter: r.stock_after,
      decisionSummary: r.decision_summary,
      snapshot: (() => {
        try { return JSON.parse(r.snapshot_json || '{}'); } catch { return {}; }
      })(),
      entryHash: r.entry_hash,
      createdAt: r.created_at
    }));
  }

  public updateConflictStatus(
    conflictId: string,
    status: 'OPEN' | 'UNDER_REVIEW',
    actor?: { userId?: string; userName?: string; terminalId?: string; notes?: string }
  ): any {
    const row = this.db.prepare('SELECT * FROM inventory_conflicts WHERE id = ?').get(conflictId) as any;
    if (!row) throw new Error('Inventory conflict record not found.');
    if (row.status === 'RESOLVED') {
      throw new Error('Resolved inventory conflicts are immutable and cannot be reopened.');
    }

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE inventory_conflicts SET status = ?, resolution_notes = COALESCE(?, resolution_notes), updated_at = ? WHERE id = ?')
      .run(status, actor?.notes || null, now, conflictId);

    this.appendConflictAuditRecord({
      conflictId,
      storeId: row.store_id,
      actionType: 'STATUS_CHANGED',
      actorUserId: actor?.userId,
      actorName: actor?.userName,
      terminalId: actor?.terminalId,
      stockBefore: Number(row.synchronized_stock || 0),
      stockAfter: Number(row.synchronized_stock || 0),
      decisionSummary: `Conflict marked ${status}${actor?.notes ? `: ${actor.notes}` : ''}`,
      snapshot: { previousStatus: row.status, nextStatus: status },
      createdAt: now
    });

    return this.getConflictById(conflictId);
  }

  /**
   * Resolves a multi-terminal inventory oversell/adjustment conflict explicitly under Administrator review,
   * recording an immutable audit history entry and broadcasting the authoritative reconciliation to all terminals.
   */
  public resolveConflict(dto: {
    conflictId: string;
    resolutionAction: 'PHYSICAL_RECOUNT' | 'RESTOCK_BACKFILL' | 'CANCEL_REFUND_OFFLINE_SALE' | 'ACCEPT_ADJUSTMENT';
    verifiedStockQty?: number;
    restockAddedQty?: number;
    adminDecision: string;
    resolutionNotes?: string;
    userId?: string;
    userName?: string;
    terminalId?: string;
  }): { conflict: any; stockBefore: number; stockAfter: number; deltaApplied: number; auditId: string } {
    const row = this.db.prepare('SELECT * FROM inventory_conflicts WHERE id = ?').get(dto.conflictId) as any;
    if (!row) {
      throw new Error('Inventory conflict record not found.');
    }
    if (row.status === 'RESOLVED') {
      throw new Error('This inventory conflict has already been resolved.');
    }
    if (!dto.adminDecision || !dto.adminDecision.trim()) {
      throw new Error('Administrator final decision summary is required to resolve an inventory conflict.');
    }

    const now = new Date().toISOString();
    const storeId = row.store_id;
    const productId = row.product_id;
    const variantId = row.variant_id || null;

    let invRow = this.db
      .prepare('SELECT id, current_stock FROM inventory_levels WHERE store_id = ? AND product_id = ? AND variant_id IS ?')
      .get(storeId, productId, variantId) as any;

    if (!invRow) {
      const newInvId = `inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
      this.db
        .prepare(`
          INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
          VALUES (?, ?, ?, ?, 0, 10, 20, ?)
        `)
        .run(newInvId, storeId, productId, variantId, now);
      invRow = { id: newInvId, current_stock: 0 };
    }

    const stockBefore = Number(invRow.current_stock || 0);
    let targetStock = stockBefore;

    if (dto.resolutionAction === 'PHYSICAL_RECOUNT' || dto.resolutionAction === 'ACCEPT_ADJUSTMENT') {
      targetStock = Math.max(0, Number(dto.verifiedStockQty ?? 0));
    } else if (dto.resolutionAction === 'RESTOCK_BACKFILL') {
      const added = Math.max(0, Number(dto.restockAddedQty ?? Math.abs(stockBefore)));
      targetStock = Math.max(0, stockBefore + added);
    } else if (dto.resolutionAction === 'CANCEL_REFUND_OFFLINE_SALE') {
      const restored = dto.verifiedStockQty !== undefined ? Number(dto.verifiedStockQty) : Math.max(0, stockBefore + Number(row.discrepancy_qty || 0));
      targetStock = Math.max(0, restored);
    }

    const deltaApplied = targetStock - stockBefore;

    this.db
      .prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?')
      .run(targetStock, now, invRow.id);

    if (variantId) {
      this.recomputeParentVariantStockIfApplicable(storeId, productId, now);
    }

    const resolvedUser =
      dto.userId && this.db.prepare('SELECT id FROM users WHERE id = ?').get(dto.userId)
        ? dto.userId
        : (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id;
    const prod = this.db.prepare('SELECT cost_price_cents FROM products WHERE id = ?').get(productId) as any;
    const movementId = `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;

    if (resolvedUser) {
      this.db
        .prepare(`
          INSERT INTO inventory_movements (
            id, store_id, product_id, variant_id, batch_id, type, quantity,
            balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          movementId,
          storeId,
          productId,
          variantId,
          deltaApplied,
          targetStock,
          prod?.cost_price_cents || 0,
          dto.conflictId,
          `Conflict Resolution [${dto.resolutionAction}]: ${dto.adminDecision.trim()}`,
          resolvedUser,
          now
        );
    }

    this.db
      .prepare(`
        UPDATE inventory_conflicts
        SET status = 'RESOLVED',
            synchronized_stock = ?,
            admin_decision = ?,
            resolution_action = ?,
            resolved_stock_qty = ?,
            resolution_notes = ?,
            resolved_by_user_id = ?,
            resolved_by_name = ?,
            resolved_at = ?,
            sync_report_status = 'PENDING',
            updated_at = ?
        WHERE id = ?
      `)
      .run(
        targetStock,
        dto.adminDecision.trim(),
        dto.resolutionAction,
        targetStock,
        dto.resolutionNotes?.trim() || null,
        resolvedUser || dto.userId || null,
        dto.userName || 'Administrator',
        now,
        now,
        dto.conflictId
      );

    const auditId = this.appendConflictAuditRecord({
      conflictId: dto.conflictId,
      storeId,
      actionType: 'CONFLICT_RESOLVED',
      actorUserId: resolvedUser || dto.userId,
      actorName: dto.userName || 'Administrator',
      terminalId: dto.terminalId,
      stockBefore,
      stockAfter: targetStock,
      decisionSummary: `[${dto.resolutionAction}] ${dto.adminDecision.trim()}`,
      snapshot: {
        resolutionAction: dto.resolutionAction,
        stockBefore,
        stockAfter: targetStock,
        deltaApplied,
        notes: dto.resolutionNotes || ''
      },
      createdAt: now
    });

    if (deltaApplied !== 0) {
      this.db
        .prepare(`
          INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
          VALUES (?, 'INVENTORY_DELTA', ?, 'DELTA', ?, ?, 0, NULL, ?, ?)
        `)
        .run(
          `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          productId,
          JSON.stringify({
            storeId,
            productId,
            variantId,
            deltaQty: deltaApplied,
            newStock: targetStock,
            reason: `Conflict Resolution [${dto.resolutionAction}]: ${dto.adminDecision.trim()}`,
            referenceId: movementId,
            userId: resolvedUser
          }),
          SyncStatus.PENDING,
          now,
          now
        );
    }

    this.db
      .prepare(`
        INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
        VALUES (?, 'INVENTORY_CONFLICT_RESOLUTION', ?, 'UPDATE', ?, ?, 0, NULL, ?, ?)
      `)
      .run(
        `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
        dto.conflictId,
        JSON.stringify({
          conflictId: dto.conflictId,
          storeId,
          productId,
          variantId,
          resolutionAction: dto.resolutionAction,
          adminDecision: dto.adminDecision.trim(),
          resolutionNotes: dto.resolutionNotes?.trim() || null,
          resolvedStockQty: targetStock,
          resolvedByUserId: resolvedUser || dto.userId || null,
          resolvedByName: dto.userName || 'Administrator',
          resolvedAt: now
        }),
        SyncStatus.PENDING,
        now,
        now
      );

    return {
      conflict: this.getConflictById(dto.conflictId),
      stockBefore,
      stockAfter: targetStock,
      deltaApplied,
      auditId
    };
  }
}
