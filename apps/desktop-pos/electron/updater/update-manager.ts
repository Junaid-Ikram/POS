import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as https from 'node:https';
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { verifySignature, type TrustedPublicKey } from '../../../../packages/licensing-client/src/index.ts';
import {
  DatabaseSecurityViolationError,
  exportPasswordEncryptedDatabase,
  inspectVaultContainerHeader,
  isEncryptedVaultBuffer,
  isPlaintextSqliteBuffer,
  verifyAndDecryptPasswordExport,
  writeFileAtomicSync,
  type EncryptedVaultHeader,
  type SecurityViolationType
} from '../../../../packages/database/src/encrypted-storage.ts';

export interface ReleaseNotes {
  summary: string;
  features: string[];
  improvements: string[];
  fixes: string[];
  security: string[];
}

export interface SignedReleaseManifest {
  version: string;
  channel: 'stable' | 'beta';
  publishedAt: string;
  mandatory: boolean;
  minSupportedVersion: string;
  fileName: string;
  fileSize: number;
  sha256: string;
  releaseNotes: ReleaseNotes;
  kid: string;
  signature: string;
}

export interface UpdateSettings {
  checkOnStartup: boolean;
  checkIntervalMinutes: number;
  notifyOnAvailable: boolean;
  autoDownload: boolean;
  autoInstall: boolean;
  channel: 'stable' | 'beta';
  skippedVersion: string | null;
  postponedUntil: string | null;
  customUpdateUrl: string;
}

export type UpdateStatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'error';

export interface UpdateProgress {
  percent: number;
  transferredBytes: number;
  totalBytes: number;
  bytesPerSecond: number;
  resumedFromBytes: number;
}

export interface UpdateStatusSnapshot {
  phase: UpdateStatePhase;
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  suppressedByUser: boolean;
  latestRelease: SignedReleaseManifest | null;
  downloadUrl: string | null;
  feedEndpointUrl?: string | null;
  stagedInstallerPath: string | null;
  verifiedSha256: boolean;
  verifiedSignature: boolean;
  lastCheckedAt: string | null;
  errorMessage: string | null;
  progress: UpdateProgress | null;
}

export interface BackupRecord {
  id: string;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
  appVersion: string;
  reason: string;
  sha256: string;
  encrypted?: boolean;
  licenseId?: string;
  businessId?: string;
  dbIdentityId?: string;
}

export interface ActiveLicenseBackupIdentity {
  licenseId: string;
  businessId: string;
  businessName?: string;
  dbIdentityId?: string;
  terminalId?: string;
}

export interface DesktopUpdateManagerOptions {
  currentVersion: string;
  userDataDir: string;
  getAuthorityUrl: () => string;
  resolveAuthorityUrl?: () => Promise<string>;
  getTrustedPublicKeys: () => Record<string, TrustedPublicKey>;
  onTrustSyncedPublicKeys?: (keys: Record<string, TrustedPublicKey>) => void;
  getDatabasePath?: () => string | null;
  getBackupsDir?: () => string;
  getActiveLicenseIdentity?: () => ActiveLicenseBackupIdentity;
  createEncryptedSnapshot?: (destPath: string, reason: string) => {
    sha256: string;
    sizeBytes: number;
    header: EncryptedVaultHeader;
  };
  verifyAndDecryptSnapshot?: (snapshotPath: string) => {
    sqliteBytes: Buffer;
    header: EncryptedVaultHeader | null;
  };
  serializeDatabaseForExport?: () => Uint8Array;
  restoreFromValidatedBytes?: (sqliteBytes: Uint8Array, meta: { reason: string; sourceName: string }) => void;
  vacuumDatabaseInto?: (destPath: string) => void;
  reopenDatabaseAfterRestore?: (dbPath: string) => void;
  onSecurityViolation?: (event: {
    violationType: SecurityViolationType;
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    message: string;
    details: Record<string, unknown>;
  }) => void;
  onBackupTelemetry?: (event: {
    actionType: string;
    backupId?: string;
    reason?: string;
    sizeBytes?: number;
    sha256?: string;
    status: 'SUCCESS' | 'REJECTED' | 'FAILED';
    details?: Record<string, unknown>;
  }) => void;
  onStatusChanged?: (status: UpdateStatusSnapshot) => void;
  onProgress?: (progress: UpdateProgress) => void;
  onNotifyAvailable?: (release: SignedReleaseManifest) => void;
  onSpawnInstaller?: (installerPath: string, args: string[]) => void;
  onQuitForInstall?: () => void;
  allowInsecureRemoteHttp?: boolean;
}

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    String(v || '0.0.0')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);

  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export function buildCanonicalSignableReleasePayload(manifest: {
  version: string;
  channel: 'stable' | 'beta';
  publishedAt: string;
  fileName: string;
  fileSize: number;
  sha256: string;
}): Record<string, unknown> {
  return {
    typ: 'BILLMATE-UPDATE-V1',
    version: manifest.version,
    channel: manifest.channel,
    publishedAt: manifest.publishedAt,
    fileName: manifest.fileName,
    fileSize: manifest.fileSize,
    sha256: manifest.sha256.toLowerCase()
  };
}

function isLocalOrPrivateNetworkUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const h = parsed.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return true;
    if (/^10\.\d+\.\d+\.\d+$/.test(h)) return true;
    if (/^192\.168\.\d+\.\d+$/.test(h)) return true;
    const m172 = h.match(/^172\.(\d+)\.\d+\.\d+$/);
    if (m172) {
      const second = parseInt(m172[1], 10);
      if (second >= 16 && second <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

const DEFAULT_SETTINGS: UpdateSettings = {
  checkOnStartup: true,
  checkIntervalMinutes: 240,
  notifyOnAvailable: true,
  autoDownload: false,
  autoInstall: false,
  channel: 'stable',
  skippedVersion: null,
  postponedUntil: null,
  customUpdateUrl: ''
};

export class DesktopUpdateManager {
  private opts: DesktopUpdateManagerOptions;
  private settings: UpdateSettings;
  private status: UpdateStatusSnapshot;
  private periodicTimer: NodeJS.Timeout | null = null;
  private activeDownloadAbort: (() => void) | null = null;

  constructor(opts: DesktopUpdateManagerOptions) {
    this.opts = opts;
    fs.mkdirSync(this.getStagingDir(), { recursive: true });
    fs.mkdirSync(this.getBackupsDir(), { recursive: true });
    this.settings = this.loadSettings();
    this.status = {
      phase: 'idle',
      currentVersion: opts.currentVersion,
      latestVersion: null,
      updateAvailable: false,
      suppressedByUser: false,
      latestRelease: null,
      downloadUrl: null,
      stagedInstallerPath: null,
      verifiedSha256: false,
      verifiedSignature: false,
      lastCheckedAt: null,
      errorMessage: null,
      progress: null
    };
  }

  private getSettingsPath(): string {
    return path.join(this.opts.userDataDir, 'update-settings.json');
  }

  public getStagingDir(): string {
    return path.join(this.opts.userDataDir, 'updates', 'staging');
  }

  public getBackupsDir(): string {
    const resolved = this.opts.getBackupsDir?.() || path.join(this.opts.userDataDir, 'backups');
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true });
    }
    return resolved;
  }

  private getRollbackMarkerPath(): string {
    return path.join(this.getBackupsDir(), 'last-pre-update-rollback.json');
  }

  private loadSettings(): UpdateSettings {
    try {
      const p = this.getSettingsPath();
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
        return { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch {
      // Fallback to defaults
    }
    return { ...DEFAULT_SETTINGS };
  }

  public getSettings(): UpdateSettings {
    return { ...this.settings };
  }

  private isTrustedAuthorityOrigin(targetUrl: string): boolean {
    try {
      const targetOrigin = new URL(targetUrl).origin;
      const defaultCloudOrigin = new URL('http://161.97.163.157:4000').origin;
      if (targetOrigin === defaultCloudOrigin) return true;
      const authRaw = (this.opts.getAuthorityUrl() || '').trim();
      if (!authRaw) return false;
      const normalizedAuth =
        authRaw.startsWith('http://') || authRaw.startsWith('https://') ? authRaw : `http://${authRaw}`;
      return targetOrigin === new URL(normalizedAuth).origin;
    } catch {
      return false;
    }
  }

  public saveSettings(partial: Partial<UpdateSettings>): UpdateSettings {
    if (partial.customUpdateUrl !== undefined && partial.customUpdateUrl.trim()) {
      const candidate = partial.customUpdateUrl.trim();
      const parsed = new URL(candidate);
      if (
        parsed.protocol !== 'https:' &&
        !isLocalOrPrivateNetworkUrl(candidate) &&
        !this.isTrustedAuthorityOrigin(candidate) &&
        !this.opts.allowInsecureRemoteHttp
      ) {
        throw new Error('Remote public update servers must use secure HTTPS connections (or match your bound Authority endpoint).');
      }
    }

    this.settings = {
      ...this.settings,
      ...partial
    };
    fs.writeFileSync(this.getSettingsPath(), JSON.stringify(this.settings, null, 2), 'utf-8');
    this.restartPeriodicSchedule();
    return this.getSettings();
  }

  public getStatus(): UpdateStatusSnapshot {
    return { ...this.status };
  }

  private updateStatus(patch: Partial<UpdateStatusSnapshot>): UpdateStatusSnapshot {
    this.status = {
      ...this.status,
      ...patch
    };
    this.opts.onStatusChanged?.(this.getStatus());
    return this.getStatus();
  }

  private normalizeAndValidateFeedUrl(rawInput: string): string {
    let raw = rawInput.trim().replace(/\/+$/, '');
    if (!raw.startsWith('http://') && !raw.startsWith('https://')) {
      raw = `http://${raw}`;
    }
    const parsed = new URL(raw);
    if (
      parsed.protocol !== 'https:' &&
      !isLocalOrPrivateNetworkUrl(raw) &&
      !this.isTrustedAuthorityOrigin(raw) &&
      !this.opts.allowInsecureRemoteHttp
    ) {
      throw new Error('Insecure HTTP update feed blocked for untrusted non-LAN host. Configure an HTTPS update endpoint.');
    }
    return raw;
  }

  private async resolveCandidateFeedUrls(): Promise<string[]> {
    const candidates: string[] = [];
    const pushUnique = (u?: string | null) => {
      if (!u || !u.trim()) return;
      try {
        const clean = this.normalizeAndValidateFeedUrl(u);
        if (!candidates.includes(clean)) candidates.push(clean);
      } catch (err) {
        // Propagate validation error when an explicit customUpdateUrl is invalid/untrusted
        if (candidates.length === 0 && this.settings.customUpdateUrl?.trim() === u.trim()) {
          throw err;
        }
      }
    };

    const custom = (this.settings.customUpdateUrl || '').trim();
    if (custom) {
      pushUnique(custom);
    }

    if (this.opts.resolveAuthorityUrl) {
      try {
        const resolved = await this.opts.resolveAuthorityUrl();
        pushUnique(resolved);
      } catch {
        /* fallback below */
      }
    }

    pushUnique(this.opts.getAuthorityUrl());

    // Add production Cloud VPS fallback unless running against an ephemeral unit-test localhost port
    const primary = candidates[0] || '';
    const isEphemeralTestPort = /^http:\/\/127\.0\.0\.1:(?!4000\b)\d+$/i.test(primary);
    if (!isEphemeralTestPort) {
      pushUnique('http://161.97.163.157:4000');
    }

    if (candidates.length === 0) {
      pushUnique('http://161.97.163.157:4000');
    }
    return candidates;
  }

  public startLifecycle(): void {
    if (this.settings.checkOnStartup) {
      setTimeout(() => {
        this.checkForUpdates({ manual: false }).catch(() => {});
      }, 4500).unref?.();
    }
    this.restartPeriodicSchedule();
  }

  public stopLifecycle(): void {
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
    if (this.activeDownloadAbort) {
      this.activeDownloadAbort();
      this.activeDownloadAbort = null;
    }
  }

  private restartPeriodicSchedule(): void {
    if (this.periodicTimer) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
    const mins = Math.max(15, Number(this.settings.checkIntervalMinutes) || 240);
    this.periodicTimer = setInterval(() => {
      this.checkForUpdates({ manual: false }).catch(() => {});
    }, mins * 60 * 1000);
    this.periodicTimer.unref?.();
  }

  public verifyReleaseManifestSignature(
    manifest: SignedReleaseManifest,
    extraPublicKeys?: Record<string, TrustedPublicKey>
  ): boolean {
    if (!manifest?.kid || !manifest?.signature || !manifest?.sha256) {
      return false;
    }
    const trustedRegistry: Record<string, TrustedPublicKey> = {
      ...(extraPublicKeys || {}),
      ...this.opts.getTrustedPublicKeys()
    };
    const keyEntry = trustedRegistry[manifest.kid];
    if (!keyEntry || (keyEntry.status !== 'ACTIVE' && keyEntry.status !== 'RETIRING')) {
      return false;
    }
    const signable = buildCanonicalSignableReleasePayload(manifest);
    return verifySignature(signable, manifest.signature, keyEntry.publicKey);
  }

  private computeFileSha256Sync(filePath: string): string {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(64 * 1024);
      let bytesRead = 0;
      while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
        hash.update(buf.subarray(0, bytesRead));
      }
      return hash.digest('hex').toLowerCase();
    } finally {
      fs.closeSync(fd);
    }
  }

  public async checkForUpdates(options?: { manual?: boolean }): Promise<UpdateStatusSnapshot> {
    const manual = Boolean(options?.manual);
    this.updateStatus({
      phase: 'checking',
      errorMessage: null
    });

    try {
      const candidateUrls = await this.resolveCandidateFeedUrls();
      let baseUrl = candidateUrls[0];
      let res: Response | null = null;
      let lastFetchErr: Error | null = null;

      for (const candidate of candidateUrls) {
        try {
          const endpoint = `${candidate}/api/v1/updates/latest?currentVersion=${encodeURIComponent(this.opts.currentVersion)}&channel=${encodeURIComponent(this.settings.channel)}&platform=win32`;
          const attempt = await fetch(endpoint, {
            method: 'GET',
            headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
            signal: AbortSignal.timeout(10000)
          });
          if (attempt.ok) {
            baseUrl = candidate;
            res = attempt;
            break;
          }
          lastFetchErr = new Error(`Update server (${candidate}) responded with HTTP ${attempt.status}.`);
        } catch (fetchErr: any) {
          lastFetchErr = new Error(
            `Cannot reach update server at ${candidate} (${fetchErr?.cause?.code || fetchErr?.message || 'network timeout'}).`
          );
        }
      }

      if (!res) {
        throw lastFetchErr || new Error('Unable to reach the Billmate Update Server.');
      }

      const body = await res.json();
      const data = body?.data;
      const latest: SignedReleaseManifest | null = data?.latest || null;
      const serverPublicKeys: Record<string, TrustedPublicKey> | undefined = data?.publicKeys;
      const checkedAt = new Date().toISOString();

      if (serverPublicKeys && typeof serverPublicKeys === 'object') {
        this.opts.onTrustSyncedPublicKeys?.(serverPublicKeys);
      }

      if (!latest) {
        return this.updateStatus({
          phase: 'up-to-date',
          latestVersion: this.opts.currentVersion,
          updateAvailable: false,
          suppressedByUser: false,
          latestRelease: null,
          downloadUrl: null,
          feedEndpointUrl: baseUrl,
          lastCheckedAt: checkedAt,
          errorMessage: null
        });
      }

      const sigValid = this.verifyReleaseManifestSignature(latest, serverPublicKeys);
      if (!sigValid) {
        throw new Error(`Update manifest signature verification failed for v${latest.version} (kid: ${latest.kid}).`);
      }

      const isNewer = compareSemver(latest.version, this.opts.currentVersion) > 0;
      if (!isNewer) {
        return this.updateStatus({
          phase: 'up-to-date',
          latestVersion: latest.version,
          updateAvailable: false,
          suppressedByUser: false,
          latestRelease: latest,
          downloadUrl: null,
          feedEndpointUrl: baseUrl,
          verifiedSignature: true,
          lastCheckedAt: checkedAt,
          errorMessage: null
        });
      }

      // Always construct downloadUrl relative to the reachable baseUrl so reverse proxies / Host headers never mismatch
      const relativeDownloadPath =
        typeof data?.downloadPath === 'string' && data.downloadPath.startsWith('/')
          ? data.downloadPath
          : `/api/v1/updates/download/${encodeURIComponent(latest.fileName)}`;
      const downloadUrl = `${baseUrl}${relativeDownloadPath}`;

      // Check if this exact release is already downloaded & verified in staging
      const stagedTarget = path.join(this.getStagingDir(), path.basename(latest.fileName));
      if (fs.existsSync(stagedTarget)) {
        const existingSha = this.computeFileSha256Sync(stagedTarget);
        if (existingSha === latest.sha256.toLowerCase()) {
          return this.updateStatus({
            phase: 'downloaded',
            latestVersion: latest.version,
            updateAvailable: true,
            suppressedByUser: false,
            latestRelease: latest,
            downloadUrl,
            feedEndpointUrl: baseUrl,
            stagedInstallerPath: stagedTarget,
            verifiedSha256: true,
            verifiedSignature: true,
            lastCheckedAt: checkedAt,
            errorMessage: null
          });
        }
      }

      const isSkipped = !latest.mandatory && this.settings.skippedVersion === latest.version;
      const isPostponed =
        !latest.mandatory &&
        Boolean(this.settings.postponedUntil) &&
        new Date(this.settings.postponedUntil!).getTime() > Date.now();
      const suppressed = !manual && (isSkipped || isPostponed);

      const nextStatus = this.updateStatus({
        phase: 'available',
        latestVersion: latest.version,
        updateAvailable: true,
        suppressedByUser: suppressed,
        latestRelease: latest,
        downloadUrl,
        feedEndpointUrl: baseUrl,
        stagedInstallerPath: null,
        verifiedSha256: false,
        verifiedSignature: true,
        lastCheckedAt: checkedAt,
        errorMessage: null
      });

      if (!suppressed) {
        if (this.settings.notifyOnAvailable) {
          this.opts.onNotifyAvailable?.(latest);
        }
        if (this.settings.autoDownload) {
          // Run background download without blocking check response
          this.downloadUpdate().catch(() => {});
        }
      }

      return nextStatus;
    } catch (err: any) {
      return this.updateStatus({
        phase: 'error',
        lastCheckedAt: new Date().toISOString(),
        errorMessage: err?.message || 'Unable to check for updates.'
      });
    }
  }

  public async getReleaseHistory(): Promise<SignedReleaseManifest[]> {
    const candidates = await this.resolveCandidateFeedUrls();
    let lastErr: Error | null = null;
    for (const baseUrl of candidates) {
      try {
        const res = await fetch(`${baseUrl}/api/v1/updates/history?channel=${encodeURIComponent(this.settings.channel)}`, {
          method: 'GET',
          headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
          signal: AbortSignal.timeout(10000)
        });
        if (res.ok) {
          const json = await res.json();
          return Array.isArray(json?.data) ? json.data : [];
        }
        lastErr = new Error(`Failed to fetch release history (HTTP ${res.status}).`);
      } catch (err: any) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Failed to fetch release history.');
  }

  public postponeUpdate(hours: number = 24): UpdateSettings {
    const until = new Date(Date.now() + Math.max(1, hours) * 3600 * 1000).toISOString();
    const saved = this.saveSettings({ postponedUntil: until });
    this.updateStatus({ suppressedByUser: true });
    return saved;
  }

  public skipVersion(version: string | null): UpdateSettings {
    const saved = this.saveSettings({ skippedVersion: version });
    this.updateStatus({ suppressedByUser: Boolean(version) });
    return saved;
  }

  public cancelDownload(): void {
    if (this.activeDownloadAbort) {
      this.activeDownloadAbort();
      this.activeDownloadAbort = null;
    }
  }

  public async downloadUpdate(): Promise<UpdateStatusSnapshot> {
    const release = this.status.latestRelease;
    const downloadUrl = this.status.downloadUrl;

    if (!release || !downloadUrl) {
      throw new Error('No update release is queued for download. Check for updates first.');
    }

    const parsedUrl = new URL(downloadUrl);
    if (
      parsedUrl.protocol !== 'https:' &&
      !isLocalOrPrivateNetworkUrl(downloadUrl) &&
      !this.isTrustedAuthorityOrigin(downloadUrl) &&
      !this.opts.allowInsecureRemoteHttp
    ) {
      throw new Error('Download blocked: untrusted non-LAN update URL must use HTTPS.');
    }

    if (!this.verifyReleaseManifestSignature(release)) {
      throw new Error('Refusing to download update with unverified Ed25519 signature.');
    }

    const cleanFileName = path.basename(release.fileName);
    const finalPath = path.join(this.getStagingDir(), cleanFileName);
    const partPath = `${finalPath}.part`;

    let existingBytes = 0;
    if (fs.existsSync(partPath)) {
      existingBytes = fs.statSync(partPath).size;
      if (existingBytes >= release.fileSize) {
        try { fs.unlinkSync(partPath); } catch { /* ignore */ }
        existingBytes = 0;
      }
    }

    this.updateStatus({
      phase: 'downloading',
      errorMessage: null,
      progress: {
        percent: release.fileSize > 0 ? Math.min(99, Math.round((existingBytes / release.fileSize) * 100)) : 0,
        transferredBytes: existingBytes,
        totalBytes: release.fileSize,
        bytesPerSecond: 0,
        resumedFromBytes: existingBytes
      }
    });

    try {
      const performGetWithRedirects = (targetDownloadUrl: string, redirectsLeft: number = 3): Promise<void> =>
        new Promise<void>((resolve, reject) => {
          const targetParsed = new URL(targetDownloadUrl);
          const client = targetParsed.protocol === 'https:' ? https : http;
          const headers: Record<string, string> = {};
          if (existingBytes > 0) {
            headers['Range'] = `bytes=${existingBytes}-`;
          }

          const req = client.get(targetDownloadUrl, { headers, timeout: 120000 }, (res) => {
            const statusCode = res.statusCode || 0;
            if ([301, 302, 307, 308].includes(statusCode) && res.headers.location && redirectsLeft > 0) {
              res.resume();
              const redirected = new URL(res.headers.location, targetDownloadUrl).toString();
              performGetWithRedirects(redirected, redirectsLeft - 1).then(resolve, reject);
              return;
            }

            if (statusCode !== 200 && statusCode !== 206) {
              res.resume();
              reject(new Error(`Update download failed with HTTP ${statusCode}.`));
              return;
            }

            const isPartialResume = statusCode === 206 && existingBytes > 0;
            const startOffset = isPartialResume ? existingBytes : 0;
            const writeFlags = isPartialResume ? 'a' : 'w';
            const outStream = fs.createWriteStream(partPath, { flags: writeFlags });

            let transferred = startOffset;
            const totalBytes = release.fileSize || (parseInt(String(res.headers['content-length'] || '0'), 10) + startOffset);
            const startedAt = Date.now();

            res.on('data', (chunk: Buffer) => {
              transferred += chunk.length;
              const elapsedSec = Math.max(0.1, (Date.now() - startedAt) / 1000);
              const speed = Math.round((transferred - startOffset) / elapsedSec);
              const pct = totalBytes > 0 ? Math.min(100, Math.round((transferred / totalBytes) * 100)) : 0;
              const prog: UpdateProgress = {
                percent: pct,
                transferredBytes: transferred,
                totalBytes,
                bytesPerSecond: speed,
                resumedFromBytes: startOffset
              };
              this.status.progress = prog;
              this.opts.onProgress?.(prog);
            });

            res.on('error', (err) => {
              outStream.destroy();
              reject(err);
            });

            outStream.on('error', (err) => {
              res.destroy();
              reject(err);
            });

            outStream.on('finish', () => {
              resolve();
            });

            res.pipe(outStream);
          });

          this.activeDownloadAbort = () => {
            req.destroy(new Error('Update download cancelled or interrupted.'));
          };

          req.on('timeout', () => {
            req.destroy(new Error('Update download timed out. Partial progress was saved for resume.'));
          });

          req.on('error', (err) => {
            reject(err);
          });
        });

      await performGetWithRedirects(downloadUrl);

      this.activeDownloadAbort = null;

      // Verify exact byte size & SHA-256 cryptographic digest + Ed25519 signature
      const downloadedSize = fs.statSync(partPath).size;
      if (release.fileSize > 0 && downloadedSize !== release.fileSize) {
        throw new Error(`Incomplete download (${downloadedSize} of ${release.fileSize} bytes). Click Download Again to resume.`);
      }

      const actualSha256 = this.computeFileSha256Sync(partPath);
      if (actualSha256 !== release.sha256.toLowerCase()) {
        try { fs.unlinkSync(partPath); } catch { /* remove tampered binary */ }
        throw new Error(`Integrity verification failed: SHA-256 mismatch (expected ${release.sha256.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}...). Corrupt/tampered package discarded.`);
      }

      if (!this.verifyReleaseManifestSignature(release)) {
        try { fs.unlinkSync(partPath); } catch { /* remove untrusted binary */ }
        throw new Error('Ed25519 digital signature verification failed after download.');
      }

      if (fs.existsSync(finalPath)) {
        fs.unlinkSync(finalPath);
      }
      fs.renameSync(partPath, finalPath);

      const readySnapshot = this.updateStatus({
        phase: 'downloaded',
        stagedInstallerPath: finalPath,
        verifiedSha256: true,
        verifiedSignature: true,
        errorMessage: null,
        progress: {
          percent: 100,
          transferredBytes: downloadedSize,
          totalBytes: downloadedSize,
          bytesPerSecond: 0,
          resumedFromBytes: existingBytes
        }
      });

      if (this.settings.autoInstall) {
        await this.installUpdate({ silent: true });
      }

      return readySnapshot;
    } catch (err: any) {
      this.activeDownloadAbort = null;
      return this.updateStatus({
        phase: 'error',
        errorMessage: err?.message || 'Update download interrupted.'
      });
    }
  }

  public createDatabaseBackup(reason: string = 'manual'): BackupRecord {
    const dbPath = this.opts.getDatabasePath?.();
    if (!dbPath || !fs.existsSync(dbPath)) {
      throw new Error('Active SQLite database vault was not found to back up.');
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = reason.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 36) || 'snapshot';
    const useEncryptedContainer = Boolean(this.opts.createEncryptedSnapshot);
    const ext = useEncryptedContainer ? 'bmtsnap' : 'db';
    const fileName = `billmate-pos-v${this.opts.currentVersion}-${safeReason}-${stamp}.${ext}`;
    const destPath = path.join(this.getBackupsDir(), fileName);

    let sha256 = '';
    let sizeBytes = 0;
    let encrypted = false;
    let headerMeta: EncryptedVaultHeader | null = null;

    if (this.opts.createEncryptedSnapshot) {
      const snap = this.opts.createEncryptedSnapshot(destPath, reason);
      sha256 = snap.sha256;
      sizeBytes = snap.sizeBytes;
      headerMeta = snap.header;
      encrypted = true;
    } else if (this.opts.vacuumDatabaseInto) {
      try {
        this.opts.vacuumDatabaseInto(destPath);
      } catch {
        fs.copyFileSync(dbPath, destPath);
      }
      sizeBytes = fs.statSync(destPath).size;
      sha256 = this.computeFileSha256Sync(destPath);
    } else {
      fs.copyFileSync(dbPath, destPath);
      sizeBytes = fs.statSync(destPath).size;
      sha256 = this.computeFileSha256Sync(destPath);
    }

    const record: BackupRecord = {
      id: fileName,
      fileName,
      filePath: destPath,
      sizeBytes,
      createdAt: headerMeta?.createdAt || new Date().toISOString(),
      appVersion: headerMeta?.appVersion || this.opts.currentVersion,
      reason,
      sha256,
      encrypted,
      licenseId: headerMeta?.licenseId,
      businessId: headerMeta?.businessId,
      dbIdentityId: headerMeta?.dbIdentityId
    };

    this.pruneOldAutoBackups(12, 5);
    return record;
  }

  private pruneOldAutoBackups(maxRegularKeep: number, maxPreUpdateKeep: number = 5): void {
    try {
      const all = this.listBackups();
      const preUpdates = all.filter((b) => b.reason.startsWith('pre-update'));
      const regular = all.filter((b) => !b.reason.startsWith('pre-update'));

      for (const old of regular.slice(maxRegularKeep)) {
        try {
          if (fs.existsSync(old.filePath)) fs.unlinkSync(old.filePath);
        } catch { /* ignore */ }
      }
      for (const oldPre of preUpdates.slice(maxPreUpdateKeep)) {
        try {
          if (fs.existsSync(oldPre.filePath)) fs.unlinkSync(oldPre.filePath);
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  public listBackups(): BackupRecord[] {
    const dir = this.getBackupsDir();
    if (!fs.existsSync(dir)) return [];

    const activeIdentity = this.opts.getActiveLicenseIdentity?.();
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.bmtsnap') || f.endsWith('.db'));
    const records: BackupRecord[] = [];

    for (const fileName of files) {
      try {
        const fullPath = path.join(dir, fileName);
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size < 32) continue;

        if (fileName.endsWith('.bmtsnap')) {
          const header = inspectVaultContainerHeader(fullPath);
          if (!header) continue;

          // Strict license & business isolation: never list backups belonging to another license or business
          if (activeIdentity?.licenseId) {
            if (!header.licenseId || header.licenseId !== activeIdentity.licenseId) {
              continue;
            }
            if (activeIdentity.businessId && header.businessId && header.businessId !== activeIdentity.businessId) {
              continue;
            }
          }
          // If no license is activated yet, never expose any licensed business's backups
          if (activeIdentity && !activeIdentity.licenseId && header.licenseId) {
            continue;
          }

          // Also cryptographically verify authenticity if snapshot verifier is wired so tampered header files are never displayed
          if (this.opts.verifyAndDecryptSnapshot) {
            try {
              this.opts.verifyAndDecryptSnapshot(fullPath);
            } catch {
              continue;
            }
          }

          records.push({
            id: fileName,
            fileName,
            filePath: fullPath,
            sizeBytes: stat.size,
            createdAt: header.createdAt || stat.mtime.toISOString(),
            appVersion: header.appVersion || this.opts.currentVersion,
            reason: header.reason || 'snapshot',
            sha256: this.computeFileSha256Sync(fullPath),
            encrypted: true,
            licenseId: header.licenseId,
            businessId: header.businessId,
            dbIdentityId: header.dbIdentityId
          });
          continue;
        }

        // Legacy .db files: only listed when no strict per-license encrypted snapshot callback is active (e.g. legacy tests)
        if (this.opts.createEncryptedSnapshot && activeIdentity?.licenseId) {
          continue;
        }

        const versionMatch = fileName.match(/^billmate-pos-v([0-9.]+)-([a-zA-Z0-9_-]+)-/);
        records.push({
          id: fileName,
          fileName,
          filePath: fullPath,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
          appVersion: versionMatch?.[1] || this.opts.currentVersion,
          reason: versionMatch?.[2] || 'backup',
          sha256: this.computeFileSha256Sync(fullPath),
          encrypted: false
        });
      } catch {
        // Skip unreadable entry
      }
    }

    return records.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public restoreDatabaseBackup(sourceIdOrPath: string): { restoredFrom: string; safetySnapshotPath: string } {
    const dbPath = this.opts.getDatabasePath?.();
    if (!dbPath) {
      throw new Error('Active SQLite database path is unavailable.');
    }

    const candidateInBackups = path.join(this.getBackupsDir(), path.basename(sourceIdOrPath));
    const sourcePath = fs.existsSync(candidateInBackups) ? candidateInBackups : sourceIdOrPath;
    if (!fs.existsSync(sourcePath)) {
      throw new Error('Selected backup file does not exist.');
    }

    // Modern encrypted vault restoration flow: validate ownership & GCM integrity BEFORE safety backup & swap
    if (this.opts.verifyAndDecryptSnapshot && this.opts.restoreFromValidatedBytes) {
      try {
        const verified = this.opts.verifyAndDecryptSnapshot(sourcePath);
        const safetySnapshot = this.createDatabaseBackup('pre-restore-safety');
        this.opts.restoreFromValidatedBytes(verified.sqliteBytes, {
          reason: 'internal-snapshot-restore',
          sourceName: path.basename(sourcePath)
        });
        this.opts.onBackupTelemetry?.({
          actionType: 'SNAPSHOT_RESTORED',
          backupId: path.basename(sourcePath),
          reason: 'internal-snapshot-restore',
          sizeBytes: verified.sqliteBytes.byteLength,
          status: 'SUCCESS'
        });
        return {
          restoredFrom: sourcePath,
          safetySnapshotPath: safetySnapshot.filePath
        };
      } catch (err: any) {
        if (err instanceof DatabaseSecurityViolationError) {
          this.opts.onSecurityViolation?.({
            violationType: err.violationType,
            severity: err.severity,
            message: err.message,
            details: { ...err.details, fileName: path.basename(sourcePath) }
          });
          this.opts.onBackupTelemetry?.({
            actionType: 'IMPORT_REJECTED',
            backupId: path.basename(sourcePath),
            reason: err.violationType,
            status: 'REJECTED',
            details: err.details
          });
        }
        throw err;
      }
    }

    // Legacy fallback verification (accepts BMTENC01 or SQLite format 3)
    const headerBuf = Buffer.alloc(16);
    const fd = fs.openSync(sourcePath, 'r');
    try {
      fs.readSync(fd, headerBuf, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }
    if (!isPlaintextSqliteBuffer(headerBuf) && !isEncryptedVaultBuffer(headerBuf)) {
      throw new Error('Selected file is not a valid Billmate database backup.');
    }

    const safetySnapshot = this.createDatabaseBackup('pre-restore-safety');

    if (this.opts.reopenDatabaseAfterRestore) {
      this.opts.reopenDatabaseAfterRestore(sourcePath);
    } else {
      fs.copyFileSync(sourcePath, dbPath);
    }

    return {
      restoredFrom: sourcePath,
      safetySnapshotPath: safetySnapshot.filePath
    };
  }

  /**
   * Exports the active business database into a password-protected, AEAD-authenticated .bmtbak archive.
   */
  public exportEncryptedDatabaseArchive(
    destPath: string,
    password: string
  ): { exportedPath: string; sha256: string; sizeBytes: number; header: EncryptedVaultHeader } {
    if (!this.opts.serializeDatabaseForExport) {
      throw new Error('Encrypted database serialization handler is not configured.');
    }
    const identity = this.opts.getActiveLicenseIdentity?.();
    if (!identity?.licenseId) {
      throw new Error('An active business license is required before exporting a database backup.');
    }

    const sqliteBytes = this.opts.serializeDatabaseForExport();
    const { archiveBuffer, header } = exportPasswordEncryptedDatabase({
      sqliteBytes,
      password,
      licenseId: identity.licenseId,
      businessId: identity.businessId,
      businessName: identity.businessName,
      dbIdentityId: identity.dbIdentityId || 'dbid_unknown',
      appVersion: this.opts.currentVersion,
      terminalId: identity.terminalId
    });

    writeFileAtomicSync(destPath, archiveBuffer);
    const sha256 = crypto.createHash('sha256').update(archiveBuffer).digest('hex');

    this.opts.onBackupTelemetry?.({
      actionType: 'PASSWORD_EXPORTED',
      backupId: path.basename(destPath),
      reason: 'password-export',
      sizeBytes: archiveBuffer.length,
      sha256,
      status: 'SUCCESS'
    });

    return {
      exportedPath: destPath,
      sha256,
      sizeBytes: archiveBuffer.length,
      header
    };
  }

  /**
   * Validates password, AES-256-GCM integrity, license/business ownership, and schema compatibility
   * BEFORE creating a safety snapshot and restoring the archive. Reports security violations on any failure.
   */
  public importEncryptedDatabaseArchive(
    sourcePath: string,
    password: string
  ): { restoredFrom: string; safetySnapshotPath: string; header: EncryptedVaultHeader } {
    if (!this.opts.restoreFromValidatedBytes) {
      throw new Error('Atomic database restoration handler is not configured.');
    }
    const identity = this.opts.getActiveLicenseIdentity?.();
    if (!identity?.licenseId) {
      throw new Error('An active business license is required before importing a database backup.');
    }
    if (!fs.existsSync(sourcePath)) {
      throw new Error('Selected backup archive file does not exist.');
    }

    try {
      const archiveBuffer = fs.readFileSync(sourcePath);
      const { header, sqliteBytes } = verifyAndDecryptPasswordExport({
        archiveBuffer,
        password,
        expectedLicenseId: identity.licenseId,
        expectedBusinessId: identity.businessId || undefined
      });

      const safetySnapshot = this.createDatabaseBackup('pre-restore-safety');
      this.opts.restoreFromValidatedBytes(sqliteBytes, {
        reason: 'password-archive-import',
        sourceName: path.basename(sourcePath)
      });

      this.opts.onBackupTelemetry?.({
        actionType: 'PASSWORD_IMPORTED',
        backupId: path.basename(sourcePath),
        reason: 'password-archive-import',
        sizeBytes: archiveBuffer.length,
        sha256: header.payloadSha256,
        status: 'SUCCESS',
        details: {
          archiveAppVersion: header.appVersion,
          archiveSchemaVersion: header.schemaVersion,
          archiveCreatedAt: header.createdAt
        }
      });

      return {
        restoredFrom: sourcePath,
        safetySnapshotPath: safetySnapshot.filePath,
        header
      };
    } catch (err: any) {
      if (err instanceof DatabaseSecurityViolationError) {
        this.opts.onSecurityViolation?.({
          violationType: err.violationType,
          severity: err.severity,
          message: err.message,
          details: {
            ...err.details,
            fileName: path.basename(sourcePath),
            activeLicenseId: identity.licenseId,
            activeBusinessId: identity.businessId
          }
        });
        this.opts.onBackupTelemetry?.({
          actionType: 'IMPORT_REJECTED',
          backupId: path.basename(sourcePath),
          reason: err.violationType,
          status: 'REJECTED',
          details: err.details
        });
      }
      throw err;
    }
  }

  public async installUpdate(options?: { silent?: boolean }): Promise<{ launched: boolean; backupPath: string | null }> {
    const release = this.status.latestRelease;
    const stagedPath = this.status.stagedInstallerPath;

    if (!release || !stagedPath || !fs.existsSync(stagedPath)) {
      throw new Error('Verified installer package is not staged on disk. Download the update first.');
    }

    // Re-verify SHA-256 and Ed25519 signature immediately prior to execution (TOCTOU guard)
    const sha = this.computeFileSha256Sync(stagedPath);
    if (sha !== release.sha256.toLowerCase() || !this.verifyReleaseManifestSignature(release)) {
      try { fs.unlinkSync(stagedPath); } catch { /* quarantine */ }
      this.updateStatus({
        phase: 'error',
        stagedInstallerPath: null,
        verifiedSha256: false,
        errorMessage: 'Pre-install security check failed: staged installer failed cryptographic verification.'
      });
      throw new Error('Staged installer failed cryptographic verification and was removed.');
    }

    this.updateStatus({ phase: 'installing', errorMessage: null });

    let backupPath: string | null = null;
    try {
      const backup = this.createDatabaseBackup(`pre-update-to-v${release.version}`);
      backupPath = backup.filePath;
      fs.writeFileSync(
        this.getRollbackMarkerPath(),
        JSON.stringify({
          previousVersion: this.opts.currentVersion,
          targetVersion: release.version,
          backupFileName: backup.fileName,
          backupPath: backup.filePath,
          createdAt: backup.createdAt
        }, null, 2),
        'utf-8'
      );
    } catch {
      // Proceed if terminal has not initialized a database yet
    }

    const args = options?.silent ? ['/S'] : [];
    if (this.opts.onSpawnInstaller) {
      this.opts.onSpawnInstaller(stagedPath, args);
    } else {
      const child = spawn(stagedPath, args, {
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
    }

    setTimeout(() => {
      this.opts.onQuitForInstall?.();
    }, 350).unref?.();

    return {
      launched: true,
      backupPath
    };
  }
}
