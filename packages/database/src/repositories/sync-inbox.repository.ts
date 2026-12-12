import type { DatabaseSync } from 'node:sqlite';

export interface SyncInboxRecord {
  id: string;
  originTerminalId: string;
  originStoreId: string;
  entityType: string;
  entityId: string;
  changeType: string;
  payloadJson: string;
  lamportTimestamp: number;
  processedAt: string;
}

export class SyncInboxRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public isAlreadyProcessed(id: string): boolean {
    const row = this.db.prepare('SELECT 1 FROM sync_inbox WHERE id = ?').get(id);
    return Boolean(row);
  }

  public recordProcessed(record: Omit<SyncInboxRecord, 'processedAt'>): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO sync_inbox (
        id, origin_terminal_id, origin_store_id, entity_type, entity_id, change_type, payload_json, lamport_timestamp, processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.originTerminalId,
      record.originStoreId,
      record.entityType,
      record.entityId,
      record.changeType,
      record.payloadJson,
      record.lamportTimestamp || 0,
      now
    );
  }

  public getRecentRecords(limit: number = 50): SyncInboxRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM sync_inbox
      ORDER BY processed_at DESC
      LIMIT ?
    `).all(limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      originTerminalId: r.origin_terminal_id,
      originStoreId: r.origin_store_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      changeType: r.change_type,
      payloadJson: r.payload_json,
      lamportTimestamp: r.lamport_timestamp,
      processedAt: r.processed_at
    }));
  }
}

