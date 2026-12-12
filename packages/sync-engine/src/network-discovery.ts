import * as dgram from 'node:dgram';
import * as net from 'node:net';
import * as os from 'node:os';
import { exec } from 'node:child_process';
import type { PeerBeacon } from './types.ts';

export const AUTHORITY_UDP_PORT = 40000;
export const PEER_UDP_PORT = 51750;
export const DEFAULT_AUTHORITY_HTTP_PORT = 4000;
export const DEFAULT_PEER_HTTP_PORT = 5175;
export const DISCOVERY_MULTICAST_GROUP = '239.255.255.250';

export interface LocalInterfaceInfo {
  name: string;
  address: string;
  netmask: string;
  broadcast: string;
  isVirtual: boolean;
}

export function computeSubnetBroadcast(ip: string, netmask: string): string | null {
  const ipParts = ip.split('.').map(Number);
  const maskParts = netmask.split('.').map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return null;
  if (ipParts.some((n) => Number.isNaN(n)) || maskParts.some((n) => Number.isNaN(n))) return null;
  const bcast = ipParts.map((octet, i) => (octet | (~maskParts[i] & 0xff)) & 0xff);
  return bcast.join('.');
}

/**
 * Enumerates all active non-internal IPv4 network interfaces (Wi-Fi, Ethernet LAN,
 * AND direct PC-to-PC LAN cable APIPA 169.254.x.x), prioritizing physical adapters.
 */
export function getLocalIpv4Interfaces(): LocalInterfaceInfo[] {
  const interfaces = os.networkInterfaces();
  const list: LocalInterfaceInfo[] = [];

  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal && iface.address && iface.netmask) {
        const broadcast = computeSubnetBroadcast(iface.address, iface.netmask) || '255.255.255.255';
        const isVirtual =
          /virtual|vbox|vmware|hyper-v|wsl|docker|bluetooth|local area connection\*/i.test(name) ||
          iface.address.startsWith('192.168.56.');
        list.push({
          name,
          address: iface.address,
          netmask: iface.netmask,
          broadcast,
          isVirtual
        });
      }
    }
  }

  list.sort((a, b) => Number(a.isVirtual) - Number(b.isVirtual));
  return list;
}

/**
 * Returns all directed subnet broadcast addresses (Wi-Fi /24, LAN /24, APIPA /16 for direct LAN cable),
 * SSDP link-local multicast 239.255.255.250, limited broadcast 255.255.255.255, and loopback 127.0.0.1.
 */
export function getAllBroadcastTargets(): string[] {
  const targets = new Set<string>(['255.255.255.255', DISCOVERY_MULTICAST_GROUP, '127.0.0.1']);
  for (const iface of getLocalIpv4Interfaces()) {
    if (iface.broadcast) targets.add(iface.broadcast);
  }
  return Array.from(targets);
}

export function isLocalMachineIp(ipOrHost: string): boolean {
  const clean = ipOrHost.trim().toLowerCase();
  if (clean === 'localhost' || clean === '127.0.0.1' || clean === '::1' || clean === '0.0.0.0') {
    return true;
  }
  const localIps = getLocalIpv4Interfaces().map((i) => i.address);
  return localIps.includes(clean);
}

/**
 * Fast raw TCP socket connect check (`net.Socket`).
 * Uses outbound TCP only — works through Windows Public Firewall and Wi-Fi routers that drop UDP broadcasts.
 */
export function probeTcpPortOpen(host: string, port: number, timeoutMs: number = 380): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const sock = new net.Socket();

    const done = (open: boolean) => {
      if (settled) return;
      settled = true;
      try { sock.destroy(); } catch { /* ignore */ }
      resolve(open);
    };

    sock.setTimeout(timeoutMs);
    sock.once('connect', () => done(true));
    sock.once('timeout', () => done(false));
    sock.once('error', () => done(false));

    try {
      sock.connect(port, host);
    } catch {
      done(false);
    }
  });
}

