import * as crypto from 'node:crypto';
import * as http from 'node:http';
import * as dgram from 'node:dgram';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LicenseAuthorityService } from '../../../../packages/licensing-core/src/server/license-service.ts';
import { CentralSyncRelay, type RelaySyncEnvelope } from '../../../../packages/licensing-core/src/server/sync-relay.ts';
import { UpdateReleaseRegistry, compareSemver, type PublishReleaseDTO } from './update-registry.ts';
import type {
  ActivateDeviceDTO,
  CreateBusinessDTO,
  CreateCustomerDTO,
  CreateLicenseDTO,
  UpdateBusinessDTO,
  UpdateCustomerDTO,
  UpdateLicenseDTO
} from '../../../../packages/licensing-core/src/types.ts';
import { AdminAuthManager, type AuthorityAdminRole } from './auth/admin-auth-manager.ts';
import { authenticateAdminRequest } from './auth/guard.ts';
import { AuthorityDiagnosticsRepository, type SupportIssueStatus } from './diagnostics-repository.ts';
import { SlidingWindowRateLimiter } from './security/rate-limiter.ts';
import { buildPublicInvoiceVerifierHtml } from './public-invoice-verifier.ts';
import { verifySignedInvoiceToken } from '../../../../packages/licensing-client/src/invoice-signature.ts';

export const AUTHORITY_UDP_DISCOVERY_PORT = 40000;

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function computeSubnetBroadcast(ip: string, netmask: string): string | null {
  const ipParts = ip.split('.').map(Number);
  const maskParts = netmask.split('.').map(Number);
  if (ipParts.length !== 4 || maskParts.length !== 4) return null;
  if (ipParts.some((n) => Number.isNaN(n)) || maskParts.some((n) => Number.isNaN(n))) return null;
  const bcast = ipParts.map((octet, i) => (octet | (~maskParts[i] & 0xff)) & 0xff);
  return bcast.join('.');
}

function getAllBroadcastTargets(): string[] {
  const targets = new Set<string>(['255.255.255.255', '239.255.255.250', '127.0.0.1']);
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal && iface.address && iface.netmask) {
        const bcast = computeSubnetBroadcast(iface.address, iface.netmask);
        if (bcast) targets.add(bcast);
      }
    }
  }
  return Array.from(targets);
}

function getLocalLanUrls(port: number): string[] {
  const urls: string[] = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    if (/virtual|vbox|vmware|hyper-v|wsl|docker|bluetooth|local area connection\*/i.test(name)) continue;
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal && iface.address && !iface.address.startsWith('192.168.56.')) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  return urls;
}

export class LicenseAuthorityServer {
  private service: LicenseAuthorityService;
  private syncRelay: CentralSyncRelay;
  private updateRegistry: UpdateReleaseRegistry;
  private authManager: AdminAuthManager;
  private diagnosticsRepo: AuthorityDiagnosticsRepository;
  private server: http.Server | null = null;
  private udpDiscoverySocket: dgram.Socket | null = null;
  private udpBeaconTimer: NodeJS.Timeout | null = null;
  private port: number;
  private actualBoundPort: number;
  private activationRateLimiter: SlidingWindowRateLimiter;
  private adminLoginRateLimiter: SlidingWindowRateLimiter;
  private diagnosticsRateLimiter: SlidingWindowRateLimiter;
  private adminSecretToken: string;

  constructor(
    service?: LicenseAuthorityService,
    port: number = Number(process.env.PORT || process.env.BILLMATE_AUTHORITY_PORT || 4000),
    adminSecretToken: string = process.env.BILLMATE_ADMIN_TOKEN || 'bmt_admin_secret_token_2026',
    syncStoragePath?: string,
    updatesStorageDir?: string | null,
    adminAuthStoragePath?: string,
    diagnosticsStoragePath?: string
  ) {
    this.service = service || new LicenseAuthorityService('bmt_key_2026_01');
    // Use in-memory DBs when ephemeral port 0 is used in automated tests unless explicitly specified
    const defaultSyncStorage = syncStoragePath ?? (port === 0 ? ':memory:' : undefined);
    this.syncRelay = new CentralSyncRelay(defaultSyncStorage);
    const resolvedUpdatesDir = updatesStorageDir !== undefined ? updatesStorageDir : (port === 0 ? null : undefined);
    this.updateRegistry = new UpdateReleaseRegistry(this.service, resolvedUpdatesDir);
    this.authManager = new AdminAuthManager(adminAuthStoragePath ?? (port === 0 ? ':memory:' : undefined));
    this.diagnosticsRepo = new AuthorityDiagnosticsRepository(diagnosticsStoragePath ?? (port === 0 ? ':memory:' : undefined));
    this.port = port;
    this.actualBoundPort = port;
    this.activationRateLimiter = new SlidingWindowRateLimiter(5, 600000); // 5 attempts per 10 min
    this.adminLoginRateLimiter = new SlidingWindowRateLimiter(5, 900000); // 5 failed admin logins per 15 min
    this.diagnosticsRateLimiter = new SlidingWindowRateLimiter(120, 60000); // 120 telemetry calls per min per IP
    this.adminSecretToken = adminSecretToken;
  }

  public getUpdateRegistry(): UpdateReleaseRegistry {
    return this.updateRegistry;
  }

  public getService(): LicenseAuthorityService {
    return this.service;
  }

  public getSyncRelay(): CentralSyncRelay {
    return this.syncRelay;
  }

  public getAuthManager(): AdminAuthManager {
    return this.authManager;
  }

  public getDiagnosticsRepository(): AuthorityDiagnosticsRepository {
    return this.diagnosticsRepo;
  }

  private resolvePortalDistDir(): string {
    if (process.env.BILLMATE_ADMIN_PORTAL_DIST) {
      return path.resolve(process.env.BILLMATE_ADMIN_PORTAL_DIST);
    }
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    return path.resolve(thisDir, '../../admin-app/dist');
  }

