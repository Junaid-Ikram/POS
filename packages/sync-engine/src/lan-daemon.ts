import http from 'node:http';
import dgram from 'node:dgram';
import type { DatabaseSync } from 'node:sqlite';
import { SyncPeerRepository } from '../../database/src/repositories/sync-peer.repository.ts';
import { InboundReplayer } from './inbound-replayer.ts';
import { LamportClock } from './lamport-clock.ts';
import { SyncAuth } from './auth.ts';
import {
  getAllBroadcastTargets,
  getArpNeighborIps,
  getLocalIpv4Interfaces,
  scanLocalSubnetsForTcpPort,
  DISCOVERY_MULTICAST_GROUP
} from './network-discovery.ts';
import type {
  PeerBeacon,
  SyncBatchRequest,
  SyncBatchResponse,
  SyncEnvelope,
  SyncEntityType,
  SyncChangeType,
  SyncStatusSummary
} from './types.ts';

export interface LanDaemonOptions {
  terminalId: string;
  deviceName: string;
  storeId: string;
  licenseId?: string;
  authorityUrl?: string;
  httpPort?: number;
  udpPort?: number;
  isMaster?: boolean;
  secretKey?: string;
  maxDevices?: number;
  onReplicated?: (response: SyncBatchResponse) => void;
}

export class LanSyncDaemon {
  private db: DatabaseSync;
  private peerRepo: SyncPeerRepository;
  private inboundReplayer: InboundReplayer;
  private clock: LamportClock;

  private terminalId: string;
  private deviceName: string;
  private storeId: string;
  private licenseId: string;
  private authorityUrl: string;
  private httpPort: number;
  private udpPort: number;
  private isMaster: boolean;
  private maxDevices: number;
  private onReplicated?: (response: SyncBatchResponse) => void;

  private httpServer: http.Server | null = null;
  private udpSocket: dgram.Socket | null = null;
  private beaconInterval: NodeJS.Timeout | null = null;

  constructor(db: DatabaseSync, options: LanDaemonOptions) {
    this.db = db;
    this.peerRepo = new SyncPeerRepository(db);
    this.inboundReplayer = new InboundReplayer(db);
    this.clock = new LamportClock();

    this.terminalId = options.terminalId;
    this.deviceName = options.deviceName;
    this.storeId = options.storeId;
    this.licenseId = options.licenseId || '';
    this.authorityUrl = options.authorityUrl || '';
    this.httpPort = options.httpPort ?? 5175;
    this.udpPort = options.udpPort ?? 51750;
    this.isMaster = options.isMaster ?? false;
    this.maxDevices = options.maxDevices || 10;
    this.onReplicated = options.onReplicated;
  }

  public setOnReplicated(cb: (response: SyncBatchResponse) => void): void {
    this.onReplicated = cb;
  }

  public setMaxDevices(limit: number): void {
    this.maxDevices = limit;
  }

  public setStoreId(storeId: string): void {
    this.storeId = storeId;
  }

  public setLicenseId(licenseId: string): void {
    this.licenseId = licenseId;
  }

  public setAuthorityUrl(url: string): void {
    this.authorityUrl = url;
  }

  public getHttpPort(): number {
    return this.httpPort;
  }

  public async start(): Promise<void> {
    await this.startHttpServer();
    this.startUdpDiscovery();
  }

  public async stop(): Promise<void> {
    if (this.beaconInterval) {
      clearInterval(this.beaconInterval);
      this.beaconInterval = null;
    }
    if (this.httpServer) {
      await new Promise<void>((resolve) => this.httpServer!.close(() => resolve()));
      this.httpServer = null;
    }
    if (this.udpSocket) {
      try { this.udpSocket.close(); } catch { /* ignore */ }
      this.udpSocket = null;
    }
  }

  public getClock(): LamportClock {
    return this.clock;
  }

  public getInboundReplayer(): InboundReplayer {
    return this.inboundReplayer;
  }