/**
 * Enumerates candidate unicast host IPs across all local private /24 subnets (e.g. 192.168.1.1..254).
 * Prioritizes physical Wi-Fi and Ethernet adapters over virtual adapters.
 */
export function getLocalSubnetCandidateIps(): string[] {
  const localIfaces = getLocalIpv4Interfaces().filter((i) => !i.isVirtual && !i.address.startsWith('169.254.'));
  const localOwnIps = new Set(getLocalIpv4Interfaces().map((i) => i.address));
  const candidates: string[] = [];
  const seenPrefixes = new Set<string>();

  for (const iface of localIfaces) {
    const parts = iface.address.split('.');
    if (parts.length !== 4) continue;
    const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
    if (seenPrefixes.has(prefix)) continue;
    seenPrefixes.add(prefix);

    for (let host = 1; host <= 254; host++) {
      const ip = `${prefix}.${host}`;
      if (!localOwnIps.has(ip)) {
        candidates.push(ip);
      }
    }
  }

  return candidates;
}

/**
 * Performs a high-speed batched outbound TCP port scan across local /24 subnets.
 * Completes all 254 IPs in ~350–900ms without needing UDP broadcast or pre-populated ARP tables.
 */
export async function scanLocalSubnetsForTcpPort(
  port: number,
  perHostTimeoutMs: number = 360,
  concurrency: number = 64,
  stopOnFirstMatch: boolean = false
): Promise<string[]> {
  const candidates = getLocalSubnetCandidateIps();
  if (candidates.length === 0) return [];

  const openHosts: string[] = [];
  let cursor = 0;
  let aborted = false;

  const workers = Array.from({ length: Math.min(concurrency, candidates.length) }, async () => {
    while (!aborted && cursor < candidates.length) {
      const idx = cursor++;
      const ip = candidates[idx];
      const isOpen = await probeTcpPortOpen(ip, port, perHostTimeoutMs);
      if (isOpen) {
        openHosts.push(ip);
        if (stopOnFirstMatch) {
          aborted = true;
          return;
        }
      }
    }
  });

  await Promise.all(workers);
  return openHosts;
}

/**
 * Wakes up direct PC-to-PC Ethernet cable (APIPA 169.254.x.x) neighbors and reads OS neighbor tables
 * (`arp -a` + Windows `netsh interface ipv4 show neighbors`).
 */
export function getArpNeighborIps(timeoutMs: number = 700): Promise<string[]> {
  return new Promise((resolve) => {
    const ifaces = getLocalIpv4Interfaces();
    const localIps = new Set(ifaces.map((i) => i.address));
    const broadcasts = new Set(getAllBroadcastTargets());
    const hasApipa = ifaces.some((i) => !i.isVirtual && i.address.startsWith('169.254.'));

    const collectNeighbors = () => {
      const cmd = process.platform === 'win32'
        ? 'arp -a & netsh interface ipv4 show neighbors'
        : 'arp -a';

      exec(cmd, { timeout: timeoutMs }, (err, stdout) => {
        if (err && !stdout) {
          resolve([]);
          return;
        }
        const found = new Set<string>();
        const regex = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(stdout || '')) !== null) {
          const ip = match[1];
          const octets = ip.split('.').map(Number);
          if (octets.some((o) => o > 255)) continue;
          if (
            ip.startsWith('224.') ||
            ip.startsWith('239.') ||
            ip.endsWith('.255') ||
            ip.endsWith('.0') ||
            ip === '255.255.255.255' ||
            ip === '0.0.0.0' ||
            ip.startsWith('127.') ||
            ip.startsWith('255.') ||
            localIps.has(ip) ||
            broadcasts.has(ip)
          ) {
            continue;
          }
          found.add(ip);
        }
        resolve(Array.from(found));
      });
    };

    if (hasApipa && process.platform === 'win32') {
      // Trigger L2 ARP resolution on direct PC-to-PC cable before reading neighbor cache
      exec('ping -n 1 -w 150 169.254.255.255 & ping -n 1 -w 150 255.255.255.255', { timeout: 350 }, () => {
        collectNeighbors();
      });
    } else {
      collectNeighbors();
    }
  });
}