  private tryServeStaticAdminPortal(pathname: string, res: http.ServerResponse): boolean {
    if (process.env.BILLMATE_SERVE_ADMIN_PORTAL === 'false') {
      return false;
    }
    const rawPrefix = (process.env.BILLMATE_ADMIN_PORTAL_PATH || '/portal').trim();
    const portalPrefix = rawPrefix.startsWith('/') ? rawPrefix.replace(/\/+$/, '') : `/${rawPrefix.replace(/\/+$/, '')}`;

    if (pathname !== portalPrefix && !pathname.startsWith(`${portalPrefix}/`)) {
      return false;
    }

    const distDir = this.resolvePortalDistDir();
    const indexHtml = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtml)) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          success: false,
          code: 'PORTAL_BUNDLE_NOT_BUILT',
          error: 'Admin Portal static bundle is not built yet. Run `npm run build` inside apps/license-authority/admin-app.'
        })
      );
      return true;
    }

    if (pathname === portalPrefix) {
      res.writeHead(302, { Location: `${portalPrefix}/` });
      res.end();
      return true;
    }

    const relativeSubPath = decodeURIComponent(pathname.slice(portalPrefix.length + 1)).replace(/^\/+/, '');
    const candidatePath = path.resolve(distDir, relativeSubPath || 'index.html');

    // Prevent directory traversal outside distDir
    if (!candidatePath.startsWith(distDir)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ success: false, code: 'FORBIDDEN', error: 'Invalid path.' }));
      return true;
    }

    let targetFile = candidatePath;
    if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
      // SPA fallback only for non-asset routes
      if (path.extname(targetFile)) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: false, code: 'ASSET_NOT_FOUND', error: 'Static asset not found.' }));
        return true;
      }
      targetFile = indexHtml;
    }

    const ext = path.extname(targetFile).toLowerCase();
    const mime = STATIC_MIME_TYPES[ext] || 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', ext === '.html' ? 'no-store, no-cache, must-revalidate' : 'public, max-age=31536000, immutable');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; script-src 'self'; connect-src 'self' https: http:; frame-ancestors 'none';"
    );
    res.writeHead(200);
    fs.createReadStream(targetFile).pipe(res);
    return true;
  }

  public handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = req.method || 'GET';

    // -------------------------------------------------------------
    // 1. CORS & Security Response Headers
    // -------------------------------------------------------------
    const requestOrigin = typeof req.headers['origin'] === 'string' ? req.headers['origin'] : '';
    const allowedAdminOrigins = (process.env.BILLMATE_ADMIN_ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (pathname.startsWith('/api/v1/licensing/admin') && allowedAdminOrigins.length > 0) {
      if (requestOrigin && allowedAdminOrigins.includes(requestOrigin)) {
        res.setHeader('Access-Control-Allow-Origin', requestOrigin);
        res.setHeader('Vary', 'Origin');
      }
    } else {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin || '*');
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Range, X-Billmate-Device, X-Billmate-Sync-Token'
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    // Serve static password-gated Admin Portal SPA if enabled & requested
    if (method === 'GET' && this.tryServeStaticAdminPortal(pathname, res)) {
      return;
    }

    // Serve Public Anti-Forgery Ed25519 Invoice Verification Web Page for QR smartphone scans
    if (method === 'GET' && (pathname === '/verify-invoice' || pathname === '/verify-invoice/')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.writeHead(200);
      res.end(buildPublicInvoiceVerifierHtml());
      return;
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    const forwardedFor = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'];
    const rawForwardedIp = Array.isArray(forwardedFor)
      ? forwardedFor[0]
      : forwardedFor
        ? String(forwardedFor).split(',')[0].trim()
        : '';
    const clientIp = rawForwardedIp || req.socket.remoteAddress || '127.0.0.1';

    try {
      // Neutral root / health status (exposes zero tenant, key, or admin information)
      if (method === 'GET' && (pathname === '/' || pathname === '/health')) {
        res.writeHead(200);
        res.end(
          JSON.stringify({
            success: true,
            service: 'Billmate Licensing Endpoint',
            status: 'operational'
          })
        );
        return;
      }

      // -------------------------------------------------------------
      // 2. PUBLIC CUSTOMER ENDPOINTS (Device Activation, Public Keys & Invoice Anti-Forgery Verifier)
      // -------------------------------------------------------------

      if ((method === 'POST' || method === 'GET') && pathname === '/api/v1/public/verify-invoice') {
        const pubRate = this.diagnosticsRateLimiter.check(`pub_verify:${clientIp}`);
        if (!pubRate.isAllowed) {
          this.diagnosticsRateLimiter.recordFailure(`pub_verify:${clientIp}`);
          res.writeHead(429, { 'Retry-After': String(pubRate.retryAfterSeconds) });
          res.end(JSON.stringify({ success: false, code: 'RATE_LIMITED', error: 'Verification rate limit exceeded. Try again shortly.' }));
          return;
        }
        let query = url.searchParams.get('query') || url.searchParams.get('token') || url.searchParams.get('seal') || url.searchParams.get('inv') || '';
        let businessId = url.searchParams.get('businessId') || url.searchParams.get('bid') || undefined;
        if (method === 'POST') {
          const body = await this.parseJsonBody<{ query?: string; token?: string; tokenOrUrl?: string; businessId?: string }>(req);
          query = String(body?.query || body?.token || body?.tokenOrUrl || query || '').trim();
          businessId = body?.businessId || businessId;
        }
        if (!query) {
          res.writeHead(400);
          res.end(JSON.stringify({ success: false, error: 'Verification query, seal code, or BMV1 token is required.' }));
          return;
        }

        const trustedAuthPubKeys = Object.values(this.service.getTrustedPublicKeyRegistry()).map((k) => k.publicKey);

        // If short seal code or invoice number (not full BMV1 token), look up in synced authority_signed_invoices
        let tokenToVerify = query;
        let syncedRow: any | null = null;
        if (!query.includes('BMV1.')) {
          syncedRow = this.diagnosticsRepo.findSignedInvoiceByQuery(query, businessId);
          if (!syncedRow) {
            res.writeHead(200);
            res.end(
              JSON.stringify({
                success: true,
                data: {
                  isAuthentic: false,
                  tamperCode: 'MALFORMED_TOKEN',
                  reason: `No registered invoice or seal code "${query}" was found on Billmate Central Authority. Scan the full QR code printed on the invoice, or verify offline at the issuing showroom.`
                }
              })
            );
            return;
          }
          tokenToVerify = syncedRow.compact_token;
        }

        const prelim = verifySignedInvoiceToken(tokenToVerify, { trustedAuthorityPublicKeys: trustedAuthPubKeys });
        const registeredStoreKey = prelim.payload
          ? this.diagnosticsRepo.getRegisteredStoreInvoiceKey(prelim.payload.kid, prelim.payload.bid)
          : null;

        if (!syncedRow && prelim.payload?.inv) {
          syncedRow = this.diagnosticsRepo.findSignedInvoiceByQuery(prelim.payload.inv, prelim.payload.bid);
        }

        const verified = verifySignedInvoiceToken(tokenToVerify, {
          expectedStorePublicKeyRawBase64Url: registeredStoreKey?.public_key_raw_b64url || undefined,
          trustedAuthorityPublicKeys: trustedAuthPubKeys,
          isRevoked: syncedRow ? Boolean(syncedRow.is_revoked) : false
        });

        // Cross-check against synced ledger hash if already replicated to Central Server
        if (verified.isAuthentic && syncedRow && syncedRow.payload_sha256 !== verified.payloadSha256) {
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                isAuthentic: false,
                tamperCode: 'ED25519_SIGNATURE_MISMATCH',
                reason: 'FORGERY DETECTED: Document digest does not match the merchant’s immutable synced invoice ledger!'
              }
            })
          );
          return;
        }

        res.writeHead(200);
        res.end(
          JSON.stringify({
            success: true,
            data: {
              ...verified,
              serverLedgerRecorded: Boolean(syncedRow)
            }
          })
        );
        return;
      }

      if (method === 'POST' && pathname === '/api/v1/licensing/invoice-key/certify') {
        const body = await this.parseJsonBody<{
          licenseId: string;
          deviceId: string;
          syncToken?: string;
          storeKeyId: string;
          storePublicKeyRawBase64Url: string;
        }>(req);
        try {
          const syncToken = String(req.headers['x-billmate-sync-token'] || body.syncToken || '');
          const certRes = this.service.certifyStoreInvoiceSigningKey({
            licenseId: body.licenseId,
            deviceId: body.deviceId,
            syncToken: syncToken || undefined,
            storeKeyId: body.storeKeyId,
            storePublicKeyRawBase64Url: body.storePublicKeyRawBase64Url
          });
          this.diagnosticsRepo.registerStoreInvoiceKey({
            keyId: body.storeKeyId,
            licenseId: body.licenseId,
            businessId: certRes.businessId,
            publicKeyRawBase64Url: body.storePublicKeyRawBase64Url,
            authorityCertBase64Url: certRes.authorityCertificateBase64Url
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: certRes }));
          return;
        } catch (certErr: any) {
          res.writeHead(403);
          res.end(JSON.stringify({ success: false, code: certErr.code || 'CERTIFY_FAILED', error: certErr.message }));
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/v1/licensing/activate') {
        const body = await this.parseJsonBody<ActivateDeviceDTO>(req);
        const rateLimitKey = `${clientIp}:${body.deviceId || 'unknown'}`;

        const rateStatus = this.activationRateLimiter.check(rateLimitKey);
        if (!rateStatus.isAllowed) {
          res.writeHead(429, { 'Retry-After': String(rateStatus.retryAfterSeconds) });
          res.end(
            JSON.stringify({
              success: false,
              code: 'RATE_LIMITED',
              error: `Too many failed activation attempts. Please try again in ${rateStatus.retryAfterSeconds} seconds.`
            })
          );
          return;
        }

        try {
          const result = this.service.activateDevice(body, `CLIENT_POS_${clientIp}`);
          this.activationRateLimiter.reset(rateLimitKey);

          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                licenseArtifact: result.licenseArtifact,
                leaseArtifact: result.leaseArtifact,
                deviceRecord: result.deviceRecord,
                syncToken: result.syncToken,
                publicKeys: this.service.getTrustedPublicKeyRegistry()
              }
            })
          );
          return;
        } catch (activationErr: any) {
          this.activationRateLimiter.recordFailure(rateLimitKey);
          res.writeHead(400);
          res.end(
            JSON.stringify({
              success: false,
              code: activationErr.code || 'ACTIVATION_FAILED',
              error: activationErr.message || 'Invalid activation credentials.'
            })
          );
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/v1/licensing/lease/renew') {
        const body = await this.parseJsonBody<{ licenseId: string; deviceId: string; nonce?: string }>(req);
        try {
          const leaseArtifact = this.service.renewLease(body.licenseId, body.deviceId, body.nonce);
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: { leaseArtifact }
            })
          );
          return;
        } catch (renewErr: any) {
          const isRevokedOrForbidden =
            renewErr.code === 'LICENSE_REVOKED' ||
            renewErr.code === 'LICENSE_SUSPENDED' ||
            renewErr.code === 'LICENSE_EXPIRED' ||
            renewErr.code === 'DEVICE_DEACTIVATED';
          const statusCode = isRevokedOrForbidden ? 403 : renewErr.code === 'NOT_FOUND' ? 404 : 400;
          res.writeHead(statusCode);
          res.end(
            JSON.stringify({
              success: false,
              code: renewErr.code || 'LEASE_RENEWAL_FAILED',
              error: renewErr.message || 'Lease renewal failed.'
            })
          );
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/v1/licensing/validate') {
        const body = await this.parseJsonBody<{ licenseId: string; deviceId: string }>(req);
        try {
          const result = this.service.validateHeartbeat(body.licenseId, body.deviceId);
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: result }));
          return;
        } catch (valErr: any) {
          res.writeHead(404);
          res.end(
            JSON.stringify({
              success: false,
              code: valErr.code || 'NOT_FOUND',
              error: valErr.message || 'License not found.'
            })
          );
          return;
        }
      }

      if (method === 'GET' && pathname === '/api/v1/licensing/public-keys') {
        const registry = this.service.getTrustedPublicKeyRegistry();
        res.writeHead(200);
        res.end(JSON.stringify({ success: true, data: registry }));
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/licensing/discover') {
        const isVps = process.env.BILLMATE_VPS_MODE === 'true';
        res.writeHead(200);
        res.end(
          JSON.stringify({
            success: true,
            service: 'billmate-license-authority',
            version: '1.0.0',
            httpPort: this.actualBoundPort,
            lanUrls: isVps ? [] : getLocalLanUrls(this.actualBoundPort)
          })
        );
        return;
      }

      // -------------------------------------------------------------
      // 2a. SIGNED SOFTWARE UPDATE FEED & RESUMABLE BINARY DELIVERY
      // -------------------------------------------------------------

      if (method === 'GET' && pathname === '/api/v1/updates/latest') {
        const currentVersion = url.searchParams.get('currentVersion') || '1.0.0';
        const channel = (url.searchParams.get('channel') === 'beta' ? 'beta' : 'stable') as 'stable' | 'beta';
        const latest = this.updateRegistry.getLatest(channel);
        const hostHeader = req.headers.host || `localhost:${this.actualBoundPort}`;
        const proto = req.headers['x-forwarded-proto']
          ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
          : 'http';

        if (!latest) {
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                updateAvailable: false,
                currentVersion,
                latest: null,
                publicKeys: this.service.getTrustedPublicKeyRegistry()
              }
            })
          );
          return;
        }

        const hasBinary = Boolean(latest.hasInstallerBinary ?? this.updateRegistry.hasBinary(latest.fileName));
        const updateAvailable = hasBinary && compareSemver(latest.version, currentVersion) > 0;
        const downloadUrl = hasBinary
          ? `${proto}://${hostHeader}/api/v1/updates/download/${encodeURIComponent(latest.fileName)}`
          : null;
        const downloadPath = hasBinary
          ? `/api/v1/updates/download/${encodeURIComponent(latest.fileName)}`
          : null;

        res.writeHead(200);
        res.end(
          JSON.stringify({
            success: true,
            data: {
              updateAvailable,
              currentVersion,
              latest: hasBinary ? latest : null,
              downloadUrl,
              downloadPath,
              publicKeys: this.service.getTrustedPublicKeyRegistry()
            }
          })
        );
        return;
      }

      if (method === 'GET' && pathname === '/api/v1/updates/history') {
        const channel = (url.searchParams.get('channel') === 'beta' ? 'beta' : 'stable') as 'stable' | 'beta';
        const history = this.updateRegistry.getHistory(channel);
        res.writeHead(200);
        res.end(
          JSON.stringify({
            success: true,
            data: history
          })
        );
        return;
      }

      if (method === 'GET' && pathname.startsWith('/api/v1/updates/download/')) {
        const encodedName = pathname.slice('/api/v1/updates/download/'.length);
        const fileName = decodeURIComponent(encodedName);
        const binary = this.updateRegistry.resolveBinary(fileName);

        if (!binary) {
          res.writeHead(404);
          res.end(
            JSON.stringify({
              success: false,
              code: 'UPDATE_BINARY_NOT_FOUND',
              error: 'Requested update package does not exist.'
            })
          );
          return;
        }

        const totalSize = binary.size;
        const rangeHeader = req.headers['range'];

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
        if (binary.sha256) {
          res.setHeader('X-Billmate-Sha256', binary.sha256);
        }

        if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
          const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
          const start = startStr ? parseInt(startStr, 10) : 0;
          const end = endStr ? Math.min(totalSize - 1, parseInt(endStr, 10)) : totalSize - 1;

          if (isNaN(start) || isNaN(end) || start > end || start >= totalSize) {
            res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
            res.end();
            return;
          }

          const chunkLen = end - start + 1;
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
            'Content-Length': String(chunkLen)
          });

          if (binary.buffer) {
            res.end(binary.buffer.subarray(start, end + 1));
          } else if (binary.filePath) {
            fs.createReadStream(binary.filePath, { start, end }).pipe(res);
          }
          return;
        }

        res.writeHead(200, {
          'Content-Length': String(totalSize)
        });
        if (binary.buffer) {
          res.end(binary.buffer);
        } else if (binary.filePath) {
          fs.createReadStream(binary.filePath).pipe(res);
        }
        return;
      }

      // -------------------------------------------------------------
      // 2b. CENTRAL MULTI-TERMINAL SYNC RELAY ENDPOINTS (ANY NETWORK)
      // -------------------------------------------------------------

      if (method === 'POST' && pathname === '/api/v1/sync/push') {
        const body = await this.parseJsonBody<{
          licenseId: string;
          deviceId: string;
          storeId?: string;
          originTerminalId?: string;
          envelopes: RelaySyncEnvelope[];
        }>(req);

        if (!body.licenseId || !body.deviceId) {
          res.writeHead(400);
          res.end(JSON.stringify({ success: false, error: 'licenseId and deviceId are required.' }));
          return;
        }

        try {
          const syncToken = String(req.headers['x-billmate-sync-token'] || (body as any).syncToken || '');
          const authCtx = this.service.authorizeSyncDevice(body.licenseId, body.deviceId, syncToken || undefined);
          const envelopes = Array.isArray(body.envelopes) ? body.envelopes : [];
          for (const env of envelopes) {
            try {
              const p =
                env.payload ??
                (typeof (env as any).payloadJson === 'string' ? JSON.parse((env as any).payloadJson) : null);
              if (!p) continue;
              if (env.entityType === 'INVOICE_SIGNING_PUBKEY' && p.keyId && p.publicKeyRawBase64Url) {
                this.diagnosticsRepo.registerStoreInvoiceKey({
                  keyId: p.keyId,
                  licenseId: authCtx.licenseId,
                  businessId: p.businessId || authCtx.businessId,
                  publicKeyRawBase64Url: p.publicKeyRawBase64Url
                });
              } else if (env.entityType === 'INVOICE_SIGNATURE' && p.invoiceNumber && p.compactToken) {
                if (p.keyId && p.publicKeyRawBase64Url) {
                  this.diagnosticsRepo.registerStoreInvoiceKey({
                    keyId: p.keyId,
                    licenseId: authCtx.licenseId,
                    businessId: p.businessId || authCtx.businessId,
                    publicKeyRawBase64Url: p.publicKeyRawBase64Url
                  });
                }
                this.diagnosticsRepo.ingestSignedInvoiceSeal(p, {
                  licenseId: authCtx.licenseId,
                  businessId: authCtx.businessId
                });
              }
            } catch {
              // Non-fatal envelope indexing
            }
          }
          const result = this.syncRelay.pushEnvelopes(
            authCtx.licenseId,
            body.storeId || authCtx.businessId,
            body.originTerminalId || body.deviceId,
            envelopes
          );
          res.writeHead(200);
          res.end(JSON.stringify(result));
          return;
        } catch (syncErr: any) {
          const code = syncErr.code || 'SYNC_AUTH_FAILED';
          const statusCode = code.startsWith('LICENSE_') || code === 'DEVICE_UNAUTHORIZED' ? 403 : 400;
          res.writeHead(statusCode);
          res.end(JSON.stringify({ success: false, code, error: syncErr.message }));
          return;
        }
      }

      if ((method === 'POST' || method === 'GET') && pathname === '/api/v1/sync/pull') {
        let licenseId = url.searchParams.get('licenseId') || '';
        let deviceId = url.searchParams.get('deviceId') || '';
        let sinceSeq = Number(url.searchParams.get('sinceSeq') || '0');
        let limit = Number(url.searchParams.get('limit') || '500');

        let syncToken = String(req.headers['x-billmate-sync-token'] || url.searchParams.get('syncToken') || '');

        if (method === 'POST') {
          const body = await this.parseJsonBody<{
            licenseId?: string;
            deviceId?: string;
            sinceSeq?: number;
            limit?: number;
            syncToken?: string;
          }>(req);
          licenseId = body.licenseId || licenseId;
          deviceId = body.deviceId || deviceId;
          if (body.sinceSeq !== undefined) sinceSeq = Number(body.sinceSeq);
          if (body.limit !== undefined) limit = Number(body.limit);
          if (body.syncToken) syncToken = body.syncToken;
        }

        if (!licenseId || !deviceId) {
          res.writeHead(400);
          res.end(JSON.stringify({ success: false, error: 'licenseId and deviceId are required.' }));
          return;
        }

        try {
          const authCtx = this.service.authorizeSyncDevice(licenseId, deviceId, syncToken || undefined);
          const result = this.syncRelay.pullEnvelopes(authCtx.licenseId, sinceSeq, limit);
          res.writeHead(200);
          res.end(JSON.stringify(result));
          return;
        } catch (syncErr: any) {
          const code = syncErr.code || 'SYNC_AUTH_FAILED';
          const statusCode = code.startsWith('LICENSE_') || code === 'DEVICE_UNAUTHORIZED' ? 403 : 400;
          res.writeHead(statusCode);
          res.end(JSON.stringify({ success: false, code, error: syncErr.message }));
          return;
        }
      }

      // -------------------------------------------------------------
      // 2c. CUSTOMER DIAGNOSTICS, SECURITY TELEMETRY & REMOTE GRANTS
      // -------------------------------------------------------------

      if (pathname.startsWith('/api/v1/diagnostics/')) {
        const diagRate = this.diagnosticsRateLimiter.check(`diag:${clientIp}`);
        if (!diagRate.isAllowed) {
          this.diagnosticsRateLimiter.recordFailure(`diag:${clientIp}`);
          res.writeHead(429, { 'Retry-After': String(diagRate.retryAfterSeconds) });
          res.end(JSON.stringify({ success: false, code: 'RATE_LIMITED', error: 'Telemetry rate limit exceeded.' }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/diagnostics/issues') {
          const body = await this.parseJsonBody<any>(req, 12 * 1024 * 1024);
          if (!body.title && !body.description && !body.errorMessage) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'Issue title or description is required.' }));
            return;
          }
          const saved = this.diagnosticsRepo.ingestCustomerIssue(body);
          this.service.recordAuditEvent(
            `TERMINAL_${body.terminalId || clientIp}`,
            'CUSTOMER_ISSUE_REPORTED',
            body.licenseId || undefined,
            body.terminalId || undefined,
            {
              issueId: saved.id,
              reportCode: saved.reportCode,
              category: body.category,
              severity: body.severity,
              source: body.source || 'MANUAL'
            }
          );
          res.writeHead(201);
          res.end(JSON.stringify({ success: true, data: saved }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/diagnostics/security-events') {
          const body = await this.parseJsonBody<any>(req, 4 * 1024 * 1024);
          const events = Array.isArray(body.events) ? body.events : [body];
          const ingested = this.diagnosticsRepo.ingestSecurityViolations(events, {
            licenseId: body.licenseId,
            businessId: body.businessId,
            terminalId: body.terminalId || String(req.headers['x-billmate-device'] || ''),
            clientIp
          });
          for (const ev of events.slice(0, 10)) {
            if (ev?.violationType) {
              this.service.recordAuditEvent(
                `TERMINAL_${ev.terminalId || body.terminalId || clientIp}`,
                `SECURITY_VIOLATION_${ev.violationType}`,
                ev.licenseId || body.licenseId || undefined,
                ev.terminalId || body.terminalId || undefined,
                { severity: ev.severity || 'HIGH', message: ev.message }
              );
            }
          }
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: { ingested } }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/diagnostics/conflicts') {
          const body = await this.parseJsonBody<any>(req, 4 * 1024 * 1024);
          const conflicts = Array.isArray(body.conflicts) ? body.conflicts : [];
          const ingested = this.diagnosticsRepo.ingestSyncConflicts(conflicts, {
            licenseId: body.licenseId,
            businessId: body.businessId,
            terminalId: body.terminalId || String(req.headers['x-billmate-device'] || '')
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: { ingested } }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/diagnostics/backups') {
          const body = await this.parseJsonBody<any>(req, 4 * 1024 * 1024);
          const events = Array.isArray(body.events) ? body.events : [];
          const ingested = this.diagnosticsRepo.ingestBackupEvents(events, {
            licenseId: body.licenseId,
            businessId: body.businessId,
            dbIdentityId: body.dbIdentityId,
            terminalId: body.terminalId || String(req.headers['x-billmate-device'] || '')
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: { ingested } }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/diagnostics/terminal-poll') {
          const licenseId = url.searchParams.get('licenseId') || '';
          const deviceId = url.searchParams.get('deviceId') || '';
          const syncToken = String(req.headers['x-billmate-sync-token'] || url.searchParams.get('syncToken') || '');
          if (!licenseId || !deviceId) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'licenseId and deviceId are required.' }));
            return;
          }
          try {
            this.service.authorizeSyncDevice(licenseId, deviceId, syncToken || undefined);
            const payload = this.diagnosticsRepo.getTerminalPollPayload(licenseId, deviceId);
            res.writeHead(200);
            res.end(JSON.stringify({ success: true, data: payload }));
            return;
          } catch (pollErr: any) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: pollErr.code || 'DEVICE_UNAUTHORIZED', error: pollErr.message }));
            return;
          }
        }

        if (method === 'POST' && pathname === '/api/v1/diagnostics/remote-inspect/respond') {
          const body = await this.parseJsonBody<any>(req, 80 * 1024 * 1024);
          const syncToken = String(req.headers['x-billmate-sync-token'] || body.syncToken || '').trim();
          if (!body.grantId || !body.licenseId || !body.deviceId) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'grantId, licenseId, and deviceId are required.' }));
            return;
          }
          if (!syncToken) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: 'SYNC_TOKEN_REQUIRED', error: 'Authenticated X-Billmate-Sync-Token is required.' }));
            return;
          }
          try {
            this.service.authorizeSyncDevice(body.licenseId, body.deviceId, syncToken);
            const grant = this.diagnosticsRepo.getRemoteDiagnosticGrant(body.grantId);
            if (!grant || grant.licenseId !== body.licenseId || grant.deviceId !== body.deviceId) {
              res.writeHead(403);
              res.end(JSON.stringify({ success: false, code: 'GRANT_SCOPE_MISMATCH', error: 'Diagnostic grant does not match terminal identity.' }));
              return;
            }
            const fulfilled = this.diagnosticsRepo.fulfillRemoteDiagnosticGrant(body.grantId, body);
            this.service.recordAuditEvent(
              `TERMINAL_${body.deviceId}`,
              body.sqliteBase64 ? 'REMOTE_FULL_DB_EXPORT_FULFILLED' : 'REMOTE_DIAGNOSTIC_GRANT_FULFILLED',
              body.licenseId,
              body.deviceId,
              {
                grantId: body.grantId,
                dbIdentityId: body.dbIdentityId,
                fullSqliteIncluded: Boolean(body.sqliteBase64),
                tables: Object.keys(body.tables || {})
              }
            );
            res.writeHead(200);
            res.end(JSON.stringify({ success: fulfilled }));
            return;
          } catch (grantErr: any) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: grantErr.code || 'DEVICE_UNAUTHORIZED', error: grantErr.message }));
            return;
          }
        }

        if (
          method === 'GET' &&
          pathname.startsWith('/api/v1/diagnostics/remote-repair/') &&
          pathname.endsWith('/payload')
        ) {
          const repairId = decodeURIComponent(
            pathname.slice('/api/v1/diagnostics/remote-repair/'.length, -'/payload'.length)
          );
          const licenseId = url.searchParams.get('licenseId') || '';
          const deviceId = url.searchParams.get('deviceId') || '';
          const syncToken = String(req.headers['x-billmate-sync-token'] || url.searchParams.get('syncToken') || '').trim();
          if (!repairId || !licenseId || !deviceId || !syncToken) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: 'SYNC_TOKEN_REQUIRED', error: 'licenseId, deviceId, and valid syncToken are required.' }));
            return;
          }
          try {
            this.service.authorizeSyncDevice(licenseId, deviceId, syncToken);
            const repairPayload = this.diagnosticsRepo.getRepairPayloadForTerminal(repairId, licenseId, deviceId);
            if (!repairPayload) {
              res.writeHead(404);
              res.end(JSON.stringify({ success: false, code: 'REPAIR_NOT_FOUND', error: 'No active database repair package queued for this terminal.' }));
              return;
            }
            res.writeHead(200);
            res.end(
              JSON.stringify({
                success: true,
                data: {
                  ...repairPayload,
                  publicKeys: this.service.getTrustedPublicKeyRegistry()
                }
              })
            );
            return;
          } catch (repErr: any) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: repErr.code || 'DEVICE_UNAUTHORIZED', error: repErr.message }));
            return;
          }
        }

        if (method === 'POST' && pathname === '/api/v1/diagnostics/remote-repair/ack') {
          const body = await this.parseJsonBody<{
            repairId: string;
            licenseId: string;
            deviceId: string;
            status: 'APPLIED' | 'FAILED';
            mergedNewSalesCount?: number;
            safetySnapshotId?: string;
            errorMessage?: string;
            syncToken?: string;
          }>(req);
          const syncToken = String(req.headers['x-billmate-sync-token'] || body.syncToken || '').trim();
          if (!body.repairId || !body.licenseId || !body.deviceId || !syncToken) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: 'SYNC_TOKEN_REQUIRED', error: 'Authenticated terminal parameters required.' }));
            return;
          }
          try {
            this.service.authorizeSyncDevice(body.licenseId, body.deviceId, syncToken);
            const acked = this.diagnosticsRepo.acknowledgeRemoteDbRepair({
              repairId: body.repairId,
              licenseId: body.licenseId,
              deviceId: body.deviceId,
              status: body.status === 'FAILED' ? 'FAILED' : 'APPLIED',
              mergedNewSalesCount: body.mergedNewSalesCount,
              safetySnapshotId: body.safetySnapshotId,
              errorMessage: body.errorMessage
            });
            this.service.recordAuditEvent(
              `TERMINAL_${body.deviceId}`,
              body.status === 'FAILED' ? 'REMOTE_DB_REPAIR_FAILED' : 'REMOTE_DB_REPAIR_APPLIED',
              body.licenseId,
              body.deviceId,
              {
                repairId: body.repairId,
                mergedNewSalesCount: body.mergedNewSalesCount || 0,
                safetySnapshotId: body.safetySnapshotId || null,
                errorMessage: body.errorMessage || null
              }
            );
            res.writeHead(200);
            res.end(JSON.stringify({ success: acked }));
            return;
          } catch (ackErr: any) {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: ackErr.code || 'DEVICE_UNAUTHORIZED', error: ackErr.message }));
            return;
          }
        }
      }

      // -------------------------------------------------------------
      // 3. PROTECTED LICENSING AUTHORITY ADMIN ENDPOINTS (RBAC + AUTH)
      // -------------------------------------------------------------

      if (pathname.startsWith('/api/v1/licensing/admin')) {
        // 3a. Public Admin Bootstrap Status, One-Time Setup & Rate-Limited Password Login
        if (method === 'GET' && pathname === '/api/v1/licensing/admin/auth/status') {
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                initialized: this.authManager.isInitialized(),
                requiresSetupKey: this.authManager.requiresBootstrapSetupKey(),
                vpsMode: process.env.BILLMATE_VPS_MODE === 'true' || process.env.NODE_ENV === 'production'
              }
            })
          );
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/auth/setup') {
          const rateKey = `admin_setup:${clientIp}`;
          const rateStatus = this.adminLoginRateLimiter.check(rateKey);
          if (!rateStatus.isAllowed) {
            res.writeHead(429, { 'Retry-After': String(rateStatus.retryAfterSeconds) });
            res.end(
              JSON.stringify({
                success: false,
                code: 'RATE_LIMITED',
                error: `Too many setup attempts. Retry in ${rateStatus.retryAfterSeconds}s.`
              })
            );
            return;
          }

          const body = await this.parseJsonBody<{
            username: string;
            fullName?: string;
            password: string;
            setupKey?: string;
          }>(req);

          try {
            const created = this.authManager.setupInitialSuperAdmin({
              ...body,
              clientIp
            });
            this.adminLoginRateLimiter.reset(rateKey);
            this.service.recordAuditEvent(created.user.username, 'ADMIN_INITIAL_SETUP_COMPLETED', undefined, undefined, {
              clientIp,
              role: created.user.role
            });
            res.writeHead(201);
            res.end(JSON.stringify({ success: true, data: created }));
            return;
          } catch (setupErr: any) {
            this.adminLoginRateLimiter.recordFailure(rateKey);
            const status =
              setupErr.code === 'ADMIN_ALREADY_INITIALIZED' || setupErr.code === 'INVALID_SETUP_KEY' ? 403 : 400;
            res.writeHead(status);
            res.end(
              JSON.stringify({
                success: false,
                code: setupErr.code || 'SETUP_FAILED',
                error: setupErr.message || 'Initial administrator setup failed.'
              })
            );
            return;
          }
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/auth/login') {
          const body = await this.parseJsonBody<{ username: string; password: string }>(req);
          const rateKey = `admin_login:${clientIp}:${String(body.username || '').trim().toLowerCase()}`;
          const rateStatus = this.adminLoginRateLimiter.check(rateKey);
          if (!rateStatus.isAllowed) {
            res.writeHead(429, { 'Retry-After': String(rateStatus.retryAfterSeconds) });
            res.end(
              JSON.stringify({
                success: false,
                code: 'RATE_LIMITED',
                error: `Too many failed sign-in attempts. Locked for ${rateStatus.retryAfterSeconds} seconds.`
              })
            );
            return;
          }

          try {
            const session = this.authManager.loginWithPassword(body.username, body.password, clientIp);
            this.adminLoginRateLimiter.reset(rateKey);
            this.service.recordAuditEvent(session.user.username, 'ADMIN_LOGIN_SUCCESS', undefined, undefined, {
              clientIp,
              role: session.user.role
            });
            res.writeHead(200);
            res.end(JSON.stringify({ success: true, data: session }));
            return;
          } catch (loginErr: any) {
            this.adminLoginRateLimiter.recordFailure(rateKey);
            this.service.recordAuditEvent(
              String(body.username || 'UNKNOWN'),
              'ADMIN_LOGIN_FAILED',
              undefined,
              undefined,
              { clientIp }
            );
            res.writeHead(401);
            res.end(
              JSON.stringify({
                success: false,
                code: 'INVALID_CREDENTIALS',
                error: loginErr.message || 'Invalid username or password.'
              })
            );
            return;
          }
        }

        // 3b. Enforce Authenticated Admin Session or Authorized Non-Default API Key
        const auth = authenticateAdminRequest(req, this.adminSecretToken, this.authManager);
        if (!auth.isAuthenticated) {
          res.writeHead(401);
          res.end(
            JSON.stringify({
              success: false,
              code: 'UNAUTHORIZED',
              error: auth.errorMessage || 'Authentication required. Please sign in to the Licensing Authority Portal.'
            })
          );
          return;
        }

        // Session profile, sign-out & self password rotation
        if (method === 'GET' && pathname === '/api/v1/licensing/admin/auth/me') {
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                actor: auth.actor,
                userId: auth.userId || null,
                role: auth.role,
                authMode: auth.authMode
              }
            })
          );
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/auth/logout') {
          const rawHeader = req.headers['authorization'] || '';
          const rawToken = rawHeader.startsWith('Bearer ') ? rawHeader.slice(7).trim() : '';
          this.authManager.revokeSessionToken(rawToken);
          this.service.recordAuditEvent(auth.actor, 'ADMIN_LOGOUT', undefined, undefined, { clientIp });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/auth/change-password') {
          if (!auth.userId) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'Password rotation requires an interactive user session.' }));
            return;
          }
          const body = await this.parseJsonBody<{ currentPassword: string; newPassword: string }>(req);
          this.authManager.changePassword(auth.userId, body.currentPassword, body.newPassword);
          this.service.recordAuditEvent(auth.actor, 'ADMIN_PASSWORD_CHANGED', undefined, undefined, { clientIp });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, message: 'Password updated. Please sign in again with your new password.' }));
          return;
        }

        // RBAC Team Management (SUPER_ADMIN only)
        if (pathname === '/api/v1/licensing/admin/auth/users' || pathname.startsWith('/api/v1/licensing/admin/auth/users/')) {
          if (auth.role !== 'SUPER_ADMIN') {
            res.writeHead(403);
            res.end(JSON.stringify({ success: false, code: 'FORBIDDEN_ROLE', error: 'SUPER_ADMIN role required to manage administrator accounts.' }));
            return;
          }

          if (method === 'GET' && pathname === '/api/v1/licensing/admin/auth/users') {
            res.writeHead(200);
            res.end(JSON.stringify({ success: true, data: this.authManager.listAdminUsers() }));
            return;
          }

          if (method === 'POST' && pathname === '/api/v1/licensing/admin/auth/users') {
            const body = await this.parseJsonBody<{
              username: string;
              fullName: string;
              password: string;
              role: AuthorityAdminRole;
            }>(req);
            const created = this.authManager.createAdminUser(body);
            this.service.recordAuditEvent(auth.actor, 'ADMIN_USER_CREATED', undefined, undefined, {
              createdUsername: created.username,
              role: created.role
            });
            res.writeHead(201);
            res.end(JSON.stringify({ success: true, data: created }));
            return;
          }

          if (method === 'DELETE' && pathname.startsWith('/api/v1/licensing/admin/auth/users/')) {
            const targetId = pathname.split('/').pop() || '';
            const deleted = this.authManager.deleteAdminUser(targetId, auth.userId);
            this.service.recordAuditEvent(auth.actor, 'ADMIN_USER_DELETED', undefined, undefined, { targetId });
            res.writeHead(200);
            res.end(JSON.stringify({ success: deleted }));
            return;
          }
        }

        // Enforce strict read-only invariant for AUDITOR role across all remaining endpoints
        if (auth.role === 'AUDITOR' && method !== 'GET') {
          res.writeHead(403);
          res.end(
            JSON.stringify({
              success: false,
              code: 'FORBIDDEN_AUDITOR_READ_ONLY',
              error: 'AUDITOR accounts have read-only diagnostic visibility and cannot perform state-changing operations.'
            })
          );
          return;
        }

        const requireSuperAdmin = (): boolean => {
          if (auth.role !== 'SUPER_ADMIN') {
            res.writeHead(403);
            res.end(
              JSON.stringify({
                success: false,
                code: 'FORBIDDEN_ROLE',
                error: 'SUPER_ADMIN privileges are required for this sensitive security operation.'
              })
            );
            return false;
          }
          return true;
        };

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/overview') {
          const isVps = process.env.BILLMATE_VPS_MODE === 'true';
          const overview = {
            ...this.service.getDashboardOverview(),
            ...this.diagnosticsRepo.getDiagnosticsSummaryCounts(),
            lanUrls: isVps ? [] : getLocalLanUrls(this.actualBoundPort)
          };
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: overview }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/licenses') {
          const licenses = this.service.getAllLicenses();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: licenses }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/licenses') {
          const body = await this.parseJsonBody<CreateLicenseDTO>(req);
          const result = this.service.createLicense(body, auth.actor);
          res.writeHead(201);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                license: result.license,
                signedArtifact: result.signedArtifact
              }
            })
          );
          return;
        }

        if (method === 'POST' && pathname.startsWith('/api/v1/licensing/admin/licenses/') && pathname.endsWith('/status')) {
          const parts = pathname.split('/');
          const licenseId = parts[parts.length - 2];
          const body = await this.parseJsonBody<{ status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'EXPIRED' }>(req);
          this.service.setLicenseStatus(licenseId, body.status, auth.actor);
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, message: `License ${licenseId} status updated to ${body.status}` }));
          return;
        }

        if (
          (method === 'DELETE' && pathname.startsWith('/api/v1/licensing/admin/licenses/')) ||
          (method === 'POST' && pathname.startsWith('/api/v1/licensing/admin/licenses/') && pathname.endsWith('/delete'))
        ) {
          if (!requireSuperAdmin()) return;
          const parts = pathname.split('/').filter(Boolean);
          const licenseId = pathname.endsWith('/delete') ? parts[parts.length - 2] : parts[parts.length - 1];
          const body = method === 'POST' ? await this.parseJsonBody<{ force?: boolean }>(req) : ({} as { force?: boolean });
          const force = url.searchParams.get('force') === 'true' || Boolean(body?.force);
          const deleted = this.service.deleteLicense(licenseId, auth.actor, force);
          if (deleted) {
            this.syncRelay.clearLicenseData(licenseId);
          }
          res.writeHead(200);
          res.end(JSON.stringify({ success: deleted }));
          return;
        }

        if ((method === 'PUT' || method === 'PATCH') && pathname.startsWith('/api/v1/licensing/admin/licenses/')) {
          const licenseId = pathname.split('/').pop() || '';
          const body = await this.parseJsonBody<UpdateLicenseDTO>(req);
          const updated = this.service.updateLicense(licenseId, body, auth.actor);
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: updated }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/devices') {
          const devices = this.service.getAllDevices();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: devices }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/devices/deactivate') {
          const body = await this.parseJsonBody<{ licenseId: string; deviceId: string }>(req);
          const success = this.service.deactivateDevice(body.licenseId, body.deviceId, auth.actor);
          res.writeHead(200);
          res.end(JSON.stringify({ success }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/devices/emergency-unlock') {
          const body = await this.parseJsonBody<{ licenseId: string; deviceId: string; counter?: number; daysTier?: 7 | 14 | 30 }>(req);
          const result = this.service.generateEmergencyUnlockCode(
            body.licenseId,
            body.deviceId,
            auth.actor,
            body.counter || 1,
            body.daysTier || 7
          );
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: result }));
          return;
        }

        // Section 8: Offline Terminal Activation Bundle Generator (.billmate-activation / BMTACT1:...)
        if (method === 'POST' && pathname === '/api/v1/licensing/admin/offline-activate') {
          const body = await this.parseJsonBody<{
            licenseIdOrKey: string;
            activationRequestCode?: string;
            deviceId?: string;
            deviceName?: string;
            platform?: string;
            appVersion?: string;
          }>(req);
          const result = this.service.generateOfflineActivationBundle(body, auth.actor);
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                ...result,
                publicKeys: this.service.getTrustedPublicKeyRegistry()
              }
            })
          );
          return;
        }

        // Section 9: Air-Gapped WhatsApp / QR Lease Extension Challenge Approval & 8-Char PIN Issuance
        if (method === 'POST' && pathname === '/api/v1/licensing/admin/airgap/approve') {
          const body = await this.parseJsonBody<{
            encodedChallenge: string;
            approvedDays?: 7 | 14 | 30;
            notes?: string;
          }>(req);
          const approved = this.service.validateAndApproveAirgapChallenge(body, auth.actor);
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: approved }));
          return;
        }

        // Section 7: Customer Issue Management Dashboard Endpoints
        if (method === 'GET' && pathname === '/api/v1/licensing/admin/issues') {
          const list = this.diagnosticsRepo.listIssues({
            licenseId: url.searchParams.get('licenseId') || undefined,
            businessId: url.searchParams.get('businessId') || undefined,
            terminalId: url.searchParams.get('terminalId') || undefined,
            category: url.searchParams.get('category') || undefined,
            severity: url.searchParams.get('severity') || undefined,
            status: url.searchParams.get('status') || undefined,
            search: url.searchParams.get('search') || undefined
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: list }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/issues/bulk-delete') {
          if (!requireSuperAdmin()) return;
          const body = await this.parseJsonBody<{ ids: string[] }>(req);
          const ids = Array.isArray(body?.ids) ? body.ids : [];
          const result = this.diagnosticsRepo.bulkDeleteSupportIssues(ids, auth.actor);
          this.service.recordAuditEvent(auth.actor, 'CUSTOMER_ISSUES_BULK_DELETED', undefined, undefined, {
            deletedCount: result.deletedCount,
            deletedIds: result.deletedIds
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: result }));
          return;
        }

        if (method === 'DELETE' && pathname.startsWith('/api/v1/licensing/admin/issues/')) {
          if (!requireSuperAdmin()) return;
          const issueId = decodeURIComponent(pathname.slice('/api/v1/licensing/admin/issues/'.length));
          const result = this.diagnosticsRepo.deleteSupportIssue(issueId, auth.actor);
          if (!result.deleted) {
            res.writeHead(404);
            res.end(JSON.stringify({ success: false, code: 'ISSUE_NOT_FOUND', error: 'Issue report not found.' }));
            return;
          }
          this.service.recordAuditEvent(
            auth.actor,
            'CUSTOMER_ISSUE_DELETED',
            result.record?.licenseId || undefined,
            result.record?.terminalId || undefined,
            {
              issueId: result.record?.id || issueId,
              reportCode: result.record?.reportCode,
              category: result.record?.category
            }
          );
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: { deleted: true, id: issueId } }));
          return;
        }

        if (method === 'GET' && pathname.startsWith('/api/v1/licensing/admin/issues/')) {
          const issueId = decodeURIComponent(pathname.slice('/api/v1/licensing/admin/issues/'.length));
          const details = this.diagnosticsRepo.getIssueFullDetails(issueId);
          if (!details) {
            res.writeHead(404);
            res.end(JSON.stringify({ success: false, code: 'ISSUE_NOT_FOUND', error: 'Issue report not found.' }));
            return;
          }
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: details }));
          return;
        }

        if ((method === 'PATCH' || method === 'POST') && pathname.startsWith('/api/v1/licensing/admin/issues/')) {
          const issueId = decodeURIComponent(pathname.slice('/api/v1/licensing/admin/issues/'.length));
          const body = await this.parseJsonBody<{
            status?: SupportIssueStatus;
            assignedTo?: string;
            internalNote?: string;
            resolutionNotes?: string;
            requestExtraDiagnostics?: boolean;
          }>(req);
          const updated = this.diagnosticsRepo.updateIssueByAdmin(issueId, body, auth.actor);
          this.service.recordAuditEvent(auth.actor, 'CUSTOMER_ISSUE_UPDATED', updated.licenseId || undefined, updated.terminalId || undefined, {
            issueId,
            status: updated.status,
            requestExtraDiagnostics: updated.requestedExtraDiagnostics
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: updated }));
          return;
        }

        // Section 4, 5 & 11: Security Violations, Sync Conflicts, Backup Telemetry & Time-Limited Remote DB Inspection Grants
        if (method === 'GET' && pathname === '/api/v1/licensing/admin/security-events') {
          const licenseId = url.searchParams.get('licenseId') || undefined;
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: this.diagnosticsRepo.listSecurityViolations(licenseId) }));
          return;
        }

        if (
          method === 'POST' &&
          pathname === '/api/v1/licensing/admin/security-events/bulk-delete'
        ) {
          if (!requireSuperAdmin()) return;
          const body = await this.parseJsonBody<{ ids: string[] }>(req);
          const ids = Array.isArray(body?.ids) ? body.ids : [];
          const result = this.diagnosticsRepo.bulkDeleteSecurityViolations(ids, auth.actor);
          this.service.recordAuditEvent(auth.actor, 'SECURITY_VIOLATIONS_BULK_DELETED', undefined, undefined, {
            deletedCount: result.deletedCount,
            deletedIds: result.deletedIds
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: result }));
          return;
        }

        if (
          method === 'DELETE' &&
          pathname.startsWith('/api/v1/licensing/admin/security-events/')
        ) {
          if (!requireSuperAdmin()) return;
          const violationId = decodeURIComponent(
            pathname.slice('/api/v1/licensing/admin/security-events/'.length)
          );
          const result = this.diagnosticsRepo.deleteSecurityViolation(violationId, auth.actor);
          if (!result.deleted) {
            res.writeHead(404);
            res.end(
              JSON.stringify({
                success: false,
                code: 'SECURITY_VIOLATION_NOT_FOUND',
                error: 'Security violation record not found.'
              })
            );
            return;
          }
          this.service.recordAuditEvent(
            auth.actor,
            'SECURITY_VIOLATION_DELETED',
            result.record?.licenseId || undefined,
            result.record?.terminalId || undefined,
            {
              violationId,
              violationType: result.record?.violationType,
              severity: result.record?.severity
            }
          );
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: { deleted: true, id: violationId } }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/conflicts') {
          const licenseId = url.searchParams.get('licenseId') || undefined;
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: this.diagnosticsRepo.listSyncConflicts(licenseId) }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/backups') {
          const licenseId = url.searchParams.get('licenseId') || undefined;
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: this.diagnosticsRepo.listBackupTelemetry(licenseId) }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/remote-inspect') {
          const licenseId = url.searchParams.get('licenseId') || undefined;
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: this.diagnosticsRepo.listRemoteDiagnosticGrants(licenseId) }));
          return;
        }

        if (
          method === 'GET' &&
          pathname.startsWith('/api/v1/licensing/admin/remote-inspect/') &&
          pathname.endsWith('/tables')
        ) {
          if (!requireSuperAdmin()) return;
          const grantId = decodeURIComponent(
            pathname.slice('/api/v1/licensing/admin/remote-inspect/'.length, -'/tables'.length)
          );
          const structured = this.diagnosticsRepo.inspectGrantTablesStructured(grantId);
          if (!structured) {
            res.writeHead(404);
            res.end(JSON.stringify({ success: false, code: 'GRANT_NOT_FOUND', error: 'Diagnostic grant not found.' }));
            return;
          }
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: structured }));
          return;
        }

        if (
          method === 'GET' &&
          pathname.startsWith('/api/v1/licensing/admin/remote-inspect/') &&
          pathname.endsWith('/download-sqlite')
        ) {
          if (!requireSuperAdmin()) return;
          const grantId = decodeURIComponent(
            pathname.slice('/api/v1/licensing/admin/remote-inspect/'.length, -'/download-sqlite'.length)
          );
          const found = this.diagnosticsRepo.getGrantSqliteBuffer(grantId);
          if (!found) {
            res.writeHead(404);
            res.end(JSON.stringify({ success: false, code: 'SQLITE_BINARY_NOT_AVAILABLE', error: 'Full SQLite binary is not available for this grant.' }));
            return;
          }
          const safeFileName = `billmate-${found.grant.licenseId}-${found.grant.deviceId}-${grantId}.sqlite`.replace(/[^a-zA-Z0-9._-]/g, '_');
          this.service.recordAuditEvent(
            auth.actor,
            'REMOTE_DIAGNOSTIC_SQLITE_DOWNLOADED',
            found.grant.licenseId,
            found.grant.deviceId,
            { grantId, sizeBytes: found.buffer.length }
          );
          res.setHeader('Content-Type', 'application/vnd.sqlite3');
          res.setHeader('Content-Length', String(found.buffer.length));
          res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
          res.writeHead(200);
          res.end(found.buffer);
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/remote-inspect') {
          if (!requireSuperAdmin()) return;
          const body = await this.parseJsonBody<{
            licenseId: string;
            deviceId: string;
            grantMode?: 'FULL_SQLITE_PULL' | 'SCOPED_TABLES';
            allowedTables?: string[];
            reason: string;
            ttlMinutes?: number;
          }>(req);
          if (!body.licenseId || !body.deviceId || !body.reason?.trim()) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'licenseId, deviceId, and audit reason are required.' }));
            return;
          }
          const grantId = `diag_${crypto.randomBytes(8).toString('hex')}`;
          const grantMode = body.grantMode === 'SCOPED_TABLES' ? 'SCOPED_TABLES' : 'FULL_SQLITE_PULL';
          const signedGrant = this.service.signDiagnosticInspectionGrant(
            {
              grantId,
              licenseId: body.licenseId,
              deviceId: body.deviceId,
              grantMode,
              allowedTables: Array.isArray(body.allowedTables) && body.allowedTables.length > 0
                ? body.allowedTables
                : [
                    'sales',
                    'sale_items',
                    'products',
                    'product_serials',
                    'commercial_documents',
                    'installment_contracts',
                    'installment_schedules',
                    'installment_payments',
                    'invoice_signatures',
                    'inventory_levels',
                    'inventory_conflicts',
                    'transaction_execution_traces',
                    'sync_outbox'
                  ],
              reason: body.reason.trim(),
              readOnly: true,
              ttlMinutes: body.ttlMinutes || 30
            },
            auth.actor
          );
          const saved = this.diagnosticsRepo.saveRemoteDiagnosticGrant(signedGrant);
          res.writeHead(201);
          res.end(JSON.stringify({ success: true, data: saved }));
          return;
        }

        if (
          method === 'POST' &&
          pathname.startsWith('/api/v1/licensing/admin/remote-inspect/') &&
          pathname.endsWith('/push-inline-edits')
        ) {
          if (!requireSuperAdmin()) return;
          const grantId = decodeURIComponent(
            pathname.slice('/api/v1/licensing/admin/remote-inspect/'.length, -'/push-inline-edits'.length)
          );
          const body = await this.parseJsonBody<{
            scope?: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
            preserveRecentTransactions?: boolean;
            reason: string;
            mutations: Array<{
              op: 'UPDATE' | 'DELETE';
              table: string;
              rowid?: number;
              matchColumn?: string;
              matchValue?: string | number | null;
              changes?: Record<string, string | number | null>;
            }>;
          }>(req, 10 * 1024 * 1024);

          if (!body.reason?.trim() || !Array.isArray(body.mutations) || body.mutations.length === 0) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'Audit reason and at least one inline table edit are required.' }));
            return;
          }

          let mutated: ReturnType<AuthorityDiagnosticsRepository['applyInlineMutationsToGrant']>;
          try {
            mutated = this.diagnosticsRepo.applyInlineMutationsToGrant(grantId, body.mutations);
          } catch (mutErr: any) {
            const status = mutErr?.code === 'GRANT_NOT_FOUND' ? 404 : 400;
            res.writeHead(status);
            res.end(JSON.stringify({ success: false, code: mutErr?.code || 'INVALID_INLINE_EDIT', error: mutErr?.message || 'Invalid inline table edit.' }));
            return;
          }
          const scope = body.scope === 'TARGET_TERMINAL_ONLY' ? 'TARGET_TERMINAL_ONLY' : 'ALL_LICENSE_TERMINALS';
          const activeDevicesForLicense = this.service
            .getDevicesForLicense(mutated.grant.licenseId)
            .filter((d) => d.isActive)
            .map((d) => d.deviceId);

          const targetDeviceIds =
            scope === 'ALL_LICENSE_TERMINALS'
              ? Array.from(new Set([...activeDevicesForLicense, mutated.grant.deviceId]))
              : [mutated.grant.deviceId];

          const repairId = `rep_${crypto.randomBytes(8).toString('hex')}`;

          if (mutated.mode === 'FULL_SQLITE_REPAIR') {
            const signedRepair = this.service.signDatabaseRepairPackage(
              {
                repairId,
                licenseId: mutated.grant.licenseId,
                targetDeviceId: mutated.grant.deviceId,
                scope,
                sha256: mutated.sha256,
                sizeBytes: mutated.sizeBytes,
                preserveRecentTransactions: body.preserveRecentTransactions !== false,
                sourceGrantPulledAt: mutated.grant.fulfilledAt || undefined,
                reason: body.reason.trim(),
                ttlHours: 48
              },
              auth.actor
            );

            if (scope === 'ALL_LICENSE_TERMINALS') {
              this.syncRelay.clearLicenseData(mutated.grant.licenseId);
            }

            const saved = this.diagnosticsRepo.saveRemoteDbRepair({
              signedRepair,
              normalizedSqliteBytes: mutated.normalizedBytes,
              targetDeviceIds,
              tableCounts: mutated.tableCounts,
              sourceGrantId: grantId
            });

            res.writeHead(201);
            res.end(JSON.stringify({ success: true, data: saved, mode: 'FULL_SQLITE_REPAIR', appliedCount: mutated.appliedCount }));
            return;
          }

          // CELL_PATCH mode (works even on scoped table grants where full .sqlite binary wasn't uploaded!)
          const signedPatch = this.service.signDatabaseCellPatchPackage(
            {
              repairId,
              licenseId: mutated.grant.licenseId,
              targetDeviceId: mutated.grant.deviceId,
              scope,
              mutations: mutated.sanitizedMutations,
              reason: body.reason.trim(),
              ttlHours: 48
            },
            auth.actor
          );

          const saved = this.diagnosticsRepo.saveRemoteDbRepair({
            signedRepair: signedPatch,
            targetDeviceIds,
            tableCounts: { patchedRows: mutated.appliedCount },
            sourceGrantId: grantId
          });

          res.writeHead(201);
          res.end(JSON.stringify({ success: true, data: saved, mode: 'CELL_PATCH', appliedCount: mutated.appliedCount }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/remote-repairs') {
          const licenseId = url.searchParams.get('licenseId') || undefined;
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: this.diagnosticsRepo.listRemoteDbRepairs(licenseId) }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/remote-repairs') {
          if (!requireSuperAdmin()) return;
          const body = await this.parseJsonBody<{
            licenseId: string;
            targetDeviceId: string;
            scope?: 'ALL_LICENSE_TERMINALS' | 'TARGET_TERMINAL_ONLY';
            preserveRecentTransactions?: boolean;
            sourceGrantId?: string;
            reason: string;
            sqliteBase64: string;
            ttlHours?: number;
          }>(req, 80 * 1024 * 1024);

          if (!body.licenseId || !body.targetDeviceId || !body.reason?.trim() || !body.sqliteBase64) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'licenseId, targetDeviceId, audit reason, and sqliteBase64 file are required.' }));
            return;
          }

          const rawBuf = Buffer.from(body.sqliteBase64, 'base64');
          const validated = this.diagnosticsRepo.validateUploadedRepairSqlite(rawBuf, body.licenseId);

          const scope = body.scope === 'TARGET_TERMINAL_ONLY' ? 'TARGET_TERMINAL_ONLY' : 'ALL_LICENSE_TERMINALS';
          const activeDevicesForLicense = this.service
            .getDevicesForLicense(body.licenseId)
            .filter((d) => d.isActive)
            .map((d) => d.deviceId);

          const targetDeviceIds =
            scope === 'ALL_LICENSE_TERMINALS'
              ? Array.from(new Set([...activeDevicesForLicense, body.targetDeviceId]))
              : [body.targetDeviceId];

          const sourceGrant = body.sourceGrantId
            ? this.diagnosticsRepo.getRemoteDiagnosticGrant(body.sourceGrantId)
            : null;

          const repairId = `rep_${crypto.randomBytes(8).toString('hex')}`;
          const signedRepair = this.service.signDatabaseRepairPackage(
            {
              repairId,
              licenseId: body.licenseId,
              targetDeviceId: body.targetDeviceId,
              scope,
              sha256: validated.sha256,
              sizeBytes: validated.sizeBytes,
              preserveRecentTransactions: body.preserveRecentTransactions !== false,
              sourceGrantPulledAt: sourceGrant?.fulfilledAt || undefined,
              reason: body.reason.trim(),
              ttlHours: body.ttlHours || 48
            },
            auth.actor
          );

          // If repairing all terminals across the license, clear stale Central Sync Relay envelopes so broken history cannot replay
          if (scope === 'ALL_LICENSE_TERMINALS') {
            this.syncRelay.clearLicenseData(body.licenseId);
          }

          const saved = this.diagnosticsRepo.saveRemoteDbRepair({
            signedRepair,
            normalizedSqliteBytes: validated.normalizedBytes,
            targetDeviceIds,
            tableCounts: validated.tableCounts,
            sourceGrantId: body.sourceGrantId
          });

          res.writeHead(201);
          res.end(JSON.stringify({ success: true, data: saved }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/sync-status') {
          const stats = this.syncRelay.getRelayStats();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: stats }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/customers') {
          const customers = this.service.getAllCustomers();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: customers }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/customers') {
          const body = await this.parseJsonBody<CreateCustomerDTO>(req);
          if (!body.name || !body.city) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'Customer name and city are required.' }));
            return;
          }
          const customer = this.service.createCustomer(body, auth.actor);
          res.writeHead(201);
          res.end(JSON.stringify({ success: true, data: customer }));
          return;
        }

        if ((method === 'PUT' || method === 'PATCH') && pathname.startsWith('/api/v1/licensing/admin/customers/')) {
          const customerId = pathname.split('/').pop() || '';
          const body = await this.parseJsonBody<UpdateCustomerDTO>(req);
          const updated = this.service.updateCustomer(customerId, body, auth.actor);
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: updated }));
          return;
        }

        if (
          (method === 'DELETE' && pathname.startsWith('/api/v1/licensing/admin/customers/')) ||
          (method === 'POST' && pathname.startsWith('/api/v1/licensing/admin/customers/') && pathname.endsWith('/delete'))
        ) {
          if (!requireSuperAdmin()) return;
          const parts = pathname.split('/').filter(Boolean);
          const customerId = pathname.endsWith('/delete') ? parts[parts.length - 2] : parts[parts.length - 1];
          const body = method === 'POST' ? await this.parseJsonBody<{ force?: boolean }>(req) : ({} as { force?: boolean });
          const force = url.searchParams.get('force') === 'true' || Boolean(body?.force);
          const result = this.service.deleteCustomer(customerId, auth.actor, force);
          for (const licId of result.deletedLicenseIds) {
            this.syncRelay.clearLicenseData(licId);
          }
          res.writeHead(200);
          res.end(JSON.stringify({ success: result.deleted, deletedLicenseIds: result.deletedLicenseIds }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/businesses') {
          const businesses = this.service.getAllBusinesses();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: businesses }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/businesses') {
          const body = await this.parseJsonBody<CreateBusinessDTO>(req);
          if (!body.name || !body.customerId) {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'Business name and customer ID are required.' }));
            return;
          }
          const business = this.service.createBusiness(body, auth.actor);
          res.writeHead(201);
          res.end(JSON.stringify({ success: true, data: business }));
          return;
        }

        if ((method === 'PUT' || method === 'PATCH') && pathname.startsWith('/api/v1/licensing/admin/businesses/') && !pathname.endsWith('/delete')) {
          const businessId = pathname.split('/').pop() || '';
          const body = await this.parseJsonBody<UpdateBusinessDTO>(req);
          const updated = this.service.updateBusiness(businessId, body, auth.actor);
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: updated }));
          return;
        }

        if (
          (method === 'DELETE' && pathname.startsWith('/api/v1/licensing/admin/businesses/')) ||
          (method === 'POST' && pathname.startsWith('/api/v1/licensing/admin/businesses/') && pathname.endsWith('/delete'))
        ) {
          if (!requireSuperAdmin()) return;
          const parts = pathname.split('/').filter(Boolean);
          const businessId = pathname.endsWith('/delete') ? parts[parts.length - 2] : parts[parts.length - 1];
          const body = method === 'POST' ? await this.parseJsonBody<{ force?: boolean }>(req) : ({} as { force?: boolean });
          const force = url.searchParams.get('force') === 'true' || Boolean(body?.force);
          const result = this.service.deleteBusiness(businessId, auth.actor, force);
          for (const licId of result.deletedLicenseIds) {
            this.syncRelay.clearLicenseData(licId);
          }
          res.writeHead(200);
          res.end(JSON.stringify({ success: result.deleted, deletedLicenseIds: result.deletedLicenseIds }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/keys') {
          const keys = this.service.getAllSigningKeys();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: keys }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/keys/rotate') {
          if (!requireSuperAdmin()) return;
          const body = await this.parseJsonBody<{ newKid: string }>(req);
          const newKeypair = this.service.rotateSigningKey(body.newKid, auth.actor);
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                kid: newKeypair.kid,
                publicKeyPem: newKeypair.publicKeyPem,
                publicKeyBase64Url: newKeypair.publicKeyBase64Url
              }
            })
          );
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/audit') {
          const logs = this.service.getAuditLogs();
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: logs }));
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/updates') {
          const history = this.updateRegistry.getHistory('beta');
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: history }));
          return;
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/updates/upload-binary') {
          if (!requireSuperAdmin()) return;
          const version = (url.searchParams.get('version') || '').trim();
          const channel = (url.searchParams.get('channel') === 'beta' ? 'beta' : 'stable') as 'stable' | 'beta';
          const mandatory = url.searchParams.get('mandatory') === 'true';
          const minSupportedVersion = (url.searchParams.get('minSupportedVersion') || '1.0.0').trim();
          const rawFileName = (url.searchParams.get('fileName') || `Billmate-POS-Setup-${version}.exe`).trim();
          const summary = (url.searchParams.get('summary') || '').trim();
          const features = (url.searchParams.get('features') || '')
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean);
          const fixes = (url.searchParams.get('fixes') || '')
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean);

          const stagedTmpPath = await this.streamRequestBodyToTempFile(req, 500 * 1024 * 1024);
          try {
            const published = this.updateRegistry.publishRelease(
              {
                version,
                channel,
                mandatory,
                minSupportedVersion,
                fileName: rawFileName,
                stagedUploadPath: stagedTmpPath,
                releaseNotes: {
                  summary: summary || `Billmate POS v${version} commercial release.`,
                  features,
                  fixes
                }
              },
              auth.actor
            );
            res.writeHead(201);
            res.end(JSON.stringify({ success: true, data: published }));
            return;
          } catch (uploadErr) {
            try {
              if (fs.existsSync(stagedTmpPath)) fs.unlinkSync(stagedTmpPath);
            } catch {
              /* ignore */
            }
            throw uploadErr;
          }
        }

        if (method === 'POST' && pathname === '/api/v1/licensing/admin/updates/publish') {
          if (!requireSuperAdmin()) return;
          const body = await this.parseJsonBody<PublishReleaseDTO>(req, 350 * 1024 * 1024);
          const published = this.updateRegistry.publishRelease(body, auth.actor);
          res.writeHead(201);
          res.end(JSON.stringify({ success: true, data: published }));
          return;
        }

        if (method === 'DELETE' && pathname.startsWith('/api/v1/licensing/admin/updates/')) {
          if (!requireSuperAdmin()) return;
          const version = decodeURIComponent(pathname.slice('/api/v1/licensing/admin/updates/'.length));
          const channelParam = url.searchParams.get('channel');
          const channel = channelParam === 'beta' || channelParam === 'stable' ? channelParam : undefined;
          const deleted = this.updateRegistry.deleteRelease(version, channel);
          if (!deleted) {
            res.writeHead(404);
            res.end(JSON.stringify({ success: false, code: 'RELEASE_NOT_FOUND', error: 'Release version not found.' }));
            return;
          }
          this.service.recordAuditEvent(auth.actor, 'SOFTWARE_UPDATE_DELETED', undefined, undefined, {
            version,
            channel: channel || 'ALL'
          });
          res.writeHead(200);
          res.end(JSON.stringify({ success: true, data: { deleted: true, version } }));
          return;
        }

        // SUPER_ADMIN Protected POS .EXE Installer Info & Authenticated Download
        if (method === 'GET' && pathname === '/api/v1/licensing/admin/installer/info') {
          if (!requireSuperAdmin()) return;
          const best = this.updateRegistry.resolveBestAdminInstaller();
          const allAvailable = this.updateRegistry
            .getHistory('beta')
            .filter((r) => r.hasInstallerBinary);
          res.writeHead(200);
          res.end(
            JSON.stringify({
              success: true,
              data: {
                available: Boolean(best),
                ...(best
                  ? {
                      version: best.version,
                      channel: best.channel,
                      fileName: best.fileName,
                      sizeBytes: best.fileSize,
                      fileSize: best.fileSize,
                      sha256: best.sha256,
                      publishedAt: best.publishedAt
                    }
                  : {}),
                latestInstaller: best
                  ? {
                      version: best.version,
                      channel: best.channel,
                      fileName: best.fileName,
                      fileSize: best.fileSize,
                      sizeBytes: best.fileSize,
                      sha256: best.sha256,
                      publishedAt: best.publishedAt
                    }
                  : null,
                releases: allAvailable
              }
            })
          );
          return;
        }

        if (method === 'GET' && pathname === '/api/v1/licensing/admin/installer/download') {
          if (!requireSuperAdmin()) return;
          const requestedVersion = url.searchParams.get('version') || url.searchParams.get('fileName') || undefined;
          const resolved = this.updateRegistry.resolveBestAdminInstaller(requestedVersion);
          if (!resolved) {
            res.writeHead(404);
            res.end(
              JSON.stringify({
                success: false,
                code: 'INSTALLER_NOT_UPLOADED',
                error:
                  'No Billmate POS .exe installer binary is currently stored on this Authority server. Upload a built .exe in the Software Update Publisher section first.'
              })
            );
            return;
          }

          this.service.recordAuditEvent(auth.actor, 'ADMIN_INSTALLER_EXE_DOWNLOADED', undefined, undefined, {
            version: resolved.version,
            fileName: resolved.fileName,
            fileSize: resolved.fileSize,
            sha256: resolved.sha256
          });

          const cleanDownloadName = resolved.fileName.replace(/"/g, '') || `Billmate-POS-Setup-${resolved.version}.exe`;
          res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
          res.setHeader('Content-Disposition', `attachment; filename="${cleanDownloadName}"`);
          res.setHeader('Content-Length', String(resolved.fileSize));
          res.setHeader('X-Billmate-Sha256', resolved.sha256);
          res.setHeader('X-Billmate-Version', resolved.version);
          res.writeHead(200);
          if (resolved.buffer) {
            res.end(resolved.buffer);
          } else if (resolved.filePath) {
            fs.createReadStream(resolved.filePath).pipe(res);
          }
          return;
        }
      }

      // 404
      res.writeHead(404);
      res.end(JSON.stringify({ success: false, code: 'NOT_FOUND', error: `Endpoint not found (${method} ${pathname}).` }));
    } catch (err: any) {
      if (err?.message === 'PAYLOAD_TOO_LARGE') {
        res.writeHead(413);
        res.end(
          JSON.stringify({
            success: false,
            code: 'PAYLOAD_TOO_LARGE',
            error: 'Request payload exceeds maximum permitted size.'
          })
        );
        return;
      }
      if (err?.code) {
        const isNotFound = String(err.code).endsWith('NOT_FOUND');
        const isConflict =
          err.code === 'CUSTOMER_HAS_ACTIVE_LICENSES' ||
          err.code === 'BUSINESS_HAS_ACTIVE_LICENSES' ||
          err.code === 'LICENSE_ACTIVE';
        const statusCode = isNotFound ? 404 : isConflict ? 409 : 400;
        res.writeHead(statusCode);
        res.end(
          JSON.stringify({
            success: false,
            code: err.code,
            error: err.message || 'Request could not be completed.'
          })
        );
        return;
      }
      res.writeHead(500);
      res.end(
        JSON.stringify({
          success: false,
          code: 'INTERNAL_SERVER_ERROR',
          error: err?.message || 'An internal server error occurred.'
        })
      );
    }
  };

  private streamRequestBodyToTempFile(req: http.IncomingMessage, maxBytes: number = 500 * 1024 * 1024): Promise<string> {
    return new Promise((resolve, reject) => {
      const pkgDir = this.updateRegistry.getPackagesDir();
      const baseTmpDir = pkgDir || os.tmpdir();
      const tmpPath = path.join(baseTmpDir, `.upload_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.tmp`);
      const out = fs.createWriteStream(tmpPath);
      let totalBytes = 0;
      let aborted = false;

      const cleanupAndReject = (err: Error) => {
        if (aborted) return;
        aborted = true;
        out.destroy();
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          /* ignore */
        }
        reject(err);
      };

      req.on('data', (chunk: Buffer | string) => {
        if (aborted) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          req.destroy();
          cleanupAndReject(new Error('PAYLOAD_TOO_LARGE'));
          return;
        }
        if (!out.write(buf)) {
          req.pause();
          out.once('drain', () => req.resume());
        }
      });

      req.on('end', () => {
        if (aborted) return;
        out.end(() => {
          resolve(tmpPath);
        });
      });

      req.on('error', (err) => cleanupAndReject(err));
      out.on('error', (err) => cleanupAndReject(err));
    });
  }

  private parseJsonBody<T>(req: http.IncomingMessage, maxBytes: number = 8 * 1024 * 1024): Promise<T> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let aborted = false;

      req.on('data', (chunk: Buffer | string) => {
        if (aborted) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          aborted = true;
          reject(new Error('PAYLOAD_TOO_LARGE'));
          req.destroy();
          return;
        }
        chunks.push(buf);
      });
      req.on('end', () => {
        if (aborted) return;
        try {
          const body = Buffer.concat(chunks).toString('utf-8');
          resolve(body ? JSON.parse(body) : ({} as T));
        } catch {
          reject(new Error('Invalid JSON body'));
        }
      });
      req.on('error', (err) => {
        if (!aborted) reject(err);
      });
    });
  }

  private startUdpAutoDiscovery(): void {
    // Skip binding LAN UDP broadcast port during unit test runs or public cloud VPS deployments
    if (
      this.port === 0 ||
      process.env.BILLMATE_VPS_MODE === 'true' ||
      process.env.BILLMATE_DISABLE_UDP_DISCOVERY === 'true'
    ) {
      return;
    }

    try {
      this.udpDiscoverySocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

      this.udpDiscoverySocket.on('error', () => {
        // Non-fatal if another process already bound discovery port
      });

      this.udpDiscoverySocket.on('message', (msg, rinfo) => {
        try {
          const parsed = JSON.parse(msg.toString());
          if (parsed && parsed.type === 'BILLMATE_DISCOVER_AUTHORITY') {
            const reply = Buffer.from(
              JSON.stringify({
                type: 'BILLMATE_AUTHORITY_BEACON',
                httpPort: this.actualBoundPort,
                version: '1.0.0',
                timestamp: Date.now()
              })
            );
            this.udpDiscoverySocket?.send(reply, 0, reply.length, rinfo.port, rinfo.address);
          }
        } catch {
          // Ignore malformed UDP packet
        }
      });

      this.udpDiscoverySocket.bind(AUTHORITY_UDP_DISCOVERY_PORT, '0.0.0.0', () => {
        try {
          this.udpDiscoverySocket?.setBroadcast(true);
        } catch {
          /* ignore */
        }
        const interfaces = os.networkInterfaces();
        for (const name of Object.keys(interfaces)) {
          for (const iface of interfaces[name] || []) {
            if (iface.family === 'IPv4' && !iface.internal && iface.address) {
              try {
                this.udpDiscoverySocket?.addMembership('239.255.255.250', iface.address);
              } catch {
                /* ignore */
              }
            }
          }
        }

        const broadcastPresence = () => {
          if (!this.udpDiscoverySocket) return;
          const packet = Buffer.from(
            JSON.stringify({
              type: 'BILLMATE_AUTHORITY_BEACON',
              httpPort: this.actualBoundPort,
              version: '1.0.0',
              timestamp: Date.now()
            })
          );
          for (const target of getAllBroadcastTargets()) {
            try {
              this.udpDiscoverySocket.send(packet, 0, packet.length, AUTHORITY_UDP_DISCOVERY_PORT, target);
            } catch {
              /* ignore */
            }
          }
        };

        broadcastPresence();
        this.udpBeaconTimer = setInterval(broadcastPresence, 5000);
        this.udpBeaconTimer.unref?.();
      });
    } catch {
      // Non-fatal fallback
    }
  }

  public listen(host: string = process.env.BILLMATE_BIND_HOST || '0.0.0.0'): Promise<number> {
    return new Promise((resolve) => {
      this.server = http.createServer(this.handleRequest);
      this.server.listen(this.port, host, () => {
        const addr = this.server?.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : this.port;
        this.actualBoundPort = actualPort;
        this.startUdpAutoDiscovery();
        resolve(actualPort);
      });
    });
  }

  public close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.udpBeaconTimer) {
        clearInterval(this.udpBeaconTimer);
        this.udpBeaconTimer = null;
      }
      if (this.udpDiscoverySocket) {
        try {
          this.udpDiscoverySocket.close();
        } catch {
          /* ignore */
        }
        this.udpDiscoverySocket = null;
      }
      this.syncRelay.close();
      this.authManager.close();
      this.diagnosticsRepo.close();
      if (this.server) {
        this.server.close(() => resolve());
      } else {
        resolve();
      }
    });
  }
}

if (import.meta.url.endsWith(process.argv[1]?.replace(/\\/g, '/'))) {
  const host = process.env.BILLMATE_BIND_HOST || '0.0.0.0';
  const server = new LicenseAuthorityServer();
  server.listen(host).then((port) => {
    console.log(`[Billmate License Authority Server] Running securely on http://${host}:${port}`);
  });
}
