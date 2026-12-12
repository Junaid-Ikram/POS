import type { DatabaseSync } from 'node:sqlite';
import { SyncStatus, type SyncOutboxRecord } from '../../../shared-types/src/index.ts';

export class SyncOutboxRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public countPending(): number {
    const row = this.db.prepare("SELECT COUNT(*) as cnt FROM sync_outbox WHERE status = 'PENDING'").get() as any;
    return row?.cnt || 0;
  }

  public getPendingRecords(limit: number = 50): SyncOutboxRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM sync_outbox
      WHERE status = 'PENDING' OR (status = 'FAILED' AND attempts < 5)
      ORDER BY created_at ASC
      LIMIT ?
    `).all(limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      changeType: r.change_type,
      payloadJson: r.payload_json,
      status: r.status,
      attempts: r.attempts,
      lastError: r.last_error,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }));
  }

  public markSynced(id: string): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE sync_outbox
      SET status = ?, updated_at = ?
      WHERE id = ?
    `).run(SyncStatus.SYNCED, now, id);
  }

  public markFailed(id: string, error: string): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE sync_outbox
      SET status = ?, attempts = attempts + 1, last_error = ?, updated_at = ?
      WHERE id = ?
    `).run(SyncStatus.FAILED, error, now, id);
  }
}
