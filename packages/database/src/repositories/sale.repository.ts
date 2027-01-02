import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  CartEngine,
  InventoryEngine,
  PaymentEngine
} from '../../../domain/src/index.ts';
import {
  PaymentMethod,
  SaleStatus,
  SyncChangeType,
  SyncStatus,
  TaxType,
  type CustomPosCharge,
  type CreateSaleDTO,
  type Sale
} from '../../../shared-types/src/index.ts';
import type { DatabaseManager } from '../connection.ts';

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

export interface CreateSaleResult {
  sale: Sale;
  changeDueCents: number;
}

export class SaleRepository {
  private dbManager: DatabaseManager;

  constructor(dbManager: DatabaseManager) {
    this.dbManager = dbManager;
  }

  /**
   * ATOMIC SALE WORKFLOW
   * Executes complete sale commit within a single ACID SQLite transaction.
   */
  public createSale(dto: CreateSaleDTO): CreateSaleResult {
    return this.dbManager.runTransaction<CreateSaleResult>((db) => {
      const now = new Date().toISOString();
      const saleId = `sale_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
      const invoiceNumber = `INV-${Date.now().toString().slice(-8)}-${Math.floor(100 + Math.random() * 900)}`;

      // Resolve valid storeId, userId & sessionId (prevents FK crash when shiftMode === 'DISABLED')
      const resolvedStoreId = (dto.storeId && db.prepare('SELECT id FROM stores WHERE id = ?').get(dto.storeId) as any)?.id
        || (db.prepare('SELECT id FROM stores ORDER BY created_at DESC LIMIT 1').get() as any)?.id
        || dto.storeId;

      let resolvedUserId = (dto.userId && db.prepare('SELECT id FROM users WHERE id = ?').get(dto.userId) as any)?.id
        || (db.prepare('SELECT id FROM users WHERE store_id = ? ORDER BY is_active DESC LIMIT 1').get(resolvedStoreId) as any)?.id
        || (db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id;

      if (!resolvedUserId) {
        resolvedUserId = dto.userId || `usr_system_${resolvedStoreId.slice(-8)}`;
        db.prepare(`
          INSERT OR IGNORE INTO users (id, store_id, username, full_name, pin_hash, salt, role, is_active, created_at, updated_at)
          VALUES (?, ?, 'pos_operator', 'POS Operator', '', '', 'CASHIER', 1, ?, ?)
        `).run(resolvedUserId, resolvedStoreId, now, now);
      }

      let resolvedSessionId = dto.sessionId;
      const existingSession = resolvedSessionId
        ? db.prepare('SELECT id FROM cash_sessions WHERE id = ?').get(resolvedSessionId)
        : null;

      if (!existingSession) {
        const openForRegister = db.prepare(
          `SELECT id FROM cash_sessions WHERE store_id = ? AND register_id = ? AND status = 'OPEN' LIMIT 1`
        ).get(resolvedStoreId, dto.registerId || 'REG-01') as any;

        if (openForRegister?.id) {
          resolvedSessionId = openForRegister.id;
        } else {
          resolvedSessionId = resolvedSessionId && !resolvedSessionId.startsWith('session_default')
            ? resolvedSessionId
            : `shift_auto_${resolvedStoreId.slice(-8)}_${(dto.registerId || 'REG01').replace(/[^a-zA-Z0-9]/g, '')}`;

          const checkAuto = db.prepare('SELECT id FROM cash_sessions WHERE id = ?').get(resolvedSessionId);
          if (!checkAuto) {
            db.prepare(`
              INSERT INTO cash_sessions (
                id, store_id, register_id, user_id, opened_at, status, opening_float_cents,
                total_sales_cents, total_cash_sales_cents, total_card_sales_cents, total_digital_sales_cents,
                total_udhaar_sales_cents, total_cash_in_cents, total_cash_out_cents, expected_cash_cents,
                notes, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'OPEN', 0, 0, 0, 0, 0, 0, 0, 0, 0, 'Continuous POS Session', ?, ?)
            `).run(resolvedSessionId, resolvedStoreId, dto.registerId || 'REG-01', resolvedUserId, now, now, now);
          }
        }
      }

      // 1. Load store-level tax & custom POS charge settings so backend & UI match identically
      const storeCfgRow = db.prepare(`
        SELECT ss.*, tr.rate_basis_points as default_tax_bps, tr.tax_type as default_tax_type, tr.is_active as default_tax_active
        FROM store_settings ss
        LEFT JOIN tax_rates tr ON ss.default_tax_rate_id = tr.id
        WHERE ss.store_id = ?
      `).get(resolvedStoreId) as any;

      const storeDefaultTax =
        storeCfgRow?.default_tax_rate_id && storeCfgRow?.default_tax_active
          ? {
              rateBasisPoints: Number(storeCfgRow.default_tax_bps || 0),
              taxType: (storeCfgRow.default_tax_type as TaxType) || TaxType.TAX_EXCLUSIVE
            }
          : undefined;

      let configuredPosCharges: CustomPosCharge[] = [];
      if (Array.isArray(dto.customChargesOverride)) {
        configuredPosCharges = dto.customChargesOverride;
      } else if (storeCfgRow?.pos_charges_json) {
        try {
          const parsed = JSON.parse(storeCfgRow.pos_charges_json);
          if (Array.isArray(parsed)) configuredPosCharges = parsed;
        } catch {
          configuredPosCharges = [];
        }
      }

      if (Array.isArray(dto.excludedChargeIds) && dto.excludedChargeIds.length > 0) {
        const excluded = new Set(dto.excludedChargeIds);
        configuredPosCharges = configuredPosCharges.filter((c) => !excluded.has(c.id));
      }

      const roundToNearestRupee = Boolean(storeCfgRow?.round_to_nearest_rupee);
      const preventLocalOversell = storeCfgRow?.prevent_local_oversell !== undefined
        ? Boolean(storeCfgRow.prevent_local_oversell)
        : true;
      const terminalSafetyBufferQty = Math.max(0, Number(storeCfgRow?.terminal_safety_buffer_qty || 0));
      const originTerminalId = dto.originTerminalId || dto.registerId || 'REG-01';
      const createdOffline = Boolean(dto.createdOffline);

      // 1a. Enforce Local Available Stock & Configurable Terminal Safety Buffer (prevents known local overselling)
      if (preventLocalOversell && !dto.allowOversellOverride) {
        const aggregatedBySkuKey = new Map<string, { productId: string; variantId: string | null; requestedQty: number }>();
        for (const it of dto.items) {
          const key = `${it.productId}::${it.variantId || ''}`;
          const prev = aggregatedBySkuKey.get(key);
          if (prev) {
            prev.requestedQty += Number(it.quantity || 0);
          } else {
            aggregatedBySkuKey.set(key, {
              productId: it.productId,
              variantId: it.variantId || null,
              requestedQty: Number(it.quantity || 0)
            });
          }
        }

        for (const entry of aggregatedBySkuKey.values()) {
          const invRow = db.prepare(`
            SELECT current_stock FROM inventory_levels
            WHERE store_id = ? AND product_id = ? AND variant_id IS ?
          `).get(resolvedStoreId, entry.productId, entry.variantId) as { current_stock: number } | undefined;

          // Check for unresolved inventory synchronization conflict blocking out-of-stock item
          const openConflict = db.prepare(`
            SELECT id, discrepancy_qty, synchronized_stock FROM inventory_conflicts
            WHERE store_id = ? AND product_id = ? AND variant_id IS ? AND status IN ('OPEN', 'UNDER_REVIEW')
            LIMIT 1
          `).get(resolvedStoreId, entry.productId, entry.variantId) as any;

          if (openConflict && (!invRow || Number(invRow.current_stock) <= 0)) {
            const pRow = db.prepare('SELECT name FROM products WHERE id = ?').get(entry.productId) as any;
            throw new Error(
              `Item "${pRow?.name || entry.productId}" is locked due to an unresolved multi-terminal inventory conflict (${openConflict.discrepancy_qty} units oversold). An Administrator must resolve the stock discrepancy first.`
            );
          }

          if (invRow !== undefined) {
            const currentAvail = Number(invRow.current_stock || 0);
            const sellableQty = currentAvail - terminalSafetyBufferQty;
            if (entry.requestedQty > sellableQty) {
              const pRow = db.prepare('SELECT name FROM products WHERE id = ?').get(entry.productId) as any;
              const vRow = entry.variantId
                ? (db.prepare('SELECT variant_name FROM product_variants WHERE id = ?').get(entry.variantId) as any)
                : null;
              const label = vRow?.variant_name ? `${pRow?.name || 'Item'} (${vRow.variant_name})` : (pRow?.name || 'Item');
              const bufferNote = terminalSafetyBufferQty > 0
                ? ` (${currentAvail} on hand minus ${terminalSafetyBufferQty} reserved terminal safety buffer)`
                : '';
              throw new Error(
                `Insufficient available stock for "${label}": ${Math.max(0, sellableQty)} sellable${bufferNote}, requested ${entry.requestedQty}.`
              );
            }
          }
        }
      }

      // 1b. Fetch products, enforce Pharmacy FEFO/FIFO batch safety, & enrich cart line items
      const batchAllocationsByLine = new Map<string, Array<{ batchId: string; allocatedQty: number }>>();
      const lineMetadataByLine = new Map<
        string,
        {
          notes?: string;
          serialNumber?: string;
          warrantyDays: number;
          unit?: string;
          size?: string;
          color?: string;
          variantName?: string;
          fabric?: string;
          genericFormula?: string;
          strength?: string;
          dosageForm?: string;
          batchNumber?: string;
          expiryDate?: string;
        }
      >();

      const rawLineItems = dto.items.map((item, idx) => {
        const lineKey = `line_${idx + 1}`;
        const prod = db.prepare(`
          SELECT p.*, tr.rate_basis_points as tax_rate_basis_points, tr.tax_type as tax_rate_type,
                 tr.is_active as tax_rate_active,
                 COALESCE(il.current_stock, 0) as current_stock
          FROM products p
          LEFT JOIN tax_rates tr ON p.tax_rate_id = tr.id
          LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL
          WHERE p.id = ?
        `).get(item.productId) as any;

        if (!prod) {
          throw new Error(`Product not found for ID: ${item.productId}`);
        }

        let displayName = prod.name;
        let unitCost = prod.cost_price_cents;
        let resolvedSku = prod.sku;
        let resolvedBarcode = prod.barcode;
        let variantSize: string | undefined = undefined;
        let variantColor: string | undefined = undefined;
        let variantName: string | undefined = undefined;
        let variantStrength: string | undefined = undefined;
        let variantDosageForm: string | undefined = undefined;
        let variantUnit: string | undefined = undefined;
        let variantSellingPriceCents: number | undefined = undefined;

        if (item.variantId) {
          const varRow = db.prepare('SELECT variant_name, sku, barcode, attributes_json, cost_price_cents, selling_price_cents FROM product_variants WHERE id = ?').get(item.variantId) as any;
          if (varRow) {
            displayName = `${prod.name} (${varRow.variant_name})`;
            unitCost = varRow.cost_price_cents ?? unitCost;
            variantSellingPriceCents = varRow.selling_price_cents ?? undefined;
            resolvedSku = varRow.sku || resolvedSku;
            resolvedBarcode = varRow.barcode || resolvedBarcode;
            variantName = varRow.variant_name || undefined;
            try {
              if (varRow.attributes_json) {
                const attrs = JSON.parse(varRow.attributes_json);
                variantSize = attrs?.size || undefined;
                variantColor = attrs?.color || undefined;
                variantStrength = attrs?.strength || undefined;
                variantDosageForm = attrs?.dosageForm || undefined;
                variantUnit = attrs?.unit || undefined;
              }
            } catch { /* ignore */ }
            if (!variantSize && !variantColor && typeof varRow.variant_name === 'string' && varRow.variant_name.includes('/')) {
              const parts = varRow.variant_name.split('/').map((s: string) => s.trim());
              variantSize = parts[0] || undefined;
              variantColor = parts[1] || undefined;
            }
          }
        }

        let resolvedBatchId = item.batchId;
        if (prod.has_batches) {
          let allBatches: any[] = [];
          if (item.variantId) {
            const variantBatches = db.prepare(`
              SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
                     remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
              FROM product_batches
              WHERE product_id = ? AND variant_id = ? AND remaining_qty > 0
              ORDER BY expiry_date ASC
            `).all(item.productId, item.variantId) as any[];

            const totalVariantBatchRecords = (db.prepare(
              'SELECT COUNT(*) as cnt FROM product_batches WHERE product_id = ? AND variant_id = ?'
            ).get(item.productId, item.variantId) as any)?.cnt || 0;

            if (variantBatches.length > 0 || totalVariantBatchRecords > 0) {
              allBatches = variantBatches;
            } else {
              // Fallback to product-level shared batches only if this variant has no variant-specific batches configured
              allBatches = db.prepare(`
                SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
                       remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
                FROM product_batches
                WHERE product_id = ? AND variant_id IS NULL AND remaining_qty > 0
                ORDER BY expiry_date ASC
              `).all(item.productId) as any[];
            }
          } else {
            allBatches = db.prepare(`
              SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
                     remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
              FROM product_batches
              WHERE product_id = ? AND (variant_id IS NULL) AND remaining_qty > 0
              ORDER BY expiry_date ASC
            `).all(item.productId) as any[];
            if (allBatches.length === 0) {
              allBatches = db.prepare(`
                SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
                       remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
                FROM product_batches
                WHERE product_id = ? AND remaining_qty > 0
                ORDER BY expiry_date ASC
              `).all(item.productId) as any[];
            }
          }

          if (item.batchId) {
            const chosen =
              allBatches.find((b) => b.id === item.batchId) ||
              (db.prepare(`
                SELECT id, variant_id as variantId, batch_number as batchNumber, expiry_date as expiryDate,
                       remaining_qty as remainingQty, cost_price_cents as costPriceCents, is_recalled as isRecalled
                FROM product_batches
                WHERE id = ? AND product_id = ?
              `).get(item.batchId, item.productId) as any);
            if (!chosen) {
              throw new Error(`Selected batch "${item.batchId}" not found for "${displayName}".`);
            }
            if (item.variantId && chosen.variantId && chosen.variantId !== item.variantId) {
              throw new Error(`Batch "${chosen.batchNumber}" belongs to another medicine variant and cannot be dispensed for "${displayName}".`);
            }
            if (chosen.isRecalled) {
              throw new Error(`Cannot sell recalled batch "${chosen.batchNumber}" for ${displayName}.`);
            }
            if (chosen.expiryDate && computeLocalCalendarDayDiff(chosen.expiryDate) <= 0) {
              throw new Error(`Cannot sell expired batch "${chosen.batchNumber}" (Expired ${chosen.expiryDate}) for ${displayName}.`);
            }
            if (Number(chosen.remainingQty || 0) < item.quantity) {
              throw new Error(`Insufficient batch stock in "${chosen.batchNumber}" for "${displayName}" (requested ${item.quantity}, available ${chosen.remainingQty}).`);
            }
            batchAllocationsByLine.set(lineKey, [{ batchId: chosen.id, allocatedQty: item.quantity }]);
          } else if (allBatches.length > 0) {
            const nonExpiredBatches = allBatches
              .filter((b) => !b.isRecalled && (!b.expiryDate || computeLocalCalendarDayDiff(b.expiryDate) > 0))
              .map((b) => ({
                ...b,
                productId: item.productId,
                initialQty: b.remainingQty,
                isRecalled: Boolean(b.isRecalled),
                createdAt: now,
                updatedAt: now
              }));
            if (nonExpiredBatches.length === 0) {
              const firstExpired = allBatches[0];
              if (firstExpired?.isRecalled) {
                throw new Error(`Cannot sell recalled batch "${firstExpired.batchNumber}" for "${displayName}".`);
              }
              throw new Error(
                `Insufficient non-expired batch stock for "${displayName}" — batch "${firstExpired?.batchNumber || 'N/A'}" expired (${firstExpired?.expiryDate || ''}).`
              );
            }
            const fifo = InventoryEngine.allocateFIFOBatches(nonExpiredBatches, item.quantity);
            if (!fifo.isFullyFulfilled) {
              throw new Error(`Insufficient non-expired batch stock for "${displayName}" (requested ${item.quantity}, available healthy ${fifo.fulfilledQuantity}).`);
            }
            batchAllocationsByLine.set(
              lineKey,
              fifo.allocations.map((a) => ({ batchId: a.batchId, allocatedQty: a.depletedQuantity }))
            );
            resolvedBatchId = fifo.allocations[0]?.batchId;
          }
        }

        let batchNumber: string | undefined = undefined;
        let expiryDate: string | undefined = undefined;
        if (resolvedBatchId) {
          const bRow = db.prepare('SELECT batch_number, expiry_date FROM product_batches WHERE id = ?').get(resolvedBatchId) as any;
          if (bRow) {
            batchNumber = bRow.batch_number || undefined;
            expiryDate = bRow.expiry_date || undefined;
          }
        }

        lineMetadataByLine.set(lineKey, {
          notes: item.notes,
          serialNumber: item.serialNumber,
          warrantyDays: item.warrantyDays ?? prod.warranty_days ?? 0,
          unit: variantUnit || prod.unit || 'PIECE',
          size: variantSize,
          color: variantColor,
          variantName,
          fabric: prod.fabric || undefined,
          genericFormula: prod.description || undefined,
          strength: variantStrength,
          dosageForm: variantDosageForm,
          batchNumber,
          expiryDate
        });

        let resolvedTaxRate: { rateBasisPoints: number; taxType: TaxType } | undefined = undefined;
        if (item.taxRateId) {
          const explicitTax = db.prepare('SELECT * FROM tax_rates WHERE id = ? AND is_active = 1').get(item.taxRateId) as any;
          if (explicitTax) {
            resolvedTaxRate = {
              rateBasisPoints: Number(explicitTax.rate_basis_points || 0),
              taxType: (explicitTax.tax_type as TaxType) || TaxType.EXEMPT
            };
          }
        } else if (prod.tax_rate_id && prod.tax_rate_active) {
          resolvedTaxRate = {
            rateBasisPoints: Number(prod.tax_rate_basis_points || 0),
            taxType: (prod.tax_rate_type as TaxType) || TaxType.EXEMPT
          };
        } else if (!prod.tax_rate_id && storeDefaultTax) {
          resolvedTaxRate = storeDefaultTax;
        }

        return {
          id: lineKey,
          productId: item.productId,
          variantId: item.variantId,
          batchId: resolvedBatchId,
          name: displayName,
          sku: resolvedSku,
          barcode: resolvedBarcode,
          quantity: item.quantity,
          unitCostCents: unitCost,
          unitPriceCents: item.unitPriceCents ?? variantSellingPriceCents ?? prod.selling_price_cents,
          minPriceCents: prod.min_price_cents,
          discountType: item.discountType,
          discountValue: item.discountValue,
          taxRate: resolvedTaxRate
        };
      });

      const orderMode = dto.orderMode || 'WALK_IN';

      // 2. Recompute Cart Totals (including store default tax + custom POS charges)
      const cart = CartEngine.calculateCart(
        rawLineItems,
        dto.transactionDiscountType,
        dto.transactionDiscountValue,
        roundToNearestRupee,
        configuredPosCharges,
        orderMode
      );

      // 3. Customer Profile & Credit Check (if Udhaar / Customer specified)
      let customerCreditProfile: any | undefined = undefined;
      if (dto.customerId) {
        const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(dto.customerId) as any;
        if (cust) {
          customerCreditProfile = {
            creditLimitCents: cust.credit_limit_cents,
            currentBalanceCents: cust.current_balance_cents
          };
        }
      }

      // 4. Reconcile Payments
      const paymentReconciliation = PaymentEngine.reconcilePayments(
        cart.payableCents,
        dto.payments,
        customerCreditProfile
      );

      if (!paymentReconciliation.isFullyPaid) {
        throw new Error(`Payment reconciliation failed: ${paymentReconciliation.errors.join('; ')}`);
      }

      // 5. Generate FBR Fiscal Invoice Stamp if enabled & Insert Sale Header
      const fbrInvoiceNumber = dto.enableFbrFiscal
        ? `FBR-${new Date().getFullYear()}-${Date.now().toString().slice(-8)}-${Math.floor(10 + Math.random() * 89)}`
        : null;
      const fbrQrData = fbrInvoiceNumber
        ? `FBRPOS|${fbrInvoiceNumber}|${invoiceNumber}|PKR ${(cart.payableCents / 100).toFixed(2)}|TAX ${(cart.totalTaxCents / 100).toFixed(2)}|${now}`
        : null;
      const mergedDeliveryMeta = {
        ...(dto.deliveryInfo || {}),
        ...(dto.tableId ? { tableId: dto.tableId } : {}),
        ...(dto.tableNumber ? { tableNumber: dto.tableNumber } : {}),
        ...(dto.waiterId ? { waiterId: dto.waiterId } : {}),
        ...(dto.waiterName ? { waiterName: dto.waiterName } : {}),
        ...(dto.kotOrderId ? { kotOrderId: dto.kotOrderId } : {}),
        ...(dto.salesmanId ? { salesmanId: dto.salesmanId } : {}),
        ...(dto.salesmanName ? { salesmanName: dto.salesmanName } : {}),
        ...(dto.cashierId ? { cashierId: dto.cashierId } : {}),
        ...(dto.cashierName ? { cashierName: dto.cashierName } : {}),
        ...(dto.draftSaleId ? { draftSaleId: dto.draftSaleId } : {}),
        ...(dto.draftNumber ? { draftNumber: dto.draftNumber } : {})
      };
      const deliveryInfoJson = Object.keys(mergedDeliveryMeta).length > 0 ? JSON.stringify(mergedDeliveryMeta) : null;
      const chargesJson = JSON.stringify(cart.appliedCharges || []);

      db.prepare(`
        INSERT INTO sales (
          id, invoice_number, store_id, register_id, session_id, user_id, customer_id, status,
          subtotal_cents, discount_cents, tax_cents, pos_charges_cents, charges_json, total_cents, rounded_cents, paid_cents,
          change_cents, notes, items_count, fbr_invoice_number, fbr_qr_data, order_mode, delivery_info_json,
          origin_terminal_id, created_offline, sync_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        saleId,
        invoiceNumber,
        resolvedStoreId,
        dto.registerId || 'REG-01',
        resolvedSessionId,
        resolvedUserId,
        dto.customerId || null,
        SaleStatus.COMPLETED,
        cart.grossSubtotalCents,
        cart.totalDiscountCents,
        cart.totalTaxCents,
        cart.totalPosChargesCents,
        chargesJson,
        cart.payableCents,
        cart.cashRoundingDifferenceCents,
        paymentReconciliation.totalPaidCents,
        paymentReconciliation.changeDueCents,
        dto.notes || null,
        cart.itemCount,
        fbrInvoiceNumber,
        fbrQrData,
        orderMode,
        deliveryInfoJson,
        originTerminalId,
        createdOffline ? 1 : 0,
        SyncStatus.PENDING,
        now,
        now
      );

      // 6. Insert Line Items, Update Inventory, and Deplete FEFO/FIFO Batches
      const syncItems: any[] = [];
      for (const item of cart.calculatedItems) {
        const itemId = `item_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        const discountTotalCents = item.lineDiscountCents + item.transactionDiscountAllocatedCents;
        const meta = lineMetadataByLine.get(item.id) || { warrantyDays: 0 };

        // Fetch current stock BEFORE line item insert so stockBeforeQty & stockAfterQty are durably recorded
        let invRow = db.prepare(`
          SELECT id, current_stock FROM inventory_levels
          WHERE store_id = ? AND product_id = ? AND variant_id IS ?
        `).get(resolvedStoreId, item.productId, item.variantId || null) as any;

        const currentStock = invRow ? Number(invRow.current_stock || 0) : 0;
        const newStock = currentStock - item.quantity;

        db.prepare(`
          INSERT INTO sale_items (
            id, sale_id, product_id, variant_id, batch_id, product_name, sku, barcode, quantity,
            unit_cost_cents, unit_price_cents, discount_type, discount_value, discount_cents,
            tax_rate_basis_points, tax_cents, total_cents, notes, serial_number, warranty_days,
            stock_before_qty, stock_after_qty, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          itemId,
          saleId,
          item.productId,
          item.variantId || null,
          item.batchId || null,
          item.name,
          item.sku,
          item.barcode,
          item.quantity,
          item.unitCostCents,
          item.unitPriceCents,
          item.discountType || null,
          item.discountValue || null,
          discountTotalCents,
          item.taxRate?.rateBasisPoints || 0,
          item.taxCents,
          item.totalCents,
          meta.notes || null,
          meta.serialNumber || null,
          meta.warrantyDays || 0,
          currentStock,
          newStock,
          now
        );

        syncItems.push({
          id: itemId,
          saleId,
          productId: item.productId,
          variantId: item.variantId || null,
          batchId: item.batchId || null,
          name: item.name,
          productName: item.name,
          sku: item.sku,
          barcode: item.barcode,
          quantity: item.quantity,
          unitCostCents: item.unitCostCents,
          unitPriceCents: item.unitPriceCents,
          discountType: item.discountType || null,
          discountValue: item.discountValue || null,
          discountCents: discountTotalCents,
          netAmountCents: item.netAmountCents,
          taxRateBasisPoints: item.taxRate?.rateBasisPoints || 0,
          taxCents: item.taxCents,
          totalCents: item.totalCents,
          notes: meta.notes || null,
          serialNumber: meta.serialNumber || null,
          warrantyDays: meta.warrantyDays || 0,
          unit: meta.unit || 'PIECE',
          size: meta.size,
          color: meta.color,
          variantName: meta.variantName,
          fabric: meta.fabric,
          genericFormula: meta.genericFormula,
          strength: meta.strength,
          dosageForm: meta.dosageForm,
          batchNumber: meta.batchNumber,
          expiryDate: meta.expiryDate,
          stockBeforeQty: currentStock,
          stockAfterQty: newStock,
          createdAt: now
        });

        // Update Stock Level
        if (invRow) {
          db.prepare(`
            UPDATE inventory_levels
            SET current_stock = ?, updated_at = ?
            WHERE id = ?
          `).run(newStock, now, invRow.id);
        } else {
          const newInvId = `inv_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
          db.prepare(`
            INSERT INTO inventory_levels (id, store_id, product_id, variant_id, current_stock, reorder_point, reorder_qty, updated_at)
            VALUES (?, ?, ?, ?, ?, 10, 50, ?)
          `).run(
            newInvId,
            resolvedStoreId,
            item.productId,
            item.variantId || null,
            newStock,
            now
          );
        }

        // If variant sold, also decrement parent product aggregate inventory row
        if (item.variantId) {
          db.prepare(`
            UPDATE inventory_levels
            SET current_stock = current_stock - ?, updated_at = ?
            WHERE store_id = ? AND product_id = ? AND variant_id IS NULL
          `).run(item.quantity, now, resolvedStoreId, item.productId);
        }

        // Write Immutable Inventory Movement
        const mov = InventoryEngine.generateSaleMovement(
          resolvedStoreId,
          item.productId,
          item.quantity,
          currentStock,
          item.unitCostCents,
          saleId,
          resolvedUserId,
          item.variantId,
          item.batchId
        );

        db.prepare(`
          INSERT INTO inventory_movements (
            id, store_id, product_id, variant_id, batch_id, type, quantity, balance_after,
            unit_cost_cents, reference_id, reason, user_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          mov.storeId,
          mov.productId,
          mov.variantId || null,
          mov.batchId || null,
          mov.type,
          mov.quantity,
          mov.balanceAfter,
          mov.unitCostCents,
          mov.referenceId || null,
          mov.reason || null,
          mov.userId,
          mov.createdAt
        );

        // Deplete allocated FEFO/FIFO Batches
        const allocations = batchAllocationsByLine.get(item.id);
        if (allocations && allocations.length > 0) {
          for (const alloc of allocations) {
            db.prepare(`
              UPDATE product_batches
              SET remaining_qty = MAX(0, remaining_qty - ?), updated_at = ?
              WHERE id = ?
            `).run(alloc.allocatedQty, now, alloc.batchId);
          }
        } else if (item.batchId) {
          db.prepare(`
            UPDATE product_batches
            SET remaining_qty = MAX(0, remaining_qty - ?), updated_at = ?
            WHERE id = ?
          `).run(item.quantity, now, item.batchId);
        }
      }

      // 7. Insert Payments
      const syncPayments: any[] = [];
      for (const p of dto.payments) {
        const paymentId = `pay_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
        const changeCents = p.method === PaymentMethod.CASH ? paymentReconciliation.changeDueCents : 0;
        db.prepare(`
          INSERT INTO sale_payments (id, sale_id, method, amount_cents, reference_number, change_cents, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          paymentId,
          saleId,
          p.method,
          p.amountCents,
          p.referenceNumber || null,
          changeCents,
          now
        );
        syncPayments.push({
          id: paymentId,
          saleId,
          method: p.method,
          amountCents: p.amountCents,
          referenceNumber: p.referenceNumber || null,
          changeCents,
          createdAt: now
        });
      }

      // 8. Update Customer Udhaar Ledger if Credit Payment used
      if (paymentReconciliation.udhaarAmountCents > 0 && dto.customerId && customerCreditProfile) {
        const newBalance = customerCreditProfile.currentBalanceCents + paymentReconciliation.udhaarAmountCents;
        const cldId = `cld_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;

        db.prepare(`
          UPDATE customers
          SET current_balance_cents = ?, updated_at = ?
          WHERE id = ?
        `).run(newBalance, now, dto.customerId);

        db.prepare(`
          INSERT INTO customer_ledger (
            id, customer_id, store_id, debit_cents, credit_cents, balance_after_cents,
            reference_type, reference_id, notes, user_id, created_at
          ) VALUES (?, ?, ?, ?, 0, ?, 'SALE', ?, ?, ?, ?)
        `).run(
          cldId,
          dto.customerId,
          resolvedStoreId,
          paymentReconciliation.udhaarAmountCents,
          newBalance,
          saleId,
          `Credit Sale ${invoiceNumber}`,
          resolvedUserId,
          now
        );

        db.prepare(`
          INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, created_at, updated_at)
          VALUES (?, 'CUSTOMER_LEDGER', ?, ?, ?, ?, 0, ?, ?)
        `).run(
          `outbox_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
          cldId,
          SyncChangeType.INSERT,
          JSON.stringify({
            id: cldId,
            customerId: dto.customerId,
            storeId: resolvedStoreId,
            debitCents: paymentReconciliation.udhaarAmountCents,
            creditCents: 0,
            balanceAfterCents: newBalance,
            referenceType: 'SALE',
            referenceId: saleId,
            notes: `Credit Sale ${invoiceNumber}`,
            userId: resolvedUserId,
            createdAt: now
          }),
          SyncStatus.PENDING,
          now,
          now
        );
      }

      // 9. Update Cash Session Running Totals
      const netCashAdded = Math.max(0, paymentReconciliation.cashTenderedCents - paymentReconciliation.changeDueCents);
      db.prepare(`
        UPDATE cash_sessions
        SET total_sales_cents = total_sales_cents + ?,
            total_cash_sales_cents = total_cash_sales_cents + ?,
            total_card_sales_cents = total_card_sales_cents + ?,
            total_digital_sales_cents = total_digital_sales_cents + ?,
            total_udhaar_sales_cents = total_udhaar_sales_cents + ?,
            expected_cash_cents = expected_cash_cents + ?,
            updated_at = ?
        WHERE id = ?
      `).run(
        cart.payableCents,
        netCashAdded,
        dto.payments.filter((p) => p.method === PaymentMethod.CARD_1LINK).reduce((sum, p) => sum + p.amountCents, 0),
        dto.payments.filter((p) => [PaymentMethod.JAZZCASH_QR, PaymentMethod.EASYPAISA_QR, PaymentMethod.RAAST].includes(p.method as any)).reduce((sum, p) => sum + p.amountCents, 0),
        paymentReconciliation.udhaarAmountCents,
        netCashAdded,
        now,
        resolvedSessionId
      );

      // 10. Atomically Enqueue Full Sale Payload to Sync Outbox
      db.prepare(`
        INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, created_at, updated_at)
        VALUES (?, 'SALE', ?, ?, ?, ?, 0, ?, ?)
      `).run(
        `outbox_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
        saleId,
        SyncChangeType.INSERT,
        JSON.stringify({
          id: saleId,
          invoiceNumber,
          storeId: resolvedStoreId,
          registerId: dto.registerId || 'REG-01',
          sessionId: resolvedSessionId,
          userId: resolvedUserId,
          customerId: dto.customerId || null,
          status: SaleStatus.COMPLETED,
          subtotalCents: cart.grossSubtotalCents,
          discountCents: cart.totalDiscountCents,
          taxCents: cart.totalTaxCents,
          posChargesCents: cart.totalPosChargesCents,
          appliedCharges: cart.appliedCharges,
          totalCents: cart.payableCents,
          roundedCents: cart.cashRoundingDifferenceCents,
          paidCents: paymentReconciliation.totalPaidCents,
          changeCents: paymentReconciliation.changeDueCents,
          notes: dto.notes || null,
          itemsCount: cart.itemCount,
          fbrInvoiceNumber,
          fbrQrData,
          orderMode,
          deliveryInfo: Object.keys(mergedDeliveryMeta).length > 0 ? mergedDeliveryMeta : null,
          tableId: dto.tableId || mergedDeliveryMeta.tableId || null,
          tableNumber: dto.tableNumber || mergedDeliveryMeta.tableNumber || null,
          waiterId: dto.waiterId || mergedDeliveryMeta.waiterId || null,
          waiterName: dto.waiterName || mergedDeliveryMeta.waiterName || null,
          kotOrderId: dto.kotOrderId || mergedDeliveryMeta.kotOrderId || null,
          items: syncItems,
          payments: syncPayments,
          originTerminalId,
          createdOffline,
          deductStockOnReplay: true,
          createdAt: now,
          updatedAt: now
        }),
        SyncStatus.PENDING,
        now,
        now
      );

      const createdSale: Sale = {
        id: saleId,
        invoiceNumber,
        storeId: resolvedStoreId,
        registerId: dto.registerId || 'REG-01',
        sessionId: resolvedSessionId,
        userId: resolvedUserId,
        customerId: dto.customerId,
        status: SaleStatus.COMPLETED,
        subtotalCents: cart.grossSubtotalCents,
        discountCents: cart.totalDiscountCents,
        taxCents: cart.totalTaxCents,
        posChargesCents: cart.totalPosChargesCents,
        appliedCharges: cart.appliedCharges,
        totalCents: cart.payableCents,
        roundedCents: cart.cashRoundingDifferenceCents,
        paidCents: paymentReconciliation.totalPaidCents,
        changeCents: paymentReconciliation.changeDueCents,
        notes: dto.notes,
        itemsCount: cart.itemCount,
        fbrInvoiceNumber: fbrInvoiceNumber || undefined,
        fbrQrData: fbrQrData || undefined,
        orderMode,
        deliveryInfo: Object.keys(mergedDeliveryMeta).length > 0 ? mergedDeliveryMeta : undefined,
        tableId: dto.tableId || mergedDeliveryMeta.tableId || undefined,
        tableNumber: dto.tableNumber || mergedDeliveryMeta.tableNumber || undefined,
        waiterId: dto.waiterId || mergedDeliveryMeta.waiterId || undefined,
        waiterName: dto.waiterName || mergedDeliveryMeta.waiterName || undefined,
        kotOrderId: dto.kotOrderId || mergedDeliveryMeta.kotOrderId || undefined,
        items: syncItems as any,
        payments: syncPayments as any,
        syncStatus: SyncStatus.PENDING,
        createdAt: now,
        updatedAt: now
      };

      return {
        sale: createdSale,
        changeDueCents: paymentReconciliation.changeDueCents
      };
    });
  }

  public findById(saleId: string): Sale | null {
    const row = this.dbManager.getRawDb().prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as any;
    if (!row) return null;
    return this.mapSaleRow(row);
  }

  public getSaleDetails(saleId: string): any | null {
    const db = this.dbManager.getRawDb();
    const saleRow = db.prepare(`
      SELECT s.*, u.full_name as user_name, c.name as customer_name, c.phone as customer_phone
      FROM sales s
      LEFT JOIN users u ON s.user_id = u.id
      LEFT JOIN customers c ON s.customer_id = c.id
      WHERE s.id = ?
    `).get(saleId) as any;

    if (!saleRow) return null;

    const items = db.prepare(`
      SELECT si.*, COALESCE(si.product_name, p.name) as resolved_product_name,
             COALESCE(pv.sku, si.sku, p.sku) as product_sku,
             COALESCE(pv.barcode, si.barcode, p.barcode) as product_barcode,
             p.unit as product_unit, p.fabric as product_fabric,
             p.description as product_description,
             pv.attributes_json as variant_attributes_json, pv.variant_name as variant_label,
             pb.batch_number as batch_number, pb.expiry_date as batch_expiry_date
      FROM sale_items si
      LEFT JOIN products p ON si.product_id = p.id
      LEFT JOIN product_variants pv ON si.variant_id = pv.id
      LEFT JOIN product_batches pb ON si.batch_id = pb.id
      WHERE si.sale_id = ?
    `).all(saleId) as any[];

    const payments = db.prepare(`
      SELECT * FROM sale_payments
      WHERE sale_id = ?
    `).all(saleId) as any[];

    return {
      ...this.mapSaleRow(saleRow),
      userName: saleRow.user_name,
      customerName: saleRow.customer_name,
      customerPhone: saleRow.customer_phone,
      items: items.map((it) => {
        let parsedSize: string | undefined = undefined;
        let parsedColor: string | undefined = undefined;
        try {
          if (it.variant_attributes_json) {
            const attrs = JSON.parse(it.variant_attributes_json);
            parsedSize = attrs?.size || undefined;
            parsedColor = attrs?.color || undefined;
          }
        } catch { /* ignore */ }
        if (!parsedSize && !parsedColor && typeof it.variant_label === 'string' && it.variant_label.includes('/')) {
          const parts = it.variant_label.split('/').map((s: string) => s.trim());
          parsedSize = parts[0] || undefined;
          parsedColor = parts[1] || undefined;
        }
        return {
          id: it.id,
          productId: it.product_id,
          variantId: it.variant_id,
          batchId: it.batch_id,
          name: it.resolved_product_name,
          sku: it.product_sku,
          barcode: it.product_barcode,
          quantity: it.quantity,
          unitPriceCents: it.unit_price_cents,
          unitCostCents: it.unit_cost_cents,
          discountCents: it.discount_cents,
          netAmountCents: Math.round(it.unit_price_cents * it.quantity) - (it.discount_cents || 0),
          taxRateBasisPoints: it.tax_rate_basis_points || 0,
          taxCents: it.tax_cents,
          totalCents: it.total_cents,
          notes: it.notes || undefined,
          serialNumber: it.serial_number || undefined,
          warrantyDays: it.warranty_days || 0,
          unit: it.product_unit || 'PIECE',
          size: parsedSize,
          color: parsedColor,
          variantName: it.variant_label || undefined,
          fabric: it.product_fabric || undefined,
          genericFormula: it.product_description || undefined,
          batchNumber: it.batch_number || undefined,
          expiryDate: it.batch_expiry_date || undefined
        };
      }),
      payments: payments.map((p) => ({
        id: p.id,
        method: p.method,
        amountCents: p.amount_cents,
        changeCents: p.change_cents || 0,
        referenceNumber: p.reference_number
      }))
    };
  }

  public searchSalesHistory(filters?: { storeId?: string; query?: string; startDate?: string; endDate?: string; status?: string; limit?: number }): any[] {
    const db = this.dbManager.getRawDb();
    let sql = `
      SELECT s.*, u.full_name as user_name, c.name as customer_name
      FROM sales s
      LEFT JOIN users u ON s.user_id = u.id
      LEFT JOIN customers c ON s.customer_id = c.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (filters?.storeId) {
      sql += ` AND s.store_id = ?`;
      params.push(filters.storeId);
    }

    if (filters?.query && filters.query.trim()) {
      const q = `%${filters.query.trim()}%`;
      sql += ` AND (s.invoice_number LIKE ? OR s.fbr_invoice_number LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR s.notes LIKE ? OR s.delivery_info_json LIKE ? OR s.order_mode LIKE ?)`;
      params.push(q, q, q, q, q, q, q);
    }

    if (filters?.startDate) {
      sql += ` AND s.created_at >= ?`;
      params.push(filters.startDate);
    }

    if (filters?.endDate) {
      sql += ` AND s.created_at <= ?`;
      params.push(filters.endDate);
    }

    if (filters?.status && filters.status !== 'ALL') {
      sql += ` AND s.status = ?`;
      params.push(filters.status);
    }

    sql += ` ORDER BY s.created_at DESC LIMIT ?`;
    params.push(filters?.limit || 100);

    const rows = db.prepare(sql).all(...params) as any[];
    return rows.map((r) => ({
      ...this.mapSaleRow(r),
      userName: r.user_name,
      customerName: r.customer_name
    }));
  }

  /**
   * ATOMIC SALE REFUND WORKFLOW
   */
  public refundSale(dto: {
    saleId: string;
    userId: string;
    items: { saleItemId: string; productId: string; variantId?: string; batchId?: string; quantity: number; restock: boolean }[];
    refundMethod: PaymentMethod;
    reason: string;
  }): { refundedSale: Sale; totalRefundedCents: number } {
    return this.dbManager.runTransaction<{ refundedSale: Sale; totalRefundedCents: number }>((db) => {
      const now = new Date().toISOString();
      const saleRow = db.prepare('SELECT * FROM sales WHERE id = ?').get(dto.saleId) as any;
      if (!saleRow) throw new Error(`Sale not found for ID: ${dto.saleId}`);
      if (saleRow.status === 'REFUNDED') throw new Error('This sale has already been fully refunded.');

      const resolvedUserId = (dto.userId && db.prepare('SELECT id FROM users WHERE id = ?').get(dto.userId) as any)?.id
        || saleRow.user_id
        || (db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id;

      let totalRefundCents = 0;

      // 1. Process returned items
      for (const ret of dto.items) {
        const itemRow = db.prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?').get(ret.saleItemId, dto.saleId) as any;
        if (!itemRow) throw new Error(`Sale line item not found: ${ret.saleItemId}`);

        const itemRefund = Math.round((itemRow.total_cents / itemRow.quantity) * ret.quantity);
        totalRefundCents += itemRefund;

        // Restock inventory if requested
        if (ret.restock) {
          let invRow = db.prepare(`
            SELECT * FROM inventory_levels
            WHERE store_id = ? AND product_id = ? AND variant_id IS ?
          `).get(saleRow.store_id, ret.productId, ret.variantId || null) as any;

          if (invRow) {
            const newStock = invRow.current_stock + ret.quantity;
            db.prepare('UPDATE inventory_levels SET current_stock = ?, updated_at = ? WHERE id = ?').run(newStock, now, invRow.id);
            if (ret.variantId) {
              db.prepare(`
                UPDATE inventory_levels
                SET current_stock = current_stock + ?, updated_at = ?
                WHERE store_id = ? AND product_id = ? AND variant_id IS NULL
              `).run(ret.quantity, now, saleRow.store_id, ret.productId);
            }

            // Log movement
            db.prepare(`
              INSERT INTO inventory_movements (
                id, store_id, product_id, variant_id, batch_id, type, quantity,
                balance_after, unit_cost_cents, reference_id, reason, user_id, created_at
              ) VALUES (?, ?, ?, ?, ?, 'RETURN', ?, ?, ?, ?, ?, ?, ?)
            `).run(
              `mov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
              saleRow.store_id,
              ret.productId,
              ret.variantId || null,
              ret.batchId || null,
              ret.quantity,
              newStock,
              itemRow.unit_cost_cents,
              saleRow.invoice_number,
              dto.reason || 'Sale item returned & restocked',
              resolvedUserId,
              now
            );
          }

          // Restore pharmacy batch remaining_qty if applicable
          if (ret.batchId) {
            db.prepare(`
              UPDATE product_batches
              SET remaining_qty = remaining_qty + ?, updated_at = ?
              WHERE id = ?
            `).run(ret.quantity, now, ret.batchId);
          }
        }
      }

      // 2. Determine new sale status & revoke Ed25519 anti-forgery invoice seal if fully refunded
      const newStatus = totalRefundCents >= saleRow.total_cents ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
      db.prepare('UPDATE sales SET status = ?, updated_at = ? WHERE id = ?').run(newStatus, now, dto.saleId);
      if (newStatus === 'REFUNDED') {
        try {
          db.prepare(`UPDATE invoice_signatures SET is_revoked = 1 WHERE doc_kind = 'SALE' AND ref_id = ?`).run(dto.saleId);
          const revokedSig = db
            .prepare(`SELECT * FROM invoice_signatures WHERE doc_kind = 'SALE' AND ref_id = ? LIMIT 1`)
            .get(dto.saleId) as any;
          if (revokedSig) {
            db.prepare(`
              INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
              VALUES (?, 'INVOICE_SIGNATURE', ?, 'UPDATE', ?, ?, 0, NULL, ?, ?)
            `).run(
              `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
              revokedSig.id,
              JSON.stringify({
                id: revokedSig.id,
                storeId: revokedSig.store_id,
                docKind: revokedSig.doc_kind,
                refId: revokedSig.ref_id,
                invoiceNumber: revokedSig.invoice_number,
                keyId: revokedSig.key_id,
                publicKeyRawBase64Url: revokedSig.public_key_raw_b64url,
                prevChainHash: revokedSig.prev_chain_hash,
                chainHash: revokedSig.chain_hash,
                payloadSha256: revokedSig.payload_sha256,
                sealCode: revokedSig.seal_code,
                compactToken: revokedSig.compact_token,
                isRevoked: true,
                signedAt: revokedSig.signed_at
              }),
              SyncStatus.PENDING,
              now,
              now
            );
          }
          // Restore any SOLD serials on this invoice back to RETURNED/IN_STOCK when restocked
          if (dto.items.some((i) => i.restock)) {
            db.prepare(`
              UPDATE product_serials SET status = 'IN_STOCK', sale_id = NULL, warranty_expires_at = NULL, updated_at = ?
              WHERE sale_id = ?
            `).run(now, dto.saleId);
          }
        } catch {
          // Optional if running against minimal legacy schema
        }
      }

      // 3. If original sale was on Udhaar / Customer Credit, reduce customer balance & insert credit ledger
      if (saleRow.customer_id) {
        const cust = db.prepare('SELECT current_balance_cents FROM customers WHERE id = ?').get(saleRow.customer_id) as any;
        if (cust) {
          const newCustBal = Math.max(0, cust.current_balance_cents - totalRefundCents);
          db.prepare('UPDATE customers SET current_balance_cents = ?, updated_at = ? WHERE id = ?').run(newCustBal, now, saleRow.customer_id);

          db.prepare(`
            INSERT INTO customer_ledger (
              id, customer_id, store_id, debit_cents, credit_cents, balance_after_cents,
              reference_type, reference_id, notes, user_id, created_at
            ) VALUES (?, ?, ?, 0, ?, ?, 'ADJUSTMENT', ?, ?, ?, ?)
          `).run(
            `cld_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
            saleRow.customer_id,
            saleRow.store_id,
            totalRefundCents,
            newCustBal,
            saleRow.invoice_number,
            `Refund Adjustment: ${dto.reason}`,
            resolvedUserId,
            now
          );
        }
      }

      // 4. Enqueue Sync Outbox (with items so stock restocks on peers)
      db.prepare(`
        INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
        VALUES (?, 'REFUND', ?, ?, ?, ?, 0, NULL, ?, ?)
      `).run(
        `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
        dto.saleId,
        SyncChangeType.UPDATE,
        JSON.stringify({
          saleId: dto.saleId,
          newStatus,
          totalRefundCents,
          reason: dto.reason,
          items: dto.items
        }),
        SyncStatus.PENDING,
        now,
        now
      );

      const updatedSale = this.findById(dto.saleId)!;
      return { refundedSale: updatedSale, totalRefundedCents: totalRefundCents };
    });
  }

  private mapSaleRow(row: any): Sale {
    let appliedCharges: any[] = [];
    try {
      if (row.charges_json) {
        const parsed = JSON.parse(row.charges_json);
        if (Array.isArray(parsed)) appliedCharges = parsed;
      }
    } catch {
      appliedCharges = [];
    }

    let deliveryInfo: Record<string, any> | undefined = undefined;
    try {
      if (row.delivery_info_json) {
        const parsed = JSON.parse(row.delivery_info_json);
        if (parsed && typeof parsed === 'object') deliveryInfo = parsed;
      }
    } catch {
      deliveryInfo = undefined;
    }

    // Fallback extraction from notes for legacy table sales like "Table 01 Settlement (...)"
    let parsedTableNumber: string | undefined = deliveryInfo?.tableNumber || undefined;
    if (!parsedTableNumber && typeof row.notes === 'string') {
      const m = row.notes.match(/\b(Table\s*[-#]?\s*[A-Za-z0-9]+)\b/i);
      if (m) parsedTableNumber = m[1];
    }

    return {
      id: row.id,
      invoiceNumber: row.invoice_number,
      storeId: row.store_id,
      registerId: row.register_id,
      sessionId: row.session_id,
      userId: row.user_id,
      customerId: row.customer_id,
      status: row.status,
      subtotalCents: row.subtotal_cents,
      discountCents: row.discount_cents,
      taxCents: row.tax_cents,
      posChargesCents: row.pos_charges_cents || 0,
      appliedCharges,
      totalCents: row.total_cents,
      roundedCents: row.rounded_cents,
      paidCents: row.paid_cents,
      changeCents: row.change_cents,
      notes: row.notes,
      itemsCount: row.items_count,
      fbrInvoiceNumber: row.fbr_invoice_number || undefined,
      fbrQrData: row.fbr_qr_data || undefined,
      orderMode: row.order_mode || 'WALK_IN',
      deliveryInfo,
      tableId: deliveryInfo?.tableId || undefined,
      tableNumber: parsedTableNumber,
      waiterId: deliveryInfo?.waiterId || undefined,
      waiterName: deliveryInfo?.waiterName || undefined,
      kotOrderId: deliveryInfo?.kotOrderId || undefined,
      salesmanId: deliveryInfo?.salesmanId || undefined,
      salesmanName: deliveryInfo?.salesmanName || undefined,
      cashierId: deliveryInfo?.cashierId || undefined,
      cashierName: deliveryInfo?.cashierName || undefined,
      draftSaleId: deliveryInfo?.draftSaleId || undefined,
      draftNumber: deliveryInfo?.draftNumber || undefined,
      syncStatus: row.sync_status,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}

