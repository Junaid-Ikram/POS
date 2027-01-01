import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { PaymentMethod, SyncStatus } from '../../../shared-types/src/index.ts';
import type { InventoryRepository } from './inventory.repository.ts';
import type { SaleRepository } from './sale.repository.ts';

/**
 * SQLite + Multi-Terminal Sync Repository for Operational Modules:
 * 1. Restaurant Floors, Tables, Live KOTs, Split/Merge Bills & Table Settlement
 * 2. Purchasing Vendors/Suppliers, Purchase Orders & GRN Stock Receiving
 * 3. Cross-Terminal Parked / Held Sales Carts
 */
export class OperationsRepository {
  private db: DatabaseSync;
  private invRepo: InventoryRepository;
  private saleRepo: SaleRepository;

  constructor(db: DatabaseSync, invRepo: InventoryRepository, saleRepo: SaleRepository) {
    this.db = db;
    this.invRepo = invRepo;
    this.saleRepo = saleRepo;
  }

  private resolveStoreId(storeId?: string): string {
    if (storeId) {
      const exists = this.db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as any;
      if (exists?.id) return exists.id;
    }
    const latest = this.db.prepare('SELECT id FROM stores ORDER BY created_at DESC LIMIT 1').get() as any;
    return latest?.id || storeId || 'store_default';
  }

  private resolveUserId(storeId: string, userId?: string): string {
    if (userId) {
      const exists = this.db.prepare('SELECT id FROM users WHERE id = ?').get(userId) as any;
      if (exists?.id) return exists.id;
    }
    return (
      (this.db.prepare('SELECT id FROM users WHERE store_id = ? ORDER BY is_active DESC LIMIT 1').get(storeId) as any)?.id ||
      (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id ||
      userId ||
      'usr_system'
    );
  }

  private enqueueOutbox(entityType: string, entityId: string, changeType: string, payload: any, now: string): void {
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      entityType,
      entityId,
      changeType,
      JSON.stringify(payload),
      SyncStatus.PENDING,
      now,
      now
    );
  }

  // =============================================================
  // 1. RESTAURANT FLOORS, TABLES & LIVE KOT QUEUE
  // =============================================================