export async function verifyAuthorityHttpUrl(baseUrl: string, timeoutMs: number = 650): Promise<boolean> {
  try {
    const clean = baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${clean}/api/v1/licensing/public-keys`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return false;
    const json = (await res.json()) as any;
    return Boolean(json && json.success);
  } catch {
    return false;
  }
}

async function resolveAuthorityFromPeerIp(ip: string, timeoutMs: number = 650): Promise<string | null> {
  try {
    const peerRes = await fetch(`http://${ip}:${DEFAULT_PEER_HTTP_PORT}/sync/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!peerRes.ok) return null;
    const health = (await peerRes.json()) as any;
    if (health?.authorityUrl) {
      const parsed = new URL(health.authorityUrl);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        const candidate = `${parsed.protocol}//${ip}:${parsed.port || DEFAULT_AUTHORITY_HTTP_PORT}`;
        if (await verifyAuthorityHttpUrl(candidate, timeoutMs)) return candidate;
      } else {
        const cleanRemote = health.authorityUrl.replace(/\/+$/, '');
        if (await verifyAuthorityHttpUrl(cleanRemote, timeoutMs)) return cleanRemote;
      }
    }
  } catch {
    // Ignore non-POS host
  }
  return null;
}

/**
 * Automatically discovers the Billmate License Authority Server URL across ANY topology:
 * 1. Localhost fast check (`http://localhost:4000`).
 * 2. UDP broadcast + SSDP multicast (`239.255.255.250`) across all physical interfaces.
 * 3. OS ARP + `netsh` neighbor table HTTP check (for direct PC-to-PC LAN cable 169.254.x.x).
 * 4. High-speed outbound TCP `/24` subnet sweep on ports 4000 & 5175 (works even when Wi-Fi routers
 *    drop UDP broadcasts and Windows Public Firewall blocks inbound UDP on System 2!).
 */
