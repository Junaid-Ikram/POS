import type { DatabaseSync } from 'node:sqlite';
import { SyncOutboxRepository } from '../../database/src/repositories/sync-outbox.repository.ts';
import { SyncPeerRepository } from '../../database/src/repositories/sync-peer.repository.ts';
import { InboundReplayer } from './inbound-replayer.ts';
import { LamportClock } from './lamport-clock.ts';
import { SyncAuth } from './auth.ts';
import { discoverLanPeersImmediate } from './network-discovery.ts';
import type {
  SyncEnvelope,
  SyncBatchRequest,
  SyncBatchResponse,
  SyncPullResponse,
  SyncEntityType,
  SyncChangeType
} from './types.ts';

export interface SyncWorkerOptions {
  terminalId: string;
  storeId: string;
  licenseId?: string;
  cloudSyncUrl?: string;
  syncToken?: string;
  localHttpPort?: number;
  clock: LamportClock;
  pollIntervalMs?: number;
  onReplicated?: (response: SyncBatchResponse) => void;
}

export class SyncWorker {
  private db: DatabaseSync;
  private outboxRepo: SyncOutboxRepository;
  private peerRepo: SyncPeerRepository;
  private inboundReplayer: InboundReplayer;
  private clock: LamportClock;

  private terminalId: string;
  private storeId: string;
  private licenseId: string;
  private pollIntervalMs: number;
  private cloudSyncUrl?: string;
  private syncToken?: string;
  private localHttpPort: number;
  private onReplicated?: (response: SyncBatchResponse) => void;