  public getFloors(storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(
      `SELECT * FROM restaurant_floors WHERE store_id = ? AND is_active = 1 ORDER BY sort_order ASC, created_at ASC`
    ).all(sid) as any[];
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      name: r.name,
      sortOrder: r.sort_order,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public createFloor(name: string, storeId?: string): any {
    const sid = this.resolveStoreId(storeId);
    const id = `flr_${crypto.randomUUID().replace(/-/g, '').substring(0, 12)}`;
    const now = new Date().toISOString();
    const count = (this.db.prepare('SELECT COUNT(*) as cnt FROM restaurant_floors WHERE store_id = ?').get(sid) as any)?.cnt || 0;

    this.db.prepare(`
      INSERT INTO restaurant_floors (id, store_id, name, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(id, sid, name.trim(), count, now, now);

    const floor = { id, storeId: sid, name: name.trim(), sortOrder: count, isActive: true, createdAt: now, updatedAt: now };
    this.enqueueOutbox('RESTAURANT_FLOOR', id, 'UPSERT', floor, now);
    return floor;
  }

  public deleteFloor(floorId: string): boolean {
    const now = new Date().toISOString();
    const row = this.db.prepare('SELECT store_id FROM restaurant_floors WHERE id = ?').get(floorId) as any;
    this.db.prepare('UPDATE restaurant_floors SET is_active = 0, updated_at = ? WHERE id = ?').run(now, floorId);
    this.db.prepare('UPDATE restaurant_tables SET is_active = 0, updated_at = ? WHERE floor_id = ?').run(now, floorId);
    this.enqueueOutbox('RESTAURANT_FLOOR', floorId, 'DELETE', { id: floorId, storeId: row?.store_id, isActive: false, updatedAt: now }, now);
    return true;
  }

  public getTables(floorId?: string, storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    let sql = `SELECT * FROM restaurant_tables WHERE store_id = ? AND is_active = 1`;
    const params: any[] = [sid];
    if (floorId && floorId !== 'ALL') {
      sql += ` AND floor_id = ?`;
      params.push(floorId);
    }
    sql += ` ORDER BY number ASC`;

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapTableRow(r));
  }

  public createTable(dto: { id?: string; floorId: string; number?: string; tableNumber?: string; capacity?: number; seats?: number; storeId?: string }): any {
    const sid = this.resolveStoreId(dto.storeId);
    const tblNum = (dto.number || dto.tableNumber || 'Table 01').trim();
    const cap = Number(dto.capacity || dto.seats || 4);
    const now = new Date().toISOString();

    if (dto.id) {
      const existing = this.db.prepare('SELECT id FROM restaurant_tables WHERE id = ?').get(dto.id) as any;
      if (existing) {
        this.db.prepare(`
          UPDATE restaurant_tables
          SET floor_id = COALESCE(?, floor_id), number = ?, capacity = ?, updated_at = ?
          WHERE id = ?
        `).run(dto.floorId || null, tblNum, cap, now, dto.id);
        const updated = this.mapTableRow(this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(dto.id));
        this.enqueueOutbox('RESTAURANT_TABLE', dto.id, 'UPSERT', updated, now);
        return updated;
      }
    }

    const id = dto.id || `tbl_${crypto.randomUUID().replace(/-/g, '').substring(0, 12)}`;
    this.db.prepare(`
      INSERT INTO restaurant_tables (
        id, store_id, floor_id, number, capacity, status, active_order_id, guest_count, waiter_name, seated_at, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'AVAILABLE', NULL, NULL, NULL, NULL, 1, ?, ?)
    `).run(id, sid, dto.floorId, tblNum, cap, now, now);

    const created = this.mapTableRow(this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(id));
    this.enqueueOutbox('RESTAURANT_TABLE', id, 'UPSERT', created, now);
    return created;
  }

  public updateTableStatus(tableId: string, status: string): any {
    const now = new Date().toISOString();
    if (status === 'AVAILABLE') {
      // Also mark any open KOT tickets for this table as SETTLED so Chef KDS clears automatically!
      const openKots = this.db.prepare(
        `SELECT id FROM kot_orders WHERE table_id = ? AND status NOT IN ('SETTLED', 'CANCELLED')`
      ).all(tableId) as any[];
      for (const k of openKots) {
        this.db.prepare(`UPDATE kot_orders SET status = 'SETTLED', updated_at = ? WHERE id = ?`).run(now, k.id);
        const settledKot = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(k.id));
        if (settledKot) this.enqueueOutbox('RESTAURANT_KOT', k.id, 'UPSERT', settledKot, now);
      }

      this.db.prepare(`
        UPDATE restaurant_tables
        SET status = 'AVAILABLE', active_order_id = NULL, guest_count = NULL, waiter_name = NULL, seated_at = NULL, merged_with_table_id = NULL, updated_at = ?
        WHERE id = ?
      `).run(now, tableId);
    } else {
      this.db.prepare(`UPDATE restaurant_tables SET status = ?, updated_at = ? WHERE id = ?`).run(status, now, tableId);
    }
    const updated = this.mapTableRow(this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(tableId));
    if (updated) this.enqueueOutbox('RESTAURANT_TABLE', tableId, 'UPSERT', updated, now);
    return updated;
  }

  public deleteTable(tableId: string): boolean {
    const now = new Date().toISOString();
    const row = this.db.prepare('SELECT store_id FROM restaurant_tables WHERE id = ?').get(tableId) as any;
    this.db.prepare('UPDATE restaurant_tables SET is_active = 0, updated_at = ? WHERE id = ?').run(now, tableId);
    this.enqueueOutbox('RESTAURANT_TABLE', tableId, 'DELETE', { id: tableId, storeId: row?.store_id, isActive: false, updatedAt: now }, now);
    return true;
  }

  public getActiveKOTs(storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT * FROM kot_orders
      WHERE store_id = ? AND status NOT IN ('SETTLED', 'COMPLETED', 'SERVED', 'CANCELLED')
      ORDER BY created_at ASC
    `).all(sid) as any[];
    return rows.map((r) => this.mapKotRow(r));
  }

  public getKOTHistory(storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT * FROM kot_orders
      WHERE store_id = ?
      ORDER BY created_at DESC
      LIMIT 200
    `).all(sid) as any[];
    return rows.map((r) => this.mapKotRow(r));
  }

  public updateKOTStatus(orderId: string, status: string): any {
    const row = this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(orderId) as any;
    if (!row) throw new Error('KOT order not found.');
    const now = new Date().toISOString();
    let existingMeta: any = {};
    try {
      if (row.delivery_info_json) existingMeta = JSON.parse(row.delivery_info_json);
    } catch { /* ignore */ }

    const normalizedNextItemStatus =
      status === 'SERVED'
        ? 'SERVED'
        : status === 'READY_FOR_PICKUP' || status === 'READY' || status === 'COMPLETED'
          ? 'READY'
          : status === 'PREPARING'
            ? 'PREPARING'
            : null;

    const items = JSON.parse(row.items_json || '[]').map((it: any) => {
      if (status === 'SERVED') {
        return { ...it, status: 'SERVED', servedAt: it.servedAt || now };
      }
      if (status === 'READY_FOR_PICKUP' || status === 'READY' || status === 'COMPLETED') {
        return it.status === 'SERVED' ? it : { ...it, status: 'READY', readyAt: it.readyAt || now };
      }
      if (status === 'PREPARING') {
        return it.status === 'SERVED' || it.status === 'READY' ? it : { ...it, status: 'PREPARING' };
      }
      return normalizedNextItemStatus ? { ...it, status: normalizedNextItemStatus } : it;
    });

    const updatedMeta = {
      ...existingMeta,
      ...(status === 'READY_FOR_PICKUP' || status === 'READY' ? { readyAt: now } : {}),
      ...(status === 'SERVED' ? { servedAt: now } : {}),
      ...(status === 'BILL_REQUESTED' ? { billRequestedAt: now } : {})
    };

    this.db.prepare(`
      UPDATE kot_orders SET status = ?, items_json = ?, delivery_info_json = ?, updated_at = ? WHERE id = ?
    `).run(status, JSON.stringify(items), JSON.stringify(updatedMeta), now, orderId);

    // Keep table status synchronized when waiter requests bill
    if (status === 'BILL_REQUESTED' && row.table_id) {
      this.db.prepare(`UPDATE restaurant_tables SET status = 'BILLING', updated_at = ? WHERE id = ?`).run(now, row.table_id);
      const updatedTbl = this.mapTableRow(this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(row.table_id));
      if (updatedTbl) this.enqueueOutbox('RESTAURANT_TABLE', row.table_id, 'UPSERT', updatedTbl, now);
    }

    const updated = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(orderId));
    this.enqueueOutbox('RESTAURANT_KOT', orderId, 'UPSERT', updated, now);
    return updated;
  }

  public getTableOrder(tableId: string): any | null {
    const tbl = this.db.prepare('SELECT active_order_id FROM restaurant_tables WHERE id = ?').get(tableId) as any;
    if (tbl?.active_order_id) {
      const kot = this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(tbl.active_order_id) as any;
      if (kot && kot.status !== 'SETTLED') return this.mapKotRow(kot);
    }
    const fallback = this.db.prepare(
      `SELECT * FROM kot_orders WHERE table_id = ? AND status NOT IN ('SETTLED', 'CANCELLED') ORDER BY created_at DESC LIMIT 1`
    ).get(tableId) as any;
    return fallback ? this.mapKotRow(fallback) : null;
  }

  public openTableOrder(dto: {
    tableId: string;
    waiterId?: string;
    waiterName?: string;
    guestCount?: number;
    orderMode?: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';
    deliveryInfo?: any;
    notes?: string;
    items: any[];
    storeId?: string;
  }): any {
    const tbl = this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(dto.tableId) as any;
    const sid = this.resolveStoreId(dto.storeId || tbl?.store_id);
    const now = new Date().toISOString();
    const tableNum = tbl?.number || dto.orderMode || 'COUNTER';

    const existingOpen = dto.tableId ? this.getTableOrder(dto.tableId) : null;
    const orderId = existingOpen?.id || `kot_${crypto.randomUUID().replace(/-/g, '').substring(0, 12)}`;
    const prevItems: any[] = existingOpen?.items || [];

    // Preserve already-cooked/served status on previously punched quantities; only mark newly added delta quantities as PENDING for the Chef!
    const kotItems = (dto.items || []).map((it: any, idx: number) => {
      const prevMatch = prevItems.find((pi) => pi.productId === it.productId && (pi.notes || '') === (it.notes || ''))
        || prevItems.find((pi) => pi.productId === it.productId);
      const nextQty = Number(it.quantity || 1);
      const prevQty = prevMatch ? Number(prevMatch.quantity || 0) : 0;
      const addedQty = Math.max(0, nextQty - prevQty);
      const itemStatus =
        !prevMatch || addedQty > 0
          ? 'PENDING'
          : (prevMatch.status || it.status || 'PENDING');

      return {
        id: it.id || prevMatch?.id || `ki_${Date.now()}_${idx}`,
        productId: it.productId,
        name: it.name,
        quantity: nextQty,
        newlyAddedQty: prevMatch && addedQty > 0 ? addedQty : undefined,
        unitPriceCents: Number(it.unitPriceCents || 0),
        totalCents: Number(it.totalCents || Math.round(nextQty * Number(it.unitPriceCents || 0))),
        notes: it.notes || '',
        status: itemStatus,
        createdAt: prevMatch?.createdAt || now
      };
    });

    const deliveryMeta = {
      ...(dto.deliveryInfo || existingOpen?.deliveryInfo || {}),
      ...(dto.notes !== undefined ? { notes: dto.notes } : {})
    };

    if (existingOpen) {
      this.db.prepare(`
        UPDATE kot_orders
        SET items_json = ?, status = 'SENT_TO_KITCHEN', waiter_id = COALESCE(?, waiter_id), waiter_name = COALESCE(?, waiter_name),
            guest_count = COALESCE(?, guest_count), order_mode = COALESCE(?, order_mode), delivery_info_json = ?, updated_at = ?
        WHERE id = ?
      `).run(
        JSON.stringify(kotItems),
        dto.waiterId || null,
        dto.waiterName || null,
        dto.guestCount ? Number(dto.guestCount) : null,
        dto.orderMode || null,
        Object.keys(deliveryMeta).length > 0 ? JSON.stringify(deliveryMeta) : null,
        now,
        orderId
      );
    } else {
      this.db.prepare(`
        INSERT INTO kot_orders (
          id, store_id, table_id, table_number, order_mode, waiter_id, waiter_name, guest_count, status, items_json, delivery_info_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SENT_TO_KITCHEN', ?, ?, ?, ?)
      `).run(
        orderId,
        sid,
        dto.tableId,
        tableNum,
        dto.orderMode || 'DINE_IN',
        dto.waiterId || null,
        dto.waiterName || 'Staff',
        Number(dto.guestCount || 1),
        JSON.stringify(kotItems),
        Object.keys(deliveryMeta).length > 0 ? JSON.stringify(deliveryMeta) : null,
        now,
        now
      );
    }

    if (tbl) {
      const nextTableStatus = tbl.status === 'BILLING' ? 'OCCUPIED' : 'OCCUPIED';
      this.db.prepare(`
        UPDATE restaurant_tables
        SET status = ?, active_order_id = ?, guest_count = COALESCE(?, guest_count, 1), waiter_name = COALESCE(?, waiter_name, 'Staff'), seated_at = COALESCE(seated_at, ?), updated_at = ?
        WHERE id = ?
      `).run(nextTableStatus, orderId, dto.guestCount ? Number(dto.guestCount) : null, dto.waiterName || null, now, now, dto.tableId);
      const updatedTable = this.mapTableRow(this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(dto.tableId));
      this.enqueueOutbox('RESTAURANT_TABLE', dto.tableId, 'UPSERT', updatedTable, now);
    }

    const createdOrder = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(orderId));
    this.enqueueOutbox('RESTAURANT_KOT', orderId, 'UPSERT', createdOrder, now);
    return createdOrder;
  }

  public addItemsToTable(tableId: string, items: any[]): any {
    const existing = this.getTableOrder(tableId);
    if (!existing) {
      throw new Error('No active order found on this table.');
    }
    const now = new Date().toISOString();
    const appended = items.map((it: any, idx: number) => ({
      id: it.id || `ki_${Date.now()}_${idx}`,
      productId: it.productId,
      name: it.name,
      quantity: Number(it.quantity || 1),
      unitPriceCents: Number(it.unitPriceCents || 0),
      notes: it.notes || '',
      status: 'PENDING',
      createdAt: now
    }));
    const mergedItems = [...existing.items, ...appended];

    this.db.prepare(`
      UPDATE kot_orders SET items_json = ?, status = 'OPEN', updated_at = ? WHERE id = ?
    `).run(JSON.stringify(mergedItems), now, existing.id);

    const updatedOrder = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(existing.id));
    this.enqueueOutbox('RESTAURANT_KOT', existing.id, 'UPSERT', updatedOrder, now);
    return updatedOrder;
  }

  public updateKOTItemStatus(orderId: string, itemId: string, newStatus: string): any {
    const row = this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(orderId) as any;
    if (!row) throw new Error('KOT order not found.');
    const now = new Date().toISOString();
    const items = JSON.parse(row.items_json || '[]').map((it: any) =>
      it.id === itemId ? { ...it, status: newStatus } : it
    );
    const allDone = items.length > 0 && items.every((i: any) => i.status === 'READY' || i.status === 'SERVED');
    const orderStatus = allDone ? 'READY' : row.status;

    this.db.prepare(`
      UPDATE kot_orders SET items_json = ?, status = ?, updated_at = ? WHERE id = ?
    `).run(JSON.stringify(items), orderStatus, now, orderId);

    const updated = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(orderId));
    this.enqueueOutbox('RESTAURANT_KOT', orderId, 'UPSERT', updated, now);
    return updated;
  }

  public markOrderReady(orderId: string): any {
    const row = this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(orderId) as any;
    if (!row) throw new Error('KOT order not found.');
    const now = new Date().toISOString();
    const items = JSON.parse(row.items_json || '[]').map((it: any) => ({ ...it, status: 'READY' }));

    this.db.prepare(`
      UPDATE kot_orders SET items_json = ?, status = 'READY', updated_at = ? WHERE id = ?
    `).run(JSON.stringify(items), now, orderId);

    const updated = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(orderId));
    this.enqueueOutbox('RESTAURANT_KOT', orderId, 'UPSERT', updated, now);
    return updated;
  }

  public mergeTables(sourceTableId: string, targetTableId: string): any {
    if (sourceTableId === targetTableId) throw new Error('Cannot merge a table with itself.');
    const sourceOrder = this.getTableOrder(sourceTableId);
    const targetOrder = this.getTableOrder(targetTableId);
    if (!sourceOrder) throw new Error('Source table has no active bill to merge.');

    const now = new Date().toISOString();
    let finalOrder: any;

    if (targetOrder) {
      const combinedItems = [...targetOrder.items, ...sourceOrder.items];
      const combinedGuests = (targetOrder.guestCount || 1) + (sourceOrder.guestCount || 1);
      this.db.prepare(`
        UPDATE kot_orders SET items_json = ?, guest_count = ?, updated_at = ? WHERE id = ?
      `).run(JSON.stringify(combinedItems), combinedGuests, now, targetOrder.id);

      this.db.prepare(`UPDATE kot_orders SET status = 'CANCELLED', updated_at = ? WHERE id = ?`).run(now, sourceOrder.id);
      this.enqueueOutbox('RESTAURANT_KOT', sourceOrder.id, 'UPSERT', { ...sourceOrder, status: 'CANCELLED', updatedAt: now }, now);

      finalOrder = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(targetOrder.id));
      this.enqueueOutbox('RESTAURANT_KOT', targetOrder.id, 'UPSERT', finalOrder, now);
    } else {
      const targetTbl = this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(targetTableId) as any;
      this.db.prepare(`
        UPDATE kot_orders SET table_id = ?, table_number = ?, updated_at = ? WHERE id = ?
      `).run(targetTableId, targetTbl?.number || 'TBL', now, sourceOrder.id);

      this.db.prepare(`
        UPDATE restaurant_tables SET status = 'OCCUPIED', active_order_id = ?, guest_count = ?, waiter_name = ?, seated_at = ?, updated_at = ?
        WHERE id = ?
      `).run(sourceOrder.id, sourceOrder.guestCount || 2, sourceOrder.waiterName || 'Staff', now, now, targetTableId);

      const updatedTargetTbl = this.mapTableRow(this.db.prepare('SELECT * FROM restaurant_tables WHERE id = ?').get(targetTableId));
      this.enqueueOutbox('RESTAURANT_TABLE', targetTableId, 'UPSERT', updatedTargetTbl, now);

      finalOrder = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(sourceOrder.id));
      this.enqueueOutbox('RESTAURANT_KOT', sourceOrder.id, 'UPSERT', finalOrder, now);
    }

    this.updateTableStatus(sourceTableId, 'AVAILABLE');
    return finalOrder;
  }

  public settleTable(
    tableId: string,
    paymentMethod: PaymentMethod = PaymentMethod.CASH,
    userId?: string,
    registerId: string = 'REG-REST'
  ): any {
    const activeOrder = this.getTableOrder(tableId);
    if (!activeOrder) throw new Error('No open order found on this table.');

    const now = new Date().toISOString();
    const sid = activeOrder.storeId;
    const uid = this.resolveUserId(sid, userId);

    const saleItems = activeOrder.items.map((it: any) => ({
      productId: it.productId,
      quantity: Number(it.quantity || 1),
      unitPriceCents: Number(it.unitPriceCents || 0),
      notes: it.notes || undefined
    }));

    const saleResult = this.saleRepo.createSale({
      storeId: sid,
      registerId,
      sessionId: '',
      userId: uid,
      items: saleItems,
      payments: [{ method: paymentMethod, amountCents: 999999999 }], // Let CartEngine compute exact tax + service charges, then reconcile exact cash below
      orderMode: activeOrder.orderMode || 'DINE_IN',
      deliveryInfo: activeOrder.deliveryInfo,
      tableId: activeOrder.tableId,
      tableNumber: activeOrder.tableNumber,
      waiterId: activeOrder.waiterId || undefined,
      waiterName: activeOrder.waiterName || undefined,
      kotOrderId: activeOrder.id,
      notes: [
        `Dine-In ${activeOrder.tableNumber}`,
        activeOrder.waiterName ? `Waiter: ${activeOrder.waiterName}` : '',
        activeOrder.notes || ''
      ]
        .filter(Boolean)
        .join(' | ')
    });

    // Normalize exact paid/change on direct quick settle so paidCents === totalCents and changeCents === 0
    this.db.prepare(`UPDATE sales SET paid_cents = total_cents, change_cents = 0 WHERE id = ?`).run(saleResult.sale.id);
    this.db.prepare(`UPDATE sale_payments SET amount_cents = ?, change_cents = 0 WHERE sale_id = ?`).run(
      saleResult.sale.totalCents,
      saleResult.sale.id
    );
    saleResult.sale.paidCents = saleResult.sale.totalCents;
    saleResult.sale.changeCents = 0;

    this.db.prepare(`UPDATE kot_orders SET status = 'SETTLED', updated_at = ? WHERE id = ?`).run(now, activeOrder.id);
    const settledKot = this.mapKotRow(this.db.prepare('SELECT * FROM kot_orders WHERE id = ?').get(activeOrder.id));
    this.enqueueOutbox('RESTAURANT_KOT', activeOrder.id, 'UPSERT', settledKot, now);

    this.updateTableStatus(tableId, 'AVAILABLE');
    return { sale: saleResult.sale, kot: settledKot };
  }

  private mapTableRow(r: any): any {
    if (!r) return null;
    let currentSubtotalCents = 0;
    let activeKotStatus: string | undefined = undefined;
    let activeWaiterId: string | undefined = undefined;
    let activeKotNumber: string | undefined = undefined;
    if (r.active_order_id) {
      const kotRow = this.db
        .prepare('SELECT id, items_json, status, waiter_id FROM kot_orders WHERE id = ?')
        .get(r.active_order_id) as any;
      if (kotRow) {
        activeKotStatus = kotRow.status === 'OPEN' ? 'SENT_TO_KITCHEN' : kotRow.status;
        activeWaiterId = kotRow.waiter_id || undefined;
        activeKotNumber = `#${String(kotRow.id || '').slice(-4).toUpperCase()}`;
        if (kotRow.items_json) {
          try {
            const parsed = JSON.parse(kotRow.items_json);
            currentSubtotalCents = parsed.reduce(
              (s: number, it: any) => s + (it.totalCents || Math.round(Number(it.quantity || 1) * Number(it.unitPriceCents || 0))),
              0
            );
          } catch { /* ignore */ }
        }
      }
    }
    const occupiedSince = r.seated_at
      ? new Date(r.seated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : undefined;
    return {
      id: r.id,
      storeId: r.store_id,
      floorId: r.floor_id,
      number: r.number,
      tableNumber: r.number,
      capacity: r.capacity,
      seats: r.capacity,
      status: r.status,
      activeOrderId: r.active_order_id || undefined,
      activeKotNumber,
      activeKotStatus,
      activeWaiterId,
      guestCount: r.guest_count || undefined,
      waiterName: r.waiter_name || undefined,
      activeWaiterName: r.waiter_name || undefined,
      seatedAt: r.seated_at || undefined,
      occupiedSince,
      currentSubtotalCents,
      mergedWithTableId: r.merged_with_table_id || undefined,
      isActive: Boolean(r.is_active),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  private mapKotRow(r: any): any {
    if (!r) return null;
    let items: any[] = [];
    let deliveryInfo: any = undefined;
    try { items = JSON.parse(r.items_json || '[]'); } catch { /* ignore */ }
    try { if (r.delivery_info_json) deliveryInfo = JSON.parse(r.delivery_info_json); } catch { /* ignore */ }
    const subtotalCents = items.reduce(
      (s: number, it: any) => s + (it.totalCents || Math.round(Number(it.quantity || 1) * Number(it.unitPriceCents || 0))),
      0
    );
    const shortSuffix = String(r.id || '').slice(-4).toUpperCase();
    return {
      id: r.id,
      kotNumber: `#${shortSuffix}`,
      storeId: r.store_id,
      tableId: r.table_id,
      tableNumber: r.table_number,
      tableName: r.table_number,
      orderMode: r.order_mode || 'DINE_IN',
      waiterId: r.waiter_id,
      waiterName: r.waiter_name,
      guestCount: r.guest_count,
      status: r.status === 'OPEN' ? 'SENT_TO_KITCHEN' : r.status,
      items,
      notes: deliveryInfo?.notes || '',
      readyAt: deliveryInfo?.readyAt || undefined,
      servedAt: deliveryInfo?.servedAt || undefined,
      billRequestedAt: deliveryInfo?.billRequestedAt || undefined,
      subtotalCents,
      deliveryInfo,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  // =============================================================
  // 2. PURCHASING VENDORS & PURCHASE ORDERS (GRN)
  // =============================================================

  public getVendors(storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT * FROM suppliers WHERE is_active = 1 AND (store_id = ? OR store_id IS NULL) ORDER BY name ASC
    `).all(sid) as any[];
    return rows.map((r) => ({
      id: r.id,
      storeId: r.store_id,
      name: r.name,
      contactPerson: r.company_name,
      phone: r.phone,
      email: r.email || '',
      city: r.city || '',
      ntn: r.tax_number || '',
      paymentTermsDays: r.payment_terms_days,
      balancePayableCents: 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public createVendor(dto: any): any {
    const sid = this.resolveStoreId(dto.storeId);
    const id = dto.id || `vnd_${crypto.randomUUID().replace(/-/g, '').substring(0, 12)}`;
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO suppliers (
        id, store_id, name, company_name, phone, email, tax_number, address, city, payment_terms_days, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id,
      sid,
      (dto.name || '').trim(),
      (dto.contactPerson || dto.companyName || dto.name || '').trim(),
      (dto.phone || '').trim(),
      dto.email || null,
      dto.ntn || dto.taxNumber || null,
      dto.address || null,
      dto.city || 'Lahore',
      Number(dto.paymentTermsDays || 30),
      now,
      now
    );

    const created = {
      id,
      storeId: sid,
      name: (dto.name || '').trim(),
      contactPerson: (dto.contactPerson || dto.companyName || dto.name || '').trim(),
      phone: (dto.phone || '').trim(),
      email: dto.email || '',
      city: dto.city || 'Lahore',
      ntn: dto.ntn || '',
      isActive: true,
      createdAt: now,
      updatedAt: now
    };
    this.enqueueOutbox('SUPPLIER', id, 'UPSERT', created, now);
    return created;
  }

  public deleteVendor(vendorId: string): boolean {
    const now = new Date().toISOString();
    this.db.prepare('UPDATE suppliers SET is_active = 0, updated_at = ? WHERE id = ?').run(now, vendorId);
    this.enqueueOutbox('SUPPLIER', vendorId, 'DELETE', { id: vendorId, isActive: false, updatedAt: now }, now);
    return true;
  }

  public getPurchaseOrders(storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT * FROM purchase_orders WHERE store_id = ? ORDER BY created_at DESC
    `).all(sid) as any[];
    return rows.map((r) => {
      const items = JSON.parse(r.items_json || '[]');
      return {
        id: r.id,
        storeId: r.store_id,
        poNumber: r.po_number,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        status: r.status,
        items,
        itemsCount: items.length || 1,
        expectedDate: (r.notes && r.notes.startsWith('EXP:')) ? r.notes.slice(4, 14) : r.created_at.slice(0, 10),
        totalCents: r.total_cents,
        notes: r.notes || '',
        createdAt: r.created_at,
        receivedAt: r.received_at || undefined,
        updatedAt: r.updated_at
      };
    });
  }

  public createPurchaseOrder(dto: any): any {
    const sid = this.resolveStoreId(dto.storeId);
    const id = `po_${crypto.randomUUID().replace(/-/g, '').substring(0, 12)}`;
    const poNumber = `PO-${Date.now().toString().slice(-6)}`;
    const now = new Date().toISOString();
    let vendor = dto.vendorId
      ? (this.db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(dto.vendorId) as any)
      : null;
    if (!vendor && dto.vendorName) {
      vendor = this.db.prepare('SELECT id, name FROM suppliers WHERE name = ? LIMIT 1').get(dto.vendorName) as any;
    }
    const vendorId = vendor?.id || dto.vendorId || 'vnd_default';
    const vendorName = dto.vendorName || vendor?.name || 'Supplier';
    const items = Array.isArray(dto.items) ? dto.items : [];
    const computedItemsTotal = items.reduce((s: number, it: any) => s + Math.round(Number(it.quantity || 0) * Number(it.unitCostCents || 0)), 0);
    const totalCents = computedItemsTotal > 0 ? computedItemsTotal : Number(dto.totalCents || 0);
    const notesStr = dto.expectedDate ? `EXP:${dto.expectedDate}${dto.notes ? ' | ' + dto.notes : ''}` : (dto.notes || null);

    this.db.prepare(`
      INSERT INTO purchase_orders (id, store_id, po_number, vendor_id, vendor_name, status, items_json, total_cents, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'ORDERED', ?, ?, ?, ?, ?)
    `).run(id, sid, poNumber, vendorId, vendorName, JSON.stringify(items), totalCents, notesStr, now, now);

    const created = {
      id,
      storeId: sid,
      poNumber,
      vendorId,
      vendorName,
      status: 'ORDERED',
      items,
      itemsCount: items.length || Number(dto.itemsCount || 1),
      expectedDate: dto.expectedDate || now.slice(0, 10),
      totalCents,
      notes: notesStr || '',
      createdAt: now,
      updatedAt: now
    };
    this.enqueueOutbox('PURCHASE_ORDER', id, 'UPSERT', created, now);
    return created;
  }

  public receivePurchaseOrder(poId: string, userId?: string): any {
    const row = this.db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId) as any;
    if (!row) throw new Error('Purchase order not found.');
    if (row.status === 'RECEIVED') throw new Error('Purchase order has already been received.');

    const now = new Date().toISOString();
    const items = JSON.parse(row.items_json || '[]');
    const resolvedUser = this.resolveUserId(row.store_id, userId);

    this.invRepo.restockPurchase({
      storeId: row.store_id,
      supplierId: row.vendor_id,
      invoiceNumber: row.po_number,
      userId: resolvedUser,
      notes: `GRN Received against ${row.po_number}`,
      items: items.map((it: any) => ({
        productId: it.productId,
        variantId: it.variantId || undefined,
        quantity: Number(it.quantity || 0),
        unitCostCents: Number(it.unitCostCents || 0),
        batchNumber: it.batchNumber || undefined,
        expiryDate: it.expiryDate || undefined
      }))
    });

    this.db.prepare(`
      UPDATE purchase_orders SET status = 'RECEIVED', received_at = ?, updated_at = ? WHERE id = ?
    `).run(now, now, poId);

    const updated = {
      id: row.id,
      storeId: row.store_id,
      poNumber: row.po_number,
      vendorId: row.vendor_id,
      vendorName: row.vendor_name,
      status: 'RECEIVED',
      items,
      totalCents: row.total_cents,
      notes: row.notes || '',
      createdAt: row.created_at,
      receivedAt: now,
      updatedAt: now
    };
    this.enqueueOutbox('PURCHASE_ORDER', poId, 'UPSERT', updated, now);
    return updated;
  }

  // =============================================================
  // 3. PARKED / HELD SALES CARTS (CROSS-COUNTER RECALL)
  // =============================================================

  public getParkedSales(storeId?: string): any[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT * FROM parked_sales WHERE store_id = ? ORDER BY created_at DESC
    `).all(sid) as any[];
    return rows.map((r) => {
      let parsed: any = {};
      try { parsed = JSON.parse(r.payload_json || '{}'); } catch { /* ignore */ }
      return {
        id: r.id,
        storeId: r.store_id,
        registerId: r.register_id,
        userId: r.user_id,
        label: r.label,
        items: parsed.items || [],
        customer: parsed.customer || null,
        notes: parsed.notes || '',
        timestamp: r.created_at,
        createdAt: r.created_at,
        updatedAt: r.updated_at
      };
    });
  }

  public saveParkedSale(dto: {
    id?: string;
    storeId?: string;
    registerId?: string;
    userId?: string;
    label: string;
    items: any[];
    customer?: any;
    notes?: string;
  }): any {
    const sid = this.resolveStoreId(dto.storeId);
    const uid = this.resolveUserId(sid, dto.userId);
    const id = dto.id || `HOLD-${Date.now().toString().slice(-6)}`;
    const now = new Date().toISOString();
    const payloadJson = JSON.stringify({
      items: dto.items || [],
      customer: dto.customer || null,
      notes: dto.notes || ''
    });

    this.db.prepare(`
      INSERT INTO parked_sales (id, store_id, register_id, user_id, label, payload_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        label = excluded.label,
        payload_json = excluded.payload_json,
        updated_at = excluded.updated_at
    `).run(id, sid, dto.registerId || 'REG-01', uid, dto.label || id, payloadJson, now, now);

    const saved = {
      id,
      storeId: sid,
      registerId: dto.registerId || 'REG-01',
      userId: uid,
      label: dto.label || id,
      payloadJson,
      items: dto.items || [],
      customer: dto.customer || null,
      createdAt: now,
      updatedAt: now
    };
    this.enqueueOutbox('PARKED_SALE', id, 'UPSERT', saved, now);
    return saved;
  }

  public deleteParkedSale(id: string): boolean {
    const now = new Date().toISOString();
    const row = this.db.prepare('SELECT store_id FROM parked_sales WHERE id = ?').get(id) as any;
    this.db.prepare('DELETE FROM parked_sales WHERE id = ?').run(id);
    this.enqueueOutbox('PARKED_SALE', id, 'DELETE', { id, storeId: row?.store_id, deleted: true, updatedAt: now }, now);
    return true;
  }
}
