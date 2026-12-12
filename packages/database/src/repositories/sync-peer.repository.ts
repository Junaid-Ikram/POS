import type { DatabaseSync } from 'node:sqlite';

export interface SyncPeerRecord {
  terminalId: string;
  deviceName: string;
  lanIp: string;
  port: number;
  isMaster: boolean;
  lastHeartbeat: string;
  syncStatus: 'ONLINE' | 'SYNCING' | 'OFFLINE';
}

export class SyncPeerRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  public upsertPeer(peer: Omit<SyncPeerRecord, 'lastHeartbeat'>): void {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO sync_peers (terminal_id, device_name, lan_ip, port, is_master, last_heartbeat, sync_status)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(terminal_id) DO UPDATE SET
        device_name = excluded.device_name,
        lan_ip = excluded.lan_ip,
        port = excluded.port,
        is_master = excluded.is_master,
        last_heartbeat = excluded.last_heartbeat,
        sync_status = excluded.sync_status
    `).run(
      peer.terminalId,
      peer.deviceName,
      peer.lanIp,
      peer.port,
      peer.isMaster ? 1 : 0,
      now,
      peer.syncStatus
    );
  }

  public getActivePeers(heartbeatThresholdMs: number = 30000): SyncPeerRecord[] {
    const cutoff = new Date(Date.now() - heartbeatThresholdMs).toISOString();
    const rows = this.db.prepare(`
      SELECT * FROM sync_peers
      WHERE last_heartbeat >= ?
      ORDER BY is_master DESC, device_name ASC
    `).all(cutoff) as any[];

    return rows.map((r) => ({
      terminalId: r.terminal_id,
      deviceName: r.device_name,
      lanIp: r.lan_ip,
      port: r.port,
      isMaster: Boolean(r.is_master),
      lastHeartbeat: r.last_heartbeat,
      syncStatus: r.sync_status
    }));
  }

  public getAllPeers(): SyncPeerRecord[] {
    const rows = this.db.prepare(`
      SELECT * FROM sync_peers
      ORDER BY last_heartbeat DESC
    `).all() as any[];

    return rows.map((r) => ({
      terminalId: r.terminal_id,
      deviceName: r.device_name,
      lanIp: r.lan_ip,
      port: r.port,
      isMaster: Boolean(r.is_master),
      lastHeartbeat: r.last_heartbeat,
      syncStatus: r.sync_status
    }));
  }

  public setPeerStatus(terminalId: string, status: 'ONLINE' | 'SYNCING' | 'OFFLINE'): void {
    this.db.prepare(`
      UPDATE sync_peers SET sync_status = ? WHERE terminal_id = ?
    `).run(status, terminalId);
  }
}