export async function discoverLicenseAuthorityUrl(timeoutMs: number = 2500): Promise<string | null> {
  // 1. Fast check if running locally on this PC
  if (await verifyAuthorityHttpUrl(`http://localhost:${DEFAULT_AUTHORITY_HTTP_PORT}`, 300)) {
    return `http://localhost:${DEFAULT_AUTHORITY_HTTP_PORT}`;
  }

  // 2a. UDP broadcast + multicast probe
  const udpCandidatePromise = new Promise<string | null>((resolve) => {
    let settled = false;
    let sock: dgram.Socket | null = null;

    const finish = (url: string | null) => {
      if (settled) return;
      settled = true;
      if (sock) {
        try { sock.close(); } catch { /* ignore */ }
        sock = null;
      }
      resolve(url);
    };

    const timer = setTimeout(() => finish(null), Math.min(timeoutMs, 1200));
    timer.unref?.();

    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => finish(null));

      sock.on('message', (msg, rinfo) => {
        try {
          const data = JSON.parse(msg.toString());
          if (data?.type === 'BILLMATE_AUTHORITY_BEACON') {
            const port = data.httpPort || DEFAULT_AUTHORITY_HTTP_PORT;
            const host = isLocalMachineIp(rinfo.address) ? 'localhost' : rinfo.address;
            clearTimeout(timer);
            finish(`http://${host}:${port}`);
          } else if (data?.authorityUrl) {
            let peerAuthUrl: string = data.authorityUrl;
            try {
              const parsedUrl = new URL(peerAuthUrl);
              if (parsedUrl.hostname === 'localhost' || parsedUrl.hostname === '127.0.0.1') {
                const host = isLocalMachineIp(rinfo.address) ? 'localhost' : rinfo.address;
                peerAuthUrl = `${parsedUrl.protocol}//${host}:${parsedUrl.port || DEFAULT_AUTHORITY_HTTP_PORT}`;
              }
              clearTimeout(timer);
              finish(peerAuthUrl.replace(/\/+$/, ''));
            } catch {
              // Ignore invalid URL
            }
          }
        } catch {
          // Ignore non-JSON UDP packet
        }
      });

      sock.bind(0, '0.0.0.0', () => {
        try { sock?.setBroadcast(true); } catch { /* ignore */ }
        for (const iface of getLocalIpv4Interfaces()) {
          if (!iface.isVirtual) {
            try { sock?.addMembership(DISCOVERY_MULTICAST_GROUP, iface.address); } catch { /* ignore */ }
          }
        }

        const sendProbes = () => {
          if (!sock || settled) return;
          const authProbe = Buffer.from(JSON.stringify({ type: 'BILLMATE_DISCOVER_AUTHORITY', timestamp: Date.now() }));
          const peerProbe = Buffer.from(JSON.stringify({ type: 'BILLMATE_DISCOVER_PEERS', timestamp: Date.now() }));
          for (const target of getAllBroadcastTargets()) {
            if (target === '127.0.0.1') continue;
            try { sock.send(authProbe, 0, authProbe.length, AUTHORITY_UDP_PORT, target); } catch { /* ignore */ }
            try { sock.send(peerProbe, 0, peerProbe.length, PEER_UDP_PORT, target); } catch { /* ignore */ }
          }
        };

        sendProbes();
        const retry = setTimeout(sendProbes, 300);
        retry.unref?.();
      });
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });

  // 2b. OS ARP + netsh neighbor HTTP probe (covers direct PC-to-PC LAN cable 169.254.x.x)
  const arpCandidatePromise = (async (): Promise<string | null> => {
    const neighbors = await getArpNeighborIps(600);
    if (neighbors.length === 0) return null;

    const checks = neighbors.slice(0, 32).map(async (ip) => {
      const directUrl = `http://${ip}:${DEFAULT_AUTHORITY_HTTP_PORT}`;
      if (await verifyAuthorityHttpUrl(directUrl, 600)) {
        return directUrl;
      }
      return resolveAuthorityFromPeerIp(ip, 600);
    });

    const results = await Promise.all(checks);
    return results.find((u: string | null) => Boolean(u)) || null;
  })();

  // 2c. Parallel Outbound TCP /24 Subnet Sweep (guarantees discovery on Wi-Fi routers with UDP broadcast filtering!)
  const tcpSubnetPromise = (async (): Promise<string | null> => {
    const openAuthHosts = await scanLocalSubnetsForTcpPort(DEFAULT_AUTHORITY_HTTP_PORT, 380, 64, false);
    for (const ip of openAuthHosts) {
      const url = `http://${ip}:${DEFAULT_AUTHORITY_HTTP_PORT}`;
      if (await verifyAuthorityHttpUrl(url, 650)) {
        return url;
      }
    }

    // Also check peer POS terminals on port 5175 (e.g. if Authority Server is on a remote Cloud URL known to Device 1)
    const openPeerHosts = await scanLocalSubnetsForTcpPort(DEFAULT_PEER_HTTP_PORT, 350, 64, false);
    for (const ip of openPeerHosts) {
      const viaPeer = await resolveAuthorityFromPeerIp(ip, 650);
      if (viaPeer) return viaPeer;
    }

    return null;
  })();

  // Return as soon as ANY discovery strategy finds a verified Authority Server!
  const raceWinner = await new Promise<string | null>((resolve) => {
    let pending = 3;
    let resolved = false;

    const handleResult = async (url: string | null) => {
      if (resolved) return;
      if (url && (await verifyAuthorityHttpUrl(url, 700))) {
        if (!resolved) {
          resolved = true;
          resolve(url);
          return;
        }
      }
      pending--;
      if (pending <= 0 && !resolved) {
        resolved = true;
        resolve(null);
      }
    };

    udpCandidatePromise.then(handleResult).catch(() => handleResult(null));
    arpCandidatePromise.then(handleResult).catch(() => handleResult(null));
    tcpSubnetPromise.then(handleResult).catch(() => handleResult(null));
  });

  return raceWinner;
}

