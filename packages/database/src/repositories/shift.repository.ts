import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ShiftEngine } from '../../../domain/src/index.ts';
import {
  ShiftStatus,
  SyncChangeType,
  SyncStatus,
  type CashMovement,
  type CashMovementDTO,
  type CashSession,
  type CloseShiftDTO,
  type OpenShiftDTO
} from '../../../shared-types/src/index.ts';

export class ShiftRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public openShift(dto: OpenShiftDTO): CashSession {
    const now = new Date().toISOString();
    const sessionId = `shift_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;

    // Ensure no other shift is currently open on this register
    const existing = this.db.prepare(`
      SELECT id FROM cash_sessions WHERE store_id = ? AND register_id = ? AND status = 'OPEN'
    `).get(dto.storeId, dto.registerId);

    if (existing) {
      throw new Error(`Register ${dto.registerId} already has an open shift (ID: ${(existing as any).id}). Close it first.`);
    }

    this.db.prepare(`
      INSERT INTO cash_sessions (
        id, store_id, register_id, user_id, opened_at, status, opening_float_cents,
        total_sales_cents, total_cash_sales_cents, total_card_sales_cents, total_digital_sales_cents,
        total_udhaar_sales_cents, total_cash_in_cents, total_cash_out_cents, expected_cash_cents,
        notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?)
    `).run(
      sessionId,
      dto.storeId,
      dto.registerId,
      dto.userId,
      now,
      ShiftStatus.OPEN,
      dto.openingFloatCents,
      dto.openingFloatCents, // Expected cash initially equals opening float
      dto.notes || null,
      now,
      now
    );

    const created = this.getById(sessionId)!;
    this.enqueueOutbox('CASH_SESSION', sessionId, SyncChangeType.INSERT, created, now);
    return created;
  }

  public ensureDefaultOpenShift(storeId: string, registerId: string, userId: string): CashSession {
    const existing = this.getCurrentOpenShift(storeId, registerId);
    if (existing) return existing;

    const resolvedStore = (storeId && this.db.prepare('SELECT id FROM stores WHERE id = ?').get(storeId) as any)?.id
      || (this.db.prepare('SELECT id FROM stores ORDER BY created_at DESC LIMIT 1').get() as any)?.id
      || storeId;
    const resolvedUser = (userId && this.db.prepare('SELECT id FROM users WHERE id = ?').get(userId) as any)?.id
      || (this.db.prepare('SELECT id FROM users WHERE store_id = ? ORDER BY is_active DESC LIMIT 1').get(resolvedStore) as any)?.id
      || (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id
      || userId;

    return this.openShift({
      storeId: resolvedStore,
      registerId: registerId || 'REG-DEFAULT',
      userId: resolvedUser,
      openingFloatCents: 0,
      notes: 'Auto-created continuous session (Shift Mode Disabled)'
    });
  }

  public closeShift(dto: CloseShiftDTO): CashSession {
    const now = new Date().toISOString();
    const session = this.getById(dto.sessionId);
    if (!session) throw new Error(`Shift not found: ${dto.sessionId}`);
    if (session.status === ShiftStatus.CLOSED) throw new Error(`Shift is already closed.`);

    // Recompute final reconciliation
    const summary = ShiftEngine.computeShiftReconciliation(
      session.openingFloatCents,
      session.totalCashSalesCents,
      session.totalCardSalesCents,
      session.totalDigitalSalesCents,
      session.totalUdhaarSalesCents,
      session.totalCashInCents,
      session.totalCashOutCents,
      dto.countedCashCents
    );

    this.db.prepare(`
      UPDATE cash_sessions
      SET status = ?, closed_at = ?, counted_cash_cents = ?, expected_cash_cents = ?, variance_cents = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      ShiftStatus.CLOSED,
      now,
      dto.countedCashCents,
      summary.expectedCashInDrawerCents,
      summary.cashVarianceCents ?? null,
      dto.notes || session.notes || null,
      now,
      dto.sessionId
    );

    const closed = this.getById(dto.sessionId)!;
    this.enqueueOutbox('CASH_SESSION', dto.sessionId, SyncChangeType.UPDATE, closed, now);
    return closed;
  }

  public addCashMovement(dto: CashMovementDTO): CashMovement {
    const now = new Date().toISOString();
    const movementId = `cmov_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;

    this.db.prepare(`
      INSERT INTO cash_movements (id, session_id, user_id, type, amount_cents, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      movementId,
      dto.sessionId,
      dto.userId,
      dto.type,
      dto.amountCents,
      dto.reason,
      now
    );

    if (dto.type === 'CASH_IN') {
      this.db.prepare(`
        UPDATE cash_sessions
        SET total_cash_in_cents = total_cash_in_cents + ?, expected_cash_cents = expected_cash_cents + ?, updated_at = ?
        WHERE id = ?
      `).run(dto.amountCents, dto.amountCents, now, dto.sessionId);
    } else {
      this.db.prepare(`
        UPDATE cash_sessions
        SET total_cash_out_cents = total_cash_out_cents + ?, expected_cash_cents = expected_cash_cents - ?, updated_at = ?
        WHERE id = ?
      `).run(dto.amountCents, dto.amountCents, now, dto.sessionId);
    }

    const createdMov: CashMovement = {
      id: movementId,
      sessionId: dto.sessionId,
      userId: dto.userId,
      type: dto.type as any,
      amountCents: dto.amountCents,
      reason: dto.reason,
      createdAt: now
    };
    this.enqueueOutbox('CASH_MOVEMENT', movementId, SyncChangeType.INSERT, createdMov, now);
    const updatedSession = this.getById(dto.sessionId);
    if (updatedSession) {
      this.enqueueOutbox('CASH_SESSION', dto.sessionId, SyncChangeType.UPDATE, updatedSession, now);
    }
    return createdMov;
  }

  private enqueueOutbox(entityType: string, entityId: string, changeType: string, payload: any, now: string): void {
    try {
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
    } catch { /* ignore if outbox unavailable */ }
  }

  public getCurrentOpenShift(storeId: string, registerId: string): CashSession | null {
    const row = this.db.prepare(`
      SELECT * FROM cash_sessions WHERE store_id = ? AND register_id = ? AND status = 'OPEN'
    `).get(storeId, registerId) as any;

    return row ? this.mapSessionRow(row) : null;
  }

  public getById(sessionId: string): CashSession | null {
    const row = this.db.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessionId) as any;
    return row ? this.mapSessionRow(row) : null;
  }

  private mapSessionRow(row: any): CashSession {
    return {
      id: row.id,
      storeId: row.store_id,
      registerId: row.register_id,
      userId: row.user_id,
      openedAt: row.opened_at,
      closedAt: row.closed_at,
      status: row.status,
      openingFloatCents: row.opening_float_cents,
      totalSalesCents: row.total_sales_cents,
      totalCashSalesCents: row.total_cash_sales_cents,
      totalCardSalesCents: row.total_card_sales_cents,
      totalDigitalSalesCents: row.total_digital_sales_cents,
      totalUdhaarSalesCents: row.total_udhaar_sales_cents,
      totalCashInCents: row.total_cash_in_cents,
      totalCashOutCents: row.total_cash_out_cents,
      expectedCashCents: row.expected_cash_cents,
      countedCashCents: row.counted_cash_cents,
      varianceCents: row.variance_cents,
      notes: row.notes,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}
