import * as crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  type Customer,
  type CustomerLedgerEntry,
  type CustomerPaymentDTO,
  type CreateCustomerDTO,
  type UpdateCustomerDTO,
  SyncChangeType,
  SyncStatus
} from '../../../shared-types/src/index.ts';

export class CustomerRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public getById(id: string): Customer | null {
    const row = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as any;
    return row ? this.mapCustomerRow(row) : null;
  }

  public findByPhone(phone: string, storeId?: string): Customer | null {
    const row = storeId
      ? (this.db.prepare('SELECT * FROM customers WHERE phone = ? AND store_id = ? LIMIT 1').get(phone, storeId) as any)
      : (this.db.prepare('SELECT * FROM customers WHERE phone = ? LIMIT 1').get(phone) as any);
    return row ? this.mapCustomerRow(row) : null;
  }

  public listAll(search?: string, limit: number = 100, storeId?: string): Customer[] {
    let sql = 'SELECT * FROM customers WHERE is_active = 1';
    const params: any[] = [];

    if (storeId) {
      sql += ' AND store_id = ?';
      params.push(storeId);
    }

    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      sql += ' AND (name LIKE ? OR phone LIKE ? OR cnic LIKE ?)';
      params.push(q, q, q);
    }

    sql += ' ORDER BY name ASC LIMIT ?';
    params.push(limit);

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this.mapCustomerRow(r));
  }

  public createCustomer(dto: CreateCustomerDTO): Customer {
    const id = `cust_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const now = new Date().toISOString();
    const resolvedStore = dto.storeId && this.db.prepare('SELECT id, city FROM stores WHERE id = ?').get(dto.storeId) as any
      ? (this.db.prepare('SELECT id, city FROM stores WHERE id = ?').get(dto.storeId) as any)
      : (this.db.prepare('SELECT id, city FROM stores ORDER BY created_at DESC LIMIT 1').get() as any);
    const effectiveStoreId = resolvedStore?.id || dto.storeId;
    const effectiveCity = (dto as any).city || resolvedStore?.city || 'Lahore';

    this.db.prepare(`
      INSERT INTO customers (
        id, store_id, name, phone, cnic, address, city,
        credit_limit_cents, current_balance_cents, loyalty_points, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?)
    `).run(
      id,
      effectiveStoreId,
      dto.name.trim(),
      dto.phone.trim(),
      dto.cnic ? dto.cnic.trim() : null,
      dto.address ? dto.address.trim() : null,
      effectiveCity,
      dto.creditLimitCents || 0,
      now,
      now
    );

    const createdCustomer = this.getById(id)!;

    // Sync outbox (complete canonical customer object including id & storeId)
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'CUSTOMER', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      id,
      SyncChangeType.INSERT,
      JSON.stringify(createdCustomer),
      SyncStatus.PENDING,
      now,
      now
    );

    return createdCustomer;
  }

  public updateCustomer(id: string, dto: UpdateCustomerDTO): Customer {
    const existing = this.getById(id);
    if (!existing) throw new Error(`Customer not found: ${id}`);

    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE customers
      SET name = COALESCE(?, name),
          phone = COALESCE(?, phone),
          cnic = COALESCE(?, cnic),
          address = COALESCE(?, address),
          credit_limit_cents = COALESCE(?, credit_limit_cents),
          is_active = COALESCE(?, is_active),
          updated_at = ?
      WHERE id = ?
    `).run(
      dto.name ? dto.name.trim() : null,
      dto.phone ? dto.phone.trim() : null,
      dto.cnic ? dto.cnic.trim() : null,
      dto.address ? dto.address.trim() : null,
      dto.creditLimitCents ?? null,
      dto.isActive !== undefined ? (dto.isActive ? 1 : 0) : null,
      now,
      id
    );

    const updatedCustomer = this.getById(id)!;

    // Sync outbox
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'CUSTOMER', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      id,
      SyncChangeType.UPDATE,
      JSON.stringify(updatedCustomer),
      SyncStatus.PENDING,
      now,
      now
    );

    return updatedCustomer;
  }

  public recordPayment(dto: CustomerPaymentDTO): { customer: Customer; ledgerEntry: CustomerLedgerEntry } {
    const now = new Date().toISOString();
    const customer = this.getById(dto.customerId);
    if (!customer) throw new Error(`Customer not found: ${dto.customerId}`);

    const newBalance = Math.max(0, customer.currentBalanceCents - dto.amountCents);
    const ledgerId = `cld_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`;
    const resolvedUser = (dto.userId && this.db.prepare('SELECT id FROM users WHERE id = ?').get(dto.userId))
      ? dto.userId
      : (this.db.prepare('SELECT id FROM users ORDER BY is_active DESC LIMIT 1').get() as any)?.id || dto.userId;

    this.db.prepare(`
      UPDATE customers
      SET current_balance_cents = ?, updated_at = ?
      WHERE id = ?
    `).run(newBalance, now, dto.customerId);

    this.db.prepare(`
      INSERT INTO customer_ledger (
        id, customer_id, store_id, debit_cents, credit_cents, balance_after_cents,
        reference_type, reference_id, notes, user_id, created_at
      ) VALUES (?, ?, ?, 0, ?, ?, 'PAYMENT', ?, ?, ?, ?)
    `).run(
      ledgerId,
      dto.customerId,
      dto.storeId,
      dto.amountCents,
      newBalance,
      dto.referenceNumber || null,
      dto.notes || 'Customer Udhaar Payment Received',
      resolvedUser,
      now
    );

    const updatedCustomer = this.getById(dto.customerId)!;
    const ledgerEntry: CustomerLedgerEntry = {
      id: ledgerId,
      customerId: dto.customerId,
      storeId: dto.storeId,
      debitCents: 0,
      creditCents: dto.amountCents,
      balanceAfterCents: newBalance,
      referenceType: 'PAYMENT',
      referenceId: dto.referenceNumber,
      notes: dto.notes,
      userId: resolvedUser,
      createdAt: now
    };

    // Enqueue ledger entry to sync outbox
    this.db.prepare(`
      INSERT INTO sync_outbox (id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at)
      VALUES (?, 'CUSTOMER_LEDGER', ?, ?, ?, ?, 0, NULL, ?, ?)
    `).run(
      `sync_${crypto.randomUUID().replace(/-/g, '').substring(0, 16)}`,
      ledgerId,
      SyncChangeType.INSERT,
      JSON.stringify(ledgerEntry),
      SyncStatus.PENDING,
      now,
      now
    );

    return { customer: updatedCustomer, ledgerEntry };
  }

  public getCustomerLedgerEntries(customerId: string, limit: number = 50): CustomerLedgerEntry[] {
    const rows = this.db.prepare(`
      SELECT * FROM customer_ledger
      WHERE customer_id = ?
      ORDER BY created_at DESC
      LIMIT ?
    `).all(customerId, limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      customerId: r.customer_id,
      storeId: r.store_id,
      debitCents: r.debit_cents,
      creditCents: r.credit_cents,
      balanceAfterCents: r.balance_after_cents,
      referenceType: r.reference_type,
      referenceId: r.reference_id,
      notes: r.notes,
      userId: r.user_id,
      createdAt: r.created_at
    }));
  }

  private mapCustomerRow(row: any): Customer {
    return {
      id: row.id,
      storeId: row.store_id,
      name: row.name,
      phone: row.phone,
      email: row.email,
      cnic: row.cnic,
      address: row.address,
      city: row.city,
      creditLimitCents: row.credit_limit_cents,
      currentBalanceCents: row.current_balance_cents,
      loyaltyPoints: row.loyalty_points,
      isActive: Boolean(row.is_active),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}