  public getStatusSummary(): SyncStatusSummary {
    const peers = this.peerRepo.getActivePeers(30000);
    const pendingOutboxRow = this.db.prepare("SELECT COUNT(*) as count FROM sync_outbox WHERE status = 'PENDING'").get() as any;
    const inboxRow = this.db.prepare('SELECT COUNT(*) as count FROM sync_inbox').get() as any;

    return {
      status: peers.length > 0 ? 'ONLINE' : 'OFFLINE',
      peersCount: peers.length,
      activePeers: peers.map((p) => ({
        type: 'BILLMATE_PEER_BEACON',
        terminalId: p.terminalId,
        deviceName: p.deviceName,
        storeId: this.storeId,
        licenseId: this.licenseId,
        lanIp: p.lanIp,
        port: p.port,
        isMaster: p.isMaster,
        version: '1.0.0',
        timestamp: Date.now()
      })),
      pendingOutboxCount: pendingOutboxRow?.count || 0,
      processedInboxCount: inboxRow?.count || 0,
      lastSyncAt: new Date().toISOString(),
      isMaster: this.isMaster
    };
  }

  private isAuthorizedPeerTenant(peerLicenseId?: string, peerStoreId?: string): boolean {
    if (this.licenseId && peerLicenseId) {
      return this.licenseId === peerLicenseId;
    }
    if (
      this.storeId &&
      peerStoreId &&
      this.storeId !== 'store_default' &&
      peerStoreId !== 'store_default'
    ) {
      return this.storeId === peerStoreId;
    }
    // Allow store match when neither has licenseId (e.g. unit tests)
    return !this.licenseId && !peerLicenseId && this.storeId === peerStoreId;
  }

  /**
   * Builds ordered feed of local sync_outbox + replicated sync_inbox envelopes for peer-to-peer
   * catch-up and 3+ terminal offline multi-hop LAN relaying.
   */
  private getLocalPullFeed(
    sinceOutboxRowId: number = 0,
    limit: number = 500,
    sinceInboxRowId?: number
  ): {
    envelopes: SyncEnvelope[];
    latestSeq: number;
    latestInboxSeq: number;
  } {
    const safeLimit = Math.min(Math.max(1, limit || 500), 1500);
    const hmacKey = `bmt_lan_hmac_${this.licenseId || this.storeId}`;

    const rows = this.db.prepare(`
      SELECT rowid as seq, * FROM sync_outbox
      WHERE rowid > ?
      ORDER BY rowid ASC
      LIMIT ?
    `).all(sinceOutboxRowId, safeLimit) as any[];

    const outboxEnvelopes: SyncEnvelope[] = rows.map((r) => {
      let parsed: any;
      try { parsed = JSON.parse(r.payload_json); } catch { parsed = r.payload_json; }
      const payloadStr = typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(parsed ?? {});
      return {
        seq: r.seq,
        id: r.id,
        originTerminalId: this.terminalId,
        originStoreId: this.storeId,
        licenseId: this.licenseId,
        entityType: r.entity_type as SyncEntityType,
        entityId: r.entity_id,
        changeType: r.change_type as SyncChangeType,
        payload: parsed,
        lamportTimestamp: this.clock.getTime(),
        nonce: '',
        signature: SyncAuth.signPayload(payloadStr, hmacKey),
        createdAt: r.created_at
      };
    });

    const maxRow = this.db.prepare('SELECT COALESCE(MAX(rowid), 0) as maxSeq FROM sync_outbox').get() as any;
    const latestSeq = rows.length > 0 ? rows[rows.length - 1].seq : (maxRow?.maxSeq || 0);

    // Multi-hop relay: also include replicated sync_inbox records when peer supplies sinceInboxSeq
    let inboxEnvelopes: SyncEnvelope[] = [];
    const maxInboxRow = this.db.prepare('SELECT COALESCE(MAX(rowid), 0) as maxSeq FROM sync_inbox').get() as any;
    let latestInboxSeq = maxInboxRow?.maxSeq || 0;

    if (sinceInboxRowId !== undefined) {
      const inboxRows = this.db.prepare(`
        SELECT rowid as seq, * FROM sync_inbox
        WHERE rowid > ?
        ORDER BY rowid ASC
        LIMIT ?
      `).all(sinceInboxRowId, safeLimit) as any[];

      inboxEnvelopes = inboxRows.map((r) => {
        let parsed: any;
        try { parsed = JSON.parse(r.payload_json); } catch { parsed = r.payload_json; }
        const payloadStr = typeof r.payload_json === 'string' ? r.payload_json : JSON.stringify(parsed ?? {});
        return {
          seq: r.seq,
          id: r.id,
          originTerminalId: r.origin_terminal_id || this.terminalId,
          originStoreId: r.origin_store_id || this.storeId,
          licenseId: this.licenseId,
          entityType: r.entity_type as SyncEntityType,
          entityId: r.entity_id,
          changeType: r.change_type as SyncChangeType,
          payload: parsed,
          lamportTimestamp: r.lamport_timestamp || this.clock.getTime(),
          nonce: '',
          signature: SyncAuth.signPayload(payloadStr, hmacKey),
          createdAt: r.processed_at
        };
      });

      if (inboxRows.length > 0) {
        latestInboxSeq = inboxRows[inboxRows.length - 1].seq;
      }
    }

    return {
      envelopes: [...outboxEnvelopes, ...inboxEnvelopes],
      latestSeq,
      latestInboxSeq
    };
  }