  private isRunning: boolean = false;
  private isSyncingNow: boolean = false;
  private centralConnected: boolean = false;
  private lastSyncTimestamp: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(db: DatabaseSync, options: SyncWorkerOptions) {
    this.db = db;
    this.outboxRepo = new SyncOutboxRepository(db);
    this.peerRepo = new SyncPeerRepository(db);
    this.inboundReplayer = new InboundReplayer(db);
    this.clock = options.clock;
    this.terminalId = options.terminalId;
    this.storeId = options.storeId;
    this.licenseId = options.licenseId || '';
    this.pollIntervalMs = options.pollIntervalMs || 2500;
    this.cloudSyncUrl = options.cloudSyncUrl;
    this.syncToken = options.syncToken;
    this.localHttpPort = options.localHttpPort || 5175;
    this.onReplicated = options.onReplicated;
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.scheduleNextTick(100);
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  public triggerImmediateSync(): void {
    if (!this.isRunning) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.scheduleNextTick(15);
  }

  public notifyOutboxAvailable(): void {
    this.triggerImmediateSync();
  }

  public setStoreId(storeId: string): void {
    this.storeId = storeId;
  }

  public setContext(ctx: { storeId?: string; licenseId?: string; cloudSyncUrl?: string; syncToken?: string; localHttpPort?: number }): void {
    if (ctx.storeId !== undefined) this.storeId = ctx.storeId;
    if (ctx.licenseId !== undefined) this.licenseId = ctx.licenseId;
    if (ctx.cloudSyncUrl !== undefined) this.cloudSyncUrl = ctx.cloudSyncUrl;
    if (ctx.syncToken !== undefined) this.syncToken = ctx.syncToken;
    if (ctx.localHttpPort !== undefined) this.localHttpPort = ctx.localHttpPort;
  }

  private getStateCursor(key: string): number {
    try {
      const row = this.db.prepare('SELECT val FROM sync_node_state WHERE key = ?').get(key) as any;
      return row ? Number(row.val) || 0 : 0;
    } catch {
      return 0;
    }
  }

  private setStateCursor(key: string, val: number): void {
    try {
      this.db.prepare(`
        INSERT INTO sync_node_state (key, val) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET val = excluded.val
      `).run(key, String(val));
    } catch { /* ignore */ }
  }

  private scheduleNextTick(delayMs: number): void {
    if (!this.isRunning) return;
    this.timer = setTimeout(async () => {
      try {
        await this.syncTick();
      } catch (e) {
        console.warn('[SyncWorker] Sync loop tick error:', e);
      } finally {
        this.scheduleNextTick(this.pollIntervalMs);
      }
    }, delayMs);
    this.timer.unref?.();
  }

  private readOutboxSliceAfterRowId(afterRowId: number, limit: number = 100): Array<{ rowid: number; envelope: SyncEnvelope }> {
    const rows = this.db.prepare(`
      SELECT rowid, * FROM sync_outbox
      WHERE rowid > ? AND attempts < 10
      ORDER BY rowid ASC
      LIMIT ?
    `).all(afterRowId, limit) as any[];

    const hmacKey = `bmt_lan_hmac_${this.licenseId || this.storeId}`;

    return rows.map((rec) => {
      let parsedPayload: any;
      try {
        parsedPayload = JSON.parse(rec.payload_json);
      } catch {
        parsedPayload = rec.payload_json;
      }
      const payloadStr = typeof parsedPayload === 'string' ? parsedPayload : JSON.stringify(parsedPayload ?? {});

      return {
        rowid: rec.rowid,
        envelope: {
          id: rec.id,
          originTerminalId: this.terminalId,
          originStoreId: this.storeId,
          licenseId: this.licenseId || undefined,
          entityType: rec.entity_type as SyncEntityType,
          entityId: rec.entity_id,
          changeType: rec.change_type as SyncChangeType,
          payload: parsedPayload,
          lamportTimestamp: this.clock.tick(),
          nonce: Math.random().toString(36).substring(2, 10),
          signature: SyncAuth.signPayload(payloadStr, hmacKey),
          createdAt: rec.created_at
        }
      };
    });
  }

  /**
   * Executes full bi-directional sync:
   * 1. Push local outbox to LAN Peers & Central Server (each tracked by independent cursor!)
   * 2. Pull remote envelopes from Central Server & LAN Peers (each tracked by independent cursor!)
   */
  public async syncTick(): Promise<number> {
    if (this.isSyncingNow) return 0;
    this.isSyncingNow = true;

    let totalProcessed = 0;
    try {
      totalProcessed += await this.pushToLanPeers();
      totalProcessed += await this.pushToCentralServer();
      totalProcessed += await this.pullFromCentralServer();
      totalProcessed += await this.pullFromLanPeers();
      if (totalProcessed > 0) {
        this.lastSyncTimestamp = new Date().toISOString();
      }
    } finally {
      this.isSyncingNow = false;
    }

    return totalProcessed;
  }

  private async pushToLanPeers(): Promise<number> {
    const activePeers = this.peerRepo.getActivePeers(30000);
    if (activePeers.length === 0) return 0;

    let count = 0;
    for (const peer of activePeers) {
      const cursorKey = `peer_push_rowid_${peer.terminalId}`;
      const lastRowId = this.getStateCursor(cursorKey);
      const slice = this.readOutboxSliceAfterRowId(lastRowId, 100);
      if (slice.length === 0) continue;

      try {
        const payload: SyncBatchRequest = {
          originTerminalId: this.terminalId,
          storeId: this.storeId,
          licenseId: this.licenseId || undefined,
          senderPort: this.localHttpPort,
          envelopes: slice.map((s) => s.envelope)
        };

        const res = await fetch(`http://${peer.lanIp}:${peer.port}/sync/push`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(3000)
        });

        if (res.ok) {
          const result = (await res.json()) as SyncBatchResponse;
          if (Array.isArray(result.processedIds) && result.processedIds.length > 0) {
            result.processedIds.forEach((id) => this.outboxRepo.markSynced(id));
            count += result.processedIds.length;
          }
          if (result.success) {
            this.setStateCursor(cursorKey, slice[slice.length - 1].rowid);
          }
        }
      } catch {
        this.peerRepo.setPeerStatus(peer.terminalId, 'OFFLINE');
      }
    }
    return count;
  }