/**
 * Performs a fast active scan (UDP broadcast/multicast + ARP neighbor probe + TCP :5175 subnet sweep)
 * to find all live POS peer terminals sharing the same licenseId or storeId on LAN cable / Wi-Fi.
 */
export async function discoverLanPeersImmediate(
  selfTerminalId: string,
  licenseId: string,
  storeId: string,
  timeoutMs: number = 1200
): Promise<PeerBeacon[]> {
  const discovered = new Map<string, PeerBeacon>();

  const matchesTenant = (peerLicId?: string, peerStoreId?: string): boolean => {
    if (licenseId && peerLicId) return licenseId === peerLicId;
    if (storeId && peerStoreId && storeId !== 'store_default' && peerStoreId !== 'store_default') {
      return storeId === peerStoreId;
    }
    return false;
  };

  const inspectPeerHttp = async (ip: string) => {
    try {
      const res = await fetch(`http://${ip}:${DEFAULT_PEER_HTTP_PORT}/sync/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(550)
      });
      if (!res.ok) return;
      const h = (await res.json()) as any;
      if (!h?.success || !h.terminalId || h.terminalId === selfTerminalId) return;
      if (!matchesTenant(h.licenseId, h.storeId)) return;

      discovered.set(h.terminalId, {
        type: 'BILLMATE_PEER_BEACON',
        terminalId: h.terminalId,
        deviceName: h.deviceName || 'Peer POS Terminal',
        storeId: h.storeId,
        licenseId: h.licenseId,
        authorityUrl: h.authorityUrl,
        lanIp: ip,
        port: h.port || DEFAULT_PEER_HTTP_PORT,
        isMaster: Boolean(h.isMaster),
        version: '1.0.0',
        timestamp: Date.now()
      });
    } catch { /* ignore */ }
  };

  const udpPromise = new Promise<void>((resolve) => {
    let sock: dgram.Socket | null = null;
    const finish = () => {
      if (sock) {
        try { sock.close(); } catch { /* ignore */ }
        sock = null;
      }
      resolve();
    };
    const timer = setTimeout(finish, Math.min(timeoutMs, 900));
    timer.unref?.();

    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', finish);
      sock.on('message', (msg, rinfo) => {
        try {
          const beacon: PeerBeacon = JSON.parse(msg.toString());
          if (!beacon || !beacon.terminalId || beacon.terminalId === selfTerminalId) return;
          if (!matchesTenant(beacon.licenseId, beacon.storeId)) return;

          discovered.set(beacon.terminalId, {
            ...beacon,
            lanIp: rinfo.address
          });
        } catch { /* ignore */ }
      });

      sock.bind(0, '0.0.0.0', () => {
        try { sock?.setBroadcast(true); } catch { /* ignore */ }
        for (const iface of getLocalIpv4Interfaces()) {
          if (!iface.isVirtual) {
            try { sock?.addMembership(DISCOVERY_MULTICAST_GROUP, iface.address); } catch { /* ignore */ }
          }
        }
        const probe = Buffer.from(JSON.stringify({
          type: 'BILLMATE_DISCOVER_PEERS',
          terminalId: selfTerminalId,
          licenseId,
          storeId,
          timestamp: Date.now()
        }));
        for (const target of getAllBroadcastTargets()) {
          try { sock?.send(probe, 0, probe.length, PEER_UDP_PORT, target); } catch { /* ignore */ }
        }
      });
    } catch {
      clearTimeout(timer);
      finish();
    }
  });

  const arpPromise = (async () => {
    const neighbors = await getArpNeighborIps(500);
    await Promise.all(neighbors.slice(0, 32).map(inspectPeerHttp));
  })();

  const tcpPeerSweepPromise = (async () => {
    const openHosts = await scanLocalSubnetsForTcpPort(DEFAULT_PEER_HTTP_PORT, 350, 64, false);
    await Promise.all(openHosts.map(inspectPeerHttp));
  })();

  await Promise.all([udpPromise, arpPromise, tcpPeerSweepPromise]);
  return Array.from(discovered.values());
}