  // -------------------------------------------------------------
  // HTTP REST Mesh Handlers
  // -------------------------------------------------------------

  private startHttpServer(): Promise<void> {
    return new Promise((resolve) => {
      this.httpServer = http.createServer((req, res) => {
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        const method = req.method;

        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

        if (method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }

        // GET /sync/health
        if (method === 'GET' && url.pathname === '/sync/health') {
          res.writeHead(200);
          res.end(JSON.stringify({
            success: true,
            terminalId: this.terminalId,
            deviceName: this.deviceName,
            storeId: this.storeId,
            licenseId: this.licenseId,
            authorityUrl: this.authorityUrl,
            port: this.httpPort,
            isMaster: this.isMaster,
            lamportTime: this.clock.getTime()
          }));
          return;
        }

        // GET /sync/peers
        if (method === 'GET' && url.pathname === '/sync/peers') {
          const peers = this.peerRepo.getActivePeers();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, peers }));
          return;
        }

        // GET /sync/pull (Peer-to-peer catch-up + multi-hop relay for offline LAN / direct Ethernet cable)
        if (method === 'GET' && url.pathname === '/sync/pull') {
          const reqLicId = url.searchParams.get('licenseId') || '';
          const reqStoreId = url.searchParams.get('storeId') || '';
          const sinceSeq = Number(url.searchParams.get('sinceSeq') || '0');
          const rawInboxSeq = url.searchParams.get('sinceInboxSeq');
          const sinceInboxSeq = rawInboxSeq !== null ? Number(rawInboxSeq) : undefined;
          const limit = Number(url.searchParams.get('limit') || '500');

          if (!this.isAuthorizedPeerTenant(reqLicId, reqStoreId)) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, error: 'License / Store mismatch' }));
            return;
          }

          const feed = this.getLocalPullFeed(sinceSeq, limit, sinceInboxSeq);
          res.writeHead(200);
          res.end(JSON.stringify({
            success: true,
            envelopes: feed.envelopes,
            latestSeq: feed.latestSeq,
            latestInboxSeq: feed.latestInboxSeq
          }));
          return;
        }

        // POST /sync/push
        if (method === 'POST' && url.pathname === '/sync/push') {
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let aborted = false;

          req.on('data', (chunk: Buffer | string) => {
            if (aborted) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > 8 * 1024 * 1024) {
              aborted = true;
              res.writeHead(413);
              res.end(JSON.stringify({ success: false, error: 'Payload too large' }));
              req.destroy();
              return;
            }
            chunks.push(buf);
          });
          req.on('end', () => {
            if (aborted) return;
            try {
              const body = Buffer.concat(chunks).toString('utf-8');
              const reqData: SyncBatchRequest = JSON.parse(body);
              if (!this.isAuthorizedPeerTenant(reqData.licenseId, reqData.storeId)) {
                res.writeHead(403);
                res.end(JSON.stringify({ success: false, error: 'Store / License ID mismatch' }));
                return;
              }

              // Verify HMAC envelope signatures when signed
              const hmacKey = `bmt_lan_hmac_${this.licenseId || reqData.licenseId || this.storeId || reqData.storeId}`;
              for (const env of reqData.envelopes || []) {
                if (env.signature) {
                  const payloadStr = typeof env.payload === 'string' ? env.payload : JSON.stringify(env.payload ?? {});
                  if (!SyncAuth.verifySignature(payloadStr, env.signature, hmacKey)) {
                    res.writeHead(403);
                    res.end(JSON.stringify({ success: false, error: 'Invalid sync envelope HMAC signature' }));
                    return;
                  }
                }
              }

              // Register sender as active peer using actual senderPort (supports ephemeral port fallback)
              const senderIp = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
              if (senderIp && reqData.originTerminalId && reqData.originTerminalId !== this.terminalId) {
                const currentPeers = this.peerRepo.getActivePeers(30000);
                const alreadyKnown = currentPeers.some((p) => p.terminalId === reqData.originTerminalId);
                if (alreadyKnown || (currentPeers.length + 1) < this.maxDevices) {
                  this.peerRepo.upsertPeer({
                    terminalId: reqData.originTerminalId,
                    deviceName: `Peer (${reqData.originTerminalId.slice(0, 8)})`,
                    lanIp: senderIp,
                    port: reqData.senderPort || DEFAULT_PEER_PORT_FALLBACK,
                    isMaster: false,
                    syncStatus: 'ONLINE'
                  });
                }
              }

              // Advance Lamport clock based on highest timestamp in incoming batch
              const maxLamport = reqData.envelopes.reduce((max, e) => Math.max(max, e.lamportTimestamp || 0), 0);
              this.clock.witness(maxLamport);

              const response: SyncBatchResponse = this.inboundReplayer.processBatch(reqData.envelopes);
              res.writeHead(200);
              res.end(JSON.stringify(response));

              // Trigger reactive notification to UI if new records were accepted
              if (this.onReplicated && response.acceptedCount > 0) {
                try {
                  this.onReplicated(response);
                } catch {
                  // Ignore handler errors
                }
              }
            } catch (err: any) {
              res.writeHead(400);
              res.end(JSON.stringify({ success: false, error: err.message }));
            }
          });
          return;
        }

        res.writeHead(404);
        res.end(JSON.stringify({ success: false, error: 'Not found' }));
      });

      this.httpServer.on('error', (err: any) => {
        if (err.code === 'EADDRINUSE' && this.httpPort === 5175) {
          // Allow second instance on same test machine to bind ephemeral port cleanly
          this.httpServer?.listen(0, '0.0.0.0', () => {
            const addr = this.httpServer?.address();
            if (typeof addr === 'object' && addr) this.httpPort = addr.port;
            resolve();
          });
          return;
        }
        resolve();
      });

      this.httpServer.listen(this.httpPort, '0.0.0.0', () => {
        const addr = this.httpServer?.address();
        if (typeof addr === 'object' && addr) {
          this.httpPort = addr.port;
        }
        resolve();
      });
    });
  }

  // -------------------------------------------------------------
  // UDP + ARP Auto-Discovery Across Wi-Fi & Direct LAN Cable
  // -------------------------------------------------------------

  private startUdpDiscovery(): void {
    if (this.udpPort === 0) return;

    try {
      this.udpSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.udpSocket.on('error', () => { /* ignore */ });

      this.udpSocket.on('message', (msg, rinfo) => {
        try {
          const parsed = JSON.parse(msg.toString());
          if (!parsed) return;

          // Immediate unicast reply when a joining terminal probes the LAN/Wi-Fi
          if (parsed.type === 'BILLMATE_DISCOVER_PEERS') {
            if (parsed.terminalId === this.terminalId) return;
            const reply = this.buildBeaconBuffer();
            this.udpSocket?.send(reply, 0, reply.length, rinfo.port, rinfo.address);
            this.udpSocket?.send(reply, 0, reply.length, this.udpPort, rinfo.address);
            return;
          }

          const beacon: PeerBeacon = parsed;
          if (!beacon.terminalId || beacon.terminalId === this.terminalId) return;
          if (!this.isAuthorizedPeerTenant(beacon.licenseId, beacon.storeId)) return;

          const currentPeers = this.peerRepo.getActivePeers(30000);
          const alreadyKnown = currentPeers.some((p) => p.terminalId === beacon.terminalId);
          // currentPeers.length (active other peers) + 1 (self) >= maxDevices means seat limit reached
          if (!alreadyKnown && (currentPeers.length + 1) >= this.maxDevices) {
            return;
          }

          this.peerRepo.upsertPeer({
            terminalId: beacon.terminalId,
            deviceName: beacon.deviceName || 'Peer Terminal',
            lanIp: rinfo.address,
            port: beacon.port || 5175,
            isMaster: Boolean(beacon.isMaster),
            syncStatus: 'ONLINE'
          });
        } catch {
          // Ignore malformed UDP packet
        }
      });

      this.udpSocket.bind(this.udpPort, '0.0.0.0', () => {
        try {
          this.udpSocket?.setBroadcast(true);
        } catch { /* fallback */ }
        for (const iface of getLocalIpv4Interfaces()) {
          if (!iface.isVirtual) {
            try { this.udpSocket?.addMembership(DISCOVERY_MULTICAST_GROUP, iface.address); } catch { /* ignore */ }
          }
        }
        this.broadcastBeacon();
      });

      // Broadcast heartbeat every 4 seconds + periodic ARP neighbor check for direct LAN cables
      let tickCounter = 0;
      this.beaconInterval = setInterval(() => {
        this.broadcastBeacon();
        tickCounter++;
        if (tickCounter % 3 === 1) {
          this.probeArpNeighbors().catch(() => {});
        }
      }, 4000);
      this.beaconInterval.unref?.();

      this.probeArpNeighbors().catch(() => {});
    } catch (e) {
      console.warn('[SyncDaemon] UDP discovery unavailable, falling back to ARP/Central sync:', e);
    }
  }

  private buildBeaconBuffer(): Buffer {
    const beacon: PeerBeacon = {
      type: 'BILLMATE_PEER_BEACON',
      terminalId: this.terminalId,
      deviceName: this.deviceName,
      storeId: this.storeId,
      licenseId: this.licenseId || undefined,
      authorityUrl: this.authorityUrl || undefined,
      lanIp: '0.0.0.0',
      port: this.httpPort,
      isMaster: this.isMaster,
      version: '1.0.0',
      timestamp: Date.now()
    };
    return Buffer.from(JSON.stringify(beacon));
  }

  private broadcastBeacon(): void {
    if (!this.udpSocket) return;
    const message = this.buildBeaconBuffer();
    for (const target of getAllBroadcastTargets()) {
      try {
        this.udpSocket.send(message, 0, message.length, this.udpPort, target);
      } catch {
        // Ignore busy interface
      }
    }
  }

  /**
   * Probes OS ARP neighbor IPs directly over HTTP `/sync/health`.
   * Guarantees automatic peer detection over direct PC-to-PC LAN cables (169.254.x.x)
   * even when Windows Public Network Firewall drops UDP broadcast packets.
   */
  private async probeArpNeighbors(): Promise<void> {
    if (!this.licenseId && this.storeId === 'store_default') return;
    const neighbors = await getArpNeighborIps(500);
    const candidateIps = new Set<string>(neighbors.slice(0, 32));

    // If no active peers have been found yet via UDP/ARP, also sweep local /24 TCP :5175
    if (this.peerRepo.getActivePeers().length === 0) {
      const openSweepHosts = await scanLocalSubnetsForTcpPort(this.httpPort || 5175, 320, 64, false);
      for (const ip of openSweepHosts) candidateIps.add(ip);
    }

    await Promise.all(
      Array.from(candidateIps).map(async (ip) => {
        try {
          const res = await fetch(`http://${ip}:5175/sync/health`, {
            method: 'GET',
            signal: AbortSignal.timeout(500)
          });
          if (!res.ok) return;
          const h = (await res.json()) as any;
          if (!h?.success || !h.terminalId || h.terminalId === this.terminalId) return;
          if (!this.isAuthorizedPeerTenant(h.licenseId, h.storeId)) return;

          this.peerRepo.upsertPeer({
            terminalId: h.terminalId,
            deviceName: h.deviceName || 'Peer POS Terminal',
            lanIp: ip,
            port: h.port || 5175,
            isMaster: Boolean(h.isMaster),
            syncStatus: 'ONLINE'
          });
        } catch {
          // Ignore non-POS neighbor
        }
      })
    );
  }

  public getActivePeers() {
    return this.peerRepo.getActivePeers();
  }
}

const DEFAULT_PEER_PORT_FALLBACK = 5175;