  private async pushToCentralServer(): Promise<number> {
    if (!this.cloudSyncUrl || !this.licenseId) return 0;

    const cursorKey = `central_push_rowid_${this.licenseId}`;
    let count = 0;

    // Drain up to 5 batches if catching up
    for (let page = 0; page < 5; page++) {
      const lastRowId = this.getStateCursor(cursorKey);
      const slice = this.readOutboxSliceAfterRowId(lastRowId, 150);
      if (slice.length === 0) break;

      try {
        const cleanBase = this.cloudSyncUrl.replace(/\/+$/, '');
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (this.syncToken) headers['X-Billmate-Sync-Token'] = this.syncToken;

        const res = await fetch(`${cleanBase}/api/v1/sync/push`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            licenseId: this.licenseId,
            deviceId: this.terminalId,
            originTerminalId: this.terminalId,
            storeId: this.storeId,
            syncToken: this.syncToken,
            envelopes: slice.map((s) => s.envelope)
          }),
          signal: AbortSignal.timeout(4000)
        });

        if (!res.ok) {
          this.centralConnected = false;
          break;
        }

        this.centralConnected = true;
        const result = (await res.json()) as SyncBatchResponse;
        if (Array.isArray(result.processedIds)) {
          result.processedIds.forEach((id) => this.outboxRepo.markSynced(id));
          count += result.processedIds.length;
        }
        if (result.success) {
          this.setStateCursor(cursorKey, slice[slice.length - 1].rowid);
        }
        if (slice.length < 150) break;
      } catch {
        this.centralConnected = false;
        break;
      }
    }

    return count;
  }

  private async pullFromCentralServer(): Promise<number> {
    if (!this.cloudSyncUrl || !this.licenseId) return 0;

    const cursorKey = `central_pull_seq_${this.licenseId}`;
    let acceptedTotal = 0;

    for (let page = 0; page < 10; page++) {
      const sinceSeq = this.getStateCursor(cursorKey);
      try {
        const cleanBase = this.cloudSyncUrl.replace(/\/+$/, '');
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (this.syncToken) headers['X-Billmate-Sync-Token'] = this.syncToken;

        const res = await fetch(`${cleanBase}/api/v1/sync/pull`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            licenseId: this.licenseId,
            deviceId: this.terminalId,
            syncToken: this.syncToken,
            sinceSeq,
            limit: 500
          }),
          signal: AbortSignal.timeout(4000)
        });

        if (!res.ok) {
          this.centralConnected = false;
          break;
        }

        this.centralConnected = true;
        const data = (await res.json()) as SyncPullResponse;
        if (!data.success || !Array.isArray(data.envelopes) || data.envelopes.length === 0) {
          if (data.latestSeq !== undefined && data.latestSeq > sinceSeq) {
            this.setStateCursor(cursorKey, data.latestSeq);
          }
          break;
        }

        // Filter out envelopes that originated from THIS exact terminal
        const remoteEnvelopes = data.envelopes.filter((e) => e.originTerminalId !== this.terminalId);
        if (remoteEnvelopes.length > 0) {
          const maxLamport = remoteEnvelopes.reduce((m, e) => Math.max(m, e.lamportTimestamp || 0), 0);
          this.clock.witness(maxLamport);

          const batchResult = this.inboundReplayer.processBatch(remoteEnvelopes);
          acceptedTotal += batchResult.acceptedCount;
          if (batchResult.acceptedCount > 0 && this.onReplicated) {
            try { this.onReplicated(batchResult); } catch { /* ignore */ }
          }
          // Only advance cursor if all envelopes succeeded (so failed envelopes retry cleanly)
          if (batchResult.failedCount === 0) {
            const maxSeqInPage = data.envelopes[data.envelopes.length - 1].seq ?? data.latestSeq ?? sinceSeq;
            this.setStateCursor(cursorKey, maxSeqInPage);
          } else {
            break;
          }
        } else {
          const maxSeqInPage = data.envelopes[data.envelopes.length - 1].seq ?? data.latestSeq ?? sinceSeq;
          this.setStateCursor(cursorKey, maxSeqInPage);
        }

        if (data.envelopes.length < 500) break;
      } catch {
        this.centralConnected = false;
        break;
      }
    }

    return acceptedTotal;
  }

  private async pullFromLanPeers(): Promise<number> {
    const activePeers = this.peerRepo.getActivePeers(30000);
    if (activePeers.length === 0) return 0;

    let acceptedTotal = 0;
    for (const peer of activePeers) {
      const cursorKey = `peer_pull_seq_${peer.terminalId}`;
      const inboxCursorKey = `peer_pull_inbox_seq_${peer.terminalId}`;
      const sinceSeq = this.getStateCursor(cursorKey);
      const sinceInboxSeq = this.getStateCursor(inboxCursorKey);

      try {
        const params = new URLSearchParams({
          licenseId: this.licenseId,
          storeId: this.storeId,
          sinceSeq: String(sinceSeq),
          sinceInboxSeq: String(sinceInboxSeq),
          limit: '500'
        });

        const res = await fetch(`http://${peer.lanIp}:${peer.port}/sync/pull?${params.toString()}`, {
          method: 'GET',
          signal: AbortSignal.timeout(2500)
        });

        if (!res.ok) continue;
        const data = (await res.json()) as SyncPullResponse;
        if (!data.success || !Array.isArray(data.envelopes) || data.envelopes.length === 0) {
          if (data.latestSeq !== undefined) this.setStateCursor(cursorKey, data.latestSeq);
          if (data.latestInboxSeq !== undefined) this.setStateCursor(inboxCursorKey, data.latestInboxSeq);
          continue;
        }

        const remoteEnvelopes = data.envelopes.filter((e) => e.originTerminalId !== this.terminalId);
        if (remoteEnvelopes.length > 0) {
          const maxLamport = remoteEnvelopes.reduce((m, e) => Math.max(m, e.lamportTimestamp || 0), 0);
          this.clock.witness(maxLamport);

          const batchResult = this.inboundReplayer.processBatch(remoteEnvelopes);
          acceptedTotal += batchResult.acceptedCount;
          if (batchResult.acceptedCount > 0 && this.onReplicated) {
            try { this.onReplicated(batchResult); } catch { /* ignore */ }
          }
          if (batchResult.failedCount === 0) {
            if (data.latestSeq !== undefined) this.setStateCursor(cursorKey, data.latestSeq);
            if (data.latestInboxSeq !== undefined) this.setStateCursor(inboxCursorKey, data.latestInboxSeq);
          }
        } else {
          if (data.latestSeq !== undefined) this.setStateCursor(cursorKey, data.latestSeq);
          if (data.latestInboxSeq !== undefined) this.setStateCursor(inboxCursorKey, data.latestInboxSeq);
        }
      } catch {
        // Ignore transient peer failure
      }
    }

    return acceptedTotal;
  }

  /**
   * Called immediately when a terminal activates or checks onboarding status for an existing license.
   * Discovers any LAN/Wi-Fi peers on the spot AND pulls complete business state from both Central Server
   * and LAN peers so a joining terminal skips repeat onboarding completely!
   */
  public async bootstrapPullNow(discoverLanFirst: boolean = true): Promise<number> {
    if (discoverLanFirst && (this.licenseId || this.storeId !== 'store_default')) {
      try {
        const foundPeers = await discoverLanPeersImmediate(
          this.terminalId,
          this.licenseId,
          this.storeId,
          650
        );
        for (const p of foundPeers) {
          this.peerRepo.upsertPeer({
            terminalId: p.terminalId,
            deviceName: p.deviceName || 'Peer Terminal',
            lanIp: p.lanIp,
            port: p.port || 5175,
            isMaster: Boolean(p.isMaster),
            syncStatus: 'ONLINE'
          });
        }
      } catch { /* ignore */ }
    }

    return this.syncTick();
  }

  public async syncOnce(): Promise<number> {
    return this.syncTick();
  }

  public getStatusSummary(): {
    pendingOutboxCount: number;
    activePeersCount: number;
    isMeshConnected: boolean;
    centralConnected: boolean;
    lastSyncTimestamp: string | null;
  } {
    const pending = this.outboxRepo.countPending();
    const activePeers = this.peerRepo.getActivePeers(30000);
    return {
      pendingOutboxCount: pending,
      activePeersCount: activePeers.length,
      isMeshConnected: activePeers.length > 0 || this.centralConnected,
      centralConnected: this.centralConnected,
      lastSyncTimestamp: this.lastSyncTimestamp
    };
  }
}
